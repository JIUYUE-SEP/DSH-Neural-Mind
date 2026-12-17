/**
 * 复审修复回归(D9)+ 页内编辑重构:SOUL 提议与手改冲突时,客户端先摆确认条,
 * 不自动重发;取消不发送,「仍然采纳」才带 `force: true`;错误/确认在触发处可见。
 *
 * 走真实 SoulCard 与真实 api() 错误解析(只替换 fetch 路由与配置表单)。
 * 破坏点:
 *  - 把 catch 里 `e?.code === "soul-conflict"` 分支删掉 → 显示普通错误、无确认条,红;
 *  - 把 force 按钮改成不带 force → 第二次请求体缺 force:true,红;
 *  - 把取消按钮改成发请求 → 多次调用,红;
 *  - 把整篇提议的冲突条渲染到背后卡片而不是覆盖层内 → 覆盖层内断言红;
 *  - 采纳成功后不刷新/不关闭覆盖层 → 调用序列与可见提示断言红。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createHarness, collectText, collectByProp, findByText, makeFetchRouter,
} from './helpers-client.mjs'
import { initRuntime } from '../lib/client/runtime.js'
import { SoulCard } from '../lib/client/soul-card.js'

const SOUL_CONTENT = '示例人格\n- 先给结论\n'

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
  history: [],
  proposals: [],
  ...over,
})

function createConfigForm() {
  let snapshot = {
    status: 'ready', value: { soulEnabled: true, soulSelfEditEnabled: true },
    user: { soulEnabled: true, soulSelfEditEnabled: true }, revision: 1, writable: true,
  }
  const listeners = new Set()
  return {
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    getSnapshot: () => snapshot,
    mutate: () => Promise.resolve(true),
  }
}

async function mountPanel(options = {}) {
  const harness = createHarness()
  initRuntime(harness.react)
  const router = makeFetchRouter(options.payloads ?? {})
  const previousFetch = globalThis.fetch
  globalThis.fetch = router.fetch
  const props = {
    t: (key) => key, form: createConfigForm(), overview: null, refreshKey: 0,
  }
  harness.mount(() => harness.react.createElement(SoulCard, props))
  await harness.settle(4)
  return {
    harness,
    calls: router.calls,
    render: () => harness.rerender(),
    restore: () => {
      if (previousFetch === undefined) delete globalThis.fetch
      else globalThis.fetch = previousFetch
      harness.unmount()
    },
  }
}

const actionsOf = (calls) => calls.map((call) => call.action)
const nodesByClass = (tree, name) => collectByProp(tree, 'className').filter((node) =>
  typeof node.props.className === 'string' && node.props.className.split(' ').includes(name))
const buttonByText = (root, key) => {
  const node = findByText(root, key).find((candidate) => typeof candidate.props.onClick === 'function')
  if (node === undefined) throw new Error(`找不到按钮:${key}`)
  return node
}
const actionNode = (root, name) => collectByProp(root, 'data-action').find((node) => node.props['data-action'] === name)

test('SOUL 冲突(整篇 replace):采纳返回 soul-conflict 后覆盖层内显示确认条;取消不发送,仍采纳才带 force:true 并刷新', async () => {
  const proposal = {
    // 与当前 SOUL 只差几个字(非大改):覆盖层里一次确认即可发出采纳请求
    id: 'm_conflict1', content: '示例人格\n- 先给结论,再报风险\n', mode: 'replace', reason: '补一句',
    chars: 17, createdAt: '2026-10-20T00:00:00.000Z',
  }
  let adopts = 0
  const panel = await mountPanel({
    payloads: {
      soul: soulFixture({ proposals: [proposal] }),
      soulAdoptProposal: (body) => {
        adopts += 1
        if (body.force === true) return { ok: true, id: 'soul_v9', chars: 15, mode: 'replace' }
        return { ok: false, code: 'soul-conflict', mode: 'replace', reason: 'baseline-mismatch', error: '改过 SOUL' }
      },
    },
  })
  try {
    let tree = panel.render()
    buttonByText(tree, 'soulAdopt').props.onClick()
    tree = panel.render()
    // 整篇提议先开 diff 覆盖层;确认采纳后第一次请求不带 force。
    let overlay = nodesByClass(tree, 'mem-overlay')[0]
    assert.ok(overlay !== undefined, '整篇提议先打开对比覆盖层')
    assert.equal(panel.calls.some((call) => call.action === 'soulAdoptProposal'), false, '覆盖层确认前不落笔')
    actionNode(overlay, 'soul-proposal-adopt-here').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    overlay = nodesByClass(tree, 'mem-overlay')[0]
    assert.ok(overlay !== undefined, '冲突后对比覆盖层保留,错误/确认条就地可见')
    const first = panel.calls.find((call) => call.action === 'soulAdoptProposal')
    assert.ok(first !== undefined, '首次采纳已发出')
    assert.equal('force' in first.body, false, '第一次采纳不自行带 force')
    const overlayTexts = collectText(overlay)
    assert.ok(overlayTexts.includes('soulConflictReplace'), '覆盖层内显示"改过 SOUL"的冲突提示')
    assert.ok(overlayTexts.includes('soulConflictForce'), '覆盖层内出现仍要采纳按钮')
    assert.ok(overlayTexts.includes('soulConflictCancel'), '覆盖层内可取消')
    const card = nodesByClass(tree, 'mem-card')[0]
    assert.equal(collectText(card).includes('soulConflictReplace'), false, '整篇提议冲突确认条不在被遮住的背后卡片里')
    assert.equal(actionNode(card, 'soul-conflict-force'), undefined)
    assert.equal(adopts, 1, '冲突后不自动重发')
    assert.equal(panel.calls.filter((call) => call.action === 'soulAdoptProposal').length, 1, '只发了一次请求')

    // 取消:确认条收起,仍不发第二次请求,覆盖层仍保留供用户查看/放弃。
    actionNode(overlay, 'soul-conflict-cancel').props.onClick()
    tree = panel.render()
    assert.equal(collectText(tree).includes('soulConflictReplace'), false, '取消后冲突提示消失')
    assert.equal(panel.calls.filter((call) => call.action === 'soulAdoptProposal').length, 1, '取消不发送')
    overlay = nodesByClass(tree, 'mem-overlay')[0]
    assert.ok(overlay !== undefined, '取消冲突确认不关闭对比层')
    assert.ok(buttonByText(overlay, 'soulProposalAdoptHere') !== undefined, '仍可选择再次采纳')

    // 再次点击采纳→冲突→仍然采纳:第三次请求才带 force:true,成功后显示已采纳并刷新。
    actionNode(overlay, 'soul-proposal-adopt-here').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    overlay = nodesByClass(tree, 'mem-overlay')[0]
    assert.ok(overlay !== undefined)
    assert.equal(adopts, 2, '第二次普通采纳仍不带 force,返回冲突后停下')
    assert.ok(collectText(overlay).includes('soulConflictReplace'))
    actionNode(overlay, 'soul-conflict-force').props.onClick()
    await panel.harness.settle(6)
    tree = panel.render()
    const adoptsCalls = panel.calls.filter((call) => call.action === 'soulAdoptProposal')
    assert.equal(adoptsCalls.length, 3, '两次普通采纳 + 一次带 force 的确认')
    assert.equal(adoptsCalls[1].body.force, undefined, '第二次普通采纳仍不自行 force')
    assert.equal(adoptsCalls.at(-1).body.force, true, '仍采纳带 force:true')
    assert.equal(adoptsCalls.at(-1).body.id, 'm_conflict1')
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulAdoptProposal', 'soulAdoptProposal', 'soulAdoptProposal', 'soul'],
      '只有 force 成功后刷新 SOUL')
    assert.equal(nodesByClass(tree, 'mem-overlay').length, 0, '成功后关闭对比覆盖层')
    const proposals = nodesByClass(tree, 'soul-proposals')[0]
    assert.ok(proposals !== undefined, '待处理提议区显示成功提示')
    assert.ok(collectText(proposals).includes('soulAdopted'), '成功后显示已采纳')
    const statuses = collectByProp(proposals, 'role').filter((node) => node.props.role === 'status')
    assert.ok(statuses.some((node) => collectText(node).includes('soulAdopted')), '成功提示是 role=status')
  } finally {
    panel.restore()
  }
})

test('SOUL 冲突(追加 append):卡片提议区直接采纳遇冲突,确认条出现在卡片里;不自动 force,确认后才带 force 并刷新', async () => {
  const proposal = {
    id: 'm_conflict2', content: '追加一句。', mode: 'append',
    chars: 5, createdAt: '2026-10-20T00:00:00.000Z',
  }
  let calls = 0
  const panel = await mountPanel({
    payloads: {
      soul: soulFixture({ proposals: [proposal] }),
      soulAdoptProposal: (body) => {
        calls += 1
        if (body.force === true) return { ok: true, id: 'soul_v10', chars: 10, mode: 'append' }
        return { ok: false, code: 'soul-conflict', mode: 'append', reason: 'baseline-mismatch', error: '改过 SOUL' }
      },
    },
  })
  try {
    let tree = panel.render()
    assert.equal(nodesByClass(tree, 'mem-overlay').length, 0, 'append 采纳不开对比覆盖层')
    buttonByText(tree, 'soulAdopt').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(calls, 1, 'append 直接采纳只发一次,冲突后不自动重发')
    const proposals = nodesByClass(tree, 'soul-proposals')[0]
    assert.ok(proposals !== undefined, '仍留在提议区')
    assert.ok(collectText(proposals).includes('soulConflictAppend'), '卡片提议区显示追加冲突说明')
    assert.ok(collectText(proposals).includes('soulConflictForce'), '卡片提议区出现仍然采纳按钮')
    const first = panel.calls.find((call) => call.action === 'soulAdoptProposal')
    assert.equal('force' in first.body, false, '首次不带 force')
    assert.equal(actionNode(nodesByClass(tree, 'mem-overlay')[0], 'soul-conflict-force'), undefined)
    assert.equal(nodesByClass(tree, 'mem-overlay').length, 0)

    actionNode(proposals, 'soul-conflict-force').props.onClick()
    await panel.harness.settle(6)
    tree = panel.render()
    const adopts = panel.calls.filter((call) => call.action === 'soulAdoptProposal')
    assert.equal(adopts.length, 2, '仍采纳只发第二次请求')
    assert.equal(adopts[1].body.force, true, '确认后才带 force')
    assert.equal(adopts[1].body.id, 'm_conflict2')
    assert.deepEqual(actionsOf(panel.calls), ['soul', 'soulAdoptProposal', 'soulAdoptProposal', 'soul'],
      'force 成功后刷新 SOUL')
    const after = nodesByClass(tree, 'soul-proposals')[0]
    assert.ok(collectText(after).includes('soulAdopted'), '成功后卡片提议区显示已采纳')
    assert.equal(collectText(after).includes('soulConflictAppend'), false, '成功/重读后冲突条收起')
  } finally {
    panel.restore()
  }
})
