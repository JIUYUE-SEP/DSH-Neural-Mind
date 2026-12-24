/**
 * 控制台外壳(§18)：十个入口三组(原九入口 + 新增「关于用户」)、共享总览、单枚全局摘要、懒挂载、页头刷新与律法专用动作。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  loadClientFactory, collectText, collectByProp,
  mountMemoryPage, makeClientCtx, findTab, findPanel, clickTab, packageName,
} from './helpers-client.mjs'
import { healthyOverview } from './helpers-console-fixtures.mjs'

test('外壳:模块 id 等于包名;主侧栏入口 + main 面板成对注册,id 同源', async () => {
  const def = await loadClientFactory()
  assert.equal(def.id, packageName(), 'loader 按包名查工厂,id 漂移则页面不出现')
  for (const svc of ['slots', 'locale', 'configForms']) assert.ok(def.inject.includes(svc), `inject 缺 ${svc}`)

  const module = def.factory(() => ({
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useSyncExternalStore: (_s, getSnapshot) => getSnapshot(),
  }))
  const { registered, form } = makeClientCtx(module)
  assert.equal(registered.length, 2, '注册 main 与 sidebar.panellist 两项')
  const main = registered.find(({ descriptor }) => descriptor.name === 'main')
  const panel = registered.find(({ descriptor }) => descriptor.name === 'sidebar.panellist')
  assert.equal(main.descriptor.key, 'neural-mind')
  assert.equal(panel.descriptor.id, 'neural-mind')
  assert.equal(panel.descriptor.order, 20)
  assert.equal(main.descriptor.inject().form, form)
})

test('外壳:十个一级入口按三组排列(新增关于用户);只有律法/SOUL 带待办徽标;默认总览且懒挂载', async () => {
  const mounted = await mountMemoryPage({ payloads: { overview: healthyOverview() } })
  try {
    const { harness, tree } = mounted
    assert.deepEqual(collectByProp(tree, 'data-tab').map((n) => n.props['data-tab']), [
      'overview', 'memories', 'recall', 'profile', 'about', 'identity', 'soul', 'rules', 'config', 'audit',
    ], '十入口顺序：日常 → 常驻(新增 about 紧挨 profile) → 管理')
    const groups = collectByProp(tree, 'data-nav-group')
    assert.deepEqual(groups.map((n) => n.props['data-nav-group']), ['daily', 'layers', 'manage'])
    assert.deepEqual(groups.map((g) => collectByProp(g, 'data-tab').map((n) => n.props['data-tab'])), [
      ['overview', 'memories', 'recall'],
      ['profile', 'about', 'identity', 'soul', 'rules'],
      ['config', 'audit'],
    ])
    assert.equal(collectByProp(tree, 'data-tab').filter((n) => n.props['aria-selected'] === true).length, 1)
    assert.equal(findTab(tree, 'overview').props['aria-selected'], true)
    assert.equal(findTab(tree, 'overview').props.tabIndex, 0)
    assert.equal(findTab(tree, 'recall').props.tabIndex, -1)
    assert.equal(findTab(tree, 'rules').props['aria-controls'], 'mem-panel-rules')
    assert.equal(findPanel(tree, 'rules').props['aria-labelledby'], 'mem-tab-rules')

    const badges = collectByProp(tree, 'data-badge')
    assert.deepEqual(badges.map((n) => [n.props['data-badge'], collectText(n).join('')]), [['soul', '1'], ['rules', '2']])
    assert.equal(findTab(tree, 'memories').children?.some?.((c) => c?.props?.['data-badge'] !== undefined) ?? false, false, '普通记忆暂存数不再挂在页签上')

    for (const id of ['memories', 'recall', 'profile', 'about', 'identity', 'soul', 'rules', 'config', 'audit']) {
      assert.ok(findPanel(tree, id).children.every((c) => c === null), `${id} 首次进入前不挂载`)
    }
    assert.equal(mounted.calls.filter((c) => c.action === 'overview').length, 1, '首屏只拉一次 overview')
    assert.equal(collectByProp(tree, 'data-global-status').length, 1, '页头只有一枚全局摘要')
    assert.equal(collectByProp(tree, 'data-global-status')[0].props['data-global-status'], 'ok')

    // 方向键在十个入口间移动并挂载目标
    const right = { key: 'ArrowRight', preventDefault() {} }
    findTab(tree, 'overview').props.onKeyDown(right)
    await harness.settle(4)
    const after = harness.rerender()
    assert.equal(findTab(after, 'memories').props['aria-selected'], true)
    assert.ok(mounted.calls.some((c) => c.action === 'list'), '箭头切到记忆后挂载并取数')
    assert.equal(findTab(harness.rerender(), 'overview').props.tabIndex, -1)

    // 已访问页保持挂载
    const shared = await clickTab(harness, harness.rerender(), 'soul')
    assert.ok(shared)
    const listCallsBefore = mounted.calls.filter((c) => c.action === 'list').length
    await clickTab(harness, harness.rerender(), 'memories')
    assert.equal(mounted.calls.filter((c) => c.action === 'list').length, listCallsBefore, '回到已挂载的记忆页不重建')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('外壳:告警进入全局摘要并可回总览;刷新失败保留旧数据并标明', async () => {
  let calls = 0
  const warn = healthyOverview({ extract: { enabled: false } })
  const routerOverview = () => {
    calls += 1
    if (calls === 1) return warn
    return new Error('网络断开')
  }
  const mounted = await mountMemoryPage({ payloads: { overview: routerOverview } })
  try {
    let tree = mounted.harness.rerender()
    const status = collectByProp(tree, 'data-global-status')[0]
    assert.equal(status.props['data-global-status'], 'warn')
    assert.ok(collectText(status).includes('headerStatusWarn'))
    assert.equal(collectByProp(tree, 'data-issue').some((n) => n.props['data-issue'] === 'extract'), true, '总览工作台列出告警')
    await clickTab(mounted.harness, tree, 'recall')
    tree = mounted.harness.rerender()
    collectByProp(tree, 'data-global-status')[0].props.onClick()
    await mounted.harness.settle(4)
    tree = mounted.harness.rerender()
    assert.equal(findTab(tree, 'overview').props['aria-selected'], true, '点摘要回总览')

    // 下一次 overview 失败:保留上次内容，摘要与总览都说明是旧数据
    collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === 'header-refresh').props.onClick()
    await mounted.harness.settle(6)
    tree = mounted.harness.rerender()
    assert.equal(calls, 2)
    assert.equal(collectByProp(tree, 'data-global-status')[0].props['data-global-status'], 'stale')
    assert.ok(collectText(collectByProp(tree, 'data-global-status')[0]).includes('headerStatusStale'))
    assert.ok(collectText(tree).includes('ovRecentLearnedTitle'), '失败后仍显示旧看板')
    assert.ok(collectText(tree).includes('headerStaleTitle'), '总览就地提示正在显示上次数据')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('外壳:页头刷新同时重取 overview 与当前页数据', async () => {
  const mounted = await mountMemoryPage({
    payloads: {
      overview: healthyOverview(),
      list: { ok: true, rows: [], total: 0, facets: { status: { active: 0, staged: 0, archived: 0 }, kinds: { event: 0, pending: 0 }, workspaces: [] } },
      soul: { ok: true, content: '我是谁', path: 'C:/x/SOUL.md', versions: [], chars: 3 },
    },
  })
  try {
    await clickTab(mounted.harness, mounted.harness.rerender(), 'soul')
    const beforeOverview = mounted.calls.filter((c) => c.action === 'overview').length
    const beforeSoul = mounted.calls.filter((c) => c.action === 'soul').length
    collectByProp(mounted.harness.rerender(), 'data-action').find((n) => n.props['data-action'] === 'header-refresh').props.onClick()
    await mounted.harness.settle(8)
    assert.equal(mounted.calls.filter((c) => c.action === 'overview').length, beforeOverview + 1)
    assert.ok(mounted.calls.filter((c) => c.action === 'soul').length > beforeSoul, '当前页收到新的 refreshKey 并重读')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('律法页:候选/生效/已归档三段;归档先确认并只走 ruleArchive;归档只能恢复为候选', async () => {
  const rules = new Map([
    ['r1', { id: 'r1', kind: 'rule', status: 'staged', content: '候选一：先读再改', workspaceLabel: 'proj', confirmedByUser: false }],
    ['r2', { id: 'r2', kind: 'rule', status: 'active', content: '生效一：不删用户数据', workspaceLabel: 'proj', resident: true, confirmedByUser: true }],
    ['r3', { id: 'r3', kind: 'rule', status: 'active', content: '生效二：预算外', workspaceLabel: 'proj', resident: false, confirmedByUser: true }],
    ['r4', { id: 'r4', kind: 'rule', status: 'archived', content: '已归档一条', workspaceLabel: 'proj', confirmedByUser: false }],
  ])
  let failNext = ''
  const budget = { limit: 600, used: 520, residentCount: 1, totalActive: 2, overflowCount: 1 }
  const mounted = await mountMemoryPage({
    payloads: {
      overview: healthyOverview(),
      list: (body) => body.kind === 'rule'
        ? { ok: true, rows: [...rules.values()].map((r) => ({ ...r })), total: rules.size, ruleBudget: budget }
        : { ok: true, rows: [], total: 0 },
      ruleAdopt: (body) => {
        if (failNext === 'ruleAdopt') return { ok: false, error: '采纳写入被拒绝', code: 'rule-update-failed' }
        rules.get(body.id).status = 'active'; rules.get(body.id).resident = true; return { ok: true }
      },
      ruleIgnore: (body) => {
        if (failNext === 'ruleIgnore') return new Error('忽略时网络中断')
        rules.get(body.id).status = 'archived'; return { ok: true }
      },
      ruleArchive: (body) => {
        if (failNext === 'ruleArchive') return { ok: false, error: '归档写入被拒绝', code: 'rule-update-failed' }
        rules.get(body.id).status = 'archived'; rules.get(body.id).resident = false; return { ok: true }
      },
      ruleRestore: (body) => { rules.get(body.id).status = 'staged'; rules.get(body.id).resident = false; return { ok: true } },
    },
  })
  try {
    const rowOf = (tree, id) => collectByProp(tree, 'data-rule').find((n) => n.props['data-rule'] === id)
    const rowAction = (tree, id, action) => collectByProp(rowOf(tree, id), 'data-action').find((n) => n.props['data-action'] === action)
    await clickTab(mounted.harness, mounted.harness.rerender(), 'rules')
    let tree = mounted.harness.rerender()
    const listCall = mounted.calls.find((c) => c.action === 'list' && c.body.kind === 'rule')
    assert.equal(listCall.body.limit, 200)
    assert.equal(listCall.body.scope, undefined, '律法不通过普通记忆 scope 读取')
    assert.equal(collectByProp(tree, 'data-rule-status').filter((n) => n.props['data-rule-status'] === 'staged').length, 1)
    assert.equal(collectByProp(tree, 'data-rule-status').filter((n) => n.props['data-rule-status'] === 'active').length, 2)
    assert.equal(collectByProp(tree, 'data-rule').some((n) => n.props['data-rule'] === 'r4'), false, '已归档默认折叠')
    const progress = collectByProp(tree, 'role').find((n) => n.props.role === 'progressbar')
    assert.equal(progress.props['aria-valuenow'], 520)
    assert.equal(progress.props['aria-valuemax'], 600)
    let texts = collectText(tree)
    assert.ok(texts.includes('rulesResident') && texts.includes('rulesNotResident'), '生效行区分实际常驻与预算外')
    assert.ok(texts.includes('rulesBudgetOverflow'))
    assert.equal(collectByProp(tree, 'data-action').some((n) => ['memory-confirm', 'memory-reject', 'memory-archive', 'memory-restore'].includes(n.props['data-action'])), false, '律法页不出现普通记忆动作')

    // 展开已归档:只有重新作为候选
    collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === 'toggle-archived-rules').props.onClick()
    tree = mounted.harness.rerender()
    assert.equal(collectByProp(tree, 'data-rule').find((n) => n.props['data-rule'] === 'r4').props['data-rule-status'], 'archived')
    const archivedActions = collectByProp(rowOf(tree, 'r4'), 'data-action')
    assert.deepEqual(archivedActions.map((n) => n.props['data-action']), ['rule-restore'])
    assert.equal(collectText(collectByProp(tree, 'data-rule').find((n) => n.props['data-rule'] === 'r4')).includes('rulesStatusArchived'), true)

    // 归档先两步确认：第一下发请求前可取消，确认后只发 ruleArchive(r2)，并通知共享总览
    const beforeOverview = mounted.calls.filter((c) => c.action === 'overview').length
    rowAction(tree, 'r2', 'rule-archive').props.onClick()
    await mounted.harness.settle(4)
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.some((c) => c.action === 'ruleArchive' || c.action === 'archive'), false, '第一下只进入确认态')
    assert.ok(collectText(tree).includes('rulesArchiveConfirmHint'))
    rowAction(tree, 'r2', 'rule-archive-cancel').props.onClick()
    tree = mounted.harness.rerender()
    assert.equal(rowAction(tree, 'r2', 'rule-archive-confirm'), undefined, '取消是否认请求，不改行')
    assert.equal(rules.get('r2').status, 'active')
    rowAction(tree, 'r2', 'rule-archive').props.onClick()
    tree = mounted.harness.rerender()
    rowAction(tree, 'r2', 'rule-archive-confirm').props.onClick()
    await mounted.harness.settle(10)
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'ruleArchive').map((c) => c.body), [{ action: 'ruleArchive', id: 'r2' }])
    assert.equal(mounted.calls.filter((c) => c.action === 'archive').length, 0, '不再调用通用 archive')
    assert.ok(collectText(mounted.harness.rerender()).includes('rulesArchivedNotice'))
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.filter((c) => c.action === 'overview').length, beforeOverview + 1, '写成功重取共享总览')
    assert.equal(rules.get('r2').status, 'archived')
    assert.equal(rowOf(tree, 'r2').props['data-rule-status'], 'archived', '归档后的 r2 从已生效区迁到展开的已归档区')
    assert.equal(collectByProp(tree, 'data-rule').length, 4, '重读后候选/生效/展开归档与 fixture 状态一致')

    // 恢复候选：r4 由 archived → staged；不直接生效，只出现候选动作
    rowAction(tree, 'r4', 'rule-restore').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'ruleRestore').map((c) => c.body), [{ action: 'ruleRestore', id: 'r4' }])
    assert.equal(rules.get('r4').status, 'staged')
    assert.equal(rowOf(tree, 'r4').props['data-rule-status'], 'staged')
    assert.ok(rowAction(tree, 'r4', 'rule-adopt') && rowAction(tree, 'r4', 'rule-ignore'))
    assert.equal(rowAction(tree, 'r4', 'rule-archive'), undefined)

    // 采纳 r4：专用 ruleAdopt 带正确 id，重读后变 active
    rowAction(tree, 'r4', 'rule-adopt').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'ruleAdopt').map((c) => c.body), [{ action: 'ruleAdopt', id: 'r4' }])
    assert.equal(rules.get('r4').status, 'active')
    assert.equal(rowOf(tree, 'r4').props['data-rule-status'], 'active')
    assert.ok(collectText(rowOf(tree, 'r4')).includes('rulesResident'))

    // 业务失败/网络失败：就地报错、行保持原态、不算成功通知也不刷新总览
    failNext = 'ruleArchive'
    const overviewBeforeFail = mounted.calls.filter((c) => c.action === 'overview').length
    rowAction(tree, 'r3', 'rule-archive').props.onClick()
    tree = mounted.harness.rerender()
    rowAction(tree, 'r3', 'rule-archive-confirm').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(rules.get('r3').status, 'active')
    assert.equal(rowOf(tree, 'r3').props['data-rule-status'], 'active')
    assert.ok(collectText(rowOf(tree, 'r3')).join('').includes('归档写入被拒绝'), '失败原因就地出现在 r3 行')
    assert.equal(collectText(tree).includes('rulesArchivedNotice'), false)
    assert.equal(mounted.calls.filter((c) => c.action === 'overview').length, overviewBeforeFail)
    assert.equal(rowAction(tree, 'r3', 'rule-archive').props.disabled, false, '失败后按钮解除忙碌')

    failNext = 'ruleIgnore'
    rowAction(tree, 'r1', 'rule-ignore').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(rules.get('r1').status, 'staged')
    assert.ok(collectText(rowOf(tree, 'r1')).join('').includes('忽略时网络中断'))
    assert.equal(mounted.calls.filter((c) => c.action === 'overview').length, overviewBeforeFail)

    // 撤销失败态后重试 r1：真正归档，不再可用
    failNext = ''
    rowAction(tree, 'r1', 'rule-ignore').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'ruleIgnore').map((c) => c.body), [{ action: 'ruleIgnore', id: 'r1' }, { action: 'ruleIgnore', id: 'r1' }])
    assert.equal(rules.get('r1').status, 'archived')
    assert.ok(collectText(tree).includes('rulesIgnoredNotice'))
    assert.equal(mounted.calls.some((c) => ['confirm', 'reject', 'restore'].includes(c.action)), false, '没有走普通记忆写动作')
    assert.equal(mounted.calls.some((c) => c.action === 'archive'), false, '全程没有通用 archive')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('律法页:常驻注入关闭时显示开关关闭与生效条数,不把记录误标为每轮常驻或超出预算', async () => {
  const rows = [
    { id: 'r1', kind: 'rule', status: 'active', content: '生效一：不删数据', workspaceLabel: 'proj', resident: false, confirmedByUser: true },
    { id: 'r2', kind: 'rule', status: 'staged', content: '候选一：先读再改', workspaceLabel: 'proj', confirmedByUser: false },
  ]
  const mounted = await mountMemoryPage({
    payloads: {
      overview: healthyOverview(),
      list: (body) => body.kind === 'rule'
        ? { ok: true, rows: rows.map((row) => ({ ...row })), total: rows.length, ruleBudget: { enabled: false, limit: 600, used: 0, residentCount: 0, totalActive: 1, overflowCount: 0 } }
        : { ok: true, rows: [], total: 0 },
      ruleAdopt: (body) => {
        const row = rows.find((item) => item.id === body.id); row.status = 'active'; row.resident = false; return { ok: true }
      },
    },
  })
  try {
    await clickTab(mounted.harness, mounted.harness.rerender(), 'rules')
    let tree = mounted.harness.rerender()
    let texts = collectText(tree)
    assert.ok(texts.includes('rulesInjectionOffMeta') || texts.includes('常驻注入已关闭'), '预算区显示关闭状态与生效条数')
    assert.ok(texts.includes('rulesBudgetDisabled'), '明说当前不注入但记录与本页管理照常')
    assert.equal(collectByProp(tree, 'role').some((node) => node.props.role === 'progressbar'), false, '关闭时不显示常驻预算进度条')
    const activeRow = collectByProp(tree, 'data-rule').find((node) => node.props['data-rule'] === 'r1')
    const activeText = collectText(activeRow).join('')
    assert.ok(activeText.includes('rulesInjectionOff'), '生效行标注入关闭')
    assert.equal(activeText.includes('rulesResident') || activeText.includes('rulesNotResident'), false, '不误标每轮常驻或超预算')
    assert.equal(texts.includes('rulesBudgetOverflow'), false)

    // 注入关着时仍可采纳候选;提示不能说"下一轮开始每轮常驻"。
    const stagedRow = collectByProp(tree, 'data-rule').find((node) => node.props['data-rule'] === 'r2')
    collectByProp(stagedRow, 'data-action').find((node) => node.props['data-action'] === 'rule-adopt').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    texts = collectText(tree)
    assert.ok(texts.includes('rulesAdoptedDisabledNotice'), '采纳照常成功,但告知注入当前关闭')
    assert.equal(texts.includes('rulesAdoptedNotice'), false)
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('外壳:总览待决定直达对应页面并带一次性目标', async () => {
  const mounted = await mountMemoryPage({
    payloads: {
      overview: healthyOverview({
        recentNotes: [{
          id: 'n_deep', title: '总览直达', excerpt: '从总览直达这条记忆', status: 'active', scope: 'workspace',
          workspaceLabel: 'proj', updatedAt: '2026-12-16T07:00:00.000Z',
        }],
      }),
      detail: (body) => ({
        ok: true,
        row: {
          id: body.id, title: '总览直达', content: '从总览直达这条记忆', kind: 'note', status: 'active',
          createdAt: '2026-12-16T07:00:00.000Z', updatedAt: '2026-12-16T07:00:00.000Z', workspaceLabel: 'proj',
        },
      }),
      list: (body) => body.kind === 'rule'
        ? { ok: true, rows: [{ id: 'r_target', kind: 'rule', status: 'staged', content: '总览待决定直达候选', workspaceLabel: 'proj' }], total: 1, ruleBudget: { limit: 600, used: 0, residentCount: 0, totalActive: 0, overflowCount: 0 } }
        : { ok: true, rows: [], total: 0, facets: { status: { active: 0, archived: 0 }, workspaces: [] } },
      soul: { ok: true, content: '当前 SOUL', proposals: [{ id: 'proposal_1', status: 'staged', content: '更克制', reason: '更克制' }], versions: [] },
    },
  })
  try {
    let tree = mounted.harness.rerender()
    collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === 'decision-rules').props.onClick()
    await mounted.harness.settle(6)
    tree = mounted.harness.rerender()
    assert.equal(findTab(tree, 'rules').props['aria-selected'], true, '去律法页处理')
    assert.ok(mounted.calls.some((c) => c.action === 'list' && c.body.kind === 'rule'))
    const pendingSection = collectByProp(tree, 'data-rule-section').find((n) => n.props['data-rule-section'] === 'staged')
    assert.equal(pendingSection.props['data-highlighted'], 'true', '到达律法页后候选区获得焦点高亮目标')
    assert.equal(pendingSection.props.tabIndex, -1)

    collectByProp(tree, 'data-tab').find((n) => n.props['data-tab'] === 'overview').props.onClick()
    await mounted.harness.settle(4)
    tree = mounted.harness.rerender()
    collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === 'view-learned').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(findTab(tree, 'memories').props['aria-selected'], true)
    assert.ok(mounted.calls.some((c) => c.action === 'detail' && c.body.id === 'n_deep'), '查看最近笔记会打开对应详情')
    assert.ok(collectText(tree).includes('从总览直达这条记忆'))

    // 待决定里的 SOUL 提议直达对应提议的对比
    collectByProp(tree, 'data-tab').find((n) => n.props['data-tab'] === 'overview').props.onClick()
    await mounted.harness.settle(4)
    tree = mounted.harness.rerender()
    collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === 'decision-soul').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(findTab(tree, 'soul').props['aria-selected'], true)
    assert.ok(mounted.calls.some((c) => c.action === 'soul'), '切到 SOUL 读取快照')
    const overlay = collectByProp(tree, 'className').find((n) => String(n.props.className).split(/\s+/).includes('mem-overlay'))
    assert.ok(overlay !== undefined, '真实出现目标提议的差异对比覆盖层，而不只是切页与请求')
    assert.ok(collectText(overlay).join('').includes('更克制'), '覆盖层展示目标提议的理由/差异')
    assert.equal(mounted.calls.some((c) => ['soulAdoptProposal', 'soulSave'].includes(c.action)), false, '查看差异不得自动采纳或写盘')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})
