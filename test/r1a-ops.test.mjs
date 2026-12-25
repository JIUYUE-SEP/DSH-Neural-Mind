/**
 * R1a(0.6.6)记忆管理操作·现行范围:
 *  - 后台 `archive` / `restore` 只服务主题笔记;历史 event/pending、纪要、热缓冲不适用;
 *  - `hide`(彻底隐藏)服务 notes / captures / hot,保留级联隐藏派生 rule/SOUL、来源纪要、
 *    同源主题笔记、终止同源 outbox 与审计打码;旧 setSensitive / confirm / reject 通道已退役;
 *  - `detail` / `expandSource`:笔记与热缓冲只读详情、主题笔记按来源纪要回查原文、热缓冲来源展开(过滤 hard forget 区间);
 *  - 通用记忆页操作拒绝 rule/SOUL 专用通道,被拒时不改记录也不写审计。
 *
 * 与 `test/api-console.test.mjs` 一样走 `/neural-mind/api` 的真实路由;`extractEnabled:false`
 * 让本文件只测操作面,不被后台提炼干扰。
 */
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { apply, Config } from '../lib/index.js'
import {
  createFakeCtx,
  memoryTable,
  semanticSearchConfig,
  startLexicalEmbedEndpoint,
  turnEvents,
} from './helpers.mjs'

const embedEndpoint = await startLexicalEmbedEndpoint()
after(() => embedEndpoint.close())

// ── 夹具 ────────────────────────────────────────────────────────────────────

const T0 = '2026-11-05T08:00:00.000Z'

function noteRecord(overrides = {}) {
  const title = overrides.title ?? '依赖管理'
  const body = overrides.body ?? '项目统一使用 pnpm 管理依赖'
  return {
    id: 'n_a',
    kind: 'note',
    scope: 'workspace',
    scopeId: 'ws-a',
    workspaceId: 'ws-a',
    workspaceLabel: 'proj-a',
    title,
    scopeNote: '只记这个项目的依赖管理约定',
    blocks: [{ id: 'b1', role: 'summary', text: body }],
    content: `【${title}】\n范围：只记这个项目的依赖管理约定\n${body}`,
    topic: title,
    sourceCaptureIds: ['c_src'],
    revision: 1,
    status: 'active',
    source: 'user',
    importance: 6,
    confidence: 0.9,
    eventTime: T0,
    createdAt: T0,
    updatedAt: '2026-11-05T08:10:00.000Z',
    sessionId: 'sess-a',
    tz: 'Asia/Shanghai',
    ...overrides,
  }
}

function captureRecord(overrides = {}) {
  return {
    id: 'c_src',
    workspaceId: 'ws-a',
    workspaceLabel: 'proj-a',
    sessionId: 'sess-a',
    partIndex: 0,
    turnStart: 1,
    turnEnd: 2,
    startSeq: 0,
    endSeq: 3,
    content: '用户说项目统一使用 pnpm 管理依赖',
    status: 'done',
    attempts: 0,
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  }
}

function ruleRecord(overrides = {}) {
  return {
    id: 'r_derived',
    content: '派生律法:提交前先跑测试',
    kind: 'rule',
    source: 'assistant',
    importance: 6,
    confidence: 0.7,
    eventTime: T0,
    workspaceId: 'ws-a',
    sessionId: 'sess-a',
    sourceCaptureIds: ['c_src'],
    status: 'staged',
    stagedBy: 'model',
    createdAt: T0,
    ...overrides,
  }
}

function soulRecord(overrides = {}) {
  return {
    id: 'm_soul_derived',
    content: '派生 SOUL 提议:先验证再下结论',
    kind: 'soul',
    entity: 'soul',
    source: 'assistant',
    importance: 6,
    confidence: 0.7,
    eventTime: T0,
    workspaceId: 'ws-a',
    sessionId: 'sess-a',
    sourceCaptureIds: ['c_src'],
    status: 'staged',
    stagedBy: 'model',
    soulMode: 'replace',
    createdAt: T0,
    ...overrides,
  }
}

function legacyRecord(overrides = {}) {
  return {
    id: 'm_old_event',
    content: '旧事件正文',
    kind: 'event',
    source: 'user',
    importance: 5,
    confidence: 0.8,
    eventTime: T0,
    workspaceId: 'ws-a',
    workspaceLabel: 'proj-a',
    sessionId: 'sess-a',
    sourceRange: { startSeq: 0, endSeq: 3 },
    status: 'active',
    createdAt: T0,
    ...overrides,
  }
}

function hotRecord(overrides = {}) {
  return {
    id: 'hb_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    sessionId: 'sess-a',
    workspaceId: 'ws-a',
    workspaceLabel: 'proj-a',
    turn: 1,
    startSeq: 0,
    endSeq: 3,
    content: '[用户] 用 pnpm 管理 workspace 依赖\n[助手] 好的,记下了。',
    digested: false,
    createdAt: T0,
    ...overrides,
  }
}

function fakeReqRes(body) {
  const req = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-neural-mind-client': '1' },
    listeners: {},
    on(event, cb) { this.listeners[event] = cb },
    destroy() {},
  }
  const res = {
    status: 0,
    body: '',
    writeHead(status) { this.status = status },
    end(text) { this.body = text },
  }
  process.nextTick(() => {
    req.listeners.data?.(Buffer.from(JSON.stringify(body)))
    req.listeners.end?.()
  })
  return { req, res }
}

/** 启动带 fake webServer 的插件;seed 在 apply 前写表。 */
async function boot({
  notes = [], captures = [], soulSignals = [], memories = [], hot = [], outbox = [], audit = [],
  sessions = {}, services = {}, patch = {},
} = {}) {
  const fake = createFakeCtx({})
  const seedTable = async (name, rows) => {
    if (rows.length === 0) return
    fake.tables[name] = memoryTable()
    for (const row of rows) await fake.tables[name].put(row.id, row)
  }
  await seedTable('notes', notes)
  await seedTable('captures', captures)
  await seedTable('soul_signals', soulSignals)
  await seedTable('memories', memories)
  await seedTable('hotbuffer', hot)
  await seedTable('outbox', outbox)
  await seedTable('audit', audit)
  let route = null
  const sessionQuery = { readSession: async (sessionId) => sessions[sessionId] ?? null }
  fake.ctx.get = (name) => {
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'webServer') return { register: (definition) => { route = definition; return () => {} } }
    if (name === 'sessionQuery') return sessionQuery
    return services[name]
  }
  await apply(fake.ctx, Config['~standard'].validate({
    extractEnabled: false,
    semanticSearch: semanticSearchConfig(embedEndpoint, { apiKeyOptional: true }),
    rerank: { enabled: true, modelPath: '/fake/r.gguf' },
    ...patch,
  }).value)
  const call = async (body) => {
    assert.notEqual(route, null, '/neural-mind/api 已注册')
    const { req, res } = fakeReqRes(body)
    await route.handler(req, res)
    return JSON.parse(res.body)
  }
  const auditKinds = () => [...fake.tables.audit.entries()].map(([, row]) => row.kind)
  const auditRows = () => [...fake.tables.audit.entries()].map(([, row]) => row)
  const noteOf = (id) => fake.tables.notes.get(id)
  const captureOf = (id) => fake.tables.captures.get(id)
  const memoryOf = (id) => fake.tables.memories.get(id)
  const hotOf = (id) => fake.tables.hotbuffer.get(id)
  const outboxOf = (id) => fake.tables.outbox.get(id)
  const soulSignalOf = (id) => fake.tables.soul_signals.get(id)
  return { fake, call, auditKinds, auditRows, noteOf, captureOf, memoryOf, hotOf, outboxOf, soulSignalOf }
}

// ── 主题笔记 archive / restore ────────────────────────────────────────────────

test('R1a:archive / restore 只服务主题笔记——可停用可恢复、状态变更留审计,历史旧行与纪要/热缓冲不可操作', async () => {
  const env = await boot({
    notes: [
      noteRecord({ id: 'n_a' }),
      noteRecord({ id: 'n_arch', status: 'archived', archiveReason: 'user-archived' }),
      noteRecord({ id: 'n_hidden', status: 'archived', hidden: true }),
    ],
    captures: [captureRecord({ id: 'c_plain' })],
    hot: [hotRecord({ id: 'hb_plain' })],
    memories: [
      legacyRecord({ id: 'm_old_event', kind: 'event' }),
      legacyRecord({ id: 'm_old_pending', kind: 'pending', content: '旧未决正文' }),
    ],
  })
  try {
    const archived = await env.call({ action: 'archive', id: 'n_a' })
    assert.equal(archived.ok, true, JSON.stringify(archived))
    assert.equal(archived.row.status, 'archived')
    const stored = env.noteOf('n_a')
    assert.equal(stored.status, 'archived')
    assert.equal(stored.archiveReason, 'user-archived')
    assert.equal(stored.updatedAt, '2026-11-05T08:10:00.000Z', '归档只变状态,不伪装成刚更新正文')
    assert.ok(env.auditKinds().includes('memory-archived'), '停用留痕')

    const restored = await env.call({ action: 'restore', id: 'n_a' })
    assert.equal(restored.ok, true, JSON.stringify(restored))
    assert.equal(restored.row.status, 'active')
    assert.equal(env.noteOf('n_a').status, 'active')
    assert.equal(env.noteOf('n_a').archiveReason, undefined, '恢复清掉归档原因')
    assert.ok(env.auditKinds().includes('memory-restored'), '恢复留痕')

    const seededArchived = await env.call({ action: 'restore', id: 'n_arch' })
    assert.equal(seededArchived.ok, true)
    assert.equal(env.noteOf('n_arch').status, 'active')
    assert.equal(env.noteOf('n_arch').archiveReason, undefined)

    for (const action of ['archive', 'restore']) {
      const hidden = await env.call({ action, id: 'n_hidden' })
      assert.equal(hidden.ok, false, `已彻底隐藏的笔记不能 ${action}`)
      assert.match(hidden.error, /隐藏/)
      assert.equal(env.noteOf('n_hidden').status, 'archived', '被拒后记录不变')
      assert.equal(env.noteOf('n_hidden').hidden, true)
    }

    for (const id of ['n_missing', 'c_plain', 'hb_plain', 'm_old_event', 'm_old_pending']) {
      for (const action of ['archive', 'restore']) {
        const res = await env.call({ action, id })
        assert.equal(res.ok, false, `${action} 只服务主题笔记: ${id}`)
      }
    }
    assert.equal(env.captureOf('c_plain').status, 'done', '纪要不受通用归档/恢复影响')
    assert.equal(env.hotOf('hb_plain').hidden, undefined, '热缓冲不受通用归档/恢复影响')
    for (const id of ['m_old_event', 'm_old_pending']) {
      assert.equal(env.memoryOf(id).status, 'active', '历史 event/pending 行保持原样,不被现行操作触碰')
      const detail = await env.call({ action: 'detail', id })
      assert.equal(detail.ok, false, '历史旧行不可从现行详情入口读回')
      assert.equal(detail.error, '记忆不存在')
    }
  } finally {
    await env.fake.dispose()
  }
})

// ── 彻底隐藏 notes / captures / hot 的级联、审计与隐私 ───────────────────────

test('R1a:hide 主题笔记 → 隐藏来源纪要与派生 rule/SOUL、撤销来源信号、审计打码且不误伤无关笔记', async () => {
  const NOTE_CANARY = 'NOTE-SECRET-7731'
  const CAPTURE_CANARY = 'CAPTURE-SECRET-8842'
  const rule = ruleRecord({ id: 'r_derived', content: '派生律法:整理前先读来源' })
  const soul = soulRecord({ id: 'm_soul_derived' })
  const env = await boot({
    notes: [
      noteRecord({ id: 'n_target', content: `【依赖管理】\n${NOTE_CANARY}`, vectors: { 'lex-test': { dim: 1, at: T0, chunks: [{ text: 'x', embedding: [1] }] } }, vectorsRevision: 1 }),
      noteRecord({ id: 'n_related', content: '同源纪要的另一篇笔记', sourceCaptureIds: ['c_src'] }),
      noteRecord({ id: 'n_other', content: '只引用另一条纪要', sourceCaptureIds: ['c_other'] }),
    ],
    captures: [
      captureRecord({ id: 'c_src', content: `用户原话 ${CAPTURE_CANARY}` }),
      captureRecord({ id: 'c_other', content: '另一条无关纪要', sessionId: 'sess-b' }),
    ],
    memories: [
      rule,
      soul,
      ruleRecord({ id: 'r_keep', content: '无关的律法', sourceCaptureIds: ['c_other'], workspaceId: 'ws-a' }),
    ],
    soulSignals: [
      { id: 'ss_src', ts: T0, sessionId: 'sess-a', quote: '来自目标纪要的原话', status: 'open', sourceCaptureId: 'c_src' },
      { id: 'ss_other', ts: T0, sessionId: 'sess-b', quote: '另一条原话', status: 'open', sourceCaptureId: 'c_other' },
    ],
    audit: [
      { id: 'au_note', ts: T0, kind: 'notes-curated', detail: `整理笔记 n_target:${NOTE_CANARY}`, sessionId: 'sess-a' },
      { id: 'au_cap', ts: T0, kind: 'capture-saved', detail: `保存纪要 c_src:${CAPTURE_CANARY}`, sessionId: 'sess-a' },
      { id: 'au_rule', ts: T0, kind: 'rule-candidate-staged', detail: `暂存 ${rule.id}:${rule.content}`, sessionId: 'sess-a' },
    ],
  })
  try {
    const hidden = await env.call({ action: 'hide', id: 'n_target' })
    assert.equal(hidden.ok, true, JSON.stringify(hidden))
    assert.equal(hidden.hidden, true)
    assert.ok(Array.isArray(hidden.notesAffected))
    assert.ok(hidden.notesAffected.includes('n_target'))
    assert.ok(hidden.notesAffected.includes('n_related'), '引用同一来源纪要的笔记一并下架')
    assert.equal(hidden.notesAffected.includes('n_other'), false)

    const target = env.noteOf('n_target')
    assert.equal(target.hidden, true)
    assert.equal(target.status, 'archived')
    assert.equal(target.archiveReason, 'forget-cascade')
    assert.equal(target.vectors, undefined, '下架笔记同时清掉向量')
    assert.equal(target.vectorsRevision, undefined)
    const related = env.noteOf('n_related')
    assert.equal(related.hidden, true, '同源笔记被级联隐藏')
    assert.equal(related.status, 'archived')
    const other = env.noteOf('n_other')
    assert.equal(other.hidden, undefined)
    assert.equal(other.status, 'active', '无关笔记不牵连')

    const cap = env.captureOf('c_src')
    assert.equal(cap.hidden, true)
    assert.equal(cap.status, 'hidden')
    assert.equal(cap.content, '', '隐私承诺:隐藏纪要清空正文')
    const otherCap = env.captureOf('c_other')
    assert.equal(otherCap.hidden, undefined)
    assert.equal(otherCap.content, '另一条无关纪要')

    for (const id of ['r_derived', 'm_soul_derived']) {
      const row = env.memoryOf(id)
      assert.equal(row.hidden, true, `${id}:由隐藏来源派生的条目必须下架`)
      assert.equal(row.status, 'archived')
    }
    assert.equal(env.memoryOf('m_soul_derived').soulDecision, 'ignored', '派生 SOUL 提议同时记为已忽略')
    assert.equal(env.memoryOf('r_keep').hidden, undefined, '其它来源的律法不受牵连')
    assert.equal(env.memoryOf('r_keep').status, 'staged')

    assert.equal(env.soulSignalOf('ss_src'), undefined, '来源被隐藏的信号撤销')
    assert.notEqual(env.soulSignalOf('ss_other'), undefined, '其它来源信号保留')

    const kinds = env.auditKinds()
    assert.ok(kinds.includes('forget-hard-note'), '操作留痕')
    assert.ok(kinds.includes('forget-cascade-derived'), '派生条目的级联隐藏留痕')
    assert.ok(kinds.includes('forget-cascade-soul-signals'), '撤销信号留痕')
    assert.ok(kinds.includes('forget-hard-redacted'), '旧审计正文打码留痕')
    for (const canary of [NOTE_CANARY, CAPTURE_CANARY, rule.content]) {
      assert.equal(env.auditRows().some((row) => String(row.detail).includes(canary)), false, `审计中不得残留正文:${canary}`)
    }
    const oldNoteAudit = env.auditRows().find((row) => row.id === 'au_note')
    assert.ok(String(oldNoteAudit.detail).includes('n_target'), '操作记录保留可追溯 id,只去掉正文')

    const again = await env.call({ action: 'hide', id: 'n_target' })
    assert.equal(again.ok, false, '已隐藏的笔记再次 hide 明确报错')
    assert.match(again.error, /隐藏/)
  } finally {
    await env.fake.dispose()
  }
})

test('R1a:hide 会话纪要 → 清空正文、隐藏引用它的笔记与派生律法、审计打码;无关纪要与笔记不动', async () => {
  const CAP_CANARY = 'CAPTURE-ONLY-SECRET-5521'
  const env = await boot({
    notes: [
      noteRecord({ id: 'n_from_cap', sourceCaptureIds: ['c_target'], content: '引用目标纪要的笔记' }),
      noteRecord({ id: 'n_keep', sourceCaptureIds: ['c_keep'], content: '引用另一条纪要的笔记' }),
    ],
    captures: [
      captureRecord({ id: 'c_target', content: `待隐藏纪要 ${CAP_CANARY}`, status: 'pending' }),
      captureRecord({ id: 'c_keep', content: '保留的纪要', status: 'pending', sessionId: 'sess-b' }),
    ],
    memories: [ruleRecord({ id: 'r_cap_derived', sourceCaptureIds: ['c_target'], content: '从目标纪要派生的律法' })],
    audit: [{ id: 'au_old', ts: T0, kind: 'capture-saved', detail: `保存 c_target:待隐藏纪要 ${CAP_CANARY}`, sessionId: 'sess-a' }],
  })
  try {
    const hidden = await env.call({ action: 'hide', id: 'c_target' })
    assert.equal(hidden.ok, true, JSON.stringify(hidden))
    assert.equal(hidden.hidden, true)
    assert.deepEqual(hidden.notesAffected, ['n_from_cap'])

    const cap = env.captureOf('c_target')
    assert.equal(cap.hidden, true)
    assert.equal(cap.status, 'hidden')
    assert.equal(cap.content, '')
    assert.equal(cap.soulSignal, undefined, '隐藏纪要附带的信号字段一并清理')
    assert.equal(cap.ruleHints, undefined)

    assert.equal(env.noteOf('n_from_cap').hidden, true)
    assert.equal(env.noteOf('n_from_cap').status, 'archived')
    assert.equal(env.noteOf('n_keep').hidden, undefined, '引用其它纪要的笔记不受牵连')
    assert.equal(env.noteOf('n_keep').status, 'active')
    assert.equal(env.captureOf('c_keep').hidden, undefined)
    assert.equal(env.captureOf('c_keep').content, '保留的纪要')
    assert.equal(env.memoryOf('r_cap_derived').hidden, true)
    assert.equal(env.memoryOf('r_cap_derived').status, 'archived')

    const kinds = env.auditKinds()
    assert.ok(kinds.includes('forget-hard-capture'))
    assert.ok(kinds.includes('forget-cascade-derived'))
    assert.ok(kinds.includes('forget-hard-redacted'))
    assert.equal(env.auditRows().some((row) => String(row.detail).includes(CAP_CANARY)), false, '旧审计不留被隐藏纪要正文')
    const again = await env.call({ action: 'hide', id: 'c_target' })
    assert.equal(again.ok, false)
    assert.match(again.error, /隐藏/)
  } finally {
    await env.fake.dispose()
  }
})

test('R1a:hide 热缓冲 → hidden、级联同源纪要/笔记、终止同源 outbox、审计打码,不误伤无关回合', async () => {
  const HOT_CANARY = 'HOT-SECRET-9901'
  const hot = hotRecord({ id: 'hb_target', content: `[用户] ${HOT_CANARY}\n[助手] 好的`, sessionId: 'sess-a', turn: 1, startSeq: 0, endSeq: 3 })
  const unrelatedHot = hotRecord({ id: 'hb_other', content: '无关回合的热缓冲原文', sessionId: 'sess-b', turn: 2, startSeq: 10, endSeq: 13 })
  const env = await boot({
    hot: [hot, unrelatedHot],
    captures: [
      captureRecord({ id: 'c_hot', sessionId: 'sess-a', startSeq: 0, endSeq: 3, content: '同源纪要' }),
      captureRecord({ id: 'c_other_hot', sessionId: 'sess-b', startSeq: 10, endSeq: 13, content: '无关纪要' }),
    ],
    notes: [
      noteRecord({ id: 'n_hot', sourceCaptureIds: ['c_hot'], content: '引用同源纪要的笔记' }),
      noteRecord({ id: 'n_other_hot', sourceCaptureIds: ['c_other_hot'], content: '引用无关纪要的笔记' }),
    ],
    outbox: [
      { id: 'ob_match', sessionId: 'sess-a', workspaceId: 'ws-a', turn: 1, startSeq: 0, endSeq: 3, status: 'pending', retries: 0, createdAt: T0 },
      { id: 'ob_other', sessionId: 'sess-b', workspaceId: 'ws-a', turn: 2, startSeq: 10, endSeq: 13, status: 'pending', retries: 0, createdAt: T0 },
    ],
    audit: [
      { id: 'au_hot', ts: T0, kind: 'extract-done', detail: `提炼落盘 ${hot.id}:${HOT_CANARY}`, sessionId: 'sess-a' },
      { id: 'au_keep', ts: T0, kind: 'capture-saved', detail: '无关审计正文', sessionId: 'sess-b' },
    ],
  })
  try {
    const hidden = await env.call({ action: 'hide', id: hot.id })
    assert.equal(hidden.ok, true, JSON.stringify(hidden))
    assert.equal(hidden.hidden, true)
    assert.ok(hidden.notesAffected.includes('n_hot'), '同源笔记随热缓冲隐藏一并回报')

    assert.equal(env.hotOf(hot.id).hidden, true, 'L0 直接 hidden')
    assert.equal(env.outboxOf('ob_match').status, 'skipped', '同源待提炼任务终止,不会复活')
    assert.equal(env.captureOf('c_hot').hidden, true, '同源纪要隐藏')
    assert.equal(env.captureOf('c_hot').content, '', '同源纪要清空正文')
    assert.equal(env.noteOf('n_hot').hidden, true, '同源笔记下架')
    assert.equal(env.noteOf('n_hot').status, 'archived')
    assert.equal(env.noteOf('n_hot').archiveReason, 'forget-cascade')

    assert.equal(env.hotOf(unrelatedHot.id).hidden, undefined, '无关热缓冲不被隐藏')
    assert.equal(env.outboxOf('ob_other').status, 'pending', '无关 outbox 不被终止')
    assert.equal(env.captureOf('c_other_hot').hidden, undefined)
    assert.equal(env.noteOf('n_other_hot').hidden, undefined)
    assert.equal(env.noteOf('n_other_hot').status, 'active')

    const kinds = env.auditKinds()
    assert.ok(kinds.includes('forget-hard'))
    assert.ok(kinds.includes('forget-hard-outbox-skipped'))
    assert.ok(kinds.includes('forget-cascade-derived') === false, '没有派生 rule/SOUL 时不写派生级联记录')
    assert.equal(env.auditRows().some((row) => String(row.detail).includes(HOT_CANARY)), false, '热缓冲正文与旧审计都不得继续带原文')
    assert.ok(String(env.auditRows().find((row) => row.id === 'au_hot').detail).includes('(正文已按 hard 屏蔽打码)'))
    assert.equal(env.auditRows().find((row) => row.id === 'au_keep').detail, '无关审计正文', '无关审计不变')
  } finally {
    await env.fake.dispose()
  }
})

// ── 来源追溯(只读)────────────────────────────────────────────────────────────

test('R1a:detail —— 主题笔记与热缓冲只读详情;历史 event/pending、hidden 条目不可见', async () => {
  const env = await boot({
    notes: [noteRecord({ id: 'n_detail' }), noteRecord({ id: 'n_hidden', hidden: true, status: 'archived' })],
    hot: [hotRecord()],
    memories: [
      legacyRecord({ id: 'm_old_event' }), legacyRecord({ id: 'm_old_pending', kind: 'pending' }),
      soulRecord({ id: 'm_soul_detail', status: 'active' }),
    ],
  })
  try {
    const note = await env.call({ action: 'detail', id: 'n_detail' })
    assert.equal(note.ok, true, JSON.stringify(note))
    assert.equal(note.row.kind, 'note')
    assert.equal(note.row.title, '依赖管理')
    assert.deepEqual(note.row.sourceCaptureIds, ['c_src'])
    assert.equal(note.row.sessionId, '', '主题笔记是整篇级来源,不冒充单会话范围')
    assert.equal(note.row.sourceExpandable, true, '有来源纪要的主题笔记可展开原文')
    assert.equal(Object.hasOwn(note.row, 'evidence'), false, '主题笔记详情不再下发已废弃的 evidence')

    const hot = await env.call({ action: 'detail', id: 'hb_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' })
    assert.equal(hot.ok, true, JSON.stringify(hot))
    assert.equal(hot.row.status, 'hot', 'L0 没有 archived 态,详情如实标 hot')
    assert.equal(hot.row.readOnly, true)
    assert.ok(hot.row.content.includes('pnpm'))
    assert.equal(hot.row.sessionId, 'sess-a')
    assert.deepEqual(hot.row.sourceRange, { startSeq: 0, endSeq: 3 })
    assert.equal(hot.row.sourceExpandable, true)
    assert.equal(Object.hasOwn(hot.row, 'evidence'), false, '热缓冲详情不再下发已废弃的 evidence')

    const memory = await env.call({ action: 'detail', id: 'm_soul_detail' })
    assert.equal(memory.ok, true, JSON.stringify(memory))
    assert.equal(memory.row.kind, 'soul')
    assert.equal(Object.hasOwn(memory.row, 'evidence'), false, '控制记录详情也不再下发已废弃的 evidence')

    for (const id of ['n_hidden', 'm_old_event', 'm_old_pending', 'm_missing']) {
      const res = await env.call({ action: 'detail', id })
      assert.equal(res.ok, false, `${id} 不应有可用详情`)
      assert.equal(res.error, '记忆不存在')
    }
    const hiddenHot = hotRecord({ id: 'hb_hidden', hidden: true, content: '已被彻底隐藏' })
    await env.fake.tables.hotbuffer.put(hiddenHot.id, hiddenHot)
    const hotRes = await env.call({ action: 'detail', id: hiddenHot.id })
    assert.equal(hotRes.ok, false)
    assert.equal(hotRes.error, '记忆不存在')
  } finally {
    await env.fake.dispose()
  }
})

test('R1a:expandSource —— 只展开热缓冲来源轮次;hard forget 区间/隐藏/无区间/旧式事件明确报错', async () => {
  const fresh = new Date().toISOString()
  const env = await boot({
    hot: [
      hotRecord({ id: 'hb_visible', sessionId: 'sess-a', startSeq: 0, endSeq: 3, createdAt: fresh }),
      hotRecord({ id: 'hb_covered', sessionId: 'sess-b', startSeq: 0, endSeq: 3, content: '要覆盖的区间', createdAt: fresh }),
      hotRecord({ id: 'hb_cover_hidden', sessionId: 'sess-b', startSeq: 0, endSeq: 3, hidden: true, content: '这段被 hard forget', createdAt: fresh }),
      hotRecord({ id: 'hb_hidden', sessionId: 'sess-h', hidden: true, content: '这段已隐藏', createdAt: fresh }),
      { ...hotRecord({ id: 'hb_norange', createdAt: fresh }), startSeq: undefined, endSeq: undefined },
    ],
    memories: [legacyRecord({ id: 'm_a' })],
    sessions: {
      'sess-a': {
        session: { cwd: '/repo/a' },
        events: turnEvents(1, 0, '我们用 pnpm 管理依赖', '好的,记住了。'),
      },
      'sess-b': {
        session: { cwd: '/repo/a' },
        events: turnEvents(1, 0, '这段被 hard forget', '不应展示。'),
      },
    },
  })
  try {
    const expanded = await env.call({ action: 'expandSource', id: 'hb_visible' })
    assert.equal(expanded.ok, true, JSON.stringify(expanded))
    assert.equal(expanded.sessionId, 'sess-a')
    assert.deepEqual(expanded.sourceRange, { startSeq: 0, endSeq: 3 })
    assert.ok(expanded.text.includes('我们用 pnpm 管理依赖'), '读回用户原文')
    assert.ok(expanded.text.includes('好的,记住了。'), '读回助手原文')

    const covered = await env.call({ action: 'expandSource', id: 'hb_covered' })
    assert.equal(covered.ok, false, '整个区间都被 hard forget:不展示任何内容')
    assert.match(covered.error, /来源区间读不回来/)

    const hidden = await env.call({ action: 'expandSource', id: 'hb_hidden' })
    assert.equal(hidden.ok, false)
    assert.match(hidden.error, /隐藏/)

    const noRange = await env.call({ action: 'expandSource', id: 'hb_norange' })
    assert.equal(noRange.ok, false)
    assert.match(noRange.error, /来源区间/)

    const legacy = await env.call({ action: 'expandSource', id: 'm_a' })
    assert.equal(legacy.ok, false, '旧式事件的来源展开已退役')
    assert.equal(legacy.error, '记忆不存在')

    const missing = await env.call({ action: 'expandSource', id: 'm_missing' })
    assert.equal(missing.ok, false)
    assert.equal(missing.error, '记忆不存在')
  } finally {
    await env.fake.dispose()
  }
})

test('R1a:expandSource —— 主题笔记逐条回查来源纪要原文;缺失/隐藏/不可读来源不泄露正文,隐藏笔记不展开', async () => {
  const env = await boot({
    notes: [
      noteRecord({
        id: 'n_source_expand',
        sourceCaptureIds: ['c_src', 'c_missing', 'c_hidden', 'c_nosession'],
      }),
      noteRecord({ id: 'n_source_covered', sourceCaptureIds: ['c_covered'] }),
      noteRecord({ id: 'n_source_hidden', hidden: true, status: 'archived', sourceCaptureIds: ['c_src'] }),
      noteRecord({ id: 'n_source_none', sourceCaptureIds: [] }),
    ],
    captures: [
      captureRecord({ id: 'c_src', sessionId: 'sess-a', turnStart: 1, turnEnd: 2, startSeq: 0, endSeq: 3 }),
      captureRecord({ id: 'c_hidden', hidden: true, status: 'hidden', content: 'HIDDEN_CAPTURE_SECRET', sessionId: 'sess-a' }),
      captureRecord({ id: 'c_nosession', sessionId: '', startSeq: 0, endSeq: 3 }),
      captureRecord({ id: 'c_covered', sessionId: 'sess-covered', turnStart: 1, turnEnd: 1, startSeq: 0, endSeq: 3 }),
    ],
    hot: [hotRecord({ id: 'hb_source_covered', sessionId: 'sess-covered', hidden: true, content: 'COVERED_NOTE_SECRET' })],
    sessions: {
      'sess-a': {
        session: { cwd: '/repo/a' },
        events: turnEvents(1, 0, 'SOURCE_NOTE_ORIGINAL 这句来自会话原文', '好的,记下了。'),
      },
      'sess-covered': {
        session: { cwd: '/repo/a' },
        events: turnEvents(1, 0, 'COVERED_NOTE_SECRET 这段已彻底隐藏', '不应出现。'),
      },
    },
  })
  try {
    const expanded = await env.call({ action: 'expandSource', id: 'n_source_expand' })
    assert.equal(expanded.ok, true, JSON.stringify(expanded))
    assert.equal(expanded.kind, 'note')
    assert.deepEqual(expanded.sourceCaptureIds, ['c_src', 'c_missing', 'c_hidden', 'c_nosession'])
    assert.ok(expanded.text.includes('[c_src] 会话 sess-a · 回合 1~2 · 序号 0~3 · 工作区 proj-a'))
    assert.ok(expanded.text.includes('SOURCE_NOTE_ORIGINAL 这句来自会话原文'), '读回来源会话原文')
    assert.ok(expanded.text.includes('好的,记下了。'), '助手原文一并读回')
    assert.ok(expanded.text.includes('[c_missing] 来源纪要已不存在或不可查'))
    assert.ok(expanded.text.includes('[c_hidden] 来源纪要已彻底隐藏'))
    assert.equal(expanded.text.includes('HIDDEN_CAPTURE_SECRET'), false, '已隐藏纪要正文不得泄露')
    assert.ok(expanded.text.includes('[c_nosession]') && expanded.text.includes('来源缺少会话或序号区间'))

    const covered = await env.call({ action: 'expandSource', id: 'n_source_covered' })
    assert.equal(covered.ok, true)
    assert.ok(covered.text.includes('[c_covered]') && covered.text.includes('原文片段：无法展开'))
    assert.equal(covered.text.includes('COVERED_NOTE_SECRET'), false, 'hard forget 区间内的原文不得展开')

    const hidden = await env.call({ action: 'expandSource', id: 'n_source_hidden' })
    assert.equal(hidden.ok, false)
    assert.equal(hidden.error, '记忆不存在')

    const none = await env.call({ action: 'expandSource', id: 'n_source_none' })
    assert.equal(none.ok, false)
    assert.match(none.error, /没有可回查的来源纪要/)
  } finally {
    await env.fake.dispose()
  }
})

// ── 专用通道隔离:rule / SOUL 不被通用操作误伤 ──────────────────────────────

test('通用 archive / restore / hide 拒绝 rule 与 SOUL 记录:返回专用错误码,原记录与审计逐行不变', async () => {
  const env = await boot({
    memories: [
      ruleRecord({ id: 'r_channel', content: '一条律法', status: 'active', sourceCaptureIds: [] }),
      soulRecord({ id: 'm_soul_archived', status: 'archived', soulDecision: 'ignored', sourceCaptureIds: [] }),
      soulRecord({ id: 'm_soul_staged', status: 'staged', sourceCaptureIds: [] }),
    ],
  })
  try {
    const auditBefore = env.auditRows()
    const cases = [
      ['archive', 'r_channel', 'use-rule-channel'],
      ['restore', 'r_channel', 'use-rule-channel'],
      ['hide', 'r_channel', 'use-rule-channel'],
      ['restore', 'm_soul_archived', 'use-soul-channel'],
      ['archive', 'm_soul_staged', 'use-soul-channel'],
      ['hide', 'm_soul_staged', 'use-soul-channel'],
    ]
    for (const [action, id, code] of cases) {
      const res = await env.call({ action, id })
      assert.equal(res.ok, false, `${action} ${id} 必须被拒`)
      assert.equal(res.code, code, `${action} ${id} 返回稳定错误码`)
      assert.match(res.error, /未改动任何记录/)
    }
    assert.equal(env.memoryOf('r_channel').status, 'active')
    assert.equal(env.memoryOf('m_soul_archived').status, 'archived')
    assert.equal(env.memoryOf('m_soul_staged').status, 'staged')
    assert.equal(env.memoryOf('m_soul_staged').hidden, undefined)
    assert.equal(env.memoryOf('m_soul_staged').soulDecision, undefined)
    assert.deepEqual(env.auditRows(), auditBefore, '被拒后整张审计表逐行不变')
  } finally {
    await env.fake.dispose()
  }
})

test('R1a:hide 短正文记录只按 id 引用打码旧审计,不误伤仅恰好含相同短正文的无关审计', async () => {
  const env = await boot({
    notes: [
      noteRecord({
        id: 'n_short', title: '好的', content: '好的',
        blocks: [{ id: 'b1', role: 'summary', text: '好的' }],
        sourceCaptureIds: [],
      }),
    ],
    audit: [
      { id: 'au_ref', ts: T0, kind: 'notes-curated', detail: '整理完成 n_short:好的', sessionId: 'sess-a' },
      { id: 'au_same_session', ts: T0, kind: 'capture-saved', detail: '助手只回复了好的', sessionId: 'sess-a' },
      { id: 'au_other_session', ts: T0, kind: 'chat-note', detail: '好的', sessionId: 'sess-b' },
    ],
  })
  try {
    const hidden = await env.call({ action: 'hide', id: 'n_short' })
    assert.equal(hidden.ok, true, JSON.stringify(hidden))
    assert.equal(env.noteOf('n_short').hidden, true)

    const rows = env.auditRows()
    const byId = (id) => rows.find((row) => row.id === id)
    assert.equal(
      byId('au_ref').detail,
      '(正文已按 hard 屏蔽打码)[n_short] notes-curated',
      '引用被隐藏记录 id 的旧审计正文仍按既有脱敏文案打码',
    )
    assert.equal(byId('au_same_session').detail, '助手只回复了好的', '不引用 id、仅同会话且含“好的”的无关审计保持原样')
    assert.equal(byId('au_other_session').detail, '好的', '只含“好的”的其他审计保持原样')
    const redacted = rows.filter((row) => row.kind === 'forget-hard-redacted')
    assert.equal(redacted.length, 1, '只给真正引用 id 的旧审计记一条打码审计')
    assert.ok(redacted[0].detail.includes('n_short'))
    assert.equal(rows.some((row) => row.kind !== 'forget-hard-redacted' && String(row.detail).includes('好的')),
      true, '无关审计仍保留“好的”原文')
  } finally {
    await env.fake.dispose()
  }
})
