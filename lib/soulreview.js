/**
 * SOUL 提议周回顾(§4.4「节奏:信号 → 周回顾」)——**纯函数、无 I/O**。
 *
 * 背景:人格提议降频为"每周最多一次",且证据必须跨天。
 * 平时纪要采集器只把**用户原话**收进 `soul_signals`(候选证据,不是提议);
 * 只有周回顾那一次(距上次回顾满间隔 **且** 保留期内 ≥2 条信号 **且** 信号跨 ≥2 个 UTC 日)
 * 才允许把信号归纳成一句正式提议。
 *
 * 这一层只做判定与 prompt 文本拼装;写盘、审计、入库都在 lib/extract-soul.js 与调用方,
 * 所以间隔/保留期/跨天判定可以脱离存储单测(见 test/soulreview.test.mjs)。
 */
import { DAY_MS as UTIL_DAY_MS, localDate, truncatePlain } from './util.js'
import { isSoulProposalRecord } from './retired.js'

/** 一天的毫秒数(与 lib/util.js 同值;本模块独立导出,便于按本契约单测)。 */
export const DAY_MS = UTIL_DAY_MS

/** 信号最多列 12 条、过去提议最多列 5 条(§4.4;周回顾不是把整池倒进 prompt)。 */
const SIGNAL_MAX_LINES = 12
const HISTORY_MAX_LINES = 5
/** 每条材料单独截断,避免一条长原话吃光整个块预算。 */
const SIGNAL_QUOTE_MAX_CHARS = 80
const HISTORY_CONTENT_MAX_CHARS = 60
/** 回执历史:最多 3 条、每条原话截 80 字符(工具回话要能一屏读完,§4.4)。 */
const IGNORED_DEFAULT_LIMIT = 3
const IGNORED_CONTENT_MAX_CHARS = 80

const HEADER = '【周回顾】这是每周一次的 SOUL 回顾,不是普通提炼:平时只收集人格信号(用户原话),只有这一轮允许把当前 SOUL 融合成整篇新版。'

/** 规则写死在文本里(不是靠模型自觉):跨天重复、整篇输出、判断形态、宁缺毋滥。 */
const RULES = [
  '规则(写死):',
  '① 同类信号必须在**跨天**出现 ≥2 次才算重复;同一天说两遍不算。',
  '② 输出**完整新版 SOUL**:在 <<< 与 >>> 之间的当前 SOUL 上改,保留仍然成立的内容;不做 patch、不要只给改动片段、不要用摘要替代全文。',
  '③ 新增或改写的内容必须是**判断**:冲突时选哪边 + 依据 + 什么时候会害我——不是"遇到 X 就做 Y"的情形规则。',
  '④ 没有值得改的就给 null,不要为了产出而产出。',
].join('\n')

/** ISO 时间 → 毫秒;坏值返回 null(不猜)。 */
function safeMs(ts) {
  const ms = Date.parse(typeof ts === 'string' ? ts : '')
  return Number.isNaN(ms) ? null : ms
}

/** ISO 时间 → **本地**日期 `YYYY-MM-DD`;坏值标"日期未知"(不静默丢条目)。 */
function dayOf(ts) {
  const ms = safeMs(ts)
  return ms === null ? '日期未知' : localDate(ms)
}

/** 压成一行并截断:prompt 里的每条材料必须占一行,免得原话里的换行把结构撞散。 */
function clip(value, maxChars) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  // 不切出孤立代理对/断 ZWJ(信号与历史摘要会进 prompt)。
  return truncatePlain(text, maxChars)
}

/**
 * 最近一次周回顾的时间(扫 `audit` 里 `kind === 'soul-review-run'` 的记录,取最大 ts)。
 * 没有则返回 ''。ISO 字符串同格式可直接字面比较(nowIso 恒为 `toISOString()`)。
 * 这条标记由 `lib/audit.js` 的 `prune()` 永久保留最新一条(审计超上限也不裁它),
 * 所以高频审计被裁剪后"距上次回顾满 N 天"的判据不会提前失效。
 */
export function lastReviewTs(store) {
  let latest = ''
  for (const [, entry] of store?.audit?.entries?.() ?? []) {
    if (entry?.kind !== 'soul-review-run') continue
    const ts = typeof entry.ts === 'string' ? entry.ts : ''
    if (ts > latest) latest = ts
  }
  return latest
}

/**
 * 被忽略过的 SOUL 提议(§4.4「回执」):给 `soul_propose` 的入场券判定用。
 *
 * 判定口径:
 *  - 记录侧:`kind === 'soul'`(旧 event/pending 即使带 entity:'soul' 也不算)、`hidden !== true`、`status === 'archived'`;
 *  - 忽略判定:`soulDecision === 'ignored'`;**老记录没有该字段**时按审计兜底——
 *    存在 `kind === 'soul-proposal-ignored'` 且 detail 以该记录 id 开头的审计;
 *  - `soulDecision === 'adopted'` 的归档记录永远不算被忽略(新字段优先于审计)。
 *
 * 新 → 旧排序,取最新 `limit` 条;`note` 取 `soulNote`(用户忽略时填的理由),
 * `content` 截断到 80 字符——工具要能把历史连同理由一起回给模型。
 *
 * @param {object} store - 需要 `memories` 与 `audit` 两张表
 * @param {{ limit?: number }} [options]
 * @returns {{ id: string, ts: string, content: string, note?: string }[]}
 */
export function ignoredHistory(store, { limit = IGNORED_DEFAULT_LIMIT } = {}) {
  // 审计兜底集合:只认 detail 以 id 开头(写入侧格式 `${id}: …`),避免正文里恰好提到别的 id。
  const auditedIgnored = new Set()
  for (const [, entry] of store?.audit?.entries?.() ?? []) {
    if (entry?.kind !== 'soul-proposal-ignored') continue
    const detail = typeof entry.detail === 'string' ? entry.detail.trim() : ''
    if (detail === '') continue
    const id = detail.split(/[\s:：(（]/u)[0]
    if (id !== '') auditedIgnored.add(id)
  }

  const rows = []
  for (const [id, record] of store?.memories?.entries?.() ?? []) {
    if (record === null || typeof record !== 'object') continue
    if (!isSoulProposalRecord(record) || record.hidden === true || record.status !== 'archived') continue
    const ignored = record.soulDecision === 'ignored'
      || (record.soulDecision === undefined && auditedIgnored.has(id))
    if (!ignored) continue
    // 整篇提议的正文很长:回执优先显示写入时的 soulReason 摘要(模型对比两版后给的一句话);
    // 老记录没有摘要才回退到正文截断——否则工具回话会被整篇 SOUL 淹掉。
    const summary = typeof record.soulReason === 'string' && record.soulReason.trim() !== ''
      ? record.soulReason.trim()
      : record.content
    rows.push({
      id,
      ts: typeof record.createdAt === 'string' ? record.createdAt : (typeof record.eventTime === 'string' ? record.eventTime : ''),
      content: clip(summary, IGNORED_CONTENT_MAX_CHARS),
      note: typeof record.soulNote === 'string' ? record.soulNote : undefined,
    })
  }
  rows.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
  const max = Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : IGNORED_DEFAULT_LIMIT
  return rows.slice(0, max)
}

/**
 * 周回顾到期判定:没有上次记录 → 立即到期;距上次不足 intervalDays → 未到期。
 * `intervalDays` 非正/非数按"每次都可回顾"处理(配置防线,不静默变成永不触发)。
 */
export function isReviewDue({ lastRunTs, nowMs, intervalDays }) {
  if (typeof lastRunTs !== 'string' || lastRunTs.trim() === '') return true
  const last = safeMs(lastRunTs)
  if (last === null) return true
  const now = Number.isFinite(nowMs) ? nowMs : Date.now()
  const days = Number.isFinite(intervalDays) && intervalDays > 0 ? intervalDays : 0
  return now - last >= days * DAY_MS
}

/**
 * 取保留期内的人格信号,按 ts 升序返回(旧 → 新)。
 * `retentionDays` 为 0/负数时**不按时间裁剪**(与 usageRetentionDays「0=不清理」同口径)。
 */
export function collectSignals(store, { nowMs = Date.now(), retentionDays = 30 } = {}) {
  const cutoff = Number.isFinite(retentionDays) && retentionDays > 0 ? nowMs - retentionDays * DAY_MS : null
  const rows = []
  for (const [, row] of store?.soulSignals?.entries?.() ?? []) {
    if (row === null || typeof row !== 'object') continue
    if (cutoff !== null) {
      const ms = safeMs(row.ts)
      if (ms === null || ms < cutoff) continue
    }
    rows.push(row)
  }
  return rows.sort((a, b) => {
    const left = typeof a.ts === 'string' ? a.ts : ''
    const right = typeof b.ts === 'string' ? b.ts : ''
    return left < right ? -1 : left > right ? 1 : 0
  })
}

/** 信号覆盖的天数(按**本地**日期去重计数;跨天证据是"重复"判据的硬前提)。 */
export function signalSpanDays(signals) {
  const days = new Set()
  for (const signal of signals ?? []) {
    const ms = safeMs(signal?.ts)
    if (ms === null) continue
    days.add(localDate(ms))
  }
  return days.size
}

/**
 * 周回顾 prompt 块:说明这是周回顾 + 本周信号 + 过去提议的结局 + 写死的规则
 * + **当前 SOUL 全文**(`<<<` / `>>>` 边界,底稿,绝不摘要、绝不截断)。
 *
 * SOUL 已取消字数上限。这里必须把全文交给模型当底稿:若只给前缀,模型回写“完整新版”
 * 时会丢掉尾部。SOUL 很长时周回顾 prompt 也会很长,甚至超出模型上下文而失败——
 * 用户明确选择自行承担后果,插件不能悄悄摘要或截断再覆盖原文件。
 *
 * @param {object} input
 * @param {object[]} input.signals - `{ ts, quote, ... }`,旧 → 新。
 * @param {object[]} input.history - `{ ts, status, content, summary? }`,新 → 旧。
 * @param {string} input.soulText - 当前 SOUL 全文。
 * @returns {string} 中文 prompt 文本,当前 SOUL 原样全文包含在内。
 */
export function buildReviewBlock({ signals = [], history = [], soulText = '' } = {}) {
  const signalLines = (Array.isArray(signals) ? signals : [])
    .slice(-SIGNAL_MAX_LINES)
    .map((signal) => `- ${dayOf(signal?.ts)}: ${clip(signal?.quote, SIGNAL_QUOTE_MAX_CHARS)}`)
  const historyLines = (Array.isArray(history) ? history : [])
    .slice(0, HISTORY_MAX_LINES)
    .map((row) => {
      // 整篇提议的正文很长,历史行优先用 soulReason 摘要;老记录回退到正文截断。
      const text = typeof row?.summary === 'string' && row.summary.trim() !== ''
        ? row.summary
        : row?.content
      return `- ${dayOf(row?.ts)} [${clip(row?.status, 20)}] ${clip(text, HISTORY_CONTENT_MAX_CHARS)}`
    })
  const soulFull = typeof soulText === 'string' ? soulText.trim() : ''

  const render = () => [
    HEADER,
    '',
    RULES,
    '',
    '本周人格信号(用户原话,旧 → 新):',
    ...(signalLines.length > 0 ? signalLines : ['(无)']),
    '',
    '过去的提议及结局(新 → 旧):',
    ...(historyLines.length > 0 ? historyLines : ['(无)']),
    '',
    '当前 SOUL(全文,底稿;不要摘要、不要只改片段):',
    '<<<',
    soulFull === '' ? '(空)' : soulFull,
    '>>>',
  ].join('\n')

  return render()
}
