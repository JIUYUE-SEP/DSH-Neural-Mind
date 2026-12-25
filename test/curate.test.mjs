/**
 * 行为律法候选阶段(§16.9 / §16.10.2):旧整理器与旧事件/未决通道退役后,
 * 仍保留 `lib/curate-rule.js` 的两类来源——会话纪要(captures)的 ruleHints 与既有 rule 记录。
 *
 * 隐私/停用工作区与安全拒收审计由 curate-rule-privacy.test.mjs 覆盖;这里锁候选生命周期:
 * 两次出现才暂存、重提只刷新活动时钟、归档不复活、工作区隔离、显式“记住这个习惯”权重、
 * 以及历史 event/pending 上的 ruleHints 不得再进入候选。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAudit } from '../lib/audit.js'
import { collectRuleCandidates, stageRuleCandidates } from '../lib/curate-rule.js'
import { openStore } from '../lib/store.js'
import { createFakeCtx, testConfig } from './helpers.mjs'

const LOGGER = { info() {}, warn() {}, error() {}, debug() {} }
const DAY = 86_400_000
const NOW = Date.parse('2026-12-20T00:00:00.000Z')
const iso = (ms) => new Date(ms).toISOString()
const OLD = iso(NOW - 120 * DAY)

async function makeEnv() {
  const fake = createFakeCtx({})
  fake.ctx.get = (name) => (name === 'storageDomain' ? fake.fakeStorageDomain : undefined)
  const store = await openStore(fake.ctx, LOGGER, { timeoutMs: 2000 })
  const audit = createAudit({ store, logger: LOGGER })
  return { store, audit }
}

function captureRecord(over = {}) {
  const workspaceId = over.workspaceId ?? '/repo/a'
  return {
    id: over.id ?? 'c_capture',
    workspaceId,
    workspaceLabel: over.workspaceLabel ?? workspaceId,
    sessionId: over.sessionId ?? 'sess-a',
    partIndex: 0,
    turnStart: 1,
    turnEnd: 2,
    startSeq: 1,
    endSeq: 2,
    status: 'done',
    attempts: 0,
    content: '用户提到一个习惯',
    ruleHints: [],
    createdAt: iso(NOW - DAY),
    updatedAt: iso(NOW - DAY),
    ...over,
  }
}

function ruleRecord(over = {}) {
  const workspaceId = over.workspaceId ?? '/repo/a'
  return {
    id: over.id ?? 'r_rule',
    content: '默认律法',
    kind: 'rule',
    source: 'assistant',
    importance: 6,
    confidence: 0.7,
    eventTime: iso(NOW - DAY),
    createdAt: iso(NOW - DAY),
    workspaceId,
    sessionId: over.sessionId ?? 'sess-a',
    status: 'active',
    stagedBy: 'model',
    ...over,
  }
}

function legacyRecord(over = {}) {
  const workspaceId = over.workspaceId ?? '/repo/a'
  return {
    id: over.id ?? 'm_old',
    content: '旧记录正文',
    kind: 'event',
    source: 'user',
    importance: 5,
    confidence: 0.9,
    eventTime: iso(NOW - DAY),
    createdAt: iso(NOW - DAY),
    workspaceId,
    sessionId: 'sess-a',
    status: 'active',
    topic: '旧主题',
    ...over,
  }
}

const auditRows = (store) => [...store.audit.entries()].map(([, row]) => row)
const ruleRows = (store) => [...store.memories.entries()].map(([, row]) => row).filter((row) => row.kind === 'rule')

test('律法候选:同一 ruleHints 在会话纪要出现 2 次 → rule/staged/stagedBy=model,不补向量', async () => {
  const env = await makeEnv()
  try {
    await env.store.captures.put('c_1', captureRecord({
      id: 'c_1', partIndex: 0, content: '用户说动手前先给方案确认。',
      ruleHints: ['动手前先给方案确认'], createdAt: iso(NOW - 2 * DAY), updatedAt: iso(NOW - 2 * DAY),
    }))
    await env.store.captures.put('c_2', captureRecord({
      id: 'c_2', partIndex: 1, content: '用户再次要求动手前先给方案确认。',
      ruleHints: ['动手前先给方案确认'], createdAt: iso(NOW - DAY), updatedAt: iso(NOW - DAY),
    }))
    const cfg = testConfig()
    const result = await stageRuleCandidates({ store: env.store, cfg, audit: env.audit, logger: LOGGER, nowMs: NOW })
    assert.deepEqual(result, { created: 1, rejected: 0, skipped: 0 })

    const rules = ruleRows(env.store)
    assert.equal(rules.length, 1)
    const rule = rules[0]
    assert.equal(rule.content, '动手前先给方案确认')
    assert.equal(rule.workspaceId, '/repo/a')
    assert.equal(rule.sessionId, 'sess-a')
    assert.equal(rule.status, 'staged', '模型汇总的候选只能进暂存,等用户采纳才生效')
    assert.equal(rule.stagedBy, 'model')
    assert.equal(rule.kind, 'rule')
    assert.equal(rule.importance, 6)
    assert.equal(rule.confidence, 0.7)
    assert.equal(Object.hasOwn(rule, 'evidence'), false, '新律法候选不写已废弃的 evidence 字段')
    assert.equal(rule.vectors, undefined, '行为律法不参与检索,不补向量')
    assert.deepEqual(rule.sourceCaptureIds, ['c_1', 'c_2'], '候选记录来源纪要,供硬遗忘级联撤销')
    assert.equal(rule.eventTime, iso(NOW - 2 * DAY), '沿用首个来源记录的时间')
    assert.equal(rule.createdAt, iso(NOW))
    assert.equal(rule.lastActiveAt, iso(NOW), '新候选活动时钟 = 生成时间')

    const audits = auditRows(env.store).filter((row) => row.kind === 'rule-candidate-staged')
    assert.equal(audits.length, 1)
    assert.ok(audits[0].detail.startsWith('/repo/a:'))
    assert.ok(audits[0].detail.includes('出现 2 次'))
    assert.ok(audits[0].detail.includes(rule.content))
  } finally {
    await env.store.close()
  }
})

test('律法重提:已有同义 active 律法只刷新 lastActiveAt 与来源,不重复暂存、不写 evidence', async () => {
  const env = await makeEnv()
  try {
    const old = iso(NOW - 120 * DAY)
    // 模拟旧数据仍带已废弃字段:重提刷新时也必须清掉,而不是原样续写。
    await env.store.memories.put('r_old', ruleRecord({
      id: 'r_old', workspaceId: '/repo/a', status: 'active', content: '动手前先给方案确认',
      createdAt: old, eventTime: old, lastActiveAt: old, evidence: [],
    }))
    await env.store.captures.put('c_1', captureRecord({
      id: 'c_1', content: '用户提到先给方案确认。', ruleHints: ['动手前先给方案确认'],
      createdAt: iso(NOW - 2 * DAY), updatedAt: iso(NOW - 2 * DAY),
    }))
    await env.store.captures.put('c_2', captureRecord({
      id: 'c_2', partIndex: 1, content: '用户又提到先给方案确认。', ruleHints: ['动手前先给方案确认'],
      createdAt: iso(NOW - DAY), updatedAt: iso(NOW - DAY),
    }))
    const cfg = testConfig()
    const result = await stageRuleCandidates({ store: env.store, cfg, audit: env.audit, logger: LOGGER, nowMs: NOW })
    assert.deepEqual(result, { created: 0, rejected: 0, skipped: 1 }, '已有同义律法 → 不重复建候选')

    const rule = env.store.memories.get('r_old')
    assert.equal(rule.lastActiveAt, iso(NOW), '再次提到刷新活动时钟')
    assert.equal(Object.hasOwn(rule, 'evidence'), false, '重提不写已废弃的 evidence 字段(不参与打分)')
    assert.equal(rule.status, 'active', '重提不改变状态')
    assert.deepEqual(rule.sourceCaptureIds, ['c_1', 'c_2'], '把新来源纪要并入既有律法')
    assert.equal(rule.content, '动手前先给方案确认')
    assert.equal(ruleRows(env.store).length, 1, '不新建第二条')
    assert.equal(auditRows(env.store).some((row) => row.kind === 'rule-candidate-staged'), false)
  } finally {
    await env.store.close()
  }
})

test('律法归档不复活:同工作区已忽略的 archived 律法挡住重提,不新建、不改状态、不刷活动时钟', async () => {
  const env = await makeEnv()
  try {
    await env.store.memories.put('r_archived', ruleRecord({
      id: 'r_archived', workspaceId: '/repo/a', status: 'archived', content: '提交信息写清原因',
      createdAt: OLD, eventTime: OLD, lastActiveAt: OLD,
    }))
    await env.store.captures.put('c_1', captureRecord({
      id: 'c_1', content: '用户提到提交信息写清原因。', ruleHints: ['提交信息写清原因'],
      createdAt: iso(NOW - 2 * DAY), updatedAt: iso(NOW - 2 * DAY),
    }))
    await env.store.captures.put('c_2', captureRecord({
      id: 'c_2', partIndex: 1, content: '用户再次提到提交信息写清原因。', ruleHints: ['提交信息写清原因'],
      createdAt: iso(NOW - DAY), updatedAt: iso(NOW - DAY),
    }))
    const cfg = testConfig()
    const result = await stageRuleCandidates({ store: env.store, cfg, audit: env.audit, logger: LOGGER, nowMs: NOW })
    assert.deepEqual(result, { created: 0, rejected: 0, skipped: 1 }, 'archived 是用户忽略过的,不重建也不复活')
    const rule = env.store.memories.get('r_archived')
    assert.equal(rule.status, 'archived')
    assert.equal(rule.lastActiveAt, OLD, '已忽略律法不被重提刷新')
    assert.equal(ruleRows(env.store).length, 1)
  } finally {
    await env.store.close()
  }
})

test('律法去重按工作区分桶:A 的 active/archived 同文律法不挡 B 的候选,也不被 B 的纪要刷新', async () => {
  const env = await makeEnv()
  try {
    const recentActive = iso(NOW - 10 * DAY)
    await env.store.memories.put('r_a_active', ruleRecord({
      id: 'r_a_active', workspaceId: '/repo/a', status: 'active', content: '先跑测试再提交',
      createdAt: OLD, eventTime: OLD, lastActiveAt: recentActive,
    }))
    await env.store.memories.put('r_a_archived', ruleRecord({
      id: 'r_a_archived', workspaceId: '/repo/a', status: 'archived', content: '提交信息写清原因',
      createdAt: OLD, eventTime: OLD, lastActiveAt: OLD,
    }))
    const b = (id, index, hint, daysAgo) => captureRecord({
      id, workspaceId: '/repo/b', workspaceLabel: 'b', partIndex: index,
      content: `B 工作区纪要提到:${hint}`, ruleHints: [hint],
      createdAt: iso(NOW - daysAgo * DAY), updatedAt: iso(NOW - daysAgo * DAY),
    })
    await env.store.captures.put('c_b1', b('c_b1', 0, '先跑测试再提交', 3))
    await env.store.captures.put('c_b2', b('c_b2', 1, '先跑测试再提交', 2))
    await env.store.captures.put('c_b3', b('c_b3', 2, '提交信息写清原因', 3))
    await env.store.captures.put('c_b4', b('c_b4', 3, '提交信息写清原因', 2))

    const cfg = testConfig()
    const result = await stageRuleCandidates({ store: env.store, cfg, audit: env.audit, logger: LOGGER, nowMs: NOW })
    assert.deepEqual(result, { created: 2, rejected: 0, skipped: 0 }, 'B 的两个习惯都应生成候选')

    const bRules = ruleRows(env.store).filter((row) => row.workspaceId === '/repo/b')
    assert.deepEqual(bRules.map((row) => row.content).sort(), ['先跑测试再提交', '提交信息写清原因'].sort())
    assert.ok(bRules.every((row) => row.status === 'staged'), 'B 的候选是暂存,等用户采纳')
    const aActive = env.store.memories.get('r_a_active')
    assert.equal(aActive.lastActiveAt, recentActive, 'A 的 active 律法不被 B 的纪要刷新')
    assert.equal(aActive.status, 'active')
    assert.equal(env.store.memories.get('r_a_archived').status, 'archived', 'A 已忽略的律法不被复活')
  } finally {
    await env.store.close()
  }
})

test('律法候选门槛:普通纪要只出现 1 次不生成;用户明说“记住这个习惯”的纪要按 2 次计', async () => {
  const env = await makeEnv()
  try {
    await env.store.captures.put('c_once', captureRecord({
      id: 'c_once', content: '用户提过一次提交前先跑测试。', ruleHints: ['提交前先跑测试'],
      createdAt: iso(NOW - DAY), updatedAt: iso(NOW - DAY),
    }))
    const cfg = testConfig()
    let result = await stageRuleCandidates({ store: env.store, cfg, audit: env.audit, logger: LOGGER, nowMs: NOW })
    assert.deepEqual(result, { created: 0, rejected: 0, skipped: 0 })
    assert.equal(ruleRows(env.store).length, 0, '1 次出现不够提候选')
    assert.equal(auditRows(env.store).filter((row) => row.kind === 'rule-candidate-staged').length, 0)

    await env.store.captures.put('c_explicit', captureRecord({
      id: 'c_explicit', partIndex: 1, content: '以后都这么写，记住这个习惯。', ruleHints: ['回答先给结论再解释'],
      createdAt: iso(NOW - DAY), updatedAt: iso(NOW - DAY),
    }))
    result = await stageRuleCandidates({ store: env.store, cfg, audit: env.audit, logger: LOGGER, nowMs: NOW })
    assert.deepEqual(result, { created: 1, rejected: 0, skipped: 0 }, '用户当场说记住这个习惯按 2 次计')
    const created = ruleRows(env.store)
    assert.equal(created.length, 1)
    assert.equal(created[0].content, '回答先给结论再解释')
    assert.equal(created[0].status, 'staged')
    assert.equal(created[0].sourceCaptureIds?.[0], 'c_explicit')
  } finally {
    await env.store.close()
  }
})

test('候选来源只剩会话纪要与既有律法:历史 event/pending 上的 ruleHints 不再产出候选', async () => {
  const env = await makeEnv()
  try {
    const records = [
      legacyRecord({ id: 'm_e1', kind: 'event', ruleHints: ['旧事件习惯'], eventTime: iso(NOW - 2 * DAY) }),
      legacyRecord({ id: 'm_e2', kind: 'event', ruleHints: ['旧事件习惯'], eventTime: iso(NOW - DAY) }),
      legacyRecord({ id: 'm_p1', kind: 'pending', ruleHints: ['旧未决习惯'], eventTime: iso(NOW - 2 * DAY) }),
      legacyRecord({ id: 'm_p2', kind: 'pending', ruleHints: ['旧未决习惯'], eventTime: iso(NOW - DAY) }),
    ]
    for (const record of records) await env.store.memories.put(record.id, record)
    const cfg = testConfig()
    const result = await stageRuleCandidates({ store: env.store, cfg, audit: env.audit, logger: LOGGER, nowMs: NOW })
    assert.deepEqual(result, { created: 0, rejected: 0, skipped: 0 })
    assert.equal(ruleRows(env.store).length, 0, '旧事件/未决即使带 ruleHints 也不再生成律法候选')
    assert.equal(auditRows(env.store).some((row) => row.kind === 'rule-candidate-staged'), false)
    // 纯函数同样按来源种类过滤。
    const pool = collectRuleCandidates({
      records: [...records, ...records.map((record) => ({ ...record, id: `${record.id}_dup` }))],
      workspaceId: '/repo/a',
    })
    assert.deepEqual(pool, [], 'collectRuleCandidates 只认 c_* 纪要或 kind=rule')
  } finally {
    await env.store.close()
  }
})
