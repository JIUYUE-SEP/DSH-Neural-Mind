/**
 * L0 热缓冲隐私初筛回归(旧提炼/未决治理用例已随旧记忆通道退役)。
 *
 * 保留的现行行为:显式配置 sensitiveKeywords 时,初筛输入包含 thinking 块,
 * 思考块里的敏感词同样给 L0 行标 sensitive;默认词表为空时技术文本不被误标(R4)。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply } from '../lib/index.js'
import { createFakeCtx, fakeSession, lexicalReranker, testConfig, turnEvents, waitFor } from './helpers.mjs'
import { DEFAULT_SENSITIVE_KEYWORDS } from '../lib/text.js'

async function boot(patch = {}) {
  const fake = createFakeCtx({})
  fake.ctx.get = (name) => {
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'neuralMindTestReranker') return lexicalReranker()
    return undefined
  }
  await apply(fake.ctx, testConfig({ extractEnabled: false, ...patch }))
  return fake
}

test('L0 初筛覆盖 thinking:思考块里的敏感内容也标 sensitive(显式开词表)', async () => {
  const session = fakeSession('s-think', { cwd: '/nonexistent-dir' })
  const fake = await boot({ sensitiveKeywords: DEFAULT_SENSITIVE_KEYWORDS })
  try {
    const events = [
      { type: 'turn/start', seq: 0, time: Date.now(), data: { turn: 1 } },
      {
        type: 'user/message', seq: 1, time: Date.now(),
        data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '帮我看下这个函数' }], source: { kind: 'user' } },
      },
      {
        type: 'assistant/message', seq: 2, time: Date.now(),
        data: {
          turn: 1,
          step: 1,
          message: {
            id: 'a1',
            role: 'assistant',
            content: [
              { type: 'reasoning', text: '用户最近情绪很低落，还提到失眠，先别追问细节。' },
              { type: 'text', text: '这个函数的问题在返回值。' },
            ],
            source: { kind: 'model', provider: 'p', model: 'm' },
          },
          stream: [],
        },
      },
      { type: 'turn/end', seq: 3, time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } },
    ]
    for (const e of events) fake.emit('session/event', session, e)
    assert.ok(await waitFor(() => (fake.tables.hotbuffer?.size ?? 0) > 0), '热缓冲落盘')
    const entry = [...fake.tables.hotbuffer.entries()][0][1]
    assert.ok(!/失眠|情绪/.test(entry.content), '可见正文不含敏感词,敏感信号只在思考块')
    assert.ok(/失眠/.test(entry.thinking ?? ''), '思考块确实落盘了')
    assert.equal(entry.sensitive, true, 'thinking 命中敏感词也要标记')
  } finally {
    await fake.dispose()
  }
})

test('R4:默认配置下技术文本不被标 sensitive(emo/NDA/诊断误伤回归)', async () => {
  const session = fakeSession('s-r4', { cwd: '/nonexistent-dir' })
  const fake = await boot()
  try {
    const events = turnEvents(
      1, 0,
      '看下 memory 插件里的 standard 诊断卡实现',
      '这段是 descendant 里提到的 NDA 段落,和 memory 模块无关。',
    )
    for (const e of events) fake.emit('session/event', session, e)
    assert.ok(await waitFor(() => (fake.tables.hotbuffer?.size ?? 0) > 0), '热缓冲落盘')
    const entry = [...fake.tables.hotbuffer.entries()][0][1]
    assert.match(entry.content, /memory/, '正文确实含旧词表里的技术词(memory/emo)')
    assert.match(entry.content, /standard/, '正文确实含旧词表里的技术词(standard/NDA)')
    assert.equal(entry.sensitive, undefined, '默认不再自动标 sensitive(R4)')
  } finally {
    await fake.dispose()
  }
})
