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
import { qualityItemsOf } from '../lib/inject-assemble.js'

const DAY = 86_400_000
const NOW = Date.parse('2026-11-10T12:00:00.000Z')
const iso = (ms) => new Date(ms).toISOString()
const today = () => localDay(NOW)

function makeStore({ persisted = true, days, recent, memories, notes, hotbuffer, outbox, audit } = {}) {
  return {
    usage: { days: days ?? memoryTable(), recent: recent ?? memoryTable() },
    usagePersisted: persisted,
    memories: memories ?? memoryTable(),
    notes: notes ?? memoryTable(),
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
    { id: 'm_1', r: 0.72, s: 0.41, c: 0.8, src: 'user', k: 'event', v: true },
    { id: 'm_2', r: 0.3, s: 0.2, c: 0.4, src: 'assistant', k: 'pending' },
    { id: 'm_3', r: 0.55, s: 0.3, c: 0.7, src: 'code', k: 'event', v: false },
  ]
  usage.recordInjection(injectRow({ hitIds: ['m_1', 'm_2', 'm_3'], items, quality: summarizeQuality(items) }))
  const snap = usage.snapshot()
  const counters = snap.totals.counters
  assert.equal(counters['inject.inject'], 1)
  assert.equal(counters['inject.records'], 3)
  assert.equal(counters['inject.chars'], 420)
  assert.equal(counters['inject.relevanceCount'], 3)
  assert.equal(counters['inject.confCount'], 3)
  assert.equal(counters['inject.lowTrust'], 1, 'assistant 来源 / c<0.5 任一条即低可信')
  assert.equal(counters['inject.unverified'], 1, 'v=false 计一次未核验')
  assert.equal(snap.totals.quality.rAvg, 0.52)
  assert.equal(snap.totals.quality.cAvg, 0.63)
  assert.equal(snap.recent.length, 1)
  assert.equal(snap.recent[0].quality.n, 3)
  assert.equal(snap.recent[0].items.length, 3)
  assert.equal(snap.recent[0].hitIds.length, 3)
  assert.equal(Object.hasOwn(snap.recent[0].items[0], 'e'), false, '新观测明细不再写废弃的证据净值 e')
  assert.equal(Object.hasOwn(snap.recent[0].quality, 'eAvg'), false, '新质量聚合不再写 eAvg')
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

test('使用观测:R9 只读统计(笔记/控制记录/重复/队列/体积)与 60s 缓存;退役旧行与过期候选不计', async () => {
  const memories = memoryTable()
  const notes = memoryTable()
  const hotbuffer = memoryTable()
  const outbox = memoryTable()
  const audit = memoryTable()
  await memories.put('m_1', {
    id: 'm_1', kind: 'event', entity: 'Dsh', content: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1',
    status: 'active', workspaceId: 'w', sessionId: 's',
  })
  await memories.put('m_2', {
    id: 'm_2', kind: 'event', entity: 'dsh', content: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA2',
    status: 'active', workspaceId: 'w', sessionId: 's',
  })
  await memories.put('m_3', { id: 'm_3', kind: 'rule', content: 'bbb', status: 'staged', workspaceId: 'w', sessionId: 's' })
  await memories.put('m_4', { id: 'm_4', kind: 'soul', content: 'ccc', status: 'archived', hidden: true, workspaceId: 'w', sessionId: 's' })
  // 历史旧行仍可能留在旧表中:带旧过期字段也不得进入现行 counts、重复组或体积估算。
  await memories.put('m_6', {
    id: 'm_6', kind: 'pending', entity: 'dsh-future', content: 'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD6',
    status: 'active', expiresAt: iso(NOW + 30 * DAY), validUntil: iso(NOW - 30 * DAY),
    workspaceId: 'w', sessionId: 's',
  })
  // 保留的控制类记录:两条同 kind + 规范化 entity + 正文前 40 字符的律法,形成重复候选组。
  const duplicateHead = '重复候选规则正文-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789'
  await memories.put('m_7', {
    id: 'm_7', kind: 'rule', entity: 'Dsh', content: duplicateHead,
    status: 'active', workspaceId: 'w', sessionId: 's',
  })
  await memories.put('m_8', {
    id: 'm_8', kind: 'rule', entity: 'dsh', content: duplicateHead,
    status: 'active', workspaceId: 'w', sessionId: 's',
  })
  const noteRow = (id, overrides = {}) => ({
    id, kind: 'note', scope: 'workspace', scopeId: 'w', workspaceId: 'w', workspaceLabel: 'w',
    title: `主题 ${id}`, scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: `正文 ${id}` }],
    content: `【主题 ${id}】\n范围：范围\n正文 ${id}`, topic: `主题 ${id}`, sourceCaptureIds: [`c_${id}`],
    revision: 1, status: 'active', source: 'unknown', importance: 6, confidence: 0.8,
    eventTime: iso(NOW), createdAt: iso(NOW), updatedAt: iso(NOW), sessionId: '', ...overrides,
  })
  // 主题笔记:active/archived/hidden 各自计数;hidden 不再算可用的 active 笔记。
  await notes.put('n_1', noteRow('n_1'))
  await notes.put('n_2', noteRow('n_2', { status: 'archived' }))
  await notes.put('n_3', noteRow('n_3', { hidden: true }))
  await notes.put('n_4', noteRow('n_4'))
  await hotbuffer.put('hb_1', { id: 'hb_1', digested: false, content: 'x' })
  await outbox.put('o_1', { id: 'o_1', status: 'pending', createdAt: iso(NOW - 2 * DAY) })
  await outbox.put('o_2', { id: 'o_2', status: 'dead', createdAt: iso(NOW - 5 * DAY) })
  await audit.put('a_1', { id: 'a_1', ts: iso(NOW - 3 * DAY), kind: 'x', detail: 'y' })
  const store = makeStore({ memories, notes, hotbuffer, outbox, audit })
  const { usage } = makeUsage(store)
  const stats = usage.poolStats()
  assert.equal(stats.ok, true)
  assert.equal(stats.partial, false)
  // 现行口径:live 控制记录(2 条 active 律法) + 2 条 active 主题笔记。
  assert.equal(stats.counts.active, 4)
  assert.equal(stats.counts.staged, 1)
  assert.equal(stats.counts.archived, 2, '归档的 SOUL 记录 1 + 归档主题笔记 1')
  assert.equal(stats.counts.hidden, 2, '隐藏的 SOUL 记录 1 + 隐藏主题笔记 1')
  assert.equal(stats.counts.note, 4, '主题笔记总数(含 archived/hidden)')
  assert.equal(stats.counts.rule, 3, '律法候选 1 + active 律法 2')
  assert.equal(stats.counts.soul, 1, 'soul 1 条')
  assert.equal('event' in stats.counts, false, '旧 event 计数已删除')
  assert.equal('pending' in stats.counts, false, '旧 pending 计数已删除')
  assert.equal('fact' in stats.counts, false, '旧 kind 计数已删除')
  assert.equal('lesson' in stats.counts, false, '旧 kind 计数已删除')
  assert.equal('episode' in stats.counts, false, '旧 kind 计数已删除')
  assert.equal(stats.counts.hotUndigested, 1)
  assert.equal(stats.counts.outboxPending, 1)
  assert.equal(stats.counts.outboxDead, 1)
  assert.equal(stats.duplicates.groups, 1, '仅 live 控制记录参与同 kind+entity(规范化)+正文前 40 字符的重复候选组')
  assert.equal(stats.duplicates.maxGroup, 2)
  assert.equal('expired' in stats, false, '过期候选统计整块退场(§14.7 口径已改)')
  assert.equal(stats.queue.oldestPendingAgeDays, 2)
  assert.equal(stats.audit.total, 1)
  assert.ok(stats.volume.totalBytes > 0)
  assert.ok(stats.volume.notes > 0, '主题笔记文本体积计入')
  assert.ok(stats.volume.memories > 0, 'live 控制记录文本体积计入')
  assert.equal(stats.cacheTtlMs, 60_000)
  // 缓存:数据变了但 TTL 内仍返回旧值;refresh 绕过缓存
  await notes.put('n_5', noteRow('n_5'))
  assert.equal(usage.poolStats().counts.active, 4, 'TTL 内走缓存')
  assert.equal(usage.poolStats().counts.note, 4, 'TTL 内笔记数也不变')
  const refreshed = usage.poolStats({ refresh: true })
  assert.equal(refreshed.counts.active, 5, 'refresh 重新计算')
  assert.equal(refreshed.counts.note, 5)
})

test('使用观测:体积估算跳过 vectors(主题笔记与控制记录),退役旧行不计量', async () => {
  const vectorsOf = (dim) => ({
    'bge-m3-local': {
      dim,
      at: iso(NOW),
      chunks: [{ text: '正文', embedding: Array.from({ length: dim }, (_, i) => i / dim) }],
    },
  })
  const note = {
    id: 'n_vectors', kind: 'note', scope: 'workspace', scopeId: 'A:/demo', workspaceId: 'A:/demo',
    workspaceLabel: 'demo', title: '带向量的主题笔记', scopeNote: '范围',
    blocks: [{ id: 'b1', role: 'summary', text: '带向量的记忆正文' }],
    content: '【带向量的主题笔记】\n范围：范围\n带向量的记忆正文', topic: '带向量的主题笔记',
    sourceCaptureIds: ['c_1'], revision: 1, status: 'active', source: 'unknown', importance: 6, confidence: 0.8,
    eventTime: iso(NOW), createdAt: iso(NOW), updatedAt: iso(NOW), sessionId: '',
    tz: 'UTC', vectors: vectorsOf(1024),
  }
  const rule = {
    id: 'm_rule', kind: 'rule', entity: 'dsh', content: '带向量的行为律法正文',
    status: 'active', workspaceId: 'w', sessionId: 's', createdAt: iso(NOW),
    vectors: vectorsOf(2048),
  }
  const retired = {
    id: 'm_retired_vectors', kind: 'event', entity: 'dsh', content: '已退役旧事件带更大向量',
    status: 'active', workspaceId: 'w', sessionId: 's', createdAt: iso(NOW),
    vectors: vectorsOf(4096),
  }
  const memories = memoryTable()
  await memories.put(rule.id, rule)
  await memories.put(retired.id, retired)
  const notes = memoryTable()
  await notes.put(note.id, note)
  const { usage } = makeUsage(makeStore({ memories, notes }))
  const stats = usage.poolStats({ refresh: true })

  const withoutVectors = (value) => {
    const { vectors: _vectors, ...rest } = value
    return rest
  }
  const expectedNote = Buffer.byteLength(JSON.stringify(withoutVectors(note)), 'utf8')
  const expectedRule = Buffer.byteLength(JSON.stringify(withoutVectors(rule)), 'utf8')
  assert.equal(stats.volume.notes, expectedNote, '主题笔记体积只量非向量字段')
  assert.equal(stats.volume.memories, expectedRule, 'live 控制记录体积只量非向量字段,退役旧行不计')
  assert.equal(stats.volume.totalBytes, expectedNote + expectedRule, 'totalBytes 是全部现行表非向量文本量之和')
  const fullNote = Buffer.byteLength(JSON.stringify(note), 'utf8')
  assert.ok(fullNote > expectedNote * 10, `夹具里向量必须占绝对大头(全额 ${fullNote} / 估算 ${expectedNote}),否则这条断言证明不了什么`)
  assert.equal(stats.counts.note, 1)
  assert.equal(stats.counts.rule, 1)
  assert.equal('event' in stats.counts, false, '退役旧事件不计量也不计数')

  // 换一份更大的向量:非向量字段未变,估算值必须不变(说明根本没序列化它)。
  await notes.put(note.id, { ...note, vectors: vectorsOf(8192) })
  const stats2 = usage.poolStats({ refresh: true })
  assert.equal(stats2.volume.notes, expectedNote, '向量长度变了,文本体积估算不变')
  assert.equal(stats2.volume.memories, expectedRule)
  assert.equal(stats2.volume.totalBytes, expectedNote + expectedRule)
})

test('使用观测:质量分档与聚合函数的边界', () => {
  assert.equal(isLowTrust({ src: 'assistant', c: 0.9 }), true)
  assert.equal(isLowTrust({ src: 'user', c: 0.8 }), false)
  assert.equal(isLowTrust({ src: 'user', c: 0.4 }), true)
  assert.equal(isLowTrust({ src: 'user', c: 0.9, e: -0.1 }), false, '旧证据净值即使混入也不再影响分档')
  assert.equal(isLowTrust(null), false)
  assert.equal(summarizeQuality([]), undefined)
  const q = summarizeQuality([
    { r: 0.5, s: 0.3, c: 0.7, src: 'user', k: 'event', v: true },
    { r: 0.2, s: 0.1, c: 0.3, src: 'quote', k: 'pending', v: false },
  ])
  assert.equal(q.n, 2)
  assert.equal(q.rAvg, 0.35)
  assert.equal(q.rMin, 0.2)
  assert.equal(q.cAvg, 0.5)
  assert.equal(q.cMin, 0.3)
  assert.equal(q.lowTrust, 1)
  assert.equal(q.unverified, 1)
  assert.equal(Object.hasOwn(q, 'eAvg'), false)
  // 注入口的质量采集同样不再读取旧 parts.E;即使旧命中形状混入也不落 e。
  const items = qualityItemsOf({ injectedHits: [{ hit: {
    record: { id: 'n_q', confidence: 0.8, source: 'user', kind: 'note' }, relevance: 0.6, score: 0.5,
    parts: { evidence: 2, E: 1.9 },
  } }] })
  assert.deepEqual(items, [{ id: 'n_q', r: 0.6, s: 0.5, c: 0.8, src: 'user', k: 'note' }])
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
