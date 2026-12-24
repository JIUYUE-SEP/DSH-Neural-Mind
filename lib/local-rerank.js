/**
 * 本地交叉编码器重排（2026-12-21 起为记忆检索必需组件）。
 *
 * 与 `lib/local-embed.js` 的差分职责：它不产生向量，只在检索拿到候选后给
 * “查询-候选正文”对打相关分。四条硬约束：
 *
 * 1. **懒加载 + 永不抛**：模型缺失、内核没装、加载失败都只让重排不可用；检索
 *    不会回退余弦，而是本轮不召回/不注入，并把原因交给上层展示。
 * 2. **只在 ready 后参与**：首次 GPU 推理要编译 kernel，太慢；加载阶段先跑
 *    一次固定预热，未 ready 时不接单。
 * 3. **一轮等不到就放弃，不积压**：`rank()` 自带 deadline，超时返回 null，
 *    底层推理不打断但不改 ready 状态；同一时刻只允许一条推理在飞，忙时新请求
 *    直接返回 null（本轮不召回/不注入，不回退余弦），不排队保留查询/正文，也不会越积越多。
 * 4. **作废请求不污染共享状态**：超时/释放后才返回的旧任务不许改 failure、
 *    不写降级账、不记日志；只有当前有效请求的失败才更新诊断。
 *
 * 文本只在本进程内交给本地模型，不写日志；查询错误只记安全固定文案或错误类型，
 * 不把查询/正文放进状态、错误或日志。
 */
import { pathToFileURL } from 'node:url'
import { expandUserPath } from './util.js'

/** 默认单次重排等待上限（毫秒）；真正等待还受检索传入的 timeoutMs 约束。 */
const DEFAULT_TIMEOUT_MS = 1500
const TIMEOUT = Symbol('rerank-timeout')

/**
 * @param deps { cfg, logger?, loadModule?, onDegraded?, runtimeEntry? }
 *   `cfg` 是 `rerank` 配置段：enabled / modelPath / contextSize / timeoutMs。
 *   `loadModule` 仅供测试注入；默认动态 import 现有运行时。
 */
export function createLocalReranker({ cfg = {}, logger, loadModule, onDegraded, runtimeEntry } = {}) {
  const rawPath = typeof cfg.modelPath === 'string' ? cfg.modelPath.trim() : ''
  const expanded = expandUserPath(rawPath)
  const pathInvalid = expanded.invalid === true
  const modelPath = pathInvalid ? '' : expanded.path
  const enabled = cfg.enabled !== false && rawPath !== ''
  const contextSize = Number.isInteger(cfg.contextSize) && cfg.contextSize >= 64 ? cfg.contextSize : 1024
  const configuredTimeout = Number.isFinite(cfg.timeoutMs) && cfg.timeoutMs > 0 ? cfg.timeoutMs : DEFAULT_TIMEOUT_MS
  const wantGpu = cfg.localGpu !== false

  let status = enabled ? 'idle' : 'disabled'
  let failure = ''
  let lastTimeoutLogMs = 0
  let generation = 0
  let disposed = false
  let loadPromise = null
  let llamaInstance = null
  let modelInstance = null
  let rankingContext = null
  let inFlight = false
  let requestSeq = 0
  let activeToken = 0
  const backend = {}

  const noteDegraded = (reason) => {
    try {
      onDegraded?.(reason)
    } catch {
      // 旁路通知失败不影响主流程。
    }
  }

  const importModule = loadModule ?? (async () => {
    const entry = typeof runtimeEntry === 'function' ? runtimeEntry() : null
    if (typeof entry === 'string' && entry !== '') {
      return import(pathToFileURL(entry).href)
    }
    return import('node-llama-cpp')
  })

  async function releaseLocal() {
    const targets = [rankingContext, modelInstance, llamaInstance]
    rankingContext = null
    modelInstance = null
    llamaInstance = null
    for (const target of targets) {
      try {
        await target?.dispose?.()
      } catch (error) {
        logger?.info?.(`memory: 释放本地重排资源失败(继续): ${error?.message ?? error}`)
      }
    }
  }

  const stale = (myGen) => disposed || myGen !== generation

  async function loadModel() {
    if (!enabled || disposed) return false
    if (status === 'ready') return true
    if (loadPromise !== null) return loadPromise
    const myGen = generation
    // 成功发布前句柄只在局部变量里：释放/失败时必须释放这一组局部资源，
    // 不能只调 releaseLocal()（那里只看得见已发布的全局句柄）。
    let llama = null
    let model = null
    let context = null
    let localsReleased = false
    const releaseLocals = async () => {
      if (localsReleased) return
      localsReleased = true
      for (const target of [context, model, llama]) {
        try {
          await target?.dispose?.()
        } catch (error) {
          logger?.info?.(`memory: 释放本地重排半成品失败(继续): ${error?.message ?? error}`)
        }
      }
    }
    const abandonIfStale = async () => {
      if (!stale(myGen)) return false
      await releaseLocals()
      return true
    }
    status = 'loading'
    failure = ''
    loadPromise = (async () => {
      try {
        if (pathInvalid) throw new Error('重排模型路径无效(不能只写 ~)')
        const mod = await importModule()
        if (await abandonIfStale()) return false
        const getLlama = mod?.getLlama
        if (typeof getLlama !== 'function') throw new Error('运行时缺少 getLlama')
        llama = await getLlama({ gpu: wantGpu ? 'auto' : false })
        if (await abandonIfStale()) return false
        model = await llama.loadModel({ modelPath })
        if (await abandonIfStale()) return false
        if (typeof model?.createRankingContext !== 'function') {
          throw new Error('该模型/运行时不支持 ranking context')
        }
        context = await model.createRankingContext({ contextSize })
        if (await abandonIfStale()) return false
        // 预热一次固定短对，把首轮 kernel 编译成本放在加载阶段；不记录任何用户内容。
        if (typeof context?.rankAll !== 'function') throw new Error('ranking context 缺少 rankAll')
        const warmScores = await context.rankAll('warmup', ['warmup'], { onOverflow: 'maxChunk' })
        if (!Array.isArray(warmScores) || warmScores.length !== 1 || !Number.isFinite(Number(warmScores[0]))) {
          throw new Error('重排预热返回无效分数')
        }
        if (await abandonIfStale()) return false
        let devices = []
        try {
          devices = typeof llama.getGpuDeviceNames === 'function' ? await llama.getGpuDeviceNames() : []
        } catch {
          // 设备名只用于展示/诊断，拿不到不影响重排本身。
          devices = []
        }
        // 取设备名也是 await：发布前做**同步** stale 检查（不能 await 一个 async 检查函数，
        // 否则微任务间隙仍会让 dispose 插进来），通过后同一同步段发布 ready。
        if (stale(myGen)) {
          await releaseLocals()
          return false
        }
        backend.devices = Array.isArray(devices) ? devices.map((x) => String(x)) : []
        backend.kind = wantGpu ? 'gpu' : 'cpu'
        llamaInstance = llama
        modelInstance = model
        rankingContext = context
        status = 'ready'
        return true
      } catch (error) {
        if (stale(myGen)) {
          await releaseLocals()
          return false
        }
        status = 'failed'
        failure = `本地重排加载失败:${error?.message ?? error}`
        noteDegraded('rerank-load-failed')
        logger?.info?.(`memory: ${failure}(模型=${modelPath || rawPath})`)
        await releaseLocals()
        await releaseLocal()
        return false
      } finally {
        loadPromise = null
      }
    })()
    return loadPromise
  }

  async function withDeadline(task, timeoutMs) {
    if (!(timeoutMs > 0)) return TIMEOUT
    let timer = null
    try {
      return await Promise.race([
        task,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(TIMEOUT), timeoutMs)
          if (typeof timer?.unref === 'function') timer.unref()
        }),
      ])
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  return {
    get enabled() {
      return enabled && !disposed
    },
    isReady: () => enabled && !disposed && status === 'ready',
    load: () => loadModel(),
    async warm() {
      if (!enabled || disposed) return false
      await loadModel()
      return !disposed && status === 'ready'
    },
    lastFailure: () => failure,
    describe: () => ({
      status,
      failure,
      modelPath,
      contextSize,
      timeoutMs: configuredTimeout,
      backend: { ...backend },
    }),
    /**
     * 给候选正文打分。成功返回 `{ scores, elapsedMs }`；未就绪/忙/超时/失败返回 null。
     * 返回顺序与 docs 一一对应；绝不把无效分数交给排序层，也不排队积压请求。
     */
    async rank(query, docs, { timeoutMs = configuredTimeout } = {}) {
      if (!enabled || disposed || status !== 'ready') return null
      if (!Array.isArray(docs)) return null
      if (docs.length === 0) return { scores: [], elapsedMs: 0 }
      if (inFlight) return null
      const ctxAtCall = rankingContext
      const myGen = generation
      if (ctxAtCall === null) return null
      const startedAt = Date.now()
      const myToken = ++requestSeq
      activeToken = myToken
      inFlight = true
      const task = (async () => {
        try {
          if (stale(myGen) || rankingContext !== ctxAtCall) return null
          const raw = await ctxAtCall.rankAll(query, docs, { onOverflow: 'maxChunk' })
          if (stale(myGen) || rankingContext !== ctxAtCall) return null
          if (!Array.isArray(raw) || raw.length !== docs.length) {
            const error = new Error(`重排返回数量不符 ${Array.isArray(raw) ? raw.length : typeof raw}/${docs.length}`)
            error.safeForLog = true
            throw error
          }
          const scores = raw.map((value) => Number(value))
          if (scores.some((value) => !Number.isFinite(value))) {
            const error = new Error('重排返回了非有限分数')
            error.safeForLog = true
            throw error
          }
          // 只让当前有效请求的成功清掉旧失败；已超时的迟到结果不碰共享状态。
          if (activeToken === myToken) failure = ''
          return scores
        } catch (error) {
          // 超时/释放后作废的旧任务晚到失败：不写 failure、不记降级账、不打日志。
          if (activeToken === myToken && !stale(myGen)) {
            // 推理错误可能夹带输入片段：只记安全固定文案或错误类型，不记查询/正文。
            const detail = error?.safeForLog === true
              ? error.message
              : (typeof error?.name === 'string' && error.name !== '' ? error.name : 'Error')
            failure = `本地重排失败(本轮不注入):${detail}`
            noteDegraded('rerank-query-failed')
            logger?.info?.(`memory: ${failure}`)
          }
          return null
        } finally {
          inFlight = false
        }
      })()
      const result = await withDeadline(task, Number.isFinite(timeoutMs) ? timeoutMs : configuredTimeout)
      if (result === TIMEOUT) {
        if (activeToken === myToken) activeToken = 0
        const now = Date.now()
        if (now - lastTimeoutLogMs >= 60_000) {
          lastTimeoutLogMs = now
          logger?.info?.(`memory: 本地重排超时(${now - startedAt}ms > ${timeoutMs}ms)，本轮不注入`)
        }
        return null
      }
      if (result === null || disposed) return null
      return { scores: result, elapsedMs: Date.now() - startedAt }
    },
    async dispose() {
      if (disposed) {
        loadPromise = null
        return
      }
      disposed = true
      generation += 1
      activeToken = 0
      loadPromise = null
      status = 'disposed'
      await releaseLocal()
    },
  }
}
