/**
 * 「召回」试验台 + 「审计」面板(v1.15)契约测试。
 *
 * 沿用 test/helpers-client.mjs 的测试姿势:
 *  - 迷你 hooks 运行时(createHarness)+ 按 action 路由的 fetch 替身(makeFetchRouter);
 *  - 词典注入 `t: (key) => key`,断言按 key 而不是中文文案(SPEC §11);
 *  - 每次挂载前后恢复 globalThis.fetch,避免污染同进程里的其它测试。
 *
 * 覆盖(SPEC §7.3/§7.6):
 *  召回——运行成功渲染(摘要/闸门/两路徽章/原始分/注入预览)、无命中、检索不可用、
 *        展开系数与 chunk、超预算标红、表单校验与清空、refreshKey 跟随刷新;
 *  审计——动态类型下拉/条数、类型筛选+搜索+清除筛选、空态、错误重试、refreshKey 刷新;
 *  词典——源码里用到的 key 中英文齐全。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import {
  createHarness, makeFetchRouter, collectText, collectByProp,
} from './helpers-client.mjs'
import { initRuntime } from '../lib/client/runtime.js'
import { RecallCard } from '../lib/client/recall-card.js'
import { AuditCard } from '../lib/client/audit-card.js'
import { zh as baseZh, en as baseEn } from '../lib/client/i18n/base.js'
import { zh as rcZh, en as rcEn } from '../lib/client/i18n/recall.js'

// ── 测试基建 ─────────────────────────────────────────────────────────────

/**
 * 挂载单张面板卡(整页挂载对这两个面板太重:不经过外壳,直接测面板契约)。
 * props 变化用 `setProps`(rerender,不重建 state),`refreshKey` 就靠它模拟页头刷新。
 */
function mountCard(Card, options = {}) {
  const harness = createHarness()
  initRuntime(harness.react)
  const payloads = options.payloads ?? {}
  const router = makeFetchRouter(payloads)
  const previousFetch = globalThis.fetch
  globalThis.fetch = router.fetch
  let props = { t: (key) => key, refreshKey: 0, ...(options.props ?? {}) }
  let tree = harness.mount(() => harness.react.createElement(Card, props))

  const refresh = () => {
    tree = harness.rerender()
    return tree
  }
  const settle = async (rounds = 8) => {
    await harness.settle(rounds)
    tree = harness.rerender()
    return tree
  }
  const manager = {
    harness,
    router,
    payloads,
    get tree() { return tree },
    refresh,
    settle,
    setProps(next) {
      props = { ...props, ...next }
      return refresh()
    },
    /** 按 data 属性取节点;value 省略表示取全部。 */
    nodes(attr, value) {
      return collectByProp(tree, attr).filter((node) => value === undefined || node.props[attr] === value)
    },
    /** 触发受控输入的 onChange(value)。 */
    setValue(attr, value) {
      const node = manager.nodes(attr)[0]
      assert.ok(node !== undefined, `找不到 ${attr} 控件`)
      node.props.onChange({ target: { value } })
      return refresh()
    },
    /** 点一个 data-action 按钮(同步,不等异步请求)。 */
    click(action) {
      const node = manager.nodes('data-action', action)[0]
      assert.ok(node !== undefined, `找不到 action=${action} 按钮`)
      node.props.onClick()
      return refresh()
    },
    restore() {
      globalThis.fetch = previousFetch
    },
  }
  return manager
}

const textsOf = (mgr) => collectText(mgr.tree).map((text) => String(text))
const hasText = (mgr, needle) => textsOf(mgr).some((text) => text.includes(needle))
const alertsOf = (mgr) => mgr.nodes('role').filter((node) => node.props.role === 'alert')
const nodeText = (node) => collectText(node).join(' ')
const callsOf = (mgr, action) => mgr.router.calls.filter((call) => call.action === action)
/** 带插值的 t:值渲染成 `key{"name":"value"}`(沿用配置测试口径,能断言参数真的被传对)。 */
const tWithVars = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
/** 点一个带任意 data 属性的控件(页签 / 复制按钮等)。 */
const clickProp = (mgr, attr, value) => {
  const node = mgr.nodes(attr, value)[0]
  assert.ok(node !== undefined, `找不到 ${attr}=${value} 的控件`)
  assert.equal(typeof node.props.onClick, 'function', `${attr}=${value} 应可点击`)
  node.props.onClick()
  return mgr.refresh()
}
/** 临时注入剪贴板替身;结束后原样还原 navigator。 */
async function withClipboard(fn) {
  const writes = []
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: { writeText: async (text) => { writes.push(text) } } },
  })
  try {
    return await fn(writes)
  } finally {
    if (previous === undefined) delete globalThis.navigator
    else Object.defineProperty(globalThis, 'navigator', previous)
  }
}
/** 审计搜索框在 SearchBox 内部,按 mem-search-input 类名找。 */
const searchInputOf = (mgr) => collectByProp(mgr.tree, 'className')
  .find((node) => typeof node.props.className === 'string' && node.props.className.includes('mem-search-input'))

// ── 召回:fixtures ────────────────────────────────────────────────────────

const WORKSPACES = {
  ok: true,
  workspaces: [
    { id: 'A:\\proj\\dsh-memory', label: 'dsh-memory', count: 12, lastSeenMs: 2, disabled: false },
    { id: 'A:\\proj\\other', label: 'other', count: 2, lastSeenMs: 1, disabled: true },
  ],
}

const GATE = {
  enabled: true,
  kind: 'rerank',
  threshold: 0.001,
}

const BUDGETS = { injectMaxItems: 6, injectMaxChars: 1600, excerptChars: 160 }

/** 一次成功试验的响应(SPEC §6.5);用 overrides 拼"无命中/超预算"变体。 */
function recallResult(overrides = {}) {
  return {
    ok: true,
    query: '部署脚本放哪',
    workspaceId: 'A:\\proj\\dsh-memory',
    vectorRan: true,
    coldStart: false,
    lanes: { pool: 17, vector: 2 },
    gate: GATE,
    budgets: BUDGETS,
    hits: [
      {
        id: 'mem_1',
        content: '部署脚本放在 scripts/deploy.ps1,用 -Env staging 参数',
        kind: 'note',
        status: 'active',
        workspaceLabel: 'dsh-memory',
        eventTime: '2026-11-06T10:00:00.000Z',
        importance: 6,
        score: 2.13,
        relevance: 0.032,
        cos: 0.211,
        lanes: { vector: true },
        parts: { relevance: 0.032, time: 1.1, evidence: 1.2, workspace: 1, entity: 1, status: 1, E: 1.2 },
        chunk: 'scripts/deploy.ps1 -Env staging',
      },
      {
        id: 'mem_2',
        content: '明天下午三点开评审会',
        kind: 'rule',
        status: 'active',
        workspaceLabel: 'dsh-memory',
        eventTime: '2026-11-05T09:00:00.000Z',
        importance: 4,
        score: 1.02,
        relevance: 0.016,
        cos: 0.18,
        lanes: { vector: false },
        parts: { relevance: 0.016, time: 1, evidence: 1, workspace: 1, entity: 1, status: 1, E: 0.5 },
        chunk: null,
      },
    ],
    preview: {
      chars: 512,
      lines: [
        '- [dsh-memory · 2h] 部署脚本放在 scripts/deploy.ps1',
        '- [dsh-memory · 1d] 明天下午三点开评审会',
      ],
    },
    ...overrides,
  }
}

/** 在成功挂载后填查询并运行。 */
async function runExperiment(mgr, { query = '部署脚本放哪', workspaceId } = {}) {
  await mgr.settle()
  mgr.setValue('data-recall-query', query)
  if (workspaceId !== undefined) mgr.setValue('data-recall-workspace', workspaceId)
  mgr.click('recall-run')
  await mgr.settle()
}

// ── 召回:测试 ────────────────────────────────────────────────────────────

test('召回:运行成功渲染摘要条、闸门 chips、单路徽章与注入预览', async () => {
  const mgr = mountCard(RecallCard, {
    // 带参数的 t:阈值文案里的 cos 要能在断言里看见(默认 t 只返回 key)
    props: { t: (key, params) => (params === undefined ? key : `${key}:${params.cos}`) },
    payloads: { workspaces: WORKSPACES, recallPreview: recallResult() },
  })
  try {
    await mgr.settle()
    // 工作区下拉来自 api("workspaces"):首项「不指定」+ 两个已知工作区
    const select = mgr.nodes('data-recall-workspace')[0]
    assert.equal(select.props.value, '', '默认不指定工作区')
    const options = nodeText(select)
    assert.ok(options.includes('rcWorkspaceAny'), '首项是「不指定」')
    assert.ok(options.includes('dsh-memory'), '选项里有真实工作区')

    await runExperiment(mgr, { workspaceId: 'A:\\proj\\dsh-memory' })

    // 请求体:查询/工作区/条数(默认 8)
    const calls = callsOf(mgr, 'recallPreview')
    assert.equal(calls.length, 1, '只发一次 recallPreview')
    assert.deepEqual(calls[0].body, {
      action: 'recallPreview',
      query: '部署脚本放哪',
      workspaceId: 'A:\\proj\\dsh-memory',
      limit: 8,
    })

    // 摘要条:候选池/向量/向量路开(单路口径下没有 BM25 那一项)
    assert.deepEqual(
      mgr.nodes('data-summary').map((node) => node.props['data-summary']),
      ['pool', 'vector', 'lane'],
      '摘要项只有 池 / 向量 / 泳道',
    )
    assert.ok(nodeText(mgr.nodes('data-summary', 'pool')[0]).includes('17'))
    assert.ok(nodeText(mgr.nodes('data-summary', 'vector')[0]).includes('2'))
    assert.ok(nodeText(mgr.nodes('data-summary', 'lane')[0]).includes('rcVectorOn'), '向量路显示「开」')

    // 闸门 chips:开关 + 注入余弦下限(纯向量单路,没有共识线/BM25 档)
    assert.deepEqual(
      mgr.nodes('data-gate').map((node) => node.props['data-gate']),
      ['gate', 'inject'],
    )
    assert.ok(nodeText(mgr.nodes('data-gate', 'inject')[0]).includes('rcRuleInject'), '阈值 chip 用注入线文案')
    assert.ok(nodeText(mgr.nodes('data-gate', 'inject')[0]).includes('0.001'), '阈值取唯一重排分门槛 gate.threshold')
    // 命中列表:两条、排名顺序、正文摘要、单路徽章、score/relevance/cos
    assert.deepEqual(
      mgr.nodes('data-hit-id').map((node) => node.props['data-hit-id']),
      ['mem_1', 'mem_2'],
    )
    assert.ok(hasText(mgr, '部署脚本放在 scripts/deploy.ps1'), '展示正文摘要')
    assert.deepEqual(
      mgr.nodes('data-lane-badge').map((node) => node.props['data-lane-badge']),
      ['vector', 'vector'],
      '每条命中只有向量徽章',
    )
    assert.deepEqual(
      [...new Set(mgr.nodes('data-metric').map((node) => node.props['data-metric']))],
      ['score', 'relevance', 'cos'],
      '指标只有 综合分 / 名次分 / 余弦(没有 BM25 原始分)',
    )
    assert.ok(nodeText(mgr.nodes('data-metric', 'score')[0]).includes('2.13'), '综合分')
    assert.ok(nodeText(mgr.nodes('data-metric', 'relevance')[0]).includes('0.032'), 'relevance')
    assert.ok(nodeText(mgr.nodes('data-metric', 'cos')[0]).includes('0.211'), 'cos')

    // 注入预览:等宽行 + 字符预算脚注
    assert.equal(mgr.nodes('data-preview-line').length, 2, 'preview.lines 逐行渲染')
    assert.ok(hasText(mgr, 'rcPreviewBudget'), '脚注显示字符预算(测试里 t 返回 key)')
    assert.ok(!hasText(mgr, 'rcUnavailable'), '成功结果不应出现「检索不可用」')
  } finally {
    mgr.restore()
  }
})

test('召回:命中行的类型 / 状态走词典,不把内部枚举(kind/status)直接上屏', async () => {
  // 命中行旧实现直接打印 host 枚举;现在与记忆列表共用 browse-detail 的 kindLabel / statusLabel。
  // 这里用 t 返回 key 的默认口径,断言唯一来源的映射真的被调用。
  const mgr = mountCard(RecallCard, {
    payloads: { workspaces: WORKSPACES, recallPreview: recallResult() },
  })
  try {
    await runExperiment(mgr)
    const firstHit = mgr.nodes('data-hit-id')[0]
    const texts = collectText(firstHit)
    assert.ok(texts.includes('memKindNote'), '主题笔记显示对应词典文案')
    assert.ok(texts.includes('memActive'), '状态显示「活跃」的词典文案')
    assert.equal(texts.includes('note'), false, '不得直接打印 kind 枚举')
    assert.equal(texts.includes('active'), false, '不得直接打印 status 枚举')
  } finally {
    mgr.restore()
  }
})

test('召回:重排分门槛 chip 的数值来自 gate.threshold(不是写死的常量)', async () => {
  // 反常量用例:换一个阈值,渲染必须跟着变——只断言"出现过某个数"是抓不到写死的。
  const mgr = mountCard(RecallCard, {
    props: { t: (key, params) => (params === undefined ? key : `${key}:${params.cos}`) },
    payloads: {
      workspaces: WORKSPACES,
      recallPreview: recallResult({ gate: { enabled: true, kind: 'rerank', threshold: 0.62 } }),
    },
  })
  try {
    await runExperiment(mgr)
    const chip = nodeText(mgr.nodes('data-gate', 'inject')[0])
    assert.ok(chip.includes('rcGateInject'), '重排分门槛 chip 在')
    assert.ok(chip.includes('0.62'), `阈值应取 payload 的 threshold,实际文案 ${chip}`)
    assert.equal(chip.includes('0.55'), false, '不得退回旧余弦默认常量')
  } finally {
    mgr.restore()
  }
})

test('召回:检索正常但没有命中 → 空态,而不是错误(向量路关闭/闸门关闭;旧 coldStart 字段不再展示)', async () => {
  const mgr = mountCard(RecallCard, {
    payloads: {
      workspaces: WORKSPACES,
      recallPreview: recallResult({
        vectorRan: false,
        coldStart: true,
        gate: { enabled: false },
        lanes: { pool: 9, vector: 0 },
        hits: [],
        preview: { chars: 0, lines: [] },
      }),
    },
  })
  try {
    await runExperiment(mgr)
    // 不指定工作区时请求体不带 workspaceId(交给宿主按"无本地工作区"口径)
    assert.equal('workspaceId' in callsOf(mgr, 'recallPreview')[0].body, false)
    assert.ok(hasText(mgr, 'rcEmptyTitle'), '空结果是 rcEmptyTitle')
    assert.ok(hasText(mgr, 'rcEmptyHint'))
    assert.ok(!hasText(mgr, 'rcUnavailable'), '空结果不是检索不可用')
    assert.equal(alertsOf(mgr).length, 0, '空态不弹错误横幅')
    assert.ok(hasText(mgr, 'rcPreviewEmpty'), '没有可注入内容时预览给说明')
    // 摘要条要如实交代"向量路关闭";现行无冷启动收紧,旧响应字段也不渲染;闸门关闭时只留开关 chip
    assert.ok(nodeText(mgr.nodes('data-summary', 'lane')[0]).includes('rcVectorOff'))
    assert.equal(mgr.nodes('data-summary', 'cold').length, 0, '冷启动收紧机制已撤掉,不再渲染旧提示')
    assert.deepEqual(mgr.nodes('data-gate').map((node) => node.props['data-gate']), ['gate'], '闸门关闭不再展示阈值')
  } finally {
    mgr.restore()
  }
})

test('召回:ok:false(检索不可用)与「没有命中」区分,重试可恢复', async () => {
  const payloads = {
    workspaces: WORKSPACES,
    recallPreview: { ok: false, error: '记忆检索暂时不可用' },
  }
  const mgr = mountCard(RecallCard, { payloads })
  try {
    await runExperiment(mgr)
    assert.ok(hasText(mgr, 'rcUnavailable'), '错误横幅标题是「检索不可用」')
    assert.ok(hasText(mgr, '记忆检索暂时不可用'), '如实展示宿主错误原因')
    assert.equal(alertsOf(mgr).length, 1, '错误横幅 role=alert')
    assert.ok(!hasText(mgr, 'rcEmptyTitle'), '不可用不能伪装成空结果')

    // 换回成功响应后点「重试」→ 恢复
    mgr.payloads.recallPreview = recallResult()
    mgr.click('recall-retry')
    await mgr.settle()
    assert.ok(!hasText(mgr, 'rcUnavailable'), '重试成功后不再报错')
    assert.equal(mgr.nodes('data-hit-id').length, 2, '重试后显示命中')
  } finally {
    mgr.restore()
  }
})

test('召回:点击命中展开 7 项排序系数与命中 chunk;键盘也能展开', async () => {
  const mgr = mountCard(RecallCard, {
    payloads: { workspaces: WORKSPACES, recallPreview: recallResult() },
  })
  try {
    await runExperiment(mgr)
    assert.equal(mgr.nodes('data-part').length, 0, '默认折叠')

    mgr.nodes('data-hit-id', 'mem_1')[0].props.onClick()
    mgr.refresh()
    assert.equal(mgr.nodes('data-hit-id', 'mem_1')[0].props['aria-expanded'], true, '展开态写入 aria-expanded')
    assert.deepEqual(
      mgr.nodes('data-part').map((node) => node.props['data-part']),
      ['relevance', 'time', 'evidence', 'workspace', 'entity', 'status', 'E'],
      '7 个系数一排',
    )
    assert.ok(hasText(mgr, 'scripts/deploy.ps1 -Env staging'), '展开后显示命中 chunk')
    assert.ok(hasText(mgr, 'rcPartsTitle'))

    // 键盘可达:Enter 展开第二条(chunk 为 null → 给"没有片段"说明)
    const row = mgr.nodes('data-hit-id', 'mem_2')[0]
    row.props.onKeyDown({ key: 'Enter', target: row, currentTarget: row, preventDefault() {} })
    mgr.refresh()
    assert.equal(mgr.nodes('data-hit-id', 'mem_2')[0].props['aria-expanded'], true)
    assert.ok(hasText(mgr, 'rcChunkEmpty'), '没有向量片段时给说明而不是空块')
  } finally {
    mgr.restore()
  }
})

test('召回:注入预览超出字符预算时标红', async () => {
  const mgr = mountCard(RecallCard, {
    payloads: {
      workspaces: WORKSPACES,
      recallPreview: recallResult({
        // 防御性场景:预览本该按预算裁剪,超了说明口径不一致
        preview: { chars: 2000, lines: ['- 超长预览行'] },
      }),
    },
  })
  try {
    await runExperiment(mgr)
    const foot = mgr.nodes('data-preview-foot')[0]
    assert.ok(String(foot.props.className).includes('rc-preview-over'), '脚注带超预算类')
    assert.ok(hasText(mgr, 'rcPreviewOver'), '显示超预算提示')
    assert.ok(nodeText(mgr.nodes('data-preview-budget', 'chars')[0]).includes('rcPreviewBudget'), '同时显示 chars/max')
  } finally {
    mgr.restore()
  }
})

test('召回:注入预览预算临界值=上限不标超,上限+1 才标超并给出正确超出量与插值', async () => {
  for (const [chars, over] of [[1599, false], [1600, false], [1601, true]]) {
    const mgr = mountCard(RecallCard, {
      props: { t: tWithVars },
      payloads: {
        workspaces: WORKSPACES,
        recallPreview: recallResult({ preview: { chars, lines: ['- 预算临界行'] } }),
      },
    })
    try {
      await runExperiment(mgr)
      const foot = mgr.nodes('data-preview-foot')[0]
      assert.equal(String(foot.props.className).includes('rc-preview-over'), over, `chars=${chars}: 超预算类只在 > max 出现`)
      const budget = nodeText(mgr.nodes('data-preview-budget', 'chars')[0])
      assert.equal(budget, 'rcPreviewBudget' + JSON.stringify({ chars, max: 1600 }), '脚注插值真实 chars / max')
      assert.equal(hasText(mgr, 'rcPreviewOver'), over)
      if (over) {
        assert.ok(hasText(mgr, 'rcPreviewOver' + JSON.stringify({ over: 1 })), '超预算量是 chars-max,不是恒 1/固定值')
      }
    } finally {
      mgr.restore()
    }
  }
})

test('召回:空查询/非法条数不发请求;运行后可清空回初始态', async () => {
  const mgr = mountCard(RecallCard, { payloads: { workspaces: WORKSPACES } })
  try {
    await mgr.settle()

    // 条数输入:默认 8,范围 1–20(与宿主 recallPreview 的 limit 夹取一致)
    const limitInput = mgr.nodes('data-recall-limit')[0]
    assert.equal(limitInput.props.value, '8', '默认条数 8')
    assert.equal(limitInput.props.min, 1)
    assert.equal(limitInput.props.max, 20, '上限与宿主 limit 夹取一致')

    // 空查询:就地提示,不发请求
    mgr.click('recall-run')
    await mgr.settle()
    assert.ok(hasText(mgr, 'rcQueryRequired'))
    assert.equal(callsOf(mgr, 'recallPreview').length, 0, '空查询不发 recallPreview')

    // 非法条数:1–20 校验(21 已超上限)
    mgr.setValue('data-recall-query', '部署脚本放哪')
    mgr.setValue('data-recall-limit', '21')
    mgr.click('recall-run')
    await mgr.settle()
    assert.ok(hasText(mgr, 'rcLimitInvalid'))
    assert.equal(callsOf(mgr, 'recallPreview').length, 0, '非法条数不发请求')

    // 改回合法值 → 正常出结果
    mgr.setValue('data-recall-limit', '8')
    mgr.click('recall-run')
    await mgr.settle()
    assert.equal(callsOf(mgr, 'recallPreview').length, 1)
    assert.ok(hasText(mgr, 'rcResultTitle'))

    // 清空:表单与结果一起回初始态
    mgr.click('recall-clear')
    mgr.refresh()
    assert.ok(!hasText(mgr, 'rcResultTitle'), '清空后结果卡消失')
    assert.equal(mgr.nodes('data-recall-query')[0].props.value, '')
    assert.equal(mgr.nodes('data-recall-workspace')[0].props.value, '')
    assert.equal(mgr.nodes('data-recall-limit')[0].props.value, '8', '条数回到默认 8')
  } finally {
    mgr.restore()
  }
})

test('召回:refreshKey 自增(页头刷新)重新拉取工作区列表', async () => {
  const mgr = mountCard(RecallCard, { payloads: { workspaces: WORKSPACES } })
  try {
    await mgr.settle()
    assert.equal(callsOf(mgr, 'workspaces').length, 1, '挂载即拉一次工作区')
    mgr.setProps({ refreshKey: 1 })
    await mgr.settle()
    assert.equal(callsOf(mgr, 'workspaces').length, 2, '页头刷新跟随重新拉取')
  } finally {
    mgr.restore()
  }
})

test('召回:结果区始终显示本次结果对应上下文(查询/工作区/条数/时间),只读提示常驻', async () => {
  const mgr = mountCard(RecallCard, {
    props: {
      t: tWithVars,
      overview: { data: { injection: { budgets: { injectMaxChars: 1600, sessionInjectMaxChars: 6000 } } } },
    },
    payloads: { workspaces: WORKSPACES, recallPreview: recallResult() },
  })
  try {
    await mgr.settle()
    // 空闲态:还没有结果/上下文,只读提示与空闲提示都在。
    assert.ok(hasText(mgr, 'rcReadOnly'), '空闲态也有只读提示')
    assert.ok(hasText(mgr, 'rcIdleHint'))
    assert.equal(mgr.nodes('data-recall-context').length, 0, '没跑过没有结果上下文')

    await runExperiment(mgr, { query: '部署脚本放哪', workspaceId: 'A:\\proj\\dsh-memory' })
    assert.ok(hasText(mgr, 'rcReadOnly'), '结果态仍有只读提示')
    const context = mgr.nodes('data-recall-context')[0]
    assert.ok(context !== undefined, '结果卡里有「本次结果对应」上下文')
    assert.ok(nodeText(context).includes('rcContextTitle'))
    assert.deepEqual(
      mgr.nodes('data-context').map((node) => node.props['data-context']),
      ['query', 'workspace', 'limit', 'time'],
      '上下文四项:查询 / 工作区 / 条数 / 时间',
    )
    const queryNode = mgr.nodes('data-context', 'query')[0]
    assert.ok(nodeText(queryNode).includes('部署脚本放哪'), '显示查询文本')
    assert.equal(queryNode.props.title, '部署脚本放哪', '完整查询放 title')
    const wsNode = mgr.nodes('data-context', 'workspace')[0]
    assert.ok(nodeText(wsNode).includes('rcContextWorkspace'))
    assert.ok(nodeText(wsNode).includes('dsh-memory'), '工作区显示名字')
    assert.equal(wsNode.props.title, 'A:\\proj\\dsh-memory', '完整 workspaceId 放 title')
    const limitNode = mgr.nodes('data-context', 'limit')[0]
    assert.ok(nodeText(limitNode).includes('rcContextLimit'))
    assert.ok(nodeText(limitNode).includes('8'), '显示条数')
    const timeNode = mgr.nodes('data-context', 'time')[0]
    assert.match(String(timeNode.props.title), /^\d{4}-\d{2}-\d{2}T/, '原始 ISO 时间放 title')
    assert.ok(nodeText(timeNode).length > 0 && nodeText(timeNode) !== '—', '显示本地时间')
    assert.equal(mgr.nodes('data-recall-stale').length, 0, '未改输入没有过期提示')

    // 超长查询:可见文本截断,完整原文仍在 title。
    const longQuery = '这是一段很长的查询用来验证摘要在上下文里被截断而完整原文仍然可以在悬停标题里读到'.repeat(2)
    mgr.payloads.recallPreview = recallResult({ query: longQuery })
    mgr.setValue('data-recall-query', longQuery)
    mgr.click('recall-run')
    await mgr.settle()
    const longNode = mgr.nodes('data-context', 'query')[0]
    assert.equal(longNode.props.title, longQuery, '完整长查询放 title')
    const longVisible = nodeText(longNode)
    assert.ok(longVisible.length < longQuery.length, '可见查询摘要有长度上限')
    assert.ok(longVisible.includes('…'), '截断摘要带省略号')

    // 不指定工作区:上下文明确显示「不指定」。
    mgr.setValue('data-recall-query', '不指定工作区的查询')
    mgr.setValue('data-recall-workspace', '')
    mgr.payloads.recallPreview = recallResult({ query: '不指定工作区的查询', workspaceId: '' })
    mgr.click('recall-run')
    await mgr.settle()
    assert.ok(nodeText(mgr.nodes('data-context', 'workspace')[0]).includes('rcWorkspaceAny'),
      '不指定工作区时上下文如实写「不指定」')
  } finally {
    mgr.restore()
  }
})

test('召回:改输入不清空旧结果但标注仍是上次结果;重跑原子替换;清空复位', async () => {
  const mgr = mountCard(RecallCard, {
    props: { t: tWithVars },
    payloads: { workspaces: WORKSPACES, recallPreview: recallResult() },
  })
  try {
    await runExperiment(mgr, { workspaceId: 'A:\\proj\\dsh-memory' })
    assert.deepEqual(mgr.nodes('data-hit-id').map((node) => node.props['data-hit-id']), ['mem_1', 'mem_2'])
    assert.equal(mgr.nodes('data-recall-stale').length, 0)

    // 改查询:旧结果不清空,出现过期提示;上下文仍是旧查询。
    mgr.setValue('data-recall-query', '换一个查询')
    assert.equal(mgr.nodes('data-hit-id').length, 2, '输入变更不清空旧结果')
    assert.ok(hasText(mgr, '部署脚本放在 scripts/deploy.ps1'), '下方仍是旧运行的结果')
    const stale = mgr.nodes('data-recall-stale')[0]
    assert.ok(stale !== undefined, '输入变更后出现过期提示')
    assert.equal(stale.props.role, 'status', '过期提示用 role=status 播报')
    assert.ok(nodeText(stale).includes('rcStaleHint'))
    assert.ok(nodeText(mgr.nodes('data-context', 'query')[0]).includes('部署脚本放哪'), '上下文不随输入改动')

    // 改回原查询:提示消失。
    mgr.setValue('data-recall-query', '部署脚本放哪')
    assert.equal(mgr.nodes('data-recall-stale').length, 0, '输入改回后提示消失')

    // 改工作区:提示出现,上下文仍显示旧工作区。
    mgr.setValue('data-recall-workspace', 'A:\\proj\\other')
    assert.equal(mgr.nodes('data-recall-stale').length, 1, '改工作区也标记输入已修改')
    assert.equal(mgr.nodes('data-hit-id').length, 2, '旧结果仍保留')
    assert.ok(nodeText(mgr.nodes('data-context', 'workspace')[0]).includes('dsh-memory'), '上下文仍是旧工作区')
    mgr.setValue('data-recall-workspace', 'A:\\proj\\dsh-memory')
    assert.equal(mgr.nodes('data-recall-stale').length, 0)

    // 改条数:同样提示。
    mgr.setValue('data-recall-limit', '5')
    assert.equal(mgr.nodes('data-recall-stale').length, 1, '改条数也标记输入已修改')
    assert.ok(nodeText(mgr.nodes('data-context', 'limit')[0]).includes('8'), '上下文仍是旧条数 8')

    // 重跑:新响应连同上下文/诊断/命中整体替换,旧命中消失。
    mgr.payloads.recallPreview = recallResult({
      query: '新查询内容',
      workspaceId: 'A:\\proj\\dsh-memory',
      hits: [{ ...recallResult().hits[0], id: 'mem_new', content: '全新的命中内容' }],
      preview: { chars: 24, lines: ['- [dsh-memory] 全新的命中内容'] },
      diagnostics: { vectorModel: 'bge-m3', unvectored: 0, dimMismatch: 0, candidates: 4, vectorHits: 1, vectorRan: true },
    })
    mgr.setValue('data-recall-query', '新查询内容')
    mgr.click('recall-run')
    await mgr.settle()
    const calls = callsOf(mgr, 'recallPreview')
    assert.equal(calls.length, 2, '重跑发第二次 recallPreview')
    assert.equal(calls[1].body.limit, 5, '新条数 5 进入请求契约')
    assert.equal(calls[1].body.query, '新查询内容')
    assert.deepEqual(mgr.nodes('data-hit-id').map((node) => node.props['data-hit-id']), ['mem_new'], '重跑后命中原子替换')
    assert.equal(hasText(mgr, '部署脚本放在 scripts/deploy.ps1'), false, '旧命中内容不再出现')
    assert.ok(hasText(mgr, '全新的命中内容'))
    assert.equal(mgr.nodes('data-recall-stale').length, 0, '重跑完成后过期提示消失')
    const contextText = nodeText(mgr.nodes('data-recall-context')[0])
    assert.ok(contextText.includes('新查询内容'), '上下文更新为新查询')
    assert.ok(contextText.includes('5'), '上下文更新为新条数')
    assert.ok(nodeText(mgr.nodes('data-recall-diag').find((node) => node.props['data-recall-diag'] === 'model')).includes('bge-m3'),
      '诊断随新响应一起替换')

    // 清空:结果、上下文、诊断一起复位,回到空闲态。
    mgr.click('recall-clear')
    assert.equal(mgr.nodes('data-recall-context').length, 0, '清空后上下文消失')
    assert.equal(mgr.nodes('data-hit-id').length, 0, '清空后命中消失')
    assert.equal(mgr.nodes('data-recall-result').length, 0, '清空后结果区消失')
    assert.ok(hasText(mgr, 'rcIdleHint'), '清空后回到空闲态')
    assert.ok(hasText(mgr, 'rcReadOnly'), '清空后只读提示仍在')
    assert.equal(mgr.nodes('data-recall-query')[0].props.value, '')
    assert.equal(mgr.nodes('data-recall-workspace')[0].props.value, '')
    assert.equal(mgr.nodes('data-recall-limit')[0].props.value, '8')
  } finally {
    mgr.restore()
  }
})

test('召回:清空会作废在途请求,晚到的响应不得把结果填回来', async () => {
  const gate = {}
  gate.promise = new Promise((resolve) => { gate.resolve = resolve })
  const mgr = mountCard(RecallCard, {
    payloads: { workspaces: WORKSPACES, recallPreview: () => gate.promise },
  })
  try {
    await mgr.settle()
    mgr.setValue('data-recall-query', '慢查询')
    mgr.click('recall-run')
    await mgr.settle(2)
    assert.equal(callsOf(mgr, 'recallPreview').length, 1, '请求已发出')
    mgr.click('recall-clear')
    gate.resolve(recallResult())
    await mgr.settle()
    assert.equal(callsOf(mgr, 'recallPreview').length, 1, '清空不会另发请求')
    assert.equal(mgr.nodes('data-recall-result').length, 0, '清空后晚到的响应不得让结果区重新出现')
    assert.equal(mgr.nodes('data-hit-id').length, 0)
    assert.equal(mgr.nodes('data-recall-context').length, 0)
    assert.ok(hasText(mgr, 'rcIdleHint'))
  } finally {
    mgr.restore()
  }
})

test('召回:诊断摘要与预算透传新字段;缺失显示未知而不是 0;旧响应形状仍能渲染', async () => {
  const diagOf = (mgr, id) => mgr.nodes('data-recall-diag').find((node) => node.props['data-recall-diag'] === id)
  // 新宿主形状:diagnostics + budgets.sessionInjectMaxChars + 顶层旧字段全保留。
  const full = recallResult({
    budgets: { ...BUDGETS, sessionInjectMaxChars: 6000 },
    diagnostics: { vectorModel: 'bge-m3', unvectored: 3, dimMismatch: 1, candidates: 17, vectorHits: 2, vectorRan: true },
  })
  const mgr = mountCard(RecallCard, { payloads: { workspaces: WORKSPACES, recallPreview: full } })
  try {
    await runExperiment(mgr)
    assert.deepEqual(
      mgr.nodes('data-recall-diag').map((node) => node.props['data-recall-diag']),
      ['model', 'dimension', 'unvectored', 'dimMismatch'],
      '诊断摘要展示 模型 / 维度 / 未向量化 / 维度不符',
    )
    assert.ok(nodeText(diagOf(mgr, 'model')).includes('bge-m3'), '模型取 diagnostics.vectorModel')
    assert.ok(nodeText(diagOf(mgr, 'unvectored')).includes('3'))
    assert.ok(nodeText(diagOf(mgr, 'dimMismatch')).includes('1'))
    // 后端当前没有下发维度:必须显示未知,不能伪装成 0。
    const dimText = nodeText(diagOf(mgr, 'dimension'))
    assert.ok(dimText.includes('rcDiagDimension'))
    assert.ok(dimText.includes('commonUnknown'), '维度缺失显示未知')
    assert.equal(/\b0\b/.test(dimText), false, '维度缺失不得显示成 0')
    assert.equal(nodeText(diagOf(mgr, 'unvectored')).includes('commonUnknown'), false, '明确给出的 3 不当成缺失')

    // 预算:单轮与会话同时展示。
    const turn = mgr.nodes('data-recall-budget', 'turn')[0]
    const session = mgr.nodes('data-recall-budget', 'session')[0]
    assert.ok(nodeText(turn).includes('rcBudgetTurn'))
    assert.ok(nodeText(turn).includes('1600'), '单轮字符预算取 injectMaxChars')
    assert.ok(nodeText(session).includes('rcBudgetSession'))
    assert.ok(nodeText(session).includes('6000'), '会话字符预算取 sessionInjectMaxChars')
    assert.ok(nodeText(mgr.nodes('data-summary', 'pool')[0]).includes('17'))
    assert.ok(nodeText(mgr.nodes('data-summary', 'vector')[0]).includes('2'))
    assert.ok(nodeText(mgr.nodes('data-summary', 'lane')[0]).includes('rcVectorOn'))
    // 注入预览脚注仍是单轮预算。
    assert.ok(nodeText(mgr.nodes('data-preview-budget', 'chars')[0]).includes('rcPreviewBudget'))
  } finally {
    mgr.restore()
  }

  // 显式给出的 0 是事实,照常显示 0(区别于字段缺失)。
  const zeros = recallResult({
    lanes: { pool: 0, vector: 0 },
    diagnostics: { vectorModel: 'bge-m3', unvectored: 0, dimMismatch: 0, candidates: 0, vectorHits: 0, vectorRan: false },
    hits: [],
    preview: { chars: 0, lines: [] },
    vectorRan: false,
  })
  const zeroMgr = mountCard(RecallCard, { payloads: { workspaces: WORKSPACES, recallPreview: zeros } })
  try {
    await runExperiment(zeroMgr)
    assert.ok(nodeText(diagOf(zeroMgr, 'unvectored')).includes('0'))
    assert.equal(nodeText(diagOf(zeroMgr, 'unvectored')).includes('commonUnknown'), false, '明确的 0 不是未知')
    assert.ok(nodeText(diagOf(zeroMgr, 'dimMismatch')).includes('0'))
    assert.ok(nodeText(zeroMgr.nodes('data-summary', 'pool')[0]).includes('0'))
    assert.ok(nodeText(zeroMgr.nodes('data-summary', 'vector')[0]).includes('0'))
  } finally {
    zeroMgr.restore()
  }

  // 旧响应形状(无 diagnostics / 无 sessionInjectMaxChars)+ 关键数值字段缺失。
  const legacy = recallResult({ lanes: { pool: null, vector: null }, budgets: { injectMaxChars: 1600 } })
  delete legacy.vectorRan
  const oldMgr = mountCard(RecallCard, { payloads: { workspaces: WORKSPACES, recallPreview: legacy } })
  try {
    await runExperiment(oldMgr)
    assert.equal(oldMgr.nodes('data-hit-id').length, 2, '旧形状仍正常渲染命中')
    assert.ok(hasText(oldMgr, 'rcPreviewBudget'), '旧形状的注入预览仍渲染')
    for (const id of ['model', 'dimension', 'unvectored', 'dimMismatch']) {
      const text = nodeText(diagOf(oldMgr, id))
      assert.ok(text.includes('commonUnknown'), `${id} 缺失显示未知`)
      assert.equal(/\b0\b/.test(text), false, `${id} 缺失不得显示 0:${text}`)
    }
    assert.ok(nodeText(oldMgr.nodes('data-summary', 'pool')[0]).includes('commonUnknown'), '候选池缺失显示未知,不是 0')
    assert.ok(nodeText(oldMgr.nodes('data-summary', 'vector')[0]).includes('commonUnknown'), '向量命中缺失显示未知,不是 0')
    const laneText = nodeText(oldMgr.nodes('data-summary', 'lane')[0])
    assert.ok(laneText.includes('commonUnknown'), '向量路缺失显示未知,不是「关」')
    assert.equal(laneText.includes('rcVectorOff'), false)
    assert.ok(nodeText(oldMgr.nodes('data-recall-budget', 'turn')[0]).includes('1600'))
    const legacySession = nodeText(oldMgr.nodes('data-recall-budget', 'session')[0])
    assert.ok(legacySession.includes('commonUnknown'), '旧预算缺会话上限显示未知')
    assert.equal(/\b0\b/.test(legacySession), false, '旧预算缺会话上限不得显示 0')
  } finally {
    oldMgr.restore()
  }

  // 旧响应的 budgets 缺会话上限时,可从总览的 injection.budgets 兜底。
  const fallbackMgr = mountCard(RecallCard, {
    props: { overview: { data: { injection: { budgets: { injectMaxChars: 1600, sessionInjectMaxChars: 4500 } } } } },
    payloads: { workspaces: WORKSPACES, recallPreview: recallResult({ budgets: { injectMaxChars: 1200 } }) },
  })
  try {
    await runExperiment(fallbackMgr)
    assert.ok(nodeText(fallbackMgr.nodes('data-recall-budget', 'turn')[0]).includes('1200'), '本次响应的单轮预算优先')
    assert.ok(nodeText(fallbackMgr.nodes('data-recall-budget', 'session')[0]).includes('4500'), '会话预算缺省时取总览兜底')
  } finally {
    fallbackMgr.restore()
  }
})

test('召回:隐私拦截、检索不可用、无命中与空闲态明确区分', async () => {
  // ① ok:true + semanticBlocked(语义路被隐私策略拦截,不是错误也不是没命中)。
  const blocked = mountCard(RecallCard, {
    payloads: {
      workspaces: WORKSPACES,
      recallPreview: recallResult({
        semanticBlocked: true,
        semanticBlockedReason: '隐私工作区只走内置推理',
        semanticAvailable: false,
        vectorRan: false,
        hits: [],
        lanes: { pool: 0, vector: 0 },
        preview: { chars: 0, lines: [] },
      }),
    },
  })
  try {
    await runExperiment(blocked)
    assert.ok(hasText(blocked, 'rcBlockedTitle'), '显示隐私拦截标题')
    assert.ok(hasText(blocked, '隐私工作区只走内置推理'), '如实显示拦截原因')
    assert.equal(hasText(blocked, 'rcEmptyTitle'), false, '隐私拦截不能显示成「没有命中」')
    assert.equal(hasText(blocked, 'rcUnavailable'), false, '隐私拦截不是「检索不可用」')
    assert.equal(alertsOf(blocked).length, 0, '隐私拦截不是错误横幅')
    assert.ok(hasText(blocked, 'rcReadOnly'), '只读提示仍在')
    assert.equal(blocked.nodes('data-recall-context').length, 1, '拦截时仍显示结果上下文')
    assert.ok(hasText(blocked, 'rcStaleHint') === false)
  } finally {
    blocked.restore()
  }

  // ② 请求被宿主以稳定错误码拒绝(semantic-blocked):同样按隐私拦截展示。
  const blockedError = mountCard(RecallCard, {
    payloads: {
      workspaces: WORKSPACES,
      recallPreview: { ok: false, code: 'semantic-blocked', error: '查询因隐私策略被拦截' },
    },
  })
  try {
    await runExperiment(blockedError)
    assert.ok(hasText(blockedError, 'rcBlockedTitle'), '错误码 semantic-blocked 走隐私拦截展示')
    assert.ok(hasText(blockedError, '查询因隐私策略被拦截'), '保留原因原文')
    assert.equal(hasText(blockedError, 'rcUnavailable'), false, '不混成检索不可用')
    assert.equal(alertsOf(blockedError).length, 0, '隐私拦截不是错误')
    assert.ok(hasText(blockedError, 'rcReadOnly'))
  } finally {
    blockedError.restore()
  }

  // ③ 无命中:正常空态,没有拦截/不可用横幅。
  const empty = mountCard(RecallCard, {
    payloads: {
      workspaces: WORKSPACES,
      recallPreview: recallResult({ hits: [], lanes: { pool: 3, vector: 0 }, preview: { chars: 0, lines: [] } }),
    },
  })
  try {
    await runExperiment(empty)
    assert.ok(hasText(empty, 'rcEmptyTitle'))
    assert.equal(hasText(empty, 'rcBlockedTitle'), false)
    assert.equal(hasText(empty, 'rcUnavailable'), false)
    assert.equal(alertsOf(empty).length, 0)
    assert.ok(hasText(empty, 'rcReadOnly'))
  } finally {
    empty.restore()
  }

  // ④ 检索不可用:错误横幅 role=alert,不是空态也不是拦截。
  const unavailable = mountCard(RecallCard, {
    payloads: { workspaces: WORKSPACES, recallPreview: { ok: false, error: '记忆检索暂时不可用' } },
  })
  try {
    await runExperiment(unavailable)
    assert.ok(hasText(unavailable, 'rcUnavailable'))
    assert.equal(hasText(unavailable, 'rcEmptyTitle'), false)
    assert.equal(hasText(unavailable, 'rcBlockedTitle'), false)
    assert.equal(alertsOf(unavailable).length, 1)
    assert.ok(hasText(unavailable, 'rcReadOnly'), '不可用时只读提示仍在')
  } finally {
    unavailable.restore()
  }
})

// ── 审计:fixtures 与测试 ─────────────────────────────────────────────────

const AUDIT_ROWS = {
  ok: true,
  rows: [
    { id: 'a1', ts: '2026-11-07T08:00:00.000Z', kind: 'staging-confirmed', detail: 'mem_1: 部署脚本放哪' },
    { id: 'a2', ts: '2026-11-07T07:58:00.000Z', kind: 'embed-degraded', detail: 'HTTP 500(向量路已降级)' },
    { id: 'a3', ts: '2026-11-07T07:50:00.000Z', kind: 'staging-confirmed', detail: 'mem_2: 明天下午开评审会' },
    { id: 'a4', ts: '2026-11-07T07:40:00.000Z', kind: 'forget-hard-redacted', detail: 'mem_3: 打码 2 条审计正文' },
  ],
}

test('审计:渲染行、动态收集类型下拉并统计条数', async () => {
  const mgr = mountCard(AuditCard, { payloads: { audit: AUDIT_ROWS } })
  try {
    await mgr.settle()
    assert.equal(callsOf(mgr, 'audit').length, 1, '挂载即拉取 audit')
    assert.equal(mgr.nodes('data-audit-row').length, 4, '4 条审计记录')
    assert.ok(hasText(mgr, 'staging-confirmed'))
    assert.ok(hasText(mgr, '部署脚本放哪'), 'detail 可读')
    assert.ok(hasText(mgr, 'HTTP 500(向量路已降级)'))

    // 类型下拉:全部 + 返回数据里出现的 3 个 kind(不写死枚举)
    const select = mgr.nodes('data-audit-kind')[0]
    assert.equal(select.props.value, 'all')
    const optionText = nodeText(select)
    assert.ok(optionText.includes('auFilterAll'))
    for (const kind of ['staging-confirmed', 'embed-degraded', 'forget-hard-redacted']) {
      assert.ok(optionText.includes(kind), `下拉里有 ${kind}`)
    }
    // 条数统计
    assert.ok(nodeText(mgr.nodes('data-audit-count')[0]).includes('auCount'))
  } finally {
    mgr.restore()
  }
})

test('审计:类型筛选 + 关键词搜索(kind/detail)+ 清除筛选', async () => {
  const mgr = mountCard(AuditCard, { payloads: { audit: AUDIT_ROWS } })
  try {
    await mgr.settle()

    // 类型筛选
    mgr.setValue('data-audit-kind', 'staging-confirmed')
    assert.deepEqual(
      mgr.nodes('data-audit-row').map((node) => node.props['data-kind']),
      ['staging-confirmed', 'staging-confirmed'],
    )

    // 搜索命中 detail(大小写不敏感)
    mgr.setValue('data-audit-kind', 'all')
    const search = searchInputOf(mgr)
    assert.ok(search !== undefined, '有搜索框')
    search.props.onChange({ target: { value: 'http' } })
    mgr.refresh()
    assert.deepEqual(
      mgr.nodes('data-audit-row').map((node) => node.props['data-kind']),
      ['embed-degraded'],
      '按 detail 子串过滤',
    )

    // 搜索命中 kind
    searchInputOf(mgr).props.onChange({ target: { value: 'redacted' } })
    mgr.refresh()
    assert.deepEqual(
      mgr.nodes('data-audit-row').map((node) => node.props['data-kind']),
      ['forget-hard-redacted'],
      '按 kind 子串过滤',
    )

    // 无匹配 → 空态 + 清除筛选
    searchInputOf(mgr).props.onChange({ target: { value: '不存在的关键词' } })
    mgr.refresh()
    assert.equal(mgr.nodes('data-audit-row').length, 0)
    assert.ok(hasText(mgr, 'auNoMatchTitle'), '筛选无结果给空态')
    mgr.click('audit-reset')
    mgr.refresh()
    assert.equal(mgr.nodes('data-audit-row').length, 4, '清除筛选恢复全部')
    assert.equal(searchInputOf(mgr).props.value, '')
  } finally {
    mgr.restore()
  }
})

test('审计:没有记录时渲染空态(工具栏仍可用)', async () => {
  const mgr = mountCard(AuditCard, { payloads: { audit: { ok: true, rows: [] } } })
  try {
    await mgr.settle()
    assert.equal(mgr.nodes('data-audit-row').length, 0)
    assert.ok(hasText(mgr, 'auEmptyTitle'), '空态标题')
    assert.ok(hasText(mgr, 'auEmptyHint'))
    assert.equal(mgr.nodes('data-audit-kind').length, 1, '空态仍保留下拉')
    assert.equal(mgr.nodes('data-action', 'audit-refresh').length, 1, '空态仍保留刷新')
  } finally {
    mgr.restore()
  }
})

test('审计:加载失败显示错误横幅,重试后恢复', async () => {
  const payloads = { audit: new Error('boom') }
  const mgr = mountCard(AuditCard, { payloads })
  try {
    await mgr.settle()
    assert.ok(hasText(mgr, 'boom'), '如实展示错误原因')
    assert.ok(hasText(mgr, 'commonError'), '错误横幅标题')
    assert.equal(alertsOf(mgr).length, 1)

    mgr.payloads.audit = AUDIT_ROWS
    mgr.click('audit-retry')
    await mgr.settle()
    assert.ok(!hasText(mgr, 'boom'), '重试成功后不再报错')
    assert.equal(mgr.nodes('data-audit-row').length, 4)
  } finally {
    mgr.restore()
  }
})

test('审计:refreshKey 自增(页头刷新)重新拉取审计', async () => {
  const mgr = mountCard(AuditCard, { payloads: { audit: AUDIT_ROWS } })
  try {
    await mgr.settle()
    assert.equal(callsOf(mgr, 'audit').length, 1)
    mgr.setProps({ refreshKey: 1 })
    await mgr.settle()
    assert.equal(callsOf(mgr, 'audit').length, 2, '页头刷新跟随重新拉取')
    assert.equal(mgr.nodes('data-audit-row').length, 4, '刷新后数据仍在')
  } finally {
    mgr.restore()
  }
})

const pad2 = (n) => String(n).padStart(2, '0')
/** 本地时区的某天(相对今天 offset 天)中午/指定时分的 ISO;分组断言不依赖 UTC 日历日。 */
function localIsoAt(dayOffset, hours = 12, minutes = 0, seconds = 0) {
  const now = new Date()
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, hours, minutes, seconds, 0)
  return at.toISOString()
}
function localDayKeyOf(iso) {
  const at = new Date(iso)
  return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`
}

test('审计:操作记录 / 运行日志两个子视图;运行日志首次切入才加载,可复制/刷新,失败保留旧内容', async () => {
  const LOG_PATH = 'A:/dsh/neural-mind.log'
  const LOG_LINES = ['memory: 启动完成', 'memory: embed-degraded HTTP 500']
  await withClipboard(async (writes) => {
    const mgr = mountCard(AuditCard, {
      props: { t: tWithVars },
      payloads: {
        audit: AUDIT_ROWS,
        log: { ok: true, available: true, path: LOG_PATH, limit: 200, lines: LOG_LINES },
      },
    })
    try {
      await mgr.settle()
      // 两个子视图页签属于同一个「审计」入口;默认在操作记录。
      assert.deepEqual(
        mgr.nodes('data-audit-view-tab').map((node) => node.props['data-audit-view-tab']),
        ['records', 'log'],
        '操作记录 + 运行日志两个子视图',
      )
      assert.equal(mgr.nodes('data-audit-view-panel')[0].props['data-audit-view-panel'], 'records', '默认显示操作记录')
      assert.ok(hasText(mgr, 'auTabRecords'))
      assert.ok(hasText(mgr, 'auTabLog'))
      assert.equal(mgr.nodes('data-audit-row').length, 4, '操作记录正常渲染')
      assert.equal(callsOf(mgr, 'log').length, 0, '没切到运行日志前绝不请求 log')

      // 首次切到运行日志:按需拉取一次。
      clickProp(mgr, 'data-audit-view-tab', 'log')
      await mgr.settle()
      assert.equal(mgr.nodes('data-audit-view-panel')[0].props['data-audit-view-panel'], 'log')
      assert.equal(callsOf(mgr, 'log').length, 1, '首次切入才加载运行日志')
      assert.equal(callsOf(mgr, 'log')[0].body.limit, 200, '传 limit 读取末尾日志')
      assert.ok(hasText(mgr, LOG_PATH), '显示日志文件路径')
      assert.ok(hasText(mgr, 'memory: 启动完成'), '显示日志内容')
      assert.ok(nodeText(mgr.nodes('data-log-lines')[0]).includes('embed-degraded HTTP 500'))
      const meta = nodeText(mgr.nodes('data-log-meta')[0])
      assert.ok(meta.includes('auLogTail') && meta.includes('2') && meta.includes('200'), '显示行数与单次上限')
      assert.ok(hasText(mgr, 'auLogHint'), '只读说明可见')
      assert.ok(hasText(mgr, 'auReadOnly') === false)
      // 日志子视图没有任何写入动作(只有复制/刷新按钮)。
      const logActions = collectByProp(mgr.tree, 'data-action').map((node) => node.props['data-action'])
      assert.deepEqual(logActions.sort(), ['log-copy-content', 'log-copy-path', 'log-refresh'])

      // 复制路径 / 复制内容。
      mgr.nodes('data-action', 'log-copy-path')[0].props.onClick()
      await mgr.settle()
      assert.deepEqual(writes, [LOG_PATH], '复制路径写入剪贴板')
      mgr.nodes('data-action', 'log-copy-content')[0].props.onClick()
      await mgr.settle()
      assert.equal(writes[1], LOG_LINES.join('\n'), '复制内容写入完整日志文本')
      assert.ok(hasText(mgr, 'commonCopied'), '复制成功有反馈')

      // 刷新:新内容替换旧内容。
      mgr.payloads.log = { ok: true, available: true, path: LOG_PATH, limit: 200, lines: ['memory: 刷新后的新日志'] }
      mgr.click('log-refresh')
      await mgr.settle()
      assert.equal(callsOf(mgr, 'log').length, 2, '刷新重新请求 log')
      assert.ok(hasText(mgr, '刷新后的新日志'))
      assert.equal(hasText(mgr, 'memory: 启动完成'), false, '刷新成功后替换旧行')

      // 切回操作记录再切回运行日志:不重复拉取(已缓存)。
      clickProp(mgr, 'data-audit-view-tab', 'records')
      await mgr.settle()
      assert.equal(mgr.nodes('data-audit-row').length, 4, '切回操作记录保留行与筛选状态')
      clickProp(mgr, 'data-audit-view-tab', 'log')
      await mgr.settle()
      assert.equal(callsOf(mgr, 'log').length, 2, '已访问过的日志子视图来回切换不重发')

      // 刷新失败:保留上次读取的内容并报错。
      mgr.payloads.log = new Error('log refresh boom')
      mgr.click('log-refresh')
      await mgr.settle()
      assert.equal(callsOf(mgr, 'log').length, 3)
      assert.ok(hasText(mgr, 'log refresh boom'), '如实显示错误原因')
      assert.ok(hasText(mgr, 'auLogStaleTitle'), '说明正在显示上次读取的内容')
      assert.ok(hasText(mgr, '刷新后的新日志'), '刷新失败保留旧日志行')
      assert.equal(alertsOf(mgr).length, 1, '错误横幅 role=alert')
      assert.equal(hasText(mgr, 'auLogEmpty'), false, '失败不伪装成空日志')

      // 页头刷新(refreshKey 自增)在日志子视图已访问后重取日志。
      mgr.payloads.log = { ok: true, available: true, path: LOG_PATH, limit: 200, lines: ['memory: 页头刷新后的日志'] }
      mgr.setProps({ refreshKey: 1 })
      await mgr.settle()
      assert.equal(callsOf(mgr, 'log').length, 4, 'refreshKey 触发日志重取')
      assert.ok(hasText(mgr, 'memory: 页头刷新后的日志'))
    } finally {
      mgr.restore()
    }
  })
})

test('审计 → 运行日志:加载中 / 空日志 / 首次失败重试 / 服务不可用提示', async () => {
  // ① 加载中:用挂起的响应钉在 loading 态。
  const gate = {}
  gate.promise = new Promise((resolve) => { gate.resolve = resolve })
  const loadingMgr = mountCard(AuditCard, {
    payloads: { audit: AUDIT_ROWS, log: () => gate.promise },
  })
  try {
    await loadingMgr.settle()
    clickProp(loadingMgr, 'data-audit-view-tab', 'log')
    await loadingMgr.settle(2)
    assert.ok(hasText(loadingMgr, 'auLogLoading'), '加载中显示提示')
    assert.equal(loadingMgr.nodes('data-log-state', 'loading').length, 1)
    gate.resolve({ ok: true, available: true, path: 'A:/dsh/neural-mind.log', limit: 200, lines: [] })
    await loadingMgr.settle()
    assert.ok(hasText(loadingMgr, 'auLogEmpty'), '空日志显示空态')
    assert.equal(loadingMgr.nodes('data-log-lines').length, 0)
    assert.ok(hasText(loadingMgr, 'auLogHint'), '空态仍有只读说明')
  } finally {
    loadingMgr.restore()
  }

  // ② 首次加载失败:错误 + 重试;重试成功后显示日志,不报成空态。
  const errorMgr = mountCard(AuditCard, {
    payloads: { audit: AUDIT_ROWS, log: new Error('log boom') },
  })
  try {
    await errorMgr.settle()
    clickProp(errorMgr, 'data-audit-view-tab', 'log')
    await errorMgr.settle()
    assert.ok(hasText(errorMgr, 'log boom'), '展示原始错误原因')
    assert.ok(hasText(errorMgr, 'auLogFailedTitle'), '首次失败标题')
    assert.equal(hasText(errorMgr, 'auLogEmpty'), false, '首次失败不能伪装成空日志')
    assert.equal(alertsOf(errorMgr).length, 1)
    assert.equal(errorMgr.nodes('data-action', 'log-retry').length, 1, '提供重试按钮')

    errorMgr.payloads.log = { ok: true, available: true, path: 'A:/dsh/neural-mind.log', limit: 200, lines: ['memory: 恢复后的日志'] }
    errorMgr.click('log-retry')
    await errorMgr.settle()
    assert.ok(!hasText(errorMgr, 'log boom'), '重试成功后不再报错')
    assert.ok(hasText(errorMgr, 'memory: 恢复后的日志'))
    assert.equal(callsOf(errorMgr, 'log').length, 2)
  } finally {
    errorMgr.restore()
  }

  // ③ 宿主回 log-unavailable:给双语说明而不是裸错误码。
  const unavailableMgr = mountCard(AuditCard, {
    payloads: { audit: AUDIT_ROWS, log: { ok: false, available: false, error: 'log-unavailable', path: '', lines: [] } },
  })
  try {
    await unavailableMgr.settle()
    clickProp(unavailableMgr, 'data-audit-view-tab', 'log')
    await unavailableMgr.settle()
    assert.ok(hasText(unavailableMgr, 'auLogUnavailable'), 'log-unavailable 映射成说明')
    assert.ok(hasText(unavailableMgr, 'auLogNoPath'), '路径未知时如实说明')
    assert.equal(hasText(unavailableMgr, 'log-unavailable'), false)
  } finally {
    unavailableMgr.restore()
  }
})

test('审计:按本地日期分组(今天/昨天/具体日期),常见 kind 给可读标签并保留原始码,未知 kind 原样展示', async () => {
  const todayIso = localIsoAt(0, 9, 5, 0)
  const yesterdayIso = localIsoAt(-1, 8, 0, 0)
  const olderIso = localIsoAt(-5, 10, 0, 0)
  const olderDay = localDayKeyOf(olderIso)
  const rows = {
    ok: true,
    rows: [
      { id: 't1', ts: todayIso, kind: 'staging-confirmed', detail: '今天的确认' },
      { id: 't2', ts: todayIso, kind: 'memory-archived', detail: '今天的归档' },
      { id: 'y1', ts: yesterdayIso, kind: 'soul-proposal-adopted', detail: '昨天的采纳' },
      { id: 'o1', ts: olderIso, kind: 'brand-new-kind', detail: '未知类型原样' },
      { id: 'o2', ts: olderIso, kind: 'embed-degraded', detail: '降级' },
    ],
  }
  const mgr = mountCard(AuditCard, { payloads: { audit: rows } })
  try {
    await mgr.settle()
    const days = mgr.nodes('data-audit-day')
    assert.equal(days.length, 3, '按本地日期分成 3 组')
    const dayTexts = days.map((node) => nodeText(node))
    assert.ok(dayTexts[0].includes('auDayToday'), '今天组用「今天」')
    assert.ok(dayTexts[1].includes('auDayYesterday'), '昨天组用「昨天」')
    assert.ok(dayTexts[2].includes(olderDay), '更早的组显示本地具体日期 YYYY-MM-DD')
    assert.ok(dayTexts[2].includes('auDayToday') === false && dayTexts[2].includes('auDayYesterday') === false)

    // 行归属正确:今天的行在今天的组里。
    const todayRows = collectByProp(days[0], 'data-audit-row')
    assert.deepEqual(todayRows.map((node) => node.props['data-kind']), ['staging-confirmed', 'memory-archived'])

    // 已知 kind:可读标签为主,原始码保留在次要位置(title + code)。
    const knownRow = todayRows[0]
    const knownLabel = collectByProp(knownRow, 'className').find((node) => String(node.props.className).includes('au-kind-label'))
    assert.ok(knownLabel !== undefined, '已知 kind 有可读标签')
    assert.ok(nodeText(knownLabel).includes('auKindStagingConfirmed'), '标签走词典 key')
    const rawCode = collectByProp(knownRow, 'className').find((node) => String(node.props.className).includes('au-kind-raw'))
    assert.ok(rawCode !== undefined, '原始 kind 保留在次要代码位')
    assert.equal(nodeText(rawCode), 'staging-confirmed')
    assert.equal(rawCode.props.title, 'staging-confirmed')
    assert.ok(collectByProp(knownRow, 'data-audit-copy').some((node) => node.props['data-audit-copy'] === 'staging-confirmed'),
      '原始码可复制')

    // 未知 kind:原样展示,不翻译、不额外重复 raw。
    const unknownDayRows = collectByProp(days[2], 'data-audit-row')
    const unknownRow = unknownDayRows.find((node) => node.props['data-kind'] === 'brand-new-kind')
    assert.ok(unknownRow !== undefined)
    assert.ok(nodeText(unknownRow).includes('brand-new-kind'), '未知 kind 原样显示')
    assert.equal(
      collectByProp(unknownRow, 'className').some((node) => String(node.props.className).includes('au-kind-raw')),
      false,
      '未知 kind 不做二次重复',
    )
    // embed-degraded 同样是已知 kind。
    const degradedRow = unknownDayRows.find((node) => node.props['data-kind'] === 'embed-degraded')
    assert.ok(nodeText(degradedRow).includes('auKindEmbedDegraded'))

    // 类型下拉选项:可读标签 + 原始 kind;未知 kind 原样。
    const optionText = nodeText(mgr.nodes('data-audit-kind')[0])
    assert.ok(optionText.includes('auKindStagingConfirmed') && optionText.includes('staging-confirmed'))
    assert.ok(optionText.includes('auKindSoulAdopted') && optionText.includes('soul-proposal-adopted'))
    assert.ok(optionText.includes('brand-new-kind'))

    // 原始码复制按钮真的写剪贴板并给反馈。
    await withClipboard(async (writes) => {
      const copyButton = mgr.nodes('data-audit-copy', 'soul-proposal-adopted')[0]
      assert.ok(copyButton !== undefined)
      copyButton.props.onClick()
      await mgr.settle()
      assert.deepEqual(writes, ['soul-proposal-adopted'])
      assert.ok(hasText(mgr, 'commonCopied'))
    })
  } finally {
    mgr.restore()
  }
})

test('审计:范围说明如实标注最近读取上限(非全量),筛选显示数同步;刷新失败保留旧行', async () => {
  let scopeVars = null
  const t = (key, vars) => {
    if (key === 'auScope') scopeVars = vars
    return key
  }
  const mgr = mountCard(AuditCard, { props: { t }, payloads: { audit: AUDIT_ROWS } })
  try {
    await mgr.settle()
    assert.equal(mgr.nodes('data-audit-scope').length, 1, '操作记录有范围说明')
    assert.ok(hasText(mgr, 'auScope'))
    assert.deepEqual(scopeVars, { loaded: 4, shown: 4, limit: 200 }, '范围说明:已读/显示/单次上限 200')
    assert.equal(mgr.router.calls.find((call) => call.action === 'audit').body.limit, 200, '保留 audit {limit:200} 读取上限')
    assert.ok(nodeText(mgr.nodes('data-audit-count')[0]).includes('auCount'), '保留显示数/已读取数计数')

    // 筛选后显示数同步变化,已读取/上限不变。
    mgr.setValue('data-audit-kind', 'staging-confirmed')
    assert.equal(mgr.nodes('data-audit-row').length, 2)
    assert.deepEqual(scopeVars, { loaded: 4, shown: 2, limit: 200 }, '筛选后仅 shown 变化')

    // 刷新失败:保留旧行并报错。
    mgr.payloads.audit = new Error('audit refresh boom')
    mgr.click('audit-refresh')
    await mgr.settle()
    assert.equal(mgr.nodes('data-audit-row').length, 2, '刷新失败保留旧行(含当前筛选)')
    assert.ok(hasText(mgr, 'audit refresh boom'), '如实显示刷新失败原因')
    assert.ok(hasText(mgr, 'commonError'))
    assert.equal(alertsOf(mgr).length, 1)
  } finally {
    mgr.restore()
  }
})

// ── 词典 ─────────────────────────────────────────────────────────────────

test('词典:召回/审计源码里的 t("key") 中英文都有,片段内 key 集合一致', () => {
  // 只合并 base + 本面板片段:自己的测试不依赖其它面板的词典文件(并行开发时互不拖累)。
  const dictZh = { ...baseZh, ...rcZh }
  const dictEn = { ...baseEn, ...rcEn }
  const used = new Set()
  // recall-views.js 是召回展示层(指标/徽章/泳道/片段预览)真正的出处:漏扫它的话,
  // 那里写错字面 key 这条用例全绿(只有全目录扫描的 client-locale.test.mjs 会红)。
  for (const rel of ['../lib/client/recall-card.js', '../lib/client/recall-views.js', '../lib/client/audit-card.js']) {
    const source = readFileSync(new URL(rel, import.meta.url), 'utf8')
    // 先剥掉注释,避免注释里的示例被误扫(与 test/client-locale.test.mjs 同口径)
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
    for (const match of code.matchAll(/\b(?:t|tt)\(\s*["']([A-Za-z][A-Za-z0-9_]*)["']/g)) used.add(match[1])
  }
  assert.ok(used.size > 30, `扫到的 key 数量看起来不对: ${used.size}`)
  assert.deepEqual([...used].filter((key) => !(key in dictZh)), [], 'zh 缺 key')
  assert.deepEqual([...used].filter((key) => !(key in dictEn)), [], 'en 缺 key')

  // 片段自身中英文 key 集合必须一致(漏写一种语言时当场红)
  assert.deepEqual([...Object.keys(rcZh)].filter((key) => !(key in rcEn)), [])
  assert.deepEqual([...Object.keys(rcEn)].filter((key) => !(key in rcZh)), [])
  // 不允许无声覆盖共享 base 词(同名 key 会让一种语言"看起来有、其实是旧文案")
  assert.deepEqual(Object.keys(rcZh).filter((key) => key in baseZh), [], '与 base 重复的 key')
  // 控制台重构后:召回(上下文/过期提示/诊断/预算/隐私拦截)与审计(双视图/日期分组/
  // 常见 kind 标签/运行日志)的文案都收在本片段;每语言 138 条(含本地重排降级标签;已删旧冷启动收紧 2 条)。
  // 按**实际条数**锁:新增文案要同时改这个数,删文案不会被"不少于 N 条"悄悄放过。
  assert.equal(Object.keys(rcZh).length, 138, '召回/审计词条数量(zh)')
  assert.equal(Object.keys(rcEn).length, 138, '召回/审计词条数量(en)')
  // 单路口径与本次新增的关键文案必须在两种语言里都到位(删旧档时最容易漏掉一种)
  for (const key of [
    'rcGateInject', 'rcRuleInject', 'rcGateInjectHint',
    'rcContextTitle', 'rcStaleHint', 'rcDiagModel', 'rcBudgetTurn', 'rcBudgetSession', 'rcBlockedTitle',
    'auTabRecords', 'auTabLog', 'auDayToday', 'auDayYesterday', 'auScope',
    'auKindStagingConfirmed', 'auKindMemoryArchived', 'auLogTitle', 'auLogEmpty',
    'auKindRerankDegraded',
  ]) {
    assert.ok(key in rcZh, `zh 缺 ${key}`)
    assert.ok(key in rcEn, `en 缺 ${key}`)
  }
})
