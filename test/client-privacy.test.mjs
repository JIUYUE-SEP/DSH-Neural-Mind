/**
 * P4 隐私工作区勾选器(常驻回归)。
 *
 * 跑法:node --test --test-isolation=none test/client-privacy.test.mjs
 *
 * 为什么值得单独一个文件:隐私勾选与停用勾选**共用同一个编辑器、语义相反**,
 * 一起改的时候最容易把其中一边写反;这里把两边同时钉住。
 *
 * 断言口径与 test/client-config.test.mjs 一致:写入一律断言 mutate 的精确 ops,
 * 选中态从当前快照推导(不拿组件自己的输出当期望)。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHarness, collectText, collectByProp, makeFetchRouter } from './helpers-client.mjs'
import { initRuntime } from '../lib/client/runtime.js'
import { ConfigCard } from '../lib/client/config-card.js'
import { WORKSPACE_PICKERS, isWorkspaceChecked, coversWorkspace } from '../lib/client/config-fields.js'
import { zh, en } from '../lib/client/i18n/config.js'

const ROWS = {
  ok: true,
  workspaces: [

    { id: '/repo/a', label: 'alpha', count: 3, lastSeenMs: Date.parse('2026-11-07T08:00:00.000Z') },
    { id: '/repo/b', label: 'beta', count: 0, lastSeenMs: 0 },
    { id: '/repo/c', label: 'gamma', count: 5, lastSeenMs: 0 },
  ],
}
const PAYLOADS = {
  embedKeyStatus: { ok: true, name: 'K', configured: false, writable: true, optional: false, credentials: true },
  workspaces: ROWS,
}

const clone = (v) => (v === undefined ? v : structuredClone(v))
function setPath(root, path, value) {
  if (path.length === 1) { root[path[0]] = value; return }
  if (root[path[0]] === null || typeof root[path[0]] !== 'object') root[path[0]] = {}
  setPath(root[path[0]], path.slice(1), value)
}
function applyOp(state, op) {
  if (op.op !== 'set') return
  setPath(state.value, op.path, clone(op.value))
  setPath(state.user, op.path, clone(op.value))
}

function makeForm(options = {}) {
  const state = { status: 'ready', writable: options.writable !== false, value: clone(options.value ?? {}), user: {}, revision: 1 }
  const mutations = []
  const listeners = new Set()
  const notify = () => { for (const fn of [...listeners]) fn() }
  const form = {
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
    getSnapshot: () => state,
    mutate: (ops) => {
      if (state.writable === false) return Promise.resolve(false)
      mutations.push(clone(ops))
      for (const op of ops) applyOp(state, op)
      state.revision += 1
      notify()
      return Promise.resolve(true)
    },
    push: (next) => { Object.assign(state, clone(next)); state.revision += 1; notify() },
  }
  return { form, mutations, state }
}

async function renderCard(options = {}) {
  const harness = createHarness()
  initRuntime(harness.react)
  const fixture = makeForm(options)
  const router = makeFetchRouter({ ...PAYLOADS, ...(options.payloads ?? {}) })
  const prev = globalThis.fetch
  globalThis.fetch = router.fetch
  harness.mount(() => harness.react.createElement(ConfigCard, {
    t: options.t ?? ((key) => key),
    form: fixture.form,
    overview: undefined,
    refreshKey: 0,
  }))
  await harness.settle(6)
  const ctx = {
    harness,
    mutations: fixture.mutations,
    tree: () => harness.rerender(),
    async settle() { await harness.tick(); await harness.settle(6); return harness.rerender() },
    restore() { globalThis.fetch = prev },
  }
  return ctx
}

const rows = (tree) => collectByProp(tree, 'data-field')
function fieldRow(tree, key) {
  const found = rows(tree).find((n) => n.props['data-field'] === key)
  assert.ok(found !== undefined, `找不到字段 ${key}`)
  return found
}
const boxesOf = (tree) => collectByProp(tree, 'data-private-workspace').filter((n) => n.props.type === 'checkbox')
const disabledBoxesOf = (tree) => collectByProp(tree, 'data-workspace').filter((n) => n.props.type === 'checkbox')
const boxOf = (tree, id) => boxesOf(tree).find((n) => n.props['data-private-workspace'] === id)
const boxBy = (list, prop, id) => list.find((n) => n.props[prop] === id)
function nodeBy(tree, prop, value) {
  const found = collectByProp(tree, prop).find((n) => n.props[prop] === value)
  assert.ok(found !== undefined, `找不到 ${prop}=${value}`)
  return found
}
const setBox = async (ctx, id, checked) => {
  boxOf(ctx.tree(), id).props.onChange({ target: { checked } })
  return ctx.settle()
}

async function openPrivacy(ctx) {
  const tree = ctx.tree()
  const wrap = collectByProp(tree, 'data-group-wrap').find((n) => n.props['data-group-wrap'] === 'privacy')
  if (wrap.props['data-group-open'] === 'true') return tree
  nodeBy(tree, 'data-group', 'privacy').props.onClick()
  return ctx.settle()
}

// ── ① 纯函数层:勾选含义 + 前缀匹配 ─────────────────────────────────────────

test('WORKSPACE_PICKERS:同一个 id 在停用/隐私两套语义下勾选态相反', () => {
  assert.equal(WORKSPACE_PICKERS.private.selected, 'private')
  assert.equal(WORKSPACE_PICKERS.disabled.selected, 'disabled')
  assert.equal(isWorkspaceChecked('/repo/a', ['/repo/a'], WORKSPACE_PICKERS.private), true, '隐私:在列表 = 勾选')
  assert.equal(isWorkspaceChecked('/repo/a', ['/repo/a'], WORKSPACE_PICKERS.disabled), false, '停用:在列表 = 不勾选')
  assert.equal(isWorkspaceChecked('/repo/a', [], WORKSPACE_PICKERS.private), false)
  assert.equal(isWorkspaceChecked('/repo/a', [], WORKSPACE_PICKERS.disabled), true)
  // 前缀条目:子路径也算「在列表里」
  assert.equal(coversWorkspace('/repo/prefix/x', ['/repo/prefix']), true)
  assert.equal(isWorkspaceChecked('/repo/prefix/x', ['/repo/prefix'], WORKSPACE_PICKERS.private), true)
})

// ── ② 勾选写入 / 取消移除 / 不碰另一个字段 ──────────────────────────────────

test('隐私勾选:勾上写 privateWorkspaces、取消移除;disabledWorkspaces 一字不动', async () => {
  const ctx = await renderCard({ value: { privateWorkspaces: ['/repo/b'], disabledWorkspaces: ['/repo/c'] } })
  try {
    let tree = await openPrivacy(ctx)
    // 隐私框:只有 /repo/b 勾上(与停用字段无关)
    assert.deepEqual(boxesOf(tree).map((n) => [n.props['data-private-workspace'], n.props.checked]),
      [['/repo/a', false], ['/repo/b', true], ['/repo/c', false]])
    // 停用框仍按 disabledWorkspaces 推导:/repo/c 未勾选
    assert.deepEqual(disabledBoxesOf(tree).map((n) => n.props.checked), [true, true, false])
    // 两个字段在同一屏上,但选择器不同名:隐私框不会污染停用框的查找
    assert.equal(boxesOf(tree).length, 3)
    assert.equal(disabledBoxesOf(tree).length, 3)

    tree = await setBox(ctx, '/repo/a', true)
    assert.deepEqual(ctx.mutations[0], [{ op: 'set', path: ['privateWorkspaces'], value: ['/repo/b', '/repo/a'] }],
      '勾上 = 追加到 privateWorkspaces')
    assert.equal(boxOf(tree, '/repo/a').props.checked, true, '写入后勾选态立刻反映当前值')

    tree = await setBox(ctx, '/repo/b', false)
    assert.deepEqual(ctx.mutations[1], [{ op: 'set', path: ['privateWorkspaces'], value: ['/repo/a'] }],
      '取消 = 从 privateWorkspaces 移除')
    assert.deepEqual(disabledBoxesOf(tree).map((n) => n.props.checked), [true, true, false],
      '隐私勾选全程不碰停用勾选')
    assert.equal(ctx.mutations.every((ops) => ops.every((op) => op.path[0] === 'privateWorkspaces')), true,
      '所有写入都落在 privateWorkspaces')
  } finally {
    ctx.restore()
  }
})

test('前缀路径:取消某一行只删覆盖它的条目,不误删别的条目', async () => {
  const ctx = await renderCard({
    value: { privateWorkspaces: ['/repo/a', '/repo/b', '/repo/prefix'] },
    payloads: {
      workspaces: {
        ok: true,
        workspaces: [
          ...ROWS.workspaces,
          { id: '/repo/prefix/x', label: 'prefix child', count: 1, lastSeenMs: 0 },
        ],
      },
    },
  })
  try {
    let tree = await openPrivacy(ctx)
    assert.equal(boxOf(tree, '/repo/prefix/x').props.checked, true, '子路径被前缀条目覆盖 = 勾上')
    tree = await setBox(ctx, '/repo/prefix/x', false)
    assert.deepEqual(ctx.mutations[0], [{ op: 'set', path: ['privateWorkspaces'], value: ['/repo/a', '/repo/b'] }],
      '只删覆盖该行的前缀条目,其它条目原样保留')
    assert.equal(boxOf(tree, '/repo/a').props.checked, true)
  } finally {
    ctx.restore()
  }
})

test('同一个工作区可以既停用又隐私:两个勾选互不派生', async () => {
  const ctx = await renderCard({ value: { privateWorkspaces: ['/repo/a'], disabledWorkspaces: ['/repo/a'] } })
  try {
    const tree = await openPrivacy(ctx)
    assert.equal(boxOf(tree, '/repo/a').props.checked, true, '隐私框勾上')
    assert.equal(boxBy(disabledBoxesOf(tree), 'data-workspace', '/repo/a').props.checked, false, '停用框同时未勾选')
  } finally {
    ctx.restore()
  }
})

// ── ③ 手动区与勾选同步 ─────────────────────────────────────────────────────

test('手动区:草稿 = 当前 privateWorkspaces;整段提交后勾选框跟着变', async () => {
  const ctx = await renderCard({ value: { privateWorkspaces: ['/repo/a'] } })
  try {
    let tree = await openPrivacy(ctx)
    tree = await ctx.settle()
    nodeBy(tree, 'data-private-ws-manual', 'toggle').props.onClick()
    tree = await ctx.settle()
    const draft = () => collectByProp(fieldRow(tree, 'privateWorkspaces'), 'onBlur')[0]
    assert.equal(draft().props.value, '/repo/a', '手动区草稿来自同一字段')
    // 手动区提示用的是隐私那套 key(不是停用那套)
    assert.ok(collectText(fieldRow(tree, 'privateWorkspaces')).includes('cfgPrivateManualHint'))
    assert.equal(collectText(fieldRow(tree, 'privateWorkspaces')).includes('cfgWsManualHint'), false,
      '隐私控件不混入停用文案')

    draft().props.onChange({ target: { value: '/repo/a\n/repo/x' } })
    tree = await ctx.settle()
    collectByProp(fieldRow(tree, 'privateWorkspaces'), 'onBlur')[0].props.onBlur()
    tree = await ctx.settle()
    assert.deepEqual(ctx.mutations[0], [{ op: 'set', path: ['privateWorkspaces'], value: ['/repo/a', '/repo/x'] }])
    assert.equal(boxOf(tree, '/repo/a').props.checked, true, '手动提交后勾选框同步')
    assert.ok(collectText(fieldRow(tree, 'privateWorkspaces')).includes('cfgPrivateManualCount'),
      '手动条目计数仍在同一字段内')
  } finally {
    ctx.restore()
  }
})

// ── ④ 搜索 / 全选 / 清空 ───────────────────────────────────────────────────

test('隐私列表:搜索只过滤隐私那组;全部设为隐私 / 全部取消隐私写同一字段', async () => {
  const ctx = await renderCard({ value: { privateWorkspaces: [] } })
  try {
    let tree = await openPrivacy(ctx)
    // 两组搜索框各自用自己的文案 key
    const searchInputs = collectByProp(tree, 'placeholder')
      .filter((n) => n.props.type === 'text' || n.props.className?.includes('mem-search'))
    assert.ok(searchInputs.some((n) => n.props.placeholder === 'cfgPrivateSearch'), '隐私搜索框在')
    assert.ok(searchInputs.some((n) => n.props.placeholder === 'cfgWsSearch'), '停用搜索框仍在')
    collectByProp(fieldRow(tree, 'privateWorkspaces'), 'placeholder')
      .find((n) => n.props.placeholder === 'cfgPrivateSearch').props.onChange({ target: { value: 'gamma' } })
    tree = await ctx.settle()
    assert.deepEqual(collectByProp(tree, 'data-private-workspace-row').map((n) => n.props['data-private-workspace-row']),
      ['/repo/c'], '隐私搜索按 label 过滤')
    collectByProp(fieldRow(tree, 'privateWorkspaces'), 'placeholder')
      .find((n) => n.props.placeholder === 'cfgPrivateSearch').props.onChange({ target: { value: '' } })
    tree = await ctx.settle()
    nodeBy(tree, 'data-private-ws-action', 'select-all').props.onClick()
    tree = await ctx.settle()
    assert.deepEqual(ctx.mutations[0], [{ op: 'set', path: ['privateWorkspaces'], value: ['/repo/a', '/repo/b', '/repo/c'] }],
      '全部设为隐私:把当前已知工作区收进列表')
    // 全部取消隐私是"整份清空":第一次只 arm 确认条,提示写清 N(含手写前缀)与旧向量不撤回。
    nodeBy(tree, 'data-private-ws-action', 'clear-all').props.onClick()
    tree = await ctx.settle()
    assert.equal(ctx.mutations.length, 1, '第一次点击只进入确认态,不落盘')
    assert.ok(collectText(tree).some((text) => String(text).includes('cfgPrivateClearAllConfirm')),
      '确认提示可见(说明会取消全部,含手写前缀)')
    nodeBy(tree, 'data-private-ws-action', 'clear-all-cancel').props.onClick()
    tree = await ctx.settle()
    assert.equal(ctx.mutations.length, 1, '取消不落盘')
    nodeBy(tree, 'data-private-ws-action', 'clear-all').props.onClick()
    tree = await ctx.settle()
    nodeBy(tree, 'data-private-ws-action', 'clear-all-confirm').props.onClick()
    tree = await ctx.settle()
    assert.deepEqual(ctx.mutations[1], [{ op: 'set', path: ['privateWorkspaces'], value: [] }],
      '确认后全部取消隐私:清空列表')
  } finally {
    ctx.restore()
  }
})

// ── ⑤ 文案 / 诊断卡 ────────────────────────────────────────────────────────

test('i18n:cfgPrivate* 中英齐平,且写明「只进内置推理、永不外发、跨工作区不可见」', () => {
  const zhKeys = Object.keys(zh).filter((k) => k.startsWith('cfgPrivate'))
  const enKeys = Object.keys(en).filter((k) => k.startsWith('cfgPrivate'))
  assert.deepEqual(zhKeys.sort(), enKeys.sort(), '中英 key 集合一致')
  for (const key of zhKeys) {
    assert.equal(typeof zh[key], 'string', `zh 缺 ${key}`)
    assert.equal(typeof en[key], 'string', `en 缺 ${key}`)
  }
  // 文案 key 前缀(停用 / 隐私)由 WORKSPACE_PICKERS 决定,逐个在两种语言里存在
  const shared = ['Search', 'Summary', 'Count', 'LastSeen', 'NeverSeen',
    'PrefixHint', 'Manual', 'ManualHint', 'ManualCount', 'Empty', 'NoMatch', 'Loading', 'Error']
  for (const mode of ['disabled', 'private']) {
    const prefix = WORKSPACE_PICKERS[mode].keyPrefix
    const variants = WORKSPACE_PICKERS[mode]
    for (const suffix of [...shared, variants.labels.selectAll, variants.labels.clearAll]) {
      for (const [lang, dict] of [['zh', zh], ['en', en]]) {
        assert.equal(typeof dict[prefix + suffix], 'string', `${lang} 缺 ${prefix + suffix}`)
      }
    }
  }
  // 语义必须说清,且两句都在
  // 短句给勾选方向,长句(常驻提示)给完整语义;两句都必须能说清
  assert.ok(zh.cfgPrivatePrefixHint.includes('勾选'), '勾选方向说明在')
  assert.ok(zh.cfgPrivatePrefixHint.includes('privateWorkspaces'), '写入口径说明在')
  const note = zh.cfgPrivateNote
  for (const word of ['内置推理', '外部', 'embedding', '端点', '跨工作区', '旧向量']) {
    assert.ok(note.includes(word), `隐私说明缺「${word}」`)
  }
  const enNote = en.cfgPrivateNote.toLowerCase()
  for (const word of ['built-in inference', 'external embedding endpoint', 'cross-workspace', 'retract vectors']) {
    assert.ok(enNote.includes(word), `英文隐私说明缺「${word}」`)
  }
  // 批量清空的确认文案:写清 N 的口径(含手写前缀)与后果(旧向量不撤回)
  for (const dict of [zh, en]) {
    assert.match(dict.cfgPrivateClearAllConfirm, /\{n\}/, '确认文案要带条数')
    assert.equal(typeof dict.cfgPrivateClearAllConfirmOk, 'string')
    assert.match(dict.cfgWsClearAllConfirm, /\{n\}/, '停用那套的确认文案也要带条数')
    assert.equal(typeof dict.cfgWsClearAllConfirmOk, 'string')
  }
  assert.ok(zh.cfgPrivateClearAllConfirm.includes('含手写前缀'))
  assert.ok(zh.cfgPrivateClearAllConfirm.includes('旧向量不撤回'))
  assert.ok(en.cfgPrivateClearAllConfirm.toLowerCase().includes('manual prefixes'))
  assert.ok(en.cfgPrivateClearAllConfirm.toLowerCase().includes('not withdrawn'))
  assert.ok(zh.cfgWsClearAllConfirm.includes('含手写前缀'), '停用那套也要说清手写前缀会被一起启用')
})

test('批量取消隐私:确认提示里的 N 含手写前缀(不只手写前缀之外的已知工作区)', async () => {
  const calls = []
  const ctx = await renderCard({
    // 已知工作区 3 个,名单里只有 1 个已知 + 1 个手写前缀:提示必须说 2 个。
    value: { privateWorkspaces: ['/repo/a', '/repo/manual-prefix'] },
    t: (key, vars) => { if (vars !== undefined) calls.push({ key, vars }); return key },
  })
  try {
    const tree = await openPrivacy(ctx)
    nodeBy(tree, 'data-private-ws-action', 'clear-all').props.onClick()
    await ctx.settle()
    assert.equal(ctx.mutations.length, 0, '第一次点击不落盘')
    const hint = calls.find((call) => call.key === 'cfgPrivateClearAllConfirm')
    assert.ok(hint !== undefined, '确认提示已渲染')
    assert.equal(hint.vars.n, 2, 'N = 名单条目数(1 个已知 + 1 个手写前缀)')
  } finally {
    ctx.restore()
  }
})

test('诊断卡与控件内提示:隐私说明常驻,配了隐私后出现 private-ws 诊断行', async () => {
  const ctx = await renderCard({ value: { privateWorkspaces: ['/repo/a'] } })
  try {
    const tree = await openPrivacy(ctx)
    const texts = collectText(tree)
    assert.ok(texts.includes('cfgPrivatePrefixHint'), '控件内常驻隐私语义说明')
    assert.ok(texts.includes('cfgPrivateNote'), '完整隐私语义说明在(含旧向量不追回)')
    const diag = collectByProp(tree, 'data-diag').map((n) => n.props['data-diag'])
    assert.ok(diag.includes('private-ws'), '诊断卡提示有隐私工作区')
    assert.ok(texts.includes('cfgDiagPrivateHint'), '诊断卡那句提示也写清了隐私语义')
  } finally {
    ctx.restore()
  }
})

test('只读态:隐私勾选禁用且不写入', async () => {
  const ctx = await renderCard({ value: { privateWorkspaces: [] }, writable: false })
  try {
    const tree = await openPrivacy(ctx)
    assert.equal(boxesOf(tree).length, 3, '只读时隐私列表照常渲染')
    assert.equal(boxesOf(tree).every((n) => n.props.disabled === true), true, '只读时隐私勾选框全禁用')
    assert.equal(collectByProp(tree, 'data-private-ws-action').every((n) => n.props.disabled === true), true,
      '只读时全选/清空禁用')
    setBox(ctx, '/repo/a', true)
    assert.equal(ctx.mutations.length, 0, '只读不写入')
  } finally {
    ctx.restore()
  }
})



