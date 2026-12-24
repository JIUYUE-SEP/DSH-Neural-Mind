/**
 * 自动注入的近期上下文重复保护（恢复生产接线）：
 *  - alreadyInVisibleContext 的保守字面匹配：规范化、最短 8 字、提问不算已说、候选多出信息不拦。
 *  - registerInjection 在 absorb 中过滤匹配的旧主题笔记；新会话/未说过的照常注入；提问不误拦。
 *  - 部分折叠仍保留未压缩的助手回复时继续拦；真正含候选的回复被折叠后解除拦截。
 *  - 原始热缓冲 L0 不在本保护范围。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerInjection } from '../lib/inject.js'
import { alreadyInVisibleContext } from '../lib/inject-render.js'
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
const CONTENT = 'deploy staging runs blue theme checks before packaging'
const QUERY = 'blue theme checks before packaging'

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
  const realSearch = createSearch({ cfg, rankCfg, embedder, logger: { info: () => {} }, turns })
  for (const item of notes) realSearch.upsertMemory(item)
  for (const item of hotEntries) realSearch.upsertHot(item)
  const snapshots = new Map()
  const sessionQuery = { readSession: async (sessionId) => snapshots.get(sessionId) ?? { events: [] } }
  const fake = createFakeCtx({ services: { sessionQuery } })
  const log = []
  const dispose = registerInjection({
    ctx: fake.ctx,
    cfg,
    rankCfg,
    search: realSearch,
    store: { notes: memoryTable(), hotbuffer: memoryTable() },
    workspace: { resolve: async (cwd) => ({ id: cwd ?? '/repo/a', label: 'a' }) },
    audit: { write: async () => {} },
    logger: { info: () => {} },
    soul: undefined,
    profile: undefined,
    identity: undefined,
    injectionLog: { record: (entry) => log.push(entry) },
  })
  const run = (sessionId, query = QUERY) => {
    const session = fakeSession(sessionId, { cwd: '/repo/a' })
    const messages = [{
      id: 'u1', role: 'user', content: [{ type: 'text', text: query }], source: { kind: 'user' },
    }]
    return fake.runPreStep({ agent: { session }, messages, turn: 1, step: 1 })
  }
  return { cfg, rankCfg, fake, turns, realSearch, log, run, dispose }
}

function textsOf(messages) {
  return messages.map((message) => message.content?.map((block) => block.text).join('') ?? '')
}

function feedMultiMessageTurn(turns, session, content) {
  const now = Date.now()
  const events = [
    { type: 'turn/start', seq: 0, time: now, data: { turn: 1 } },
    {
      type: 'user/message', seq: 1, time: now,
      data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '请记住部署约定' }], source: { kind: 'user' } },
    },
    {
      type: 'assistant/message', seq: 2, time: now,
      data: {
        turn: 1, step: 1,
        message: {
          id: 'a1', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' },
          content: [
            { type: 'text', text: '我先确认一下当前打包脚本' },
            { type: 'tool-call', id: 'call_1', name: 'fs_read', arguments: '{}' },
          ],
        },
      },
    },
    {
      type: 'tool/result', seq: 3, time: now,
      data: {
        turn: 1, step: 1,
        message: {
          id: 't1', role: 'tool', toolCallId: 'call_1', source: { kind: 'tool', callId: 'call_1' },
          content: [{ type: 'text', text: 'package scripts...' }], isError: false,
        },
      },
    },
    {
      type: 'assistant/message', seq: 4, time: now,
      data: {
        turn: 1, step: 2,
        message: {
          id: 'a2', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' },
          content: [{ type: 'text', text: `我们约定：${content}。` }],
        },
      },
    },
    { type: 'turn/end', seq: 5, time: now, data: { turn: 1, reason: { kind: 'completed' } } },
  ]
  for (const event of events) turns.onEvent(session, event)
}

test('alreadyInVisibleContext：规范化保守字面包含，提问/短内容/新增限定不误拦', () => {
  const said = [{ role: 'assistant', text: '部署前运行 `pnpm test`，然后打包。' }]
  assert.equal(alreadyInVisibleContext('部署前运行 pnpm test,然后打包', said), true, '全角/半角标点经 NFKC 归一后视为同一句')
  assert.equal(alreadyInVisibleContext('部署前运行 pnpm test，然后打包', said), true, '大小写/反引号/句末标点差异可识别为同一句')
  assert.equal(alreadyInVisibleContext('部署前运行 PNPM TEST，然后打包', said), true, '大小写归一')
  assert.equal(alreadyInVisibleContext('部署前运行 pnpm test 或者跳过打包', said), false, '换了连接词与含义不认作重复')
  assert.equal(alreadyInVisibleContext('部署前运行 pnpm test，然后打包', [{ role: 'user', text: '请问部署前运行 pnpm test，然后打包吗？' }]), false, '用户问题里的词不算已经回答')
  assert.equal(alreadyInVisibleContext('部署前运行 pnpm test，然后打包', [{ role: 'user', text: '部署前运行 pnpm test，然后打包吗' }]), false, '无疑问标点但以疑问语气结尾也不算陈述')
  assert.equal(alreadyInVisibleContext('部署前运行 pnpm test，然后打包', [{ role: 'user', text: '我们约定：部署前运行 pnpm test，然后打包。' }]), true, '用户明确的非提问陈述算已说')
  assert.equal(alreadyInVisibleContext('部署前运行 pnpm test', [{ role: 'assistant', text: '部署前运行 pnpm test，然后打包。' }]), true, '候选完整出现在较长回答中即可')
  assert.equal(alreadyInVisibleContext('部署前运行 pnpm test，然后打包并上传', [{ role: 'assistant', text: '部署前运行 pnpm test，然后打包。' }]), false, '候选比可见回答多出信息时不拦')
  assert.equal(alreadyInVisibleContext('我记住了', [{ role: 'assistant', text: '好的，我记住了。' }]), false, '过短内容不凭包含就拦')
  assert.equal(alreadyInVisibleContext('abc def', [{ role: 'assistant', text: 'abc def ghi' }]), false, '少于 8 个字符不参与匹配')
  assert.equal(alreadyInVisibleContext('部署前运行 pnpm test，然后打包', []), false)
  assert.equal(alreadyInVisibleContext('部署前运行 pnpm test，然后打包', [null, { role: 'assistant' }, { role: 'assistant', text: 42 }]), false, '畸形近期条目跳过')
  assert.equal(alreadyInVisibleContext('部署前运行 pnpm test，然后打包', [{ role: 'tool', text: '部署前运行 pnpm test，然后打包' }]), false, '工具/系统等其它角色不冒充助手或用户的已说陈述')
  assert.equal(alreadyInVisibleContext('部署前运行 pnpm test，然后打包', [{ text: '部署前运行 pnpm test，然后打包' }]), false, '缺角色也不当作已说')
})

test('自动注入主链：近期助手明确说过相同主题笔记时拦截；新会话照常注入', async () => {
  const env = buildEnv({ notes: [note({ id: 'n_ctx_dup', content: CONTENT })] })
  try {
    const session = 's-ctx-assistant'
    for (const event of turnEvents(1, 0, '请记住部署约定', `好的，我们约定：${CONTENT}。`)) {
      env.turns.onEvent(fakeSession(session, { cwd: '/repo/a' }), event)
    }
    const blocked = await env.run(session)
    assert.equal(blocked.messages.length, 1, '助手刚明确说过的主题笔记不再作为历史重复注入')
    assert.equal(env.log.filter((entry) => entry.sessionId === session && entry.mode === 'inject').length, 0)
    assert.equal(env.log.at(-1)?.reason, 'no-hits', '被上下文保护过滤后无可注入候选（含全池回退）')

    const fresh = await env.run('s-ctx-fresh')
    assert.equal(fresh.messages.length, 2, '没有这段可见历史的新会话照常注入')
    assert.match(textsOf(fresh.messages)[1], /deploy staging runs blue theme checks before packaging/)
    const injected = env.log.filter((entry) => entry.sessionId === 's-ctx-fresh' && entry.mode === 'inject')
    assert.deepEqual(injected.map((entry) => entry.hitIds), [['n_ctx_dup']])
  } finally {
    env.dispose()
  }
})

test('自动注入主链：用户提问不算已说，不触发拦截；用户的非提问陈述才拦', async () => {
  const env = buildEnv({ notes: [note({ id: 'n_ctx_question', content: CONTENT })] })
  try {
    const asking = 's-ctx-asking'
    for (const event of turnEvents(1, 0, `请问 ${CONTENT} 吗？`, '我先查一下相关资料。')) {
      env.turns.onEvent(fakeSession(asking, { cwd: '/repo/a' }), event)
    }
    const injected = await env.run(asking)
    assert.equal(injected.messages.length, 2, '候选只出现在用户提问里不算已经说过，仍应注入')
    assert.match(textsOf(injected.messages)[1], /blue theme checks before packaging/)

    const declaring = 's-ctx-declaring'
    for (const event of turnEvents(1, 0, `我们约定：${CONTENT}。`, '收到，我记住了。')) {
      env.turns.onEvent(fakeSession(declaring, { cwd: '/repo/a' }), event)
    }
    const blocked = await env.run(declaring)
    assert.equal(blocked.messages.length, 1, '用户明确的非提问陈述算已说过')
    assert.equal(env.log.filter((entry) => entry.sessionId === declaring && entry.mode === 'inject').length, 0)
  } finally {
    env.dispose()
  }
})

test('压缩联动端到端：同轮只折叠前几条仍保留最终助手回复→继续拦；折叠含候选的回复后→解除拦截并注入', async () => {
  const env = buildEnv({ notes: [note({ id: 'n_ctx_compacted', content: CONTENT })] })
  try {
    const sessionId = 's-ctx-compaction'
    const session = fakeSession(sessionId, { cwd: '/repo/a' })
    feedMultiMessageTurn(env.turns, session, CONTENT)
    assert.deepEqual(
      env.realSearch.recentMessages(sessionId).map((message) => [message.role, message.seq, message.text]),
      [
        ['user', 1, '请记住部署约定'],
        ['assistant', 2, '我先确认一下当前打包脚本'],
        ['assistant', 4, `我们约定：${CONTENT}。`],
      ],
      '近期可见消息逐条带自己的 seq（不含工具结果与 turn 边界）',
    )

    const first = await env.run(sessionId)
    assert.equal(first.messages.length, 1, '本轮视线内最终助手回复已包含候选，先拦截')

    // 只折叠用户 1、工具前助手 2、工具结果 3；最终助手 4 还在当前可见上下文里。
    env.fake.emit('session/event', session, {
      type: 'compaction/summary', seq: 20, time: Date.now(),
      data: {
        shadowedSeqs: [1, 2, 3], shadowedRange: { start: 1, end: 3 }, summary: [],
        shadowedTokenCount: 10, provider: 'p', model: 'm',
      },
    })
    await tick()
    assert.deepEqual(
      env.realSearch.recentMessages(sessionId).map((message) => message.seq),
      [4],
      '逐条过滤只排除被 shadow 的 1/2，不含最终助手 4',
    )
    const partial = await env.run(sessionId)
    assert.equal(partial.messages.length, 1, '部分折叠后仍可见的助手回复继续触发上下文重复保护，不放开整轮被过滤')

    // 真正包含候选的最终助手 4 也被折叠：旧主题笔记不再因为“已经说过”被拦。
    env.fake.emit('session/event', session, {
      type: 'compaction/summary', seq: 21, time: Date.now(),
      data: {
        shadowedSeqs: [4], shadowedRange: { start: 4, end: 4 }, summary: [],
        shadowedTokenCount: 10, provider: 'p', model: 'm',
      },
    })
    await tick()
    assert.deepEqual(env.realSearch.recentMessages(sessionId), [])
    const afterFold = await env.run(sessionId)
    assert.equal(afterFold.messages.length, 2, '含候选的可见回复已全部压缩后，旧笔记按正常规则注入')
    assert.match(textsOf(afterFold.messages)[1], /blue theme checks before packaging/)
    const injections = env.log.filter((entry) => entry.sessionId === sessionId && entry.mode === 'inject')
    assert.deepEqual(injections.map((entry) => entry.hitIds), [['n_ctx_compacted']], '此前拦截不占 injectedIds，解禁后可正常注入一次')
  } finally {
    env.dispose()
  }
})

test('范围边界：仅主题笔记参与该保护，原始热缓冲 L0 即使近期可见对话里出现相似内容也不被它过滤', async () => {
  const env = buildEnv({ hotEntries: [hot({ id: 'hb_ctx_hot', content: CONTENT, sessionId: 's-other' })] })
  try {
    const sessionId = 's-ctx-hot'
    for (const event of turnEvents(1, 0, '请记住部署约定', `我们约定：${CONTENT}。`)) {
      env.turns.onEvent(fakeSession(sessionId, { cwd: '/repo/a' }), event)
    }
    const result = await env.run(sessionId)
    assert.equal(result.messages.length, 2, 'L0 热缓冲不走 alreadyInVisibleContext 的 mem 过滤')
    assert.match(textsOf(result.messages)[1], /deploy staging runs blue theme checks before packaging/)
    const injections = env.log.filter((entry) => entry.sessionId === sessionId && entry.mode === 'inject')
    assert.deepEqual(injections.map((entry) => entry.hitIds), [['hb_ctx_hot']])
  } finally {
    env.dispose()
  }
})
