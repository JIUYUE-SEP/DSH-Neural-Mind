import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { collectHiddenRanges, runExport } from '../tools/export-hidden-ranges.mjs'

/** 造一个最小 DSH_HOME:storages/neural_mind/{memories,hotbuffer}。 */
function makeHome(files) {
  const home = mkdtempSync(join(tmpdir(), 'nm-hidden-'))
  for (const [table, records] of Object.entries(files)) {
    const dir = join(home, 'storages', 'neural_mind', table)
    mkdirSync(dir, { recursive: true })
    for (const [name, value] of Object.entries(records)) {
      writeFileSync(join(dir, name), typeof value === 'string' ? value : JSON.stringify(value), 'utf8')
    }
  }
  return home
}

const stored = (record) => ({ version: 4, record })

test('导出:只收 hidden,区间去重;坏文件跳过但其余照常', () => {
  const home = makeHome({
    memories: {
      'm1.json': stored({ id: 'm1', hidden: true, sessionId: 's1', sourceRange: { startSeq: 1, endSeq: 3 } }),
      'm2.json': stored({ id: 'm2', hidden: true, sessionId: 's1', sourceRange: { startSeq: 1, endSeq: 3 } }),
      'm3.json': stored({ id: 'm3', sessionId: 's1', sourceRange: { startSeq: 9, endSeq: 9 } }),
      'broken.json': '{not json',
    },
    hotbuffer: {
      'h1.json': stored({ id: 'h1', hidden: true, sessionId: 's2', sourceRange: { startSeq: 4, endSeq: 8 } }),
    },
  })
  const result = collectHiddenRanges(home)
  assert.equal(result.hiddenRecords, 3, '两条记忆 + 一条热缓冲')
  assert.equal(result.ranges.length, 2, '同区间去重')
  assert.equal(result.brokenFiles, 1, '坏文件计数')
  assert.deepEqual(result.ranges, [
    { sessionId: 's1', startSeq: 1, endSeq: 3 },
    { sessionId: 's2', startSeq: 4, endSeq: 8 },
  ])
})

test('导出:没有 sourceRange → 整会话禁止(区间写 null),不冒充精确区间', () => {
  const home = makeHome({
    memories: {
      'm1.json': stored({ id: 'm1', hidden: true, sessionId: 's9' }),
    },
  })
  const result = collectHiddenRanges(home)
  assert.deepEqual(result.ranges, [{ sessionId: 's9', startSeq: null, endSeq: null }])
  assert.equal(result.skipped, 0, '能定位会话就不算丢弃')
})

test('导出:有 hidden 但全部无法定位会话 → 拒绝继续(exits 前抛错)', () => {
  const home = makeHome({
    memories: { 'm1.json': stored({ id: 'm1', hidden: true }) },
  })
  assert.throws(() => runExport({ home }), /导出 0 条区间/)
})

test('导出:没有 hidden → 写空文件,不生成 .bak', () => {
  const home = makeHome({
    memories: { 'm1.json': stored({ id: 'm1', sessionId: 's1', sourceRange: { startSeq: 1, endSeq: 2 } }) },
  })
  const result = runExport({ home })
  assert.equal(result.written, 0)
  assert.ok(existsSync(result.out))
  assert.equal(readFileSync(result.out, 'utf8'), '')
})

test('导出:正常写入 JSONL,重复运行先把旧文件备份为 .bak', () => {
  const home = makeHome({
    memories: {
      'm1.json': stored({ id: 'm1', hidden: true, sessionId: 's1', sourceRange: { startSeq: 1, endSeq: 3 } }),
    },
  })
  const first = runExport({ home })
  assert.equal(first.written, 1)
  const lines = readFileSync(first.out, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.deepEqual(lines, [{ sessionId: 's1', startSeq: 1, endSeq: 3 }])
  runExport({ home })
  assert.ok(existsSync(`${first.out}.bak`), '第二次运行前备份旧文件')
})

test('导出:dry-run 只统计不写文件', () => {
  const home = makeHome({
    memories: {
      'm1.json': stored({ id: 'm1', hidden: true, sessionId: 's1', sourceRange: { startSeq: 1, endSeq: 3 } }),
    },
  })
  const result = runExport({ home, dryRun: true })
  assert.equal(result.ranges.length, 1)
  assert.equal(existsSync(result.out), false, 'dry-run 不落盘')
})
