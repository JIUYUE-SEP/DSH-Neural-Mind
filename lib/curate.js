/**
 * 整理层编排(§16.8):把散事件聚成可读的结构。
 *
 * 一次整理做六件事(顺序写死):
 *   ① 取水位之后的事件(增量);
 *   ② topic 归并(改名 + 写 topic 记录);
 *   ③ 未决判定(已决归档 / 超期归档,**全表扫**);
 *   ④ 行为律法候选汇总 + 生命周期;
 *   ⑤ 事件无活动归档(**全表扫**);
 *   ⑥ 主题概览(模型写,失败保留上一版);
 *   → 最后写一行 `runs` 并推进水位。
 *
 * 三条硬纪律:
 *  - **归档不受水位限制**:事件/行为律法的"无活动归档"与未决超期每次整理**全表扫**
 *    (§16.8.4)。只按水位增量处理的话,池子只增不减——水位只约束"事件 → topic 的增量处理"。
 *  - **临界区要短**:每条记录一次短写;LLM 调用、概览、文件读取都在 `withMemoryWrite` 之外
 *    (`lib/dedupe.js` 的注释明确要求不要把 LLM/embedding 放进来)。
 *  - **失败不推进水位**:抛错也写一行 `runs`(`ok:false`),下次从同一个水位再试——
 *    否则一次失败会把这段时间的事件永久跳过。
 *
 * 整理不等提炼(§16.8.4):只处理当前已存在的事件,提炼退避/重试期间照常整理。
 * 停用工作区(§2)完全不介入:不归并、不归档、不提候选——"停用"就是别碰它。
 */
import { pluginSource } from './compat.js'
import {
  createDigest,
  isAfterWatermark,
  runIdOf,
  topicIdOf,
} from './curate-digest.js'
import {
  buildTopicEventIndex,
  expireRules,
  findClosingEvent,
  pendingSlotKey,
  stageRuleCandidates,
} from './curate-rule.js'
import { applyTopicMerges, normalizeTopicName, planWorkspaceTopics, topicKeyOf } from './curate-topic.js'
import { withMemoryWrite } from './dedupe.js'
import { ageDays, bestEffort, DAY_MS, newId, safeJsonExtract, truncateChars } from './util.js'
import { isWorkspaceDisabled } from './workspace.js'

/**
 * 概览调模型的超时。与 `lib/extract.js` 的 `EXTRACTION_TIMEOUT_MS` **同值但各自持有**:
 * 从提炼模块 import 一个私有常量会把整理层绑到提炼的加载图上(而整理层的纪律恰恰是
 * "不 import extract.js"的反向,避免成环,见 §16.8.2 的说明)。
 */
const CURATION_LLM_TIMEOUT_MS = 120_000

/** 概览按 topic 分批,单批 ≤20 个(§16.8.6)。 */
export const OVERVIEW_BATCH_TOPICS = 20

/** 每个 topic 送给概览模型的近期事件条数(只用于写 2–3 句叙述,不是全量)。 */
export const OVERVIEW_EVENTS_PER_TOPIC = 5

/** 概览系统提示:让模型只吐 JSON,并明确"没发生什么就别编"。 */
const OVERVIEW_SYSTEM_PROMPT = `你是记忆整理器。用户会把若干「主题」以及每个主题近期的事件列给你。
请为每个主题写一段 2–3 句的中文叙述,回答"这件事到哪了":做了什么、结论是什么、还有什么没定。
要求:
- 只写事实,只依据给定的事件;没有依据的话不要补;
- 不要写日期、编号、代码路径、命令;
- 每个主题一段,不超过 120 字;
- 只输出 JSON,形状:{"topics":[{"id":"<给定的 id>","overview":"<叙述>"}]}
- 不知道或没有可写的内容,就不要在输出里包含该主题。`

/** 记录级时间锚(`eventTime` 优先,退化到 `createdAt`),解析失败返回 null。 */
function timeOf(record) {
  const at = Date.parse(record?.eventTime ?? record?.createdAt ?? '')
  return Number.isNaN(at) ? null : at
}

/**
 * 事件按时间升序(旧 → 新):eventTime 优先,退化到 createdAt,再按 id 稳定收尾。
 * 概览的"近期 N 条"必须建立在排好序的列表上——`store.memories` 的迭代序是存储/插入序
 * (记录 id 是随机 UUID),直接 `slice(-N)` 取到的并不是最近发生的事。
 */
function byEventTime(a, b) {
  const left = timeOf(a) ?? 0
  const right = timeOf(b) ?? 0
  if (left !== right) return left - right
  const leftCreated = String(a?.createdAt ?? '')
  const rightCreated = String(b?.createdAt ?? '')
  if (leftCreated !== rightCreated) return leftCreated < rightCreated ? -1 : 1
  const leftId = String(a?.id ?? '')
  const rightId = String(b?.id ?? '')
  return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
}

/**
 * 配置的 provider 还在不在?只在**能证明缺席**时返回 false:
 * 服务形状不认识 / `listProviders` 抛错一律放行,交给 `llm.stream` 自己去报错。
 * 与 `lib/extract.js` 同口径(两处都只做这一件事,不值得为它抽公共模块)。
 */
function providerRegistered(llmService, provider) {
  try {
    const list = llmService?.listProviders?.()
    if (!Array.isArray(list)) return true
    return list.some((info) => info?.id === provider)
  } catch {
    // 读不到 provider 清单 ≠ provider 死了:放行,让 llm.stream 报真正的调用错误。
    return true
  }
}

/** 同工作区 + 同 topic 的记录键(归并/归档/未决判定共用一种拼法)。 */
function topicSlot(workspaceId, topic) {
  // 槽键只有一份实现:workspaceId + topic(§16.4.1 的判定与 §16.8.6 的概览共用同一口径)。
  return pendingSlotKey({ workspaceId, topic })
}

/** 两个字符串数组是否逐项相同(判断 topic 记录有没有真的变,省一次写盘)。 */
function sameStringList(a, b) {
  const left = Array.isArray(a) ? a : []
  const right = Array.isArray(b) ? b : []
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return false
  return true
}

/**
 * 推进水位:取本次实际处理到的最大 `(createdAt, id)`。**不是** `runs.at`、也不是 `finishedAt`
 * ——按开始时间算会每次重扫上一轮窗口;按结束时间算会永久漏掉整理期间写入的事件(§16.8.4)。
 */
export function advanceWatermark(previous, events) {
  let best = previous
  for (const record of events ?? []) {
    const createdAt = String(record?.createdAt ?? '')
    const id = String(record?.id ?? '')
    if (createdAt === '') continue
    if (best === null || best === undefined
      || createdAt > best.watermarkAt
      || (createdAt === best.watermarkAt && id > best.watermarkId)) {
      best = { watermarkAt: createdAt, watermarkId: id }
    }
  }
  return best ?? null
}

/**
 * 一次整理编排。
 *
 * @param options.store - `openStore()` 的返回值(需要 `memories` / `digest` / `digestPersisted`)
 * @param options.cfg - 纯值配置(`curation.*` / `stagingAutoArchiveDays` / `injectionGuard` / `disabledWorkspaces`)
 * @param options.search - 检索实例(改名后重灌语料、归档后同步语料);缺席时只写库
 * @param options.audit / options.logger - 审计与日志
 * @param options.usage - 使用观测(`recordCounters`);缺席时只跑不计数
 * @param options.llm - 模型服务对象(形状同 `lib/extract.js`:`stream({…})` 产 `text-delta`);
 *   也可以是**取模型的函数**(服务晚到时能拿到最新实例)
 * @param options.route - `() => ({ provider, model } | { configured, error } | undefined)`;概览优先用
 *   配置的 `llm.overview`(见 lib/llmroute.js),没配才走 `agentDefaultModel`
 * @param options.now - 时钟(测试注入)
 */
export function createCurator({ store, cfg, search, audit, logger, usage, llm, route, now = () => Date.now() }) {
  const digest = createDigest({ store, audit, logger })
  const resolveLlm = typeof llm === 'function' ? llm : () => llm
  const resolveRoute = typeof route === 'function' ? route : () => undefined
  /** 并发闸:定时器与手动入口可能同时到,重入会写两份 runs、推两次水位。 */
  let running = false

  const noteCounters = (patch) => {
    try {
      usage?.recordCounters?.(patch)
    } catch (error) {
      logger?.info?.(`memory: 整理计数失败(已忽略): ${error?.message ?? error}`)
    }
  }

  /** 停用工作区不介入(§2);未标工作区的记录照常处理(不能因为缺字段把数据冻住)。 */
  function workspaceAllowed(workspaceId) {
    const id = typeof workspaceId === 'string' ? workspaceId : ''
    if (id === '') return true
    return !isWorkspaceDisabled(id, cfg?.disabledWorkspaces)
  }

  // ── topic 归并(主流程步骤 ②)─────────────────────────────────────────────────────────────

  /**
   * 归并 + 写 topic 记录。
   *
   * 归并要看**该工作区的全部事件**(不只是新增):域名丢了以后要能从事件重建,
   * 而"改名"必须覆盖旧事件,只改新增的会留下两个名字并存。
   *
   * @returns `{ merged, rows, changedRows }`:改名次数、写下的 topic 记录、有新增事件的记录
   */
  async function curateTopics({ events, fresh, nowMs }) {
    const updatedAt = new Date(nowMs).toISOString()
    const existing = digest.readTopics()
    const eventsByWorkspace = new Map()
    for (const event of events) {
      if (!workspaceAllowed(event.workspaceId)) continue
      const ws = String(event.workspaceId ?? '')
      const list = eventsByWorkspace.get(ws)
      if (list === undefined) eventsByWorkspace.set(ws, [event])
      else list.push(event)
    }
    const topicsByWorkspace = new Map()
    for (const topic of existing) {
      if (topic === null || typeof topic !== 'object') continue
      const ws = String(topic.workspaceId ?? '')
      const list = topicsByWorkspace.get(ws)
      if (list === undefined) topicsByWorkspace.set(ws, [topic])
      else list.push(topic)
    }
    const freshIds = new Set(fresh.map((event) => event.id))
    let merged = 0
    const rows = []
    const changedRows = []
    for (const [workspaceId, list] of eventsByWorkspace) {
      const previousTopics = topicsByWorkspace.get(workspaceId) ?? []
      const plan = planWorkspaceTopics({ events: list, topics: previousTopics })
      const applied = await applyTopicMerges({ store, search, audit, workspaceId, pairs: plan.pairs })
      merged += applied.merged
      const keptNames = new Set()
      for (const cluster of plan.clusters) {
        keptNames.add(cluster.name)
        const record = {
          id: topicIdOf(workspaceId, cluster.name),
          name: cluster.name,
          workspaceId,
          eventIds: cluster.eventIds,
          latestAt: cluster.latestAt,
          overview: cluster.overview,
          ...(cluster.overviewAt !== undefined ? { overviewAt: cluster.overviewAt } : {}),
          ...(cluster.mergedFrom.length > 0 ? { mergedFrom: cluster.mergedFrom } : {}),
          updatedAt,
        }
        // 没变的 topic 不重写:每 5 小时把整张 topic 表重写一遍是白费的写盘
        // (per-record 布局 = 一表一文件),而且会让"上次更新时间"失去意义。
        const before = previousTopics.find((topic) => normalizeTopicName(topic?.name) === cluster.name)
        const unchanged = before !== undefined
          && sameStringList(before.eventIds, record.eventIds)
          && sameStringList(before.mergedFrom, record.mergedFrom)
          && String(before.latestAt ?? '') === record.latestAt
          && String(before.overview ?? '') === record.overview
        if (!unchanged) await digest.writeTopic(record)
        rows.push(record)
        if (record.eventIds.some((id) => freshIds.has(id))) changedRows.push(record)
      }
      // 事件已全部迁走(或全被 hidden)的旧 topic:清空 eventIds。
      // 不删记录(概览是用户可能读过的缓存,删了要重新生成),只是不再算"有事件的主题"。
      for (const topic of previousTopics) {
        if (Array.isArray(topic?.eventIds) && topic.eventIds.length === 0) continue
        if (keptNames.has(normalizeTopicName(topic?.name))) continue
        await digest.writeTopic({ ...topic, eventIds: [], updatedAt })
      }
    }
    return { merged, rows, changedRows }
  }

  // ── 未决判定(主流程步骤 ③)───────────────────────────────────────────────────────────────

  /**
   * 未决判定(§16.4.1):判据是"同 topic + 更晚事件 + 结论词 + 字面交集",四条缺一不可;
   * 出口二是"`idleDays × 2` 内没有任何晚于它的事件"。
   *
   * **全表扫**:未决的归档不受水位限制,否则一条 3 个月前提出、没人再提的问题会永远留着。
   *
   * @returns `{ closed, expired }`
   */
  async function closePendings({ events, nowMs }) {
    const idleDays = Number(cfg?.curation?.idleDays)
    const expireAfterDays = Number.isFinite(idleDays) && idleDays > 0 ? idleDays * 2 : 0
    const index = buildTopicEventIndex(events)
    let closed = 0
    let expired = 0
    for (const [id, record] of [...store.memories.entries()]) {
      if (record?.kind !== 'pending' || record.hidden === true || record.status !== 'active') continue
      if (!workspaceAllowed(record.workspaceId)) continue
      const key = pendingSlotKey(record)
      if (key === '') continue
      const sameTopic = index.get(key) ?? []
      const closer = findClosingEvent(record, sameTopic)
      if (closer !== null) {
        // §16.8.2:整段整理不进锁,但每条短写要进同一条串行链——否则"整理归档"与
    // "用户确认/再次采纳"能并发写出两个状态。
    const updated = await bestEffort(withMemoryWrite(() => store.memories.update(id, (cur) => ({ ...cur, status: 'archived' }))))
        if (updated === undefined) continue
        search?.upsertMemory?.(updated)
        closed += 1
        // detail 记判定事件的 id 与命中的结论词,可翻案(§16.4.1 第 4 条)。
        await bestEffort(audit?.write?.(
          'pending-closed',
          `${id}: 被事件 ${closer.event.id} 的结论词「${closer.word}」关掉:${truncateChars(record.content, 120)}`,
          record.sessionId,
        ))
        continue
      }
      if (expireAfterDays <= 0) continue
      const raisedAt = timeOf(record)
      if (raisedAt === null) continue
      if ((nowMs - raisedAt) / DAY_MS < expireAfterDays) continue
      // 必须有"完全没有任何晚于它的事件"才算超期:只是还没有结论词,应该继续等(§16.4.1 第 6 条)。
      if (sameTopic.some((event) => (timeOf(event) ?? 0) > raisedAt)) continue
      // §16.8.2:整段整理不进锁,但每条短写要进同一条串行链——否则"整理归档"与
    // "用户确认/再次采纳"能并发写出两个状态。
    const updated = await bestEffort(withMemoryWrite(() => store.memories.update(id, (cur) => ({ ...cur, status: 'archived' }))))
      if (updated === undefined) continue
      search?.upsertMemory?.(updated)
      expired += 1
      await bestEffort(audit?.write?.(
        'pending-archived',
        `${id}(reason=idle):${expireAfterDays} 天内没有后续事件,归档:${truncateChars(record.content, 120)}`,
        record.sessionId,
      ))
    }
    return { closed, expired }
  }

  // ── 事件无活动归档(主流程步骤 ⑤)───────────────────────────────────────────────────────────

  /**
   * 事件归档(§16.9):所属 topic 在 `curation.idleDays` 天内没有新事件 → `status='archived'`。
   * 全表扫(不受水位限制),不删数据。
   *
   * 事件**不再**由 `negativeSince` 归档(§16.9 / `lib/rank.js` 的事件短路),这里是无活动归档
   * 的唯一实现处。
   */
  async function archiveIdleEvents({ events, nowMs }) {
    const idleDays = Number(cfg?.curation?.idleDays)
    if (!Number.isFinite(idleDays) || idleDays <= 0) return 0
    const latestBySlot = new Map()
    for (const event of events) {
      if (!workspaceAllowed(event.workspaceId)) continue
      const slot = topicSlot(event.workspaceId, event.topic)
      const at = String(event.eventTime ?? event.createdAt ?? '')
      if (at === '') continue
      const previous = latestBySlot.get(slot) ?? ''
      if (at > previous) latestBySlot.set(slot, at)
    }
    let archived = 0
    for (const [id, record] of [...store.memories.entries()]) {
      if (record?.kind !== 'event' || record.hidden === true || record.status !== 'active') continue
      if (!workspaceAllowed(record.workspaceId)) continue
      const latest = latestBySlot.get(topicSlot(record.workspaceId, record.topic))
      if (latest === undefined) continue
      if (ageDays(latest, nowMs) < idleDays) continue
      // §16.8.2:整段整理不进锁,但每条短写要进同一条串行链——否则"整理归档"与
    // "用户确认/再次采纳"能并发写出两个状态。
    const updated = await bestEffort(withMemoryWrite(() => store.memories.update(id, (cur) => ({ ...cur, status: 'archived' }))))
      if (updated === undefined) continue
      search?.upsertMemory?.(updated)
      archived += 1
      await bestEffort(audit?.write?.('auto-archive', `${id}(topic-idle): ${truncateChars(record.content, 120)}`, record.sessionId))
    }
    return archived
  }

  // ── 主题概览(主流程步骤 ⑥,模型写)──────────────────────────────────────────────────────

  /**
   * 概览的一批 prompt 负载:topic id + 名字 + 近期事件(每条截 200 字,不展开 points)。
   *
   * @param batch - topic 记录
   * @param bySlot - `(workspaceId, topic) → 事件数组`(调用方算一次,各批共用)
   */
  function overviewPayloadOf(batch, bySlot) {
    return batch.map((row) => {
      const list = (bySlot.get(topicSlot(row.workspaceId, row.name)) ?? []).slice(-OVERVIEW_EVENTS_PER_TOPIC)
      return {
        id: row.id,
        name: row.name,
        events: list.map((event) => ({
          at: String(event.eventTime ?? event.createdAt ?? ''),
          text: truncateChars(String(event.content ?? ''), 200),
        })),
      }
    })
  }

  /** 一次概览调用:只负责把模型输出抠成对象;失败抛给调用方(该批丢弃,其他批照常)。 */
  async function callOverviewModel(routeSelection, sessionId, payload) {
    const llmService = resolveLlm()
    if (llmService === null || llmService === undefined || typeof llmService.stream !== 'function') {
      throw new Error('llm 服务不可用')
    }
    const eventsText = JSON.stringify(payload, null, 2)
    let text = ''
    let finish
    const stream = llmService.stream({
      provider: routeSelection.provider,
      model: routeSelection.model,
      system: OVERVIEW_SYSTEM_PROMPT,
      messages: [{
        id: newId('msg'),
        role: 'user',
        content: [{ type: 'text', text: `以下是主题与它们的近期事件:\n${eventsText}` }],
        source: pluginSource(),
      }],
      ...(typeof sessionId === 'string' && sessionId !== '' ? { sessionId } : {}),
      signal: AbortSignal.timeout(CURATION_LLM_TIMEOUT_MS),
    })
    for await (const chunk of stream) {
      if (chunk?.type === 'text-delta') text += chunk.text
      else if (chunk?.type === 'finish') finish = chunk.reason
    }
    if (finish !== undefined && finish !== null && finish.kind !== 'stop') {
      throw new Error(finish.failure?.message ?? `llm finish: ${finish.kind}`)
    }
    if (text.trim() === '') throw new Error('llm 返回空内容')
    const parsed = safeJsonExtract(text)
    if (parsed === null || !Array.isArray(parsed.topics)) throw new Error('概览输出不是合法 JSON(缺 topics 数组)')
    return parsed.topics
  }

  /**
   * 给"有新事件的 topic"写概览(§16.8.6 / B7=b)。
   *
   * 四条约束逐条落地:
   *  - 按 topic 分批(≤20),**一批失败只影响该批**;
   *  - 按 topic id 校验返回:未知 id 丢弃并审计,缺失的保留旧版;
   *  - 空概览**不覆盖**非空概览;
   *  - 新 topic 没有旧版 → 概览可空(记忆页显示"尚未生成"),不影响事件本身。
   *
   * @returns `{ calls, reason }`:模型调用次数与(可选的)跳过原因
   */
  async function writeOverviews({ changedRows, events }) {
    if (changedRows.length === 0) return { calls: 0, reason: '' }
    const llmService = resolveLlm()
    if (llmService === null || llmService === undefined || typeof llmService.stream !== 'function') {
      await bestEffort(audit?.write?.('curation-overview-skipped', `模型服务不可用,${changedRows.length} 个主题跳过概览(事件与注入不受影响)`))
      return { calls: 0, reason: 'model-unavailable' }
    }
    const routeSelection = resolveRoute()
    // 配了但格式不对 / provider 缺席:直接跳过(不回退默认模型)——用户明确选了模型,
    // 系统不该偷偷换成别的;原因写审计,旧概览保留。
    if (routeSelection?.error !== undefined) {
      await bestEffort(audit?.write?.('curation-overview-skipped', `配置的概览模型不可用:${routeSelection.error},${changedRows.length} 个主题跳过概览(不回退默认模型)`))
      return { calls: 0, reason: 'model-unavailable' }
    }
    // 两种形状都认:`lib/llmroute.js` 的 `{ configured, route }`(新)与裸 `{ provider, model }`(老调用点 / 测试)。
    const route = routeSelection?.route ?? routeSelection
    if (route === undefined || route === null
      || route.provider === undefined || route.model === undefined) {
      await bestEffort(audit?.write?.('curation-overview-skipped', `没有可用的模型路由,${changedRows.length} 个主题跳过概览`))
      return { calls: 0, reason: 'model-unavailable' }
    }
    // 配的 provider 已经不在:与"格式不对"同样处理——直接跳过,不发起注定失败的调用。
    if (routeSelection?.configured === true && !providerRegistered(llmService, route.provider)) {
      await bestEffort(audit?.write?.('curation-overview-skipped', `配置的概览模型不可用:provider「${route.provider}」没有注册,${changedRows.length} 个主题跳过概览(不回退默认模型)`))
      return { calls: 0, reason: 'model-unavailable' }
    }
    const sessionId = events.find((event) => typeof event.sessionId === 'string' && event.sessionId !== '')?.sessionId
    const bySlot = new Map()
    for (const event of events) {
      const slot = topicSlot(event.workspaceId, event.topic)
      const list = bySlot.get(slot)
      if (list === undefined) bySlot.set(slot, [event])
      else list.push(event)
    }
    // 每个 topic 的事件先按时间排好,overviewPayloadOf 的 slice(-N) 才是真的"最近 N 条"。
    for (const list of bySlot.values()) list.sort(byEventTime)
    let calls = 0
    for (let offset = 0; offset < changedRows.length; offset += OVERVIEW_BATCH_TOPICS) {
      const batch = changedRows.slice(offset, offset + OVERVIEW_BATCH_TOPICS)
      const allowed = new Map(batch.map((row) => [row.id, row]))
      calls += 1
      let entries
      try {
        entries = await callOverviewModel(route, sessionId, overviewPayloadOf(batch, bySlot))
      } catch (error) {
        // 一批失败只影响该批:其他批照常写,旧概览保留(§16.8.6)。
        await bestEffort(audit?.write?.('curation-overview-failed', `${batch.length} 个主题的概览生成失败(保留旧版):${truncateChars(String(error?.message ?? error), 200)}`))
        continue
      }
      for (const entry of entries) {
        const id = typeof entry?.id === 'string' ? entry.id.trim() : ''
        const target = allowed.get(id)
        if (target === undefined) {
          // 未知 topic id:模型编出来的,丢弃并审计(不能让它改写别的主题)。
          await bestEffort(audit?.write?.('curation-overview-unknown-topic', `概览返回了未知 topic id ${truncateChars(id, 64)},已丢弃`))
          continue
        }
        const overview = typeof entry?.overview === 'string' ? entry.overview.trim() : ''
        // 空概览不覆盖非空概览:模型这次没话可说,不代表上一版作废。
        if (overview === '') continue
        try {
          await digest.writeTopic({ ...target, overview, overviewAt: new Date(now()).toISOString() })
        } catch (error) {
          // 概览写不进去只丢这一条:水位照推进(概览失败不回滚水位,§16.8.6)。
          await bestEffort(audit?.write?.(
            'curation-overview-failed',
            `概览写入失败(保留旧版):${truncateChars(String(error?.message ?? error), 200)}`,
          ))
        }
      }
    }
    return { calls, reason: '' }
  }

  // ── 主流程 ───────────────────────────────────────────────────────────────────

  /**
   * 跑一次整理。**永不抛错**(定时器与手动入口共用):失败写 `runs(ok:false)` + 审计后返回,
   * 下一次从同一个水位重试。
   *
   * @param options.trigger - `timer` / `manual`(只进日志与审计,不改变行为)
   * @returns `{ ok, reason, eventsSeen, topicsMerged, pendingsClosed, pendingsExpired, rulesStaged, overviewModelCalls, durationMs }`
   */
  async function run({ trigger = 'timer' } = {}) {
    if (cfg?.curation?.enabled === false) return { ok: false, reason: 'curation-disabled' }
    if (running) return { ok: false, reason: 'busy' }
    running = true
    const startedAtMs = now()
    const at = new Date(startedAtMs).toISOString()
    const counts = {
      eventsSeen: 0, topicsMerged: 0, pendingsClosed: 0, pendingsExpired: 0, rulesStaged: 0, overviewModelCalls: 0,
    }
    let previousWatermark = null
    let nextWatermark = null
    let reason = ''
    let ok = false

    try {
      previousWatermark = digest.watermark()
      nextWatermark = previousWatermark
      const allRecords = [...store.memories.entries()].map(([, record]) => record)
      // 没有 topic 的事件不参与整理:既不能归堆,也不能判未决(写路径的清洗闸已挡过一道,
      // 这里兜的是旧数据 / 手工导入)。
      const events = allRecords.filter((record) => record?.kind === 'event'
        && record.hidden !== true
        && topicKeyOf(record) !== '')

      // ① 水位增量。域里已有 topic 记录时,用"事件 id 是否出现过"兜时钟回拨(§16.8.4):
      // createdAt 早于水位 ≠ 处理过——系统时间往回跳时新事件也会早于水位。
      const seenIds = digest.seenEventIds()
      const idTracking = digest.readTopics().length > 0
      const fresh = []
      let rollback = 0
      for (const event of events) {
        if (isAfterWatermark(event, previousWatermark)) { fresh.push(event); continue }
        if (idTracking && !seenIds.has(event.id)) { fresh.push(event); rollback += 1 }
      }
      counts.eventsSeen = fresh.length
      if (rollback > 0) {
        await bestEffort(audit?.write?.(
          'clock-rollback',
          `有 ${rollback} 条事件 createdAt 早于水位但未整理过(系统时间回拨),本次按 (createdAt, id) 继续处理,不跳过`,
        ))
      }

      // ② topic 归并
      const topics = await curateTopics({ events, fresh, nowMs: startedAtMs })
      counts.topicsMerged = topics.merged

      // ③ 未决判定(全表扫)
      const pendings = await closePendings({ events, nowMs: startedAtMs })
      counts.pendingsClosed = pendings.closed
      counts.pendingsExpired = pendings.expired

      // ④ 行为律法:候选汇总(全表扫)+ 生命周期
      const staged = await stageRuleCandidates({ store, cfg, audit, logger, nowMs: startedAtMs })
      counts.rulesStaged = staged.created
      const ruleLifecycle = await expireRules({ store, cfg, audit, nowMs: startedAtMs })
      if (ruleLifecycle.archived > 0 || staged.rejected > 0 || staged.skipped > 0) {
        await bestEffort(audit?.write?.(
          'curation-rules',
          `行为律法:新建暂存 ${staged.created} 条 / 已有跳过 ${staged.skipped} 条 / 过闸拒绝 ${staged.rejected} 条 / 归档 ${ruleLifecycle.archived} 条`,
        ))
      }

      // ⑤ 事件无活动归档(全表扫)
      const archivedEvents = await archiveIdleEvents({ events, nowMs: startedAtMs })
      if (archivedEvents > 0) {
        await bestEffort(audit?.write?.('curation-events-archived', `事件无活动归档 ${archivedEvents} 条(curation.idleDays 天所属 topic 无新事件)`))
      }

      // ⑥ 主题概览(只覆盖有新事件的 topic;失败保留上一版,不回滚水位)
      // §16.8.3:结果域不可用时**只跳概览**——本地步骤(归并/未决/归档/律法)只写主域,照常跑;
      // 没有持久化水位时每次重启都会全量重算,概览是模型调用,不值得为坏掉的缓存反复付费。
      let overview = { calls: 0, reason: '' }
      if (store?.digestPersisted === false) {
        overview = { calls: 0, reason: 'digest-unavailable' }
        await bestEffort(audit?.write?.(
          'curation-overview-skipped',
          '整理结果域不可用:主题概览跳过(本地归并/未决/归档/律法照常;域恢复后自动补齐)',
        ))
      } else {
        overview = await writeOverviews({ changedRows: topics.changedRows, events })
      }
      counts.overviewModelCalls = overview.calls
      if (overview.reason !== '') reason = overview.reason
      if (counts.eventsSeen === 0 && reason === '') reason = 'no-events'

      // ⑦ 水位 + run 行。水位取"本次实际处理到的最大 (createdAt, id)",没处理到事件就保持原水位。
      nextWatermark = advanceWatermark(previousWatermark, fresh)
      ok = true
    } catch (error) {
      reason = truncateChars(String(error?.message ?? error), 300)
      logger?.info?.(`memory: 整理失败(不影响写入与注入): ${reason}`)
    } finally {
      running = false
    }

    const finishedAtMs = now()
    const durationMs = Math.max(0, finishedAtMs - startedAtMs)
    const finalWatermark = ok ? nextWatermark : previousWatermark
    const record = {
      id: runIdOf(at),
      at,
      finishedAt: new Date(finishedAtMs).toISOString(),
      ok,
      ...(reason !== '' ? { reason } : {}),
      eventsSeen: counts.eventsSeen,
      topicsMerged: counts.topicsMerged,
      pendingsClosed: counts.pendingsClosed,
      pendingsExpired: counts.pendingsExpired,
      rulesStaged: counts.rulesStaged,
      overviewModelCalls: counts.overviewModelCalls,
      watermarkAt: finalWatermark?.watermarkAt ?? '',
      watermarkId: finalWatermark?.watermarkId ?? '',
      durationMs,
    }
    // 失败也要落一行:否则"整理到底跑没跑、为什么没动"只能靠猜(§16.8.2)。
    const written = await bestEffort(digest.writeRun(record))
    if (written === undefined) {
      logger?.info?.('memory: 整理结果域写入失败(本次结论只进审计)')
    }

    const detail = `trigger=${trigger} ok=${ok ? 1 : 0}${reason !== '' ? ` reason=${reason}` : ''}`
      + ` 事件 ${counts.eventsSeen} / 合并 ${counts.topicsMerged} / 未决关 ${counts.pendingsClosed}`
      + ` / 未决超期 ${counts.pendingsExpired} / 律法 ${counts.rulesStaged}`
      + ` / 概览调用 ${counts.overviewModelCalls} / ${durationMs}ms`
      + ` 水位 ${record.watermarkAt === '' ? '(初始)' : `${truncateChars(record.watermarkAt, 24)}#${truncateChars(record.watermarkId, 20)}`}`
    // 成功写 curation-run、失败写 curation-failed(只写一条,别让同一次运行留两行审计)。
    await bestEffort(audit?.write?.(ok ? 'curation-run' : 'curation-failed', detail))

    noteCounters({
      'curate.runs': 1,
      ...(ok ? { 'curate.ok': 1 } : { 'curate.failed': 1 }),
      'curate.ms': durationMs,
      'curate.events': counts.eventsSeen,
      'curate.topicsMerged': counts.topicsMerged,
      'curate.pendingsClosed': counts.pendingsClosed,
      // §14.3 叫 pendingsExpired,批次单叫 pendingsArchived:两个键都写,
      // 面板读哪一个都不会是空值(等 §14.3 定稿后删掉多余那个)。
      'curate.pendingsExpired': counts.pendingsExpired,
      'curate.pendingsArchived': counts.pendingsExpired,
      'curate.rulesStaged': counts.rulesStaged,
      'curate.overviewCalls': counts.overviewModelCalls,
    })

    return record
  }

  return { run }
}
