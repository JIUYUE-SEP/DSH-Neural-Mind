import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Config } from '../lib/config.js'
import { resolveConfig } from '../lib/compat.js'
import { ablateTraces, defaultPolicies, simulateTrace, summarizeSimulation } from '../tools/eval-ablate.mjs'
import { runLongMemEval } from '../tools/eval-longmemeval.mjs'

const norm = (values) => {
  const length = Math.hypot(...values)
  return values.map((value) => value / length)
}
const VEC = {
  OLD: norm([0.8, 0.6, 0]), NEW: norm([1, 0, 0]), A: norm([1, 0, 0]), B: norm([0.9, 0.43589, 0]),
  MISS: norm([0.4, 0.916515, 0]), NOISE: norm([1, 0, 0]), Q: [1, 0, 0],
}
function vec(text) {
  if (text.startsWith('OLD')) return VEC.OLD
  if (text.startsWith('NEW')) return VEC.NEW
  if (text.startsWith('A')) return VEC.A
  if (text.startsWith('B')) return VEC.B
  if (text.startsWith('MISS')) return VEC.MISS
  if (text.startsWith('NOISE')) return VEC.NOISE
  return VEC.Q
}
const embedder = {
  model: 'fake', async available() { return true }, lastFailure: () => '',
  async embedChunks(text) { return [{ text, embedding: vec(text) }] },
  async embedQuery(text) { return vec(text) },
}
const turn = (role, content, hasAnswer = false) => ({ role, content, ...(hasAnswer ? { has_answer: true } : {}) })
function instance(id, type, question, answers, dates, sessions) {
  return {
    question_id: id, question_type: type, question, question_date: dates.at(-1), answer_session_ids: answers,
    haystack_session_ids: sessions.map((_, index) => `${id}_s${index + 1}`), haystack_dates: dates, haystack_sessions: sessions,
  }
}
function fixture() {
  return [
    instance('q_ku', 'knowledge-update', 'current preference', ['q_ku_s1', 'q_ku_s2'], ['2023/05/01 (Mon) 10:00', '2023/05/02 (Tue) 10:00'], [
      [turn('user', 'OLD fact', true)], [turn('assistant', 'NEW fact', true)],
    ]),
    instance('q_multi', 'multi-session', 'two facts', ['q_multi_s1', 'q_multi_s2'], ['2023/07/01 (Sat) 10:00', '2023/07/02 (Sun) 10:00'], [
      [turn('user', 'A fact', true)], [turn('user', 'B fact', true)],
    ]),
    instance('q_miss', 'single-session-user', 'missing fact', ['q_miss_s1'], ['2023/08/01 (Mon) 10:00'], [[turn('user', 'MISS fact', true)]]),
    instance('q_abs', 'single-session-user', 'unknown fact', [], ['2023/09/01 (Tue) 10:00'], [[turn('user', 'NOISE')]]),
  ]
}

test('离线消融基线复现真实读侧评估，并可用同一题迹线比较策略', async () => {
  const cfg = { ...resolveConfig(Config['~standard'].validate(undefined).value), injectMaxItems: 5 }
  const traces = []
  const report = await runLongMemEval({ instances: fixture(), embedder, cfg, onTrace: (trace) => { traces.push(trace) } })
  assert.equal(traces.length, 4)
  const [baseline] = ablateTraces(traces, defaultPolicies().slice(0, 1))
  assert.equal(baseline.policy.relevance, 'rrf')
  for (const key of ['count', 'evidenceSessionRecallAt1', 'evidenceSessionRecallAtKAny', 'evidenceSessionRecallAtKAll', 'evidenceSessionMrr', 'evidenceTurnHitAtK', 'avgInjected']) {
    assert.equal(baseline.summary.overall[key], report.overall[key], `离线基线 ${key} 应与真实检索一致`)
  }
  assert.deepEqual(baseline.summary.knowledgeUpdate, {
    count: report.knowledgeUpdate.count, latestEvidenceInjected: report.knowledgeUpdate.latestEvidenceInjected,
    olderEvidenceOnly: report.knowledgeUpdate.olderEvidenceOnly,
  })
  assert.deepEqual(baseline.summary.abstention, {
    count: report.abstention.count, injectedAny: report.abstention.injectedAny, cleanAbstentionRate: report.abstention.cleanAbstentionRate,
  })
  for (const [type, bucket] of Object.entries(report.byCategory)) {
    for (const key of ['evidenceSessionRecallAtKAny', 'evidenceSessionRecallAtKAll', 'evidenceTurnHitAtK', 'avgInjected']) {
      assert.equal(baseline.summary.byCategory[type][key], bucket[key], `${type}.${key}`)
    }
  }
  // 新策略仍复用真实排序/分散函数；离线只换策略，不触碰原报告或模型。
  const rowsNoPenalty = traces.map((trace) => simulateTrace(trace, { relevance: 'cosine', timeMode: 'intent', candidateMultiplier: 6, diversityPenalty: 1 }))
  const rowsPenalty = traces.map((trace) => simulateTrace(trace, { relevance: 'cosine', timeMode: 'intent', candidateMultiplier: 6, diversityPenalty: 0.6 }))
  assert.equal(summarizeSimulation(rowsNoPenalty).abstention.count, summarizeSimulation(rowsPenalty).abstention.count)
  assert.ok(defaultPolicies().some((policy) => policy.timeMode === 'none'), '消融必须包含时间策略对照')
})
