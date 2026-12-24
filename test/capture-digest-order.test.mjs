/**
 * 热缓冲 L0 与纪要采集的消化时机回归(只跑隔离临时库):
 * 旧事件/未决提炼管线已整体退役;现行 notes 管线只在纪要成功落盘后才标 digested。
 * 普通模型失败时 L0 必须留在未消化/可召回状态,outbox 保留待重试;不得提前移出检索池。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fakeSession, turnEvents, waitFor } from './helpers.mjs'
import { bootPlugin } from './pipeline-helpers.mjs'

const LONG_USER = '用户希望我回答时先给结论，再给理由，不要绕弯子。'.repeat(14)
const auditRowsOf = (tables, kind) => [...(tables.audit?.entries?.() ?? [])]
  .map(([, row]) => row)
  .filter((row) => row.kind === kind)

test('纪要采集普通模型失败:不提前标 L0 已消化/已注入,原始 L0 留在检索池且 outbox 待重试', async () => {
  let calls = 0
  const llm = {
    listProviders: () => [{ id: 'fake' }],
    stream: () => {
      calls += 1
      return (async function* () {
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'SERVER_ERROR', message: '临时网关失败' } } }
      })()
    },
  }
  const fake = bootPlugin({
    services: {
      llm,
      timer: {},
      agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) },
    },
    config: {
      extractEnabled: true,
      extractMaxInputChars: 256,
      curation: { enabled: false },
      llm: { extract: 'fake/model', overview: 'fake/model' },
    },
  })
  const session = fakeSession(`s-digest-order-${Math.random().toString(36).slice(2, 8)}`, { cwd: '/nonexistent-dir' })
  try {
    for (const event of turnEvents(1, 0, LONG_USER, '好的。')) fake.emit('session/event', session, event)
    assert.ok(await waitFor(() => auditRowsOf(fake.tables, 'capture-failed').length >= 1, { timeoutMs: 5000 }), '普通模型失败进入 capture-failed')
    assert.equal(calls >= 1, true, '确实调用了纪要模型并失败')
    const hot = [...fake.tables.hotbuffer.entries()].map(([, entry]) => entry)
    assert.equal(hot.length, 1, '原始 L0 仍在')
    assert.equal(hot[0].digested, false, '模型失败后 L0 不得提前标已消化/移出检索池')
    assert.notEqual(hot[0].deadLettered, true, '普通失败留给退避重试,不标死信')
    const rows = [...fake.tables.outbox.entries()].map(([, row]) => row)
    assert.equal(rows.length, 1, 'outbox 留待重试')
    assert.equal(rows[0].status, 'pending')
    assert.ok(rows[0].retries >= 1)
    assert.equal(fake.tables.captures.size, 0, '失败不产生纪要')
  } finally {
    await fake.dispose()
  }
})
