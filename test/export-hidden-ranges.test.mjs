import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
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
      // 真实 hotEntry 形状:范围直接是顶层 startSeq/endSeq,没有 sourceRange。
      'h1.json': stored({ id: 'h1', hidden: true, sessionId: 's2', startSeq: 4, endSeq: 8 }),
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

test('导出:hot hidden 只导该回合区间,不退化成整会话禁止(真实 L0 字段 startSeq/endSeq)', () => {
  // 破坏点:把 hiddenRangeOf 的候选改回只读 record.sourceRange → s2 变成 {startSeq:null,endSeq:null},红。
  const home = makeHome({
    hotbuffer: {
      'h1.json': stored({ id: 'h1', hidden: true, sessionId: 's2', startSeq: 4, endSeq: 8, turn: 2, digested: true }),
    },
  })
  const result = collectHiddenRanges(home)
  assert.deepEqual(result.ranges, [{ sessionId: 's2', startSeq: 4, endSeq: 8 }])
  assert.equal(result.ranges.some((r) => r.startSeq === null), false, '有可用范围就不能整会话禁止')
})

test('导出:memories 的 sourceRange 优先;两处都没有范围才整会话禁止', () => {
  const home = makeHome({
    memories: {
      'm1.json': stored({ id: 'm1', hidden: true, sessionId: 's1', sourceRange: { startSeq: 2, endSeq: 5 } }),
      'm2.json': stored({ id: 'm2', hidden: true, sessionId: 's2' }),
    },
  })
  const result = collectHiddenRanges(home)
  assert.deepEqual(result.ranges, [
    { sessionId: 's1', startSeq: 2, endSeq: 5 },
    { sessionId: 's2', startSeq: null, endSeq: null },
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
  const targetHome = join(home, 'independent-plugin-home')
  mkdirSync(targetHome, { recursive: true })
  const result = runExport({ home, targetHome })
  assert.equal(result.out, join(targetHome, 'neural-mind-hidden.jsonl'), '独立数据主目录时目标在插件目录，不写回旧 DSH_HOME')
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

const rangeOf = (line) => JSON.parse(line)
const linesOf = (file) => readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '')

test('导出合并:旧清单有 A、当前库 0 条 → A 不丢,原文件保留并备份为 .bak', () => {
  // 破坏点:恢复旧的 `if (result.ranges.length === 0) writeFileSync(target, '')` → A 被清空,红。
  const home = makeHome({
    memories: { 'm1.json': stored({ id: 'm1', sessionId: 's1', sourceRange: { startSeq: 1, endSeq: 2 } }) },
  })
  const target = join(home, 'neural-mind-hidden.jsonl')
  const A = { sessionId: 's-old', startSeq: 10, endSeq: 20 }
  writeFileSync(target, `${JSON.stringify(A)}\n`, 'utf8')

  const result = runExport({ home, out: target })

  assert.equal(result.ranges.length, 0, '当前库没有 hidden')
  assert.equal(result.carried, 1, '沿用旧清单 1 条')
  assert.equal(result.merged, 1)
  assert.equal(result.written, 0, '无新增不重写')
  assert.equal(result.unchanged, true)
  assert.equal(result.backedUp, true, '旧文件已备份')
  assert.deepEqual(linesOf(target).map(rangeOf), [A], '原保护区间仍在')
  assert.deepEqual(linesOf(`${target}.bak`).map(rangeOf), [A], '备份保留改动前内容')
})

test('导出合并:旧清单有 A、当前库有 B → 去重排序合并为 A+B;.bak 只含旧清单', () => {
  // 破坏点:不读旧 target(只写当前库)→ 合并结果只剩 B,红。
  const home = makeHome({
    memories: {
      'm1.json': stored({ id: 'm1', hidden: true, sessionId: 's-z', sourceRange: { startSeq: 7, endSeq: 9 } }),
    },
  })
  const target = join(home, 'neural-mind-hidden.jsonl')
  const A = { sessionId: 's-a', startSeq: 1, endSeq: 3 }
  const B = { sessionId: 's-z', startSeq: 7, endSeq: 9 }
  writeFileSync(target, `${JSON.stringify(A)}\n`, 'utf8')

  const result = runExport({ home, out: target })

  assert.equal(result.merged, 2, 'A 保留 + B 新增')
  assert.equal(result.carried, 1, '沿用旧清单 1 条')
  assert.equal(result.written, 2)
  assert.deepEqual(linesOf(target).map(rangeOf), [A, B], '合并后按 sessionId 稳定排序')
  assert.deepEqual(linesOf(`${target}.bak`).map(rangeOf), [A], '.bak 是改动前的旧文件(只含 A)')

  // 再跑一次:无新增 → 不重写、不产生临时文件
  const again = runExport({ home, out: target })
  assert.equal(again.unchanged, true)
  assert.equal(again.written, 0)
  assert.deepEqual(readdirSync(home).filter((n) => n.includes('.tmp-')), [], '原子写不残留临时文件')
})

test('导出合并:旧清单有无法解析的行 → 拒绝覆盖(原文件不变、不写 .bak)', () => {
  // 破坏点:坏行直接跳过/忽略 → 旧保护被覆盖或丢行,红。
  const home = makeHome({
    memories: { 'm1.json': stored({ id: 'm1', hidden: true, sessionId: 's-b', sourceRange: { startSeq: 4, endSeq: 8 } }) },
  })
  const target = join(home, 'neural-mind-hidden.jsonl')
  const A = { sessionId: 's-a', startSeq: 1, endSeq: 3 }
  const raw = `${JSON.stringify(A)}\n{not json}\n`
  writeFileSync(target, raw, 'utf8')

  assert.throws(() => runExport({ home, out: target }), /拒绝覆盖/)
  assert.equal(readFileSync(target, 'utf8'), raw, '拒绝时正式文件一个字节都不动')
  assert.equal(existsSync(`${target}.bak`), false)
  assert.deepEqual(readdirSync(home).filter((n) => n.includes('.tmp-')), [])
})

test('导出写入:目标原本不存在且无区间 → 写空文件(区分文件存在);首次有区间 → 写 JSONL 且无 .bak', () => {
  const homeEmpty = makeHome({
    memories: { 'm1.json': stored({ id: 'm1', sessionId: 's1', sourceRange: { startSeq: 1, endSeq: 2 } }) },
  })
  const r1 = runExport({ home: homeEmpty })
  assert.equal(r1.written, 0)
  assert.equal(readFileSync(r1.out, 'utf8'), '')
  assert.equal(existsSync(`${r1.out}.bak`), false, '原本没有旧文件就没有可备份的')

  const home = makeHome({
    memories: { 'm1.json': stored({ id: 'm1', hidden: true, sessionId: 's1', sourceRange: { startSeq: 1, endSeq: 3 } }) },
  })
  const r2 = runExport({ home })
  assert.equal(r2.written, 1)
  assert.equal(r2.backedUp, false)
  assert.deepEqual(linesOf(r2.out).map(rangeOf), [{ sessionId: 's1', startSeq: 1, endSeq: 3 }])
  assert.deepEqual(readdirSync(home).filter((n) => n.includes('.tmp-')), [], '临时文件已被 rename 消耗')
})
