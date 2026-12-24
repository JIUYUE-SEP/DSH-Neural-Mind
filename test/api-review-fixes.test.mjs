/**
 * 复审修复回归(API 侧,现行 notes/capture/hot 范围):
 *  - hidden 全域不可见:detail 对 hidden 主题笔记/热缓冲返回不存在,旧 event/pending 历史行
 *    即使仍在 store.memories 也返回不存在;列表不列出这些行,正常主题笔记/热缓冲照常;
 *  - 注入日志按需回查的摘要:正常主题笔记/热缓冲照常,hidden 为空;
 *  - 通用记忆管理口不绕过律法/SOUL/全局主题笔记专用通道(被拒不写审计、不改状态),
 *    退役历史行不可操作;旧的 confirm/reject/sensitive API 已随旧记忆通道移除;
 *  - 请求体上限 256 KiB:20k 中文合法载荷不被拒;超限(分块 / 带 Content-Length)都回 400
 *    且不 destroy 请求(保证响应可达)。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerApi } from '../lib/api.js'
import { createMemoriesHandlers } from '../lib/api/memories.js'
import { createObserveHandlers } from '../lib/api/observe.js'
import { createInjectionLog } from '../lib/injectionlog.js'
import { memoryTable, testConfig } from './helpers.mjs'

const cfg = testConfig(undefined)
const rankCfg = { ...cfg.decay, ...cfg.scoring }
const NOW = '2026-12-01T00:00:00.000Z'
const logger = { info: () => {} }

const VISIBLE_NOTE_ID = `n_${'1'.repeat(20)}`
const HIDDEN_NOTE_ID = `n_${'2'.repeat(20)}`
const GLOBAL_NOTE_ID = `n_${'3'.repeat(20)}`
const LEGACY_EVENT_ID = 'm_44444444-4444-4444-8444-444444444444'
const LEGACY_PENDING_ID = 'm_55555555-5555-4555-8555-555555555555'
const RULE_STAGED_ID = 'm_66666666-6666-4666-8666-666666666666'
const SOUL_STAGED_ID = 'm_77777777-7777-4777-8777-777777777777'

const HIDDEN_HOT_ID = 'hb_22222222-2222-4222-8222-222222222222'
const VISIBLE_HOT_ID = 'hb_33333333-3333-4333-8333-333333333333'
const HIDDEN_NOTE_TEXT = '被彻底隐藏的笔记正文-不得回显'
const HIDDEN_HOT_TEXT = '被彻底隐藏的热缓冲正文-不得回显'
const LEGACY_EVENT_TEXT = '历史事件正文-不得回显'
const LEGACY_PENDING_TEXT = '历史未决正文-不得回显'

/** 现行主题笔记(工作区/全局)夹具,形状对齐 lib/schema.js noteRecord。 */
function note(over = {}) {
  const scope = over.scope ?? 'workspace'
  const workspaceId = over.workspaceId ?? (scope === 'global' ? '__global__' : '/repo/a')
  const content = over.content ?? '默认笔记正文'
  return {
    id: over.id ?? VISIBLE_NOTE_ID,
    kind: 'note',
    scope,
    scopeId: over.scopeId ?? (scope === 'global' ? '__global__' : workspaceId),
    workspaceId,
    workspaceLabel: over.workspaceLabel ?? (scope === 'global' ? '关于用户' : 'a'),
    title: over.title ?? '主题笔记',
    scopeNote: over.scopeNote ?? '只记这个项目的约定',
    blocks: over.blocks ?? [{ id: 'b1', role: 'summary', text: content }],
    content,
    topic: over.topic ?? '主题',
    sourceCaptureIds: over.sourceCaptureIds ?? [],
    revision: 1,
    status: 'active',
    source: 'user',
    importance: 6,
    confidence: 0.8,
    eventTime: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    evidence: [],
    sessionId: 's1',
    hidden: false,
    ...over,
  }
}

/** 已退役的旧式事件/未决历史行:留在共享表里,但现行入口一律不可见/不可操作。 */
function legacyRecord(over = {}) {
  return {
    id: over.id ?? LEGACY_EVENT_ID,
    content: over.content ?? LEGACY_EVENT_TEXT,
    kind: 'event',
    source: 'user',
    importance: 5,
    confidence: 0.8,
    eventTime: NOW,
    workspaceId: '/repo/a',
    workspaceLabel: 'a',
    sessionId: 's1',
    evidence: [],
    status: 'active',
    createdAt: NOW,
    ...over,
  }
}

function ruleRecord(over = {}) {
  return {
    id: RULE_STAGED_ID,
    content: '暂存的律法候选',
    kind: 'rule',
    source: 'assistant',
    importance: 6,
    confidence: 0.7,
    eventTime: NOW,
    workspaceId: '/repo/a',
    sessionId: 's1',
    evidence: [],
    status: 'staged',
    stagedBy: 'model',
    createdAt: NOW,
    ...over,
  }
}

function soulRecord(over = {}) {
  return {
    id: SOUL_STAGED_ID,
    content: '暂存的 SOUL 提议',
    kind: 'soul',
    entity: 'soul',
    source: 'assistant',
    importance: 6,
    confidence: 0.7,
    eventTime: NOW,
    workspaceId: '/repo/a',
    sessionId: 's1',
    evidence: [],
    status: 'staged',
    stagedBy: 'model',
    createdAt: NOW,
    ...over,
  }
}

function memoriesHandler(store, overrides = {}) {
  return createMemoriesHandlers({
    ctx: { get: () => undefined },
    cfg,
    rankCfg,
    store,
    search: { upsertMemory: () => {} },
    audit: { write: async () => {} },
    logger,
    ops: undefined,
    embedder: undefined,
    curation: undefined,
    ...overrides,
  })
}

async function storeWithHidden() {
  const store = {
    memories: memoryTable(), notes: memoryTable(), captures: memoryTable(),
    hotbuffer: memoryTable(), audit: memoryTable(),
  }
  await store.notes.put(VISIBLE_NOTE_ID, note({ id: VISIBLE_NOTE_ID, content: '可见笔记正文-注入摘要照常' }))
  await store.notes.put(HIDDEN_NOTE_ID, note({ id: HIDDEN_NOTE_ID, content: HIDDEN_NOTE_TEXT, hidden: true, status: 'archived' }))
  await store.memories.put(LEGACY_EVENT_ID, legacyRecord({ id: LEGACY_EVENT_ID, kind: 'event', content: LEGACY_EVENT_TEXT }))
  await store.memories.put(LEGACY_PENDING_ID, legacyRecord({ id: LEGACY_PENDING_ID, kind: 'pending', content: LEGACY_PENDING_TEXT }))
  await store.hotbuffer.put(HIDDEN_HOT_ID, { id: HIDDEN_HOT_ID, content: HIDDEN_HOT_TEXT, hidden: true, sessionId: 's1', createdAt: NOW })
  await store.hotbuffer.put(VISIBLE_HOT_ID, { id: VISIBLE_HOT_ID, content: '可见热缓冲正文-注入摘要照常', sessionId: 's1', createdAt: NOW })
  return store
}

test('API hidden 合同:detail 对 hidden 笔记/热缓冲与旧 event/pending 历史行一律"记忆不存在";list/hotList 不列出,正常记录照常', async () => {
  const store = await storeWithHidden()
  const api = memoriesHandler(store)

  // 破坏点:去掉 detail 里的 hidden 或退役行判断 → 对应条目会返回 ok:true + 正文。
  assert.deepEqual(api.detail({ id: HIDDEN_NOTE_ID }), { ok: false, error: '记忆不存在' }, 'hidden 主题笔记不得按 id 读出')
  assert.deepEqual(api.detail({ id: HIDDEN_HOT_ID }), { ok: false, error: '记忆不存在' }, 'hidden 热缓冲不得按 id 读出')
  assert.deepEqual(api.detail({ id: LEGACY_EVENT_ID }), { ok: false, error: '记忆不存在' }, '退役旧事件不得按 id 读回')
  assert.deepEqual(api.detail({ id: LEGACY_PENDING_ID }), { ok: false, error: '记忆不存在' }, '退役旧未决不得按 id 读回')

  // 对照组:现行主题笔记与热缓冲照常能看详情(守卫不能过宽)。
  const visible = api.detail({ id: VISIBLE_NOTE_ID })
  assert.equal(visible.ok, true)
  assert.equal(visible.row.content, '可见笔记正文-注入摘要照常')
  assert.equal(visible.row.kind, 'note')
  const hot = api.detail({ id: VISIBLE_HOT_ID })
  assert.equal(hot.ok, true)
  assert.equal(hot.row.content, '可见热缓冲正文-注入摘要照常')

  // 列表只列现行未隐藏主题笔记;hidden 与旧 event/pending 历史行都不出现。
  const listed = api.list({})
  assert.equal(listed.ok, true)
  assert.deepEqual(listed.rows.map((row) => row.id), [VISIBLE_NOTE_ID], 'list 只列当前可见主题笔记')
  assert.equal(listed.total, 1)
  assert.equal(api.list({ scope: 'memory' }).total, 1, 'scope=memory 同样只列主题笔记')
  assert.equal(api.list({ kind: 'event' }).total, 0, '旧事件行不再可列')
  assert.equal(api.list({ kind: 'pending' }).total, 0, '旧未决行不再可列')
  const hotListed = api.hotList({})
  assert.equal(hotListed.ok, true)
  assert.deepEqual(hotListed.rows.map((row) => row.id), [VISIBLE_HOT_ID], 'hotList 只列未隐藏热缓冲')
})

test('API hidden 合同:注入日志按需回查的摘要对 hidden 笔记/热缓冲为空,现行正常记录照常', async () => {
  const store = await storeWithHidden()
  const injectionLog = createInjectionLog({ max: 10 })
  // 老形状:只有 hitIds,没有 items(摘要在读侧按需从 store 回查)。
  injectionLog.record({ mode: 'inject', sessionId: 's1', hitIds: [VISIBLE_NOTE_ID, HIDDEN_NOTE_ID, HIDDEN_HOT_ID], records: 3, chars: 30 })
  injectionLog.record({ mode: 'inject', sessionId: 's1', hitIds: [VISIBLE_HOT_ID], records: 1, chars: 10 })
  const observe = createObserveHandlers({ cfg, store, logger, injectionLog, workspaces: () => ({ ok: true, workspaces: [] }) })

  const res = observe.injections({ limit: 10 })
  assert.equal(res.ok, true)
  const [newest, older] = res.rows
  const byId = new Map(older.items.map((item) => [item.id, item]))

  // 破坏点:excerptOf 不判 hidden → hidden 的 excerpt 会变成正文前 160 字。
  assert.equal(byId.get(VISIBLE_NOTE_ID).excerpt, '可见笔记正文-注入摘要照常', '普通主题笔记摘要照常(来自 store.notes 回查)')
  assert.equal(byId.get(HIDDEN_NOTE_ID).excerpt, '', 'hidden 笔记的摘要在读侧必须为空')
  assert.equal(byId.get(HIDDEN_HOT_ID).excerpt, '', 'hidden 热缓冲的摘要在读侧必须为空')
  assert.equal(newest.items[0].excerpt, '可见热缓冲正文-注入摘要照常', '普通热缓冲摘要照常')

  const dump = JSON.stringify(res)
  assert.ok(!dump.includes(HIDDEN_NOTE_TEXT), '响应里不得出现 hidden 笔记正文')
  assert.ok(!dump.includes(HIDDEN_HOT_TEXT), '响应里不得出现 hidden 热缓冲正文')
  assert.ok(!dump.includes(LEGACY_EVENT_TEXT) && !dump.includes(LEGACY_PENDING_TEXT), '响应里不得出现退役历史行正文')
})

test('API 通用管理口不绕过专用通道:rule/SOUL/全局笔记被拒且不改状态不写审计;退役历史行返回不存在', async () => {
  const store = {
    memories: memoryTable(), notes: memoryTable(), captures: memoryTable(),
    hotbuffer: memoryTable(), audit: memoryTable(),
  }
  await store.memories.put(RULE_STAGED_ID, ruleRecord({ id: RULE_STAGED_ID }))
  await store.memories.put(SOUL_STAGED_ID, soulRecord({ id: SOUL_STAGED_ID }))
  await store.notes.put(GLOBAL_NOTE_ID, note({ id: GLOBAL_NOTE_ID, scope: 'global', content: '全局关于用户笔记' }))
  await store.memories.put(LEGACY_EVENT_ID, legacyRecord({ id: LEGACY_EVENT_ID }))
  const audits = []
  const api = memoriesHandler(store, { audit: { write: async (...args) => { audits.push(args) } } })

  // 破坏点:去掉 channelRejection 分支 → 通用 archive/hide 会绕过律法/SOUL/关于用户状态机。
  const refusedRule = await api.archive({ id: RULE_STAGED_ID })
  assert.equal(refusedRule.ok, false)
  assert.equal(refusedRule.code, 'use-rule-channel')
  const refusedSoul = await api.hide({ id: SOUL_STAGED_ID })
  assert.equal(refusedSoul.ok, false)
  assert.equal(refusedSoul.code, 'use-soul-channel')
  const refusedGlobal = await api.archive({ id: GLOBAL_NOTE_ID })
  assert.equal(refusedGlobal.ok, false)
  assert.equal(refusedGlobal.code, 'use-about-channel')
  const refusedLegacy = await api.archive({ id: LEGACY_EVENT_ID })
  assert.equal(refusedLegacy.ok, false)
  assert.equal(refusedLegacy.error, '记忆不存在')

  assert.equal(store.memories.get(RULE_STAGED_ID).status, 'staged', '律法候选保持待采纳')
  assert.equal(store.memories.get(SOUL_STAGED_ID).status, 'staged', 'SOUL 提议保持待采纳')
  assert.equal(store.memories.get(SOUL_STAGED_ID).soulDecision, undefined, '不得被通用操作写成忽略')
  assert.equal(store.notes.get(GLOBAL_NOTE_ID).status, 'active', '全局笔记保持有效')
  assert.equal(store.memories.get(LEGACY_EVENT_ID).status, 'active', '退役历史行不被现行操作触碰')
  assert.equal(audits.length, 0, '被拒的请求不得写审计')
  assert.equal(typeof api.confirm, 'undefined', '旧 confirm API 已退役')
  assert.equal(typeof api.reject, 'undefined', '旧 reject API 已退役')
  assert.equal(typeof api.setSensitive, 'undefined', '旧 sensitive API 已退役')
})

// ── 请求体上限 ────────────────────────────────────────────────────────────────

function apiRoute() {
  let route = null
  const ctx = {
    get: (name) => (name === 'webServer' ? { register: (def) => { route = def; return () => {} } } : undefined),
  }
  registerApi({
    ctx, cfg, rankCfg, store: undefined, search: undefined, audit: undefined, logger,
    soul: undefined, identity: undefined, profile: undefined, embedder: undefined, injectionLog: undefined,
    usage: undefined, health: undefined, extractor: undefined, curation: undefined, ops: undefined,
    models: undefined, runtime: undefined, feedback: undefined, logSink: undefined,
  })
  assert.ok(route !== null, 'registerApi 应同步注册路由(fake webServer)')
  return route
}

/** 造一个最小 req/res:按 chunk 触发 data/end;记录 resume/destroy 调用。 */
function fakeRequest(text, { headers = {}, chunkSize = 0, contentLength } = {}) {
  const req = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-neural-mind-client': '1', ...headers },
    listeners: {},
    resumeCalls: 0,
    destroyed: false,
    on(event, cb) { (this.listeners[event] ??= []).push(cb) },
    resume() { this.resumeCalls += 1 },
    destroy() { this.destroyed = true },
  }
  if (contentLength !== undefined) req.headers['content-length'] = String(contentLength)
  const res = {
    status: 0,
    body: '',
    writeHead(status) { this.status = status },
    end(body) { this.body = body },
  }
  process.nextTick(() => {
    const buf = Buffer.from(text, 'utf8')
    const dataCbs = [...(req.listeners.data ?? [])]
    if (dataCbs.length > 0) {
      const step = chunkSize > 0 ? chunkSize : buf.length
      for (let i = 0; i < buf.length; i += step) {
        for (const cb of dataCbs) cb(buf.subarray(i, i + step))
      }
    }
    for (const cb of [...(req.listeners.end ?? [])]) cb()
  })
  return { req, res }
}

async function callRoute(route, text, options) {
  const { req, res } = fakeRequest(text, options)
  await route.handler(req, res)
  return { status: res.status, body: JSON.parse(res.body), req }
}

test('API 请求体上限:20k 中文合法载荷不被拒;超 256 KiB 分块/带 Content-Length 都回 400 且不 destroy', async () => {
  const route = apiRoute()

  // 20,000 个中文字符 ≈ 60 KB(画像 / 身份卡的最大合法字符数)。
  // 这里用未知 action 探测"完整走到动作分发"(不是被 body 上限拦下)。
  const cjkPayload = JSON.stringify({ action: '__review_probe__', content: '记'.repeat(20_000) })
  assert.ok(Buffer.byteLength(cjkPayload, 'utf8') > 60_000, '夹具必须真的超过 60 KB')
  const accepted = await callRoute(route, cjkPayload, { chunkSize: 8192 })
  assert.equal(accepted.status, 400)
  assert.equal(accepted.body.error, 'unknown action', '20k 中文 payload 必须被完整读入并进入分发')

  // 同样 20,000 字符、同样在 20,000 字符上限内,但 JSON 序列化后 >64 KiB(控制字符被转义为 \uXXXX):
  // 旧的 64 KiB 上限会在这里返回 request body too large;256 KiB 才放得下这类合法载荷。
  // 破坏点:把 MAX_BODY_BYTES 改回 64*1024 → 这一条红。
  const escapedContent = '记'.repeat(15_000) + '\u0001'.repeat(5_000)
  assert.equal(escapedContent.length, 20_000, '字符数仍在上限内')
  const escapedPayload = JSON.stringify({ action: '__review_probe__', content: escapedContent })
  assert.ok(Buffer.byteLength(escapedPayload, 'utf8') > 70_000, 'JSON 序列化后必须超过 64 KiB')
  const acceptedEscaped = await callRoute(route, escapedPayload, { chunkSize: 8192 })
  assert.equal(acceptedEscaped.status, 400)
  assert.equal(acceptedEscaped.body.error, 'unknown action', '20k 字符且 JSON >64 KiB 的合法载荷不得被 body 上限拒绝')

  // 超限(无 Content-Length,分块到达):累计到上限即拒,不再累计后续块。
  const big = JSON.stringify({ action: '__review_probe__', content: 'x'.repeat(300_000) })
  assert.ok(Buffer.byteLength(big, 'utf8') > 262_144, '夹具必须真的超过 256 KiB')
  const chunked = await callRoute(route, big, { chunkSize: 65_536 })
  assert.equal(chunked.status, 400)
  assert.equal(chunked.body.error, 'invalid request body: request body too large')
  assert.equal(chunked.req.destroyed, false, '不得 destroy:否则 400 可能随连接断掉')
  assert.ok(chunked.req.resumeCalls >= 1, '超限后应停止累计并排空剩余数据')

  // 超限(带 Content-Length):预检直接拒,不读 body。
  const declared = await callRoute(route, big, { contentLength: Buffer.byteLength(big, 'utf8') })
  assert.equal(declared.status, 400)
  assert.equal(declared.body.error, 'invalid request body: request body too large')
  assert.equal(declared.req.destroyed, false)

  // 畸形 JSON 的文案/状态码不变。
  const bad = await callRoute(route, '{not json')
  assert.equal(bad.status, 400)
  assert.match(bad.body.error, /^invalid request body: /)
})
