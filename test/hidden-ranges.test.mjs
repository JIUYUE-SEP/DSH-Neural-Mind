/**
 * 禁止区间(§16.14.2 / lib/hidden-ranges.js)测试。
 *
 * 两条线:
 *  ① 单元:加载与校验(文件不存在 / 单行坏只跳过 / 整份坏 / 超上限 / 去重 / 整会话禁止 /
 *     相交判定的 fail-closed 方向);
 *  ② 接线:fail-closed 时提炼真的停(不调模型、进健康告警)、相交回合被跳过且不进 prompt。
 *     用 pipeline-extract 的 bootPlugin 方式跑真实装配(启动时先加载禁止区间、再 flushAll)。
 *
 * 每个用例的「破坏点」= 把哪一行改坏它就会红。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  HIDDEN_RANGES_FILE,
  HIDDEN_RANGES_MAX,
  hiddenRangesPath,
  loadHiddenRanges,
} from '../lib/hidden-ranges.js'
import { fakeLlm, waitFor } from './helpers.mjs'
import { bootPlugin } from './pipeline-helpers.mjs'

/** 审计替身:只记 writes,便于断言 kind/detail(不落盘)。 */
function auditSpy() {
  const writes = []
  return {
    writes,
    write: async (kind, detail, sessionId) => {
      const row = { kind, detail, sessionId }
      writes.push(row)
      return row
    },
  }
}

const kindsOf = (spy) => spy.writes.map((row) => row.kind)
const rowsOf = (spy, kind) => spy.writes.filter((row) => row.kind === kind)

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-hidden-ranges-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function rangeLine(sessionId, startSeq, endSeq) {
  return JSON.stringify({ sessionId, startSeq, endSeq })
}

/** 一条 outbox 引用 + 对应 L0 副本(启动对账要求“有引用就有 L0”,否则会被提前标 skipped)。 */
function seedTurn({ id, sessionId, turn, startSeq, endSeq, content, createdAt }) {
  return {
    outbox: {
      id: `ob_${id}`, sessionId, workspaceId: '/proj/x', turn, startSeq, endSeq,
      status: 'pending', retries: 0, createdAt,
    },
    hot: {
      id: `hb_${id}`, sessionId, workspaceId: '/proj/x', turn, startSeq, endSeq,
      content, digested: false, createdAt,
    },
  }
}

/** 在临时 DSH_HOME 里跑一次插件 boot;始终恢复 env / 全局写入 / 卸载。 */
async function withBootHome(fileContent, fn) {
  return await withTempDir(async (dir) => {
    await writeFile(join(dir, HIDDEN_RANGES_FILE), fileContent, 'utf8')
    const previousHome = process.env.DSH_HOME
    const previousPluginHome = process.env.NEURAL_MIND_HOME
    process.env.DSH_HOME = dir
    // 测试夹具使用临时目录里的旧布局；不设置它就会按新默认去真实用户目录找隐藏范围文件。
    process.env.NEURAL_MIND_HOME = dir
    const savedStderrWrite = process.stderr.write
    const stderr = []
    process.stderr.write = (chunk) => {
      stderr.push(String(chunk))
      return true
    }
    try {
      return await fn({ dir, stderr })
    } finally {
      process.stderr.write = savedStderrWrite
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      if (previousPluginHome === undefined) delete process.env.NEURAL_MIND_HOME
      else process.env.NEURAL_MIND_HOME = previousPluginHome
    }
  })
}

// ── 单元:加载与校验 ───────────────────────────────────────────────────────────

test('禁止区间:文件不存在 = 0 条(不是错误),默认随独立数据目录,显式 legacy 保留旧位置', async () => {
  // 破坏点:把 loadHiddenRanges 的 `if (error?.code === 'ENOENT')` 分支删掉(或改成 blocked)→
  // blocked/count/审计三处断言全红。
  await withTempDir(async (dir) => {
    const file = join(dir, HIDDEN_RANGES_FILE)
    assert.equal(hiddenRangesPath({ DSH_HOME: dir }, dir), file, 'legacy 数据目录 = 旧 $DSH_HOME 根下(不在 storages)')
    assert.ok(hiddenRangesPath({ DSH_HOME: dir }).endsWith(join('.dsh-neural-mind', 'neural-mind-hidden.jsonl')), '默认改到独立数据目录，不落 DSH_HOME')
    const audit = auditSpy()
    const snapshot = await loadHiddenRanges(file, { audit })

    assert.equal(snapshot.blocked, false)
    assert.equal(snapshot.reason, '')
    assert.equal(snapshot.count, 0)
    assert.equal(snapshot.file, file)
    assert.equal(snapshot.intersects('any-session', 1, 2), false)
    assert.deepEqual(snapshot.stats(), {
      blocked: false, reason: '', file, count: 0, wholeSessions: 0, sessions: 0, suppressed: 0, suppressedSessions: 0,
    })
    const loaded = rowsOf(audit, 'hidden-ranges-loaded')
    assert.equal(loaded.length, 1)
    assert.ok(loaded[0].detail.includes('不存在'), '审计写明“文件不存在”')
    assert.equal(kindsOf(audit).filter((kind) => kind === 'hidden-ranges-blocked').length, 0)
  })
})

test('禁止区间:单行坏只跳过该行;重复行去重;缺序号按整会话禁止;相交判定含边界', async () => {
  // 破坏点:
  //  ① 删掉 `if (parsed.ok !== true) continue`(单行坏不让跑)→ 加载直接抛错,红;
  //  ② 删掉 `if (seen.has(key)) continue` → count 变成 4,红;
  //  ③ parseLine 删掉“缺 startSeq/endSeq → 整会话禁止”那两行 → 缺序号的记录被当作区间 0..0,红;
  //  ④ overlaps 删掉非整数查询的 fail-closed 分支 → undefined 查询判为不相交,红。
  await withTempDir(async (dir) => {
    const file = join(dir, HIDDEN_RANGES_FILE)
    await writeFile(file, [
      rangeLine('s-a', 10, 20),
      '这不是 JSON',
      rangeLine('s-b', 5, 5),
      rangeLine('s-a', 10, 20), // 重复:去重后只算一条
      JSON.stringify({ sessionId: 's-c' }), // 没有 startSeq/endSeq → 整会话禁止
      rangeLine('s-d', 9, 3), // 区间倒置 → 坏行
      '',
    ].join('\n'), 'utf8')
    const audit = auditSpy()
    const snapshot = await loadHiddenRanges(file, { audit })

    assert.equal(snapshot.blocked, false)
    assert.equal(snapshot.count, 3, 's-a / s-b / s-c 三条(重复与倒置不算)')
    assert.equal(snapshot.wholeSessions, 1)
    assert.equal(rowsOf(audit, 'hidden-range-invalid').length, 2, '两条坏行各一条审计')
    assert.equal(snapshot.file, file)

    // 区间相交(闭区间)
    assert.equal(snapshot.intersects('s-a', 20, 25), true, '端点相交')
    assert.equal(snapshot.intersects('s-a', 0, 10), true, '另一端端点相交')
    assert.equal(snapshot.intersects('s-a', 21, 30), false)
    assert.equal(snapshot.intersects('s-a', 0, 9), false)
    assert.equal(snapshot.intersects('s-b', 1, 5), true)
    assert.equal(snapshot.intersects('s-x', 1, 2), false)
    assert.equal(snapshot.intersects('', 1, 2), false, '空 sessionId 不当成命中')
    // 整会话禁止:任何区间都相交
    assert.equal(snapshot.intersects('s-c', 9999, 10000), true)
    // 查询侧拿不到序号(半截 outbox / 旧记录)→ 按可能相交处理(fail-closed)
    assert.equal(snapshot.intersects('s-a', undefined, undefined), true)
    assert.equal(snapshot.intersects('s-a', Number.NaN, 5), true)

    // 命中计数按会话汇总:首次审计一条,后续只累计
    const stats = snapshot.stats()
    assert.equal(stats.suppressed, 6, '上面 6 次命中(含两端点与两次 fail-closed 查询)')
    assert.equal(stats.suppressedSessions, 3, 's-a / s-b / s-c 三个会话')
    const suppressed = rowsOf(audit, 'hidden-range-suppressed')
    assert.equal(suppressed.length, 3, '每个会话首次命中一条;同一会话的后续命中只累计计数(不刷屏)')
    assert.deepEqual(suppressed.map((row) => row.sessionId).sort(), ['s-a', 's-b', 's-c'])
    assert.ok(suppressed.every((row) => row.detail.includes('首次记录')))
    const loaded = rowsOf(audit, 'hidden-ranges-loaded')
    assert.ok(loaded[0].detail.includes('整会话禁止 1 条'))
    assert.ok(loaded[0].detail.includes('跳过坏行 2 行'))
  })
})

test('禁止区间:整份不可解析 → blocked:true(fail-closed),不把“没解析出来”当成“没有禁令”', async () => {
  // 破坏点:删掉 `if (nonEmpty > 0 && ranges.length === 0)` 这段 → blocked 为 false,红。
  await withTempDir(async (dir) => {
    const file = join(dir, HIDDEN_RANGES_FILE)
    await writeFile(file, [
      '{"sessionId":',
      '[]',
      JSON.stringify({ sessionId: '' }),
    ].join('\n'), 'utf8')
    const audit = auditSpy()
    const snapshot = await loadHiddenRanges(file, { audit })

    assert.equal(snapshot.blocked, true)
    assert.ok(snapshot.reason.includes('整份不可解析'), `reason=${snapshot.reason}`)
    assert.equal(snapshot.count, 0)
    assert.equal(snapshot.stats().blocked, true)
    // blocked 时“是否相交”没有意义:调用方根本不该开始提炼(fail-closed)。
    assert.equal(snapshot.intersects('任何会话', 1, 2), false)
    assert.equal(rowsOf(audit, 'hidden-ranges-blocked').length, 1)
    assert.equal(rowsOf(audit, 'hidden-ranges-loaded').length, 0)
  })
})

test('禁止区间:有效条数超上限 → blocked:true;恰好 1000 条仍可用', async () => {
  // 破坏点:把 `ranges.length > HIDDEN_RANGES_MAX` 改成 `>=`(或删掉这段)→ 1000 条时 blocked 断言红。
  await withTempDir(async (dir) => {
    const build = (count) => Array.from({ length: count }, (_, i) => rangeLine(`s-${i}`, i, i)).join('\n')
    const atLimit = join(dir, 'at-limit.jsonl')
    await writeFile(atLimit, build(HIDDEN_RANGES_MAX), 'utf8')
    const okSnapshot = await loadHiddenRanges(atLimit)
    assert.equal(okSnapshot.blocked, false, '恰好上限内仍照常保护')
    assert.equal(okSnapshot.count, HIDDEN_RANGES_MAX)

    const overLimit = join(dir, 'over-limit.jsonl')
    await writeFile(overLimit, build(HIDDEN_RANGES_MAX + 1), 'utf8')
    const audit = auditSpy()
    const blocked = await loadHiddenRanges(overLimit, { audit })
    assert.equal(blocked.blocked, true)
    assert.ok(blocked.reason.includes(`超过上限 ${HIDDEN_RANGES_MAX}`), `reason=${blocked.reason}`)
    assert.equal(blocked.count, 0)
    assert.equal(rowsOf(audit, 'hidden-ranges-blocked').length, 1)
  })
})

// ── 接线:fail-closed 停提炼 ──────────────────────────────────────────────────

test('禁止区间 fail-closed:整份坏 → 提炼停摆(0 次模型调用)、进健康告警、outbox 不假完成', async () => {
  // 破坏点:
  //  ① 删掉 lib/index.js 里 `if (hiddenRanges.blocked === true)` 的健康告警 → stderr 断言红;
  //  ② 删掉 lib/extract.js flushSession 的 `if (hiddenRanges?.blocked === true)` 分支 →
  //     模型被调用(不会写 extract-blocked-hidden-ranges),红;
  //  ③ 在该分支里把 outbox 标 done/skipped → “不假完成”断言红。
  const createdAt = new Date().toISOString()
  const seed = seedTurn({
    id: 'blocked', sessionId: 's-blocked', turn: 1, startSeq: 1, endSeq: 2,
    content: '用户明确忘掉的对话', createdAt,
  })
  const llm = fakeLlm(JSON.stringify({ events: [] }))
  let fake
  await withBootHome('这不是 JSON\n', async ({ stderr }) => {
    try {
      fake = bootPlugin({
        services: {
          llm,
          timer: {},
          agentDefaultModel: { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) },
        },
        config: { extractBatchTurns: 1 },
        outboxSeed: [[seed.outbox.id, seed.outbox]],
        hotSeed: [[seed.hot.id, seed.hot]],
      })
      assert.ok(
        await waitFor(() => [...(fake.tables.audit?.entries?.() ?? [])]
          .some(([, row]) => row.kind === 'extract-blocked-hidden-ranges'), { timeoutMs: 5000 }),
        '提炼侧记 extract-blocked-hidden-ranges',
      )
      assert.ok(
        await waitFor(() => stderr.some((line) => line.includes('禁止区间保护不可用'))),
        '健康告警进 stderr(桌面版看不到 logger.info)',
      )
      assert.equal(llm.calls.length, 0, 'fail-closed 时一次模型都不调')
      assert.equal(fake.tables.outbox.get(seed.outbox.id).status, 'pending', '提炼停了,outbox 不能假装完成')
      assert.equal(fake.tables.memories?.size ?? 0, 0, '不产生任何记忆')
    } finally {
      await fake?.dispose()
    }
  })
})

// ── 接线:相交回合不进 prompt ─────────────────────────────────────────────────

test('禁止区间:相交回合标 skipped 且不进提炼 prompt;区间外回合照常提炼', async () => {
  // 破坏点:删掉 lib/extract.js 的 `hiddenRanges?.intersects?.(...)` 判定 →
  // 被遗忘的回合正文出现在 prompt、outbox 不被标 skipped,红。
  const createdAt = new Date().toISOString()
  const inside = seedTurn({
    id: 'inside', sessionId: 's-mix', turn: 1, startSeq: 1, endSeq: 2,
    content: '要忘记的内容-甲', createdAt,
  })
  const outside = seedTurn({
    id: 'outside', sessionId: 's-mix', turn: 2, startSeq: 10, endSeq: 12,
    content: '保留的回合内容-乙', createdAt,
  })
  const llm = fakeLlm(JSON.stringify({ events: [] }))
  let fake
  await withBootHome(`${rangeLine('s-mix', 1, 4)}\n`, async () => {
    try {
      fake = bootPlugin({
        services: {
          llm,
          timer: {},
          agentDefaultModel: { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) },
        },
        config: { extractBatchTurns: 2 },
        outboxSeed: [[inside.outbox.id, inside.outbox], [outside.outbox.id, outside.outbox]],
        hotSeed: [[inside.hot.id, inside.hot], [outside.hot.id, outside.hot]],
      })
      assert.ok(await waitFor(() => llm.calls.length > 0, { timeoutMs: 5000 }), '区间外回合照常进提炼')
      assert.equal(llm.calls.length, 1)
      const prompt = JSON.stringify(llm.calls[0])
      assert.ok(prompt.includes('保留的回合内容-乙'), '区间外回合进 prompt')
      assert.ok(!prompt.includes('要忘记的内容-甲'), '相交回合不进 prompt')

      assert.ok(
        await waitFor(() => fake.tables.outbox.get(inside.outbox.id)?.status === 'skipped'),
        '相交回合标 skipped(不再每次 flush 重试)',
      )
      assert.equal(fake.tables.outbox.get(outside.outbox.id), undefined, '区间外回合提炼完即删除')
      const suppressed = [...fake.tables.audit.entries()].filter(([, row]) => row.kind === 'hidden-range-suppressed')
      assert.equal(suppressed.length, 1, '按会话汇总一次审计')
    } finally {
      await fake?.dispose()
    }
  })
})
