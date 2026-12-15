/**
 * §4.4「节奏:信号 → 周回顾」纯函数契约(lib/soulreview.js)。
 *
 * 这一层决定"什么时候允许产出 SOUL 提议",规则一旦漂移(间隔失效、不跨天也算重复、
 * prompt 里没有写死的判据),提议就会重新变成每天都能刷的东西。所以这里逐条钉住:
 * 间隔、保留期、跨天计数、历史截断、prompt 块的三条规则字样与 1200 字符上限。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DAY_MS, buildReviewBlock, collectSignals, ignoredHistory, isReviewDue, lastReviewTs, signalSpanDays,
} from '../lib/soulreview.js'
import { createAudit } from '../lib/audit.js'
import { memoryTable } from './helpers.mjs'

/** 固定在 UTC 正午:减几分钟不会跨日,"同一天"用例才稳定。 */
const BASE = Date.parse('2026-11-12T12:00:00.000Z')
const isoOf = (ms) => new Date(ms).toISOString()

/** 在固定时区下跑 fn,结束后还原(本地日界与 UTC 日界的分歧只在非 UTC 时区显现)。 */
async function withTz(tz, fn) {
  const previous = process.env.TZ
  process.env.TZ = tz
  try {
    return await fn()
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

/** 造一条信号(字段与 §4.4 的 soul_signals 记录一致)。 */
function signal(id, ms, quote, extra = {}) {
  return { id, ts: isoOf(ms), sessionId: 's-review', quote, status: 'open', ...extra }
}

test('isReviewDue:没有上次回顾立即到期;间隔内不到期,满间隔到期', () => {
  const intervalDays = 7
  assert.equal(isReviewDue({ lastRunTs: '', nowMs: BASE, intervalDays }), true, '从未回顾 → 到期')
  assert.equal(isReviewDue({ lastRunTs: undefined, nowMs: BASE, intervalDays }), true, '缺字段 → 到期')
  const last = isoOf(BASE - 3 * DAY_MS)
  assert.equal(isReviewDue({ lastRunTs: last, nowMs: BASE, intervalDays }), false, '3 天前刚回顾 → 未到期')
  assert.equal(isReviewDue({ lastRunTs: isoOf(BASE - 7 * DAY_MS), nowMs: BASE, intervalDays }), true, '满 7 天 → 到期')
  assert.equal(isReviewDue({ lastRunTs: isoOf(BASE - 8 * DAY_MS), nowMs: BASE, intervalDays }), true, '超过 7 天 → 到期')
  // 坏时间戳不能把机制永久锁死:按"没有上次记录"处理
  assert.equal(isReviewDue({ lastRunTs: 'not-a-time', nowMs: BASE, intervalDays }), true)
  // 配置防线:非正间隔 = 每次都可回顾(不静默变成永不触发)
  assert.equal(isReviewDue({ lastRunTs: isoOf(BASE), nowMs: BASE, intervalDays: 0 }), true)
})

test('lastReviewTs:扫 audit 里 soul-review-run 的最大 ts,别的审计不算', () => {
  const store = { audit: memoryTable() }
  assert.equal(lastReviewTs(store), '', '空审计 → 空串')
  store.audit.put('a1', { id: 'a1', ts: isoOf(BASE - 10 * DAY_MS), kind: 'soul-review-run', detail: '' })
  store.audit.put('a2', { id: 'a2', ts: isoOf(BASE - 1 * DAY_MS), kind: 'soul-review-run', detail: '' })
  // 更晚但不是回顾:不能推进间隔
  store.audit.put('a3', { id: 'a3', ts: isoOf(BASE + DAY_MS), kind: 'extract-batch-done', detail: '' })
  assert.equal(lastReviewTs(store), isoOf(BASE - DAY_MS))
  assert.equal(lastReviewTs({}), '', '没有 audit 表也不能炸')
})

test('周回顾频率锚点:审计超上限 prune 后,最新 soul-review-run 仍保留,间隔不会提前失效', async () => {
  // 破坏点:把 lib/audit.js prune() 改回"无条件删最旧"(不钉最新一条 soul-review-run)→
  // 锚点被裁,lastReviewTs 变 '',isReviewDue 变 true(提前重跑),红。
  const store = { audit: memoryTable() }
  const audit = createAudit({ store, logger: { info() {} } })
  const lastReview = isoOf(BASE - 2 * DAY_MS)
  const olderReview = isoOf(BASE - 10 * DAY_MS)
  await audit.write('soul-review-run', '旧的周回顾', 's1')
  await audit.write('soul-review-run', '最近一次周回顾', 's1')
  const ids = [...store.audit.keys()]
  await store.audit.update(ids[0], (cur) => ({ ...cur, ts: olderReview }))
  await store.audit.update(ids[1], (cur) => ({ ...cur, ts: lastReview }))
  // 之后灌入 2000 条更新的普通审计:旧的周回顾标记与锚点都在最老的一端。
  for (let i = 0; i < 2000; i += 1) {
    const id = `a_${String(i).padStart(4, '0')}`
    await store.audit.put(id, { id, ts: new Date(BASE + i * 1000).toISOString(), kind: 'extract-batch-done', detail: '' })
  }
  assert.equal(store.audit.size, 2002)

  await audit.prune()

  assert.equal(store.audit.size, 2000, '只多留 1 条锚点,总量仍守上限')
  assert.equal(store.audit.get(ids[0]), undefined, '更旧的周回顾标记照常随最旧一批裁掉')
  assert.equal(store.audit.get(ids[1])?.kind, 'soul-review-run', '最新一条锚点永久保留')
  assert.equal(store.audit.get('a_0000'), undefined, '普通旧审计照常裁掉')
  assert.equal(store.audit.get('a_1999')?.kind, 'extract-batch-done', '新审计保留')
  assert.equal(lastReviewTs(store), lastReview)
  assert.equal(
    isReviewDue({ lastRunTs: lastReviewTs(store), nowMs: BASE, intervalDays: 7 }),
    false,
    '2 天前刚回顾过 → prune 后仍不提前重跑',
  )
  // 满 7 天后照常到期(别把锚点钉成永久锁)
  assert.equal(isReviewDue({ lastRunTs: lastReviewTs(store), nowMs: BASE + 5 * DAY_MS, intervalDays: 7 }), true)
})

test('collectSignals:只收保留期内的,按 ts 升序;0 天 = 不按时间裁剪', () => {
  const store = { soulSignals: memoryTable() }
  store.soulSignals.put('s_new', signal('s_new', BASE, '别总给我列表'))
  store.soulSignals.put('s_old', signal('s_old', BASE - 40 * DAY_MS, '说人话'))
  store.soulSignals.put('s_mid', signal('s_mid', BASE - 2 * DAY_MS, '先给结论'))
  store.soulSignals.put('s_mid2', signal('s_mid2', BASE - 5 * DAY_MS, '别奉承'))

  const retained = collectSignals(store, { nowMs: BASE, retentionDays: 30 })
  assert.deepEqual(retained.map((row) => row.id), ['s_mid2', 's_mid', 's_new'], '老的被裁、按 ts 升序')
  assert.deepEqual(collectSignals(store, { nowMs: BASE, retentionDays: 0 }).map((row) => row.id).sort(),
    ['s_mid', 's_mid2', 's_new', 's_old'], '0 = 不清理(全部返回)')
  assert.deepEqual(collectSignals({}, { nowMs: BASE, retentionDays: 30 }), [], '没有表也不能炸')
})

test('signalSpanDays:按本地日期去重计数(跨天证据的硬前提)', () => {
  assert.equal(signalSpanDays([]), 0)
  const sameDay = [
    signal('s1', BASE, 'a'),
    signal('s2', BASE - 60_000, '同一天的另一个说法'),
  ]
  assert.equal(signalSpanDays(sameDay), 1, '同一天说两遍只算 1 天')
  const crossDay = [...sameDay, signal('s3', BASE - DAY_MS, 'b')]
  assert.equal(signalSpanDays(crossDay), 2, '跨一天 → 2 天')
  assert.equal(signalSpanDays([{ ts: 'bad' }]), 0, '坏时间戳不计入')
})

test('signalSpanDays:同一本地日的 07:00 与 09:00 不算"跨 2 日"(P2-B 日界)', () => withTz('Asia/Shanghai', () => {
  // 本地 11-27 07:00 = UTC 11-26T23:00Z;本地 11-27 09:00 = UTC 11-27T01:00Z。
  const local0700 = Date.parse('2026-11-26T23:00:00.000Z')
  const local0900 = Date.parse('2026-11-27T01:00:00.000Z')
  assert.equal(new Date(local0700).getHours(), 7, '夹具要求进程按 UTC+8 解析')
  assert.equal(new Date(local0900).getHours(), 9)
  // 夹具必须"本地同日、UTC 跨日",否则这条用例证明不了日界口径。
  assert.equal(new Date(local0700).getDate(), new Date(local0900).getDate())
  assert.notEqual(isoOf(local0700).slice(0, 10), isoOf(local0900).slice(0, 10), 'UTC 日必须不同')

  const signals = [signal('s1', local0700, 'a'), signal('s2', local0900, 'b')]
  assert.equal(signalSpanDays(signals), 1, '同一本地日说两遍只算 1 天(旧实现按 UTC 会算成 2 天)')

  // 真正跨本地日仍要算 2 天,别把归一化做成"永远 1 天"。
  assert.equal(signalSpanDays([...signals, signal('s3', local0900 + DAY_MS, 'c')]), 2)
}))

test('buildReviewBlock:写明周回顾 + 写死的规则 + 信号/历史/当前 SOUL 全文', () => withTz('Asia/Shanghai', () => {
  const text = buildReviewBlock({
    signals: [signal('s1', BASE - DAY_MS, '别总给我列表,先给结论')],
    history: [{ ts: isoOf(BASE - 3 * DAY_MS), status: '已忽略(太啰嗦)', content: '我说话要简短' }],
    soulText: '我先算最坏的那条路。',
  })
  assert.ok(text.includes('周回顾'), '说清这一轮是周回顾,不是普通提炼')
  assert.ok(text.includes('不是普通提炼'), '与常态提炼区分')
  // 规则①:跨天 ≥2 次才算重复
  assert.ok(text.includes('跨天') && text.includes('≥2 次'), '跨天重复判据在 prompt 里')
  // 规则②:完整新版,不是补一句
  assert.ok(text.includes('完整新版 SOUL'), '要求输出整篇新版')
  assert.ok(text.includes('不做 patch') && text.includes('不要只给改动片段'), '明确拒绝 patch 形态')
  // 规则③:判断形态,不是情形规则
  assert.ok(text.includes('判断'), '要求写成判断')
  assert.ok(text.includes('冲突时选哪边') && text.includes('什么时候会害我'), '判断 = 选边 + 依据 + 失效条件')
  assert.ok(text.includes('遇到 X 就做 Y'), '明确排除情形规则')
  // 规则④:宁缺毋滥
  assert.ok(text.includes('null'), '没有新东西就给 null')
  // 材料:日期 + 原话 / 过去结局 / 当前 SOUL 全文
  assert.ok(text.includes('2026-11-11'), '信号带本地日期(UTC 11-11T12:00Z = 本地 11-11 20:00)')
  assert.ok(text.includes('别总给我列表,先给结论'), '信号带用户原话')
  assert.ok(text.includes('已忽略(太啰嗦)') && text.includes('我说话要简短'), '过去提议的结局进 prompt')
  assert.ok(text.includes('<<<') && text.includes('>>>'), '当前 SOUL 有明确边界')
  assert.ok(text.includes('我先算最坏的那条路'), '当前 SOUL 全文进 prompt(不是摘要)')
  assert.ok(text.length <= 7000, `块长度 ${text.length} 应 ≤7000`)
}))

test('buildReviewBlock:信号最多 12 条、历史最多 5 条;不摘要当前 SOUL,也不超 7000', () => {
  const soul = '人'.repeat(2000)
  const signals = Array.from({ length: 40 }, (_, i) => signal(`s${i}`, BASE - i * 3600_000, `第${i}条原话`))
  const history = Array.from({ length: 12 }, (_, i) => ({ ts: isoOf(BASE - i * DAY_MS), status: '待采纳', content: `提议${i}` }))
  const text = buildReviewBlock({ signals, history, soulText: soul })

  assert.ok(text.length <= 7000, `块长度 ${text.length} 应 ≤7000`)
  assert.ok(text.includes(soul), '当前 SOUL 全文保留(不是摘要)')
  const signalLines = text.split('\n').filter((line) => /^- \d{4}-\d{2}-\d{2}: /u.test(line))
  assert.ok(signalLines.length <= 12, `信号行 ≤12,实际 ${signalLines.length}`)
  assert.ok(signalLines.length >= 2, `信号是证据,预算再紧也要留最近 2 条,实际 ${signalLines.length}`)
  const historyLines = text.split('\n').filter((line) => /^- \d{4}-\d{2}-\d{2} \[/u.test(line))
  assert.ok(historyLines.length <= 5, `历史行 ≤5,实际 ${historyLines.length}`)
  // 超预算时先腾辅助材料,但说明与规则必须完整保留
  assert.ok(text.includes('规则(写死)') && text.includes('④ 没有值得改的就给 null'), '固定规则不被截掉')
})

test('buildReviewBlock:材料再长也不摘要当前 SOUL;预算先丢历史再丢信号', () => {
  const soul = '人'.repeat(6000)
  const signals = Array.from({ length: 12 }, (_, i) =>
    signal(`s${i}`, BASE - i * 3600_000, '这是一句很长的用户原话'.repeat(12)))
  const history = Array.from({ length: 5 }, (_, i) => ({
    ts: isoOf(BASE - i * DAY_MS), status: '已忽略(理由也写得很长很长很长很长很长很长)', content: '提议'.repeat(40),
  }))
  const text = buildReviewBlock({ signals, history, soulText: soul })

  assert.ok(text.length <= 7000, `块长度 ${text.length} 应 ≤7000`)
  assert.ok(text.includes(soul), '当前 SOUL 全文必须保留,不能摘要或静默截断')
  const signalLines = text.split('\n').filter((line) => /^- \d{4}-\d{2}-\d{2}: /u.test(line))
  assert.ok(signalLines.length >= 2, `信号保底 2 条,实际 ${signalLines.length}`)
  assert.ok(signalLines.length <= 12, `信号最多 12 条,实际 ${signalLines.length}`)
  assert.ok(text.includes('规则(写死)'), '固定规则不被截掉')
  assert.ok(text.includes('本周人格信号'), '结构仍在(不是被截成半句)')
})

test('buildReviewBlock:过去提议优先用 soulReason 摘要,老记录回退正文', () => {
  const longBody = '整篇正文'.repeat(80)
  const text = buildReviewBlock({
    signals: [],
    history: [
      { ts: isoOf(BASE), status: '已忽略', content: longBody, summary: '这次只改语气' },
      { ts: isoOf(BASE - DAY_MS), status: '已忽略', content: '旧记录正文' },
    ],
    soulText: '',
  })
  assert.ok(text.includes('这次只改语气'), '摘要进 prompt 历史行')
  assert.ok(text.includes('旧记录正文'), '老记录没有摘要时回退正文')
})

// ── §4.4 回执:被忽略的提议(0.7.0)──────────────────────────────────────────

/** 造一条 SOUL 记录(默认=已归档的旧提议);字段与 memoryRecord 一致。 */
function soulRecord(id, over = {}) {
  const createdAt = over.createdAt ?? isoOf(BASE)
  return {
    id,
    content: '我说话总像在泼冷水。',
    kind: 'soul',
    source: 'assistant',
    entity: 'soul',
    stagedBy: 'model',
    importance: 6,
    confidence: 0.7,
    eventTime: createdAt,
    workspaceId: '(unknown)',
    sessionId: 's-review',
    evidence: [],
    status: 'archived',
    createdAt,
    ...over,
  }
}

/** 文本里有没有孤立代理对(UTF-16 坏字符的判据)。 */
function hasLoneSurrogate(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true
      i += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true
    }
  }
  return false
}

test('ignoredHistory:回执摘要按字素截断,不切出孤立代理对(P2-B)', () => {
  const store = { memories: memoryTable(), audit: memoryTable() }
  // 80 个 UTF-16 码元处正好落在某个 emoji 的代理对中间(1 + 39.5 个 emoji)。
  store.memories.put('m_emoji', soulRecord('m_emoji', {
    createdAt: isoOf(BASE), soulDecision: 'ignored', content: `甲${'😀'.repeat(119)}`,
  }))
  const rows = ignoredHistory(store)
  assert.equal(rows.length, 1)
  assert.equal(hasLoneSurrogate(rows[0].content), false, '旧实现 slice(0,80) 会留下孤立代理对')
  assert.ok(rows[0].content.startsWith('甲😀'), '字素边界上的内容原样保留')
  assert.ok(rows[0].content.endsWith('…'), '截断带省略号')
})

test('ignoredHistory:按 soulDecision 判定;hidden/staged/已采纳不算', () => {
  const store = { memories: memoryTable(), audit: memoryTable() }
  store.memories.put('m_settled', soulRecord('m_settled', {
    createdAt: isoOf(BASE - 3 * DAY_MS), soulDecision: 'ignored', soulNote: '太像自我贬低',
  }))
  store.memories.put('m_latest', soulRecord('m_latest', {
    createdAt: isoOf(BASE - 1 * DAY_MS), soulDecision: 'ignored',
  }))
  store.memories.put('m_adopted', soulRecord('m_adopted', {
    createdAt: isoOf(BASE - 2 * DAY_MS), soulDecision: 'adopted',
  }))
  store.memories.put('m_hidden', soulRecord('m_hidden', {
    createdAt: isoOf(BASE), soulDecision: 'ignored', hidden: true,
  }))
  store.memories.put('m_staged', soulRecord('m_staged', {
    createdAt: isoOf(BASE), soulDecision: 'ignored', status: 'staged',
  }))
  store.memories.put('m_plain', soulRecord('m_plain', { createdAt: isoOf(BASE - 5 * DAY_MS) }))

  const rows = ignoredHistory(store)
  assert.deepEqual(rows.map((row) => row.id), ['m_latest', 'm_settled'], '只认已归档 + soulDecision=ignored,新 → 旧')
  assert.equal(rows[1].note, '太像自我贬低', 'note 取 soulNote')
  assert.equal(rows[0].content, '我说话总像在泼冷水。')
  assert.equal(rows[0].ts, isoOf(BASE - 1 * DAY_MS))
})

test('ignoredHistory:老记录没有 soulDecision 时按审计 soul-proposal-ignored 兜底;新字段优先', () => {
  const store = { memories: memoryTable(), audit: memoryTable() }
  store.memories.put('m_legacy', soulRecord('m_legacy', { createdAt: isoOf(BASE - 2 * DAY_MS) }))
  store.audit.put('au_1', {
    id: 'au_1', ts: isoOf(BASE - 2 * DAY_MS), kind: 'soul-proposal-ignored', detail: 'm_legacy: 我说话总像在泼冷水。',
  })
  // 已采纳的记录即使审计里残留一条 ignore(理论上不该有),也不得算被忽略
  store.memories.put('m_adopted', soulRecord('m_adopted', {
    createdAt: isoOf(BASE - 1 * DAY_MS), soulDecision: 'adopted',
  }))
  store.audit.put('au_2', {
    id: 'au_2', ts: isoOf(BASE - 1 * DAY_MS), kind: 'soul-proposal-ignored', detail: 'm_adopted: 旧审计残留',
  })
  // detail 只是"正文里提到"该 id,不是以 id 开头:不算
  store.memories.put('m_mention', soulRecord('m_mention', { createdAt: isoOf(BASE) }))
  store.audit.put('au_3', {
    id: 'au_3', ts: isoOf(BASE), kind: 'soul-proposal-ignored', detail: '旧提议被忽略(见 m_mention)',
  })

  assert.deepEqual(ignoredHistory(store).map((row) => row.id), ['m_legacy'], '只有审计兜底命中的旧记录')
})

test('ignoredHistory:排序取最新、limit 生效、原话截 80 字符;空 store 不炸', () => {
  const store = { memories: memoryTable(), audit: memoryTable() }
  for (let i = 0; i < 4; i += 1) {
    store.memories.put(`m_${i}`, soulRecord(`m_${i}`, {
      createdAt: isoOf(BASE - i * DAY_MS),
      soulDecision: 'ignored',
      content: '甲'.repeat(120),
      soulNote: `理由 ${i}`,
    }))
  }
  const rows = ignoredHistory(store)
  assert.deepEqual(rows.map((row) => row.id), ['m_0', 'm_1', 'm_2'], '默认取最新 3 条,新 → 旧')
  assert.equal(rows[0].content.length, 81, '120 字原话截到 80 字符 + 省略号')
  assert.ok(rows[0].content.endsWith('…'), '截断带省略号')
  assert.deepEqual(ignoredHistory(store, { limit: 1 }).map((row) => row.id), ['m_0'], 'limit 生效')
  assert.deepEqual(ignoredHistory(store, { limit: 0 }), [], 'limit=0 = 空')
  assert.deepEqual(ignoredHistory({}, { limit: 3 }), [], '没有表也不能炸')
})

test('ignoredHistory:整篇提议优先 soulReason 摘要;老记录回退正文截断', () => {
  const store = { memories: memoryTable(), audit: memoryTable() }
  store.memories.put('m_summary', soulRecord('m_summary', {
    createdAt: isoOf(BASE), soulDecision: 'ignored', content: '整篇正文'.repeat(200), soulReason: '这次只改语气',
  }))
  store.memories.put('m_legacy', soulRecord('m_legacy', {
    createdAt: isoOf(BASE - DAY_MS), soulDecision: 'ignored', content: '甲'.repeat(120),
  }))
  const rows = ignoredHistory(store)
  assert.equal(rows[0].id, 'm_summary')
  assert.equal(rows[0].content, '这次只改语气', '有摘要时回执显示摘要,不显示整篇正文')
  assert.equal(rows[1].content.length, 81, '老记录没有摘要时回退到正文截断')
})
