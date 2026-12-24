/**
 * 迷你 hooks 运行时的 cleanup 生命周期 + 真实卡片的防泄漏/防竞态(2026-12-16)。
 *
 * 背景:旧 harness 的 useEffect 只调用 fn() 并丢弃返回值,也没有卸载;
 * 于是生产代码里写在 cleanup 中的防竞态/防泄漏逻辑(清定时器、摘 document 监听、
 * 自增请求序号、退订外部 store)在测试里从未真正执行,删掉它们全部测试仍绿。
 *
 * 本文件:
 *  ① 用合成组件钉住 harness 自身语义:依赖变更先跑旧 cleanup;无依赖每次渲染都清;
 *     条件分支切走 = 卸载;unmount() 卸载整棵树并调用 useSyncExternalStore 的退订;
 *  ② 用真实 `BrowseCard` 源码:进入详情 → 点「彻底隐藏」进入确认态(挂上 document keydown)
 *     → 卸载整棵树 → 监听必须被 cleanup 摘掉。旧 harness 不跑 cleanup 时这里会剩 1 个。
 *  ③ 用真实 `RecallCard` 源码:刷新(refreshKey 变更)时旧的工作区请求晚到,不得覆盖新列表。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createHarness, makeFetchRouter, collectText, collectByProp,
} from './helpers-client.mjs'
import { initRuntime } from '../lib/client/runtime.js'
import { BrowseCard } from '../lib/client/browse-card.js'
import { RecallCard } from '../lib/client/recall-card.js'

const h = (harness) => harness.react.createElement

test('harness cleanup:依赖变更先跑旧 cleanup 再跑新 effect;无依赖每次渲染都清;返回值才当 cleanup', () => {
  const harness = createHarness()
  const log = []
  let id = 'a'
  function Probe() {
    const { useEffect } = harness.react
    useEffect(() => {
      const captured = id
      log.push(`setup:${captured}`)
      return () => { log.push(`cleanup:${captured}`) }
    }, [id])
    useEffect(() => {
      const captured = id
      log.push(`always:${captured}`)
      return () => { log.push(`always-cleanup:${captured}`) }
    })
    useEffect(() => {
      log.push('returns-non-function')
      return 'not a cleanup'
    }, [])
    return h(harness)('span', null, id)
  }
  harness.mount(() => h(harness)(Probe))
  assert.deepEqual(log, ['setup:a', 'always:a', 'returns-non-function'], '首次挂载:不跑 cleanup')
  id = 'b'
  harness.rerender()
  assert.deepEqual(log, [
    'setup:a', 'always:a', 'returns-non-function',
    'cleanup:a', 'setup:b', 'always-cleanup:a', 'always:b',
  ], '按 hook 顺序:每个受影响的 effect 先 cleanup 再 setup;依赖未变的 effect([])不重跑')
  id = 'b'
  harness.rerender()
  assert.deepEqual(log.slice(-2), ['always-cleanup:b', 'always:b'], '依赖相同不重跑有依赖的 effect;无依赖的每次都跑')
  harness.unmount()
  assert.deepEqual(log.slice(-2), ['cleanup:b', 'always-cleanup:b'], 'unmount 执行所有 effect cleanup')
  const afterUnmount = log.length
  harness.rerender()
  assert.equal(log.length, afterUnmount, '卸载后 rerender 是空操作,不再触发 effect')
})

test('harness 卸载:条件分支切走 = 组件卸载并执行 cleanup;useSyncExternalStore 的退订被调用', () => {
  const harness = createHarness()
  const log = []
  const listeners = new Set()
  let show = true
  const store = {
    subscribe: (fn) => {
      listeners.add(fn)
      log.push('subscribe')
      return () => { listeners.delete(fn); log.push('unsubscribe') }
    },
    getSnapshot: () => ({ n: log.length }),
  }
  function Child() {
    const { useEffect, useSyncExternalStore } = harness.react
    useSyncExternalStore(store.subscribe, store.getSnapshot)
    useEffect(() => () => { log.push('child-cleanup') }, [])
    return h(harness)('span', null, 'child')
  }
  function Root() {
    return show ? h(harness)(Child) : h(harness)('span', null, 'empty')
  }
  harness.mount(() => h(harness)(Root))
  assert.deepEqual(log, ['subscribe'], '挂载即订阅')
  assert.equal(typeof [...listeners][0], 'function', 'listener 真的注册进了外部 store')
  show = false
  harness.rerender()
  assert.deepEqual(log, ['subscribe', 'child-cleanup', 'unsubscribe'], '子组件离开树:effect cleanup 与退订都执行')
  assert.equal(listeners.size, 0, '外部 store 里的 listener 已移除,不会再触发已卸载组件')
  show = true
  harness.rerender()
  assert.deepEqual(log, ['subscribe', 'child-cleanup', 'unsubscribe', 'subscribe'], '重新挂载会重新订阅')
  harness.unmount()
  assert.equal(listeners.size, 0, 'unmount() 同样退订')
})

test('真实卡片 BrowseCard:彻底隐藏确认态挂上的 document keydown 监听,在组件卸载时被 cleanup 摘掉', async () => {
  const row = {
    id: 'm_cleanup_1',
    kind: 'note',
    title: '卸载时要摘掉监听的笔记',
    scopeNote: '测试清理',
    content: '卸载时要摘掉监听的记忆',
    blocks: [],
    status: 'active',
    hidden: false,
    readOnly: false,
    workspaceLabel: 'ws-cleanup',
    importance: 5,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    source: 'user',
    sourceTier: 'user',
    evidence: [],
    sourceExpandable: false,
    points: [],
  }
  const harness = createHarness()
  initRuntime(harness.react)
  const router = makeFetchRouter({
    list: { ok: true, rows: [row], total: 1, facets: { status: { all: 1, active: 1, archived: 0 }, workspaces: [] } },
    detail: { ok: true, row },
  })
  const previousFetch = globalThis.fetch
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const keyListeners = new Set()
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      addEventListener: (type, fn) => { if (type === 'keydown') keyListeners.add(fn) },
      removeEventListener: (type, fn) => { if (type === 'keydown') keyListeners.delete(fn) },
    },
  })
  globalThis.fetch = router.fetch
  try {
    harness.mount(() => h(harness)(BrowseCard, { t: (key) => key, refreshKey: 0 }))
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
    harness.rerender()
    assert.ok(router.calls.some((call) => call.action === 'list'), '列表请求已发出')

    // 打开详情(selected 非空)。
    const rowNode = collectByProp(harness.tree, 'data-memory').find((node) => node.props['data-memory'] === row.id)
    assert.ok(rowNode !== undefined, '列表里有这条记忆')
    rowNode.props.onClick()
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
    harness.rerender()
    assert.ok(router.calls.some((call) => call.action === 'detail'), '打开详情会拉 detail')

    // 第一次点「彻底隐藏」只进入确认态(不调用 hide API),并挂上 document keydown。
    const hideButton = () => collectByProp(harness.tree, 'data-action').find((node) => node.props['data-action'] === 'memory-hide')
    assert.ok(hideButton() !== undefined, '详情里有「彻底隐藏」按钮')
    hideButton().props.onClick()
    await harness.settle(2)
    assert.equal(keyListeners.size, 1, 'armed 后挂上 keydown 监听')
    assert.ok(collectText(harness.tree).includes('memHideHint'), '确认态把后果写在可见文本里')
    assert.equal(router.calls.filter((call) => call.action === 'hide').length, 0, '第一次点击不执行隐藏')

    harness.unmount()
    assert.equal(keyListeners.size, 0, '卸载后 keydown 监听必须被摘掉(旧 harness 不跑 cleanup 时这里是 1)')
  } finally {
    globalThis.fetch = previousFetch
    if (previousDocument === undefined) delete globalThis.document
    else Object.defineProperty(globalThis, 'document', previousDocument)
    harness.unmount()
  }
})

test('真实卡片 RecallCard:刷新后旧工作区请求晚到,不得覆盖新列表(请求序号 + cleanup 失效在途响应)', async () => {
  const harness = createHarness()
  initRuntime(harness.react)
  /** 每次 workspaces 请求给一个手动 resolve 的闸门,模拟"旧请求更慢"。 */
  const gates = []
  const previousFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    assert.equal(url, '/neural-mind/api')
    const body = JSON.parse(init.body)
    assert.equal(body.action, 'workspaces')
    const gate = {}
    gate.promise = new Promise((resolve) => { gate.resolve = resolve })
    gates.push(gate)
    const workspaces = await gate.promise
    return { ok: true, status: 200, json: async () => ({ ok: true, workspaces }) }
  }
  try {
    let refreshKey = 0
    harness.mount(() => h(harness)(RecallCard, { t: (key) => key, overview: null, refreshKey }))
    assert.equal(gates.length, 1, '挂载拉一次工作区')
    refreshKey = 1
    harness.rerender()
    assert.equal(gates.length, 2, 'refreshKey 变更再拉一次(旧 effect 的 cleanup 应已把旧序号作废)')

    // 新请求先回、旧请求后回。
    gates[1].resolve([{ id: 'ws-new', label: '新工作区' }])
    for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
    harness.rerender()
    assert.ok(collectText(harness.tree).includes('新工作区'), '新工作区进入下拉')
    gates[0].resolve([{ id: 'ws-old', label: '旧工作区' }])
    for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
    harness.rerender()
    const text = collectText(harness.tree)
    assert.equal(text.includes('旧工作区'), false, '晚到的旧响应不得把新列表覆盖回旧工作区')
    assert.ok(text.includes('新工作区'), '新列表仍在')
  } finally {
    globalThis.fetch = previousFetch
    harness.unmount()
  }
})
