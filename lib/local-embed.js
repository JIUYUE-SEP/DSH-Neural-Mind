/**
 * 内置本地 embedding(§5,0.7.0):在插件进程内跑 llama.cpp,不依赖任何外部服务。
 *
 * 与 `lib/embed.js` 的 HTTP 通道**接口一致**(model / available / dimension / embedQuery /
 * embedChunks / warm),所以检索、重嵌入、注入三处不需要知道自己用的是哪一种。
 *
 * 四条设计要点(都是实测逼出来的):
 *
 * 1. **懒加载 + 永不抛**。`node-llama-cpp` 是原生模块,可能根本没装上(用户没批准安装脚本、
 *    平台包没拉下来)。这类失败必须降级成"本轮不召回",绝不能把插件启动一起带走。
 * 2. **两套上下文**。llama.cpp 的上下文不是并发安全的,而写入路(全池重嵌入)会长时间排队。
 *    查询和写入共用一条队列时,一次回填就能把注入查询饿死(150ms 预算) —— 所以各用一条队列。
 * 3. **先预热再就绪**。首次推理要分配计算缓冲、预热 kernel(实测 GPU 首条比稳态慢 20 倍)。
 *    `status` 只有预热完才是 `ready`,注入侧因此不会撞在冷路径上。
 * 4. **释放是终态**。热重建会建新的一代实例,旧实例 `dispose()` 之后绝不复活:加载途中被释放的
 *    资源由代令牌负责自己放掉。否则一份已经被丢弃的实例会拽着 605 MB 模型和两条上下文,
 *    而 cleanup 早已跑完,没有任何路径会再释放它。
 * 5. **failed 不是终态**。用户可能在进程运行期间才装好内核或重新下完模型:显式 `retry()`
 *    (面板「测试连接」走的就是它)与 `available()` 的节流自愈要把实例从 failed 里拉回来,
 *    否则只能重启 DSH。自愈以"模型文件已在磁盘上"为前置条件,并按节流窗限频。
 * 6. **查询有真 deadline**(0.7.0 P2-B)。HTTP 路一直有 `timeoutMs`;内置路此前只有**事后**
 *    判定的 `inlineBudgetMs`,排队+推理可以无限拖下去。现在内置查询在 `cfg.timeoutMs`
 *    内没跑完(排队时间也算)就返回 null,由检索侧按"检索不可用"降级;实例保持 ready,
 *    **不把慢机器判死**。`inlineBudgetMs` 语义不变:它决定"用不用结果",deadline 决定
 *    "还等不等"。`timeoutMs` 因此同时约束内置路,慢机器请调大它。
 */
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chunkText } from './embed.js'

/** `available()` 自愈失败的节流窗(毫秒)。窗口内最多自动重试一次。 */
const AUTO_RETRY_MS = 30_000

/** 预热用的三种长度:短查询、中等正文、长正文,把不同长度的计算缓冲都撑开。
 *  刻意都压在 `contextSize` 下限(64 token)以内——预热用的是合法配置,不能因为
 *  用户把上下文调到下限就让整条向量路加载失败。 */
const WARMUP_TEXTS = [
  '预热',
  '这是一条中等长度的记忆正文,用来把计算缓冲撑开。',
  '这是一条更长一点的记忆正文,用来覆盖长文本的缓冲分配路径。',
]

/**
 * @param deps { cfg, chunkCfg, inlineBudgetMs?, logger, loadModule? }
 *   - `cfg` 是 `semanticSearch` 这一段配置(含 localModelPath / localModelId / contextSize / localGpu)
 *   - `inlineBudgetMs` 是顶层 `inlineBudgetMs`(不在 semanticSearch 子配置里,必须由装配层显式传入)
 *   - `loadModule` 仅供测试注入:默认动态 `import('node-llama-cpp')`
 */
export function createLocalEmbedder({ cfg, chunkCfg, inlineBudgetMs, logger, loadModule, onDegraded, runtimeEntry }) {
  const modelPath = typeof cfg.localModelPath === 'string' ? cfg.localModelPath : ''
  // 指纹:配置给了就用配置的,否则用文件名。它同时是 `vectors` 的分组键,
  // 所以**换模型必须换这个键**,否则新模型算出的向量会被当成旧模型的。
  const modelId = typeof cfg.localModelId === 'string' && cfg.localModelId !== ''
    ? cfg.localModelId
    : (modelPath === '' ? '' : basename(modelPath))
  /**
   * `semanticSearch.enabled` 总开关:关掉后不自动加载、不查询、不写向量、不预热。
   * 只有显式 `probe()`(面板「测试连接」)允许在关闭状态下加载并跑一条固定探针文本。
   */
  const isEnabled = () => cfg.enabled === true

  const contextSize = Number.isInteger(cfg.contextSize) && cfg.contextSize > 0 ? cfg.contextSize : 1024
  const wantGpu = cfg.localGpu !== false
  /**
  /**
   * 查询 deadline(毫秒):**排队 + 推理**一起算。
   *
   * 取 `max(timeoutMs, 2 × inlineBudgetMs)`,而不是直接用 `timeoutMs`:`timeoutMs` 默认 150ms
   * 是给 HTTP 端点定的,而内置 bge-m3 在 CPU 上单条就要 ~136ms,冷启动第一条还要建 context。
   * 直接沿用 150ms 会让 CPU 机器、以及并行负载下的第一次查询常态性超时(实测:并行跑整套
   * 测试时这类超时会把注入打空,表现为随机失败)。下限跟着 `inlineBudgetMs` 走,是因为
   * "预算都没来得及判"时终止毫无意义——那是把慢机器判死,不是止损。
   * 非正数/非有限值 = 不设 deadline:内置路不能拿 0 当"立即超时"。
   */
  const deadlineFloor = Number.isFinite(inlineBudgetMs) && inlineBudgetMs > 0 ? inlineBudgetMs * 2 : 0
  const queryDeadlineMs = Number.isFinite(cfg.timeoutMs) && cfg.timeoutMs > 0
    ? Math.max(cfg.timeoutMs, deadlineFloor)
    : deadlineFloor
  const importModule = loadModule ?? (async () => {
    // 优先用面板装好的运行时(绝对路径 import):它不依赖 node_modules 解析,
    // 也不需要用户为插件装任何带安装脚本的依赖。
    const entry = typeof runtimeEntry === 'function' ? runtimeEntry() : null
    if (typeof entry === 'string' && entry !== '') {
      try {
        return await import(pathToFileURL(entry).href)
      } catch (error) {
        logger?.info?.(`memory: 运行时内核加载失败,回退到 node_modules(如果有):${error?.message ?? error}`)
      }
    }
    return await import('node-llama-cpp')
  })

  /** idle → loading → ready | failed → disposed。只有 ready 才算"向量路可用";
   *  disposed 是终态(热重建换的是整个实例,绝不回 idle)。 */
  let status = 'idle'
  let failure = ''
  let dimension = null
  let backend = { kind: 'cpu', devices: [] }
  let queryContext = null
  let writeContext = null
  let modelInstance = null
  let llamaInstance = null
  let loadPromise = null
  /** 代令牌:每 dispose 一次 +1。load 在每个 await 之后核对,晚到的资源由自己释放。 */
  let generation = 0
  /** 终态标记:置位后所有入口只降级,绝不再碰原生后端。 */
  let disposed = false
  /** 上一次自动重试的时间(节流用;0 = 还没试过)。 */
  let lastAutoRetryAt = 0

  /** 降级账:同一代里每种原因只上账一次(HTTP 通道那边是节流,这里按"代"去重更简单)。 */
  const reported = new Set()
  const noteDegraded = (reason) => {
    if (reported.has(reason)) return
    reported.add(reason)
    try { onDegraded?.(reason) } catch (error) { logger?.info?.(`memory: 降级上账失败:${error?.message ?? error}`) }
  }

  // 两条独立的串行队列:查询不排在回填后面。
  let queryChain = Promise.resolve()
  let writeChain = Promise.resolve()
  /** 查询代:每次查询 +1。超时过的推理晚到成功时,不许把"超时"原因清掉(见 embedWith)。 */
  let queryEpoch = 0
  const enqueue = (which, task) => {
    const chain = which === 'query' ? queryChain : writeChain
    const next = chain.then(task, task)
    // 队列只负责串行化:某个任务失败不能阻断后面的任务,但也别吞得像没发生——记一行。
    const keepChain = (task) => task.catch((error) => {
      logger?.info?.(`memory: 内置推理队列任务失败(已忽略,后续任务继续): ${error?.message ?? error}`)
    })
    if (which === 'query') queryChain = keepChain(next)
    else writeChain = keepChain(next)
    return next
  }

  /**
   * 单条文本 → number[](失败返回 null,不抛)。
   *
   * `epoch` 只由查询路传:超时已经返回 null 的那次推理可能晚几秒才成功,它不能把
   * `failure` 里的"超时"清掉(否则下一轮注入的诚实提示会变成"未知原因")。
   */
  async function embedWith(context, text, epoch) {
    try {
      const result = await context.getEmbeddingFor(text)
      const vector = result?.vector
      if (vector === undefined || vector === null || vector.length === 0) return null
      const out = Array.from(vector)
      // 维度防呆:同一路里出现两种长度的向量,说明端点/模型换了但指纹没换。
      // cosine() 对不等长会静默返回 0(表现是"这条记忆永远搜不到"),所以当场作废并记账。
      if (dimension === null) dimension = out.length
      else if (out.length !== dimension) {
        failure = `内置推理维度变化(${dimension} → ${out.length}),请更新 localModelId 后重嵌`
        noteDegraded('dim-mismatch')
        logger?.info?.(`memory: ${failure}`)
        return null
      }
      if (epoch === undefined || epoch === queryEpoch) failure = ''
      return out
    } catch (error) {
      failure = `内置推理失败:${error?.message ?? error}`
      noteDegraded('local-error')
      logger?.info?.(`memory: ${failure}`)
      return null
    }
  }

  /** 给查询任务加真 deadline(排队 + 推理)。超时返回 `QUERY_TIMEOUT` 哨兵,不取消底层推理。 */
  const QUERY_TIMEOUT = Symbol('local-query-timeout')
  async function withQueryDeadline(task) {
    if (queryDeadlineMs <= 0) return task
    let timer = null
    const deadline = new Promise((resolve) => {
      timer = setTimeout(() => resolve(QUERY_TIMEOUT), queryDeadlineMs)
      // 不拖住进程退出:deadline 定时器不是业务状态。
      timer.unref?.()
    })
    try {
      return await Promise.race([task, deadline])
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  /**
   * 显式重试:把 failed 重置成 idle 再加载。返回"重试之后是否 ready"。
   *
   * failed 以前是终态——内核装好、模型重下完之后,只有重启才能恢复。面板的「测试连接」
   * (`probe()`)与 `available()` 的自愈都从这里进来。
   */
  async function retryModel() {
    // 已释放的实例绝不复活(disposed 是终态,见文件头 4)。
    if (disposed) return false
    if (status === 'failed') {
      // 只清"这次失败的结论";已经 ready/正在 loading 的实例不会被 retry 打发去重开一份 605 MB。
      status = 'idle'
      failure = ''
      loadPromise = null
    }
    await loadModel()
    return !disposed && status === 'ready'
  }

  /** 公开重试:关掉向量路之后不允许任何自动/半自动入口把它拉起来。显式 probe 走 retryModel。 */
  async function retry() {
    if (!isEnabled()) return false
    return await retryModel()
  }

  /**
   * 自动重试的前置条件:模型文件真的在磁盘上。
   *
   * 内核是否就绪**不在这里判**:`importModule` 会在运行时目录与 `node_modules`(用户自己装的一份)
   * 之间回退,后者从这里看不到。模型文件是这份实例唯一的入口,它不在时重试必然还是失败。
   */
  async function modelReadyOnDisk() {
    if (modelPath === '') return false
    try {
      const info = await stat(modelPath)
      return info.isFile() && info.size > 0
    } catch {
      // 文件不存在 / 无权限:都当成"还没就绪",不在这里判断原因。
      return false
    }
  }

  /**
   * failed 之后的自动重试:只在"模型文件已经出现"时踢一次,并按 `AUTO_RETRY_MS` 限频。
   *
   * 两种恢复窗口都发生在进程运行期间:用户刚把模型下完,或刚在面板里装好内核。没有这条,
   * 内置推理会一直停在 failed 直到下次重启。**节流而不是只试一次**:只试一次的话,内核
   * 晚装十分钟也救不回来;但每次召回都试一遍等于每次注入都起一次原生加载。
   */
  function maybeAutoRetry() {
    if (disposed || status !== 'failed') return
    // 节流窗只在"真的发起过一次重试"后才更新:模型还没下好时反复召回只会各做一次
    // 廉价的 stat,不会起原生加载;一旦发起重试,窗内就不再试第二次。
    if (Date.now() - lastAutoRetryAt < AUTO_RETRY_MS) return
    // 不阻塞 available():它每次召回都会调,查盘与加载都放后台。
    void (async () => {
      // 先确认模型文件真的在:它不在时重试必然还是失败,不该白占一个节流窗。
      if (!(await modelReadyOnDisk())) return
      // 查盘期间可能已经被别的调用踢过一次(或已经释放):再核一遍状态,避免并发重开。
      if (disposed || status !== 'failed') return
      lastAutoRetryAt = Date.now()
      await retry()
    })()
  }

  /**
   * 加载模型。可重复调用(只生效一次);**任何失败都只是把 status 设成 failed**,不抛。
   *
   * 失败后允许**再试一次**:用户可能在进程运行期间才装好依赖或修正模型路径。
   * 用 `reported` 集合保证同一代里每种降级原因只上账一次,不刷屏。
   */
  function loadModel() {
    // disposed 是终态:再起一份加载只会多占一份 605 MB,而且没人会再释放它。
    if (disposed) return
    // failed 之后再次调用 = 用户/上层要求重试,清掉缓存重新加载。
    if (status === 'failed') loadPromise = null
    if (loadPromise !== null) return loadPromise
    reported.clear()
    // 记下本次加载属于哪一代。dispose 会让代 +1,于是每个 await 之后都能认出"我已经过时了"。
    const myGen = generation
    loadPromise = (async () => {
      if (modelPath === '') { status = 'failed'; failure = '未配置本地模型路径'; return }
      status = 'loading'

      // 本次加载拿到的句柄先只放在局部变量里,全部就绪才写回共享变量。
      // 这样 dispose() 永远看不到"半成品",而过时的加载也能把自己拿到的东西干净释放。
      let llama = null
      let model = null
      let queryCtx = null
      let writeCtx = null

      /** 释放本次加载自己拿到的句柄(逆序:上下文 → 模型 → 运行时)。释放失败只记账,不抛。 */
      const releaseLocal = async () => {
        const targets = [queryCtx, writeCtx, model, llama]
        queryCtx = null
        writeCtx = null
        model = null
        llama = null
        for (const target of targets) {
          try {
            await target?.dispose?.()
          } catch (error) {
            logger?.info?.(`memory: 释放内置推理失败:${error?.message ?? error}`)
          }
        }
      }

      /** 每个 await 之后都问一次:期间被 dispose(或换了代)→ 刚拿到的资源自己放掉,绝不写回共享。 */
      const abandonIfStale = async () => {
        if (!disposed && myGen === generation) return false
        await releaseLocal()
        return true
      }

      let mod
      try {
        mod = await importModule()
      } catch (error) {
        if (await abandonIfStale()) return
        status = 'failed'
        failure = `内置推理不可用(缺依赖或原生二进制):${error?.message ?? error}`
        noteDegraded('local-missing')
        logger?.info?.(`memory: ${failure} — 本轮起不召回,改用端点或忽略`)
        return
      }
      if (await abandonIfStale()) return

      try {
        llama = await mod.getLlama({ gpu: wantGpu ? 'auto' : false })
        if (await abandonIfStale()) return
        const devices = typeof llama.getGpuDeviceNames === 'function' ? await llama.getGpuDeviceNames() : []
        if (await abandonIfStale()) return
        model = await llama.loadModel({ modelPath })
        if (await abandonIfStale()) return
        queryCtx = await model.createEmbeddingContext({ contextSize })
        if (await abandonIfStale()) return
        // 写入路另起一条上下文:回填 743 条时查询不能被排在其后(§5 内联 150ms 预算)。
        writeCtx = await model.createEmbeddingContext({ contextSize })
        if (await abandonIfStale()) return
        const nextBackend = {
          kind: Array.isArray(devices) && devices.length > 0 ? 'gpu' : 'cpu',
          devices: Array.isArray(devices) ? devices : [],
        }
        // 预热也是 await 链:每条之间都核对一次,dispose 之后不再白跑后面的推理。
        for (const text of WARMUP_TEXTS) {
          const vector = await embedWith(queryCtx, text)
          if (await abandonIfStale()) return
          // 预热拿不到向量 = 模型在但推理不产出,进 ready 只会让第一次真实注入撞冷路径。
          if (vector === null) throw new Error('预热失败(模型没有返回向量)')
        }
        if (await abandonIfStale()) return

        // 到这里才发布:dispose() 在任意一步插进来,看到的要么是上一代句柄,要么是空。
        llamaInstance = llama
        modelInstance = model
        queryContext = queryCtx
        writeContext = writeCtx
        backend = nextBackend
        status = 'ready'
      } catch (error) {
        if (await abandonIfStale()) return
        status = 'failed'
        failure = `本地模型加载失败:${error?.message ?? error}`
        noteDegraded('local-load-failed')
        logger?.info?.(`memory: ${failure}(模型=${modelPath})`)
        // 失败也不能把半成品留在局部变量上:dispose() 看不到它们,之后也没有路径会释放。
        await releaseLocal()
      }
    })()
    return loadPromise
  }

  /** 加载入口:enabled=false 时不加载(连原生模块 import 都不发生)。显式 probe 走 loadModel。 */
  function load() {
    if (!isEnabled()) return
    return loadModel()
  }

  return {
    /** 向量分组键(`vectors[模型]`);换模型必须换它。 */
    model: modelId,
    /** 当前是否启用(`semanticSearch.enabled=true`);路由据此不把已关闭的后端当可用路。 */
    get enabled() {
      return isEnabled()
    },
    /** 启动时显式触发加载(幂等);失败只改状态,不抛。 */
    load,
    /** 显式从 failed 里重试(重置为 idle 再 load);返回重试后是否 ready。 */
    retry,
    /** 只有预热完成才算可用——冷启动那几秒不参与召回,避免第一次注入必然超时。 */
    async available() {
      // 已释放的实例恒不可用,而且绝不能再踢一脚 load()——那会重建一份没人持有的模型。
      if (!isEnabled() || disposed) return false
      if (status === 'idle') void load()
      // failed 不是终态:模型文件晚到(刚下完)时踢一次节流自愈,见 maybeAutoRetry。
      else if (status === 'failed') maybeAutoRetry()
      return status === 'ready'
    },
    dimension: () => dimension,
    lastFailure: () => failure,
    /** 后端种类与设备名(面板显示"当前跑在 GPU 还是 CPU")。 */
    backend: () => ({ ...backend }),
    /** 加载状态快照(面板/健康检查用)。 */
    describe: () => ({
      status,
      failure,
      model: modelId,
      modelPath,
      contextSize,
      dimension,
      backend: { ...backend },
    }),
    noteDegraded,
    async embedQuery(text) {
      if (!isEnabled() || disposed || status !== 'ready') return null
      // deadline 从**进入查询**开始算:排队等前一次推理的时间同样属于"还等不等"。
      const startedAt = Date.now()
      const epoch = ++queryEpoch
      const task = enqueue('query', () => embedWith(queryContext, text, epoch))
      const vector = await withQueryDeadline(task)
      if (vector !== QUERY_TIMEOUT) return vector
      // 超时:底层推理停不下来(llama.cpp 没有取消接口),但这一轮不再等它。
      // **不改 status**:实例还是 ready,下一轮还能用——慢机器不该被一次超时判死。
      queryEpoch += 1 // 作废在飞的那次:它晚到的成功不许清掉下面这条失败原因
      const elapsed = Date.now() - startedAt
      failure = `内置推理超时(排队+推理 ${elapsed}ms > timeoutMs=${queryDeadlineMs}ms),本轮检索不可用;慢机器可调大 semanticSearch.timeoutMs`
      noteDegraded('local-timeout')
      logger?.info?.(`memory: ${failure}`)
      return null
    },
    async embedChunks(text) {
      if (!isEnabled() || status !== 'ready') return undefined
      const pieces = chunkText(text, chunkCfg)
      if (pieces.length === 0) return undefined
      const vectors = []
      for (const piece of pieces) {
        const vector = await enqueue('write', () => embedWith(writeContext, piece))
        if (vector === null) return undefined
        vectors.push({ text: piece, embedding: vector })
      }
      return vectors
    },
    /** 预热:加载流程里已经做过;这里保留接口,显式再跑一次不会伤到什么。 */
    async warm() {
      if (!isEnabled() || disposed) return false
      await loadModel()
      return !disposed && status === 'ready'
    },
    /**
     * 记忆页「测试连接」:内置后端也要有这个探针——面板上的按钮是通用的,
     * 缺了它会直接抛 `probe is not a function`。语义与 HTTP 版一致:不改记忆、失败只报原因。
     *
     * failed 之后这个按钮不能只是把旧失败原因再念一遍:用户往往刚装完内核或刚重下完模型
     * 才来点它。所以这里对 failed 先走一次 `retry()`(显式重试,不受自愈节流限制)。
     */
    async probe() {
      if (disposed) return { ok: false, error: '内置推理已释放(热重建会建新实例)' }
      if (modelPath === '') return { ok: false, error: '未配置本地模型路径(localModelPath)' }
      // 显式探针:允许在 enabled=false 时加载并测试连通性;它是用户亲手点的唯一例外。
      if (status === 'failed') await retryModel()
      else await loadModel()
      if (disposed) return { ok: false, error: '内置推理已释放(热重建会建新实例)' }
      if (status !== 'ready') return { ok: false, error: failure || '内置推理未就绪' }
      const started = Date.now()
      // 先取上下文再排队:dispose() 可能在排队期间清空共享变量,这里拿到的仍是这一代的上下文。
      const context = queryContext
      const vector = context === null ? null : await enqueue('query', () => embedWith(context, 'memory embedding connectivity test'))
      if (disposed) return { ok: false, error: '内置推理已释放(热重建会建新实例)' }
      const latencyMs = Date.now() - started
      if (vector === null) return { ok: false, error: failure || '内置推理调用失败', latencyMs }
      return { ok: true, model: modelId, dimensions: vector.length, latencyMs, backend: backend.kind }
    },
    /** 释放模型与上下文。**热重建必须调**——内置推理常驻几百 MB(还有显存),
     * 配置改一次就重建一代,不释放等于每保存一次就多留一份模型在内存里。
     * 释放失败不抛:清理链上任何异常都不该让后面的注销与 store.close() 被跳过。
     */
    async dispose() {
      // 幂等:第二次调用时句柄已经清空,只需要确保没人再等一份旧加载。
      if (disposed) {
        loadPromise = null
        return
      }
      // 先置终态再动句柄:并发进来的 available()/load() 只能看到"已释放",看不到半释放。
      disposed = true
      generation += 1
      const targets = [queryContext, writeContext, modelInstance, llamaInstance]
      queryContext = null
      writeContext = null
      modelInstance = null
      llamaInstance = null
      loadPromise = null
      // **不能**回 idle:available() 见到 idle 会自动 void load(),任何拿着旧实例的调用
      // 都会再加载一份 605 MB 的模型,而这一份同样没人释放。disposed 是终态。
      status = 'disposed'
      for (const target of targets) {
        try {
          await target?.dispose?.()
        } catch (error) {
          logger?.info?.(`memory: 释放内置推理失败:${error?.message ?? error}`)
        }
      }
    },
  }
}
