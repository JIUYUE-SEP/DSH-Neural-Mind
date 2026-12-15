import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHotBuffer, renderHotContent, renderOriginal, TRUNCATION_NOTE } from '../lib/hotbuffer.js'
import { memoryTable, testConfig } from './helpers.mjs'
import { DAY_MS } from '../lib/util.js'

function makeBuffer(overrides = {}, { restoreCheck, embedder } = {}) {
  const table = memoryTable()
  const cfg = testConfig({
    hotBufferTtlHours: 48,
    hotBufferRetainDays: 7,
    hotBufferMaxEntries: 1,
    ...overrides,
  })
  let fuse = 0
  const audits = []
  const logs = []
  const buffer = createHotBuffer({
    store: { hotbuffer: table },
    search: { upsertHot: () => {}, removeHot: () => {} },
    cfg,
    embedder: embedder ?? { available: async () => false, model: 'none' },
    audit: { write: async (kind, detail, sessionId) => { audits.push({ kind, detail, sessionId }) } },
    logger: { info: (m) => logs.push(String(m)), warn: (m) => logs.push(`warn:${m}`) },
    onFuse: () => { fuse += 1 },
    restoreCheck,
  })
  return { buffer, table, cfg, fuse: () => fuse, audits, logs }
}

test('A9:sweep 不得删除 hidden L0(hidden 是遗忘区间的唯一元数据)', async () => {
  const { buffer, table } = makeBuffer()
  const now = Date.now()
  const old = new Date(now - 8 * DAY_MS).toISOString()
  const base = {
    sessionId: 's', workspaceId: '/x', turn: 1, startSeq: 1, endSeq: 2,
    content: 'x', digested: true, createdAt: old,
  }
  await table.put('hb_visible', { ...base, id: 'hb_visible' })
  await table.put('hb_hidden', { ...base, id: 'hb_hidden', hidden: true })
  await table.put('hb_hidden_dead', { ...base, id: 'hb_hidden_dead', hidden: true, deadLettered: true })

  await buffer.sweep(now)

  assert.equal(table.get('hb_visible'), undefined, '普通 digested L0 按 retainDays 删除')
  assert.ok(table.get('hb_hidden') !== undefined, 'hidden digested L0 必须保留')
  assert.ok(table.get('hb_hidden_dead') !== undefined, 'hidden 死信也不能删')
})

test('A9:hidden L0 不计入热缓冲保险丝的未消化计数;checkFuse 由调用方在登记后触发', async () => {
  const { buffer, table, fuse } = makeBuffer({ hotBufferMaxEntries: 1 })
  const now = new Date().toISOString()
  const base = {
    sessionId: 's', workspaceId: '/x', startSeq: 1, endSeq: 2,
    content: 'hidden', digested: false, hidden: true, createdAt: now,
  }
  await table.put('hb_h1', { ...base, id: 'hb_h1', turn: 1 })
  await table.put('hb_h2', { ...base, id: 'hb_h2', turn: 2 })

  await buffer.writeTurn({
    sessionId: 's', turn: 3, startSeq: 3, endSeq: 4, cwd: '/x',
    userTexts: ['hello'], assistantTexts: ['world'], toolCalls: [], thinkingTexts: [], truncated: false,
  }, { id: '/x', label: 'x' })

  // writeTurn 本身不再触发保险丝(此时本次回合还没登记 outbox,flush 会看不到它);
  // 调用方在 outbox.register 成功后调 checkFuse。只剩 1 条未消化 → 不触发。
  assert.equal(fuse(), 0, 'writeTurn 不再直接触发保险丝')
  buffer.checkFuse('s')
  assert.equal(fuse(), 0, '只有 1 条真正未消化的新 L0,不应触发保险丝')
  // 正对照:超过上限必须真的触发(否则上面两条只是"恒不调用"的假绿)。
  await table.put('hb_undigested_2', { ...base, hidden: false, id: 'hb_undigested_2', content: 'more', turn: 4 })
  buffer.checkFuse('s')
  assert.equal(fuse(), 1, '未消化 2 条 > 上限 1 → 触发一次')
})

// ── 长度合同:renderHotContent 截后不越界(原 truncateChars 在截断处另加 16 字符标记)──────

test('renderHotContent:超长回合截后长度 ≤ hotBufferTurnMaxChars(不再 +16),max-tokens 标记仍在', () => {
  const cfg = testConfig({ hotBufferTurnMaxChars: 200 })
  const pkg = {
    sessionId: 's', turn: 1, startSeq: 1, endSeq: 2,
    userTexts: ['短问题'],
    assistantTexts: ['A'.repeat(5000)],
    toolCalls: [], thinkingTexts: [], truncated: true,
  }
  const text = renderHotContent(pkg, cfg)
  const chars = Array.from(text).length
  // 旧实现 = slice(0, 200) + "…[截断,原 5016 字符]" = 216 > 200
  assert.ok(chars <= cfg.hotBufferTurnMaxChars, `截后长度恒 ≤ 上限,实际 ${chars} / 上限 ${cfg.hotBufferTurnMaxChars}`)
  assert.equal(chars, cfg.hotBufferTurnMaxChars, '纯 ASCII 正文应正好用满预算(省略号已算进 maxChars)')
  assert.ok(text.endsWith(TRUNCATION_NOTE), 'max-tokens 标记行留在结尾,不能被截掉')
  assert.ok(text.startsWith('[用户]\n短问题'), '分节骨架不变')
})

test('R8a(0.6.6):工具输出上限只对显式传参生效——整理输入瘦身,recall 展开原文仍是全文', () => {
  // 背景(docs/legacy/REVIEW.md R8):renderOriginal 同时供后台整理与 memory_recall 展开原文使用,
  // 全局截断会把"展开原文"一并破坏。所以上限只能由调用方显式传 opts 打开。
  const cfg = testConfig(undefined)
  const okBody = `${'ok-log-line\n'.repeat(2000)}OK-LOG-TAIL`
  const errBody = `${'e'.repeat(20000)}ERROR-SIGNATURE-AT-END`
  const pkg = {
    userTexts: ['跑一下构建'],
    assistantTexts: ['构建失败了,我先看日志'],
    thinkingTexts: [],
    truncated: false,
    toolCalls: [
      { callId: 'c1', name: 'bash', args: '{"cmd":"build"}', output: okBody, isError: false },
      { callId: 'c2', name: 'bash', args: '{"cmd":"install"}', output: errBody, isError: true },
    ],
  }
  // 不传 opts = 工具层 expandOriginal 的老口径:一个字都不截
  const full = renderOriginal(pkg, cfg)
  assert.ok(full.includes('OK-LOG-TAIL') && full.includes('ERROR-SIGNATURE-AT-END'), '默认不截工具输出')

  const slim = renderOriginal(pkg, cfg, { toolOutputMaxChars: 8000 })
  assert.ok(slim.length < 20_000, `整理输入应显著变短,实际 ${slim.length} / 全文 ${full.length}`)
  assert.ok(!slim.includes('OK-LOG-TAIL'), '成功输出按头部截短(结论/摘要在前)')
  assert.match(slim, /\[截断,原 \d+ 字符\]/, '截断要留标记,不能静默丢')
  assert.ok(slim.includes('跑一下构建') && slim.includes('构建失败了'), '用户/助手正文不截')
  assert.ok(slim.includes('ERROR-SIGNATURE-AT-END'), '失败调用的报错特征(常在日志尾部)要保留')
})

// ── R16(0.6.6):用户主动关掉提炼后,未消化 L0 副本要有上限 ─────────────────────

/** 一条超期的未消化 L0 副本(createdAt 200 小时前)。 */
async function putOldUndigested(table, id, nowMs = Date.now()) {
  const entry = {
    id, sessionId: 's', workspaceId: '/x', turn: 1, startSeq: 1, endSeq: 2,
    content: '旧回合原文', digested: false,
    createdAt: new Date(nowMs - 200 * 3_600_000).toISOString(),
  }
  await table.put(id, entry)
  return entry
}

test('R16(0.6.6):提炼关闭 + 未消化超期 + 会话日志可读回 → 删副本并留审计', async () => {
  const now = Date.now()
  const { buffer, table, audits } = makeBuffer(
    { extractEnabled: false, hotBufferUndigestedTtlHours: 168 },
    { restoreCheck: async () => true },
  )
  await putOldUndigested(table, 'hb_old', now)
  await buffer.sweep(now)
  assert.equal(table.get('hb_old'), undefined, '超期未消化副本删除(原文在会话日志里)')
  const dropped = audits.filter((a) => a.kind === 'hot-dropped-undigested')
  assert.equal(dropped.length, 1, JSON.stringify(audits))
  assert.match(dropped[0].detail, /提炼已关闭/, '审计要写明原因')
})

test('R16(0.6.6):会话日志读不回 → 保留并告警(可能是唯一副本)', async () => {
  const now = Date.now()
  const { buffer, table, audits, logs } = makeBuffer(
    { extractEnabled: false, hotBufferUndigestedTtlHours: 168 },
    { restoreCheck: async () => false },
  )
  await putOldUndigested(table, 'hb_keep', now)
  await buffer.sweep(now)
  assert.ok(table.get('hb_keep') !== undefined, '读不回必须保留,不能默认真删')
  assert.equal(audits.filter((a) => a.kind === 'hot-retained-undigested').length, 1, '保留要留审计')
  assert.equal(logs.filter((l) => l.startsWith('warn:')).length, 1, '要告警一行')
  // 周期清扫每 30 分钟一轮:同一进程内不反复刷审计/日志
  await buffer.sweep(now)
  assert.equal(audits.filter((a) => a.kind === 'hot-retained-undigested').length, 1, '只告警一次')
  assert.equal(logs.filter((l) => l.startsWith('warn:')).length, 1)
})

test('R16(0.6.6):提炼没关(服务临时降级)时,未消化超期也不删', async () => {
  const now = Date.now()
  const { buffer, table, audits } = makeBuffer(
    { extractEnabled: true, hotBufferUndigestedTtlHours: 168 },
    { restoreCheck: async () => true },
  )
  await putOldUndigested(table, 'hb_live', now)
  await buffer.sweep(now)
  assert.ok(table.get('hb_live') !== undefined, '服务降级期间不过期(提炼恢复后继续消化)')
  assert.equal(audits.length, 0, '不产生丢弃/保留审计(不是用户关掉提炼)')
})

test('R16(0.6.6):hotBufferUndigestedTtlHours=0 表示关掉该上限', async () => {
  const now = Date.now()
  const { buffer, table } = makeBuffer(
    { extractEnabled: false, hotBufferUndigestedTtlHours: 0 },
    { restoreCheck: async () => true },
  )
  await putOldUndigested(table, 'hb_nolimit', now)
  await buffer.sweep(now)
  assert.ok(table.get('hb_nolimit') !== undefined, '0 = 不删(维持旧行为)')
})

test('L0 写入按工作区分类落向量:公开两套、隐私只存内置(隐私不再整条跳过)', async () => {
  // 以前这里 `ws.isPrivate !== true` 直接把隐私 L0 的嵌入跳过——结果是隐私工作区
  // 连自己的热缓冲都搜不到。现在隐私只代表"不发外部",不代表"不嵌"。
  const upserts = []
  const table = memoryTable()
  const buffer = createHotBuffer({
    store: { hotbuffer: table },
    search: { upsertHot: (entry) => upserts.push(entry), removeHot: () => {} },
    cfg: testConfig({ hotBufferTtlHours: 48, hotBufferRetainDays: 7, hotBufferMaxEntries: 50 }),
    embedder: {
      available: async () => true,
      model: 'external-model',
      embedChunksFor: async (workspaceId, text) => (workspaceId === '/priv'
        ? [{ model: 'local-model', chunks: [{ text, embedding: [0, 1] }] }]
        : [
          { model: 'external-model', chunks: [{ text, embedding: [1, 0] }] },
          { model: 'local-model', chunks: [{ text, embedding: [0, 1] }] },
        ]),
    },
    audit: { write: async () => {} },
    logger: { info: () => {}, warn: () => {} },
  })
  const pkg = { sessionId: 's', userTexts: ['PUBLIC-TEXT'], assistantTexts: ['ok'], toolCalls: [], thinkingTexts: [], truncated: false }
  await buffer.writeTurn({ ...pkg, turn: 1, startSeq: 1, endSeq: 2, cwd: '/pub' }, { id: '/pub', label: 'pub' })
  await buffer.writeTurn({ ...pkg, turn: 2, startSeq: 3, endSeq: 4, cwd: '/priv', userTexts: ['PRIVATE-TEXT'] }, { id: '/priv', label: 'priv' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  const publicEntry = [...table.entries()].map(([, entry]) => entry).find((entry) => entry.workspaceId === '/pub')
  const privateEntry = [...table.entries()].map(([, entry]) => entry).find((entry) => entry.workspaceId === '/priv')
  assert.deepEqual(Object.keys(publicEntry.vectors).sort(), ['external-model', 'local-model'], '公开 L0 两套向量')
  assert.deepEqual(Object.keys(privateEntry.vectors), ['local-model'], '隐私 L0 只存内置')
  assert.ok(upserts.some((entry) => entry.id === privateEntry.id), '隐私 L0 也要同步进语料,否则本工作区检索不到')
})

test('L0 写入:没有 embedChunksFor 的旧嵌入器不再被兜底(写入必须带工作区,C2)', async () => {
  // 旧的三元分派会在 embedder 缺 embedChunksFor 时退回 embedChunks(text)——那一路没有
  // 工作区,隐私 L0 的正文就可能出站。现在入口只有 embedChunksFor:缺了它本轮就不写向量。
  const legacyCalls = []
  const table = memoryTable()
  const buffer = createHotBuffer({
    store: { hotbuffer: table },
    search: { upsertHot: () => {}, removeHot: () => {} },
    cfg: testConfig({ hotBufferMaxEntries: 50 }),
    embedder: {
      available: async () => true,
      model: 'legacy-model',
      embedChunks: async (text) => {
        legacyCalls.push(text)
        return [{ text, embedding: [1, 0] }]
      },
    },
    audit: { write: async () => {} },
    logger: { info: () => {}, warn: () => {} },
    onFuse: () => {},
  })
  await buffer.writeTurn({
    sessionId: 's', turn: 1, startSeq: 1, endSeq: 2, cwd: '/pub',
    userTexts: ['LEGACY-TEXT'], assistantTexts: ['ok'], toolCalls: [], thinkingTexts: [], truncated: false,
  }, { id: '/pub', label: 'pub' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(legacyCalls, [], '没有工作区参数的旧入口不得被调用')
  const [entry] = [...table.entries()].map(([, value]) => value)
  assert.equal(entry.vectors, undefined, '本轮不写向量:缺的那套由重嵌入补齐')
})
