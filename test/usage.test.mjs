/**
 * §14 使用观测核心(0.6.7,S12a):计数 / 明细分层 / 落盘 read-merge-write /
 * 保留期裁剪 / 快照 / R9 只读统计 / 不可用降级。全部用注入时钟,不 sleep。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { memoryTable } from './helpers.mjs'
import {
  createUsage, localDay, isLowTrust, summarizeQuality,
  USAGE_RECENT_DAYS, USAGE_RECENT_MAX, USAGE_RECENT_NO_HITS_DAILY_MAX,
} from '../lib/usage.js'

const DAY = 86_400_000
const NOW = Date.parse('2026-11-10T12:00:00.000Z')
const iso = (ms) => new Date(ms).toISOString()
const today = () => localDay(NOW)

function makeStore({ persisted = true, days, recent, memories, hotbuffer, outbox, audit } = {}) {
  return {
    usage: { days: days ?? memoryTable(), recent: recent ?? memoryTable() },
    usagePersisted: persisted,
    memories: memories ?? memoryTable(),
    hotbuffer: hotbuffer ?? memoryTable(),
    outbox: outbox ?? memoryTable(),
    audit: audit ?? memoryTable(),
  }
}

function makeUsage(store, { cfg = {}, auditLog = [], now = () => NOW } = {}) {
  const audit = { write: async (kind, detail) => auditLog.push([kind, detail]) }
  return { usage: createUsage({ store, cfg, audit, now, logger: { info: () => {} } }), auditLog }
}

function injectRow(overrides = {}) {
  return {
    ts: iso(NOW), mode: 'inject', records: 3, chars: 420, sessionId: 'sess-1', workspaceLabel: 'proj',
    ...overrides,
  }
}

test('使用观测:明细里的 sessionId 只留末 8 位(§14 隐私口径)', async () => {
  const store = makeStore()
  const { usage } = makeUsage(store)
  await usage.start({ scheduleTrim: false })
  usage.recordInjection(injectRow({ sessionId: 'sess-abcdef123456' }))
  await usage.flush()
  const snap = usage.snapshot()
  assert.equal(snap.recent[0].sessionId, 'ef123456', '落盘与内存都只留末 8 位')
  const rows = [...store.usage.recent.entries()]
  assert.equal(rows.length, 1, '明细已落盘')
  assert.equal(rows[0][1].sessionId, 'ef123456', '落盘形状同样是短 id')
  await usage.dispose()
})

test('使用观测:注入成功累加计数、写明细并带质量聚合', async () => {
  const store = makeStore()
  const { usage } = makeUsage(store)
  await usage.start({ scheduleTrim: false })
  const items = [
    { id: 'm_1', r: 0.72, s: 0.41, c: 0.8, e: 1.3, src: 'user', k: 'event', v: true },
    { id: 'm_2', r: 0.3, s: 0.2, c: 0.4, e: -0.5, src: 'assistant', k: 'pending' },
    { id: 'm_3', r: 0.55, s: 0.3, c: 0.7, e: 0.2, src: 'code', k: 'event', v: false },
  ]
  usage.recordInjection(injectRow({ hitIds: ['m_1', 'm_2', 'm_3'], items, quality: summarizeQuality(items) }))
  const snap = usage.snapshot()
  const counters = snap.totals.counters
  assert.equal(counters['inject.inject'], 1)
  assert.equal(counters['inject.records'], 3)
  assert.equal(counters['inject.chars'], 420)
  assert.equal(counters['inject.relevanceCount'], 3)
  assert.equal(counters['inject.confCount'], 3)
  assert.equal(counters['inject.lowTrust'], 1, 'assistant 来源 / c<0.5 / e<0 任一条即低可信')
  assert.equal(counters['inject.unverified'], 1, 'v=false 计一次未核验')
  assert.equal(snap.totals.quality.rAvg, 0.52)
  assert.equal(snap.totals.quality.cAvg, 0.63)
  assert.equal(snap.recent.length, 1)
  assert.equal(snap.recent[0].quality.n, 3)
  assert.equal(snap.recent[0].items.length, 3)
  assert.equal(snap.recent[0].hitIds.length, 3)
  await usage.dispose()
})

test('使用观测:环境类跳过只进日汇总不写明细,no-hits 走每日采样上限', async () => {
  const store = makeStore()
  const { usage } = makeUsage(store)
  await usage.start({ scheduleTrim: false })
  for (const reason of ['workspace-disabled', 'workspace-disabled', 'auto-recall-off', 'subagent']) {
    usage.recordInjection(injectRow({ mode: 'skip', reason, records: 0, chars: 0 }))
  }
  assert.equal(usage.snapshot().recent.length, 0, '环境类跳过不产生明细')
  for (let i = 0; i < USAGE_RECENT_NO_HITS_DAILY_MAX + 5; i += 1) {
    usage.recordInjection(injectRow({ mode: 'skip', reason: 'no-hits', records: 0, chars: 0 }))
  }
  const snap = usage.snapshot()
  assert.equal(snap.totals.counters['skip.workspace-disabled'], 2)
  assert.equal(snap.totals.counters['skip.auto-recall-off'], 1)
  assert.equal(snap.totals.counters['skip.subagent'], 1)
  assert.equal(snap.totals.counters['skip.no-hits'], USAGE_RECENT_NO_HITS_DAILY_MAX + 5, '日汇总记全量')
  assert.equal(snap.recent.length, USAGE_RECENT_NO_HITS_DAILY_MAX, '明细只留采样上限')
  await usage.dispose()
})

test('使用观测:落盘 read-merge-write(不重复累加)且明细写入独立域', async () => {
  const days = memoryTable()
  // 上一次运行已经写过今天:5 次 no-hits
  await days.put(`u_${today()}`, { id: `u_${today()}`, date: today(), counters: { 'skip.no-hits': 5 }, updatedAt: iso(NOW - 1000) })
  const store = makeStore({ days })
  const { usage } = makeUsage(store)
  await usage.start({ scheduleTrim: false })
  assert.equal(usage.snapshot().totals.counters['skip.no-hits'], 5, '启动时读回已有计数')
  usage.recordInjection(injectRow({ mode: 'skip', reason: 'no-hits', records: 0, chars: 0 }))
  await usage.flush()
  const stored = await days.get(`u_${today()}`)
  assert.equal(stored.counters['skip.no-hits'], 6, 'read-merge-write: 5 + 1,不重复累加')
  assert.equal(store.usage.recent.size, 1, 'no-hits 明细写入 recent 表')
  await usage.flush()
  assert.equal((await days.get(`u_${today()}`)).counters['skip.no-hits'], 6, '无新事件时重复 flush 不改变计数')
  await usage.dispose()
})

test('使用观测:保留期裁剪(日汇总按配置天数、明细按 7 天),删除后写 usage-pruned', async () => {
  const days = memoryTable()
  const recent = memoryTable()
  const oldDay = localDay(NOW - 40 * DAY)
  await days.put(`u_${oldDay}`, { id: `u_${oldDay}`, date: oldDay, counters: { 'inject.inject': 2 }, updatedAt: iso(NOW - 40 * DAY) })
  await recent.put('r_old', { id: 'r_old', ts: iso(NOW - (USAGE_RECENT_DAYS + 1) * DAY), mode: 'inject', records: 1, chars: 10, sessionId: 's' })
  const store = makeStore({ days, recent })
  const auditLog = []
  const { usage } = makeUsage(store, { auditLog, cfg: { usageRetentionDays: 30 } })
  const pruned = await usage.trim()
  assert.deepEqual(pruned, { days: 1, recent: 1 })
  assert.equal(days.size, 0, '超过 30 天的日汇总被删')
  assert.equal(recent.size, 0, '超过 7 天的明细被删')
  assert.equal(auditLog.length, 1)
  assert.equal(auditLog[0][0], 'usage-pruned')
})

test('使用观测:明细超过 2000 条硬上限时删最旧,且日汇总 0 表示不清理', async () => {
  const days = memoryTable()
  const recent = memoryTable()
  for (let i = 0; i < USAGE_RECENT_MAX + 5; i += 1) {
    const id = `r_${String(i).padStart(6, '0')}`
    await recent.put(id, { id, ts: iso(NOW - i * 1000), mode: 'inject', records: 1, chars: 5, sessionId: 's' })
  }
  const oldDay = localDay(NOW - 100 * DAY)
  await days.put(`u_${oldDay}`, { id: `u_${oldDay}`, date: oldDay, counters: {}, updatedAt: iso(NOW - 100 * DAY) })
  const store = makeStore({ days, recent })
  const { usage } = makeUsage(store, { cfg: { usageRetentionDays: 0 } })
  await usage.trim()
  assert.equal(recent.size, USAGE_RECENT_MAX, '明细保留硬上限条数')
  // 删的是哪一头:r_000000 最新、r_002004 最旧。只数条数的话,反过来删最新一批也能过。
  assert.equal(recent.get('r_002004'), undefined, '最旧的一条被删')
  assert.equal(recent.get('r_002003'), undefined, '最旧的 5 条都被删')
  assert.ok(recent.get('r_000000') !== undefined, '最新的一条保留')
  assert.equal(days.size, 1, 'usageRetentionDays=0 时不删日汇总')
  await usage.dispose()
})

test('使用观测:不落盘时(域未持久化 / usageLog=false)照常计数,只是不写盘', async () => {
  for (const [store, cfg] of [[makeStore({ persisted: false }), {}], [makeStore(), { usageLog: false }]]) {
    const { usage } = makeUsage(store, { cfg })
    // 「能不能读」与「落不落盘」是两件事:内存镜像恒可读,persisted 才是开关。
    assert.equal(usage.available, true)
    assert.equal(usage.snapshot().persisted, false)
    await usage.start({ scheduleTrim: false })
    usage.recordInjection(injectRow())
    usage.recordCounters({ 'extract.ok': 1 })
    await usage.flush()
    assert.equal(store.usage.days.size, 0, '不写盘')
    assert.equal(store.usage.recent.size, 0, '不写盘')
    const snap = usage.snapshot()
    assert.equal(snap.available, true, '页面仍能读到统计')
    assert.equal(snap.persisted, false, '如实说明没落盘')
    assert.equal(snap.days[0]?.counters['inject.inject'], 1, '内存里有注入计数')
    assert.equal(snap.totals.counters['extract.ok'], 1, '内存里有提炼计数')
    assert.equal(snap.recent.length, 1, '内存里有明细')
    await usage.dispose()
  }
})

test('使用观测:R9 只读统计(条数/重复/队列/体积)与 60s 缓存;过期候选随 §16 删除', async () => {
  const memories = memoryTable()
  const hotbuffer = memoryTable()
  const outbox = memoryTable()
  const audit = memoryTable()
  await memories.put('m_1', {
    id: 'm_1', kind: 'event', entity: 'Dsh', content: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1',
    status: 'active', workspaceId: 'w', sessionId: 's', evidence: [],
  })
  await memories.put('m_2', {
    id: 'm_2', kind: 'event', entity: 'dsh', content: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA2',
    status: 'active', workspaceId: 'w', sessionId: 's', evidence: [],
  })
  await memories.put('m_3', { id: 'm_3', kind: 'rule', content: 'bbb', status: 'staged', workspaceId: 'w', sessionId: 's', evidence: [] })
  await memories.put('m_4', { id: 'm_4', kind: 'soul', content: 'ccc', status: 'archived', hidden: true, workspaceId: 'w', sessionId: 's', evidence: [] })
  // §16.3.1:事件的"旧"由时间衰减表达,不再有 expiresAt / validUntil 这层"过期候选"。
  // 这里故意带旧字段,锁住"过期统计已整块删除"——如果谁把它加回来,下面两条会红。
  await memories.put('m_6', {
    id: 'm_6', kind: 'pending', entity: 'dsh-future', content: 'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD6',
    status: 'active', expiresAt: iso(NOW + 30 * DAY), validUntil: iso(NOW - 30 * DAY),
    workspaceId: 'w', sessionId: 's', evidence: [],
  })
  await hotbuffer.put('hb_1', { id: 'hb_1', digested: false, content: 'x' })
  await outbox.put('o_1', { id: 'o_1', status: 'pending', createdAt: iso(NOW - 2 * DAY) })
  await outbox.put('o_2', { id: 'o_2', status: 'dead', createdAt: iso(NOW - 5 * DAY) })
  await audit.put('a_1', { id: 'a_1', ts: iso(NOW - 3 * DAY), kind: 'x', detail: 'y' })
  const store = makeStore({ memories, hotbuffer, outbox, audit })
  const { usage } = makeUsage(store)
  const stats = usage.poolStats()
  assert.equal(stats.ok, true)
  assert.equal(stats.partial, false)
  assert.equal(stats.counts.active, 3)
  assert.equal(stats.counts.staged, 1)
  assert.equal(stats.counts.archived, 1)
  assert.equal(stats.counts.hidden, 1)
  assert.equal(stats.counts.event, 2, 'event 2 条')
  assert.equal(stats.counts.pending, 1, 'pending 1 条')
  assert.equal(stats.counts.rule, 1, 'rule 1 条')
  assert.equal(stats.counts.soul, 1, 'soul 1 条')
  assert.equal('fact' in stats.counts, false, '旧 kind 计数已删除')
  assert.equal('lesson' in stats.counts, false, '旧 kind 计数已删除')
  assert.equal('episode' in stats.counts, false, '旧 kind 计数已删除')
  assert.equal(stats.counts.hotUndigested, 1)
  assert.equal(stats.counts.outboxPending, 1)
  assert.equal(stats.counts.outboxDead, 1)
  assert.equal(stats.duplicates.groups, 1, '同 kind+entity(规范化)+正文前 40 字符 = 重复候选组')
  assert.equal(stats.duplicates.maxGroup, 2)
  // §16(B4=b):`expired.states` / `expired.validUntil` 随 temporal / expiresAt / validUntil 删除。
  assert.equal('expired' in stats, false, '过期候选统计整块退场(§14.7 口径已改)')
  assert.equal(stats.queue.oldestPendingAgeDays, 2)
  assert.equal(stats.audit.total, 1)
  assert.ok(stats.volume.totalBytes > 0)
  assert.equal(stats.cacheTtlMs, 60_000)
  // 缓存:数据变了但 TTL 内仍返回旧值;refresh 绕过缓存
  await memories.put('m_5', { id: 'm_5', kind: 'event', content: 'ddd', status: 'active', workspaceId: 'w', sessionId: 's', evidence: [] })
  assert.equal(usage.poolStats().counts.active, 3, 'TTL 内走缓存')
  assert.equal(usage.poolStats({ refresh: true }).counts.active, 4, 'refresh 重新计算')
})

test('使用观测:体积估算跳过 vectors(P2-B;旧实现整条 JSON.stringify 会卡住页面统计)', async () => {
  const bigVectors = {
    'bge-m3-local': {
      dim: 1024,
      at: iso(NOW),
      chunks: [{ text: '正文', embedding: Array.from({ length: 1024 }, (_, i) => i / 1024) }],
    },
  }
  const record = {
    id: 'm_vectors', kind: 'event', entity: 'dsh', content: '带向量的记忆正文',
    status: 'active', workspaceId: 'w', sessionId: 's', evidence: [], createdAt: iso(NOW),
    vectors: bigVectors,
  }
  const memories = memoryTable()
  await memories.put('m_vectors', record)
  const { usage } = makeUsage(makeStore({ memories }))
  const stats = usage.poolStats({ refresh: true })

  const withoutVectors = (() => {
    const { vectors: _vectors, ...rest } = record
    return rest
  })()
  const expected = Buffer.byteLength(JSON.stringify(withoutVectors), 'utf8')
  assert.equal(stats.volume.memories, expected, '体积只量非向量字段')
  const full = Buffer.byteLength(JSON.stringify(record), 'utf8')
  assert.ok(full > expected * 20, `夹具里向量必须占绝对大头(全额 ${full} / 估算 ${expected}),否则这条断言证明不了什么`)

  // 换一份更大的向量:估算值必须不变(说明根本没序列化它)。
  const bigger = {
    ...record,
    vectors: { 'bge-m3-local': { ...bigVectors['bge-m3-local'], chunks: [{ text: '正文', embedding: Array.from({ length: 4096 }, (_, i) => i / 4096) }] } },
  }
  await memories.put('m_vectors', bigger)
  const stats2 = usage.poolStats({ refresh: true })
  assert.equal(stats2.volume.memories, expected, '向量长度变了,文本体积估算不变')
  assert.ok(stats2.volume.totalBytes === expected, 'totalBytes 同样是"非向量文本量"的估算口径')
})

test('使用观测:质量分档与聚合函数的边界', () => {
  assert.equal(isLowTrust({ src: 'assistant', c: 0.9, e: 1 }), true)
  assert.equal(isLowTrust({ src: 'user', c: 0.8, e: 1 }), false)
  assert.equal(isLowTrust({ src: 'user', c: 0.4, e: 1 }), true)
  assert.equal(isLowTrust({ src: 'user', c: 0.9, e: -0.1 }), true)
  assert.equal(isLowTrust(null), false)
  assert.equal(summarizeQuality([]), undefined)
  const q = summarizeQuality([
    { r: 0.5, s: 0.3, c: 0.7, e: 1, src: 'user', k: 'event', v: true },
    { r: 0.2, s: 0.1, c: 0.3, e: -0.2, src: 'quote', k: 'pending', v: false },
  ])
  assert.equal(q.n, 2)
  assert.equal(q.rAvg, 0.35)
  assert.equal(q.rMin, 0.2)
  assert.equal(q.cAvg, 0.5)
  assert.equal(q.cMin, 0.3)
  assert.equal(q.eAvg, 0.4)
  assert.equal(q.lowTrust, 1)
  assert.equal(q.unverified, 1)
})

test('使用观测:关停期域已被宿主关闭时静默跳过(不写 stderr、不谎报)', async () => {
  const store = makeStore()
  const { usage } = makeUsage(store)
  await usage.start({ scheduleTrim: false })
  usage.recordInjection(injectRow({ mode: 'skip', reason: 'no-hits', records: 0, chars: 0 }))
  // 模拟宿主先关域:写入抛 "domain is closed"
  store.usage.days.put = async () => { throw new Error("domain 'neural_mind_usage' is closed") }
  const original = process.stderr.write
  let captured = ''
  process.stderr.write = (chunk) => { captured += String(chunk); return true }
  try {
    await usage.dispose()
  } finally {
    process.stderr.write = original
  }
  assert.equal(captured, '', '关停期域关闭属预期:不得写 stderr')
  assert.match(String(usage.status().error), /closed/, '错误记录在 status 里可诊断')
})