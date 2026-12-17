/**
 * §18 共享控制台 store：乱序响应丢弃、失败保留旧总览、防抖合并、写后失效与取消在途。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeFetchRouter } from './helpers-client.mjs'
import { createConsoleStore } from '../lib/client/store.js'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function withStore(payloads, run) {
  const router = makeFetchRouter(payloads)
  const previous = globalThis.fetch
  globalThis.fetch = router.fetch
  const store = createConsoleStore()
  try {
    await run(store, router)
  } finally {
    store.dispose()
    globalThis.fetch = previous
  }
}

test('store:只采纳最后发出的 overview，旧响应晚到不得覆盖新快照', async () => {
  const gates = []
  await withStore({ overview: () => new Promise((resolve) => { gates.push(resolve) }) }, async (store, router) => {
    const first = store.refreshOverview()
    const second = store.refreshOverview()
    await tick()
    assert.equal(router.calls.length, 2)
    assert.equal(store.getSnapshot().overviewLoading, true)
    gates[1]({ ok: true, marker: 'new' })
    await second
    assert.equal(store.getSnapshot().overview.marker, 'new')
    assert.equal(store.getSnapshot().overviewLoading, false)
    assert.equal(store.getSnapshot().overviewError, '')
    assert.ok(store.getSnapshot().overviewUpdatedAt !== '')
    const updatedAt = store.getSnapshot().overviewUpdatedAt
    gates[0]({ ok: true, marker: 'old' })
    await first
    assert.equal(store.getSnapshot().overview.marker, 'new', '较早请求的迟到响应必须被序号丢弃')
    assert.equal(store.getSnapshot().overviewUpdatedAt, updatedAt)
  })
})

test('store:刷新失败保留旧数据并记错误；订阅者抛错不影响其他订阅者收到更新', async () => {
  let n = 0
  await withStore({ overview: () => { n += 1; return n === 1 ? { ok: true, marker: 'kept' } : new Error('总览读取失败') } }, async (store) => {
    await store.refreshOverview()
    const before = store.getSnapshot().overview
    let good = 0
    store.subscribe(() => { throw new Error('坏订阅者') })
    const off = store.subscribe(() => { good += 1 })
    await store.refreshOverview()
    assert.equal(store.getSnapshot().overview, before, '失败时旧 overview 对象仍保留')
    assert.equal(store.getSnapshot().overview.marker, 'kept')
    assert.equal(store.getSnapshot().overviewError, '总览读取失败')
    assert.equal(store.getSnapshot().overviewLoading, false)
    assert.ok(good >= 1, '前面的坏订阅者不得中断后续订阅者')
    off()
    const count = good
    await store.refreshOverview()
    assert.equal(good, count, '退订后不再收到通知')
  })
})

test('store:连续调度只发一次 overview；取消/卸载后定时器与在途响应都不再发布', async () => {
  let mode = 'ok'
  const gates = []
  await withStore({
    overview: () => mode === 'gate' ? new Promise((resolve) => { gates.push(resolve) }) : { ok: true, marker: 'scheduled' },
  }, async (store, router) => {
    let changes = 0
    const off = store.subscribe(() => { changes += 1 })
    store.scheduleOverviewRefresh(25)
    store.scheduleOverviewRefresh(25)
    store.scheduleOverviewRefresh(25)
    assert.equal(router.calls.length, 0, '防抖期内未发请求')
    await wait(55)
    assert.equal(router.calls.length, 1, '连续多次调度合并成一次请求')
    assert.equal(store.getSnapshot().overview.marker, 'scheduled')
    store.scheduleOverviewRefresh(20)
    store.cancelPending()
    await wait(45)
    assert.equal(router.calls.length, 1, 'cancelPending 取消尚未触发的定时器')

    mode = 'gate'
    const pending = store.refreshOverview()
    await tick()
    const beforeCancel = store.getSnapshot()
    store.cancelPending()
    gates[0]({ ok: true, marker: 'late' })
    await pending
    assert.equal(store.getSnapshot().overview.marker, beforeCancel.overview.marker, '取消后才到的响应不得发布')
    assert.equal(store.getSnapshot().overviewLoading, beforeCancel.overviewLoading)
    const afterCancel = changes
    off()
    store.dispose()
    assert.equal(changes, afterCancel)
  })
})

test('store:afterMutation 只推进指定域 revision 并重取 overview；invalidate 不触发请求', async () => {
  await withStore({ overview: { ok: true, marker: 'fresh' } }, async (store, router) => {
    const before = store.getSnapshot().revisions
    assert.equal(before.rules, 0)
    store.invalidate('rules', 'unknown-domain')
    assert.equal(router.calls.length, 0, 'invalidate 只推进 revision')
    assert.equal(store.getSnapshot().revisions.rules, 1)
    assert.equal(Object.hasOwn(store.getSnapshot().revisions, 'unknown-domain'), false)
    assert.equal(store.getSnapshot().revisions.overview, 0, 'overview 域不通过 invalidate 自增')
    await store.afterMutation('rules', 'soul')
    const revisions = store.getSnapshot().revisions
    assert.equal(revisions.rules, 2)
    assert.equal(revisions.soul, 1)
    assert.equal(revisions.memories, 0)
    assert.equal(router.calls.filter((c) => c.action === 'overview').length, 1)
    assert.equal(store.getSnapshot().overview.marker, 'fresh')
  })
})
