/**
 * R22(§4.2/§5)查询增强的纯函数 + 检索口径单测。
 *
 * 端到端(注入消息/预算/写入不受影响)在 `test/pipeline-inject.test.mjs` 的 R22 用例;
 * 这里只锁三类容易回退的契约:
 *  1) 什么时候拼上一轮用户文本(短查询/指代词)、什么时候不拼(长查询/无历史);
 *  2) `turns.recentUserTexts` 只收用户文本,不混助手文本;
 *  3) 时间指代解析的边界(本地日界/周一起周/解析失败返回 null);
 *  4) `timeWindowLane`(时间窗候选与相关性 top N 的并集、去重、条数上限)。
 *
 * 2026-11-24 裁决后检索是**纯向量单路**:拼接出来的整句一次性进 `embedQuery`,
 * 不再有 `queryParts` 分段加权(那套随 BM25 关键词路一起删除)。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildInjectQuery, QUERY_CONTEXT_MAX_CHARS } from '../lib/inject.js'
import { TurnTracker } from '../lib/turns.js'
import { parseTimeReference } from '../lib/util.js'
import { createTestSearch as createSearch, lexicalEmbedder, lexicalVector, testConfig, withLexVectors } from './helpers.mjs'
import { createFrozenSearch, loadFrozen } from '../tools/eval-frozen.mjs'

const DAY_MS = 86_400_000

/** 夹具 embedder 实例:记录指纹与被测 search 用同一口径(`lex-test`)。 */
const embedder = lexicalEmbedder()

function memory(id, content, over = {}) {
  const iso = new Date().toISOString()
  const createdAt = over.createdAt ?? iso
  const eventTime = over.eventTime ?? createdAt
  return withLexVectors({
    id,
    content,
    kind: 'note',
    scope: over.scope ?? 'workspace',
    scopeId: over.scopeId ?? over.workspaceId ?? '/repo/a',
    title: over.title ?? content,
    scopeNote: '范围',
    blocks: [{ id: 'summary', role: 'summary', text: content }],
    topic: over.topic ?? id,
    sourceCaptureIds: [],
    revision: 1,
    vectorsRevision: 1,
    source: 'user',
    importance: 5,
    confidence: 0.9,
    eventTime,
    workspaceId: '/repo/a',
    workspaceLabel: 'a',
    sessionId: 's-x',
    evidence: [],
    status: 'active',
    createdAt,
    updatedAt: over.updatedAt ?? createdAt,
    ...over,
  }, embedder)
}

/** 本地时区的周一 00:00(与 util.parseTimeReference 的口径一致;测试自己算期望值,不偷实现)。 */
function localWeekStart(offsetWeeks = 0) {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offsetWeeks * 7)
  return d.getTime()
}

function createVectorSearch(config = {}) {
  const cfg = testConfig({
    coldStartMinLocal: 0,
    ...config,
  })
  const rankCfg = { ...cfg.decay, ...cfg.scoring }
  // 2026-11-24 裁决:向量路不可用就不召回,所以这些用例必须给可用 embedder(否则 search 返回 null)。
  // 夹具记录都带同一指纹的词袋向量(见本文件 memory()),与 embedder 的 `lex-test` 对齐。
  return { cfg, search: createSearch({ cfg, rankCfg, embedder, logger: { info: () => {} } }) }
}

test('R22 查询构造:短查询/指代词拼最近一轮用户文本,长查询与无历史退化(§4.2)', () => {
  const previous = ['项目统一用 pnpm 管理依赖']
  const short = buildInjectQuery('继续', previous)
  assert.equal(short.contextUsed, true)
  assert.equal(short.query, '继续\n项目统一用 pnpm 管理依赖', '拼接结果就是一段整句(换行连接)')
  assert.deepEqual(Object.keys(short).sort(), ['contextUsed', 'query'], '返回值只有整句 + 是否用了历史')

  // 指代词:即使不短也拼("那个"命中)
  const anaphora = buildInjectQuery('那个端口的配置到底写在哪个文件里', previous)
  assert.equal(anaphora.contextUsed, true)
  assert.equal(anaphora.query.includes('\n项目统一用 pnpm 管理依赖'), true)
  // 指代词清单覆盖:这个/那个/继续/然后/改成/它
  for (const word of ['这个', '那个', '继续', '然后', '改成', '它']) {
    assert.equal(buildInjectQuery(`随便说点什么吧${word}`, previous).contextUsed, true, word)
  }

  // 长查询且无指代:不拼接(上一轮噪声不许污染长查询)
  const long = buildInjectQuery('帮我看看程序运行起来为什么这么慢', previous)
  assert.equal(long.contextUsed, false)
  assert.equal(long.query, '帮我看看程序运行起来为什么这么慢')

  // “其它”里的“它”不是指代词,长查询不能因此误拼上一轮
  const other = buildInjectQuery('我想了解其它项目的部署方案和运行方式', previous)
  assert.equal(other.contextUsed, false)
  assert.equal(other.query, '我想了解其它项目的部署方案和运行方式')

  // 会话刚开始/进程刚起:没有历史 → 原查询
  assert.equal(buildInjectQuery('继续', []).contextUsed, false)
  assert.equal(buildInjectQuery('继续', ['', '   ']).contextUsed, false)
  // 当轮为空:沿用 no-query 语义,不构造任何查询
  assert.deepEqual(buildInjectQuery('   ', previous), { query: '', contextUsed: false })

  // 上一轮截到 200 字符
  const longPrevious = ['x'.repeat(500)]
  const truncated = buildInjectQuery('继续', longPrevious)
  assert.equal(truncated.contextUsed, true)
  assert.equal(truncated.query.length, '继续'.length + 1 + QUERY_CONTEXT_MAX_CHARS, '上一轮只保留 200 字符')
})

test('R22 recentUserTexts:只收用户文本;recentTexts 仍保持用户+助手混排(§3.0/§4.2)', () => {
  const tracker = new TurnTracker()
  const session = { id: 's-r22', header: { id: 's-r22', cwd: '/repo/a' }, requestHeader: () => ({ config: {} }) }
  const userEvent = (turn, seq, text) => ({
    type: 'user/message',
    seq,
    time: Date.now(),
    data: { id: `u${turn}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } },
  })
  const assistantEvent = (turn, seq, text) => ({
    type: 'assistant/message',
    seq,
    time: Date.now(),
    data: { turn, message: { id: `a${turn}`, role: 'assistant', content: [{ type: 'text', text }] } },
  })
  const endEvent = (turn, seq) => ({ type: 'turn/end', seq, time: Date.now(), data: { turn, reason: { kind: 'completed' } } })
  tracker.onEvent(session, { type: 'turn/start', seq: 0, time: Date.now(), data: { turn: 1 } })
  tracker.onEvent(session, userEvent(1, 1, '第一轮用户'))
  tracker.onEvent(session, assistantEvent(1, 2, '第一轮助手'))
  tracker.onEvent(session, endEvent(1, 3))
  tracker.onEvent(session, { type: 'turn/start', seq: 10, time: Date.now(), data: { turn: 2 } })
  tracker.onEvent(session, userEvent(2, 11, '第二轮用户'))
  tracker.onEvent(session, assistantEvent(2, 12, '第二轮助手'))
  tracker.onEvent(session, endEvent(2, 13))

  assert.deepEqual(tracker.recentUserTexts('s-r22', 1), ['第二轮用户'])
  assert.deepEqual(tracker.recentUserTexts('s-r22', 2), ['第一轮用户', '第二轮用户'])
  assert.deepEqual(tracker.recentUserTexts('missing', 1), [])
  // 旧视图必须保持不变:entity 加权仍把助手提及算进去
  assert.deepEqual(tracker.recentTexts('s-r22', 1), ['第二轮用户', '第二轮助手'])
})

test('R22 时间指代:本地日界/周一为一周起点;认不出返回 null 且不抛错(§4.2)', () => {
  const now = new Date(2026, 10, 18, 10, 30, 0).getTime() // 2026-11-18 周三
  const day = (offset) => {
    const d = new Date(now)
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() + offset)
    return d.getTime()
  }
  const weekStartAt = (offsetWeeks) => {
    const d = new Date(now)
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offsetWeeks * 7)
    return d.getTime()
  }
  const assertWindow = (label, spec, from, to) => {
    assert.deepEqual(parseTimeReference(spec, now), { from, to }, `${label}(${spec})`)
  }
  assertWindow('昨天', '昨天说的端口', day(-1), day(0) - 1)
  assertWindow('前天', '前天下午', day(-2), day(-1) - 1)
  assertWindow('今天', '今天上午', day(0), day(1) - 1)
  // 上周 = 11/09(周一)..11/15(周日);上周五 = 11/13 整日
  assertWindow('上周', '上周说的端口', weekStartAt(-1), weekStartAt(0) - 1)
  assertWindow('上周五', '上周五讨论的', weekStartAt(-1) + 4 * DAY_MS, weekStartAt(-1) + 5 * DAY_MS - 1)
  // 上个月 = 2026-10-01..2026-10-31;上上个月 = 2026-09
  assertWindow('上个月', '上个月的报表', new Date(2026, 9, 1).getTime(), new Date(2026, 10, 1).getTime() - 1)
  assertWindow('上上个月', '上上个月的事', new Date(2026, 8, 1).getTime(), new Date(2026, 9, 1).getTime() - 1)
  // 去年 = 2025 全年
  assertWindow('去年', '去年的计划', new Date(2025, 0, 1).getTime(), new Date(2026, 0, 1).getTime() - 1)
  // 最近三天 = 滚动 3×24h(到 now,不是三个日历日)
  assertWindow('最近三天', '最近三天发生的事', now - 3 * DAY_MS, now)
  assertWindow('三天前', '三天前的会议', day(-3), day(-2) - 1)

  // 认不出/非法输入一律 null,不抛错(退化为原查询)
  assert.equal(parseTimeReference('上个季度我们聊过什么', now), null)
  assert.equal(parseTimeReference('随便聊聊', now), null)
  assert.equal(parseTimeReference('', now), null)
  assert.equal(parseTimeReference(undefined, now), null)
  assert.equal(parseTimeReference('最近零天', now), null)
})

test('R22 检索口径:拼接后的整句一次性进 embed(没有分段加权)', async () => {
  // 2026-11-24 裁决:纯向量单路。拼接出来的整句就是 embedQuery 的输入——
  // 若有人把 queryParts 分段加权加回来,embedQuery 会收到两次(或收到不含历史的当轮段),这条会红。
  const calls = []
  const recording = {
    model: embedder.model,
    available: async () => true,
    embedQuery: async (text) => { calls.push(text); return lexicalVector(text) },
    embedChunks: async (text) => [{ text, embedding: lexicalVector(text) }],
  }
  const cfg = testConfig({
    coldStartMinLocal: 0,
    relevanceGate: { enabled: false },
  })
  const search = createSearch({ cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, embedder: recording, logger: { info: () => {} } })
  search.rebuild([memory('m_prev', '项目统一用 pnpm 管理依赖')], [])
  const current = { workspaceId: '/repo/a', sessionId: 's1' }
  const enhanced = buildInjectQuery('继续', ['项目统一用 pnpm 管理依赖'])
  assert.equal(enhanced.contextUsed, true)
  const hits = await search.search({ query: enhanced.query, current, purpose: 'inject', limit: 5 })
  assert.deepEqual(calls, ['继续\n项目统一用 pnpm 管理依赖'], 'embedQuery 只收到拼接后的整句,且只调用一次')
  assert.deepEqual(hits.map((h) => h.id), ['m_prev'], '整句进向量检索 → 命中上一轮话题')

  // 对照组:只拿当轮的"继续"去查,cos 为 0,召不回任何东西(证明拼接真的改变了检索)。
  calls.length = 0
  const baseOnly = await search.search({ query: '继续', current, purpose: 'inject', limit: 5 })
  assert.deepEqual(calls, ['继续'], '对照组:输入就是当轮文本')
  assert.deepEqual(baseOnly.map((h) => h.id), [], '单靠"继续"召不回上一轮话题')
})

test('R22 search.timeWindowLane:时间窗候选与相关性结果并集、去重、受 limit 约束(§4.2/§5)', async () => {
  const { search } = createVectorSearch({ relevanceGate: { enabled: false } })
  const weekStart = localWeekStart(-1)
  const inWindow = (offsetDays) => new Date(weekStart + offsetDays * DAY_MS).toISOString()
  search.rebuild([
    memory('m_recent', '端口号 8080 端口配置', { eventTime: new Date().toISOString() }),
    memory('m_week1', '端口号 9090 端口配置', { eventTime: inWindow(1) }),
    memory('m_week2', '端口号 7070 端口配置', { eventTime: inWindow(2) }),
    memory('m_old', '端口号 6060 端口配置', { eventTime: new Date(weekStart - 20 * DAY_MS).toISOString() }),
  ], [])
  const current = { workspaceId: '/repo/a', sessionId: 's1' }
  const plain = await search.search({ query: '端口配置', current, purpose: 'inject', limit: 2 })
  const union = await search.search({
    query: '端口配置',
    current,
    purpose: 'inject',
    limit: 2,
    timeWindowLane: { from: weekStart, to: localWeekStart(0) - 1 },
  })
  assert.equal(plain.length, 2)
  assert.equal(union.length, 2, '并集不得突破 limit(injectMaxItems)')
  const ids = union.map((h) => h.id)
  assert.deepEqual(ids.slice(0, 2).sort(), ['m_week1', 'm_week2'].sort(), '时间窗命中优先且只剩窗内条目')
  assert.ok(!ids.includes('m_recent') && !ids.includes('m_old'), '窗外与更早条目被 limit 截掉')
  assert.equal(new Set(ids).size, ids.length, '按 id 去重')
})

test('R22 追问评估(冻结集,不改冻结数据):上一轮问题 + "继续" 能找回目标,单独 "继续" 找不到', async () => {
  // 口径:这条测的是**查询增强(追问)能不能把目标找回检索结果**,用 recall 口径。
  // 不用 inject 口径的原因(实测,冻结集 + 词袋替身):拼接后的查询很长,词袋 cos 被摊薄,
  // 大多数目标过不了注入闸门 soloCos=0.55(R@5 18/37);那是**准入**的取舍,由
  // search.test.mjs 的闸门用例与 tools/eval-frozen.mjs 的注入口径指标各自负责。
  const frozen = loadFrozen('frozen-v2')
  const { cfg, search } = createFrozenSearch(frozen)
  search.rebuild(frozen.memories, frozen.hot)
  const positives = frozen.queries.filter((q) => (q.targets ?? []).length > 0)
  assert.ok(positives.length >= 30, `正例太少: ${positives.length}`)
  let baselineAt5 = 0
  let followAt5 = 0
  let followAt1 = 0
  for (const q of positives) {
    const current = q.current ?? frozen.current
    const base = await search.search({ query: '继续', nowMs: frozen.nowMs, current, purpose: 'recall', limit: cfg.injectMaxItems })
    const baseIds = (base ?? []).map((h) => h.id)
    if (q.targets.some((id) => baseIds.slice(0, 5).includes(id))) baselineAt5 += 1
    const context = String(q.query).slice(0, QUERY_CONTEXT_MAX_CHARS)
    const enhanced = buildInjectQuery('继续', [context])
    assert.equal(enhanced.contextUsed, true)
    const follow = await search.search({
      query: enhanced.query,
      nowMs: frozen.nowMs,
      current,
      purpose: 'recall',
      limit: cfg.injectMaxItems,
    })
    const ids = (follow ?? []).map((h) => h.id)
    if (q.targets.some((id) => ids.slice(0, 5).includes(id))) followAt5 += 1
    if (q.targets.some((id) => ids.slice(0, 1).includes(id))) followAt1 += 1
  }
  const ratio = (n) => n / positives.length
  assert.equal(baselineAt5, 0, `单独"继续"不该凭空命中目标(实际 ${baselineAt5}/${positives.length})`)
  assert.ok(ratio(followAt5) >= 0.95, `追问 R@5 过低: ${followAt5}/${positives.length}`)
  assert.ok(ratio(followAt1) >= 0.8, `追问 R@1 过低: ${followAt1}/${positives.length}`)
})
