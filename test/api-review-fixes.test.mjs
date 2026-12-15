/**
 * 复审修复回归(API 侧):
 *  - hidden 全域不可见:detail 对 hidden 记忆/热缓冲条目返回不存在;注入日志按需回查的
 *    摘要对 hidden 记录为空,普通记录照常;
 *  - reject 不得绕过 SOUL 状态机(不写 soulDecision、不记审计、状态不变);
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

function record(over = {}) {
  return {
    id: 'm_default',
    content: '默认正文',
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

const HIDDEN_MEM_ID = 'm_11111111-1111-4111-8111-111111111111'
const HIDDEN_HOT_ID = 'hb_22222222-2222-4222-8222-222222222222'
const VISIBLE_HOT_ID = 'hb_33333333-3333-4333-8333-333333333333'
const HIDDEN_MEM_TEXT = '被彻底隐藏的记忆正文-不得回显'
const HIDDEN_HOT_TEXT = '被彻底隐藏的热缓冲正文-不得回显'

async function storeWithHidden() {
  const store = { memories: memoryTable(), hotbuffer: memoryTable(), audit: memoryTable() }
  await store.memories.put('m_visible', record({ id: 'm_visible', content: '可见记忆正文-注入摘要照常' }))
  await store.memories.put(HIDDEN_MEM_ID, record({ id: HIDDEN_MEM_ID, content: HIDDEN_MEM_TEXT, hidden: true, status: 'archived' }))
  await store.hotbuffer.put(HIDDEN_HOT_ID, { id: HIDDEN_HOT_ID, content: HIDDEN_HOT_TEXT, hidden: true, sessionId: 's1', createdAt: NOW })
  await store.hotbuffer.put(VISIBLE_HOT_ID, { id: VISIBLE_HOT_ID, content: '可见热缓冲正文-注入摘要照常', sessionId: 's1', createdAt: NOW })
  return store
}

test('API hidden 合同:detail 对 hidden 记忆与热缓冲条目一律"记忆不存在",正常记录照常', async () => {
  const store = await storeWithHidden()
  const api = memoriesHandler(store)

  // 破坏点:去掉 detail 里的 hidden 判断 → 这两条会返回 ok:true + 正文。
  assert.deepEqual(api.detail({ id: HIDDEN_MEM_ID }), { ok: false, error: '记忆不存在' }, 'hidden 记忆不得按 id 读出')
  assert.deepEqual(api.detail({ id: HIDDEN_HOT_ID }), { ok: false, error: '记忆不存在' }, 'hidden 热缓冲不得按 id 读出')

  // 对照组:普通记录照常能看详情(守卫不能过宽)。
  const visible = api.detail({ id: 'm_visible' })
  assert.equal(visible.ok, true)
  assert.equal(visible.row.content, '可见记忆正文-注入摘要照常')
  const hot = api.detail({ id: VISIBLE_HOT_ID })
  assert.equal(hot.ok, true)
  assert.equal(hot.row.content, '可见热缓冲正文-注入摘要照常')
})

test('API hidden 合同:注入日志按需回查的摘要对 hidden 记录为空,普通记录照常', async () => {
  const store = await storeWithHidden()
  const injectionLog = createInjectionLog({ max: 10 })
  // 老形状:只有 hitIds,没有 items(摘要在读侧按需从 store 回查)。
  injectionLog.record({ mode: 'inject', sessionId: 's1', hitIds: ['m_visible', HIDDEN_MEM_ID, HIDDEN_HOT_ID], records: 3, chars: 30 })
  injectionLog.record({ mode: 'inject', sessionId: 's1', hitIds: [VISIBLE_HOT_ID], records: 1, chars: 10 })
  const observe = createObserveHandlers({ cfg, store, logger, injectionLog, workspaces: () => ({ ok: true, workspaces: [] }) })

  const res = observe.injections({ limit: 10 })
  assert.equal(res.ok, true)
  const [newest, older] = res.rows
  const byId = new Map(older.items.map((item) => [item.id, item]))

  // 破坏点:excerptOf 不判 hidden → hidden 的 excerpt 会变成正文前 160 字。
  assert.equal(byId.get('m_visible').excerpt, '可见记忆正文-注入摘要照常', '普通记忆摘要照常')
  assert.equal(byId.get(HIDDEN_MEM_ID).excerpt, '', 'hidden 记忆的摘要在读侧必须为空')
  assert.equal(byId.get(HIDDEN_HOT_ID).excerpt, '', 'hidden 热缓冲的摘要在读侧必须为空')
  assert.equal(newest.items[0].excerpt, '可见热缓冲正文-注入摘要照常', '普通热缓冲摘要照常')

  const dump = JSON.stringify(res)
  assert.ok(!dump.includes(HIDDEN_MEM_TEXT), '响应里不得出现 hidden 记忆正文')
  assert.ok(!dump.includes(HIDDEN_HOT_TEXT), '响应里不得出现 hidden 热缓冲正文')
})

test('API reject 不绕过 SOUL 状态机:SOUL 提议被拒且状态/审计不变;普通暂存仍可拒绝', async () => {
  const store = { memories: memoryTable(), hotbuffer: memoryTable(), audit: memoryTable() }
  await store.memories.put('m_soul_staged', record({
    id: 'm_soul_staged', kind: 'soul', entity: 'soul', status: 'staged', content: '我以后说话更克制。',
  }))
  await store.memories.put('m_normal_staged', record({ id: 'm_normal_staged', status: 'staged', content: '普通暂存记忆' }))
  const audits = []
  const api = memoriesHandler(store, { audit: { write: async (...args) => { audits.push(args) } } })

  // 破坏点:去掉 entity==='soul' 判断 → reject 会把它归档且不写 soulDecision(回执机制失明)。
  const refused = await api.reject({ id: 'm_soul_staged' })
  assert.equal(refused.ok, false)
  assert.match(refused.error, /SOUL/, `应指向 SOUL 卡:${refused.error}`)
  const soul = store.memories.get('m_soul_staged')
  assert.equal(soul.status, 'staged', '状态必须保持待采纳')
  assert.equal(soul.soulDecision, undefined, '不得被普通 reject 写成忽略')
  assert.equal(audits.length, 0, '被拒的请求不得写审计')

  // 对照组:普通暂存仍能拒绝(守卫不能误伤)。
  const ok = await api.reject({ id: 'm_normal_staged' })
  assert.equal(ok.ok, true)
  assert.equal(store.memories.get('m_normal_staged').status, 'archived')
  assert.equal(audits.length, 1)
  assert.equal(audits[0][0], 'staging-rejected')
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
