import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computeFinalScore,
  evidenceCoefficient,
  evidenceNetScore,
  hasRecencyIntent,
  lastTouchMs,
  rankTimeFactor,
  rrfFuse,
  selectDiverseHits,
  sourceKeyOf,
  statusFactors,
  timeDecayFactor,
} from '../lib/rank.js'
import { DAY_MS } from '../lib/util.js'

/**
 * §10 默认值的 rankCfg(decay + scoring 合并)。
 *
 * §16.3.1(B2=a / B4=b)起这里**没有** stateTtl、highImportance、supersededFactor、
 * validUntilFactor——那些键随 `temporal` 整体删除;如果谁把豁免或 TTL 加回来,
 * 下面的"无豁免"用例会红(rankCfg 里没有它们的配置面)。
 */
const rankCfg = {
  reinforceHalfLifeDays: 30,
  challengeHalfLifeDays: 180,
  evidenceWeights: { user: 1, system: 0.5 },
  evidenceLogisticSlope: 1,
  evidenceMaxEntries: 64,
  archiveThreshold: -2,
  archiveDurationDays: 14,
  stagingAutoArchiveDays: 30,
  timeDecayBands: [[7, 1], [30, 0.8], [90, 0.5], [3650, 0.3]],
  workspaceBoost: 1,
  remoteFactor: 0.8,
  stagedFactor: 0.7,
  entityBoost: 1.1,
  entityWindowTurns: 3,
}

const NOW = Date.parse('2026-09-15T12:00:00Z')
const isoDaysAgo = (days) => new Date(NOW - days * DAY_MS).toISOString()

/** 现行主题笔记(检索语料只剩 note 与热缓冲);evidence 默认空,不靠印证计分。 */
function note(over = {}) {
  const at = over.updatedAt ?? over.createdAt ?? isoDaysAgo(1)
  return {
    content: 'x',
    kind: 'note',
    scope: 'workspace',
    importance: 5,
    evidence: [],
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

  // 笔记的新鲜度只看 updatedAt(3 天前 → 1.0 档);evidence 为空 → 系数恒 1。
  assert.ok(Math.abs(fx.parts.time - 1) < 1e-9, '3 天前更新 → 1.0 档')
  assert.equal(fx.parts.evidence, 1, '笔记空证据账 → 证据系数 1')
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

test('RRF:k=60 的单路退化——只按名次衰减,未进榜不贡献,空路为空(§5.1)', () => {
  // 2026-11-24 裁决:线上只有一条路(rrfFuse([vectorHits], k)),所以这里锁单路与空路:
  // 第 1 名 1/(k+1)、第 2 名 1/(k+2),与余弦数值无关(纯名次)。
  const single = rrfFuse([[{ id: 'a' }, { id: 'b' }]], 60)
  assert.ok(Math.abs(single.get('a') - 1 / 61) < 1e-12, '第 1 名 = 1/(k+1)')
  assert.ok(Math.abs(single.get('b') - 1 / 62) < 1e-12, '第 2 名 = 1/(k+2)')
  assert.ok(single.get('a') > single.get('b'), '名次越前越大')
  assert.equal(single.size, 2, '未进榜的 id 不贡献分数')
  assert.equal(single.has('c'), false, '没上榜就是没有')

  // 空路:候选为空时融合结果为空(注入侧据此走"确实没想起事"而不是"检索坏了")
  assert.equal(rrfFuse([[]], 60).size, 0, '空候选路 → 空融合')
  assert.equal(rrfFuse([], 60).size, 0, '没有路 → 空融合')
})

test('时间衰减:主题笔记按 updatedAt 走年龄阶梯,没有 pattern / importance / evidence 豁免(§16.3.1 B2/B4)', () => {
  const base = note({ content: 'x', updatedAt: isoDaysAgo(10), createdAt: isoDaysAgo(10), eventTime: isoDaysAgo(10) })
  assert.equal(timeDecayFactor(base, NOW, rankCfg), 0.8)

  // §16 删除的三种豁免:高重要性、pattern 时间语义、配额降级标记。
  // 它们现在只是被忽略的历史字段——如果有人把豁免加回来,这三条会红。
  assert.equal(timeDecayFactor({ ...base, importance: 9 }, NOW, rankCfg), 0.8, 'importance≥8 不再豁免')
  assert.equal(timeDecayFactor({ ...base, temporal: 'pattern' }, NOW, rankCfg), 0.8, 'pattern 语义已退役,不得豁免')
  assert.equal(timeDecayFactor({ ...base, noExemption: true }, NOW, rankCfg), 0.8, 'noExemption 字段已删除')
  assert.equal(timeDecayFactor({ ...base, importance: 10 }, NOW, rankCfg), timeDecayFactor({ ...base, importance: 1 }, NOW, rankCfg), 'importance 完全不参与衰减')

  // 现行主题笔记的新鲜度基准只是 updatedAt;旧证据账不再刷新笔记的新鲜度。
  const reinforced = { ...base, evidence: [{ ts: isoDaysAgo(2), weight: 0.5, kind: 'reinforce' }] }
  assert.equal(timeDecayFactor(reinforced, NOW, rankCfg), 0.8, '笔记不靠 reinforce 刷新 updatedAt')
  const challenged = { ...base, evidence: [{ ts: isoDaysAgo(2), weight: 0.5, kind: 'challenge' }] }
  assert.equal(timeDecayFactor(challenged, NOW, rankCfg), 0.8)
  // 阶梯末档是保底(3650 天 ≈ 永久),不会掉到 0
  assert.equal(timeDecayFactor({ ...base, updatedAt: isoDaysAgo(4000), createdAt: isoDaysAgo(4000), eventTime: isoDaysAgo(4000) }, NOW, rankCfg), 0.3)
  // 笔记缺 updatedAt 时依次用 eventTime / createdAt 兜底
  assert.equal(lastTouchMs({ kind: 'note', updatedAt: isoDaysAgo(10) }), NOW - 10 * DAY_MS)
  assert.equal(timeDecayFactor({ kind: 'note', eventTime: isoDaysAgo(60) }, NOW, rankCfg), 0.5)
  assert.equal(timeDecayFactor({ kind: 'note', createdAt: isoDaysAgo(60) }, NOW, rankCfg), 0.5)
})

test('证据系数:logistic 映射与半衰期(§5.3,纯评分函数保留;笔记默认空证据账恒 1)', () => {
  const neutral = { evidence: [] }
  assert.equal(evidenceCoefficient(neutral, NOW, rankCfg), 1, 'E=0 恰 1.0')
  const hit = { evidence: [{ ts: isoDaysAgo(0), weight: 1, kind: 'reinforce' }] }
  const coeff = evidenceCoefficient(hit, NOW, rankCfg)
  assert.ok(Math.abs(coeff - 2 / (1 + Math.exp(-1))) < 1e-9, `单次显式印证 ≈1.46(§5.3;原文一度写 1.54),实际 ${coeff}`)
  const { E } = evidenceNetScore({ evidence: [{ ts: isoDaysAgo(180), weight: 1, kind: 'challenge' }] }, NOW, rankCfg)
  assert.ok(Math.abs(E + 0.5) < 1e-9, 'challenge 半衰期 180 天')
})

test('降权因子只剩 staged;importance 不进公式(§5.4/§16.3.1 B2)', () => {
  const base = note({ content: 'x', updatedAt: isoDaysAgo(1), createdAt: isoDaysAgo(1), eventTime: isoDaysAgo(1), workspaceId: '/A' })
  const score = (r) => computeFinalScore({ relevance: 0.01, record: r, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A' }).score
  const ref = score(base)
  assert.equal(ref, computeFinalScore({ relevance: 0.01, record: base, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A' }).score)
  // §5.4:statusFactors 只剩 staged 一档;superseded/validUntil/expiresAt 的降权分支已删除。
  assert.ok(Math.abs(score({ ...base, status: 'staged' }) - ref * 0.7) < 1e-12, 'staged ×0.7')
  assert.equal(score({ ...base, status: 'archived' }), ref, 'archived 不额外降权(生命周期由准入过滤)')
  assert.equal(score({ ...base, supersededBy: 'm_x' }), ref, 'supersededBy 字段已删除,不得再降权')
  assert.equal(score({ ...base, validUntil: '2026-09-01' }), ref, 'validUntil 字段已删除,不得再降权')
  assert.equal(score({ ...base, expiresAt: '2026-09-01' }), ref, 'expiresAt 字段已删除,不得再降权')
  // §16.3.1:importance "只用于排序与免归档判定,不参与时间衰减";computeFinalScore 里
  // 也刻意没有 importance 项(§1:防 LLM 自评刷分主导排序)。
  assert.equal(score({ ...base, importance: 10 }), ref, 'importance 不改变最终分')
  assert.equal(score({ ...base, importance: 1 }), ref, 'importance 不改变最终分(反向)')
  // statusFactors 单项也要锁:只有 staged 返回 0.7。
  assert.equal(statusFactors({ status: 'active' }, NOW, rankCfg, 0), 1)
  assert.equal(statusFactors({ status: 'staged' }, NOW, rankCfg, 0), 0.7)
  assert.equal(statusFactors({ status: 'archived' }, NOW, rankCfg, 0), 1)
})

test('entity 加权:命中 ×entityBoost、未命中 ×1(§5.4,V1.1 接线;§5.6 算例纪律)', () => {
  const base = note({ content: 'x', updatedAt: isoDaysAgo(1), createdAt: isoDaysAgo(1), eventTime: isoDaysAgo(1), workspaceId: '/A' })
  const score = (entityHit) => computeFinalScore({ relevance: 0.01, record: base, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A', entityHit }).score
  assert.ok(Math.abs(score(true) - score(false) * 1.1) < 1e-12, `命中 ×1.1,实际 ${score(true)} vs ${score(false)}`)
  assert.equal(computeFinalScore({ relevance: 0.01, record: base, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A', entityHit: true }).parts.entity, 1.1)
  assert.equal(computeFinalScore({ relevance: 0.01, record: base, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A', entityHit: false }).parts.entity, 1)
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

test('来源分散：同会话重复命中递减但不硬禁，缺失会话各自独立；主题笔记每条自成来源', () => {
  const hit = (id, score, sessionId) => ({ id, score, record: sessionId === undefined ? {} : { sessionId } })
  const ordered = [hit('a', 1, 's1'), hit('b', 0.85, 's1'), hit('c', 0.8, 's2'), hit('d', 0.75, 's3'), hit('e', 0.7, 's1')]
  assert.deepEqual(selectDiverseHits(ordered, 4, { penalty: 1 }).map((x) => x.id), ['a', 'b', 'c', 'd'])
  assert.deepEqual(selectDiverseHits(ordered, 4, { penalty: 0.8 }).map((x) => x.id), ['a', 'c', 'd', 'b'])
  assert.deepEqual(selectDiverseHits([hit('a', 1, 's1'), hit('b', 0.95, 's1'), hit('c', 0.6, 's2')], 3, { penalty: 0.8 }).map((x) => x.id), ['a', 'b', 'c'], '同来源强出很多时仍可占多个名额')
  assert.deepEqual(selectDiverseHits([hit('x', 1), hit('y', 0.9)], 2, { penalty: 0.5 }).map((x) => x.id), ['x', 'y'], '无 sessionId 不相互惩罚')
  assert.equal(sourceKeyOf(hit('x', 1)), 'record:x')
  assert.equal(sourceKeyOf({ id: 'hb_x', score: 1, record: { sessionId: 's1' } }), 'session:s1')
  // 现行主题笔记每条是一篇独立来源:同一 sessionId 的多篇笔记不按会话互相扣减。
  const noteHit = (id, score) => ({ id, score, record: { kind: 'note', sessionId: 's1' } })
  assert.equal(sourceKeyOf(noteHit('n1', 1)), 'note:n1')
  assert.deepEqual(selectDiverseHits([noteHit('n1', 1), noteHit('n2', 0.9)], 2, { penalty: 0.5 }).map((x) => x.id), ['n1', 'n2'], '笔记各自独立来源')
  assert.throws(() => selectDiverseHits(ordered, 4, { penalty: 0 }), /来源分散系数/)
})
