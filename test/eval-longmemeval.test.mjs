import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Config } from '../lib/config.js'
import { resolveConfig } from '../lib/compat.js'
import { chunkText, cosine } from '../lib/embed.js'
import {
  BINARY_CACHE_MAGIC, buildTurnRecords, categoryOf, createBinaryEmbeddingCache, createEmbeddingCache, evaluationConfig,
  latestEvidenceSessions, loadCheckpointRows, parseLongMemDate, runLongMemEval, selectInstances, stratifiedSplit, validateInstance,
} from '../tools/eval-longmemeval.mjs'

function normalized(values) {
  const length = Math.hypot(...values)
  return values.map((value) => value / length)
}

const VEC = {
  ANSWER_OLD: normalized([0.8, 0.6, 0]),
  ANSWER_NEW: normalized([1, 0, 0]),
  STALE_OLD: normalized([1, 0, 0]),
  STALE_NEW: normalized([0.4, 0.916515, 0]),
  MULTI_A: normalized([1, 0, 0]),
  MULTI_B: normalized([0.9, 0.43589, 0]),
  MISS_EV: normalized([0.4, 0.916515, 0]),
  ABS_NOISE: normalized([1, 0, 0]),
  CLEAN_NOISE: normalized([-1, 0, 0]),
}

function fakeVector(text) {
  const queryMarkers = { QUERY_KU: [1, 0, 0], STALE_QUERY: [1, 0, 0], MULTI_QUERY: [1, 0, 0], MISS_QUERY: [1, 0, 0], ABS_QUERY: [1, 0, 0], CLEAN_QUERY: [1, 0, 0] }
  for (const [marker, vector] of Object.entries({ ...VEC, ...queryMarkers })) {
    if (text.includes(marker)) return vector
  }
  return [0, 0, 1]
}

function fakeEmbedder() {
  return {
    model: 'fake-eval-model',
    async available() { return true },
    async embedChunks(text) { return [{ text, embedding: fakeVector(text) }] },
    async embedQuery(text) { return fakeVector(text) },
    lastFailure: () => '',
  }
}

/** 测试用重排替身:按同一条假向量几何给 doc 打余弦分(指标夹具的"理想重排")。 */
function fakeReranker() {
  return {
    isReady: () => true,
    describe: () => ({ status: 'ready', failure: '', modelPath: '/fake/eval-reranker.gguf' }),
    lastFailure: () => '',
    rank: async (query, docs) => ({
      scores: docs.map((doc) => {
        const q = fakeVector(query)
        const d = fakeVector(doc)
        return cosine(q, d)
      }),
      elapsedMs: 1,
    }),
  }
}

/** 重排是必需组件:评估夹具显式提供已就绪模型路径与替身。 */
function rerankReadyConfig(base, injectMaxItems = base.injectMaxItems) {
  return {
    ...base,
    injectMaxItems,
    rerank: { ...base.rerank, enabled: true, modelPath: '/fake/eval-reranker.gguf' },
  }
}

function turn(role, content, hasAnswer = false) {
  return { role, content, ...(hasAnswer ? { has_answer: true } : {}) }
}

function instance(id, type, question, answerSessionIds, dates, sessions) {
  return {
    question_id: id, question_type: type, question, question_date: dates.at(-1),
    answer_session_ids: answerSessionIds,
    haystack_session_ids: sessions.map((_, index) => `${id}_s${index + 1}`),
    haystack_dates: dates,
    haystack_sessions: sessions,
  }
}

function fixture() {
  const old = '2023/05/01 (Mon) 10:00'
  const newer = '2023/05/02 (Tue) 10:00'
  return [
    instance('q_ku', 'knowledge-update', 'QUERY_KU', ['q_ku_s2', 'q_ku_s1'], [old, newer], [
      [turn('user', 'ANSWER_OLD', true), turn('assistant', '\u200b   ')],
      [turn('assistant', 'ANSWER_NEW', true)],
    ]),
    instance('q_stale', 'knowledge-update', 'STALE_QUERY', ['q_stale_s1', 'q_stale_s2'], ['2023/06/01 (Thu) 10:00', '2023/06/02 (Fri) 10:00'], [
      [turn('user', 'STALE_OLD', true)],
      [turn('assistant', 'STALE_NEW', true)],
    ]),
    instance('q_multi', 'multi-session', 'MULTI_QUERY', ['q_multi_s1', 'q_multi_s2'], ['2023/07/01 (Sat) 10:00', '2023/07/02 (Sun) 10:00'], [
      [turn('user', 'MULTI_A', true)],
      [turn('user', 'MULTI_B', true)],
    ]),
    instance('q_miss', 'single-session-user', 'MISS_QUERY', ['q_miss_s1'], ['2023/08/01 (Mon) 10:00'], [
      [turn('user', 'MISS_EV', true)],
    ]),
    instance('q_abs', 'single-session-user', 'ABS_QUERY', [], ['2023/09/01 (Tue) 10:00'], [
      [turn('user', 'ABS_NOISE')],
    ]),
    instance('q_clean_abs', 'single-session-user', 'CLEAN_QUERY', [], ['2023/09/02 (Wed) 10:00'], [
      [turn('user', 'CLEAN_NOISE')],
    ]),
  ]
}

test('LongMemEval 数据日期、拒答分类、校验与分层抽样的确定性', () => {
  const base = resolveConfig(Config['~standard'].validate(undefined).value)
  const evalCfg = evaluationConfig(base, { modelPath: 'C:\\models\\bge-m3.gguf', modelId: 'bge-m3-Q8_0.gguf', cpu: true })
  assert.equal(evalCfg.chunkPlainMaxChars, 1000, '读侧分块上限必须压到模型上下文能装下的长度')
  assert.equal(evalCfg.chunkSize, base.chunkSize)
  assert.equal(evalCfg.semanticSearch.timeoutMs, 30_000)
  assert.equal(evalCfg.semanticSearch.localGpu, false)
  assert.equal(base.chunkPlainMaxChars > 1000, true, '不改动默认配置对象')
  const a = parseLongMemDate('2023/05/01 (Mon) 10:00')
  const b = parseLongMemDate('2023/05/02 (Tue) 10:00')
  assert.equal(b.ms - a.ms, 86_400_000)
  assert.equal(categoryOf({ question_id: 'abc_abs', question_type: 'temporal-reasoning' }), 'abstention')
  assert.equal(categoryOf({ question_id: 'abc', question_type: 'knowledge-update' }), 'knowledge-update')
  assert.throws(() => parseLongMemDate('not-a-date'), /无法解析/)
  assert.throws(() => validateInstance({ question_id: 'x', question: 'q', question_date: 'bad' }), /无法解析/)
  const all = fixture()
  const picked = selectInstances(all, { limit: 4 }).map((item) => item.question_id)
  // 类内按 id 排：knowledge-update 的 q_ku 排在 q_stale 前；只有 4 类有题，首轮各取 1 题。
  assert.deepEqual(picked, ['q_miss', 'q_ku', 'q_multi', 'q_abs'])
  assert.deepEqual(selectInstances(all, { limit: 4 }), selectInstances([...all].reverse(), { limit: 4 }), '数据输入顺序不影响抽样')
  assert.deepEqual(selectInstances(all, { ids: ['q_abs', 'q_multi'] }).map((item) => item.question_id), ['q_abs', 'q_multi'])
  assert.throws(() => selectInstances(all, { ids: ['missing'] }), /找不到指定题目/)
  assert.equal(selectInstances(all, { limit: 0 }).length, all.length, 'limit=0 是全量')
})

test('LongMemEval 回合建库建成现行主题笔记且不把证据标签写进记录，最新证据按日期而非数组顺序', async () => {
  const item = fixture()[0]
  assert.deepEqual([...latestEvidenceSessions(item)], ['q_ku_s2'], 'answer_session_ids 倒序时仍按日期取最新')
  const built = await buildTurnRecords(item, { embedder: fakeEmbedder(), nowIso: '2026-12-17T00:00:00.000Z' })
  assert.equal(built.records.length, 2)
  const first = built.records[0]
  assert.equal(first.kind, 'note', '旧式 event 已退役,评估回合必须建成现行主题笔记')
  assert.equal(first.scope, 'workspace')
  assert.equal(first.status, 'active')
  assert.equal(first.hidden, undefined)
  assert.equal(first.title.length > 0, true)
  assert.equal(first.content.includes('ANSWER_OLD'), true, '正文仍是原始回合内容')
  assert.equal(first.updatedAt, first.createdAt, '更新时间和会话时间一致')
  assert.equal(first.revision, first.vectorsRevision, '向量版本戳与笔记 revision 一致,否则检索会当成缺向量')
  assert.equal(Object.hasOwn(first, 'evidence'), false, '现行笔记不再写已废弃的 evidence 字段')
  assert.equal(first.workspaceId, 'longmemeval:q_ku')
  assert.equal(first.scopeId, 'longmemeval:q_ku')
  assert.equal(first.sessionId, 'q_ku_s1')
  assert.equal(first.vectors['fake-eval-model'].dim, 3)
  assert.equal('hasAnswer' in first, false)
  assert.equal('has_answer' in first, false)
  assert.equal(first.content.includes('ANSWER_OLD'), true, '原始回合正文必须保留')
  assert.deepEqual([...built.meta.values()].map((m) => m.hasAnswer), [true, true], '证据标签只在打分元数据里')
})

test('LongMemEval 记忆读侧基线：真实调用检索闸门，分项报告召回/更新/拒答且口径可辨', async () => {
  const base = resolveConfig(Config['~standard'].validate(undefined).value)
  const cfg = rerankReadyConfig(base, 5)
  const report = await runLongMemEval({
    instances: fixture(), embedder: fakeEmbedder(), reranker: fakeReranker(), cfg, nowIso: '2026-12-17T00:00:00.000Z',
  })
  assert.equal(report.schema, 'dsh-memory/longmemeval-memory-read-v1')
  assert.match(report.scope.layer, /不是官方 QA/)
  assert.match(report.scope.ingestion, /不用 LLM 提炼/)
  assert.deepEqual(report.settings.gate, { enabled: true, kind: 'rerank', threshold: 0.001 }, '唯一门槛是重排分 0.001;没有旧余弦闸门')
  assert.equal(report.settings.rerank.required, true)
  assert.equal('relevanceGate' in report.settings, false)
  assert.equal('vectorMinScore' in report.settings, false)
  assert.equal(report.selection.evaluated, 6)

  const o = report.overall
  assert.equal(o.count, 4, '有证据正例 4 题，应拒答题单列')
  assert.equal(o.evidenceSessionRecallAt1, 1, '重排分 > 0.001 的候选全部保留并按重排分排序')
  assert.equal(o.evidenceSessionRecallAtKAny, 1)
  assert.equal(o.evidenceSessionRecallAtKAll, 1)
  assert.equal(o.evidenceSessionMrr, 1)
  assert.equal(o.evidenceTurnHitAtK, 1)
  assert.equal(o.avgInjected, 1.75, '不再用余弦 0.55 档筛掉中等重排分候选')
  assert.deepEqual(o.rawVectorTopK, {
    evidenceSessionRecallAt1: 1, evidenceSessionRecallAtKAny: 1, evidenceSessionRecallAtKAll: 1,
    evidenceSessionMrr: 1, avgHits: 1.75,
  })
  assert.deepEqual(o.missedEvidenceSessionAttribution, {
    rerankUnavailable: 0, belowInjectThreshold: 0, rankedOrCut: 0,
  })

  assert.equal(report.byCategory['knowledge-update'].count, 2)
  assert.equal(report.byCategory['knowledge-update'].evidenceSessionRecallAtKAll, 1)
  assert.equal(report.byCategory['multi-session'].evidenceSessionRecallAtKAll, 1)
  assert.equal(report.byCategory['single-session-user'].evidenceSessionRecallAtKAny, 1)
  assert.deepEqual(report.knowledgeUpdate, {
    count: 2, latestEvidenceInjected: 2, olderEvidenceOnly: 0,
    note: '最新证据=按 haystack 日期最晚的 answer_session_ids；olderEvidenceOnly=只命中旧证据而没命中最新证据(可能被过时信息带偏)',
  })
  assert.deepEqual(report.abstention, {
    count: 2, injectedAny: 1, cleanAbstentionRate: 0.5,
    note: '不可回答题若插件仍返回任意命中，记为 injectedAny；不代表回答模型一定答错',
  })

  const stale = report.rows.find((row) => row.questionId === 'q_stale')
  assert.deepEqual(stale.hits.map((hit) => hit.sessionId).sort(), ['q_stale_s1', 'q_stale_s2'], '重排分都 > 0.001,不再有第二套余弦门槛拦新证据')
  assert.equal(stale.olderEvidenceOnly, false)
  assert.equal(stale.latestEvidenceInjected, true)
  const miss = report.rows.find((row) => row.questionId === 'q_miss')
  assert.equal(miss.hits.length, 1)
  assert.equal(miss.miss, null)
  assert.equal(miss.targetBestCos, 0.4)
  assert.equal(miss.rawVector.any, true, '纯余弦对照也能看到 0.4 的证据')
  assert.equal(report.rows.find((row) => row.questionId === 'q_abs').injectedAny, true)
  assert.equal(report.rows.find((row) => row.questionId === 'q_clean_abs').injectedAny, false)
})

test('LongMemEval 报告单列重排阈值拦截与真实模型调用，不归入排序/截断失手', async () => {
  const base = resolveConfig(Config['~standard'].validate(undefined).value)
  const cfg = rerankReadyConfig(base)
  const target = fixture().find((item) => item.question_id === 'q_ku')
  let rankCalls = 0
  const reranker = {
    isReady: () => true,
    rank: async (_query, docs) => {
      rankCalls += 1
      return { scores: docs.map(() => 0.0005), elapsedMs: 2 }
    },
  }
  const report = await runLongMemEval({
    instances: [target], embedder: fakeEmbedder(), cfg, reranker, nowIso: '2026-12-19T00:00:00.000Z',
  })
  const row = report.rows[0]
  assert.equal(rankCalls, 1)
  assert.deepEqual(row.hits, [], '最低重排分低于 0.001，整题零命中')
  assert.equal(row.miss, 'below-inject-threshold')
  assert.equal(row.searchDiagnostics.rerank.reason, 'inject-threshold')
  assert.equal(row.searchDiagnostics.rerank.modelCalled, true)
  assert.equal(report.rerank.applied, 1)
  assert.equal(report.rerank.notApplied, 0)
  assert.equal(report.rerank.modelCalled, 1)
  assert.equal(report.rerank.thresholdBlocked, 1)
  assert.equal(report.rerank.zeroCandidates, 0)
  assert.equal(report.overall.evidenceSessionRecallAtKAny, 0)
  assert.equal(report.overall.missedEvidenceSessionAttribution.belowInjectThreshold, 1)
  assert.equal(report.overall.missedEvidenceSessionAttribution.rankedOrCut, 0)

  const resumed = await runLongMemEval({
    instances: [target], embedder: fakeEmbedder(), cfg, reranker, initialRows: report.rows, nowIso: '2026-12-19T00:00:00.000Z',
  })
  assert.equal(resumed.rerank.thresholdBlocked, 1, '断点续跑也计入阈值拦截摘要')
  assert.equal(resumed.rerank.modelCalled, 1, '续跑摘要来自已有行，不丢统计')

  const timedOut = await runLongMemEval({
    instances: [target], embedder: fakeEmbedder(), cfg,
    reranker: { isReady: () => true, rank: async () => null },
    nowIso: '2026-12-19T00:00:00.000Z',
  })
  assert.equal(timedOut.rerank.applied, 0)
  assert.equal(timedOut.rerank.notApplied, 1)
  assert.equal(timedOut.rerank.modelCalled, 1, '发起后超时/失败也算实际模型调用，不能显示调用0次')
  assert.equal(timedOut.rows[0].hits.length, 0, '重排失败本轮零命中,不退回余弦')
  assert.equal(timedOut.rows[0].searchDiagnostics.unavailable.code, 'rerank-failed')
  assert.equal(timedOut.overall.missedEvidenceSessionAttribution.rerankUnavailable, 1)
})

test('LongMemEval 评估器不把无向量/空题静默评成通过', async () => {
  const cfg = resolveConfig(Config['~standard'].validate(undefined).value)
  const broken = {
    ...fakeEmbedder(), model: 'broken',
    async embedChunks() { return undefined },
    lastFailure: () => '模拟推理失败',
  }
  await assert.rejects(() => runLongMemEval({ instances: [fixture()[0]], embedder: broken, cfg }), /embedding 不可用\(模拟推理失败\)/)
  await assert.rejects(() => runLongMemEval({ instances: [], embedder: fakeEmbedder(), cfg }), /没有可评估题目/)
  await assert.rejects(() => runLongMemEval({ instances: [{ question_id: 'bad' }], embedder: fakeEmbedder(), cfg }), /缺少 question/)
})

test('LongMemEval 可选嵌入缓存只落向量不落原文，重载后不重复调用模型', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lme-cache-'))
  const path = join(dir, 'cache.json')
  const chunkCfg = { chunkPlainMaxChars: 10, chunkSize: 4, chunkOverlap: 1 }
  const original = 'abcdefghijklmnopqrst'
  try {
    let firstCalls = 0
    const firstBase = {
      model: 'cache-model',
      async embedChunks(text) {
        return chunkText(text, chunkCfg).map((piece) => ({ text: piece, embedding: [firstCalls++, 1, 2] }))
      },
    }
    const first = await createEmbeddingCache(path, 'cache-model|', chunkCfg)
    const written = await first.wrap(firstBase).embedChunks(original)
    assert.equal(written.length, 7)
    assert.equal(firstCalls, 7)
    await first.flush()
    const rawCache = await readFile(path, 'utf8')
    assert.equal(rawCache.includes(original), false, '缓存文件不得含原始正文')
    assert.equal(rawCache.includes('abcdef'), false, '缓存文件不得含分段正文')

    let secondCalls = 0
    const secondBase = { model: 'cache-model', async embedChunks() { secondCalls += 1; throw new Error('不应重调模型') } }
    const second = await createEmbeddingCache(path, 'cache-model|', chunkCfg)
    const loaded = await second.wrap(secondBase).embedChunks(original)
    assert.deepEqual(loaded, written)
    assert.equal(secondCalls, 0)

    const other = await createEmbeddingCache(path, 'other-model|', chunkCfg)
    await assert.rejects(() => other.wrap(secondBase).embedChunks(original), /不应重调模型/, '模型/分块配置指纹不同不得命中')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('LongMemEval 断点续跑不重算已完成题，汇总与一次跑完一致，残缺末行会重做', async () => {
  const base = resolveConfig(Config['~standard'].validate(undefined).value)
  const cfg = rerankReadyConfig(base, 5)
  const all = fixture()
  const savedRows = []
  await runLongMemEval({
    instances: all.slice(0, 2), embedder: fakeEmbedder(), cfg, reranker: fakeReranker(),
    onRow: (row) => { savedRows.push(row) },
  })
  assert.equal(savedRows.length, 2)
  const skipDone = {
    ...fakeEmbedder(),
    async embedChunks(text) {
      if (text.includes('ANSWER_OLD') || text.includes('STALE_OLD')) throw new Error('不应重算断点已完成题')
      return fakeEmbedder().embedChunks(text)
    },
  }
  const resumed = await runLongMemEval({ instances: all, embedder: skipDone, cfg, reranker: fakeReranker(), initialRows: savedRows })
  const full = await runLongMemEval({ instances: all, embedder: fakeEmbedder(), cfg, reranker: fakeReranker(), initialRows: savedRows })
  assert.equal(resumed.selection.resumed, 2)
  // 重排诊断里的 waitMs 是当轮共享预算剩余(实际耗时),断点重算必然可能差 1ms;比较时剔除。
  const stableRows = (rows) => rows.map((row) => {
    const copy = structuredClone(row)
    if (copy.searchDiagnostics?.rerank) delete copy.searchDiagnostics.rerank.waitMs
    return copy
  })
  assert.deepEqual(stableRows(resumed.rows), stableRows(full.rows))
  assert.deepEqual(resumed.byCategory, full.byCategory)
  assert.deepEqual(resumed.overall, full.overall)
  assert.deepEqual(resumed.knowledgeUpdate, full.knowledgeUpdate)
  assert.deepEqual(resumed.abstention, full.abstention)

  const dir = await mkdtemp(join(tmpdir(), 'dsh-lme-checkpoint-'))
  try {
    const path = join(dir, 'rows.jsonl')
    const first = JSON.stringify(savedRows[0])
    await writeFile(path, `${first}\n{"truncated":`, 'utf8')
    assert.deepEqual(await loadCheckpointRows(path), [savedRows[0]], '残缺的最后一行不应污染断点')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('LongMemEval 开发/保留分层切分确定、互斥、完整，输入顺序不变', () => {
  const many = Array.from({ length: 100 }, (_, i) => ({
    question_id: i % 2 === 0 ? `q_${i}_abs` : `q_${i}`,
    question_type: i % 2 === 0 ? 'abstention' : 'knowledge-update',
  }))
  const split = stratifiedSplit(many)
  assert.equal(split.dev.size + split.holdout.size, many.length)
  assert.equal([...split.dev].filter((id) => split.holdout.has(id)).length, 0)
  assert.equal(split.dev.size, 70)
  assert.equal(split.holdout.size, 30)
  const reversed = stratifiedSplit([...many].reverse())
  assert.deepEqual([...split.dev].sort(), [...reversed.dev].sort())
  assert.deepEqual([...split.holdout].sort(), [...reversed.holdout].sort())
  const otherSalt = stratifiedSplit(many, { salt: 'another-locked-split' })
  assert.notDeepEqual([...split.dev].sort(), [...otherSalt.dev].sort(), '换盐必须换切分，防止偷懒忽略盐值')
  assert.equal(otherSalt.dev.size, 70)
  assert.throws(() => stratifiedSplit(many, { ratio: 0 }), /切分比例/)
})

test('LongMemEval 二进制嵌入缓存只存哈希与 Float32 向量，重载和残缺尾部截断后可续用', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lme-bincache-'))
  try {
    const path = join(dir, 'emb.bin')
    const chunkCfg = { chunkPlainMaxChars: 1000, chunkSize: 1000, chunkOverlap: 100 }
    const prefix = 'fake|1024|1000|1000|100|'
    const secret = 'SECRET_TEXT_SHOULD_NOT_APPEAR '
    const longText = secret.repeat(100)
    const vec = [0.25, -1.5, 3]
    let calls = 0
    const base = {
      model: 'fake', available: () => true, embedQuery: async () => vec, lastFailure: () => '',
      async embedChunks(text) {
        calls += 1
        return chunkText(text, chunkCfg).map((piece) => ({ text: piece, embedding: vec }))
      },
    }
    const cache = await createBinaryEmbeddingCache(path, prefix, chunkCfg)
    const wrapped = cache.wrap(base)
    const fresh = await wrapped.embedChunks(longText)
    assert.ok(fresh.length > 1)
    await cache.flush()
    assert.equal(calls, 1)
    const raw = await readFile(path)
    assert.ok(raw.subarray(0, BINARY_CACHE_MAGIC.length).equals(BINARY_CACHE_MAGIC))
    assert.equal(raw.includes(Buffer.from(secret)), false, '缓存文件不得包含原始正文')

    const refusing = { ...base, async embedChunks() { throw new Error('缓存命中时不应调用模型') } }
    const reopened = await createBinaryEmbeddingCache(path, prefix, chunkCfg)
    const cached = await reopened.wrap(refusing).embedChunks(longText)
    assert.equal(cached.length, fresh.length)
    for (const chunk of cached) {
      assert.equal(chunk.embedding.length, vec.length)
      for (let i = 0; i < vec.length; i++) assert.ok(Math.abs(chunk.embedding[i] - vec[i]) < 1e-6)
    }
    assert.ok(Math.abs(cosine(cached[0].embedding, vec) - 1) < 1e-6, '数值 typed array 必须能直接参与向量余弦')
    await assert.rejects(
      () => createBinaryEmbeddingCache(path, 'other|1024|1000|1000|100|', chunkCfg).then((other) => other.wrap(refusing).embedChunks(longText)),
      /缓存命中时不应调用模型/,
    )

    const goodLength = raw.length
    await writeFile(path, Buffer.concat([raw, Buffer.from('garbage-tail')]))
    const afterTail = await createBinaryEmbeddingCache(path, prefix, chunkCfg)
    assert.equal((await readFile(path)).length, goodLength, '残缺尾部必须截到最后一条完整记录')
    const extraText = `${secret}EXTRA`
    await afterTail.wrap(base).embedChunks(extraText)
    assert.equal(calls, 2)
    await afterTail.flush()
    const both = await createBinaryEmbeddingCache(path, prefix, chunkCfg)
    assert.equal((await both.wrap(refusing).embedChunks(longText)).length, fresh.length)
    assert.equal((await both.wrap(refusing).embedChunks(extraText)).length, chunkText(extraText, chunkCfg).length)

    const bad = join(dir, 'bad.bin')
    await writeFile(bad, 'not-a-cache')
    await assert.rejects(() => createBinaryEmbeddingCache(bad, prefix, chunkCfg), /文件头损坏/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('LongMemEval 候选题迹线保留余弦排行与来源时间，不复制记忆正文', async () => {
  const base = resolveConfig(Config['~standard'].validate(undefined).value)
  const cfg = rerankReadyConfig(base, 5)
  const traces = []
  await runLongMemEval({ instances: fixture(), embedder: fakeEmbedder(), cfg, reranker: fakeReranker(), onTrace: (trace) => { traces.push(trace) } })
  assert.equal(traces.length, 6)
  const multi = traces.find((trace) => trace.questionId === 'q_multi')
  assert.equal(multi.question, 'MULTI_QUERY')
  assert.deepEqual(multi.evidenceSessionIds, ['q_multi_s1', 'q_multi_s2'])
  assert.ok(multi.candidates.length >= 2, '候选不能只留最终前 5')
  assert.ok(multi.candidates.every((candidate, index) => index === 0 || multi.candidates[index - 1].cos >= candidate.cos))
  assert.ok(multi.candidates.some((candidate) => candidate.sessionId === 'q_multi_s1' && candidate.hasAnswer === true))
  assert.ok(multi.candidates.every((candidate) => typeof candidate.eventTime === 'string'))
  const serialized = JSON.stringify(traces)
  assert.equal(serialized.includes('ANSWER_OLD'), false, '迹线不能把公开数据的原始回包正文带进来')
  assert.equal(serialized.includes('MULTI_A'), false)
})
