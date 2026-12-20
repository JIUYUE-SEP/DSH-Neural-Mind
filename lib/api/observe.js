/**
 * 记忆页「总览」页签动作:统计 / 启动健康 / 整理过程 / 使用观测(usage、pool)/
 * 注入日志与总览聚合 / 注入标注(P2)。依赖由 `registerApi` 统一传入;总览的工作区
 * 聚合复用「记忆」页签的选择器(由 registerApi 注入,不复制一份实现)。
 */
import { latestRun } from '../curate-digest.js'
import { hasVectorsFor } from '../schema.js'
import { CURATION_COUNTER_KEYS, INJECT_COUNTER_KEYS } from '../usage.js'
import { truncateChars } from '../util.js'
import { asText, profilePathInfo, reasonOf } from './shared.js'

/** 注入明细里的正文摘要长度:只够辨认"这是哪一条",不是完整正文。 */
const ITEM_EXCERPT_CHARS = 160

/** embedder 已观测维度(未观测到返回 null;面板显示 "—")。 */
function dimensionOf(target) {
  try {
    return typeof target?.dimension === 'function' ? target.dimension() : null
  } catch {
    // embedder 的维度探针异常:总览按"未观测"显示,不因一个可选字段整页失败
    return null
  }
}

export function createObserveHandlers({ cfg, store, logger, soul, profile, embedder, injectionLog, usage, health, extractor, workspaces, feedback, logSink }) {
  /** 启动健康快照(回合管道是否真的就绪);纯进程内状态,不落盘。 */
  function healthSnapshot() {
    if (health === undefined || health === null) return null
    return {
      state: asText(health.state) || 'unknown',
      error: asText(health.error),
      at: asText(health.at),
      warnings: Array.isArray(health.warnings) ? health.warnings.slice(-5).map((w) => asText(w)) : [],
    }
  }

  /**
   * R15a(0.6.6):整理过程可见。提炼器缺席(纯内存态/启动未完成)时给空状态,
   * 页面仍能正常打开——不能因为一个可选字段整页失败。
   */
  function extractSnapshot() {
    if (extractor === undefined || extractor === null || typeof extractor.stats !== 'function') {
      return {
        lastExtract: null,
        drops: { lowConfidence: 0, injection: 0, secret: 0, oversized: 0 },
        hiddenRanges: { blocked: false, reason: '', suppressed: 0 },
      }
    }
    const snapshot = extractor.stats()
    return {
      lastExtract: snapshot?.lastExtract ?? null,
      drops: snapshot?.drops ?? { lowConfidence: 0, injection: 0, secret: 0, oversized: 0 },
      // §16.14.2:禁止区间挡下多少回合 / 是否 fail-closed(提炼停摆时健康卡要说得清原因)
      hiddenRanges: snapshot?.hiddenRanges ?? { blocked: false, reason: '', suppressed: 0 },
    }
  }

  /**
   * R15b:手动触发整理。状态判定与 60 秒节流全在提炼器(`extractor.flushNow`),
   * API 层只做「可选 sessionId」透传与响应包装——不在这里重复写一套限流。
   */
  async function flushNow(payload) {
    if (extractor === undefined || extractor === null || typeof extractor.flushNow !== 'function') {
      return { ok: true, status: 'unavailable', reason: 'extractor-unwired', sessions: 0, pending: 0, throttled: 0 }
    }
    const sessionId = asText(payload.sessionId).trim()
    const result = await extractor.flushNow(sessionId === '' ? undefined : sessionId)
    return { ok: true, ...result }
  }

  /**
   * 整理层健康(§16.8.2 / §16.13):**上次整理是什么时候、结果如何、为什么失败**。
   *
   * 为什么必须进健康快照:整理层是后台动作,失败不报错也不影响对话——除了这一块,
   * 用户没有任何地方能看出"整理到底跑没跑"。上次失败时 `lastRun.ok=false` 且
   * `lastRun.reason` 带原因(`model-unavailable` / 具体异常),修完下次跑成功才转 true。
   */
  function curationSnapshot() {
    let run = null
    try {
      run = latestRun(store)
    } catch (error) {
      // 整理结果域读失败:按"还没有整理过"显示,不拖垮整页。
      logger.info(`memory: 整理状态读取失败: ${error?.message ?? error}`)
      run = null
    }
    return {
      enabled: cfg?.curation?.enabled !== false,
      intervalHours: Number(cfg?.curation?.intervalHours) || null,
      idleDays: Number(cfg?.curation?.idleDays) || null,
      // 结果域没落盘 = 水位与概览只在进程内(重启后全量重跑,幂等兜底;§16.8.3)。
      persisted: store?.digestPersisted === true,
      lastRun: run === null || run === undefined ? null : {
        startedAt: asText(run.at),
        at: asText(run.finishedAt) || asText(run.at),
        ok: run.ok === true,
        reason: asText(run.reason),
        eventsSeen: Number(run.eventsSeen) || 0,
        topicsMerged: Number(run.topicsMerged) || 0,
        pendingsClosed: Number(run.pendingsClosed) || 0,
        pendingsExpired: Number(run.pendingsExpired) || 0,
        rulesStaged: Number(run.rulesStaged) || 0,
        overviewModelCalls: Number(run.overviewModelCalls) || 0,
        durationMs: Number(run.durationMs) || 0,
        watermarkAt: asText(run.watermarkAt),
      },
    }
  }

  /**
   * 新版主题笔记计数(只增字段,不改旧的 active/staged/archived 口径):
   *  - total/active/archived 只数未彻底隐藏的笔记(hidden 单列,不算作仍可用的当前笔记);
   *  - global / workspace 按作用域分桶;global.total 即「关于用户」页签可见的笔记数。
   * 存储读失败按全 0 处理,不拖垮总览。
   * 说明:本次只透出主题笔记计数;健康自检卡与召回试验台尚未专门适配主题笔记(旧口径/旧行为未改)。
   */
  function notesSnapshot() {
    const empty = () => ({ total: 0, active: 0, archived: 0 })
    const counts = { total: 0, active: 0, archived: 0, hidden: 0, global: empty(), workspace: empty() }
    let entries = []
    try {
      entries = [...(store?.notes?.entries?.() ?? [])]
    } catch (error) {
      logger?.info?.(`memory: 主题笔记统计读取失败: ${reasonOf(error)}`)
      entries = []
    }
    for (const [, note] of entries) {
      if (note === null || typeof note !== 'object') continue
      if (note.hidden === true) {
        counts.hidden += 1
        continue
      }
      const status = note.status === 'archived' ? 'archived' : 'active'
      const bucket = note.scope === 'global' ? counts.global : counts.workspace
      counts.total += 1
      counts[status] += 1
      bucket.total += 1
      bucket[status] += 1
    }
    return counts
  }

  function stats() {
    let active = 0
    let staged = 0
    let archived = 0
    for (const [, m] of store.memories.entries()) {
      if (m.status === 'staged') staged += 1
      else if (m.status === 'archived') archived += 1
      else active += 1
    }
    let hotUndigested = 0
    let hotTotal = 0
    for (const [, e] of store.hotbuffer.entries()) {
      hotTotal += 1
      if (!e.digested) hotUndigested += 1
    }
    let outboxPending = 0
    let outboxDead = 0
    for (const [, o] of store.outbox.entries()) {
      if (o.status === 'dead') outboxDead += 1
      else if (o.status === 'pending' || o.status === 'extracting') outboxPending += 1
    }
    return {
      ok: true,
      active, staged, archived,
      hotTotal, hotUndigested,
      outboxPending, outboxDead,
      // 新版主题笔记数量(按作用域/状态;hidden 单列),旧字段保持原口径
      notes: notesSnapshot(),
      persisted: store.persisted,
      health: healthSnapshot(),
      // R15a:最近一次整理(成功/失败/原因)与本次运行的丢弃计数;一起给总览健康检查用。
      ...extractSnapshot(),
      // §16.13:上次整理时间/结果/失败原因(整理层静默坏掉等于不存在)
      curation: curationSnapshot(),
      // §14 使用观测:今日计数与可用性(跨重启数据走 `usage` 动作读明细)
      usage: usageSnapshot(),
    }
  }

  /** §14 使用观测快照(只读内存镜像,不查磁盘)。 */
  function usageSnapshot() {
    if (usage === undefined) return { available: false, today: null, lastFlushAt: null }
    try {
      const snap = usage.snapshot({ days: 1, recent: 1 })
      return {
        available: snap.available,
        // 统计能不能读(内存镜像恒可读)与"是否落盘"是两件事:后者只影响重启后还在不在。
        persisted: snap.persisted,
        today: snap.days[0]?.counters ?? {},
        lastFlushAt: snap.lastFlushAt,
        retention: snap.retention,
      }
    } catch (error) {
      logger.info(`memory: usage 快照失败: ${error?.message ?? error}`)
      return { available: false, today: null, lastFlushAt: null }
    }
  }

  /**
   * 持久化 usage 明细的原始行(跨重启可读;usage 自身是内存镜像+去抖落盘)。
   * 读失败/未接线一律空表——观测旁路不拖垮总览。`usage.recent` 旧字段与统一后的
   * `injection.recent` 都从这里取,不在两处各自拼 shape。
   */
  function persistedRecentRows(limit = 100) {
    if (usage === undefined || usage === null || typeof usage.snapshot !== 'function') return []
    try {
      const snap = usage.snapshot({ days: 1, recent: limit })
      return Array.isArray(snap?.recent) ? snap.recent : []
    } catch (error) {
      logger?.info?.(`memory: usage 明细读取失败: ${reasonOf(error)}`)
      return []
    }
  }

  /** 旧 `overview.usage.recent` 字段(原始持久化行,保持兼容);统一可渲染行走 injection.recent。 */
  function usageRecentRows(limit = 8) {
    return persistedRecentRows(limit)
  }

  /** §14 `usage` 动作:日汇总 + 合计 + 明细,全部来自内存镜像。 */
  function usageAction(payload) {
    if (usage === undefined) {
      return { ok: true, available: false, days: [], totals: { counters: {}, quality: null }, recent: [], retention: null }
    }
    try {
      const snap = usage.snapshot({
        days: Number(payload?.days) || 14,
        recent: Number(payload?.recent) || 20,
      })
      return { ok: true, ...snap }
    } catch (error) {
      logger.info(`memory: usage 读取失败: ${error?.message ?? error}`)
      return {
        ok: false,
        available: false,
        error: 'usage-unavailable',
        days: [],
        totals: { counters: {}, quality: null },
        recent: [],
        retention: null,
      }
    }
  }

  /** §14 R9 只读统计:条数 / 体积估算 / 重复候选 / 过期候选 / 队列健康(带 60s 缓存)。 */
  function usagePool(payload) {
    if (usage === undefined) return { ok: false, available: false, error: 'usage-unwired' }
    try {
      return { ok: true, available: true, ...usage.poolStats({ refresh: payload?.refresh === true }) }
    } catch (error) {
      logger.info(`memory: pool 统计失败: ${error?.message ?? error}`)
      return { ok: false, available: true, error: 'pool-stats-failed' }
    }
  }


  /** 标注快照:未接线时给零值(响应形状稳定,浏览器半不用判空)。 */
  const EMPTY_FEEDBACK = { useful: 0, useless: 0, total: 0, accuracy: 0 }

  function feedbackStats() {
    if (feedback === undefined || feedback === null || typeof feedback.stats !== 'function') return { ...EMPTY_FEEDBACK }
    try {
      const snap = feedback.stats() ?? {}
      return {
        useful: Number(snap.useful) || 0,
        useless: Number(snap.useless) || 0,
        total: Number(snap.total) || 0,
        accuracy: Number(snap.accuracy) || 0,
      }
    } catch (error) {
      logger.info(`memory: 注入标注统计失败: ${reasonOf(error)}`)
      return { ...EMPTY_FEEDBACK }
    }
  }

  /** 标注查询:未接线/模块抛错一律按"未标注",不让面板因为一行标注整页失败。 */
  function verdictOf(ts, recordId) {
    if (feedback === undefined || feedback === null || typeof feedback.verdictOf !== 'function') return null
    try {
      return feedback.verdictOf(ts, recordId) ?? null
    } catch {
      // 标注读不到按"未标注"显示,不让整行注入记录消失。
      return null
    }
  }

  /**
   * 摘要按需从池里取:注入日志**不存正文**(隐私纪律),所以只按日志里出现过的 id 回查。
   * L2 记忆优先,其次 L0 热缓冲(热缓冲条目同样会被注入,只查 memories 会让它们全显示"记录已不在")。
   * 记录不存在(归档清理/已删/被裁剪)时给空串——不报错,也不丢整行。
   */
  function excerptOf(id) {
    let record
    try {
      record = store?.memories?.get?.(id)
      if (record === undefined) record = store?.hotbuffer?.get?.(id)
    } catch {
      // 存储读取异常按"取不到正文"处理:一行摘要不该拖垮整页
      return ''
    }
    // hidden 是全域不可见(§4.2):彻底隐藏后正文仍留在记录上(不物理删除),
    // 但注入日志按需回查的摘要也必须闭嘴——否则"隐藏"之后打开注入日志,
    // 这条记忆的正文仍会以摘要形式出现。与检索/工具/详情同一口径。
    if (record === undefined || record.hidden === true) return ''
    const content = typeof record?.content === 'string' ? record.content : ''
    return content === '' ? '' : truncateChars(content, ITEM_EXCERPT_CHARS)
  }

  /**
   * 一行的逐条明细:优先用日志里已有的紧凑 items(带相关度 r),老行没有时退回 hitIds
   * (只有 id,相关度记 null)。相关度取 r(cosine,与总览 inject.relevanceSum 同口径),
   * 不是排序总分 s。
   */
  function itemRowsOf(row) {
    const compact = Array.isArray(row?.items) ? row.items : []
    const scoreOf = (item) => {
      const value = item?.r ?? item?.score
      return Number.isFinite(Number(value)) ? Number(value) : null
    }
    const source = compact.length > 0
      ? compact.map((item) => ({
        id: asText(item?.id),
        score: scoreOf(item),
      }))
      : (Array.isArray(row?.hitIds) ? row.hitIds : []).map((id) => ({ id: asText(id), score: null }))
    const items = []
    for (const entry of source) {
      if (entry.id === '') continue // 没有 id 就不可寻址,也标不了注
      items.push({
        id: entry.id,
        score: entry.score,
        excerpt: excerptOf(entry.id),
        verdict: verdictOf(row?.ts, entry.id),
      })
    }
    return items
  }

  const clampCount = (value) => {
    const n = Number(value)
    return Number.isFinite(n) && n >= 0 ? Math.min(Math.trunc(n), 10_000_000) : 0
  }

  /**
   * 判断"持久化 usage 行"与"进程内 injectionLog 行"是否是同一次记录。
   * 两者由同一 sink 同步写入,ts 与 mode 必同;其余字段逐项核对。sessionId 在 usage 只保留末 8 位,
   * 统一按末 8 位比较。某一侧缺少可选字段(旧夹具/老形状)时只比双方都有值的字段,避免同一事件
   * 因为持久化行省略 sessionId/reason 等而重复展示;双方都有值但不同则判为不同事件。
   */
  function injectionCompatible(primary, memoryRow) {
    if (asText(primary?.ts) !== asText(memoryRow?.ts)) return false
    if (asText(primary?.mode) !== asText(memoryRow?.mode)) return false
    const reasonP = primary?.reason === undefined || primary?.reason === null ? '' : String(primary.reason)
    const reasonM = memoryRow?.reason === undefined || memoryRow?.reason === null ? '' : String(memoryRow.reason)
    if (reasonP !== '' && reasonM !== '' && reasonP !== reasonM) return false
    for (const field of ['records', 'chars']) {
      if (primary?.[field] !== undefined && memoryRow?.[field] !== undefined
        && clampCount(primary[field]) !== clampCount(memoryRow[field])) return false
    }
    const sessionP = asText(primary?.sessionId).slice(-8)
    const sessionM = asText(memoryRow?.sessionId).slice(-8)
    if (sessionP !== '' && sessionM !== '' && sessionP !== sessionM) return false
    return true
  }

  const hasItemSource = (row) => (Array.isArray(row?.items) && row.items.length > 0)
    || (Array.isArray(row?.hitIds) && row.hitIds.some((id) => asText(id) !== ''))

  /**
   * 统一的"最近注入"行(overview.injection.recent 与 injections 共用):
   *  - primary:可跨重启的 usage 持久化原始行(优先;有 id/ts/records/chars/items 等);
   *  - memoryRow:injectionLog 匹配到的原始行(提供未舍入的 r、resident/digest 等更细元数据)。
   * 每个输出行都含可渲染的 items:[{id,score,excerpt,verdict}] 与 detailAvailable;持久化行没有
   * 紧凑 items/hitIds 时 detailAvailable=false,但整行仍保留。excerpt 仍按 id 从池里回查并尊重
   * hidden(hidden 的 excerpt 恒为空),verdict 仍来自 feedback。
   */
  function unifiedLogRow(primary, memoryRow, key) {
    const header = primary ?? memoryRow
    // 持久化行优先(字段、明细、身份/key 都以它为准);进程内行只补持久化没存的细元数据与缺失明细。
    const itemSource = hasItemSource(primary) ? primary : (hasItemSource(memoryRow) ? memoryRow : (primary ?? memoryRow))
    const items = itemRowsOf(itemSource)
    const hitIdsRaw = Array.isArray(itemSource?.hitIds)
      ? itemSource.hitIds
      : (Array.isArray(header?.hitIds) ? header.hitIds : [])
    const rawSession = primary !== null && primary !== undefined
      ? primary.sessionId
      : (memoryRow !== null && memoryRow !== undefined ? memoryRow.sessionId : '')
    const sessionText = asText(rawSession)
    const resident = primary?.resident !== undefined && primary?.resident !== null
      ? clampCount(primary.resident)
      : clampCount(memoryRow?.resident ?? 0)
    const digest = primary?.digest !== undefined && primary?.digest !== null
      ? clampCount(primary.digest)
      : clampCount(memoryRow?.digest ?? 0)
    return {
      key,
      ts: asText(header?.ts),
      mode: asText(header?.mode),
      reason: header?.reason ?? memoryRow?.reason ?? null,
      records: clampCount(header?.records),
      chars: clampCount(header?.chars),
      // 会话 id 只给短前缀:持久化行已只存末 8 位(优先);仅进程内行沿用旧口径前 12 位。
      sessionId: sessionText === '' ? '' : sessionText.slice(0, 12),
      workspaceLabel: asText(primary?.workspaceLabel) || asText(memoryRow?.workspaceLabel),
      resident,
      digest,
      detailAvailable: items.length > 0,
      hitIds: hitIdsRaw.filter((id) => typeof id === 'string').slice(0, 10),
      items,
    }
  }

  /**
   * 合并持久化 usage.recent 与进程内 injectionLog,按 ts 新→旧,同一事件只出现一次。
   * 持久化行优先保留(重启后/环形缓冲裁剪后仍可见),匹配到的进程内行只做细节叠加;
   * 未持久化的进程内行(环境类跳过等)追加在旁,不会因 usage 存在而消失。
   */
  function unifiedRecentRows(limit) {
    const inMemory = []
    if (injectionLog !== undefined && typeof injectionLog.list === 'function') {
      try {
        inMemory.push(...injectionLog.list(60))
      } catch (error) {
        logger?.info?.(`memory: 注入日志读取失败: ${reasonOf(error)}`)
      }
    }
    // usage.recent 最多返回 100;取足够的持久化行覆盖"当前要展示的 limit"与去重窗口(≥60)。
    const persisted = persistedRecentRows(Math.min(100, Math.max(limit, 60)))
    const usedMemory = new Set()
    const merged = []
    const madeKeys = new Set()
    const freshKey = (prefix, raw) => {
      let i = 0
      let k = ''
      do {
        k = `${prefix}:${asText(raw?.ts)}:${asText(raw?.mode)}:${i++}`
      } while (madeKeys.has(k))
      madeKeys.add(k)
      return k
    }
    for (const row of persisted) {
      let matchIndex = -1
      for (let i = 0; i < inMemory.length; i += 1) {
        if (!usedMemory.has(i) && injectionCompatible(row, inMemory[i])) {
          matchIndex = i
          break
        }
      }
      if (matchIndex >= 0) usedMemory.add(matchIndex)
      const persistedKey = asText(row?.id)
      const key = persistedKey !== '' && !madeKeys.has(persistedKey) ? persistedKey : freshKey('usage', row)
      madeKeys.add(key)
      merged.push(unifiedLogRow(row, matchIndex >= 0 ? inMemory[matchIndex] : null, key))
    }
    for (let i = 0; i < inMemory.length; i += 1) {
      if (usedMemory.has(i)) continue
      merged.push(unifiedLogRow(null, inMemory[i], freshKey('log', inMemory[i])))
    }
    merged.sort((a, b) => {
      if (a.ts === b.ts) return 0
      return a.ts < b.ts ? 1 : -1
    })
    return merged.slice(0, limit)
  }

  /** 进程内计数汇总(本次运行累计,不随环形裁剪回退);injectionLog 未接线时给零值。 */
  function injectionCounts() {
    const zero = { inject: 0, resident: 0, digest: 0, skip: 0, chars: 0, records: 0 }
    if (injectionLog === undefined || typeof injectionLog.summary !== 'function') return zero
    try {
      return { ...zero, ...(injectionLog.summary() ?? {}) }
    } catch {
      // 观测摘要只是诊断数据，失败时回退为进程内零值，不影响总览返回。
      return zero
    }
  }

  /**
   * 向量路分路快照(0.7.0):外壳/健康卡要区分"没配 / 加载失败 / 内核或模型缺失 / 缺凭据",
   * 光看顶层 `lastFailure` 不够(它只代表首选那一路)。这里透传路由的 `describe().lanes`,
   * 两个后端的 status / failure / model 各自带出;旧 embedder(没有 describe)给 null,
   * 客户端按旧字段兜底。
   */
  function embeddingLanesOf(target) {
    if (target === undefined || target === null || typeof target.describe !== 'function') return null
    try {
      const snapshot = target.describe()
      return snapshot !== null && typeof snapshot === 'object' && snapshot.lanes !== null && typeof snapshot.lanes === 'object'
        ? snapshot.lanes
        : null
    } catch {
      // 快照失败只影响面板细粒度说明,不影响"能不能用"的判定。
      return null
    }
  }

  /** 运行日志快照:路径 + 文件上限(配置页显示路径/复制路径用;内容走 `log` 动作)。 */
  function logSnapshot() {
    if (logSink === undefined || logSink === null || typeof logSink.path !== 'string' || logSink.path === '') return null
    return {
      path: logSink.path,
      rotatedPath: asText(logSink.rotatedPath),
      maxBytes: Number(logSink.limitBytes) || null,
    }
  }

  /**
   * `log` 动作(0.7.0):返回日志路径 + 末尾 N 行(默认 80,上限 500)。
   * 只读、无副作用;日志文件不存在/读失败回空数组,页面显示"暂无日志"而不是报错。
   */
  function logAction(payload) {
    if (logSink === undefined || logSink === null || typeof logSink.read !== 'function') {
      return { ok: false, available: false, error: 'log-unavailable', path: '', lines: [] }
    }
    const requested = Number(payload?.limit)
    const limit = Math.min(500, Math.max(1, Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : 80))
    let lines = []
    try {
      lines = logSink.read(limit) ?? []
    } catch (error) {
      logger.info(`memory: 运行日志读取失败: ${error?.message ?? error}`)
      lines = []
    }
    return { ok: true, available: true, path: asText(logSink.path), limit, lines: Array.isArray(lines) ? lines.map((line) => String(line)) : [] }
  }

  /**
   * 总览(v1.15):一次请求给齐记忆页首屏要的所有聚合数(看板 + 状态条 + 健康检查)。
   * 刻意只做**轻量判定**(embedding.available 只看配置/凭据,不发网络请求),探测走 embedTest。
   */
  /**
   * §16.8.7:主题概览的**人类消费面**。整理层写进 `neural_mind_digest.topics` 的
   * name / overview / latestAt 在这里汇总成一份只读列表(按最新活动倒序,最多 12 条),
   * 记忆页「总览」据此显示"这个项目在干什么"。整理域不可用时给空表,不报错。
   */
  function topicsSnapshot(limit = 12) {
    const rows = []
    const digestTables = store?.digest
    if (digestTables?.topics !== undefined && typeof digestTables.topics.entries === 'function') {
      for (const [, row] of digestTables.topics.entries()) {
        if (row === null || typeof row !== 'object') continue
        if (typeof row.name !== 'string' || row.name === '') continue
        rows.push(row)
      }
    }
    if (rows.length === 0) return { total: 0, rows: [] }
    // 一次扫描算出"每个主题还有多少活跃事件"与工作区显示名(不逐条查库)。
    const counts = new Map()
    const labels = new Map()
    for (const [, record] of store.memories.entries()) {
      if (record?.kind !== 'event' || record.hidden === true || record.status !== 'active') continue
      const key = `${record.workspaceId ?? ''}\u0000${record.topic ?? ''}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
      if (!labels.has(record.workspaceId) && typeof record.workspaceLabel === 'string' && record.workspaceLabel !== '') {
        labels.set(record.workspaceId, record.workspaceLabel)
      }
    }
    const normalized = rows
      .map((row) => ({
        id: asText(row.id),
        name: row.name,
        workspaceId: asText(row.workspaceId),
        workspaceLabel: labels.get(row.workspaceId) ?? '',
        eventCount: counts.get(`${row.workspaceId ?? ''}\u0000${row.name}`) ?? 0,
        latestAt: asText(row.latestAt),
        overview: typeof row.overview === 'string' ? row.overview : '',
        overviewAt: asText(row.overviewAt),
      }))
      .sort((a, b) => (a.latestAt < b.latestAt ? 1 : a.latestAt > b.latestAt ? -1 : 0))
    return { total: normalized.length, rows: normalized.slice(0, Math.max(1, limit)) }
  }

  async function overview() {
    const base = stats()
    // §16.3.1:kind 枚举换成 event / pending / rule / soul(旧 fact/lesson/episode 已退役)。
    const kinds = { event: 0, pending: 0, rule: 0, soul: 0 }
    let memoriesTotal = 0
    let embeddedRecords = 0
    const currentModel = typeof embedder?.model === 'string' ? embedder.model : ''
    // 0.7.0 起一条记录可以并存多个模型的向量(公开工作区写两套),而**每一条该用哪个
    // 模型键**是路由按工作区决定的(`modelFor`)。拿全局 `embedder.model` 一把尺子量全库,
    // 会把隐私工作区的记录全算成"没向量"(它们只有内置那一套)。这里逐条问路由。
    const modelFor = (workspaceId) => (typeof embedder?.modelFor === 'function'
      ? embedder.modelFor(workspaceId)
      : currentModel)
    for (const [, m] of store.memories.entries()) {
      memoriesTotal += 1
      if (kinds[m.kind] !== undefined) kinds[m.kind] += 1
      // 按**这条记录该用的模型**统计:只有那一份向量能参与检索。旧字段 embeddingModel
      // 已不再写入,继续按它统计会恒为 0——面板会谎报"整库没有向量",而实际只是换了模型。
      const model = modelFor(m.workspaceId)
      if (model !== '' && hasVectorsFor(m, model)) embeddedRecords += 1
    }
    let workspaceRows = []
    try {
      const ws = workspaces()
      workspaceRows = ws.ok === true && Array.isArray(ws.workspaces) ? ws.workspaces : []
    } catch {
      // 工作区聚合失败不拖垮总览:状态条降级为 0,其余字段照常如实返回
      workspaceRows = []
    }
    const disabledWorkspaces = workspaceRows.filter((row) => row.disabled === true).length
    let available = false
    try {
      available = embedder !== undefined && typeof embedder.available === 'function' ? (await embedder.available()) === true : false
    } catch {
      // 凭据服务异常:如实报"不可用",不假装可用(探测错误留给 embedTest 展示)
      available = false
    }
    const auditRows = [...store.audit.entries()].map(([, a]) => a)
      .sort((a, b) => (a.ts < b.ts ? 1 : -1))
      .slice(0, 6)
      .map((row) => ({ id: row.id, ts: row.ts, kind: row.kind, detail: row.detail }))
    let soulState = null
    if (soul !== undefined) {
      let chars = 0
      try {
        chars = soul.current().length
      } catch {
        chars = 0 // SOUL 读失败:报 0 并不影响其余状态
      }
      let versions = 0
      try {
        versions = soul.history(200).length
      } catch {
        // SOUL 历史不可用(存储异常):版本数报 0,不拖垮其余总览字段
        versions = 0
      }
      soulState = {
        enabled: cfg.soulEnabled !== false,
        chars,
        versions,
        dailyUsed: typeof soul.dailyUsed === 'function' ? soul.dailyUsed() : 0,
        dailyBudget: cfg.soulEditDailyBudget,
      }
    }
    // API-01 工作台聚合(旧 stats/kinds/usage.recent 口径保留,新字段只增不改):
    //  - memoryStats 只数 event/pending 且排除 hidden(与 list scope=memory 的可见集一致);
    //  - decisions 只收 staged 且未 hidden 的律法候选与 SOUL 提议;count 是全量,items 最多 3 条预览;
    //  - recentLearned 只收 event/pending 非 archived 非 hidden,按 createdAt 新→旧最多 5 条。
    const memoryStats = { active: 0, staged: 0, archived: 0 }
    const stagedRules = []
    const stagedSoul = []
    const learned = []
    for (const [key, m] of store.memories.entries()) {
      if (m === null || typeof m !== 'object' || m.hidden === true) continue
      const id = asText(m.id) || key
      const kind = asText(m.kind)
      const status = asText(m.status)
      const createdAt = asText(m.createdAt)
      const content = typeof m.content === 'string' ? m.content : ''
      const workspaceLabel = asText(m.workspaceLabel) || asText(m.workspaceId)
      if (kind === 'event' || kind === 'pending') {
        if (status === 'staged') memoryStats.staged += 1
        else if (status === 'archived') memoryStats.archived += 1
        else memoryStats.active += 1
        if (status !== 'archived') {
          learned.push({
            id,
            kind,
            status,
            excerpt: truncateChars(content, ITEM_EXCERPT_CHARS),
            workspaceLabel,
            createdAt,
          })
        }
      }
      if (status === 'staged' && kind === 'rule') {
        stagedRules.push({ id, content, workspaceLabel, createdAt })
      }
      if (status === 'staged' && m.entity === 'soul') {
        stagedSoul.push({
          id,
          content,
          mode: m.soulMode === 'replace' ? 'replace' : 'append',
          reason: asText(m.soulReason),
          chars: content.length,
          createdAt,
        })
      }
    }
    const newestFirst = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || String(a.id).localeCompare(String(b.id))
    stagedRules.sort(newestFirst)
    stagedSoul.sort(newestFirst)
    learned.sort(newestFirst)
    const decisions = {
      rules: { count: stagedRules.length, items: stagedRules.slice(0, 3) },
      soul: { count: stagedSoul.length, items: stagedSoul.slice(0, 3) },
    }
    const injection = injectionLog === undefined && usage === undefined ? null : {
      autoRecall: cfg.autoRecall !== false,
      openingDigest: cfg.openingDigest === true,
      budgets: {
        injectMaxItems: cfg.injectMaxItems,
        injectMaxChars: cfg.injectMaxChars,
        sessionInjectMaxChars: cfg.sessionInjectMaxChars,
        excerptChars: cfg.excerptChars,
      },
      // 统一可渲染行:持久化 usage 明细优先 + 进程内 injectionLog 合并去重(跨重启历史不丢)。
      recent: unifiedRecentRows(8),
      counts: injectionCounts(),
    }
    return {
      ok: true,
      now: new Date().toISOString(),
      stats: base,
      memoryStats,
      decisions,
      recentLearned: learned.slice(0, 5),
      kinds,
      // 新版主题笔记摘要(与 stats.notes 同一份计数),供总览/健康直接读取
      notes: base.notes,
      embedded: { records: embeddedRecords, total: memoriesTotal, model: currentModel, dimension: Number(dimensionOf(embedder)) || null },
      workspaces: {
        total: workspaceRows.length,
        enabled: Math.max(0, workspaceRows.length - disabledWorkspaces),
        disabled: disabledWorkspaces,
      },
      embedding: {
        enabled: cfg.semanticSearch?.enabled === true,
        // 两个后端二选一(0.7.0):内置看 localModelPath,HTTP 看 baseUrl + modelId。
        // 只认 baseUrl 会让"内置已就绪"在面板上显示成"未配置"。
        configured: cfg.semanticSearch?.enabled === true
          && (asText(cfg.semanticSearch?.localModelPath) !== ''
            || (asText(cfg.semanticSearch?.baseUrl) !== '' && asText(cfg.semanticSearch?.modelId) !== '')),
        // 当前在用的是哪个后端:面板/健康检查据此说明走的是内置还是端点。
        backend: asText(cfg.semanticSearch?.localModelPath) !== '' ? 'local' : 'http',
        available,
        // 模型名以 embedder 的指纹为准(内置模式取的是 localModelId/文件名,配置里可能为空)。
        model: typeof embedder?.model === 'string' && embedder.model !== '' ? embedder.model : asText(cfg.semanticSearch?.modelId),
        dimension: dimensionOf(embedder),
        baseUrl: asText(cfg.semanticSearch?.baseUrl),
        keyless: cfg.semanticSearch?.apiKeyOptional === true,
        lastFailure: typeof embedder?.lastFailure === 'function' ? asText(embedder.lastFailure()) : '',
        // 0.7.0:两路全貌(local/external 各自的 status/model/lastFailure)。客户端据此区分
        // "配置了但加载失败 / 内核或模型缺失 / 缺凭据",不再一律显示成"缺凭据"。
        lanes: embeddingLanesOf(embedder),
      },
      // 运行日志路径:配置页显示 + 复制;内容走 `log` 动作。
      log: logSnapshot(),
      gate: { ...(cfg.relevanceGate ?? {}) },
      injection,
      // §14 使用观测:今日计数 + 最近明细(跨重启可读;前端优先用它,失败退回进程内日志)
      // §16.13:整理层与注入漏斗的新计数键随总览下发,面板不必内嵌一份码表。
      usage: {
        ...usageSnapshot(),
        recent: usageRecentRows(8),
        counterKeys: { curation: CURATION_COUNTER_KEYS, injection: INJECT_COUNTER_KEYS },
      },
      // 提炼通道开关也随总览下发:面板的健康检查要用它判"后台提炼关了/积压了",
      // 不该让浏览器半去旁读 configForms 快照(那是配置面,数据面以本响应为准)。
      extract: {
        enabled: cfg.extractEnabled !== false,
        batchTurns: cfg.extractBatchTurns,
        idleMinutes: cfg.extractIdleMinutes,
      },
      // §16.13:整理层健康(上次整理时间 / 结果 / 失败原因 + 开关与间隔)
      curation: curationSnapshot(),
      // §16.8.7:主题概览(只读;记忆页据此显示"按主题")
      topics: topicsSnapshot(),
      soul: soulState,
      profile: (() => {
        const info = profilePathInfo(cfg)
        return {
          configured: info.raw !== '' && !info.invalid,
          path: info.invalid ? info.raw : info.path,
          invalid: info.invalid,
          injectionChars: typeof profile?.current === 'function' ? profile.current().length : 0,
        }
      })(),
      audit: { recent: auditRows },
    }
  }

  /**
   * 注入日志全量(最近 N 条;总览只取前 8,这里给"查看全部"用)。
   * P2:每行附逐条明细(摘要 / 相关度 / 标注)与全局人工准确率;limit 只夹紧到 1–60,
   * 环形缓冲裁剪后行数少于 limit 属正常结果,不报错。
   */
  function injections(payload) {
    if (injectionLog === undefined && usage === undefined) return { ok: false, error: '注入日志未接线' }
    const limit = Math.min(60, Math.max(1, Number(payload?.limit) || 30))
    return { ok: true, rows: unifiedRecentRows(limit), counts: injectionCounts(), feedback: feedbackStats() }
  }

  /**
   * P2 标注动作:入参校验与落盘都在 feedback 模块,这里只透传。
   * feedback 未接线(热重建中 / 纯内存态)时如实报错,不假装成功;任何异常都回 ok:false,
   * 让"标一条"不变成 500——页面要能显示原因并重试。
   */
  async function annotateInjection(payload) {
    if (feedback === undefined || feedback === null || typeof feedback.annotate !== 'function') {
      return { ok: false, error: '标注未接线' }
    }
    try {
      return await feedback.annotate({
        ts: payload?.ts,
        recordId: payload?.recordId,
        verdict: payload?.verdict,
      })
    } catch (error) {
      logger.info(`memory: 注入标注失败: ${reasonOf(error)}`)
      return { ok: false, error: '标注失败' }
    }
  }

  /** P2 清空标注(用户显式清理);未接线时与标注动作同一口径。 */
  async function clearInjectionFeedback() {
    if (feedback === undefined || feedback === null || typeof feedback.clear !== 'function') {
      return { ok: false, error: '标注未接线' }
    }
    try {
      return await feedback.clear()
    } catch (error) {
      logger.info(`memory: 注入标注清理失败: ${reasonOf(error)}`)
      return { ok: false, error: '标注清理失败' }
    }
  }

  return { stats, overview, injections, flushNow, usageAction, usagePool, annotateInjection, clearInjectionFeedback, logAction }
}
