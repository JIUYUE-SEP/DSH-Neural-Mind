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
 * 退出码:0 成功;1 失败(有 hidden 却导出 0 行、目录不存在等)。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/** 域内目录 → 记录形状(两者都可能有 hidden 标记)。 */
const HIDDEN_TABLES = ['memories', 'hotbuffer']

function defaultHome(env = process.env) {
  const configured = typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  return configured !== '' ? configured : join(homedir(), '.dsh')
}

function parseArgs(argv) {
  const options = { home: '', out: '', dryRun: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--home') options.home = argv[++i] ?? ''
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

/** 一条记录 → 禁止区间;不是 hidden 返回 null。 */
export function hiddenRangeOf(record) {
  if (record === null || typeof record !== 'object' || record.hidden !== true) return null
  const sessionId = typeof record.sessionId === 'string' ? record.sessionId.trim() : ''
  if (sessionId === '') return null
  const range = record.sourceRange
  const start = Number(range?.startSeq)
  const end = Number(range?.endSeq)
  if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end >= start) {
    return { sessionId, startSeq: start, endSeq: end }
  }
  // 没有可用区间:退化为整会话禁止(比漏掉安全,§16.14.2)。
  return { sessionId, startSeq: null, endSeq: null }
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
  })).join('\n')
}

/** 执行导出;返回结果供测试/调用方判断,不 process.exit。 */
export function runExport({ home = defaultHome(), out = '', dryRun = false, deps = {} } = {}) {
  const target = out !== '' ? resolve(out) : join(home, 'neural-mind-hidden.jsonl')
  const result = collectHiddenRanges(home, deps)
  const summary = { ...result, out: target, written: 0, dryRun }
  if (dryRun) return summary
  if (result.hiddenRecords > 0 && result.ranges.length === 0) {
    throw new Error(`有 ${result.hiddenRecords} 条 hidden 记录,却导出 0 条区间:拒绝继续(§16.14 第 2 步必须停在这里排查)`)
  }
  if (result.ranges.length === 0) {
    // 没有 hidden:写一个空文件,方便启动侧"文件存在但 0 条"与"文件不存在"区分。
    writeFileSync(target, '', 'utf8')
    return summary
  }
  if (existsSync(target)) copyFileSync(target, `${target}.bak`)
  writeFileSync(target, `${formatRanges(result.ranges)}\n`, 'utf8')
  summary.written = result.ranges.length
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
    process.stdout.write('用法: node tools/export-hidden-ranges.mjs [--home DSH_HOME] [--out 文件] [--dry-run]\n')
    return 0
  }
  const home = options.home !== '' ? resolve(options.home) : defaultHome()
  try {
    if (!existsSync(join(home, 'storages', 'neural_mind'))) {
      throw new Error(`找不到 ${join(home, 'storages', 'neural_mind')};确认 DSH_HOME 或先跑过插件`)
    }
    const result = runExport({ home, out: options.out, dryRun: options.dryRun })
    const lines = [
      `域目录: ${result.domainDir}`,
      `hidden 记录: ${result.hiddenRecords} 条;区间: ${result.ranges.length} 条;跳过(无 sessionId): ${result.skipped};坏文件: ${result.brokenFiles}`,
      result.dryRun ? '(dry-run,未写文件)' : `已写入: ${result.out}${result.written > 0 && existsSync(`${result.out}.bak`) ? '(旧文件已备份为 .bak)' : ''}`,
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
