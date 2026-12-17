/**
 * 记忆页(§18)：长期记忆主从、只读热缓冲、按主题、仅 event/pending 作用域与就地反馈。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collectText, collectByProp, mountMemoryPage, clickTab } from './helpers-client.mjs'
import { healthyOverview } from './helpers-console-fixtures.mjs'

const byClass = (tree, cls) => collectByProp(tree, 'className').filter((n) => String(n.props.className).split(/\s+/).includes(cls))
const byAction = (tree, action) => collectByProp(tree, 'data-action').filter((n) => n.props['data-action'] === action)
const textOf = (node) => collectText(node).join('')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const now = Date.now()
const eventRow = {
  id: 'm_event', kind: 'event', status: 'active', content: '发布前先读设计合同，再改代码。', workspaceId: 'ws1', workspaceLabel: 'dsh-memory',
  topic: '发布流程', entity: 'neural-mind', source: 'user', createdAt: new Date(now - 3600000).toISOString(), eventTime: new Date(now - 3700000).toISOString(),
  importance: 7, confidence: 0.86, sessionId: 'sess_abcdefghijkl', sourceRange: { startSeq: 3, endSeq: 5 }, turn: 12, sourceExpandable: true,
}
const pendingRow = {
  id: 'm_pending', kind: 'pending', status: 'staged', content: '要不要把新的校验步骤写进发布清单？', workspaceId: 'ws1', workspaceLabel: 'dsh-memory',
  topic: '发布流程', createdAt: new Date(now - 7200000).toISOString(), importance: 5,
}
const facetsOf = (rows) => ({
  status: {
    active: rows.filter((r) => r.status === 'active').length,
    staged: rows.filter((r) => r.status === 'staged').length,
    archived: rows.filter((r) => r.status === 'archived').length,
  },
  kinds: {
    event: rows.filter((r) => r.kind === 'event').length,
    pending: rows.filter((r) => r.kind === 'pending').length,
  },
  workspaces: [{ id: 'ws1', label: 'dsh-memory', count: rows.length }],
})

function listPayload(rows) {
  return { ok: true, rows: rows.map((r) => ({ ...r })), total: rows.length, facets: facetsOf(rows) }
}

async function openMemories(payloads = {}, options = {}) {
  const mounted = await mountMemoryPage({ payloads: { overview: healthyOverview(), ...payloads }, ...options })
  const tree = await clickTab(mounted.harness, mounted.harness.rerender(), 'memories')
  return { ...mounted, tree }
}

test('记忆:长期记忆默认只请求 scope=memory;分面/徽章/时间可见;筛选、排序、语义搜索都带作用域', async () => {
  const rows = [eventRow, pendingRow]
  const semanticRow = { ...eventRow, id: 'm_semantic', content: '语义命中的预算经验', score: 0.91 }
  const mounted = await openMemories({
    list: (body) => {
      if (body.semantic !== undefined) throw new Error('list 不该收到 semantic')
      return listPayload(rows.filter((r) => (!body.status || r.status === body.status) && (!body.kind || r.kind === body.kind) && (!body.workspaceId || r.workspaceId === body.workspaceId)))
    },
    search: { ok: true, matchedBy: 'semantic', semanticAvailable: true, rows: [semanticRow] },
  })
  try {
    let tree = mounted.tree
    let listCalls = mounted.calls.filter((c) => c.action === 'list')
    assert.equal(listCalls.length, 1)
    assert.equal(listCalls[0].body.scope, 'memory', '长期记忆列表显式限定普通记忆作用域')
    assert.equal(listCalls[0].body.sort, 'new')
    assert.equal(listCalls[0].body.offset, 0)
    assert.equal(listCalls[0].body.limit, 50)
    for (const key of ['status', 'kind', 'workspaceId', 'topic', 'query']) assert.equal(listCalls[0].body[key], undefined)
    let items = collectByProp(tree, 'data-memory-id')
    assert.deepEqual(items.map((n) => n.props['data-memory-id']), ['m_event', 'm_pending'])
    assert.ok(textOf(items[0]).includes('发布前先读设计合同'))
    assert.ok(textOf(items[0]).includes('memKindEvent'))
    assert.ok(textOf(items[0]).includes('memActive'))
    assert.ok(textOf(items[1]).includes('memStaged'))
    assert.ok(textOf(items[0]).includes('dsh-memory'))
    assert.ok(byClass(tree, 'mem-item-actions').length === 0 && byClass(tree, 'mem-item').every((n) => collectByProp(n, 'data-action').length === 0), '列表行不再内嵌确认/拒绝等写按钮')
    // 详情区空态提示从列表选一条
    assert.ok(textOf(tree).includes('memSelectDetail'))

    // 状态、类型、工作区、排序各带参数
    collectByProp(tree, 'data-filter-status').find((n) => n.props['data-filter-status'] === 'staged').props.onClick()
    await mounted.harness.settle(6)
    assert.equal(mounted.calls.filter((c) => c.action === 'list').at(-1).body.status, 'staged')
    tree = mounted.harness.rerender()
    collectByProp(tree, 'data-filter-kind').find((n) => n.props['data-filter-kind'] === 'pending').props.onClick()
    await mounted.harness.settle(6)
    assert.equal(mounted.calls.filter((c) => c.action === 'list').at(-1).body.kind, 'pending')
    tree = mounted.harness.rerender()
    const workspaceSelect = collectByProp(tree, 'data-filter-workspace').find((n) => n.props['data-filter-workspace'] === 'long-select')
    workspaceSelect.props.onChange({ target: { value: 'ws1' } })
    await mounted.harness.settle(6)
    assert.equal(mounted.calls.filter((c) => c.action === 'list').at(-1).body.workspaceId, 'ws1')
    tree = mounted.harness.rerender()
    const sortSelect = collectByProp(tree, 'data-sort')[0]
    sortSelect.props.onChange({ target: { value: 'importance' } })
    await mounted.harness.settle(6)
    assert.equal(mounted.calls.filter((c) => c.action === 'list').at(-1).body.sort, 'importance')
    // 请求始终只带普通记忆 scope
    assert.ok(mounted.calls.filter((c) => c.action === 'list').every((c) => c.body.scope === 'memory'))

    // 语义模式 + 空搜索框:一个请求都不发，只显示提示
    tree = mounted.harness.rerender()
    const listCount = mounted.calls.filter((c) => c.action === 'list').length
    collectByProp(tree, 'data-semantic-toggle')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(collectByProp(tree, 'data-semantic-toggle')[0].props['aria-pressed'], true)
    assert.equal(mounted.calls.filter((c) => c.action === 'list').length, listCount, '语义模式空词不退回字面请求')
    assert.ok(collectText(tree).includes('memSemanticIdleEmptyTitle'))
    assert.ok(collectByProp(tree, 'data-filter-status').every((n) => n.props.disabled === true), '语义模式下状态筛选禁用，不静默忽略')
    assert.equal(collectByProp(tree, 'data-filter-workspace').find((n) => n.props['data-filter-workspace'] === 'long-select').props.disabled, true)
    assert.equal(collectByProp(tree, 'data-sort')[0].props.disabled, true)
    byClass(tree, 'mem-search-input')[0].props.onChange({ target: { value: '预算' } })
    await sleep(280)
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    const searchCall = mounted.calls.find((c) => c.action === 'search')
    assert.ok(searchCall, '语义模式发 search')
    assert.deepEqual(searchCall.body, { action: 'search', query: '预算', limit: 50, scope: 'memory' })
    items = collectByProp(tree, 'data-memory-id')
    assert.equal(items[0].props['data-memory-id'], 'm_semantic')
    assert.ok(textOf(items[0]).includes('memScore'))
    assert.ok(collectText(tree).includes('memSemanticHits'))
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('记忆:搜索防抖 250ms;语义不可用时保留服务端理由并标明是字面回退,不冒充语义命中', async () => {
  const t = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  const mounted = await openMemories({
    list: () => listPayload([]),
    search: { ok: true, matchedBy: 'literal', semanticAvailable: false, semanticBlockedReason: '存在隐私工作区，记忆页不外发', rows: [{ ...eventRow, id: 'm_literal', content: '字面命中的经历' }] },
  }, { t })
  try {
    let tree = mounted.tree
    collectByProp(tree, 'data-semantic-toggle')[0].props.onClick()
    await mounted.harness.settle(4)
    tree = mounted.harness.rerender()
    byClass(tree, 'mem-search-input')[0].props.onChange({ target: { value: '合同' } })
    await sleep(100)
    assert.equal(mounted.calls.some((c) => c.action === 'search'), false, '250ms 内不请求')
    await sleep(190)
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.filter((c) => c.action === 'search').length, 1)
    assert.equal(mounted.calls.find((c) => c.action === 'search').body.scope, 'memory')
    assert.ok(collectByProp(tree, 'aria-label').some((n) => n.props['aria-label'] === 'commonClear'), '搜索框非空时有走词典的清除按钮')
    const joined = collectText(tree).join(' ')
    assert.ok(joined.includes('memSemanticFallback') === false, '整条语义不可用时不说成普通回退')
    assert.ok(joined.includes('memSemanticUnavailable'))
    assert.ok(joined.includes('存在隐私工作区，记忆页不外发'), '服务端理由原文展示')
    assert.equal(collectText(tree).includes('memSemanticHits'), false, '不能把字面兜底说成语义命中')
    assert.ok(collectText(tree).includes('字面命中的经历'))
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('记忆:语义可用但仅字面命中时如实说回退;清除搜索框不发空语义请求', async () => {
  const t = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  let searches = 0
  const mounted = await openMemories({
    list: () => listPayload([]),
    search: { ok: true, matchedBy: 'literal', semanticAvailable: true, rows: [{ ...eventRow, id: 'm_literal_ok', content: '字面命中的回退结果' }] },
  }, { t })
  try {
    let tree = mounted.tree
    collectByProp(tree, 'data-semantic-toggle')[0].props.onClick()
    await mounted.harness.settle(4)
    tree = mounted.harness.rerender()
    byClass(tree, 'mem-search-input')[0].props.onChange({ target: { value: '合同' } })
    await sleep(280)
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    searches = mounted.calls.filter((c) => c.action === 'search').length
    assert.equal(searches, 1)
    assert.equal(mounted.calls.find((c) => c.action === 'search').body.scope, 'memory')
    assert.ok(textOf(tree).includes('memSemanticFallback'), '语义路可用但没有语义命中时明说是字面回退')
    assert.equal(textOf(tree).includes('memSemanticUnavailable'), false)
    assert.equal(textOf(tree).includes('memSemanticHits'), false, '字面回退不得挂语义命中徽章')
    assert.ok(textOf(tree).includes('字面命中的回退结果'))
    // 清除搜索框：回到语义空词提示，定时器到期也不再发 search
    collectByProp(tree, 'aria-label').find((n) => n.props['aria-label'] === 'commonClear').props.onClick()
    tree = mounted.harness.rerender()
    assert.equal(byClass(tree, 'mem-search-input')[0].props.value, '')
    await sleep(280)
    await mounted.harness.settle(8)
    assert.equal(mounted.calls.filter((c) => c.action === 'search').length, searches, '清除后不残留旧搜索定时器')
    assert.ok(textOf(mounted.harness.rerender()).includes('memSemanticIdleEmptyTitle'))
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('记忆:列表失败保留旧结果并标明是上次数据;首次失败可重试;空态区分池空/筛选无结果', async () => {
  let mode = 'fail-first'
  let l = 0
  const mounted = await openMemories({
    list: () => {
      l += 1
      if (l === 1) return new Error('磁盘忙')
      if (mode === 'ok') return listPayload([eventRow])
      if (mode === 'fail-refresh') return new Error('依旧忙')
      return listPayload([])
    },
  })
  try {
    let tree = mounted.tree
    assert.ok(collectText(tree).includes('磁盘忙'))
    assert.equal(byClass(tree, 'mem-item').length, 0)
    mode = 'ok'
    byAction(tree, 'memories-retry')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(byClass(tree, 'mem-item').length, 1, '重试成功显示一条')
    mode = 'fail-refresh'
    // 页头刷新触发二次拉取失败:旧行仍在 + 就地提示旧数据
    byAction(tree, 'header-refresh')[0].props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.equal(byClass(tree, 'mem-item').length, 1, '刷新失败不清空旧结果')
    assert.ok(collectText(tree).includes('memListStale'))
    assert.ok(textOf(byClass(tree, 'mem-item')[0]).includes('发布前先读设计合同'))
    // 空池态:筛选无结果
    mode = 'empty'
    byAction(tree, 'memories-retry')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(collectText(tree).includes('memPoolEmptyTitle'), '无筛选的空列表说明池子为空')
    collectByProp(tree, 'data-filter-status').find((n) => n.props['data-filter-status'] === 'archived').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(collectText(tree).includes('memNoFilterTitle'), '筛选后为空提示放宽条件')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('记忆:长期记忆加载更多按 rows.length 带 offset 追加;失败保留已有行并可重试', async () => {
  const rows = [eventRow, pendingRow]
  const third = { ...eventRow, id: 'm_third', content: '第三页载入的一条' }
  let mode = 'first'
  const mounted = await openMemories({
    list: (body) => {
      if (body.offset === 0) return { ok: true, rows, total: 3, facets: facetsOf(rows) }
      if (mode === 'fail-more') return new Error('下一页读取失败')
      return { ok: true, rows: [third], total: 3, facets: facetsOf(rows) }
    },
  })
  try {
    let tree = mounted.tree
    assert.deepEqual(byAction(tree, 'memories-load-more').map((n) => n.props['data-action']), ['memories-load-more'])
    mode = 'fail-more'
    byAction(tree, 'memories-load-more')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    let listCalls = mounted.calls.filter((c) => c.action === 'list')
    assert.equal(listCalls.at(-1).body.offset, 2, '下一页 offset 是当前已加载行数')
    assert.equal(listCalls.at(-1).body.scope, 'memory')
    assert.equal(byClass(tree, 'mem-item').length, 2, '加载更多失败保留已有两行')
    assert.ok(textOf(tree).includes('memHotLoadMoreFailed'), '失败提示在分页区域可见')
    assert.equal(byAction(tree, 'memories-load-more').length, 1, '仍可再次加载更多')
    mode = 'ok'
    byAction(tree, 'memories-load-more')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.deepEqual(collectByProp(tree, 'data-memory-id').map((n) => n.props['data-memory-id']), ['m_event', 'm_pending', 'm_third'])
    assert.ok(textOf(tree).includes('第三页载入的一条'))
    assert.equal(byAction(tree, 'memories-load-more').length, 0, '达到 total 后不再给加载更多')
    assert.equal(textOf(tree).includes('memHotLoadMoreFailed'), false, '重试成功清掉分页错误')
    listCalls = mounted.calls.filter((c) => c.action === 'list')
    assert.deepEqual(listCalls.map((c) => c.body.offset), [0, 2, 2])
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('记忆:详情主从、来源/证据/技术折叠、复制、可访问性;写操作后刷新详情+列表+共享总览;失败只在详情就地显示', async () => {
  const state = {
    rows: [{ ...eventRow }, { ...pendingRow }, { ...pendingRow, id: 'm_pending_2', content: '另一条暂存待确认' }],
    detailFails: false,
    actionFails: false,
    fullDetail: {
      ...eventRow,
      evidence: [
        { at: new Date(now - 3000000).toISOString(), kind: 'reinforce', weight: 1.2 },
        { at: new Date(now - 2800000).toISOString(), kind: 'challenge', weight: 0.4 },
      ],
      filePaths: ['src/app.js'],
      chunkCount: 2,
    },
  }
  let clipped = ''
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const keyListeners = new Set()
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (v) => { clipped = v } } } })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      addEventListener: (type, fn) => { if (type === 'keydown') keyListeners.add(fn) },
      removeEventListener: (type, fn) => { if (type === 'keydown') keyListeners.delete(fn) },
      querySelector: () => null,
      createElement: () => ({ dataset: {} }),
      head: { appendChild: () => {} },
    },
  })
  const mounted = await openMemories({
    list: () => listPayload(state.rows),
    detail: (body) => {
      if (state.detailFails) return new Error('详情读取失败')
      const base = state.rows.find((r) => r.id === body.id) ?? state.fullDetail
      return { ok: true, row: { ...(body.id === 'm_event' ? state.fullDetail : base), ...(state.rows.find((r) => r.id === body.id) ?? {}) } }
    },
    archive: (body) => {
      if (state.actionFails) return { ok: false, error: '归档被拒绝：仍然需要', code: 'archive-denied' }
      const row = state.rows.find((r) => r.id === body.id); row.status = 'archived'
      return { ok: true }
    },
    restore: (body) => { state.rows.find((r) => r.id === body.id).status = 'active'; return { ok: true } },
    confirm: (body) => { state.rows.find((r) => r.id === body.id).status = 'active'; return { ok: true } },
    sensitive: (body) => {
      if (state.actionFails) return new Error('标记失败：网络中断')
      const row = state.rows.find((r) => r.id === body.id); row.sensitive = body.sensitive
      return { ok: true }
    },
    hide: (body) => { state.rows = state.rows.filter((r) => r.id !== body.id); return { ok: true } },
    reject: (body) => { const row = state.rows.find((r) => r.id === body.id); row.status = 'archived'; return { ok: true } },
    expandSource: { ok: true, text: '原始会话里的一段原文' },
  })
  try {
    let tree = mounted.tree
    const beforeOverview = mounted.calls.filter((c) => c.action === 'overview').length
    byClass(tree, 'mem-item')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.filter((c) => c.action === 'detail').at(-1).body.id, 'm_event')
    assert.ok(byClass(tree, 'mem-detail').length === 1)
    assert.ok(textOf(byClass(tree, 'mem-detail')).includes('发布前先读设计合同'))
    const details = collectByProp(tree, 'open') // none should be forced open
    assert.equal(details.length, 0, '证据/技术细节默认不强制展开')
    assert.ok(textOf(tree).includes('memEvidenceTitle'))
    assert.ok(textOf(tree).includes('memTechDetails'))
    assert.ok(textOf(tree).includes('memSourceTitle'))
    const evidenceTexts = collectText(tree).map(String)
    assert.ok(evidenceTexts.includes('memEvidenceReinforce') && evidenceTexts.includes('memEvidenceChallenge'), '已知证据 kind 翻译成词典标签')
    assert.equal(evidenceTexts.includes('reinforce') || evidenceTexts.includes('challenge'), false, '不把内部英文枚举原样上屏')
    assert.ok(evidenceTexts.join(' ').includes('memEvidenceWeight 1.2') && evidenceTexts.join(' ').includes('memEvidenceWeight 0.4'), '证据权重值真实展示')
    const joinedDetail = evidenceTexts.join(' ')
    assert.ok(joinedDetail.includes('src/app.js') && joinedDetail.includes('2 memChunks'), '文件锚与 chunk 数可见')
    // 复制 ID
    byAction(tree, 'memory-copy-id')[0].props.onClick()
    await mounted.harness.settle(4)
    assert.equal(clipped, 'm_event')
    tree = mounted.harness.rerender()
    assert.ok(textOf(byAction(tree, 'memory-copy-id')[0]).includes('commonCopied'))
    // 展开来源成功
    byAction(tree, 'memory-expand')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(textOf(tree).includes('原始会话里的一段原文'))

    // 归档失败:错误出现在详情内，不在列表顶；按钮恢复可点
    state.actionFails = true
    byAction(tree, 'memory-archive')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(byClass(tree, 'mem-detail').some((n) => textOf(n).includes('归档被拒绝：仍然需要')), '详情内就地显示失败原因')
    assert.equal(collectByProp(tree, 'role').some((n) => n.props.role === 'alert' && textOf(n).includes('归档被拒绝')), true)
    // 不在列表区域重复报错:列表列中没有错误提示节点
    assert.equal(byClass(tree, 'mem-list-column-error').length, 0)

    // 归档成功:保持选中并重读详情/列表，并通知共享总览
    state.actionFails = false
    byAction(tree, 'memory-archive')[0].props.onClick()
    await mounted.harness.settle(12)
    tree = mounted.harness.rerender()
    const calls = mounted.calls
    assert.equal(calls.filter((c) => c.action === 'archive').length, 2)
    assert.ok(calls.filter((c) => c.action === 'detail').length >= 2, '写后重读详情')
    assert.ok(calls.filter((c) => c.action === 'list').length >= 2, '写后重载列表')
    assert.equal(calls.filter((c) => c.action === 'overview').length, beforeOverview + 1, '写后失效共享总览')
    assert.ok(textOf(byClass(tree, 'mem-detail')).includes('memArchived'))
    assert.ok(byAction(tree, 'memory-restore').length === 1, '归档后给恢复动作')

    // 恢复：真的发 restore，成功后详情回到 active 且归档按钮重新出现
    byAction(tree, 'memory-restore')[0].props.onClick()
    await mounted.harness.settle(12)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'restore').map((c) => c.body), [{ action: 'restore', id: 'm_event' }])
    assert.ok(textOf(byClass(tree, 'mem-detail')).includes('memActive'))
    assert.equal(byAction(tree, 'memory-archive').length, 1)
    assert.equal(byAction(tree, 'memory-restore').length, 0)

    // 敏感标记带 boolean
    byAction(tree, 'memory-sensitive')[0].props.onClick()
    await mounted.harness.settle(10)
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'sensitive').at(-1).body, { action: 'sensitive', id: 'm_event', sensitive: true })

    // 暂存项：确认/拒绝与暂存说明
    tree = mounted.harness.rerender()
    byClass(tree, 'mem-item')[1].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(textOf(byClass(tree, 'mem-detail')).includes('memStagedHint'))
    assert.equal(byAction(tree, 'memory-confirm').length, 1)
    assert.equal(byAction(tree, 'memory-reject').length, 1)
    // 确认：真的发 confirm，成功后留在详情并变成 active
    byAction(tree, 'memory-confirm')[0].props.onClick()
    await mounted.harness.settle(12)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'confirm').map((c) => c.body), [{ action: 'confirm', id: 'm_pending' }])
    assert.ok(textOf(byClass(tree, 'mem-detail')).includes('memActive'))
    assert.equal(byAction(tree, 'memory-confirm').length, 0)
    // 第二条暂存：拒绝也真的发 reject，成功后归档
    byClass(tree, 'mem-item')[2].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(textOf(byClass(tree, 'mem-detail')).includes('memStagedHint'))
    byAction(tree, 'memory-reject')[0].props.onClick()
    await mounted.harness.settle(12)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'reject').map((c) => c.body), [{ action: 'reject', id: 'm_pending_2' }])
    assert.ok(textOf(byClass(tree, 'mem-detail')).includes('memArchived'))

    // 彻底隐藏:两步确认、按钮可取消、Esc 解除、确认后关闭详情;不存在普通确认框
    byClass(tree, 'mem-item')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    byAction(tree, 'memory-hide')[0].props.onClick()
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.some((c) => c.action === 'hide'), false, '第一下只进入确认态')
    assert.ok(textOf(tree).includes('memHideHint'))
    assert.equal(byAction(tree, 'memory-hide-confirm').length, 1)
    byAction(tree, 'memory-hide-cancel')[0].props.onClick()
    tree = mounted.harness.rerender()
    assert.equal(byAction(tree, 'memory-hide-confirm').length, 0)
    byAction(tree, 'memory-hide')[0].props.onClick()
    tree = mounted.harness.rerender()
    assert.equal(keyListeners.size, 1, '进入彻底隐藏确认态才挂 keydown')
    for (const fn of [...keyListeners]) fn({ key: 'Escape' })
    tree = mounted.harness.rerender()
    assert.equal(byAction(tree, 'memory-hide-confirm').length, 0, 'Esc 解除确认态')
    assert.equal(keyListeners.size, 0, '解除后摘掉 keydown')
    assert.equal(mounted.calls.some((c) => c.action === 'hide'), false)
    byAction(tree, 'memory-hide')[0].props.onClick()
    tree = mounted.harness.rerender()
    byAction(tree, 'memory-hide-confirm')[0].props.onClick()
    await mounted.harness.settle(12)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'hide').map((c) => c.body), [{ action: 'hide', id: 'm_event' }])
    assert.equal(byClass(tree, 'mem-detail').length, 0, '隐藏成功后回到列表')
    assert.equal(byClass(tree, 'mem-item').some((n) => n.props['data-memory-id'] === 'm_event'), false)
  } finally {
    mounted.harness.unmount()
    mounted.restore()
    if (previousNavigator === undefined) delete globalThis.navigator
    else Object.defineProperty(globalThis, 'navigator', previousNavigator)
    if (previousDocument === undefined) delete globalThis.document
    else Object.defineProperty(globalThis, 'document', previousDocument)
  }
})

test('记忆:风险标记与详情加载失败可见,可重试恢复;来源展开失败如实显示', async () => {
  const risky = { ...eventRow, suspect: true }
  let fail = true
  const mounted = await openMemories({
    list: () => listPayload([risky]),
    detail: () => (fail ? new Error('读取超时') : { ok: true, row: { ...risky, sourceExpandable: true, evidence: [] } }),
    expandSource: new Error('来源已被清理'),
  })
  try {
    let tree = mounted.tree
    byClass(tree, 'mem-item')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(textOf(byClass(tree, 'mem-detail')).includes('读取超时'), '详情加载失败在详情栏显示')
    assert.equal(byAction(tree, 'memory-detail-retry').length, 1)
    fail = false
    byAction(tree, 'memory-detail-retry')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    const detailNode = byClass(tree, 'mem-detail')[0]
    const joined = textOf(detailNode)
    assert.ok(joined.includes('读取超时') === false, '重试成功清掉加载错误')
    assert.ok(joined.includes('memRiskSuspect'), '风险徽章可见')
    assert.ok(joined.includes('memSuspectTitle') && joined.includes('memSuspectHint'), '风险解释正文可见')
    byAction(tree, 'memory-expand')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(textOf(tree).includes('来源已被清理'), '来源展开失败就地显示')
    assert.ok(textOf(tree).includes('memExpandedError'))
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('记忆:刚说过的话只读列表;未切换不请求;筛选带 query/workspaceId/since;点开只读详情;加载更多追加', async () => {
  const hotRows = Array.from({ length: 25 }, (_, i) => ({
    id: `hb_${i}`, excerpt: i === 3 ? '关于预算的原文摘录' : `刚刚说过的原文 ${i}`, workspaceId: 'ws1', workspaceLabel: 'dsh-memory',
    sessionId: 's1', turn: i + 1, createdAt: new Date(now - i * 60000).toISOString(), digested: i % 2 === 0, sensitive: i === 0,
  }))
  const mounted = await openMemories({
    hotList: (body) => {
      let pool = hotRows
      if (body.query) pool = pool.filter((r) => r.excerpt.includes(body.query))
      if (body.workspaceId) pool = pool.filter((r) => r.workspaceId === body.workspaceId)
      const offset = Number(body.offset) || 0
      const limit = Number(body.limit) || 20
      return { ok: true, total: pool.length, rows: pool.slice(offset, offset + limit) }
    },
    detail: (body) => ({ ok: true, row: { ...hotRows.find((r) => r.id === body.id), content: '这是热缓冲里的完整原文，只读。', kind: 'hot', readOnly: true, sourceExpandable: true } }),
    expandSource: { ok: true, text: '热缓冲的来源轮次原文' },
  })
  try {
    let tree = mounted.tree
    assert.equal(mounted.calls.some((c) => c.action === 'hotList'), false, '默认长期视图不拉热缓冲')
    collectByProp(tree, 'data-mem-view').find((n) => n.props['data-mem-view'] === 'hot').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    let hotCalls = mounted.calls.filter((c) => c.action === 'hotList')
    assert.equal(hotCalls.length, 1)
    assert.deepEqual(hotCalls[0].body, { action: 'hotList', limit: 20, offset: 0 })
    let hotItems = collectByProp(tree, 'data-hot-id')
    assert.equal(hotItems.length, 20)
    assert.equal(hotItems[0].props['data-hot-id'], 'hb_0')
    assert.ok(textOf(hotItems[0]).includes('memBadgeHot') && textOf(hotItems[0]).includes('memHotDigested'))
    assert.ok(textOf(hotItems[1]).includes('memHotUndigested'))
    assert.ok(textOf(hotItems[0]).includes('memBadgeSensitive'))
    assert.equal(byAction(tree, 'hot-load-more').length, 1)
    // 加载更多 offset=20 并追加
    byAction(tree, 'hot-load-more')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    hotCalls = mounted.calls.filter((c) => c.action === 'hotList')
    assert.equal(hotCalls.at(-1).body.offset, 20)
    assert.equal(collectByProp(tree, 'data-hot-id').length, 25, '追加到 25 条')

    // 点开详情:只读、正文、没有任何写按钮
    collectByProp(tree, 'data-hot-id').find((n) => n.props['data-hot-id'] === 'hb_3').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    const detail = byClass(tree, 'mem-detail')[0]
    assert.ok(textOf(detail).includes('这是热缓冲里的完整原文，只读。'))
    assert.ok(textOf(detail).includes('memHotReadOnly'))
    assert.equal(collectByProp(detail, 'data-action').some((n) => ['memory-hide', 'memory-archive', 'memory-restore', 'memory-sensitive', 'memory-confirm', 'memory-reject'].includes(n.props['data-action'])), false, '热缓冲只读，无写按钮')
    // 只读不等于不能回看来源：来源轮次仍可展开，且只发只读 expandSource
    assert.equal(byAction(detail, 'memory-expand').length, 1)
    byAction(detail, 'memory-expand')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'expandSource').map((c) => c.body), [{ action: 'expandSource', id: 'hb_3' }])
    assert.ok(textOf(byClass(tree, 'mem-detail')[0]).includes('热缓冲的来源轮次原文'))

    // 返回列表后改筛选:query 防抖 200ms,range 映射 since,workspaceId 原样
    byAction(tree, 'memory-back')[0].props.onClick()
    tree = mounted.harness.rerender()
    byClass(tree, 'mem-search-input')[0].props.onChange({ target: { value: '预算' } })
    await sleep(240)
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    hotCalls = mounted.calls.filter((c) => c.action === 'hotList')
    assert.equal(hotCalls.at(-1).body.query, '预算')
    assert.equal(collectByProp(tree, 'data-hot-id').length, 1)
    assert.ok(textOf(collectByProp(tree, 'data-hot-id')[0]).includes('关于预算的原文摘录'))
    collectByProp(tree, 'data-filter-range').find((n) => n.props['data-filter-range'] === 'hot').props.onChange({ target: { value: '7' } })
    await sleep(230)
    await mounted.harness.settle(8)
    hotCalls = mounted.calls.filter((c) => c.action === 'hotList')
    const since = Date.parse(hotCalls.at(-1).body.since)
    assert.ok(Math.abs((Date.now() - since) - 7 * 86400000) < 5000, '近 7 天映射为 ISO since')
    tree = mounted.harness.rerender()
    collectByProp(tree, 'data-filter-workspace').find((n) => n.props['data-filter-workspace'] === 'hot-select').props.onChange({ target: { value: 'ws1' } })
    await sleep(230)
    await mounted.harness.settle(8)
    assert.equal(mounted.calls.filter((c) => c.action === 'hotList').at(-1).body.workspaceId, 'ws1')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('记忆竞态:切换记录后迟到的来源展开/归档成功不得污染当前详情,也不得多刷旧详情', async () => {
  const rows = [
    { ...eventRow, id: 'mA', content: '记忆 A 的正文' },
    { ...eventRow, id: 'mB', content: '记忆 B 的正文' },
  ]
  const hotRows = [
    { id: 'hb_a', excerpt: '热缓冲 A', workspaceId: 'ws1', workspaceLabel: 'dsh-memory', sessionId: 's1', turn: 1, createdAt: new Date(now - 20000).toISOString(), digested: false, sensitive: false },
    { id: 'hb_b', excerpt: '热缓冲 B', workspaceId: 'ws1', workspaceLabel: 'dsh-memory', sessionId: 's1', turn: 2, createdAt: new Date(now - 10000).toISOString(), digested: false, sensitive: false },
  ]
  const expandResolvers = []
  const archiveResolvers = []
  const mounted = await openMemories({
    list: () => listPayload(rows),
    hotList: { ok: true, total: 2, rows: hotRows },
    detail: (body) => {
      const hotRow = hotRows.find((r) => r.id === body.id)
      if (hotRow) return { ok: true, row: { ...hotRow, content: '热缓冲正文 ' + hotRow.id, sourceExpandable: true } }
      const row = rows.find((r) => r.id === body.id)
      return { ok: true, row: { ...row, sourceExpandable: true } }
    },
    expandSource: () => new Promise((resolve) => { expandResolvers.push(resolve) }),
    archive: () => new Promise((resolve) => { archiveResolvers.push(resolve) }),
  })
  try {
    let tree = mounted.tree
    byClass(tree, 'mem-item')[0].props.onClick()
    await mounted.harness.settle(6)
    tree = mounted.harness.rerender()
    byAction(byClass(tree, 'mem-detail')[0], 'memory-expand')[0].props.onClick()
    await mounted.harness.settle(2)
    assert.equal(expandResolvers.length, 1, 'A 来源展开请求已发出且在途')
    // 尚未返回就切到 B
    byClass(tree, 'mem-item')[1].props.onClick()
    await mounted.harness.settle(6)
    tree = mounted.harness.rerender()
    assert.ok(textOf(byClass(tree, 'mem-detail')[0]).includes('记忆 B 的正文'))
    expandResolvers[0]({ ok: true, text: 'A 的原始来源不应出现在 B 详情' })
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(textOf(tree).includes('A 的原始来源不应出现在 B 详情'), false, '迟到的 A 来源正文不得污染 B')
    assert.ok(textOf(byClass(tree, 'mem-detail')[0]).includes('记忆 B 的正文'))
    assert.equal(byAction(byClass(tree, 'mem-detail')[0], 'memory-expand')[0].props['aria-expanded'], false, 'B 的展开区保持关闭')

    // A 的归档在途时切到 B，随后 A 成功返回
    byClass(tree, 'mem-item')[0].props.onClick()
    await mounted.harness.settle(6)
    tree = mounted.harness.rerender()
    byAction(byClass(tree, 'mem-detail')[0], 'memory-archive')[0].props.onClick()
    await mounted.harness.settle(2)
    assert.equal(archiveResolvers.length, 1, 'A 归档请求已发出且在途')
    byClass(tree, 'mem-item')[1].props.onClick()
    await mounted.harness.settle(6)
    tree = mounted.harness.rerender()
    const detailCallsBefore = mounted.calls.filter((c) => c.action === 'detail').length
    const listBefore = mounted.calls.filter((c) => c.action === 'list').length
    archiveResolvers[0]({ ok: true })
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.ok(textOf(byClass(tree, 'mem-detail')[0]).includes('记忆 B 的正文'), 'A 的迟到成功不得把选中项改回 A')
    assert.equal(mounted.calls.filter((c) => c.action === 'detail').length, detailCallsBefore, '已切到 B 后不得再按 A 的旧闭包追加刷新详情')
    assert.ok(mounted.calls.filter((c) => c.action === 'list').length > listBefore, '写成功仍应重载列表')
    assert.ok(mounted.calls.filter((c) => c.action === 'overview').length >= 2, '写成功仍通知共享总览')

    // 热缓冲同样验证展开串页
    collectByProp(tree, 'data-mem-view').find((n) => n.props['data-mem-view'] === 'hot').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    collectByProp(tree, 'data-hot-id').find((n) => n.props['data-hot-id'] === 'hb_a').props.onClick()
    await mounted.harness.settle(6)
    tree = mounted.harness.rerender()
    assert.ok(textOf(byClass(tree, 'mem-detail')[0]).includes('热缓冲正文 hb_a'))
    byAction(byClass(tree, 'mem-detail')[0], 'memory-expand')[0].props.onClick()
    await mounted.harness.settle(2)
    assert.equal(expandResolvers.length, 2, 'hb_a 展开请求在途')
    collectByProp(tree, 'data-hot-id').find((n) => n.props['data-hot-id'] === 'hb_b').props.onClick()
    await mounted.harness.settle(6)
    tree = mounted.harness.rerender()
    assert.ok(textOf(byClass(tree, 'mem-detail')[0]).includes('热缓冲正文 hb_b'))
    expandResolvers[1]({ ok: true, text: '热缓冲 A 的原始来源不应串到 B' })
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(textOf(tree).includes('热缓冲 A 的原始来源不应串到 B'), false, '迟到的热缓冲来源不得污染当前只读详情')
    assert.ok(textOf(byClass(tree, 'mem-detail')[0]).includes('热缓冲正文 hb_b'))
    assert.equal(byAction(byClass(tree, 'mem-detail')[0], 'memory-expand')[0].props['aria-expanded'], false)
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('记忆:按主题读总览里的概览;点主题带精确 topic+workspaceId 跳长期记忆;可清除主题筛选', async () => {
  const topics = {
    total: 2,
    rows: [
      { id: 't1', name: '发布流程', workspaceId: 'ws_alpha', workspaceLabel: 'alpha', eventCount: 2, latestAt: new Date(now - 60000).toISOString(), overview: '最近在收口发布前的检查。' },
      { id: 't2', name: '预算治理', workspaceId: 'ws_beta', workspaceLabel: '', eventCount: 5, latestAt: new Date(now - 3600000).toISOString(), overview: '' },
    ],
  }
  const mounted = await openMemories({
    overview: healthyOverview({ topics }),
    list: (body) => listPayload(body.topic ? [{ ...eventRow, id: 'm_topic', topic: body.topic, workspaceId: body.workspaceId }] : []),
  })
  try {
    let tree = mounted.tree
    assert.equal(mounted.calls.some((c) => c.action === 'hotList'), false)
    collectByProp(tree, 'data-mem-view').find((n) => n.props['data-mem-view'] === 'topics').props.onClick()
    await mounted.harness.settle(4)
    tree = mounted.harness.rerender()
    let items = collectByProp(tree, 'data-topic')
    assert.deepEqual(items.map((n) => n.props['data-topic']), ['发布流程', '预算治理'])
    assert.ok(textOf(items[0]).includes('最近在收口发布前的检查。'))
    assert.ok(textOf(items[0]).includes('alpha'))
    assert.ok(textOf(items[0]).includes('memTopicCount'))
    assert.equal(textOf(items[1]).includes('memTopicOpen'), true, '没有概览也显示进入提示，不编造正文')
    items[0].props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    const topicCall = mounted.calls.filter((c) => c.action === 'list').at(-1)
    assert.equal(topicCall.body.scope, 'memory')
    assert.equal(topicCall.body.topic, '发布流程')
    assert.equal(topicCall.body.workspaceId, 'ws_alpha')
    assert.equal(topicCall.body.query, undefined)
    assert.equal(topicCall.body.status, undefined)
    assert.equal(collectByProp(tree, 'data-topic-filter')[0].props['data-topic-filter'], '发布流程')
    assert.ok(collectByProp(tree, 'data-memory-id').some((n) => n.props['data-memory-id'] === 'm_topic'))
    // 清除主题筛选:不再带 topic，但保留工作区范围，不跨域
    collectByProp(tree, 'aria-label').find((n) => n.props['aria-label'] === 'memTopicFilterClear').props.onClick()
    await mounted.harness.settle(8)
    const cleared = mounted.calls.filter((c) => c.action === 'list').at(-1)
    assert.equal(cleared.body.topic, undefined)
    assert.equal(cleared.body.workspaceId, 'ws_alpha')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('记忆:主题为空给中性引导;未切换按主题不请求;热缓冲空/无匹配说明原因', async () => {
  let hotCalls = 0
  const mounted = await openMemories({
    overview: healthyOverview({ topics: { total: 0, rows: [] } }),
    hotList: () => {
      hotCalls += 1
      return hotCalls === 1 ? new Error('热缓冲首次读取失败') : { ok: true, total: 0, rows: [] }
    },
  })
  try {
    let tree = mounted.tree
    const longCalls = mounted.calls.filter((c) => c.action === 'list').length
    collectByProp(tree, 'data-mem-view').find((n) => n.props['data-mem-view'] === 'topics').props.onClick()
    await mounted.harness.settle(4)
    tree = mounted.harness.rerender()
    assert.ok(collectText(tree).includes('memTopicEmptyTitle'))
    assert.equal(mounted.calls.filter((c) => c.action === 'list').length, longCalls, '空主题不影响长期记忆已有请求')
    collectByProp(tree, 'data-mem-view').find((n) => n.props['data-mem-view'] === 'hot').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(collectText(tree).includes('热缓冲首次读取失败'), '热缓冲读取失败如实显示错误')
    assert.equal(byAction(tree, 'hot-retry').length, 1)
    byAction(tree, 'hot-retry')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(hotCalls, 2, '重试重新拉取')
    assert.ok(collectText(tree).includes('memHotEmptyTitle'))
    byClass(tree, 'mem-search-input')[0].props.onChange({ target: { value: '不存在的词' } })
    await sleep(240)
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(collectText(tree).includes('memHotNoMatchTitle'))
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})
