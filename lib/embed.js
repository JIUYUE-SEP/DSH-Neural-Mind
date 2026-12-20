/**
 * 向量路(§5):自建 HTTP 通道(无官方接缝),OpenAI 兼容 /embeddings。
 * 凭据走 credentials 服务,进程环境兜底。模型名即指纹:0.7.0 起向量按模型分组存,
 * 换模型后旧模型的向量仍留着(换回去还能用),只是不参与当前模型的检索。
 * 查询路 150ms 内联份额(timeoutMs);重嵌入节流:分批、单并发、批间按上一批耗时自适应让出
 * 0~50ms(§5 v1.8 / P2-B,不再固定空等 1s)。
 */
import { persistVectors, syncCorpus } from './embed-write.js'
import { vectorsOf } from './schema.js'
import { fireAndForget } from './util.js'

/** 自适应分段:≤chunkPlainMaxChars 整条;超出按 chunkSize/chunkOverlap 滑窗。 */
export function chunkText(text, cfg) {
  if (typeof text !== 'string' || text === '') return []
  if (typeof cfg.chunkPlainMaxChars !== 'number' || !Number.isFinite(cfg.chunkPlainMaxChars) || cfg.chunkPlainMaxChars < 0) {
    throw new Error('chunkPlainMaxChars 必须是非负数')
  }
  if (text.length <= cfg.chunkPlainMaxChars) return [text]
  if (!Number.isInteger(cfg.chunkSize) || cfg.chunkSize <= 0) throw new Error('chunkSize 必须是正整数')
  if (!Number.isInteger(cfg.chunkOverlap) || cfg.chunkOverlap < 0 || cfg.chunkOverlap >= cfg.chunkSize) {
    throw new Error('chunkOverlap 必须是非负整数且小于 chunkSize')
  }
  const chunks = []
  let start = 0
  while (start < text.length) {
    const end = Math.min(text.length, start + cfg.chunkSize)
    chunks.push(text.slice(start, end))
    if (end >= text.length) break
    start = end - cfg.chunkOverlap
  }
  return chunks
}

/** 重嵌入批间让出的上限(毫秒)。 */
export const REEMBED_PAUSE_MAX_MS = 50
/** 让出时长 = 上一批耗时 × 这个比例,再封顶。 */
const REEMBED_PAUSE_RATIO = 0.1

/**
 * 上一批耗时 → 批间让出(毫秒),恒在 `[0, REEMBED_PAUSE_MAX_MS]`。
 *
 * 旧实现是固定 1 秒:`reembedBatchSize=64` 时 10k 条 = 157 批 × 1s ≈ 157s 纯空等,
 * 且这段时间没有任何背压意义(真正的单并发已由 `running` 标志保证)。改成按上一批
 * 耗时自适应:快批直接 0ms 让出,慢批最多让 50ms,给注入查询/面板请求一个插入窗口,
 * 又不把吞吐还回去。纯函数,便于单测钉住边界。
 */
export function reembedPauseMs(batchElapsedMs) {
  if (!Number.isFinite(batchElapsedMs) || batchElapsedMs <= 0) return 0
  return Math.min(REEMBED_PAUSE_MAX_MS, Math.max(0, Math.round(batchElapsedMs * REEMBED_PAUSE_RATIO)))
}

export function cosine(a, b) {
  // 普通数组与数值 typed array 都可参与点积；二进制实验缓存解出 Float32Array，不再为此复制成 JS 数组。
  const usable = (v) => (Array.isArray(v) || ArrayBuffer.isView(v)) && typeof v.length === 'number'
  if (!usable(a) || !usable(b) || a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  if (na === 0 || nb === 0) return 0
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

/**
 * @param deps { cfg: config.semanticSearch + 分段参数, ctx, logger, audit }
 */
export function createEmbedder({ cfg, chunkCfg, ctx, logger, audit }) {
  let lastFailure = ''
  /** 已观测到的向量维度:首次成功响应后确定,用于"端点换模型但 modelId 没改"的防呆。 */
  let dimension = null

  async function resolveKey() {
    if (cfg.apiKeyEnv === '') return undefined
    // §8 v2.0:apiKeyEnv 是 credentials 的**引用名**,语法是 `/^[A-Za-z_][A-Za-z0-9_]*$/`
    // (与宿主 `isCredentialRefName` 同判据)。宿主 `resolve()` 对语法外的名字**不抛**——
    // 官方口径是"读作未设置";这里先自查是为了不做一次注定落空的异步查找,并让"填错了"
    // 明确落到进程环境兜底,而不是静默停在"凭据缺席 → 向量路降级"。
    // 不缓存:用户可能先点一次“测试连接”看到缺密钥,再去 credentials 文件里补;
    // 缓存 undefined 会让补上的 key 一直不生效,必须重启插件。宿主 credentials
    // 是内存快照解析,逐次读取的成本可以忽略。
    const name = cfg.apiKeyEnv
    const credentials = ctx.get('credentials')
    if (credentials !== undefined && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      try {
        const hit = await credentials.resolve(name)
        if (hit !== undefined && typeof hit.value === 'string' && hit.value !== '') return hit.value
      } catch (error) {
        logger.info(`memory: 凭据解析失败(${name}): ${error?.message ?? error}`)
      }
    }
    return process.env[name]
  }

  /**
   * `semanticSearch.enabled` 是总开关:关掉后不得加载、调用、写向量。
   * 显式 `probe()`(面板「测试连接」)是唯一允许绕过它的入口——用户亲手点的连通性测试
   * 只发固定短文本,不自动触发,也不读取/写入任何记忆。
   */
  const isEnabled = () => cfg.enabled === true
  /** 端点是否配全(与凭据无关的那部分)。 */
  function configured() {
    return isEnabled() && cfg.baseUrl !== '' && cfg.modelId !== ''
  }

  // ── 降级计数(§5"降级率供校准"):按原因聚合后写一条审计,不逐次刷屏 ──────────
  // 阈值 10 次 或 距上次落账 5 分钟;首次降级立即落一条(否则"到底有没有走向量路"无从判断)。
  const degraded = new Map()
  let sinceFlush = 0
  let lastFlushMs = 0
  function note(reason) {
    degraded.set(reason, (degraded.get(reason) ?? 0) + 1)
    sinceFlush += 1
    const now = Date.now()
    if (sinceFlush >= 10 || now - lastFlushMs >= 300_000) flush(now)
  }
  function flush(now) {
    if (degraded.size === 0 || audit === undefined) return
    const detail = `model=${cfg.modelId === '' ? '(未配)' : cfg.modelId} ${[...degraded]
      .map(([reason, count]) => `${reason}=${count}`).join(' ')}`
    degraded.clear()
    sinceFlush = 0
    lastFlushMs = now
    fireAndForget(audit.write('embed-degraded', detail), logger, 'memory: 降级审计')
  }

  async function available() {
    if (!configured()) return false
    const key = await resolveKey()
    if (key !== undefined) return true
    if (cfg.apiKeyOptional === true) return true
    // 配好了端点却没凭据:向量路静默关闭。这条最容易踩,记进降级账(否则表现是"配了没用")
    lastFailure = `缺少 embedding 凭据(apiKeyEnv=${cfg.apiKeyEnv === '' ? '(空)' : cfg.apiKeyEnv})`
    note('no-key')
    return false
  }

  /** POST {baseUrl}/embeddings;失败返回 null(此后本轮检索不召回,不打扰聊天)。 */
  async function callEmbeddings(texts, timeoutMs, { explicitProbe = false } = {}) {
    lastFailure = ''
    if (!isEnabled() && explicitProbe !== true) {
      lastFailure = '向量路已关闭(semanticSearch.enabled=false)'
      return null
    }
    const key = await resolveKey()
    if (key === undefined && cfg.apiKeyOptional !== true) {
      lastFailure = `缺少 embedding 凭据(apiKeyEnv=${cfg.apiKeyEnv === '' ? '(空)' : cfg.apiKeyEnv})`
      note('no-key')
      return null
    }
    const url = `${cfg.baseUrl.replace(/\/+$/, '')}/embeddings`
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...key === undefined ? {} : { authorization: `Bearer ${key}` },
        },
        body: JSON.stringify({ model: cfg.modelId, input: texts }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!res.ok) {
        lastFailure = `embedding HTTP ${res.status}`
        logger.info(`memory: embedding HTTP ${res.status}(本轮检索不召回)`)
        note(`http-${res.status}`)
        return null
      }
      const body = await res.json()
      const data = body?.data
      if (!Array.isArray(data) || data.length !== texts.length) {
        lastFailure = 'embedding 响应 data 形状不符'
        note('shape')
        return null
      }
      const vectors = data.map((d) => (Array.isArray(d?.embedding) ? d.embedding : null))
      // 维度防呆(§5):空向量、同批内不等长都算形状不符;**跨响应维度变化**意味着端点换了模型
      // 但 modelId 没改——此时绝不能把两种维度的向量混用:cosine() 对不等长会静默返回 0,
      // 外在表现只是"向量路突然聋了",没有任何告警。这里当场作废本次 embed 并记账(本轮不召回)。
      const first = vectors[0]
      if (first === null || first === undefined || first.length === 0) {
        lastFailure = 'embedding 响应 data 形状不符'
        note('shape')
        return null
      }
      if (!vectors.every((v) => Array.isArray(v) && v.length === first.length)) {
        lastFailure = 'embedding 响应内维度不一致'
        note('shape')
        return null
      }
      if (dimension === null) {
        dimension = first.length
      } else if (dimension !== first.length) {
        lastFailure = `embedding 维度变化(${dimension} → ${first.length}):端点换了模型但 modelId 仍是 ${cfg.modelId};请同步 modelId,旧向量会按指纹重嵌入`
        logger.info(`memory: ${lastFailure}(本次检索不召回)`)
        note('dim-mismatch')
        return null
      }
      return vectors
    } catch (error) {
      // 超时/网络失败:静默降级(只记账,不打扰聊天)
      const name = error?.name
      const reason = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network'
      lastFailure = `embedding ${reason === 'timeout' ? '超时' : '网络错误'}: ${error?.message ?? error}`
      note(reason)
      return null
    }
  }

  return {
    /** 指纹:换模型后旧向量作废(§1)。 */
    model: cfg.modelId,
    /** 当前是否启用(`semanticSearch.enabled=true`);路由据此不把已关闭的后端当可用路。 */
    get enabled() {
      return isEnabled()
    },
    available,
    /** 已观测到的向量维度(首次成功响应后确定;null = 尚未观测)。 */
    dimension: () => dimension,
    /** 最近一次失败的可读原因(记忆页健康检查用;成功调用会清空)。 */
    lastFailure: () => lastFailure,
    /**
     * 检索侧发现"库中向量维度与当前端点不符"时用它记账:复用同一降级账(按原因计数 + 节流落审计),
     * 不另造一套审计噪声源。
     */
    noteDegraded: (reason) => note(reason),
    /** 查询路:内联预算内(默认 150ms);超时/失败 → null,调用方据此本轮不召回。 */
    async embedQuery(text) {
      const vectors = await callEmbeddings([text], cfg.timeoutMs)
      return vectors?.[0] ?? null
    },
    /** 写入路:批量一次调用(token 总量与不分段相同);失败静默。 */
    async embedChunks(text) {
      const pieces = chunkText(text, chunkCfg)
      if (pieces.length === 0) return undefined
      const vectors = await callEmbeddings(pieces, 30_000)
      if (vectors === null || vectors.some((v) => v === null)) return undefined
      return pieces.map((piece, i) => ({ text: piece, embedding: vectors[i] }))
    },
    /**
     * 预热:发一次极小的真实调用,把模型拉进显存(本地服务多为懒加载)。
     * 预算独立且宽松——冷加载几秒到几十秒,不能按查询路那 150ms 算;
     * 失败照常进降级账,不抛错。
     */
    async warm(timeoutMs = 60_000) {
      if (!(await available())) return false
      const vectors = await callEmbeddings(['warmup'], timeoutMs)
      return vectors !== null && vectors[0] !== null
    },
    /**
     * 记忆页“测试连接”:发一条极短文本,返回模型/维度/延迟或可读错误。
     * 不改任何记忆;失败也不会让聊天降级(只是本次探针失败)。
     */
    async probe(timeoutMs = 10_000) {
      if (cfg.baseUrl === '' || cfg.modelId === '') {
        return { ok: false, error: '向量路未配置:需要同时填 baseUrl/modelId(以及 enabled)' }
      }
      if (isEnabled() && !(await available())) {
        return { ok: false, error: lastFailure || '向量路不可用' }
      }
      const started = Date.now()
      // 显式探针允许在 enabled=false 时使用:只测连通性,发固定短文本,绝不由任何自动路径调用。
      const vectors = await callEmbeddings(['memory embedding connectivity test'], timeoutMs, { explicitProbe: true })
      const latencyMs = Date.now() - started
      if (vectors === null || !Array.isArray(vectors[0]) || vectors[0].length === 0) {
        return { ok: false, error: lastFailure || 'embedding 调用失败', latencyMs }
      }
      return {
        ok: true,
        model: cfg.modelId,
        dimensions: vectors[0].length,
        latencyMs,
      }
    },
  }
}

/**
 * 换模型重嵌入(§5 v1.8 节流):后台分批、单并发、串行延迟调度;
 * 完成前向量路对指纹不符的记录天然降级(检索侧按 fingerprint 跳过)。
 *
 * 0.7.0 P4 起改成**按后端逐路补缺**:`router.targets(workspaceId)` 说这个工作区该有哪几套
 * 向量(隐私 = 只有内置;公开 = 外部 + 内置),这里只补缺的那几组、一次只写一组模型键。
 * 两条由此修掉的旧行为:
 *  - 隐私工作区的记录不再被**整体跳过**。此前 skip 的后果是内置单路下隐私记忆一条向量
 *    都没有(纯向量单路 = 永远搜不到),那是 bug 不是保护。
 *  - 公开工作区的记录缺内置那一套时也会被补上,否则隐私工作区里用内置模型查询时,
 *    别的项目的公开记忆静默不可见(D8)。
 *
 * 安全性由 `router.targets()` 单点决定:隐私工作区的 targets 里**没有外部后端**,
 * 所以这里不可能把隐私正文发出去。不要在本地另写一套隐私判定——两套判定迟早不一致。
 */
export function createReembedder({ store, router, cfg, logger, schedule, search, audit, pause, onKick }) {
  let running = false

  /** 这个后端缺这条记录的向量,或那一组的维度与后端已观测维度不符。 */
  function needsLane(record, backend) {
    const held = vectorsOf(record, backend.model)
    // 「缺这个模型的向量」也算待重嵌入:换模型后记录里可能还留着旧模型的向量,但它不能
    // 参与这次的比较;纯向量单路没有关键词兜底,漏判就是整库静默查不到。
    if (held === undefined || held.chunks.length === 0) return true
    // 维度防呆:modelId 没变但库里向量维度与端点不符时也要重算——否则这些向量永远算不出分
    // (cosine 对不等长静默返回 0)。0.7.0 起一条记录可并存多个模型,**只量这个后端自己的**
    // 那一组;别的模型维度不同是正常现象,不能拿来当"陈旧"的证据。
    const knownDim = typeof backend.dimension === 'function' ? backend.dimension() : null
    return knownDim !== null && held.dim !== knownDim
  }

  async function run() {
    if (running) return
    if (!(await router.available())) return
    if (!Number.isInteger(cfg.reembedBatchSize) || cfg.reembedBatchSize <= 0) {
      throw new Error('reembedBatchSize 必须是正整数')
    }
    running = true
    try {
      // 同一工作区的"该写哪几路"在一次运行里是稳定的(router 这一代不会变);
      // 743 条记录逐条问一次可用性会把 HTTP 后端的凭据解析重复上千遍,缓存一下。
      const lanesByWorkspace = new Map()
      const lanesFor = async (workspaceId) => {
        const key = workspaceId ?? ''
        if (!lanesByWorkspace.has(key)) lanesByWorkspace.set(key, await router.targets(key))
        return lanesByWorkspace.get(key)
      }
      const missingModelsFor = async (record) => {
        const models = []
        for (const backend of await lanesFor(record.workspaceId)) {
          if (needsLane(record, backend)) models.push(backend.model)
        }
        return models
      }

      const pending = []
      for (const [id, record] of store.memories.entries()) {
        if (record.hidden === true || record.status === 'archived') continue
        const models = await missingModelsFor(record)
        if (models.length > 0) pending.push({ table: store.memories, ref: 'mem', id, models })
      }
      for (const [id, entry] of store.hotbuffer.entries()) {
        if (entry.hidden === true) continue
        const models = await missingModelsFor(entry)
        if (models.length > 0) pending.push({ table: store.hotbuffer, ref: 'hot', id, models })
      }
      let skipped = 0
      let droppedLanes = 0
      for (let i = 0; i < pending.length; i += cfg.reembedBatchSize) {
        const batchStartedAt = Date.now()
        const batch = pending.slice(i, i + cfg.reembedBatchSize)
        for (const item of batch) {
          // TOCTOU:快照之后记录可能被 hidden/归档/digested;发送前重新读。
          const current = item.ref === 'mem' ? store.memories.get(item.id) : store.hotbuffer.get(item.id)
          if (current === undefined
            || current.hidden === true
            || (item.ref === 'mem' && current.status === 'archived')
            || (item.ref === 'hot' && current.digested === true)) {
            skipped += 1
            continue
          }
          // 双路下的 TOCTOU:**重新问一次**该工作区现在该走哪几路。记录在快照后被改成隐私
          // 工作区时,外部那一路必须当场消失——这是隐私合同在重嵌入路径上的落点。
          const allowed = new Map((await router.targets(current.workspaceId)).map((backend) => [backend.model, backend]))
          let updated = null
          for (const model of item.models) {
            const backend = allowed.get(model)
            if (backend === undefined) {
              droppedLanes += 1
              continue
            }
            const chunks = await backend.embedChunks(current.content)
            if (chunks === undefined) continue
            // 只写这一个模型的那一组,其它模型已有的向量原样保留(换回旧模型时还能直接用)。
            // 这里**先不同步语料**:多后端要等一条记录的所有路都写完,收尾处统一同步一次。
            const next = await persistVectors({
              store,
              search,
              table: item.table,
              ref: item.ref,
              id: item.id,
              model: backend.model,
              chunks,
              logger,
              sync: false,
            })
            if (next === undefined) continue
            updated = next
          }
          if (updated === null) continue
          // store 成功后才同步 corpus;hot 的 upsertHot 会自行处理 digested/hidden。
          syncCorpus({ search, ref: item.ref, record: updated })
        }
        if (i + cfg.reembedBatchSize < pending.length) {
          // 批间让出(0~REEMBED_PAUSE_MAX_MS),取代固定 1s 空等:等待时长跟上一批耗时走,
          // 给注入查询/面板请求一个插入窗口。查询走的是另一条队列/另一套上下文(内置路),
          // 本来就不会排在回填后面;这里让出的是**事件循环**,让同一进程的其它请求有执行机会。
          // `pause` 仅供测试注入:默认走 `schedule`(生产是 setTimeout)。
          const pauseMs = reembedPauseMs(Date.now() - batchStartedAt)
          await new Promise((resolve) => (
            typeof pause === 'function' ? pause(resolve, pauseMs) : schedule(resolve, pauseMs)
          ))
        }
      }
      if (skipped > 0 || droppedLanes > 0) {
        const parts = []
        if (skipped > 0) parts.push(`跳过 ${skipped} 条(快照后被 hidden/归档/digested)`)
        if (droppedLanes > 0) parts.push(`作废 ${droppedLanes} 路(记录在运行中变成隐私工作区,或该后端已不可用)`)
        await audit?.write('reembed-skipped', `重嵌入${parts.join(';')}`)
        logger.info(`memory: 重嵌入${parts.join(';')}`)
      }
      if (pending.length > 0) logger.info(`memory: 重嵌入完成,共 ${pending.length} 条`)
    } finally {
      running = false
    }
  }

  return {
    /** 空闲时调用;已在跑则跳过。 */
    kick() {
      fireAndForget(run(), logger, 'memory: 重嵌入')
      if (typeof onKick === 'function') {
        // 主题笔记由自己的结构化分块/版本戳逻辑补嵌;统一由这里(启动后端就绪、维度异常、换模型)拉起。
        fireAndForget(Promise.resolve().then(() => onKick()), logger, 'memory: 主题笔记重嵌入')
      }
    },
  }
}
