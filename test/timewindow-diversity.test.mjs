/**
 * Bug 8 回归：带时间说法的查询只有在时间窗确实命中、走“窗内优先”时才保留特殊顺序；
 * 时间窗零命中时应退化为普通相关性顺序，同来源递减照常生效。
 *
 * 使用同会话多条热缓冲记录 + 可控重排分，直接观察最终 hits 顺序：
 *  - 无时间窗：A(.95) B(.90) C(.85) D(.80) E(.75) 同属 s-repeat，O(.65) 属 s-other。
 *    来源递减 0.9 后应选出 A,B,C,O,D（O 挤进前 5，D 被推到第 5）。
 *  - 空时间窗：旧实现直接 ranked.slice(0,5) 得 A,B,C,D,E（关闭递减）；修复后应与无时间窗一致。
 *  - 窗内有命中（A、B 在窗内）：保持窗内优先 + 全局相关性补足，不套用来源递减 → A,B,C,D,E。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSearch } from '../lib/search.js'
import { testConfig, withVectors } from './helpers.mjs'

const MODEL = 'tw-test-model'
const NOW_MS = Date.parse('2026-06-15T12:00:00.000Z')
const OLD_TIME = '2026-01-01T00:00:00.000Z'
const WINDOW_TIME = '2026-03-01T10:00:00.000Z'
const WINDOW = { from: Date.parse('2026-03-01T00:00:00.000Z'), to: Date.parse('2026-03-01T23:59:59.999Z') }
const EMPTY_WINDOW = { from: Date.parse('2026-04-01T00:00:00.000Z'), to: Date.parse('2026-04-02T00:00:00.000Z') }

/** 重排分固定按内容映射，避免词袋余弦随查询词变化影响断言。 */
const RERANK_SCORES = new Map([
  ['同会话 A', 0.95],
  ['同会话 B', 0.90],
  ['同会话 C', 0.85],
  ['同会话 D', 0.80],
  ['同会话 E', 0.75],
  ['另一会话 O', 0.65],
])

const embedder = {
  model: MODEL,
  available: async () => true,
  embedQuery: async () => [1, 0],
  embedChunks: async (text) => [{ text, embedding: [1, 0] }],
}

const reranker = {
  isReady: () => true,
  describe: () => ({ status: 'ready', failure: '', modelPath: '/fake/tw-reranker.gguf' }),
  load: async () => true,
  lastFailure: () => '',
  dispose: async () => {},
  rank: async (_query, docs) => ({
    scores: docs.map((doc) => RERANK_SCORES.get(doc) ?? 0.01),
    elapsedMs: 1,
  }),
}

function hotEntry(id, content, sessionId, eventTime) {
  return withVectors({
    id,
    sessionId,
    workspaceId: '/repo/a',
    workspaceLabel: 'a',
    turn: 1,
    startSeq: 1,
    endSeq: 2,
    content,
    digested: false,
    createdAt: eventTime,
    eventTime,
  }, MODEL, [{ text: content, embedding: [1, 0] }])
}

function makeSearch() {
  const cfg = testConfig({
    rerank: { injectMinRelevance: 0.001 },
  })
  const rankCfg = { ...cfg.decay, ...cfg.scoring }
  const search = createSearch({
    cfg,
    rankCfg,
    embedder,
    reranker,
    logger: { info: () => {} },
  })
  search.rebuild([], [
    hotEntry('hb_same_a', '同会话 A', 's-repeat', WINDOW_TIME),
    hotEntry('hb_same_b', '同会话 B', 's-repeat', WINDOW_TIME),
    hotEntry('hb_same_c', '同会话 C', 's-repeat', OLD_TIME),
    hotEntry('hb_same_d', '同会话 D', 's-repeat', OLD_TIME),
    hotEntry('hb_same_e', '同会话 E', 's-repeat', OLD_TIME),
    hotEntry('hb_other', '另一会话 O', 's-other', OLD_TIME),
  ])
  return search
}

test('时间窗零命中仍应用同来源递减：结果与不传 timeWindowLane 一致', async () => {
  const search = makeSearch()
  const current = { workspaceId: '/repo/a', sessionId: 's-current' }
  const options = { query: '普通查询', current, purpose: 'inject', limit: 5, nowMs: NOW_MS }
  const plain = await search.search(options)
  assert.deepEqual(
    plain.map((hit) => hit.id),
    ['hb_same_a', 'hb_same_b', 'hb_same_c', 'hb_other', 'hb_same_d'],
    '对照：无时间窗时来源递减让另一来源进入前 5',
  )

  const emptyWindow = await search.search({ ...options, timeWindowLane: EMPTY_WINDOW })
  assert.deepEqual(
    emptyWindow.map((hit) => hit.id),
    plain.map((hit) => hit.id),
    '时间窗零命中时必须走同一份来源递减结果，而不是直接按原始相关性截断',
  )
  assert.ok(emptyWindow.some((hit) => hit.id === 'hb_other'), '零命中时间窗不得把另一来源挤出前 5')
})

test('时间窗有命中时保持窗内优先的原有合并顺序，不套用来源递减', async () => {
  const search = makeSearch()
  const current = { workspaceId: '/repo/a', sessionId: 's-current' }
  const withWindow = await search.search({
    query: '普通查询',
    current,
    purpose: 'inject',
    limit: 5,
    nowMs: NOW_MS,
    timeWindowLane: WINDOW,
  })
  assert.deepEqual(
    withWindow.map((hit) => hit.id),
    ['hb_same_a', 'hb_same_b', 'hb_same_c', 'hb_same_d', 'hb_same_e'],
    '窗内 A/B 优先，其余按全局相关性顺序补足；特殊顺序保持原样',
  )
  assert.equal(withWindow.length, 5, '总量仍受 limit 约束')
  assert.equal(new Set(withWindow.map((hit) => hit.id)).size, 5, '按 id 去重')
})
