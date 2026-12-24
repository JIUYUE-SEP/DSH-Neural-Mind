/**
 * 退役旧事件/未决通道的负向回归(临时夹具,不读真实存储/配置)。
 * 历史行仍在旧 store.memories 里:检索语料、注入预览、owner 搜索、记忆页列表/详情/工作区、
 * recall/forget 工具都不得泄露或操作它;主题笔记/热缓冲/规则/SOUL 提议仍可用。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMemoriesHandlers } from '../lib/api/memories.js'
import { createObserveHandlers } from '../lib/api/observe.js'
import { createPersonaHandlers } from '../lib/api/persona.js'
import { createInjectionLog } from '../lib/injectionlog.js'
import { ignoredHistory } from '../lib/soulreview.js'
import { stageProposal } from '../lib/soulproposal.js'
import { createRecallTool } from '../lib/tools/recall.js'
import { createForgetTool } from '../lib/tools/forget.js'
import { createTestSearch as createSearch, lexicalEmbedder, memoryTable, testConfig, withLexVectors } from './helpers.mjs'

const logger = { info: () => {} }
const T0 = '2026-12-22T01:00:00.000Z'

function legacy(id, kind, over = {}) {
  return {
    id, kind, content: `历史${kind}正文 ${id}`, source: 'assistant', status: 'active',
    workspaceId: '/repo/a', workspaceLabel: 'repo-a', createdAt: T0, updatedAt: T0, eventTime: T0, ...over,
  }
}

function note(id, over = {}) {
  return {
    id, kind: 'note', title: `笔记 ${id}`, content: `现行笔记正文 ${id}`, scope: 'workspace', status: 'active', hidden: false,
    source: 'assistant', workspaceId: '/repo/a', workspaceLabel: 'repo-a', createdAt: T0, updatedAt: T0, ...over,
  }
}

function fixture() {
  const embedder = lexicalEmbedder()
  const cfg = testConfig({ autoRecall: true })
  const rankCfg = { ...cfg.decay, ...cfg.scoring }
  const oldEvent = legacy('m_11111111-1111-4111-8111-111111111111', 'event', { content: '部署口令 旧事件正文 OLD-EVENT' })
  const oldPending = legacy('m_22222222-2222-4222-8222-222222222222', 'pending', { status: 'staged', content: '部署口令 旧未决正文 OLD-PENDING' })
  // 行为律法与 SOUL 提议仍是保留的独立控制通道,不在本次退役范围;它们也不能被当普通记忆检索/注入。
  const liveRule = legacy('m_33333333-3333-4333-8333-333333333333', 'rule', { status: 'staged', content: '先验证再断言' })
  const liveSoul = legacy('m_44444444-4444-4444-8444-444444444444', 'soul', { entity: 'soul', status: 'staged', content: 'SOUL 提议正文' })
  const staleWorkspace = legacy('m_old_ws', 'event', { workspaceId: '/repo/old-only', workspaceLabel: 'old-only' })
  const liveNote = note('n_live', { title: '部署手册', content: '部署口令 现行笔记正文 LIVE-NOTE' })
  const globalNote = note('n_global', { scope: 'global', workspaceId: '', workspaceLabel: '', content: '全局偏好 GLOBAL-NOTE' })
  const archivedNote = note('n_archived', { status: 'archived', content: '已归档笔记正文' })
  const hiddenNote = note('n_hidden', { hidden: true, content: 'SECRET-HIDDEN-NOTE 不应泄露' })
  const hot = {
    id: 'hb_55555555-5555-4555-8555-555555555555', content: '部署口令 热缓冲原文 HOT-LIVE', sessionId: 'sess-a', turn: 1, digested: false, hidden: false,
    workspaceId: '/repo/a', workspaceLabel: 'repo-a', createdAt: T0,
  }
  const store = {
    memories: memoryTable(), notes: memoryTable(), captures: memoryTable(), hotbuffer: memoryTable(), audit: memoryTable(), outbox: memoryTable(),
    global: { get: () => undefined },
  }
  for (const m of [oldEvent, oldPending, liveRule, liveSoul, staleWorkspace]) store.memories.put(m.id, m)
  for (const n of [liveNote, globalNote, archivedNote, hiddenNote]) store.notes.put(n.id, n)
  store.hotbuffer.put(hot.id, hot)
  return { embedder, cfg, rankCfg, oldEvent, oldPending, liveRule, liveSoul, staleWorkspace, liveNote, globalNote, archivedNote, hiddenNote, hot, store }
}

const OLD_MARKERS = ['m_11111111-1111-4111-8111-111111111111', 'm_22222222-2222-4222-8222-222222222222', 'm_old_ws', 'OLD-EVENT', 'OLD-PENDING', '旧事件正文', '旧未决正文', 'old-only', 'SECRET-HIDDEN-NOTE']
function assertNoLegacy(text) {
  for (const marker of OLD_MARKERS) assert.equal(String(text).includes(marker), false, `不应泄露旧记录标记 ${marker}: ${String(text).slice(0, 300)}`)
}

function vectorNote(n, embedder) {
  return withLexVectors(n, embedder)
}

test('检索语料:历史事件/未决/规则/SOUL 行即使被喂进 rebuild 也不可召回,主题笔记正常命中', async () => {
  const f = fixture()
  const search = createSearch({ cfg: f.cfg, rankCfg: f.rankCfg, embedder: f.embedder, logger })
  const live = vectorNote(f.liveNote, f.embedder)
  const global = vectorNote(f.globalNote, f.embedder)
  search.rebuild([f.oldEvent, f.oldPending, f.liveRule, f.liveSoul, f.staleWorkspace], [], [live, global, f.archivedNote, f.hiddenNote])
  for (const old of [f.oldEvent, f.oldPending, f.liveRule, f.liveSoul, f.staleWorkspace]) {
    assert.equal(search.get(old.id), undefined, `旧记录 ${old.id} 不在语料`)
  }
  assert.equal(search.get(f.archivedNote.id), undefined, '归档笔记不进检索语料')
  assert.equal(search.get(f.hiddenNote.id), undefined, '隐藏笔记不进检索语料')
  assert.equal(search.get(f.liveNote.id)?.record.kind, 'note')
  const hits = await search.search({ query: '部署口令 现行笔记', purpose: 'recall', current: { workspaceId: '/repo/a', sessionId: 'sess-a' }, includeArchived: true, limit: 20 })
  assert.ok(Array.isArray(hits) && hits.length >= 1)
  assert.equal(hits.every((hit) => hit.record.kind === 'note' && hit.record.hidden !== true), true)
  assert.equal(hits.some((hit) => hit.id === f.liveNote.id), true)
  assertNoLegacy(JSON.stringify(hits))
})

test('记忆页 API 防线:旧行不出现在列表/详情/工作区/搜索/召回试验台,现行笔记与热缓冲正常', async () => {
  const f = fixture()
  const staleHits = [
    { id: f.oldEvent.id, ref: 'mem', record: f.oldEvent, score: 0.9, relevance: 0.9, parts: {} },
    { id: f.oldPending.id, ref: 'mem', record: f.oldPending, score: 0.88, relevance: 0.88, parts: {} },
    { id: f.liveRule.id, ref: 'mem', record: f.liveRule, score: 0.87, relevance: 0.87, parts: {} },
    { id: f.liveSoul.id, ref: 'mem', record: f.liveSoul, score: 0.86, relevance: 0.86, parts: {} },
    { id: f.hiddenNote.id, ref: 'mem', record: f.hiddenNote, score: 0.85, relevance: 0.85, parts: {} },
    { id: f.archivedNote.id, ref: 'mem', record: f.archivedNote, score: 0.84, relevance: 0.84, parts: {} },
    { id: f.globalNote.id, ref: 'mem', record: f.globalNote, score: 0.83, relevance: 0.83, parts: {} },
    { id: f.liveNote.id, ref: 'mem', record: f.liveNote, score: 0.82, relevance: 0.82, parts: {} },
    { id: f.hot.id, ref: 'hot', record: f.hot, score: 0.81, relevance: 0.81, parts: {} },
  ]
  // 替身故意模拟"旧索引/陈旧检索"返回所有旧行:API 必须自己再拦。
  const search = {
    diagnose: async () => ({
      hits: staleHits, vectorIds: staleHits.map((hit) => hit.id), cos: {}, poolSize: staleHits.length,
      vectorRan: true, coldStart: false, gate: { enabled: false }, rerank: null, vectorModel: f.embedder.model,
    }),
    search: async () => staleHits,
    get: (id) => staleHits.find((hit) => hit.id === id),
    lastFailure: () => '',
  }
  const handlers = createMemoriesHandlers({
    ctx: { get: () => undefined }, cfg: f.cfg, rankCfg: f.rankCfg, store: f.store, search,
    audit: { write: async () => {} }, logger, ops: undefined, embedder: f.embedder, curation: undefined,
  })

  const listed = handlers.list({ limit: 50 })
  assert.equal(listed.ok, true)
  assert.deepEqual(listed.rows.map((row) => row.id).sort(), [f.liveRule.id, f.liveSoul.id, 'n_archived', 'n_live'].sort(), '不传 scope 只出工作区主题笔记+规则/SOUL 控制记录,不出退役事件/未决与全局笔记')
  assert.equal(listed.rows.some((row) => [f.oldEvent.id, f.oldPending.id].includes(row.id)), false)
  const scoped = handlers.list({ scope: 'memory', limit: 50 })
  assert.deepEqual(scoped.rows.map((row) => row.id).sort(), ['n_archived', 'n_live'])
  assert.equal(scoped.rows.every((row) => row.kind === 'note'), true)
  assertNoLegacy(JSON.stringify(scoped))
  assert.equal(handlers.list({ kind: 'event' }).total, 0)
  assert.equal(handlers.list({ kind: 'pending' }).total, 0)

  for (const old of [f.oldEvent, f.oldPending, f.hiddenNote]) {
    const detail = handlers.detail({ id: old.id })
    assert.equal(detail.ok, false, `旧/隐藏记录 ${old.id} 详情不可用`)
    assertNoLegacy(JSON.stringify(detail))
  }
  assert.equal(handlers.detail({ id: f.liveNote.id }).ok, true)

  const workspaces = handlers.workspaces()
  assert.equal(workspaces.ok, true)
  assert.equal(workspaces.workspaces.some((row) => row.id === '/repo/old-only' || row.label === 'old-only'), false, '仅旧事件出现的工作区不进入现行选择器')
  assert.equal(workspaces.workspaces.some((row) => row.id === '/repo/a'), true)
  assertNoLegacy(JSON.stringify(workspaces))

  const preview = await handlers.recallPreview({ query: '部署口令', workspaceId: '/repo/a', limit: 10 })
  assert.equal(preview.ok, true, JSON.stringify(preview))
  assert.equal(preview.hits.some((row) => row.id === f.hiddenNote.id || row.id === f.archivedNote.id), false)
  assert.deepEqual(preview.hits.map((row) => row.id).sort(), [f.hot.id, 'n_global', 'n_live'].sort(), '只保留生效主题笔记(含可跨域注入的全局笔记)与未消化 L0')
  assertNoLegacy(JSON.stringify(preview))
  assert.equal(preview.preview.lines.some((line) => line.includes('SECRET-HIDDEN-NOTE') || line.includes('已归档笔记正文')), false)

  const memoryOnly = await handlers.searchAction({ query: '部署口令', scope: 'memory', limit: 20 })
  assert.equal(memoryOnly.ok, true)
  assert.deepEqual(memoryOnly.rows.map((row) => row.id), ['n_live'], 'scope=memory 只留工作区生效主题笔记')
  assertNoLegacy(JSON.stringify(memoryOnly))
  const owner = await handlers.searchAction({ query: '部署口令', limit: 20 })
  assert.equal(owner.ok, true)
  assert.deepEqual(owner.rows.map((row) => row.id).sort(), [f.hot.id, 'n_global', 'n_live'].sort(), 'owner 不传 scope 留现行主题笔记与 L0;旧行仍被拦')
  assertNoLegacy(JSON.stringify(owner))

  for (const action of ['archive', 'restore', 'hide']) {
    const old = f.oldEvent
    const res = await handlers[action]({ id: old.id })
    assert.equal(res.ok, false, `${action} 旧事件不可用`)
    assertNoLegacy(JSON.stringify(res))
  }
  assert.equal(f.store.memories.get(f.oldEvent.id).status, 'active', '旧行未被任何现行操作改写')
  assert.equal(f.store.memories.get(f.oldEvent.id).hidden, undefined)
})

test('工具 recall/forget:按 id、字面或语义都不返回/不操作旧行;现行笔记与热缓冲仍可用', async () => {
  const f = fixture()
  const embedder = f.embedder
  const live = vectorNote(f.liveNote, embedder)
  const global = vectorNote(f.globalNote, embedder)
  const search = createSearch({ cfg: f.cfg, rankCfg: f.rankCfg, embedder, logger })
  search.rebuild([f.oldEvent, f.oldPending, f.liveRule, f.liveSoul], [f.hot], [live, global, f.archivedNote, f.hiddenNote])
  const workspace = { resolve: async () => ({ id: '/repo/a', label: 'repo-a' }) }
  const exec = { agent: { session: { id: 'sess-a', header: { cwd: '/repo/a' } } } }
  const audit = { writes: [], write: async (kind, detail) => { audit.writes.push([kind, detail]) } }
  const opsCalls = []
  const ops = {
    archive: async (id) => {
      opsCalls.push(['archive', id])
      if (f.store.notes.get(id) === undefined) return { ok: false, error: '记忆不存在' }
      return { ok: true, record: f.store.notes.update(id, (cur) => ({ ...cur, status: 'archived' })) }
    },
    hardForget: async (id) => { opsCalls.push(['hardForget', id]); return { ok: false, error: '没有找到' } },
    expandOriginal: async () => undefined,
  }
  const usage = { recordCounters: () => {}, recordInjection: () => {} }
  const recall = createRecallTool({
    ctx: {}, cfg: f.cfg, rankCfg: f.rankCfg, search, store: f.store, workspace, audit, usage, logger, ops,
    isDisabledHere: () => false, disabledText: '',
  })
  const forget = createForgetTool({ search, store: f.store, workspace, audit, ops, isDisabledHere: () => false, disabledText: '' })

  for (const old of [f.oldEvent, f.oldPending]) {
    const byId = (await recall.execute({ query: old.id }, exec)).text
    assert.match(byId, /没有找到|没有匹配/)
    assert.equal(byId.includes(old.content), false)
    const byIdForget = (await forget.execute({ id: old.id }, exec)).text
    assert.match(byIdForget, /没有找到|没有匹配/)
    assert.equal(byIdForget.includes(old.content), false)
  }
  for (const control of [f.liveRule, f.liveSoul]) {
    const byId = (await recall.execute({ query: control.id }, exec)).text
    assert.equal(byId.includes(control.content), false, '律法/SOUL 提议不经普通召回展开')
  }
  const literalOld = (await recall.execute({ query: 'OLD-EVENT', mode: 'literal' }, exec)).text
  assert.match(literalOld, /没有匹配/)
  assertNoLegacy(literalOld)
  const semanticOld = (await recall.execute({ query: '旧未决正文' }, exec)).text
  assertNoLegacy(semanticOld)
  assert.equal(semanticOld.includes(f.oldPending.id), false)
  const forgetQuery = (await forget.execute({ query: '旧事件正文' }, exec)).text
  assertNoLegacy(forgetQuery)
  assert.equal(opsCalls.length, 0, '旧行/无现行候选时 forget 不进入任何写操作')

  const byNoteId = (await recall.execute({ query: f.liveNote.id }, exec)).text
  assert.ok(byNoteId.includes(f.liveNote.id) && byNoteId.includes('LIVE-NOTE'))
  const byHotId = (await recall.execute({ query: f.hot.id }, exec)).text
  assert.ok(byHotId.includes(f.hot.id) && byHotId.includes('HOT-LIVE'))
  const liveSearch = (await recall.execute({ query: '现行笔记正文 LIVE-NOTE' }, exec)).text
  assert.ok(liveSearch.includes(f.liveNote.id))
  assertNoLegacy(liveSearch)

  const archived = (await forget.execute({ id: f.liveNote.id }, exec)).text
  assert.match(archived, /已归档/)
  assert.deepEqual(opsCalls, [['archive', f.liveNote.id]], '现行主题笔记遗忘仍走 ops.archive')
  assert.equal(f.store.notes.get(f.liveNote.id).status, 'archived')
  assert.equal(f.store.memories.get(f.oldEvent.id).status, 'active')

  // 保留控制通道:工具 forget 仍可将律法候选/ SOUL 提议软归档为已忽略(写入 soulDecision),不触碰退役行。
  const archivedRule = (await forget.execute({ id: f.liveRule.id }, exec)).text
  assert.match(archivedRule, /已归档/)
  assert.equal(f.store.memories.get(f.liveRule.id).status, 'archived')
  const archivedSoul = (await forget.execute({ id: f.liveSoul.id }, exec)).text
  assert.match(archivedSoul, /已归档/)
  assert.equal(f.store.memories.get(f.liveSoul.id).status, 'archived')
  assert.equal(f.store.memories.get(f.liveSoul.id).soulDecision, 'ignored')
  assert.equal(opsCalls.length, 1, '控制类归档直接在工具内写状态,不进入 notes/hot 的 ops.archive')
  assert.equal(f.store.memories.get(f.oldEvent.id).status, 'active')
})

test('注入遥测历史保留,但按 id 回查摘要时不再回显退役事件/未决或控制记录正文', async () => {
  const f = fixture()
  const injectionLog = createInjectionLog({ max: 10 })
  injectionLog.record({
    mode: 'inject', sessionId: 'sess-a', records: 5, chars: 100,
    hitIds: [f.oldEvent.id, f.oldPending.id, f.liveRule.id, f.liveSoul.id, f.liveNote.id, f.hot.id],
  })
  const observe = createObserveHandlers({ cfg: f.cfg, store: f.store, logger, injectionLog })
  const listed = observe.injections({})
  assert.equal(listed.ok, true)
  assert.equal(listed.rows.length, 1, '历史遥测行本身保留')
  const items = listed.rows[0].items
  assert.ok(Array.isArray(items) && items.length >= 2)
  for (const id of [f.oldEvent.id, f.oldPending.id, f.liveRule.id, f.liveSoul.id]) {
    const item = items.find((row) => row.id === id)
    assert.ok(item, `历史日志里的 id 元数据仍可查:${id}`)
    assert.equal(item.excerpt, '', `退役/控制类记录不回查正文摘要:${id}`)
  }
  assert.ok(items.find((row) => row.id === f.liveNote.id).excerpt.includes('LIVE-NOTE'), '现行主题笔记摘要正常')
  assert.ok(items.find((row) => row.id === f.hot.id).excerpt.includes('HOT-LIVE'), '现行热缓冲摘要正常')
  const text = JSON.stringify(listed)
  for (const body of [f.oldEvent.content, f.oldPending.content, f.liveRule.content, f.liveSoul.content]) {
    assert.equal(text.includes(body), false, '旧行/控制记录正文不得经摘要泄露')
  }
})

test('旧事件/未决即使携带 entity:soul 也不能进入 SOUL 专用列表、采纳、忽略、回执、去重或通用通道', async () => {
  const f = fixture()
  const trapEvent = legacy('m_66666666-6666-4666-8666-666666666666', 'event', {
    entity: 'soul', status: 'staged', soulMode: 'replace', soulReason: 'TRAPPED-REASON', content: 'TRAPPED-SOUL-EVENT-BODY',
  })
  const trapPending = legacy('m_77777777-7777-4777-8777-777777777777', 'pending', {
    entity: 'soul', status: 'staged', soulMode: 'replace', content: 'TRAPPED-SOUL-PENDING-BODY',
  })
  const archivedTrap = legacy('m_88888888-8888-4888-8888-888888888888', 'pending', {
    entity: 'soul', status: 'archived', soulDecision: 'ignored', content: 'ARCHIVED-SOUL-TRAP-BODY',
  })
  for (const trap of [trapEvent, trapPending, archivedTrap]) f.store.memories.put(trap.id, trap)
  const writes = []
  const audit = { write: async (...args) => { writes.push(args) } }
  let commits = 0
  const fakeSoul = {
    path: 'C:/isolated/fake-SOUL.md', refresh: async () => ({ changed: false }), history: () => [],
    current: () => 'CURRENT SOUL TEXT', dailyUsed: () => 0,
    commit: async () => { commits += 1; return { ok: true } },
  }
  const persona = createPersonaHandlers({
    cfg: f.cfg, store: f.store, search: { upsertMemory: () => {} }, audit, soul: fakeSoul,
    profile: undefined, identity: undefined,
  })
  const trapIds = [trapEvent.id, trapPending.id, archivedTrap.id]
  const trapBodies = [trapEvent.content, trapPending.content, archivedTrap.content, 'TRAPPED-REASON']
  const assertNoTrap = (value, label) => {
    const text = JSON.stringify(value)
    for (const marker of [...trapIds, ...trapBodies]) assert.equal(text.includes(marker), false, `${label} 不应包含 ${marker}`)
  }

  const snapshot = await persona.soulSnapshot()
  assert.equal(snapshot.ok, true)
  assertNoTrap(snapshot, 'SOUL 列表')
  assert.equal(snapshot.proposals.some((p) => p.id === f.liveSoul.id), true, '真正 kind=soul 的提议仍在列表中')
  const adopted = await persona.soulAdoptProposal({ id: trapEvent.id })
  assert.equal(adopted.ok, false)
  assert.equal(commits, 0, '采纳必须拒绝旧行且不写 SOUL')
  const ignored = await persona.soulIgnoreProposal({ id: trapPending.id, reason: '不应生效' })
  assert.equal(ignored.ok, false)
  assert.equal(f.store.memories.get(trapPending.id).status, 'staged', '忽略不得改写旧行')
  assert.equal(f.store.memories.get(trapPending.id).soulDecision, undefined)
  assertNoTrap(ignored, 'SOUL 忽略响应')
  assert.deepEqual(ignoredHistory(f.store), [], '旧事件/未决不能进入忽略回执')

  const handlers = createMemoriesHandlers({
    ctx: { get: () => undefined }, cfg: f.cfg, rankCfg: { ...f.cfg.decay, ...f.cfg.scoring }, store: f.store,
    search: {}, audit, logger, ops: undefined, curation: undefined, embedder: f.embedder,
  })
  for (const trap of [trapEvent, trapPending]) {
    const archived = await handlers.archive({ id: trap.id })
    assert.equal(archived.ok, false)
    assert.equal(archived.error, '记忆不存在', '通用通道口径与详情一致,不提示它属于 SOUL 通道')
    assertNoTrap(archived, '通用归档响应')
    assert.equal((await handlers.hide({ id: trap.id })).error, '记忆不存在')
  }
  assert.equal(f.store.memories.get(trapEvent.id).status, 'staged')
  assert.equal(f.store.memories.get(trapEvent.id).hidden, undefined)

  // 去重不得被同正文的旧事件挡住;真正新写入的提议仍是 kind=soul。
  const f2 = fixture()
  const dedupTrap = { ...trapEvent, id: 'm_99999999-9999-4999-8999-999999999999' }
  f2.store.memories.put(dedupTrap.id, dedupTrap)
  const staged = await stageProposal({
    store: f2.store, search: {}, audit: { write: async () => {} }, cfg: f2.cfg,
    soul: { current: () => 'CURRENT SOUL TEXT' }, content: dedupTrap.content,
    reason: '新提议', sessionId: 'sess-new', ws: { id: '/repo/a', label: 'repo-a' },
  })
  assert.equal(staged.ok, true, '同正文旧事件不应被当成 SOUL 提议去重')
  assert.equal(staged.record.kind, 'soul')
  assert.equal(f2.store.memories.get(dedupTrap.id).status, 'staged', '旧行保持原样')
})

test('历史审计底层保留,但展示层不借旧审计行回显退役事件/未决正文或编号', async () => {
  const f = fixture()
  const liveDetail = 'notes-curated n_live: 现行主题笔记整理成功'
  f.store.audit.put('au_old_confirmed', { id: 'au_old_confirmed', ts: '2026-12-22T01:00:01.000Z', kind: 'staging-confirmed', detail: `${f.oldEvent.id}: ${f.oldEvent.content}` })
  f.store.audit.put('au_old_extracted', { id: 'au_old_extracted', ts: '2026-12-22T01:00:02.000Z', kind: 'extract-created', detail: `${f.oldPending.id}: ${f.oldPending.content}` })
  f.store.audit.put('au_old_archive', { id: 'au_old_archive', ts: '2026-12-22T01:00:03.000Z', kind: 'memory-archived', detail: `${f.oldEvent.id}: ${f.oldEvent.content}` })
  f.store.audit.put('au_live', { id: 'au_live', ts: '2026-12-22T01:00:04.000Z', kind: 'notes-curated', detail: liveDetail })
  const audit = { write: async () => {} }
  const search = { upsertMemory: () => {} }
  const memories = createMemoriesHandlers({
    ctx: { get: () => undefined }, cfg: f.cfg, rankCfg: { ...f.cfg.decay, ...f.cfg.scoring }, store: f.store,
    search, audit, logger, ops: undefined, curation: undefined, embedder: f.embedder,
  })
  const observe = createObserveHandlers({ cfg: f.cfg, store: f.store, logger })
  const listed = memories.auditList({ limit: 20 })
  const overview = await observe.overview()
  for (const [label, rows] of [['审计页', listed.rows], ['总览最近审计', overview.audit.recent]]) {
    assert.equal(rows.length, 4, `${label} 历史行数量仍保留`)
    for (const oldId of ['au_old_confirmed', 'au_old_extracted', 'au_old_archive']) {
      const row = rows.find((r) => r.id === oldId)
      assert.ok(row, `${label} 保留 ${oldId}`)
      assert.match(row.detail, /已退役/, `${label} 的 ${oldId} detail 已脱敏`)
      for (const marker of [f.oldEvent.id, f.oldPending.id, f.oldEvent.content, f.oldPending.content, '历史event正文', '历史pending正文']) {
        assert.equal(JSON.stringify(row).includes(marker), false, `${label} 的 ${oldId} 不泄露 ${marker}`)
      }
    }
    assert.equal(rows.find((r) => r.id === 'au_live').detail, liveDetail, `${label} 的现行笔记审计照常展示`)
  }
  assert.equal(f.store.audit.get('au_old_confirmed').detail, `${f.oldEvent.id}: ${f.oldEvent.content}`, '只脱敏展示,不改历史审计底层数据')
})
