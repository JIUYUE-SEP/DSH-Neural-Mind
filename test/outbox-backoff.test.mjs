/**
 * outbox 退避档位契约:默认 `outboxMaxRetries=5` 是「总共最多尝试 5 次」——
 * 前 4 次失败各排一档退避(1m / 5m / 15m / 1h),第 5 次失败进死信。
 * 旧表多了一档 3h:默认上限下永远走不到,注释却写成 5 档(表与默认口径不一致)。
 *
 * 直接测 createOutbox(不需要启动插件 / 不碰真实数据)。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createOutbox, RETRY_BACKOFF_MS } from '../lib/outbox.js'
import { memoryTable, testConfig } from './helpers.mjs'

function makeOutbox(config = {}) {
  const store = { outbox: memoryTable() }
  const auditRows = []
  const cfg = testConfig(config)
  const outbox = createOutbox({
    store,
    cfg,
    audit: { write: async (kind, detail) => { auditRows.push({ kind, detail }) } },
    logger: { info: () => {} },
  })
  return { store, cfg, outbox, auditRows }
}

async function seedPending(outbox, store) {
  await outbox.register({ sessionId: 's-backoff', turn: 1, startSeq: 1, endSeq: 2 }, { id: 'ws' })
  const id = [...store.outbox.keys()][0]
  return id
}

test('退避表与默认 outboxMaxRetries 对齐:4 档(1m/5m/15m/1h),不留默认永远走不到的档', () => {
  assert.deepEqual(RETRY_BACKOFF_MS, [60_000, 300_000, 900_000, 3_600_000])
  assert.equal(testConfig({}).outboxMaxRetries, 5, '默认口径:总共最多尝试 5 次(4 次重试退避)')
  assert.equal(
    RETRY_BACKOFF_MS.length,
    testConfig({}).outboxMaxRetries - 1,
    '默认上限下每一档退避都必须对应一次真实可发生的失败',
  )
})

test('markFailure:默认上限下依次按 1m/5m/15m/1h 退避,第 5 次失败进死信', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  try {
    const { store, cfg, outbox, auditRows } = makeOutbox()
    const id = await seedPending(outbox, store)
    const delays = []
    for (let attempt = 1; attempt <= cfg.outboxMaxRetries; attempt += 1) {
      await outbox.markFailure([id], new Error(`fail ${attempt}`))
      const row = store.outbox.get(id)
      assert.equal(row.retries, attempt, `第 ${attempt} 次失败记 retries=${attempt}`)
      if (attempt < cfg.outboxMaxRetries) {
        assert.equal(row.status, 'pending', `第 ${attempt} 次失败后仍待重试`)
        const delay = Date.parse(row.nextRetryAt) - Date.now()
        delays.push(delay)
        assert.equal(delay, RETRY_BACKOFF_MS[attempt - 1], `第 ${attempt} 次退避取表第 ${attempt} 档`)
      } else {
        assert.equal(row.status, 'dead', '第 5 次失败进死信')
      }
    }
    assert.deepEqual(delays, [60_000, 300_000, 900_000, 3_600_000], '默认上限下走到的全部退避档')
    assert.equal(delays.length, RETRY_BACKOFF_MS.length, '退避表没有默认不可达的档')
    assert.equal(auditRows.filter((row) => row.kind === 'outbox-dead-letter').length, 1, '进死信留审计')
  } finally {
    t.mock.timers.reset()
  }
})

test('outboxMaxRetries 调高时超出档位按最后一档(1h)封顶,不会出现无定义/NaN 时间', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  try {
    const { store, cfg, outbox } = makeOutbox({ outboxMaxRetries: 6 })
    const id = await seedPending(outbox, store)
    const delays = []
    for (let attempt = 1; attempt <= cfg.outboxMaxRetries; attempt += 1) {
      await outbox.markFailure([id], new Error(`fail ${attempt}`))
      const row = store.outbox.get(id)
      if (attempt < cfg.outboxMaxRetries) {
        const delay = Date.parse(row.nextRetryAt) - Date.now()
        assert.ok(Number.isFinite(delay), `第 ${attempt} 次退避时间可解析`)
        delays.push(delay)
      } else {
        assert.equal(row.status, 'dead', '第 6 次失败进死信')
      }
    }
    assert.deepEqual(delays, [60_000, 300_000, 900_000, 3_600_000, 3_600_000], '超出表长的重试次数用最后一档封顶')
  } finally {
    t.mock.timers.reset()
  }
})
