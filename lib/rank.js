/**
 * 排序与生命周期数学(§5.2/§5.3/§5.4/§6)。纯函数;§5.5 算例集即本模块的回归测试。
 *
 * 最终分 = 相关度 × 时间系数 × 证据系数 × 籍贯系数 × entity 加权(MVP 恒 1,V1.1)
 *         × stagedFactor
 * 检索默认把相关度保真为余弦，并只在明确“现在/最新”等意图时施加完整时间衰减；
 * `computeFinalScore` 的默认参数仍保留旧 RRF×完整衰减口径供算例与显式回放使用。
 * importance 刻意不在公式里(§1:防 LLM 自评刷分主导排序);§16.3.1 起也不再豁免衰减。
 */
import { ageDays, DAY_MS } from './util.js'

// ── 证据系数(§5.3:事件明细账 → 衰减求和 → logistic)────────────────────────

export function evidenceNetScore(record, nowMs, cfg) {
  let R = 0
  let C = 0
  for (const ev of record.evidence ?? []) {
    const age = ageDays(ev.ts, nowMs)
    if (ev.kind === 'reinforce') R += ev.weight * Math.pow(0.5, age / cfg.reinforceHalfLifeDays)
    else if (ev.kind === 'challenge') C += ev.weight * Math.pow(0.5, age / cfg.challengeHalfLifeDays)
  }
  return { R, C, E: R - C }
}

export function evidenceCoefficient(record, nowMs, cfg) {
  const { E } = evidenceNetScore(record, nowMs, cfg)
  return 2 / (1 + Math.exp(-E * cfg.evidenceLogisticSlope))
}

// ── 时间衰减(§5.2:阶梯,基准 = 最近 reinforce 或创建)────────────────────────

export function lastTouchMs(record) {
  if (record?.kind === 'note') {
    const t = Date.parse(record.updatedAt ?? record.eventTime ?? record.createdAt ?? '')
    return Number.isNaN(t) ? 0 : t
  }
  let latest = Date.parse(record.createdAt ?? record.eventTime)
  if (Number.isNaN(latest)) latest = 0
  for (const ev of record.evidence ?? []) {
    if (ev.kind !== 'reinforce') continue // challenge 不刷新新鲜度
    const t = Date.parse(ev.ts)
    if (!Number.isNaN(t) && t > latest) latest = t
  }
  return latest
}

export function timeDecayFactor(record, nowMs, cfg) {
  const age = (nowMs - lastTouchMs(record)) / DAY_MS
  const bands = cfg.timeDecayBands
  for (let i = 0; i < bands.length; i++) {
    const [days, factor] = bands[i]
    if (age < days || i === bands.length - 1) return factor // 末档即保底
  }
  return 0.3
}

/**
 * 时效只该在用户问“现在/最新”时纠正新旧冲突，不该把较早但仍正确的证据一律压下去。
 * 这里只认显式意图词；宁可漏认让旧口径不生效，也不靠领域标签或问题类别。
 */
export function hasRecencyIntent(query) {
  if (typeof query !== 'string' || query.trim() === '') return false
  return /\b(?:currently|current|now|nowadays|these days|at the moment|latest|most recent|most recently|newest|updated|update|changed|still|no longer)\b/i.test(query)
    || /(现在|目前|当前|如今|最新|最近|还在|仍然|不再|改成|改为|更新)/u.test(query)
}

/** 时间系数策略：full=始终衰减；none=不衰减；intent=仅显式时效意图衰减。 */
export function rankTimeFactor(record, nowMs, cfg, { timeMode = 'full', recencyIntent = false } = {}) {
  if (timeMode === 'none') return 1
  const decayed = timeDecayFactor(record, nowMs, cfg)
  if (timeMode === 'full') return decayed
  if (timeMode === 'intent') return recencyIntent ? decayed : 1
  throw new Error(`未知时间排序模式: ${timeMode}`)
}

// ── 降权因子(§5.4)──────────────────────────────────────────────────────────

export function statusFactors(record, nowMs, cfg, E) {
  let factor = 1
  if (record.status === 'staged') {
    factor *= cfg.stagedFactor
  }
  return factor
}

// ── RRF 融合(§5.1:k=60,未进榜不贡献)───────────────────────────────────────

/**
 * @param lanes [[{ id }], ...] 每一路按名次排序的命中
 * @returns Map<string, number> id → RRF 分
 */
export function rrfFuse(lanes, k) {
  const fused = new Map()
  for (const lane of lanes) {
    lane.forEach((hit, index) => {
      fused.set(hit.id, (fused.get(hit.id) ?? 0) + 1 / (k + index + 1))
    })
  }
  return fused
}

// ── 最终分(§5)──────────────────────────────────────────────────────────────

/**
 * @returns { score, parts } parts 供审计/调试与 §5.5 回归断言。
 */
export function computeFinalScore({ relevance, record, nowMs, cfg, currentWorkspaceId, entityHit = false, timeMode = 'full', recencyIntent = false }) {
  const { E } = evidenceNetScore(record, nowMs, cfg)
  const time = rankTimeFactor(record, nowMs, cfg, { timeMode, recencyIntent })
  const evidence = 2 / (1 + Math.exp(-E * cfg.evidenceLogisticSlope))
  const workspace = record.kind === 'note' && record.scope === 'global'
    ? 1
    : (record.workspaceId === currentWorkspaceId ? cfg.workspaceBoost : cfg.remoteFactor)
  const entity = entityHit ? cfg.entityBoost : 1
  const status = statusFactors(record, nowMs, cfg, E)
  const score = relevance * time * evidence * workspace * entity * status
  return { score, parts: { relevance, time, evidence, workspace, entity, status, E } }
}

/**
 * 按来源分散地挑选最终名额：每多拿一条同来源记录，下一条的分数乘一次 penalty。
 * 不硬禁同来源(同会话可能确实有多条答案事实)，也不改传入候选的 score/relevance。
 * 没有 sessionId 的记录各自独立；penalty=1 等价于原始前 limit 条。
 */
export function selectDiverseHits(ordered, limit, { penalty = 1 } = {}) {
  if (!(penalty > 0 && penalty <= 1)) throw new Error(`来源分散系数需在 (0,1] 内: ${penalty}`)
  if (!Number.isInteger(limit) || limit < 0) throw new Error(`限额需非负整数: ${limit}`)
  if (limit === 0) return []
  if (penalty === 1) return ordered.slice(0, limit)
  const remaining = ordered.map((hit, index) => ({ hit, index, key: sourceKeyOf(hit) }))
  const selected = []
  const used = new Map()
  while (selected.length < limit && remaining.length > 0) {
    let bestAt = 0
    let bestAdjusted = -Infinity
    for (let i = 0; i < remaining.length; i++) {
      const entry = remaining[i]
      const adjusted = entry.hit.score * Math.pow(penalty, used.get(entry.key) ?? 0)
      if (adjusted > bestAdjusted) {
        bestAt = i
        bestAdjusted = adjusted
      }
    }
    const [picked] = remaining.splice(bestAt, 1)
    selected.push(picked.hit)
    used.set(picked.key, (used.get(picked.key) ?? 0) + 1)
  }
  return selected
}

/** 来源以 sessionId 为准；缺失或空串时退化为记录自己的 id，不把无关条目并成一组。 */
export function sourceKeyOf(hit) {
  if (hit?.record?.kind === 'note') return `note:${hit?.id ?? ''}`
  const sessionId = hit?.record?.sessionId
  return typeof sessionId === 'string' && sessionId !== '' ? `session:${sessionId}` : `record:${hit?.id ?? ''}`
}

// ── 生命周期判定(§6,惰性路径:检索/渲染时发现满足即回写)────────────────────

/** E ≤ threshold 记 negativeSince(已是负值保持原时间);E 升回 > threshold 即清零(§6)。 */
export function negativeSinceUpdate(record, E, nowIso, threshold) {
  if (E <= threshold && record.negativeSince === undefined) {
    return { changed: true, negativeSince: nowIso }
  }
  if (E > threshold && record.negativeSince !== undefined) {
    return { changed: true, negativeSince: undefined }
  }
  return { changed: false, negativeSince: record.negativeSince }
}

/**
 * §6 读时对账(2026-09-17 一致性复核补):归档判定前先把"E 升回 > 阈值即清零"这一半兑现。
 *
 * 起因:`negativeSinceUpdate` 原先只在 `challenge()` 之后调用过一次——被质疑过的条目后来被
 * 反复印证、E 早已升回阈值以上,却仍带着旧的 negativeSince,满 14 天照旧被归档(与 §6
 * "E 升回 > −2 即清零"的连续口径相抵,且是静默的:归档发生在惰性路径里)。
 * 现在所有**要判归档**的地方(惰性注入、周期清扫、印证写入)都先对账一次。
 *
 * @returns 需要合并回记录的字段(无变化返回 null,调用方可据此省一次写盘)。
 */
export function reconcileArchiveState(record, nowMs, cfg) {
  const { E } = evidenceNetScore(record, nowMs, cfg)
  const upd = negativeSinceUpdate(record, E, new Date(nowMs).toISOString(), cfg.archiveThreshold)
  return upd.changed ? { negativeSince: upd.negativeSince } : null
}

/**
 * R14(0.6.6):该条目是否有"用户级"质疑(weight ≥ `evidenceWeights.user` 的 challenge)。
 *
 * 系统推断出来的 challenge(提炼关系判断、注入前核验发现锚消失)不算——**重复出现再多
 * 也只能算系统印证,不能替用户翻案**(docs/legacy/REVIEW.md R14)。判定按权重而不新增字段:0.6.6
 * 不升存储格式(§1),且权重本来就是"用户显式 / 系统推断"的分档(§5.3)。
 * 当前版本还没有用户质疑入口(R1c 在 0.7.0),这条保护给未来入口与手工导入的证据留;
 * 在此之前没有 user 权重的 challenge,等于空转(测试会构造出来锁住行为)。
 */
export function hasUserChallenge(record, cfg) {
  const userWeight = cfg.evidenceWeights.user
  return (record.evidence ?? []).some((ev) => ev.kind === 'challenge' && (ev.weight ?? 0) >= userWeight)
}

/**
 * R14/R13b:生成一条"新鲜"的印证时间戳——不早于 now,且严格大于该记录已有证据的最晚 ts。
 *
 * 为什么需要:applyReinforce 用 (ts + 系统权重) 做幂等键防止同批重放重复记;但同一毫秒里
 * 先后发生两次真实印证(创建时的 confirm + 紧随其后的重复 remember)会被误判成"同一次"。
 * 工具侧没有重放语义,所以用这个函数保证时间戳唯一;提炼侧重放仍传批首回合的稳定 ts。
 */
export function freshReinforceTs(record, nowMs = Date.now()) {
  let latest = 0
  for (const ev of record.evidence ?? []) {
    const t = Date.parse(ev?.ts)
    if (!Number.isNaN(t) && t > latest) latest = t
  }
  return new Date(Math.max(nowMs, latest + 1)).toISOString()
}

/**
 * 记一次印证的统一收口(§5.3 事件明细账):返回**新记录**,不改入参。
 *
 * `evidence` 只追加、不重写,并按 `rankCfg.evidenceMaxEntries` 保留**最近** N 条
 * (`slice(-N)`:超出上界时丢最旧的那些)。
 * 守卫(只给 active、hidden 不写、同 ts 幂等)与归档对账在 `applyReinforce`;
 * 已经确定该记一条的写入点(人工确认 / 工具确认 / 新建即转正)直接用它,
 * 免得每个调用方各抄一份 `slice(-evidenceMaxEntries)` 的口径。
 */
export function appendReinforce(record, { ts, weight }, cfg) {
  return {
    ...record,
    evidence: [...(record.evidence ?? []), { ts, weight, kind: 'reinforce' }].slice(-cfg.evidenceMaxEntries),
  }
}

/**
 * R14(0.6.6):同一内容"又出现一次" = 一次系统权重印证(§5.3 事件明细账)。
 *
 * 纯函数,返回新记录;无变化(重放幂等)时返回**原对象**,调用方可据此省一次写盘。
 * 规则:
 *  - 只作用于 active 条目(调用方保证;这里再防一道,staged/archived/hidden 不改);
 *  - state 类顺带续期(`renewStateExpiry`,与召回续期同口径);
 *  - **用户质疑过的条目不动 `negativeSince`**——系统重复不能替用户翻案;
 *  - 其余走 §6 通用对账(E 升回阈值即清零)。
 * `ts` 可传同一值做幂等键:同一批重放不会重复记(docs/legacy/REVIEW.md R14"同批只记一次")。
 * 幂等判定要求"同一 ts **且**同为系统权重"——用户权重的印证(remember confirm)
 * 与系统印证在同一毫秒里先后落盘时不能互相吞掉。
 */
export function applyReinforce(record, ts, nowMs, cfg) {
  if (record.status !== 'active' || record.hidden === true) return record
  const systemWeight = cfg.evidenceWeights.system
  if ((record.evidence ?? []).some((ev) => ev.kind === 'reinforce' && ev.ts === ts && ev.weight === systemWeight)) {
    return record
  }
  const next = appendReinforce(record, { ts, weight: systemWeight }, cfg)
  if (!hasUserChallenge(record, cfg)) {
    const patch = reconcileArchiveState(next, nowMs, cfg)
    if (patch !== null) Object.assign(next, patch)
  }
  return next
}

/**
 * 是否应归档(§6 硬规则,连续口径):
 *  - E ≤ −2 连续 ≥ archiveDurationDays 天(staged 不适用——§3.3 自有路径,
 *    user-explicit 豁免自动归档,故该判定放在 staged 提前返回之后)
 *  - stagedBy='model' 的暂存条目 stagingAutoArchiveDays 天未印证(无 reinforce)
 * §16 起没有 state TTL / validUntil:事件只按"无活动"归档,由整理层负责(§16.9)。
 * @returns 归档原因字符串 | null
 */
export function shouldArchive(record, nowMs, cfg) {
  if (record.status === 'archived') return null
  // 主题笔记不参与旧事件的惰性/负分归档;归档只由整理层合并拆分或用户操作决定。
  if (record.kind === 'note') return null
  const { E } = evidenceNetScore(record, nowMs, cfg)
  if (record.status === 'staged') {
    if (record.stagedBy === 'model' && ageDays(record.createdAt, nowMs) >= cfg.stagingAutoArchiveDays) {
      const reinforced = (record.evidence ?? []).some((ev) => ev.kind === 'reinforce')
      if (!reinforced) return 'staged-unverified'
    }
    return null // staged 不适用其余硬规则(§3.3;含 negative-since)
  }
  // §16.9:事件不走 negativeSince 归档,归档只由整理层按"90 天无活动"做。
  if (record.kind === 'event') return null
  if (record.negativeSince !== undefined && ageDays(record.negativeSince, nowMs) >= cfg.archiveDurationDays) {
    return 'negative-since'
  }
  return null
}
