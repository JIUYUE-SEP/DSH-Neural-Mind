/**
 * 检索(§5,2026-12-21 用户决定):记忆只有一套机制——embedding 粗召回 → **本地**交叉编码器
 * 重排打分定序 → 唯一注入门槛看重排分(`rerank.injectMinRelevance`,默认 0.001,0=关闭)。
 * embedding 只按余弦排序取前 candidateMultiplier×limit 条候选,不再拿余弦卡注入;重排是必需组件,
 * 未配置/未就绪/关闭/超时/忙/失败/预算不足一律 fail-closed(自动注入本轮 0,语义召回返回
 * null 或明确不可用的诊断),不回退余弦、RRF、BM25 或字面匹配;不调用外部或 LLM 服务。
 * 仅显式时效意图才用完整时间衰减，最终名额按来源递减(2026-12-17)。
 *
 * 检索池:未消化 L0 + 生效主题笔记;hidden 全域不可见,archived 仅 owner/显式入口可见,
 * 消化后 L0 退出检索池(§1)。硬过滤(§5.4):privateWorkspaces / sensitive 不跨域 /
 * 本会话 L0 与尚未被压缩的提炼 L2 排除(仅 inject 用途)。检索范围:自动注入默认**同工作区优先**、可注入集合为空
 * 才回退全池(§16.11.1);手动 recall / 记忆页仍是全池显式搜索。workspace 同时参与排序与边界判断。
 * 例外是**主人视角**(记忆页 purpose:'owner'):除 hidden 外全池可见(归档 / 隐私 /
 * sensitive 都在),且语义查询走路由的显式主人入口(不把隐私正文的查询发外部)。
 *
 * 职责边界(2026-11-26 拆分,只为搬代码,不改行为):
 *  - "能不能看到" → `lib/access.js`(**隐私合同唯一实现处**;硬过滤、同域判定与 owner
 *    视角全在那边,本文件不再自带一份过滤);
 *  - 注入素材(最近用户文本)→ `lib/inject-material.js`;
 *  - 本文件只剩:语料池维护、向量打分与排序、检索结果形状。
 */
import { canAccess as canAccessRecord, eligible, sameKnownWorkspace } from './access.js'
import { cosine } from './embed.js'
import { recentUserTexts as recentUserTextsOf } from './inject-material.js'
import { computeFinalScore, hasRecencyIntent, selectDiverseHits } from './rank.js'
import { vectorsOf } from './schema.js'
import { makeExcerpt, normalizeEntity, normalizeForMatch } from './text.js'

/** 诊断输出的分数保留 4 位小数(与 eval/面板展示同口径)。 */
const round4 = (value) => Math.round(value * 10_000) / 10_000

/** 默认检索策略：重排分决定排序相关性,只在显式时效意图下启用完整衰减,最终名额按来源递减。 */
export const DEFAULT_RETRIEVAL_POLICY = Object.freeze({
  timeMode: 'intent', diversityPenalty: 0.9,
})

/**
 * 不走相关性打分的两路(list / literal)共用的排序列:
 * `eventTime`(缺则 `createdAt`)降序,其次 `importance` 降序。
 * 字面检索必须与 filter-only `list()` 同序——分开抄两遍迟早会漂。
 */
function byRecencyDesc(a, b) {
  const at = Date.parse(a.record.eventTime ?? a.record.createdAt)
  const bt = Date.parse(b.record.eventTime ?? b.record.createdAt)
  return (Number.isNaN(bt) ? 0 : bt) - (Number.isNaN(at) ? 0 : at)
    || (b.record.importance ?? 0) - (a.record.importance ?? 0)
}

/** L0 条目参与排序时的归一化(无证据、无分类,按新鲜记录计)。 */
function hotAsRankable(entry) {  return {
    evidence: [],
    importance: 5,
    createdAt: entry.createdAt,
    workspaceId: entry.workspaceId,
    status: 'active',
  }
}

/**
 * @param deps { cfg: 完整配置, rankCfg: decay+scoring 合并, embedder: createEmbedRouter 实例
 *               (旧单路 embedder 也兼容), logger }
 */
export function createSearch({ cfg, rankCfg, embedder, reranker = null, logger, turns, onVectorMismatch, retrievalPolicy = {} }) {
  const policy = { ...DEFAULT_RETRIEVAL_POLICY, ...retrievalPolicy }
  if (retrievalPolicy !== null && typeof retrievalPolicy === 'object' && Object.hasOwn(retrievalPolicy, 'relevance')) {
    throw new Error('语义检索只有一条路(embedding 粗召回 + 本地重排),不再接受 relevance 排序策略选择')
  }
  if (!['full', 'none', 'intent'].includes(policy.timeMode)) throw new Error(`未知时间排序模式: ${policy.timeMode}`)
  /** @type Map<string, { ref: 'mem' | 'hot', record: object }> */
  const corpus = new Map()
  /** 最近一次语义检索不可用的原因(手动召回/注入提示用,不存正文)。 */
  let lastFailure = ''

  // 维度防呆(§5):库中向量维度与当前端点不符时的告警与自愈节流。
  // 发现即记账(复用 embed-degraded)并触发一次重嵌入;日志/kick 5 分钟内不重复刷
  // (重嵌入自身有 running 闸,kick 只是"有人需要他跑"的信号)。
  const DIM_MISMATCH_LOG_MS = 300_000
  let lastDimMismatchMs = 0
  /** 最近一次"外部回落内置"的日志时刻(§5 P4:回落要留痕,但不逐轮刷屏)。 */
  let lastFallbackLogMs = 0
  function reportDimMismatch(count, model) {
    // 记账要记在**用来比较的那个模型**的账上:双路时可能是内置也可能是外部。
    embedder.noteDegraded?.('dim-mismatch', model)
    const now = Date.now()
    if (now - lastDimMismatchMs < DIM_MISMATCH_LOG_MS) return
    lastDimMismatchMs = now
    logger?.info?.(`memory: 库中向量维度与当前端点不符(${count} 段,模型=${model || '(未知)'}),已跳过并记账;触发重嵌入自愈(若端点换了模型,请同步 modelId)`)
    onVectorMismatch?.()
  }

  // ── 语料维护 ──────────────────────────────────────────────────────────────

  /**
   * 向量路是否可用(§5 2026-11-24 裁决,纯向量单路):注入 / 召回 / 工具在检索前先问它。
   * 不可用即不召回——没有第二条召回通道可以兜底。
   */
  async function vectorAvailable() {
    try {
      return await embedder.available()
    } catch (error) {
      logger?.info?.(`memory: 向量路可用性判定失败: ${error?.name ?? 'Error'}`)
      return false
    }
  }

  /** 重排是否可用的唯一判据:没有模型/未就绪/加载失败/被关闭都不允许改用余弦。 */
  function rerankState() {
    const rerankCfg = cfg.rerank ?? {}
    if (rerankCfg.enabled === false) return { ready: false, code: 'rerank-disabled', reason: '本地重排已关闭，记忆检索当前不可用' }
    const path = typeof rerankCfg.modelPath === 'string' ? rerankCfg.modelPath.trim() : ''
    if (path === '') return { ready: false, code: 'rerank-missing', reason: '还没有在模型面板下载并选用本地重排模型' }
    if (reranker === null || typeof reranker?.isReady !== 'function') {
      return { ready: false, code: 'rerank-missing', reason: '本地重排模型尚未加载或不可用' }
    }
    let ready = false
    try {
      ready = reranker.isReady() === true
    } catch (error) {
      logger?.info?.(`memory: 本地重排就绪检查失败(本轮不注入): ${error?.name ?? 'Error'}`)
      return { ready: false, code: 'rerank-failed', reason: '本地重排状态检查失败' }
    }
    if (!ready) {
      let desc = {}
      try {
        desc = typeof reranker.describe === 'function' ? (reranker.describe() ?? {}) : {}
      } catch (error) {
        logger?.info?.(`memory: 本地重排状态读取失败(本轮不注入): ${error?.name ?? 'Error'}`)
        desc = { status: 'failed', failure: '本地重排状态读取失败' }
      }
      const status = typeof desc?.status === 'string' ? desc.status : ''
      const failure = typeof desc?.failure === 'string' ? desc.failure : ''
      if (status === 'failed') return { ready: false, code: 'rerank-failed', reason: failure || '本地重排加载失败' }
      if (status === 'disabled') return { ready: false, code: 'rerank-disabled', reason: '本地重排未启用或模型路径为空' }
      if (status === 'loading' || status === 'idle') return { ready: false, code: 'rerank-loading', reason: '本地重排模型正在加载(未就绪)' }
      return { ready: false, code: 'rerank-unavailable', reason: failure || '本地重排模型未就绪' }
    }
    return { ready: true, code: '', reason: '' }
  }

  /** embedding 与重排都就绪才算语义检索可用(供注入/工具/API 的 fail-closed 提示)。 */
  async function semanticStatus() {
    let embOk = false
    try {
      embOk = await embedder.available()
    } catch (error) {
      logger?.info?.(`memory: 向量路可用性判定失败: ${error?.name ?? 'Error'}`)
      embOk = false
    }
    if (!embOk) {
      let reason = ''
      try {
        reason = typeof embedder?.lastFailure === 'function' ? String(embedder.lastFailure() ?? '') : ''
      } catch {
        // 取最近失败原因本身出错只回退通用提示,不掩盖不可用。
        reason = ''
      }
      return { ready: false, kind: 'embedding', code: 'embedding-unavailable', reason: reason || 'embedding 向量后端未配置或不可用' }
    }
    const state = rerankState()
    if (!state.ready) return { ready: false, kind: 'rerank', code: state.code, reason: state.reason }
    return { ready: true, kind: 'ready', code: '', reason: '' }
  }

  function upsertMemory(record) {
    // 检索语料只收现行主题笔记。行为律法、SOUL 提议都不是记忆;旧式事件/未决(含仍留在
    // 旧存储表里的历史行)已退役,绝不能再进入语料或 owner/工具检索。
    if (record?.kind !== 'note') {
      removeMemory(record.id)
      return
    }
    if (record.hidden === true || record.status !== 'active') {
      removeMemory(record.id)
      return
    }
    corpus.set(record.id, { ref: 'mem', record })
  }

  function removeMemory(id) {
    corpus.delete(id)
  }

  function upsertHot(entry) {
    if (entry.digested || entry.hidden === true) {
      removeHot(entry.id)
      return
    }
    corpus.set(entry.id, { ref: 'hot', record: entry })
  }

  function removeHot(id) {
    corpus.delete(id)
  }

  function rebuild(memories, hotEntries, notes = []) {
    corpus.clear()
    for (const record of memories) upsertMemory(record)
    for (const entry of hotEntries) upsertHot(entry)
    for (const note of notes) upsertMemory(note)
  }

  /** 本会话 L0 被压缩 shadow 的事件 seq 集(§4.2 解禁):compaction/* 事件经 inject 侧写入;按会话数封顶。 */
  const shadowedBySession = new Map()
  function markShadowed(sessionId, seqs) {
    let set = shadowedBySession.get(sessionId)
    if (set === undefined) {
      if (shadowedBySession.size >= 50) shadowedBySession.delete(shadowedBySession.keys().next().value)
      set = new Set()
      shadowedBySession.set(sessionId, set)
    }
    for (const s of seqs) set.add(s)
  }

  /**
   * 单条可见消息是否被压缩 shadow：只认它自己的事件 seq，不再拿整轮区间外推。
   * 没有 seq 的普通/旧式消息无法定位到被折叠的具体消息，不按区间误删。
   */
  function isMessageShadowed(message, sessionId) {
    const set = shadowedBySession.get(sessionId)
    if (set === undefined || set.size === 0 || message === null || typeof message !== 'object') return false
    return typeof message.seq === 'number' && set.has(message.seq)
  }

  /**
   * 整轮原始记录（L0 `startSeq/endSeq` 或派生记忆 `sourceRange`）是否已完整被压缩折叠。
   *
   * 宿主 compaction 的 `shadowedSeqs` 只列 surface 消息的 seq，不含 turn/start、turn/end；
   * 所以不能再拿整轮区间“任一重叠”当整轮已折叠，那会在只折叠半轮时提前放开整轮原文。
   * 真实 TurnTracker 只在区间恰好完整对应一个仍缓存的已完成回合时，才给出该回合全部
   * surface 消息：集合非空且每条都被 shadow 才算完整覆盖。跨多个回合、命中已被缓存淘汰/
   * 丢弃的回合、旧缓存包缺位置信息或范围不精确对应任何完整回合时一律保守返回 false
   * （整轮原文/派生记忆暂不解禁）。仅当外部传入的是没有该查询能力的轻量替身时，保留旧的
   * 区间重叠口径以兼容既有调用方。
   */
  function isRecordShadowed(record, sessionId) {
    const set = shadowedBySession.get(sessionId)
    if (set === undefined || set.size === 0 || record === null || typeof record !== 'object') return false
    const startSeq = record?.startSeq ?? record?.sourceRange?.startSeq
    const endSeq = record?.endSeq ?? record?.sourceRange?.endSeq
    if (typeof startSeq === 'number' && typeof endSeq === 'number') {
      const lo = Math.min(startSeq, endSeq)
      const hi = Math.max(startSeq, endSeq)
      if (typeof turns?.surfaceSeqsInRange === 'function') {
        const known = turns.surfaceSeqsInRange(sessionId, lo, hi)
        if (!Array.isArray(known) || known.length === 0) return false
        return known.every((seq) => typeof seq === 'number' && set.has(seq))
      }
      if (set.has(startSeq) && set.has(endSeq)) return true
      for (const seq of set) {
        if (typeof seq === 'number' && seq >= lo && seq <= hi) return true
      }
      return false
    }
    return typeof record?.seq === 'number' && set.has(record.seq)
  }

  // ── 候选资格(硬过滤)──────────────────────────────────────────────────────
  //
  // 判定实现在 `lib/access.js`(隐私合同唯一实现处),这里只负责把**本实例的两样东西**接进去:
  //   - `cfg`:隐私配置面(`privateWorkspaces` / `sensitiveNoCross`);
  //   - `isRecordShadowed`:本会话 L0/L2 的压缩 shadow 集(运行期状态,不复制、只传谓词)。
  // 传错或漏传的代价是静默改变可见性,所以两处调用点都显式写出来,不做"默认放行"。

  /**
   * 工具/渲染用的访问判断(实例视图):只回答“这条记录在当前域能否被看到”,不参与检索排序。
   * ID 直达、related 枚举和二次引用共用它;digested L0 仍可由 ID recall(存续语义),
   * 因此这里不套用检索池的 digested 排除。(判定在 access.js,这里只注入本实例的隐私配置。)
   */
  function canAccess(record, ref, opts = {}) {
    return canAccessRecord(record, ref, { ...opts, cfg })
  }

  // ── 检索 ──────────────────────────────────────────────────────────────────

  /**
   * 查询向量(§16.11.1):注入的"同工作区优先 + 回退全池"是**两遍检索**,但查询向量只算一次。
   * 调用方把同一个 `reuse` 缓存对象传给两遍:第一遍算完写进去,第二遍原样复用。
   *
   * 查询向量走路由(§5 P4):隐私工作区 → 内置模型;公开 → 外部优先、失败回落内置。
   * 旧单路 embedder 直接返回 `number[]`,router 返回 `{ vector, model, fellBack, ... }`,
   * 两种形状都认——回落的判定与"该拿哪一组记忆向量"必须来自**同一个后端**,拿错模型键
   * 只会得到一堆静默 0 分(cosine 对跨模型向量没有意义)。
   *
   * 主人视角(记忆页)走显式入口:它看的是全池,没有"当前工作区"可传;隐私策略(只有外部
   * + 配了隐私工作区 → 不外发)在路由里判,这里只认 null(不可用)。
   *
   * @returns {{ vec: number[], model: string } | null} null = 向量路本轮不可用(诚实降级为不召回)
   */
  async function embedQueryVector({ query, current, ownerView, reuse }) {
    if (reuse !== null && reuse !== undefined && reuse.prepared !== undefined && reuse.prepared !== null) {
      return reuse.prepared
    }
    const queryResult = ownerView && typeof embedder.embedQueryForOwner === 'function'
      ? await embedder.embedQueryForOwner(query)
      : await embedder.embedQuery(query, current.workspaceId)
    const legacyVector = Array.isArray(queryResult) ? queryResult : null
    const queryVec = legacyVector ?? (Array.isArray(queryResult?.vector) ? queryResult.vector : null)
    // 查询向量失败(150ms 内联份额超时 / 网络错 / 形状不对)→ **不召回**,调用方诚实提示。
    // 纯向量单路:没有第二条通道可以兜底,也绝不拿别的东西充数。
    if (!Array.isArray(queryVec) || queryVec.length === 0) return null
    const queryModel = legacyVector !== null
      ? embedder.model
      : (typeof queryResult.model === 'string' && queryResult.model !== '' ? queryResult.model : embedder.model)
    // 外部失败改用内置:路由已经决定,这里留一行可诊断日志(节流,不逐轮刷屏)。
    if (legacyVector === null && queryResult.fellBack === true) {
      const now = Date.now()
      if (now - lastFallbackLogMs >= DIM_MISMATCH_LOG_MS) {
        lastFallbackLogMs = now
        logger?.info?.(`memory: 外部向量后端不可用,本次检索的查询向量改由内置模型(${queryModel})生成`)
      }
    }
    const prepared = { vec: queryVec, model: queryModel }
    if (reuse !== null && reuse !== undefined) reuse.prepared = prepared
    return prepared
  }

  /**
   * 检索主体:正常返回 `[{ id, ref, record, score, relevance, parts, hitChunkText? }]` 降序。
   * **抛错语义由外层 `search()` 负责**(收敛成 null)——这里不要自己吞异常。
   *
   * @param opts.workspaceOnly 第一遍检索(§16.11.1):只取 `workspaceId` 相同的记录,
   *   `entity='user'` 的偏好不受此限(关于用户本人的东西到哪都一样)。只对注入路径有意义。
   * @param opts.coldStartTighten 回退全池那一遍传 false:冷启动期不套用收紧,
   *   否则"本地越空越不回退"(§16.11.1)。
   * @param opts.reuse 两遍检索共用的查询向量缓存(见 embedQueryVector)。
   * @param opts.budgetStartedAt 调用方注入回合开始时刻(毫秒):两遍检索共享同一内联预算起点，
   *   回退全池不得重新获得完整重排时间。缺省(直接检索/诊断)才用本遍开始时刻。
   */
  async function searchInner({
    query,
    intentQuery = null,
    nowMs = Date.now(),
    current = { workspaceId: '', sessionId: '' },
    purpose = 'inject',
    timeWindow = null,
    sessionFilter = undefined,
    includeArchived = false,
    limit = cfg.injectMaxItems,
    diagnostics = false,
    timeWindowLane = null,
    workspaceOnly = false,
    coldStartTighten = true,
    reuse = null,
    budgetStartedAt = null,
    excludeIds = null,
  }) {
    const searchStartedAt = Number.isFinite(budgetStartedAt) && budgetStartedAt <= Date.now() ? budgetStartedAt : Date.now()
    const excluded = excludeIds instanceof Set ? excludeIds : new Set(excludeIds ?? [])
    const unavailableDiag = (failure, extra = {}) => ({
      hits: [],
      vectorIds: [],
      cos: {},
      cosExact: {},
      vectorRan: false,
      coldStart: false,
      poolSize: corpus.size,
      gate: null,
      rerank: { active: true, required: true, applied: false, modelCalled: false, reason: failure.code, detail: failure.reason },
      unavailable: failure,
      policy: { ...policy, recencyIntent: false },
      ...extra,
    })
    const failSemantic = (failure, extra = {}) => {
      lastFailure = failure.reason
      return diagnostics ? unavailableDiag(failure, extra) : null
    }
    if (!(await vectorAvailable())) {
      let reason = ''
      try {
        reason = typeof embedder?.lastFailure === 'function' ? String(embedder.lastFailure() ?? '') : ''
      } catch {
        // 取最近失败原因本身出错只回退通用提示,不掩盖不可用。
        reason = ''
      }
      return failSemantic({ kind: 'embedding', code: 'embedding-unavailable', reason: reason || 'embedding 向量后端未配置或不可用' })
    }
    if (query.trim() === '') return []
    // 2026-12-21 用户决定:语义记忆只有一条路 embedding 粗召回 → 重排定序 → 重排分门槛。
    // 重排未配置/未就绪一律不召回。
    {
      const state = rerankState()
      if (!state.ready) return failSemantic({ kind: 'rerank', code: state.code, reason: state.reason })
    }
    const ownerView = purpose === 'owner'
    const ctxOpts = {
      current, purpose, timeWindow, sessionFilter, includeArchived, ownerView, cfg, isShadowed: isRecordShadowed,
    }
    // 同工作区优先只在注入路径上生效(§16.11.1):手动 recall 与记忆页仍是全池显式搜索。
    const firstPass = workspaceOnly === true && !ownerView && purpose === 'inject'
    /** 第一遍的候选门:同域的记录 + `entity='user'` 的偏好(跨项目也成立)。 */
    const inWorkspaceFirst = (ref, record) => !firstPass
    || sameKnownWorkspace(record, current)
    || (ref === 'mem' && record.entity === 'user')
    || (ref === 'mem' && record.kind === 'note' && record.scope === 'global')
    const rerankCfg = cfg.rerank ?? {}
    const rerankMultiplier = Number.isFinite(rerankCfg.candidateMultiplier) && rerankCfg.candidateMultiplier > 0 ? rerankCfg.candidateMultiplier : 4
    const laneLimit = Math.max(1, Math.floor(rerankMultiplier * limit))
    const injectMinRelevance = Number.isFinite(rerankCfg.injectMinRelevance) && rerankCfg.injectMinRelevance > 0
      ? rerankCfg.injectMinRelevance
      : 0

    // entity 加权(§5.4):entity 与当前 cwd 子路径重合,或本会话近 entityWindowTurns 轮消息
    // 直接提及(归一化子串)→ ×entityBoost。归一化口径与提炼侧同一函数(text.normalizeEntity)。
    // 注意这两个系数在 scoring 子对象里,要走 rankCfg(decay+scoring 合并),不是顶层 cfg(踩过)。
    const recentEntityText = (turns !== undefined && rankCfg.entityWindowTurns > 0 && current.sessionId !== '')
      ? turns.recentTexts(current.sessionId, rankCfg.entityWindowTurns).join('\n').toLowerCase()
      : ''
    const entityHitOf = (record) => {
      const e = normalizeEntity(record.entity)
      if (e === '') return false
      return current.workspaceId.toLowerCase().includes(e)
        || (recentEntityText !== '' && recentEntityText.includes(e))
    }

    // 单一机制没有旧冷启动余弦收紧;参数 coldStartTighten 只为旧调用形状兼容而忽略。
    const coldStart = false
    const rankCfgHere = rankCfg

    const recencyIntent = hasRecencyIntent(intentQuery ?? query)

    // 向量路(唯一召回通道;走到这里 available 已为 true,但查询 embed 仍可能超时/失败)
    let vectorHits = []
    const cosOf = new Map()
    const prepared = await embedQueryVector({ query, current, ownerView, reuse })
    if (prepared === null) {
      let reason = ''
      try {
        reason = typeof embedder?.lastFailure === 'function' ? String(embedder.lastFailure() ?? '') : ''
      } catch {
        // 取最近失败原因本身出错只回退通用提示,不掩盖不可用。
        reason = ''
      }
      return failSemantic({ kind: 'embedding', code: 'embedding-query-failed', reason: reason || '查询向量生成失败或超时' })
    }
    const queryVec = prepared.vec
    const queryModel = prepared.model
    const vectorRan = true
    const queryDim = queryVec.length
    let dimMismatch = 0
    // 按模型取向量(0.7.0 起):一条记录可能同时存着多个模型的向量,但**只有这次查询所用
    // 模型那一份能用**。拿 A 模型的查询向量去比 B 模型的记忆向量,cosine() 会静默返回 0
    // ——不是"不太像",是根本没有意义。所以缺失/维度不符一律跳过并记账,让 diagnose()
    // 能说出"是因为没有这个模型的向量"。
    let unvectored = 0
    for (const item of corpus.values()) {
      if (!eligible(item, ctxOpts)) continue
      const { ref, record } = item
      // 调用方显式排除的 id(自动注入传本会话已注入集合):在选名额之前跳过,不占 limit。
      if (excluded.has(record.id)) continue
      // §16.11.1 第一遍:不同工作区的记录不参与候选(L0 也一样)。隐私判定仍由 eligible 管。
      if (!inWorkspaceFirst(ref, record)) continue
      const vec = vectorsOf(record, queryModel)
      if (vec === undefined || (record.kind === 'note' && record.vectorsRevision !== record.revision)) {
        unvectored += 1
        continue
      }
      let best = 0
      let bestChunk
      let bestBlockId
      let bestRole
      let bestCount = vec.chunks.length
      let scored = false
      for (const chunk of vec.chunks) {
        // 维度防呆:绝不让"旧模型维度"的向量参与打分——换了模型但没重算的记录会留在这里。
        if (!(Array.isArray(chunk?.embedding) || ArrayBuffer.isView(chunk?.embedding)) || chunk.embedding.length !== queryDim) {
          dimMismatch += 1
          continue
        }
        scored = true
        const score = cosine(queryVec, chunk.embedding)
        if (score > best) {
          best = score
          bestChunk = chunk.text
          bestBlockId = chunk.blockId
          bestRole = chunk.role
        }
      }
      cosOf.set(record.id, best)
      if (!scored) continue
      // 余弦只负责粗召回排序取前 N；再低的分也交给重排决定,不在这里卡注入。
      vectorHits.push({ id: record.id, score: best, hitChunkText: bestChunk, hitChunkCount: bestCount, hitChunkBlockId: bestBlockId, hitChunkRole: bestRole })
    }
    if (dimMismatch > 0) reportDimMismatch(dimMismatch, queryModel)
    vectorHits.sort((a, b) => b.score - a.score)
    vectorHits = vectorHits.slice(0, laneLimit)

    // 唯一语义路径:所有候选交重排打分;重排没成功就本轮不召回,不再回退余弦。
    let rerankScores = null
    let rerankInfo = null
    rerankInfo = {
        active: true,
        required: true,
        applied: false,
        modelCalled: false,
        candidates: vectorHits.length,
        candidateMultiplier: laneLimit / Math.max(1, limit),
        injectMinRelevance,
        input: rerankCfg.input === 'hitChunk' ? 'hitChunk' : 'content',
      }
      if (vectorHits.length === 0) {
        rerankScores = new Map()
        rerankInfo.applied = true
        rerankInfo.elapsedMs = 0
        rerankInfo.reason = 'no-candidates'
      } else {
        const inlineBudget = Number.isFinite(cfg.inlineBudgetMs) && cfg.inlineBudgetMs > 0 ? cfg.inlineBudgetMs : Number.POSITIVE_INFINITY
        const reserve = Number.isFinite(inlineBudget) ? Math.min(30, Math.max(0, inlineBudget * 0.1)) : 0
        const remaining = inlineBudget - (Date.now() - searchStartedAt) - reserve
        const configured = Number.isFinite(rerankCfg.timeoutMs) && rerankCfg.timeoutMs > 0 ? rerankCfg.timeoutMs : 1500
        const waitMs = Math.min(configured, remaining)
        rerankInfo.waitMs = Math.max(0, Math.round(waitMs))
        if (waitMs > 0) {
          const docs = vectorHits.map((h) => {
            const item = corpus.get(h.id)
            const content = typeof item?.record?.content === 'string' ? item.record.content : ''
            const chunk = typeof h.hitChunkText === 'string' ? h.hitChunkText : ''
            const picked = rerankCfg.input === 'hitChunk' ? (chunk || content) : (content || chunk)
            return picked
          })
          let result = null
          try {
            rerankInfo.modelCalled = true
            result = await reranker.rank(query, docs, { timeoutMs: waitMs })
          } catch (error) {
            logger?.info?.(`memory: 本地重排调用异常(本轮不注入): ${error?.name ?? 'Error'}`)
          }
          if (result !== null && Array.isArray(result?.scores) && result.scores.length === docs.length) {
            rerankScores = new Map(vectorHits.map((h, index) => [h.id, result.scores[index]]))
            rerankInfo.applied = true
            rerankInfo.elapsedMs = result.elapsedMs
          } else {
            rerankInfo.reason = 'rerank-failed'
          }
        } else {
          rerankInfo.reason = 'rerank-budget'
        }
      }
      if (rerankScores === null) {
        const code = rerankInfo.reason === 'rerank-budget' ? 'rerank-budget' : 'rerank-failed'
        const reason = code === 'rerank-budget'
          ? '本轮内联预算不足,本地重排来不及完成'
          : '本地重排本轮超时、忙或调用失败'
        lastFailure = reason
        if (diagnostics) {
          return {
            hits: [],
            vectorIds: vectorHits.map((h) => h.id),
            cos: Object.fromEntries([...cosOf.entries()].map(([id, value]) => [id, round4(value)])),
            cosExact: Object.fromEntries(cosOf.entries()),
            vectorRan,
            coldStart: false,
            poolSize: corpus.size,
            vectorModel: queryModel,
            queryDim,
            unvectored,
            dimMismatch,
            gate: { enabled: injectMinRelevance > 0, kind: 'rerank', threshold: injectMinRelevance },
            rerank: { ...rerankInfo, reason: code },
            unavailable: { kind: 'rerank', code, reason },
            policy: { ...policy, recencyIntent },
          }
        }
        return null
    }

    // 候选按 embedding 余弦粗召回的先后交给重排；最终相关性分与顺序只由重排分和系数决定。
    const chunkOf = new Map(vectorHits.map((h) => [h.id, h.hitChunkText]))
    const chunkCountOf = new Map(vectorHits.map((h) => [h.id, h.hitChunkCount]))
    const blockOf = new Map(vectorHits.map((h) => [h.id, h.hitChunkBlockId]))
    const roleOf = new Map(vectorHits.map((h) => [h.id, h.hitChunkRole]))
    const out = []
    for (const vectorHit of vectorHits) {
      const id = vectorHit.id
      const item = corpus.get(id)
      if (item === undefined || !eligible(item, ctxOpts)) continue
      const rankable = item.ref === 'hot' ? hotAsRankable(item.record) : item.record
      const relevance = rerankScores.get(id) ?? 0
      const { score, parts } = computeFinalScore({
        relevance,
        record: rankable,
        nowMs,
        cfg: rankCfgHere,
        currentWorkspaceId: ownerView ? rankable.workspaceId : current.workspaceId,
        entityHit: ownerView ? false : entityHitOf(rankable),
        timeMode: policy.timeMode,
        recencyIntent,
        currentBranch: ownerView ? undefined : current?.branchName,
      })
      out.push({
        id,
        ref: item.ref,
        record: item.record,
        score,
        relevance,
        parts,
        hitChunkText: chunkOf.get(id),
        hitChunkCount: chunkCountOf.get(id),
        hitChunkBlockId: blockOf.get(id),
        hitChunkRole: roleOf.get(id),
      })
    }
    out.sort((a, b) => b.score - a.score)
    // R22(§4.2):时间窗通道与相关性 top N 的并集,**在已过闸门/硬过滤的同一批候选上**做。
    // 为什么不在注入侧用 `search.list` 取时间窗:list 是 filter-only,不过相关性闸门,
    // 直接并集会把"今天上海天气怎么样"这类查询当天的全部记忆都注入(现有回归用例会红)。
    // 口径:窗内命中排前(用户显式给了时间),其后是全局相关性顺序;按 id 去重,总量仍受 limit。
    // 窗内集合是 out 的子集,所以不会绕过重排门槛 / eligible 硬过滤。
    let ranked = out
    let hasWindowHits = false
    if (timeWindowLane !== null && timeWindowLane !== undefined) {
      const inWindow = out.filter((hit) => {
        const t = Date.parse(hit.record.eventTime ?? hit.record.createdAt)
        return !Number.isNaN(t) && t >= timeWindowLane.from && t <= timeWindowLane.to
      })
      if (inWindow.length > 0) {
        hasWindowHits = true
        const seen = new Set()
        ranked = []
        for (const hit of [...inWindow, ...out]) {
          if (seen.has(hit.id)) continue
          seen.add(hit.id)
          ranked.push(hit)
          if (ranked.length >= limit) break
        }
      }
    }
    // 只有时间窗确实有命中、走了“窗内优先”时才保留该特殊顺序；时间窗零命中说明
    // 查询的时间指代没有对应记录，退化为普通相关性顺序，同来源递减必须照常生效。
    let hits = hasWindowHits
      ? ranked.slice(0, limit)
      : selectDiverseHits(ranked, limit, { penalty: policy.diversityPenalty })
    // 唯一注入门槛:对最终候选的最高重排分做整题闸门；自动注入、手动语义召回、记忆页语义搜索同口径。
    if (injectMinRelevance > 0 && hits.length > 0) {
      const injectTopRelevance = Math.max(...hits.map((hit) => hit.relevance))
      rerankInfo.injectTopRelevance = injectTopRelevance
      rerankInfo.injectGatePassed = injectTopRelevance >= injectMinRelevance
      if (!rerankInfo.injectGatePassed) {
        hits = []
        rerankInfo.reason = 'inject-threshold'
        // 整题闸门:把拦截状态留在本回合检索上下文里,调用方不得再发起全池回退绕过阈值。
        if (reuse !== null && reuse !== undefined) {
          reuse.injectGate = { blocked: true, threshold: injectMinRelevance, topRelevance: injectTopRelevance }
        }
      }
    }
    if (diagnostics) {
      // 诊断带上候选路的余弦与闸门参数(召回试验台用):
      // 命中行只有系数排序后的 score,而"为什么被放行/被拦"要看闸门判据的原始余弦。
      return {
        hits,
        vectorIds: vectorHits.map((h) => h.id),
        cos: Object.fromEntries([...cosOf.entries()].map(([id, value]) => [id, round4(value)])),
        cosExact: Object.fromEntries(cosOf.entries()),
        vectorRan,
        coldStart,
        poolSize: corpus.size,
        // 多模型并存后,"为什么没召回"可能压根不是分数低,而是**这次查询的模型没向量**。
        // 把实际用到的模型键与缺向量的候选数带上,召回试验台才解释得清。
        vectorModel: queryModel,
        queryDim,
        unvectored,
        dimMismatch,
        gate: { enabled: injectMinRelevance > 0, kind: 'rerank', threshold: injectMinRelevance },
        ...(rerankInfo === null ? {} : { rerank: rerankInfo }),
        policy: { ...policy, recencyIntent },
      }
    }
    return hits
  }

  /**
   * 检索入口:自身抛错 → 返回 **null**(不是空数组)。
   * 区分"没想起事"(空数组,照常继续)与"检索坏了"(null,调用方渲染
   * "记忆检索暂时不可用"——§4.2 诚实提示,不伪装)。此前只有 JSDoc 这么写,
   * 实现里没有 try/catch,于是 inject/tools 两侧的判空分支是死代码、真实失败被静默吞掉。
   */
  async function search(opts) {
    try {
      return await searchInner(opts)
    } catch (error) {
      // 意外异常只记录安全错误类型,不把可能携带查询/正文的底层 message 写日志或交给提示。
      lastFailure = '检索失败(意外异常,详见运行日志错误类型)'
      logger?.info?.(`memory: 检索失败(诚实降级为 null): ${error?.name ?? 'Error'}`)
      return null
    }
  }

  /** 评估用:返回最终 hits 与两路候选集(只读诊断,不改变线上检索路径)。 */
  async function diagnose(opts) {
    try {
      return await searchInner({ ...opts, diagnostics: true })
    } catch (error) {
      lastFailure = '检索诊断失败(意外异常,详见运行日志错误类型)'
      logger?.info?.(`memory: 检索诊断失败(降级为 null): ${error?.name ?? 'Error'}`)
      return null
    }
  }

  /** filter-only recall(纯 time/session):按 eligible 枚举语料,按时间/重要度排序。 */
  async function list({ current = { workspaceId: '', sessionId: '' }, timeWindow = null, sessionFilter = undefined, includeArchived = false, limit = cfg.injectMaxItems } = {}) {
    try {
      const out = []
      for (const [id, item] of corpus.entries()) {
        if (!eligible(item, {
    current, purpose: 'recall', timeWindow, sessionFilter, includeArchived, cfg, isShadowed: isRecordShadowed,
        })) continue
        out.push({ id, ref: item.ref, record: item.record, score: 0, relevance: 0, parts: {} })
      }
      out.sort(byRecencyDesc)
      return out.slice(0, limit)
    } catch (error) {
      logger?.info?.(`memory: filter-only 检索失败(诚实降级为 null): ${error?.name ?? 'Error'}`)
      return null
    }
  }

  /**
   * 字面检索(D3,2026-11-24 裁决):正文 / entity / id 的**子串匹配**,忽略大小写与全角半角,
   * 不做正则,**不依赖向量**——semanticSearch 没配、embedder 不可用时照常可用。
   *
   * 为什么要有它:纯向量单路之后,"找某个路径 / 标识符 / 错误码出现过的记忆"这件事向量做不到
   * (bge-m3 实测 R@1 只有 2/12),只能靠字面查。
   *
   * 纪律:
   *  - **只服务手动查**:注入路径(`lib/inject*.js`)没有任何调用点,这里也不提供"自动"开关;
   *  - 可见性与默认模式共用 `eligible()`:隐私工作区、停用工作区(工具层判)、硬屏蔽、归档、
   *    时间窗与会话过滤全部同一口径,不另写一套过滤(各写一套 = 迟早漏一条);
   *  - `purpose: 'owner'` 时与语义搜索、记忆页 `list` 同一批记录:除 hidden 外全池可见
   *    (归档 / 隐私 / sensitive 都在)。记忆页三条路必须一致,不能只给字面路另一套过滤(C5);
   *  - needle 归一后为空(含纯空白)→ `[]`:空串会匹配全部条目,比返回空更糟;
   *  - 返回形状与 `list()` 一致;score/relevance 固定 1——字面命中没有"相关度"可言,
   *    排序也刻意只看时间/重要度,不看命中位置(否则要发明一套无依据的权重);
   *  - 异常按 `list()` 的方式记日志并返回 null(与"确实没命中"的空数组区分开)。
   */
  async function literal({
    needle,
    current = { workspaceId: '', sessionId: '' },
    purpose = 'recall',
    timeWindow = null,
    sessionFilter = undefined,
    includeArchived = true,
    limit = cfg.injectMaxItems,
  } = {}) {
    try {
      const wanted = normalizeForMatch(needle)
      // 纯空白针同样会匹配几乎所有正文,一并判空(工具层已 trim,这里守直接调用方)。
      if (wanted.trim() === '') return []
      const ownerView = purpose === 'owner'
      const ctxOpts = {
    current, purpose, timeWindow, sessionFilter, includeArchived, ownerView, cfg, isShadowed: isRecordShadowed,
      }
      const out = []
      for (const [id, item] of corpus.entries()) {
        if (!eligible(item, ctxOpts)) continue
        const { record } = item
        // 三个字段都可选(个别旧记录/合成记录可能缺 entity;缺就跳过,不拿 undefined 去拼)。
        const matched = [record.content, record.entity, record.id].some(
          (field) => typeof field === 'string' && normalizeForMatch(field).includes(wanted),
        )
        if (!matched) continue
        out.push({ id, ref: item.ref, record, score: 1, relevance: 1, parts: {} })
      }
      out.sort(byRecencyDesc)
      return out.slice(0, limit)
    } catch (error) {
      logger?.info?.(`memory: 字面检索失败(诚实降级为 null): ${error?.name ?? 'Error'}`)
      return null
    }
  }

  /**
   * 渲染用片段(§4.2):分段命中段直出;未分段长条目仍裁到 excerptChars。
   *
   * 段数只认 `hit.hitChunkCount`(由本文件的检索结果注入,来自**当前模型**那一组向量)。
   * 调用方若手工构造 hit,必须自己带上这个字段,否则多段命中会被当单段裁到 excerptChars。
   */
  function excerptFor(hit, queryTokens) {
    // 只有真正被滑动窗切成多段的长文本,命中段才是“段级片段”;
    // 单 chunk(≤chunkPlainMaxChars)的 hitChunkText 其实就是全文,不能拿它绕过 excerptChars。
    // 段数取**当前模型**那一份向量的段数(多模型并存时不能拿别的模型的段数判断)。
    if (typeof hit.hitChunkText === 'string' && (hit.hitChunkCount ?? 0) > 1) {
      return hit.hitChunkText
    }
    const text = hit.record.content
    if (text.length <= cfg.excerptChars) return text
    return makeExcerpt(text, queryTokens, cfg.excerptChars)
  }

  // ── 注入素材(实现见 inject-material.js)──────────────────────────────────
  //
  // 选择逻辑搬去 inject-material.js:它跟渲染格式 / 注入策略一起变,不跟向量打分一起变。
  // 这里只把**本实例的状态**显式接进去(候选集 = corpus.values() 的只读视图,不复制语料),
  // 最近用户文本(查询增强)的调用签名逐字不变;常驻 lesson 选择器已随 §16.11 取消,
  // “近期动态”旧补位已整条删除,这里不再暴露任何静态事件选择器。

  /** R22(§4.2):最近 n 轮用户文本;`turns` 已装配进 search,注入侧不另持一份回合缓存。 */
  function recentUserTexts(sessionId, n = 1) {
    return recentUserTextsOf(turns, sessionId, n)
  }

  /** 近期已完成且未被压缩 shadow 的可见文本(带角色),供注入前上下文重复保护。 */
  function recentMessages(sessionId) {
    if (typeof turns?.recentMessages !== 'function') return []
    const messages = turns.recentMessages(sessionId)
    // 只排除真正被压缩的那几条消息；同一轮里仍在模型视野的消息继续算“已经说过”。
    return messages.filter((message) => !isMessageShadowed(message, sessionId))
  }

  return {
    upsertMemory,
    removeMemory,
    upsertHot,
    removeHot,
    rebuild,
    search,
    diagnose,
    /** 向量路可用性(注入 / 召回 / 工具在检索前先问;§5 2026-11-24 裁决)。 */
    vectorReady: vectorAvailable,
    /** 语义检索总就绪状态(embedding + 必需重排);不可用时给 kind/code/reason。 */
    semanticStatus,
    /** 最近一次检索不可用/失败的原因(不含正文)。 */
    lastFailure: () => lastFailure,
    list,
    literal,
    canAccess,
    excerptFor,
    markShadowed,
    recentUserTexts,
    recentMessages,
    get: (id) => corpus.get(id),
    has: (id) => corpus.has(id),
    get size() {
      return corpus.size
    },
  }
}

// ── 兼容再导出(2026-11-26 拆分)────────────────────────────────────────────────
//
// 访问控制的实现在 `access.js`(隐私合同唯一实现处),注入素材的实现在 `inject-material.js`。
// 这里按**同名**再导出,老调用点不用改 import;新代码可以直接从各自文件取。
//
// 注意两者口径不同:
//  - `access.js` 的 `eligible` / `canAccess` 是纯函数,要显式给 `cfg`(隐私配置面);
//    实例方法(上面返回对象里的 `canAccess` 等)已经把 `cfg` 与 shadow 集接好了,
//    业务调用点应当继续用实例方法(`search.canAccess(...)`),不要直接拿这里的纯函数。
  //  - `inject-material.js` 只剩查询增强用的最近用户文本入口。
export { canAccess, eligible, sameKnownWorkspace, sameRankingWorkspace } from './access.js'
export { recentUserTexts } from './inject-material.js'
