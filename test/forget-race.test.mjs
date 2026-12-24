import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply } from '../lib/index.js'
import {
  createFakeCtx,
  fakeLlm,
  fakeSession,
  fakeToolsService,
  turnEvents,
  waitFor,
  testConfig,
} from './helpers.mjs'

/**
 * A9 回归(现行纪要管线):hard forget 发生在纪要采集模型调用期间(LLM 已调用、尚未返回)时,
 * 这一批输入已经被读进内存;LLM 返回后绝不能再落成会话纪要或主题笔记。
 *
 * 旧式事件/未决已退役;现行采集在 LLM 返回后会在写锁内复查来源是否仍可写。
 * 正对照用同一份模型输出、但不遗忘,证明纪要确实会落盘而不是夹具失效。
 */

function gatedLlm(cannedText) {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const calls = []
  return {
    calls,
    release: () => release(),
    listProviders: () => [{ id: 'fake', name: 'Fake' }],
    stream: (options) => {
      calls.push(options)
      return (async function* () {
        await gate
        yield { type: 'text-delta', index: 0, text: cannedText }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}

const canned = JSON.stringify({
  note: '用户: RACE-RESURRECTED 只属于这轮会话纪要。',
  ruleHints: [],
  soulSignal: null,
  soulContent: null,
  soulSummary: null,
})

function bootWithLlm(llm) {
  const fake = createFakeCtx({})
  const services = {
    storageDomain: fake.fakeStorageDomain,
    llm,
    tools: fakeToolsService(fake.tools),
    timer: {},
  }
  fake.ctx.get = (name) => services[name]
  return { fake, config: testConfig({
    extractEnabled: true,
    extractMaxInputChars: 256,
    inlineBudgetMs: 5000,
    curation: { enabled: false },
    llm: { extract: 'fake/model' },
  }) }
}

const longTurn = 'RACE-RESURRECTED 的原始回合。'.repeat(24)

test('A9:hard forget 与纪要采集并发时,LLM 返回后不得落成纪要/笔记', async () => {
  const llm = gatedLlm(canned)
  const { fake, config } = bootWithLlm(llm)
  try {
    await apply(fake.ctx, config)
    assert.ok(await waitFor(() => fake.tools.has('memory_forget'), { timeoutMs: 3000 }), '插件 boot 完成')
    const session = fakeSession('s-race', { cwd: '/nonexistent-dir' })
    for (const e of turnEvents(1, 0, longTurn, '收到。')) fake.emit('session/event', session, e)

    assert.ok(await waitFor(() => (fake.tables.outbox?.size ?? 0) === 1, { timeoutMs: 3000 }), 'outbox 已登记')
    assert.ok(await waitFor(() => llm.calls.length > 0, { timeoutMs: 3000 }), '纪要采集已进入 LLM')

    const hot = [...fake.tables.hotbuffer.entries()][0]?.[1]
    assert.ok(hot !== undefined, 'L0 已落盘')
    const outboxBefore = [...fake.tables.outbox.entries()][0]?.[1]
    assert.equal(outboxBefore.status, 'extracting', 'LLM 调用期间 outbox 处于 extracting')

    const forget = fake.tools.get('memory_forget')
    const result = await forget.execute({ id: hot.id, hard: true }, { agent: { session } })
    assert.match(result.text, /已屏蔽/, 'hard forget 已返回')
    assert.equal(fake.tables.hotbuffer.get(hot.id).hidden, true, 'L0 已 hidden')
    assert.equal([...fake.tables.outbox.entries()][0]?.[1].status, 'skipped', 'outbox 已终止')

    llm.release()
    assert.ok(
      await waitFor(
        () => [...fake.tables.audit.entries()].some(([, entry]) => entry.kind === 'capture-forgotten'),
        { timeoutMs: 3000 },
      ),
      '放弃本批采集要留审计',
    )
    // 再给迟到答复的收尾一点时间:确认没有任何后续落盘。
    await new Promise((resolve) => setTimeout(resolve, 50))

    assert.equal(fake.tables.captures?.size ?? 0, 0, 'hard forget 后不得落成会话纪要')
    assert.equal(fake.tables.notes?.size ?? 0, 0, '也不得派生主题笔记')
    assert.equal(fake.tables.memories?.size ?? 0, 0, '不落旧式事件/未决记录')
  } finally {
    await fake.dispose()
  }
})

test('A9 正对照:同一份纪要在不遗忘时确实落成 capture(证明上一条不是夹具过时)', async () => {
  const llm = fakeLlm(canned)
  llm.listProviders = () => [{ id: 'fake', name: 'Fake' }]
  const { fake, config } = bootWithLlm(llm)
  try {
    await apply(fake.ctx, config)
    assert.ok(await waitFor(() => fake.tools.has('memory_forget'), { timeoutMs: 3000 }), '插件 boot 完成')
    const session = fakeSession('s-control', { cwd: '/nonexistent-dir' })
    for (const e of turnEvents(1, 0, longTurn, '收到。')) fake.emit('session/event', session, e)

    assert.ok(await waitFor(() => (fake.tables.captures?.size ?? 0) === 1, { timeoutMs: 5000 }), '正对照:纪要真的落盘')
    const capture = [...fake.tables.captures.entries()][0][1]
    assert.equal(capture.status, 'pending')
    assert.match(capture.content, /RACE-RESURRECTED/)
    assert.equal(fake.tables.outbox.size, 0, '采集完成后 outbox 引用已删除')
    assert.equal(fake.tables.notes.size, 0, '整理关闭时只落纪要')
    assert.equal(fake.tables.memories.size, 0, '新提炼层不写旧事件/未决记录')
  } finally {
    await fake.dispose()
  }
})
