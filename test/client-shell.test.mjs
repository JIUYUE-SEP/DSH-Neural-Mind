/**
 * 记忆控制台外壳(v1.15)契约:
 *  - 模块 id / 注入服务 / 两个槽位成对注册不变(宿主 0.2.1 主侧栏契约);
 *  - 9 个页签(含 §16.10.2 的「律法」与 §17 的「身份」)、默认总览、首次切到才挂载(之后保持挂载);
 *  - 页头状态条由 overview 数据驱动;「刷新」重新拉取 overview;
 *  - overview 失败时显示错误横幅 + 重试。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  loadClientFactory, collectText, collectByProp, findByText,
  mountMemoryPage, makeClientCtx, findTab, findPanel, clickTab, packageName,
} from './helpers-client.mjs'

const overviewPayload = {
  ok: true,
  now: '2026-11-07T08:00:00.000Z',
  stats: { active: 12, staged: 2, archived: 3, hotTotal: 4, hotUndigested: 2, outboxPending: 1, outboxDead: 0, persisted: true },
  kinds: { event: 9, pending: 4, rule: 3, soul: 0 },
  embedded: { records: 10, total: 17, model: 'bge-m3', dimension: 1024 },
  workspaces: { total: 3, enabled: 2, disabled: 1 },
  embedding: { enabled: true, configured: true, available: true, model: 'bge-m3', dimension: 1024, baseUrl: 'http://127.0.0.1:11434/v1', keyless: false, lastFailure: '' },
  gate: { enabled: true, soloCos: 0.55 },
  injection: {
    autoRecall: true,
    openingDigest: false,
    budgets: { injectMaxItems: 6, injectMaxChars: 1600, sessionInjectMaxChars: 6000, excerptChars: 160 },
    recent: [],
    counts: { inject: 0, resident: 0, skip: 0, chars: 0, records: 0 },
  },
  soul: { enabled: true, chars: 420, versions: 3, dailyUsed: 0, dailyBudget: 5 },
  profile: { configured: true, path: 'C:/x/neural-mind-profile.md', injectionChars: 1200 },
  audit: { recent: [] },
}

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
  assert.ok(registered.every(({ descriptor }) => descriptor.name !== 'settings.section'), '设置弹窗入口必须删除')

  const main = registered.find(({ descriptor }) => descriptor.name === 'main')
  const panel = registered.find(({ descriptor }) => descriptor.name === 'sidebar.panellist')
  assert.equal(main.descriptor.key, 'neural-mind', 'main 的 key 就是面板 id')
  assert.equal(panel.descriptor.id, 'neural-mind', '侧栏 id 与 main key 同源')
  assert.ok(panel.descriptor.order > 10, '排在「自动化任务」(order 10)之后')
  assert.equal(panel.descriptor.locale, 'neural-mind')
  assert.equal(panel.descriptor.label(), 'tab', '侧栏标签走词典')
  // 与真实 controller 比对:拿 inject() 的返回值自己比自己,注入值被改成 null 也照样相等。
  assert.equal(main.descriptor.inject().form, form, 'main 注入的就是 ctx.configForms 给的表单 controller')
})

test('外壳:9 个页签、默认总览、首次切到才挂载(之后保持挂载)', async () => {
  const mounted = await mountMemoryPage({ payloads: { overview: overviewPayload } })
  try {
    const { harness, tree } = mounted
    const tabs = collectByProp(tree, 'data-tab')
    assert.deepEqual(tabs.map((node) => node.props['data-tab']), ['overview', 'memories', 'recall', 'config', 'profile', 'identity', 'soul', 'rules', 'audit'], '9 个页签按顺序')
    const active = tabs.filter((node) => node.props['aria-selected'] === true)
    assert.equal(active.length, 1, '同时只有一个选中页签')
    assert.equal(active[0].props['data-tab'], 'overview', '默认在总览')

    // 首屏只挂总览:其余面板的 children 必须是 [null](未访问过;h(div,...,null) 会包一层)
    for (const id of ['memories', 'recall', 'config', 'profile', 'identity', 'soul', 'rules', 'audit']) {
      const panel = findPanel(tree, id)
      assert.ok(panel !== undefined, `面板 ${id} 存在`)
      assert.ok(Array.isArray(panel.children) && panel.children.every((child) => child === null), `面板 ${id} 未访问前不挂载`)
    }
    const overviewPanel = findPanel(tree, 'overview')
    assert.ok(Array.isArray(overviewPanel.children) && overviewPanel.children.some((child) => child !== null), '默认面板已挂载')

    // 切到「审计」:挂载审计面板;未访问的「配置」仍不挂载
    let next = await clickTab(harness, tree, 'audit')
    assert.ok(Array.isArray(findPanel(next, 'audit').children) && findPanel(next, 'audit').children.some((child) => child !== null), '访问后挂载审计面板')
    assert.ok(Array.isArray(findPanel(next, 'config').children) && findPanel(next, 'config').children.every((child) => child === null), '未访问的配置面板仍不挂载')
    assert.ok(mounted.calls.some((call) => call.action === 'audit'), '审计面板挂载即拉取 audit')

    // 切到「配置」后,再切回「总览」:配置面板保持挂载(不重建)
    next = await clickTab(harness, next, 'config')
    assert.ok(Array.isArray(findPanel(next, 'config').children) && findPanel(next, 'config').children.some((child) => child !== null), '访问后挂载配置面板')
    next = await clickTab(harness, next, 'overview')
    assert.ok(Array.isArray(findPanel(next, 'config').children) && findPanel(next, 'config').children.some((child) => child !== null), '切走后配置面板仍挂载(状态不丢)')
    assert.ok(Array.isArray(findPanel(next, 'overview').children) && findPanel(next, 'overview').children.some((child) => child !== null), '总览仍在挂载')
  } finally {
    mounted.restore()
  }
})

test('外壳:身份页签夹在画像与 SOUL 之间,点开即挂载并拉取 identity', async () => {
  const identityPayload = {
    ok: true,
    path: 'C:/x/IDENTITY.md',
    content: '',
    chars: 0,
    maxChars: 2000,
    pollSeconds: 5,
    injectionChars: 0,
    exists: false,
    configured: false,
    truncated: false,
  }
  const mounted = await mountMemoryPage({ payloads: { overview: overviewPayload, identity: identityPayload } })
  try {
    const ids = collectByProp(mounted.tree, 'data-tab').map((node) => node.props['data-tab'])
    const at = ids.indexOf('identity')
    assert.ok(at > 0, '有身份页签')
    assert.equal(ids[at - 1], 'profile', '排在画像之后')
    assert.equal(ids[at + 1], 'soul', '排在 SOUL 之前')
    assert.ok(Array.isArray(findPanel(mounted.tree, 'identity').children)
      && findPanel(mounted.tree, 'identity').children.every((child) => child === null), '首屏不挂载身份面板')
    assert.equal(mounted.calls.some((call) => call.action === 'identity'), false, '首屏不拉身份卡')

    const next = await clickTab(mounted.harness, mounted.tree, 'identity')
    const panel = findPanel(next, 'identity')
    assert.ok(Array.isArray(panel.children) && panel.children.some((child) => child !== null), '访问后挂载身份面板')
    assert.ok(mounted.calls.some((call) => call.action === 'identity'), '挂载即拉 identity')
    const texts = collectText(next)
    assert.ok(texts.includes('identityTitle'), '身份卡标题渲染')
    assert.ok(texts.includes('identityEmptyTitle'), '默认路径没有文件时走空态(不警告路径写错)')
  } finally {
    mounted.restore()
  }
})

test('外壳:状态条由 overview 驱动;「刷新」重新拉取 overview', async () => {
  const mounted = await mountMemoryPage({ payloads: { overview: overviewPayload } })
  try {
    const { harness, tree } = mounted
    const texts = collectText(tree)
    assert.ok(texts.some((text) => text.startsWith('stStorage')), '状态条含存储状态')
    assert.ok(texts.some((text) => text.startsWith('stVector')), '状态条含向量路状态')
    assert.ok(texts.some((text) => text.startsWith('stRecall')), '状态条含自动召回状态')
    assert.ok(texts.some((text) => text.startsWith('stScope')), '状态条含工作区范围状态')

    const chips = collectByProp(tree, 'data-tone')
    const tones = chips.map((node) => node.props['data-tone'])
    assert.ok(tones.includes('ok'), '已落盘/向量可用/自动召回 → 有 ok 态')
    assert.ok(tones.includes('warn'), '停用 1 个工作区 → 有 warn 态')

    assert.equal(mounted.calls.filter((call) => call.action === 'overview').length, 1, '首屏只拉一次 overview')
    const refresh = collectByProp(tree, 'title').find((node) => node.props.title === 'headerRefreshHint')
    assert.ok(refresh !== undefined, '页头有刷新按钮')
    refresh.props.onClick()
    await harness.tick()
    await harness.settle(4)
    assert.equal(mounted.calls.filter((call) => call.action === 'overview').length, 2, '刷新重新拉 overview')
  } finally {
    mounted.restore()
  }
})

test('外壳:向量路四态分清"未配全 / 加载失败 / 内核或模型缺失 / 缺凭据"', async () => {
  // 旧实现只分 configured===false 与"其它",于是加载失败、内核没装、真的缺凭据全显示
  // "缺凭据"。这里逐态钉死文案 key 与悬停原因。
  const t = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars));
  const vectorChip = (tree) => collectByProp(tree, 'data-tone')
    .find((node) => Array.isArray(node.children) && collectText(node).some((text) => String(text).startsWith('stVector')));
  const mountWith = (embedding) => mountMemoryPage({
    t,
    payloads: { overview: { ...overviewPayload, embedding: { ...overviewPayload.embedding, ...embedding } } },
  });

  const cases = [
    ['未配全', { enabled: true, configured: false, available: false, lastFailure: '', lanes: null }, 'stVectorUnconfigured'],
    ['加载失败', {
      enabled: true, configured: true, available: false,
      lastFailure: 'embedding HTTP 500',
      lanes: { external: { kind: 'external', status: 'unknown', lastFailure: 'embedding HTTP 500' } },
    }, 'stVectorLoadFailed'],
    ['内核/模型缺失', {
      enabled: true, configured: true, available: false,
      lastFailure: '本地模型加载失败:ENOENT: no such file or directory',
      lanes: { local: { kind: 'local', status: 'failed', failure: '本地模型加载失败:ENOENT: no such file or directory' } },
    }, 'stVectorMissing'],
    ['缺凭据', {
      enabled: true, configured: true, available: false,
      lastFailure: '缺少 embedding 凭据(apiKeyEnv=K)',
      lanes: { external: { kind: 'external', status: 'unknown', lastFailure: '缺少 embedding 凭据(apiKeyEnv=K)' } },
    }, 'stVectorNoKey'],
    ['加载中', {
      enabled: true, configured: true, available: false, lastFailure: '',
      lanes: { local: { kind: 'local', status: 'loading', failure: '' } },
    }, 'stVectorLoading'],
  ];

  for (const [name, embedding, expected] of cases) {
    const mounted = await mountWith(embedding);
    try {
      const texts = collectText(mounted.tree);
      assert.ok(texts.some((text) => String(text).includes(expected)), `${name}: 状态条应显示 ${expected},实际: ${JSON.stringify(texts.filter((text) => String(text).startsWith('stVector')))}`);
      if (expected !== 'stVectorNoKey') {
        assert.ok(!texts.some((text) => String(text).includes('stVectorNoKey')), `${name}: 不能一律显示"缺凭据"`);
      }
      const chip = vectorChip(mounted.tree);
      assert.ok(chip !== undefined, `${name}: 找得到向量路状态 chip`);
      const hint = String(chip.props.title);
      if (name === '加载失败' || name === '内核/模型缺失') {
        assert.ok(hint.includes('ENOENT') || hint.includes('HTTP 500'), `${name}: 悬停要带真实原因,实际: ${hint}`);
      }
      if (name === '内核/模型缺失') {
        assert.ok(hint.startsWith('stVectorMissingHint'), `${name}: 下一步文案用 stVectorMissingHint,实际: ${hint}`);
        assert.ok(hint.includes('ENOENT'), `${name}: 悬停要带真实原因,实际: ${hint}`);
      }
    } finally {
      mounted.restore();
    }
  }
});

test('外壳:overview 失败显示错误横幅,重试后恢复', async () => {
  const mounted = await mountMemoryPage({ payloads: { overview: new Error('boom') } })
  try {
    const { harness, tree } = mounted
    const texts = collectText(tree)
    assert.ok(texts.includes('commonError'), '显示错误横幅标题')
    assert.ok(texts.includes('boom'), '错误原因如实展示')

    // 换回成功响应后点重试 → 恢复 KPI,不再显示错误横幅
    mounted.payloads.overview = overviewPayload
    const retry = findByText(tree, 'commonRetry').pop()
    assert.ok(retry !== undefined, '横幅里有重试按钮')
    retry.props.onClick()
    await harness.tick()
    await harness.settle(4)
    const after = harness.rerender()
    assert.ok(!collectText(after).includes('boom'), '恢复后不再显示错误')
    const alerts = collectByProp(after, 'role').filter((node) => node.props.role === 'alert')
    assert.equal(alerts.length, 0, '错误横幅消失')
  } finally {
    mounted.restore()
  }
})

test('外壳:overview 返回非 200 → 错误横幅显示 HTTP 状态码(不能只读 body.ok)', async () => {
  // 真宿主同源校验失败/后端 500 时 body 可能没有 error 字段;页面必须看 res.ok/status,
  // 否则会是"空白页 + 假成功"。fetch 替身在这里返回 Response 假件(ok:false status:500)。
  const mounted = await mountMemoryPage({
    payloads: { overview: () => ({ ok: false, status: 500, json: async () => ({}) }) },
  })
  try {
    const texts = collectText(mounted.tree)
    assert.ok(texts.includes('commonError'), '显示错误横幅标题')
    assert.ok(texts.includes('HTTP 500'), `非 200 要显示 HTTP 500,实际文本: ${JSON.stringify(texts.filter((t) => t.startsWith('HTTP') || t.length < 20))}`)
  } finally {
    mounted.restore()
  }
})

test('外壳:页签文本走词典,总览卡拿到 overview 数据', async () => {
  const mounted = await mountMemoryPage({ payloads: { overview: overviewPayload } })
  try {
    const texts = collectText(mounted.tree)
    for (const label of ['navOverview', 'navMemories', 'navRecall', 'navConfig', 'navProfile', 'navIdentity', 'navSoul', 'navRules', 'navAudit']) {
      assert.ok(texts.includes(label), `页签文本 ${label} 在`)
    }
    // 暂存条数徽章:stats.staged = 2 → 记忆页签上带 2。必须找徽章节点本身:
    // 对整棵子树 JSON.stringify 再找 '2',图标 path 里就有 '2',断言恒真。
    const memoryTab = findTab(mounted.tree, 'memories')
    const badge = collectByProp(memoryTab, 'className').find((node) => node.props.className === 'mem-tab-count')
    assert.ok(badge !== undefined, '记忆页签带暂存计数徽章')
    assert.equal(collectText(badge).join(''), '2', '徽章显示 stats.staged')
  } finally {
    mounted.restore()
  }
})

test('律法页签:列表直读 list(kind=rule),采纳/忽略/删除分别调 ruleAdopt / ruleIgnore / archive', async () => {
  // §16.10.2:行为律法不进检索;页面必须走 list 直读存储,动作也不复用记忆 confirm/reject。
  const rules = [
    { id: 'm_rule_staged', content: '动手前先给方案确认', kind: 'rule', status: 'staged', workspaceLabel: 'proj-a' },
    { id: 'm_rule_active', content: '提交前先跑全量测试', kind: 'rule', status: 'active', workspaceLabel: 'proj-a' },
  ]
  const mounted = await mountMemoryPage({
    payloads: {
      overview: overviewPayload,
      list: () => ({ ok: true, total: rules.length, rows: rules, facets: {} }),
      ruleAdopt: { ok: true, row: { ...rules[0], status: 'active' } },
      ruleIgnore: { ok: true, row: { ...rules[0], status: 'archived' } },
      archive: { ok: true, row: { ...rules[1], status: 'archived' } },
    },
  })
  try {
    let tree = await clickTab(mounted.harness, mounted.tree, 'rules')
    await mounted.harness.settle(3)
    tree = mounted.harness.rerender()
    const listCall = mounted.calls.filter((call) => call.action === 'list').at(-1)
    assert.deepEqual(listCall.body, { action: 'list', kind: 'rule', limit: 200 }, '律法列表走 list 且限定 kind=rule')
    assert.equal(mounted.calls.some((call) => call.action === 'search'), false, '律法不走检索接口')
    const texts = collectText(tree)
    assert.ok(texts.includes('rulesTitle') && texts.includes('rulesPendingTitle') && texts.includes('rulesActiveTitle'), '页签渲染两块: ' + JSON.stringify(texts.filter((x) => String(x).includes('rules') || String(x).includes('Rule'))))
    assert.ok(texts.includes('动手前先给方案确认') && texts.includes('提交前先跑全量测试'), '两条律法正文都在')

    const actionOf = (name) => collectByProp(tree, 'data-action').find((node) => node.props['data-action'] === name)
    actionOf('rule-adopt').props.onClick()
    await mounted.harness.tick()
    await mounted.harness.settle(3)
    assert.deepEqual(mounted.calls.filter((call) => call.action === 'ruleAdopt').at(-1).body, { action: 'ruleAdopt', id: 'm_rule_staged' })

    tree = mounted.harness.rerender()
    collectByProp(tree, 'data-action').find((node) => node.props['data-action'] === 'rule-ignore').props.onClick()
    await mounted.harness.tick()
    await mounted.harness.settle(3)
    assert.deepEqual(mounted.calls.filter((call) => call.action === 'ruleIgnore').at(-1).body, { action: 'ruleIgnore', id: 'm_rule_staged' })

    tree = mounted.harness.rerender()
    collectByProp(tree, 'data-action').find((node) => node.props['data-action'] === 'rule-archive').props.onClick()
    await mounted.harness.tick()
    await mounted.harness.settle(3)
    assert.deepEqual(mounted.calls.filter((call) => call.action === 'archive').at(-1).body, { action: 'archive', id: 'm_rule_active' })
  } finally {
    mounted.restore()
  }
})