/**
 * 「关于用户」主题笔记 API 契约:
 *  - noteList:只返回 scope==='global' 且未 hidden 的笔记(含已归档),带展示字段/来源/版本;
 *  - noteArchive / noteRestore / noteHide:委托 lib/ops.js,操作后列表即时反映状态;
 *  - noteHide 复用 hardForget 级联:隐藏自身并下架引用同源纪要的笔记,被隐藏者不再可见;
 *  - stats / overview 透出主题笔记计数,旧字段不动;
 *  - 新动作沿用既有同源 JSON 路由闸门。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply, Config } from '../lib/index.js'
import { createMemoriesHandlers } from '../lib/api/memories.js'
import { createFakeCtx, memoryTable, testConfig, waitFor } from './helpers.mjs'

function fakeReqRes(body, headers = {}) {
  const req = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-neural-mind-client': '1', ...headers },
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

function capture(id, over = {}) {
  return {
    id,
    workspaceId: 'A:/repo/a',
    workspaceLabel: 'repo-a',
    sessionId: `sess-${id}`,
    partIndex: 0,
    turnStart: 1,
    turnEnd: 2,
    startSeq: 1,
    endSeq: 2,
    content: `用户纪要 ${id}`,
    status: 'done',
    attempts: 0,
    createdAt: '2026-12-19T01:00:00.000Z',
    updatedAt: '2026-12-19T01:00:00.000Z',
    hidden: false,
    ...over,
  }
}

function note(id, over = {}) {
  const title = over.title ?? `主题 ${id}`
  const scopeNote = over.scopeNote ?? '只记用户本人的跨项目稳定偏好'
  const blocks = over.blocks ?? [
    { id: 'b1', role: 'summary', text: `${id} 的当前结论` },
    { id: 'b2', role: 'detail', text: `${id} 的细节` },
  ]
  return {
    id,
    kind: 'note',
    scope: 'global',
    scopeId: '__global__',
    workspaceId: '__global__',
    title,
    scopeNote,
    blocks,
    content: `【${title}】\n范围：${scopeNote}\n${blocks.map((b) => b.text).join('\n')}`,
    topic: title,
    sourceCaptureIds: ['c_1'],
    revision: 1,
    status: 'active',
    source: 'unknown',
    importance: 6,
    confidence: 0.8,
    eventTime: '2026-12-19T01:00:00.000Z',
    createdAt: '2026-12-19T01:00:00.000Z',
    updatedAt: '2026-12-19T03:00:00.000Z',
    sessionId: '',
    hidden: false,
    ...over,
  }
}

/** 启动带 fake webServer 的插件实例;seed 在 apply 前写 notes / captures / memories 表。 */
async function bootNotes({ notes = [], captures = [], memories = [] } = {}) {
  const fake = createFakeCtx({})
  fake.tables.notes = memoryTable()
  fake.tables.captures = memoryTable()
  for (const row of captures) await fake.tables.captures.put(row.id, row)
  for (const row of notes) await fake.tables.notes.put(row.id, row)
  if (memories.length > 0) {
    fake.tables.memories = memoryTable()
    for (const row of memories) await fake.tables.memories.put(row.id, row)
  }
  let route = null
  fake.ctx.get = (name) => {
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'webServer') return { register: (definition) => { route = definition; return () => {} } }
    return undefined
  }
    // 现行 notes 存储域照常打开;后台调度由假 ctx/timer 隔离,不干扰 API 契约测试。
    const config = Config['~standard'].validate({}).value
  apply(fake.ctx, config)
  assert.ok(await waitFor(() => route !== null), 'webServer 注册 /neural-mind/api')
  const call = async (body, headers = {}) => {
    const { req, res } = fakeReqRes(body, headers)
    await route.handler(req, res)
    return { status: res.status, body: JSON.parse(res.body) }
  }
  return { fake, route, call }
}

test('noteList:空库返回空列表;stats/overview 的主题笔记计数全为 0,旧事件/未决聚合已移除', async () => {
  const booted = await bootNotes()
  try {
    const listed = await booted.call({ action: 'noteList' })
    assert.equal(listed.status, 200)
    assert.deepEqual(listed.body, { ok: true, total: 0, rows: [] })

    const stats = await booted.call({ action: 'stats' })
    assert.equal(stats.body.ok, true)
    assert.deepEqual(stats.body.notes, {
      total: 0, active: 0, archived: 0, hidden: 0,
      global: { total: 0, active: 0, archived: 0 },
      workspace: { total: 0, active: 0, archived: 0 },
    })
    assert.equal(typeof stats.body.active, 'number', '旧 stats 字段仍在')
    assert.equal(typeof stats.body.persisted, 'boolean')

    const overview = await booted.call({ action: 'overview' })
    assert.equal(overview.body.ok, true)
    assert.deepEqual(overview.body.notes, stats.body.notes, 'overview 顶层 notes 与 stats.notes 同口径')
    assert.deepEqual(overview.body.stats.notes, stats.body.notes)
    assert.equal(overview.body.stats.active, 0, '旧 stats.active 口径未变')
    assert.equal(Object.hasOwn(overview.body, 'kinds'), false)
    assert.equal(Object.hasOwn(overview.body, 'memoryStats'), false)
    assert.equal(Object.hasOwn(overview.body, 'recentLearned'), false)
  } finally {
    await booted.fake.dispose()
  }
})

test('noteList:只列全局未隐藏笔记(含已归档),返回范围/正文/更新时间/来源/版本并按更新时间倒序', async () => {
  const captures = [
    capture('c_1', { workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a' }),
    capture('c_2', { workspaceId: 'A:/repo/b', workspaceLabel: 'repo-b' }),
  ]
  const notes = [
    note('n_new', {
      title: '回复偏好', scopeNote: '跨项目沟通风格，不含代码规范',
      sourceCaptureIds: ['c_1', 'c_2'], revision: 3,
      updatedAt: '2026-12-19T05:00:00.000Z', createdAt: '2026-12-18T01:00:00.000Z',
    }),
    note('n_old_archived', {
      title: '称呼偏好', sourceCaptureIds: ['c_1'], status: 'archived', archiveReason: 'user-archived',
      updatedAt: '2026-12-19T04:00:00.000Z',
    }),
    note('n_no_source', { title: '饮食偏好', sourceCaptureIds: [], updatedAt: '2026-12-19T02:00:00.000Z' }),
    note('n_hidden', { title: '已彻底隐藏的笔记', hidden: true, updatedAt: '2026-12-19T09:00:00.000Z' }),
    note('n_ws', { title: '工作区笔记', scope: 'workspace', scopeId: 'A:/repo/a', workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a', updatedAt: '2026-12-19T08:00:00.000Z' }),
  ]
  const booted = await bootNotes({ notes, captures })
  try {
    const listed = await booted.call({ action: 'noteList' })
    assert.equal(listed.body.ok, true)
    assert.equal(listed.body.total, 3, '隐藏与工作区笔记都不进「关于用户」列表')
    assert.deepEqual(listed.body.rows.map((row) => row.id), ['n_new', 'n_old_archived', 'n_no_source'], '按 updatedAt 新→旧')

    const newRow = listed.body.rows[0]
    assert.equal(newRow.kind, 'note')
    assert.equal(newRow.scope, 'global')
    assert.equal(newRow.title, '回复偏好')
    assert.equal(newRow.scopeNote, '跨项目沟通风格，不含代码规范')
    assert.match(newRow.content, /回复偏好/)
    assert.match(newRow.content, /n_new 的当前结论/)
    assert.equal(newRow.revision, 3)
    assert.equal(newRow.status, 'active')
    assert.equal(newRow.updatedAt, '2026-12-19T05:00:00.000Z')
    assert.equal(newRow.createdAt, '2026-12-18T01:00:00.000Z')
    assert.deepEqual(newRow.blocks, [
      { id: 'b1', role: 'summary', text: 'n_new 的当前结论' },
      { id: 'b2', role: 'detail', text: 'n_new 的细节' },
    ])
    assert.deepEqual(newRow.sourceCaptureIds, ['c_1', 'c_2'])
    assert.deepEqual(newRow.sourceWorkspaces, [
      { id: 'A:/repo/a', label: 'repo-a' },
      { id: 'A:/repo/b', label: 'repo-b' },
    ])
    assert.equal('vectors' in newRow, false, '列表不下发向量本体')
    assert.equal('hidden' in newRow, false)

    const archivedRow = listed.body.rows[1]
    assert.equal(archivedRow.status, 'archived')
    assert.equal(archivedRow.archiveReason, 'user-archived')
    assert.deepEqual(archivedRow.sourceWorkspaces, [{ id: 'A:/repo/a', label: 'repo-a' }])
    assert.deepEqual(listed.body.rows[2].sourceCaptureIds, [])
    assert.deepEqual(listed.body.rows[2].sourceWorkspaces, [])

    assert.equal(listed.body.rows.some((row) => row.id === 'n_hidden'), false, 'hidden 笔记绝不列出')
    assert.equal(listed.body.rows.some((row) => row.id === 'n_ws'), false, '工作区笔记不列在全局页')

    const stats = (await booted.call({ action: 'stats' })).body.notes
    assert.deepEqual(stats, {
      total: 4, active: 3, archived: 1, hidden: 1,
      global: { total: 3, active: 2, archived: 1 },
      workspace: { total: 1, active: 1, archived: 0 },
    })
    const overview = (await booted.call({ action: 'overview' })).body
    assert.deepEqual(overview.notes, stats)
    assert.deepEqual(overview.stats.notes, stats)
  } finally {
    await booted.fake.dispose()
  }
})

test('noteArchive / noteRestore:状态切换并立即反映到列表;缺失/未知 id 给稳定错误', async () => {
  const booted = await bootNotes({ captures: [capture('c_1')], notes: [note('n_1', { title: '回复偏好' })] })
  try {
    const missing = await booted.call({ action: 'noteArchive', id: '' })
    assert.equal(missing.body.ok, false)
    assert.equal(missing.body.code, 'missing-id')
    const unknown = await booted.call({ action: 'noteRestore', id: 'n_missing' })
    assert.equal(unknown.body.ok, false)
    assert.equal(unknown.body.code, 'note-not-found')

    const archived = await booted.call({ action: 'noteArchive', id: 'n_1' })
    assert.equal(archived.body.ok, true)
    assert.equal(archived.body.note.status, 'archived')
    assert.equal(archived.body.note.id, 'n_1')
    let listed = await booted.call({ action: 'noteList' })
    assert.equal(listed.body.total, 1, '已归档仍显示在列表')
    assert.equal(listed.body.rows[0].status, 'archived')
    let stats = (await booted.call({ action: 'stats' })).body.notes
    assert.deepEqual(stats.global, { total: 1, active: 0, archived: 1 })

    // 幂等:再次归档不报错、状态不变
    const again = await booted.call({ action: 'noteArchive', id: 'n_1' })
    assert.equal(again.body.ok, true)
    assert.equal(again.body.note.status, 'archived')

    const restored = await booted.call({ action: 'noteRestore', id: 'n_1' })
    assert.equal(restored.body.ok, true)
    assert.equal(restored.body.note.status, 'active')
    listed = await booted.call({ action: 'noteList' })
    assert.equal(listed.body.rows[0].status, 'active')
    stats = (await booted.call({ action: 'stats' })).body.notes
    assert.deepEqual(stats.global, { total: 1, active: 1, archived: 0 })

    // 幂等:再次恢复不报错
    const restoredAgain = await booted.call({ action: 'noteRestore', id: 'n_1' })
    assert.equal(restoredAgain.body.ok, true)
    assert.equal(restoredAgain.body.note.status, 'active')
  } finally {
    await booted.fake.dispose()
  }
})

test('noteHide:彻底隐藏自身并级联同源笔记,之后列表不可见且不能恢复/归档;其他笔记不受影响', async () => {
  const captures = [
    capture('c_1', { workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a' }),
    capture('c_2', { workspaceId: 'A:/repo/b', workspaceLabel: 'repo-b' }),
  ]
  const notes = [
    note('n_1', { title: '引用 c_1 的笔记', sourceCaptureIds: ['c_1'] }),
    note('n_2', { title: '同时引用 c_1 c_2', sourceCaptureIds: ['c_1', 'c_2'] }),
    note('n_3', { title: '只引用 c_2', sourceCaptureIds: ['c_2'] }),
  ]
  const booted = await bootNotes({ notes, captures })
  try {
    const hidden = await booted.call({ action: 'noteHide', id: 'n_1' })
    assert.equal(hidden.body.ok, true)
    assert.equal(hidden.body.hidden, true)
    assert.equal(hidden.body.id, 'n_1')
    assert.equal(hidden.body.notesAffected.includes('n_1'), true)
    assert.equal(hidden.body.notesAffected.includes('n_2'), true, '同源笔记一起下架')
    assert.equal(hidden.body.notesAffected.includes('n_3'), false)
    assert.equal('record' in hidden.body, false, '隐藏后不回传正文记录')
    assert.equal(JSON.stringify(hidden.body).includes('引用 c_1 的笔记'), false, '隐藏响应不携带被隐藏正文')

    const stored = await booted.fake.tables.notes.get('n_1')
    assert.equal(stored.hidden, true)
    assert.equal(stored.status, 'archived')
    assert.equal((await booted.fake.tables.notes.get('n_2')).hidden, true, '被级联的笔记也标 hidden')
    assert.equal((await booted.fake.tables.captures.get('c_1')).hidden, true, '来源纪要一并隐藏')
    assert.equal((await booted.fake.tables.captures.get('c_1')).content, '', '被隐藏纪要正文清空')
    assert.equal((await booted.fake.tables.captures.get('c_2')).hidden, false)

    const listed = await booted.call({ action: 'noteList' })
    assert.deepEqual(listed.body.rows.map((row) => row.id), ['n_3'], '彻底隐藏后列表不可见,未受牵连的仍在')
    assert.equal(listed.body.total, 1)

    const stats = (await booted.call({ action: 'stats' })).body.notes
    assert.deepEqual(stats, {
      total: 1, active: 1, archived: 0, hidden: 2,
      global: { total: 1, active: 1, archived: 0 },
      workspace: { total: 0, active: 0, archived: 0 },
    })
    const overview = (await booted.call({ action: 'overview' })).body
    assert.deepEqual(overview.notes, stats)

    // 已彻底隐藏的笔记不能借恢复/归档动作回到列表
    const restore = await booted.call({ action: 'noteRestore', id: 'n_1' })
    assert.equal(restore.body.ok, false)
    assert.match(restore.body.error, /彻底隐藏/)
    const archive = await booted.call({ action: 'noteArchive', id: 'n_2' })
    assert.equal(archive.body.ok, false)
    assert.match(archive.body.error, /彻底隐藏/)
    const hideAgain = await booted.call({ action: 'noteHide', id: 'n_1' })
    assert.equal(hideAgain.body.ok, false)
    assert.equal((await booted.call({ action: 'noteList' })).body.total, 1, '失败动作后列表仍只剩 n_3')
  } finally {
    await booted.fake.dispose()
  }
})

test('新动作沿用同源 JSON 路由闸门:缺客户端头 / 跨源 Origin / 未知 id 均被拒', async () => {
  const booted = await bootNotes({ captures: [capture('c_1')], notes: [note('n_1')] })
  try {
    const noHeader = await booted.call({ action: 'noteHide', id: 'n_1' }, { 'x-neural-mind-client': undefined })
    assert.equal(noHeader.status, 403)
    assert.deepEqual(noHeader.body, { ok: false, error: 'forbidden' })
    const badOrigin = await booted.call({ action: 'noteList' }, { origin: 'http://evil.example', host: '127.0.0.1:64148' })
    assert.equal(badOrigin.status, 403)
    assert.deepEqual(badOrigin.body, { ok: false, error: 'forbidden' })
    // 被拒的请求没有产生任何状态变化
    assert.equal((await booted.call({ action: 'noteList' })).body.rows[0].status, 'active')
    assert.equal((await booted.fake.tables.notes.get('n_1')).hidden, false)

    const sameOrigin = await booted.call({ action: 'noteList' }, { origin: 'http://127.0.0.1:64148', host: '127.0.0.1:64148' })
    assert.equal(sameOrigin.status, 200)
    assert.equal(sameOrigin.body.ok, true)

    const badId = await booted.call({ action: 'noteHide', id: 'mem_not_a_note' })
    assert.equal(badId.body.ok, false)
    assert.equal(badId.body.code, 'note-not-found')
  } finally {
    await booted.fake.dispose()
  }
})

// ── 工作区主题笔记接入「记忆」页 API ─────────────────────────────────────────

function legacyMemory(id, over = {}) {
  return {
    id, content: '项目统一用 pnpm 管理依赖', kind: 'event', source: 'user', importance: 5, confidence: 0.8,
    eventTime: '2026-12-19T02:00:00.000Z', workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a', sessionId: 'sess-m',
    status: 'active', createdAt: '2026-12-19T02:00:00.000Z', ...over,
  }
}

test('记忆页 API:工作区主题笔记进入 list(scope=memory)/query/workspace/status/kind 与 facets,排除 hidden 和全局', async () => {
  const captures = [capture('c_1', { workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a' })]
  const active = note('n_active', {
    scope: 'workspace', scopeId: 'A:/repo/a', workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a',
    title: '依赖管理', scopeNote: '只记这个项目使用的包管理器',
    blocks: [{ id: 'b1', role: 'summary', text: '项目统一用 pnpm 管理依赖。' }, { id: 'b2', role: 'detail', text: '不要用 npm。' }],
    content: '【依赖管理】\n范围：只记这个项目使用的包管理器\n项目统一用 pnpm 管理依赖。\n不要用 npm。',
    revision: 2, updatedAt: '2026-12-19T06:00:00.000Z', sourceCaptureIds: ['c_1'],
  })
  const archived = note('n_archived', {
    scope: 'workspace', scopeId: 'A:/repo/a', workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a',
    title: '发布流程', scopeNote: '只记本仓库发布步骤', status: 'archived', archiveReason: 'user-archived',
    content: '【发布流程】\n范围：只记本仓库发布步骤\n先跑测试再发版。', updatedAt: '2026-12-19T04:00:00.000Z',
  })
  const hidden = note('n_hidden', {
    scope: 'workspace', scopeId: 'A:/repo/a', workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a',
    title: '不该出现的隐藏笔记', hidden: true, content: '【不该出现的隐藏笔记】\n隐藏正文',
  })
  const globalNote = note('n_global', { title: '全局偏好', content: '【全局偏好】\npnpm 也是全局偏好' })
  const legacy = legacyMemory('mem_1')
  const booted = await bootNotes({ notes: [active, archived, hidden, globalNote], captures, memories: [legacy] })
  try {
    const listed = await booted.call({ action: 'list', scope: 'memory', limit: 50 })
    assert.equal(listed.body.ok, true)
    assert.deepEqual(listed.body.rows.map((row) => row.id).sort(), ['n_active', 'n_archived'].sort())
    assert.equal(listed.body.rows.some((row) => row.id === 'mem_1'), false, '历史事件即使还在旧表也不能进入列表')
    assert.equal(listed.body.rows.some((row) => row.id === 'n_hidden'), false, 'hidden 工作区笔记不列出')
    assert.equal(listed.body.rows.some((row) => row.id === 'n_global'), false, '全局笔记不进记忆页列表')
    const row = listed.body.rows.find((item) => item.id === 'n_active')
    assert.equal(row.kind, 'note')
    assert.equal(row.scope, 'workspace')
    assert.equal(row.title, '依赖管理')
    assert.equal(row.scopeNote, '只记这个项目使用的包管理器')
    assert.match(row.content, /项目统一用 pnpm 管理依赖/)
    assert.equal(row.updatedAt, '2026-12-19T06:00:00.000Z')
    assert.equal(row.revision, 2)
    assert.equal(row.workspaceLabel, 'repo-a')
    assert.deepEqual(row.sourceCaptureIds, ['c_1'])
    assert.deepEqual(row.sourceWorkspaces, [{ id: 'A:/repo/a', label: 'repo-a' }])
    assert.equal(row.hidden, false)
    assert.equal(listed.body.facets.kinds.note, 2, '主题笔记计入 note 分面')
    assert.deepEqual(listed.body.facets.status, { active: 1, staged: 0, archived: 1 })
    const archivedOnly = await booted.call({ action: 'list', scope: 'memory', status: 'archived' })
    assert.deepEqual(archivedOnly.body.rows.map((item) => item.id), ['n_archived'])
    const noteOnly = await booted.call({ action: 'list', scope: 'memory', kind: 'note' })
    assert.deepEqual(noteOnly.body.rows.map((item) => item.id).sort(), ['n_active', 'n_archived'].sort())
    const byWorkspace = await booted.call({ action: 'list', scope: 'memory', kind: 'note', workspaceId: 'A:/repo/a' })
    assert.equal(byWorkspace.body.total, 2)
    assert.equal((await booted.call({ action: 'list', scope: 'memory', kind: 'note', workspaceId: 'A:/repo/other' })).body.total, 0)
    const byQuery = await booted.call({ action: 'list', scope: 'memory', query: '依赖管理' })
    assert.deepEqual(byQuery.body.rows.map((item) => item.id), ['n_active'], '可按标题/范围/正文搜索到笔记')
    const legacyDefault = await booted.call({ action: 'list', limit: 50 })
    assert.equal(legacyDefault.body.rows.some((item) => item.id === 'mem_1'), false, '不传 scope 仍不返回历史事件')
    assert.equal(legacyDefault.body.rows.some((item) => item.kind === 'note'), true, '不传 scope/kind 返回现行笔记(及律法/SOUL 控制记录)')
    assert.equal(legacyDefault.body.facets.kinds.note, 2)

    const detail = await booted.call({ action: 'detail', id: 'n_active' })
    assert.equal(detail.body.ok, true)
    assert.equal(detail.body.row.kind, 'note')
    assert.equal(detail.body.row.title, '依赖管理')
    assert.equal(detail.body.row.scopeNote, '只记这个项目使用的包管理器')
    assert.deepEqual(detail.body.row.blocks.map((b) => b.id), ['b1', 'b2'])
    assert.equal(detail.body.row.revision, 2)
    assert.equal(detail.body.row.updatedAt, '2026-12-19T06:00:00.000Z')
    assert.equal(detail.body.row.sourceExpandable, true, '带来源纪要的主题笔记在记忆页可直接展开')
    assert.equal((await booted.call({ action: 'detail', id: 'n_archived' })).body.row.status, 'archived')
    assert.deepEqual((await booted.call({ action: 'detail', id: 'n_hidden' })).body, { ok: false, error: '记忆不存在' }, 'hidden 笔记按 id 也读不出')
    const globalDetail = await booted.call({ action: 'detail', id: 'n_global' })
    assert.equal(globalDetail.body.ok, false)
    assert.equal(globalDetail.body.code, 'use-about-channel', '全局笔记引导去关于用户页签')

    // 此实例没有 embedding/重排:语义搜索必须明确不可用,不能像旧实现那样自动改跑字面并返回笔记。
    const searchMemory = await booted.call({ action: 'search', query: 'pnpm', scope: 'memory', limit: 20 })
    assert.equal(searchMemory.body.ok, false)
    assert.match(searchMemory.body.error, /记忆语义检索不可用/)
    assert.equal(Object.hasOwn(searchMemory.body, 'rows'), false, '不可用时不返回字面兜底行')
  } finally {
    await booted.fake.dispose()
  }
})

test('记忆页语义搜索:命中工作区主题笔记返回 note 行;不可用时 fail-closed 且不调用 literal', async () => {
  const active = note('n_active', {
    scope: 'workspace', scopeId: 'A:/repo/a', workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a',
    title: '依赖管理', scopeNote: '只记这个项目使用的包管理器',
    blocks: [{ id: 'b1', role: 'summary', text: '项目统一用 pnpm 管理依赖。' }],
    content: '【依赖管理】\n范围：只记这个项目使用的包管理器\n项目统一用 pnpm 管理依赖。',
    revision: 2, updatedAt: '2026-12-19T06:00:00.000Z',
  })
  const cfg = testConfig({})
  const store = { memories: memoryTable(), hotbuffer: memoryTable(), notes: memoryTable(), captures: memoryTable(), outbox: memoryTable(), audit: memoryTable() }
  await store.notes.put(active.id, active)
  let literalCalls = 0
  const make = (search) => createMemoriesHandlers({
    ctx: { get: () => undefined }, cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, store, search,
    audit: { write: async () => {} }, logger: { info: () => {} }, ops: undefined, embedder: undefined, curation: undefined,
  })
  const hit = { id: active.id, ref: 'mem', record: active, score: 0.2, relevance: 0.9, parts: {} }
  const up = make({
    search: async () => [hit],
    literal: async () => { literalCalls += 1; return [] },
    lastFailure: () => '',
  })
  const body = await up.searchAction({ query: 'pnpm', scope: 'memory', limit: 20 })
  assert.equal(body.ok, true)
  assert.equal(body.matchedBy, 'semantic')
  assert.equal(body.semanticAvailable, true)
  assert.equal(body.rows.length, 1)
  assert.equal(body.rows[0].id, active.id)
  assert.equal(body.rows[0].kind, 'note')
  assert.equal(body.rows[0].title, '依赖管理')
  assert.equal(body.rows[0].scope, 'workspace')
  assert.equal(body.rows[0].workspaceLabel, 'repo-a')
  assert.equal(body.rows[0].revision, 2)
  assert.equal(literalCalls, 0, '语义命中时永不走字面')

  const down = make({
    search: async () => null,
    literal: async () => { literalCalls += 1; return [hit] },
    lastFailure: () => '本地重排模型还在加载中',
  })
  const failed = await down.searchAction({ query: 'pnpm', scope: 'memory', limit: 20 })
  assert.equal(failed.ok, false)
  assert.match(failed.error, /本地重排模型还在加载中/)
  assert.match(failed.error, /不会退回余弦或字面匹配/)
  assert.equal(failed.semanticAvailable, false)
  assert.equal(Object.hasOwn(failed, 'rows'), false)
  assert.equal(Object.hasOwn(failed, 'matchedBy'), false)
  assert.equal(literalCalls, 0, '语义不可用时绝不自动调用字面检索')
})

test('记忆页 API:工作区主题笔记 archive/restore/hide 复用 ops 并立即生效;全局笔记走 about 通道;旧 sensitive 动作已下线', async () => {
  const captures = [
    capture('c_1', { workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a' }),
    capture('c_2', { workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a' }),
  ]
  const wsNote = note('n_ws', {
    scope: 'workspace', scopeId: 'A:/repo/a', workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a',
    title: '依赖管理', content: '【依赖管理】\n范围：本仓库\n统一用 pnpm。', sourceCaptureIds: ['c_1'],
  })
  const wsNote2 = note('n_ws2', {
    scope: 'workspace', scopeId: 'A:/repo/a', workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a',
    title: '脚本约定', content: '【脚本约定】\n范围：本仓库\n脚本用 pnpm run。', sourceCaptureIds: ['c_1', 'c_2'],
  })
  const globalNote = note('n_global', { title: '全局偏好', content: '【全局偏好】\n范围：全局\n偏好简短回复。', sourceCaptureIds: [] })
  const booted = await bootNotes({ notes: [wsNote, wsNote2, globalNote], captures })
  try {
    const archived = await booted.call({ action: 'archive', id: 'n_ws' })
    assert.equal(archived.body.ok, true)
    assert.equal(archived.body.row.status, 'archived')
    assert.equal(archived.body.row.kind, 'note')
    assert.equal(archived.body.row.title, '依赖管理')
    assert.equal((await booted.fake.tables.notes.get('n_ws')).status, 'archived')
    let listed = await booted.call({ action: 'list', scope: 'memory', kind: 'note' })
    assert.equal(listed.body.rows.find((item) => item.id === 'n_ws').status, 'archived')
    const restored = await booted.call({ action: 'restore', id: 'n_ws' })
    assert.equal(restored.body.ok, true)
    assert.equal(restored.body.row.status, 'active')
    listed = await booted.call({ action: 'list', scope: 'memory', kind: 'note' })
    assert.equal(listed.body.rows.find((item) => item.id === 'n_ws').status, 'active')

    const sensitive = await booted.call({ action: 'sensitive', id: 'n_ws', sensitive: true })
    assert.equal(sensitive.body.ok, false)
    assert.equal(sensitive.body.error, 'unknown action')
    assert.equal((await booted.call({ action: 'sensitive', id: 'n_global', sensitive: true })).body.error, 'unknown action')
    assert.equal((await booted.fake.tables.notes.get('n_ws')).sensitive, undefined, '旧 sensitive 动作不修改笔记')
    assert.equal((await booted.call({ action: 'archive', id: 'n_global' })).body.code, 'use-about-channel', '全局笔记不能从记忆页通用动作归档')
    assert.equal((await booted.fake.tables.notes.get('n_global')).status, 'active')

    const hidden = await booted.call({ action: 'hide', id: 'n_ws' })
    assert.equal(hidden.body.ok, true)
    assert.equal(hidden.body.hidden, true)
    assert.equal('row' in hidden.body, false, '隐藏后不回传笔记正文')
    assert.equal((await booted.fake.tables.notes.get('n_ws')).hidden, true)
    assert.equal((await booted.fake.tables.notes.get('n_ws2')).hidden, true, '共用来源纪要的同域笔记级联隐藏')
    listed = await booted.call({ action: 'list', scope: 'memory', kind: 'note' })
    assert.equal(listed.body.rows.some((item) => item.id === 'n_ws' || item.id === 'n_ws2'), false, '隐藏后列表不可见')
    assert.equal((await booted.call({ action: 'detail', id: 'n_ws' })).body.error, '记忆不存在')
    assert.equal((await booted.call({ action: 'restore', id: 'n_ws' })).body.ok, false, '隐藏后不能恢复')
    const overview = (await booted.call({ action: 'stats' })).body.notes
    assert.equal(overview.global.total, 1, '全局笔记仍在')
    assert.equal(overview.workspace.total, 0, '隐藏后的工作区笔记不计入可见计数')
  } finally {
    await booted.fake.dispose()
  }
})

// ── 召回试验台:note 预览复用 renderNoteHit、遵守预算、过滤 hidden ─────────────

function previewHandlers({ hits, cfgOver = {} }) {
  const cfg = testConfig({ excerptChars: 800, injectMaxChars: 2000, sessionInjectMaxChars: 6000, ...cfgOver })
  const store = { memories: memoryTable(), hotbuffer: memoryTable(), notes: memoryTable(), captures: memoryTable() }
  for (const hit of hits) {
    if (hit.record?.kind === 'note') store.notes.put(hit.record.id, hit.record)
  }
  const search = {
    diagnose: async () => ({
      hits, vectorIds: hits.map((h) => h.id), cos: Object.fromEntries(hits.map((h, i) => [h.id, 0.9 - i * 0.05])),
      vectorRan: true, poolSize: hits.length, coldStart: false, gate: { enabled: false }, rerank: null, vectorModel: 'lex-test',
    }),
  }
  return createMemoriesHandlers({
    ctx: { get: () => undefined }, cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, store, search,
    audit: { write: async () => {} }, logger: { info: () => {} }, ops: undefined, embedder: undefined, curation: undefined,
  })
}

test('recallPreview:短主题笔记整条预览含标题/范围/当前结论;长笔记改节选并标(节选);hidden 与历史事件不回传', async () => {
  const shortNote = note('n_short', {
    scope: 'workspace', scopeId: 'A:/repo/a', workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a',
    title: '依赖管理', scopeNote: '只记这个项目使用的包管理器',
    blocks: [{ id: 'b1', role: 'summary', text: '项目统一用 pnpm 管理依赖。' }],
    content: '【依赖管理】\n范围：只记这个项目使用的包管理器\n项目统一用 pnpm 管理依赖。',
    updatedAt: '2026-12-19T06:00:00.000Z', vectorsRevision: 1, revision: 1,
  })
  const longDetail = 'LONGDETAIL '.repeat(100)
  const longNote = note('n_long', {
    scope: 'workspace', scopeId: 'A:/repo/a', workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a',
    title: '发布流程', scopeNote: '只记本仓库发布步骤',
    blocks: [
      { id: 'b1', role: 'summary', text: '先跑完整测试再发版。' },
      { id: 'b2', role: 'detail', text: '命中细节：发布前请核对版本号。' },
      { id: 'b3', role: 'history', text: longDetail },
    ],
    content: `【发布流程】\n范围：只记本仓库发布步骤\n先跑完整测试再发版。\n命中细节：发布前请核对版本号。\n${longDetail}`,
    updatedAt: '2026-12-19T06:00:00.000Z', vectorsRevision: 1, revision: 1,
  })
  const hiddenNote = note('n_hidden_secret', {
    scope: 'workspace', scopeId: 'A:/repo/a', workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a',
    hidden: true, title: '秘密笔记', content: 'SECRET_NOTE_BODY 不应出现',
  })
  const hitOf = (record, over = {}) => ({
    id: record.id, ref: 'mem', record, score: 0.9, relevance: 0.9, parts: { relevance: 0.9, time: 1, workspace: 1, branch: 1 }, ...over,
  })
  const shortHit = hitOf(shortNote, { hitChunkBlockId: 'b1', hitChunkRole: 'summary', hitChunkText: shortNote.content, hitChunkCount: 1 })
  const longHit = hitOf(longNote, { hitChunkBlockId: 'b2', hitChunkRole: 'detail', hitChunkText: longDetail, hitChunkCount: 2 })
  const hiddenHit = hitOf(hiddenNote)
  const legacyHit = hitOf(legacyMemory('mem_1', { content: '旧事件正文' }), { hitChunkText: '旧事件正文', hitChunkCount: 1 })

  const handlers = previewHandlers({ hits: [shortHit, longHit, hiddenHit, legacyHit] })
  const preview = await handlers.recallPreview({ query: 'pnpm 发布 流程', workspaceId: 'A:/repo/a', limit: 5 })
  assert.equal(preview.ok, true)
  assert.equal(preview.hits.some((h) => h.id === 'n_hidden_secret'), false, 'hidden 笔记不返回命中')
  assert.equal(preview.hits.some((h) => h.id === 'mem_1'), false, '历史事件不返回命中')
  const shortRow = preview.hits.find((h) => h.id === 'n_short')
  const longRow = preview.hits.find((h) => h.id === 'n_long')
  assert.equal(shortRow.notePreview.mode, 'full')
  assert.equal(shortRow.notePreview.included, true)
  const shortLine = preview.preview.lines.find((line) => line.includes('[n_short]'))
  assert.ok(shortLine, '预览行带笔记 id')
  assert.ok(shortLine.includes('【依赖管理】') && shortLine.includes('范围：只记这个项目使用的包管理器') && shortLine.includes('项目统一用 pnpm 管理依赖。'), '短笔记整条预览含标题/范围/当前结论')
  assert.equal(shortLine.includes('（节选）'), false)
  assert.equal(shortRow.content.includes('项目统一用 pnpm 管理依赖。'), true)

  assert.equal(longRow.notePreview.mode, 'excerpt')
  const longLine = preview.preview.lines.find((line) => line.includes('[n_long]'))
  assert.ok(longLine, '长笔记以节选进入预览')
  assert.ok(longLine.includes('【发布流程】') && longLine.includes('范围：只记本仓库发布步骤') && longLine.includes('先跑完整测试再发版。'), '节选含标题/范围/当前结论')
  assert.ok(longLine.includes('命中细节：发布前请核对版本号。'), '节选带命中段')
  assert.ok(longLine.includes('（节选）'), '长笔记标记节选')
  assert.equal(longLine.includes('LONGDETAIL'), false, '节选不塞未命中的超长历史块')

  assert.equal(preview.preview.lines.some((line) => line.includes('[mem_1]') || line.includes('旧事件正文')), false, '旧事件不进入预览行')
  assert.equal(preview.preview.chars, preview.preview.header.length + 2 + preview.timeLegend.length + preview.preview.lines.reduce((sum, line) => sum + line.length + 1, 0))

  // 预算收紧:整条放不下且节选也超出单轮上限 → 不进 preview.lines,但命中仍如实标 included:false
  const tight = previewHandlers({ hits: [shortHit], cfgOver: { injectMaxChars: 60 } })
  const tightPreview = await tight.recallPreview({ query: 'pnpm', workspaceId: 'A:/repo/a', limit: 5 })
  assert.equal(tightPreview.ok, true)
  assert.equal(tightPreview.hits[0].notePreview.included, false, '超预算的笔记不假装已注入')
  assert.equal(tightPreview.preview.lines.some((line) => line.includes('[n_short]')), false, '超预算笔记不出现在预览行')
})

test('curateNow API 边界:runNow 业务失败仍以顶层 ok:true 受理,真实 status/reason 保留且 resultOk:false', async () => {
  for (const [runNow, expected] of [
    [async () => ({ ok: false, status: 'model-unavailable', reason: '模型路由未配置', processed: 0 }), { ok: true, resultOk: false, status: 'model-unavailable', reason: '模型路由未配置', processed: 0 }],
    [async () => ({ ok: false, status: 'failed', reason: '非法 JSON 输出', processed: 0 }), { ok: true, resultOk: false, status: 'failed', reason: '非法 JSON 输出', processed: 0 }],
    [async () => ({ ok: true, status: 'applied', processed: 2, notes: 1, archived: 0 }), { ok: true, resultOk: true, status: 'applied', processed: 2, notes: 1, archived: 0 }],
  ]) {
    const cfg = testConfig()
    const store = { memories: memoryTable(), hotbuffer: memoryTable(), notes: memoryTable(), captures: memoryTable(), audit: memoryTable() }
    const handlers = createMemoriesHandlers({
      ctx: { get: () => undefined }, cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, store,
      search: {}, audit: { write: async () => {} }, logger: { info: () => {} }, ops: undefined, embedder: undefined,
      curation: { runNow },
    })
    assert.deepEqual(await handlers.curateNow(), expected)
  }
})

test('curateNow API 异常边界:runNow reject 返回稳定可展示 error,不泄露内部异常,保留 ok:false 业务失败形状', async () => {
  const cfg = testConfig()
  const store = { memories: memoryTable(), hotbuffer: memoryTable(), notes: memoryTable(), captures: memoryTable(), audit: memoryTable() }
  const handlers = createMemoriesHandlers({
    ctx: { get: () => undefined }, cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, store,
    search: {}, audit: { write: async () => {} }, logger: { info: () => {} }, ops: undefined, embedder: undefined,
    curation: { runNow: async () => { throw new Error('SECRET_STACK_TOKEN sk-live-should-not-leak') } },
  })
  const out = await handlers.curateNow()
  assert.deepEqual(out, { ok: false, status: 'unavailable', reason: 'curation-error', error: '整理未完成，请稍后重试', throttled: 0 })
  assert.equal(JSON.stringify(out).includes('SECRET_STACK_TOKEN'), false, '内部异常细节不返回给浏览器')
  assert.equal(/HTTP\s+\d+/i.test(JSON.stringify(out)), false, '不返回 HTTP 状态短语给界面当原因')
})

test('noteList:全局主题笔记下发规范化来源分支并集；旧全局笔记不出现空伪字段', async () => {
  const notes = [
    note('n_branch_global', { title: '跨项目分支来源', branchNames: ['main', 'fix/global', 'main'] }),
    note('n_legacy_global', { title: '旧全局笔记' }),
  ]
  const booted = await bootNotes({ notes })
  try {
    const listed = await booted.call({ action: 'noteList' })
    assert.equal(listed.body.ok, true, JSON.stringify(listed.body))
    const tagged = listed.body.rows.find((row) => row.id === 'n_branch_global')
    const legacy = listed.body.rows.find((row) => row.id === 'n_legacy_global')
    assert.deepEqual(tagged.branchNames, ['fix/global', 'main'], '「关于用户」API 返回全部来源分支')
    assert.equal('vectors' in tagged, false)
    assert.equal(Object.hasOwn(legacy, 'branchNames'), false, '旧全局笔记缺字段保持缺省')
  } finally {
    await booted.fake.dispose()
  }
})
