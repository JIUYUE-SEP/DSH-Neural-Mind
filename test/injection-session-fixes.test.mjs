/**
 * Bug 5 / Bug 6 回归：
 *  - 压缩事件早于任何注入时也必须登记 shadow，recentMessages 不再把被压缩内容当“已说过”；
 *    宿主 shadowedSeqs 只含 surface 消息 seq（不含 turn/start、turn/end 边界）时也必须命中。
 *  - 检索不可用 / 语义未就绪提示只展示，不计会话字符额度、不登记 injectedMsgs；
 *    恢复后普通低证据主题笔记仍能注入；真正的 note/hot 注入仍计数并受会话预算约束；
 *    已注入状态下的压缩字符回冲 + id 解禁保持。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerInjection } from '../lib/inject.js'
import { TurnTracker } from '../lib/turns.js'
import {
  createTestSearch as createSearch,
  createFakeCtx,
  fakeSession,
  lexicalEmbedder,
  memoryTable,
  testConfig,
  turnEvents,
  withLexVectors,
} from './helpers.mjs'

const embedder = lexicalEmbedder()
const tick = () => new Promise((resolve) => setTimeout(resolve, 10))

function note(over = {}) {
  const now = new Date().toISOString()
  const content = over.content ?? ''
  return withLexVectors({
    id: over.id,
    kind: 'note',
    scope: 'workspace',
    scopeId: '/repo/a',
    workspaceId: '/repo/a',
    workspaceLabel: 'a',
    title: over.title ?? content,
    scopeNote: '测试范围',
    blocks: [{ id: 'b1', role: 'summary', text: content }],
    content,
    topic: over.topic ?? content,
    sourceCaptureIds: [],
    revision: 1,
    status: 'active',
    source: 'user',
    importance: 5,
    confidence: 0.9,
    eventTime: now,
    createdAt: now,
    updatedAt: now,
    evidence: [],
    sessionId: 's-source',
    hidden: false,
    vectorsRevision: 1,
    ...over,
  }, embedder)
}

function hot(over = {}) {
  const now = new Date().toISOString()
  const content = over.content ?? ''
  return withLexVectors({
    id: over.id,
    sessionId: over.sessionId ?? 's-other',
    workspaceId: '/repo/a',
    workspaceLabel: 'a',
    turn: 1,
    startSeq: 1,
    endSeq: 2,
    content,
    digested: false,
    createdAt: over.createdAt ?? now,
    ...over,
  }, embedder)
}

function buildEnv({ config = {}, notes = [], hotEntries = [] } = {}) {
  const cfg = testConfig({ injectMaxChars: 1600, ...config })
  const rankCfg = { ...cfg.decay, ...cfg.scoring }
  const turns = new TurnTracker()
  const realSearch = createSearch({
    cfg,
    rankCfg,
    embedder,
    logger: { info: () => {} },
    turns,
  })
  for (const item of notes) realSearch.upsertMemory(item)
  for (const item of hotEntries) realSearch.upsertHot(item)

  const control = { failSearch: false, semanticNotReady: false }
  const search = {
    ...realSearch,
    search: async (opts) => (control.failSearch ? null : realSearch.search(opts)),
    semanticStatus: async () => {
      if (control.semanticNotReady) {
        return { ready: false, kind: 'rerank', code: 'rerank-missing', reason: '测试:本地重排模型尚未就绪' }
      }
      return realSearch.semanticStatus()
    },
  }
  const snapshots = new Map()
  const sessionQuery = {
    readSession: async (sessionId) => snapshots.get(sessionId) ?? { events: [] },
  }
  const fake = createFakeCtx({ services: { sessionQuery } })
  const log = []
  const dispose = registerInjection({
    ctx: fake.ctx,
    cfg,
    rankCfg,
    search,
    store: { notes: memoryTable(), hotbuffer: memoryTable() },
    workspace: { resolve: async (cwd) => ({ id: cwd ?? '/repo/a', label: 'a' }) },
    audit: { write: async () => {} },
    logger: { info: () => {} },
    soul: undefined,
    profile: undefined,
    identity: undefined,
    injectionLog: { record: (entry) => log.push(entry) },
  })

  const run = (sessionId, query) => {
    const session = fakeSession(sessionId, { cwd: '/repo/a' })
    const messages = [{
      id: 'u1',
      role: 'user',
      content: [{ type: 'text', text: query }],
      source: { kind: 'user' },
    }]
    return fake.runPreStep({ agent: { session }, messages, turn: 1, step: 1 })
  }

  return {
    cfg,
    rankCfg,
    fake,
    turns,
    search,
    realSearch,
    snapshots,
    control,
    log,
    run,
    dispose,
  }
}

function feedTurn(turns, session, turn, seqStart, userText, assistantText) {
  for (const event of turnEvents(turn, seqStart, userText, assistantText)) turns.onEvent(session, event)
}

function textsOf(messages) {
  return messages.map((message) => message.content?.map((block) => block.text).join('') ?? '')
}

test('AC5: 会话从未注入过时收到 compaction/* 也登记 shadow；真实 surface seq 过滤 recentMessages', async () => {
  const env = buildEnv()
  try {
    const session = fakeSession('s-early', { cwd: '/repo/a' })
    feedTurn(env.turns, session, 1, 0, '第一轮用户原话', '第一轮助手回答')
    feedTurn(env.turns, session, 2, 10, '第二轮用户原话', '第二轮助手回答')
    assert.deepEqual(
      env.search.recentMessages('s-early').map((message) => message.text),
      ['第一轮用户原话', '第一轮助手回答', '第二轮用户原话', '第二轮助手回答'],
      '压缩前近期消息完整可见',
    )

    // 宿主 compaction/summary 形状：shadowedSeqs 是当前 surface 节点的 seq（这里 1/2 是
    // user/message 与 assistant/message），turn/start(0) 与 turn/end(3) 是 log-only 不在其中。
    env.fake.emit('session/event', session, {
      type: 'compaction/summary',
      seq: 20,
      time: Date.now(),
      data: {
        shadowedSeqs: [1, 2],
        shadowedRange: { start: 1, end: 2 },
        summary: [],
        shadowedTokenCount: 10,
        provider: 'p',
        model: 'm',
      },
    })
    await tick()
    assert.deepEqual(
      env.search.recentMessages('s-early').map((message) => message.text),
      ['第二轮用户原话', '第二轮助手回答'],
      '没有注入状态也登记 shadow；被压缩回合不能再当“已经说过”，未压缩回合保持',
    )
  } finally {
    env.dispose?.()
  }
})

test('AC5: compaction/* 兼容 data.shadowedSeqs 与 summary.shadowedSeqs 事件形状', async () => {
  const env = buildEnv()
  try {
    const session = fakeSession('s-shape', { cwd: '/repo/a' })
    feedTurn(env.turns, session, 1, 0, '待压缩的用户话', '待压缩的助手话')

    env.fake.emit('session/event', session, {
      type: 'compaction/summary',
      seq: 30,
      time: Date.now(),
      data: { summary: { shadowedSeqs: [1, 2] } },
    })
    await tick()
    assert.deepEqual(env.search.recentMessages('s-shape'), [], 'summary.shadowedSeqs 形状也生效')
  } finally {
    env.dispose?.()
  }
})

test('AC5: 普通无区间消息不被 shadow 误伤；带单 seq 的消息按 seq 过滤', async () => {
  const cfg = testConfig()
  const rankCfg = { ...cfg.decay, ...cfg.scoring }
  const search = createSearch({
    cfg,
    rankCfg,
    embedder,
    logger: { info: () => {} },
    turns: {
      recentMessages: (sessionId) => (sessionId === 's-plain'
        ? [
            { role: 'user', text: '没有区间字段的普通消息' },
            { role: 'assistant', text: '被 shadow 的单 seq 消息', seq: 7 },
            { role: 'user', text: '未被 shadow 的单 seq 消息', seq: 8 },
          ]
        : []),
    },
  })
  search.markShadowed('s-plain', [7])
  assert.deepEqual(
    search.recentMessages('s-plain').map((message) => message.text),
    ['没有区间字段的普通消息', '未被 shadow 的单 seq 消息'],
  )
})

test('AC5: 已有注入状态时 compaction 仍做字符回冲与 id 解禁', async () => {
  const env = buildEnv({
    config: { sessionInjectMaxChars: 230 },
    notes: [note({ id: 'n_rollback', content: 'pnpm 依赖约定' })],
  })
  try {
    const sessionId = 's-rollback'
    const first = await env.run(sessionId, 'pnpm 依赖约定')
    assert.equal(first.messages.length, 2, '首次应注入主题笔记')
    const injected = first.messages.at(-1)
    assert.match(injected.content[0].text, /pnpm 依赖约定/)
    assert.equal(injected.source?.kind, 'plugin:neural-mind', '注入消息带插件来源')

    const repeat = await env.run(sessionId, 'pnpm 依赖约定')
    assert.equal(repeat.messages.length, 1, '同一会话未压缩时已注入笔记不重复注入')

    const injectedSeq = 21
    env.snapshots.set(sessionId, {
      events: [{
        type: 'user/message',
        seq: injectedSeq,
        time: Date.now(),
        data: {
          id: injected.id,
          role: 'user',
          content: injected.content,
          source: injected.source,
        },
      }],
    })
    env.fake.emit('session/event', fakeSession(sessionId, { cwd: '/repo/a' }), {
      type: 'compaction/summary',
      seq: 40,
      time: Date.now(),
      data: {
        shadowedSeqs: [injectedSeq],
        shadowedRange: { start: injectedSeq, end: injectedSeq },
        summary: [],
        shadowedTokenCount: 10,
        provider: 'p',
        model: 'm',
      },
    })
    await tick()

    // 小会话额度下能再次注入，同时证明字符已回冲（仅解禁 id 会被 session-budget 拒绝）且 id 已解禁。
    const again = await env.run(sessionId, 'pnpm 依赖约定')
    assert.equal(again.messages.length, 2, '压缩后已注入笔记应可再次注入（id 解禁 + 字符回冲）')
    assert.match(again.messages[1].content[0].text, /pnpm 依赖约定/)

    const after = await env.run(sessionId, 'pnpm 依赖约定')
    assert.equal(after.messages.length, 1, '再次注入后重新登记 id，不重复注入')
  } finally {
    env.dispose?.()
  }
})

test('AC6: 检索不可用提示每轮展示但不吃会话额度，恢复后低证据主题笔记仍注入', async () => {
  const env = buildEnv({
    config: { sessionInjectMaxChars: 230 },
    notes: [note({ id: 'n_recover', content: 'pnpm 依赖约定' })],
  })
  try {
    const baseline = await env.run('s-baseline', 'pnpm 依赖约定')
    assert.equal(baseline.messages.length, 2, '230 字符会话额度足够单条短线笔记')
    assert.match(baseline.messages[1].content[0].text, /pnpm 依赖约定/)

    env.control.failSearch = true
    const sessionId = 's-recover'
    for (let round = 1; round <= 6; round += 1) {
      const decision = await env.run(sessionId, 'pnpm 依赖约定')
      assert.equal(decision.messages.length, 2, `故障第 ${round} 轮仍应展示提示`)
      assert.match(decision.messages[1].content[0].text, /记忆检索暂时不可用/)
    }
    assert.equal(
      env.log.filter((entry) => entry.sessionId === sessionId && entry.reason === 'search-unavailable').length,
      6,
      '每轮故障都记 skip/search-unavailable',
    )

    env.control.failSearch = false
    const recovered = await env.run(sessionId, 'pnpm 依赖约定')
    assert.equal(recovered.messages.length, 2, '恢复后普通低证据主题笔记仍按正常预算注入')
    const text = recovered.messages[1].content[0].text
    assert.ok(text.includes('n_recover'))
    assert.match(text, /pnpm 依赖约定/)
    assert.doesNotMatch(text, /记忆检索暂时不可用/)

    const injected = env.log.filter((entry) => entry.sessionId === sessionId && entry.mode === 'inject')
    assert.equal(injected.length, 1)
    assert.deepEqual(injected[0].hitIds, ['n_recover'])
  } finally {
    env.dispose?.()
  }
})

test('AC6: 语义未就绪提示仅首次展示且不占会话额度，就绪后普通笔记可注入', async () => {
  const env = buildEnv({
    config: { sessionInjectMaxChars: 230 },
    notes: [note({ id: 'n_semantic', content: 'docker 部署端口' })],
  })
  try {
    const baseline = await env.run('s-semantic-baseline', 'docker 部署端口')
    assert.equal(baseline.messages.length, 2, '基线：额度足够注入该主题笔记')

    env.control.semanticNotReady = true
    const sessionId = 's-semantic'
    const first = await env.run(sessionId, 'docker 部署端口')
    assert.equal(first.messages.length, 2, '首次未就绪给一次提示')
    assert.match(first.messages[1].content[0].text, /本地重排模型/)
    const second = await env.run(sessionId, 'docker 部署端口')
    assert.equal(second.messages.length, 1, '未就绪提示仅首次出现，后续不重复')

    env.control.semanticNotReady = false
    const ready = await env.run(sessionId, 'docker 部署端口')
    assert.equal(ready.messages.length, 2, '就绪后不应被先前的未就绪提示挤掉额度')
    assert.match(ready.messages[1].content[0].text, /docker 部署端口/)
  } finally {
    env.dispose?.()
  }
})

test('AC6 对照:真正注入的 note 与 hot 仍计入会话额度并受预算限制', async () => {
  const env = buildEnv({ config: { sessionInjectMaxChars: 230 } })
  try {
    env.realSearch.upsertMemory(note({ id: 'n_budget_a', content: 'pnpm lockfile dependency' }))
    const noteSession = 's-note-budget'
    const first = await env.run(noteSession, 'pnpm lockfile dependency')
    assert.equal(first.messages.length, 2, 'note 首条正常注入')
    assert.match(first.messages[1].content[0].text, /pnpm lockfile dependency/)
    const injectRows = env.log.filter((entry) => entry.sessionId === noteSession && entry.mode === 'inject')
    assert.equal(injectRows.length, 1)
    assert.ok(injectRows[0].chars > 0, '真实注入记录了字符数')
    assert.deepEqual(injectRows[0].hitIds, ['n_budget_a'], '只注入匹配的笔记')

    // 首条注入后才加入第二条笔记：它在同一会话里尚未注入、也不会被已注入 id 排除。
    env.realSearch.upsertMemory(note({ id: 'n_budget_b', content: 'docker image build' }))
    const blockedNote = await env.run(noteSession, 'docker image build')
    assert.equal(blockedNote.messages.length, 1, '会话额度已被首条笔记占用，第二条低证据笔记不得注入')
    assert.equal(
      env.log.at(-1)?.reason,
      'no-hits',
      '第二条笔记被预算丢下后本轮无可注入集合',
    )
  } finally {
    env.dispose?.()
  }

  const hotEnv = buildEnv({
    config: { sessionInjectMaxChars: 230 },
    hotEntries: [hot({ id: 'hb_budget', content: 'redis cluster failover', sessionId: 's-other' })],
  })
  try {
    const hotSession = 's-hot-budget'
    const firstHot = await hotEnv.run(hotSession, 'redis cluster failover')
    assert.equal(firstHot.messages.length, 2, 'hot 首条正常注入')
    assert.match(firstHot.messages[1].content[0].text, /redis cluster failover/)
    const hotInject = hotEnv.log.filter((entry) => entry.sessionId === hotSession && entry.mode === 'inject')
    assert.equal(hotInject.length, 1)
    assert.deepEqual(hotInject[0].hitIds, ['hb_budget'])

    hotEnv.realSearch.upsertMemory(note({ id: 'n_after_hot', content: 'docker image build' }))
    const blockedByHot = await hotEnv.run(hotSession, 'docker image build')
    assert.equal(blockedByHot.messages.length, 1, 'hot 注入同样计入会话额度，后续低证据笔记被预算挡住')
  } finally {
    hotEnv.dispose?.()
  }
})
