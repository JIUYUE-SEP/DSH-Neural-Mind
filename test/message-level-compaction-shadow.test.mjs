/**
 * 压缩 shadow 精确到单条消息的回归：
 *  - TurnTracker 为同一轮里的用户、工具前后的助手文本分别记录自己的事件 seq，
 *    并保留整轮原始 surface seq 集合（含无文本的工具调用/结果，不含插件注入与 turn 边界）。
 *  - recentMessages 只排除被 shadow 的具体消息；同轮未折叠的消息仍可用于“已经说过”保护。
 *  - 整轮 L0 / 带 sourceRange 的派生记忆只在范围内全部已知 surface 消息都被折叠后解禁；
 *    部分折叠或位置信息缺失时保持不解禁，避免把仍在视野里的原文重新自动注入。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { eventsToTurnParts, TurnTracker } from '../lib/turns.js'
import {
  createTestSearch,
  fakeSession,
  lexicalEmbedder,
  testConfig,
  withLexVectors,
} from './helpers.mjs'

const embedder = lexicalEmbedder()
const now = new Date().toISOString()

function feedMultiMessageTurn(turns, session, {
  turn = 1, firstSeq = 0, injectedSeq,
} = {}) {
  const events = [
    { type: 'turn/start', seq: firstSeq, time: Date.now(), data: { turn } },
    {
      type: 'user/message', seq: firstSeq + 1, time: Date.now(),
      data: { id: `u${turn}`, role: 'user', content: [{ type: 'text', text: `第一轮用户问题 turn-${turn}` }], source: { kind: 'user' } },
    },
    {
      type: 'assistant/message', seq: firstSeq + 2, time: Date.now(),
      data: {
        turn, step: 1,
        message: {
          id: `a${turn}-1`, role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' },
          content: [
            { type: 'text', text: '我先查一下资料' },
            { type: 'tool-call', id: 'call_1', name: 'fs_read', arguments: '{}' },
          ],
        },
      },
    },
    {
      type: 'tool/result', seq: firstSeq + 3, time: Date.now(),
      data: {
        turn, step: 1,
        message: {
          id: `tool${turn}`, role: 'tool', toolCallId: 'call_1', source: { kind: 'tool', callId: 'call_1' },
          content: [{ type: 'text', text: '工具输出' }], isError: false,
        },
      },
    },
  ]
  if (typeof injectedSeq === 'number') {
    events.push({
      type: 'user/message', seq: injectedSeq, time: Date.now(),
      data: { id: 'inj_hidden', role: 'user', content: [{ type: 'text', text: '插件注入的常驻记忆不应进入近期对话' }], source: { kind: 'plugin:neural-mind' } },
    })
  }
  const finalSeq = typeof injectedSeq === 'number' ? injectedSeq + 1 : firstSeq + 4
  events.push(
    {
      type: 'assistant/message', seq: finalSeq, time: Date.now(),
      data: {
        turn, step: 2,
        message: {
          id: `a${turn}-2`, role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' },
          content: [{ type: 'text', text: '最终结论：使用蓝色主题' }],
        },
      },
    },
    { type: 'turn/end', seq: finalSeq + 1, time: Date.now(), data: { turn, reason: { kind: 'completed' } } },
  )
  let pkg = null
  for (const event of events) pkg = turns.onEvent(session, event) ?? pkg
  return pkg
}

function hotL0({ id, sessionId, startSeq, endSeq, content, turn = 1 }) {
  return withLexVectors({
    id, sessionId, workspaceId: '/repo/a', workspaceLabel: 'a', turn, startSeq, endSeq,
    content, digested: false, createdAt: now, eventTime: now,
  }, embedder)
}

function derivedMemory({ id, sessionId, startSeq, endSeq, content }) {
  return withLexVectors({
    id, kind: 'note', scope: 'workspace', scopeId: '/repo/a', workspaceId: '/repo/a', workspaceLabel: 'a',
    title: content, scopeNote: '测试范围', blocks: [{ id: 'b1', role: 'summary', text: content }], content,
    topic: content, sourceCaptureIds: [], revision: 1, status: 'active', source: 'user', importance: 5,
    confidence: 1, eventTime: now, createdAt: now, updatedAt: now, evidence: [], sessionId, hidden: false,
    vectorsRevision: 1, sourceRange: { startSeq, endSeq },
  }, embedder)
}

function makeSearch(turns) {
  const cfg = testConfig({ injectMaxChars: 1600 })
  return createTestSearch({
    cfg,
    rankCfg: { ...cfg.decay, ...cfg.scoring },
    embedder,
    logger: { info: () => {} },
    turns,
  })
}

test('TurnTracker 逐消息记录自己的 seq 与整轮 surface 集合：同轮工具前后助手文本不共用区间，插件注入不计入', () => {
  const turns = new TurnTracker()
  const session = fakeSession('s-multi')
  // turn/start=0；用户=1，助手工具前文本=2，工具结果=3，插件注入=4(不算)，最终助手=5，turn/end=6。
  const pkg = feedMultiMessageTurn(turns, session, { turn: 1, firstSeq: 0, injectedSeq: 4 })
  assert.deepEqual(pkg.surfaceSeqs, [1, 2, 3, 5], '含无文本工具结果 seq；不含 turn 边界 0/6 与插件注入 4')
  assert.deepEqual(pkg.messages, [
    { role: 'user', text: '第一轮用户问题 turn-1', seq: 1 },
    { role: 'assistant', text: '我先查一下资料', seq: 2 },
    { role: 'assistant', text: '最终结论：使用蓝色主题', seq: 5 },
  ], '每条可见文本携带自己的事件 seq')
  assert.deepEqual(pkg.userTexts, ['第一轮用户问题 turn-1'], '整轮文本输出保持不变')
  assert.deepEqual(pkg.assistantTexts, ['我先查一下资料', '最终结论：使用蓝色主题'], '纪要/整理仍按整轮读取')
  assert.deepEqual(pkg.toolCalls.map((call) => call.output), ['工具输出'])
  assert.deepEqual(turns.recentMessages('s-multi'), pkg.messages, '近期消息逐条返回，不把整轮区间贴到每条消息上')
  assert.deepEqual(turns.surfaceSeqsInRange('s-multi', 0, 6), [1, 2, 3, 5])
  assert.equal(turns.surfaceSeqsInRange('s-multi', 0, 20), undefined, '超出已缓存完整回合的范围不冒充完整位置信息')
  // 第二轮也完整缓存后：每个精确回合仍可判定，但跨回合区间不能把“两个已知回合”当成整个区间无缺口。
  const second = feedMultiMessageTurn(turns, fakeSession('s-multi'), { turn: 2, firstSeq: 10 })
  assert.deepEqual(second.surfaceSeqs, [11, 12, 13, 14])
  assert.deepEqual(turns.surfaceSeqsInRange('s-multi', 0, 6), [1, 2, 3, 5])
  assert.deepEqual(turns.surfaceSeqsInRange('s-multi', 10, 15), [11, 12, 13, 14])
  assert.equal(turns.surfaceSeqsInRange('s-multi', 0, 15), undefined, '跨多个回合/中间可能有缺口时不返回部分已知集合')
  assert.equal(turns.surfaceSeqsInRange('s-multi', 1, 3), undefined, '不是完整回合边界时不做区间内切片猜测')
  turns.dropTurn('s-multi', 1)
  assert.equal(turns.surfaceSeqsInRange('s-multi', 0, 6), undefined, '被 hard forget 丢弃的回合范围不完整，不冒用其他回合')
  delete second.surfaceSeqs
  assert.equal(turns.surfaceSeqsInRange('s-multi', 10, 15), undefined, '旧/缺逐条位置的缓存包不冒充完整 surface 集合')
})

test('部分折叠只排除被 shadow 的具体消息：同轮最终助手回复仍参与“已经说过”；整轮 L0 完整折叠后才解禁', async () => {
  const turns = new TurnTracker()
  const session = fakeSession('s-level', { cwd: '/repo/a' })
  feedMultiMessageTurn(turns, session, { turn: 1, firstSeq: 0, injectedSeq: 4 })
  const search = makeSearch(turns)
  const rawContent = 'raw final blue theme decision'
  search.upsertHot(hotL0({ id: 'hb_raw_level', sessionId: 's-level', startSeq: 0, endSeq: 6, content: rawContent }))
  const query = {
    query: 'blue theme decision',
    current: { workspaceId: '/repo/a', sessionId: 's-level' },
    purpose: 'inject',
    limit: 5,
  }
  const baseline = await search.search(query)
  assert.equal(baseline.some((hit) => hit.id === 'hb_raw_level'), false, '本会话原始 L0 未压缩前不自动注入')

  // 先折叠用户(1)、工具前助手(2)、工具结果(3)，但最终助手(5)仍在模型视野里。
  search.markShadowed('s-level', [1, 2, 3])
  assert.deepEqual(
    search.recentMessages('s-level').map((message) => [message.role, message.seq, message.text]),
    [['assistant', 5, '最终结论：使用蓝色主题']],
    '只排除 1/2；同轮未折叠的最终回复 5 仍保留',
  )
  const partial = await search.search(query)
  assert.equal(partial.some((hit) => hit.id === 'hb_raw_level'), false, '只折叠半轮不放开整轮原始 L0')

  // 最后一条 surface 消息 5 也被折叠：1/2/3/5 全覆盖，整轮原文才按既有设计解禁。
  search.markShadowed('s-level', [5])
  assert.deepEqual(search.recentMessages('s-level'), [], '整轮全部折叠后近期消息才全部排除')
  const full = await search.search(query)
  assert.equal(full.some((hit) => hit.id === 'hb_raw_level'), true, '完整折叠后原始 L0 可重新参与自动注入')

  // 查询增强 recentUserTexts 不用于“已经说过”判定，保持原有整轮数组输出。
  assert.deepEqual(turns.recentUserTexts('s-level', 1), ['第一轮用户问题 turn-1'])
})

test('隐式缓冲漏 turn/start：user 开头先暂存，首个带 turn 的助手/工具事件绑定回合同一轮，不丢助手文本与 surface 位置', () => {
  const turns = new TurnTracker()
  const session = fakeSession('s-implicit', { cwd: '/repo/a' })
  const events = [
    // 真实 user/message 载荷不带 turn；没有 turn/start（插件半途载入/切片丢失）。
    { type: 'user/message', seq: 10, time: Date.now(), data: { id: 'u7', role: 'user', content: [{ type: 'text', text: '半途载入的用户问题' }], source: { kind: 'user' } } },
    { type: 'assistant/message', seq: 11, time: Date.now(), data: { turn: 7, step: 1, message: { id: 'a7-1', role: 'assistant', content: [{ type: 'text', text: '我先查工具' }, { type: 'tool-call', id: 'call_7', name: 'fs_read', arguments: '{}' }] } } },
    { type: 'tool/result', seq: 12, time: Date.now(), data: { turn: 7, step: 1, message: { id: 't7', role: 'tool', toolCallId: 'call_7', content: [{ type: 'text', text: '工具结果七' }], isError: false } } },
    { type: 'assistant/message', seq: 13, time: Date.now(), data: { turn: 7, step: 2, message: { id: 'a7-2', role: 'assistant', content: [{ type: 'text', text: '最终答复七' }] } } },
    { type: 'turn/end', seq: 14, time: Date.now(), data: { turn: 7, reason: { kind: 'completed' } } },
  ]
  let pkg = null
  for (const event of events) pkg = turns.onEvent(session, event) ?? pkg
  assert.equal(pkg.turn, 7, '隐式缓冲绑定真实回合号，不再拿占位 0 拒绝后续 turn=7 的助手/工具')
  assert.equal(turns.cachedTurn('s-implicit', 0), undefined)
  assert.equal(turns.cachedTurn('s-implicit', 7), pkg)
  assert.deepEqual(pkg.userTexts, ['半途载入的用户问题'])
  assert.deepEqual(pkg.assistantTexts, ['我先查工具', '最终答复七'], '助手文本不再被丢')
  assert.deepEqual(pkg.toolCalls, [{ callId: 'call_7', name: 'fs_read', args: '{}', output: '工具结果七', isError: false }])
  assert.deepEqual(pkg.messages, [
    { role: 'user', text: '半途载入的用户问题', seq: 10 },
    { role: 'assistant', text: '我先查工具', seq: 11 },
    { role: 'assistant', text: '最终答复七', seq: 13 },
  ])
  assert.deepEqual(pkg.surfaceSeqs, [10, 11, 12, 13])
  assert.deepEqual(turns.surfaceSeqsInRange('s-implicit', 10, 14), [10, 11, 12, 13], '完整 surface 位置可用于保守解禁判断')
  assert.deepEqual(turns.recentMessages('s-implicit'), pkg.messages)

  // 极旧/缺字段事件连 turn/end 都不带回合号时：pkg.turn 与缓存键必须同为占位 0，不能一个 0 一个 null。
  const noIdTurns = new TurnTracker()
  const noIdSession = fakeSession('s-no-turn-id')
  let noIdPkg = null
  for (const event of [
    { type: 'user/message', seq: 20, time: Date.now(), data: { source: { kind: 'user' }, content: [{ type: 'text', text: '没有回合号的用户话' }] } },
    { type: 'turn/end', seq: 21, time: Date.now(), data: { reason: { kind: 'completed' } } },
  ]) noIdPkg = noIdTurns.onEvent(noIdSession, event) ?? noIdPkg
  assert.equal(noIdPkg.turn, 0)
  assert.equal(noIdTurns.cachedTurn('s-no-turn-id', 0), noIdPkg, '缓存键与 pkg.turn 一致')

  // 畸形 user/message（缺 content 数组）不进入 surface 位置集合，也不造消息文本。
  const malformed = eventsToTurnParts([
    { type: 'user/message', seq: 8, time: Date.now(), data: { source: { kind: 'user' } } },
    { type: 'user/message', seq: 9, time: Date.now(), data: { source: { kind: 'user' }, content: 'not-blocks' } },
  ])
  assert.deepEqual(malformed.surfaceSeqs, [])
  assert.deepEqual(malformed.messages, [])
})

test('带 sourceRange 的派生记忆同样只在完整折叠后解禁：部分未覆盖/位置未知均保守不解禁', async () => {
  const content = 'derived blue theme decision'
  const make = (turns) => {
    const search = makeSearch(turns)
    search.upsertMemory(derivedMemory({ id: 'n_derived_level', sessionId: 's-derived', startSeq: 10, endSeq: 16, content }))
    search.upsertMemory(derivedMemory({ id: 'n_derived_multi_turn', sessionId: 's-derived', startSeq: 10, endSeq: 25, content }))
    return search
  }
  const query = {
    query: 'derived blue theme decision',
    current: { workspaceId: '/repo/a', sessionId: 's-derived' },
    purpose: 'inject',
    limit: 5,
  }

  const turns = new TurnTracker()
  const session = fakeSession('s-derived', { cwd: '/repo/a' })
  // start=10，用户=11，助手工具前=12，工具=13，最终助手=15，end=16。
  feedMultiMessageTurn(turns, session, { turn: 2, firstSeq: 10, injectedSeq: 14 })
  const search = make(turns)
  assert.equal((await search.search(query)).some((hit) => hit.id === 'n_derived_level'), false, '未压缩时不自动注入本会话派生记忆')
  search.markShadowed('s-derived', [11, 12, 13])
  assert.equal((await search.search(query)).some((hit) => hit.id === 'n_derived_level'), false, '来源区间内仍有未折叠助手消息 15，不放开整条派生记忆')
  search.markShadowed('s-derived', [15])
  assert.equal((await search.search(query)).some((hit) => hit.id === 'n_derived_level'), true, '来源区间全部 surface 消息 11/12/13/15 被折叠后才解禁')
  assert.equal((await search.search(query)).some((hit) => hit.id === 'n_derived_multi_turn'), false, '跨多个回合的来源区间即便第一轮全折叠也不当成已完整覆盖')
  // 第二轮完整折叠后，多回合来源区间仍因无法确认区间内无缺失回合而保持保守；
  // 精确对应单个完整回合的记录继续正常解禁。
  feedMultiMessageTurn(turns, session, { turn: 3, firstSeq: 20 })
  search.markShadowed('s-derived', [21, 22, 23, 24])
  const multiIds = new Set((await search.search(query)).map((hit) => hit.id))
  assert.equal(multiIds.has('n_derived_level'), true)
  assert.equal(multiIds.has('n_derived_multi_turn'), false, '多回合/可能缺口的来源区间不因缓存已知几条就放开整条派生记忆')

  // 位置信息缺失（没有该会话的已缓存回合）时，哪怕 shadow 集覆盖了整个数字区间也不解禁。
  const blankTurns = new TurnTracker()
  const unknownSearch = make(blankTurns)
  unknownSearch.markShadowed('s-derived', [10, 11, 12, 13, 14, 15, 16])
  assert.equal((await unknownSearch.search(query)).some((hit) => hit.id === 'n_derived_level' || hit.id === 'n_derived_multi_turn'), false, '无法确认范围里有哪些 surface 消息时保守不解禁')
})

test('轻量替身缺完整回合查询能力：带单 seq 的近期消息仍精确过滤，无 seq 消息不误伤', () => {
  const cfg = testConfig()
  const search = createTestSearch({
    cfg,
    rankCfg: { ...cfg.decay, ...cfg.scoring },
    embedder,
    logger: { info: () => {} },
    turns: {
      recentMessages: (sessionId) => (sessionId === 's-double'
        ? [
            { role: 'user', text: '带 seq 已被折叠', seq: 7 },
            { role: 'assistant', text: '带 seq 未被折叠', seq: 8 },
            { role: 'user', text: '没有 seq 的普通消息' },
          ]
        : []),
    },
  })
  search.markShadowed('s-double', [7])
  assert.deepEqual(
    search.recentMessages('s-double').map((message) => message.text),
    ['带 seq 未被折叠', '没有 seq 的普通消息'],
  )
})
