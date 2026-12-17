#!/usr/bin/env node
/**
 * 清库第 2 步(§16.14):把 `hidden: true` 记录的原文区间导出成 `neural-mind-hidden.jsonl`。
 *
 * **必须在部署新代码之前跑**。这个脚本直接读存储目录里的 JSON 文件,不经过插件的 zod schema:
 * 新 schema(v5)不认旧的 `fact/lesson/episode`,用插件去读旧域会把记录判成非法、导出 0 行。
 *
 * 用法:
 *   node tools/export-hidden-ranges.mjs                 # 读 $DSH_HOME(缺省 ~/.dsh)
 *   node tools/export-hidden-ranges.mjs --home D:\x     # 指定 DSH_HOME
 *   node tools/export-hidden-ranges.mjs --dry-run       # 只统计,不写文件
 *
 * 输出格式(一行一条,不含正文):
 *   {"sessionId":"...","startSeq":813,"endSeq":1384}
 *   {"sessionId":"...","startSeq":null,"endSeq":null}   ← 整会话禁止(找不到 sourceRange 时的保守退化)
 *
 * 合并与防覆盖(v1.27 审查修复):
 *  - 目标文件已存在时先读回旧清单再与本次导出合并去重(旧清单里的更早会话区间不会丢);
 *    旧清单有无法解析的行 → 拒绝继续、不覆盖(宁可让用户修文件,也不悄悄丢掉一条遗忘保护)。
 *  - 旧文件先原子备份为 `.bak`;本次没有新增区间时**保留原文件不重写**(不再因为当前库 0 条就写空覆盖)。
 *  - 写入用同目录临时文件 + 读回校验(行数/格式)后再 rename 原子替换;校验不过不进正式文件。
 *
 * 退出码:0 成功;1 失败(有 hidden 却导出 0 行、目录不存在等)。
 */
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { resolveDataHome } from '../lib/data-home.js'

/** 域内目录 → 记录形状(两者都可能有 hidden 标记)。 */
const HIDDEN_TABLES = ['memories', 'hotbuffer']

function defaultHome(env = process.env) {
  const configured = typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  return configured !== '' ? configured : join(homedir(), '.dsh')
}

function parseArgs(argv) {
  const options = { home: '', dataHome: '', out: '', dryRun: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--home') options.home = argv[++i] ?? ''
    else if (arg === '--data-home') options.dataHome = argv[++i] ?? ''
    else if (arg === '--out') options.out = argv[++i] ?? ''
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else throw new Error(`未知参数:${arg}`)
  }
  return options
}

/** 读一个表目录里所有 *.json,返回解析后的记录(坏文件跳过并计数)。 */
export function readRecordsFromDir(dir, { readFile = readFileSync, listDir = readdirSync } = {}) {
  const records = []
  let broken = 0
  if (!existsSync(dir)) return { records, broken }
  for (const name of listDir(dir)) {
    if (!name.endsWith('.json')) continue
    try {
      const parsed = JSON.parse(readFile(join(dir, name), 'utf8'))
      // 存储层每个文件是 { version, record };兼容直接存 record 的旧形状。
      const record = parsed?.record ?? parsed
      if (record !== null && typeof record === 'object') records.push(record)
    } catch {
      broken += 1
    }
  }
  return { records, broken }
}

/**
 * 一条记录 → 禁止区间;不是 hidden 返回 null。
 *
 * 范围字段两代都认:`memories` 写 `sourceRange: {startSeq,endSeq}`;`hotbuffer`(L0)直接是
 * `startSeq` / `endSeq`。旧实现只读 `sourceRange`,导致每一条 hidden L0 都被退化成整会话禁止
 * (清库后那场会话里没忘的回合也永远不能再提炼)。只有真的两处都没有可用范围才整会话禁止。
 */
export function hiddenRangeOf(record) {
  if (record === null || typeof record !== 'object' || record.hidden !== true) return null
  const sessionId = typeof record.sessionId === 'string' ? record.sessionId.trim() : ''
  if (sessionId === '') return null
  // 顺序:memories 的 sourceRange → L0 的顶层 startSeq/endSeq。
  for (const range of [record.sourceRange, record]) {
    if (range === null || typeof range !== 'object') continue
    const rawStart = range.startSeq
    const rawEnd = range.endSeq
    if (rawStart === null || rawStart === undefined || rawEnd === null || rawEnd === undefined) continue
    const start = Number(rawStart)
    const end = Number(rawEnd)
    if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end >= start) {
      return { sessionId, startSeq: start, endSeq: end }
    }
  }
  // 没有可用区间:退化为整会话禁止(比漏掉安全,§16.14.2)。
  return { sessionId, startSeq: null, endSeq: null }
}

/** 关键字段严格校验(与 lib/hidden-ranges.js 的加载口径一致):整会话禁止或非负整数且不颠倒。 */
function parseStoredRange(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const sessionId = typeof value.sessionId === 'string' ? value.sessionId.trim() : ''
  if (sessionId === '') return null
  if (value.startSeq === null && value.endSeq === null) return { sessionId, startSeq: null, endSeq: null }
  const { startSeq: start, endSeq: end } = value
  if (typeof start !== 'number' || typeof end !== 'number') return null
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) return null
  return { sessionId, startSeq: start, endSeq: end }
}

const rangeKey = (range) => `${range.sessionId}\u0000${range.startSeq ?? '*'}\u0000${range.endSeq ?? '*'}`

/**
 * 读既有清单(目标文件):返回 `{ exists, ranges, invalid }`。空行忽略;BOM 容忍。
 * `invalid > 0` 由调用方决定拒绝覆盖(导出不替用户丢保护)。
 */
function readExistingRanges(target, { readFile = readFileSync } = {}) {
  if (!existsSync(target)) return { exists: false, ranges: [], invalid: 0 }
  const text = String(readFile(target, 'utf8')).replace(/^\uFEFF/, '')
  const ranges = []
  let invalid = 0
  for (const rawLine of text.split(/\r?\n/)) {
    const raw = rawLine.trim()
    if (raw === '') continue
    let value
    try {
      value = JSON.parse(raw)
    } catch {
      invalid += 1
      continue
    }
    const range = parseStoredRange(value)
    if (range === null) {
      invalid += 1
      continue
    }
    ranges.push(range)
  }
  return { exists: true, ranges, invalid }
}

/** 合并 + 精确去重 + 稳定排序(sessionId → 整会话在前 → startSeq → endSeq)。 */
function mergeRanges(lists) {
  const byKey = new Map()
  for (const range of lists.flat()) {
    const key = rangeKey(range)
    if (!byKey.has(key)) byKey.set(key, range)
  }
  return [...byKey.values()].sort((a, b) => {
    if (a.sessionId !== b.sessionId) return a.sessionId < b.sessionId ? -1 : 1
    const as = a.startSeq ?? -1
    const bs = b.startSeq ?? -1
    if (as !== bs) return as - bs
    const ae = a.endSeq ?? -1
    const be = b.endSeq ?? -1
    return ae - be
  })
}

const tempPathFor = (target) => `${target}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

/**
 * 原子写:写同目录临时文件 → 读回逐行校验(格式/条数) → rename 替换。
 * 校验不过/中途失败:删临时文件、正式文件保持原样。
 */
function atomicWriteRanges(target, ranges) {
  const content = formatRanges(ranges)
  const tmp = tempPathFor(target)
  try {
    writeFileSync(tmp, content, 'utf8')
    const verify = readExistingRanges(tmp)
    if (verify.invalid !== 0) throw new Error(`临时清单校验失败:有 ${verify.invalid} 行不合法,拒绝替换正式文件`)
    if (verify.ranges.length !== ranges.length) {
      throw new Error(`临时清单校验失败:期望 ${ranges.length} 条,读回 ${verify.ranges.length} 条,拒绝替换正式文件`)
    }
    renameSync(tmp, target)
  } catch (error) {
    try {
      rmSync(tmp, { force: true })
    } catch {
      // 清理临时文件失败不掩盖原错误
    }
    throw error
  }
}

/** 旧文件原子备份为 `.bak`(逐字节,经临时文件 + rename)。 */
function backupExisting(target) {
  const raw = readFileSync(target)
  const bak = `${target}.bak`
  const tmp = tempPathFor(bak)
  try {
    writeFileSync(tmp, raw)
    renameSync(tmp, bak)
  } catch (error) {
    try {
      rmSync(tmp, { force: true })
    } catch {
      // 同上
    }
    throw error
  }
}

/** 收集 + 去重;返回 { ranges, hiddenRecords, skipped, brokenFiles }。 */
export function collectHiddenRanges(home, deps = {}) {
  const domainDir = join(home, 'storages', 'neural_mind')
  const seen = new Set()
  const ranges = []
  let hiddenRecords = 0
  let skipped = 0
  let brokenFiles = 0
  for (const table of HIDDEN_TABLES) {
    const { records, broken } = readRecordsFromDir(join(domainDir, table), deps)
    brokenFiles += broken
    for (const record of records) {
      if (record?.hidden !== true) continue
      hiddenRecords += 1
      const range = hiddenRangeOf(record)
      if (range === null) {
        skipped += 1
        continue
      }
      const key = `${range.sessionId}|${range.startSeq}|${range.endSeq}`
      if (seen.has(key)) continue
      seen.add(key)
      ranges.push(range)
    }
  }
  return { ranges, hiddenRecords, skipped, brokenFiles, domainDir }
}

function formatRanges(ranges) {
  return ranges.map((range) => JSON.stringify({
    sessionId: range.sessionId,
    startSeq: range.startSeq,
    endSeq: range.endSeq,
  })).join('\n') + (ranges.length > 0 ? '\n' : '')
}

/** 执行导出;返回结果供测试/调用方判断,不 process.exit。 */
export function runExport({ home = defaultHome(), targetHome = home, out = '', dryRun = false, deps = {} } = {}) {
  const target = out !== '' ? resolve(out) : join(targetHome, 'neural-mind-hidden.jsonl')
  const result = collectHiddenRanges(home, deps)
  const summary = { ...result, out: target, written: 0, merged: result.ranges.length, carried: 0, backedUp: false, unchanged: false, dryRun }
  if (result.hiddenRecords > 0 && result.ranges.length === 0) {
    throw new Error(`有 ${result.hiddenRecords} 条 hidden 记录,却导出 0 条区间:拒绝继续(§16.14 第 2 步必须停在这里排查)`)
  }
  // 读既有清单(供合并):旧清单损坏时拒绝继续——覆盖它会丢掉之前遗忘过的保护。
  const existing = readExistingRanges(target)
  if (existing.invalid > 0) {
    throw new Error(`既有禁止区间清单有 ${existing.invalid} 行无法解析,拒绝覆盖:请先检查 ${target}(或从 ${target}.bak 恢复)`)
  }
  const merged = mergeRanges([existing.ranges, result.ranges])
  summary.merged = merged.length
  summary.carried = existing.ranges.length
  if (dryRun) return summary
  if (existing.exists) {
    // 先原子备份旧文件(无论后面是否重写,都留一份改动前快照)。
    backupExisting(target)
    summary.backedUp = true
    const before = formatRanges(mergeRanges([existing.ranges]))
    const after = formatRanges(merged)
    if (before === after) {
      // 没有新增区间:保留原文件不重写(不因为当前库 0 条就写空覆盖旧保护)。
      summary.unchanged = true
      return summary
    }
    atomicWriteRanges(target, merged)
    summary.written = merged.length
    return summary
  }
  // 目标文件原本不存在:写合并结果(没有区间时写空文件,方便启动侧区分"文件存在但 0 条"与"文件不存在")。
  atomicWriteRanges(target, merged)
  summary.written = merged.length
  return summary
}

function main() {
  let options
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(`[export-hidden-ranges] ${error.message}\n`)
    return 1
  }
  if (options.help) {
    process.stdout.write('用法: node tools/export-hidden-ranges.mjs [--home DSH_HOME|数据目录] [--data-home 目标主目录] [--out 文件] [--dry-run]\n')
    return 0
  }
  const home = options.home !== '' ? resolve(options.home) : defaultHome()
  const explicitDataHome = typeof options.dataHome === 'string' ? options.dataHome.trim() : ''
  const targetHome = explicitDataHome !== ''
    ? resolveDataHome(explicitDataHome, process.env).path
    : options.home !== '' ? home : resolveDataHome('', process.env).path
  try {
    if (!existsSync(join(home, 'storages', 'neural_mind'))) {
      throw new Error(`找不到 ${join(home, 'storages', 'neural_mind')};确认 DSH_HOME 或先跑过插件`)
    }
    const result = runExport({ home, targetHome, out: options.out, dryRun: options.dryRun })
    const lines = [
      `域目录: ${result.domainDir}`,
      `hidden 记录: ${result.hiddenRecords} 条;本次区间: ${result.ranges.length} 条;合并后共 ${result.merged} 条(沿用旧清单 ${result.carried});跳过(无 sessionId): ${result.skipped};坏文件: ${result.brokenFiles}`,
      result.dryRun
        ? '(dry-run,未写文件)'
        : result.unchanged
          ? `无新增区间,保留原文件: ${result.out}(旧文件已备份为 .bak)`
          : `已写入: ${result.out}(${result.written} 条)${result.backedUp ? ';旧文件已备份为 .bak' : ''}`,
    ]
    process.stdout.write(`${lines.join('\n')}\n`)
    return 0
  } catch (error) {
    process.stderr.write(`[export-hidden-ranges] ${error.message}\n`)
    return 1
  }
}

const invokedDirectly = process.argv[1] !== undefined
  && resolve(process.argv[1]).toLowerCase() === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).toLowerCase()

if (invokedDirectly) process.exitCode = main()
