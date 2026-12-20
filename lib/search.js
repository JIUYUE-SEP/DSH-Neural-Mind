/**
 * 检索(§5,2026-11-24 裁决):**纯向量单路**。向量路是唯一召回入口,没有它就**不召回**
 * (返回 null,不是空数组);BM25 关键词路与 RRF 双路融合已随裁决移除。
 * 默认单路保真余弦进最终排序；仅显式时效意图才用完整时间衰减，最终名额按来源递减
 * (2026-12-17)。另可选用**本地**交叉编码器重排候选(配置了模型且就绪时才生效)：
 * 重排就绪时按标定策略放宽候选池/余弦闸门并用重排分作相关性分，超时/失败/关闭则
 * 完整回退原余弦路径；不调用任何外部或 LLM 服务。RRF 名次分只留作兼容回放。
 *
 * 检索池:未消化 L0 + active/staged L2;hidden 全域不可见,archived 仅 recall 可见,
 * 消化后 L0 退出检索池(§1)。硬过滤(§5.4):privateWorkspaces / sensitive 不跨域 /
 * 本会话 L0 与尚未被压缩的提炼 L2 排除(仅 inject 用途)。检索范围:自动注入默认**同工作区优先**、可注入集合为空
 * 才回退全池(§16.11.1);手动 recall / 记忆页仍是全池显式搜索。workspace 同时参与排序与边界判断。
 * 例外是**主人视角**(记忆页 purpose:'owner'):除 hidden 外全池可见(归档 / 隐私 /
 * sensitive 都在),且语义查询走路由的显式主人入口(不把隐私正文的查询发外部)。
 *
 * 职责边界(2026-11-26 拆分,只为搬代码,不改行为):
 *  - "能不能看到" → `lib/access.js`(**隐私合同唯一实现处**;硬过滤、同域判定与 owner
 *    视角全在那边,本文件不再自带一份过滤);
 *  - 注入素材(开场动态 / 最近用户文本)→ `lib/inject-material.js`;
 *  - 本文件只剩:语料池维护、向量打分与排序、检索结果形状。
 */
import { canAccess as canAccessRecord, eligible, sameKnownWorkspace, sameRankingWorkspace } from './access.js'
import { cosine } from './embed.js'
import {
  openingDigest as openingDigestOf,
  recentUserTexts as recentUserTextsOf,
} from './inject-material.js'
import { computeFinalScore, hasRecencyIntent, rrfFuse, selectDiverseHits } from './rank.js'
import { vectorsOf } from './schema.js'
import { makeExcerpt, normalizeEntity, normalizeForMatch } from './text.js'

/** 诊断输出的分数保留 4 位小数(与 eval/面板展示同口径)。 */
const round4 = (value) => Math.round(value * 10_000) / 10_000

/** 默认检索策略：保留余弦强弱，只在显式时效意图下用完整衰减，最终名额按来源递减。 */
export const DEFAULT_RETRIEVAL_POLICY = Object.freeze({
  relevance: 'cosine', timeMode: 'intent', diversityPenalty: 0.9,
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
  if (!['cosine', 'rrf'].includes(policy.relevance)) throw new Error(`未知相关度排序模式: ${policy.relevance}`)
  if (!['full', 'none', 'intent'].includes(policy.timeMode)) throw new Error(`未知时间排序模式: ${policy.timeMode}`)
  /** @type Map<string, { ref: 'mem' | 'hot', record: object }> */
  const corpus = new Map()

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
      logger?.info?.(`memory: 向量路可用性判定失败: ${error?.message ?? error}`)
      return false
    }
  }

  function upsertMemory(record) {
    // 缺陷 A(v1.27 / §4.4):`entity='soul'` 的 SOUL 提议是**合成记录,不是记忆**——不进 §5 检索语料。
    // 卡在语料入口(而不是只在暂存处 omit):暂存、采纳、忽略、恢复、隐藏各路径都会走到这里,
    // 任何一条都不该把提议带进向量/owner 搜索。记忆页列表与 SOUL 提案列表走 store 直读。
    // §16.10.2:行为律法(`kind='rule'`)同处理——staged 规则进语料就会以普通命中被注入
    // (等于"没确认就生效"),active 规则则重复出现一次、还占 injectMaxChars。
    if (record.entity === 'soul' || record.kind === 'rule') {
      removeMemory(record.id)
      return
    }
    if (record.kind === 'note' && (record.hidden === true || record.status !== 'active')) {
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
   * 本会话记录是否已被压缩 shadow(解禁依据):
   * L0 看起止 `startSeq/endSeq`;提炼出的 L2 看 `sourceRange` 的起止 seq。
   * 两端都落在 shadow 集内即视为来源已折叠;缺区间(例如手工写入)返回 false。
   */
  function isRecordShadowed(record, sessionId) {
    const set = shadowedBySession.get(sessionId)
    if (set === undefined) return false
    const startSeq = record?.startSeq ?? record?.sourceRange?.startSeq
    const endSeq = record?.endSeq ?? record?.sourceRange?.endSeq
    return typeof startSeq === 'number' && typeof endSeq === 'number' && set.has(startSeq) && set.has(endSeq)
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
  }) {
    const searchStartedAt = Number.isFinite(budgetStartedAt) && budgetStartedAt <= Date.now() ? budgetStartedAt : Date.now()
    // 2026-11-24 裁决(§5):纯向量单路。向量路不可用(未配 / 缺凭据 / 服务降级)→ 不召回。
    // 返回 null 而不是空数组:null 的语义是"检索这个能力不可用",inject 侧据此给诚实提示;
    // 空数组是"确实没想起事"。
    if (!(await vectorAvailable())) return null
    if (query.trim() === '') return []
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
    // 绝对相关性闸门(§5 v1.9):只在注入路径上卡余弦下限；recall 保持宽松。
    const gate = cfg.relevanceGate ?? {}
    const gateWanted = gate.enabled === true && purpose === 'inject'
    const rerankCfg = cfg.rerank ?? {}
    // 本地重排只给自动注入的默认余弦策略做第二层排序；显式 RRF 回放、recall/owner 都不变。
    const rerankWanted = purpose === 'inject' && policy.relevance === 'cosine' && rerankCfg.enabled !== false && reranker !== null && typeof reranker?.isReady === 'function' && reranker.isReady()
    const baseLaneLimit = Math.max(1, Math.floor(cfg.candidateMultiplier * limit))
    const rerankMultiplier = Number.isFinite(rerankCfg.candidateMultiplier) && rerankCfg.candidateMultiplier > 0 ? rerankCfg.candidateMultiplier : 4
    const laneLimit = rerankWanted ? Math.max(baseLaneLimit, Math.max(1, Math.floor(rerankMultiplier * limit))) : baseLaneLimit
    const rerankGateCos = Number.isFinite(rerankCfg.gateSoloCos) ? rerankCfg.gateSoloCos : 0.46
    const injectMinRelevance = Number.isFinite(rerankCfg.injectMinRelevance) && rerankCfg.injectMinRelevance > 0 ? rerankCfg.injectMinRelevance : 0
    const cosineGateCos = gate.soloCos ?? 0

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

    // 冷启动收紧(§2/§5.4):本地 active 不足 coldStartMinLocal 时,异地及格线 ×2、
    // 异地系数 ×0.625——只管制异地准入,本地/异地相对序不变不倒挂;本地池达标自动恢复。
    let localActive = 0
    if (!ownerView && cfg.coldStartMinLocal > 0) {
      for (const item of corpus.values()) {
        const { ref, record } = item
        if (ref === 'mem' && sameRankingWorkspace(record, current) && record.status === 'active' && record.hidden !== true) localActive += 1
      }
    }
    const coldStart = coldStartTighten && !ownerView && cfg.coldStartMinLocal > 0 && localActive < cfg.coldStartMinLocal
    const remoteTighten = (record) => coldStart && !sameRankingWorkspace(record, current)
    const rankCfgHere = coldStart ? { ...rankCfg, remoteFactor: rankCfg.remoteFactor * 0.625 } : rankCfg

    const recencyIntent = hasRecencyIntent(intentQuery ?? query)

    // 向量路(唯一召回通道;走到这里 available 已为 true,但查询 embed 仍可能超时/失败)
    let vectorHits = []
    const cosOf = new Map()
    const prepared = await embedQueryVector({ query, current, ownerView, reuse })
    if (prepared === null) return null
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
      for (const chunk of vec.chunks) {
        // 维度防呆:绝不让"旧模型维度"的向量参与打分——换了模型但没重算的记录会留在这里。
        if (!(Array.isArray(chunk?.embedding) || ArrayBuffer.isView(chunk?.embedding)) || chunk.embedding.length !== queryDim) {
          dimMismatch += 1
          continue
        }
        const score = cosine(queryVec, chunk.embedding)
        if (score > best) {
          best = score
          bestChunk = chunk.text
          bestBlockId = chunk.blockId
          bestRole = chunk.role
        }
      }
      cosOf.set(record.id, best)
      const vNeed = remoteTighten(record) ? cfg.vectorMinScore * 2 : cfg.vectorMinScore
      if (best >= vNeed) {
        vectorHits.push({ id: record.id, score: best, hitChunkText: bestChunk, hitChunkCount: bestCount, hitChunkBlockId: bestBlockId, hitChunkRole: bestRole })
      }
    }
    if (dimMismatch > 0) reportDimMismatch(dimMismatch, queryModel)
    vectorHits.sort((a, b) => b.score - a.score)
    vectorHits = vectorHits.slice(0, laneLimit)
    // 保留切片后的原始余弦候选：重排失败时要能精确回到“先取原倍数、再过原闸门”的旧行为。
    const cosineCandidates = vectorHits

    // 闸门施加点:单路时就是"余弦下限"。只在注入路径上生效(recall 保持宽松),
    // 且候选必须先过 eligible() 硬过滤——被排除的条目根本进不了候选。
    if (gateWanted) {
      vectorHits = vectorHits.filter((h) => h.score >= (rerankWanted ? rerankGateCos : cosineGateCos))
    }

    // 第二层本地重排：只在 ready 且预算允许时等待；超时/失败/未配置时回退原余弦策略。
    // 回退必须同时恢复原候选倍数与原闸门——否则拿放宽后的候选直接走余弦会多注入噪声。
    let rerankScores = null
    let rerankInfo = null
    if (rerankWanted) {
      rerankInfo = {
        active: true,
        applied: false,
        modelCalled: false,
        candidates: vectorHits.length,
        candidateMultiplier: laneLimit / Math.max(1, limit),
        gateSoloCos: gateWanted ? rerankGateCos : null,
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
            // 重排适配器意外抛错也不许打断检索：本轮按未生效回退到原余弦候选与排序。
            logger?.info?.(`memory: 本地重排调用异常(本轮回退余弦): ${error?.name ?? 'Error'}`)
          }
          if (result !== null && Array.isArray(result?.scores) && result.scores.length === docs.length) {
            rerankScores = new Map(vectorHits.map((h, index) => [h.id, result.scores[index]]))
            rerankInfo.applied = true
            rerankInfo.elapsedMs = result.elapsedMs
          } else {
            rerankInfo.reason = 'timeout-or-error'
          }
        } else {
          rerankInfo.reason = 'budget'
        }
      }
      if (rerankScores === null) {
        // 回到原余弦规则：先按原倍数取前 N（余弦降序），再过原闸门。
        vectorHits = cosineCandidates.slice(0, baseLaneLimit)
        if (gateWanted) vectorHits = vectorHits.filter((h) => h.score >= cosineGateCos)
        rerankInfo.candidates = vectorHits.length
      }
    }

    // RRF 仍保留给显式回放/兼容策略；默认单路直接把余弦强弱带进最终分，避免相邻名次只差
    // ~1/3600 时被时间等系数轻易翻盘。余弦是已过同一门槛的可比相似度，不额外伪校准。
    const fused = rrfFuse([vectorHits], cfg.rrfK)
    const chunkOf = new Map(vectorHits.map((h) => [h.id, h.hitChunkText]))
    const chunkCountOf = new Map(vectorHits.map((h) => [h.id, h.hitChunkCount]))
    const blockOf = new Map(vectorHits.map((h) => [h.id, h.hitChunkBlockId]))
    const roleOf = new Map(vectorHits.map((h) => [h.id, h.hitChunkRole]))
    const out = []
    for (const [id, rrfRelevance] of fused) {
      const item = corpus.get(id)
      if (item === undefined || !eligible(item, ctxOpts)) continue
      const rankable = item.ref === 'hot' ? hotAsRankable(item.record) : item.record
      const relevance = rerankScores !== null ? (rerankScores.get(id) ?? 0) : (policy.relevance === 'cosine' ? (cosOf.get(id) ?? 0) : rrfRelevance)
      const { score, parts } = computeFinalScore({
        relevance,
        record: rankable,
        nowMs,
        cfg: rankCfgHere,
        currentWorkspaceId: ownerView ? rankable.workspaceId : current.workspaceId,
        entityHit: ownerView ? false : entityHitOf(rankable),
        timeMode: policy.timeMode,
        recencyIntent,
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
    // 窗内集合是 out 的子集,所以不会绕过 relevanceGate / 冷启动收紧 / eligible 硬过滤。
    let ranked = out
    if (timeWindowLane !== null && timeWindowLane !== undefined) {
      const inWindow = out.filter((hit) => {
        const t = Date.parse(hit.record.eventTime ?? hit.record.createdAt)
        return !Number.isNaN(t) && t >= timeWindowLane.from && t <= timeWindowLane.to
      })
      if (inWindow.length > 0) {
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
    let hits = timeWindowLane === null || timeWindowLane === undefined
      ? selectDiverseHits(ranked, limit, { penalty: policy.diversityPenalty })
      : ranked.slice(0, limit)
    // 最小注入阈值:只在重排真正生效且本轮有候选时，对最终候选的最高重排分做整题闸门。
    // 未生效/回退余弦时 relevance 不是重排分，不能用同一门槛；手动召回也不走这里。
    if (rerankScores !== null && injectMinRelevance > 0 && hits.length > 0) {
      const injectTopRelevance = Math.max(...hits.map((hit) => hit.relevance))
      rerankInfo.injectTopRelevance = injectTopRelevance
      rerankInfo.injectGatePassed = injectTopRelevance >= injectMinRelevance
      if (!rerankInfo.injectGatePassed) {
        hits = []
        rerankInfo.reason = 'inject-threshold'
        // 整题闸门：把拦截状态留在本回合的检索上下文里，调用方不得再发起全池回退
        // 绕过阈值（尤其是第二遍重排超时后按余弦把刚被拒的条目重新注入）。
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
        gate: gateWanted ? { ...gate } : null,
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
      logger?.info?.(`memory: 检索失败(诚实降级为 null): ${error?.message ?? error}`)
      return null
    }
  }

  /** 评估用:返回最终 hits 与两路候选集(只读诊断,不改变线上检索路径)。 */
  async function diagnose(opts) {
    try {
      return await searchInner({ ...opts, diagnostics: true })
    } catch (error) {
      logger?.info?.(`memory: 检索诊断失败(降级为 null): ${error?.message ?? error}`)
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
      logger?.info?.(`memory: filter-only 检索失败(诚实降级为 null): ${error?.message ?? error}`)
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
      logger?.info?.(`memory: 字面检索失败(诚实降级为 null): ${error?.message ?? error}`)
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
  // 签名与返回逐字不变——注入侧 `search.openingDigest(...)` / `search.recentUserTexts(...)`
  // 的调用点一行都不用改。常驻 lesson 选择器已随 §16.11 取消。

  /**
   * 开场动态选择器(§4.2 openingDigest):选择规则见 inject-material.js。
   * `rankCfg` 由本实例补上——惰性归档判定必须与检索排序同一份配置,调用方不必知道这一点。
   */
  function openingDigest({ current, nowMs, days, limit }) {
    return openingDigestOf({
      current, nowMs, days, limit, items: corpus.values(), cfg, isShadowed: isRecordShadowed,
    })
  }

  /** R22(§4.2):最近 n 轮用户文本;`turns` 已装配进 search,注入侧不另持一份回合缓存。 */
  function recentUserTexts(sessionId, n = 1) {
    return recentUserTextsOf(turns, sessionId, n)
  }

  /** 近期已完成且未被压缩 shadow 的可见文本(带角色),供注入前上下文重复保护。 */
  function recentMessages(sessionId) {
    if (typeof turns?.recentMessages !== 'function') return []
    const messages = turns.recentMessages(sessionId)
    // 已压缩掉的回合不在当前模型视野里：不能再拿它当“已经说过”的证据。
    return messages.filter((message) => !isRecordShadowed(message, sessionId))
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
    list,
    literal,
    canAccess,
    excerptFor,
    openingDigest,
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
//  - `inject-material.js` 的选择器要显式给 `items` / `cfg` / `isShadowed` / `turns`,
//    同样的道理:注入路径请用实例方法。
export { canAccess, eligible, sameKnownWorkspace, sameRankingWorkspace } from './access.js'
export { openingDigest, recentUserTexts } from './inject-material.js'
