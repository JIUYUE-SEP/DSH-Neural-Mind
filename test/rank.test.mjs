import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyReinforce,
  computeFinalScore,
  evidenceCoefficient,
  evidenceNetScore,
  hasRecencyIntent,
  negativeSinceUpdate,
  rankTimeFactor,
  reconcileArchiveState,
  rrfFuse,
  selectDiverseHits,
  shouldArchive,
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

// ── §5.5 算例:排序回归测试(§5.6 纪律:新增/调整系数必须扩充算例)──────────────

test('§5.5 算例:本地高证据事件以约 2.35 倍胜出异地无证据事件', () => {
  // 2026-11-24 裁决:纯向量单路。名次衰减仍是 RRF(k=60),但只有一条路:
  //   X 向量第 1 → 1/(60+1) = 1/61;Y 向量第 4 → 1/64。
  // 别把 relevance 写成"两路都命中"(1/61+1/62)——单路下那种名次组合不存在。
  const relevanceX = 1 / 61 // 单路名次衰减:向量第 1
  const relevanceY = 1 / 64 // 单路名次衰减:向量第 4
  const X = {
    content: '项目统一用 pnpm',
    kind: 'event',
    importance: 5,
    evidence: [{ ts: isoDaysAgo(3), weight: 1, kind: 'reinforce' }], // 3 天前用户显式确认
    createdAt: isoDaysAgo(30),
    eventTime: isoDaysAgo(30),
    workspaceId: '/repo/A',
    status: 'active',
  }
  const Y = {
    content: '上次用 npm 装包报了个警告',
    kind: 'event',
    importance: 5,
    evidence: [],
    createdAt: isoDaysAgo(20),
    eventTime: isoDaysAgo(20),
    workspaceId: '/repo/B',
    status: 'active',
  }
  const fx = computeFinalScore({ relevance: relevanceX, record: X, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/repo/A' })
  const fy = computeFinalScore({ relevance: relevanceY, record: Y, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/repo/A' })

  // 事件没有 pattern 豁免:基准是最近 reinforce(3 天前)→ 仍落在 7 天内的 1.0 档。
  assert.ok(Math.abs(fx.parts.time - 1) < 1e-9, '3 天前印证 → 1.0 档')
  // E = 0.5^(3/30) ≈ 0.933 → 系数 ≈ 1.435
  assert.ok(Math.abs(fx.parts.E - 0.933) < 0.01, `E≈0.93,实际 ${fx.parts.E}`)
  assert.ok(Math.abs(fx.parts.evidence - 1.435) < 0.01, `证据系数≈1.43,实际 ${fx.parts.evidence}`)
  // 1/61 × 1.0 × 1.435 × 1.0(本地)= 0.02352
  assert.ok(Math.abs(fx.score - 0.0235) < 0.0005, `X≈0.0235,实际 ${fx.score}`)
  assert.ok(Math.abs(fy.parts.time - 0.8) < 1e-9, '20 天 → 0.8 档')
  assert.ok(Math.abs(fy.parts.workspace - 0.8) < 1e-9, '异地 ×0.8')
  assert.ok(Math.abs(fy.score - 0.01) < 0.0005, `Y≈0.0100,实际 ${fy.score}`)
  const ratio = fx.score / fy.score
  assert.ok(ratio > 2.2 && ratio < 2.6, `X 以约 2.35 倍胜出(单路名次衰减),实际 ${ratio}`)
})

// ── 边界算例组(§5.6:至少覆盖"本地弱相关 vs 异地高相关""高证据老 vs 无证据新")──

test('边界算例:异地高相关被籍贯系数拉回,不倒挂', () => {
  const local = { content: 'x', kind: 'event', importance: 5, evidence: [], createdAt: isoDaysAgo(2), eventTime: isoDaysAgo(2), workspaceId: '/A', status: 'active' }
  const remote = { ...local, workspaceId: '/B' }
  const a = computeFinalScore({ relevance: 1 / 63, record: local, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A' })
  const b = computeFinalScore({ relevance: 1 / 61, record: remote, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A' })
  assert.ok(a.score > b.score, `本地弱相关(${a.score})应胜异地高相关(${b.score})`)
})

test('边界算例:高证据老记忆 vs 无证据新记忆', () => {
  const old = { content: 'x', kind: 'event', importance: 5, createdAt: isoDaysAgo(40), eventTime: isoDaysAgo(40), workspaceId: '/A', status: 'active', evidence: [{ ts: isoDaysAgo(5), weight: 1, kind: 'reinforce' }] }
  const fresh = { ...old, createdAt: isoDaysAgo(1), eventTime: isoDaysAgo(1), evidence: [] }
  const a = computeFinalScore({ relevance: 1 / 61, record: old, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A' })
  const b = computeFinalScore({ relevance: 1 / 61, record: fresh, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A' })
  // 老记忆:最近 reinforce 5 天前 → 1.0 档;证据 ≈1.51;新记忆 1.0 × 1.0
  assert.ok(a.score > b.score, `高证据老记忆(${a.score})应胜无证据新记忆(${b.score})`)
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

test('时间衰减:只有年龄阶梯,没有 pattern / importance / noExemption 豁免(§16.3.1 B2/B4)', () => {
  const base = { evidence: [], importance: 5, kind: 'event', createdAt: isoDaysAgo(10), eventTime: isoDaysAgo(10) }
  assert.equal(timeDecayFactor(base, NOW, rankCfg), 0.8)

  // §16 删除的三种豁免:高重要性、pattern 时间语义、配额降级标记。
  // 它们现在只是被忽略的历史字段——如果有人把豁免加回来,这三条会红。
  assert.equal(timeDecayFactor({ ...base, importance: 9 }, NOW, rankCfg), 0.8, 'importance≥8 不再豁免')
  assert.equal(timeDecayFactor({ ...base, temporal: 'pattern' }, NOW, rankCfg), 0.8, 'pattern 语义已退役,不得豁免')
  assert.equal(timeDecayFactor({ ...base, noExemption: true }, NOW, rankCfg), 0.8, 'noExemption 字段已删除')
  assert.equal(timeDecayFactor({ ...base, importance: 10 }, NOW, rankCfg), timeDecayFactor({ ...base, importance: 1 }, NOW, rankCfg), 'importance 完全不参与衰减')

  // 基准是最近 reinforce 而非创建
  const reinforced = { ...base, evidence: [{ ts: isoDaysAgo(2), weight: 0.5, kind: 'reinforce' }] }
  assert.equal(timeDecayFactor(reinforced, NOW, rankCfg), 1)
  // challenge 不刷新新鲜度(§16.7 保留的证据语义)
  const challenged = { ...base, evidence: [{ ts: isoDaysAgo(2), weight: 0.5, kind: 'challenge' }] }
  assert.equal(timeDecayFactor(challenged, NOW, rankCfg), 0.8)
  // 阶梯末档是保底(3650 天 ≈ 永久),不会掉到 0
  assert.equal(timeDecayFactor({ ...base, createdAt: isoDaysAgo(4000), eventTime: isoDaysAgo(4000) }, NOW, rankCfg), 0.3)
  // 创建时间缺 eventTime 时用 createdAt 兜底
  assert.equal(timeDecayFactor({ ...base, createdAt: isoDaysAgo(60), eventTime: undefined }, NOW, rankCfg), 0.5)
})

test('证据系数:logistic 映射与半衰期(§5.3)', () => {
  const neutral = { evidence: [] }
  assert.equal(evidenceCoefficient(neutral, NOW, rankCfg), 1, 'E=0 恰 1.0')
  const hit = { evidence: [{ ts: isoDaysAgo(0), weight: 1, kind: 'reinforce' }] }
  const coeff = evidenceCoefficient(hit, NOW, rankCfg)
  assert.ok(Math.abs(coeff - 2 / (1 + Math.exp(-1))) < 1e-9, `单次显式印证 ≈1.46(§5.3;原文一度写 1.54),实际 ${coeff}`)
  const { E } = evidenceNetScore({ evidence: [{ ts: isoDaysAgo(180), weight: 1, kind: 'challenge' }] }, NOW, rankCfg)
  assert.ok(Math.abs(E + 0.5) < 1e-9, 'challenge 半衰期 180 天')
})

test('降权因子只剩 staged;importance 不进公式(§5.4/§16.3.1 B2)', () => {
  const base = { content: 'x', evidence: [], importance: 5, kind: 'event', createdAt: isoDaysAgo(1), eventTime: isoDaysAgo(1), workspaceId: '/A', status: 'active' }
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

test('negativeSince 与归档硬规则(§6/§16.9)', () => {
  // §16.9:negativeSince 机制整条保留(行为律法 / SOUL 提议仍消费),只是事件不再写它。
  const base = { evidence: [], importance: 5, kind: 'rule', createdAt: isoDaysAgo(1), status: 'active' }
  const down = negativeSinceUpdate(base, -2.5, '2026-09-15T00:00:00Z', -2)
  assert.ok(down.changed && down.negativeSince === '2026-09-15T00:00:00Z')
  const stays = negativeSinceUpdate({ ...base, negativeSince: '2026-09-01T00:00:00Z' }, -3, '2026-09-15T00:00:00Z', -2)
  assert.ok(!stays.changed, '已是负值保持原时间')
  const cleared = negativeSinceUpdate({ ...base, negativeSince: '2026-09-01T00:00:00Z' }, -1, '2026-09-15T00:00:00Z', -2)
  assert.ok(cleared.changed && cleared.negativeSince === undefined, '升回 >−2 清零')

  const long14 = { ...base, negativeSince: isoDaysAgo(15), evidence: [{ ts: isoDaysAgo(15), weight: 1, kind: 'challenge' }, { ts: isoDaysAgo(15), weight: 1, kind: 'challenge' }, { ts: isoDaysAgo(15), weight: 1, kind: 'challenge' }, { ts: isoDaysAgo(15), weight: 1, kind: 'challenge' }] }
  assert.equal(shouldArchive(long14, NOW, rankCfg), 'negative-since')
  assert.equal(shouldArchive({ ...long14, negativeSince: isoDaysAgo(13) }, NOW, rankCfg), null, '未满 14 天不归档')
  const stale = { ...base, status: 'staged', stagedBy: 'model', createdAt: isoDaysAgo(31) }
  assert.equal(shouldArchive(stale, NOW, rankCfg), 'staged-unverified')
  const staleUser = { ...stale, stagedBy: 'user' }
  assert.equal(shouldArchive(staleUser, NOW, rankCfg), null, 'user-explicit 豁免自动归档')
  const staleReinforced = { ...stale, evidence: [{ ts: isoDaysAgo(20), weight: 0.5, kind: 'reinforce' }] }
  assert.equal(shouldArchive(staleReinforced, NOW, rankCfg), null, '有印证就不按"暂存未核"归档')
  assert.equal(shouldArchive({ ...base, status: 'archived', negativeSince: isoDaysAgo(99) }, NOW, rankCfg), null, '已归档不再重复判')
})

test('升级对账:被质疑过的条目后来被印证,E 升回阈值以上必须清零 negativeSince(§6)', () => {
  // 5 次系统 challenge(weight 0.5,半衰期 180 天)→ E ≈ −2.3 ≤ −2,记上 negativeSince
  const challenges = [20, 19, 18, 17, 16].map((d) => ({ ts: isoDaysAgo(d), weight: 0.5, kind: 'challenge' }))
  const record = {
    content: '项目统一用 pnpm',
    evidence: challenges,
    importance: 5,
    kind: 'rule',
    createdAt: isoDaysAgo(20),
    eventTime: isoDaysAgo(20),
    negativeSince: isoDaysAgo(15),
    status: 'active',
  }
  const { E } = evidenceNetScore(record, NOW, rankCfg)
  assert.ok(E <= -2, `前置不成立:E=${E} 应 ≤ −2`)
  assert.equal(shouldArchive(record, NOW, rankCfg), 'negative-since')

  // 回归:旧实现只在 challenge() 之后调 negativeSinceUpdate,于是这条"已被印证"的记忆
  // 仍带着 15 天前的 negativeSince,下一次清扫就会把它归档。
  const reinforced = { ...record, evidence: [...record.evidence, { ts: isoDaysAgo(0), weight: 1, kind: 'reinforce' }] }
  const patch = reconcileArchiveState(reinforced, NOW, rankCfg)
  assert.ok(patch !== null, 'E 升回 > −2 必须报出清零')
  assert.equal(patch.negativeSince, undefined)
  const live = { ...reinforced, ...patch }
  assert.ok(evidenceNetScore(live, NOW, rankCfg).E > -2)
  assert.equal(shouldArchive(live, NOW, rankCfg), null, '清零后不得再按 negative-since 归档')

  // 另一半不能反掉:E 仍在阈值以下时不许清
  assert.equal(reconcileArchiveState(record, NOW, rankCfg), null, 'E ≤ −2 时无变化')
})

test('staged 不适用 negative-since 归档;confirm 转正后 challenge 归档路径保留(§3.3/§6)', () => {
  // 修复前 shouldArchive 的 negative-since 判定排在 staged 提前返回之前:
  // 暂存区条目被反复 challenge 到 E ≤ −2、negativeSince 超 14 天也会被通用硬规则归档,
  // user-explicit 的"豁免自动归档"承诺被架空。
  const challenges = [20, 19, 18, 17, 16].map((d) => ({ ts: isoDaysAgo(d), weight: 0.5, kind: 'challenge' }))
  const stagedUser = {
    content: '帮我记住:过敏原是花生',
    evidence: challenges,
    negativeSince: isoDaysAgo(15),
    importance: 5,
    kind: 'rule',
    createdAt: isoDaysAgo(20),
    status: 'staged',
    stagedBy: 'user',
  }
  assert.ok(evidenceNetScore(stagedUser, NOW, rankCfg).E <= -2, '前置不成立:E 应 ≤ −2')
  assert.equal(shouldArchive(stagedUser, NOW, rankCfg), null, 'user-explicit 豁免一切自动归档(§3.3)')
  const stagedModel = { ...stagedUser, stagedBy: 'model' }
  assert.equal(shouldArchive(stagedModel, NOW, rankCfg), null, 'model-auto 只走 30 天未印证路径,不适用 negative-since')
  // 另一半不能反掉:confirm 转正(active)后,challenge 归档路径按设计保留(§3.3)
  const promoted = { ...stagedUser, status: 'active' }
  assert.equal(shouldArchive(promoted, NOW, rankCfg), 'negative-since', 'confirm 转正后 challenge 归档路径保留')
})

test('applyReinforce:active + 未 hidden 才记;同 ts 同系统权重幂等;staged 不动(§5.3/§16.7)', () => {
  const record = {
    content: 'x', kind: 'event', importance: 5, status: 'active',
    createdAt: isoDaysAgo(10), eventTime: isoDaysAgo(10),
    evidence: [{ ts: isoDaysAgo(1), weight: 1, kind: 'reinforce' }],
  }
  const ts = '2026-09-15T00:00:00.000Z'
  const next = applyReinforce(record, ts, NOW, rankCfg)
  assert.equal(next.evidence.length, 2, '新增一条系统权重印证')
  assert.equal(next.evidence[1].weight, 0.5, '系统权重 0.5')
  assert.equal(next.evidence[1].kind, 'reinforce')
  assert.equal(applyReinforce(next, ts, NOW, rankCfg), next, '同 ts 同系统权重视为重放,返回原对象')
  // 用户权重的印証与系统权重同毫秒不能互相吞掉(idempotency key 含权重):同一 ts 若已
  // 有 weight=1 的 reinforce,系统权重这一条仍要补进去,而不是被误判成"已记过"。
  const userPinned = { ...record, evidence: [...record.evidence, { ts, weight: 1, kind: 'reinforce' }] }
  const afterUserPinned = applyReinforce(userPinned, ts, NOW, rankCfg)
  assert.equal(afterUserPinned.evidence.length, 3, '同 ts 不同权重不视为重放')
  assert.equal(afterUserPinned.evidence.at(-1).weight, 0.5)
  const staged = { ...record, status: 'staged' }
  assert.equal(applyReinforce(staged, ts, NOW, rankCfg), staged, 'staged 不写印证')
  const hidden = { ...record, hidden: true }
  assert.equal(applyReinforce(hidden, ts, NOW, rankCfg), hidden, 'hidden 不写印证')
  // 用户质疑过的条目:系统印证不能替用户翻案清零 negativeSince
  const challenged = {
    ...record,
    negativeSince: isoDaysAgo(15),
    evidence: [{ ts: isoDaysAgo(1), weight: 1, kind: 'challenge' }],
  }
  const after = applyReinforce(challenged, ts, NOW, rankCfg)
  assert.equal(after.negativeSince, challenged.negativeSince, '有用户权重 challenge 时不清 negativeSince')
})

test('entity 加权:命中 ×entityBoost、未命中 ×1(§5.4,V1.1 接线;§5.6 算例纪律)', () => {
  const base = { content: 'x', evidence: [], importance: 5, kind: 'event', createdAt: isoDaysAgo(1), eventTime: isoDaysAgo(1), workspaceId: '/A', status: 'active' }
  const score = (entityHit) => computeFinalScore({ relevance: 0.01, record: base, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A', entityHit }).score
  assert.ok(Math.abs(score(true) - score(false) * 1.1) < 1e-12, `命中 ×1.1,实际 ${score(true)} vs ${score(false)}`)
  assert.equal(computeFinalScore({ relevance: 0.01, record: base, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A', entityHit: true }).parts.entity, 1.1)
  assert.equal(computeFinalScore({ relevance: 0.01, record: base, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/A', entityHit: false }).parts.entity, 1)
})

test('保真时效：只在显式现在/最新意图时按原阶梯衰减，普通历史问题保留余弦强弱', () => {
  for (const query of ['What is my current favorite tea?', 'Where do I live now?', 'What was the latest update?', '我现在用什么编辑器？', '最近一次体检是什么时候？']) {
    assert.equal(hasRecencyIntent(query), true, `应识别时效意图: ${query}`)
  }
  for (const query of ['What did I do last week?', 'When did I visit Kyoto?', 'What was my previous address?', '我以前住在哪里？', '红烧肉怎么做']) {
    assert.equal(hasRecencyIntent(query), false, `普通问题不应被当成就时效意图: ${query}`)
  }
  const old = { evidence: [], createdAt: isoDaysAgo(60), eventTime: isoDaysAgo(60), workspaceId: '/repo/A', status: 'active' }
  const fresh = { ...old, createdAt: isoDaysAgo(1), eventTime: isoDaysAgo(1) }
  assert.equal(rankTimeFactor(old, NOW, rankCfg, { timeMode: 'full' }), 0.5)
  assert.equal(rankTimeFactor(old, NOW, rankCfg, { timeMode: 'none' }), 1)
  assert.equal(rankTimeFactor(old, NOW, rankCfg, { timeMode: 'intent', recencyIntent: false }), 1)
  assert.equal(rankTimeFactor(old, NOW, rankCfg, { timeMode: 'intent', recencyIntent: true }), 0.5)
  const history = computeFinalScore({ relevance: 0.9, record: old, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/repo/A', timeMode: 'intent', recencyIntent: false })
  const freshHistory = computeFinalScore({ relevance: 0.7, record: fresh, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/repo/A', timeMode: 'intent', recencyIntent: false })
  assert.ok(history.score > freshHistory.score, '普通历史问题里 0.9 的旧证据不应被 0.7 的新记录压下去')
  const latest = computeFinalScore({ relevance: 0.9, record: old, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/repo/A', timeMode: 'intent', recencyIntent: true })
  const freshLatest = computeFinalScore({ relevance: 0.7, record: fresh, nowMs: NOW, cfg: rankCfg, currentWorkspaceId: '/repo/A', timeMode: 'intent', recencyIntent: true })
  assert.ok(latest.score < freshLatest.score, '明确问最新时时间衰减仍要能把更强的新记录排前')
})

test('来源分散：同会话重复命中递减但不硬禁，缺失会话各自独立', () => {
  const hit = (id, score, sessionId) => ({ id, score, record: sessionId === undefined ? {} : { sessionId } })
  const ordered = [hit('a', 1, 's1'), hit('b', 0.85, 's1'), hit('c', 0.8, 's2'), hit('d', 0.75, 's3'), hit('e', 0.7, 's1')]
  assert.deepEqual(selectDiverseHits(ordered, 4, { penalty: 1 }).map((x) => x.id), ['a', 'b', 'c', 'd'])
  assert.deepEqual(selectDiverseHits(ordered, 4, { penalty: 0.8 }).map((x) => x.id), ['a', 'c', 'd', 'b'])
  assert.deepEqual(selectDiverseHits([hit('a', 1, 's1'), hit('b', 0.95, 's1'), hit('c', 0.6, 's2')], 3, { penalty: 0.8 }).map((x) => x.id), ['a', 'b', 'c'], '同来源强出很多时仍可占多个名额')
  assert.deepEqual(selectDiverseHits([hit('x', 1), hit('y', 0.9)], 2, { penalty: 0.5 }).map((x) => x.id), ['x', 'y'], '无 sessionId 不相互惩罚')
  assert.equal(sourceKeyOf(hit('x', 1)), 'record:x')
  assert.throws(() => selectDiverseHits(ordered, 4, { penalty: 0 }), /来源分散系数/)
})
