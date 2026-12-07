/**
 * 画像 / 身份卡 & SOUL 面板(v1.15 ui-persona)契约测试。
 *
 * 覆盖面从归档的旧客户端测试(`.scratch/ui-redesign/legacy-client-tests.mjs`)移植:
 *  - SOUL 回滚二次确认(卡片内 + 覆盖层内两条路径)、编辑覆盖层、diff、提议采纳/忽略;
 *  - 总开关关闭时「允许自改」置灰且点击无效、总开关关闭时「编辑」仍可用;
 *  - 画像加载/保存/放弃修改/脏标记/重新加载互斥、空态与错误态;
 *  - 身份卡(§17):挂载即拉 / 脏标记与重新加载互斥 / 保存后重拉 / 空态引导 /
 *    缺文件警告(仅显式配置 identityFile)/ truncated 禁存 / 错误重试 / 英文无 CJK。
 * 断言一律用 `t` 返回 key 的方式,不对中文文案做断言。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  loadClientFactory, createHarness, collectText, collectByProp, findByText, makeFetchRouter,
} from './helpers-client.mjs'
import { SOUL_FIELDS } from '../lib/client/soul-card.js'
import { en as enPersona } from '../lib/client/i18n/persona.js'

const PROFILE_CONTENT = '## 本人\n- 偏好简短回答\n'
const SOUL_CONTENT = '示例人格\n- 先给结论\n'

/** 画像响应夹具(字段形状见 lib/api.js 的 profileSnapshot)。 */
const profileFixture = (over = {}) => ({
  ok: true,
  path: 'C:/Users/x/neural-mind-profile.md',
  content: PROFILE_CONTENT,
  chars: PROFILE_CONTENT.length,
  truncated: false,
  injectionChars: 120,
  pollSeconds: 5,
  ...over,
})

/** 4 条历史版本:卡片只展示最近 3 版,覆盖层展示全部。 */
const HISTORY = [
  { id: 'soul_v4', ts: '2026-11-01T08:00:00.000Z', author: 'agent', reason: '自动改写', before: 10, after: 12 },
  { id: 'soul_v3', ts: '2026-10-30T08:00:00.000Z', author: 'user', reason: '设置页编辑', before: 8, after: 10 },
  { id: 'soul_v2', ts: '2026-10-28T08:00:00.000Z', author: 'external', reason: '导入', before: 0, after: 8 },
  { id: 'soul_v1', ts: '2026-10-27T08:00:00.000Z', author: 'user', reason: '首版', before: 0, after: 0 },
]

/** SOUL 响应夹具(字段形状见 lib/api.js 的 soul 动作)。 */
const soulFixture = (over = {}) => ({
  ok: true,
  path: 'C:/Users/x/SOUL.md',
  content: SOUL_CONTENT,
  chars: SOUL_CONTENT.length,
  maxChars: 2000,
  enabled: true,
  selfEditEnabled: true,
  dailyUsed: 1,
  dailyBudget: 5,
  persisted: true,
  lastVersion: { ts: '2026-11-01T08:00:00.000Z', author: 'agent' },
  history: HISTORY,
  proposals: [],
  ...over,
})

/** 可重放的 configForms controller 替身:mutate 立即改写快照,便于断言开关状态跟着变。 */
function createConfigForm(initialValue = {}) {
  let snapshot = {
    status: 'ready',
    value: { ...initialValue },
    user: { ...initialValue },
    revision: 1,
    writable: true,
  }
  const mutations = []
  // 真订阅:soul-card 走 useSyncExternalStore;notify 之后无需测试手动 rerender。
  const listeners = new Set()
  const notify = () => { for (const listener of [...listeners]) listener() }
  return {
    mutations,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    getSnapshot: () => snapshot,
    mutate: (ops) => {
      mutations.push(ops)
      const nextValue = { ...snapshot.value }
      for (const op of ops) {
        if (op.op === 'set') nextValue[op.path.join('.')] = op.value
        else delete nextValue[op.path.join('.')]
      }
      snapshot = { ...snapshot, value: nextValue, revision: snapshot.revision + 1 }
      notify()
      return Promise.resolve(true)
    },
    /** 模拟宿主推来一份新快照(不经过本组件的写入路径)。 */
    push: (next) => {
      snapshot = { ...snapshot, ...next, revision: snapshot.revision + 1 }
      notify()
    },
  }
}

/**
 * 直接挂载单个面板(不走整页):冻结 props 为 `{ t, form, overview, refreshKey, onNavigate }`。
 * 返回句柄里 `render()` = 重新渲染并取最新树,`calls` = 后端调用序列。
 */
async function mountPanel(file, exportName, options = {}) {
  const def = await loadClientFactory()
  const harness = createHarness()
  def.factory(() => harness.react)
  const mod = await import(`../lib/client/${file}.js`)
  const component = mod[exportName]
  assert.equal(typeof component, 'function', `${file} 需导出 ${exportName}`)
  const router = makeFetchRouter(options.payloads ?? {})
  const previousFetch = globalThis.fetch
  globalThis.fetch = router.fetch
  const form = options.form ?? createConfigForm(options.formValue ?? { soulEnabled: true, soulSelfEditEnabled: true })
  const props = {
    t: options.t ?? ((key) => key),
    form,
    overview: null,
    refreshKey: 0,
    onNavigate: options.onNavigate,
  }
  // 以「元素节点」挂载而不是直接调用组件:harness 只在函数组件节点上重置 hooks 游标。
  harness.mount(() => harness.react.createElement(component, props))
  await harness.settle(options.settleRounds ?? 4)
  return {
    harness,
    form,
    calls: router.calls,
    render: () => harness.rerender(),
    restore: () => { globalThis.fetch = previousFetch },
  }
}

const actionsOf = (calls) => calls.map((call) => call.action)
const hasText = (texts, key) => texts.some((text) => String(text).includes(key))

/** 按类名找元素(组合组件的 children 在 props 里,按 className 精确分词匹配)。 */
function nodesByClass(tree, name) {
  return collectByProp(tree, 'className').filter((node) =>
    typeof node.props.className === 'string' && node.props.className.split(' ').includes(name))
}

/** 找文案为 key 的按钮(t 返回 key 时,按钮的 children 里就有这个字符串)。 */
function buttonByText(tree, key) {
  const node = findByText(tree, key).find((candidate) => typeof candidate.props.onClick === 'function')
  if (node === undefined) throw new Error(`找不到按钮:${key}`)
  return node
}

/** 用英文词典渲染(替换 {name} 占位):用来断言英文界面里不出现中文。 */
function enT(key, vars) {
  let text = enPersona[key] ?? key
  for (const [name, value] of Object.entries(vars ?? {})) text = text.replaceAll(`{${name}}`, String(value))
  return text
}

// ══ 画像 ProfileCard ═══════════════════════════════════════════════════════

test('画像:挂载即拉 profile,头部元信息与等宽编辑器就位', async () => {
  const panel = await mountPanel('profile-card', 'ProfileCard', { payloads: { profile: profileFixture() } })
  try {
    const tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['profile'], '挂载即拉一次画像文件')
    const texts = collectText(tree)
    for (const key of ['profileTitle', 'profileHint', 'profileSave', 'profileReload', 'perPoll', 'perInjected', 'perLimit']) {
      assert.ok(texts.includes(key), `缺少文案 ${key}`)
    }
    for (const key of ['profileChars', 'C:/Users/x/neural-mind-profile.md']) {
      assert.ok(hasText(texts, key), `缺少元信息 ${key}`)
    }
    assert.ok(hasText(texts, `${PROFILE_CONTENT.length} profileChars`), '字符数取文件实际长度,不是占位符')
    assert.ok(hasText(texts, '20000'), '字符上限提示')
    const area = collectByProp(tree, 'spellCheck')[0]
    assert.equal(area.props.value, PROFILE_CONTENT, '文本框内容 = 文件内容')
    assert.ok(String(area.props.className).includes('mem-profile-text'), '画像编辑器保持旧类名(块级撑宽)')
    assert.equal(texts.includes('profileDirty'), false, '未改 → 无脏标记')
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, true, '未改 → 保存禁用')
    assert.notEqual(buttonByText(tree, 'profileReload').props.disabled, true, '未改 → 可重新加载')
    assert.equal(findByText(tree, 'profileUndo').length, 0, '未改 → 不显示放弃按钮')
  } finally {
    panel.restore()
  }
})

test('画像:改动出现脏标记,重新加载被禁用,放弃修改回到文件内容', async () => {
  const panel = await mountPanel('profile-card', 'ProfileCard', { payloads: { profile: profileFixture() } })
  try {
    let tree = panel.render()
    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: '## 本人\n- 新内容\n' } })
    tree = panel.render()
    let texts = collectText(tree)
    assert.ok(texts.includes('profileDirty'), '改过 → 脏标记')
    assert.equal(buttonByText(tree, 'profileReload').props.disabled, true, '有未保存修改时禁止重载')
    assert.equal(buttonByText(tree, 'profileReload').props.title, 'profileReloadBlocked', '给出禁止重载的原因')
    assert.notEqual(buttonByText(tree, 'profileSave').props.disabled, true, '有修改 → 可保存')
    assert.ok(findByText(tree, 'profileUndo').length > 0, '提供放弃修改入口')

    buttonByText(tree, 'profileUndo').props.onClick()
    tree = panel.render()
    texts = collectText(tree)
    assert.equal(texts.includes('profileDirty'), false, '放弃修改后回到未脏状态')
    assert.equal(collectByProp(tree, 'spellCheck')[0].props.value, PROFILE_CONTENT, '文本框恢复文件内容')
    assert.deepEqual(actionsOf(panel.calls), ['profile'], '放弃修改只改本地草稿,不调后端')
  } finally {
    panel.restore()
  }
})

test('画像:保存调 profileSave 并带草稿内容,保存后脏标记消失', async () => {
  const payloads = {
    profile: profileFixture(),
    profileSave: { ok: true, path: 'C:/Users/x/neural-mind-profile.md', chars: 12 },
  }
  const panel = await mountPanel('profile-card', 'ProfileCard', { payloads })
  try {
    let tree = panel.render()
    const nextContent = '## 本人\n- 新内容\n'
    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: nextContent } })
    tree = panel.render()
    buttonByText(tree, 'profileSave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    const saveCall = panel.calls.find((call) => call.action === 'profileSave')
    assert.ok(saveCall !== undefined, '保存走 profileSave')
    assert.equal(saveCall.body.content, nextContent, '保存把编辑器内容发到后端')
    assert.deepEqual(actionsOf(panel.calls), ['profile', 'profileSave'], '保存不额外拉取')
    assert.ok(collectText(tree).includes('profileSaved'), '显示已保存')
    assert.equal(collectText(tree).includes('profileDirty'), false, '保存后不再脏')
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, true, '无改动 → 保存又禁用')
  } finally {
    panel.restore()
  }
})

test('画像:重新加载重新拉取 profile(调用口径不变)', async () => {
  const panel = await mountPanel('profile-card', 'ProfileCard', { payloads: { profile: profileFixture() } })
  try {
    const tree = panel.render()
    buttonByText(tree, 'profileReload').props.onClick()
    await panel.harness.settle(4)
    assert.deepEqual(actionsOf(panel.calls), ['profile', 'profile'], '重新加载再拉一次画像文件')
  } finally {
    panel.restore()
  }
})

test('画像:读取失败显示错误横幅', async () => {
  const panel = await mountPanel('profile-card', 'ProfileCard', {
    payloads: { profile: new Error('画像文件读不到') },
  })
  try {
    const tree = panel.render()
    const texts = collectText(tree)
    assert.ok(texts.includes('commonError'), '错误横幅标题')
    assert.ok(texts.includes('画像文件读不到'), '错误原因如实展示')
    assert.ok(
      collectByProp(tree, 'role').some((node) => node.props.role === 'alert'),
      '错误用 alert 语义',
    )
  } finally {
    panel.restore()
  }
})

test('画像:未配置画像文件时给空态并引导去配置页', async () => {
  const navigated = []
  const panel = await mountPanel('profile-card', 'ProfileCard', {
    payloads: { profile: new Error('未配置 profileFile:L1 用户画像需要一个文件作为唯一真相源。') },
    formValue: { profileFile: '' },
    onNavigate: (tab) => navigated.push(tab),
  })
  try {
    const tree = panel.render()
    const texts = collectText(tree)
    assert.ok(texts.includes('perUnconfigured'), '未配置空态标题')
    assert.ok(texts.includes('profileNoFile'), '说明先去配置 profileFile')
    assert.equal(texts.includes('commonError'), false, '未配置走引导空态,不重复弹错误横幅')
    buttonByText(tree, 'perGoConfig').props.onClick()
    assert.deepEqual(navigated, ['config'], '空态按钮跳配置页签')
  } finally {
    panel.restore()
  }
})

test('画像:文件不存在时明确提示路径可能写错(不再装作空画像)', async () => {
  const panel = await mountPanel('profile-card', 'ProfileCard', {
    payloads: { profile: profileFixture({ exists: false, content: '', chars: 0 }) },
    // 把插值参数原样带出:默认 t 只返回 key,告警文案里的路径就看不见,断言会退化成
    // 「树里某处有这段路径」(元信息行也有),从而抓不到告警文案丢参数。
    t: (key, vars) => (vars?.path === undefined ? key : `${key}:${vars.path}`),
  })
  try {
    const tree = panel.render()
    const texts = collectText(tree)
    assert.ok(texts.includes('perMissingTitle'), 'R26:缺文件给警告标题')
    assert.ok(hasText(texts, 'perMissing:C:/Users/x/neural-mind-profile.md'), '告警文案里带具体路径')
    assert.equal(texts.includes('perTruncatedTitle'), false, '不是"被截断"场景,不串警告')
  } finally {
    panel.restore()
  }
})

test('画像:空文件提示还没有画像内容', async () => {
  const panel = await mountPanel('profile-card', 'ProfileCard', {
    payloads: { profile: profileFixture({ content: '', chars: 0 }) },
  })
  try {
    const tree = panel.render()
    assert.ok(collectText(tree).includes('profileEmpty'), '空内容提示')
    assert.equal(collectByProp(tree, 'spellCheck')[0].props.value, '', '编辑器为空')
  } finally {
    panel.restore()
  }
})

test('画像:文件被截断时保存禁用(防截断写回);草稿超上限仍提示', async () => {
  const panel = await mountPanel('profile-card', 'ProfileCard', {
    payloads: { profile: profileFixture({ truncated: true }) },
  })
  try {
    let tree = panel.render()
    assert.ok(collectText(tree).includes('perTruncatedTitle'), '载入被截断时给警告')
    // 改成"有改动"(dirty)状态:正常文件此时应可保存,但源文件超长必须禁用(R13a,防尾部丢失)
    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: '精简后的草稿' } })
    tree = panel.render()
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, true,
      '源文件超长 → 即使有改动也禁用保存(行为变化:后端同样会拒绝)')
    // 草稿超上限提示保留(输入态提示,不是拦截依据)
    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: 'x'.repeat(20_001) } })
    tree = panel.render()
    const texts = collectText(tree)
    assert.ok(texts.includes('perOverLimit'), '超上限提示')
    const charcount = collectByProp(tree, 'data-over')
      .find((node) => String(node.props.className ?? '').includes('per-charcount'))
    assert.ok(charcount !== undefined, '字符计数带 data-over')
    assert.equal(charcount.props['data-over'], 'true', '超限时标记超限')
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, true, '超长/截断时保存始终禁用')
  } finally {
    panel.restore()
  }
})

// ══ SOUL SoulCard ═════════════════════════════════════════════════════════

test('接缝:SOUL_FIELDS 仍是两个 volatile 设置字段且顺序不变', () => {
  assert.deepEqual(SOUL_FIELDS, ['soulEnabled', 'soulSelfEditEnabled'])
  assert.equal(SOUL_FIELDS.length, 2)
})

test('SOUL:挂载即拉 soul,头部元信息/预览/最近 3 版就位', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', { payloads: { soul: soulFixture() } })
  try {
    const tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '挂载即拉一次 SOUL')
    const texts = collectText(tree)
    for (const key of [
      'soulTitle', 'soulMaster', 'soulSelfEdit', 'soulPreviewTitle', 'soulEdit',
      'soulPreviewHint', 'soulRecentVersions', 'soulAllHistory', 'soulFootHint',
    ]) {
      assert.ok(texts.includes(key), `缺少文案 ${key}`)
    }
    for (const key of ['soulCharsUnit', 'soulTodayEdit', 'soulLastVersion', 'soulVersionCount', 'soulAuthorAgent']) {
      assert.ok(hasText(texts, key), `缺少元信息 ${key}`)
    }
    assert.ok(hasText(texts, '/ 2000'), '字符数 / 上限')
    assert.ok(hasText(texts, '1/5'), '今日自改预算')
    // 预览正文:整棵树里别处也可能出现同样的字,所以钉在预览容器(<pre>)本身上。
    const preview = collectByProp(tree, 'key').find((node) => node.type === 'pre' && node.props.key === 'p')
    assert.ok(preview !== undefined, '预览区有正文容器')
    assert.ok(hasText(collectText(preview), '示例人格'), '预览区展示 SOUL 正文')
    // 4 条历史只渲染最近 3 版
    assert.equal(nodesByClass(tree, 'mem-soul-v').length, 3, '卡片只渲染最近 3 版')
    assert.equal(texts.filter((text) => text === 'soulDiff').length, 3, '节奏一致的 diff 入口')
  } finally {
    panel.restore()
  }
})

test('SOUL:两个开关渲染当前值,点击写 configForms(自改 / 总开关)', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', { payloads: { soul: soulFixture() } })
  try {
    let tree = panel.render()
    let switches = collectByProp(tree, 'data-on')
    assert.equal(switches.length, 2, '总开关 + 允许自改两个开关')
    assert.deepEqual(switches.map((node) => node.props['data-on']), ['true', 'true'], '默认都开')

    switches[1].props.onClick()
    await panel.harness.tick()
    tree = panel.render()
    assert.deepEqual(panel.form.mutations[0], [{ op: 'set', path: ['soulSelfEditEnabled'], value: false }])
    switches = collectByProp(tree, 'data-on')
    assert.deepEqual(switches.map((node) => node.props['data-on']), ['true', 'false'], '自改开关状态跟着快照走')

    switches[0].props.onClick()
    await panel.harness.tick()
    assert.deepEqual(panel.form.mutations[1], [{ op: 'set', path: ['soulEnabled'], value: false }])
  } finally {
    panel.restore()
  }
})

test('SOUL:订阅 form 快照——宿主推来新开关值后不手动 rerender 也更新(订阅被顶掉就红)', async () => {
  const form = createConfigForm({ soulEnabled: true, soulSelfEditEnabled: true })
  const panel = await mountPanel('soul-card', 'SoulCard', { payloads: { soul: soulFixture() }, form })
  try {
    const switches = () => collectByProp(panel.harness.tree, 'data-on')
    assert.deepEqual(switches().map((node) => node.props['data-on']), ['true', 'true'], '初始都开')
    assert.ok(panel.harness.subscriptionCount() >= 1, '组件应订阅 form.subscribe')
    form.push({ value: { soulEnabled: false, soulSelfEditEnabled: true } })
    assert.deepEqual(switches().map((node) => node.props['data-on']), ['false', 'true'], '订阅回调触发重渲染后拿到新快照')
  } finally {
    panel.restore()
  }
})

test('SOUL:总开关关闭时「允许自改」置灰且点击无效(旧回归)', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: { soul: soulFixture() },
    formValue: { soulEnabled: false, soulSelfEditEnabled: true },
  })
  try {
    const tree = panel.render()
    const disabled = collectByProp(tree, 'data-disabled')
    assert.equal(disabled.length, 1, '只有自改开关带 data-disabled 标记')
    const selfSwitch = disabled[0]
    assert.equal(selfSwitch.props['data-disabled'], 'true', '总开关关掉 → 自改开关置灰')
    assert.equal(selfSwitch.props['aria-disabled'], 'true', '无障碍状态同步')
    assert.equal(selfSwitch.props.tabIndex, -1, '置灰后不可聚焦')
    assert.equal(selfSwitch.props.title, 'soulSelfEditDisabled', '带解释性 title')

    selfSwitch.props.onClick()
    await panel.harness.tick()
    assert.equal(panel.form.mutations.length, 0, '置灰后点击不改配置')

    const master = collectByProp(tree, 'data-on')[0]
    assert.equal(master.props['aria-label'], 'soulMaster', '总闸标签键仍是 soulMaster')
    assert.equal(master.props.title, 'soulMasterHint', '总闸带解释性 title')
    master.props.onClick()
    await panel.harness.tick()
    assert.deepEqual(panel.form.mutations[0], [{ op: 'set', path: ['soulEnabled'], value: true }], '总开关本身仍可点')
  } finally {
    panel.restore()
  }
})

test('SOUL:总开关关闭时「编辑」入口仍可用(用户通道不受限,旧回归)', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: { soul: soulFixture() },
    formValue: { soulEnabled: false, soulSelfEditEnabled: false },
  })
  try {
    let tree = panel.render()
    const edit = buttonByText(tree, 'soulEdit')
    assert.notEqual(edit.props.disabled, true, '「编辑」不得被总开关置灰')
    edit.props.onClick()
    tree = panel.render()
    assert.ok(collectText(tree).includes('soulEditorTitle'), '点击后编辑覆盖层照常打开')
    assert.equal(collectByProp(tree, 'spellCheck').length, 1, '编辑器就位')
  } finally {
    panel.restore()
  }
})

test('SOUL:回滚先二次确认;取消不调后端,确认后调 soulRollback 并刷新', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: { soul: soulFixture(), soulRollback: { ok: true, id: 'soul_v5', chars: 0 } },
  })
  try {
    let tree = panel.render()
    buttonByText(tree, 'soulRollback').props.onClick()
    tree = panel.render()
    assert.ok(collectText(tree).includes('soulConfirm'), '出现二次确认条')
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '未确认前不调后端')

    buttonByText(tree, 'soulCancel').props.onClick()
    tree = panel.render()
    assert.equal(collectText(tree).includes('soulConfirm'), false, '取消后确认条消失')
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '取消不调后端')

    buttonByText(tree, 'soulRollback').props.onClick()
    tree = panel.render()
    buttonByText(tree, 'soulConfirmOk').props.onClick()
    await panel.harness.settle(4)
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulRollback', 'soul'], '确认后回滚并重新拉取预览')
  } finally {
    panel.restore()
  }
})

test('SOUL:编辑覆盖层——超限提示、保存走 soulSave 后刷新并关闭', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: { soul: soulFixture(), soulSave: { ok: true, id: 'soul_v5', chars: 12 } },
  })
  try {
    let tree = panel.render()
    buttonByText(tree, 'soulEdit').props.onClick()
    tree = panel.render()
    const texts = collectText(tree)
    assert.ok(texts.includes('soulEditorTitle'), '覆盖层打开')
    assert.ok(texts.includes('soulEditorSub'), '说明保存会新增版本')
    assert.equal(collectByProp(tree, 'spellCheck').length, 1, '编辑器就位')

    let editor = collectByProp(tree, 'spellCheck')[0]
    editor.props.onChange({ target: { value: 'x'.repeat(2001) } })
    tree = panel.render()
    assert.ok(collectText(tree).includes('soulOverLimit'), '超上限提示')
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, true, '超上限禁止保存')
    const charcount = collectByProp(tree, 'data-over')
      .find((node) => String(node.props.className ?? '').includes('mem-charcount'))
    assert.equal(charcount.props['data-over'], 'true', '字符计数标红')

    editor = collectByProp(tree, 'spellCheck')[0]
    editor.props.onChange({ target: { value: '新的人格设定' } })
    tree = panel.render()
    buttonByText(tree, 'soulSave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    const saveCall = panel.calls.find((call) => call.action === 'soulSave')
    assert.equal(saveCall.body.content, '新的人格设定', '保存发出编辑器内容')
    assert.ok(hasText(collectText(tree), 'soulSaved'), '显示已保存')
    assert.equal(collectText(tree).includes('soulEditorTitle'), false, '保存后覆盖层关闭')
    assert.deepEqual(actionsOf(panel.calls).slice(-2), ['soulSave', 'soul'], '保存后重新拉取预览')
  } finally {
    panel.restore()
  }
})

test('SOUL:编辑覆盖层是对话框(role/aria-modal)、打开聚焦、关闭还原焦点;Esc / 遮罩按脏判定', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', { payloads: { soul: soulFixture() } })
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const focused = []
  const opener = { focus: () => focused.push('opener') }
  const panelEl = { focus: () => focused.push('panel') }
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { activeElement: opener, querySelector: (selector) => (selector === '.mem-overlay-panel' ? panelEl : null) },
  })
  const dialogOf = (tree) => collectByProp(tree, 'className')
    .find((node) => node.props.className === 'mem-overlay-panel')
  try {
    let tree = panel.render()
    buttonByText(tree, 'soulEdit').props.onClick()
    tree = panel.render()
    let dialog = dialogOf(tree)
    assert.ok(dialog !== undefined, '覆盖层已打开')
    assert.equal(dialog.props.role, 'dialog', 'role=dialog')
    assert.equal(dialog.props['aria-modal'], 'true', 'aria-modal=true')
    assert.equal(dialog.props['aria-label'], 'soulEditorTitle', '无障碍名称用标题')
    assert.equal(dialog.props.tabIndex, -1, '焦点可以落在面板本身')
    assert.ok(focused.includes('panel'), '打开时把焦点移进对话框')

    // 脏编辑 + Esc:第一次只摆确认条,不关;再按一次才放弃并关闭。
    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: '改过但未保存' } })
    tree = panel.render()
    dialogOf(tree).props.onKeyDown({ key: 'Escape', preventDefault() {} })
    tree = panel.render()
    assert.ok(collectText(tree).includes('soulEditorTitle'), '第一次 Esc 不关闭覆盖层')
    assert.ok(collectText(tree).includes('soulDiscardTitle'), '脏编辑先问「放弃修改?」')
    buttonByText(tree, 'soulDiscardKeep').props.onClick()
    tree = panel.render()
    assert.equal(collectText(tree).includes('soulDiscardTitle'), false, '继续编辑收起确认条')
    assert.ok(collectText(tree).includes('soulEditorTitle'), '继续编辑仍在覆盖层里')

    dialogOf(tree).props.onKeyDown({ key: 'Escape', preventDefault() {} })
    tree = panel.render()
    dialogOf(tree).props.onKeyDown({ key: 'Escape', preventDefault() {} })
    tree = panel.render()
    assert.equal(collectText(tree).includes('soulEditorTitle'), false, '第二次 Esc 放弃修改并关闭')
    assert.ok(focused.includes('opener'), '关闭后把焦点还给触发者')

    // 未改动的编辑态:Esc 直接关;遮罩点击同一条路径。
    buttonByText(tree, 'soulEdit').props.onClick()
    tree = panel.render()
    dialogOf(tree).props.onKeyDown({ key: 'Escape', preventDefault() {} })
    tree = panel.render()
    assert.equal(collectText(tree).includes('soulEditorTitle'), false, '无改动时 Esc 直接关闭')
    buttonByText(tree, 'soulEdit').props.onClick()
    tree = panel.render()
    collectByProp(tree, 'className').find((node) => node.props.className === 'mem-overlay').props.onClick()
    tree = panel.render()
    assert.equal(collectText(tree).includes('soulEditorTitle'), false, '点遮罩关闭')
  } finally {
    if (previousDocument === undefined) delete globalThis.document
    else Object.defineProperty(globalThis, 'document', previousDocument)
    panel.restore()
  }
})

test('SOUL:历史行「diff」拉取 soulVersion 并渲染增删行', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: {
      soul: soulFixture(),
      soulVersion: {
        ok: true,
        entry: {
          id: 'soul_v4', ts: '2026-11-01T08:00:00.000Z', author: 'agent', reason: '自动改写',
          prevContent: '旧的一行', nextContent: '新的一行',
        },
      },
    },
  })
  try {
    let tree = panel.render()
    buttonByText(tree, 'soulDiff').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    const call = panel.calls.find((candidate) => candidate.action === 'soulVersion')
    assert.ok(call !== undefined, 'diff 走 soulVersion')
    assert.equal(call.body.id, 'soul_v4', '带版本 id')
    const texts = collectText(tree)
    assert.ok(hasText(texts, 'soulDiffTitle'), 'diff 覆盖层标题')
    assert.ok(hasText(texts, '旧的一行') && hasText(texts, '新的一行'), '展示前后内容')
    const classes = collectByProp(tree, 'className').map((node) => String(node.props.className ?? ''))
    assert.ok(classes.some((name) => name.includes('add')), '新增行有 add 标记')
    assert.ok(classes.some((name) => name.includes('del')), '删除行有 del 标记')
  } finally {
    panel.restore()
  }
})

test('SOUL:逐行 diff 超限提示走词典,英文界面不出现中文(旧实现写死中文)', async () => {
  // 旧实现把「版本过长:…超过…行上限」直接拼在 lineDiff 的返回值里,英文界面会露出中文。
  const big = Array.from({ length: 2001 }, (_, index) => 'line-' + index).join('\n')
  const panel = await mountPanel('soul-card', 'SoulCard', {
    t: enT,
    payloads: {
      soul: soulFixture(),
      soulVersion: {
        ok: true,
        entry: {
          id: 'soul_v4', ts: '2026-11-01T08:00:00.000Z', author: 'agent', reason: 'bulk edit',
          prevContent: big, nextContent: big + '\nnew line',
        },
      },
    },
  })
  try {
    let tree = panel.render()
    const diffButton = findByText(tree, enPersona.soulDiff)
      .find((node) => typeof node.props.onClick === 'function')
    assert.ok(diffButton !== undefined, '历史行有 diff 按钮')
    diffButton.props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    const main = collectByProp(tree, 'className').find((node) => node.props.className === 'mem-overlay-main')
    assert.ok(main !== undefined, 'diff 主体已渲染')
    const shown = collectText(main).join(' ')
    assert.ok(shown.includes('Version too long'), '超限提示来自英文词典')
    assert.equal(/[\u4e00-\u9fff]/.test(shown), false, `英文 diff 里不得出现中文:${shown.slice(0, 80)}`)
  } finally {
    panel.restore()
  }
})

test('SOUL:覆盖层内回滚确认条出现,并在覆盖层确认后调 soulRollback(旧回归)', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: { soul: soulFixture(), soulRollback: { ok: true, id: 'soul_v5', chars: 0 } },
  })
  try {
    let tree = panel.render()
    buttonByText(tree, 'soulEdit').props.onClick()
    tree = panel.render()
    const overlay = nodesByClass(tree, 'mem-overlay')[0]
    assert.ok(overlay !== undefined, '编辑覆盖层已打开')
    // 回滚入口点覆盖层侧栏里最新一版;确认条必须出现在覆盖层**内部**——
    // 只在卡片里渲染的话,覆盖层盖住卡片,用户点不到。
    const rollback = findByText(overlay, 'soulRollback').find((node) => typeof node.props.onClick === 'function')
    assert.ok(rollback !== undefined, '覆盖层侧栏有回滚入口')
    rollback.props.onClick()
    tree = panel.render()
    const bar = collectByProp(nodesByClass(tree, 'mem-overlay')[0], 'className')
      .find((node) => node.props.className === 'mem-overlay-confirm')
    assert.ok(bar !== undefined, '覆盖层内出现确认条(不是只在卡片后面)')
    const confirm = findByText(bar, 'soulConfirmOk').find((node) => typeof node.props.onClick === 'function')
    assert.ok(confirm !== undefined, '确认条里带确认按钮')
    confirm.props.onClick()
    await panel.harness.settle(4)
    assert.ok(
      panel.calls.some((candidate) => candidate.action === 'soulRollback' && candidate.body.id === 'soul_v4'),
      '覆盖层确认后按该版本 id 调 soulRollback',
    )
  } finally {
    panel.restore()
  }
})

test('SOUL:人格提议「采纳」走 soulAdoptProposal 并刷新', async () => {
  const proposal = { id: 'm_prop1', content: '我回复倾向于简短,先给结论。', createdAt: '2026-10-20T00:00:00.000Z' }
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: {
      soul: soulFixture({ proposals: [proposal] }),
      soulAdoptProposal: { ok: true, id: 'soul_v5', chars: 20 },
    },
  })
  try {
    let tree = panel.render()
    const texts = collectText(tree)
    assert.ok(texts.includes('soulProposals'), '提议区标题渲染')
    assert.ok(hasText(texts, '我回复倾向于简短'), '提议内容渲染')
    buttonByText(tree, 'soulAdopt').props.onClick()
    await panel.harness.settle(4)
    const call = panel.calls.find((candidate) => candidate.action === 'soulAdoptProposal')
    assert.ok(call !== undefined, '采纳走 soulAdoptProposal')
    assert.equal(call.body.id, 'm_prop1')
    assert.ok(collectText(panel.render()).includes('soulAdopted'), '显示已采纳')
    assert.deepEqual(actionsOf(panel.calls).slice(-2), ['soulAdoptProposal', 'soul'], '采纳后刷新预览')
  } finally {
    panel.restore()
  }
})

test('SOUL:人格提议「忽略」先展开内联确认;确认后带 reason 调 soulIgnoreProposal(留空不带)', async () => {
  const proposal = { id: 'm_prop2', content: '我说话更直一点。', createdAt: '2026-10-20T00:00:00.000Z' }
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: {
      soul: soulFixture({ proposals: [proposal] }),
      soulIgnoreProposal: { ok: true },
    },
  })
  try {
    let tree = panel.render()
    assert.ok(collectText(tree).includes('soulIgnore'), '有忽略入口')

    // 点「忽略」→ 先展开一行内联确认,不直接调后端
    buttonByText(tree, 'soulIgnore').props.onClick()
    tree = panel.render()
    let texts = collectText(tree)
    assert.ok(texts.includes('soulIgnoreTitle'), '出现内联确认标题')
    assert.ok(
      collectByProp(tree, 'placeholder').some((node) => node.props.placeholder === 'soulIgnoreHint'),
      '输入行就位(placeholder 提示可填理由)',
    )
    assert.ok(texts.includes('soulIgnoreConfirm') && texts.includes('soulIgnoreCancel'), '确认 / 取消就位')
    assert.equal(panel.calls.some((call) => call.action === 'soulIgnoreProposal'), false, '未确认前不调后端')

    // 取消:收起确认行,仍不调后端
    buttonByText(tree, 'soulIgnoreCancel').props.onClick()
    tree = panel.render()
    assert.equal(collectText(tree).includes('soulIgnoreTitle'), false, '取消后确认行收起')
    assert.equal(panel.calls.some((call) => call.action === 'soulIgnoreProposal'), false, '取消不调后端')

    // 再点忽略,填理由后确认 → 调 soulIgnoreProposal 并带 reason
    buttonByText(tree, 'soulIgnore').props.onClick()
    tree = panel.render()
    const input = collectByProp(tree, 'placeholder').find((node) => node.props.placeholder === 'soulIgnoreHint')
    assert.ok(input !== undefined, '理由输入框就位')
    input.props.onChange({ target: { value: '太像套话' } })
    tree = panel.render()
    buttonByText(tree, 'soulIgnoreConfirm').props.onClick()
    await panel.harness.settle(4)
    const withReason = panel.calls.find((call) => call.action === 'soulIgnoreProposal')
    assert.ok(withReason !== undefined, '忽略走 soulIgnoreProposal')
    assert.equal(withReason.body.id, 'm_prop2')
    assert.equal(withReason.body.reason, '太像套话', '确认后带上填写的理由')
    assert.ok(collectText(panel.render()).includes('soulIgnored'), '显示已忽略')
    assert.deepEqual(actionsOf(panel.calls).slice(-2), ['soulIgnoreProposal', 'soul'], '忽略后刷新预览')

    // 理由留空 = 不带 reason 字段(后端按"无理由"处理)
    buttonByText(panel.render(), 'soulIgnore').props.onClick()
    tree = panel.render()
    buttonByText(tree, 'soulIgnoreConfirm').props.onClick()
    await panel.harness.settle(4)
    const blank = panel.calls.filter((call) => call.action === 'soulIgnoreProposal').pop()
    assert.equal('reason' in blank.body, false, '留空不倒造 reason 字段')
  } finally {
    panel.restore()
  }
})

test('SOUL:空 SOUL 给写第一版引导,点击打开编辑覆盖层', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: { soul: soulFixture({ content: '', chars: 0, lastVersion: null, history: [] }) },
  })
  try {
    let tree = panel.render()
    const texts = collectText(tree)
    for (const key of ['soulEmptyTitle', 'soulEmptyBody', 'soulCreate']) {
      assert.ok(texts.includes(key), `空态缺少 ${key}`)
    }
    assert.equal(texts.includes('soulEdit'), false, '没有预览片段就没有「编辑」入口')
    assert.ok(texts.includes('soulNoFile'), '元信息标记文件不存在')
    buttonByText(tree, 'soulCreate').props.onClick()
    tree = panel.render()
    assert.ok(collectText(tree).includes('soulEditorTitle'), '写第一版打开编辑覆盖层')
    assert.equal(collectByProp(tree, 'spellCheck')[0].props.value, '', '编辑器为空')
  } finally {
    panel.restore()
  }
})

test('SOUL:加载失败显示错误横幅', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: { soul: new Error('SOUL 运行时缺席') },
  })
  try {
    const texts = collectText(panel.render())
    assert.ok(texts.includes('commonError'), '错误横幅标题')
    assert.ok(hasText(texts, 'SOUL 运行时缺席'), '错误原因如实展示')
  } finally {
    panel.restore()
  }
})

test('SOUL:首屏失败不摆骨架屏,错误横幅带重试且重试后恢复', async () => {
  let calls = 0
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: {
      soul: () => {
        calls += 1
        return calls === 1 ? new Error('SOUL boom') : soulFixture()
      },
    },
  })
  try {
    let tree = panel.render()
    // 旧实现:data 还是 null → 继续渲染 Skeleton,用户以为"还在加载",只能干等。
    assert.equal(nodesByClass(tree, 'mem-skeleton').length, 0, '失败时不渲染骨架屏')
    const retry = collectByProp(tree, 'data-action').find((node) => node.props['data-action'] === 'soul-retry')
    assert.ok(retry !== undefined, '错误横幅要有重试按钮')
    assert.ok(collectText(tree).includes('commonRetry'), '按钮文案是「重试」')

    retry.props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    const texts = collectText(tree)
    assert.ok(texts.includes('soulPreviewTitle'), '重试成功后回到正常预览')
    assert.equal(nodesByClass(tree, 'mem-skeleton').length, 0, '成功后不再有骨架屏')
    assert.deepEqual(actionsOf(panel.calls).slice(-2), ['soul', 'soul'], '重试只重拉 SOUL')
  } finally {
    panel.restore()
  }
})

test('SOUL:未落盘时历史区提示不可用', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: { soul: soulFixture({ persisted: false, history: [] }) },
  })
  try {
    const texts = collectText(panel.render())
    assert.ok(texts.includes('soulUnpersisted'), '存储未落盘 → 历史不可用')
    assert.equal(texts.includes('soulRecentVersions'), false, '不假装有「最近 3 版」')
  } finally {
    panel.restore()
  }
})

test('SOUL:「全部历史」打开覆盖层并列出全部版本(卡片只留最近 3 版)', async () => {
  const panel = await mountPanel('soul-card', 'SoulCard', { payloads: { soul: soulFixture() } })
  try {
    let tree = panel.render()
    assert.equal(nodesByClass(tree, 'mem-soul-v').length, 3, '卡片最近 3 版')
    buttonByText(tree, 'soulAllHistory').props.onClick()
    tree = panel.render()
    assert.equal(nodesByClass(tree, 'mem-soul-v').length, 3 + 4, '覆盖层侧栏列出全部 4 版')
    // 计数只在覆盖层侧栏出现;卡片头部的 meta 也含同名 key,所以必须限定在覆盖层子树里查。
    const overlay = nodesByClass(tree, 'mem-overlay')[0]
    assert.ok(overlay !== undefined, '历史覆盖层已打开')
    assert.ok(hasText(collectText(overlay), `soulVersionCount(${HISTORY.length})`), '覆盖层带版本计数(全部 4 版)')
  } finally {
    panel.restore()
  }
})


test('SOUL:小改整篇提议一次确认即可(不误触大改二次确认)(0.7.0)', async () => {
  const proposal = {
    id: 'm_small1', content: '示例人格\n- 先给结论!\n', mode: 'replace', reason: '加一个感叹号',
    chars: 12, createdAt: '2026-10-20T00:00:00.000Z',
  }
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: {
      soul: soulFixture({ proposals: [proposal] }),
      soulAdoptProposal: { ok: true, id: 'soul_v7', chars: 12 },
    },
  })
  try {
    const tree = panel.render()
    buttonByText(tree, 'soulAdopt').props.onClick()
    const opened = panel.render()
    const texts = collectText(opened)
    assert.ok(texts.includes('soulProposalDiffTitle'), '仍先看 diff')
    assert.equal(texts.includes('soulBigChange'), false, '小改不标大改')
    const confirms = findByText(opened, 'soulProposalAdoptHere')
    confirms[confirms.length - 1].props.onClick()
    await panel.harness.settle(4)
    assert.ok(panel.calls.some((c) => c.action === 'soulAdoptProposal'), '小改一次确认即落笔')
  } finally {
    panel.restore()
  }
})

test('SOUL:整篇提议「采纳」先开双栏 diff 覆盖层;大改二次确认后才落笔(0.7.0)', async () => {
  const proposal = {
    id: 'm_full1', content: '# Vector\n\n新人格。', mode: 'replace', reason: '语气太像通用助手',
    chars: 15, createdAt: '2026-10-20T00:00:00.000Z',
  }
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: {
      soul: soulFixture({ proposals: [proposal] }),
      soulAdoptProposal: { ok: true, id: 'soul_v6', chars: 15 },
    },
  })
  try {
    const tree = panel.render()
    const texts = collectText(tree)
    assert.ok(texts.includes('soulProposalReplace'), '渲染整篇徽章')
    assert.ok(texts.includes('语气太像通用助手'), '渲染摘要(不是整篇正文)')
    buttonByText(tree, 'soulAdopt').props.onClick()
    const opened = panel.render()
    assert.equal(panel.calls.some((c) => c.action === 'soulAdoptProposal'), false, '未确认前不得落笔')
    const openedTexts = collectText(opened)
    assert.ok(openedTexts.includes('soulProposalDiffTitle'), '打开提议对比覆盖层')
    assert.ok(openedTexts.includes('soulProposalPrev') && openedTexts.includes('soulProposalNext'), '双栏:原版 / 新版')
    assert.ok(openedTexts.includes('soulBigChange'), '大改标记可见')
    const classes = collectByProp(opened, 'className').map((node) => String(node.props.className ?? ''))
    assert.ok(classes.some((name) => name.includes('mem-diff-two')), '双栏容器')
    assert.ok(classes.some((name) => name.includes('add')), '字符级新增高亮')
    assert.ok(classes.some((name) => name.includes('del')), '字符级删除高亮')

    const first = findByText(opened, 'soulBigChangeConfirm')
    first[first.length - 1].props.onClick()
    const armed = panel.render()
    assert.equal(panel.calls.some((c) => c.action === 'soulAdoptProposal'), false, '第一次点击只 arm 大改确认')
    const confirms = findByText(armed, 'soulProposalAdoptHere')
    confirms[confirms.length - 1].props.onClick()
    await panel.harness.settle(4)
    const call = panel.calls.find((c) => c.action === 'soulAdoptProposal')
    assert.ok(call !== undefined, '第二次确认后才调 soulAdoptProposal')
    assert.equal(call.body.id, 'm_full1')
  } finally {
    panel.restore()
  }
})

test('SOUL:整篇提议「查看」要先算 diff,不能崩(漏传 diff 的回归)', async () => {
  // 回归点:提议行的「查看」曾经直接 setOverlay({mode:'proposal'}),不带 diff;
  // 覆盖层把 undefined 传给 ProposalDiff,读 diff.tooLong 抛 TypeError → 整张 SOUL 卡中断。
  const proposal = {
    id: 'm_view1', content: '# Vector\n\n先给结论,再报风险。', mode: 'replace', reason: '语气太像通用助手',
    chars: 15, createdAt: '2026-10-20T00:00:00.000Z',
  }
  const panel = await mountPanel('soul-card', 'SoulCard', {
    payloads: { soul: soulFixture({ proposals: [proposal] }) },
  })
  try {
    const tree = panel.render()
    const view = buttonByText(tree, 'soulProposalView')
    // 点击会同步重渲染:覆盖层缺 diff 时这里就抛 TypeError,不需要额外断言点。
    assert.doesNotThrow(() => view.props.onClick(), '点「查看」不得抛错(覆盖层必须自带 diff)')
    assert.equal(panel.calls.some((call) => call.action === 'soulAdoptProposal'), false, '只看不落笔')

    const opened = panel.render()
    const texts = collectText(opened)
    assert.ok(texts.includes('soulProposalDiffTitle'), '打开的是提议对比覆盖层')
    assert.ok(texts.includes('soulProposalDiffHint'), 'diff 列真的渲染出来(非 tooLong 分支的说明行)')
    const classes = collectByProp(opened, 'className').map((node) => String(node.props.className ?? ''))
    assert.ok(classes.some((name) => name.includes('mem-diff-two')), '双栏容器就位')
    assert.ok(classes.some((name) => name.includes('add')), '字符级新增高亮')
    assert.ok(classes.some((name) => name.includes('del')), '字符级删除高亮')
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '查看全程不调后端')
  } finally {
    panel.restore()
  }
})

// ══ 身份卡 IdentityCard(§17)═══════════════════════════════════════════════
// 与画像对称:唯一真相源是文件,挂载拉 identity;保存走 identitySave 后重新拉取;
// 空卡给引导空态;显式配置的文件不存在才警告路径;truncated 时禁用保存(防截断写回)。

const IDENTITY_CONTENT = '我叫 Vector;朋友喊我「小V」。\n'

/** 身份卡响应夹具(字段形状见 lib/api/persona.js 的 identitySnapshot)。 */
const identityFixture = (over = {}) => ({
  ok: true,
  path: 'C:/Users/x/IDENTITY.md',
  content: IDENTITY_CONTENT,
  chars: IDENTITY_CONTENT.length,
  maxChars: 2000,
  pollSeconds: 5,
  injectionChars: 64,
  exists: true,
  configured: true,
  truncated: false,
  ...over,
})

test('身份卡:挂载即拉 identity,头部元信息与等宽编辑器就位', async () => {
  const panel = await mountPanel('identity-card', 'IdentityCard', { payloads: { identity: identityFixture() } })
  try {
    const tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['identity'], '挂载即拉一次身份卡文件')
    const texts = collectText(tree)
    for (const key of [
      'identityTitle', 'identityHint', 'identitySave', 'identityReload',
      'identityLimit', 'identityFootHint', 'perPoll', 'perInjected',
    ]) {
      assert.ok(texts.includes(key), `缺少文案 ${key}`)
    }
    for (const key of ['identityChars', 'C:/Users/x/IDENTITY.md']) {
      assert.ok(hasText(texts, key), `缺少元信息 ${key}`)
    }
    assert.ok(hasText(texts, `${IDENTITY_CONTENT.length} / 2000 identityChars`), '文件字符数 / 上限')
    const area = collectByProp(tree, 'spellCheck')[0]
    assert.equal(area.props.value, IDENTITY_CONTENT, '文本框内容 = 文件内容')
    assert.ok(String(area.props.className).includes('per-editor'), '复用画像的 per-* 编辑器类')
    assert.equal(texts.includes('identityDirty'), false, '未改 → 无脏标记')
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, true, '未改 → 保存禁用')
    assert.notEqual(buttonByText(tree, 'identityReload').props.disabled, true, '未改 → 可重新加载')
    assert.equal(findByText(tree, 'identityUndo').length, 0, '未改 → 不显示放弃按钮')
  } finally {
    panel.restore()
  }
})

test('身份卡:改动出现脏标记,重新加载被禁用,放弃修改回到文件内容', async () => {
  const panel = await mountPanel('identity-card', 'IdentityCard', { payloads: { identity: identityFixture() } })
  try {
    let tree = panel.render()
    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: '我叫 Vector。\n' } })
    tree = panel.render()
    let texts = collectText(tree)
    assert.ok(texts.includes('identityDirty'), '改过 → 脏标记')
    assert.equal(buttonByText(tree, 'identityReload').props.disabled, true, '有未保存修改时禁止重载')
    assert.equal(buttonByText(tree, 'identityReload').props.title, 'identityReloadBlocked', '给出禁止重载的原因')
    // 禁用原因不能只藏在 title 里:键盘 / 读屏 / 触屏用户看不到悬停提示。
    const visibleWhy = collectByProp(tree, 'data-hint')
      .find((node) => node.props['data-hint'] === 'reload-blocked')
    assert.ok(visibleWhy !== undefined, '禁用原因有可见文本')
    assert.ok(collectText(visibleWhy).includes('identityReloadBlocked'), '可见文本就是禁止重载的原因')
    assert.notEqual(buttonByText(tree, 'identitySave').props.disabled, true, '有修改 → 可保存')
    assert.ok(findByText(tree, 'identityUndo').length > 0, '提供放弃修改入口')

    buttonByText(tree, 'identityUndo').props.onClick()
    tree = panel.render()
    texts = collectText(tree)
    assert.equal(texts.includes('identityDirty'), false, '放弃修改后回到未脏状态')
    assert.equal(collectByProp(tree, 'spellCheck')[0].props.value, IDENTITY_CONTENT, '文本框恢复文件内容')
    assert.deepEqual(actionsOf(panel.calls), ['identity'], '放弃修改只改本地草稿,不调后端')
  } finally {
    panel.restore()
  }
})

test('身份卡:保存调 identitySave 并带草稿内容,成功后重新拉取文件', async () => {
  const payloads = {
    identity: identityFixture(),
    identitySave: { ok: true, chars: 9 },
  }
  const panel = await mountPanel('identity-card', 'IdentityCard', { payloads })
  try {
    let tree = panel.render()
    const nextContent = '我叫 Vector。\n'
    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: nextContent } })
    tree = panel.render()
    buttonByText(tree, 'identitySave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    const saveCall = panel.calls.find((call) => call.action === 'identitySave')
    assert.ok(saveCall !== undefined, '保存走 identitySave')
    assert.equal(saveCall.body.content, nextContent, '保存把编辑器内容发到后端')
    assert.deepEqual(actionsOf(panel.calls), ['identity', 'identitySave', 'identity'], '保存后重新拉取文件(以宿主镜像为准)')
    assert.ok(collectText(tree).includes('identitySaved'), '显示已保存')
    assert.equal(collectText(tree).includes('identityDirty'), false, '保存后不再脏')
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, true, '无改动 → 保存又禁用')
  } finally {
    panel.restore()
  }
})

test('身份卡:空卡给引导空态,点「开始填写」才打开编辑器', async () => {
  const panel = await mountPanel('identity-card', 'IdentityCard', {
    payloads: { identity: identityFixture({ content: '', chars: 0, injectionChars: 0 }) },
  })
  try {
    let tree = panel.render()
    const texts = collectText(tree)
    for (const key of ['identityEmptyTitle', 'identityEmptyBody', 'identityCreate']) {
      assert.ok(texts.includes(key), `空态缺少 ${key}`)
    }
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '空态不先摆一个空文本框')
    buttonByText(tree, 'identityCreate').props.onClick()
    tree = panel.render()
    const area = collectByProp(tree, 'spellCheck')[0]
    assert.ok(area !== undefined, '点「开始填写」打开编辑器')
    assert.equal(area.props.value, '', '编辑器为空')
    assert.deepEqual(actionsOf(panel.calls), ['identity'], '打开编辑器不调后端')
  } finally {
    panel.restore()
  }
})

test('身份卡:显式配置的文件不存在时警告路径可能写错;默认路径缺失只给空态', async () => {
  // 把插值参数原样带出:默认 t 只返回 key,告警里的路径就看不见,断言会退化成
  // 「树里某处有这段路径」(元信息行也有),抓不到告警文案丢参数。
  const configured = await mountPanel('identity-card', 'IdentityCard', {
    payloads: { identity: identityFixture({ exists: false, content: '', chars: 0, injectionChars: 0 }) },
    t: (key, vars) => (vars?.path === undefined ? key : `${key}:${vars.path}`),
  })
  try {
    const texts = collectText(configured.render())
    assert.ok(texts.includes('identityMissingTitle'), '配了路径却没有文件 → 警告路径可能写错')
    assert.ok(hasText(texts, 'identityMissing:C:/Users/x/IDENTITY.md'), '告警文案里带具体路径')
    assert.ok(texts.includes('identityEmptyTitle'), '同时给空态(保存一次即可创建)')
  } finally {
    configured.restore()
  }

  const defaulted = await mountPanel('identity-card', 'IdentityCard', {
    payloads: {
      identity: identityFixture({ exists: false, content: '', chars: 0, injectionChars: 0, configured: false }),
    },
  })
  try {
    const texts = collectText(defaulted.render())
    assert.equal(texts.includes('identityMissingTitle'), false, '默认路径没有文件是正常的,不警告')
    assert.ok(texts.includes('identityEmptyTitle'), '默认路径缺失只给空态')
  } finally {
    defaulted.restore()
  }
})

test('身份卡:文件被截断时保存禁用(防截断写回),草稿超上限仍提示', async () => {
  const panel = await mountPanel('identity-card', 'IdentityCard', {
    payloads: { identity: identityFixture({ truncated: true }) },
  })
  try {
    let tree = panel.render()
    assert.ok(collectText(tree).includes('identityTruncatedTitle'), '载入被截断时给警告')
    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: '精简后的草稿' } })
    tree = panel.render()
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, true,
      '源文件被截断 → 即使有改动也禁用保存(防把截断预览写回、丢掉文件尾部)')

    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: 'x'.repeat(2001) } })
    tree = panel.render()
    const texts = collectText(tree)
    assert.ok(texts.includes('identityOverLimit'), '超上限提示')
    const charcount = collectByProp(tree, 'data-over')
      .find((node) => String(node.props.className ?? '').includes('per-charcount'))
    assert.ok(charcount !== undefined, '字符计数带 data-over')
    assert.equal(charcount.props['data-over'], 'true', '超限时标记超限')
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, true, '截断 / 超长时保存始终禁用')
  } finally {
    panel.restore()
  }
})

test('身份卡:读取失败显示错误横幅,首屏失败给重试且重试后恢复', async () => {
  let calls = 0
  const panel = await mountPanel('identity-card', 'IdentityCard', {
    payloads: {
      identity: () => {
        calls += 1
        return calls === 1 ? new Error('身份卡运行时缺席(插件未启用该层)。') : identityFixture()
      },
    },
  })
  try {
    let tree = panel.render()
    const texts = collectText(tree)
    assert.ok(texts.includes('commonError'), '错误横幅标题')
    assert.ok(hasText(texts, '身份卡运行时缺席'), '错误原因如实展示')
    assert.equal(nodesByClass(tree, 'mem-skeleton').length, 0, '失败时不渲染骨架屏,避免用户以为还在加载')
    const retry = collectByProp(tree, 'data-action')
      .find((node) => node.props['data-action'] === 'identity-retry')
    assert.ok(retry !== undefined, '首屏失败给重试入口')
    retry.props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.ok(collectText(tree).includes('identityTitle'), '重试成功后回到卡片')
    assert.equal(collectText(tree).includes('commonError'), false, '恢复后错误横幅消失')
    assert.deepEqual(actionsOf(panel.calls), ['identity', 'identity'], '重试只重拉身份卡')
  } finally {
    panel.restore()
  }
})

test('身份卡:英文界面不出现中文(文案全部走词典)', async () => {
  const panel = await mountPanel('identity-card', 'IdentityCard', {
    t: enT,
    payloads: { identity: identityFixture({ content: '', chars: 0, injectionChars: 0 }) },
  })
  try {
    const texts = collectText(panel.render()).map((text) => String(text))
    const cjk = texts.filter((text) => /[\u4e00-\u9fff]/.test(text))
    assert.deepEqual(cjk, [], `英文界面的可见文本出现了中文:${JSON.stringify(cjk.slice(0, 5))}`)
    assert.ok(texts.includes(enPersona.identityEmptyTitle), '空态文案来自英文词典')
    assert.ok(texts.includes(enPersona.identityFootHint), '底部提示来自英文词典')
  } finally {
    panel.restore()
  }
})

/**
 * identity 请求的可控闸门:前 after 次正常返回,之后挂起,由测试 `gates[i](响应体)` 放行。
 * makeFetchRouter 会把 Promise 原样交给 api() 的 `res.json()`,所以放行的值就是响应体。
 */
function gateIdentity(after = 1) {
  const gates = []
  let n = 0
  return {
    gates,
    payload: () => {
      n += 1
      if (n <= after) return identityFixture()
      return new Promise((resolve) => gates.push(resolve))
    },
  }
}

test('身份卡:保存后自动刷新挂起期间继续输入,不被 reload 结果覆盖', async () => {
  // 复核 R2:save 成功 → reload 未回时用户继续输入;旧实现 reload 回填草稿直接丢字。
  const g = gateIdentity(1)
  const NEXT = '保存后的内容\n'
  const panel = await mountPanel('identity-card', 'IdentityCard', {
    payloads: { identity: g.payload, identitySave: { ok: true, chars: NEXT.length } },
  })
  try {
    let tree = panel.render()
    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: NEXT } })
    tree = panel.render()
    buttonByText(tree, 'identitySave').props.onClick()
    await panel.harness.settle(2)
    assert.equal(g.gates.length, 1, '保存后的自动刷新还挂在盘上')

    // reload 仍在飞:用户继续输入(真实界面此时编辑器 disabled,程序化路径同样不能被覆盖)。
    tree = panel.render()
    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: NEXT + '追加' } })
    g.gates[0](identityFixture({ content: NEXT, chars: NEXT.length }))
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(collectByProp(tree, 'spellCheck')[0].props.value, NEXT + '追加',
      '刷新结果不得覆盖挂起期间的新输入')
    assert.ok(collectText(tree).includes('identityDirty'), '新输入仍算未保存')
    assert.notEqual(buttonByText(tree, 'identitySave').props.disabled, true, '新输入可以继续保存')
  } finally {
    panel.restore()
  }
})

test('身份卡:两次 reload 乱序返回,只认最新一次(旧响应不回退)', async () => {
  // 复核 R3/ooo:先发的 reload 后到,旧快照不能把新快照顶回去。
  const gates = []
  let n = 0
  const identity = () => {
    n += 1
    return n === 1 ? identityFixture() : new Promise((resolve) => gates.push(resolve))
  }
  const panel = await mountPanel('identity-card', 'IdentityCard', { payloads: { identity } })
  try {
    let tree = panel.render()
    buttonByText(tree, 'identityReload').props.onClick()
    buttonByText(tree, 'identityReload').props.onClick()
    assert.equal(gates.length, 2, '两次 reload 都在飞')

    gates[1](identityFixture({ content: '较新的快照\n', chars: 6 }))
    await panel.harness.settle(4)
    gates[0](identityFixture({ content: '过期的旧快照\n', chars: 8 }))
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(collectByProp(tree, 'spellCheck')[0].props.value, '较新的快照\n',
      '先发后至的旧响应被丢弃,草稿不回退')
    assert.equal(collectText(tree).includes('identityDirty'), false, '展示的是最新快照,不是脏状态')
  } finally {
    panel.restore()
  }
})

test('身份卡:保存成功但自动刷新失败——保留已保存的干净状态、文案自洽、仍可重试', async () => {
  // 复核 P2:旧实现 save 成功 + reload 失败会同时出现「已保存」和错误、且无重试。
  let n = 0
  const NEXT = '已保存的内容\n'
  const t = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  const panel = await mountPanel('identity-card', 'IdentityCard', {
    t,
    payloads: {
      identity: () => {
        n += 1
        return n === 1 ? identityFixture() : new Error('刷新挂了')
      },
      identitySave: { ok: true, chars: NEXT.length },
    },
  })
  try {
    let tree = panel.render()
    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: NEXT } })
    tree = panel.render()
    buttonByText(tree, 'identitySave').props.onClick()
    await panel.harness.settle(6)
    tree = panel.render()
    const texts = collectText(tree)
    assert.equal(texts.includes('identitySaved'), false,
      '成功提示让位给「已保存、重读失败」的错误说明,同屏不并存')
    assert.ok(hasText(texts, 'identityReloadFailedAfterSave'), '失败文案说明是「已保存、重读失败」')
    assert.ok(hasText(texts, '刷新挂了'), '失败原因如实展示')
    assert.equal(texts.includes('identityDirty'), false, '已保存 → 不再显示未保存')
    assert.equal(collectByProp(tree, 'spellCheck')[0].props.value, NEXT, '编辑器保留刚保存的内容')
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, true, '干净状态保存禁用')
    const retry = collectByProp(tree, 'data-action')
      .find((node) => node.props['data-action'] === 'identity-retry')
    assert.ok(retry !== undefined, '有旧数据时刷新失败也要有重试入口')
  } finally {
    panel.restore()
  }
})

test('身份卡:busy 窗口内重复点击只写一次盘,编辑器与保存按钮同步禁用', async () => {
  // 复核 P1/P3:save 已回、reload 挂起期间 busy 必须覆盖,旧实现保存按钮已可再点。
  const g = gateIdentity(1)
  const NEXT = '第一次保存\n'
  const panel = await mountPanel('identity-card', 'IdentityCard', {
    payloads: { identity: g.payload, identitySave: { ok: true, chars: NEXT.length } },
  })
  try {
    let tree = panel.render()
    collectByProp(tree, 'spellCheck')[0].props.onChange({ target: { value: NEXT } })
    tree = panel.render()
    const saveNode = buttonByText(tree, 'identitySave')
    saveNode.props.onClick()
    await panel.harness.settle(2)

    tree = panel.render()
    assert.equal(collectByProp(tree, 'spellCheck')[0].props.disabled, true, 'busy 期间编辑器禁用')
    assert.ok(collectText(tree).includes('identitySaving'), '保存按钮显示进行中')
    assert.equal(buttonByText(tree, 'identityReload').props.disabled, true, 'busy 期间不能重新加载')

    // 旧渲染树上的节点(闭包里 busy 还是 false)再点一次:入口互斥必须挡住第二次写盘。
    saveNode.props.onClick()
    await panel.harness.settle(2)
    assert.equal(panel.calls.filter((call) => call.action === 'identitySave').length, 1,
      '同一轮 busy 里重复点击只发一次 identitySave')

    g.gates[0](identityFixture({ content: NEXT, chars: NEXT.length }))
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(collectByProp(tree, 'spellCheck')[0].props.disabled, false, '重读完成后编辑器恢复')
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, true, '干净状态保存仍禁用')
  } finally {
    panel.restore()
  }
})

test('身份卡:英文分支(missing / truncated / 超限 / 占位)不出现中文', async () => {
  const assertNoCjk = (tree, label) => {
    const texts = collectText(tree).map((text) => String(text))
    const cjk = texts.filter((text) => /[\u4e00-\u9fff]/.test(text))
    assert.deepEqual(cjk, [], `${label}: 英文界面出现中文 ${JSON.stringify(cjk.slice(0, 5))}`)
  }

  // 缺文件(显式配置却不存在的路径)
  const missing = await mountPanel('identity-card', 'IdentityCard', {
    t: enT,
    payloads: {
      identity: identityFixture({ exists: false, content: '', chars: 0, configured: true }),
    },
  })
  try {
    const tree = missing.render()
    assertNoCjk(tree, 'missing')
    assert.ok(collectText(tree).includes(enPersona.identityMissingTitle), '缺文件告警走英文词典')
  } finally {
    missing.restore()
  }

  // 截断 / 超限 / 编辑器占位
  const truncated = await mountPanel('identity-card', 'IdentityCard', {
    t: enT,
    payloads: { identity: identityFixture({ truncated: true }) },
  })
  try {
    let tree = truncated.render()
    assertNoCjk(tree, 'truncated')
    assert.ok(collectText(tree).includes(enPersona.identityTruncatedTitle), '截断告警走英文词典')
    const area = collectByProp(tree, 'spellCheck')[0]
    assert.equal(area.props.placeholder, enPersona.identityEditorPlaceholder, '占位文案来自英文词典')
    area.props.onChange({ target: { value: 'x'.repeat(2001) } })
    tree = truncated.render()
    assertNoCjk(tree, 'overLimit')
    assert.ok(collectText(tree).includes(enT('identityOverLimit', { n: 2000 })), '超限提示走英文词典')
  } finally {
    truncated.restore()
  }
})

test('身份卡:maxChars 为 0 / 缺失时不崩、不把 undefined / NaN 送上屏', async () => {
  for (const [label, maxChars] of [['0', 0], ['undefined', undefined]]) {
    const panel = await mountPanel('identity-card', 'IdentityCard', {
      payloads: { identity: identityFixture({ content: 'a', chars: 1, maxChars }) },
    })
    try {
      let tree = panel.render()
      const area = collectByProp(tree, 'spellCheck')[0]
      assert.equal(area.props.value, 'a', `${label}: 有内容时编辑器正常渲染`)
      const texts = collectText(tree).map((text) => String(text))
      assert.equal(texts.some((text) => text.includes('undefined') || text.includes('NaN')), false,
        `${label}: 不把 JS 值漏到界面上`)

      area.props.onChange({ target: { value: 'abc' } })
      tree = panel.render()
      assert.equal(collectByProp(tree, 'spellCheck')[0].props.value, 'abc', `${label}: 仍可继续编辑`)
      // 0 是合法上限 → 超限判断生效;缺失上限不做超限判断(不能拿 undefined 比较)。
      assert.equal(collectText(tree).includes('identityOverLimit'), label === '0',
        `${label}: 只有合法数字上限才做超限判断`)
    } finally {
      panel.restore()
    }
  }
})

test('身份卡:开始填写后聚焦编辑器;textarea 有无障碍名称并关联计数 / 上限', async () => {
  const empty = await mountPanel('identity-card', 'IdentityCard', {
    payloads: { identity: identityFixture({ content: '', chars: 0, injectionChars: 0 }) },
  })
  try {
    let tree = empty.render()
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '空态不摆空文本框')
    buttonByText(tree, 'identityCreate').props.onClick()
    tree = empty.render()
    const area = collectByProp(tree, 'spellCheck')[0]
    assert.equal(area.props.autoFocus, true, '点「开始填写」后焦点进入编辑器')
    assert.equal(area.props['aria-label'], 'identityEditorLabel', '编辑器用「身份卡内容」作无障碍名称')

    const ids = String(area.props['aria-describedby'] ?? '').split(' ').filter((id) => id !== '')
    assert.equal(ids.length, 2, 'aria-describedby 指向字符数与上限两段说明')
    const described = collectByProp(tree, 'id').filter((node) => ids.includes(node.props.id))
    assert.equal(described.length, 2, '两段说明元素真的存在')
    const describedText = described.map((node) => collectText(node).join('')).join('|')
    assert.ok(describedText.includes('identityChars'), '关联到字符数')
    assert.ok(describedText.includes('identityLimit'), '关联到上限提示')
  } finally {
    empty.restore()
  }

  // 加载已有内容时不得抢焦点(autofocus 只属于用户主动「开始填写」)。
  const full = await mountPanel('identity-card', 'IdentityCard', { payloads: { identity: identityFixture() } })
  try {
    const area = collectByProp(full.render(), 'spellCheck')[0]
    assert.notEqual(area.props.autoFocus, true, '已有内容时挂载不抢焦点')
  } finally {
    full.restore()
  }
})
