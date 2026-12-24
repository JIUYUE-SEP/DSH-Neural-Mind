import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openStore } from '../lib/store.js'
import { DIGEST_DOMAIN_NAME, DOMAIN_NAME, BATCH_DOMAIN_NAME, USAGE_DOMAIN_NAME, NOTES_DOMAIN_NAME } from '../lib/schema.js'

const logger = { info: () => {} }

/** 与内存表同形的测试表(Map 支撑;entries/keys 返回快照迭代器)。 */
function tableFrom(map) {
  return {
    get: (key) => map.get(key),
    put: async (key, value) => { map.set(key, value) },
    delete: async (key) => map.delete(key),
    update: async (key, fn) => { const next = fn(map.get(key)); map.set(key, next); return next },
    entries: () => [...map.entries()][Symbol.iterator](),
    keys: () => [...map.keys()][Symbol.iterator](),
    get size() { return map.size },
  }
}

/** 测试域:按需建表;global 用可变对象模拟真实后端。 */
function makeDomain(tables = {}, globalValue = { version: 1 }) {
  const maps = new Map(Object.entries(tables))
  const domain = {
    globalValue,
    closed: 0,
    table(name) {
      if (!maps.has(name)) maps.set(name, new Map())
      return tableFrom(maps.get(name))
    },
    global: {
      get: () => domain.globalValue,
      set: async (value) => { domain.globalValue = value },
    },
    async close() { domain.closed += 1 },
  }
  return domain
}

test('存储:open 超时后晚成功的 domain 必须 close,不遗留句柄', async () => {
  let closed = 0
  const lateDomain = {
    close: async () => { closed += 1 },
    table: () => { throw new Error('不应被使用') },
    global: { get: () => ({}), set: async () => {} },
  }
  const storageDomain = {
    open: () => new Promise((resolve) => setTimeout(() => resolve(lateDomain), 60)),
  }
  const store = await openStore({ get: () => storageDomain }, logger, { timeoutMs: 10 })
  assert.equal(store.persisted, false, '超时降级为内存态')
  assert.equal(closed, 0, '超时当下还没有可 close 的域')
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(closed, 1, '晚到的 domain 必须被关闭')
  // 纯内存态也要有 digest 域(整理层读它,缺了会炸在别的层)
  assert.equal(store.digestPersisted, false)
  assert.equal(typeof store.digest.topics.put, 'function')
})

test('存储:主域成功、batch 超时 → 主存储与其余附加域照常,晚到域被关闭', async () => {
  let closed = 0
  let calls = 0
  const lateBatchDomain = { close: async () => { closed += 1 } }
  const usage = makeDomain()
  const digest = makeDomain()
  const memoryDomain = makeDomain()
  const storageDomain = {
    open: (spec) => {
      calls += 1
      if (calls === 1) return Promise.resolve(memoryDomain)
      if (calls === 2) return new Promise((resolve) => setTimeout(() => resolve(lateBatchDomain), 60))
      if (spec.name === USAGE_DOMAIN_NAME) return Promise.resolve(usage)
      if (spec.name === DIGEST_DOMAIN_NAME) return Promise.resolve(digest)
      throw new Error(`unexpected domain: ${spec.name}`)
    },
  }
  const store = await openStore({ get: () => storageDomain }, logger, { timeoutMs: 10 })
  assert.equal(store.persisted, true, '主域成功')
  assert.equal(store.batchesPersisted, false, 'batch 域超时降级为进程内')
  assert.equal(store.usagePersisted, true, 'usage 域独立打开,不受 batch 超时影响')
  assert.equal(store.digestPersisted, true, 'digest 域独立打开,不受 batch 超时影响')
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(closed, 1, '晚到的 batch domain 必须被关闭')
  await store.close()
  assert.equal(memoryDomain.closed, 1, '正常关闭时主域也要 close')
  assert.equal(usage.closed, 1, 'usage 独立域也要 close')
  assert.equal(digest.closed, 1, 'digest 独立域也要 close')
})

// ── §16.8.3:整理结果域独立打开,失败只让整理层退化 ──────────────────────────

test('存储:打开 digest 域(独立域、两张表),与主域表不共用', async () => {
  const main = makeDomain({ memories: new Map([['m_1', { id: 'm_1' }]]) })
  const digest = makeDomain()
  const opens = []
  const storageDomain = {
    open: async (spec) => {
      opens.push(spec.name)
      if (spec.name === DOMAIN_NAME) return main
      if (spec.name === DIGEST_DOMAIN_NAME) return digest
      return makeDomain()
    },
  }
  const store = await openStore({ get: () => storageDomain }, logger, { timeoutMs: 50 })
  try {
    assert.deepEqual(opens, [DOMAIN_NAME, BATCH_DOMAIN_NAME, USAGE_DOMAIN_NAME, DIGEST_DOMAIN_NAME, NOTES_DOMAIN_NAME],
      '五个域各打开一次;顺序固定(主域不依赖附加域,但记录顺序便于诊断)')
    assert.equal(store.digestPersisted, true, 'digest 域已持久化')
    assert.notEqual(store.digest.topics, store.memories, 'topics 是独立表,不是主域 memories')
    assert.notEqual(store.digest.runs, store.memories)
    await store.digest.topics.put('t_1', { id: 't_1', name: '改记忆整理' })
    assert.equal(digest.table('topics').get('t_1').name, '改记忆整理', '写入真的落到 digest 域')
    assert.equal(store.memories.size, 1, '整理结果不进主域(丢了可重算,不能混进记忆表)')
    assert.equal(store.global, main.global, 'global 仍来自主域')
  } finally {
    await store.close()
  }
})

test('存储:digest 域打不开 → digest 退化进程内,事件读写与主域照常(§16.8.3)', async () => {
  const main = makeDomain()
  const storageDomain = {
    open: async (spec) => {
      if (spec.name === DIGEST_DOMAIN_NAME) throw new Error('digest unavailable')
      if (spec.name === DOMAIN_NAME) return main
      return makeDomain()
    },
  }
  const store = await openStore({ get: () => storageDomain }, logger, { timeoutMs: 50 })
  try {
    assert.equal(store.persisted, true, '主存储不受影响')
    assert.equal(store.digestPersisted, false, 'digest 域失败 → 整理层退化为进程内')
    // 表仍可用(退化不是缺失):整理层不用到处判空,只是重启丢概览/水位。
    await store.digest.runs.put('r_1', { id: 'r_1' })
    assert.equal(store.digest.runs.get('r_1').id, 'r_1')
    await store.memories.put('m_1', { id: 'm_1' })
    assert.equal(main.table('memories').get('m_1').id, 'm_1', '事件照常落主域')
  } finally {
    await store.close()
  }
})

test('存储:digest 打开超时 → 降级进程内且晚到域被关闭(不阻塞启动)', async () => {
  let closedLate = 0
  const late = { close: async () => { closedLate += 1 }, table: () => { throw new Error('不应被使用') } }
  const storageDomain = {
    open: async (spec) => {
      if (spec.name === DIGEST_DOMAIN_NAME) return new Promise((resolve) => setTimeout(() => resolve(late), 60))
      return makeDomain()
    },
  }
  const store = await openStore({ get: () => storageDomain }, logger, { timeoutMs: 10 })
  try {
    assert.equal(store.persisted, true)
    assert.equal(store.digestPersisted, false, '超时按失败处理:整理层退化为不落盘')
  } finally {
    await store.close()
  }
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(closedLate, 1, '超时后才到达的 digest 域必须被关闭')
})

// ── §16.14.1:旧域迁移退场 ────────────────────────────────────────────────────

test('存储:不再探测/打开旧域名 memory(清库上线,读侧没有旧域分支)', async () => {
  const opens = []
  const storageDomain = {
    open: async (spec) => {
      opens.push(spec.name)
      if (spec.name === 'memory') throw new Error('不应该打开旧域')
      return makeDomain()
    },
  }
  const store = await openStore({ get: () => storageDomain }, logger, { timeoutMs: 50 })
  try {
    assert.equal(store.persisted, true)
    assert.equal(opens.includes('memory'), false, '旧域不再被打开(打开即说明迁移读侧长回来了)')
    assert.equal(Object.hasOwn(store, 'migrationFailure'), false, '迁移失败标记随迁移一起退场')
    // 迁移标记字段也不再写入:global 保持宿主给的初始值。
    assert.equal(store.global.get().migratedDomains, undefined)
  } finally {
    await store.close()
  }
})

test('存储:storageDomain 缺席 → 纯内存态,四组表都在(含 digest)', () => {
  // openStore 对没有 storageDomain 的宿主直接返回内存 store;这条锁住"缺服务不崩、
  // 且整理层与使用观测的读表路径不用判空"。
  return openStore({ get: () => undefined }, logger).then(async (store) => {
    assert.equal(store.persisted, false)
    for (const table of [store.memories, store.hotbuffer, store.outbox, store.audit, store.soulHistory, store.soulSignals]) {
      assert.equal(typeof table.put, 'function')
    }
    await store.digest.topics.put('t_1', { id: 't_1' })
    assert.equal(store.digest.topics.get('t_1').id, 't_1')
    await store.batches.put('bt_1', { id: 'bt_1' })
    assert.equal(store.batches.get('bt_1').id, 'bt_1')
    assert.equal(store.batchesPersisted, false)
  })
})

test('存储:notes 独立域打不开 → 仅笔记/纪要退化为进程内表,主域已落盘但 notesPersisted 必须为 false', async () => {
  const main = makeDomain()
  const storageDomain = {
    open: async (spec) => {
      if (spec.name === NOTES_DOMAIN_NAME) throw new Error('notes domain unavailable')
      if (spec.name === DOMAIN_NAME) return main
      return makeDomain()
    },
  }
  const store = await openStore({ get: () => storageDomain }, logger, { timeoutMs: 50 })
  try {
    assert.equal(store.persisted, true, '主域照常持久化')
    assert.equal(store.notesPersisted, false, '笔记域失败必须显式暴露,供 API/健康告警')
    await store.notes.put('n_volatile', { id: 'n_volatile' })
    assert.equal(store.notes.get('n_volatile').id, 'n_volatile', '内存表仍可用')
    await store.memories.put('m_main', { id: 'm_main' })
    assert.equal(main.table('memories').get('m_main').id, 'm_main', '主域写入不受笔记域失败影响')
  } finally {
    await store.close()
  }
})
