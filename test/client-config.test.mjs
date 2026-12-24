/**
 * 配置面板(v1.15,SPEC §7.4)测试。
 *
 * 测试姿势与共享基建一致(见 test/helpers-client.mjs):
 *  - 迷你 hooks 运行时 `createHarness()` + 手动 `initRuntime`,**只加载 config-card.js**,
 *    不经过页面外壳(配置卡与其它面板没有耦合,单文件测试更稳);
 *  - `t` 默认返回 key 本身,断言只看 key;只有需要验证插值 / 中文匹配时才注入自定义 `t`;
 *  - 写入一律断言 `[{ op:"set"|"unset", path, value? }]` 的**精确序列**;
 *  - fetch 用 `makeFetchRouter` 按 action 路由,`calls` 记录调用序列。
 *
 * 覆盖:43 字段闭合 / 分组折叠 / 全部展开收起 / 搜索(键名·标签·说明·中文)/
 * 诊断卡(正常·异常·跳转)/ 数字校验 / 已覆盖+重置 / 四类控件写入 ops /
 * 工作区勾选·搜索·全选·手动 / 空列表·接口失败 / 只读态 / 不可用态 / 写入失败 /
 * 密钥管理 + 连接测试 / 模型路由下拉(选中·清单外·写回路径·拉取失败退化·部分失败提示·
 * 共享请求·只读回退·隐私披露文案)。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHarness, collectText, collectByProp, makeFetchRouter } from './helpers-client.mjs'
import { initRuntime } from '../lib/client/runtime.js'
import { ConfigCard, GROUPS, diagnoseConfig, focusFieldIn } from '../lib/client/config-card.js'
import { labelKeyOf, descKeyOf } from '../lib/client/config-fields.js'
import { kernelErrorKeyOf } from '../lib/client/model-panel.js'
import { zh as zhConfig, en as enConfig } from '../lib/client/i18n/config.js'

/** 记忆页 43 个可编辑配置键清单(原 45 项 − 身份卡字数上限 − 已退役的攒批轮数,顺序不敏感)。 */
const SPEC_KEYS = [
  'privateWorkspaces',
  'disabledWorkspaces',
  'sensitiveNoCross',
  'sensitiveKeywords',
  'semanticSearch.enabled',
  'semanticSearch.baseUrl',
  'semanticSearch.modelId',
  'semanticSearch.apiKeyEnv',
  'semanticSearch.apiKeyOptional',
  'semanticSearch.timeoutMs',
  'semanticSearch.autoStartCommand',
  'semanticSearch.autoStartWaitMs',
  'semanticSearch.autoStartWarmup',
  // P1:内置推理与模型下载(记忆页「本地模型」组)
  'semanticSearch.localModelPath',
  'semanticSearch.localModelId',
  'semanticSearch.contextSize',
  'semanticSearch.localGpu',
  'semanticSearch.modelDir',
  'semanticSearch.modelMirror',
  // 本地重排:可选排序层开关与模型路径(由模型面板「使用这个模型」写入)
  'rerank.enabled',
  'rerank.modelPath',
  'extractEnabled',
  'extractIdleMinutes',
  'toolOutputStorage',
  'toolOutputOverrides',
  'failedToolOutputChars',
  // 模型路由:提炼 / 主题概览各自跟随哪个 DSH 已配置模型(空串 = 跟随默认)
  'llm.extract',
  'llm.overview',
  'autoRecall',
  'soulEnabled',
  'profileEnabled',
  'identityEnabled',
  'rulesEnabled',
  'injectMaxItems',
  'injectMaxChars',
  'sessionInjectMaxChars',
  'excerptChars',
  'curation.ruleBudgetChars',
  'profileFile',
  'profilePollSeconds',
  // §17 身份卡:全局一份文件 + 外部手改探测间隔(字数上限已取消,不再在配置面)
  'identityFile',
  'identityPollSeconds',
  // §17 子代理可见性:三选一枚举(rules-only / same-mind / all)
  'subagentStaticSections',
]

/** 每个用例都需要的假响应:密钥状态(向量组默认展开,挂载即拉)。模型路由组也默认展开,
 *  但它的 `llmModels` 由用例按需给(不给时退化成手填区,足够绝大多数用例)。 */
const DEFAULT_PAYLOADS = {
  embedKeyStatus: { ok: true, name: 'TEST_KEY', configured: false, writable: true, optional: false, credentials: true },
}

const clone = (value) => (value === undefined ? value : structuredClone(value))

// ── 假 form controller(带嵌套路径的 set/unset,可重放真实快照)────────────────

function setPath(root, path, value) {
  if (path.length === 1) {
    root[path[0]] = value
    return
  }
  if (root[path[0]] === null || typeof root[path[0]] !== 'object') root[path[0]] = {}
  setPath(root[path[0]], path.slice(1), value)
}

function unsetPath(root, path) {
  if (path.length === 1) {
    delete root[path[0]]
    return
  }
  const child = root[path[0]]
  if (child === null || typeof child !== 'object') return
  unsetPath(child, path.slice(1))
}

function applyOp(state, op) {
  const target = op.op === 'set' ? op.value : undefined
  if (op.op === 'set') {
    setPath(state.value, op.path, clone(target))
    setPath(state.user, op.path, clone(target))
  } else {
    unsetPath(state.value, op.path)
    unsetPath(state.user, op.path)
  }
}

/**
 * 配置表单夹具:mutate 立即改写快照(便于断言「勾选态立刻反映当前值」)。
 * @param options - `{ value, user, status, writable, reject, throwError }`
 */
function makeForm(options = {}) {
  const state = {
    status: options.status ?? 'ready',
    writable: options.writable !== false,
    value: clone(options.value ?? {}),
    user: clone(options.user ?? {}),
    revision: 1,
  }
  const mutations = []
  // 真订阅:组件通过 useSyncExternalStore 接上来;notify 之后无需测试手动 rerender。
  const listeners = new Set()
  const notify = () => { for (const listener of [...listeners]) listener() }
  const form = {
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    getSnapshot: () => state,
    mutate: (ops) => {
      if (state.writable === false) return Promise.resolve(false)
      if (options.reject === true) return Promise.resolve(false)
      if (options.throwError !== undefined) return Promise.reject(options.throwError)
      mutations.push(clone(ops))
      for (const op of ops) applyOp(state, op)
      state.revision += 1
      notify()
      return Promise.resolve(true)
    },
    /** 模拟宿主/另一个入口推来一份新快照(不经过本组件的写入路径)。 */
    push: (next) => {
      Object.assign(state, clone(next))
      state.revision += 1
      notify()
    },
    notify,
  }
  return { form, mutations, state, listeners, notify }
}

// ── 挂载与查找小工具 ───────────────────────────────────────────────────────

async function renderCard(options = {}) {
  const harness = createHarness()
  initRuntime(harness.react)
  const fixture = makeForm(options)
  const router = makeFetchRouter({ ...DEFAULT_PAYLOADS, ...(options.payloads ?? {}) })
  const previousFetch = globalThis.fetch
  globalThis.fetch = router.fetch
  const t = options.t ?? ((key) => key)
  // 注意:必须让 ConfigCard 作为**元素**被渲染器展开,而不是在 mount 回调里直接调用它——
  // 直接调用会在渲染器上下文之外执行 hooks,而 hooks 槽位是按「路径 + 组件名」分组的,
  // 状态下一次重渲染就会落到别的组件的槽位里(表现为点击后状态丢失)。
  harness.mount(() => harness.react.createElement(ConfigCard, {
    t,
    form: options.noForm === true ? undefined : fixture.form,
    overview: options.overview,
    refreshKey: options.refreshKey ?? 0,
    store: options.store,
  }))
  await harness.settle(4)
  const ctx = {
    harness,
    router,
    form: fixture.form,
    mutations: fixture.mutations,
    state: fixture.state,
    listeners: fixture.listeners,
    push: fixture.form.push,
    t,
    tree: () => harness.rerender(),
    async settle() {
      await harness.tick()
      await harness.settle(4)
      return harness.rerender()
    },
    restore() { globalThis.fetch = previousFetch },
  }
  return ctx
}

function nodeBy(tree, prop, value) {
  const found = collectByProp(tree, prop).find((node) => node.props[prop] === value)
  assert.ok(found !== undefined, `找不到 ${prop}=${value} 的节点`)
  return found
}

function fieldRows(tree) {
  return collectByProp(tree, 'data-field')
}

function fieldRow(tree, key) {
  const found = fieldRows(tree).find((node) => node.props['data-field'] === key)
  assert.ok(found !== undefined, `找不到字段 ${key} 的字段行`)
  return found
}

/** 字段行里的 DraftInput 渲染结果(输入框 / 文本域;props 上带 onBlur)。 */
function draftOf(row) {
  const found = collectByProp(row, 'onBlur')
  assert.ok(found.length > 0, '字段行里应有 DraftInput')
  return found[0]
}

function inputByPlaceholder(tree, placeholder) {
  return collectByProp(tree, 'placeholder').find((node) => node.props.placeholder === placeholder)
}

async function clickNode(ctx, node) {
  assert.equal(typeof node.props.onClick, 'function', '节点应可点击')
  node.props.onClick()
  return ctx.settle()
}

/** 展开一个分组(已展开则不点,避免点成收起)。 */
async function openGroup(ctx, id) {
  let tree = ctx.tree()
  const wrap = nodeBy(tree, 'data-group-wrap', id)
  if (wrap.props['data-group-open'] === 'true') return tree
  return clickNode(ctx, nodeBy(tree, 'data-group', id))
}

/** 把某个 DraftInput 字段改成新文本并提交(失焦语义)。 */
async function commitField(ctx, key, text) {
  let tree = ctx.tree()
  draftOf(fieldRow(tree, key)).props.onChange({ target: { value: text } })
  await ctx.harness.tick()
  tree = ctx.tree()
  draftOf(fieldRow(tree, key)).props.onBlur()
  return ctx.settle()
}

// ── ① 契约:43 个键 / 导出形状 / 动态词典齐全 ──────────────────────────────

test('配置键闭合:GROUPS 恰好覆盖约定的 43 个键(身份卡字数上限与攒批轮数已退场),ConfigCard / GROUPS 照旧导出', () => {
  assert.equal(typeof ConfigCard, 'function', 'ConfigCard 必须继续导出')
  assert.ok(Array.isArray(GROUPS), 'GROUPS 必须继续导出')
  assert.deepEqual(GROUPS.map((group) => group.id),
    ['embedding', 'models', 'llm', 'write', 'inject', 'resident', 'curation', 'privacy', 'profile', 'identity'],
    '按任务排序:模型与检索 → 记忆行为(写入/注入/常驻层/整理)→ 隐私与工作区 → 文件位置(画像/身份卡)')
  assert.deepEqual(GROUPS.map((group) => group.section),
    ['models', 'models', 'models', 'memory', 'memory', 'memory', 'memory', 'privacy', 'files', 'files'],
    '每个分组归属一个任务分区')
  assert.deepEqual(GROUPS.map((group) => group.sectionTitle),
    ['cfgSectionModels', 'cfgSectionModels', 'cfgSectionModels', 'cfgSectionMemory', 'cfgSectionMemory', 'cfgSectionMemory', 'cfgSectionMemory', 'cfgSectionPrivacy', 'cfgSectionFiles', 'cfgSectionFiles'],
    '每个分组带分区标题 key')
  for (const key of ['cfgSectionModels', 'cfgSectionMemory', 'cfgSectionPrivacy', 'cfgSectionFiles']) {
    assert.equal(typeof zhConfig[key], 'string', `zh 缺分区标题 ${key}`)
    assert.equal(typeof enConfig[key], 'string', `en 缺分区标题 ${key}`)
  }

  const fields = GROUPS.flatMap((group) => group.fields)
  assert.equal(fields.length, 43, '字段总数必须恰好 43(原 45 项 − 已取消的 identityMaxChars − 已移除的 extractBatchTurns)')
  assert.deepEqual(fields.map((field) => field.key).sort(), [...SPEC_KEYS].sort(), '键名与 SPEC §8 完全一致')
  assert.deepEqual(GROUPS.map((group) => group.fields.length), [9, 8, 2, 5, 6, 4, 1, 4, 2, 2], '各组字段数(随新顺序)')
  for (const group of GROUPS) {
    const expected = SPEC_KEYS.filter((key) => {
      if (group.id === 'embedding') return key.startsWith('semanticSearch.') && ![
        'semanticSearch.localModelPath', 'semanticSearch.localModelId', 'semanticSearch.contextSize',
        'semanticSearch.localGpu', 'semanticSearch.modelDir', 'semanticSearch.modelMirror',
      ].includes(key)
      if (group.id === 'models') return [
        'semanticSearch.localModelPath', 'semanticSearch.localModelId', 'semanticSearch.contextSize',
        'semanticSearch.localGpu', 'semanticSearch.modelDir', 'semanticSearch.modelMirror',
        'rerank.enabled', 'rerank.modelPath',
      ].includes(key)
      if (group.id === 'llm') return key === 'llm.extract' || key === 'llm.overview'
      if (group.id === 'write') return ['extractEnabled', 'extractIdleMinutes', 'toolOutputStorage', 'toolOutputOverrides', 'failedToolOutputChars'].includes(key)
      if (group.id === 'inject') return ['autoRecall', 'injectMaxItems', 'injectMaxChars', 'sessionInjectMaxChars', 'excerptChars', 'subagentStaticSections'].includes(key)
      if (group.id === 'resident') return ['soulEnabled', 'profileEnabled', 'identityEnabled', 'rulesEnabled'].includes(key)
      if (group.id === 'curation') return key === 'curation.ruleBudgetChars'
      if (group.id === 'privacy') return ['privateWorkspaces', 'disabledWorkspaces', 'sensitiveNoCross', 'sensitiveKeywords'].includes(key)
      if (group.id === 'profile') return key === 'profileFile' || key === 'profilePollSeconds'
      if (group.id === 'identity') return key.startsWith('identity') && key !== 'identityEnabled'
      return false
    }).sort()
    assert.deepEqual(group.fields.map((field) => field.key).sort(), expected, `${group.id} 组的字段仍齐全`)
  }

  // kinds must stay within the mapper check-seams ⑨ understands
  const KINDS = new Set(['toggle', 'text', 'number', 'lines', 'workspaces', 'dict', 'select', 'llmRoute'])
  for (const field of fields) {
    assert.ok(KINDS.has(field.kind), `${field.key} 的 kind=${field.kind} 不在允许集合里`)
  }
  assert.deepEqual(
    GROUPS.find((group) => group.id === 'write').fields.find((field) => field.key === 'toolOutputStorage').options,
    ['summary', 'head'],
    'select 候选必须与宿主 union 取值一致(否则选中即被校验拒绝)',
  )
  // §17 子代理静态层:三选一枚举,候选值必须与宿主 union 逐字一致;显示文案走 optionLabels。
  const subagent = GROUPS.find((group) => group.id === 'inject').fields
    .find((field) => field.key === 'subagentStaticSections')
  assert.ok(subagent !== undefined, '注入与召回组必须有子代理静态层')
  assert.equal(subagent.kind, 'select', 'union 字段必须用下拉,不能落成文本框')
  assert.deepEqual(subagent.options, ['rules-only', 'same-mind', 'all'], 'select 候选必须与宿主 union 取值一致')
  assert.deepEqual(Object.keys(subagent.optionLabels ?? {}).sort(), ['all', 'rules-only', 'same-mind'], '每个候选都要有显示文案')
  for (const key of Object.values(subagent.optionLabels ?? {})) {
    assert.equal(typeof zhConfig[key], 'string', `zh 缺选项文案 ${key}`)
    assert.equal(typeof enConfig[key], 'string', `en 缺选项文案 ${key}`)
  }

  // 身份卡两项自成一組(不与画像组混放:画像 = 用户那一侧,身份卡 = agent 这一侧)。
  const identityGroup = GROUPS.find((group) => group.id === 'identity')
  assert.ok(identityGroup !== undefined, '身份卡配置要有独立分组')
  assert.deepEqual(identityGroup.fields.map((field) => field.key),
    ['identityFile', 'identityPollSeconds'], '身份卡组两个键(字数上限已取消)')
  assert.equal(identityGroup.defaultOpen, false, '只填一次的旋钮,默认收起')
  // 四层常驻内容各有独立开关,默认全开;配置页默认展开便于找到并关闭。
  const residentGroup = GROUPS.find((group) => group.id === 'resident')
  assert.ok(residentGroup !== undefined, '常驻人格与规矩要有独立分组')
  assert.deepEqual(residentGroup.fields.map((field) => field.key),
    ['soulEnabled', 'profileEnabled', 'identityEnabled', 'rulesEnabled'], '人格 / 用户说明 / 身份卡 / 行为律法各一个开关')
  assert.equal(residentGroup.defaultOpen, true, '常驻开关默认展开,不藏起来')
  assert.match(zhConfig.f_autoRecall, /自动召回记忆（不含人格\/律法\/用户说明\/身份卡）/, '开关名明确只控制动态记忆')
  assert.match(zhConfig.f_autoRecall_desc, /人格、身份卡、用户说明、行为律法/, '说明写清哪些常驻层不受影响')
  assert.match(enConfig.f_autoRecall, /Automatic memory recall/, '英文标签同步改名')
  assert.match(enConfig.f_autoRecall_desc, /not affected/, '英文说明同步撇清常驻层')
  // 模型路由两项的末段(extract / overview)会拼出与既有 f_extractEnabled 无关的 key,
  // 所以它们靠 def.label / def.desc 显式指到 llm 专属文案;这里锁住覆盖真的生效。
  const llmFields = GROUPS.find((group) => group.id === 'llm').fields
  assert.deepEqual(llmFields.map((field) => labelKeyOf(field)), ['f_llmExtract', 'f_llmOverview'])
  assert.deepEqual(llmFields.map((field) => descKeyOf(field)), ['f_llmExtract_desc', 'f_llmOverview_desc'])
  assert.deepEqual(llmFields.map((field) => field.follow), ['cfgLlmFollowExtract', 'cfgLlmFollowOverview'])

  // 动态拼的 key(标签 / 说明 / 分组标题)由面板自己保证:这里逐项对账中英词典。
  // 注意用 labelKeyOf / descKeyOf 而不是自己拼:覆盖型字段(模型路由)拼不出正确 key。
  for (const field of fields) {
    const labelKey = labelKeyOf(field)
    const descKey = descKeyOf(field)
    for (const dict of [zhConfig, enConfig]) {
      assert.equal(typeof dict[labelKey], 'string', `词典缺标签 ${labelKey}`)
      assert.equal(typeof dict[descKey], 'string', `词典缺说明 ${descKey}`)
    }
  }
  for (const group of GROUPS) {
    assert.equal(typeof zhConfig[group.title], 'string', `zh 缺分组标题 ${group.title}`)
    assert.equal(typeof enConfig[group.title], 'string', `en 缺分组标题 ${group.title}`)
  }
  // 「跟随默认」与清单外的当前值也要有话说,否则界面上只剩一个 key。
  for (const key of ['cfgLlmFollowExtract', 'cfgLlmFollowOverview', 'cfgLlmLoading', 'cfgLlmListFailed', 'cfgLlmStale']) {
    for (const dict of [zhConfig, enConfig]) {
      assert.equal(typeof dict[key], 'string', `词典缺 ${key}`)
    }
  }
})

// ── ② 折叠 / 全部展开收起 ─────────────────────────────────────────────────

test('分组折叠:默认展开「向量检索 / 提炼与概览模型 / 写入与提炼 / 常驻人格与规矩」,点标题展开或收起', async () => {
  const ctx = await renderCard()
  try {
    let tree = ctx.tree()
    // 默认展开:向量组 5 个非高级字段 + 模型路由 2 个 + 写入组 5 个 + 常驻层 4 个 = 16 行
    assert.equal(fieldRows(tree).length, 16, '默认只渲染默认展开组的字段')
    assert.equal(nodeBy(tree, 'data-group', 'embedding').props['aria-expanded'], true)
    assert.equal(nodeBy(tree, 'data-group', 'write').props['aria-expanded'], true)
    // F8:模型路由组默认展开——选错模型会直接让提炼/概览失败,不该藏在折叠里。
    assert.equal(nodeBy(tree, 'data-group', 'llm').props['aria-expanded'], true)
    assert.equal(nodeBy(tree, 'data-group-wrap', 'llm').props['data-group-open'], 'true')
    assert.equal(nodeBy(tree, 'data-group', 'privacy').props['aria-expanded'], false)
    assert.equal(nodeBy(tree, 'data-group', 'inject').props['aria-expanded'], false)
    assert.equal(nodeBy(tree, 'data-group', 'profile').props['aria-expanded'], false)
    assert.equal(nodeBy(tree, 'data-group-wrap', 'privacy').props['data-group-open'], 'false')
    assert.equal(nodeBy(tree, 'data-group-wrap', 'resident').props['data-group-open'], 'true')

    tree = await clickNode(ctx, nodeBy(tree, 'data-group', 'privacy'))
    assert.equal(nodeBy(tree, 'data-group', 'privacy').props['aria-expanded'], true, '点标题展开')
    assert.equal(fieldRows(tree).length, 20, '展开隐私组后 16 + 4 行')
    for (const key of ['privateWorkspaces', 'disabledWorkspaces', 'sensitiveNoCross', 'sensitiveKeywords']) {
      assert.ok(fieldRow(tree, key) !== undefined, `展开后出现 ${key}`)
    }

    tree = await clickNode(ctx, nodeBy(tree, 'data-group', 'privacy'))
    assert.equal(fieldRows(tree).some((node) => node.props['data-field'] === 'privateWorkspaces'), false, '再点收起')
    assert.equal(fieldRows(tree).length, 16, '收起后回到 16 行')
  } finally {
    ctx.restore()
  }
})

test('配置卡:订阅 form 快照——宿主推来新值后不手动 rerender 也更新(订阅被顶掉就红)', async () => {
  const ctx = await renderCard({ value: { semanticSearch: { enabled: true, baseUrl: 'http://old/v1' } } })
  try {
    const input = () => collectByProp(fieldRow(ctx.harness.tree, 'semanticSearch.baseUrl'), 'className')
      .find((node) => node.props.className === 'mem-input')
    assert.equal(input().props.value, 'http://old/v1', '初始值来自快照')
    assert.ok(ctx.harness.subscriptionCount() >= 1, '组件应订阅 form.subscribe')

    // 宿主侧推送新快照(不经过本组件的 mutate):只靠订阅回调自动重渲染,
    // 测试不调用 settle()/rerender() —— 订阅被换成空函数时这里会停在旧值。
    ctx.push({ value: { semanticSearch: { enabled: true, baseUrl: 'http://new/v1' } } })
    assert.equal(input().props.value, 'http://new/v1', '订阅回调触发重渲染后拿到新值')
  } finally {
    ctx.restore()
  }
})

test('全部展开 / 全部收起:一次渲染 43 个字段行(含高级选项),收起后清空', async () => {
  const ctx = await renderCard()
  try {
    let tree = await clickNode(ctx, nodeBy(ctx.tree(), 'data-action', 'expand'))
    const keys = fieldRows(tree).map((node) => node.props['data-field'])
    assert.equal(keys.length, 43, '全部展开后 43 个字段行都在')
    assert.deepEqual([...keys].sort(), [...SPEC_KEYS].sort(), '展开的字段集合 = SPEC 清单')
    for (const group of GROUPS) {
      assert.equal(nodeBy(tree, 'data-group-wrap', group.id).props['data-group-open'], 'true', `${group.id} 已展开`)
    }
    // 向量组的高级选项随「全部展开」一起打开
    assert.ok(fieldRow(tree, 'semanticSearch.timeoutMs') !== undefined, '高级字段 timeoutMs 可见')

    tree = await clickNode(ctx, nodeBy(tree, 'data-action', 'collapse'))
    assert.equal(fieldRows(tree).length, 0, '全部收起后不渲染任何字段行')
    assert.equal(nodeBy(tree, 'data-group-wrap', 'embedding').props['data-group-open'], 'false')
  } finally {
    ctx.restore()
  }
})

test('向量高级选项:默认收起,单独展开后才出现 4 个高级字段', async () => {
  const ctx = await renderCard()
  try {
    let tree = ctx.tree()
    assert.ok(!fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.timeoutMs'), '高级字段默认不可见')
    assert.ok(nodeBy(tree, 'data-advanced', 'embedding') !== undefined, '有高级选项开关')

    tree = await clickNode(ctx, nodeBy(tree, 'data-advanced', 'embedding'))
    for (const key of ['semanticSearch.timeoutMs', 'semanticSearch.autoStartCommand', 'semanticSearch.autoStartWaitMs', 'semanticSearch.autoStartWarmup']) {
      assert.ok(fieldRows(tree).some((node) => node.props['data-field'] === key), `展开高级后出现 ${key}`)
    }
    assert.equal(fieldRows(tree).length, 20, '默认 16 + 高级 4')
  } finally {
    ctx.restore()
  }
})

test('配置:页面按任务分区顺序渲染分组标题(模型与检索 → 记忆行为 → 隐私与工作区 → 文件位置)', async () => {
  const ctx = await renderCard()
  try {
    const tree = ctx.tree()
    assert.deepEqual(
      collectByProp(tree, 'data-group').filter((node) => typeof node.props['data-group'] === 'string').map((node) => node.props['data-group']),
      ['embedding', 'models', 'llm', 'write', 'inject', 'resident', 'curation', 'privacy', 'profile', 'identity'],
      '十个分组按任务顺序渲染',
    )
    assert.deepEqual(
      collectByProp(tree, 'data-cfg-section').map((node) => [node.props['data-cfg-section'], collectText(node).join('')]),
      [
        ['models', 'cfgSectionModels'],
        ['memory', 'cfgSectionMemory'],
        ['privacy', 'cfgSectionPrivacy'],
        ['files', 'cfgSectionFiles'],
      ],
      '四个任务分区标题按顺序各出现一次且走词典',
    )
    // 模型与检索分区内:向量检索仍在最前,提炼与概览模型紧随本地模型分组之后。
    const ids = collectByProp(tree, 'data-group').map((node) => node.props['data-group']).filter((id) => typeof id === 'string')
    assert.ok(ids.indexOf('embedding') < ids.indexOf('models') && ids.indexOf('models') < ids.indexOf('llm'))
    assert.ok(ids.indexOf('llm') < ids.indexOf('write') && ids.indexOf('write') < ids.indexOf('inject') && ids.indexOf('inject') < ids.indexOf('resident') && ids.indexOf('resident') < ids.indexOf('curation'))
    assert.ok(ids.indexOf('curation') < ids.indexOf('privacy') && ids.indexOf('privacy') < ids.indexOf('profile') && ids.indexOf('profile') < ids.indexOf('identity'))
  } finally {
    ctx.restore()
  }
})

test('配置:高级选项按组独立展开;搜索命中强制展开对应组与高级项,清空搜索恢复原折叠决定', async () => {
  const ctx = await renderCard()
  try {
    let tree = ctx.tree()
    assert.equal(nodeBy(tree, 'data-advanced', 'embedding').props['aria-expanded'], false)
    // 打开 models 组(默认收起)但不点它的高级选项:高级字段不可见。
    tree = await openGroup(ctx, 'models')
    assert.ok(!fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.modelDir'))

    // 只展开 models 的高级选项:embedding 的高级选项不受影响。
    tree = await clickNode(ctx, nodeBy(tree, 'data-advanced', 'models'))
    assert.equal(nodeBy(tree, 'data-advanced', 'models').props['aria-expanded'], true)
    for (const key of ['semanticSearch.modelDir', 'semanticSearch.modelMirror']) {
      assert.ok(fieldRows(tree).some((node) => node.props['data-field'] === key), `展开 models 高级后出现 ${key}`)
    }
    assert.equal(nodeBy(tree, 'data-advanced', 'embedding').props['aria-expanded'], false, 'embedding 高级仍是收起')
    assert.ok(!fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.timeoutMs'), '没有一组展开全页都展开')

    // 再展开 embedding 的高级:两组各自保持展开。
    tree = await clickNode(ctx, nodeBy(tree, 'data-advanced', 'embedding'))
    assert.ok(fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.timeoutMs'))
    assert.ok(fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.modelDir'))
    // 收起 embedding 高级:models 高级仍然展开(按组状态,不是全局布尔)。
    tree = await clickNode(ctx, nodeBy(tree, 'data-advanced', 'embedding'))
    assert.ok(!fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.timeoutMs'))
    assert.ok(fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.modelDir'), 'models 高级仍展开')

    // 全部展开:所有组与所有高级选项都开;全部收起:全部复位。
    tree = await clickNode(ctx, nodeBy(tree, 'data-action', 'expand'))
    for (const key of ['semanticSearch.timeoutMs', 'semanticSearch.modelDir', 'semanticSearch.modelMirror']) {
      assert.ok(fieldRows(tree).some((node) => node.props['data-field'] === key), `全部展开后 ${key} 可见`)
    }
    tree = await clickNode(ctx, nodeBy(tree, 'data-action', 'collapse'))
    assert.equal(fieldRows(tree).length, 0)
    tree = await openGroup(ctx, 'models')
    assert.ok(!fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.modelDir'), '全部收起后高级状态复位')

    // 搜索命中:即使所在组本来收起、高级本来关闭,也强制展开并显示命中的高级字段。
    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: 'timeoutMs' } })
    tree = await ctx.settle()
    assert.deepEqual(fieldRows(tree).map((node) => node.props['data-field']), ['semanticSearch.timeoutMs'], '只显示命中的高级字段')
    assert.equal(nodeBy(tree, 'data-group-wrap', 'embedding').props['data-group-open'], 'true', '搜索命中强制展开所在分组')
    assert.equal(nodeBy(tree, 'data-advanced', 'embedding').props['aria-expanded'], true, '搜索命中的高级项强制展开')

    // 清空搜索:恢复原折叠决定 —— embedding 仍收起,models 仍开着且它的高级仍收起。
    inputByPlaceholder(ctx.tree(), 'cfgSearchPlaceholder').props.onChange({ target: { value: '' } })
    tree = await ctx.settle()
    assert.equal(nodeBy(tree, 'data-group-wrap', 'embedding').props['data-group-open'], 'false', '清空搜索后 embedding 恢复收起')
    assert.equal(nodeBy(tree, 'data-group-wrap', 'models').props['data-group-open'], 'true', '清空搜索后 models 仍保持之前打开的决策')
    assert.ok(fieldRow(tree, 'semanticSearch.localModelPath') !== undefined)
    assert.ok(!fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.modelDir'), 'models 高级仍按原决策收起')
    // llm / write 在全部收起时已关闭,清空搜索后不因搜索恢复成展开。
    assert.equal(nodeBy(tree, 'data-group-wrap', 'llm').props['data-group-open'], 'false')
    assert.equal(nodeBy(tree, 'data-group-wrap', 'write').props['data-group-open'], 'false')

    // 展开 embedding 及其高级选项后再搜索 semanticSearch.:models 被强制展开高级项;清空后
    // 恢复 embedding 打开且高级打开、models 高级仍关闭的原状态。
    tree = await openGroup(ctx, 'embedding')
    tree = await clickNode(ctx, nodeBy(tree, 'data-advanced', 'embedding'))
    assert.ok(fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.timeoutMs'))
    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: 'semanticSearch.' } })
    tree = await ctx.settle()
    assert.equal(fieldRows(tree).length, 15, 'semanticSearch. 命中向量组 9 项 + 本地模型组 6 项')
    assert.ok(fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.modelDir'), 'models 高级项在搜索时强制展开')
    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: '' } })
    tree = await ctx.settle()
    assert.ok(fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.timeoutMs'), '清空后 embedding 高级仍展开')
    assert.equal(nodeBy(tree, 'data-group-wrap', 'models').props['data-group-open'], 'true')
    assert.ok(!fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.modelDir'), '清空后 models 高级回到关闭')
  } finally {
    ctx.restore()
  }
})

// ── ③ 搜索 ────────────────────────────────────────────────────────────────

test('搜索:按键名过滤、显示匹配数、无匹配给空态,清空后恢复默认折叠', async () => {
  const ctx = await renderCard()
  try {
    let tree = ctx.tree()
    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: 'baseUrl' } })
    tree = await ctx.settle()
    assert.equal(fieldRows(tree).length, 1, '按末段键名 baseUrl 只命中一项')
    assert.ok(collectText(tree).includes('cfgSearchMatches'), '显示匹配数')

    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: 'semanticSearch.' } })
    tree = await ctx.settle()
    assert.equal(fieldRows(tree).length, 15, '按完整键名前缀命中向量组 15 项')
    assert.ok(fieldRows(tree).some((node) => node.props['data-field'] === 'semanticSearch.timeoutMs'),
      '搜索时高级字段强制展开(否则搜到却看不见)')

    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: 'f_disabledWorkspaces' } })
    tree = await ctx.settle()
    assert.equal(fieldRows(tree).length, 1, '按标签 key 命中')

    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: 'zzz-nope' } })
    tree = await ctx.settle()
    assert.equal(fieldRows(tree).length, 0, '无匹配不渲染字段')
    assert.ok(collectText(tree).includes('cfgSearchEmpty'), '无匹配显示空态文案')

    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: '' } })
    tree = await ctx.settle()
    assert.equal(fieldRows(tree).length, 16, '清空搜索回到默认展开的四组')
  } finally {
    ctx.restore()
  }
})

test('搜索:中文标签与说明也参与匹配(t 返回真实中文时)', async () => {
  const LABELS = {
    f_baseUrl: '端点地址',
    f_baseUrl_desc: 'OpenAI 兼容端点',
    f_modelId: '模型名',
    f_modelId_desc: 'embedding 模型',
  }
  const t = (key) => LABELS[key] ?? key
  const ctx = await renderCard({ t })
  try {
    let tree = ctx.tree()
    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: '端点' } })
    tree = await ctx.settle()
    assert.deepEqual(fieldRows(tree).map((node) => node.props['data-field']), ['semanticSearch.baseUrl'],
      '中文标签命中端点,且不误伤其它字段')

    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: '兼容' } })
    tree = await ctx.settle()
    assert.deepEqual(fieldRows(tree).map((node) => node.props['data-field']), ['semanticSearch.baseUrl'],
      '中文说明也参与匹配')

    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: '模型' } })
    tree = await ctx.settle()
    const keys = fieldRows(tree).map((node) => node.props['data-field'])
    assert.ok(keys.includes('semanticSearch.modelId'), '「模型」命中模型名')
  } finally {
    ctx.restore()
  }
})

test('常驻层开关:人格 / 用户说明 / 身份卡 / 行为律法各自渲染为开关并写各自的布尔键', async () => {
  const ctx = await renderCard({ value: { soulEnabled: true, profileEnabled: true, identityEnabled: true, rulesEnabled: true } })
  try {
    let tree = ctx.tree()
    for (const key of ['soulEnabled', 'profileEnabled', 'identityEnabled', 'rulesEnabled']) {
      const toggle = collectByProp(fieldRow(tree, key), 'data-toggle')[0]
      assert.ok(toggle !== undefined, `${key} 默认展开可见`)
      assert.equal(toggle.props.checked, true, `${key} 当前值 true`)
      toggle.props.onChange({ target: { checked: false } })
      tree = await ctx.settle()
    }
    assert.deepEqual(ctx.mutations, [
      [{ op: 'set', path: ['soulEnabled'], value: false }],
      [{ op: 'set', path: ['profileEnabled'], value: false }],
      [{ op: 'set', path: ['identityEnabled'], value: false }],
      [{ op: 'set', path: ['rulesEnabled'], value: false }],
    ], '四个开关彼此独立,各写各的键')
    assert.equal(ctx.state.value.soulEnabled, false)
    assert.equal(fieldRow(tree, 'profileEnabled') !== undefined, true, '关掉一个不影响其它开关继续显示')
  } finally {
    ctx.restore()
  }
})

// ── ④ 诊断 ────────────────────────────────────────────────────────────────

test('诊断卡:向量端点不全 / 自动召回关闭 / 提炼关闭 / 停用工作区逐条提示,可跳到分组', async () => {
  const ctx = await renderCard({
    value: {
      semanticSearch: { enabled: true },
      autoRecall: false,
      extractEnabled: false,
      disabledWorkspaces: ['/repo/x'],
      profileFile: '/p.md',
    },
  })
  try {
    let tree = ctx.tree()
    const ids = collectByProp(tree, 'data-diag').map((node) => node.props['data-diag'])
    for (const id of ['vector-incomplete', 'recall-off', 'extract-off', 'disabled-ws']) {
      assert.ok(ids.includes(id), `诊断应包含 ${id}`)
    }
    assert.ok(!ids.includes('profile-empty'), '画像已配置时不提示')
    const tones = collectByProp(tree, 'data-diag').map((node) => node.props['data-tone'])
    assert.equal(tones[0], 'warn', 'warn 排在最前')
    assert.ok(tones.includes('info'), 'info 也如实展示(不是错误)')

    // 「去设置」跳转:清空搜索并展开对应分组
    tree = await clickNode(ctx, nodeBy(tree, 'data-diag-jump', 'privacy'))
    assert.ok(fieldRows(tree).some((node) => node.props['data-field'] === 'disabledWorkspaces'),
      '点「去设置」后隐私组展开、停用工作区字段出现')
  } finally {
    ctx.restore()
  }
})

test('诊断卡:配置无问题时显示绿色「配置检查通过」;overview 暴露内存态 / 无工作区', async () => {
  const healthyValue = {
    semanticSearch: { enabled: true, baseUrl: 'http://127.0.0.1:11434/v1', modelId: 'bge-m3', apiKeyEnv: 'EMBED_KEY' },
    autoRecall: true,
    extractEnabled: true,
    profileFile: '/p.md',
    disabledWorkspaces: [],
    privateWorkspaces: [],
  }
  const okCtx = await renderCard({
    value: healthyValue,
    overview: { data: { stats: { persisted: true }, workspaces: { total: 2 }, embedding: { lastFailure: '' } } },
  })
  const badCtx = await renderCard({
    value: healthyValue,
    overview: { data: { stats: { persisted: false }, workspaces: { total: 0 }, embedding: { lastFailure: 'ECONNREFUSED' } } },
  })
  try {
    const okTree = okCtx.tree()
    assert.equal(collectByProp(okTree, 'data-diag').length, 0, '无问题时没有诊断行')
    assert.ok(collectText(okTree).includes('cfgDiagOk'), '显示绿色「配置检查通过」')

    const badTree = badCtx.tree()
    const ids = collectByProp(badTree, 'data-diag').map((node) => node.props['data-diag'])
    assert.deepEqual(ids.sort(), ['memory-only', 'no-workspace', 'vector-failed'], '内存态 / 无工作区 / 上次向量失败')
    assert.equal(collectByProp(badTree, 'data-diag').find((node) => node.props['data-diag'] === 'memory-only').props['data-tone'], 'warn')
  } finally {
    badCtx.restore()
    okCtx.restore()
  }
})

test('诊断纯函数:无配置不抛错,警告在前、提示在后', () => {
  const t = (key) => key
  assert.deepEqual(diagnoseConfig(t, undefined, null).map((item) => item.id), ['vector-off', 'profile-empty'],
    '空配置:向量关闭 + 画像未配置,两者都是提示')

  const items = diagnoseConfig(t, {
    semanticSearch: { enabled: true, baseUrl: '', modelId: '' },
    autoRecall: false,
  }, null)
  assert.equal(items[0].id, 'vector-incomplete')
  assert.equal(items[0].tone, 'warn')
  assert.ok(items.some((item) => item.id === 'recall-off'))
  assert.equal(items[items.length - 1].tone, 'info', 'info 排在最后')

  // 用户主动关掉用户说明后,不再提示"用户说明文件未配置"——注入本来就关着。
  const profileOff = diagnoseConfig(t, { semanticSearch: { enabled: false }, profileEnabled: false }, null)
  assert.ok(!profileOff.some((item) => item.id === 'profile-empty'), '关闭用户说明后不催配置')
  assert.ok(zhConfig.f_autoRecall.includes('不含人格/律法/用户说明/身份卡'), '自动召回新名称不再让人误以为会关掉全部注入')

  const sorted = diagnoseConfig(t, {
    semanticSearch: { enabled: false },
    autoRecall: true,
    extractEnabled: true,
    profileFile: '/p.md',
  }, { stats: { persisted: false }, workspaces: { total: 0 } })
  assert.equal(sorted[0].id, 'memory-only', 'warn 优先于 info')

  // v1.16:回合管道没起来是最坏的一种静默失效(0 工作区/0 记忆),必须 warn 且带原因
  const tv = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  const failed = diagnoseConfig(tv, {
    semanticSearch: { enabled: false },
    autoRecall: true,
    extractEnabled: true,
    profileFile: '/p.md',
  }, { stats: { persisted: true, health: { state: 'failed', error: 'reembedBatchSize 必须是正整数' } }, workspaces: { total: 4 } })
  assert.equal(failed[0].id, 'boot-failed')
  assert.equal(failed[0].tone, 'warn')
  assert.match(failed[0].title, /reembedBatchSize/, '标题带失败原因,便于截图报障')
  const ready = diagnoseConfig(t, {
    semanticSearch: { enabled: false },
    autoRecall: true,
    extractEnabled: true,
    profileFile: '/p.md',
  }, { stats: { persisted: true, health: { state: 'ready' } }, workspaces: { total: 4 } })
  assert.equal(ready.some((item) => item.id === 'boot-failed'), false, 'ready 时不误报')
})

test('配置:诊断「去设置」清空搜索、展开目标组并请求聚焦/高亮目标字段', async () => {
  const ctx = await renderCard({
    value: {
      semanticSearch: { enabled: true, baseUrl: 'http://127.0.0.1:11434/v1', modelId: 'bge-m3', apiKeyEnv: 'K' },
      autoRecall: false,
      extractEnabled: true,
      disabledWorkspaces: ['/repo/x'],
      profileFile: '/p.md',
    },
  })
  try {
    let tree = ctx.tree()
    assert.ok(!fieldRows(tree).some((node) => node.props['data-field'] === 'autoRecall'), '目标字段在收起的 inject 组里')
    // 诊断按钮可观察地带上目标字段。
    const jump = nodeBy(tree, 'data-diag-jump', 'inject')
    assert.equal(jump.props['data-diag-target'], 'autoRecall')

    tree = await clickNode(ctx, jump)
    assert.equal(nodeBy(tree, 'data-group-wrap', 'inject').props['data-group-open'], 'true', '展开目标组 inject')
    const recallRow = fieldRow(tree, 'autoRecall')
    assert.equal(recallRow.props['data-highlighted'], 'true', '目标字段带高亮标记')
    assert.equal(String(recallRow.props.className).includes('cfg-field-target'), true, '目标字段带高亮类')
    assert.equal(nodeBy(tree, 'data-focus-request', 'autoRecall').props['data-focus-request'], 'autoRecall', '根节点带可观察的焦点请求')

    // 再点另一个诊断:展开 privacy 并高亮 disabledWorkspaces,旧高亮移除。
    tree = await clickNode(ctx, nodeBy(tree, 'data-diag-jump', 'privacy'))
    assert.equal(nodeBy(tree, 'data-group-wrap', 'privacy').props['data-group-open'], 'true', '展开目标组 privacy')
    assert.equal(fieldRow(tree, 'disabledWorkspaces').props['data-highlighted'], 'true')
    assert.equal(nodeBy(tree, 'data-focus-request', 'disabledWorkspaces').props['data-focus-request'], 'disabledWorkspaces')
    assert.notEqual(fieldRow(tree, 'autoRecall').props['data-highlighted'], 'true', '旧目标不再高亮')

    // 正在搜索时点「去设置」:清空搜索并展开/高亮目标字段(不被搜索过滤挡住)。
    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: 'baseUrl' } })
    tree = await ctx.settle()
    assert.deepEqual(fieldRows(tree).map((node) => node.props['data-field']), ['semanticSearch.baseUrl'])
    tree = await clickNode(ctx, nodeBy(ctx.tree(), 'data-diag-jump', 'privacy'))
    assert.equal(inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.value, '', '去设置清空搜索词')
    assert.equal(nodeBy(tree, 'data-group-wrap', 'privacy').props['data-group-open'], 'true')
    assert.equal(fieldRow(tree, 'disabledWorkspaces').props['data-highlighted'], 'true')

    // 搜索词变化会清掉旧高亮请求(不再让过期目标保持高亮)。
    inputByPlaceholder(tree, 'cfgSearchPlaceholder').props.onChange({ target: { value: 'autoRecall' } })
    tree = await ctx.settle()
    assert.equal(collectByProp(tree, 'data-focus-request').length, 0, '搜索变化后焦点请求清空')
  } finally {
    ctx.restore()
  }
})

test('配置:诊断去设置经真实 effect 与字段 ref 聚焦并滚动目标,不触碰其他字段', async () => {
  const ctx = await renderCard({
    value: {
      semanticSearch: { enabled: true, baseUrl: 'http://127.0.0.1:11434/v1', modelId: 'bge-m3', apiKeyEnv: 'K' },
      autoRecall: false,
      extractEnabled: true,
      disabledWorkspaces: ['/repo/x'],
      profileFile: '/p.md',
    },
  })
  try {
    let tree = ctx.tree()
    // 先把目标组正常展开（使字段真实挂载），再模拟 React commit 阶段把 DOM 节点交给回调 ref。
    tree = await clickNode(ctx, nodeBy(tree, 'data-group', 'inject'))
    tree = await clickNode(ctx, nodeBy(ctx.tree(), 'data-group', 'privacy'))
    let committed = 0
    const calls = []
    for (const row of fieldRows(tree)) {
      if (typeof row.props.ref !== 'function') continue
      const id = row.props['data-field']
      row.props.ref({
        focus() { calls.push('focus:' + id) },
        scrollIntoView(options) { calls.push('scroll:' + id + ':' + options.block + ':' + options.behavior) },
      })
      committed += 1
    }
    assert.ok(committed >= 5 && calls.length === 0, '仅提交 ref 不触发行副作用')

    // 真正点击「去设置」：组件 effect 必须通过 ref 盒子拿到节点并调用 focus + scrollIntoView。
    tree = await clickNode(ctx, nodeBy(tree, 'data-diag-jump', 'inject'))
    assert.equal(nodeBy(tree, 'data-focus-request', 'autoRecall').props['data-focus-request'], 'autoRecall')
    assert.deepEqual(calls, ['focus:autoRecall', 'scroll:autoRecall:center:smooth'], '目标字段被真实聚焦并滚动到中间')

    calls.length = 0
    tree = await clickNode(ctx, nodeBy(ctx.tree(), 'data-diag-jump', 'privacy'))
    assert.deepEqual(calls, ['focus:disabledWorkspaces', 'scroll:disabledWorkspaces:center:smooth'], '换目标后旧字段不再被调用')
  } finally {
    ctx.restore()
  }
})

test('配置:focusFieldIn 对字段节点调用 focus 与 scrollIntoView,方法缺省/无元素时安全跳过', () => {
  const calls = []
  const el = {
    focus() { calls.push('focus') },
    scrollIntoView(options) { calls.push(options) },
  }
  assert.equal(focusFieldIn({ els: new Map([['autoRecall', el]]) }, 'autoRecall'), true)
  assert.equal(calls[0], 'focus', '调用了 focus')
  assert.deepEqual(calls[1], { block: 'center', behavior: 'smooth' }, '调用了 scrollIntoView 滚到目标字段')

  // 只有 focus 没有 scrollIntoView(或反之)也不抛错。
  assert.equal(focusFieldIn({ els: new Map([['a', { focus() { calls.push('focus-only') } }]]) }, 'a'), true)
  assert.equal(focusFieldIn({ els: new Map([['b', { scrollIntoView() { calls.push('scroll-only') } }]]) }, 'b'), true)
  assert.equal(calls.includes('focus-only') && calls.includes('scroll-only'), true)
  assert.equal(focusFieldIn({ els: new Map([['c', {}]]) }, 'c'), true)
  assert.equal(focusFieldIn({ els: new Map() }, 'missing'), false)
  assert.equal(focusFieldIn(null, 'a'), false)
  assert.equal(focusFieldIn({ els: new Map([['d', el]]) }, ''), false)
})

test('配置:诊断开关与向量失败口径跟随 overview 实时健康(不再总览说开、配置说关)', () => {
  const t = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  const base = {
    semanticSearch: { enabled: true, baseUrl: 'http://x/v1', modelId: 'm', apiKeyEnv: 'K' },
    autoRecall: true,
    extractEnabled: true,
    profileFile: '/p.md',
  }
  const live = {
    stats: { persisted: true },
    workspaces: { total: 2 },
    embedding: { enabled: true, available: true, configured: true, lanes: { local: null, external: null } },
    injection: { autoRecall: true },
    extract: { enabled: true },
  }
  // 表单快照旧的 false 与 overview 实时的 true 冲突:以 overview 为准,配置诊断不唱反调。
  assert.deepEqual(
    diagnoseConfig(t, { ...base, autoRecall: false, extractEnabled: false }, live).map((item) => item.id),
    [],
    'overview 说开着时配置诊断不再报关闭',
  )
  // 反过来 overview 说关了:配置诊断同步报,并给出目标字段。
  const offItems = diagnoseConfig(t, base, { ...live, injection: { autoRecall: false }, extract: { enabled: false } })
  const recallOff = offItems.find((item) => item.id === 'recall-off')
  assert.ok(recallOff !== undefined, 'overview 关闭自动召回时配置也提示')
  assert.equal(recallOff.field, 'autoRecall', '去设置目标 = autoRecall')
  const extractOff = offItems.find((item) => item.id === 'extract-off')
  assert.ok(extractOff !== undefined, 'overview 关闭提炼时配置也提示')
  assert.equal(extractOff.field, 'extractEnabled')

  // 向量路:overview 的 lanes 报内核/依赖缺失 → 与总览 vectorState 同口径报 vector-failed,带原因。
  const broken = diagnoseConfig(t, base, {
    ...live,
    embedding: {
      enabled: true,
      available: false,
      configured: true,
      lastFailure: '',
      lanes: { local: { status: 'failed', failure: 'Cannot find module node-llama-cpp' }, external: null },
    },
  })
  const failed = broken.find((item) => item.id === 'vector-failed')
  assert.ok(failed !== undefined, 'overview 报内核加载失败时配置也提示')
  assert.ok(failed.title.includes('Cannot find module node-llama-cpp'), '失败原因来自 overview lanes')
  assert.equal(failed.field, 'semanticSearch.baseUrl')

  // overview 说向量就绪(available=true):旧的 lastFailure 不再误报(健康口径一致)。
  const ready = diagnoseConfig(t, base, {
    ...live,
    embedding: { enabled: true, available: true, configured: true, lastFailure: 'stale old failure', lanes: null },
  })
  assert.equal(ready.some((item) => item.id === 'vector-failed'), false, 'overview 可用时不以陈旧失败报错')

  // overview 说向量关闭:以 overview 为准统一报关闭,字段指向开关。
  const offVector = diagnoseConfig(t, base, {
    ...live,
    embedding: { enabled: false, available: false, configured: false, lastFailure: '' },
  })
  const vectorOff = offVector.find((item) => item.id === 'vector-off')
  assert.ok(vectorOff !== undefined, 'overview 关闭向量路时配置也报关闭')
  assert.equal(vectorOff.field, 'semanticSearch.enabled')
  assert.equal(offVector.some((item) => item.id === 'vector-failed'), false)

  // 没有 overview 时仍按配置值本地判断,字段目标指向真正缺的那一项。
  const noOverview = diagnoseConfig(t, { semanticSearch: { enabled: true } }, null)
  assert.equal(noOverview[0].id, 'vector-incomplete')
  assert.equal(noOverview[0].field, 'semanticSearch.baseUrl', 'baseUrl 与 modelId 都缺时先指向 baseUrl')
  const onlyModel = diagnoseConfig(t, { semanticSearch: { enabled: true, baseUrl: 'http://x' } }, null)
  assert.equal(onlyModel[0].field, 'semanticSearch.modelId')
  const keyMissing = diagnoseConfig(t, {
    semanticSearch: { enabled: true, baseUrl: 'http://x', modelId: 'm', apiKeyEnv: '' },
    autoRecall: true, extractEnabled: true, profileFile: '/p.md',
  }, null)
  assert.equal(keyMissing.find((item) => item.id === 'vector-key').field, 'semanticSearch.apiKeyEnv')
  const profileEmpty = diagnoseConfig(t, { autoRecall: true, extractEnabled: true }, null).find((item) => item.id === 'profile-empty')
  assert.equal(profileEmpty.field, 'profileFile')
})

// ── ⑤ 字段行:已覆盖 / 重置 / 数字校验 ────────────────────────────────────

test('已覆盖与重置:徽章 + 状态条计数 + 逐项 unset,分组计数同步', async () => {
  const t = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  const ctx = await renderCard({
    t,
    value: { autoRecall: false },
    user: { autoRecall: false },
  })
  try {
    let tree = await openGroup(ctx, 'inject')
    const row = fieldRow(tree, 'autoRecall')
    assert.equal(collectByProp(row, 'data-override').length, 1, '已覆盖徽章在')
    const resetButton = collectByProp(row, 'data-reset').find((node) => node.props['data-reset'] === 'autoRecall')
    assert.ok(resetButton !== undefined, '重置按钮在')
    assert.equal(String(collectText(row)).includes('overridden'), true, '徽章文案走词典')

    const texts = collectText(tree)
    assert.ok(texts.includes('cfgOverriddenCount{"n":1}'), '状态条显示已覆盖 1 项')
    const changed = collectByProp(tree, 'data-changed').find((node) => node.props['data-changed'] === 1)
    assert.ok(changed !== undefined, '注入组显示「已改 1 项」')
    assert.ok(collectText(changed).includes('cfgGroupChanged{"n":1}'))

    tree = await clickNode(ctx, resetButton)
    assert.deepEqual(ctx.mutations[0], [{ op: 'unset', path: ['autoRecall'] }], '重置走 unset(恢复组合层默认)')
  } finally {
    ctx.restore()
  }
})

test('数字校验:非法值不提交并就地提示,合法值按 number 写入', async () => {
  const ctx = await renderCard({ value: { injectMaxItems: 6 } })
  try {
    await openGroup(ctx, 'inject')
    let tree = await commitField(ctx, 'injectMaxItems', 'abc')
    assert.equal(ctx.mutations.length, 0, '非法值不得写入')
    const invalid = collectByProp(tree, 'data-invalid').find((node) => node.props['data-invalid'] === 'injectMaxItems')
    assert.ok(invalid !== undefined, '就地提示非法输入')
    assert.ok(collectText(tree).includes('cfgNumberInvalid'), '提示文案走词典')

    tree = await commitField(ctx, 'injectMaxItems', '')
    assert.equal(ctx.mutations.length, 0, '空值不得写入')
    assert.ok(collectText(tree).includes('cfgNumberRequired'), '空值提示')

    tree = await commitField(ctx, 'injectMaxItems', '12')
    assert.deepEqual(ctx.mutations, [[{ op: 'set', path: ['injectMaxItems'], value: 12 }]], '合法值写 number')
    assert.equal(typeof ctx.state.value.injectMaxItems, 'number', '写入类型是数字,不是字符串')
    assert.equal(ctx.state.value.injectMaxItems, 12)
    assert.equal(collectByProp(tree, 'data-invalid').length, 0, '合法提交后提示消失')
  } finally {
    ctx.restore()
  }
})

// ── ⑥ 四类控件的写入 ops 序列 ─────────────────────────────────────────────

test('写入 ops:toggle / select / lines / dict 各自写对 path 与类型', async () => {
  const ctx = await renderCard({
    value: { extractEnabled: true, toolOutputStorage: 'summary', autoRecall: true, sensitiveKeywords: ['a'] },
  })
  try {
    // select(写入组默认展开)
    let tree = ctx.tree()
    collectByProp(fieldRow(tree, 'toolOutputStorage'), 'data-select')[0]
      .props.onChange({ target: { value: 'head' } })
    tree = await ctx.settle()

    // dict:每行 工具名=summary|head,非法行忽略
    tree = await commitField(ctx, 'toolOutputOverrides', 'web_search=head\nnot-a-line')

    // toggle(注入组默认收起,先展开)
    tree = await openGroup(ctx, 'inject')
    collectByProp(fieldRow(tree, 'autoRecall'), 'data-toggle')[0]
      .props.onChange({ target: { checked: false } })
    tree = await ctx.settle()

    // lines(隐私组默认收起)
    tree = await openGroup(ctx, 'privacy')
    tree = await commitField(ctx, 'sensitiveKeywords', 'secret-one\nsecret-two')

    assert.deepEqual(ctx.mutations, [
      [{ op: 'set', path: ['toolOutputStorage'], value: 'head' }],
      [{ op: 'set', path: ['toolOutputOverrides'], value: { web_search: 'head' } }],
      [{ op: 'set', path: ['autoRecall'], value: false }],
      [{ op: 'set', path: ['sensitiveKeywords'], value: ['secret-one', 'secret-two'] }],
    ], '四类控件都走 set + 正确的 path/value 类型')
  } finally {
    ctx.restore()
  }
})

test('子代理静态层:三选一下拉显示词典文案,选择写 subagentStaticSections', async () => {
  const ctx = await renderCard({ value: { subagentStaticSections: 'same-mind' } })
  try {
    let tree = await openGroup(ctx, 'inject')
    const select = selectOf(fieldRow(tree, 'subagentStaticSections'), 'subagentStaticSections')
    // 破坏点:候选值被翻译 / 写错 → 宿主 union 校验拒绝;不接当前值 → 浏览器显示第一项(「只看律法」),
    // 用户会以为自己处在最省 token 的档位。
    assert.equal(select.props.value, 'same-mind', '当前值原样选中')
    assert.deepEqual(optionValues(select), ['rules-only', 'same-mind', 'all'], '候选值与宿主 union 逐字一致')
    assert.deepEqual(collectText(select), ['cfgSubagentRulesOnly', 'cfgSubagentSameMind', 'cfgSubagentAll'], '候选显示走词典')
    select.props.onChange({ target: { value: 'all' } })
    await ctx.settle()
    assert.deepEqual(ctx.mutations[0], [{ op: 'set', path: ['subagentStaticSections'], value: 'all' }],
      '写回顶层键,不造嵌套路径')
  } finally {
    ctx.restore()
  }
})

test('身份卡配置组:路径与轮询两个字段各自渲染当前值并按类型写入;identityMaxChars 不再出现', async () => {
  // §17:身份卡组默认收起;这里锁住"字段真的渲染、值来自快照、写回顶层键且类型正确"。
  const ctx = await renderCard({
    value: { identityFile: '~/IDENTITY.md', identityPollSeconds: 5 },
  })
  try {
    let tree = await openGroup(ctx, 'identity')
    const keys = fieldRows(tree).map((node) => node.props['data-field'])
      .filter((key) => key.startsWith('identity') && key !== 'identityEnabled')
    assert.deepEqual(keys, ['identityFile', 'identityPollSeconds'], '身份卡组恰好两项')

    // 不是空壳行:两项都渲染出当前值。
    assert.equal(draftOf(fieldRow(tree, 'identityFile')).props.value, '~/IDENTITY.md', '路径字段带当前值')
    assert.equal(draftOf(fieldRow(tree, 'identityPollSeconds')).props.value, '5', '探测间隔带当前值')
    assert.equal(draftOf(fieldRow(tree, 'identityPollSeconds')).props.type, 'number', '数字字段用 number 输入')
    assert.equal(fieldRows(tree).some((node) => node.props['data-field'] === 'identityMaxChars'), false, '已取消的字数上限不再渲染')

    tree = await commitField(ctx, 'identityFile', 'D:/dsh/IDENTITY.md')
    tree = await commitField(ctx, 'identityPollSeconds', '15')

    assert.deepEqual(ctx.mutations, [
      [{ op: 'set', path: ['identityFile'], value: 'D:/dsh/IDENTITY.md' }],
      [{ op: 'set', path: ['identityPollSeconds'], value: 15 }],
    ], '两个字段写回顶层键,数字字段写 number')
    assert.equal(Object.hasOwn(ctx.state.value, 'identityMaxChars'), false, '不再写回已撤字数上限')
    assert.equal(typeof ctx.state.value.identityPollSeconds, 'number', '写入类型是数字,不是字符串')
    assert.equal(ctx.state.value.identityPollSeconds, 15)
  } finally {
    ctx.restore()
  }
})

// ── ⑥.5 模型路由下拉(提炼 / 主题概览)────────────────────────────────────

const LLM_MODELS = {
  ok: true,
  providers: [
    { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'chat', name: 'Chat' }, { id: 'coder', name: 'Coder' }], error: '' },
    { id: 'openai', name: 'OpenAI', models: [{ id: 'gpt-5', name: 'GPT-5' }], error: '' },
  ],
}

/** 字段行里的真 `<select>`(按 data-select 定位;拉取失败时同一 key 落在手填区上)。 */
function selectOf(row, key) {
  const found = collectByProp(row, 'data-select').find((node) => node.props['data-select'] === key && node.type === 'select')
  assert.ok(found !== undefined, `找不到 data-select=${key} 的下拉`)
  return found
}

/** select 里所有 option 的 value(按渲染顺序)。 */
function optionValues(select) {
  return collectByProp(select, 'value').filter((node) => node.type === 'option').map((node) => node.props.value)
}

test('提炼/概览模型:配置值原样选中、清单外的值补同值选项、选择写回 llm.<字段> 路径', async () => {
  const t = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  const ctx = await renderCard({
    t,
    value: { llm: { extract: 'deepseek/coder', overview: 'removed/model' } },
    payloads: { llmModels: LLM_MODELS },
  })
  try {
    const tree = await openGroup(ctx, 'llm')
    const extract = selectOf(fieldRow(tree, 'llm.extract'), 'llm.extract')
    // 破坏点:select 不接当前值(或写成默认选中第一项)时,用户看到的就是「跟随」而不是自己配的模型。
    assert.equal(extract.props.value, 'deepseek/coder', '配置值 p/m 必须原样成为 select 的 value')
    assert.deepEqual(optionValues(extract), ['', 'deepseek/chat', 'deepseek/coder', 'openai/gpt-5'],
      '「跟随」+ 每个 provider 的每个模型(值 provider/model)')
    assert.deepEqual(
      collectByProp(extract, 'label').filter((node) => node.type === 'optgroup').map((node) => node.props.label),
      ['DeepSeek', 'OpenAI'],
      '同一 provider 归到一个 optgroup',
    )
    const extractTexts = collectText(extract)
    assert.ok(extractTexts.includes('cfgLlmFollowExtract'), '第一项是「跟随当前会话模型」')
    assert.ok(extractTexts.includes('DeepSeek · Chat'), '选项显示 provider · model 的给人看的名字')
    assert.ok(extractTexts.includes('OpenAI · GPT-5'))

    // 清单外的值(配置被手改 / 模型被删):select 仍显示它,靠额外补的同值选项。
    // 破坏点(已实测):注释掉 LlmRouteSelect 里的 stale 分支 → 下面第一条断言立刻红;
    // 没有这条同值 option 时,浏览器会把 select 渲染成列表第一项(「跟随」)。
    const overview = selectOf(fieldRow(tree, 'llm.overview'), 'llm.overview')
    assert.equal(overview.props.value, 'removed/model', '清单外的配置值不能被吞成列表第一项')
    assert.ok(optionValues(overview).includes('removed/model'),
      '清单外的当前值必须有同值 option,否则浏览器会把 select 渲染成第一项')
    assert.ok(collectText(overview).some((text) => text.includes('cfgLlmStale') && text.includes('removed/model')),
      '同值选项的文案说明「清单里没有」')

    // 选一个清单里的模型:写 llm.extract,不是 llmExtract / extract。
    extract.props.onChange({ target: { value: 'openai/gpt-5' } })
    await ctx.settle()
    assert.deepEqual(ctx.mutations[0], [{ op: 'set', path: ['llm', 'extract'], value: 'openai/gpt-5' }],
      '路径必须是 ["llm","extract"](写错路径宿主会忽略)')

    // 选「跟随」= 写空串:宿主把空串当成没配。
    selectOf(fieldRow(ctx.tree(), 'llm.extract'), 'llm.extract').props.onChange({ target: { value: '' } })
    await ctx.settle()
    assert.deepEqual(ctx.mutations[1], [{ op: 'set', path: ['llm', 'extract'], value: '' }],
      '空串就是「跟随默认」,不能吞掉这次选择')
  } finally {
    ctx.restore()
  }
})

test('提炼/概览模型:清单拉取失败时退化成可手填的文本框,写明原因且不静默', async () => {
  // t 要真的做插值:失败原因走 {reason},恒等 t 会把这一行吞成光秃秃的 key。
  const t = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  const ctx = await renderCard({
    t,
    value: { llm: { extract: 'p/m' } },
    payloads: { llmModels: new Error('llm registry boom') },
  })
  try {
    const tree = await openGroup(ctx, 'llm')
    const row = fieldRow(tree, 'llm.extract')
    // 破坏点:失败分支只给红字、不给输入框,用户就再也改不了这一项;两个都要在。
    assert.equal(collectByProp(row, 'data-select').filter((node) => node.type === 'select').length, 0,
      '拉不到清单时不渲染空下拉')
    const manual = collectByProp(row, 'data-select').find((node) => node.type === 'div')
    assert.ok(manual !== undefined, 'data-select 沿用同一 key(退化成手填区,自动化仍能定位)')
    const texts = collectText(row)
    assert.ok(texts.some((text) => text.includes('cfgLlmListFailed')), '失败要有一行说明,不能静默')
    assert.ok(texts.some((text) => text.includes('llm registry boom')), '原因原样上屏')
    assert.equal(collectByProp(row, 'onBlur')[0].props.value, 'p/m', '已配置值仍可编辑')

    // 手填 provider/model 仍走同一个字段路径。
    await commitField(ctx, 'llm.extract', 'other/model')
    assert.deepEqual(ctx.mutations[0], [{ op: 'set', path: ['llm', 'extract'], value: 'other/model' }],
      '手填的值与下拉写的是同一 path')
  } finally {
    ctx.restore()
  }
})

test('提炼/概览模型:清单加载中只给一项「读取中」并禁用,不先摆一个假下拉', async () => {
  // 永不 resolve 的响应:把组件钉在首帧的 loading 分支上,不依赖时序。
  const ctx = await renderCard({ payloads: { llmModels: () => new Promise(() => {}) } })
  try {
    const tree = await openGroup(ctx, 'llm')
    const select = selectOf(fieldRow(tree, 'llm.extract'), 'llm.extract')
    assert.equal(select.props.disabled, true, '加载中下拉必须禁用')
    assert.deepEqual(optionValues(select), [''], '加载中只有一项占位')
    assert.deepEqual(collectText(select), ['cfgLlmLoading'], '占位文案是「正在读取…」')
  } finally {
    ctx.restore()
  }
})

test('纪要/主题笔记模型(F4):中英说明都写明会话原文 / 待整理纪要与相关主题笔记会发送给所选模型', () => {
  // 隐私披露不是装饰:用户选了模型才需要知道哪段数据会离开本机,删掉这句要能红。
  for (const [lang, dict, extractNeedle, overviewNeedle] of [
    ['zh', zhConfig, '提炼时对话原文会发送给所选模型', '整理时会读取待整理纪要与相关主题笔记并发送给所选模型'],
    ['en', enConfig, 'the conversation text is sent to the selected model', 'Curation reads pending captures and related topic notes and sends them to the selected model'],
  ]) {
    assert.ok(dict.f_llmExtract_desc.includes(extractNeedle), `${lang} 提炼说明缺隐私提示`)
    assert.ok(dict.f_llmOverview_desc.includes(overviewNeedle), `${lang} 概览说明缺隐私提示`)
  }
})

test('提炼/概览模型(F5):部分 provider 拉取失败时下拉照常可用,并点名失败的 provider', async () => {
  const t = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  const ctx = await renderCard({
    t,
    value: { llm: { extract: 'ok/model' } },
    payloads: {
      llmModels: {
        ok: true,
        providers: [
          { id: 'ok', name: 'GoodProvider', models: [{ id: 'model', name: 'Model' }], error: '' },
          { id: 'bad', name: 'BrokenProvider', models: [], error: 'boom' },
        ],
      },
    },
  })
  try {
    const row = fieldRow(ctx.tree(), 'llm.extract')
    const select = selectOf(row, 'llm.extract')
    // 破坏点:失败信息只藏进"整表失败"分支(F5 之前的行为)→ 下拉正常时没有任何提示,下面红。
    assert.ok(optionValues(select).includes('ok/model'), '正常 provider 的模型照常在下拉里')
    const hint = collectByProp(row, 'data-llm-partial')[0]
    assert.ok(hint !== undefined, '失败提示要在 select 下面(部分失败也要可见)')
    const hintText = collectText(hint).join('')
    assert.match(hintText, /cfgLlmPartialFailed/)
    assert.match(hintText, /"n":1/, '只数失败的 provider')
    assert.match(hintText, /BrokenProvider/, '点名哪个 provider 失败了')
    assert.doesNotMatch(hintText, /GoodProvider/, '成功的 provider 不进失败清单')
  } finally {
    ctx.restore()
  }
})

test('提炼/概览模型(F7):两个下拉共享一次 llmModels 请求,关组重开 / 重新挂载都不重发', async () => {
  const ctx = await renderCard({ payloads: { llmModels: LLM_MODELS } })
  try {
    const calls = () => ctx.router.calls.filter((call) => call.action === 'llmModels').length
    let tree = ctx.tree()
    assert.equal(fieldRows(tree).filter((node) => node.props['data-field'].startsWith('llm.')).length, 2,
      '两个下拉同时渲染')
    // 破坏点 1:去掉 in-flight 复用 → 两个实例各发一次,这里立刻是 2。
    assert.equal(calls(), 1, '两个实例共享同一个 in-flight 请求')
    assert.ok(optionValues(selectOf(fieldRow(tree, 'llm.extract'), 'llm.extract')).includes('deepseek/chat'),
      '第一个实例拿到了共享结果')

    // 关组再开:不再拉清单(真实 React 会卸载重挂,靠成功结果缓存兜住)。
    tree = await clickNode(ctx, nodeBy(tree, 'data-group', 'llm'))
    assert.equal(nodeBy(tree, 'data-group-wrap', 'llm').props['data-group-open'], 'false')
    tree = await clickNode(ctx, nodeBy(tree, 'data-group', 'llm'))
    assert.equal(calls(), 1, '关组再开不重复拉清单')

    // 破坏点 2:去掉成功结果缓存。测试渲染器关组时保留 hooks 槽位、effect 不会重跑,
    // 所以这里重新挂载整张配置卡(= 真实 React 重开分组后的全新实例)逼出第二次请求。
    ctx.harness.mount(() => ctx.harness.react.createElement(ConfigCard, {
      t: ctx.t, form: ctx.form, refreshKey: 0,
    }))
    await ctx.harness.tick()
    tree = await ctx.harness.settle(4)
    assert.equal(calls(), 1, '重新挂载后 60s 内的成功结果仍复用')
    assert.equal(selectOf(fieldRow(tree, 'llm.overview'), 'llm.overview').type, 'select', '重挂后仍渲染下拉')
  } finally {
    ctx.restore()
  }
})

test('提炼/概览模型(F9):只读态的回退区只给文本,不摆一个改了也不生效的输入框', async () => {
  const t = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  const ctx = await renderCard({
    t,
    writable: false,
    value: { llm: { extract: 'stale/model' } },
    payloads: { llmModels: new Error('llm registry boom') },
  })
  try {
    const row = fieldRow(ctx.tree(), 'llm.extract')
    assert.ok(collectByProp(row, 'data-select').some((node) => node.type === 'div'),
      'data-select 沿用同一 key(退化成只读区)')
    assert.ok(collectText(row).some((text) => text.includes('cfgLlmListFailed')), '失败 hint 仍在')
    assert.ok(collectText(row).includes('stale/model'), '当前配置值以文本形式可见')

    // 破坏点:只读分支仍渲染 DraftInput → 下面两条立刻红(它是能聚焦、能触发 onBlur 的假控件)。
    const nativeControls = []
    const walk = (node) => {
      if (node === null || node === undefined || typeof node !== 'object') return
      if (Array.isArray(node)) { for (const child of node) walk(child); return }
      if (node.type === 'input' || node.type === 'textarea') nativeControls.push(node)
      if (node.children !== undefined) walk(node.children)
    }
    walk(row)
    assert.deepEqual(nativeControls, [], '只读回退区不得出现 input / textarea')
    assert.equal(collectByProp(row, 'onBlur').length, 0, '不得渲染 DraftInput')
  } finally {
    ctx.restore()
  }
})

// ── ⑦ 工作区选择器 ────────────────────────────────────────────────────────

const WORKSPACE_ROWS = {
  ok: true,
  workspaces: [
    { id: '/repo/a', label: 'alpha', count: 3, lastSeenMs: Date.parse('2026-11-07T08:00:00.000Z'), disabled: false },
    { id: '/repo/b', label: 'beta', count: 0, lastSeenMs: 0, disabled: true },
    { id: '/repo/c', label: 'gamma', count: 5, lastSeenMs: 0, disabled: false },
  ],
}

test('工作区选择器:勾选 = 启用写 disabledWorkspaces,条数与最近出现时间可见', async () => {
  const t = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  const ctx = await renderCard({
    t,
    value: { disabledWorkspaces: ['/repo/b'] },
    payloads: { workspaces: WORKSPACE_ROWS },
  })
  try {
    let tree = await openGroup(ctx, 'privacy')
    const boxes = () => collectByProp(tree, 'data-workspace').filter((node) => node.props.type === 'checkbox')
    assert.deepEqual(boxes().map((node) => node.props['data-workspace']), ['/repo/a', '/repo/b', '/repo/c'],
      '每个已知工作区一行')
    assert.deepEqual(boxes().map((node) => node.props.checked), [true, false, true],
      '勾选态 = 不在 disabledWorkspaces 里(以当前配置值为准)')

    const texts = collectText(tree)
    assert.ok(texts.includes('cfgWsCount{"n":3}'), '每行显示记忆条数')
    assert.ok(texts.some((text) => text.startsWith('cfgWsLastSeen{"time"')), '有记录的行显示最近出现时间')
    // beta / gamma 的 lastSeenMs 都是 0:两行的「最近出现」必须走「未记录」回退文案。
    assert.equal(texts.filter((text) => text.includes('"time":"cfgWsNeverSeen"')).length, 2,
      '两个无记录行显示「未记录」')
    assert.ok(texts.includes('cfgWsSummary{"total":3,"disabled":1}'), '汇总条数 / 停用数')

    // 取消勾选 /repo/a(启用 → 停用):基于当前值追加,不覆盖已有条目
    boxes().find((node) => node.props['data-workspace'] === '/repo/a').props.onChange({ target: { checked: false } })
    tree = await ctx.settle()
    assert.deepEqual(ctx.mutations[0], [{ op: 'set', path: ['disabledWorkspaces'], value: ['/repo/b', '/repo/a'] }],
      '停用 → 追加 workspaceId')
    assert.equal(
      collectByProp(tree, 'data-workspace').find((node) => node.props['data-workspace'] === '/repo/a').props.checked,
      false,
      '写入后勾选态立刻反映当前值',
    )

    // 勾选 /repo/b(停用 → 启用):移除覆盖它的条目
    collectByProp(tree, 'data-workspace').find((node) => node.props['data-workspace'] === '/repo/b')
      .props.onChange({ target: { checked: true } })
    tree = await ctx.settle()
    assert.deepEqual(ctx.mutations[1], [{ op: 'set', path: ['disabledWorkspaces'], value: ['/repo/a'] }],
      '启用 → 从列表移除该 id')
  } finally {
    ctx.restore()
  }
})

test('工作区选择器:搜索过滤 / 全部启用 / 全部停用 / 手动添加路径折叠区', async () => {
  const ctx = await renderCard({
    value: { disabledWorkspaces: [] },
    payloads: { workspaces: WORKSPACE_ROWS },
  })
  try {
    let tree = await openGroup(ctx, 'privacy')
    // 搜索过滤:只留 gamma
    inputByPlaceholder(tree, 'cfgWsSearch').props.onChange({ target: { value: 'gamma' } })
    tree = await ctx.settle()
    assert.deepEqual(
      collectByProp(tree, 'data-workspace-row').map((node) => node.props['data-workspace-row']),
      ['/repo/c'],
      '搜索按 label 过滤',
    )
    inputByPlaceholder(tree, 'cfgWsSearch').props.onChange({ target: { value: '' } })
    tree = await ctx.settle()

    // 全部停用 → 追加所有已知 id(单向批量,直接写)
    tree = await clickNode(ctx, nodeBy(tree, 'data-ws-action', 'disable-all'))
    assert.deepEqual(ctx.mutations[0], [{ op: 'set', path: ['disabledWorkspaces'], value: ['/repo/a', '/repo/b', '/repo/c'] }],
      '全部停用写入所有已知 id')

    // 全部启用会整份清空名单:第一次点击只摆确认条,取消不写,再点确认才落盘
    tree = await clickNode(ctx, nodeBy(tree, 'data-ws-action', 'enable-all'))
    assert.equal(ctx.mutations.length, 1, '第一次点击只进入确认态,不写')
    assert.ok(collectText(tree).some((text) => String(text).includes('cfgWsClearAllConfirm')),
      '确认提示写清这是一次批量操作')
    tree = await clickNode(ctx, nodeBy(tree, 'data-ws-action', 'enable-all-cancel'))
    assert.equal(ctx.mutations.length, 1, '取消不写')
    assert.ok(nodeBy(tree, 'data-ws-action', 'enable-all') !== undefined, '取消后回到批量按钮')
    tree = await clickNode(ctx, nodeBy(tree, 'data-ws-action', 'enable-all'))
    tree = await clickNode(ctx, nodeBy(tree, 'data-ws-action', 'enable-all-confirm'))
    assert.deepEqual(ctx.mutations[1], [{ op: 'set', path: ['disabledWorkspaces'], value: [] }], '确认后全部启用清空停用列表')

    // 手动添加:折叠区默认收起,展开后每行一条写同一字段
    assert.equal(inputByPlaceholder(tree, 'cfgWsManualHint') === undefined, true, '手动区默认折叠')
    tree = await clickNode(ctx, nodeBy(tree, 'data-ws-manual', 'toggle'))
    const manual = inputByPlaceholder(tree, 'cfgWsManualHint')
    assert.ok(manual !== undefined, '展开后出现手动输入区')
    manual.props.onChange({ target: { value: '/repo/manual\n/repo/prefix' } })
    tree = await ctx.settle()
    inputByPlaceholder(tree, 'cfgWsManualHint').props.onBlur()
    tree = await ctx.settle()
    assert.deepEqual(ctx.mutations[2], [{ op: 'set', path: ['disabledWorkspaces'], value: ['/repo/manual', '/repo/prefix'] }],
      '手动输入整段写同一字段')
  } finally {
    ctx.restore()
  }
})

test('工作区选择器:空列表 / 接口失败都不拖垮配置页,手动输入仍可用', async () => {
  // 情况一:没有任何已知工作区 → 空提示,但手动区照常写
  const emptyCtx = await renderCard({
    value: { disabledWorkspaces: [] },
    payloads: { workspaces: { ok: true, workspaces: [] } },
  })
  try {
    let tree = await openGroup(emptyCtx, 'privacy')
    assert.ok(collectText(tree).includes('cfgWsEmpty'), '空列表显示提示')
    assert.ok(nodeBy(tree, 'data-ws-manual', 'toggle') !== undefined, '空列表也有手动入口')
    assert.equal(inputByPlaceholder(tree, 'cfgWsManualHint'), undefined, '手动区默认折叠')
    tree = await clickNode(emptyCtx, nodeBy(tree, 'data-ws-manual', 'toggle'))
    inputByPlaceholder(tree, 'cfgWsManualHint').props.onChange({ target: { value: '/repo/never-seen' } })
    tree = await emptyCtx.settle()
    inputByPlaceholder(tree, 'cfgWsManualHint').props.onBlur()
    tree = await emptyCtx.settle()
    assert.deepEqual(emptyCtx.mutations[0], [{ op: 'set', path: ['disabledWorkspaces'], value: ['/repo/never-seen'] }],
      '空列表下手动输入照常可写')
  } finally {
    emptyCtx.restore()
  }

  // 情况二:接口失败 → 控件内错误行;配置页其余部分照常(两个 context 各自持有 fetch,需串行)
  const failedCtx = await renderCard({
    value: { disabledWorkspaces: [] },
    payloads: { workspaces: new Error('workspaces boom') },
  })
  try {
    const tree = await openGroup(failedCtx, 'privacy')
    const failedTexts = collectText(tree)
    assert.ok(failedTexts.some((text) => String(text).includes('workspaces boom')), '失败如实显示在控件内')
    assert.ok(failedTexts.some((text) => String(text).includes('cfgWsError')))
    assert.ok(collectText(tree).includes('groupPrivacy'), '配置卡其余部分照常渲染')
    assert.ok(nodeBy(tree, 'data-ws-manual', 'toggle') !== undefined, '失败时手动区入口仍在')
  } finally {
    failedCtx.restore()
  }
})

// ── ⑧ 三态:只读 / 不可用 / 写入失败 ──────────────────────────────────────

test('只读态:writable=false 显示横幅、控件禁用且不写入', async () => {
  const ctx = await renderCard({ value: { extractEnabled: true }, writable: false })
  try {
    const tree = ctx.tree()
    const texts = collectText(tree)
    assert.ok(texts.includes('configReadonly'), '只读横幅')
    assert.ok(texts.some((text) => String(text).includes('cfgServiceReadonly')), '状态条显示只读')

    const toggle = collectByProp(fieldRow(tree, 'extractEnabled'), 'data-toggle')[0]
    assert.equal(toggle.props.disabled, true, '开关被禁用')
    toggle.props.onChange({ target: { checked: false } })
    await ctx.settle()
    assert.equal(ctx.mutations.length, 0, '只读态点击不写配置')
  } finally {
    ctx.restore()
  }
})

test('设置服务不可用 / 加载中:如实提示,不渲染字段也不崩', async () => {
  const unavailableCtx = await renderCard({ status: 'unavailable' })
  const loadingCtx = await renderCard({ status: 'loading' })
  try {
    const unavailableTexts = collectText(unavailableCtx.tree())
    assert.ok(unavailableTexts.includes('cfgServiceUnavailable'), '状态条显示不可用')
    assert.ok(unavailableTexts.includes('configUnavailable'), '给出不可用原因')
    assert.ok(unavailableTexts.includes('configUnavailableHint'), '给出如何恢复')
    assert.equal(fieldRows(unavailableCtx.tree()).length, 0, '不可用时不渲染字段(避免改假值)')

    const loadingTexts = collectText(loadingCtx.tree())
    assert.ok(loadingTexts.includes('configTitle'), '加载中仍有标题')
    // 加载态与「不可用」态都渲染同一个标题、都不渲染字段:必须钉住加载态专属文案,
    // 否则把 loading 分支整段跳过(落到「不可用」卡片)这条用例照样绿。
    assert.ok(loadingTexts.some((text) => String(text).includes('cfgServiceLoading')), '加载中显示「连接中」状态')
    assert.ok(loadingTexts.some((text) => String(text).includes('configUnavailable')) === false, '加载中不误报「不可用」')
    assert.equal(fieldRows(loadingCtx.tree()).length, 0, '加载中不渲染字段')
  } finally {
    loadingCtx.restore()
    unavailableCtx.restore()
  }
})

test('防御:form 缺席(设置服务没注入)时按「不可用」渲染,不白屏也不渲染字段', async () => {
  const ctx = await renderCard({ noForm: true })
  try {
    const tree = ctx.tree()
    assert.ok(collectText(tree).includes('configUnavailable'), '给出不可用原因')
    assert.equal(fieldRows(tree).length, 0, '没有 controller 时不渲染字段')
  } finally {
    ctx.restore()
  }
})

test('写入失败:横幅如实提示,不谎报成功', async () => {
  // 宿主判 false(非 loopback / 页面只读 / disposed)→ 必须报失败,不谎报成功
  const rejectedCtx = await renderCard({ value: { extractEnabled: true }, reject: true })
  try {
    let tree = rejectedCtx.tree()
    collectByProp(fieldRow(tree, 'extractEnabled'), 'data-toggle')[0]
      .props.onChange({ target: { checked: false } })
    tree = await rejectedCtx.settle()
    assert.ok(collectText(tree).includes('configWriteFailed'), '宿主拒绝 → 显示写入失败')
    assert.equal(rejectedCtx.mutations.length, 0)
  } finally {
    rejectedCtx.restore()
  }

  // 写入抛错 → 异常信息原样上屏
  const thrownCtx = await renderCard({ value: { extractEnabled: true }, throwError: new Error('boom-write') })
  try {
    let tree = thrownCtx.tree()
    collectByProp(fieldRow(tree, 'extractEnabled'), 'data-toggle')[0]
      .props.onChange({ target: { checked: false } })
    tree = await thrownCtx.settle()
    assert.ok(collectText(tree).some((text) => String(text).includes('boom-write')), '异常信息原样上屏')
  } finally {
    thrownCtx.restore()
  }
})

test('配置:mutate 被宿主接受后调用 store.scheduleOverviewRefresh;拒绝/抛错时不调用', async () => {
  // ① 接受:每次成功写入都调度一次总览刷新(防抖由 store 负责,这里只断言被调用)。
  let acceptedCalls = 0
  const accepted = await renderCard({
    value: { extractEnabled: true },
    store: { scheduleOverviewRefresh: () => { acceptedCalls += 1 } },
  })
  try {
    collectByProp(fieldRow(accepted.tree(), 'extractEnabled'), 'data-toggle')[0]
      .props.onChange({ target: { checked: false } })
    await accepted.settle()
    assert.equal(accepted.mutations.length, 1, '写入确实发生')
    assert.equal(acceptedCalls, 1, '接受后调用 scheduleOverviewRefresh 一次')
    collectByProp(fieldRow(accepted.tree(), 'extractEnabled'), 'data-toggle')[0]
      .props.onChange({ target: { checked: true } })
    await accepted.settle()
    assert.equal(acceptedCalls, 2, '第二次接受再调度一次')
  } finally {
    accepted.restore()
  }

  // ② 拒绝(mutate 返回 false):不调度总览刷新。
  let rejectedCalls = 0
  const rejected = await renderCard({
    value: { extractEnabled: true },
    reject: true,
    store: { scheduleOverviewRefresh: () => { rejectedCalls += 1 } },
  })
  try {
    collectByProp(fieldRow(rejected.tree(), 'extractEnabled'), 'data-toggle')[0]
      .props.onChange({ target: { checked: false } })
    await rejected.settle()
    assert.equal(rejected.mutations.length, 0)
    assert.equal(rejectedCalls, 0, '被拒绝不得调度总览刷新')
    assert.ok(collectText(rejected.tree()).includes('configWriteFailed'))
  } finally {
    rejected.restore()
  }

  // ③ 抛错:不调度总览刷新,错误照旧上屏。
  let thrownCalls = 0
  const thrown = await renderCard({
    value: { extractEnabled: true },
    throwError: new Error('boom-store'),
    store: { scheduleOverviewRefresh: () => { thrownCalls += 1 } },
  })
  try {
    collectByProp(fieldRow(thrown.tree(), 'extractEnabled'), 'data-toggle')[0]
      .props.onChange({ target: { checked: false } })
    await thrown.settle()
    assert.equal(thrownCalls, 0, '写入异常不得调度总览刷新')
    assert.ok(collectText(thrown.tree()).some((text) => String(text).includes('boom-store')))
  } finally {
    thrown.restore()
  }

  // ④ store 没有 scheduleOverviewRefresh 或是旧调用方不传 store:写入仍正常成功,不抛错。
  const legacy = await renderCard({
    value: { extractEnabled: true },
    store: { scheduleOverviewRefresh: 'not-a-function' },
  })
  try {
    collectByProp(fieldRow(legacy.tree(), 'extractEnabled'), 'data-toggle')[0]
      .props.onChange({ target: { checked: false } })
    await legacy.settle()
    assert.equal(legacy.mutations.length, 1, '没有可用的调度函数时写入照常成功')
    assert.equal(collectText(legacy.tree()).includes('configWriteFailed'), false)
  } finally {
    legacy.restore()
  }
})

// ── ⑨ 向量检索:密钥管理 + 连接测试 ───────────────────────────────────────

test('向量检索:密钥只写不显示(保存/清除),连接测试展示 model / dim / 延迟', async () => {
  const ctx = await renderCard({
    value: { semanticSearch: { enabled: true } },
    payloads: {
      embedKeyStatus: { ok: true, name: 'EMBED_KEY', configured: true, writable: true, optional: false, credentials: true, source: 'stored' },
      embedKeySave: { ok: true, name: 'EMBED_KEY', configured: true, writable: true, optional: false, credentials: true },
      embedKeyClear: { ok: true, name: 'EMBED_KEY', configured: false, writable: true, optional: false, credentials: true },
      embedTest: { ok: true, model: 'bge-m3', dimensions: 1024, latencyMs: 12 },
    },
  })
  try {
    let tree = ctx.tree()
    assert.ok(collectText(tree).some((text) => String(text).includes('embedKeyConfigured')), '展示已配置状态')
    const keyInput = nodeBy(tree, 'data-embed-key', 'input')
    assert.equal(keyInput.props.type, 'password', '密钥输入是 password,不回显')
    keyInput.props.onChange({ target: { value: 'sk-secret-1' } })
    tree = await ctx.settle()
    tree = await clickNode(ctx, nodeBy(tree, 'data-embed-action', 'save'))
    const saveCall = ctx.router.calls.find((call) => call.action === 'embedKeySave')
    assert.ok(saveCall !== undefined, '保存调 embedKeySave')
    assert.equal(saveCall.body.key, 'sk-secret-1', '把 key 发给后端')
    assert.equal(collectText(tree).some((text) => String(text).includes('sk-secret-1')), false, '页面绝不回显 key')

    tree = await clickNode(ctx, nodeBy(tree, 'data-embed-action', 'clear'))
    assert.ok(ctx.router.calls.some((call) => call.action === 'embedKeyClear'), '清除走 embedKeyClear')

    tree = await clickNode(ctx, nodeBy(tree, 'data-embed-action', 'test'))
    const result = nodeBy(tree, 'data-embed-result', 'ok')
    const resultText = collectText(result).join(' ')
    assert.ok(resultText.includes('bge-m3'), '展示模型名')
    assert.ok(resultText.includes('1024'), '展示向量维度')
    assert.ok(resultText.includes('12ms'), '展示延迟')
    assert.ok(collectText(result).join(' ').includes('embedTestDims'), '维度单位走词典')
  } finally {
    ctx.restore()
  }
})

test('向量检索:未填凭据变量名时只给引导,不渲染密钥输入框', async () => {
  const ctx = await renderCard({
    payloads: {
      embedKeyStatus: { ok: true, name: '', configured: false, writable: true, optional: false, credentials: true },
    },
  })
  try {
    const tree = ctx.tree()
    assert.ok(collectText(tree).includes('embedKeyNeedName'), '提示先填凭据变量名')
    assert.equal(collectByProp(tree, 'data-embed-key').length, 0, '没有变量名时不渲染密钥输入')
    assert.ok(nodeBy(tree, 'data-embed-action', 'test') !== undefined, '连接测试仍可用(便于先验证端点)')
  } finally {
    ctx.restore()
  }
})

test('推理内核接口报 unknown action 时,提示指向"宿主半没重载"而不是泛泛的"接口不可用"', () => {
  // `unknown action` 只会出现在一种情况:浏览器半已热更新、宿主半还是启动时那一份。
  // 这种错误对用户毫无操作性,必须直接告诉他去重启 DSH。
  assert.equal(kernelErrorKeyOf('请求失败: unknown action'), 'kernelErrorStaleHost')
  assert.equal(kernelErrorKeyOf('UNKNOWN ACTION'), 'kernelErrorStaleHost')
  // 其它错误仍走通用提示,不要把所有故障都归咎于"没重启"。
  assert.equal(kernelErrorKeyOf('fetch failed'), 'kernelErrorHint')
  assert.equal(kernelErrorKeyOf(''), 'kernelErrorHint')
  assert.equal(kernelErrorKeyOf(undefined), 'kernelErrorHint')
})

test('配置:卸载推理内核为原地两步确认,不用 window.confirm;取消不卸载,确认后才 runtimeRemove', async () => {
  const confirmCalls = []
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  // 即使环境里存在 window.confirm,新实现也必须完全不用它;这里放一个会记账的替身。
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { confirm: (message) => { confirmCalls.push(message); return true } },
  })
  const ctx = await renderCard({
    payloads: {
      runtimeStatus: {
        ok: true, installed: true, supported: true, version: '1.2.3',
        dir: 'C:/rt', entry: 'C:/rt/index.js', job: null,
      },
      runtimeRemove: { ok: true, removed: true },
      models: { ok: true, dir: 'C:/models', mirror: '', rows: [], job: null, embedder: null },
    },
  })
  try {
    let tree = await openGroup(ctx, 'models')
    assert.ok(nodeBy(tree, 'data-kernel-action', 'remove') !== undefined, '已安装内核给卸载按钮')
    const statusCallsBefore = ctx.router.calls.filter((call) => call.action === 'runtimeStatus').length
    assert.ok(statusCallsBefore >= 1, '打开模型组后读取内核状态')

    // 第一次点击:只进入确认态,不调用原生 confirm,也不发 runtimeRemove。
    tree = await clickNode(ctx, nodeBy(tree, 'data-kernel-action', 'remove'))
    assert.equal(confirmCalls.length, 0, '绝不调用原生 window.confirm')
    assert.equal(ctx.router.calls.some((call) => call.action === 'runtimeRemove'), false, '第一次点击只进入确认态,不卸载')
    const hint = collectByProp(tree, 'data-kernel-confirm')[0]
    assert.ok(hint !== undefined, '原地展示卸载后果说明')
    assert.ok(collectText(hint).join('').includes('kernelRemoveConfirm'), '后果说明走词典')
    const confirmButton = nodeBy(tree, 'data-kernel-action', 'remove-confirm')
    const cancelButton = nodeBy(tree, 'data-kernel-action', 'remove-cancel')
    assert.ok(confirmButton !== undefined && cancelButton !== undefined, '确认态给出确认/取消')
    assert.equal(collectByProp(tree, 'data-kernel-action').some((node) => node.props['data-kernel-action'] === 'remove'), false, '确认态里原卸载按钮被替换')

    // 取消:不发请求,回到原按钮。
    tree = await clickNode(ctx, cancelButton)
    assert.equal(ctx.router.calls.some((call) => call.action === 'runtimeRemove'), false, '取消不卸载')
    assert.equal(collectByProp(tree, 'data-kernel-confirm').length, 0, '取消后收起确认条')
    assert.ok(nodeBy(tree, 'data-kernel-action', 'remove') !== undefined, '取消后回到卸载按钮')

    // 再点卸载并确认:这时才发 runtimeRemove;成功后重新读取状态并给反馈。
    tree = await clickNode(ctx, nodeBy(tree, 'data-kernel-action', 'remove'))
    assert.equal(ctx.router.calls.some((call) => call.action === 'runtimeRemove'), false, '第二次首点同样只进入确认态')
    tree = await clickNode(ctx, nodeBy(tree, 'data-kernel-action', 'remove-confirm'))
    assert.equal(ctx.router.calls.filter((call) => call.action === 'runtimeRemove').length, 1, '确认后调用 runtimeRemove 一次')
    assert.equal(confirmCalls.length, 0, '全程没有调用原生 window.confirm')
    const note = collectByProp(tree, 'data-kernel-note').find((node) => node.props['data-kernel-note'] === 'ok')
    assert.ok(note !== undefined, '卸载成功给 role=status 反馈')
    assert.ok(collectText(note).join('').includes('kernelRemoved'))
    const statusCallsAfter = ctx.router.calls.filter((call) => call.action === 'runtimeStatus').length
    assert.ok(statusCallsAfter > statusCallsBefore, '卸载后重新读取内核状态(轮询状态机保留)')
    // 词典双语都有新确认文案。
    for (const dict of [zhConfig, enConfig]) {
      assert.equal(typeof dict.kernelRemoveConfirm, 'string')
      assert.equal(typeof dict.kernelRemoveConfirmOk, 'string')
    }
  } finally {
    ctx.restore()
    if (previousWindow === undefined) delete globalThis.window
    else Object.defineProperty(globalThis, 'window', previousWindow)
  }
})

test('本地模型面板显示「当前推理」:GPU/CPU 与维度来自宿主快照,缺字段就不渲染', async () => {
  // 用户装了 605 MB 模型却不知道自己在 CPU 上跑、也不知道 GPU 生效没有——
  // 这行就是补这个洞。反过来,快照里没有的字段一个都不许猜(猜错的 GPU 标签更害人)。
  const withInfo = await renderCard({
    payloads: {
      models: {
        ok: true,
        dir: 'C:/models',
        mirror: '',
        rows: [],
        job: null,
        embedder: { kind: 'local', status: 'ready', backend: 'gpu', devices: ['RTX 4090'], dimension: 1024, model: 'bge-m3-q8', failure: '' },
      },
    },
  })
  const opened = await openGroup(withInfo, 'models')
  const line = collectByProp(opened, 'data-embedder-line').at(0)
  assert.ok(line, '有快照时必须渲染这一行')
  const text = collectText(line).join('')
  // 测试里 t 是恒等函数,所以断言看到的是键名;真正给人看的是 i18n 里的"GPU / 维"。
  assert.match(text, /modelEmbedderLabel/)
  assert.match(text, /modelBackendGpu/)
  assert.doesNotMatch(text, /modelBackendCpu/, 'GPU 后端不该同时渲染 CPU 标签')
  assert.match(text, /1024/)
  assert.match(text, /bge-m3-q8/)

  const noInfo = await renderCard({
    payloads: { models: { ok: true, dir: 'C:/models', mirror: '', rows: [], job: null, embedder: null } },
  })
  const opened2 = await openGroup(noInfo, 'models')
  assert.equal(collectByProp(opened2, 'data-embedder-line').length, 0, '没有快照就不该渲染空行')
})

test('双后端:两路各显示一段,内置那路的 GPU/CPU 标签来自 lanes.local.backend(不读顶层)', async () => {
  // 双后端时 describe() 的顶层字段恒取自公开首选路(外部端点):backend 为空、model 是外部模型。
  // 面板若仍只读顶层,内置那一路"跑在 CPU 还是 GPU"就从界面上消失——本用例锁住 lanes 分支。
  const dual = await renderCard({
    payloads: {
      models: {
        ok: true,
        dir: 'C:/models',
        mirror: '',
        rows: [],
        job: null,
        embedder: {
          kind: 'local',
          status: 'unknown',
          backend: '',
          devices: [],
          dimension: 1024,
          model: 'text-embedding-3-small',
          failure: '',
          lanes: {
            local: { model: 'bge-m3-q8', backend: 'cpu', devices: [], dimension: 1024, status: 'ready', failure: '' },
            external: { model: 'text-embedding-3-small', backend: '', devices: [], dimension: 1024, status: 'unknown', failure: '' },
          },
          active: [
            { kind: 'local', backend: 'cpu', dimension: 1024, model: 'bge-m3-q8' },
            { kind: 'external', backend: '', dimension: 1024, model: 'text-embedding-3-small' },
          ],
        },
      },
    },
  })
  try {
    const opened = await openGroup(dual, 'models')
    const line = collectByProp(opened, 'data-embedder-line').at(0)
    assert.ok(line, '双路快照必须渲染这一行')
    const value = collectByProp(line, 'key').find((node) => node.props.key === 'value')
    assert.ok(value, '这一行有值的那一段')
    const segments = collectText(value).join('').split(' | ')
    assert.equal(segments.length, 2, '双路恰好两段(内置 | 外部)')

    const [local, external] = segments
    assert.match(local, /modelLaneLocal modelBackendCpu/, '内置段:路名 + CPU(来自 lanes.local.backend)')
    assert.match(local, /1024 modelDimUnit/)
    assert.match(local, /bge-m3-q8/)
    assert.doesNotMatch(local, /text-embedding-3-small/, '内置段不许混进外部模型名')
    assert.match(external, /modelLaneExternal/, '外部段有路名')
    assert.match(external, /text-embedding-3-small/)
    assert.doesNotMatch(external, /modelBackendCpu|modelBackendGpu/, '外部端点没有 GPU/CPU 可言,不许猜一个标签')
    assert.match(collectText(line).join(''), /modelEmbedderLabel/)
  } finally {
    dual.restore()
  }

  // 缺字段仍不猜:lanes 里没有 backend / dimension / status 时,只显示确定存在的路名与模型名。
  const bare = await renderCard({
    payloads: {
      models: {
        ok: true,
        dir: 'C:/models',
        mirror: '',
        rows: [],
        job: null,
        embedder: {
          kind: 'local',
          status: 'unknown',
          backend: '',
          devices: [],
          dimension: null,
          model: 'text-embedding-3-small',
          failure: '',
          lanes: {
            local: { model: 'bge-m3-q8' },
            external: { model: 'text-embedding-3-small' },
          },
          active: [],
        },
      },
    },
  })
  try {
    const opened = await openGroup(bare, 'models')
    const line = collectByProp(opened, 'data-embedder-line').at(0)
    assert.ok(line, '只有路名/模型名时这一行仍要渲染(两路都在是事实)')
    const value = collectByProp(line, 'key').find((node) => node.props.key === 'value')
    const segments = collectText(value).join('').split(' | ')
    assert.deepEqual(segments, ['modelLaneLocal · bge-m3-q8', 'modelLaneExternal · text-embedding-3-small'],
      '缺字段只少显示一段,不补值')
    assert.doesNotMatch(segments.join(' '), /null|undefined|NaN/, '不许把 JS 值漏到界面上')
  } finally {
    bare.restore()
  }
})

// ── 本地模型行:校验失败后必须能就地「重新下载」 ───────────────────────────
test('本地模型:校验失败后就地给出「重新下载」,点击真的再发一次 modelDownload', async () => {
  const modelRow = {
    id: 'fake-model',
    label: '假模型（测试注入）',
    file: 'fake-model.gguf',
    bytes: 47,
    dim: 8,
    contextSize: 64,
    license: 'MIT',
    note: '测试用的几十字节假条目',
    installed: true,
    path: 'C:/models/fake-model.gguf',
  }
  const ctx = await renderCard({
    payloads: {
      models: { ok: true, dir: 'C:/models', mirror: '', rows: [modelRow], job: null, embedder: null },
      // 宿主半校验失败时回 body.ok=false → api() 抛错,面板的 catch 分支要点亮重下入口。
      modelVerify: { ok: false, error: '校验和不符(实际 deadbeef…)' },
      modelDownload: { ok: true, started: true, id: 'fake-model' },
    },
  })
  try {
    // 「本地模型」组默认收起:展开后 LocalModels 才挂载并拉清单。
    await openGroup(ctx, 'models')
    const modelActions = () => collectByProp(ctx.tree(), 'data-model-action');
    const byAction = (name) => modelActions().find((node) => node.props['data-model-action'] === name);

    const verifyButton = byAction('verify')
    assert.ok(verifyButton !== undefined, '已安装行要有「校验」按钮')
    assert.equal(byAction('redownload'), undefined, '没校验失败前不该出现「重新下载」')

    await clickNode(ctx, verifyButton)
    assert.ok(ctx.router.calls.some((call) => call.action === 'modelVerify' && call.body.id === 'fake-model'),
      '点「校验」应发出 modelVerify')
    const redownload = byAction('redownload')
    // 旧实现:校验失败只在行内挂一条红字,没有任何重下入口,用户只能自己去目录删文件。
    assert.ok(redownload !== undefined, '校验失败后必须出现「重新下载」')
    assert.equal(redownload.props['data-model-id'], 'fake-model')
    assert.deepEqual(collectText(redownload), ['modelRedownload'], '按钮文案走词典(中英都有这条 key)')
    // 「已安装」和「校验失败」要同时可见:文件在、大小对、内容错,这三件事都得让用户知道。
    const row = collectByProp(ctx.tree(), 'data-model-row').find((node) => node.props['data-model-row'] === 'fake-model')
    assert.match(collectText(row).join(' '), /modelVerifyFailed/)

    // 重新下载会删掉现有文件:第一次点击只原地进入两步确认态,不发 modelDownload。
    let tree = await clickNode(ctx, redownload)
    assert.equal(ctx.router.calls.some((call) => call.action === 'modelDownload'), false, '第一次点击只进入确认态,不开始下载')
    const confirmHint = collectByProp(tree, 'data-model-confirm').find((node) => node.props['data-model-confirm'] === 'redownload')
    assert.ok(confirmHint !== undefined, '原地展示重新下载的后果说明')
    assert.equal(confirmHint.props['data-model-id'], 'fake-model')
    assert.match(collectText(confirmHint).join(''), /modelRedownloadConfirm/, '后果文案走词典')
    const confirmButton = byAction('redownload-confirm')
    const cancelButton = byAction('redownload-cancel')
    assert.ok(confirmButton !== undefined, '确认态给出确认按钮')
    assert.ok(cancelButton !== undefined, '确认态给出取消按钮')
    // 取消:不下载,回到常态按钮。
    tree = await clickNode(ctx, cancelButton)
    assert.equal(ctx.router.calls.some((call) => call.action === 'modelDownload'), false, '取消不下载')
    assert.equal(collectByProp(tree, 'data-model-confirm').length, 0, '取消后收起确认条')
    assert.ok(byAction('redownload') !== undefined, '取消后回到「重新下载」按钮')
    // 再次点击并确认:才真的发下载请求。
    tree = await clickNode(ctx, byAction('redownload'))
    assert.equal(ctx.router.calls.some((call) => call.action === 'modelDownload'), false, '再次点击仍只进入确认态')
    tree = await clickNode(ctx, byAction('redownload-confirm'))
    const downloadCall = ctx.router.calls.find((call) => call.action === 'modelDownload')
    assert.ok(downloadCall !== undefined, '确认后才真的发下载请求')
    assert.equal(downloadCall.body.id, 'fake-model')
    // 已经开始重下:坏文件正在被替换,按钮不该留在界面上让人重复点。
    assert.equal(byAction('redownload'), undefined, '重下开始后收起「重新下载」')
    assert.equal(collectByProp(ctx.tree(), 'data-model-confirm').length, 0, '确认后收起确认条')
  } finally {
    ctx.restore()
  }

  // 词典中英都要有:面板文案靠 t() 取,漏一边就会在对应语言下显示 key。
  for (const dict of [zhConfig, enConfig]) {
    assert.equal(typeof dict.modelRedownload, 'string')
    assert.ok(dict.modelRedownload.length > 0)
    assert.equal(typeof dict.modelRedownloadHint, 'string')
    assert.equal(typeof dict.modelRedownloadConfirm, 'string')
    assert.equal(typeof dict.modelRedownloadConfirmOk, 'string')
  }
})

// ── 本地模型:「使用这个模型」只有写入真的成功才提示已填入 ──────────────────
test('本地模型:设置写入被拒绝时不提示「已填入」,成功时才提示', async () => {
  const modelRow = {
    id: 'fake-model',
    label: '测试模型',
    file: 'fake-model.gguf',
    bytes: 47,
    dim: 8,
    contextSize: 64,
    license: 'MIT',
    note: '',
    installed: true,
    path: 'C:/models/fake-model.gguf',
  }
  const models = { ok: true, dir: 'C:/models', mirror: '', rows: [modelRow], job: null, embedder: null };
  const clickUse = async (ctx) => {
    await openGroup(ctx, 'models')
    const use = collectByProp(ctx.tree(), 'data-model-action').find((node) => node.props['data-model-action'] === 'use')
    assert.ok(use !== undefined, '已安装行要有「使用这个模型」')
    return clickNode(ctx, use)
  }

  // 宿主拒绝(mutate 返回 false):旧实现把 setError() 的 undefined 当成"不是 false",
  // 界面照样提示"已填入,正在热重建"——这里必须只剩失败横幅。
  const rejected = await renderCard({ reject: true, payloads: { models } })
  try {
    const tree = await clickUse(rejected)
    const texts = collectText(tree)
    assert.equal(texts.includes('modelUseDone'), false, '写入失败不得提示已填入')
    assert.ok(texts.includes('configWriteFailed'), '失败要如实显示(写入通道统一报错)')
  } finally {
    rejected.restore()
  }

  // 写入成功:才给成功反馈
  const accepted = await renderCard({ payloads: { models } })
  try {
    const tree = await clickUse(accepted)
    assert.ok(collectText(tree).includes('modelUseDone'), '宿主接受后提示已填入')
  } finally {
    accepted.restore()
  }
})

test('配置:工具输出存法的下拉显示词典文案,不把 summary / head 枚举直接上屏', async () => {
  const ctx = await renderCard()
  try {
    const tree = ctx.tree()
    const select = collectByProp(tree, 'data-select').find((node) => node.props['data-select'] === 'toolOutputStorage')
    assert.ok(select !== undefined, '写入组默认展开,存法下拉在')
    const labels = collectText(select)
    assert.deepEqual(labels, ['cfgToolOutputSummary', 'cfgToolOutputHead'], '候选显示走词典')
    assert.equal(labels.includes('summary') || labels.includes('head'), false, '不再直接打印内部枚举')
    for (const dict of [zhConfig, enConfig]) {
      assert.equal(typeof dict.cfgToolOutputSummary, 'string')
      assert.equal(typeof dict.cfgToolOutputHead, 'string')
    }
  } finally {
    ctx.restore()
  }
})

// ── 运行日志已移入「审计 → 运行日志」子视图:配置页不再渲染/拉取 ──────────────
test('配置页:不再渲染运行日志面板,也不在配置页拉取 log 动作(日志归审计页)', async () => {
  const logPath = 'A:/dsh/neural-mind.log'
  const logLine = 'memory: 启动失败,记忆插件未生效: tools boom'
  const ctx = await renderCard({
    overview: { data: { log: { path: logPath, rotatedPath: logPath + '.1', maxBytes: 2097152 } } },
    payloads: { log: { ok: true, available: true, path: logPath, limit: 200, lines: [logLine] } },
  })
  try {
    let tree = ctx.tree()
    // 默认展开的组、全部展开后都不能再出现运行日志面板/路径/旧 action。
    for (const state of [tree, await clickNode(ctx, nodeBy(tree, 'data-action', 'expand'))]) {
      const texts = collectText(state)
      assert.equal(texts.includes(logPath), false, '配置页不再显示日志路径')
      assert.equal(texts.includes('cfgLogTitle'), false, '配置页不再有运行日志标题')
      assert.equal(collectByProp(state, 'data-action').some((node) => ['copy-log-path', 'view-log'].includes(node.props['data-action'])), false,
        '配置页不再有日志复制/查看按钮')
    }
    assert.equal(ctx.router.calls.some((call) => call.action === 'log'), false, '配置页不请求 log 动作')
    // 旧配置词典里的 cfgLog* 已移除,日志文案改由审计词典(auLog*)负责。
    for (const dict of [zhConfig, enConfig]) {
      assert.equal('cfgLogTitle' in dict, false)
      assert.equal('cfgLogHint' in dict, false)
    }
  } finally {
    ctx.restore()
  }
})

test('本地模型:重排模型行写入 rerank 路径并打开开关，不误写进 embedding 路径/分组键，也不显示假维度', async () => {
  const rerankRow = {
    id: 'bge-reranker-v2-m3-q8',
    kind: 'rerank',
    label: 'bge-reranker-v2-m3（本地重排，可选）',
    file: 'bge-reranker-v2-m3-Q8_0.gguf',
    bytes: 635676416,
    dim: 0,
    contextSize: 1024,
    license: 'Apache-2.0',
    note: '可选本地重排',
    installed: true,
    path: 'C:/models/bge-reranker-v2-m3-Q8_0.gguf',
  }
  const embedRow = {
    id: 'bge-m3-q8', kind: 'embedding', label: 'bge-m3', file: 'bge-m3-Q8_0.gguf', bytes: 634553760,
    dim: 1024, contextSize: 8192, license: 'MIT', note: '向量模型', installed: true, path: 'C:/models/bge-m3-Q8_0.gguf',
  }
  const ctx = await renderCard({
    payloads: { models: { ok: true, dir: 'C:/models', mirror: '', rows: [embedRow, rerankRow], job: null, embedder: null } },
  })
  try {
    await openGroup(ctx, 'models')
    const rerankNode = () => collectByProp(ctx.tree(), 'data-model-row').find((node) => node.props['data-model-row'] === rerankRow.id)
    const rerankText = collectText(rerankNode()).join(' ')
    assert.match(rerankText, /635\.7 MB|635\.68 MB|635\.6 MB|635676416|modelSize/, '大小照常展示')
    assert.doesNotMatch(rerankText, /modelDims|0 维|0-dim/, '交叉编码器不展示向量维度')
    const useRerank = collectByProp(rerankNode(), 'data-model-action').find((node) => node.props['data-model-action'] === 'use')
    assert.ok(useRerank !== undefined, '已安装的重排模型可被设为当前重排模型')
    const useEmbed = collectByProp(ctx.tree(), 'data-model-row')
      .find((node) => node.props['data-model-row'] === embedRow.id)
    assert.ok(useEmbed !== undefined, '嵌入模型行仍照常渲染')

    await clickNode(ctx, useRerank)
    const rerankMutation = ctx.mutations.flat()
    assert.ok(rerankMutation.some((op) => op.op === 'set' && op.path.join('.') === 'rerank.modelPath' && op.value === rerankRow.path), '写入重排模型路径')
    assert.ok(rerankMutation.some((op) => op.op === 'set' && op.path.join('.') === 'rerank.enabled' && op.value === true), '同时打开重排开关')
    assert.equal(rerankMutation.some((op) => op.path.join('.').startsWith('semanticSearch.')), false, '绝不把重排模型写成向量模型')
    assert.ok(collectText(ctx.tree()).includes('modelUseRerankDone'), '成功反馈用重排专属文案')
    assert.equal(ctx.state.value.rerank?.modelPath, rerankRow.path, '配置已保存路径')
    // 再次打开同一路径时重排行显示「已在使用」，按钮禁用。
    const useAgain = collectByProp(rerankNode(), 'data-model-action').find((node) => node.props['data-model-action'] === 'use')
    assert.equal(useAgain.props.disabled, true, '已是当前重排模型时按钮禁用')
    assert.ok(collectText(rerankNode()).includes('modelInUse'))
  } finally {
    ctx.restore()
  }
})

// ── 配置词典:内置模型/外部端点双路并存等说明必须与实现一致 ──────────────────
test('配置词典:内置模型文案与双路实现一致(中英文),过期日界/镜像说明同步,旧攒批文案已移除', () => {
  // 实现(lib/embed-route.js):双路并存——公开工作区外部优先并同时写内置、外部失败回落内置、隐私工作区只走内置。
  const zhLocal = zhConfig.f_localModelPath_desc
  for (const needle of ['并存', '公开工作区', '外部优先', '同时写入内置', '隐私工作区只走内置', '回落内置', '清空 baseUrl']) {
    assert.ok(zhLocal.includes(needle), `zh f_localModelPath_desc 缺「${needle}」: ${zhLocal}`)
  }
  assert.doesNotMatch(zhLocal, /不再看/, '旧文案说填了内置模型就不再使用 baseUrl,与双路实现相反')
  const enLocal = enConfig.f_localModelPath_desc
  for (const needle of ['coexist', 'public', 'external', 'built-in', 'private', 'clear baseUrl and modelId']) {
    assert.ok(enLocal.toLowerCase().includes(needle.toLowerCase()), `en f_localModelPath_desc 缺「${needle}」: ${enLocal}`)
  }
  assert.doesNotMatch(enLocal, /ignored/i, '英文旧文案同样说 baseUrl is ignored')
  assert.doesNotMatch(zhConfig.f_baseUrl_desc, /留空 = 不召回/, '双路下 baseUrl 留空只关外部路,不是不召回')

  // 攒批轮数配置已随旧提炼管线移除:中英文词典都不再保留该字段的标签/说明。
  for (const [lang, dict] of [['zh', zhConfig], ['en', enConfig]]) {
    assert.equal(Object.hasOwn(dict, 'f_extractBatchTurns'), false, `${lang} 仍残留 extractBatchTurns 标签文案`)
    assert.equal(Object.hasOwn(dict, 'f_extractBatchTurns_desc'), false, `${lang} 仍残留 extractBatchTurns 说明文案`)
  }

  // 自定义下载镜像后只用该镜像,不再自动回退官方或内置镜像。
  for (const [lang, dict] of [['zh', zhConfig], ['en', enConfig]]) {
    assert.match(dict.f_modelMirror_desc, lang === 'zh' ? /自定义镜像/ : /custom mirror/, `${lang} 缺少自定义镜像说明`)
    assert.match(dict.f_modelMirror_desc, lang === 'zh' ? /不再自动回退/ : /no automatic fallback/i, `${lang} 缺少不再自动回退说明`)
  }
  assert.match(zhConfig.f_modelMirror_desc, /只用该镜像/)
  assert.match(enConfig.f_modelMirror_desc, /only that mirror/i)
})

// ── 本地模型:服务端 corrupt 结论刷新后仍然生效 ──────────────────────────────
test('本地模型:刷新后按服务端 corrupt 字段仍显示校验失败与「重新下载」入口', async () => {
  const baseRow = {
    id: 'fake-model',
    label: '假模型（测试注入）',
    file: 'fake-model.gguf',
    bytes: 47,
    dim: 8,
    contextSize: 64,
    license: 'MIT',
    note: '测试用的几十字节假条目',
    installed: true,
    path: 'C:/models/fake-model.gguf',
  }
  const ctx = await renderCard({
    payloads: {
      models: { ok: true, dir: 'C:/models', mirror: '', rows: [{ ...baseRow, corrupt: true }], job: null, embedder: null },
      modelDownload: { ok: true, started: true, id: 'fake-model' },
    },
  })
  try {
    // 模拟刷新页面:组件内没有任何刚点校验留下的本地状态,只能靠服务端清单行的 corrupt。
    await openGroup(ctx, 'models')
    const rowOf = () => collectByProp(ctx.tree(), 'data-model-row').find((node) => node.props['data-model-row'] === 'fake-model')
    const action = (name) => collectByProp(ctx.tree(), 'data-model-action').find((node) => node.props['data-model-action'] === name)
    assert.ok(rowOf() !== undefined, '清单行已渲染')
    assert.match(collectText(rowOf()).join(' '), /modelVerifyFailed/, '刷新后服务端校验失败的结论不能丢')
    const redownload = action('redownload')
    assert.ok(redownload !== undefined, '刷新后仍要给出「重新下载」入口,不能只显示已安装/可使用')
    let tree = await clickNode(ctx, redownload)
    tree = await clickNode(ctx, collectByProp(tree, 'data-model-action').find((node) => node.props['data-model-action'] === 'redownload-confirm'))
    const downloadCall = ctx.router.calls.find((call) => call.action === 'modelDownload')
    assert.ok(downloadCall !== undefined, '确认后真的重新发起下载')
    assert.equal(downloadCall.body.id, 'fake-model')
  } finally {
    ctx.restore()
  }

  // 服务端说文件正常(corrupt:false):不显示失败,也不出现重新下载按钮。
  const clean = await renderCard({
    payloads: {
      models: { ok: true, dir: 'C:/models', mirror: '', rows: [{ ...baseRow, corrupt: false }], job: null, embedder: null },
    },
  })
  try {
    await openGroup(clean, 'models')
    const actions = collectByProp(clean.tree(), 'data-model-action').map((node) => node.props['data-model-action'])
    assert.equal(actions.includes('redownload'), false, '服务端标记正常时不出现重新下载')
    const row = collectByProp(clean.tree(), 'data-model-row').find((node) => node.props['data-model-row'] === 'fake-model')
    assert.doesNotMatch(collectText(row).join(' '), /modelVerifyFailed/)
  } finally {
    clean.restore()
  }
})

test('本地模型:校验通过后服务端 corrupt 结论同步为正常,失败徽标与重新下载入口收起', async () => {
  let corrupt = true
  const baseRow = {
    id: 'fake-model',
    label: '假模型（测试注入）',
    file: 'fake-model.gguf',
    bytes: 47,
    dim: 8,
    contextSize: 64,
    license: 'MIT',
    note: '测试用的几十字节假条目',
    installed: true,
    path: 'C:/models/fake-model.gguf',
  }
  const ctx = await renderCard({
    payloads: {
      // 服务端状态:初始是校验失败;校验通过后下一次 models 清单会给出 corrupt:false。
      models: () => ({ ok: true, dir: 'C:/models', mirror: '', rows: [{ ...baseRow, corrupt }], job: null, embedder: null }),
      modelVerify: () => {
        corrupt = false
        return { ok: true }
      },
    },
  })
  try {
    await openGroup(ctx, 'models')
    const action = (name) => collectByProp(ctx.tree(), 'data-model-action').find((node) => node.props['data-model-action'] === name)
    assert.ok(action('redownload') !== undefined, '刷新后初始状态是校验失败')
    await clickNode(ctx, action('verify'))
    assert.ok(ctx.router.calls.some((call) => call.action === 'modelVerify'), '点校验会请求 modelVerify')
    const row = collectByProp(ctx.tree(), 'data-model-row').find((node) => node.props['data-model-row'] === 'fake-model')
    assert.doesNotMatch(collectText(row).join(' '), /modelVerifyFailed/, '校验通过后收起失败徽标(服务端结论要同步)')
    assert.equal(action('redownload'), undefined, '校验通过后收起重新下载入口')
    assert.ok(collectText(ctx.tree()).includes('modelVerifyOk'), '通过结论照常提示')
  } finally {
    ctx.restore()
  }
})
