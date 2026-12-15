/**
 * 复审修复回归(D9):SOUL 提议与手改冲突时,客户端先摆确认条,不自动重发;
 * 取消不发送,「仍然采纳」才带 `force: true`。
 *
 * 走真实 SoulCard 与真实 api() 错误解析(只替换 fetch 路由与配置表单)。
 * 破坏点:把 catch 里 `e?.code === "soul-conflict"` 分支删掉 → 显示普通错误、无确认条,红;
 *        把 force 按钮改成不带 force → 第二次请求体缺 force:true,红;
 *        把取消按钮改成发请求 → 多次调用,红。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  loadClientFactory, createHarness, collectText, findByText, makeFetchRouter,
} from './helpers-client.mjs'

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
  const def = await loadClientFactory()
  const harness = createHarness()
  def.factory(() => harness.react)
  const mod = await import('../lib/client/soul-card.js')
  const router = makeFetchRouter(options.payloads ?? {})
  const previousFetch = globalThis.fetch
  globalThis.fetch = router.fetch
  const props = {
    t: (key) => key, form: createConfigForm(), overview: null, refreshKey: 0,
  }
  harness.mount(() => harness.react.createElement(mod.SoulCard, props))
  await harness.settle(4)
  return {
    harness,
    calls: router.calls,
    render: () => harness.rerender(),
    restore: () => { globalThis.fetch = previousFetch },
  }
}

function buttonByText(tree, key) {
  const node = findByText(tree, key).find((candidate) => typeof candidate.props.onClick === 'function')
  if (node === undefined) throw new Error(`找不到按钮:${key}`)
  return node
}

test('SOUL 冲突(整篇 replace):采纳返回 soul-conflict 后显示确认条;取消不发送,仍采纳才带 force:true', async () => {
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
    const confirm = findByText(tree, 'soulProposalAdoptHere')
    confirm[confirm.length - 1].props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    const first = panel.calls.find((c) => c.action === 'soulAdoptProposal')
    assert.ok(first !== undefined, '首次采纳已发出')
    assert.equal('force' in first.body, false, '第一次采纳不自行带 force')
    const texts = collectText(tree)
    assert.ok(texts.includes('soulConflictReplace'), '显示"改过 SOUL"的冲突提示')
    assert.ok(texts.includes('soul-conflict-force') || findByText(tree, 'soulConflictForce').length > 0, '出现仍然采纳按钮')
    assert.equal(adopts, 1, '冲突后不自动重发')
    assert.equal(panel.calls.filter((c) => c.action === 'soulAdoptProposal').length, 1, '只发了一次请求')

    // 取消:确认条收起,仍不发第二次请求
    buttonByText(tree, 'soulConflictCancel').props.onClick()
    tree = panel.render()
    assert.equal(collectText(tree).includes('soulConflictReplace'), false, '取消后冲突提示消失')
    assert.equal(panel.calls.filter((c) => c.action === 'soulAdoptProposal').length, 1, '取消不发送')

    // 再次点击采纳→确认→冲突→仍然采纳:第二次带 force:true,成功后显示已采纳并刷新
    const confirms2 = findByText(tree, 'soulProposalAdoptHere')
    confirms2[confirms2.length - 1].props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    buttonByText(tree, 'soulConflictForce').props.onClick()
    await panel.harness.settle(6)
    tree = panel.render()
    const adoptsCalls = panel.calls.filter((c) => c.action === 'soulAdoptProposal')
    assert.equal(adoptsCalls.length, 3, '两次普通采纳 + 一次带 force 的确认')
    assert.equal(adoptsCalls.at(-1).body.force, true, '仍采纳带 force:true')
    assert.equal(adoptsCalls.at(-1).body.id, 'm_conflict1')
    assert.ok(collectText(tree).includes('soulAdopted'), '成功后显示已采纳')
  } finally {
    panel.restore()
  }
})

test('SOUL 冲突(追加 append):卡片内直接采纳遇冲突,确认条出现在卡片里;force 后成功', async () => {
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
    buttonByText(tree, 'soulAdopt').props.onClick()
    await panel.harness.settle(4)
    tree = panel.render()
    assert.equal(calls, 1, 'append 直接采纳只发一次')
    assert.ok(collectText(tree).includes('soulConflictAppend'), '卡片内显示追加冲突说明')
    buttonByText(tree, 'soulConflictForce').props.onClick()
    await panel.harness.settle(6)
    tree = panel.render()
    const adopts = panel.calls.filter((c) => c.action === 'soulAdoptProposal')
    assert.equal(adopts.length, 2)
    assert.equal(adopts[1].body.force, true, '确认后才带 force')
    assert.equal(adopts[1].body.id, 'm_conflict2')
    assert.ok(collectText(tree).includes('soulAdopted'))
  } finally {
    panel.restore()
  }
})
