/**
 * 慢速通道(§3.2 / §16):攒批 → 两轮 LLM 提炼(第一轮 ≤2 条事件,报回第 3 件及以后时
 * 同批补炼 ≤1 条)→ 清洗(置信度/注入防御/密钥/topic)→ 落盘事件 + 未决 + 行为律法候选
 * → 只有实际进入输入的回合标"已消化"。
 *
 * §16 起的变化:
 *  - 产物是**事件**(`kind:'event'`),带 `topic` / `points`;每条事件下的 `pendings` 写成
 *    `kind:'pending'`,`ruleHints` 写成 `kind:'rule'` 的暂存候选;
 *  - 关系机制全退役(B5=a):不调关系检索、不写取代 / 争议证据,删两个关系文件;
 *  - 旧的时间语义 / 有效期 / 配额豁免字段随 schema 一起退场(B4=b);
 *  - 两轮的崩溃重放靠批次 payload 的结构化字段 `{ round, recordedIds, done }`,
 *    第二轮 `batchKey` 加 `:r2`(§16.5.1)。
 *
 * 提炼铁律:代码/配置值类与办公产物(文档/表格/演示/PDF)的 point 必须带 filePaths,
 * 无锚上限 0.7(仅限这两个域,R31);锚路径只收相对路径(防任意路径探测)。
 */
import { pluginSource } from './compat.js'
import { findDuplicate, withMemoryWrite } from './dedupe.js'
import { embedAfterWrite } from './embed-write.js'
import {
  createItemFilter,
  EVENT_CONTENT_MAX,
  EVENT_MAX_PER_BATCH,
  EVENT_MAX_PER_ROUND2,
  EVENT_POINTS_MAX,
  isAnchorSafe,
} from './extract-items.js'
import { buildPrompt, SYSTEM_PROMPT, TURN_TRUNCATION_MARKER } from './extract-prompt.js'
import { createExtractionScheduler } from './extract-schedule.js'
import { createSoulChannel } from './extract-soul.js'
import { isRouteConfigError, resolveExtractRoute } from './llmroute.js'
import { applyReinforce } from './rank.js'
import { makeExcerpt, normalizeForMatch, normalizeContent, normalizeEntity } from './text.js'
import { batchRoleOf, turnRoleOfParts, turnRoleOfText } from './provenance.js'
import { eventsToTurnParts, toolCallsOf } from './turns.js'
import { bestEffort, newId, nowIso, safeJsonExtract, sha1, truncateChars, DAY_MS } from './util.js'
import { renderOriginal } from './hotbuffer.js'
import { isWorkspaceDisabled, normalizeWorkspacePath } from './workspace.js'

export { EVENT_CONTENT_MAX, EVENT_MAX_PER_BATCH, EVENT_MAX_PER_ROUND2, EVENT_POINTS_MAX, isAnchorSafe, TURN_TRUNCATION_MARKER }

/** LLM 单次提炼的安全超时(协议级护栏,非部署旋钮)。 */
const EXTRACTION_TIMEOUT_MS = 120_000

/** 已消化标记写入失败时的重试间隔(不烧 outbox 重试额度,也不删批次答卷)。 */
const DIGEST_RETRY_BACKOFF_MS = 60_000

/** 内部错误码:旧一代被隔离 / 本批已被 hard forget,用于 catch 分支区分普通失败。 */
const FENCED_ERROR_CODE = 'EXTRACT_GENERATION_FENCED'
const FORGOTTEN_ERROR_CODE = 'EXTRACT_BATCH_FORGOTTEN'

function fencedError() {
  const error = new Error('提炼代际已切换,放弃旧一代写入')
  error.code = FENCED_ERROR_CODE
  return error
}

function forgottenBatchError() {
  const error = new Error('本批输入已被 hard forget 或隐藏区间覆盖,放弃落盘')
  error.code = FORGOTTEN_ERROR_CODE
  return error
}

/** 关系候选检索的查询文本上限。 */
const RELATION_QUERY_CHARS = 4000

export function createExtractor({
  ctx, store, cfg, rankCfg, search, hotbuffer, outbox, turns, audit, embedder, logger, usage, soul, hiddenRanges,
}) {
  /**
   * R15a(0.6.6):整理过程可见。**纯进程内**状态(重启归零;跨重启的线索在审计
   * `extract-failed` 里),由 `/neural-mind/api` 的 `stats` 原样透出,总览健康检查读同一份。
   *  - `lastExtract`:最近一次"落定"的整理(成功或失败)及本批回合数/字符数;
   *  - `drops`:本次运行累计被过滤掉的候选条目数(按原因分开,与 §3.2/§3.4 的过滤一一对应)。
   */
  const visibleStats = {
    lastExtract: null, // { at, ok, reason, batchTurns, chars }
    // §16.13:`noTopic` = 没给归堆键被丢弃的事件(没 topic 既不能聚合,也不能判未决)。
    drops: { lowConfidence: 0, injection: 0, secret: 0, noTopic: 0, oversized: 0 },
    /** §16.14.2:被禁止区间拦下的回合包数(本进程累计;audit 由 `lib/hidden-ranges.js` 按会话汇总)。 */
    hiddenRangeSuppressed: 0,
  }
  /** batchKey → {first, final}:失败审计按批次限频,中间重试不刷屏。 */
  const failedBatches = new Map()
  const FAILED_BATCH_LIMIT = 256
  /** 禁止区间 fail-closed 的审计限频:每个会话只写一条"提炼已停",否则每个批次都写一遍。 */
  const hiddenBlockedAudited = new Set()
  /** `llm.extract` 配错 / provider 缺席的审计限频:同样是每会话一条,不多说。 */
  const routeUnavailableAudited = new Set()

  /** 整理状态快照(纯数据,调用方不持有内部引用)。 */
  function stats() {
    return {
      lastExtract: visibleStats.lastExtract === null ? null : { ...visibleStats.lastExtract },
      drops: { ...visibleStats.drops },
      // §16.14.2 禁止区间:拦下多少回合、以及 fail-closed 状态(健康卡据此回答"为什么没提炼")。
      hiddenRanges: {
        blocked: hiddenRanges?.blocked === true,
        reason: typeof hiddenRanges?.reason === 'string' ? hiddenRanges.reason : '',
        suppressed: visibleStats.hiddenRangeSuppressed,
      },
    }
  }

  /**
   * §14.3:丢弃计数同时进内存统计与落盘计数。
   * 以前只有前者——页面上的 drop.* 永远是 0(文档写了、功能没做)。
   */
  function noteDrop(kind, n = 1) {
    if (!(n > 0)) return
    visibleStats.drops[kind] += n
    usage?.recordCounters?.({ [`drop.${kind}`]: n })
  }

  /** 最近一次整理落定:成功 reason 为空;失败给可读原因。 */
  function noteExtract(ok, reason, batchTurns, chars) {
    visibleStats.lastExtract = { at: nowIso(), ok, reason, batchTurns, chars }
  }

  /**
   * 失败写 `extract-failed`(按 batchKey 限频):
   *  - 第一次失败写一条(用户能马上知道"没记住是为什么");
   *  - 重试耗尽/转死信再写一条(说明"不会自己好了");中间每次重试不写。
   *  - 若第一次失败就已经耗尽(如 outboxMaxRetries=1),合并成一条最终记录。
   */
  async function noteBatchFailure(batchKey, sessionId, reason, { final, batchTurns, chars }) {
    let row = failedBatches.get(batchKey)
    if (row === undefined) {
      row = { first: false, final: false }
      failedBatches.set(batchKey, row)
      // 有界:长期失败的不同批次不能无限占内存(最老先丢,失败审计本身已落盘可查)
      if (failedBatches.size > FAILED_BATCH_LIMIT) failedBatches.delete(failedBatches.keys().next().value)
    }
    if (final) {
      if (row.final === true) return
      row.final = true
      await audit.write('extract-failed', `整理彻底失败(重试耗尽,已转死信):${reason};本批 ${batchTurns} 回合 ${chars} 字符`, sessionId)
      usage?.recordCounters({ 'extract.runs': 1, 'extract.failed': 1 })
      failedBatches.delete(batchKey) // 本批不会再重试,不再占位
      return
    }
    if (row.first) return
    row.first = true
    await audit.write('extract-failed', `整理失败(第 1 次,将按退避重试):${reason};本批 ${batchTurns} 回合 ${chars} 字符`, sessionId)
    usage?.recordCounters({ 'extract.runs': 1, 'extract.failed': 1 })
  }

  // ── 代际隔离 ────────────────────────────────────────────────────────────────
  // 热重建时旧一代在飞的 LLM 调用无法被 unload 等掉时,cleanup 会超时后调用本 fence:
  // 取消请求,并且此后旧一代在每一次落盘前复查 isFenced(),保证迟到的答复被丢弃、不会
  // 写进新一代共享的存储/outbox(新一代 reconcile 后重做该批)。
  const generation = { fenced: false }
  const fenceAbort = new AbortController()
  function fenceGeneration() {
    if (generation.fenced) return
    generation.fenced = true
    try {
      fenceAbort.abort()
    } catch {
      // abort 监听器抛错不影响隔离状态本身
    }
  }
  function isFenced() {
    return generation.fenced === true
  }

  // ── 调度 ──────────────────────────────────────────────────────────────────
  const scheduler = createExtractionScheduler({
    ctx, cfg, outbox, store, logger,
    flush: (sessionId) => flushSession(sessionId),
    abort: fenceGeneration,
  })

  // ── 原文获取(§3.2:内存缓存 → sessionQuery → 热缓冲副本退化)────────────────

  /**
   * R8a(0.6.6):整理输入的单回合上限。直接用现成的 hotBufferTurnMaxChars(默认 32768,
   * 恒小于批量上限 extractMaxInputChars=65536),超了截断放行并记审计——不再整粒丢弃。
   * R8b(0.7.0):截断从"只留头"改为 makeExcerpt 留头 60% / 留尾 40%,并在回合正文顶部加
   * 显式截断标记;标记行也占预算,截后长度严格 ≤ hotBufferTurnMaxChars(见 makeExcerpt
   * 的长度合同)。仍放行、不标死信、不整粒丢弃。只作用于提炼输入;`memory_recall` 展开原文
   * 仍由 recallFullMaxChars 管(lib/tools.js)。
   */
  async function capTurnText(text, item) {
    const max = cfg.hotBufferTurnMaxChars
    if (text.length <= max) return text
    const markerLine = `${TURN_TRUNCATION_MARKER}\n`
    // 标记行先占预算;配置极端到连标记都放不下时退化为硬截,仍不超过上限。
    const excerpt = max > markerLine.length ? makeExcerpt(text, [], max - markerLine.length) : ''
    const capped = excerpt === '' ? TURN_TRUNCATION_MARKER.slice(0, max) : `${markerLine}${excerpt}`
    await audit.write(
      'extract-truncated-turn',
      `回合 ${item.turn} 原文 ${text.length} 字符超单回合上限 ${max},留头留尾截断到 ${capped.length} 字符后放行(不标死信、不整粒丢弃)`,
      item.sessionId,
    )
    return capped
  }

  /**
   * R8a:提炼输入的渲染口。工具输出先按 extractToolOutputMaxChars(默认 8000)截短——
   * 一条大构建日志就能把整个回合挤出 64K 批输入,而写代码这类场景恰恰最需要长期记忆。
   * 用户/助手正文不截;失败调用的报错特征留头留尾(见 renderOriginal)。
   */
  async function renderExtractText(pkg, item, degraded) {
    const maxToolOutput = cfg.extractToolOutputMaxChars
    const capped = toolCallsOf(pkg).filter((call) => (call.output ?? '').length > maxToolOutput).length
    if (capped > 0) {
      await audit.write('extract-tool-output-truncated', `回合 ${item.turn}:${capped} 个工具输出超 ${maxToolOutput} 字符,按上限截短(用户/助手正文与失败特征保留)`, item.sessionId)
    }
    const text = renderOriginal(pkg, cfg, { toolOutputMaxChars: maxToolOutput })
    // R13b:来源由原文角色判定,不采信模型自报。空回合按 mixed 处理(最终记 assistant)。
    return { text: await capTurnText(text, item), degraded, role: turnRoleOfParts(pkg) }
  }

  async function turnText(item) {
    // hard forget 的隐藏标记在 L0 行上:必须在 cachedTurn/sessionQuery 之前检查,
    // 否则“原文还在日志里”会绕过 hidden,把已遗忘的回合重新提炼成 L2(A9)。
    // 同一回合可能有多条残留副本:任一副本 hidden 即视为已遗忘。
    const copies = copiesOfTurn(item.sessionId, item.turn)
    if (copies.some(({ entry }) => entry.hidden === true)) return { hidden: true }
    const found = copies[0]
    const cached = turns.cachedTurn(item.sessionId, item.turn)
    if (cached !== undefined) return await renderExtractText(cached, item, false)
    const sessionQuery = ctx.get('sessionQuery')
    if (sessionQuery !== undefined) {
      try {
        const snapshot = await sessionQuery.readSession(item.sessionId)
        const events = (snapshot.events ?? []).filter((e) => e.seq >= item.startSeq && e.seq <= item.endSeq)
        if (events.length > 0) {
          return await renderExtractText(eventsToTurnParts(events), item, false)
        }
      } catch {
        // 落入退化路径
      }
    }
    if (found !== undefined) {
      // 原文不可得:退化为热缓冲副本并记审计(副本落盘时已按 hotBufferTurnMaxChars 截过,这里统一口径)。
      // R13b:退化副本拿不到回合包,只能按渲染标题判断角色;判不准按 mixed → 最终 assistant。
      return { text: await capTurnText(found.entry.content, item), degraded: true, role: turnRoleOfText(found.entry.content) }
    }
    return null
  }

  /**
   * 提炼 LLM 返回后复查:本批输入是否在等待期间被 hard forget。
   * - outbox 被 skipOutboxFor() 改成 skipped/dead/删除;
   * - 或对应 L0 行已 hidden。
   * 命中则整批放弃落盘,不能把用户刚说“已屏蔽”的内容写成新的 active L2。
   */
  function forgottenInput(inputs) {
    for (const { id, item } of inputs) {
      const row = store.outbox.get(id)
      if (row === undefined || (row.status !== 'pending' && row.status !== 'extracting')) return item
      if (copiesOfTurn(item.sessionId, item.turn).some(({ entry }) => entry.hidden === true)) return item
    }
    return null
  }

  /** 本回合在 L0 里的全部副本(旧版本可能留下重复投递的第二条)。 */
  function copiesOfTurn(sessionId, turn) {
    return typeof hotbuffer.findByTurnAll === 'function'
      ? hotbuffer.findByTurnAll(sessionId, turn)
      : [hotbuffer.findByTurn(sessionId, turn)].filter((v) => v !== undefined)
  }

  /**
   * 落盘临界区内的遗忘复查:outbox 行已不在 pending/extracting、或任一 L0 副本被标 hidden
   * → 本批立刻终止(不再写任何事件/未决/SOUL);隐藏禁止区间也一并复查。
   */
  function batchForgotten(inputs) {
    if (forgottenInput(inputs) !== null) return true
    return inputs.some(({ item }) => hiddenRanges?.intersects?.(item.sessionId, item.startSeq, item.endSeq) === true)
  }

  /** 回滚刚写入、却与 hard forget 竞态输掉的一条记录(只删本次新建的记录,不碰用户数据)。 */
  async function rollbackMemoryRecord(id) {
    try {
      await store.memories.delete(id)
    } catch {
      // 删除失败时至少让它不可见(归档 + hidden),不能留在 active 里。
      try {
        const hiddenRecord = await store.memories.update(id, (cur) => ({ ...cur, status: 'archived', hidden: true }))
        if (hiddenRecord !== undefined) {
          search.upsertMemory(hiddenRecord)
          return
        }
      } catch {
        // 落回 removeMemory:即使记录还在存储里,也不让它在检索语料中生效
      }
    }
    search.removeMemory?.(id)
  }

  /** 放弃本批写入:把仍未结束的 extracting 行退回 pending,交给下次提炼重试。 */
  async function releaseAbortedBatch(inputs) {
    if (isFenced()) return
    for (const { id } of inputs) {
      const row = store.outbox.get(id)
      if (row?.status !== 'extracting') continue
      await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'pending' })))
    }
  }

  /** 复查 + 放弃 + 审计;返回 true 表示本批已终止。 */
  async function abortForgottenBatch(inputs, batchKey, sessionId) {
    if (isFenced()) return true
    const forgotten = forgottenInput(inputs)
    if (forgotten === null) return false
    await releaseAbortedBatch(inputs)
    // §16.5.1:两轮各有一行 payload,放弃整批时都要清掉(只清基键会留下 `:r2` 孤儿)。
    await deleteBatchPayloads(batchKey)
    await audit.write(
      'extract-forget-race-aborted',
      `批次 ${batchKey} 的回合 ${forgotten.turn} 在提炼期间被 hard forget,整批放弃落盘`,
      sessionId,
    )
    if (outbox.pendingCount(sessionId) > 0) scheduler.scheduleNextRetry(sessionId)
    return true
  }

  // ── A10 批次答卷(独立 neural_mind_extract 域)─────────────────────────────────

  const BATCH_PAYLOAD_TTL_MS = 7 * DAY_MS
  // 第二轮键是 `${base}:r2`(§16.5.1);记录 id 不能带 `:`(存储按记录 id 落文件,Windows 上
  // 冒号是非法字符),所以统一再哈希一次。payload 是 7 天孤儿域、清库时整域删除,不向后兼容。
  const batchIdOf = (batchKey) => `bt_${sha1(batchKey)}`
  let payloadDegradedAudited = false

  /** 读回本批已经保存的解析结果;坏数据按“没有”处理,不阻断提炼。 */
  async function readBatchPayload(batchKey) {
    try {
      const row = store.batches?.get(batchIdOf(batchKey))
      if (row === undefined) return null
      const parsed = JSON.parse(row.payload)
      return parsed !== null && typeof parsed === 'object' ? parsed : null
    } catch (error) {
      logger.info(`memory: 批次 payload 读取失败(忽略): ${error?.message ?? error}`)
      return null
    }
  }

  /** 落事实之前先写答卷:崩溃重放不再问模型,避免措辞漂移造成重复。 */
  async function saveBatchPayload(batchKey, sessionId, parsed) {
    if (isFenced()) throw fencedError()
    if (store.batchesPersisted === false && !payloadDegradedAudited) {
      payloadDegradedAudited = true
      await audit.write('extract-batch-payload-unavailable', 'neural_mind_extract 域未持久化,payload 仅进程内;崩溃重放可能重复', sessionId)
    }
    const id = batchIdOf(batchKey)
    await store.batches.put(id, {
      id,
      batchKey,
      sessionId,
      payload: JSON.stringify(parsed),
      createdAt: nowIso(),
    })
  }

  async function deleteBatchPayload(batchKey) {
    await bestEffort(store.batches?.delete(batchIdOf(batchKey)))
  }

  /** 一批两轮的 payload 一起删(第二轮键带 `:r2`,§16.5.1)。 */
  async function deleteBatchPayloads(baseBatchKey) {
    await deleteBatchPayload(baseBatchKey)
    await deleteBatchPayload(`${baseBatchKey}:r2`)
  }

  /**
   * 本批是否已经写完(§16.5.1 崩溃重放)。
   *
   * 只认**精确前缀** `${batchKey}: `:第二轮键是 `${batchKey}:r2`,用子串包含会把第二轮
   * 的完成行当成第一轮/整批的完成行(`:r2` 前缀误判,设计里点名的坑)。
   */
  function batchAlreadyDone(batchKey) {
    const prefix = `${batchKey}: `
    return [...store.audit.entries()].some(([, a]) => a.kind === 'extract-batch-done'
      && String(a.detail).startsWith(prefix))
  }

  /** 启动时清 7 天孤儿:批次已完成/已放弃,但删除中途崩溃。 */
  async function pruneBatchPayloads(nowMs = Date.now()) {
    for (const [id, row] of store.batches?.entries?.() ?? []) {
      const t = Date.parse(row.createdAt)
      if (!Number.isNaN(t) && nowMs - t > BATCH_PAYLOAD_TTL_MS) {
        await bestEffort(store.batches.delete(id))
      }
    }
  }

  /**
   * 提炼路由(§3.2):`llm.extract` 配了就用它(独占),没配才走会话请求头 → agentDefaultModel。
   * 返回 `{ configured, route?, error? }`,由调用方决定失败怎么写(见 lib/llmroute.js)。
   */
  function resolveRoute(sessionId) {
    const configured = cfg.llm?.extract
    return resolveExtractRoute({
      configured,
      // provider id 本身可能带 `/`:配了才去要清单(没配时不额外碰 llm 服务)。
      providers: typeof configured === 'string' && configured.trim() !== ''
        ? registeredProviderIds() ?? []
        : [],
      sessionRoute: turns.routeOf(sessionId),
      defaultSelection: ctx.get('agentDefaultModel')?.currentSelection?.(),
    })
  }

  /**
   * 已注册的 provider id;读不到清单返回 null(区别于"清单里没有")。
   * 服务形状不认识 / `listProviders` 抛错一律当 null,交给 `llm.stream` 报真正的错误。
   */
  function registeredProviderIds() {
    try {
      const list = ctx.get('llm')?.listProviders?.()
      if (!Array.isArray(list)) return null
      return list
        .map((info) => info?.id)
        .filter((id) => typeof id === 'string' && id !== '')
    } catch {
      // 读不到 provider 清单 ≠ provider 死了:返回 null,解析退回第一个 `/`。
      return null
    }
  }

  /**
   * 配的 provider 还在不在?只在**能证明缺席**时返回 false:
   * 服务形状不认识 / listProviders 抛错一律放行,交给 `llm.stream` 自己去报错。
   */
  function providerRegistered(provider) {
    const ids = registeredProviderIds()
    return ids === null ? true : ids.includes(provider)
  }

  /**
   * 配置的模型不可用:不烧 outbox 重试额度(重试额度是给"模型调用失败"的),
   * 也不假装"将按退避重试"——配置不改就不会变,退避只是空转。
   * 按会话限频一条审计,批次留在 pending,配置修正后的下一次触发照常提炼。
   */
  async function noteRouteUnavailable(sessionId, reason, batchTurns) {
    const key = `llm-route:${sessionId}`
    if (!routeUnavailableAudited.has(key)) {
      routeUnavailableAudited.add(key)
      if (routeUnavailableAudited.size > FAILED_BATCH_LIMIT) {
        routeUnavailableAudited.delete(routeUnavailableAudited.values().next().value)
      }
      await audit.write('extract-llm-route-unavailable', `${reason};本批 ${batchTurns} 回合留待配置修正后重试`, sessionId)
      // 配置问题也是一次失败的提炼尝试:使用观测里不能显示 0 失败(否则像"一切正常")。
      usage?.recordCounters({ 'extract.runs': 1, 'extract.failed': 1 })
    }
    noteExtract(false, reason, batchTurns, 0)
    logger.info(`memory: 会话 ${sessionId} ${reason}`)
  }

  // ── LLM 调用 ──────────────────────────────────────────────────────────────

  async function callLlm(route, sessionId, userPrompt) {
    if (isFenced()) throw fencedError()
    const llm = ctx.get('llm')
    let text = ''
    let finish
    // 代际取消(热重建超时)与单次调用的 120s 安全超时合并:任一触发都中止流。
    const timeoutSignal = AbortSignal.timeout(EXTRACTION_TIMEOUT_MS)
    const signal = typeof AbortSignal.any === 'function'
      ? AbortSignal.any([timeoutSignal, fenceAbort.signal])
      : timeoutSignal
    const stream = llm.stream({
      provider: route.provider,
      model: route.model,
      system: SYSTEM_PROMPT,
      messages: [{
        id: newId('msg'),
        role: 'user',
        content: [{ type: 'text', text: userPrompt }],
        // 同一套 V4 生产者来源约定(见 compat.js):请求消息不进日志,但形状别留旧代,
        // 否则宿主哪天开始校验请求消息就要再修一次。
        source: pluginSource(),
      }],
      sessionId,
      signal,
    })
    for await (const chunk of stream) {
      if (isFenced()) throw fencedError()
      if (chunk?.type === 'text-delta') text += chunk.text
      else if (chunk?.type === 'finish') finish = chunk.reason
    }
    if (isFenced()) throw fencedError()
    if (finish !== undefined && finish.kind !== 'stop') {
      const failure = finish.failure
      const error = new Error(failure?.message ?? `llm finish: ${finish.kind}`)
      // 保留宿主错误码:配置类错误(UNKNOWN_MODEL / MISSING_CREDENTIAL 等)靠它区分,
      // 不能让它们混进普通失败、烧完重试额度后把 L0 一起清掉(见 catch 里的分支)。
      if (typeof failure?.code === 'string' && failure.code !== '') error.code = failure.code
      throw error
    }
    if (text.trim() === '') throw new Error('llm 返回空内容')
    return text
  }

  // ── SOUL 通道:信号 → 周回顾(§4.4)──────────────────────────────────────────
  const { reviewContext, handleSoulChannel } = createSoulChannel({ store, cfg, search, audit, soul })

  // ── 事件清洗(§16.6)────────────────────────────────────────────────────────
  const { cleanEvents } = createItemFilter({ cfg, audit })

  // ── 保留的唯一"关系"动作:去重命中 = 一次系统权重印证(§16.7 保留 reinforce)────
  // 取代 / 争议互记已随 B5=a 整段退役;事件不取代事件,旧的自然沉下去。
  async function reinforceDuplicate(id, sessionId, ts) {
    try {
      const updated = await store.memories.update(id, (cur) => applyReinforce(cur, ts, Date.now(), rankCfg))
      if (updated !== undefined) search.upsertMemory(updated)
      return updated
    } catch (error) {
      if (String(error?.message ?? error).includes('missing-key')) {
        // 目标在并发中被删除/改状态:静默跳过这条印证,不阻断本批。
        await audit.write('extract-reinforce-rejected', `targetId=${id} 更新时已不存在,跳过印证`, sessionId)
        return undefined
      }
      throw error
    }
  }

  // ── 事件 / 未决 / 行为律法候选落盘(§16.3 / §16.4 / §16.10.2)──────────────

  /** 一条记录是否属于本批(第二轮键是 `${base}:r2`,同批判定要认基键)。 */
  function sameBatchRecord(record, batchKey, baseBatchKey) {
    return record.batchKey === batchKey || record.batchKey === baseBatchKey
  }

  /** 事件记录的字段拼装(§16.3.1 的必填面;写路径是唯一把关处)。 */
  function buildEventRecord(item, ctx) {
    return {
      id: newId('m'),
      content: item.content,
      kind: 'event',
      source: item.source,
      ...(item.sensitive === true ? { sensitive: true } : {}),
      importance: item.importance,
      confidence: item.confidence,
      topic: item.topic,
      ...(item.points !== undefined && item.points.length > 0 ? { points: item.points } : {}),
      // §16.10.2:行为习惯候选只挂在事件上,由整理层统计出现次数后再建 rule 记录。
      ...(item.ruleHints !== undefined && item.ruleHints.length > 0 ? { ruleHints: item.ruleHints } : {}),
      // 记录的 filePaths = 所有 points 路径的并集(§16.6);锚根记写入时所在 worktree 顶层。
      ...(item.filePaths !== undefined && item.filePaths.length > 0
        ? { filePaths: item.filePaths, anchorRoot: ctx.ws.worktreeRoot ?? ctx.ws.gitRoot ?? ctx.ws.id }
        : {}),
      eventTime: item.eventTime,
      workspaceId: ctx.ws.id,
      workspaceLabel: ctx.ws.label,
      sessionId: ctx.sessionId,
      sourceRange: {
        startSeq: ctx.inputs[0].item.startSeq,
        endSeq: ctx.inputs[ctx.inputs.length - 1].item.endSeq,
      },
      evidence: [],
      status: 'active',
      createdAt: nowIso(),
      batchKey: ctx.batchKey,
    }
  }

  /**
   * 落一条事件;去重命中时保留"重复出现 = 一次系统权重印证"的既有语义(§16.7 保留 reinforce)。
   * 同批(含第二轮)命中的记录不补印证:一次观察不能因为模型重复输出被算成两次出现。
   */
  async function persistEventItem(item, ctx) {
    if (isFenced()) throw fencedError()
    if (ctx.isForgotten?.() === true) throw forgottenBatchError()
    // 半批重放:同一 batchKey + kind + content 已落盘则复用,不重复 put/embed。
    const batchExisting = [...store.memories.entries()]
      .find(([, m]) => m.batchKey === ctx.batchKey && m.kind === 'event' && m.content === item.content)
    if (batchExisting !== undefined) return { record: batchExisting[1], created: false, deduped: false }

    const candidate = { content: item.content, workspaceId: ctx.ws.id, kind: 'event', sessionId: ctx.sessionId }
    const outcome = await withMemoryWrite(async () => {
      // 落盘临界区内复查 hard forget(A9):hardForget 的级联 await 窗口里如果本批输入
      // 刚被隐藏/outbox 刚被标 skipped,这里必须停手;put 之后、返回之前再查一次,
      // 命中则回滚刚写入的那条(不把已遗忘的内容复活成 active)。
      if (isFenced()) throw fencedError()
      if (ctx.isForgotten?.() === true) throw forgottenBatchError()
      const duplicate = findDuplicate(store, candidate)
      if (duplicate !== undefined) return { duplicate }
      const record = buildEventRecord(item, ctx)
      await store.memories.put(record.id, record)
      if (isFenced() || ctx.isForgotten?.() === true) {
        await rollbackMemoryRecord(record.id)
        throw isFenced() ? fencedError() : forgottenBatchError()
      }
      search.upsertMemory(record)
      return { record }
    })

    if (outcome.duplicate !== undefined) {
      if (isFenced()) throw fencedError()
      if (ctx.isForgotten?.() === true) throw forgottenBatchError()
      const duplicate = outcome.duplicate
      // R14(0.6.6):重复出现 = 一次系统权重印证。三种情况不记:
      // ①hidden/archived 不复活;②不是 active(staged 有自己的转正路径);
      // ③本批(含第二轮)刚建出来的记录,或同批重复内容——同一次观察只算一次。
      const key = `${normalizeContent(item.content)}\u0000${normalizeEntity(item.entity)}\u0000${ctx.ws.id}`
      let resolved = duplicate
      if (duplicate.hidden !== true && duplicate.status === 'active'
        && !sameBatchRecord(duplicate, ctx.batchKey, ctx.baseBatchKey) && !ctx.reinforcedKeys.has(key)) {
        ctx.reinforcedKeys.add(key)
        const reinforced = await reinforceDuplicate(duplicate.id, ctx.sessionId, ctx.reinforceTs)
        if (reinforced !== undefined) resolved = reinforced
      }
      await audit.write('extract-dedupe', `${duplicate.id}: ${duplicate.status}${duplicate.hidden === true ? '/hidden' : ''}${resolved !== duplicate ? ';reinforce' : ''}`, ctx.sessionId)
      // hidden/archived 不复活、不覆盖;也不把它当 created。
      if (duplicate.hidden !== true && duplicate.status !== 'archived') {
        return { record: resolved, created: false, deduped: true }
      }
      return { record: undefined, created: false, deduped: true }
    }

    const record = outcome.record
    // 隐私判定交给 embedAfterWrite → 路由:这里再判一次就会把"隐私只补内置"整条跳过。
    await embedAfterWrite({ embedder, store, search, logger }, record, record.content, 'memory: 记忆 embed')
    return { record, created: true, deduped: false }
  }

  /**
   * 落一条未决(§16.4):照常进检索语料(参与候选)并补向量。
   *
   * 行为律法候选不在这里建记录(§16.10.2):`ruleHints` 只随事件落盘,整理层够次数才建。
   */
  async function persistPendings(item, ctx) {
    const list = Array.isArray(item.pendings) ? item.pendings : []
    let created = 0
    let deduped = 0
    for (const text of list) {
      if (isFenced()) throw fencedError()
      if (ctx.isForgotten?.() === true) throw forgottenBatchError()
      const batchExisting = [...store.memories.entries()]
        .find(([, m]) => m.batchKey === ctx.batchKey && m.kind === 'pending' && m.content === text)
      if (batchExisting !== undefined) continue
      const candidate = { content: text, workspaceId: ctx.ws.id, kind: 'pending', sessionId: ctx.sessionId }
      const outcome = await withMemoryWrite(async () => {
        if (isFenced()) throw fencedError()
        if (ctx.isForgotten?.() === true) throw forgottenBatchError()
        const duplicate = findDuplicate(store, candidate)
        if (duplicate !== undefined) return { duplicate }
        const record = {
          id: newId('m'),
          content: text,
          kind: 'pending',
          source: item.source,
          topic: item.topic,
          importance: item.importance,
          confidence: item.confidence,
          eventTime: item.eventTime,
          workspaceId: ctx.ws.id,
          workspaceLabel: ctx.ws.label,
          sessionId: ctx.sessionId,
          sourceRange: {
            startSeq: ctx.inputs[0].item.startSeq,
            endSeq: ctx.inputs[ctx.inputs.length - 1].item.endSeq,
          },
          evidence: [],
          status: 'active',
          createdAt: nowIso(),
          batchKey: ctx.batchKey,
        }
        await store.memories.put(record.id, record)
        if (isFenced() || ctx.isForgotten?.() === true) {
          await rollbackMemoryRecord(record.id)
          throw isFenced() ? fencedError() : forgottenBatchError()
        }
        search.upsertMemory(record)
        return { record }
      })
      if (outcome.duplicate !== undefined) {
        if (isFenced()) throw fencedError()
        if (ctx.isForgotten?.() === true) throw forgottenBatchError()
        deduped += 1
        // 同一内容重复出现:去重,不新建(§16.10.2);不补印证、不计数。
        await audit.write('extract-dedupe', `${outcome.duplicate.id}: ${outcome.duplicate.status}(pending)`, ctx.sessionId)
        continue
      }
      created += 1
      await embedAfterWrite({ embedder, store, search, logger }, outcome.record, outcome.record.content, 'memory: 记忆 embed')
    }
    return { created, deduped }
  }

  /** 落一轮事件:每条事件 + 它的 pendings / ruleHints。 */
  async function persistRound(items, ctx) {
    const records = []
    const counts = { events: 0, pendings: 0, ruleHints: 0 }
    let deduped = 0
    for (const item of items) {
      if (isFenced()) throw fencedError()
      if (ctx.isForgotten?.() === true) throw forgottenBatchError()
      const saved = await persistEventItem(item, ctx)
      if (saved.record !== undefined) records.push(saved.record)
      if (saved.created) counts.events += 1
      if (saved.deduped) deduped += 1
      const pendings = await persistPendings(item, ctx)
      counts.pendings += pendings.created
      deduped += pendings.deduped
      // §16.10.2:ruleHints 只随事件落盘,不在这里建 rule 记录——整理层统计 ≥2 次才建候选。
      counts.ruleHints += (item.ruleHints ?? []).length
    }
    return { records, counts, deduped }
  }

  // ── 主流程 ────────────────────────────────────────────────────────────────

  async function flushSession(sessionId) {
    if (!cfg.extractEnabled) return
    if (ctx.get('llm') === undefined) return // 只读模式(§7):outbox 积压不丢,热缓冲不过期
    const queued = outbox.pendingFor(sessionId)
    // §16.14.2 fail-closed:禁止区间文件在,却整份不可解析 / 超上限 → **停提炼**并如实报原因。
    // 不许"记一条审计然后继续跑"——那等于用户明确忘掉的对话照旧被写回事件池。
    // 停的只是提炼;事件写入、检索、注入不受影响(它们不碰会话原文)。
    if (hiddenRanges?.blocked === true) {
      const reason = `禁止区间不可用(fail-closed),提炼已停:${hiddenRanges.reason ?? '未知原因'}`
      if (!hiddenBlockedAudited.has(sessionId)) {
        hiddenBlockedAudited.add(sessionId)
        await audit.write('extract-blocked-hidden-ranges', reason, sessionId)
      }
      noteExtract(false, reason, queued.length, 0)
      return
    }
    // §2:停用工作区连"排队中的旧回合"也不提炼——只拦新回合是不够的:
    // 用户在停用之后还会收到重启 / 会话结束 / 手动整理这三次触发。
    const disabledRows = queued.filter(({ item }) => isWorkspaceDisabled(item.workspaceId, cfg.disabledWorkspaces))
    for (const { id, item } of disabledRows) {
      await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'skipped' })))
      await audit.write('extract-workspace-disabled', `工作区 ${item.workspaceId} 已停用,本回合不提炼`, item.sessionId ?? sessionId)
    }
    const items = disabledRows.length === 0
      ? queued
      : queued.filter(({ item }) => !isWorkspaceDisabled(item.workspaceId, cfg.disabledWorkspaces))
    if (items.length === 0) {
      // 可能全在退避中:按最早的 nextRetryAt 再醒,不能只等新回合。
      scheduler.scheduleNextRetry(sessionId)
      return
    }
    const resolved = resolveRoute(sessionId)
    // 配了但格式不对:直接失败(不回退到会话/默认模型),批次留在 pending。
    if (resolved.error !== undefined) {
      await noteRouteUnavailable(sessionId, `配置的提炼模型不可用:${resolved.error}`, items.length)
      return
    }
    const route = resolved.route
    if (route === undefined) {
      // 找不到该走哪条路也是一种"失败"(以前只写 logger.info,用户只感觉"没记住")。
      // 按会话限频一条:路由恢复前不反复报警。
      const reason = '没有可用的模型路由,提炼留待下批'
      logger.info(`memory: 会话 ${sessionId} 无可用模型路由,提炼留待下批`)
      await noteBatchFailure(`no-route:${sessionId}`, sessionId, reason, {
        final: false, batchTurns: items.length, chars: 0,
      })
      noteExtract(false, reason, items.length, 0)
      return
    }
    // 配了但 provider 已经不在:同样直接失败——不把"配置问题"混进重试预算(见 noteRouteUnavailable)。
    if (resolved.configured === true && !providerRegistered(route.provider)) {
      await noteRouteUnavailable(
        sessionId,
        `配置的提炼模型不可用:provider「${route.provider}」没有注册(检查拼写或对应 provider 插件是否启用)`,
        items.length,
      )
      return
    }

    // 批量输入上限:按回合整粒舍弃,不跨回合截断;只有入输入的回合标已消化(§3.2)。
    // R8a 起单回合先截工具输出/按 hotBufferTurnMaxChars 截断,不会因为"工具输出拼起来太长"而整条丢失。
    const inputs = []
    let total = 0
    let truncated = false
    let degradedCount = 0
    let hiddenCount = 0
    /** 被禁止区间拦下的回合数(§16.14.2);审计按会话在 intersects 内汇总,这里只计数。 */
    let hiddenRangeCount = 0
    for (const { id, item } of items) {
      // §16.14.2:回合包与禁止区间相交 → 该回合**不进提炼**,并把 outbox 标 skipped
      // (不标的话每次 flush 都会重新捞到它,永远重试同一条已忘掉的对话)。
      // 判据是内存快照查询:同 sessionId + 区间重叠,或整会话禁止。
      if (hiddenRanges?.intersects?.(item.sessionId, item.startSeq, item.endSeq) === true) {
        await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'skipped' })))
        hiddenRangeCount += 1
        visibleStats.hiddenRangeSuppressed += 1
        continue
      }
      const got = await turnText(item)
      if (got === null) continue // 原文与副本都不可得:留 pending,启动对账兜底
      if (got.hidden === true) {
        // hard forget 已覆盖该回合:outbox 终止,绝不能再提炼成 L2(A9)。
        await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'skipped' })))
        await audit.write('extract-hidden-skipped', `回合 ${item.turn} 的 L0 已 hard forget,跳过提炼`, sessionId)
        hiddenCount += 1
        continue
      }
      if (total + got.text.length > cfg.extractMaxInputChars) {
        truncated = true
        break
      }
      inputs.push({ id, item, text: got.text, role: got.role })
      total += got.text.length
      if (got.degraded) degradedCount += 1
    }
    if (inputs.length === 0 && items.length > 0) {
      if (hiddenCount === items.length) return
      // 全被禁止区间挡了 = 正常结果(用户明确遗忘),不是失败:那些 outbox 行已标 skipped。
      if (hiddenRangeCount > 0 && hiddenRangeCount + hiddenCount === items.length) {
        noteExtract(true, '', items.length, 0)
        return
      }
      // 没截断却一个输入都没有 = 原文与副本都拿不到(不是超长)。这条以前借用"超长回合"的
      // 分支,审计写 extract-oversized-turn、原因写"超 N 字符",全是错的。留 pending 等
      // 启动对账 / 下次会话日志可读时再试,不标死信。
      if (!truncated) {
        await audit.write('extract-input-unavailable', `本批 ${items.length} 个回合的原文都拿不到(会话日志与副本均不可读),留待下次`, sessionId)
        noteExtract(false, '原文不可得(会话日志与热缓冲副本都读不到),留待下次', items.length, 0)
        return
      }
      // 单回合超上限:R8a/R8b 之后单回合已先按 hotBufferTurnMaxChars 截断(留头留尾),进不来这里;
      // 只剩"配置互相矛盾"(hotBufferTurnMaxChars > extractMaxInputChars)时的安全网。
      // 标记跳过防死循环;L0 副本一并标死信:否则它既不消化也不过期(TTL 只清死信),
      // 会永久占着检索池和"未消化"计数——2026-09-17 一致性复核发现的状态泄漏。
      const { id, item } = items[0]
      await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'skipped' })))
      for (const copy of copiesOfTurn(item.sessionId, item.turn)) {
        if (copy.entry.deadLettered !== true) await hotbuffer.markDeadLettered(copy.id)
      }
      await audit.write('extract-oversized-turn', `回合 ${item.turn} 超 ${cfg.extractMaxInputChars} 字符,整粒跳过(L0 副本按死信交给 TTL 清)`, sessionId)
      // R15a:整粒跳过是"永久丢一条",计入 drops.oversized 并如实标失败(不是"正常")。
      noteDrop('oversized')
      noteExtract(false, `回合超 ${cfg.extractMaxInputChars} 字符,整粒跳过(检查 hotBufferTurnMaxChars / extractMaxInputChars 配置)`, items.length, 0)
      return
    }
    if (truncated) await audit.write('extract-input-truncated', `批输入超 ${cfg.extractMaxInputChars} 字符,本批 ${inputs.length}/${items.length} 回合`, sessionId)
    for (let i = 0; i < degradedCount; i++) {
      await audit.write('extract-fallback-hotcopy', '原文不可得,退化为热缓冲副本提炼', sessionId)
    }
    if (inputs.length === 0) return

    const first = items[0].item
    // R29:worktree 顶层取自 outbox 引用(写入时记录)。旧 outbox 缺该字段时保持 undefined,
    // 落 anchorRoot 时回退 gitRoot / workspaceId——即旧记录的 git 根口径,不重解释旧数据。
    const ws = {
      id: first.workspaceId,
      label: first.workspaceLabel,
      gitRoot: first.gitRoot,
      worktreeRoot: first.worktreeRoot,
    }
    const inputIds = inputs.map((x) => x.id)
    const baseBatchKey = sha1(`${sessionId}:${inputIds.slice().sort().join(',')}`)
    // R14:去重印证的幂等键/发生时间 = 本批第一回合的 outbox createdAt——同一批重试取到同一个
    // 值,不会把一次观察重复记成多次出现;证据衰减也从这次观察的时间算起(不是重试的墙钟)。
    const reinforceTs = inputs[0].item.createdAt ?? nowIso()
    // R13b:整批的说话角色——只有所有回合都判成"用户说的"才记 user,混合/助手/工具一律
    // assistant(宁可低估,不误标用户)。来源不采信模型自报。
    const batchRole = batchRoleOf(inputs.map((x) => x.role))
    if (batchRole === 'user') {
      await audit.write('extract-source-user-span', `本批原文全部来自用户消息,来源按 user 记(回合 ${inputs[0].item.turn}~${inputs[inputs.length - 1].item.turn})`, sessionId)
    }

    // 候选集(§16.5.3):关系机制退役后只服务"topic 归属 + 是否继续";两轮共用一次检索。
    let candidateCache
    async function loadCandidates() {
      if (candidateCache !== undefined) return candidateCache
      const batchQuery = truncateChars(inputs.map((x) => x.text).join('\n'), RELATION_QUERY_CHARS)
      const hits = await search.search({
        query: batchQuery,
        current: { workspaceId: ws.id, sessionId },
        purpose: 'relation',
        limit: cfg.relationCandidateTopK,
      })
      candidateCache = (hits ?? []).filter(({ record }) => (
        normalizeWorkspacePath(record.workspaceId) === normalizeWorkspacePath(ws.id)
        || normalizeEntity(record.entity) === 'user' // 用户级偏好允许跨项目进入候选;topic 归属仍按本工作区
      ))
      return candidateCache
    }

    /** 两轮共用同一套清洗闸(§16.6);丢弃计数与落盘计数各记一次。 */
    async function cleanParsedEvents(parsed) {
      const raw = Array.isArray(parsed?.events) ? parsed.events : []
      const { kept, rejected } = await cleanEvents(raw, sessionId, batchRole)
      noteDrop('lowConfidence', rejected.lowConfidence)
      noteDrop('injection', rejected.injection)
      noteDrop('secret', rejected.secret)
      noteDrop('noTopic', rejected.noTopic)
      return kept
    }

    /**
     * 拆分保护(§16.5.1 / §16.5.2):`events.length > 1` 时 `basis` 必填且非空;
     * 缺失 = 拆分无效:取第一个 content 合并成一条,其余 content 进 points,并审计。
     * 其余事件挂着的 pendings / ruleHints 一并并入(别让"合并"顺手扔掉用户的数据)。
     */
    async function applySplitGuard(events) {
      if (events.length <= 1) return events
      // 依据挂在任意一条上即可(模型可能只写在第一条;只要说得出为什么拆,就不合并)。
      if (events.some((event) => typeof event.basis === 'string' && event.basis.trim() !== '')) return events
      const [first, ...rest] = events
      const points = [...(first.points ?? [])]
      for (const event of rest) {
        points.push({ text: event.content, ...((event.filePaths ?? []).length > 0 ? { filePaths: event.filePaths } : {}) })
      }
      const mergedPoints = points.slice(0, EVENT_POINTS_MAX)
      await audit.write(
        'extract-split-invalid',
        `模型给出 ${events.length} 条事件但缺少拆分依据 basis,合并成 1 条(其余 ${mergedPoints.length - (first.points ?? []).length}/${rest.length} 条正文进 points)`,
        sessionId,
      )
      return [{
        ...first,
        points: mergedPoints,
        // 合并后记录里的 filePaths 仍必须是 points 路径的并集(§16.6)。
        filePaths: [...new Set(mergedPoints.flatMap((point) => point.filePaths ?? []))],
        pendings: [...new Set([...(first.pendings ?? []), ...rest.flatMap((event) => event.pendings ?? [])])],
        ruleHints: [...new Set([...(first.ruleHints ?? []), ...rest.flatMap((event) => event.ruleHints ?? [])])],
      }]
    }

    /** 第二轮与第一轮的重述判定:同 topic 且内容相同 / 互相包含(§16.5.1 "同 topic 且内容相似")。 */
    function isRestatement(a, b) {
      const topicA = normalizeForMatch(a.topic).replace(/\s+/g, '')
      const topicB = normalizeForMatch(b.topic).replace(/\s+/g, '')
      if (topicA === '' || topicA !== topicB) return false
      const contentA = normalizeContent(a.content)
      const contentB = normalizeContent(b.content)
      if (contentA === '' || contentB === '') return false
      return contentA === contentB || contentA.includes(contentB) || contentB.includes(contentA)
    }

    try {
      if (isFenced()) throw fencedError()
      await outbox.markExtracting(inputIds)
      // 批次完成标记:两轮产物 + SOUL 提议都处理完才写(§16.5.1 崩溃重放)。
      const completed = batchAlreadyDone(baseBatchKey)
      const written = { events: 0, pendings: 0, ruleHints: 0, deduped: 0 }
      let overflowRounds = 0
      let droppedOverflow = 0
      let round1Events = []
      let overflow = false
      // 第一轮报回但没写的条数(第二轮没补上时并入丢弃计数;崩溃重放从答卷恢复)。
      let r1OverflowCount = 0

      const addCounts = (result) => {
        written.events += result.counts.events
        written.pendings += result.counts.pendings
        written.ruleHints += result.counts.ruleHints
        written.deduped += result.deduped
      }
      const batchCtx = {
        baseBatchKey, inputs, ws, sessionId, reinforceTs,
        reinforcedKeys: new Set(),
        // 落盘临界区(A9)复查:本批输入是否已被 hard forget / 隐藏区间覆盖
        isForgotten: () => batchForgotten(inputs),
      }

      if (!completed) {
        // ── 第一轮:≤2 条事件(§16.5.1)──────────────────────────────────────
        let r1Payload = await readBatchPayload(baseBatchKey)
        let r1Parsed = r1Payload?.parsed ?? null
        let r1Review = null
        const ensureReview = () => {
          // §4.4:周回顾判定在**构建 prompt 之前**算好,后续落盘用同一份(不在两处各算一次)。
          if (r1Review === null) r1Review = reviewContext()
          return r1Review
        }

        if (r1Payload === null) {
          r1Review = ensureReview()
          const candidates = await loadCandidates()
          const output = await callLlm(route, sessionId, buildPrompt(cfg, inputs, candidates, r1Review))
          r1Parsed = safeJsonExtract(output)
          if (r1Parsed === null) throw new Error('提炼输出不是合法 JSON')
          const events = await applySplitGuard(await cleanParsedEvents(r1Parsed))
          overflow = events.length > EVENT_MAX_PER_BATCH
          const writeItems = events.slice(0, EVENT_MAX_PER_BATCH)
          // 第一轮报回但没写下的条数:第二轮没补上时也算丢弃(§16.5.1),持久化后崩溃重放不丢计数。
          r1OverflowCount = Math.max(0, events.length - writeItems.length)
          // 先写答卷再落事实:崩溃窗口内重放不再问模型,避免措辞漂移造成重复(§16.5.1)。
          await saveBatchPayload(baseBatchKey, sessionId, {
            round: 1, parsed: r1Parsed, events: writeItems, overflowCount: r1OverflowCount, recordedIds: [], done: false, overflow, soulDone: false,
          })          // hard forget 与本批并发:LLM/答卷返回后必须复查再落盘(A9 的 P0 竞态)。
          if (await abortForgottenBatch(inputs, baseBatchKey, sessionId)) return
          const result = await persistRound(writeItems, { ...batchCtx, batchKey: baseBatchKey })
          round1Events = writeItems
          addCounts(result)
          await saveBatchPayload(baseBatchKey, sessionId, {
            round: 1, parsed: r1Parsed, events: writeItems, overflowCount: r1OverflowCount,
            recordedIds: result.records.map((record) => record.id), done: true, overflow, soulDone: false,
            counts: result.counts, deduped: result.deduped,
          })
        } else if (r1Payload.done === true) {
          // 第一轮已写完:跳过 LLM 与写入;`overflow` 决定要不要补第二轮。
          await audit.write('extract-batch-replayed', `${baseBatchKey}: 第一轮答卷已落盘,跳过 LLM 与写入`, sessionId)
          round1Events = Array.isArray(r1Payload.events) ? r1Payload.events : []
          r1OverflowCount = Number(r1Payload.overflowCount) || 0
          overflow = r1Payload.overflow === true || round1Events.length > EVENT_MAX_PER_BATCH
          // 崩溃重放的批次完成审计要如实反映本批两轮的总产出,不能写成 0。
          if (r1Payload.counts !== undefined) addCounts({ counts: r1Payload.counts, deduped: r1Payload.deduped ?? 0 })
        } else {
          // 第一轮写到一半被杀:按已保存答卷补齐未落盘的事件。
          // 落盘侧按 batchKey+content 幂等,已写过的不会写第二份(§16.5.1 崩溃重放)。
          await audit.write('extract-round-abandoned', `批次 ${baseBatchKey} 第一轮未完成(崩溃中断),按已保存答卷补齐剩余事件`, sessionId)
          const resumeItems = Array.isArray(r1Payload.events) ? r1Payload.events : []
          if (await abortForgottenBatch(inputs, baseBatchKey, sessionId)) return
          const result = await persistRound(resumeItems, { ...batchCtx, batchKey: baseBatchKey })
          round1Events = resumeItems
          r1OverflowCount = Number(r1Payload.overflowCount) || 0
          overflow = r1Payload.overflow === true || resumeItems.length > EVENT_MAX_PER_BATCH
          addCounts(result)
          await saveBatchPayload(baseBatchKey, sessionId, {
            ...r1Payload,
            done: true,
            recordedIds: result.records.map((record) => record.id),
            events: resumeItems,
            overflow,
            counts: result.counts,
            deduped: result.deduped,
          })
        }

        if (isFenced()) throw fencedError()
        if (await abortForgottenBatch(inputs, baseBatchKey, sessionId)) return
        // SOUL 通道:只对第一轮调一次(§16.5.1),用 payload 的 soulDone 做幂等。
        if (r1Payload?.soulDone !== true) {
          const soulOutcome = await handleSoulChannel(r1Parsed ?? {}, ensureReview(), ws, sessionId, baseBatchKey)
          if (isFenced()) throw fencedError()
          noteDrop('injection', soulOutcome.drops.injection)
          noteDrop('secret', soulOutcome.drops.secret)
          const current = await readBatchPayload(baseBatchKey)
          if (current !== null) await saveBatchPayload(baseBatchKey, sessionId, { ...current, soulDone: true })
        }

        // ── 第二轮:第一轮报回第 3 件及以后时同批补炼,≤1 条(§16.5.1)────────
        if (overflow) {
          const round2Key = `${baseBatchKey}:r2`
          const r2Payload = await readBatchPayload(round2Key)
          if (r2Payload !== null) {
            if (r2Payload.done === true) {
              await audit.write('extract-batch-replayed', `${round2Key}: 第二轮答卷已落盘,跳过`, sessionId)
              if (r2Payload.counts !== undefined) addCounts({ counts: r2Payload.counts, deduped: r2Payload.deduped ?? 0 })
              droppedOverflow += Number(r2Payload.extra) || 0
            } else {
              // 第二轮写到一半被杀:按已保存答卷补齐(落盘侧按 batchKey+content 幂等),
              // 不能再"只审计然后跳过"——那会让第 3 件永久消失(§16.5.1 崩溃重放)。
              const resumeItems = Array.isArray(r2Payload.events) ? r2Payload.events : []
              await audit.write(
                'extract-round-abandoned',
                `批次 ${baseBatchKey} 第二轮未完成(崩溃中断),按已保存答卷补齐 ${resumeItems.length} 条`,
                sessionId,
              )
              if (await abortForgottenBatch(inputs, baseBatchKey, sessionId)) return
              const result = resumeItems.length > 0
                ? await persistRound(resumeItems, { ...batchCtx, batchKey: round2Key })
                : { records: [], counts: { events: 0, pendings: 0, ruleHints: 0 }, deduped: 0 }
              addCounts(result)
              const extra = Number(r2Payload.extra) || 0
              droppedOverflow += extra
              await saveBatchPayload(round2Key, sessionId, {
                ...r2Payload,
                done: true,
                recordedIds: result.records.map((record) => record.id),
                counts: result.counts,
                deduped: result.deduped,
              })
              if (extra > 0) {
                await audit.write(
                  'extract-event-overflow',
                  `批次 ${baseBatchKey} 两轮合计超过 ${EVENT_MAX_PER_BATCH + EVENT_MAX_PER_ROUND2} 条:重放时补记丢弃 ${extra} 条`,
                  sessionId,
                )
              }
            }
          } else {
            const recorded = round1Events.map((event) => ({ topic: event.topic, content: event.content }))
            let parsed2 = null
            try {
              const candidates = await loadCandidates()
              const output = await callLlm(route, sessionId, buildPrompt(cfg, inputs, candidates, null, { round: 2, recorded }))
              parsed2 = safeJsonExtract(output)
              if (parsed2 === null) throw new Error('第二轮输出不是合法 JSON')
            } catch (error) {
              if (isFenced()) throw fencedError()
              // 第二轮失败不回滚第一轮,也不重跑整批(§16.5.1):记审计,保留已写的事件。
              await audit.write('extract-round-abandoned', `批次 ${baseBatchKey} 第二轮失败(保留第一轮):${error?.message ?? error}`, sessionId)
            }
            if (parsed2 !== null) {
              overflowRounds = 1
              const candidates2 = await cleanParsedEvents(parsed2)
              const fresh = []
              for (const item of candidates2) {
                // 第二轮先与第一轮去重再取第一条:同 topic 且内容相似 = 重述,不写、不 reinforce。
                if (round1Events.some((event) => isRestatement(event, item))) {
                  await audit.write('duplicate-r2', `${baseBatchKey}: 第二轮产出与第一轮同 topic 重述,不重复写: ${truncateChars(item.content, 120)}`, sessionId)
                  continue
                }
                fresh.push(item)
              }
              const take = fresh.slice(0, EVENT_MAX_PER_ROUND2)
              // 两轮合计上限 3:第一轮多报的 + 第二轮没取上的都算丢弃(不能只算第二轮)。
              const extra = Math.max(0, r1OverflowCount + fresh.length - take.length)
              await saveBatchPayload(round2Key, sessionId, {
                round: 2, parsed: parsed2, events: take, extra, recordedIds: [], done: false,
              })
              if (await abortForgottenBatch(inputs, baseBatchKey, sessionId)) return
              const result = take.length > 0
                ? await persistRound(take, { ...batchCtx, batchKey: round2Key })
                : { records: [], counts: { events: 0, pendings: 0, ruleHints: 0 }, deduped: 0 }
              addCounts(result)
              await saveBatchPayload(round2Key, sessionId, {
                round: 2, parsed: parsed2, events: take, extra,
                recordedIds: result.records.map((record) => record.id), done: true,
                counts: result.counts, deduped: result.deduped,
              })
              if (extra > 0) {
                // 两轮合计超过 3 条:丢弃 + 审计 + 计数(§16.5.1);不塞进 points——
                // 塞进去的内容既不会被检索也不会被注入,等于永久不可见。
                droppedOverflow += extra
                await audit.write(
                  'extract-event-overflow',
                  `批次 ${baseBatchKey} 两轮合计超过 ${EVENT_MAX_PER_BATCH + EVENT_MAX_PER_ROUND2} 条:丢弃 ${extra} 条`
                    + `(第一轮多报 ${r1OverflowCount} + 第二轮多报 ${fresh.length} - 补写 ${take.length})`,
                  sessionId,
                )
              }
            }
          }
        }

        if (isFenced()) throw fencedError()
        const writtenTotal = written.events + written.pendings + written.ruleHints
        // 只有全部产物 / SOUL 提议处理完才写;半批不写,重放补齐(§16.5.1)。
        await audit.write(
          'extract-batch-done',
          `${baseBatchKey}: 事件 ${written.events} / 未决 ${written.pendings} / 律法候选 ${written.ruleHints}(两轮合计写入 ${writtenTotal} 条)`,
          sessionId,
        )
        // §14 使用观测:提炼产出计数(只记录,不影响落盘结果)。
        usage?.recordCounters({
          'extract.runs': 1,
          'extract.ok': 1,
          'extract.events': written.events,
          'extract.pendings': written.pendings,
          'extract.ruleHints': written.ruleHints,
          'extract.overflowRounds': overflowRounds,
          'extract.dropped': droppedOverflow,
          'extract.deduped': written.deduped,
        })
      }

      if (isFenced()) throw fencedError()
      // 只有实际进入输入的回合标"已消化"(§3.2)。同 (sessionId,turn) 的全部残留副本一起标
      // (重复投递的旧数据可能留下不止一条 L0);标记写入失败不得静默放行 markDone。
      const digestIds = []
      for (const x of inputs) {
        for (const copy of copiesOfTurn(x.item.sessionId, x.item.turn)) {
          if (!digestIds.includes(copy.id)) digestIds.push(copy.id)
        }
      }
      const digestResult = await hotbuffer.markDigested(digestIds)
      if (digestResult?.ok !== true) {
        const failed = digestResult?.failed?.[0]
        const message = `已消化标记写入失败(${failed?.id ?? '未知'}: ${failed?.error ?? '未知错误'})`
        // 不烧 outbox 重试额度、不进死信、不删批次答卷:答卷里记着 done,下次重试直接走
        // batchAlreadyDone,只补标 digested 与收尾,不会再问一次模型。
        await outbox.markDeferred(inputIds, new Error(message), { backoffMs: DIGEST_RETRY_BACKOFF_MS })
        await audit.write(
          'extract-digest-mark-failed',
          `批次 ${baseBatchKey} ${message};保留 L0 与批次答卷,稍后只重试标记与收尾(不重复提炼)`,
          sessionId,
        )
        noteExtract(false, message, inputs.length, total)
        logger.info(`memory: ${message}(会话 ${sessionId}),${Math.round(DIGEST_RETRY_BACKOFF_MS / 1000)}s 后重试`)
        scheduler.scheduleNextRetry(sessionId)
        return
      }
      if (isFenced()) throw fencedError()
      await outbox.markDone(inputIds)
      await deleteBatchPayloads(baseBatchKey)
      // 批次上限截断时还会有 pending:按它们的 due 继续排,不依赖用户再发一轮。
      if (outbox.pendingCount(sessionId) > 0) scheduler.scheduleNextRetry(sessionId)
      failedBatches.delete(baseBatchKey) // 本批已成功:清掉失败限频占位
      routeUnavailableAudited.delete(`llm-route:${sessionId}`) // 配置曾坏过、这次成功:允许下次再报警
      noteExtract(true, '', inputs.length, total)
    } catch (error) {
      // 代际隔离(热重建超时/卸载):旧一代不得再改任何状态;outbox 行保持 extracting,
      // 由新一代启动 reconcile 回置 pending 后只提炼一次。
      if (isFenced() || error?.code === FENCED_ERROR_CODE) {
        logger.info(`memory: 提炼代际已切换,放弃旧一代的写入(${sessionId})`)
        return
      }
      // 落盘临界区里发现本批输入已被 hard forget/隐藏区间覆盖:与 LLM 返回后的复查同一条
      // 放弃路径(退行、清答卷、审计),只是更晚发现。
      if (error?.code === FORGOTTEN_ERROR_CODE) {
        await abortForgottenBatch(inputs, baseBatchKey, sessionId)
        return
      }
      const message = error?.message ?? String(error)
      // 配置类错误(模型名写错/被删、凭据没配、元数据不可用):**不分路由来源**都不烧重试
      // 额度、不进死信(死信会连 L0 一起清掉)。默认/会话路由的模型失效同样是配置问题,
      // 和配置路由走同一 deferred 语义;批次退回 pending,修正后的下一次触发照常提炼。
      if (isRouteConfigError(error?.code)) {
        await outbox.markDeferred(inputIds, error)
        await noteRouteUnavailable(sessionId, `配置的提炼模型不可用:${message}`, inputs.length)
        logger.info(`memory: 提炼配置失败(${sessionId}): ${message}`)
        return
      }
      await outbox.markFailure(inputIds, error)
      // 死信联动热缓冲 TTL(§3.1)
      for (const id of inputIds) {
        const item = store.outbox.get(id)
        if (item?.status === 'dead') {
          for (const copy of copiesOfTurn(item.sessionId, item.turn)) {
            if (copy.entry.deadLettered !== true) await hotbuffer.markDeadLettered(copy.id)
          }
        }
      }
      // R15a:失败记录按批次限频。本批所有输入都转死信 = 彻底失败 → 只留一条最终记录
      // (首次即耗尽时不再先写"将重试",避免自相矛盾);否则写第一次失败,让用户马上知道原因。
      const allDead = inputIds.every((id) => {
        const row = store.outbox.get(id)
        return row === undefined || row.status === 'dead'
      })
      await noteBatchFailure(baseBatchKey, sessionId, message, { final: allDead, batchTurns: inputs.length, chars: total })
      noteExtract(false, message, inputs.length, total)
      if (outbox.pendingCount(sessionId) > 0) scheduler.scheduleNextRetry(sessionId)
      logger.info(`memory: 提炼失败(${sessionId}): ${message}`)
    }
  }

  return {
    notifyTurn: scheduler.notifyTurn,
    forceSession: scheduler.forceSession,
    flushAll: scheduler.flushAll,
    flushNow: scheduler.flushNow,
    pruneBatchPayloads,
    dispose: scheduler.dispose,
    stats,
  }
}
