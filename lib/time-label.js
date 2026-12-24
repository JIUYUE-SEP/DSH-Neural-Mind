/**
 * 记忆时间标注:绝对本地时间 + 时区偏移。
 *
 * 每条会被注入的记忆在写入时把当时所在时区(IANA 名,如 Asia/Shanghai)记在记录 `tz`。
 * 显示时永远按记录自己的时区还原原始时间,不因为系统时区变化就改掉原时间;
 * 只有当前时区在该时刻的偏移确实不同,才在旁边附一个“当前时区换算”说明。
 * 旧记录没有 `tz`(无从得知当时时区):按当前时区显示,不假装知道原来的时区。
 */

/** IANA 时区 → 数字部件格式化器;非法名缓存为 null。 */
const formatterCache = new Map()

function validTimeZone(value) {
  if (typeof value !== 'string') return null
  const zone = value.trim()
  if (zone === '') return null
  if (formatterCache.has(zone)) return formatterCache.get(zone) === null ? null : zone
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    formatterCache.set(zone, formatter)
    return zone
  } catch { // 非法/不可识别的 IANA 时区名:缓存 null,由调用方按当前时区兜底
    formatterCache.set(zone, null)
    return null
  }
}

/** 当前进程所在时区(IANA 名);取不到时按 UTC 兜底。 */
export function currentTimeZone() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (typeof zone === 'string' && validTimeZone(zone) !== null) return zone
  } catch { // 环境缺 Intl 时区数据:下面退回 UTC
  }
  return 'UTC'
}

function pad2(value) {
  return String(value).padStart(2, '0')
}

function offsetLabelOf(minutes) {
  const sign = minutes >= 0 ? '+' : '-'
  const abs = Math.abs(minutes)
  const hours = Math.floor(abs / 60)
  const rest = abs % 60
  return `UTC${sign}${hours}${rest === 0 ? '' : `:${pad2(rest)}`}`
}

/** 某个时刻在某时区的年月日时分、秒与 UTC 偏移(分钟)。 */
function zonePartsOf(ms, zone) {
  const formatter = formatterCache.get(zone)
  if (formatter === null || formatter === undefined) return null
  const parts = {}
  for (const part of formatter.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value)
  }
  if (![parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second].every(Number.isFinite)) return null
  const localAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  const offsetMinutes = Math.round((localAsUtc - ms) / 60000)
  return {
    text: `${String(parts.year).padStart(4, '0')}-${pad2(parts.month)}-${pad2(parts.day)} ${pad2(parts.hour)}:${pad2(parts.minute)}`,
    offsetMinutes,
    offsetLabel: offsetLabelOf(offsetMinutes),
  }
}

/**
 * 格式化一条记忆的时间标注。
 * @param iso - 记忆时间(ISO 串)
 * @param options.timeZone - 记录写入时的原时区(record.tz);缺失/非法时按当前时区显示
 * @param options.currentTimeZone - 当前时区(默认取进程本地时区;测试可显式传)
 * @returns 例:`2026-12-20 19:45 (UTC+8)`;换时区后附
 *   `〔当前时区：2026-12-20 22:45 (UTC+11)〕`,原时间保留
 */
export function formatMemoryTime(iso, { timeZone = null, currentTimeZone: nowZone = currentTimeZone() } = {}) {
  const ms = typeof iso === 'string' && iso !== '' ? Date.parse(iso) : Number.NaN
  if (!Number.isFinite(ms)) return '时间未知'
  const current = validTimeZone(nowZone) ?? 'UTC'
  const original = validTimeZone(timeZone) ?? current
  const originalParts = zonePartsOf(ms, original) ?? zonePartsOf(ms, 'UTC')
  if (originalParts === null) return '时间未知'
  let out = `${originalParts.text} (${originalParts.offsetLabel})`
  if (original !== current) {
    const converted = zonePartsOf(ms, current)
    if (converted !== null && converted.offsetMinutes !== originalParts.offsetMinutes) {
      out += `〔当前时区：${converted.text} (${converted.offsetLabel})〕`
    }
  }
  return out
}
