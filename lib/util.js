/**
 * 通用小工具:时间、id、串行队列、JSON 提取、时间窗解析、原子写入。
 * 纯函数,无外部依赖,方便单测。
 */
import { createHash, randomUUID } from 'node:crypto'
import { rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const DAY_MS = 86_400_000

export const nowIso = () => new Date().toISOString()

/**
 * ISO 时间串 → **本地时区**显示串(只给展示 / 工具回话用,不参与日界判定)。
 *
 * 为什么要单独一个函数:`nowIso()` 产的是 UTC 串,任何 `slice()` 出来的"月-日"都是
 * UTC 日历日——UTC+8 下本地 11-27 00:30 会被显示成 11-26 16:30,错一天。
 * 这里一律用 `Date` 的**本地**字段格式化,与 `lib/client/runtime.js` 的 `fmt*` 同口径。
 *
 * 模板 token:`YYYY` / `MM` / `DD` / `HH` / `mm` / `ss`(其它字符原样保留,默认只要日期)。
 * 非字符串或解析失败返回空串:不猜日期,由调用方决定兜底文案。
 *
 * 注意:`Date` 按规范把**纯日期串**(`2026-11-26`)当 UTC 零点解析;本函数只用于
 * 带时间与时区的 ISO 串(`nowIso()` 的形状),不要把日界计算搭在它上面。
 *
 * @param value - ISO 时间串
 * @param pattern - 输出模板,默认 `YYYY-MM-DD`
 * @returns 本地时区的格式化串;坏值返回 ''
 */
export function fmtLocalTime(value, pattern = 'YYYY-MM-DD') {
  if (typeof value !== 'string' || value === '') return ''
  const at = new Date(value)
  if (Number.isNaN(at.getTime())) return ''
  const parts = {
    YYYY: String(at.getFullYear()).padStart(4, '0'),
    MM: pad2(at.getMonth() + 1),
    DD: pad2(at.getDate()),
    HH: pad2(at.getHours()),
    mm: pad2(at.getMinutes()),
    ss: pad2(at.getSeconds()),
  }
  return pattern.replace(/YYYY|MM|DD|HH|mm|ss/g, (token) => parts[token])
}

/** 两位补零。 */
function pad2(n) {
  return String(n).padStart(2, '0')
}

/**
 * 展开用户配置里的"家目录"写法(§4.1 画像等路径类配置)。
 *
 * - 空串原样返回(表示"未配置");
 * - `~/…`、`~\…` 展开到 homedir;
 * - 光写 `~` / `~/` / `~\` 是非法取值:`~` 指家目录本身,永远不是可写文件。
 *   非法时返回 `{ path: raw, invalid: true }`,由调用方留痕(stderr + 审计),不静默。
 */
export function expandUserPath(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (text === '') return { path: '', invalid: false }
  if (text === '~' || text === '~/' || text === '~\\') return { path: text, invalid: true }
  if (text.startsWith('~/') || text.startsWith('~\\')) {
    return { path: join(homedir(), text.slice(2)), invalid: false }
  }
  return { path: text, invalid: false }
}

/** iso 时间距 nowMs 的天数(可为负)。解析失败返回 +Infinity,让坏时间戳自然沉底。 */
export const ageDays = (iso, nowMs = Date.now()) => {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : (nowMs - t) / DAY_MS
}

/** per-record layout 的 key 须匹配 /^[a-zA-Z0-9_-]+$/;uuid 含连字符,合规。 */
export const newId = (prefix) => `${prefix}_${randomUUID()}`

export const sha1 = (s) => createHash('sha1').update(s).digest('hex')

// ── 文本截断(字素级;0.7.0 P2-B)────────────────────────────────────────────
//
// 旧实现按 UTF-16 下标 `slice(0, n)`:n 落在代理对中间会切出孤立代理对(渲染成 �),
// n 落在 ZWJ 序列或"基字符 + 组合符"中间会断字/丢重音。截断结果会落盘(审计、
// `makeExcerpt` 的产物进热缓冲与提炼输入),坏字符会一路带到面板与注入文本里。
//
// 现在统一按**字素**(用户眼里的"一个字")计数与切分:组合符/ZWJ/变体选择符/肤色修饰
// 都不会被切开。Node ^22.19 / >=24 的 ICU 全量支持 `Intl.Segmenter`;极少数裁剪过 ICU
// 的构建没有它,退回码点(`Array.from`)——仍不会切出孤立代理对,只是 ZWJ 簇可能被断。
// Segmenter 在模块级建一次:截断是热路径(每次注入/审计都会调),构造有成本。

const graphemeSegmenter = typeof Intl?.Segmenter === 'function'
  ? new Intl.Segmenter('zh', { granularity: 'grapheme' })
  : null

/** 文本 → 字素数组(无 Segmenter 时按码点)。 */
export function toGraphemes(text) {
  if (typeof text !== 'string' || text === '') return []
  if (graphemeSegmenter === null) return Array.from(text)
  return [...graphemeSegmenter.segment(text)].map((seg) => seg.segment)
}

/** 文本的字素数(= 用户看到的字数,不是 UTF-16 码元数)。 */
export function charCount(text) {
  if (typeof text !== 'string' || text === '') return 0
  if (graphemeSegmenter === null) return Array.from(text).length
  let count = 0
  for (const _ of graphemeSegmenter.segment(text)) count += 1
  return count
}

/**
 * 截断到 n **字素**,截断点补省略号与"原 N 字符"标记。
 *
 * @param s - 原文(非字符串返回 '')
 * @param n - 保留的字素数;`Infinity` = 不截断(非有限值不再按 0 处理,否则会把"全文"路径截空)
 * @returns 原文(未超限)或"前 n 字素 + …[截断,原 N 字符]"
 */
export function truncateChars(s, n) {
  if (typeof s !== 'string') return ''
  // Infinity = 不截断(renderOriginal 的"展开原文"路径就是靠它关掉上限的)。
  const limit = Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : Number.POSITIVE_INFINITY
  if (s.length <= limit) return s
  if (graphemeSegmenter === null) {
    const points = Array.from(s)
    return points.length <= limit ? s : `${points.slice(0, limit).join('')}…[截断,原 ${points.length} 字符]`
  }
  let count = 0
  let kept = ''
  for (const { segment } of graphemeSegmenter.segment(s)) {
    if (count < limit) kept += segment
    count += 1
  }
  return count <= limit ? s : `${kept}…[截断,原 ${count} 字符]`
}

/**
 * 截断到 n 字素并补单个省略号(无"原 N 字符"标记)——给 prompt / 回执里的短摘要用。
 * 与 `truncateChars` 同一字素口径,区别只是不加长度标记。
 */
export function truncatePlain(s, n) {
  if (typeof s !== 'string') return ''
  const limit = Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : Number.POSITIVE_INFINITY
  if (s.length <= limit) return s
  if (graphemeSegmenter === null) {
    const points = Array.from(s)
    return points.length <= limit ? s : `${points.slice(0, limit).join('')}…`
  }
  let count = 0
  let kept = ''
  for (const { segment } of graphemeSegmenter.segment(s)) {
    if (count < limit) kept += segment
    count += 1
  }
  return count <= limit ? s : `${kept}…`
}

/**
 * UTF-16 下标 index 落在某个字素**内部**时返回 `{ start, end }`(该字素的码元区间);
 * 落在字素边界上返回 null。没有 Segmenter 时只认代理对。
 */
function graphemeSpanAt(text, index) {
  const i = Math.min(Math.max(0, Math.trunc(index) || 0), text.length)
  if (i <= 0 || i >= text.length) return null
  if (graphemeSegmenter !== null) {
    // 只在切点附近开窗(64 个码元):正常字素簇远短于此,代价与全文长度无关。
    // **注意**:不能先用"代理对中间"的快速判断短路——ZWJ 家庭 emoji 这类簇有 11 个码元,
    // 落在第一对代理之外的位置(例如 👨‍👩‍👧 的第 3 个码元)仍属于同一个字素。
    const from = Math.max(0, i - 64)
    const piece = text.slice(from, Math.min(text.length, i + 64))
    for (const seg of graphemeSegmenter.segment(piece)) {
      const start = from + seg.index
      const end = start + seg.segment.length
      if (i > start && i < end) return { start, end }
    }
    return null
  }
  // 无 Segmenter 的退路:至少不切进代理对中间。
  const prev = text.charCodeAt(i - 1)
  const next = text.charCodeAt(i)
  if (prev >= 0xd800 && prev <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) return { start: i - 1, end: i + 1 }
  return null
}

/** 不晚于 i 的字素边界(i 落在字素内部时退回该字素起点)。 */
function boundaryBefore(text, i) {
  const index = Math.min(Math.max(0, Math.trunc(i) || 0), text.length)
  const span = graphemeSpanAt(text, index)
  return span === null ? index : span.start
}

/** 不早于 i 的字素边界(i 落在字素内部时前进到该字素之后)。 */
function boundaryAfter(text, i) {
  const index = Math.min(Math.max(0, Math.trunc(i) || 0), text.length)
  const span = graphemeSpanAt(text, index)
  return span === null ? index : span.end
}

/**
 * 把 `[start, end)` 挪到字素边界,返回调整后的 `{ start, end }`。
 *
 * 起点前进到下一个字素边界、终点后退到上一个字素边界——**区间只会更短**,
 * 因此调用方的"长度不超过预算"合同不受影响。这是 `makeExcerpt` 这类必须按 UTF-16
 * 预算截断、又不许切坏字符的路径共用的一处实现。
 */
export function safeSliceRange(text, start, end) {
  if (typeof text !== 'string' || text === '') return { start: 0, end: 0 }
  const from = boundaryAfter(text, start)
  const to = Math.max(from, boundaryBefore(text, end))
  return { start: from, end: to }
}

/** 同 `safeSliceRange`,直接返回切好的片段。 */
export function sliceSafe(text, start, end) {
  const range = safeSliceRange(text, start, end)
  return typeof text === 'string' ? text.slice(range.start, range.end) : ''
}

/** 从模型输出里抠出第一个完整 JSON 对象(容忍 ```json 围栏与前后废话)。 */
export function safeJsonExtract(text) {
  if (typeof text !== 'string') return null
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fenced ? fenced[1] : text
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const value = JSON.parse(body.slice(start, end + 1))
    return value !== null && typeof value === 'object' ? value : null
  } catch {
    // 模型没吐出合法 JSON:按"没提取到"返回 null,由调用方决定降级,不在这里抛
    return null
  }
}

/** 插件内每域一条 async 串行队列:防撕裂,不防丢更新(§3.0)。 */
export class SerialQueue {
  #tail = Promise.resolve()
  /** @param fn () => Promise<T>;fn 抛错不会毒化后续任务。 */
  run(fn) {
    const result = this.#tail.then(fn)
    this.#tail = result.then(() => {}, () => {})
    return result
  }
}

/**
 * ISO 时间串 / 毫秒 → **本地日历日** `YYYY-MM-DD`(日界口径的唯一实现,0.7.0 P2-B)。
 *
 * 用户说"今天"指的是本地日,不是 UTC 日:UTC+8 下本地 11-27 00:30 在 UTC 里还是 11-26。
 * 旧实现各有各的切法(recall 的 time 参数按 UTC、SOUL 日预算与周回顾按 UTC 跨天、
 * 使用观测按本地),同一段记忆会被算到不同的"天"里。现在统一从这里取。
 *
 * 坏值返回空串:不猜日期,由调用方决定兜底文案(例如周回顾标"日期未知")。
 *
 * @param value - ISO 时间串或毫秒时间戳(默认当前时刻)
 */
export function localDate(value = Date.now()) {
  // 纯日期串本身就是"本地日历日",不要再当 UTC 零点解析后换算(那会在负时区差一天)。
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const ms = typeof value === 'number' ? value : Date.parse(typeof value === 'string' ? value : '')
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** `YYYY-MM-DD` → 本地日窗口 [00:00:00.000, 23:59:59.999];格式不对返回 null。 */
function localDayWindow(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (m === null) return null
  const [year, month, date] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])]
  const from = new Date(year, month, date, 0, 0, 0, 0).getTime()
  // 右端用"本地次日零点 - 1ms":跨月/跨年/夏令时都交给 Date 的本地日历处理,
  // 手写 +24h 在夏令时切换日会差一小时。
  const to = new Date(year, month, date + 1, 0, 0, 0, 0).getTime() - 1
  return { from, to }
}

/**
 * recall 的 time 参数解析。支持:
 *   "2026-09-01"               当天(**本地时区**日界)
 *   "2026-09-01..2026-09-10"   区间(左右端都按本地日,右端含当天末)
 *   "7d" / "24h"               距今天窗(N×24h 滚动,不受时区影响)
 * 解析失败返回 null(调用方如实告知模型)。
 */
export function parseTimeWindow(spec, nowMs = Date.now()) {
  if (spec === undefined || spec === null || spec === '') return null
  const s = String(spec).trim()
  const range = s.split('..')
  if (range.length === 2) {
    const left = localDayWindow(range[0])
    const right = localDayWindow(range[1])
    if (left !== null && right !== null) return { from: left.from, to: right.to }
  }
  const single = localDayWindow(s)
  if (single !== null) return single
  const rel = s.match(/^(\d+)\s*([dh])$/i)
  if (rel) {
    const n = Number(rel[1])
    const ms = rel[2].toLowerCase() === 'd' ? n * DAY_MS : n * 3_600_000
    return { from: nowMs - ms, to: nowMs }
  }
  return null
}

// ── 自然语言时间指代(§4.2 R22:注入查询增强)────────────────────────────────

/** 本地时区"当天 00:00"的毫秒值;offsetDays 用于前后挪天。 */
function localDayStart(nowMs, offsetDays = 0) {
  const d = new Date(nowMs)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() + offsetDays)
  return d.getTime()
}

/** 本地时区**周一**为一周起点(与中文习惯一致);offsetWeeks 用于前后挪周。 */
function localWeekStart(nowMs, offsetWeeks = 0) {
  const d = new Date(nowMs)
  d.setHours(0, 0, 0, 0)
  const fromMonday = (d.getDay() + 6) % 7
  d.setDate(d.getDate() - fromMonday + offsetWeeks * 7)
  return d.getTime()
}

const WEEKDAY_INDEX = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }
const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

/** "三"/"十五"/"二十五"这类小数字(也接受阿拉伯数字);不认识返回 NaN。 */
function smallNumber(raw) {
  if (/^\d{1,4}$/.test(raw)) return Number(raw)
  let total = 0
  let current = 0
  for (const ch of raw) {
    if (ch === '十') {
      current = (current === 0 ? 1 : current) * 10
      total += current
      current = 0
    } else if (CN_DIGITS[ch] !== undefined) {
      current = CN_DIGITS[ch]
    } else {
      return Number.NaN
    }
  }
  return total + current
}

/**
 * 把**用户话里的时间指代**解析成 `{ from, to }`(毫秒,本地时区日界);认不出返回 null。
 *
 * 只服务注入查询增强(§4.2 R22):"昨天/上周/上周五/上个月/去年/最近三天/N天前"等常见说法。
 * 与 `parseTimeWindow` 分开:
 *  - `parseTimeWindow` 是 recall 工具的 **time 参数**格式(ISO 日期 / 区间 / 7d),要严格;
 *    它同样按本地日界解释 ISO 日期(0.7.0 P2-B 起两条路共用一个日界口径);
 *  - 本函数吃自然语言,宁可认不出(返回 null → 退化为原查询),也不猜。
 *
 * 口径:
 *  - 日界按**本地时区**,不按 UTC;
 *  - 周 = 周一到周日(中文习惯),不是周日起;
 *  - 月/年 = 自然月/自然年;
 *  - "最近 N 天" = `[now - N×24h, now]` 滚动窗口(不是 N 个日历日);
 *  - 解析失败不抛错。
 *
 * @param text - 用户当轮原话
 * @param nowMs - 解析基准时刻(默认当前)
 * @returns {{ from: number, to: number } | null}
 */
export function parseTimeReference(text, nowMs = Date.now()) {
  try {
    const s = typeof text === 'string' ? text.trim() : ''
    if (s === '') return null

    const dayWindow = (offsetDays) => {
      const from = localDayStart(nowMs, offsetDays)
      return { from, to: localDayStart(nowMs, offsetDays + 1) - 1 }
    }
    const weekWindow = (offsetWeeks) => {
      const from = localWeekStart(nowMs, offsetWeeks)
      return { from, to: localWeekStart(nowMs, offsetWeeks + 1) - 1 }
    }
    const weekdayWindow = (offsetWeeks, weekday) => {
      const from = localDayStart(localWeekStart(nowMs, offsetWeeks), weekday - 1)
      return { from, to: localDayStart(from, 1) - 1 }
    }
    const monthWindow = (offsetMonths) => {
      const d = new Date(nowMs)
      const from = new Date(d.getFullYear(), d.getMonth() + offsetMonths, 1).getTime()
      const to = new Date(d.getFullYear(), d.getMonth() + offsetMonths + 1, 1).getTime() - 1
      return { from, to }
    }
    const yearWindow = (offsetYears) => {
      const d = new Date(nowMs)
      const from = new Date(d.getFullYear() + offsetYears, 0, 1).getTime()
      const to = new Date(d.getFullYear() + offsetYears + 1, 0, 1).getTime() - 1
      return { from, to }
    }

    // 顺序要紧:先认"上上周五"再认"上周",先认"大前天"再认"前天"。
    let m
    if ((m = s.match(/上上(?:个)?(?:周|星期|礼拜)([一二三四五六日天])/))) {
      return weekdayWindow(-2, WEEKDAY_INDEX[m[1]])
    }
    if ((m = s.match(/上个?(?:周|星期|礼拜)([一二三四五六日天])/))) {
      return weekdayWindow(-1, WEEKDAY_INDEX[m[1]])
    }
    if (/上上(?:个)?(?:周|星期|礼拜)/.test(s)) return weekWindow(-2)
    if (/上个?(?:周|星期|礼拜)/.test(s)) return weekWindow(-1)
    if (/(?:这|本)(?:个)?(?:周|星期|礼拜)/.test(s)) return weekWindow(0)

    if ((m = s.match(/(上上|上)(?:个)?月/))) return monthWindow(m[1] === '上上' ? -2 : -1)
    if (/(?:这|本)(?:个)?月/.test(s)) return monthWindow(0)

    if (/(?:去年|上一年)/.test(s)) return yearWindow(-1)
    if (/前年/.test(s)) return yearWindow(-2)
    if (/(?:今年|本年)/.test(s)) return yearWindow(0)

    if (/(?:今天|今日|当天)/.test(s)) return dayWindow(0)
    if (/(?:昨天|昨日)/.test(s)) return dayWindow(-1)
    if (/大前天/.test(s)) return dayWindow(-3)
    if (/前天/.test(s)) return dayWindow(-2)

    // "最近三天/近 3 天/过去七天";"一周"按 7 天。"最近 N 天"是滚动窗口。
    // `(?!前)` 让"最近三天前"落到下面的"N 天前"整日窗口,不被当滚动窗。
    if ((m = s.match(/(?:最近|近|过去)\s*(\d{1,4}|[零〇一二两三四五六七八九十]{1,4})\s*(?:天|日)(?!前)/))) {
      const n = smallNumber(m[1])
      if (Number.isInteger(n) && n > 0 && n <= 3650) return { from: nowMs - n * DAY_MS, to: nowMs }
    }
    if (/(?:最近|近|过去)\s*(?:一|1)?\s*(?:个)?(?:周|星期|礼拜)/.test(s)) {
      return { from: nowMs - 7 * DAY_MS, to: nowMs }
    }
    if ((m = s.match(/(?:最近|近|过去)\s*(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*(?:个)?月/))) {
      const n = smallNumber(m[1])
      if (Number.isInteger(n) && n > 0 && n <= 120) return { from: nowMs - n * 30 * DAY_MS, to: nowMs }
    }

    // "三天前" = 那天整日;放在"N 天滚动"之后,避免把"最近三天前"当滚动窗。
    if ((m = s.match(/(\d{1,3}|[一二两三四五六七八九十]{1,3})\s*天前/))) {
      const n = smallNumber(m[1])
      if (Number.isInteger(n) && n > 0) return dayWindow(-n)
    }
    return null
  } catch {
    // 时间解析是旁路:失败只会让查询少一个时间窗,绝不打断注入(§4.2 R22)。
    return null
  }
}

/** 防 unhandled rejection 的 fire-and-forget。 */
export function fireAndForget(p, logger, what) {
  Promise.resolve(p).catch((error) => logger.info(`${what} 失败(已忽略): ${error?.message ?? error}`))
}

/**
 * 尽力而为的异步动作:失败**故意不上报**(目标记录可能已被并发删除,或存储正在关闭)。
 *
 * 纪律(v1.9 收口):只有"回写一条可能已不存在的记录""清理临时文件""释放已经没用的句柄"
 * 这类**失败也不影响功能**的地方才用它。其它失败要么走 `fireAndForget`(留一行日志),
 * 要么自己 try/catch 并写清理由或写审计。
 *
 * 它存在的意义是让"我在这里故意吞掉失败"**有名字**:能 grep、能在评审时一眼数清,
 * 而不是散落的 `.catch(() => undefined)`——那种写法读代码时分不出是"有意"还是"忘了处理"。
 */
export function bestEffort(p) {
  return Promise.resolve(p).catch(() => undefined)
}

/**
 * 原子写入:先写同目录临时文件,再 `rename` 覆盖目标。失败时清掉临时文件后**把错误抛出去**
 * (调用方负责如实上报,不在这里吞)。
 *
 * ## 为什么 rename 要重试(实测教训)
 *
 * 这是 Windows 上的**真实产品缺陷**,不是测试噪声:目标文件只要被任何进程持有一个
 * 未共享删除的句柄(编辑器打开着 SOUL.md、杀毒/索引服务正在扫、另一个读取调用还没收尾),
 * `rename` 就返回 `EPERM`/`EBUSY`/`EACCES`,而这个占用**通常只持续几毫秒**。
 * 一次即弃的写法会让 `soul_propose`(以及记忆页保存画像)随机报"写入失败",
 * 而 SOUL 的并发回归用例在 Windows 上稳定复现过:`commit` 全部 rename 失败,
 * `current()` 保持旧值——外在表现就是"改了没生效"。
 *
 * 重试次数刻意保守(4 次、指数退避 ~290ms 上限):写盘处在用户可感知的路径上,
 * 宁可快速失败让人看见,也不要长时间静默挂住。
 *
 * @param path - 目标文件(必须已存在或可在同目录创建)。
 * @param content - 写入内容。
 * @param options - `mode`(默认 0600)与 `retries`(默认 4)。
 * @returns 实际使用的临时文件路径(仅供诊断;正常路径下已被 rename 掉)。
 */
export async function writeFileAtomic(path, content, options = {}) {
  const { mode = 0o600, retries = 4 } = options
  const tmp = `${path}.tmp-${process.pid}-${randomUUID()}`
  try {
    await writeFile(tmp, content, { encoding: 'utf8', mode })
    await renameWithRetry(tmp, path, retries)
    return tmp
  } catch (error) {
    // 半成品必须当场清掉:rename 失败(目标被占/跨设备/指到目录)时临时文件会留下
    await bestEffort(unlink(tmp))
    throw error
  }
}

/**
 * 带退避重试的 rename:只重试**占用类**错误(Windows 的瞬时锁),其余(ENOENT/EXDEV/…)立即抛。
 * 判据写在 `error.code` 上,不匹配错误消息文本。
 */
async function renameWithRetry(from, to, retries) {
  const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES'])
  let delayMs = 10
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      if (attempt >= retries || !TRANSIENT.has(error?.code)) throw error
      await new Promise((resolve) => { setTimeout(resolve, delayMs) })
      delayMs *= 2
    }
  }
}

/**
 * 兼容出口(不是新代码该用的入口):`embedAfterWrite` 已搬到 `lib/embed-write.js`,与
 * `persistVectors` 放在一起——"写向量 + 同步语料"那套动作只留一处实现。
 *
 * 为什么还在这里:既有调用方(以及 `test/util.test.mjs`)仍从 util 取这个名字。
 * 为什么是**动态**导入而不是 `export … from`:util 是叶子层(分词器等 38 个模块依赖它),
 * 静态 re-export 会让整棵静态依赖图重新拉进 `embed-write → schema`,而这正是这次抽取要
 * 修掉的依赖方向——一个兼容出口不该把存储 schema 绑回分词的加载图。
 *
 * 新代码请直接 `import { embedAfterWrite } from './embed-write.js'`。
 */
export async function embedAfterWrite(...args) {
  const impl = await import('./embed-write.js')
  return impl.embedAfterWrite(...args)
}
