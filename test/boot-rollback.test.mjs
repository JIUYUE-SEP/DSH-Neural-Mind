import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply, Config } from '../lib/index.js'
import { createFakeCtx } from './helpers.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 统计 ctx.on 的净挂载数（挂一个 +1、注销 -1）；漏注销会留下正数。 */
function trackListeners(fake) {
  const counts = new Map()
  const original = fake.ctx.on
  fake.ctx.on = (event, listener) => {
    counts.set(event, (counts.get(event) ?? 0) + 1)
    const dispose = original(event, listener)
    return () => {
      counts.set(event, (counts.get(event) ?? 1) - 1)
      return dispose()
    }
  }
  return counts
}

/** 计数版 storageDomain：统计 open / close 次数。 */
function countingStorage(fake) {
  const stats = { opens: 0, closes: 0 }
  const storage = {
    open: async (spec) => {
      stats.opens += 1
      const domain = await fake.fakeStorageDomain.open(spec)
      return {
        ...domain,
        close: async () => {
          stats.closes += 1
          await domain.close?.()
        },
      }
    },
  }
  return { stats, storage }
}

test('boot:注册期抛错要回滚已挂监听并关掉已打开的存储域,修好后热重建不叠加', async () => {
  // 回归：旧实现把四个 register* 写在数组字面量里，任一抛错时前面的监听已经挂上、
  // 由它返回的注销器却跟着没构造完的数组一起丢了；同时 boot 抛错没有 cleanup 可交，
  // 已打开的存储域无人关闭（实测 pre-step 监听变 2、open=4/close=1）。
  const fake = createFakeCtx({})
  const counts = trackListeners(fake)
  const { stats, storage } = countingStorage(fake)
  let toolsMode = 'throw'
  const tools = {
    register: () => {
      if (toolsMode === 'throw') throw new Error('tools.register boom(模拟注册期抛错)')
      return () => {}
    },
  }
  const webServer = { register: () => () => {} }
  fake.ctx.get = (name) => {
    if (name === 'storageDomain') return storage
    if (name === 'tools') return tools
    if (name === 'webServer') return webServer
    return undefined
  }
  const config = Config['~standard'].validate({ extractEnabled: false }).value

  await apply(fake.ctx, config)
  await sleep(30)
  assert.equal(counts.get('agent/pre-step') ?? 0, 0, '失败的一代必须把 pre-step 监听回滚干净')
  // session/event 是 apply 级监听（turn 累积与 pendingPkgs 队列），设计上跨热重建存活，
  // 不属于「这一代 boot」的注册产物，因此不能也不该被回滚。
  assert.equal(counts.get('session/event') ?? 0, 1, 'apply 级 session/event 监听不随失败的 boot 回滚')
  assert.ok(stats.closes >= 1, '失败的一代必须关掉已打开的存储域（否则下次 open 撞 already-open → 静默降级纯内存）')

  // 修好 tools 服务，用 volatile 事件触发一次热重建（等价于用户在设置页改一项）
  toolsMode = 'ok'
  fake.emit('loader/volatile-update', [['injectMaxChars']])
  await sleep(400)
  assert.equal(counts.get('agent/pre-step') ?? 0, 1, '重建后只应有一份 pre-step 监听（>1 = 泄漏）')

  await fake.dispose()
  await sleep(20)
  assert.equal(counts.get('agent/pre-step') ?? 0, 0, '卸载后监听必须归零')
})
