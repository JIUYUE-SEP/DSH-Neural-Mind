/**
 * 禁止区间(§16.14.2):硬遗忘不复活。
 *
 * 清库上线时,用户明确忘掉的对话在旧库里是 `hidden` 标记,而标记随域一起被删;
 * 会话日志还在,补提炼会把已经"忘掉"的对话重新写成事件。禁止区间就是补这个洞:
 * 清库前用旧版本导出一份 `$DSH_HOME/neural-mind-hidden.jsonl`(只有会话 id 与序号区间,
 * 不含正文),启动时读进内存快照,提炼输入按它裁剪。
 *
 * 四条纪律:
 *  - **独立于整理层**:不挂在 `curate.js` 上、不受 `curationEnabled` 影响(整理关了,
 *    遗忘保护也得在);启动时先于 `extractor.flushAll()` 加载(见 `lib/index.js` 的 wireStorage)。
 *  - **只读内存快照**:`intersects()` 是同步查询,不做 I/O,提炼侧每回合都能问。
 *  - **fail-closed**:文件存在却整份不可解析、或有效区间超过上限 → `blocked:true`,
 *    调用方必须停提炼并进健康告警。记一条审计然后继续跑 = 等于没有保护。
 *  - **单行坏只跳过该行**:一行 JSON 坏掉不该让整份保护失效(那会让用户以为"忘掉的又回来了"),
 *    跳过并审计 `hidden-range-invalid`,其余照常生效。
 *
 * 边界(诚实声明):它只防"补提炼把已忘掉的对话写回来",**不防用户自己再讲一遍**;
 * 也不影响 L0 写入与手动 recall 读原文——原文仍在会话日志里,这是"忘掉"与"删日志"的区别。
 */
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { bestEffort, fireAndForget, truncateChars } from './util.js'
import { pathsForDataHome, resolveDataHome } from './data-home.js'

/** 文件名固定，默认在插件数据主目录根:`~/.dsh-neural-mind/neural-mind-hidden.jsonl`（**不在 `storages/` 下**,清库不会带走它；旧版在 `$DSH_HOME` 根）。 */
export const HIDDEN_RANGES_FILE = 'neural-mind-hidden.jsonl'

/**
 * 有效区间上限(§16.14.2 的常量,不做配置项)。
 * 超限按 fail-closed 处理:1000 条以上多半不是"用户忘了这么多事",而是导错了文件
 * (例如把整份审计导了出来)。宁可不提炼,也不拿一份可疑的清单去裁剪。
 */
export const HIDDEN_RANGES_MAX = 1000

/**
 * 默认路径：插件数据主目录下的 `neural-mind-hidden.jsonl`（由 `lib/data-home.js` 统一解析）。
 * @param env - 环境变量对象(测试注入)
 */
export function hiddenRangesPath(env = process.env, dataHome, dataPaths) {
  if (dataPaths?.hidden !== undefined) return dataPaths.hidden
  const home = dataHome ?? resolveDataHome('', env).path
  return pathsForDataHome(home, env).hidden
}

/** 序号只收非负整数;`null` / 缺失 / 非数字一律按 `null`(整会话禁止)。 */
function asSeq(value) {
  if (value === null || value === undefined) return null
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 ? n : null
}

/**
 * 解析一行。允许 `startSeq` / `endSeq` 为 `null` = **整会话禁止**
 * (导出时已消化、L0 副本也被清掉的 hidden 记录没有可导出的区间,§16.14.2 允许 `range: null`,
 * 退化为"整会话禁止"比"漏掉"安全)。
 *
 * @returns `{ ok: true, range: { sessionId, startSeq, endSeq } } | { ok: false, reason }`
 */
function parseLine(raw) {
  let value
  try {
    value = JSON.parse(raw)
  } catch {
    // 单行解析失败:只把这一行判非法,调用方跳过它并审计(hidden-range-invalid),不牵连整份文件。
    return { ok: false, reason: '不是合法 JSON' }
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reason: '不是 JSON 对象' }
  }
  const sessionId = typeof value.sessionId === 'string' ? value.sessionId.trim() : ''
  if (sessionId === '') return { ok: false, reason: '缺 sessionId' }
  const startSeq = asSeq(value.startSeq)
  const endSeq = asSeq(value.endSeq)
  // 只有一端有值 = 半截区间。按整会话禁止处理(漏保护比过度保护危险)。
  const whole = startSeq === null || endSeq === null
  if (!whole && startSeq > endSeq) {
    return { ok: false, reason: `区间倒置(${startSeq} > ${endSeq})` }
  }
  return { ok: true, range: { sessionId, startSeq: whole ? null : startSeq, endSeq: whole ? null : endSeq } }
}

/** 两条区间是否相交(同会话;整会话禁止恒相交)。 */
function overlaps(range, startSeq, endSeq) {
  if (range.startSeq === null || range.endSeq === null) return true // 整会话禁止
  const from = Number(startSeq)
  const to = Number(endSeq)
  // 查询侧拿不到序号(半截 outbox / 旧记录):按可能相交处理(fail-closed 方向)。
  if (!Number.isInteger(from) || !Number.isInteger(to)) return true
  return range.startSeq <= to && range.endSeq >= from
}

/**
 * 只读快照(函数返回对象,不导出类)。
 *
 * @param ranges - 已校验的区间数组
 * @param blocked - true = 整份保护不可用(fail-closed),调用方必须停提炼
 * @param reason - blocked 的原因(给健康卡/审计)
 * @returns `{ blocked, reason, count, file, intersects(sessionId, startSeq, endSeq), stats() }`
 */
function createSnapshot({ file, ranges, blocked, reason, audit, logger }) {
  /** sessionId → 区间数组(同会话多条)。 */
  const bySession = new Map()
  let wholeSessions = 0
  for (const range of ranges) {
    const list = bySession.get(range.sessionId)
    if (list === undefined) bySession.set(range.sessionId, [range])
    else list.push(range)
    if (range.startSeq === null) wholeSessions += 1
  }
  /** 被拦回合数(按会话汇总,首次审计一次,不刷屏)。 */
  const suppressed = new Map()
  const audited = new Set()
  let suppressedTotal = 0

  /**
   * 该回合包是否落在禁止区间内。**同步、只读内存快照**——提炼侧每回合都会问。
   *
   * 首次在一个会话上命中时写一条 `hidden-range-suppressed`(detail 记该会话累计条数),
   * 之后只累加计数:一次补提炼可能拦下几十个回合,逐条审计会把审计表刷满。
   */
  function intersects(sessionId, startSeq, endSeq) {
    // blocked 时"是否相交"没有意义:调用方根本不该开始提炼(fail-closed)。
    if (blocked) return false
    const id = typeof sessionId === 'string' ? sessionId : String(sessionId ?? '')
    if (id === '') return false
    const list = bySession.get(id)
    if (list === undefined) return false
    let hit = false
    for (const range of list) {
      if (overlaps(range, startSeq, endSeq)) { hit = true; break }
    }
    if (!hit) return false
    suppressedTotal += 1
    const count = (suppressed.get(id) ?? 0) + 1
    suppressed.set(id, count)
    if (!audited.has(id)) {
      audited.add(id)
      fireAndForget(
        audit?.write?.(
          'hidden-range-suppressed',
          `会话 ${truncateChars(id, 48)}:禁止区间已拦下 ${count} 个回合包(首次记录;后续只累计计数)`,
          id,
        ),
        logger,
        'memory: 禁止区间审计',
      )
    }
    return true
  }

  return {
    blocked,
    reason,
    file,
    count: ranges.length,
    wholeSessions,
    intersects,
    /** 纯数据快照(健康卡/测试用);不暴露内部数组。 */
    stats: () => ({
      blocked,
      reason,
      file,
      count: ranges.length,
      wholeSessions,
      sessions: bySession.size,
      suppressed: suppressedTotal,
      suppressedSessions: suppressed.size,
    }),
  }
}

/**
 * 加载禁止区间文件。**必须 await**(启动路径里先于 `extractor.flushAll()`)。
 *
 * 文件不存在 = 没有禁止区间(不是错误):清库后第一次启动就是这个状态。
 * 其它读失败(EACCES 等)按 fail-closed 处理——文件在、却读不到,不能当成"没有禁令"。
 *
 * @param filePath - 文件路径(默认 `hiddenRangesPath()`;测试注入临时目录)
 * @param options.logger / options.audit - 审计 `hidden-ranges-loaded`(核对该次导出条数)
 * @returns 快照:`{ blocked, reason, count, file, intersects, stats }`
 */
export async function loadHiddenRanges(filePath = hiddenRangesPath(), { logger, audit, forceBlockedReason = '' } = {}) {
  const file = typeof filePath === 'string' && filePath !== '' ? filePath : hiddenRangesPath()
  if (typeof forceBlockedReason === 'string' && forceBlockedReason !== '') {
    // 数据目录迁移状态不可持久确认时宁可停提炼，也不能把读不到清单当成 0 条继续。
    const reason = `禁止区间安全保护阻断:${forceBlockedReason}`
    logger?.info?.(`memory: ${reason}`)
    await bestEffort(audit?.write?.('hidden-ranges-blocked', reason))
    return createSnapshot({ file, ranges: [], blocked: true, reason, audit, logger })
  }
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      const snapshot = createSnapshot({ file, ranges: [], blocked: false, reason: '', audit, logger })
      await bestEffort(audit?.write?.('hidden-ranges-loaded', `禁止区间文件不存在(${file}),按 0 条处理`))
      return snapshot
    }
    const reason = `读不到禁止区间文件(${file}):${error?.code ?? error?.message ?? error}`
    logger?.info?.(`memory: ${reason}`)
    await bestEffort(audit?.write?.('hidden-ranges-blocked', reason))
    return createSnapshot({ file, ranges: [], blocked: true, reason, audit, logger })
  }

  const lines = String(text).split(/\r?\n/)
  const ranges = []
  const seen = new Set()
  /** 坏行明细只记前 5 条(免得一份坏文件把审计表刷满);总数仍如实报。 */
  const invalid = []
  let invalidCount = 0
  let nonEmpty = 0
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index].trim()
    if (raw === '') continue
    nonEmpty += 1
    const parsed = parseLine(raw)
    if (parsed.ok !== true) {
      invalidCount += 1
      if (invalid.length < 5) invalid.push(`第 ${index + 1} 行:${parsed.reason}`)
      continue
    }
    const { sessionId, startSeq, endSeq } = parsed.range
    const key = `${sessionId}\u0000${startSeq ?? '*'}\u0000${endSeq ?? '*'}`
    if (seen.has(key)) continue
    seen.add(key)
    ranges.push(parsed.range)
  }

  for (const detail of invalid) {
    await bestEffort(audit?.write?.('hidden-range-invalid', `禁止区间单行跳过(其余照常生效):${detail}`))
  }

  // fail-closed ①:有内容、却一条都没解析出来。整份坏掉时"继续跑"等于没有保护。
  if (nonEmpty > 0 && ranges.length === 0) {
    const reason = `禁止区间文件整份不可解析(${file};${nonEmpty} 行全无效)`
    logger?.info?.(`memory: ${reason}`)
    await bestEffort(audit?.write?.('hidden-ranges-blocked', reason))
    return createSnapshot({ file, ranges: [], blocked: true, reason, audit, logger })
  }

  // fail-closed ②:有效区间超上限(常量,不做配置项)。
  if (ranges.length > HIDDEN_RANGES_MAX) {
    const reason = `禁止区间 ${ranges.length} 条超过上限 ${HIDDEN_RANGES_MAX}(${file})`
    logger?.info?.(`memory: ${reason}`)
    await bestEffort(audit?.write?.('hidden-ranges-blocked', reason))
    return createSnapshot({ file, ranges: [], blocked: true, reason, audit, logger })
  }

  const snapshot = createSnapshot({ file, ranges, blocked: false, reason: '', audit, logger })
  const wholeCount = ranges.filter((range) => range.startSeq === null).length
  await bestEffort(audit?.write?.(
    'hidden-ranges-loaded',
    `禁止区间 ${ranges.length} 条(其中整会话禁止 ${wholeCount} 条;跳过坏行 ${invalidCount} 行)`,
  ))
  if (invalidCount > 0) logger?.info?.(`memory: 禁止区间有 ${invalidCount} 行无法解析,已跳过(其余照常生效)`)
  return snapshot
}
