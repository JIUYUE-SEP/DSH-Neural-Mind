/**
 * 召回试验台回归(task-5):
 *  - 现行语料只有主题笔记与未消化 L0 热缓冲:笔记走 renderNoteHit,热缓冲按 inject-render.js
 *    真实 renderHit 渲染;budgetAdmission 单轮/会话上限逐条生效并标 included / previewSkip;
 *    preview.lines 只收 included;旧事件/未决/律法/SOUL 即使混进诊断也不出现;
 *  - notes 分支复用同一 budgetAdmission,高证据/staged 仅会话上限豁免;
 *  - 只读诊断只判定不写库(notes / hotbuffer 内容不变);
 *  - 无时间窗第一遍 workspaceOnly 同域优先,可注入集合为空才回退全池;重排阈值整题拦截不回退;
 *    时间窗查询传 timeWindowLane 且不走同域优先;
 *  - 律法常驻预算预演(planRuleResidency)与 sections.js 真实读时过滤同口径(隐私/停用工作区)。
 * 全部只读替身/临时内存表,不碰真实库、不启动真实 DSH。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMemoriesHandlers } from '../lib/api/memories.js'
import { INJECT_WRAPPER_HEADER } from '../lib/admission.js'
import { renderHit } from '../lib/inject-render.js'
import { TIME_LEGEND_LINE } from '../lib/inject-assemble.js'
import { renderNoteHit } from '../lib/notes-render.js'
import { makeExcerpt } from '../lib/text.js'
import { registerRules, RULE_SECTION } from '../lib/sections.js'
import { createTestSearch as createSearch, lexicalChunks, lexicalEmbedder, memoryTable, testConfig, withVectors } from './helpers.mjs'

const ROOT = { session: { header: { origin: 'root' } } }
const logger = { info: () => {} }

/** 未消化 L0 热缓冲夹具:现行非笔记语料。 */
function hotRecord(id, over = {}) {
  return {
    id,
    sessionId: 'sess-other',
    workspaceId: 'ws-a',
    workspaceLabel: 'repo-a',
    turn: 1,
    startSeq: 1,
    endSeq: 2,
    content: `正文 ${id}`,
    digested: false,
    createdAt: '2026-12-19T00:00:00.000Z',
    ...over,
  }
}

function noteRecord(id, over = {}) {
  const title = over.title ?? `主题 ${id}`
  const scopeNote = over.scopeNote ?? '范围说明'
  const blocks = over.blocks ?? [{ id: 'b1', role: 'summary', text: `${id} 的当前结论` }]
  return {
    id,
    kind: 'note',
    scope: 'workspace',
    scopeId: 'ws-a',
    workspaceId: 'ws-a',
    workspaceLabel: 'repo-a',
    title,
    scopeNote,
    blocks,
    content: `【${title}】\n范围：${scopeNote}\n${blocks.map((block) => block.text).join('\n')}`,
    topic: title,
    sourceCaptureIds: [],
    revision: 1,
    vectorsRevision: 1,
    status: 'active',
    source: 'unknown',
    importance: 6,
    confidence: 0.8,
    eventTime: '2026-12-19T01:00:00.000Z',
    createdAt: '2026-12-19T01:00:00.000Z',
    updatedAt: '2026-12-19T02:00:00.000Z',
    evidence: [],
    sessionId: '',
    hidden: false,
    ...over,
  }
}

function hitOf(record, over = {}) {
  return {
    id: record.id,
    ref: 'mem',
    record,
    score: 0.9,
    relevance: 0.9,
    parts: { evidence: 1, E: 1 },
    hitChunkCount: 1,
    hitChunkText: record.content,
    ...over,
  }
}

function makeStore() {
  return {
    memories: memoryTable(),
    hotbuffer: memoryTable(),
    notes: memoryTable(),
    captures: memoryTable(),
    outbox: memoryTable(),
    audit: memoryTable(),
  }
}

/** 诊断替身:按调用次序返回 hitsByCall(或固定 hits 形状),记录每遍请求参数。 */
function stubEnv({ cfg = testConfig({ excerptChars: 40, injectMaxChars: 1500, sessionInjectMaxChars: 6000 }), hitsByCall, hits, store } = {}) {
  const storeObj = store ?? makeStore()
  const calls = []
  let index = 0
  const search = {
    diagnose: async (opts) => {
      calls.push(opts)
      const list = typeof hitsByCall === 'function' ? hitsByCall(opts, index) : (hits ?? [])
      index += 1
      if (list === null) return null
      return {
        hits: list,
        vectorIds: list.map((hit) => hit.id),
        cos: Object.fromEntries(list.map((hit, i) => [hit.id, 0.9 - i * 0.05])),
        vectorRan: true,
        poolSize: list.length,
        coldStart: false,
        gate: { enabled: false },
        rerank: null,
        vectorModel: 'lex-test',
      }
    },
    upsertMemory: () => {},
  }
  const rankCfg = { ...cfg.decay, ...cfg.scoring }
  const handlers = createMemoriesHandlers({
    ctx: { get: () => undefined }, cfg, rankCfg, store: storeObj, search,
    audit: { write: async () => {} }, logger, ops: undefined, embedder: undefined, curation: undefined,
  })
  return { handlers, calls, store: storeObj, cfg, rankCfg }
}

// ── 单轮/会话预算与真实渲染 ────────────────────────────────────────────────────

test('recallPreview:热缓冲按真实 budgetAdmission 计单轮预算,超限标 included:false 且不进 preview.lines', async () => {
  // 按真实 renderHit(含绝对时间/时区)算第一条的字符账;单轮上限只够第一条,
  // 第二条仍留在 hits(可解释为什么没注入),但 preview.lines 只收 included。
  const now = new Date().toISOString()
  const first = hotRecord('hb_fit', { content: 'A', workspaceId: 'ws-a', workspaceLabel: 'a', createdAt: now })
  const second = hotRecord('hb_over', { content: 'B', workspaceId: 'ws-a', workspaceLabel: 'a', createdAt: now })
  const probeCfg = testConfig({ excerptChars: 40 })
  const probeSearch = { excerptFor: (hit) => hit.record.content }
  const fitLine = renderHit(hitOf(first, { ref: 'hot' }), { currentSessionId: '', current: { workspaceId: 'ws-a' }, cfg: probeCfg, queryTokens: [], search: probeSearch })
  const firstAddition = fitLine.text.length + 2
  const cfg = testConfig({
    excerptChars: 40,
    injectMaxChars: INJECT_WRAPPER_HEADER.length + 2 + TIME_LEGEND_LINE.length + 1 + firstAddition,
    sessionInjectMaxChars: 6000,
  })
  const env = stubEnv({ cfg, hits: [hitOf(first, { ref: 'hot' }), hitOf(second, { ref: 'hot' })] })
  const body = await env.handlers.recallPreview({ query: '预算', workspaceId: 'ws-a', limit: 5 })

  assert.equal(body.ok, true)
  assert.equal(body.hits.length, 2)
  const fit = body.hits.find((row) => row.id === 'hb_fit')
  const over = body.hits.find((row) => row.id === 'hb_over')
  assert.equal(fit.included, true)
  assert.equal(fit.previewSkip, null)
  assert.equal(over.included, false)
  assert.equal(over.previewSkip, 'single-turn-budget', '热缓冲同样受单轮预算约束,超限不进 preview.lines')

  assert.equal(body.preview.lines.length, 1, 'preview.lines 只含真正 included 的行')
  assert.match(body.preview.lines[0], /^- \[a · \d{4}-\d{2}-\d{2} \d{2}:\d{2} \(UTC[+-][^)]+\)\] 就在刚才\(另一个会话里\):「A」$/)
  assert.equal(body.preview.lines.some((line) => line.includes('「B」')), false)
  assert.equal(body.preview.chars, body.preview.header.length + 2 + body.timeLegend.length + 1 + body.preview.lines.reduce((sum, line) => sum + line.length + 1, 0))
  assert.equal(body.timeLegend, TIME_LEGEND_LINE)
  assert.equal(body.fallback.attempted, false, '第一遍已有可注入命中 → 不回退全池')
  assert.equal(env.calls.length, 1)
  assert.equal(env.calls[0].workspaceOnly, true)
  assert.equal(body.approximations.sessionUsedChars, 0, '返回保留会话 usedChars 从 0 起的近似说明')
})

test('recallPreview:会话预算用尽后仅高证据(parts.evidence>=1.2)热缓冲豁免;单轮上限照常生效', async () => {
  const now = new Date().toISOString()
  const base = { workspaceId: 'ws-a', workspaceLabel: 'a', createdAt: now }
  const normal1 = hotRecord('hb_n1', { ...base, content: 'N1' })
  const normal2 = hotRecord('hb_n2', { ...base, content: 'N2' })
  const high = hotRecord('hb_high', { ...base, content: 'N4' })
  const justBelow = hotRecord('hb_below', { ...base, content: 'N5' })

  // 按真实 renderHit(含绝对时间/时区)算单条账;会话上限只够 normal1 + 5 字符余量。
  const probeCfg = testConfig({ excerptChars: 40 })
  const probeSearch = { excerptFor: (hit) => hit.record.content }
  const firstLine = renderHit(hitOf(normal1, { ref: 'hot' }), { currentSessionId: '', current: { workspaceId: 'ws-a' }, cfg: probeCfg, queryTokens: [], search: probeSearch })
  const firstAddition = firstLine.text.length + 2
  const cfg = testConfig({
    excerptChars: 40,
    injectMaxChars: INJECT_WRAPPER_HEADER.length + 250,
    sessionInjectMaxChars: INJECT_WRAPPER_HEADER.length + 2 + TIME_LEGEND_LINE.length + 1 + firstAddition + 5,
  })
  const env = stubEnv({
    cfg,
    hits: [
      hitOf(normal1, { ref: 'hot', parts: { evidence: 1, E: 0 } }),
      hitOf(normal2, { ref: 'hot', parts: { evidence: 1, E: 0 } }),
      hitOf(high, { ref: 'hot', parts: { evidence: 1.2, E: 1.2 } }),
      hitOf(justBelow, { ref: 'hot', parts: { evidence: 1.19, E: 1.19 } }),
    ],
  })
  const body = await env.handlers.recallPreview({ query: '会话预算', workspaceId: 'ws-a', limit: 5 })
  const row = (id) => body.hits.find((hit) => hit.id === id)
  assert.equal(row('hb_n1').included, true)
  assert.equal(row('hb_n1').previewSkip, null)
  assert.equal(row('hb_n2').included, false)
  assert.equal(row('hb_n2').previewSkip, 'session-budget')
  assert.equal(row('hb_high').included, true, 'parts.evidence >= 1.2 仅在会话上限用尽后豁免')
  assert.equal(row('hb_below').included, false)
  assert.equal(row('hb_below').previewSkip, 'session-budget', '1.19 未达高证据阈值,不豁免')
  assert.equal(body.preview.lines.length, 2, 'preview.lines 只含 included 行')
  assert.ok(body.preview.lines[0].includes('「N1」') && body.preview.lines[1].includes('「N4」'), '保持命中顺序')
  assert.equal(body.preview.lines.join('\n').includes('「N2」') || body.preview.lines.join('\n').includes('「N5」'), false)

  // 单轮上限不受高证据豁免:单轮预算不够时同样被挡。
  const tight = testConfig({
    excerptChars: 40,
    injectMaxChars: INJECT_WRAPPER_HEADER.length + 10,
    sessionInjectMaxChars: 6000,
  })
  const tightEnv = stubEnv({
    cfg: tight,
    hits: [
      hitOf(high, { ref: 'hot', parts: { evidence: 1.5, E: 1.5 } }),
    ],
  })
  const tightBody = await tightEnv.handlers.recallPreview({ query: '单轮预算', workspaceId: 'ws-a', limit: 5 })
  assert.equal(tightBody.hits.every((hit) => hit.included === false && hit.previewSkip === 'single-turn-budget'), true)
  assert.deepEqual(tightBody.preview.lines, [])
})

test('recallPreview:notes 分支复用同一 budgetAdmission(单轮/会话上限与高证据豁免不再手写漂移)', async () => {
  const note = noteRecord('n_billing', { title: '计费偏好', scopeNote: '只记偏好', blocks: [{ id: 'b1', role: 'summary', text: '偏好月结。' }] })
  const highNote = noteRecord('n_high', { title: '高证据笔记', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '反复印证过的结论。' }] })
  const lowNote = noteRecord('n_low', { title: '低证据笔记', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '证据不足的结论。' }] })
  const hit = (record, evidence = 1) => hitOf(record, { parts: { evidence, E: evidence } })

  const rendered = renderNoteHit(hit(note), { fullMaxChars: 800, maxChars: Infinity })
  const addition = rendered.text.length + 2
  const cfg = testConfig({
    excerptChars: 800,
    injectMaxChars: INJECT_WRAPPER_HEADER.length + 2 + TIME_LEGEND_LINE.length + 1 + addition * 4,
    sessionInjectMaxChars: INJECT_WRAPPER_HEADER.length + 2 + TIME_LEGEND_LINE.length + 1 + addition + 3,
  })
  const store = makeStore()
  await store.notes.put(note.id, note)
  await store.notes.put(highNote.id, highNote)
  await store.notes.put(lowNote.id, lowNote)
  const env = stubEnv({
    cfg,
    store,
    hits: [hit(note, 1), hit(lowNote, 1.19), hit(highNote, 1.2)],
  })
  const body = await env.handlers.recallPreview({ query: '计费偏好', workspaceId: 'ws-a', limit: 5 })
  const row = (id) => body.hits.find((item) => item.id === id)
  assert.equal(row('n_billing').included, true)
  assert.equal(row('n_billing').notePreview.included, true)
  assert.equal(row('n_billing').previewSkip, null)
  assert.equal(row('n_low').included, false)
  assert.equal(row('n_low').notePreview.included, false, '旧 notePreview.included 字段保持')
  assert.equal(row('n_low').previewSkip, 'session-budget')
  assert.equal(row('n_high').included, true)
  assert.equal(row('n_high').previewSkip, null, 'notes 同样按 parts.evidence >= 1.2 豁免会话上限')
  assert.deepEqual(body.preview.lines, [`- ${renderNoteHit(hit(note), { fullMaxChars: 800, maxChars: 800 }).text}`, `- ${renderNoteHit(hit(highNote), { fullMaxChars: 800, maxChars: 800 }).text}`])

  // 单轮上限:notes 同样丢整条,标 single-turn-budget 且不进 preview.lines。
  const tight = testConfig({ excerptChars: 800, injectMaxChars: INJECT_WRAPPER_HEADER.length + 5, sessionInjectMaxChars: 6000 })
  const tightEnv = stubEnv({ cfg: tight, store, hits: [hit(note)] })
  const tightBody = await tightEnv.handlers.recallPreview({ query: '计费偏好', workspaceId: 'ws-a', limit: 5 })
  assert.equal(tightBody.hits[0].included, false)
  assert.equal(tightBody.hits[0].notePreview.included, false)
  assert.equal(tightBody.hits[0].previewSkip, 'single-turn-budget')
  assert.deepEqual(tightBody.preview.lines, [])
})

// ── 退役旧种类 / 只读无副作用 ──────────────────────────────────────────────────

test('recallPreview:旧式事件/未决/律法/SOUL 与 hidden 即使从诊断混入也不出现在 hits/preview', async () => {
  const cfg = testConfig({ excerptChars: 40, injectMaxChars: 1500, sessionInjectMaxChars: 6000 })
  const store = makeStore()
  const retired = [
    ['m_retired_event', 'event', '泄露正文 旧事件'],
    ['m_retired_pending', 'pending', '泄露正文 旧未决'],
    ['m_retired_rule', 'rule', '泄露正文 旧律法'],
    ['m_retired_soul', 'soul', '泄露正文 旧 SOUL 提议'],
  ].map(([id, kind, content]) => hitOf({
    id, kind, content, source: 'user', importance: 5, confidence: 0.9, eventTime: '2026-12-19T00:00:00.000Z',
    workspaceId: 'ws-a', workspaceLabel: 'a', sessionId: 's-old', evidence: [], status: 'active', createdAt: '2026-12-19T00:00:00.000Z',
  }))
  const hiddenNote = noteRecord('n_hidden', { hidden: true, title: '隐藏笔记', blocks: [{ id: 'b1', role: 'summary', text: '泄露正文 隐藏笔记' }] })
  const hiddenHot = hotRecord('hb_hidden', { hidden: true, content: '泄露正文 隐藏热缓冲' })
  const env = stubEnv({
    cfg,
    store,
    hits: [...retired, hitOf(hiddenNote), hitOf(hiddenHot, { ref: 'hot' })],
  })
  const body = await env.handlers.recallPreview({ query: '旧记录', workspaceId: 'ws-a', limit: 5 })
  assert.equal(body.ok, true)
  assert.deepEqual(body.hits, [], '退役旧种类与 hidden 不生成行')
  assert.deepEqual(body.preview.lines, [], '也不进入预览行')
  const serialized = JSON.stringify(body)
  assert.equal(serialized.includes('泄露正文'), false, '正文不得借预览泄出')
  assert.equal(serialized.includes('m_retired_') || serialized.includes('n_hidden') || serialized.includes('hb_hidden'), false, 'id 也不得泄出')
})

// ── 同工作区优先 / 回退全池 / 时间窗 ─────────────────────────────────────────────

async function realSearchEnv({ notes = [], hot = [], cfgOver = {} }) {
  const cfg = testConfig({
    privateWorkspaces: [],
    disabledWorkspaces: [],
    excerptChars: 60,
    injectMaxChars: 1500,
    sessionInjectMaxChars: 6000,
    ...cfgOver,
  })
  const rankCfg = { ...cfg.decay, ...cfg.scoring }
  const embedder = lexicalEmbedder()
  const search = createSearch({ cfg, rankCfg, embedder, logger })
  const storedNotes = notes.map((record) => withVectors(record, embedder.model, lexicalChunks(record.content)))
  const storedHot = hot.map((record) => withVectors(record, embedder.model, lexicalChunks(record.content)))
  const calls = []
  const original = search.diagnose
  search.diagnose = async (opts) => {
    calls.push(opts)
    return original(opts)
  }
  const store = makeStore()
  for (const record of storedNotes) await store.notes.put(record.id, record)
  for (const record of storedHot) await store.hotbuffer.put(record.id, record)
  search.rebuild([], storedHot, storedNotes)
  const handlers = createMemoriesHandlers({
    ctx: { get: () => undefined }, cfg, rankCfg, store, search,
    audit: { write: async () => {} }, logger, ops: undefined, embedder, curation: undefined,
  })
  return { handlers, calls, cfg, store, search }
}

test('recallPreview:只读诊断不写库(主题笔记与热缓冲在预览前后原样保留)', async () => {
  const note = noteRecord('n_readonly', {
    title: '只读诊断偏好', scopeNote: '仅用于试验台', blocks: [{ id: 'b1', role: 'summary', text: '偏好 pnpm 月结' }],
  })
  const hot = hotRecord('hb_readonly', {
    content: '只读诊断 热缓冲 部署 流程 pnpm', workspaceId: 'ws-a', workspaceLabel: 'repo-a', sessionId: 'sess-hot',
    createdAt: new Date().toISOString(),
  })
  const env = await realSearchEnv({ notes: [note], hot: [hot] })
  const noteBefore = structuredClone(await env.store.notes.get(note.id))
  const hotBefore = structuredClone(await env.store.hotbuffer.get(hot.id))
  const body = await env.handlers.recallPreview({ query: '只读诊断 偏好 pnpm 部署 流程', workspaceId: 'ws-a', limit: 5 })
  assert.equal(body.ok, true, JSON.stringify(body))
  assert.ok(body.hits.some((hit) => hit.id === 'n_readonly'), '主题笔记正常参与预览')
  assert.ok(body.hits.some((hit) => hit.id === 'hb_readonly'), '热缓冲正常参与预览')
  assert.ok(body.preview.lines.length >= 1)
  assert.deepEqual(await env.store.notes.get(note.id), noteBefore, '预览不得改写主题笔记(版本/向量/正文)')
  assert.deepEqual(await env.store.hotbuffer.get(hot.id), hotBefore, '预览不得改写热缓冲')
})

test('recallPreview:无时间窗查询第一遍 workspaceOnly 同域优先,跨工作区笔记不进 hits/preview', async () => {
  const content = 'pnpm 工作区 依赖 锁定 流程'
  const same = noteRecord('n_same', {
    title: '同域部署', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: content }],
    workspaceId: 'A:/repo/a', scopeId: 'A:/repo/a', workspaceLabel: 'repo-a',
  })
  const other = noteRecord('n_other', {
    title: '异地部署', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: content }],
    workspaceId: 'A:/repo/b', scopeId: 'A:/repo/b', workspaceLabel: 'repo-b',
  })
  const env = await realSearchEnv({ notes: [same, other] })
  const body = await env.handlers.recallPreview({ query: 'pnpm 工作区 依赖 锁定', workspaceId: 'A:/repo/a', limit: 5 })
  assert.equal(body.ok, true, JSON.stringify(body))
  assert.deepEqual(body.hits.map((hit) => hit.id), ['n_same'], '真实第一遍同域优先:跨工作区笔记被可见性边界过滤')
  assert.equal(body.hits[0].included, true)
  assert.equal(body.fallback.attempted, false, '第一遍有可注入命中 → 不回退全池')
  assert.equal(env.calls.length, 1)
  assert.equal(env.calls[0].workspaceOnly, true, '第一遍必须传 workspaceOnly')
  assert.equal(body.preview.lines.some((line) => line.includes('n_other')), false)
})

test('recallPreview:第一遍无可注入命中时回退全池(第二遍 coldStartTighten:false、复用 queryReuse),跨工作区带来源标注', async () => {
  const content = 'pnpm 工作区 依赖 锁定 流程'
  // 主题笔记只在所属工作区可见;能跨工作区被全池回退拿到的是未消化 L0 热缓冲。
  const other = hotRecord('hb_other', {
    content, workspaceId: 'A:/repo/b', workspaceLabel: 'repo-b',
  })
  const env = await realSearchEnv({ hot: [other] })
  const body = await env.handlers.recallPreview({ query: 'pnpm 工作区 依赖 锁定', workspaceId: 'A:/repo/a', limit: 5 })
  assert.equal(body.ok, true, JSON.stringify(body))
  assert.deepEqual(body.hits.map((hit) => hit.id), ['hb_other'], '同域没有可注入命中 → 回退全池拿到跨工作区热缓冲')
  assert.equal(body.hits[0].included, true)
  assert.ok(body.preview.lines[0].includes('来自「repo-b」'), `跨工作区来源标注与 renderHit 同口径:${body.preview.lines[0]}`)
  assert.deepEqual(body.fallback, { attempted: true, used: true })
  assert.equal(env.calls.length, 2, '第一遍 + 回退全池各一次只读诊断')
  assert.equal(env.calls[0].workspaceOnly, true)
  assert.equal('workspaceOnly' in env.calls[1], false, '第二遍全池不限制同域')
  assert.equal(env.calls[1].coldStartTighten, false, '回退遍不套冷启动收紧')
  assert.notEqual(env.calls[0].reuse, null)
  assert.equal(env.calls[0].reuse, env.calls[1].reuse, '两遍共用同一查询向量缓存对象')
})

test('recallPreview:第一遍有原始命中但全被预算/准入挡掉(可注入集合为空)同样回退全池;重排阈值整题拦截则不回退', async () => {
  const now = new Date().toISOString()
  const base = { workspaceId: 'ws-a', workspaceLabel: 'a', createdAt: now }
  const long = hotRecord('hb_long', { ...base, content: 'L'.repeat(40) })
  const short = hotRecord('hb_short', { ...base, content: 'S' })
  const probeCfg = testConfig({ excerptChars: 30 })
  const probeSearch = {
    excerptFor: (hit, tokens) => (hit.record.content.length <= 30 ? hit.record.content : makeExcerpt(hit.record.content, tokens, 30)),
  }
  const renderedShort = renderHit(hitOf(short, { ref: 'hot' }), { currentSessionId: '', current: { workspaceId: 'ws-a' }, cfg: probeCfg, queryTokens: [], search: probeSearch })
  const shortAddition = renderedShort.text.length + 2
  const cfg = testConfig({
    excerptChars: 30,
    injectMaxChars: INJECT_WRAPPER_HEADER.length + 2 + TIME_LEGEND_LINE.length + 1 + shortAddition + 2,
    sessionInjectMaxChars: 6000,
  })
  const store = makeStore()
  const env = stubEnv({
    cfg,
    store,
    hitsByCall: (_opts, index) => (index === 0 ? [hitOf(long, { ref: 'hot' })] : [hitOf(short, { ref: 'hot' })]),
  })
  const body = await env.handlers.recallPreview({ query: '回退', workspaceId: 'ws-a', limit: 5 })
  assert.equal(body.ok, true)
  assert.equal(env.calls.length, 2, '第一遍可注入集合为空 → 第二遍全池回退')
  assert.equal(body.fallback.attempted, true)
  assert.equal(body.fallback.used, true)
  const longRow = body.hits.find((hit) => hit.id === 'hb_long')
  const shortRow = body.hits.find((hit) => hit.id === 'hb_short')
  assert.equal(longRow.included, false, '第一遍超单轮预算的候选留在 hits 里带原因')
  assert.equal(longRow.previewSkip, 'single-turn-budget')
  assert.equal(shortRow.included, true, '回退遍命中进入 preview')
  assert.deepEqual(body.preview.lines.length, 1)
  assert.ok(body.preview.lines[0].includes('「S」'))

  // 重排最小注入阈值整题拦截(reuse.injectGate.blocked=true):真实注入不回退,预览同样不回退。
  const blockedCalls = []
  const blocked = createMemoriesHandlers({
    ctx: { get: () => undefined }, cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, store: makeStore(),
    search: {
      diagnose: async (opts) => {
        blockedCalls.push(opts)
        opts.reuse.injectGate = { blocked: true, threshold: 0.001, topRelevance: 0.0005 }
        return { hits: [], vectorIds: ['x'], cos: {}, vectorRan: true, poolSize: 1, coldStart: false, gate: null, rerank: null }
      },
      upsertMemory: () => {},
    },
    audit: { write: async () => {} }, logger, ops: undefined, embedder: undefined, curation: undefined,
  })
  const blockedBody = await blocked.recallPreview({ query: '阈值拦截', workspaceId: 'ws-a', limit: 5 })
  assert.equal(blockedBody.ok, true)
  assert.equal(blockedCalls.length, 1, '未达阈值被整题拦截 → 不得回退全池绕过')
  assert.equal(blockedBody.fallback.attempted, false)
  assert.deepEqual(blockedBody.hits, [])
  assert.deepEqual(blockedBody.preview.lines, [])
})

test('recallPreview:回退全池第二遍返回 null 或 unavailable 时明确报不可用,不伪装成成功 0 命中', async () => {
  // ① 第二遍诊断返回 null(意外异常/诊断失败):错的是回退遍,整条预览必须 ok:false。
  const nullEnv = stubEnv({ hitsByCall: (_opts, index) => (index === 0 ? [] : null) })
  const nullBody = await nullEnv.handlers.recallPreview({ query: '跨域 检索', workspaceId: 'ws-a', limit: 5 })
  assert.equal(nullEnv.calls.length, 2, '首遍空集触发全池回退')
  assert.equal(nullBody.ok, false, '回退遍失败不得报告成功空结果')
  assert.match(nullBody.error, /记忆检索不可用/)
  assert.match(nullBody.error, /语义检索必须有 embedding 和本地重排模型/)
  assert.equal(Object.hasOwn(nullBody, 'hits'), false)

  // ② 第二遍返回结构化 unavailable(远端候选出现但重排忙/超时):透传不可用原因,不返回另一套结果。
  const calls = []
  const cfg = testConfig({})
  const handlers = createMemoriesHandlers({
    ctx: { get: () => undefined }, cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, store: makeStore(),
    search: {
      diagnose: async (opts) => {
        calls.push(opts)
        if (calls.length === 1) return { hits: [], vectorIds: [], cos: {}, vectorRan: true, poolSize: 0, coldStart: false, gate: { enabled: true, kind: 'rerank', threshold: 0.001 }, rerank: null, vectorModel: 'lex-test' }
        return {
          hits: [], vectorIds: ['m_remote'], cos: { m_remote: 0.8 }, cosExact: { m_remote: 0.8 }, vectorRan: true, poolSize: 1,
          coldStart: false, gate: { enabled: true, kind: 'rerank', threshold: 0.001 }, rerank: { applied: false, reason: 'rerank-failed' },
          unavailable: { kind: 'rerank', code: 'rerank-failed', reason: '本地重排本轮超时、忙或调用失败' },
        }
      },
      upsertMemory: () => {},
    },
    audit: { write: async () => {} }, logger, ops: undefined, embedder: undefined, curation: undefined,
  })
  const unavailableBody = await handlers.recallPreview({ query: '跨域 检索', workspaceId: 'ws-a', limit: 5 })
  assert.equal(calls.length, 2)
  assert.equal(unavailableBody.ok, false)
  assert.equal(unavailableBody.unavailable.code, 'rerank-failed')
  assert.match(unavailableBody.error, /本地重排本轮超时、忙或调用失败/)
  assert.match(unavailableBody.error, /不会回退余弦或字面匹配/)
  assert.equal(Object.hasOwn(unavailableBody, 'hits'), false)
  assert.equal(Object.hasOwn(unavailableBody, 'preview'), false)
})

test('recallPreview:时间指代查询(parseTimeReference)传 timeWindowLane、不走同域优先也不回退', async () => {
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  yesterday.setHours(12, 0, 0, 0)
  const ts = yesterday.toISOString()
  const env = await realSearchEnv({
    hot: [hotRecord('hb_cross_yesterday', {
      content: '昨天 部署 依赖 锁定 流程 进展', workspaceId: 'A:/repo/b', workspaceLabel: 'repo-b',
      eventTime: ts, createdAt: ts,
    })],
  })
  const body = await env.handlers.recallPreview({ query: '昨天 部署 依赖 锁定 流程 进展', workspaceId: 'A:/repo/a', limit: 5 })
  assert.equal(body.ok, true, JSON.stringify(body))
  assert.equal(env.calls.length, 1, '时间窗查询天然跨项目:一遍全池,不回退')
  assert.equal('workspaceOnly' in env.calls[0], false, '时间窗查询不得传 workspaceOnly')
  assert.equal(Number.isFinite(env.calls[0].timeWindowLane?.from), true)
  assert.equal(Number.isFinite(env.calls[0].timeWindowLane?.to), true)
  assert.ok(env.calls[0].timeWindowLane.to >= env.calls[0].timeWindowLane.from)
  assert.equal(body.fallback.attempted, false)
  assert.ok(body.hits.some((hit) => hit.id === 'hb_cross_yesterday'), '时间窗查询能拿到跨工作区热缓冲')
  assert.equal(body.hits.find((hit) => hit.id === 'hb_cross_yesterday').included, true)
  assert.ok(body.preview.lines.some((line) => line.includes('来自「repo-b」')))
})

// ── 同一批跨任务:律法常驻预演与真实渲染同口径(fix-rules-privacy 同步) ────────────

function ruleRecord(id, content, over = {}) {
  return {
    id, content, kind: 'rule', source: 'assistant', stagedBy: 'model', importance: 6, confidence: 0.7,
    eventTime: '2026-12-01T00:00:00.000Z', workspaceId: '/repo/public', sessionId: 's-rule',
    evidence: [], status: 'active', createdAt: '2026-12-01T00:00:00.000Z', ...over,
  }
}

function captureRulesCtx() {
  const sections = []
  const ctx = {
    get: () => undefined,
    inject: (deps, fn) => {
      fn({ systemPrompt: { section: (def) => { sections.push(def); return () => {} } } })
      return { dispose: async () => {} }
    },
    on: () => () => {},
  }
  return { ctx, sections }
}

test('planRuleResidency 与 registerRules 真实渲染同口径:隐私/停用工作区的 active 律法不算常驻、不挤占预算', async () => {
  const baseCfg = testConfig({ privateWorkspaces: ['/repo/secret'], disabledWorkspaces: ['/repo/off'] })
  const cfg = { ...baseCfg, curation: { ...(baseCfg.curation ?? {}), ruleBudgetChars: 600 } }
  const store = makeStore()
  await store.memories.put('r_public', ruleRecord('r_public', '公开区律法:提交前先跑测试', { createdAt: '2026-12-01T00:00:00.000Z' }))
  await store.memories.put('r_unknown', ruleRecord('r_unknown', '旧记录律法:无工作区', { workspaceId: '(unknown)', createdAt: '2026-12-02T00:00:00.000Z' }))
  await store.memories.put('r_private', ruleRecord('r_private', '隐私区律法:银行经理叫张明', { workspaceId: '/repo/secret', createdAt: '2026-12-09T00:00:00.000Z' }))
  await store.memories.put('r_private_sub', ruleRecord('r_private_sub', '隐私子目录律法:房贷额度', { workspaceId: '/repo/secret/sub', createdAt: '2026-12-08T00:00:00.000Z' }))
  await store.memories.put('r_disabled', ruleRecord('r_disabled', '停用区律法:旧项目口令', { workspaceId: '/repo/off', createdAt: '2026-12-07T00:00:00.000Z' }))

  const handlers = createMemoriesHandlers({
    ctx: { get: () => undefined }, cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, store,
    search: { upsertMemory: () => {} }, audit: { write: async () => {} }, logger, ops: undefined, embedder: undefined, curation: undefined,
  })
  const listed = await handlers.list({ scope: 'rule', limit: 50 })
  const budget = listed.ruleBudget
  const expectedUsed = '- 公开区律法:提交前先跑测试'.length + '- 旧记录律法:无工作区'.length
  const residentOf = new Map(listed.rows.map((row) => [row.id, row.resident === true]))
  assert.equal(residentOf.get('r_public'), true, '公开工作区律法常驻')
  assert.equal(residentOf.get('r_unknown'), true, '旧无工作区律法常驻')
  assert.equal(residentOf.get('r_private'), false, '隐私工作区 active 律法不算常驻')
  assert.equal(residentOf.get('r_private_sub'), false, '隐私子目录 active 律法不算常驻')
  assert.equal(residentOf.get('r_disabled'), false, '停用工作区 active 律法不算常驻')
  assert.equal(budget.totalActive, 2, 'totalActive 与真实 activeRules() 同口径(不含隐私/停用)')
  assert.equal(budget.residentCount, 2)
  assert.equal(budget.used, expectedUsed)
  assert.equal(budget.overflowCount, 0)

  const host = captureRulesCtx()
  const rules = registerRules({ ctx: host.ctx, store, cfg, logger, audit: { write: async () => {} } })
  try {
    const text = host.sections.find((item) => item.name === RULE_SECTION).text(ROOT)
    assert.ok(text.includes('公开区律法:提交前先跑测试'))
    assert.ok(text.includes('旧记录律法:无工作区'))
    assert.equal(text.includes('隐私区律法'), false)
    assert.equal(text.includes('停用区律法'), false)
    assert.equal(rules.count(), budget.totalActive, '真实计数 === 预演 totalActive')
    const renderedLines = text.split('\n').filter((line) => line.startsWith('- '))
    assert.equal(renderedLines.length, budget.residentCount, '真实常驻行数 === 预演 residentCount')
    assert.equal(renderedLines.reduce((sum, line) => sum + line.length, 0), budget.used, '真实常驻字数 === 预演 used')
  } finally {
    rules.dispose()
  }

  // 预算收紧:更新的隐私/停用律法不得先占预算,把公开律法挤成溢出。
  const tightCfg = { ...cfg, curation: { ...(cfg.curation ?? {}), ruleBudgetChars: '- 公开律法'.length } }
  const tightStore = makeStore()
  await tightStore.memories.put('r_public', ruleRecord('r_public', '公开律法', { createdAt: '2026-12-01T00:00:00.000Z' }))
  await tightStore.memories.put('r_private_new', ruleRecord('r_private_new', '很新的隐私律法正文', { workspaceId: '/repo/secret', createdAt: '2026-12-09T00:00:00.000Z' }))
  await tightStore.memories.put('r_disabled_new', ruleRecord('r_disabled_new', '很新的停用律法正文', { workspaceId: '/repo/off', createdAt: '2026-12-08T00:00:00.000Z' }))
  const tightHandlers = createMemoriesHandlers({
    ctx: { get: () => undefined }, cfg: tightCfg, rankCfg: { ...tightCfg.decay, ...tightCfg.scoring }, store: tightStore,
    search: { upsertMemory: () => {} }, audit: { write: async () => {} }, logger, ops: undefined, embedder: undefined, curation: undefined,
  })
  const tightListed = await tightHandlers.list({ scope: 'rule', limit: 50 })
  const tightResident = new Map(tightListed.rows.map((row) => [row.id, row.resident === true]))
  assert.equal(tightResident.get('r_public'), true)
  assert.equal(tightResident.get('r_private_new'), false)
  assert.equal(tightResident.get('r_disabled_new'), false)
  assert.equal(tightListed.ruleBudget.overflowCount, 0, '被过滤的私密/停用律法不计溢出')
  assert.equal(tightListed.ruleBudget.totalActive, 1)

  const tightHost = captureRulesCtx()
  const tightRules = registerRules({ ctx: tightHost.ctx, store: tightStore, cfg: tightCfg, logger, audit: { write: async () => {} } })
  try {
    const text = tightHost.sections.find((item) => item.name === RULE_SECTION).text(ROOT)
    assert.ok(text.includes('- 公开律法'))
    assert.equal(text.includes('另有'), false, '真实渲染也没有溢出提示')
    assert.equal(tightRules.count(), tightListed.ruleBudget.totalActive)
  } finally {
    tightRules.dispose()
  }
})
