#!/usr/bin/env node
/**
 * LongMemEval 读侧离线消融：读取 `eval-longmemeval.mjs --trace-out` 的候选题迹线，
 * 复用插件真实的纯排序函数与来源分散函数，不调用 embedding/模型、不写任何用户数据。
 *
 * 用途是先在开发集比较策略，再让最终策略走真实 createSearch 评估；模拟结果不能代替真跑。
 * 用法：
 *   node tools/eval-ablate.mjs --trace dev-trace.jsonl --out ablation.json
 * 注意：`--split` 是从全量 500 题迹线里再过滤；只用已切好的开发集迹线时不要传 `--split`。
 */
import { readFile, writeFile } from 'node:fs/promises'
import { Config } from '../lib/config.js'
import { resolveConfig } from '../lib/compat.js'
import { computeFinalScore, hasRecencyIntent, rrfFuse, selectDiverseHits } from '../lib/rank.js'
import { scoreRanked, stratifiedSplit } from './eval-longmemeval.mjs'

const TYPE_ORDER = [
  'single-session-user', 'single-session-assistant', 'single-session-preference',
  'temporal-reasoning', 'knowledge-update', 'multi-session', 'abstention',
]
const cfgDefault = resolveConfig(Config['~standard'].validate(undefined).value)
const rankCfg = Object.freeze({ ...cfgDefault.decay, ...cfgDefault.scoring })

/** 忠实模拟当前读侧口径（闸门、候选池、排序、来源递减、取 K）；不模拟注入渲染预算。 */
export function simulateTrace(trace, policy, { k = 5, rankConf = rankCfg, rrfK = cfgDefault.rrfK } = {}) {
  const laneLimit = Math.max(1, Math.floor(policy.candidateMultiplier * k))
  const candidateById = new Map(trace.candidates.map((candidate) => [candidate.id, candidate]))
  let lane = trace.candidates
    .filter((candidate) => candidate.cos >= trace.vectorMinScore)
    .slice(0, laneLimit)
  if (trace.gate?.enabled === true) lane = lane.filter((candidate) => candidate.cos >= trace.gate.soloCos)
  const fused = rrfFuse([lane.map((candidate) => ({ id: candidate.id }))], rrfK)
  const recencyIntent = hasRecencyIntent(trace.question)
  const recordNow = trace.nowMs
  const ranked = lane.map((candidate) => {
    const relevance = policy.relevance === 'cosine' ? candidate.cos : (fused.get(candidate.id) ?? 0)
    const record = {
      id: candidate.id, sessionId: candidate.sessionId,
      createdAt: candidate.eventTime, eventTime: candidate.eventTime,
      evidence: [], status: 'active', workspaceId: trace.questionId,
    }
    const { score } = computeFinalScore({
      relevance, record, nowMs: recordNow, cfg: rankConf,
      currentWorkspaceId: trace.questionId, entityHit: false,
      timeMode: policy.timeMode, recencyIntent,
    })
    return { ...candidate, relevance, score, record }
  })
  ranked.sort((a, b) => b.score - a.score)
  const hits = selectDiverseHits(ranked, k, { penalty: policy.diversityPenalty })
  const evidence = new Set(trace.evidenceSessionIds)
  const meta = new Map(trace.candidates.map((candidate) => [candidate.id, candidate]))
  const actual = scoreRanked(hits.map((hit) => hit.id), meta, evidence)
  const hitSessions = actual.sessions
  const latest = new Set(trace.latestEvidenceSessionIds)
  const latestEvidenceInjected = trace.category === 'knowledge-update' ? hitSessions.some((sid) => latest.has(sid)) : null
  const olderEvidenceOnly = trace.category === 'knowledge-update'
    ? hitSessions.some((sid) => evidence.has(sid)) && !latestEvidenceInjected
    : null
  return {
    questionId: trace.questionId, category: trace.category, abstention: trace.abstention === true,
    hits: hits.map((hit) => ({ id: hit.id, sessionId: hit.sessionId, cos: hit.cos, score: hit.score })),
    actual, latestEvidenceInjected, olderEvidenceOnly, recencyIntent,
  }
}

function finish(rows, key) {
  const n = rows.length
  const rate = (field) => (n === 0 ? null : Math.round((rows.reduce((sum, row) => sum + (row[key][field] ? 1 : 0), 0) / n) * 10000) / 10000)
  return {
    count: n,
    evidenceSessionRecallAt1: rate('top1'),
    evidenceSessionRecallAtKAny: rate('any'),
    evidenceSessionRecallAtKAll: rate('all'),
    evidenceSessionMrr: n === 0 ? null : Math.round((rows.reduce((sum, row) => sum + row[key].mrr, 0) / n) * 10000) / 10000,
    evidenceTurnHitAtK: rate('turnHit'),
    avgInjected: n === 0 ? null : Math.round((rows.reduce((sum, row) => sum + row.hits.length, 0) / n) * 10000) / 10000,
  }
}

export function summarizeSimulation(rows) {
  const positives = rows.filter((row) => !row.abstention)
  const abstention = rows.filter((row) => row.abstention)
  const byCategory = {}
  for (const type of TYPE_ORDER) {
    if (type === 'abstention') continue
    const bucket = positives.filter((row) => row.category === type)
    if (bucket.length > 0) byCategory[type] = finish(bucket, 'actual')
  }
  const ku = rows.filter((row) => row.category === 'knowledge-update')
  const injectedAny = abstention.filter((row) => row.hits.length > 0).length
  return {
    overall: finish(positives, 'actual'), byCategory,
    knowledgeUpdate: {
      count: ku.length,
      latestEvidenceInjected: ku.filter((row) => row.latestEvidenceInjected).length,
      olderEvidenceOnly: ku.filter((row) => row.olderEvidenceOnly).length,
    },
    abstention: {
      count: abstention.length, injectedAny,
      cleanAbstentionRate: abstention.length === 0 ? null : Math.round(((abstention.length - injectedAny) / abstention.length) * 10000) / 10000,
    },
  }
}

export function defaultPolicies() {
  const variants = [
    ['baseline', { relevance: 'rrf', timeMode: 'full', candidateMultiplier: 2, diversityPenalty: 1 }],
    ['cosine-full', { relevance: 'cosine', timeMode: 'full', candidateMultiplier: 2, diversityPenalty: 1 }],
    ['cosine-no-decay', { relevance: 'cosine', timeMode: 'none', candidateMultiplier: 2, diversityPenalty: 1 }],
    ['cosine-intent', { relevance: 'cosine', timeMode: 'intent', candidateMultiplier: 2, diversityPenalty: 1 }],
  ]
  for (const candidateMultiplier of [4, 6, 8]) {
    variants.push([`pool-${candidateMultiplier * 5}`, { relevance: 'cosine', timeMode: 'full', candidateMultiplier, diversityPenalty: 1 }])
  }
  for (const timeMode of ['full', 'intent', 'none']) {
    for (const candidateMultiplier of [2, 4, 6]) {
      for (const diversityPenalty of [0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5]) {
        variants.push([`cos-${timeMode}-pool${candidateMultiplier * 5}-p${diversityPenalty}`, { relevance: 'cosine', timeMode, candidateMultiplier, diversityPenalty }])
      }
    }
  }
  return variants.map(([id, policy]) => ({ id, ...policy }))
}

export function ablateTraces(traces, policies = defaultPolicies(), options = {}) {
  return policies.map((policy) => {
    const rows = traces.map((trace) => simulateTrace(trace, policy, options))
    return { policy, summary: summarizeSimulation(rows) }
  })
}

function arg(args, flag) {
  const at = args.indexOf(flag)
  return at >= 0 ? args[at + 1] : undefined
}

async function main() {
  const tracePath = arg(process.argv.slice(2), '--trace')
  if (tracePath === undefined) {
    console.error('用法: node tools/eval-ablate.mjs --trace <全量迹线.jsonl> [--split dev|holdout|all] [--out ablation.json]（仅单一子集迹线时省略 --split）')
    process.exitCode = 2
    return
  }
  const splitName = arg(process.argv.slice(2), '--split') ?? 'all'
  if (!['all', 'dev', 'holdout'].includes(splitName)) throw new Error(`未知切分: ${splitName}`)
  const text = await readFile(tracePath, 'utf8')
  let traces = text.split('\n').filter((line) => line.trim() !== '').map((line, index) => {
    try { return JSON.parse(line) } catch (error) { throw new Error(`题迹线第 ${index + 1} 行损坏: ${error.message}`) }
  })
  if (splitName !== 'all') {
    const split = stratifiedSplit(traces.map((trace) => ({ question_id: trace.questionId, question_type: trace.category })))
    const keep = splitName === 'dev' ? split.dev : split.holdout
    traces = traces.filter((trace) => keep.has(trace.questionId))
  }
  if (traces.length === 0) throw new Error('所选范围内没有题迹线')
  const results = ablateTraces(traces)
  console.log(`离线消融样本 ${traces.length} 题（闸门固定 ${traces[0].gate?.soloCos}；仅模拟读侧，不是端到端答题）`)
  console.log('策略                         任一     全部   回合命中   平均返回   KU最新/仅旧   拒答零返回')
  for (const { policy, summary } of results) {
    const o = summary.overall
    const pct = (v) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`)
    console.log(`${policy.id.padEnd(28)} ${pct(o.evidenceSessionRecallAtKAny).padStart(6)} ${pct(o.evidenceSessionRecallAtKAll).padStart(8)} ${pct(o.evidenceTurnHitAtK).padStart(8)} ${o.avgInjected.toFixed(2).padStart(8)} ${summary.knowledgeUpdate.latestEvidenceInjected}/${summary.knowledgeUpdate.count}·${summary.knowledgeUpdate.olderEvidenceOnly} ${pct(summary.abstention.cleanAbstentionRate).padStart(9)}`)
  }
  const out = arg(process.argv.slice(2), '--out')
  if (out !== undefined) {
    await writeFile(out, `${JSON.stringify({ schema: 'dsh-memory/longmemeval-ablation-v1', samples: traces.length, results }, null, 2)}\n`, 'utf8')
    console.log(`结果: ${out}`)
  }
}

if (process.argv[1]?.endsWith('eval-ablate.mjs')) await main()
