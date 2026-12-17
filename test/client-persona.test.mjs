/**
 * 画像 / 身份卡 / SOUL 面板契约测试(常驻设定三页 · 页内编辑重构)。
 *
 * 依据 docs/ops/console-refactor-wireframes.md §5 / §8:
 *  - DOC-01 统一保存状态机:脏/未超限/未截断才可保存;保存中互斥;失败保留草稿并就地报错;
 *  - DOC-02 不丢草稿:脏放弃有确认;页签切换草稿保留由外壳负责、页头刷新不覆盖草稿;
 *    重读失败保留旧内容并说明显示的是上次成功读取内容;
 *  - DOC-03 上限读服务端字段(缺省回退),truncated / 超限禁写并解释;
 *  - DOC-04 路径可见、可复制;未配置 / 显式路径缺失给引导;
 *  - SOUL 的编辑是页内模式,覆盖层只用于差异对比 / 全部历史;窗口内错误/成功就地可见。
 *
 * 测试直接以 harness.react 初始化 runtime,不依赖打包 / 页面外壳;断言主要认词典 key
 * (showT 会把占位参数带进文本,便于同时断言「后端原因如实展示」与原始计数)。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createHarness, collectText, collectByProp, findByText, makeFetchRouter, mountMemoryPage,
} from './helpers-client.mjs'
import { healthyOverview } from './helpers-console-fixtures.mjs'
import { initRuntime } from '../lib/client/runtime.js'
import { en as enPersona } from '../lib/client/i18n/persona.js'
import { en as enBase } from '../lib/client/i18n/base.js'
import { SOUL_FIELDS } from '../lib/client/soul-card.js'
import { ProfileCard } from '../lib/client/profile-card.js'
import { IdentityCard } from '../lib/client/identity-card.js'
import { SoulCard } from '../lib/client/soul-card.js'

// ══ 夹具与小工具 ══════════════════════════════════════════════════════════

const PROFILE_CONTENT = '## 本人\n- 偏好简短回答\n'
const IDENTITY_CONTENT = '我叫 Vector;朋友喊我「小V」。\n'
const SOUL_CONTENT = '示例人格\n- 先给结论\n'
const PROFILE_PATH = 'C:/Users/x/neural-mind-profile.md'
const IDENTITY_PATH = 'C:/Users/x/IDENTITY.md'
const SOUL_PATH = 'C:/Users/x/SOUL.md'

const profileFixture = (over = {}) => ({
  ok: true, path: PROFILE_PATH, content: PROFILE_CONTENT, chars: PROFILE_CONTENT.length,
  truncated: false, injectionChars: 120, pollSeconds: 5, ...over,
})

const identityFixture = (over = {}) => ({
  ok: true, path: IDENTITY_PATH, content: IDENTITY_CONTENT, chars: IDENTITY_CONTENT.length,
  maxChars: 2000, pollSeconds: 5, injectionChars: 64,
  exists: true, configured: true, truncated: false, ...over,
})

const HISTORY = [
  { id: 'soul_v4', ts: '2026-11-01T08:00:00.000Z', author: 'agent', reason: '自动改写', before: 10, after: 12 },
  { id: 'soul_v3', ts: '2026-10-30T08:00:00.000Z', author: 'user', reason: '设置页编辑', before: 8, after: 10 },
  { id: 'soul_v2', ts: '2026-10-28T08:00:00.000Z', author: 'external', reason: '导入', before: 0, after: 8 },
  { id: 'soul_v1', ts: '2026-10-27T08:00:00.000Z', author: 'user', reason: '首版', before: 0, after: 0 },
]

const soulFixture = (over = {}) => ({
  ok: true, path: SOUL_PATH, content: SOUL_CONTENT, chars: SOUL_CONTENT.length,
  maxChars: 2000, enabled: true, selfEditEnabled: true, dailyUsed: 1, dailyBudget: 5,
  persisted: true, lastVersion: { ts: '2026-11-01T08:00:00.000Z', author: 'agent' },
  history: HISTORY, proposals: [], ...over,
})

/** 可重放的 configForms controller 替身;subscribe 是真通知。 */
function createConfigForm(initialValue = {}) {
  let snapshot = {
    status: 'ready', value: { ...initialValue }, user: { ...initialValue }, revision: 1, writable: true,
  }
  const mutations = []
  const listeners = new Set()
  const notify = () => { for (const listener of [...listeners]) listener() }
  const form = {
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
    push: (next) => {
      snapshot = { ...snapshot, ...next, revision: snapshot.revision + 1 }
      notify()
    },
  }
  return form
}

/** 默认 t:返回 key,并把占位参数一并带出(showT('perPoll',{n:5}) → "perPoll(5)")。 */
const showT = (key, vars) => (vars === undefined ? key : key + '(' + Object.values(vars).join(',') + ')')

const enAll = { ...enBase, ...enPersona }
function enT(key, vars) {
  let text = enAll[key] ?? key
  for (const [name, value] of Object.entries(vars ?? {})) text = text.replaceAll('{' + name + '}', String(value))
  return text
}

const COMPONENTS = { ProfileCard, IdentityCard, SoulCard }

/** 直接挂载单卡(不走整页外壳);props 可变,用来模拟 refreshKey 变化。 */
async function mountPanel(componentName, options = {}) {
  const harness = createHarness()
  initRuntime(harness.react)
  const Component = COMPONENTS[componentName]
  assert.equal(typeof Component, 'function', `未知组件 ${componentName}`)
  const router = makeFetchRouter(options.payloads ?? {})
  const previousFetch = globalThis.fetch
  globalThis.fetch = router.fetch
  const form = options.form ?? createConfigForm(options.formValue ?? { soulEnabled: true, soulSelfEditEnabled: true })
  const props = {
    t: options.t ?? showT, form, overview: null, refreshKey: 0,
    onNavigate: options.onNavigate, store: options.store, target: options.target,
  }
  harness.mount(() => harness.react.createElement(Component, props))
  await harness.settle(options.settleRounds ?? 4)
  return {
    harness, form, calls: router.calls, props,
    render(patch) { if (patch !== undefined) Object.assign(props, patch); return harness.rerender() },
    setProps(patch) { Object.assign(props, patch); return harness.rerender() },
    tree() { return harness.tree },
    async restore() {
      if (previousFetch === undefined) delete globalThis.fetch
      else globalThis.fetch = previousFetch
      harness.unmount()
    },
  }
}

const actionsOf = (calls) => calls.map((call) => call.action)
const hasText = (texts, key) => (typeof texts === 'string' ? texts : texts.join(' ')).includes(key)
const nodesByClass = (tree, name) => collectByProp(tree, 'className').filter((node) =>
  typeof node.props.className === 'string' && node.props.className.split(' ').includes(name))
const hasCJK = (texts) => /[\u4e00-\u9fff]/.test(texts.join(' '))
const editor = (tree) => collectByProp(tree, 'spellCheck')[0]
const roleTexts = (root, role) => collectByProp(root, 'role')
  .filter((node) => node.props.role === role)
  .map((node) => collectText(node).join(' '))
const hasRoleText = (root, role, key) => roleTexts(root, role).some((text) => text.includes(key))
const nodeByAction = (root, name) => collectByProp(root, 'data-action').find((node) => node.props['data-action'] === name)
function clickAction(root, name) {
  const node = nodeByAction(root, name)
  assert.ok(node !== undefined, `找不到 data-action=${name}`)
  assert.equal(typeof node.props.onClick, 'function', `${name} 应有 onClick`)
  node.props.onClick()
}
function buttonByText(root, key) {
  const node = findByText(root, key).find((candidate) => typeof candidate.props.onClick === 'function')
  if (node === undefined) throw new Error(`找不到按钮:${key}`)
  return node
}
const typeInto = (root, value) => {
  const area = editor(root)
  assert.ok(area !== undefined, '编辑器不存在')
  area.props.onChange({ target: { value } })
}
const overlayOf = (tree) => nodesByClass(tree, 'mem-overlay')[0]
const cardOf = (tree) => nodesByClass(tree, 'mem-card')[0]

// ══ 接缝 ══════════════════════════════════════════════════════════════════

test('接缝:SOUL_FIELDS 仍是两个 volatile 设置字段且顺序不变', () => {
  assert.deepEqual(SOUL_FIELDS, ['soulEnabled', 'soulSelfEditEnabled'])
  assert.equal(SOUL_FIELDS.length, 2)
})

// ══ 画像 ProfileCard ══════════════════════════════════════════════════════

test('画像:默认只读预览与元信息就位,点编辑才出现页内 textarea / 保存 / 放弃', async () => {
  const panel = await mountPanel('ProfileCard', { payloads: { profile: profileFixture() } })
  try {
    let tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['profile'], '挂载即拉一次画像文件')
    const texts = collectText(tree)
    for (const key of [
      'profileTitle', 'profileHint', 'profileEdit', 'profileReload', 'profileFootHint',
      'docSource', 'docViewTitle', 'docStatusActive', 'perPoll(5)', 'perInjected(120)',
      'commonCopy',
    ]) {
      assert.ok(hasText(texts, key), `缺少文案 ${key}`)
    }
    assert.ok(hasText(texts, PROFILE_PATH), '展示来源路径')
    assert.ok(hasText(texts, `${PROFILE_CONTENT.length} / 20000 profileChars`), '字符/上限(服务端缺省回退 20000)')
    assert.equal(texts.includes('profileStatusEmpty'), false, '有内容 → 不是未填写')
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '只读预览不摆 textarea')
    assert.equal(findByText(tree, 'profileSave').length, 0, '只读预览没有保存按钮')
    assert.equal(texts.includes('profileDirty'), false, '只读预览无脏标记')
    const preview = nodesByClass(tree, 'doc-preview')[0]
    assert.ok(preview !== undefined, '预览区存在')
    assert.equal(collectText(preview).join(''), PROFILE_CONTENT, '只读预览原样展示文件内容')
    assert.equal(texts.includes('profileEmptyTitle'), false, '有内容不显示空态')

    clickAction(tree, 'profile-edit')
    tree = panel.render()
    const area = editor(tree)
    assert.ok(area !== undefined, '点编辑出现 textarea')
    assert.equal(area.props.value, PROFILE_CONTENT, '编辑草稿从文件内容起步')
    assert.equal(area.props.disabled, false)
    assert.equal(area.props.autoFocus, true, '用户主动进入编辑才聚焦编辑区')
    assert.equal(area.props['aria-label'], 'profileEditorLabel')
    assert.ok(String(area.props.className).includes('per-editor'), '沿用 per-editor 类名')
    assert.ok(String(area.props.className).includes('mem-profile-text'))
    assert.deepEqual(actionsOf(panel.calls), ['profile'], '进入编辑不调后端')
    const editTexts = collectText(tree)
    for (const key of ['profileEditorTitle', 'profileSave', 'profileUndo']) {
      assert.ok(hasText(editTexts, key), `编辑态缺少 ${key}`)
    }
    assert.equal(editTexts.includes('profileDirty'), false, '尚未改动 → 不显示脏标记')
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, true, '未改动 → 保存禁用')
    const reload = nodeByAction(tree, 'profile-reload')
    assert.notEqual(reload.props.disabled, true, '未改动(不脏)时仍可重新读取磁盘版本')
    assert.equal(reload.props.title, '')
    assert.notEqual(buttonByText(tree, 'profileUndo').props.disabled, true, '未改动也提供退出编辑入口')
    const count = nodesByClass(tree, 'per-charcount')[0]
    assert.ok(count !== undefined)
    assert.equal(count.props['data-over'], 'false')
    assert.ok(hasText(collectText(count).join(' '), `${PROFILE_CONTENT.length} / 20000 profileChars`))
  } finally {
    await panel.restore()
  }
})

test('画像:未改动直接退出编辑无需确认;改动后放弃先确认,保留草稿/确认后只改本地', async () => {
  const panel = await mountPanel('ProfileCard', { payloads: { profile: profileFixture() } })
  const NEXT = '## 本人\n- 新内容\n'
  try {
    let tree = panel.render()
    clickAction(tree, 'profile-edit')
    tree = panel.render()
    clickAction(tree, 'profile-undo')
    tree = panel.render()
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '未改动点放弃/取消直接回只读预览')
    assert.equal(collectText(tree).includes('docDiscardTitle'), false, '未改动不应弹放弃确认')
    assert.deepEqual(actionsOf(panel.calls), ['profile'])

    clickAction(tree, 'profile-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    let texts = collectText(tree)
    assert.ok(texts.includes('profileDirty'), '改动 → 出现脏标记')
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, false, '有改动且未超限 → 可保存')
    const reload = nodeByAction(tree, 'profile-reload')
    assert.equal(reload.props.disabled, true, '脏态禁用重新读取')
    assert.equal(reload.props.title, 'profileReloadBlocked')

    clickAction(tree, 'profile-undo')
    tree = panel.render()
    texts = collectText(tree)
    assert.ok(hasText(texts, 'docDiscardTitle'), '放弃脏草稿先给确认')
    assert.ok(texts.includes('docDiscardKeep') && texts.includes('docDiscardConfirm'))
    assert.equal(editor(tree).props.value, NEXT, '确认前草稿仍在')
    assert.deepEqual(actionsOf(panel.calls), ['profile'], '确认前不调后端')

    clickAction(tree, 'profile-discard-keep')
    tree = panel.render()
    texts = collectText(tree)
    assert.equal(hasText(texts, 'docDiscardTitle'), false, '继续编辑收起确认条')
    assert.equal(editor(tree).props.value, NEXT, '继续编辑保留草稿')
    assert.ok(texts.includes('profileDirty'), '仍是脏草稿')

    clickAction(tree, 'profile-undo')
    tree = panel.render()
    clickAction(tree, 'profile-discard-confirm')
    tree = panel.render()
    const preview = nodesByClass(tree, 'doc-preview')[0]
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '确认放弃回只读预览')
    assert.equal(collectText(preview).join(''), PROFILE_CONTENT, '预览回到文件内容')
    texts = collectText(tree)
    assert.equal(texts.includes('profileDirty'), false, '放弃后不再脏')
    assert.equal(hasText(texts, 'docDiscardTitle'), false)
    assert.deepEqual(actionsOf(panel.calls), ['profile'], '放弃草稿只改本地,不调后端')
  } finally {
    await panel.restore()
  }
})

test('画像:保存中禁用编辑与重复提交,成功后回只读预览、更新字数并给 role=status', async () => {
  let release
  let saveCalls = 0
  const NEXT = '## 本人\n- 保存后的新画像\n'
  const panel = await mountPanel('ProfileCard', {
    payloads: {
      profile: profileFixture(),
      profileSave: () => { saveCalls += 1; return new Promise((resolve) => { release = resolve }) },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'profile-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    const saveNode = buttonByText(tree, 'profileSave')
    assert.equal(saveNode.props.disabled, false)
    saveNode.props.onClick()
    tree = panel.render()
    assert.equal(saveCalls, 1, '点击保存发出一次 profileSave')
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, true, '保存中保存按钮禁用')
    assert.equal(editor(tree).props.disabled, true, '保存中编辑区禁用')
    saveNode.props.onClick()
    await panel.harness.settle(2)
    assert.equal(saveCalls, 1, '同一轮保存中重复点击只发一次写请求')
    assert.equal(panel.calls.filter((call) => call.action === 'profileSave').length, 1)

    release({ ok: true, path: PROFILE_PATH, chars: 12, injectionChars: 18 })
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '保存成功回只读预览')
    const preview = nodesByClass(tree, 'doc-preview')[0]
    assert.equal(collectText(preview).join(''), NEXT, '预览展示刚保存的内容')
    assert.ok(hasRoleText(tree, 'status', 'profileSaved'), '保存成功就地 role=status 提示')
    assert.equal(hasText(collectText(tree), '12 / 20000 profileChars'), true, '字数用保存响应字段更新')
    assert.ok(hasText(collectText(tree), 'perInjected(18)'), '本轮注入字符随保存响应更新')
    assert.deepEqual(actionsOf(panel.calls), ['profile', 'profileSave'], '画像保存不强制额外重读')
    assert.equal(panel.calls.find((call) => call.action === 'profileSave').body.content, NEXT)
    assert.equal(findByText(tree, 'profileSave').length, 0)
  } finally {
    await panel.restore()
  }
})

test('画像:保存失败保留草稿并在编辑块内 role=alert 报错,之后可再次保存', async () => {
  let fail = true
  const NEXT = '## 保存失败后保留\n'
  const panel = await mountPanel('ProfileCard', {
    payloads: {
      profile: profileFixture(),
      profileSave: () => {
        if (fail) { fail = false; return new Error('磁盘只读') }
        return { ok: true, chars: NEXT.length }
      },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'profile-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    buttonByText(tree, 'profileSave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['profile', 'profileSave'], '失败后不自动重试')
    const editBlock = nodesByClass(tree, 'doc-edit')[0]
    assert.ok(editBlock !== undefined, '失败后仍在页内编辑模式')
    assert.equal(editor(tree).props.value, NEXT, '保存失败保留草稿')
    assert.ok(collectText(tree).includes('profileDirty'), '仍为脏草稿')
    assert.ok(hasRoleText(editBlock, 'alert', '磁盘只读'), '错误在编辑块内就地 role=alert 展示')
    assert.equal(collectText(tree).includes('profileSaved'), false, '失败不冒充已保存')
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, false, '失败后可再次提交')

    buttonByText(tree, 'profileSave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['profile', 'profileSave', 'profileSave'])
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '重试成功回只读预览')
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), NEXT)
    assert.ok(hasRoleText(tree, 'status', 'profileSaved'))
  } finally {
    await panel.restore()
  }
})

test('画像:上限读 maxChars(缺省回退 20000),超限标记与禁存,恰好等于上限可存', async () => {
  const panel = await mountPanel('ProfileCard', {
    payloads: { profile: profileFixture({ maxChars: 300 }) },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'profile-edit')
    tree = panel.render()
    typeInto(tree, 'a'.repeat(300))
    tree = panel.render()
    let texts = collectText(tree)
    assert.equal(hasText(texts, 'perOverLimit'), false, '恰好等于上限不算超限')
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, false, '在上限内可保存')
    let count = nodesByClass(tree, 'per-charcount')[0]
    assert.equal(count.props['data-over'], 'false')
    assert.ok(hasText(collectText(count).join(' '), '300 / 300 profileChars'))

    typeInto(tree, 'a'.repeat(301))
    tree = panel.render()
    texts = collectText(tree)
    assert.ok(hasText(texts, 'perOverLimit(300)'), '超限给出服务端上限')
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, true, '超限禁存')
    assert.equal(nodeByAction(tree, 'profile-reload').props.disabled, true, '脏态同时禁重读')
    count = nodesByClass(tree, 'per-charcount')[0]
    assert.equal(count.props['data-over'], 'true', '字符计数标警示色')
    assert.ok(hasText(collectText(count).join(' '), '301 / 300 profileChars'), '计数按真实长度/上限更新')
  } finally {
    await panel.restore()
  }
})

test('画像:响应缺 maxChars 时回退 20000,20001 超限禁存', async () => {
  const panel = await mountPanel('ProfileCard', { payloads: { profile: profileFixture() } })
  try {
    let tree = panel.render()
    clickAction(tree, 'profile-edit')
    tree = panel.render()
    typeInto(tree, 'x'.repeat(20_000))
    tree = panel.render()
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, false, '20000 字符整可保存')
    assert.equal(nodesByClass(tree, 'per-charcount')[0].props['data-over'], 'false')
    typeInto(tree, 'x'.repeat(20_001))
    tree = panel.render()
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, true)
    assert.ok(hasText(collectText(tree), 'perOverLimit(20000)'), '回退上限也进入超限提示')
    assert.equal(nodesByClass(tree, 'per-charcount')[0].props['data-over'], 'true')
    assert.ok(hasText(collectText(nodesByClass(tree, 'per-charcount')[0]), '20001 / 20000 profileChars'))
  } finally {
    await panel.restore()
  }
})

test('画像:服务端 truncated 警告并禁存,直接调用保存入口也不发请求', async () => {
  const panel = await mountPanel('ProfileCard', {
    payloads: { profile: profileFixture({ truncated: true }), profileSave: { ok: true } },
  })
  try {
    let tree = panel.render()
    let texts = collectText(tree)
    assert.ok(hasText(texts, 'perTruncatedTitle'), '预览态提示只载入前段')
    assert.ok(hasText(texts, 'perTruncated(20000)'), '说明截断上限')
    clickAction(tree, 'profile-edit')
    tree = panel.render()
    typeInto(tree, 'x')
    tree = panel.render()
    texts = collectText(tree)
    assert.ok(hasText(texts, 'perTruncatedTitle'), '编辑态仍可见截断警告')
    const saveNode = buttonByText(tree, 'profileSave')
    assert.equal(saveNode.props.disabled, true, '截断禁存')
    saveNode.props.onClick()
    await panel.harness.settle(2)
    assert.deepEqual(actionsOf(panel.calls), ['profile'], '绕过 disabled 直接触发也不得写回截断文件')
    assert.equal(editor(tree).props.value, 'x', '草稿仍在')
  } finally {
    await panel.restore()
  }
})

test('画像:首屏失败不摆骨架屏并可重试;已有内容时重读失败保留旧内容并说明显示的是上次读取内容', async () => {
  let n = 0
  const panel = await mountPanel('ProfileCard', {
    payloads: {
      profile: () => {
        n += 1
        if (n === 1) return new Error('画像文件不可读')
        if (n === 2) return profileFixture()
        if (n === 3) return new Error('临时读失败')
        return profileFixture({ content: '## 恢复的内容\n', chars: 9 })
      },
    },
  })
  try {
    let tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['profile'])
    assert.equal(nodesByClass(tree, 'mem-skeleton').length, 0, '失败态不显示骨架屏')
    let texts = collectText(tree)
    assert.ok(texts.includes('commonError'), '带错误标题')
    assert.ok(hasText(texts, '画像文件不可读'), '原因如实展示')
    assert.ok(hasRoleText(tree, 'alert', '画像文件不可读'))
    const retry = nodeByAction(tree, 'profile-retry')
    assert.ok(retry !== undefined, '首屏失败给重试按钮')
    retry.props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['profile', 'profile'])
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), PROFILE_CONTENT, '重试成功回到预览')

    clickAction(tree, 'profile-reload')
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['profile', 'profile', 'profile'])
    texts = collectText(tree)
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), PROFILE_CONTENT, '重读失败保留上次成功读取的内容')
    assert.ok(hasText(texts, 'docReloadStale(临时读失败)'), '明确说明显示的是上次成功读取内容并带原因')
    assert.ok(hasRoleText(tree, 'alert', 'docReloadStale(临时读失败)'))
    assert.equal(nodesByClass(tree, 'mem-skeleton').length, 0)
    assert.equal(hasText(texts, 'profileEmptyTitle'), false, '失败不当成空画像')

    nodeByAction(tree, 'profile-retry').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['profile', 'profile', 'profile', 'profile'])
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), '## 恢复的内容\n')
    assert.equal(hasRoleText(tree, 'alert', 'docReloadStale'), false, '重试成功清掉错误')
  } finally {
    await panel.restore()
  }
})

test('画像:未配置给空态与「去配置」;显式路径不存在提示路径;空文件给编辑引导且保存后进只读预览', async () => {
  const navigated = []
  const unconfigured = await mountPanel('ProfileCard', {
    payloads: { profile: new Error('profileFile 未配置') },
    formValue: { profileFile: '' },
    onNavigate: (...args) => navigated.push(args),
  })
  try {
    let tree = unconfigured.render()
    const texts = collectText(tree)
    assert.ok(hasText(texts, 'perUnconfigured'), '未配置画像文件给空态')
    assert.ok(hasText(texts, 'profileNoFile'), '说明去配置页填 profileFile')
    assert.ok(hasText(texts, 'perGoConfig'))
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '不预先摆空编辑器')
    clickAction(tree, 'profile-go-config')
    assert.deepEqual(navigated, [['config']], '「去配置」直达配置页')
    assert.deepEqual(actionsOf(unconfigured.calls), ['profile'])
  } finally {
    await unconfigured.restore()
  }

  const missingNav = []
  const missing = await mountPanel('ProfileCard', {
    payloads: { profile: profileFixture({ exists: false, content: '', chars: 0, injectionChars: 0, path: 'C:/Users/x/missing-profile.md' }) },
    onNavigate: (...args) => missingNav.push(args),
  })
  try {
    let tree = missing.render()
    const texts = collectText(tree)
    assert.ok(hasText(texts, 'perMissingTitle'), '显式配置的文件不存在 → 警告路径可能写错')
    assert.ok(hasText(texts, 'perMissing(C:/Users/x/missing-profile.md)'), '告警带具体路径')
    assert.ok(hasText(texts, 'profileEmptyTitle') && hasText(texts, 'profileEmptyHint') && hasText(texts, 'profileCreate'))
    assert.ok(hasText(texts, 'perGoConfig'), '路径缺失时也给去配置入口')
    clickAction(tree, 'profile-go-config')
    assert.deepEqual(missingNav, [['config']], '缺失路径可直达配置页')
    clickAction(tree, 'profile-edit')
    tree = missing.render()
    assert.equal(editor(tree).props.value, '', '显式路径缺失可从空草稿写起')
  } finally {
    await missing.restore()
  }

  const empty = await mountPanel('ProfileCard', {
    payloads: {
      profile: profileFixture({ content: '', chars: 0, injectionChars: 0 }),
      profileSave: { ok: true, chars: 4 },
    },
  })
  try {
    let tree = empty.render()
    let texts = collectText(tree)
    assert.ok(hasText(texts, 'profileEmptyTitle') && hasText(texts, 'profileEmptyHint') && hasText(texts, 'profileCreate'))
    assert.ok(hasText(texts, 'profileStatusEmpty'), '空画像状态是未填写')
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '空画像先给引导不直接展开 textarea')
    clickAction(tree, 'profile-edit')
    tree = empty.render()
    assert.equal(editor(tree).props.value, '')
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, true)
    typeInto(tree, '新的画像')
    tree = empty.render()
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, false)
    buttonByText(tree, 'profileSave').props.onClick()
    await empty.harness.settle(4)
    tree = empty.render()
    texts = collectText(tree)
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '保存成功后进入只读预览')
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), '新的画像')
    assert.ok(hasText(texts, 'docStatusActive'), '保存后状态变为已生效')
    assert.ok(hasRoleText(tree, 'status', 'profileSaved'))
  } finally {
    await empty.restore()
  }
})

test('画像:页头刷新干净时重读(含编辑中干净基线),脏态不请求、不覆盖草稿并 role=status 提示', async () => {
  let n = 0
  const versions = [PROFILE_CONTENT, '## 刷新后的画像\n', '## 编辑中刷新的基线\n', '## 放弃后补读的画像\n']
  const panel = await mountPanel('ProfileCard', {
    payloads: {
      profile: () => {
        const content = versions[Math.min(n, versions.length - 1)]
        n += 1
        return profileFixture({ content, chars: content.length })
      },
    },
  })
  try {
    let tree = panel.render()
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), versions[0])
    panel.setProps({ refreshKey: 1 })
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(actionsOf(panel.calls).length, 2, '干净预览随 refreshKey 重读文件')
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), versions[1], '预览更新为新内容')

    clickAction(tree, 'profile-edit')
    tree = panel.render()
    assert.equal(editor(tree).props.value, versions[1])
    panel.setProps({ refreshKey: 2 })
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(actionsOf(panel.calls).length, 3, '编辑中但干净 → 允许重读')
    assert.equal(editor(tree).props.value, versions[2], '干净的编辑草稿更新为新读取的基线')
    assert.equal(collectByProp(tree, 'spellCheck').length, 1, '仍在编辑态')
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, true, '新基线未改动 → 保存仍禁用')

    const DRAFT = '## 本地未保存草稿\n'
    typeInto(tree, DRAFT)
    tree = panel.render()
    panel.setProps({ refreshKey: 7 })
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(actionsOf(panel.calls).length, 3, '脏态页头刷新不得重读覆盖草稿')
    assert.equal(editor(tree).props.value, DRAFT, '刷新后草稿原样保留')
    assert.ok(collectText(tree).includes('profileDirty'))
    const editBlock = nodesByClass(tree, 'doc-edit')[0]
    assert.ok(hasRoleText(editBlock, 'status', 'docRefreshKept'), '脏态跳过重读要给出可见 role=status 说明')

    clickAction(tree, 'profile-undo')
    tree = panel.render()
    clickAction(tree, 'profile-discard-confirm')
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(actionsOf(panel.calls).length, 4, '放弃草稿后补读被跳过的刷新')
    assert.equal(collectByProp(tree, 'spellCheck').length, 0)
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), versions[3], '补读展示最新磁盘内容')
    assert.equal(hasRoleText(tree, 'status', 'docRefreshKept'), false, '补读成功后清掉保留草稿提示')
  } finally {
    await panel.restore()
  }
})

test('画像:重读按序号只认最新响应;重读挂起期间开始编辑并输入,响应不覆盖草稿', async () => {
  let n = 0
  const gates = []
  const panel = await mountPanel('ProfileCard', {
    payloads: {
      profile: () => {
        n += 1
        if (n === 1) return profileFixture()
        return new Promise((resolve) => { gates.push(resolve) })
      },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'profile-reload')
    clickAction(tree, 'profile-reload')
    assert.equal(gates.length, 2, '两次点击各发一次重读')
    assert.deepEqual(actionsOf(panel.calls), ['profile', 'profile', 'profile'])

    gates[1](profileFixture({ content: '较新的快照\n', chars: 7 }))
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), '较新的快照\n', '先接受最新一次请求的响应')
    gates[0](profileFixture({ content: '过期的旧快照\n', chars: 8 }))
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), '较新的快照\n', '迟到的旧响应不得回退内容')

    clickAction(tree, 'profile-reload')
    assert.equal(gates.length, 3)
    tree = panel.render()
    clickAction(tree, 'profile-edit')
    tree = panel.render()
    assert.equal(editor(tree).props.value, '较新的快照\n')
    const LOCAL = '编辑中的本地草稿\n'
    typeInto(tree, LOCAL)
    tree = panel.render()
    gates[2](profileFixture({ content: '响应的服务器快照\n', chars: 9 }))
    await panel.harness.settle(4)
    tree = panel.render()
    assert.ok(editor(tree) !== undefined, '输入过草稿后仍留在编辑态')
    assert.equal(editor(tree).props.value, LOCAL, '挂起重读响应不得覆盖请求期间的新输入')
    assert.ok(collectText(tree).includes('profileDirty'))
    assert.equal(buttonByText(tree, 'profileSave').props.disabled, false, '相对新基线仍是脏草稿,可保存')
  } finally {
    await panel.restore()
  }
})

test('画像:来源路径可复制,成功/失败都有 role=status 反馈', async () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  let copied = ''
  let rejectCopy = false
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: (text) => {
          if (rejectCopy) return Promise.reject(new Error('clipboard denied'))
          copied = text
          return Promise.resolve()
        },
      },
    },
  })
  const panel = await mountPanel('ProfileCard', { payloads: { profile: profileFixture() } })
  try {
    let tree = panel.render()
    const copyBtn = nodeByAction(tree, 'doc-copy-path')
    assert.ok(copyBtn !== undefined, '路径旁有复制按钮')
    assert.equal(copyBtn.props['aria-label'], 'docCopyPath')
    clickAction(tree, 'doc-copy-path')
    await panel.harness.settle(2)
    tree = panel.render()
    assert.equal(copied, PROFILE_PATH, '复制内容为来源路径')
    assert.ok(hasRoleText(tree, 'status', 'commonCopied'), '复制成功就地反馈')

    rejectCopy = true
    clickAction(tree, 'doc-copy-path')
    await panel.harness.settle(2)
    tree = panel.render()
    assert.ok(hasRoleText(tree, 'status', 'commonCopyFailed'), '剪贴板拒绝时提示失败')
  } finally {
    await panel.restore()
    if (previousNavigator === undefined) delete globalThis.navigator
    else Object.defineProperty(globalThis, 'navigator', previousNavigator)
  }
})

test('画像:英文界面文案全部走词典,超限/错误/计数不出现中文', async () => {
  const panel = await mountPanel('ProfileCard', {
    payloads: {
      profile: profileFixture({
        content: '# Me\n- concise answers\n', chars: 23, maxChars: 300, injectionChars: 12, pollSeconds: 5,
      }),
    },
    t: enT,
  })
  try {
    let tree = panel.render()
    let texts = collectText(tree)
    assert.equal(hasCJK(texts), false, '英文预览不得出现中文')
    assert.ok(hasText(texts, 'User profile'))
    assert.ok(hasText(texts, 'Edit'))
    assert.ok(hasText(texts, '12 chars injected this turn'))
    clickAction(tree, 'profile-edit')
    tree = panel.render()
    typeInto(tree, 'x'.repeat(301))
    tree = panel.render()
    texts = collectText(tree)
    assert.equal(hasCJK(texts), false, '英文编辑/超限提示不得出现中文')
    assert.ok(hasText(texts, 'Edit: User profile'))
    assert.ok(hasText(texts, 'Save changes'))
    assert.ok(hasText(texts, 'Discard changes'))
    assert.ok(hasText(texts, 'Over the 300-char limit; the backend will reject the save'))
  } finally {
    await panel.restore()
  }
})

// ══ 身份卡 IdentityCard ═══════════════════════════════════════════════════

test('身份卡:挂载即拉 identity,默认只读预览;有内容时不抢焦点,点编辑才开页内编辑器', async () => {
  const panel = await mountPanel('IdentityCard', { payloads: { identity: identityFixture() } })
  try {
    let tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['identity'])
    let texts = collectText(tree)
    for (const key of [
      'identityTitle', 'identityHint', 'identityEdit', 'identityReload', 'identityFootHint',
      'docSource', 'docViewTitle', 'docStatusActive', 'perPoll(5)', 'perInjected(64)',
    ]) {
      assert.ok(hasText(texts, key), `缺少文案 ${key}`)
    }
    assert.ok(hasText(texts, IDENTITY_PATH))
    assert.ok(hasText(texts, `${IDENTITY_CONTENT.length} / 2000 identityChars`))
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '只读预览没有 textarea')
    const preview = nodesByClass(tree, 'doc-preview')[0]
    assert.equal(collectText(preview).join(''), IDENTITY_CONTENT)
    assert.equal(findByText(tree, 'identitySave').length, 0)
    assert.equal(texts.includes('identityDirty'), false)

    clickAction(tree, 'identity-edit')
    tree = panel.render()
    const area = editor(tree)
    assert.ok(area !== undefined, '点编辑才打开页内编辑器')
    assert.equal(area.props.value, IDENTITY_CONTENT)
    assert.equal(area.props['aria-label'], 'identityEditorLabel')
    assert.ok(String(area.props.className).includes('per-editor'))
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, true, '未改动保存禁用')
    const reload = nodeByAction(tree, 'identity-reload')
    assert.notEqual(reload.props.disabled, true, '未改动(不脏)时仍可重新读取')
    assert.equal(reload.props.title, '')
    assert.deepEqual(actionsOf(panel.calls), ['identity'], '编辑不调后端')
  } finally {
    await panel.restore()
  }
})

test('身份卡:空卡给引导空态,点「开始填写」才打开编辑器并聚焦;aria-describedby 关联计数与上限', async () => {
  const panel = await mountPanel('IdentityCard', {
    payloads: { identity: identityFixture({ content: '', chars: 0, injectionChars: 0 }) },
  })
  try {
    let tree = panel.render()
    let texts = collectText(tree)
    for (const key of ['identityEmptyTitle', 'identityEmptyBody', 'identityCreate', 'identityStatusEmpty']) {
      assert.ok(hasText(texts, key), `空态缺少 ${key}`)
    }
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '空卡不预先展开 textarea')
    clickAction(tree, 'identity-edit')
    tree = panel.render()
    const area = editor(tree)
    assert.ok(area !== undefined, '点开始填写才打开编辑器')
    assert.equal(area.props.value, '')
    assert.equal(area.props.disabled, false)
    assert.equal(area.props.autoFocus, true, '开始填写后聚焦编辑器')
    assert.equal(area.props['aria-label'], 'identityEditorLabel')
    assert.equal(nodeByAction(tree, 'identity-save').props.disabled, true)
    assert.deepEqual(actionsOf(panel.calls), ['identity'], '打开编辑器不调后端')

    const ids = String(area.props['aria-describedby'] ?? '').split(' ').filter((id) => id !== '')
    assert.equal(ids.length, 2, 'aria-describedby 指向字符数与上限两段说明')
    assert.equal(new Set(ids).size, 2, '两个 id 不重复')
    const described = collectByProp(tree, 'id').filter((node) => ids.includes(node.props.id))
    assert.equal(described.length, 2, '两段说明元素真实存在')
    const describedText = described.map((node) => collectText(node).join(' ')).join(' | ')
    assert.ok(hasText(describedText, '0 / 2000 identityChars'), '关联到字符数')
    assert.ok(hasText(describedText, 'identityLimit(2000)'), '关联到上限说明')

    clickAction(tree, 'identity-undo')
    tree = panel.render()
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '未改动退出不确认')
    assert.equal(collectText(tree).includes('docDiscardTitle'), false)
    assert.ok(hasText(collectText(tree), 'identityEmptyTitle'))
  } finally {
    await panel.restore()
  }
})

test('身份卡:改动脏态;放弃先内联确认,继续编辑保留草稿,确认后本地回文件内容不调后端', async () => {
  const panel = await mountPanel('IdentityCard', { payloads: { identity: identityFixture() } })
  const NEXT = '新的身份草稿\n'
  try {
    let tree = panel.render()
    clickAction(tree, 'identity-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    let texts = collectText(tree)
    assert.ok(texts.includes('identityDirty'))
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, false)
    assert.equal(nodeByAction(tree, 'identity-reload').props.disabled, true)
    assert.equal(nodeByAction(tree, 'identity-reload').props.title, 'identityReloadBlocked')
    assert.ok(findByText(tree, 'identityUndo').length > 0)

    clickAction(tree, 'identity-undo')
    tree = panel.render()
    texts = collectText(tree)
    assert.ok(hasText(texts, 'docDiscardTitle'))
    assert.equal(editor(tree).props.value, NEXT, '确认前草稿不丢')
    assert.deepEqual(actionsOf(panel.calls), ['identity'])
    clickAction(tree, 'identity-discard-keep')
    tree = panel.render()
    assert.equal(hasText(collectText(tree), 'docDiscardTitle'), false)
    assert.equal(editor(tree).props.value, NEXT)
    assert.ok(collectText(tree).includes('identityDirty'))

    clickAction(tree, 'identity-undo')
    tree = panel.render()
    clickAction(tree, 'identity-discard-confirm')
    tree = panel.render()
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '确认放弃回只读预览')
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), IDENTITY_CONTENT)
    texts = collectText(tree)
    assert.equal(texts.includes('identityDirty'), false)
    assert.deepEqual(actionsOf(panel.calls), ['identity'], '放弃草稿只改本地,不调后端')
  } finally {
    await panel.restore()
  }
})

test('身份卡:保存成功后自动重读;重读挂起期间 busy 覆盖禁用、重复点击只写一次,完成后回只读预览', async () => {
  let n = 0
  let release
  const NEXT = '保存后的身份卡内容\n'
  const panel = await mountPanel('IdentityCard', {
    payloads: {
      identity: () => {
        n += 1
        if (n === 1) return identityFixture()
        return new Promise((resolve) => { release = resolve })
      },
      identitySave: { ok: true, chars: NEXT.length },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'identity-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    const saveNode = buttonByText(tree, 'identitySave')
    saveNode.props.onClick()
    await panel.harness.settle(2)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['identity', 'identitySave', 'identity'], '保存后自动重读(挂起中)')
    assert.ok(release !== undefined, '保存成功后发出了重读请求')

    assert.equal(editor(tree).props.disabled, true, 'busy 期间编辑区禁用')
    assert.ok(hasText(collectText(tree), 'identitySaving'), '保存/重读未完成时显示进行中')
    assert.equal(nodeByAction(tree, 'identity-reload').props.disabled, true, 'busy 期间不能重新读取')
    assert.equal(nodeByAction(tree, 'identity-save').props.disabled, true)
    const pendingTexts = collectText(tree).join(' ')
    assert.equal(pendingTexts.includes('identitySaved'), false, '重读未完成前不先宣布已保存')

    saveNode.props.onClick()
    await panel.harness.settle(2)
    assert.equal(panel.calls.filter((call) => call.action === 'identitySave').length, 1,
      '同一轮 busy 里重复点击只发一次 identitySave')

    release(identityFixture({ content: NEXT, chars: NEXT.length }))
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '重读成功后回只读预览')
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), NEXT, '预览以服务端重读结果为准')
    assert.ok(hasRoleText(tree, 'status', 'identitySaved'), '重读成功后 role=status 已保存')
    const texts = collectText(tree)
    assert.ok(hasText(texts, `${NEXT.length} / 2000 identityChars`), '字数更新为保存响应/重读后的值')
    assert.equal(texts.includes('identityDirty'), false)
    assert.deepEqual(actionsOf(panel.calls), ['identity', 'identitySave', 'identity'], '保存只触发一次自动重读')
    assert.equal(panel.calls.find((call) => call.action === 'identitySave').body.content, NEXT)
  } finally {
    await panel.restore()
  }
})

test('身份卡:保存失败保留草稿并在编辑块内 role=alert 报错;再次保存成功并重读', async () => {
  let attempts = 0
  let stored = IDENTITY_CONTENT
  const NEXT = '写失败后重试成功的身份卡\n'
  const panel = await mountPanel('IdentityCard', {
    payloads: {
      identity: () => identityFixture({ content: stored, chars: stored.length }),
      identitySave: (body) => {
        attempts += 1
        if (attempts === 1) return new Error('身份卡写入被拒绝')
        stored = body.content
        return { ok: true, chars: body.content.length }
      },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'identity-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    buttonByText(tree, 'identitySave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['identity', 'identitySave'], '失败不自动重读/重试')
    assert.equal(editor(tree).props.value, NEXT, '保存失败保留草稿')
    assert.ok(collectText(tree).includes('identityDirty'))
    const editBlock = nodesByClass(tree, 'doc-edit')[0]
    assert.ok(hasRoleText(editBlock, 'alert', '身份卡写入被拒绝'), '错误保留在编辑块内就地展示')
    assert.equal(collectText(tree).includes('identitySaved'), false)
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, false, '失败后保存可再次点击')

    buttonByText(tree, 'identitySave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['identity', 'identitySave', 'identitySave', 'identity'],
      '重试成功再次走保存 + 自动重读')
    assert.equal(collectByProp(tree, 'spellCheck').length, 0)
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), NEXT)
    assert.ok(hasRoleText(tree, 'status', 'identitySaved'))
  } finally {
    await panel.restore()
  }
})

test('身份卡:保存成功但自动重读失败——保留刚保存的干净内容、就地说明可重试,重试成功恢复', async () => {
  let n = 0
  const NEXT = '已保存但刷新失败的内容\n'
  const panel = await mountPanel('IdentityCard', {
    payloads: {
      identity: () => {
        n += 1
        if (n === 1) return identityFixture()
        if (n === 2) return new Error('刷新挂了')
        return identityFixture({ content: NEXT, chars: NEXT.length })
      },
      identitySave: { ok: true, chars: NEXT.length },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'identity-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    buttonByText(tree, 'identitySave').props.onClick()
    await panel.harness.settle(6)
    tree = panel.render()
    const texts = collectText(tree)
    assert.deepEqual(actionsOf(panel.calls), ['identity', 'identitySave', 'identity'], '自动重读只尝试一次')
    assert.equal(hasText(texts, 'identitySaved'), false, '失败时不让「已保存」与错误说明并存')
    assert.ok(hasText(texts, 'identityReloadFailedAfterSave(刷新挂了)'), '失败文案说明已保存但重读失败并带原因')
    assert.ok(hasRoleText(tree, 'alert', '刷新挂了'), '错误以 role=alert 就地展示')
    assert.equal(texts.includes('identityDirty'), false, '已保存成功 → 不显示未保存')
    const area = editor(tree)
    assert.ok(area !== undefined, '重读失败仍停留在编辑块内可见错误')
    assert.equal(area.props.value, NEXT, '编辑器保留刚保存的内容')
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, true, '干净状态保存禁用')
    const retry = nodeByAction(tree, 'identity-retry')
    assert.ok(retry !== undefined, '重读失败给重试入口')

    retry.props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['identity', 'identitySave', 'identity', 'identity'])
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '重试成功后退出编辑回只读预览')
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), NEXT)
    assert.ok(hasRoleText(tree, 'status', 'identitySaved'), '重试成功恢复已保存提示')
    assert.equal(hasRoleText(tree, 'alert', 'identityReloadFailedAfterSave'), false, '成功后清掉错误')
  } finally {
    await panel.restore()
  }
})

test('身份卡:busy 窗口内自动重读挂起时继续输入——重读结果不覆盖新草稿,之后仍可保存', async () => {
  let n = 0
  let release
  const NEXT = '保存后的第一版\n'
  const APPENDED = NEXT + '追加'
  const panel = await mountPanel('IdentityCard', {
    payloads: {
      identity: () => {
        n += 1
        if (n === 1) return identityFixture()
        return new Promise((resolve) => { release = resolve })
      },
      identitySave: { ok: true, chars: NEXT.length },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'identity-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    buttonByText(tree, 'identitySave').props.onClick()
    await panel.harness.settle(2)
    tree = panel.render()
    assert.equal(editor(tree).props.value, NEXT)
    assert.ok(release !== undefined)

    // 禁用只是 DOM 属性;真实并发里旧渲染树 / 输入法仍可能触发 onChange,编辑器必须保新输入。
    editor(tree).props.onChange({ target: { value: APPENDED } })
    tree = panel.render()
    assert.equal(editor(tree).props.value, APPENDED, '挂起期间输入先反映在草稿')
    assert.ok(collectText(tree).includes('identityDirty'))
    assert.equal(nodeByAction(tree, 'identity-save').props.disabled, true, '重读未回前仍 busy')

    release(identityFixture({ content: NEXT, chars: NEXT.length }))
    await panel.harness.settle(4)
    tree = panel.render()
    assert.ok(editor(tree) !== undefined, '保存后仍有新输入 → 保持编辑态')
    assert.equal(editor(tree).props.value, APPENDED, '重读结果不得覆盖挂起期间的新输入')
    assert.ok(collectText(tree).includes('identityDirty'), '相对刚保存的基线仍是脏草稿')
    assert.equal(hasRoleText(tree, 'status', 'identitySaved'), false, '草稿更新后不再显示旧的已保存成功提示')
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, false, '重读完成后可保存追加内容')
    assert.deepEqual(actionsOf(panel.calls), ['identity', 'identitySave', 'identity'])
  } finally {
    await panel.restore()
  }
})

test('身份卡:页头刷新干净时重读(含编辑中基线),脏态不请求不覆盖并给 role=status 提示', async () => {
  let n = 0
  const versions = [IDENTITY_CONTENT, '刷新后的身份卡\n', '编辑中刷新的基线\n', '放弃后补读的身份卡\n']
  const panel = await mountPanel('IdentityCard', {
    payloads: {
      identity: () => {
        const content = versions[Math.min(n, versions.length - 1)]
        n += 1
        return identityFixture({ content, chars: content.length })
      },
    },
  })
  try {
    let tree = panel.render()
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), versions[0])
    panel.setProps({ refreshKey: 1 })
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(actionsOf(panel.calls).length, 2, '干净预览随 refreshKey 重读')
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), versions[1])

    clickAction(tree, 'identity-edit')
    tree = panel.render()
    panel.setProps({ refreshKey: 2 })
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(actionsOf(panel.calls).length, 3, '编辑中但干净也重读')
    assert.equal(editor(tree).props.value, versions[2], '干净草稿更新为新基线')
    assert.equal(collectByProp(tree, 'spellCheck').length, 1, '仍在编辑态')
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, true)

    const DRAFT = '身份卡本地草稿\n'
    typeInto(tree, DRAFT)
    tree = panel.render()
    panel.setProps({ refreshKey: 9 })
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(actionsOf(panel.calls).length, 3, '脏态不重读')
    assert.equal(editor(tree).props.value, DRAFT, '草稿不被刷新覆盖')
    assert.ok(collectText(tree).includes('identityDirty'))
    assert.ok(hasRoleText(nodesByClass(tree, 'doc-edit')[0], 'status', 'docRefreshKept'))

    clickAction(tree, 'identity-undo')
    tree = panel.render()
    clickAction(tree, 'identity-discard-confirm')
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(actionsOf(panel.calls).length, 4, '放弃后补读被跳过的刷新')
    assert.equal(collectByProp(tree, 'spellCheck').length, 0)
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), versions[3])
    assert.equal(hasRoleText(tree, 'status', 'docRefreshKept'), false)
  } finally {
    await panel.restore()
  }
})

test('身份卡:truncated 警告并禁存(直接调用保存也不发请求)', async () => {
  const panel = await mountPanel('IdentityCard', {
    payloads: { identity: identityFixture({ truncated: true }), identitySave: { ok: true } },
  })
  try {
    let tree = panel.render()
    let texts = collectText(tree)
    assert.ok(hasText(texts, 'identityTruncatedTitle'))
    assert.ok(hasText(texts, 'identityTruncated(20000)'))
    clickAction(tree, 'identity-edit')
    tree = panel.render()
    typeInto(tree, '新身份草稿\n')
    tree = panel.render()
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, true, '截断时禁存')
    buttonByText(tree, 'identitySave').props.onClick()
    await panel.harness.settle(2)
    assert.deepEqual(actionsOf(panel.calls), ['identity'], '直接触发保存入口也必须拒绝写回截断内容')
    assert.ok(hasText(collectText(tree), 'identityTruncatedTitle'), '截断警告在编辑态仍可见')
  } finally {
    await panel.restore()
  }
})

test('身份卡:maxChars 读服务端字段,0 / 恰好等于上限 / 缺失都不崩,也不把 undefined / NaN 送上屏', async () => {
  const zero = await mountPanel('IdentityCard', {
    payloads: { identity: identityFixture({ content: 'a', chars: 1, maxChars: 0, injectionChars: 0 }) },
  })
  try {
    let tree = zero.render()
    let texts = collectText(tree)
    assert.ok(hasText(texts, '1 / 0 identityChars'), '上限 0 原样展示')
    assert.equal(hasText(texts, 'undefined') || hasText(texts, 'NaN'), false)
    clickAction(tree, 'identity-edit')
    tree = zero.render()
    texts = collectText(tree)
    assert.ok(hasText(texts, 'identityOverLimit(0)'), '非空内容在 0 上限下即超限')
    assert.equal(nodesByClass(tree, 'per-charcount')[0].props['data-over'], 'true')
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, true)
    assert.equal(findByText(tree, 'identitySave').length, 1)
    assert.equal(hasText(texts, 'undefined') || hasText(texts, 'NaN'), false)
  } finally {
    await zero.restore()
  }

  const missing = await mountPanel('IdentityCard', {
    payloads: { identity: identityFixture({ content: 'a', chars: 1, maxChars: undefined, injectionChars: 0 }) },
  })
  try {
    let tree = missing.render()
    let texts = collectText(tree)
    assert.ok(hasText(texts, '1 / ? identityChars'), '缺 maxChars 不猜上限')
    assert.equal(hasText(texts, 'undefined') || hasText(texts, 'NaN'), false)
    clickAction(tree, 'identity-edit')
    tree = missing.render()
    typeInto(tree, '长于任何未声明上限的草稿')
    tree = missing.render()
    texts = collectText(tree)
    assert.equal(hasText(texts, 'identityOverLimit'), false, '缺上限时不凭预览常量判超限')
    assert.equal(nodesByClass(tree, 'per-charcount')[0].props['data-over'], 'false')
    assert.ok(hasText(collectText(nodesByClass(tree, 'per-charcount')[0]), '/ ? identityChars'))
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, false, '缺上限仍可提交,由后端裁决')
    assert.equal(hasText(texts, 'undefined') || hasText(texts, 'NaN'), false)
  } finally {
    await missing.restore()
  }

  const boundary = await mountPanel('IdentityCard', {
    payloads: { identity: identityFixture({ content: 'a', chars: 1, maxChars: 5, injectionChars: 0 }) },
  })
  try {
    let tree = boundary.render()
    clickAction(tree, 'identity-edit')
    tree = boundary.render()
    typeInto(tree, 'abcde')
    tree = boundary.render()
    assert.equal(hasText(collectText(tree), 'identityOverLimit'), false)
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, false, '等于上限可保存')
    typeInto(tree, 'abcdef')
    tree = boundary.render()
    assert.ok(hasText(collectText(tree), 'identityOverLimit(5)'))
    assert.equal(buttonByText(tree, 'identitySave').props.disabled, true)
    assert.equal(nodesByClass(tree, 'per-charcount')[0].props['data-over'], 'true')
  } finally {
    await boundary.restore()
  }
})

test('身份卡:读取失败显示错误横幅,首屏失败不摆骨架屏,可重试恢复', async () => {
  let n = 0
  const panel = await mountPanel('IdentityCard', {
    payloads: {
      identity: () => {
        n += 1
        return n === 1 ? new Error('身份卡运行时缺席') : identityFixture()
      },
    },
  })
  try {
    let tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['identity'])
    assert.equal(nodesByClass(tree, 'mem-skeleton').length, 0)
    let texts = collectText(tree)
    assert.ok(texts.includes('commonError'))
    assert.ok(hasText(texts, '身份卡运行时缺席'))
    assert.ok(hasRoleText(tree, 'alert', '身份卡运行时缺席'))
    const retry = nodeByAction(tree, 'identity-retry')
    assert.ok(retry !== undefined)
    retry.props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['identity', 'identity'])
    texts = collectText(tree)
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), IDENTITY_CONTENT)
    assert.equal(hasText(texts, 'commonError'), false)
  } finally {
    await panel.restore()
  }
})

test('身份卡:显式配置的文件不存在才警告路径并可去配置;默认路径缺失只给空态', async () => {
  const navigated = []
  const configured = await mountPanel('IdentityCard', {
    payloads: { identity: identityFixture({ exists: false, content: '', chars: 0, injectionChars: 0 }) },
    onNavigate: (...args) => navigated.push(args),
  })
  try {
    let tree = configured.render()
    let texts = collectText(tree)
    assert.ok(hasText(texts, 'identityMissingTitle'), '显式配置却不存在 → 警告路径可能写错')
    assert.ok(hasText(texts, 'identityMissing(C:/Users/x/IDENTITY.md)'), '告警带具体路径')
    assert.ok(hasText(texts, 'identityEmptyTitle'), '同时给空态(保存一次即可创建)')
    clickAction(tree, 'identity-go-config')
    assert.deepEqual(navigated, [['config']], '缺失路径时可直达配置页')
    assert.deepEqual(actionsOf(configured.calls), ['identity'])
  } finally {
    await configured.restore()
  }

  const defaulted = await mountPanel('IdentityCard', {
    payloads: { identity: identityFixture({ exists: false, content: '', chars: 0, injectionChars: 0, configured: false }) },
  })
  try {
    const tree = defaulted.render()
    const texts = collectText(tree)
    assert.equal(hasText(texts, 'identityMissingTitle'), false, '默认路径没有文件是正常的,不警告')
    assert.equal(nodeByAction(tree, 'identity-go-config'), undefined)
    assert.ok(hasText(texts, 'identityEmptyTitle'))
  } finally {
    await defaulted.restore()
  }
})

test('身份卡:两次重读乱序返回只认最新一次,旧响应不回退内容', async () => {
  let n = 0
  const gates = []
  const panel = await mountPanel('IdentityCard', {
    payloads: {
      identity: () => {
        n += 1
        if (n === 1) return identityFixture()
        return new Promise((resolve) => { gates.push(resolve) })
      },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'identity-reload')
    clickAction(tree, 'identity-reload')
    assert.equal(gates.length, 2)
    assert.deepEqual(actionsOf(panel.calls), ['identity', 'identity', 'identity'])
    gates[1](identityFixture({ content: '较新的快照\n', chars: 7 }))
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), '较新的快照\n', '先认最新请求的响应')
    gates[0](identityFixture({ content: '过期的旧快照\n', chars: 8 }))
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), '较新的快照\n', '迟到的旧响应被丢弃')
  } finally {
    await panel.restore()
  }
})

test('身份卡:英文界面字典完整(missing / truncated / 超限 / 计数),不出现中文', async () => {
  const full = await mountPanel('IdentityCard', {
    payloads: { identity: identityFixture({ content: 'I am Vector.\n', chars: 13, injectionChars: 8 }) }, t: enT,
  })
  try {
    let tree = full.render()
    let texts = collectText(tree)
    assert.equal(hasCJK(texts), false, '英文预览不得出现中文')
    assert.ok(hasText(texts, 'Identity card'))
    assert.ok(hasText(texts, 'Edit'))
    assert.ok(hasText(texts, 'Reload file'))
    assert.ok(hasText(texts, '8 chars injected this turn'))
    clickAction(tree, 'identity-edit')
    tree = full.render()
    texts = collectText(tree)
    assert.equal(hasCJK(texts), false, '英文编辑不得出现中文')
    assert.ok(hasText(texts, 'Edit: Identity card'))
    assert.equal(editor(tree).props['aria-label'], 'Identity card content')
    assert.ok(hasText(texts, 'Save changes'))
    assert.ok(hasText(texts, 'Discard changes'))
    typeInto(tree, 'x'.repeat(2001))
    tree = full.render()
    texts = collectText(tree)
    assert.equal(hasCJK(texts), false, '英文超限提示不得出现中文')
    assert.ok(hasText(texts, 'Over the 2000-char limit; the backend will reject the save'))
  } finally {
    await full.restore()
  }

  const missing = await mountPanel('IdentityCard', {
    payloads: { identity: identityFixture({ exists: false, content: '', chars: 0, injectionChars: 0 }) }, t: enT,
  })
  try {
    const texts = collectText(missing.render())
    assert.equal(hasCJK(texts), false, '英文缺失告警不得出现中文')
    assert.ok(hasText(texts, 'Identity card file not found'))
    assert.ok(hasText(texts, 'C:/Users/x/IDENTITY.md'))
    assert.ok(hasText(texts, 'The identity card is empty'))
  } finally {
    await missing.restore()
  }

  const truncated = await mountPanel('IdentityCard', {
    payloads: { identity: identityFixture({ content: 'I am Vector.\n', chars: 13, truncated: true, injectionChars: 0 }) }, t: enT,
  })
  try {
    let tree = truncated.render()
    assert.equal(hasCJK(collectText(tree)), false, '英文截断告警不得出现中文')
    assert.ok(hasText(collectText(tree), 'File too large; only the first part was loaded'))
    clickAction(tree, 'identity-edit')
    tree = truncated.render()
    const texts = collectText(tree)
    assert.equal(hasCJK(texts), false, '英文编辑态截断告警不得出现中文')
    assert.ok(hasText(texts, 'Saving is disabled to avoid overwriting the rest of the file'))
  } finally {
    await truncated.restore()
  }
})

// ══ SOUL SoulCard ═════════════════════════════════════════════════════════

test('SOUL:挂载即拉 soul;头部元信息、只读预览、两个开关与最近 3 版就位', async () => {
  const panel = await mountPanel('SoulCard', { payloads: { soul: soulFixture() } })
  try {
    const tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['soul'])
    const texts = collectText(tree)
    for (const key of [
      'soulTitle', 'soulHint', 'soulMaster', 'soulSelfEdit', 'docSource', 'docStatusActive',
      'soulPreviewTitle', 'soulPreviewHint', 'soulEdit', 'soulRecentVersions', 'soulAllHistory',
      'soulFootHint', 'commonCopy',
    ]) {
      assert.ok(hasText(texts, key), `缺少文案 ${key}`)
    }
    const meta = collectByProp(tree, 'className').find((node) => node.props.className === 'mem-soul-meta soul-meta')
    assert.ok(meta !== undefined, '元信息容器保留旧 className 契约')
    const metaText = collectText(meta).join(' ')
    assert.ok(metaText.includes(SOUL_PATH), '元信息展示来源路径')
    assert.ok(hasText(metaText, `${SOUL_CONTENT.length} / 2000 soulCharsUnit`), '字符/上限')
    assert.ok(hasText(metaText, 'soulTodayEdit 1/5'), '今日提议 used/budget')
    assert.ok(hasText(metaText, 'soulVersionCount 4'), '版本数')
    assert.ok(hasText(metaText, 'soulLastVersion'), '最后一版时间')
    assert.ok(hasText(metaText, 'soulAuthorAgent'), '最后一版作者')
    assert.equal(hasText(texts, 'soulNoFile'), false, '有内容不标文件不存在')

    const switches = collectByProp(tree, 'role').filter((node) => node.props.role === 'switch')
    assert.equal(switches.length, 2, '页头两个开关')
    assert.equal(switches[0].props['aria-label'], 'soulMaster')
    assert.equal(switches[1].props['aria-label'], 'soulSelfEdit')
    assert.equal(switches[0].props['data-on'], 'true')
    assert.equal(switches[1].props['data-on'], 'true')
    assert.equal(switches[1].props['data-disabled'], 'false')

    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '默认只读预览没有 textarea')
    const preview = nodesByClass(tree, 'mem-soul-preview')[0]
    assert.ok(preview !== undefined)
    assert.ok(hasText(collectText(preview).join(''), SOUL_CONTENT))
    assert.notEqual(nodeByAction(tree, 'soul-edit').props.disabled, true, '「编辑」可用')
    const hist = nodesByClass(tree, 'soul-history')[0]
    assert.ok(hist !== undefined)
    assert.equal(nodesByClass(hist, 'mem-soul-v').length, 3, '卡片只展示最近 3 版')
    assert.equal(nodesByClass(hist, 'when').length, 3, '每行一个本地时间')
    assert.equal(findByText(hist, 'soulDiff').length, 3)
    assert.equal(findByText(hist, 'soulRollback').length, 3)
    assert.ok(hasText(texts, '11-01 16:00'), '历史时间按本地时区显示(UTC+8 08:00Z → 16:00)')
  } finally {
    await panel.restore()
  }
})

test('SOUL:两个开关写 configForms 并订阅快照;总开关关闭时允许提议置灰失效,编辑入口仍可用', async () => {
  const form = createConfigForm({ soulEnabled: true, soulSelfEditEnabled: true })
  const panel = await mountPanel('SoulCard', { payloads: { soul: soulFixture() }, form })
  try {
    const switchesOf = (tree) => collectByProp(tree, 'role').filter((node) => node.props.role === 'switch')
    let tree = panel.render()
    let [master, self] = switchesOf(tree)
    assert.equal(master.props['aria-checked'], 'true')
    assert.equal(master.props.title, 'soulMasterHint')
    assert.equal(master.props.tabIndex, 0)
    assert.equal(self.props['aria-checked'], 'true')
    assert.equal(panel.harness.subscriptionCount(), 1, '真的订阅了 form 快照')

    form.push({ value: { ...form.getSnapshot().value, soulSelfEditEnabled: false } })
    tree = panel.harness.tree // 不手动 rerender:订阅通知应已自动更新
    ;[master, self] = switchesOf(tree)
    assert.equal(self.props['data-on'], 'false', '宿主推来新值后开关自动更新')
    assert.equal(self.props['aria-checked'], 'false')
    assert.equal(master.props['data-on'], 'true')

    self.props.onClick()
    await panel.harness.settle(2)
    assert.deepEqual(form.mutations[0], [{ op: 'set', path: ['soulSelfEditEnabled'], value: true }],
      '点击自改开关写回正确的 path/value')
    tree = panel.harness.tree
    ;[master, self] = switchesOf(tree)
    assert.equal(self.props['data-on'], 'true')

    master.props.onClick()
    await panel.harness.settle(2)
    assert.deepEqual(form.mutations[1], [{ op: 'set', path: ['soulEnabled'], value: false }])
    tree = panel.harness.tree
    ;[master, self] = switchesOf(tree)
    assert.equal(master.props['data-on'], 'false')
    assert.equal(self.props['data-disabled'], 'true', '总开关关掉 → 允许提议置灰')
    assert.equal(self.props['aria-disabled'], 'true')
    assert.equal(self.props.tabIndex, -1, '置灰后不可聚焦')
    assert.equal(self.props.title, 'soulSelfEditDisabled')
    self.props.onClick()
    self.props.onKeyDown({ key: ' ', preventDefault() {} })
    await panel.harness.settle(2)
    assert.equal(form.mutations.length, 2, '置灰后点击/键盘都不改配置')
    assert.equal(hasText(collectText(tree), 'soulSelfEdit'), true)

    const masterBefore = master
    const prevent = { prevented: false, preventDefault() { this.prevented = true } }
    masterBefore.props.onKeyDown({ key: 'Enter', preventDefault: prevent.preventDefault.bind(prevent) })
    await panel.harness.settle(2)
    assert.equal(prevent.prevented, true, '键盘操作被接管')
    assert.deepEqual(form.mutations[2], [{ op: 'set', path: ['soulEnabled'], value: true }])
    tree = panel.harness.tree
    ;[master, self] = switchesOf(tree)
    assert.equal(self.props['data-disabled'], 'false')
    assert.equal(self.props.tabIndex, 0)

    // 总开关关闭时「编辑」入口仍可用,而且进入的是页内编辑器(无覆盖层)。
    form.push({ value: { ...form.getSnapshot().value, soulEnabled: false } })
    tree = panel.harness.tree
    assert.equal(collectByProp(tree, 'role').filter((n) => n.props.role === 'switch')[0].props['data-on'], 'false')
    assert.notEqual(nodeByAction(tree, 'soul-edit').props.disabled, true, '「编辑」不得被总开关置灰')
    clickAction(tree, 'soul-edit')
    tree = panel.harness.tree
    assert.ok(hasText(collectText(tree), 'soulEditorTitle'), '点击后打开页内编辑器')
    assert.equal(collectByProp(tree, 'spellCheck').length, 1)
    assert.equal(nodesByClass(tree, 'mem-overlay').length, 0, '编辑不再弹出全屏覆盖层')
  } finally {
    await panel.restore()
  }
})

test('SOUL:开关写入失败在开关旁 role=alert 可见;失败不改状态,重试成功后错误消失', async () => {
  const form = createConfigForm({ soulEnabled: true, soulSelfEditEnabled: true })
  const originalMutate = form.mutate
  let throwNext = false
  let rejectNext = true
  form.mutate = (ops) => {
    if (rejectNext) return Promise.resolve(false)
    if (throwNext) return Promise.reject(new Error('配置写入炸了'))
    return originalMutate(ops)
  }
  const panel = await mountPanel('SoulCard', { payloads: { soul: soulFixture() }, form })
  try {
    let tree = panel.render()
    const master = () => collectByProp(tree, 'role').filter((n) => n.props.role === 'switch')[0]
    master().props.onClick()
    await panel.harness.settle(3)
    tree = panel.harness.tree
    assert.ok(hasRoleText(tree, 'alert', 'configWriteFailed'), '宿主拒绝写入时开关旁 role=alert 提示')
    assert.equal(master().props['data-on'], 'true', '失败不改配置状态')
    assert.equal(form.mutations.length, 0)

    rejectNext = false
    master().props.onClick()
    await panel.harness.settle(3)
    tree = panel.harness.tree
    assert.equal(hasRoleText(tree, 'alert', 'configWriteFailed'), false, '重试成功清掉错误')
    assert.equal(form.mutations.length, 1)
    assert.deepEqual(form.mutations[0], [{ op: 'set', path: ['soulEnabled'], value: false }])
    assert.equal(master().props['data-on'], 'false')

    throwNext = true
    master().props.onClick()
    await panel.harness.settle(3)
    tree = panel.harness.tree
    assert.ok(hasRoleText(tree, 'alert', '配置写入炸了'), '异常原因在触发处可见')
    assert.equal(master().props['data-on'], 'false', '异常也不改配置状态')
  } finally {
    await panel.restore()
  }
})

test('SOUL:页内编辑不弹覆盖层;脏态放弃先确认,确认后本地回只读预览', async () => {
  const panel = await mountPanel('SoulCard', { payloads: { soul: soulFixture() } })
  const DRAFT = '新的人格设定'
  try {
    let tree = panel.render()
    clickAction(tree, 'soul-edit')
    tree = panel.render()
    assert.equal(nodesByClass(tree, 'mem-overlay').length, 0, '页内编辑模式不再打开全屏覆盖层')
    const editBlock = nodesByClass(tree, 'soul-current-edit')[0]
    assert.ok(editBlock !== undefined, '编辑器在当前版本块内')
    let texts = collectText(tree)
    for (const key of ['soulEditorTitle', 'soulEditorSub', 'soulSave', 'soulUndo']) {
      assert.ok(hasText(texts, key), `页内编辑缺少 ${key}`)
    }
    const area = editor(tree)
    assert.ok(area !== undefined)
    assert.equal(area.props.value, SOUL_CONTENT)
    assert.equal(area.props.autoFocus, true)
    assert.ok(String(area.props.className).includes('per-editor'))
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, true, '未改动保存禁用')
    assert.equal(texts.includes('soulDirty'), false)
    assert.deepEqual(actionsOf(panel.calls), ['soul'])

    typeInto(tree, DRAFT)
    tree = panel.render()
    texts = collectText(tree)
    assert.ok(texts.includes('soulDirty'), '改动出现脏标记')
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, false)
    assert.equal(nodeByAction(tree, 'soul-reload').props.disabled, true, '脏态禁用重新读取')
    assert.equal(nodeByAction(tree, 'soul-reload').props.title, 'soulReloadBlocked')
    const count = nodesByClass(tree, 'mem-charcount')[0]
    assert.ok(count !== undefined)
    assert.equal(count.props['data-over'], 'false')
    assert.ok(hasText(collectText(count).join(' '), `${DRAFT.length} / 2000 soulCharsUnit`))

    clickAction(tree, 'soul-undo')
    tree = panel.render()
    texts = collectText(tree)
    assert.ok(hasText(texts, 'docDiscardTitle'))
    assert.equal(editor(tree).props.value, DRAFT, '确认前不丢草稿')
    assert.deepEqual(actionsOf(panel.calls), ['soul'])
    clickAction(tree, 'soul-discard-keep')
    tree = panel.render()
    assert.equal(hasText(collectText(tree), 'docDiscardTitle'), false)
    assert.equal(editor(tree).props.value, DRAFT)
    assert.ok(collectText(tree).includes('soulDirty'))

    clickAction(tree, 'soul-undo')
    tree = panel.render()
    clickAction(tree, 'soul-discard-confirm')
    tree = panel.render()
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '确认放弃退出编辑回只读预览')
    assert.ok(hasText(collectText(nodesByClass(tree, 'mem-soul-preview')[0]).join(''), SOUL_CONTENT))
    assert.equal(collectText(tree).includes('soulDirty'), false)
    assert.equal(nodesByClass(tree, 'mem-overlay').length, 0)
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '放弃只改本地草稿')
  } finally {
    await panel.restore()
  }
})

test('SOUL:未改动或改回原文都不能保存生成版本(直接调用保存入口也不发 soulSave)', async () => {
  const panel = await mountPanel('SoulCard', {
    payloads: { soul: soulFixture(), soulSave: { ok: true, id: 'should_not_happen' } },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'soul-edit')
    tree = panel.render()
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, true, '未改动保存禁用')
    buttonByText(tree, 'soulSave').props.onClick()
    await panel.harness.settle(2)
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '未改动绝不生成空版本')

    typeInto(tree, '临时改动')
    tree = panel.render()
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, false)
    typeInto(tree, SOUL_CONTENT)
    tree = panel.render()
    assert.equal(collectText(tree).includes('soulDirty'), false, '改回原文后不再脏')
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, true, '净零改动保存又禁用')
    buttonByText(tree, 'soulSave').props.onClick()
    await panel.harness.settle(2)
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '改回原文同样不发 soulSave')
    assert.equal(editor(tree).props.value, SOUL_CONTENT)
  } finally {
    await panel.restore()
  }
})

test('SOUL:保存走页内 soulSave,成功后自动重读刷新历史/字数并 role=status;重读挂起期间禁止再编辑', async () => {
  let n = 0
  let release
  const NEXT = '## 新 SOUL\n'
  const newEntry = { id: 'soul_v5', ts: '2026-11-02T08:00:00.000Z', author: 'user', reason: '用户编辑', before: 11, after: NEXT.length }
  const panel = await mountPanel('SoulCard', {
    payloads: {
      soul: () => {
        n += 1
        if (n === 1) return soulFixture()
        return new Promise((resolve) => { release = resolve })
      },
      soulSave: { ok: true, id: 'soul_v5', chars: NEXT.length },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'soul-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    buttonByText(tree, 'soulSave').props.onClick()
    await panel.harness.settle(2)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulSave', 'soul'], '保存成功自动重读')
    assert.ok(release !== undefined)
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '保存成功后立即退出编辑')
    assert.ok(hasText(collectText(nodesByClass(tree, 'mem-soul-preview')[0]).join(''), NEXT), '乐观展示刚保存内容')
    assert.equal(nodeByAction(tree, 'soul-edit').props.disabled, true, '自动重读未完成时禁用再次编辑')
    assert.equal(nodeByAction(tree, 'soul-reload').props.disabled, true, 'busy 期间禁用重新读取')
    assert.equal(collectText(tree).includes('soulSaved'), false, '重读未完成不先宣布完成')

    release(soulFixture({
      content: NEXT, chars: NEXT.length,
      history: [newEntry, ...HISTORY],
      lastVersion: { ts: newEntry.ts, author: 'user' },
    }))
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulSave', 'soul'])
    assert.equal(panel.calls.find((call) => call.action === 'soulSave').body.content, NEXT)
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '重读完成后保持只读预览')
    assert.ok(hasText(collectText(nodesByClass(tree, 'mem-soul-preview')[0]).join(''), NEXT))
    assert.ok(hasRoleText(tree, 'status', 'soulSaved'), '保存成功 role=status')
    let texts = collectText(tree)
    assert.ok(hasText(texts, `${NEXT.length} / 2000 soulCharsUnit`), '字数更新为刚保存内容长度')
    assert.ok(hasText(texts, 'soulVersionCount 5'), '版本数随重读更新')
    assert.equal(nodesByClass(nodesByClass(tree, 'soul-history')[0], 'mem-soul-v').length, 3, '历史仍只展示最近 3 版')
    assert.equal(texts.includes('soulDirty'), false)
    assert.equal(nodeByAction(tree, 'soul-edit').props.disabled, false, '重读完成后可再次编辑')
  } finally {
    await panel.restore()
  }
})

test('SOUL:保存失败保留草稿并在编辑块内 role=alert 报错;再次保存成功并重读', async () => {
  let attempts = 0
  let stored = SOUL_CONTENT
  const NEXT = '保存失败重试成功\n'
  const panel = await mountPanel('SoulCard', {
    payloads: {
      soul: () => soulFixture({ content: stored, chars: stored.length }),
      soulSave: (body) => {
        attempts += 1
        if (attempts === 1) return new Error('SOUL 写入被拒绝')
        stored = body.content
        return { ok: true, id: 'soul_v5', chars: body.content.length }
      },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'soul-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    buttonByText(tree, 'soulSave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulSave'], '失败后只留下失败结果,不自动重试')
    const editBlock = nodesByClass(tree, 'soul-current-edit')[0]
    assert.ok(editBlock !== undefined, '保存失败仍在页内编辑器')
    assert.equal(nodesByClass(tree, 'mem-overlay').length, 0)
    assert.equal(editor(tree).props.value, NEXT, '保存失败保留草稿')
    assert.ok(collectText(tree).includes('soulDirty'))
    assert.ok(hasRoleText(editBlock, 'alert', 'SOUL 写入被拒绝'), '错误在编辑块内就地 role=alert,不被遮罩挡住')
    assert.equal(collectText(tree).includes('soulSaved'), false)
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, false, '失败后可再次保存')

    buttonByText(tree, 'soulSave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulSave', 'soulSave', 'soul'])
    assert.equal(collectByProp(tree, 'spellCheck').length, 0)
    assert.ok(hasText(collectText(nodesByClass(tree, 'mem-soul-preview')[0]).join(''), NEXT))
    assert.ok(hasRoleText(tree, 'status', 'soulSaved'))
  } finally {
    await panel.restore()
  }
})

test('SOUL:保存成功但自动重读失败——保留刚保存的干净预览、就地报错可重试,重试成功恢复', async () => {
  let n = 0
  const NEXT = '已保存但刷新失败的 SOUL\n'
  const panel = await mountPanel('SoulCard', {
    payloads: {
      soul: () => {
        n += 1
        if (n === 1) return soulFixture()
        if (n === 2) return new Error('SOUL 刷新失败')
        return soulFixture({ content: NEXT, chars: NEXT.length })
      },
      soulSave: { ok: true, id: 'soul_v5', chars: NEXT.length },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'soul-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    buttonByText(tree, 'soulSave').props.onClick()
    await panel.harness.settle(6)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulSave', 'soul'])
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '保存成功即退出编辑')
    const preview = nodesByClass(tree, 'mem-soul-preview')[0]
    assert.ok(preview !== undefined)
    assert.ok(hasText(collectText(preview).join(''), NEXT), '乐观保留刚保存内容')
    const texts = collectText(tree)
    assert.equal(hasText(texts, 'soulSaved'), false, '失败时不让成功提示与错误并存')
    assert.ok(hasText(texts, 'soulReloadFailedAfterSave(SOUL 刷新失败)'), '就地说明已保存但重读失败并带原因')
    assert.ok(hasRoleText(preview, 'alert', 'SOUL 刷新失败'), '错误原位在内容块内 role=alert')
    const retry = nodeByAction(tree, 'soul-retry')
    assert.ok(retry !== undefined, '给重试入口')
    retry.props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulSave', 'soul', 'soul'])
    assert.ok(hasText(collectText(nodesByClass(tree, 'mem-soul-preview')[0]).join(''), NEXT))
    assert.ok(hasRoleText(tree, 'status', 'soulSaved'), '重试成功恢复已保存提示')
    assert.equal(hasRoleText(tree, 'alert', 'soulReloadFailedAfterSave'), false, '成功后清掉错误')
  } finally {
    await panel.restore()
  }
})

test('SOUL:页头刷新干净时重读(含编辑中基线),脏态不请求不覆盖并给 role=status 提示', async () => {
  let n = 0
  const versions = [SOUL_CONTENT, '刷新后的 SOUL\n', '编辑中刷新的 SOUL\n', '放弃后补读的 SOUL\n']
  const panel = await mountPanel('SoulCard', {
    payloads: {
      soul: () => {
        const content = versions[Math.min(n, versions.length - 1)]
        n += 1
        return soulFixture({ content, chars: content.length })
      },
    },
  })
  try {
    let tree = panel.render()
    assert.ok(hasText(collectText(nodesByClass(tree, 'mem-soul-preview')[0]).join(''), versions[0]))
    panel.setProps({ refreshKey: 1 })
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(actionsOf(panel.calls).length, 2, '干净预览随 refreshKey 重读')
    assert.ok(hasText(collectText(nodesByClass(tree, 'mem-soul-preview')[0]).join(''), versions[1]))

    clickAction(tree, 'soul-edit')
    tree = panel.render()
    panel.setProps({ refreshKey: 2 })
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(actionsOf(panel.calls).length, 3, '编辑中但干净也重读')
    assert.equal(editor(tree).props.value, versions[2], '干净草稿更新为新读取基线')
    assert.equal(collectByProp(tree, 'spellCheck').length, 1)
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, true)

    const DRAFT = 'SOUL 本地未保存草稿\n'
    typeInto(tree, DRAFT)
    tree = panel.render()
    panel.setProps({ refreshKey: 8 })
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(actionsOf(panel.calls).length, 3, '脏态页头刷新不得覆盖草稿')
    assert.equal(editor(tree).props.value, DRAFT, '草稿原样保留')
    assert.ok(collectText(tree).includes('soulDirty'))
    assert.ok(hasRoleText(nodesByClass(tree, 'soul-current-edit')[0], 'status', 'docRefreshKept'))

    clickAction(tree, 'soul-undo')
    tree = panel.render()
    clickAction(tree, 'soul-discard-confirm')
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(actionsOf(panel.calls).length, 4, '放弃草稿后补读被跳过的刷新')
    assert.equal(collectByProp(tree, 'spellCheck').length, 0)
    assert.ok(hasText(collectText(nodesByClass(tree, 'mem-soul-preview')[0]).join(''), versions[3]))
    assert.equal(hasRoleText(tree, 'status', 'docRefreshKept'), false)
  } finally {
    await panel.restore()
  }
})

test('SOUL:空 SOUL 给写第一版引导,点「写第一版」打开页内编辑器而非覆盖层', async () => {
  const panel = await mountPanel('SoulCard', {
    payloads: { soul: soulFixture({ content: '', chars: 0, lastVersion: null, history: [] }) },
  })
  try {
    let tree = panel.render()
    let texts = collectText(tree)
    for (const key of ['soulEmptyTitle', 'soulEmptyBody', 'soulCreate', 'soulNoFile']) {
      assert.ok(hasText(texts, key), `空态缺少 ${key}`)
    }
    assert.equal(findByText(tree, 'soulEdit').length, 0, '没有预览片段就没有「编辑」入口')
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '空 SOUL 不预展开 textarea')
    assert.equal(nodesByClass(tree, 'mem-soul-preview').length, 0)
    clickAction(tree, 'soul-edit')
    tree = panel.render()
    assert.equal(nodesByClass(tree, 'mem-overlay').length, 0, '写第一版也不弹覆盖层')
    assert.ok(hasText(collectText(tree), 'soulEditorTitle'))
    assert.equal(editor(tree).props.value, '', '编辑器为空')
    assert.equal(editor(tree).props.autoFocus, true)
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, true)
    typeInto(tree, '第一版 SOUL')
    tree = panel.render()
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, false, '写下内容后可保存')
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '打开编辑器不调后端')
  } finally {
    await panel.restore()
  }
})

test('SOUL:truncated 警告并禁存(直接触发保存入口也不发 soulSave);保存操作不回显为未保存', async () => {
  const panel = await mountPanel('SoulCard', {
    payloads: {
      soul: soulFixture({ truncated: true, sourceChars: 250_000, chars: SOUL_CONTENT.length }),
      soulSave: { ok: true },
    },
  })
  try {
    let tree = panel.render()
    let texts = collectText(tree)
    assert.ok(hasText(texts, 'soulTruncatedTitle'))
    assert.ok(hasText(texts, 'soulTruncated(250000,' + SOUL_CONTENT.length + ')'),
      '截断说明用真实全文/已载入长度,不误套 maxChars')
    clickAction(tree, 'soul-edit')
    tree = panel.render()
    texts = collectText(tree)
    assert.ok(hasText(texts, 'soulTruncatedTitle'), '编辑态仍可见截断警告')
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, true, '源文件截断禁存')
    typeInto(tree, 'x')
    tree = panel.render()
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, true)
    buttonByText(tree, 'soulSave').props.onClick()
    await panel.harness.settle(2)
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '绕过 disabled 直接触发也拒绝写回截断文件')
    assert.equal(editor(tree).props.value, 'x')
  } finally {
    await panel.restore()
  }
})

test('SOUL:上限读 maxChars(恰好等于可存、超限禁存并警示);缺 maxChars 不猜上限不崩', async () => {
  const panel = await mountPanel('SoulCard', {
    payloads: { soul: soulFixture({ content: '12345', chars: 5, maxChars: 10 }), soulSave: { ok: true } },
  })
  try {
    let tree = panel.render()
    let texts = collectText(tree)
    assert.ok(hasText(texts, '5 / 10 soulCharsUnit'))
    clickAction(tree, 'soul-edit')
    tree = panel.render()
    typeInto(tree, '12345678901')
    tree = panel.render()
    texts = collectText(tree)
    assert.ok(hasText(texts, 'soulOverLimit(10)'), '超限提示带服务端上限')
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, true, '超限禁存')
    let count = nodesByClass(tree, 'mem-charcount')[0]
    assert.equal(count.props['data-over'], 'true')
    assert.ok(hasText(collectText(count).join(' '), '11 / 10 soulCharsUnit'))
    buttonByText(tree, 'soulSave').props.onClick()
    await panel.harness.settle(2)
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '超限时直接调用保存入口也不发请求')

    typeInto(tree, '1234567890')
    tree = panel.render()
    texts = collectText(tree)
    assert.equal(hasText(texts, 'soulOverLimit'), false, '恰好上限不提示超限')
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, false, '恰好等于上限可保存')
    count = nodesByClass(tree, 'mem-charcount')[0]
    assert.equal(count.props['data-over'], 'false')
  } finally {
    await panel.restore()
  }

  const missing = await mountPanel('SoulCard', {
    payloads: { soul: soulFixture({ content: '12345', chars: 5, maxChars: undefined }) },
  })
  try {
    let tree = missing.render()
    let texts = collectText(tree)
    assert.ok(hasText(texts, '5 / ? soulCharsUnit'), '缺上限显示 ? 不显示 undefined')
    assert.equal(hasText(texts, 'undefined') || hasText(texts, 'NaN'), false)
    clickAction(tree, 'soul-edit')
    tree = missing.render()
    typeInto(tree, 'x'.repeat(3000))
    tree = missing.render()
    texts = collectText(tree)
    assert.equal(hasText(texts, 'soulOverLimit'), false, '未声明上限时不凭旧常量判超限')
    assert.equal(nodesByClass(tree, 'mem-charcount')[0].props['data-over'], 'false')
    assert.ok(hasText(collectText(nodesByClass(tree, 'mem-charcount')[0]).join(' '), '3000 / ? soulCharsUnit'))
    assert.equal(buttonByText(tree, 'soulSave').props.disabled, false, '未声明上限时交给后端裁决')
    assert.equal(hasText(texts, 'undefined') || hasText(texts, 'NaN'), false)
  } finally {
    await missing.restore()
  }
})

test('SOUL:全屏覆盖层是模态对话框(role/aria-modal)、打开聚焦、Esc/遮罩关闭并还原焦点;历史不进入编辑', async () => {
  const panel = await mountPanel('SoulCard', { payloads: { soul: soulFixture() } })
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const focused = []
  const opener = { focus: () => focused.push('opener') }
  const panelEl = { focus: () => focused.push('panel') }
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { activeElement: opener, querySelector: (selector) => (selector === '.mem-overlay-panel' ? panelEl : null) },
  })
  const dialogIn = (tree) => {
    const overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '覆盖层已打开')
    return collectByProp(overlay, 'role').find((node) => node.props.role === 'dialog')
  }
  try {
    let tree = panel.render()
    clickAction(tree, 'soul-all-history')
    tree = panel.render()
    let overlay = overlayOf(tree)
    assert.equal(nodesByClass(tree, 'mem-soul-v').length, 3 + 4, '卡片最近 3 版 + 全部历史 4 版')
    let dialog = dialogIn(tree)
    assert.ok(dialog !== undefined, '覆盖层面板带 role=dialog')
    assert.equal(dialog.props.role, 'dialog')
    assert.equal(dialog.props['aria-modal'], 'true')
    assert.equal(dialog.props['aria-label'], 'soulHistoryTitle')
    assert.equal(dialog.props.tabIndex, -1, '焦点可落在面板')
    assert.ok(focused.includes('panel'), '打开时焦点进入对话框')
    assert.equal(collectByProp(overlay, 'spellCheck').length, 0, '全部历史覆盖层不摆 textarea')
    assert.equal(collectText(overlay).includes('soulEditorTitle'), false, '全部历史不进入编辑')
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '背景卡片也仍是非编辑态')

    dialog.props.onKeyDown({ key: 'Escape', preventDefault() {} })
    tree = panel.render()
    assert.equal(overlayOf(tree), undefined, 'Esc 关闭覆盖层')
    assert.equal(focused.filter((x) => x === 'opener').length, 1, '关闭后焦点还给触发者')
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '关闭历史后仍是只读预览,不意外进入编辑')

    tree = panel.render()
    clickAction(tree, 'soul-all-history')
    tree = panel.render()
    overlay = overlayOf(tree)
    assert.ok(overlay !== undefined)
    overlay.props.onClick()
    tree = panel.render()
    assert.equal(overlayOf(tree), undefined, '点击遮罩关闭覆盖层')
    assert.equal(focused.filter((x) => x === 'opener').length, 2, '遮罩关闭同样还原焦点')
  } finally {
    if (previousDocument === undefined) delete globalThis.document
    else Object.defineProperty(globalThis, 'document', previousDocument)
    await panel.restore()
  }
})

test('SOUL:「全部历史」独立入口列出全部版本;覆盖层内回滚二次确认并就地反馈', async () => {
  let history = HISTORY
  let restoredId = ''
  const payloads = {
    soul: () => soulFixture({ history }),
    soulRollback: (body) => {
      restoredId = body.id
      history = [{ id: 'soul_v5', ts: '2026-11-02T08:00:00.000Z', author: 'user', reason: '回滚到上一版', before: 12, after: 10 }, ...HISTORY]
      return { ok: true, id: 'soul_v5' }
    },
  }
  const panel = await mountPanel('SoulCard', { payloads })
  try {
    let tree = panel.render()
    assert.equal(nodesByClass(tree, 'mem-soul-v').length, 3, '卡片最近 3 版')
    clickAction(tree, 'soul-all-history')
    tree = panel.render()
    let overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '历史覆盖层打开')
    assert.ok(hasText(collectText(overlay), `soulVersionCount(${HISTORY.length})`), '覆盖层带全部版本计数')
    assert.equal(nodesByClass(overlay, 'mem-soul-v').length, 4, '全部历史列出 4 版')
    assert.equal(nodesByClass(overlay, 'when').length, 4, '每版都有本地时间')
    assert.equal(collectText(overlay).includes('soulEditorTitle'), false, '历史只读,不是编辑器')

    let roll = nodeByAction(overlay, 'soul-rollback')
    assert.ok(roll !== undefined)
    roll.props.onClick()
    tree = panel.render()
    overlay = overlayOf(tree)
    assert.ok(hasText(collectText(overlay), 'soulConfirm'), '覆盖层内先出现回滚二次确认')
    assert.ok(hasText(collectText(overlay), 'soulConfirmOk'))
    assert.equal(panel.calls.some((call) => call.action === 'soulRollback'), false, '未确认前不调后端')
    assert.equal(collectText(cardOf(tree)).includes('soulConfirm'), false, '确认条只在触发处(覆盖层内),不在背后卡片重复')

    clickAction(overlay, 'soul-rollback-cancel')
    tree = panel.render()
    overlay = overlayOf(tree)
    assert.equal(collectText(overlay).includes('soulConfirm'), false, '取消后确认条消失')
    assert.equal(panel.calls.some((call) => call.action === 'soulRollback'), false, '取消不调后端')

    nodeByAction(overlay, 'soul-rollback').props.onClick()
    tree = panel.render()
    overlay = overlayOf(tree)
    clickAction(overlay, 'soul-rollback-confirm')
    await panel.harness.settle(4)
    tree = panel.render()
    overlay = overlayOf(tree)
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulRollback', 'soul'], '确认后回滚并重读')
    assert.equal(restoredId, 'soul_v4', '回滚目标为触发的那一行版本')
    assert.ok(overlay !== undefined, '回滚成功后仍可继续查看全部历史')
    const overlayTexts = collectText(overlay).join(' ')
    assert.ok(hasText(overlayTexts, 'soulVersionCount(5)'), '历史随重读更新为 5 版')
    assert.ok(hasText(overlayTexts, 'soulSaved'), '成功提示显示在仍打开的覆盖层内')
    assert.ok(hasRoleText(overlay, 'status', 'soulSaved'), '成功反馈 role=status 在覆盖层内')
    assert.ok(hasText(overlayTexts, 'soul_v5'), '成功提示带新版本 id')
  } finally {
    await panel.restore()
  }
})

test('SOUL:卡片内回滚也先二次确认;失败在历史区就地 role=alert,重试成功刷新', async () => {
  let attempts = 0
  const payloads = {
    soul: () => soulFixture(),
    soulRollback: (body) => {
      attempts += 1
      if (attempts === 1) return new Error('回滚写入失败')
      assert.equal(body.id, 'soul_v4')
      return { ok: true, id: 'soul_v5' }
    },
  }
  const panel = await mountPanel('SoulCard', { payloads })
  try {
    let tree = panel.render()
    let historyBlock = nodesByClass(cardOf(tree), 'soul-history')[0]
    assert.ok(historyBlock !== undefined)
    nodeByAction(historyBlock, 'soul-rollback').props.onClick()
    tree = panel.render()
    historyBlock = nodesByClass(cardOf(tree), 'soul-history')[0]
    assert.ok(hasText(collectText(historyBlock), 'soulConfirm'), '确认条在卡片历史区出现')
    assert.equal(panel.calls.some((call) => call.action === 'soulRollback'), false)
    clickAction(historyBlock, 'soul-rollback-cancel')
    tree = panel.render()
    assert.equal(hasText(collectText(nodesByClass(cardOf(tree), 'soul-history')[0]), 'soulConfirm'), false)
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '取消不调后端')

    nodeByAction(nodesByClass(cardOf(tree), 'soul-history')[0], 'soul-rollback').props.onClick()
    tree = panel.render()
    historyBlock = nodesByClass(cardOf(tree), 'soul-history')[0]
    clickAction(historyBlock, 'soul-rollback-confirm')
    await panel.harness.settle(4)
    tree = panel.render()
    historyBlock = nodesByClass(cardOf(tree), 'soul-history')[0]
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulRollback'], '什么都没改的失败不自动重读')
    assert.ok(hasRoleText(historyBlock, 'alert', '回滚写入失败'), '回滚失败在触发处历史区 role=alert')
    assert.equal(overlayOf(tree), undefined, '卡片内回滚不借助全屏遮罩')
    assert.equal(hasText(collectText(tree), 'soulSaved'), false)

    clickAction(historyBlock, 'soul-rollback-confirm')
    await panel.harness.settle(4)
    tree = panel.render()
    historyBlock = nodesByClass(cardOf(tree), 'soul-history')[0]
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulRollback', 'soulRollback', 'soul'])
    assert.ok(hasRoleText(historyBlock, 'status', 'soulSaved'), '重试成功在历史区 role=status')
    assert.ok(hasText(collectText(historyBlock), 'soulSaved'))
    assert.equal(hasRoleText(historyBlock, 'alert', '回滚写入失败'), false, '成功后错误消失')
    assert.equal(collectText(tree).includes('soulConfirm'), false, '成功后确认条收起')
  } finally {
    await panel.restore()
  }
})

test('SOUL:忽略提议先内联确认,可填理由/可取消;确认带填写的 reason,留空不倒造 reason 字段', async () => {
  const ignoredIds = new Set()
  const p1 = { id: 'm_prop1', content: '- 回答保持克制\n', mode: 'append', reason: '总爱长篇大论', chars: 8, createdAt: '2026-10-20T00:00:00.000Z' }
  const p2 = { id: 'm_prop2', content: '- 先给结论\n', mode: 'append', reason: '', chars: 6, createdAt: '2026-10-20T01:00:00.000Z' }
  const panel = await mountPanel('SoulCard', {
    payloads: {
      soul: () => soulFixture({ proposals: [p1, p2].filter((p) => !ignoredIds.has(p.id)) }),
      soulIgnoreProposal: (body) => { ignoredIds.add(body.id); return { ok: true } },
    },
  })
  try {
    let tree = panel.render()
    let texts = collectText(tree)
    assert.ok(hasText(texts, 'soulProposals'))
    assert.ok(hasText(texts, '- 回答保持克制'))
    assert.ok(hasText(texts, '总爱长篇大论'), 'append 提议也显示理由')
    assert.ok(hasText(texts, '+8'), '长度变化')
    let proposals = nodesByClass(tree, 'soul-proposals')[0]
    assert.ok(proposals !== undefined)
    assert.ok(findByText(proposals, 'soulProposalView').length >= 1, '提议提供查看差异入口')
    nodeByAction(proposals, 'soul-proposal-ignore').props.onClick()
    tree = panel.render()
    proposals = nodesByClass(tree, 'soul-proposals')[0]
    assert.ok(hasText(collectText(proposals), 'soulIgnoreTitle'), '忽略先展开内联确认')
    assert.ok(collectByProp(proposals, 'placeholder').some((node) => node.props.placeholder === 'soulIgnoreHint'))
    assert.ok(nodeByAction(proposals, 'soul-ignore-confirm') !== undefined)
    assert.ok(nodeByAction(proposals, 'soul-ignore-cancel') !== undefined)
    clickAction(proposals, 'soul-ignore-cancel')
    tree = panel.render()
    assert.equal(hasText(collectText(nodesByClass(tree, 'soul-proposals')[0]), 'soulIgnoreTitle'), false, '取消收起内联确认')
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '取消不发任何写请求')

    nodeByAction(nodesByClass(tree, 'soul-proposals')[0], 'soul-proposal-ignore').props.onClick()
    tree = panel.render()
    const input = collectByProp(tree, 'placeholder').find((node) => node.props.placeholder === 'soulIgnoreHint')
    assert.ok(input !== undefined, '忽略理由输入框存在')
    input.props.onChange({ target: { value: '太像套话' } })
    tree = panel.render()
    clickAction(nodesByClass(tree, 'soul-proposals')[0], 'soul-ignore-confirm')
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulIgnoreProposal', 'soul'], '忽略成功立即刷新预览')
    const ignoreCall = panel.calls.find((call) => call.action === 'soulIgnoreProposal')
    assert.equal(ignoreCall.body.id, 'm_prop1')
    assert.equal(ignoreCall.body.reason, '太像套话', '填写的理由随确认发送')
    assert.equal('force' in ignoreCall.body, false)
    proposals = nodesByClass(tree, 'soul-proposals')[0]
    assert.ok(hasRoleText(proposals, 'status', 'soulIgnored'), '成功提示在提议区 role=status')
    assert.equal(collectText(proposals).includes('- 回答保持克制'), false, '刷新后剩余待处理提议')
    assert.ok(hasText(collectText(proposals), '- 先给结论'))

    nodeByAction(proposals, 'soul-proposal-ignore').props.onClick()
    tree = panel.render()
    clickAction(nodesByClass(tree, 'soul-proposals')[0], 'soul-ignore-confirm')
    await panel.harness.settle(4)
    tree = panel.render()
    const ignoreCalls = panel.calls.filter((call) => call.action === 'soulIgnoreProposal')
    assert.equal(ignoreCalls.length, 2)
    assert.equal(ignoreCalls[1].body.id, 'm_prop2')
    assert.equal('reason' in ignoreCalls[1].body, false, '理由留空 = 不发送 reason 字段')
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulIgnoreProposal', 'soul', 'soulIgnoreProposal', 'soul'])
    proposals = nodesByClass(tree, 'soul-proposals')[0]
    assert.ok(proposals !== undefined, '待处理清空后成功提示仍留在提议区可见')
    assert.ok(hasRoleText(proposals, 'status', 'soulIgnored'))
    assert.equal(nodesByClass(tree, 'soul-proposal').length, 0)
  } finally {
    await panel.restore()
  }
})

test('SOUL:追加提议采纳直接发请求(不带 force);失败在提议区就地 role=alert,不自动重试,重试成功提示', async () => {
  let accepted = false
  let attempts = 0
  const proposal = { id: 'm_append1', content: '- 回答保持简短\n', mode: 'append', reason: '重复出现的偏好', chars: 8, createdAt: '2026-10-20T00:00:00.000Z' }
  const panel = await mountPanel('SoulCard', {
    payloads: {
      soul: () => soulFixture({ proposals: accepted ? [] : [proposal] }),
      soulAdoptProposal: () => {
        attempts += 1
        if (attempts === 1) return new Error('采纳通道超时')
        accepted = true
        return { ok: true, id: 'soul_v9', chars: 8 }
      },
    },
  })
  try {
    let tree = panel.render()
    let texts = collectText(tree)
    assert.ok(hasText(texts, 'soulProposalAppend'))
    assert.ok(hasText(texts, '- 回答保持简短'))
    assert.ok(hasText(texts, '重复出现的偏好'))
    assert.ok(hasText(texts, '+8'))
    assert.equal(findByText(tree, 'soulAdopt').length, 1)
    assert.equal(findByText(tree, 'soulIgnore').length, 1)
    nodeByAction(tree, 'soul-proposal-adopt').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    let proposals = nodesByClass(tree, 'soul-proposals')[0]
    assert.ok(proposals !== undefined, '失败后提议区保留')
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulAdoptProposal'], '追加采纳直接发一次请求,不自动重试')
    const first = panel.calls.find((call) => call.action === 'soulAdoptProposal')
    assert.equal(first.body.id, 'm_append1')
    assert.equal('force' in first.body, false, '第一次不带 force')
    assert.ok(hasRoleText(proposals, 'alert', '采纳通道超时'), '失败错误在提议区触发处 role=alert')
    assert.ok(hasText(collectText(proposals), 'soulAdopt'))
    assert.equal(overlayOf(tree), undefined, 'append 提议不打开覆盖层')

    nodeByAction(proposals, 'soul-proposal-adopt').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    proposals = nodesByClass(tree, 'soul-proposals')[0]
    assert.ok(proposals !== undefined, '待处理清空后成功提示仍就地可见')
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulAdoptProposal', 'soulAdoptProposal', 'soul'])
    const adoptCalls = panel.calls.filter((call) => call.action === 'soulAdoptProposal')
    assert.equal('force' in adoptCalls[1].body, false, '重试仍不带 force,不自动加码')
    assert.ok(hasRoleText(proposals, 'status', 'soulAdopted'), '成功提示 role=status 在提议区')
    assert.equal(nodesByClass(proposals, 'soul-proposal').length, 0)
    assert.equal(hasRoleText(proposals, 'alert', '采纳通道超时'), false, '成功后清掉错误')
  } finally {
    await panel.restore()
  }
})

test('SOUL:整篇提议先看双栏字符级 diff 再采纳;小改一次确认,不误标大改', async () => {
  const proposal = { id: 'm_small1', content: '示例人格\n- 先下结论\n', mode: 'replace', reason: '把「给」改成「下」', chars: 12, createdAt: '2026-10-20T00:00:00.000Z' }
  let accepted = false
  const panel = await mountPanel('SoulCard', {
    payloads: {
      soul: () => soulFixture({ proposals: accepted ? [] : [proposal] }),
      soulAdoptProposal: () => { accepted = true; return { ok: true, id: 'soul_v7', chars: 12 } },
    },
  })
  try {
    let tree = panel.render()
    let texts = collectText(tree)
    assert.ok(hasText(texts, 'soulProposalReplace'), '整篇提议徽章')
    assert.ok(hasText(texts, '把「给」改成「下」'), '展示理由摘要')
    assert.ok(hasText(texts, `${SOUL_CONTENT.length} → 12`), '替换长度变化')
    clickAction(tree, 'soul-proposal-view')
    tree = panel.render()
    let overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '查看差异打开对比覆盖层')
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '只看差异不写盘')
    texts = collectText(overlay)
    assert.ok(hasText(texts, 'soulProposalDiffTitle'))
    assert.ok(hasText(texts, 'soulProposalDiffHint'))
    assert.ok(hasText(texts, 'soulProposalPrev') && hasText(texts, 'soulProposalNext'), '双栏:原版/新版')
    assert.ok(hasText(texts, 'soulProposalAdoptHere'), '对比层内提供采纳')
    assert.equal(hasText(texts, 'soulBigChange'), false, '小改不标大改')
    const classes = collectByProp(overlay, 'className').map((node) => String(node.props.className ?? ''))
    assert.ok(classes.some((name) => name.includes('mem-diff-two')), '双栏容器')
    assert.ok(classes.some((name) => name.split(' ').includes('add')), '字符级新增高亮')
    assert.ok(classes.some((name) => name.split(' ').includes('del')), '字符级删除高亮')

    clickAction(overlay, 'soul-proposal-adopt-here')
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(overlayOf(tree), undefined, '采纳成功关闭对比层')
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulAdoptProposal', 'soul'], '采纳后刷新 SOUL')
    const call = panel.calls.find((candidate) => candidate.action === 'soulAdoptProposal')
    assert.equal(call.body.id, 'm_small1')
    assert.equal('force' in call.body, false, '无冲突不带 force')
    assert.ok(hasRoleText(nodesByClass(tree, 'soul-proposals')[0], 'status', 'soulAdopted'), '成功提示 role=status 在提议区')
  } finally {
    await panel.restore()
  }
})

test('SOUL:大改整篇提议先标大改,采纳要多一次确认才落笔(第一次只 arm,不发请求)', async () => {
  const proposal = { id: 'm_full1', content: '# Vector\n\n新人格设定。', mode: 'replace', reason: '语气太像通用助手', chars: 18, createdAt: '2026-10-20T00:00:00.000Z' }
  let accepted = false
  const panel = await mountPanel('SoulCard', {
    payloads: {
      soul: () => soulFixture({ proposals: accepted ? [] : [proposal] }),
      soulAdoptProposal: () => { accepted = true; return { ok: true, id: 'soul_v6', chars: 18 } },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'soul-proposal-adopt')
    tree = panel.render()
    let overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '整篇提议采纳先开对比层')
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '确认前不落笔')
    let texts = collectText(overlay)
    assert.ok(hasText(texts, 'soulBigChange'), '大改标记可见')
    assert.ok(hasText(texts, 'soulBigChangeHint'))
    assert.ok(hasText(texts, 'soulBigChangeConfirm'), '按钮提示还要确认大改')
    const classes = collectByProp(overlay, 'className').map((node) => String(node.props.className ?? ''))
    assert.ok(classes.some((name) => name.includes('mem-diff-two')))
    assert.ok(classes.some((name) => name.split(' ').includes('add')))
    assert.ok(classes.some((name) => name.split(' ').includes('del')))

    nodeByAction(overlay, 'soul-proposal-adopt-here').props.onClick()
    tree = panel.render()
    overlay = overlayOf(tree)
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '第一次确认只 arm 大改,不发请求')
    texts = collectText(overlay)
    assert.ok(hasText(texts, 'soulProposalAdoptHere'), '确认按钮切到「采纳这份」')
    assert.equal(hasText(texts, 'soulBigChangeConfirm'), false)

    clickAction(overlay, 'soul-proposal-adopt-here')
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(overlayOf(tree), undefined)
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulAdoptProposal', 'soul'])
    const call = panel.calls.find((candidate) => candidate.action === 'soulAdoptProposal')
    assert.equal(call.body.id, 'm_full1')
    assert.equal('force' in call.body, false)
    assert.ok(hasRoleText(nodesByClass(tree, 'soul-proposals')[0], 'status', 'soulAdopted'))
  } finally {
    await panel.restore()
  }
})

test('SOUL:整篇提议采纳失败(非冲突)保留对比层,错误在覆盖层内 role=alert 可见而非只闪现背后卡片', async () => {
  const proposal = { id: 'm_small_err', content: '示例人格\n- 先给结论!\n', mode: 'replace', reason: '加一个感叹号', chars: 12, createdAt: '2026-10-20T00:00:00.000Z' }
  const panel = await mountPanel('SoulCard', {
    payloads: {
      soul: soulFixture({ proposals: [proposal] }),
      soulAdoptProposal: () => new Error('采纳通道超时'),
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'soul-proposal-adopt')
    tree = panel.render()
    let overlay = overlayOf(tree)
    assert.ok(overlay !== undefined)
    clickAction(overlay, 'soul-proposal-adopt-here')
    await panel.harness.settle(4)
    tree = panel.render()
    overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '采纳失败保留对比层让用户看到错误')
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulAdoptProposal'], '失败不自动重试')
    assert.ok(hasRoleText(overlay, 'alert', '采纳通道超时'), '错误在仍打开的覆盖层内 role=alert 可见')
    assert.equal(hasRoleText(cardOf(tree), 'alert', '采纳通道超时'), false, '错误不在被遮住的背后卡片里')
    assert.ok(hasText(collectText(overlay), 'soulProposalAdoptHere'), '仍可再次确认')
  } finally {
    await panel.restore()
  }
})

test('SOUL:英文界面词汇完整;逐行 diff / 字符级 diff 超限说明走英文词典,不出现中文', async () => {
  const normal = await mountPanel('SoulCard', {
    payloads: {
      soul: soulFixture({
        content: 'abcde', chars: 5, maxChars: 10, history: [], lastVersion: null,
        dailyUsed: 0, dailyBudget: 5, injectionChars: 0,
      }),
    },
    t: enT,
  })
  try {
    let tree = normal.render()
    let texts = collectText(tree)
    assert.equal(hasCJK(texts), false, '英文 SOUL 预览不得出现中文')
    assert.ok(hasText(texts, 'A character sheet, not memory'))
    clickAction(tree, 'soul-edit')
    tree = normal.render()
    typeInto(tree, 'x'.repeat(11))
    tree = normal.render()
    texts = collectText(tree)
    assert.equal(hasCJK(texts), false, '英文页内编辑/超限提示不得出现中文')
    assert.ok(hasText(texts, 'Over the 10-char limit; trim it before saving'))
  } finally {
    await normal.restore()
  }

  const longText = Array.from({ length: 2001 }, (_, i) => 'line ' + i).join('\n')
  const lineLong = await mountPanel('SoulCard', {
    payloads: {
      soul: soulFixture(),
      soulVersion: {
        ok: true,
        entry: {
          id: 'soul_v4', ts: '2026-11-01T08:00:00.000Z', author: 'agent', reason: 'auto rewrite',
          prevContent: longText, nextContent: longText + '\nmore',
        },
      },
    },
    t: enT,
  })
  try {
    let tree = lineLong.render()
    buttonByText(tree, enPersona.soulDiff).props.onClick()
    await lineLong.harness.settle(4)
    tree = lineLong.render()
    const overlay = overlayOf(tree)
    assert.ok(overlay !== undefined)
    const main = nodesByClass(overlay, 'mem-overlay-main')[0]
    assert.ok(main !== undefined)
    const mainText = collectText(main).join(' ')
    assert.equal(hasCJK(collectText(overlay)), false, '英文逐行 diff 超限提示不得出现中文')
    assert.ok(hasText(mainText, 'Version too long'))
    assert.ok(hasText(mainText, '2001'), '超限提示带真实行数')
    assert.ok(hasText(mainText, '2000'), '超限提示带上限')
  } finally {
    await lineLong.restore()
  }

  const hugeProposal = { id: 'm_huge', content: 'x'.repeat(2001), mode: 'replace', reason: 'too big', chars: 2001, createdAt: '2026-10-20T00:00:00.000Z' }
  const charLong = await mountPanel('SoulCard', {
    payloads: {
      soul: soulFixture({
        content: 'abc\n', chars: 4, proposals: [hugeProposal], history: [], lastVersion: null,
      }),
    },
    t: enT,
  })
  try {
    let tree = charLong.render()
    clickAction(tree, 'soul-proposal-view')
    tree = charLong.render()
    const overlay = overlayOf(tree)
    assert.ok(overlay !== undefined)
    const overlayTexts = collectText(overlay).join(' ')
    assert.equal(hasCJK(collectText(overlay)), false, '英文字符级 diff 超限提示不得出现中文')
    assert.ok(hasText(overlayTexts, 'Text too long for character-level highlighting'))
    assert.ok(hasText(overlayTexts, 'Proposal diff'), '英文标题走词典')
  } finally {
    await charLong.restore()
  }
})

test('SOUL:历史行「diff」拉取 soulVersion 并渲染增删行;版本回滚行仍在历史覆盖层只读', async () => {
  const panel = await mountPanel('SoulCard', {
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
    const historyBlock = nodesByClass(cardOf(tree), 'soul-history')[0]
    buttonByText(historyBlock, 'soulDiff').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    const call = panel.calls.find((candidate) => candidate.action === 'soulVersion')
    assert.ok(call !== undefined, 'diff 走 soulVersion')
    assert.equal(call.body.id, 'soul_v4', '带版本 id')
    const overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '版本差异用全屏覆盖层')
    const dialog = collectByProp(overlay, 'role').find((node) => node.props.role === 'dialog')
    assert.equal(dialog.props['aria-label'], 'soulDiffTitle')
    const texts = collectText(overlay)
    assert.ok(hasText(texts, 'soulDiffTitle'))
    assert.ok(hasText(texts, '旧的一行') && hasText(texts, '新的一行'), '展示前后内容')
    assert.ok(hasText(texts, 'soulDiffHint'))
    assert.equal(collectByProp(overlay, 'spellCheck').length, 0, 'diff 覆盖层只读')
    const classes = collectByProp(overlay, 'className').map((node) => String(node.props.className ?? ''))
    assert.ok(classes.some((name) => name.split(' ').includes('add')), '新增行有 add 标记')
    assert.ok(classes.some((name) => name.split(' ').includes('del')), '删除行有 del 标记')
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulVersion'])
  } finally {
    await panel.restore()
  }
})

test('SOUL:全屏覆盖层打开时,版本差异/回滚动作失败都在覆盖层内 role=alert,不只在背后卡片', async () => {
  const panel = await mountPanel('SoulCard', {
    payloads: {
      soul: soulFixture(),
      soulVersion: () => new Error('差异读取失败'),
      soulRollback: () => new Error('回滚写入失败'),
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'soul-all-history')
    tree = panel.render()
    let overlay = overlayOf(tree)
    assert.ok(overlay !== undefined)
    // 覆盖层内历史行点 diff:请求失败 → 覆盖层内可见错误。
    buttonByText(overlay, 'soulDiff').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '覆盖层不因读取失败意外关闭')
    assert.ok(hasRoleText(overlay, 'alert', '差异读取失败'), '差异读取失败在覆盖层内 role=alert')
    assert.equal(hasRoleText(cardOf(tree), 'alert', '差异读取失败'), false, '错误不在背后卡片')

    // 覆盖层内回滚失败:确认条仍在覆盖层内,错误也在覆盖层内。
    clickAction(overlay, 'soul-rollback')
    tree = panel.render()
    overlay = overlayOf(tree)
    clickAction(overlay, 'soul-rollback-confirm')
    await panel.harness.settle(4)
    tree = panel.render()
    overlay = overlayOf(tree)
    assert.ok(hasRoleText(overlay, 'alert', '回滚写入失败'), '回滚失败在覆盖层内 role=alert')
    assert.equal(hasRoleText(cardOf(tree), 'alert', '回滚写入失败'), false, '错误只在覆盖层内可见')
    assert.ok(hasText(collectText(overlay), 'soulConfirm'), '失败后确认条仍在覆盖层内可重试')
  } finally {
    await panel.restore()
  }
})

test('SOUL:写操作成功后通知可选 store 刷新总览(不依赖它渲染);没有 store 也不报错', async () => {
  const mutations = []
  const store = {
    afterMutation: (domain) => mutations.push(domain),
  }
  const panel = await mountPanel('SoulCard', {
    payloads: {
      soul: () => soulFixture({ proposals: [{ id: 'm_a', content: '- 追加\n', mode: 'append', reason: 'r', chars: 4, createdAt: '2026-10-20T00:00:00.000Z' }] }),
      soulAdoptProposal: { ok: true, id: 'soul_v5', chars: 4 },
      soulSave: { ok: true, id: 'soul_v6', chars: 6 },
    },
    store,
  })
  try {
    let tree = panel.render()
    nodeByAction(tree, 'soul-proposal-adopt').props.onClick()
    await panel.harness.settle(4)
    assert.deepEqual(mutations, ['soul'], '采纳成功后通知总览对应域')
    tree = panel.render()
    // 写操作不依赖 store 才正确渲染(即使 afterMutation 抛错,本卡也应完成重读)
    const throwingStore = { afterMutation: () => { throw new Error('overview down') } }
    panel.props.store = throwingStore
    tree = panel.render()
    clickAction(tree, 'soul-edit')
    tree = panel.render()
    typeInto(tree, '新保存内容\n')
    tree = panel.render()
    buttonByText(tree, 'soulSave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.ok(hasRoleText(tree, 'status', 'soulSaved'), '总览通知抛错不炸本卡:保存成功提示照常出现')
    assert.equal(collectByProp(tree, 'spellCheck').length, 0, '本卡照常完成保存与重读')
    assert.deepEqual(mutations, ['soul'], '抛错的总览通知不影响已记录的上一次写操作')
  } finally {
    await panel.restore()
  }
})

// ══ SOUL 跨页一次性 target(overview 待决定「查看差异」→ SOUL 提议对比)═══════════

const TARGET_PROPOSAL_A = {
  id: 'm_target_a',
  content: '示例人格\n- 先给结论，再报风险\n',
  mode: 'replace',
  reason: '目标甲:补充风险提示',
  chars: 17,
  createdAt: '2026-10-20T00:00:00.000Z',
}
const TARGET_APPEND = '- 克制'
const TARGET_PROPOSAL_B = {
  id: 'm_target_b',
  content: TARGET_APPEND,
  mode: 'append',
  reason: '目标乙:追加克制原则',
  chars: TARGET_APPEND.length,
  createdAt: '2026-10-21T00:00:00.000Z',
}
const TARGET_B_FINAL = SOUL_CONTENT.trim() + '\n' + TARGET_APPEND

test('SOUL:跨页 target 在快照就绪后按 proposalId 打开对应提议对比,不自动采纳/force;关闭后不重开,新 at 可再次触发', async () => {
  const panel = await mountPanel('SoulCard', {
    payloads: { soul: soulFixture({ proposals: [TARGET_PROPOSAL_A, TARGET_PROPOSAL_B] }) },
    target: { proposalId: TARGET_PROPOSAL_A.id, openDiff: true, at: 101 },
  })
  try {
    let tree = panel.render()
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '只拉快照,没有采纳/保存/force 写请求')
    let overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '快照就绪后按 target 打开对应提议对比覆盖层')
    const dialog = collectByProp(overlay, 'role').find((node) => node.props.role === 'dialog')
    assert.ok(dialog !== undefined, '打开的是带对话框语义的覆盖层')
    assert.equal(dialog.props['aria-modal'], 'true')
    let texts = collectText(overlay)
    assert.ok(hasText(texts, 'soulProposalDiffTitle'), '复用提议对比(查看差异)机制,而不是历史 diff')
    assert.ok(hasText(texts, TARGET_PROPOSAL_A.reason), '展示目标提议的理由')
    let cols = nodesByClass(overlay, 'mem-diff-col')
    assert.equal(cols.length, 2, '双栏提议对比')
    assert.ok(hasText(collectText(cols[1]).join(''), TARGET_PROPOSAL_A.content), '右栏展示目标提议 A 的正文')
    assert.equal(hasText(texts, TARGET_PROPOSAL_B.reason), false, '不把另一条提议当成目标')
    assert.ok(hasText(texts, 'soulProposalAdoptHere'), '只打开对比,采纳仍等用户确认')
    assert.equal(panel.calls.some((call) => call.action === 'soulAdoptProposal'), false, '目标定位绝不自动采纳/force')

    buttonByText(overlay, 'soulClose').props.onClick()
    tree = panel.render()
    assert.equal(overlayOf(tree), undefined, '用户关闭后覆盖层消失')
    tree = panel.render()
    assert.equal(overlayOf(tree), undefined, '关闭后重复渲染不得自动重开')
    // 让快照重读(data 引用变化)强制重新评估 effect:一次性标记必须挡住自动重开。
    panel.setProps({ refreshKey: 1 })
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(overlayOf(tree), undefined, '关闭后页头刷新/快照重读导致的重渲染也不得自动重开')
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soul'], '刷新只重读快照,不自动采纳')
    tree = panel.setProps({ target: { proposalId: TARGET_PROPOSAL_A.id, openDiff: true, at: 101 } })
    assert.equal(overlayOf(tree), undefined, '同一 target.at(即使对象是新的)也不得再次触发')
    tree = panel.setProps({ target: { proposalId: TARGET_PROPOSAL_A.id, openDiff: true, at: 105 } })
    assert.ok(overlayOf(tree) !== undefined, '不同 target.at 可再次触发同一提议')
    buttonByText(overlayOf(tree), 'soulClose').props.onClick()

    // 不同 at + 不同 proposalId:打开的是新目标(append 提议的右栏应是追加后的完整正文)。
    tree = panel.setProps({ target: { proposalId: TARGET_PROPOSAL_B.id, openDiff: true, at: 106 } })
    overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '不同 target.at 可定位另一条提议')
    texts = collectText(overlay)
    assert.ok(hasText(texts, TARGET_PROPOSAL_B.reason), '展示新目标提议 B 的理由')
    assert.equal(hasText(texts, TARGET_PROPOSAL_A.reason), false, '不沿用旧目标 A 的内容')
    cols = nodesByClass(overlay, 'mem-diff-col')
    assert.ok(hasText(collectText(cols[1]).join(''), TARGET_B_FINAL), 'append 提议对比展示追加后的完整 SOUL 正文')
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soul'], '两次打开目标对比都只有快照请求(含显式刷新),无任何自动写操作')

    buttonByText(overlay, 'soulClose').props.onClick()
    tree = panel.render()
    tree = panel.render()
    assert.equal(overlayOf(tree), undefined, '第二次关闭后重渲染仍不自动重开')
  } finally {
    await panel.restore()
  }
})

test('SOUL:数据已加载后下发 target 也能定位;缺 at 时按 proposalId 组合只触发一次', async () => {
  const panel = await mountPanel('SoulCard', {
    payloads: { soul: soulFixture({ proposals: [TARGET_PROPOSAL_A, TARGET_PROPOSAL_B] }) },
  })
  try {
    let tree = panel.render()
    assert.equal(overlayOf(tree), undefined, '没有 target 时不打开任何对比层')

    tree = panel.setProps({ target: { proposalId: TARGET_PROPOSAL_B.id, openDiff: true } })
    let overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '卡已挂载且数据就绪后,新下发 target 也能打开目标对比')
    assert.ok(hasText(collectText(overlay), TARGET_PROPOSAL_B.reason))
    assert.ok(hasText(collectText(nodesByClass(overlay, 'mem-diff-col')[1]).join(''), TARGET_B_FINAL))
    buttonByText(overlay, 'soulClose').props.onClick()
    tree = panel.render()
    assert.equal(overlayOf(tree), undefined)

    tree = panel.setProps({ target: { proposalId: TARGET_PROPOSAL_B.id, openDiff: true } })
    assert.equal(overlayOf(tree), undefined, '没有 at 时同一 proposalId + 动作组合只触发一次')
    tree = panel.render()
    assert.equal(overlayOf(tree), undefined, '无 at 的同一目标关闭后重渲染不重开')

    tree = panel.setProps({ target: { proposalId: TARGET_PROPOSAL_A.id, openDiff: true } })
    overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '缺 at 时不同 proposalId 组合是新的 target,可再次触发')
    assert.ok(hasText(collectText(overlay), TARGET_PROPOSAL_A.reason))
    assert.ok(hasText(collectText(nodesByClass(overlay, 'mem-diff-col')[1]).join(''), TARGET_PROPOSAL_A.content))
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '全程只有快照读取,没有自动采纳')
  } finally {
    await panel.restore()
  }
})

test('SOUL:target 指向不存在的提议或 openDiff 不为 true 时不乱开;快照未就绪时等重试成功后才触发', async () => {
  const panel = await mountPanel('SoulCard', {
    payloads: { soul: soulFixture({ proposals: [TARGET_PROPOSAL_A] }) },
    target: { proposalId: 'm_missing', openDiff: true, at: 501 },
  })
  try {
    let tree = panel.render()
    assert.equal(overlayOf(tree), undefined, '目标提议不存在时绝不拿已有提议顶替打开')
    assert.deepEqual(actionsOf(panel.calls), ['soul'])
    tree = panel.setProps({ target: { proposalId: TARGET_PROPOSAL_A.id, openDiff: false, at: 502 } })
    assert.equal(overlayOf(tree), undefined, 'openDiff 不为 true 时不打开对比层')
    tree = panel.setProps({ target: { proposalId: '', openDiff: true, at: 503 } })
    assert.equal(overlayOf(tree), undefined, '无效 proposalId 不打开')
    tree = panel.setProps({ target: { proposalId: TARGET_PROPOSAL_A.id, openDiff: true, at: 504 } })
    const overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '随后有效的新 at 目标仍可正常打开')
    assert.ok(hasText(collectText(overlay), TARGET_PROPOSAL_A.reason))
    assert.deepEqual(actionsOf(panel.calls), ['soul'])
  } finally {
    await panel.restore()
  }

  let loads = 0
  const retry = await mountPanel('SoulCard', {
    payloads: {
      soul: () => {
        loads += 1
        return loads === 1 ? new Error('SOUL 暂时不可用') : soulFixture({ proposals: [TARGET_PROPOSAL_A, TARGET_PROPOSAL_B] })
      },
    },
    target: { proposalId: TARGET_PROPOSAL_B.id, openDiff: true, at: 601 },
  })
  try {
    await retry.harness.settle(2)
    let tree = retry.render()
    assert.equal(overlayOf(tree), undefined, '快照尚不可用时只等待,不打开覆盖层')
    assert.deepEqual(actionsOf(retry.calls), ['soul'])
    nodeByAction(tree, 'soul-retry').props.onClick()
    await retry.harness.settle(4)
    tree = retry.render()
    assert.deepEqual(actionsOf(retry.calls), ['soul', 'soul'], '重试只多拉一次快照,无自动采纳')
    const overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '快照可用后一次性 target 才触发打开')
    assert.ok(hasText(collectText(overlay), TARGET_PROPOSAL_B.reason), '打开的是 target 指向的提议 B')
    assert.equal(hasText(collectText(overlay), TARGET_PROPOSAL_A.reason), false, '不误开其他提议')
    buttonByText(overlay, 'soulClose').props.onClick()
    tree = retry.render()
    assert.equal(overlayOf(tree), undefined, '重试触发打开一次,关闭后不重开')
  } finally {
    await retry.restore()
  }
})

// ══ 历史不可用回归 & 写操作通知总览 ══════════════════════════════════════════

test('SOUL:持久化未开启时历史区只提示不可用,不显示最近版本/全部历史入口或任何伪造版本行', async () => {
  const panel = await mountPanel('SoulCard', {
    payloads: {
      // 即便响应里带了 history/versions,persisted:false 时也不能把它们当成可用历史渲染出来。
      soul: soulFixture({ persisted: false, history: HISTORY, versions: HISTORY }),
    },
  })
  try {
    const tree = panel.render()
    const texts = collectText(tree)
    assert.ok(hasText(texts, 'soulUnpersisted'), '存储未落盘 → 历史区明确提示不可用')
    for (const key of ['soulRecentVersions', 'soulAllHistory', 'soulDiff', 'soulRollback', 'soulNoVersions']) {
      assert.equal(hasText(texts, key), false, `未落盘不得渲染「${key}」`)
    }
    const historyBlock = nodesByClass(tree, 'soul-history')[0]
    assert.ok(historyBlock !== undefined, '保留不可用提示区')
    assert.ok(hasText(collectText(historyBlock), 'soulUnpersisted'))
    assert.equal(nodesByClass(historyBlock, 'mem-soul-v').length, 0, '不伪造/不渲染版本行')
    assert.equal(nodesByClass(historyBlock, 'mem-soul-hist').length, 0, '不渲染版本列表容器')
    assert.equal(nodesByClass(tree, 'when').length, 0, '不渲染任何版本时间行')
    assert.equal(nodesByClass(tree, 'mem-soul-v').length, 0, '无提议时整卡没有任何版本行')
    assert.equal(findByText(tree, 'soulAllHistory').length, 0, '没有全部历史入口')
    assert.equal(nodeByAction(tree, 'soul-all-history'), undefined, '没有全部历史按钮')
    assert.equal(findByText(tree, 'soulRollback').length, 0, '没有可点的回滚入口')
    assert.equal(findByText(tree, 'soulDiff').length, 0, '没有可点的版本 diff 入口')
    // 当前版本预览与元信息仍正常:提示不可用只影响历史区。
    assert.ok(hasText(collectText(nodesByClass(tree, 'mem-soul-preview')[0]).join(''), SOUL_CONTENT))
    assert.deepEqual(actionsOf(panel.calls), ['soul'], '只拉快照,不为未落盘历史发任何请求')
  } finally {
    await panel.restore()
  }
})

test('画像:保存成功通知 store.afterMutation("profile")一次,失败不通知', async () => {
  const domains = []
  let fail = true
  const NEXT = '保存后通知总览的画像\n'
  const panel = await mountPanel('ProfileCard', {
    store: { afterMutation: (domain) => domains.push(domain) },
    payloads: {
      profile: profileFixture(),
      profileSave: () => {
        if (fail) { fail = false; return new Error('画像写入被拒绝') }
        return { ok: true, chars: NEXT.length }
      },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'profile-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    buttonByText(tree, 'profileSave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(domains, [], '保存失败不得通知总览')
    assert.ok(hasRoleText(nodesByClass(tree, 'doc-edit')[0], 'alert', '画像写入被拒绝'))

    buttonByText(tree, 'profileSave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(domains, ['profile'], '保存成功只通知 profile 域一次')
    assert.ok(hasRoleText(tree, 'status', 'profileSaved'))
  } finally {
    await panel.restore()
  }
})

test('身份卡:保存成功通知 store.afterMutation("identity")一次,失败不通知', async () => {
  const domains = []
  let fail = true
  let stored = IDENTITY_CONTENT
  const NEXT = '通知总览的身份卡\n'
  const panel = await mountPanel('IdentityCard', {
    store: { afterMutation: (domain) => domains.push(domain) },
    payloads: {
      identity: () => identityFixture({ content: stored, chars: stored.length }),
      identitySave: (body) => {
        if (fail) { fail = false; return new Error('身份卡写入被拒绝') }
        stored = body.content
        return { ok: true, chars: body.content.length }
      },
    },
  })
  try {
    let tree = panel.render()
    clickAction(tree, 'identity-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    buttonByText(tree, 'identitySave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(domains, [], '保存失败不通知总览')
    assert.ok(hasRoleText(nodesByClass(tree, 'doc-edit')[0], 'alert', '身份卡写入被拒绝'))

    buttonByText(tree, 'identitySave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(domains, ['identity'], '保存成功(含自动重读)只通知 identity 域一次')
    assert.ok(hasRoleText(tree, 'status', 'identitySaved'))
    assert.equal(collectText(nodesByClass(tree, 'doc-preview')[0]).join(''), NEXT)
  } finally {
    await panel.restore()
  }
})

test('SOUL:保存/开关/回滚成功各通知 store.afterMutation("soul")一次,失败不通知', async () => {
  const domains = []
  let saveFail = true
  let rollbackFail = true
  let switchFail = true
  let stored = SOUL_CONTENT
  const NEXT = '通知总览的 SOUL\n'
  const form = createConfigForm({ soulEnabled: true, soulSelfEditEnabled: true })
  const originalMutate = form.mutate
  form.mutate = (ops) => {
    if (switchFail) { switchFail = false; return Promise.resolve(false) }
    return originalMutate(ops)
  }
  const panel = await mountPanel('SoulCard', {
    form,
    store: { afterMutation: (domain) => domains.push(domain) },
    payloads: {
      soul: () => soulFixture({ content: stored, chars: stored.length }),
      soulSave: (body) => {
        if (saveFail) { saveFail = false; return new Error('SOUL 写入被拒绝') }
        stored = body.content
        return { ok: true, id: 'soul_v5', chars: body.content.length }
      },
      soulRollback: () => {
        if (rollbackFail) { rollbackFail = false; return new Error('回滚写入被拒绝') }
        return { ok: true, id: 'soul_v5' }
      },
    },
  })
  try {
    let tree = panel.render()
    const masterSwitch = (root) => collectByProp(root, 'role').find((node) => node.props.role === 'switch')

    // 开关:宿主拒绝写入时不通知;成功后通知一次。
    masterSwitch(tree).props.onClick()
    await panel.harness.settle(3)
    tree = panel.harness.tree
    assert.deepEqual(domains, [], '开关写入失败不通知总览')
    assert.ok(hasRoleText(tree, 'alert', 'configWriteFailed'))
    masterSwitch(tree).props.onClick()
    await panel.harness.settle(3)
    tree = panel.harness.tree
    assert.deepEqual(domains, ['soul'], '开关写入成功通知 soul 域一次')
    assert.equal(masterSwitch(tree).props['data-on'], 'false')

    // 保存:API 失败不通知;成功后(经自动重读)只通知一次。
    clickAction(tree, 'soul-edit')
    tree = panel.render()
    typeInto(tree, NEXT)
    tree = panel.render()
    buttonByText(tree, 'soulSave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(domains, ['soul'], '保存失败不通知总览')
    assert.ok(hasRoleText(nodesByClass(tree, 'soul-current-edit')[0], 'alert', 'SOUL 写入被拒绝'))
    buttonByText(tree, 'soulSave').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(domains, ['soul', 'soul'], '保存成功通知 soul 域一次,不因自动重读重复通知')
    assert.ok(hasRoleText(tree, 'status', 'soulSaved'))

    // 回滚:失败不通知;成功后通知一次。
    let historyBlock = nodesByClass(cardOf(tree), 'soul-history')[0]
    assert.ok(historyBlock !== undefined)
    nodeByAction(historyBlock, 'soul-rollback').props.onClick()
    tree = panel.render()
    historyBlock = nodesByClass(cardOf(tree), 'soul-history')[0]
    clickAction(historyBlock, 'soul-rollback-confirm')
    await panel.harness.settle(4)
    tree = panel.render()
    historyBlock = nodesByClass(cardOf(tree), 'soul-history')[0]
    assert.deepEqual(domains, ['soul', 'soul'], '回滚失败不通知总览')
    assert.ok(hasRoleText(historyBlock, 'alert', '回滚写入被拒绝'))
    clickAction(historyBlock, 'soul-rollback-confirm')
    await panel.harness.settle(4)
    tree = panel.render()
    assert.deepEqual(domains, ['soul', 'soul', 'soul'], '回滚成功通知 soul 域一次')
    assert.ok(hasRoleText(nodesByClass(cardOf(tree), 'soul-history')[0], 'status', 'soulSaved'))
  } finally {
    await panel.restore()
  }
})

test('SOUL 跨页集成:总览待决定按钮切到 SOUL 并直接打开该提议对比覆盖层,不自动写;关闭后重渲染不重开', async () => {
  const proposal = {
    id: 'proposal_1',
    content: '更克制的 SOUL 正文',
    mode: 'replace',
    reason: '更克制',
    chars: 12,
    createdAt: '2026-12-16T07:10:00.000Z',
  }
  const mounted = await mountMemoryPage({
    payloads: {
      overview: healthyOverview(),
      soul: soulFixture({ content: '当前 SOUL', chars: 7, proposals: [proposal] }),
    },
  })
  try {
    let tree = mounted.harness.rerender()
    const decision = collectByProp(tree, 'data-action').find((node) => node.props['data-action'] === 'decision-soul')
    assert.ok(decision !== undefined, '总览渲染待决定的 SOUL 入口')
    decision.props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(collectByProp(tree, 'data-tab').find((node) => node.props['data-tab'] === 'soul').props['aria-selected'], true, '切到 SOUL 页签')
    const overlay = overlayOf(tree)
    assert.ok(overlay !== undefined, '真实点击总览按钮后,SOUL 实际打开待决定首条提议的对比覆盖层')
    const texts = collectText(overlay)
    assert.ok(hasText(texts, 'soulProposalDiffTitle'), '打开的是提议对比覆盖层')
    assert.ok(hasText(texts, proposal.reason), '展示目标提议的理由')
    const cols = nodesByClass(overlay, 'mem-diff-col')
    assert.equal(cols.length, 2)
    assert.ok(hasText(collectText(cols[1]).join(''), proposal.content), '覆盖层展示目标提议正文')
    assert.equal(actionsOf(mounted.calls).includes('soulAdoptProposal'), false, '只打开对比,不自动采纳/force')
    assert.equal(actionsOf(mounted.calls).includes('soulSave'), false, '不自动保存')

    buttonByText(overlay, 'soulClose').props.onClick()
    tree = mounted.harness.rerender()
    assert.equal(overlayOf(tree), undefined, '用户关闭后覆盖层消失')
    tree = mounted.harness.rerender()
    assert.equal(overlayOf(tree), undefined, '关闭后重新渲染不得自动再开')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})
