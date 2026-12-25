import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computeFinalScore,
  hasRecencyIntent,
  lastTouchMs,
  rankTimeFactor,
  selectDiverseHits,
  sourceKeyOf,
  timeDecayFactor,
} from '../lib/rank.js'
import { DAY_MS } from '../lib/util.js'

/**
 * 排序系数只含现行生效项:timeDecayBands + workspaceBoost / remoteFactor。
 * 证据净分、实体加权、暂存降权、RRF 等旧机制已移除;任何人把它们加回来都会让本文件的
 * 系数集合与结果断言变红。
 */
const rankCfg = {
  timeDecayBands: [[7, 1], [30, 0.8], [90, 0.5], [3650, 0.3]],
  workspaceBoost: 1,
  remoteFactor: 0.8,
}

const NOW = Date.parse('2026-09-15T12:00:00Z')
const isoDaysAgo = (days) => new Date(NOW - days * DAY_MS).toISOString()

/** 现行主题笔记(检索语料只剩 note 与热缓冲)。 */
function note(over = {}) {
  const at = over.updatedAt ?? over.createdAt ?? isoDaysAgo(1)
  return {
    content: 'x',
    kind: 'note',
    scope: 'workspace',
    importance: 5,
    status: 'active',
    workspaceId: '/A',
    createdAt: at,
    eventTime: at,
    updatedAt: at,
    ...over,
  }
}

// ── §5.5 算例:排序回归测试(§5.6 纪律:新增/调整系数必须扩充算例)──────────────

test('§5.5 算例:本地较新主题笔记 vs 异地较旧笔记,最终分=相关度×时间×籍贯', () => {
  const X = note({ content: '项目统一用 pnpm', workspaceId: '/repo/A', updatedAt: isoDaysAgo(3), createdAt: isoDaysAgo(3) })
  const Y = note({ content: '上次用 npm 装包报了个警告', workspaceId: '/repo/B', updatedAt: isoDaysAgo(20), createdAt: isoDaysAgo(20) })
  const fx = computeFinalScore({ relevance: 0.9, record: X, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/repo/A' })
  const fy = computeFinalScore({ relevance: 0.8, record: Y, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/repo/A' })

  // 笔记的新鲜度只看 updatedAt(3 天前 → 1.0 档);最终分只乘现行系数。
  assert.ok(Math.abs(fx.parts.time - 1) < 1e-9, '3 天前更新 → 1.0 档')
  assert.deepEqual(Object.keys(fx.parts).sort(), ['branch', 'relevance', 'time', 'workspace'])
  assert.equal(fx.parts.branch, 1)
  assert.equal(fx.parts.workspace, 1, '本地 ×1.0')
  assert.ok(Math.abs(fx.score - 0.9) < 1e-9, `X=0.9,实际 ${fx.score}`)

  assert.ok(Math.abs(fy.parts.time - 0.8) < 1e-9, '20 天前更新 → 0.8 档')
  assert.equal(fy.parts.workspace, 0.8, '异地 ×0.8')
  assert.ok(Math.abs(fy.score - 0.512) < 1e-9, `Y=0.8×0.8×0.8=0.512,实际 ${fy.score}`)
})

// ── 边界算例组(§5.6:至少覆盖"本地弱相关 vs 异地高相关")────────────────────────

test('边界算例:异地高相关被籍贯系数拉回,不倒挂', () => {
  const local = note({ workspaceId: '/A', updatedAt: isoDaysAgo(2), createdAt: isoDaysAgo(2) })
  const remote = note({ workspaceId: '/B', updatedAt: isoDaysAgo(2), createdAt: isoDaysAgo(2) })
  const a = computeFinalScore({ relevance: 1 / 63, record: local, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A' })
  const b = computeFinalScore({ relevance: 1 / 61, record: remote, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A' })
  assert.ok(a.score > b.score, `本地弱相关(${a.score})应胜异地高相关(${b.score})`)
})

// ── 单项机制 ────────────────────────────────────────────────────────────────

test('时间衰减:主题笔记按 updatedAt 走年龄阶梯,没有 pattern / importance / 旧证据豁免', () => {
  const base = note({ content: 'x', updatedAt: isoDaysAgo(10), createdAt: isoDaysAgo(10), eventTime: isoDaysAgo(10) })
  assert.equal(timeDecayFactor(base, NOW, rankCfg), 0.8)

  assert.equal(timeDecayFactor({ ...base, importance: 9 }, NOW, rankCfg), 0.8, 'importance≥8 不再豁免')
  assert.equal(timeDecayFactor({ ...base, temporal: 'pattern' }, NOW, rankCfg), 0.8, 'pattern 语义已退役,不得豁免')
  assert.equal(timeDecayFactor({ ...base, noExemption: true }, NOW, rankCfg), 0.8, 'noExemption 字段已删除')
  assert.equal(timeDecayFactor({ ...base, importance: 10 }, NOW, rankCfg), timeDecayFactor({ ...base, importance: 1 }, NOW, rankCfg), 'importance 完全不参与衰减')

  // 旧 evidence 字段即使残留在输入里也完全忽略,不再刷新笔记新鲜度。
  const reinforced = { ...base, evidence: [{ ts: isoDaysAgo(2), weight: 0.5, kind: 'reinforce' }] }
  assert.equal(timeDecayFactor(reinforced, NOW, rankCfg), 0.8, '笔记不靠旧 reinforce 字段刷新 updatedAt')
  const challenged = { ...base, evidence: [{ ts: isoDaysAgo(2), weight: 0.5, kind: 'challenge' }] }
  assert.equal(timeDecayFactor(challenged, NOW, rankCfg), 0.8)
  // 阶梯末档是保底(3650 天 ≈ 永久),不会掉到 0
  assert.equal(timeDecayFactor({ ...base, updatedAt: isoDaysAgo(4000), createdAt: isoDaysAgo(4000), eventTime: isoDaysAgo(4000) }, NOW, rankCfg), 0.3)
  // 笔记缺 updatedAt 时依次用 eventTime / createdAt 兜底
  assert.equal(lastTouchMs({ kind: 'note', updatedAt: isoDaysAgo(10) }), NOW - 10 * DAY_MS)
  assert.equal(timeDecayFactor({ kind: 'note', eventTime: isoDaysAgo(60) }, NOW, rankCfg), 0.5)
  assert.equal(timeDecayFactor({ kind: 'note', createdAt: isoDaysAgo(60) }, NOW, rankCfg), 0.5)
})

test('最终分只含现行系数:旧 staged/entity/evidence 字段均不影响分数或 parts', () => {
  const base = note({ content: 'x', updatedAt: isoDaysAgo(1), createdAt: isoDaysAgo(1), eventTime: isoDaysAgo(1), workspaceId: '/A' })
  const score = (r, extra = {}) => computeFinalScore({ relevance: 0.01, record: r, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A', ...extra }).score
  const ref = score(base)
  assert.ok(Math.abs(score({ ...base, status: 'staged' }) - ref) < 1e-12, 'staged 不再降权(候选控制状态不参与检索排序)')
  assert.equal(score({ ...base, status: 'archived' }), ref, 'archived 不额外降权(生命周期由准入过滤)')
  assert.equal(score({ ...base, supersededBy: 'm_x' }), ref, '已删除字段不得降权')
  assert.equal(score({ ...base, validUntil: '2026-09-01' }), ref, '已删除字段不得降权')
  assert.equal(score({ ...base, expiresAt: '2026-09-01' }), ref, '已删除字段不得降权')
  assert.equal(score({ ...base, entity: 'user' }), ref, 'entity 字段不再加权')
  assert.equal(score({ ...base, entity: 'repo' }, { entityHit: true }), ref, '已删除的 entityHit 入参被忽略')
  assert.equal(score({ ...base, evidence: [{ ts: isoDaysAgo(0), weight: 1, kind: 'reinforce' }] }), ref, '旧 evidence 字段不参与最终分')
  assert.equal(score({ ...base, importance: 10 }), ref, 'importance 不改变最终分')
  assert.equal(score({ ...base, importance: 1 }), ref, 'importance 不改变最终分(反向)')
  const { parts } = computeFinalScore({ relevance: 0.01, record: base, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A' })
  for (const removed of ['evidence', 'entity', 'status', 'E']) assert.equal(Object.hasOwn(parts, removed), false, `parts 不再包含 ${removed}`)
})

test('旧评分与 RRF 函数不再导出', async () => {
  const rank = await import('../lib/rank.js')
  for (const name of ['evidenceNetScore', 'evidenceCoefficient', 'statusFactors', 'rrfFuse']) {
    assert.equal(Object.hasOwn(rank, name), false, `${name} 应随旧评分机制移除`)
  }
})

test('保真时效：只在显式现在/最新意图时按原阶梯衰减，普通历史问题保留相关度强弱', () => {
  for (const query of ['What is my current favorite tea?', 'Where do I live now?', 'What was the latest update?', '我现在用什么编辑器？', '最近一次体检是什么时候？']) {
    assert.equal(hasRecencyIntent(query), true, `应识别时效意图: ${query}`)
  }
  for (const query of ['What did I do last week?', 'When did I visit Kyoto?', 'What was my previous address?', '我以前住在哪里？', '红烧肉怎么做']) {
    assert.equal(hasRecencyIntent(query), false, `普通问题不应被当成就时效意图: ${query}`)
  }
  const old = note({ updatedAt: isoDaysAgo(60), createdAt: isoDaysAgo(60), eventTime: isoDaysAgo(60), workspaceId: '/repo/A' })
  const fresh = note({ updatedAt: isoDaysAgo(1), createdAt: isoDaysAgo(1), eventTime: isoDaysAgo(1), workspaceId: '/repo/A' })
  assert.equal(rankTimeFactor(old, NOW, rankCfg, { timeMode: 'full' }), 0.5)
  assert.equal(rankTimeFactor(old, NOW, rankCfg, { timeMode: 'none' }), 1)
  assert.equal(rankTimeFactor(old, NOW, rankCfg, { timeMode: 'intent', recencyIntent: false }), 1)
  assert.equal(rankTimeFactor(old, NOW, rankCfg, { timeMode: 'intent', recencyIntent: true }), 0.5)
  const history = computeFinalScore({ relevance: 0.9, record: old, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/repo/A', timeMode: 'intent', recencyIntent: false })
  const freshHistory = computeFinalScore({ relevance: 0.7, record: fresh, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/repo/A', timeMode: 'intent', recencyIntent: false })
  assert.ok(history.score > freshHistory.score, '普通历史问题里 0.9 的旧笔记不应被 0.7 的新记录压下去')
  const latest = computeFinalScore({ relevance: 0.9, record: old, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/repo/A', timeMode: 'intent', recencyIntent: true })
  const freshLatest = computeFinalScore({ relevance: 0.7, record: fresh, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/repo/A', timeMode: 'intent', recencyIntent: true })
  assert.ok(latest.score < freshLatest.score, '明确问最新时时间衰减仍要能把更强的新记录排前')
})

test('来源分散：同会话重复命中递减但不硬禁，主题笔记每条自成来源', () => {
  const hit = (id, score, sessionId) => ({ id, score, record: sessionId === undefined ? {} : { sessionId } })
  const ordered = [hit('a', 1, 's1'), hit('b', 0.85, 's1'), hit('c', 0.8, 's2'), hit('d', 0.75, 's3'), hit('e', 0.7, 's1')]
  assert.deepEqual(selectDiverseHits(ordered, 4, { penalty: 1 }).map((x) => x.id), ['a', 'b', 'c', 'd'])
  assert.deepEqual(selectDiverseHits(ordered, 4, { penalty: 0.8 }).map((x) => x.id), ['a', 'c', 'd', 'b'])
  assert.deepEqual(selectDiverseHits([hit('a', 1, 's1'), hit('b', 0.95, 's1'), hit('c', 0.6, 's2')], 3, { penalty: 0.8 }).map((x) => x.id), ['a', 'b', 'c'], '同来源强出很多时仍可占多个名额')
  assert.deepEqual(selectDiverseHits([hit('x', 1), hit('y', 0.9)], 2, { penalty: 0.5 }).map((x) => x.id), ['x', 'y'], '无 sessionId 不相互惩罚')
  assert.equal(sourceKeyOf(hit('x', 1)), 'record:x')
  assert.equal(sourceKeyOf({ id: 'hb_x', score: 1, record: { sessionId: 's1' } }), 'session:s1')
  const noteHit = (id, score) => ({ id, score, record: { kind: 'note', sessionId: 's1' } })
  assert.equal(sourceKeyOf(noteHit('n1', 1)), 'note:n1')
  assert.deepEqual(selectDiverseHits([noteHit('n1', 1), noteHit('n2', 0.9)], 2, { penalty: 0.5 }).map((x) => x.id), ['n1', 'n2'], '笔记各自独立来源')
  assert.throws(() => selectDiverseHits(ordered, 4, { penalty: 0 }), /来源分散系数/)
})
