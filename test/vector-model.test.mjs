/**
 * P0 存储改造(§5,0.7.0):向量从「一条记录一组 chunks + 一个 embeddingModel」改成
 * `vectors[模型指纹]` 分组。本文件锁的是这次改造的**新行为**:
 *
 *  1. 检索只跟当前模型的向量比(别的模型的向量不参与打分);
 *  2. 记录没有当前模型的向量时如实说明"缺向量"(unvectored / vectorModel),而不是静默低分;
 *  3. `setVectors` 合并而不是覆盖整张 vectors,且不改入参;
 *  4. 空向量组:结构上"有这一组",但不能拿去算分;
 *  5. 换模型重嵌入只加新组,换回旧模型不需要再嵌入;
 *  6. 旧结构(chunks/embeddingModel)只保读、不再参与检索。
 *
 * 这些用例刻意**直接写存储形状**(不调用 setVectors 造夹具):被测实现坏了,夹具不能跟着坏,
 * 否则测试只会看到"夹具和实现一起错"。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createReembedder } from '../lib/embed.js'
import { createEmbedRouter } from '../lib/embed-route.js'
import { hasVectorsFor, setVectors, vectorsOf } from '../lib/schema.js'
import { DAY_MS } from '../lib/util.js'
import { createTestSearch as createSearch, lexicalReranker, memoryTable, testConfig, waitFor, withVectors } from './helpers.mjs'

const FIXED_AT = '2026-11-20T00:00:00.000Z'
const NOW = Date.parse('2026-11-20T12:00:00Z')
const isoDaysAgo = (d) => new Date(NOW - d * DAY_MS).toISOString()

// 关冷启动收紧/相关性闸门:本文件测的是"按模型取向量"这一件事,不是准入策略。
const cfg = testConfig({ coldStartMinLocal: 0, relevanceGate: { enabled: false } })
const rankCfg = { ...cfg.decay, ...cfg.scoring }
const quiet = { info: () => {} }
/** 本文件只测"按模型取向量":重排替身对进入候选的每条都给正分,不按词面二次筛。 */
const rankReady = {
  ...lexicalReranker(),
  rank: async (_query, docs) => ({ scores: docs.map(() => 0.5), elapsedMs: 0 }),
}

/** 一条只差向量的最小主题笔记;向量由各用例显式挂到指定模型下。 */
function memory(over) {
  const createdAt = over.createdAt ?? isoDaysAgo(1)
  return {
    id: over.id,
    content: over.content,
    kind: 'note',
    scope: 'workspace',
    scopeId: over.workspaceId ?? '/repo/a',
    workspaceId: '/repo/a',
    workspaceLabel: 'a',
    title: over.title ?? over.content,
    scopeNote: '范围',
    blocks: [{ id: 'summary', role: 'summary', text: over.content }],
    topic: over.id,
    sourceCaptureIds: [],
    revision: 1,
    vectorsRevision: 1,
    source: 'user',
    importance: 5,
    confidence: 0.9,
    eventTime: createdAt,
    sessionId: 's1',
    evidence: [],
    status: 'active',
    createdAt,
    updatedAt: createdAt,
    ...over,
  }
}

/** 查询向量固定的 embedder:每个用例只关心"拿哪一组记忆向量来比"。 */
function embedderFor(model, queryVec) {
  return {
    model,
    available: async () => true,
    embedQuery: async () => queryVec,
    embedChunks: async () => undefined,
  }
}

const current = { workspaceId: '/repo/a', sessionId: 's2' }

test('模型隔离:同一记录并存 A/B 两组向量,查询只取当前模型的向量组进候选', async () => {
  // 夹具故意让 B 的向量与查询同向(cos=1)、A 的向量正交(cos=0):
  // 实现只要把 B 的向量拿去算分,这条就会被召回——"隔离"失守会立刻变红。
  const both = withVectors(
    withVectors(
      memory({ id: 'm_two_models', content: '双模型向量夹具' }),
      'model-a',
      [{ text: '双模型向量夹具', embedding: [0, 1] }],
    ),
    'model-b',
    [{ text: '双模型向量夹具', embedding: [1, 0] }],
  )
  const build = (model) => {
    const search = createSearch({ cfg, rankCfg, embedder: embedderFor(model, [1, 0]), reranker: rankReady, logger: quiet })
    search.rebuild([both], [])
    return search
  }

  const hitsA = await build('model-a').search({ query: '随便问点什么', purpose: 'recall', current, limit: 5 })
  assert.deepEqual(hitsA.map((h) => h.id), ['m_two_models'], 'A 的向量(即使余弦为 0)是候选,重排给 0.5 后命中')
  const diagA = await build('model-a').diagnose({ query: '随便问点什么', purpose: 'recall', current, limit: 5 })
  assert.equal(diagA.cos.m_two_models, 0, 'A 模型查询只按 A 的正交向量算余弦;若混入 B 会变成 1')

  // 对照:B 模型查询必须命中同一条。没有这条对照,上面的"不召回"可能只是夹具根本没有可用向量。
  const hitsB = await build('model-b').search({ query: '随便问点什么', purpose: 'recall', current, limit: 5 })
  assert.deepEqual(hitsB.map((h) => h.id), ['m_two_models'], 'B 模型查询命中,证明夹具的向量能被检索用到')
})

test('缺当前模型向量:不召回,diagnose 用 unvectored/vectorModel 说清原因', async () => {
  const withA = withVectors(
    memory({ id: 'm_has_a', content: '甲' }),
    'model-a',
    [{ text: '甲', embedding: [1, 0] }],
  )
  const onlyB = withVectors(
    memory({ id: 'm_only_b', content: '乙' }),
    'model-b',
    [{ text: '乙', embedding: [1, 0] }],
  )
  const search = createSearch({ cfg, rankCfg, embedder: embedderFor('model-a', [1, 0]), reranker: rankReady, logger: quiet })
  search.rebuild([withA, onlyB], [])

  const hits = await search.search({ query: '随便问点什么', purpose: 'recall', current, limit: 5 })
  assert.deepEqual(hits.map((h) => h.id), ['m_has_a'], '只有当前模型有向量的那条被召回')

  const diag = await search.diagnose({ query: '随便问点什么', purpose: 'recall', current, limit: 5 })
  assert.equal(diag.vectorModel, 'model-a', '诊断如实报当前模型名(不是空值、也不是别的模型)')
  assert.equal(diag.unvectored, 1, '只有 B 模型向量的候选计 1 条 unvectored(不是 0,也不把两条都算上)')
  assert.deepEqual(diag.vectorIds, ['m_has_a'], '向量候选集只含当前模型有向量的那条')
  assert.equal(diag.cos.m_only_b, undefined, '没有当前模型向量就没有余弦可报(不能拿别的模型算一个)')
})

test('setVectors 合并:两个模型并存、不改入参;空 chunks 原样返回', () => {
  const aChunks = [{ text: '甲', embedding: [1, 0] }]
  const bChunks = [{ text: '乙', embedding: [0, 1] }, { text: '乙二', embedding: [1, 1] }]
  const base = { id: 'm_merge', vectors: { 'model-a': { dim: 2, at: FIXED_AT, chunks: aChunks } } }
  const snapshot = structuredClone(base)

  const merged = setVectors(base, 'model-b', bChunks, '2026-11-21T00:00:00.000Z')
  assert.deepEqual(base, snapshot, 'setVectors 不改入参(调用方还要拿旧记录做落盘前后的比对)')
  assert.deepEqual(Object.keys(merged.vectors).sort(), ['model-a', 'model-b'], '两次不同模型 → 两组都在')
  assert.deepEqual(merged.vectors['model-a'], { dim: 2, at: FIXED_AT, chunks: aChunks }, '旧模型组逐字保留')
  assert.deepEqual(merged.vectors['model-b'], { dim: 2, at: '2026-11-21T00:00:00.000Z', chunks: bChunks },
    '新模型组按传入的 at/dim/chunks 落好')

  // 同一个模型重写一次(重嵌入):只替换这一组,别的模型组不许丢。
  const replaced = setVectors(merged, 'model-a', [{ text: '甲二', embedding: [0.5, 0.5] }], '2026-11-22T00:00:00.000Z')
  assert.deepEqual(replaced.vectors['model-a'].chunks, [{ text: '甲二', embedding: [0.5, 0.5] }])
  assert.deepEqual(replaced.vectors['model-b'], merged.vectors['model-b'], '写 A 时 B 组逐字保留')

  // 空 chunks = "没有可写的向量":原样返回,不能借机把已有组清掉或补一个空组。
  assert.equal(setVectors(merged, 'model-b', [], FIXED_AT), merged, '空 chunks 原样返回')

  // 缺 at 时写空串而不是 undefined:落盘 JSON 会丢 undefined,下次 open 校验 z.string() 失败
  // 会把整条记录当坏数据跳过(等于丢记忆)。
  const withoutAt = setVectors({}, 'model-a', aChunks)
  assert.equal(withoutAt.vectors['model-a'].at, '')
})

test('空组:vectorsOf 仍返回对象(空 chunks),hasVectorsFor 返回 false', () => {
  const record = { vectors: { 'model-a': { dim: 0, at: FIXED_AT, chunks: [] } } }
  const held = vectorsOf(record, 'model-a')
  assert.notEqual(held, undefined, '"有这一组"和"这一组能用"是两件事:空组仍算命中结构')
  assert.deepEqual(held.chunks, [])
  assert.equal(held.at, FIXED_AT)
  assert.equal(hasVectorsFor(record, 'model-a'), false, '空组不能拿去算分(cosine 对空集只会得到 0)')

  // 没有这个模型的组 → 两个函数都说没有。
  assert.equal(vectorsOf(record, 'model-b'), undefined)
  assert.equal(hasVectorsFor(record, 'model-b'), false)

  // 旧记录/坏数据不能让读侧抛错:没有 vectors、记录本身不是对象都要安全返回 undefined。
  assert.equal(vectorsOf({ id: 'm_legacy' }, 'model-a'), undefined)
  assert.equal(vectorsOf(null, 'model-a'), undefined)
})

test('重嵌入:换模型只加新组(旧组不丢);换回旧模型时无需再嵌入', async () => {
  const now = new Date().toISOString()
  const oldChunks = [{ text: '重新嵌入夹具', embedding: [1, 2] }]
  const store = { memories: memoryTable(), hotbuffer: memoryTable() }
  // 旧式事件退役后 createReembedder 只扫描 L0 热缓冲(主题笔记由笔记整理器补嵌)。
  await store.hotbuffer.put('hb_reembed', {
    id: 'hb_reembed',
    content: '重新嵌入夹具',
    sessionId: 's',
    workspaceId: '/pub',
    turn: 1,
    startSeq: 1,
    endSeq: 2,
    digested: false,
    createdAt: now,
    vectors: { 'model-old': { dim: 2, at: FIXED_AT, chunks: oldChunks } },
  })
  const search = { upsertMemory: () => {}, upsertHot: () => {} }
  const makeReembedder = (model, calls) => createReembedder({
    store,
    // P4 起重嵌入按路由给出的后端逐路补缺;这里只有一路(内置),等价于旧单路装配。
    router: createEmbedRouter({
      local: {
        model,
        available: async () => true,
        embedChunks: async (text) => { calls.push(text); return [{ text, embedding: [9, 9] }] },
      },
    }),
    cfg: { ...cfg.semanticSearch, reembedBatchSize: 10 },
    logger: quiet,
    search,
    schedule: (cb) => setTimeout(cb, 0),
  })

  // 换到新模型:记录里只有 model-old 的组 → 必须重嵌入,且只加 model-new 这一组。
  const newCalls = []
  makeReembedder('model-new', newCalls).kick()
  assert.ok(await waitFor(() => newCalls.length === 1), '缺当前模型的向量 → 会重嵌入')
  assert.ok(await waitFor(() => store.hotbuffer.get('hb_reembed').vectors?.['model-new'] !== undefined),
    '新模型的组已落盘')
  const afterNew = await store.hotbuffer.get('hb_reembed')
  assert.deepEqual(afterNew.vectors['model-old'], { dim: 2, at: FIXED_AT, chunks: oldChunks },
    '换模型重嵌入不许抹掉旧模型的向量(换回去还要用)')
  assert.deepEqual(afterNew.vectors['model-new'].chunks, [{ text: '重新嵌入夹具', embedding: [9, 9] }])

  // 换回旧模型:这条已有 model-old 的可用向量 → stale 判定必须说"不需要嵌"。
  // 若把 stale 改回比较记录上的 embeddingModel(旧口径),这里会再嵌一次。
  const oldCalls = []
  makeReembedder('model-old', oldCalls).kick()
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.deepEqual(oldCalls, [], '换回旧模型时不需要重新嵌入(hasVectorsFor 判定)')
})

test('旧结构只保读:只有 chunks/embeddingModel(无 vectors)的记录按"缺当前模型向量"处理', async () => {
  // 改造前写入的记录没有 vectors。检索不再读旧字段(旧字段只留给读侧兼容/迁移),
  // 在 boot 的后台重嵌入补上新组之前,它必须如实表现为"缺向量",不能拿旧模型的向量算分。
  const legacy = {
    ...memory({ id: 'm_legacy', content: '旧结构夹具' }),
    embeddingModel: 'model-a',
    chunks: [{ text: '旧结构夹具', embedding: [1, 0] }],
  }
  const search = createSearch({ cfg, rankCfg, embedder: embedderFor('model-a', [1, 0]), reranker: rankReady, logger: quiet })
  search.rebuild([legacy], [])
  const hits = await search.search({ query: '随便问点什么', purpose: 'recall', current, limit: 5 })
  assert.deepEqual(hits.map((h) => h.id), [], '旧 chunks 不再参与打分(否则换模型后会拿旧向量算分)')
  const diag = await search.diagnose({ query: '随便问点什么', purpose: 'recall', current, limit: 5 })
  assert.equal(diag.unvectored, 1, '旧记录在补上新模型的组之前,如实计为 unvectored')
})
