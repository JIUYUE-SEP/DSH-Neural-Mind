/**
 * 排序数学(§5.2/§5.4/§5.5)。纯函数;§5.5 算例集即本模块的回归测试。
 *
 * 最终分 = 相关度 × 时间系数 × 工作区/籍贯系数 × 来源分支加分。
 * 检索默认把相关度保真为余弦，并只在明确“现在/最新”等意图时施加完整时间衰减；
 * 旧证据系数、实体加权、暂存降权与 RRF 均已移除。
 * importance 刻意不在公式里(§1:防 LLM 自评刷分主导排序);§16.3.1 起也不再豁免衰减。
 */
import { DAY_MS } from './util.js'

/** 同工作区主题笔记的来源分支精确包含当前分支时的轻微排序加分（只影响排序，不是准入门槛）。 */
export const BRANCH_BOOST_FACTOR = 1.05

// ── 时间衰减(§5.2:阶梯,基准 = 笔记最近更新或记录创建)──────────────────────

export function lastTouchMs(record) {
  if (record?.kind === 'note') {
    const t = Date.parse(record.updatedAt ?? record.eventTime ?? record.createdAt ?? '')
    return Number.isNaN(t) ? 0 : t
  }
  const t = Date.parse(record?.createdAt ?? record?.eventTime ?? '')
  return Number.isNaN(t) ? 0 : t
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

// ── 最终分(§5)──────────────────────────────────────────────────────────────

/**
 * @returns { score, parts } parts 供审计/调试与 §5.5 回归断言。
 */
export function computeFinalScore({ relevance, record, nowMs, cfg, currentWorkspaceId, timeMode = 'full', recencyIntent = false, currentBranch = undefined }) {
  const time = rankTimeFactor(record, nowMs, cfg, { timeMode, recencyIntent })
  const workspace = record.kind === 'note' && record.scope === 'global'
    ? 1
    : (record.workspaceId === currentWorkspaceId ? cfg.workspaceBoost : cfg.remoteFactor)
  const branch = record.kind === 'note'
    && record.scope === 'workspace'
    && record.workspaceId === currentWorkspaceId
    && typeof currentBranch === 'string' && currentBranch !== ''
    && Array.isArray(record.branchNames) && record.branchNames.includes(currentBranch)
    ? BRANCH_BOOST_FACTOR
    : 1
  const score = relevance * time * workspace * branch
  return { score, parts: { relevance, time, workspace, branch } }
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
