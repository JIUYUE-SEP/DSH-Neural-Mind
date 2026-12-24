/**
 * P4 双模型路由(§5,D4/D8/D6):内置推理 + 外部端点并存,按工作区类别分路。
 *
 * 这个文件锁三层行为:
 *  1. **路由决策**:哪个工作区走哪几路、往哪几个模型键写向量
 *     (隐私 = 只有内置;公开 = 外部 + 内置;单路 = 透传);
 *  2. **检索侧真的按返回的模型键取向量**:回落时不能拿错坐标系(cosine 对跨模型向量没有意义);
 *  3. **隐私合同**:隐私工作区的正文任何时候都不发往外部替身——这是安全断言,
 *     任何"为了补齐向量顺手调一次外部"的改写都必须让它变红。
 *
 * 替身后端与 `lib/embed.js` / `lib/local-embed.js` 的接口一致(model / available / dimension /
 * lastFailure / embedQuery / embedChunks / noteDegraded),并记录每一次调用。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createReembedder } from '../lib/embed.js'
import { createEmbedRouter, OWNER_SCOPE } from '../lib/embed-route.js'
import { createTestSearch as createSearch, memoryTable, testConfig, waitFor, withVectors } from './helpers.mjs'

const baseCfg = testConfig({ coldStartMinLocal: 0, relevanceGate: { enabled: false } })
const rankCfg = { ...baseCfg.decay, ...baseCfg.scoring }
const quiet = { info: () => {} }

function collectingLogger() {
  const lines = []
  return { lines, info: (message) => lines.push(String(message)) }
}

/**
 * 可控后端替身。
 * @param options.vector 查询/写入返回的向量
 * @param options.dimension 覆盖演示维度(默认 = vector.length)
 * @param options.healthy false = "没配/挂了"的后端:available() 恒 false、查询返回 null、写入 undefined
 * @param options.failQuery / failChunks true = 调用时抛错(模拟端点错误,区别于"不可用")
 */
function fakeBackend(model, { vector = [1, 0, 0], dimension, healthy = true, failQuery = false, failChunks = false } = {}) {
  const calls = { query: [], chunks: [] }
  return {
    model,
    calls,
    available: async () => healthy,
    dimension: () => (Number.isInteger(dimension) ? dimension : vector.length),
    lastFailure: () => (healthy ? '' : '端点不可达'),
    embedQuery: async (text) => {
      calls.query.push(text)
      if (!healthy) return null
      if (failQuery) throw new Error('query boom')
      return [...vector]
    },
    embedChunks: async (text) => {
      calls.chunks.push(text)
      if (!healthy) return undefined
      if (failChunks) throw new Error('chunks boom')
      return [{ text, embedding: [...vector] }]
    },
    noteDegraded: () => {},
  }
}

/** 检索夹具主题笔记;向量由用例显式挂到指定模型下(不借 setVectors,免得和实现一起坏)。 */
function record(id, workspaceId, content, model, embedding) {
  const at = '2026-11-20T00:00:00.000Z'
  return withVectors({
    id,
    content,
    kind: 'note',
    scope: 'workspace',
    scopeId: workspaceId,
    workspaceId,
    workspaceLabel: workspaceId,
    title: content,
    scopeNote: '范围',
    blocks: [{ id: 'summary', role: 'summary', text: content }],
    topic: id,
    sourceCaptureIds: [],
    revision: 1,
    vectorsRevision: 1,
    source: 'user',
    importance: 5,
    confidence: 0.9,
    eventTime: at,
    sessionId: 's1',
    evidence: [],
    status: 'active',
    createdAt: at,
    updatedAt: at,
  }, model, [{ text: content, embedding }])
}

test('路由决策:隐私只用内置;公开外部优先且写两套;describe 报两路都在', async () => {
  const local = fakeBackend('local-test')
  const external = fakeBackend('http-test')
  const router = createEmbedRouter({ local, external, privateWorkspaces: ['/priv'] })

  assert.equal(router.modelFor('/priv'), 'local-test', '隐私工作区 → 内置模型')
  assert.equal(router.modelFor('/priv/sub/dir'), 'local-test', '隐私工作区按前缀判定')
  assert.equal(router.modelFor('/pub'), 'http-test', '公开工作区首选外部')
  assert.equal(router.model, 'http-test', '兼容字段 model:双路时等于公开工作区的首选路')
  assert.deepEqual((await router.targets('/priv')).map((lane) => lane.model), ['local-test'])
  assert.deepEqual((await router.targets('/pub')).map((lane) => lane.model), ['http-test', 'local-test'])

  // 公开写入:两套都写,顺序是"外部优先"。
  const written = await router.embedChunksFor('/pub', '公开正文')
  assert.deepEqual(written.map((item) => item.model), ['http-test', 'local-test'], '公开工作区写两套')
  assert.deepEqual(written.map((item) => item.chunks[0].text), ['公开正文', '公开正文'])
  assert.equal(external.calls.chunks.length, 1)
  assert.equal(local.calls.chunks.length, 1)

  // 隐私写入:只写内置,外部替身**一次都不许被调用**。
  const privateWritten = await router.embedChunksFor('/priv/proj', '隐私正文')
  assert.deepEqual(privateWritten.map((item) => item.model), ['local-test'])
  assert.deepEqual(local.calls.chunks, ['公开正文', '隐私正文'])
  assert.deepEqual(external.calls.chunks, ['公开正文'], '隐私写入没有新增任何外部调用')

  const snapshot = router.describe()
  assert.equal(snapshot.activeLanes, 2, '两个后端都在')
  assert.equal(snapshot.lanes.local.model, 'local-test')
  assert.equal(snapshot.lanes.external.model, 'http-test')
})

test('隐私查询:只调内置,外部替身零调用(即便它可用)', async () => {
  const local = fakeBackend('local-test', { vector: [0, 0, 1] })
  const external = fakeBackend('http-test', { vector: [1, 0, 0] })
  const router = createEmbedRouter({ local, external, privateWorkspaces: ['/priv'] })

  const result = await router.embedQuery('隐私查询', '/priv')
  assert.ok(result !== null)
  assert.equal(result.model, 'local-test', '查询向量必须来自内置模型')
  assert.deepEqual(result.vector, [0, 0, 1])
  assert.equal(result.fellBack, false)
  assert.equal(external.calls.query.length, 0, '外部替身零调用(隐私工作区内容零外发)')
  assert.deepEqual(local.calls.query, ['隐私查询'])
})

test('公开查询:外部优先;外部抛错回落到内置并留一行日志', async () => {
  const local = fakeBackend('local-test', { vector: [0, 1, 0] })
  const healthyExternal = fakeBackend('http-test', { vector: [1, 0, 0] })
  const router = createEmbedRouter({ local, external: healthyExternal, privateWorkspaces: ['/priv'] })
  const primary = await router.embedQuery('公开查询', '/pub')
  assert.equal(primary.model, 'http-test')
  assert.equal(primary.fellBack, false)
  assert.deepEqual(healthyExternal.calls.query, ['公开查询'])
  assert.equal(local.calls.query.length, 0, '外部可用时不碰内置')

  const logger = collectingLogger()
  const deadExternal = fakeBackend('http-test', { failQuery: true })
  const fallbackRouter = createEmbedRouter({ local, external: deadExternal, logger })
  const result = await fallbackRouter.embedQuery('公开查询', '/pub')
  assert.ok(result !== null)
  assert.equal(result.model, 'local-test', '回落后的模型键必须是内置模型的')
  assert.equal(result.fellBack, true, '回落要能被调用方看见,不能静默换路')
  assert.deepEqual(result.vector, [0, 1, 0])
  assert.deepEqual(deadExternal.calls.query, ['公开查询'], '外部是尝试过才失败,不是跳过')
  assert.ok(
    logger.lines.some((line) => line.includes('回落') && line.includes('内置')),
    `回落必须留痕,实际日志: ${JSON.stringify(logger.lines)}`,
  )
})

test('外部不可用(可用性判定 false):公开写只写内置、查询回落内置,隐私路照常', async () => {
  const local = fakeBackend('local-test', { vector: [0, 1, 0] })
  const offlineExternal = fakeBackend('http-test', { healthy: false })
  const router = createEmbedRouter({ local, external: offlineExternal, privateWorkspaces: ['/priv'] })

  assert.equal(await router.available(), true, '内置可用即整条向量路可用')
  assert.deepEqual((await router.targets('/pub')).map((lane) => lane.model), ['local-test'], '不可用的外部不参与写入')
  assert.deepEqual((await router.embedChunksFor('/pub', '公开正文')).map((item) => item.model), ['local-test'])
  const result = await router.embedQuery('公开查询', '/pub')
  assert.equal(result.model, 'local-test')
  assert.equal(result.fellBack, true)
  assert.deepEqual(offlineExternal.calls.chunks, [], '不可用的后端不嵌任何正文')
})

test('单路配置:只配内置 / 只配外部 / 都没有,行为与旧单路一致', async () => {
  const local = fakeBackend('local-test')
  const onlyLocal = createEmbedRouter({ local })
  assert.equal(await onlyLocal.available(), true)
  assert.equal(onlyLocal.model, 'local-test', '单路时 model 逐字等于那一路')
  assert.equal(onlyLocal.modelFor('/anywhere'), 'local-test')
  assert.deepEqual((await onlyLocal.targets('/priv')), [local], '没有外部后端时隐私工作区照常写内置')
  const localQuery = await onlyLocal.embedQuery('查询')
  assert.equal(localQuery.model, 'local-test')
  assert.deepEqual((await onlyLocal.embedChunksFor('/anywhere', '正文')).map((item) => item.model), ['local-test'])
  const localSnap = onlyLocal.describe()
  assert.equal(localSnap.activeLanes, 1)
  assert.equal(localSnap.lanes.external, null)

  const external = fakeBackend('http-test')
  const onlyExternal = createEmbedRouter({ external, privateWorkspaces: ['/priv'] })
  assert.equal(await onlyExternal.available(), true)
  assert.equal(onlyExternal.model, 'http-test')
  assert.equal(onlyExternal.modelFor('/pub'), 'http-test')
  const externalQuery = await onlyExternal.embedQuery('查询', '/pub')
  assert.equal(externalQuery.model, 'http-test')
  // 只配外部时隐私工作区**没有可用的路**:不写、不查,更不许把正文发出去。
  assert.deepEqual(await onlyExternal.targets('/priv'), [], '隐私工作区拿不到外部那一路')
  assert.deepEqual(await onlyExternal.embedChunksFor('/priv', '隐私正文'), [])
  assert.equal(await onlyExternal.embedQuery('隐私查询', '/priv'), null, '隐私工作区不可用就是不召回,绝不回落到外部')
  assert.deepEqual(external.calls.query, ['查询'], '外部只收到公开那次查询')
  assert.deepEqual(external.calls.chunks, [])

  const none = createEmbedRouter({})
  assert.equal(await none.available(), false, '两路都没有 → 路由整体不可用')
  assert.equal(await none.embedQuery('查询'), null)
  assert.deepEqual(await none.embedChunksFor('/pub', '正文'), [])
  assert.deepEqual(await none.targets('/pub'), [])
  assert.equal(none.describe().activeLanes, 0)
})

test('检索:公开工作区用外部模型的查询向量,只比那一组(内置组不参与)', async () => {
  const embedder = createEmbedRouter({
    local: fakeBackend('local-test', { vector: [0, 1, 0] }),
    external: fakeBackend('http-test', { vector: [1, 0, 0] }),
  })
  const search = createSearch({ cfg: baseCfg, rankCfg, embedder, logger: quiet })
  // 两条同域记录:一条只有外部模型向量、一条只有内置模型向量。查询走外部 → 只该命中前者。
  search.rebuild([
    record('m_http', '/pub', '公开记忆', 'http-test', [1, 0, 0]),
    record('m_local', '/pub', '公开记忆', 'local-test', [1, 0, 0]),
  ], [])
  const current = { workspaceId: '/pub', sessionId: 's1' }
  const hits = await search.search({ query: '公开记忆', current, purpose: 'recall', limit: 5 })
  assert.deepEqual(hits.map((hit) => hit.id), ['m_http'], '只有外部模型那一组参与比较')
  const diag = await search.diagnose({ query: '公开记忆', current, purpose: 'recall', limit: 5 })
  assert.equal(diag.vectorModel, 'http-test', '诊断要说出实际用的是哪个模型键')
  assert.equal(diag.unvectored, 1, '缺外部模型向量的候选如实计为 unvectored')
})

test('检索:外部失败回落到内置,命中内置那组且日志留痕', async () => {
  const logger = collectingLogger()
  const external = fakeBackend('http-test', { failQuery: true })
  const embedder = createEmbedRouter({
    local: fakeBackend('local-test', { vector: [1, 0, 0] }),
    external,
    logger,
  })
  const search = createSearch({ cfg: baseCfg, rankCfg, embedder, logger })
  search.rebuild([record('m_local', '/pub', '公开记忆', 'local-test', [1, 0, 0])], [])
  const current = { workspaceId: '/pub', sessionId: 's1' }
  const hits = await search.search({ query: '公开记忆', current, purpose: 'recall', limit: 5 })
  assert.deepEqual(hits.map((hit) => hit.id), ['m_local'], '回落之后仍然可用')
  const diag = await search.diagnose({ query: '公开记忆', current, purpose: 'recall', limit: 5 })
  assert.equal(diag.vectorModel, 'local-test')
  assert.equal(external.calls.query.length >= 1, true, '外部确实被尝试过')
  assert.ok(logger.lines.some((line) => line.includes('外部向量后端不可用')), '检索侧要留一行回落日志')
})

test('检索:隐私工作区只用内置查询,外部零调用;公开记忆也看得见(D8)', async () => {
  const privateCfg = testConfig({
    coldStartMinLocal: 0,
    relevanceGate: { enabled: false },
    privateWorkspaces: ['/priv'],
  })
  const external = fakeBackend('http-test', { vector: [1, 0, 0] })
  const embedder = createEmbedRouter({
    local: fakeBackend('local-test', { vector: [1, 0, 0] }),
    external,
    privateWorkspaces: ['/priv'],
  })
  const search = createSearch({
    cfg: privateCfg,
    rankCfg: { ...privateCfg.decay, ...privateCfg.scoring },
    embedder,
    logger: quiet,
  })
  // 隐私工作区自己的 L0 + 别的项目的公开 L0,两者都存了内置那套向量。
  // 主题笔记只在所属工作区可见;能跨域带进隐私工作区的现行语料是未消化热缓冲(以及全局笔记)。
  const hot = (id, workspaceId, content) => ({
    id, workspaceId, workspaceLabel: workspaceId, sessionId: `s-${id}`, turn: 1, startSeq: 1, endSeq: 2,
    content, digested: false, createdAt: '2026-11-20T00:00:00.000Z',
    vectors: { 'local-test': { dim: 3, at: '2026-11-20T00:00:00.000Z', chunks: [{ text: content, embedding: [1, 0, 0] }] } },
  })
  search.rebuild([
  ], [
    hot('hb_priv', '/priv/proj', '部署口令在哪'),
    hot('hb_pub', '/pub', '部署流程说明'),
  ])
  const hits = await search.search({
    query: '部署',
    current: { workspaceId: '/priv/proj', sessionId: 's1' },
    purpose: 'recall',
    limit: 5,
  })
  assert.deepEqual(hits.map((hit) => hit.id).sort(), ['hb_priv', 'hb_pub'], '公开热缓冲在隐私工作区里可见(查询仍只用内置)')
  assert.equal(external.calls.query.length, 0, '隐私工作区的查询向量绝不发往外部')
})

test('重嵌入:隐私热缓冲(旧 bug 下一条向量都没有)补上内置那一套', async () => {
  const at = '2026-11-20T00:00:00.000Z'
  const baseHot = { sessionId: 's1', turn: 1, startSeq: 1, endSeq: 2, digested: false, createdAt: at }
  const store = { memories: memoryTable(), hotbuffer: memoryTable() }
  // createReembedder 只扫描 L0 热缓冲;旧事件/未决已退役,主题笔记由笔记整理器补嵌。
  await store.hotbuffer.put('hb_priv', { ...baseHot, id: 'hb_priv', content: '隐私正文', workspaceId: '/priv/proj' })
  await store.hotbuffer.put('hb_pub', { ...baseHot, id: 'hb_pub', content: '公开正文', workspaceId: '/pub' })
  const external = fakeBackend('http-test')
  const local = fakeBackend('local-test')
  const router = createEmbedRouter({ local, external, privateWorkspaces: ['/priv'] })
  const synced = []
  const reembedder = createReembedder({
    store,
    router,
    cfg: { ...baseCfg.semanticSearch, reembedBatchSize: 10 },
    logger: quiet,
    search: { upsertMemory: () => {}, upsertHot: (r) => synced.push(r.id) },
    schedule: (callback) => setTimeout(callback, 0),
  })
  reembedder.kick()
  assert.ok(await waitFor(() => synced.length === 2), '两条都被补上向量')
  const priv = await store.hotbuffer.get('hb_priv')
  const pub = await store.hotbuffer.get('hb_pub')
  assert.deepEqual(Object.keys(priv.vectors), ['local-test'], '隐私记录只存内置那一套')
  assert.deepEqual(Object.keys(pub.vectors).sort(), ['http-test', 'local-test'], '公开记录两套、键不同')
  assert.deepEqual(external.calls.chunks, ['公开正文'], '隐私正文没有发往外部')
  assert.deepEqual(local.calls.chunks.sort(), ['公开正文', '隐私正文'])
})

test('重嵌入:某模型那组维度变了,只重算那一组', async () => {
  const at = '2026-11-20T00:00:00.000Z'
  const store = { memories: memoryTable(), hotbuffer: memoryTable() }
  const localGroup = { dim: 4, at, chunks: [{ text: '正文', embedding: [1, 2, 3, 4] }] }
  await store.hotbuffer.put('hb_dim', {
    id: 'hb_dim',
    content: '正文',
    sessionId: 's1',
    turn: 1,
    startSeq: 1,
    endSeq: 2,
    digested: false,
    workspaceId: '/pub',
    createdAt: at,
    vectors: {
      // 外部那组是旧维度的 2(自愈目标);内置那组维度与后端一致(必须原样保留)。
      'http-test': { dim: 2, at, chunks: [{ text: '正文', embedding: [1, 2] }] },
      'local-test': localGroup,
    },
  })
  const external = fakeBackend('http-test', { vector: [1, 2, 3] })
  const local = fakeBackend('local-test', { vector: [1, 2, 3, 4] })
  const router = createEmbedRouter({ local, external })
  let synced = null
  const reembedder = createReembedder({
    store,
    router,
    cfg: { ...baseCfg.semanticSearch, reembedBatchSize: 10 },
    logger: quiet,
    search: { upsertMemory: () => {}, upsertHot: (r) => { synced = r } },
    schedule: (callback) => setTimeout(callback, 0),
  })
  reembedder.kick()
  assert.ok(await waitFor(async () => (await store.hotbuffer.get('hb_dim')).vectors['http-test'].dim === 3), '维度不符那一组被重算')
  assert.deepEqual(external.calls.chunks, ['正文'], '只补维度不符的外部那一组')
  assert.deepEqual(local.calls.chunks, [], '维度一致的内置那组不再嵌一次')
  const after = await store.hotbuffer.get('hb_dim')
  assert.deepEqual(after.vectors['local-test'], localGroup, '别的模型的向量原样保留')
  assert.deepEqual(after.vectors['http-test'].chunks[0].embedding, [1, 2, 3])
  assert.ok(synced !== null && synced.id === 'hb_dim')
})

test('重嵌入:快照后改成隐私工作区,外部那一路当场作废(TOCTOU)', async () => {
  const at = '2026-11-20T00:00:00.000Z'
  const baseHot = { sessionId: 's1', turn: 1, startSeq: 1, endSeq: 2, digested: false, createdAt: at }
  const store = { memories: memoryTable(), hotbuffer: memoryTable() }
  await store.hotbuffer.put('hb_first', { ...baseHot, id: 'hb_first', content: '第一条', workspaceId: '/pub' })
  await store.hotbuffer.put('hb_second', { ...baseHot, id: 'hb_second', content: '第二条', workspaceId: '/pub' })
  const externalCalls = []
  const localCalls = []
  const external = {
    model: 'http-test',
    available: async () => true,
    dimension: () => 3,
    embedChunks: async (text) => { externalCalls.push(text); return [{ text, embedding: [1, 0, 0] }] },
  }
  const local = {
    model: 'local-test',
    available: async () => true,
    dimension: () => 3,
    embedChunks: async (text) => {
      localCalls.push(text)
      // 第一条处理到内置这一路时,把第二条改成隐私工作区——模拟"快照之后记录被划进隐私"。
      if (text === '第一条') await store.hotbuffer.update('hb_second', (cur) => ({ ...cur, workspaceId: '/priv/new' }))
      return [{ text, embedding: [0, 1, 0] }]
    },
  }
  const auditRows = []
  const router = createEmbedRouter({ local, external, privateWorkspaces: ['/priv'] })
  const reembedder = createReembedder({
    store,
    router,
    cfg: { ...baseCfg.semanticSearch, reembedBatchSize: 10 },
    logger: quiet,
    search: { upsertMemory: () => {}, upsertHot: () => {} },
    audit: { write: async (kind, detail) => { auditRows.push({ kind, detail }) } },
    schedule: (callback) => setTimeout(callback, 0),
  })
  reembedder.kick()
  assert.ok(await waitFor(() => localCalls.length === 2), '两条最终都由内置补上')
  assert.deepEqual(externalCalls, ['第一条'], '第二条在运行中变成隐私工作区,外部那一路必须当场作废')
  const second = await store.hotbuffer.get('hb_second')
  assert.deepEqual(Object.keys(second.vectors), ['local-test'])
  assert.ok(auditRows.some((row) => row.kind === 'reembed-skipped' && row.detail.includes('作废')), '作废要留审计')
})

test('生命周期:load/warm/probe/dispose 都按路由语义走对应后端', async () => {
  const calls = []
  const local = {
    ...fakeBackend('local-test'),
    load: async () => { calls.push('local-load') },
    warm: async () => { calls.push('local-warm'); return true },
    probe: async () => ({ ok: true, model: 'local-test' }),
    dispose: async () => { calls.push('local-dispose') },
    backend: () => ({ kind: 'gpu', devices: ['fake-gpu'] }),
  }
  const external = {
    ...fakeBackend('http-test'),
    warm: async () => { calls.push('http-warm'); return false },
    probe: async () => ({ ok: true, model: 'http-test' }),
    dispose: async () => { calls.push('http-dispose') },
  }
  const router = createEmbedRouter({ local, external })

  assert.equal(await router.load(), true, 'load 等内置加载完并报可用')
  assert.deepEqual(calls, ['local-load'])
  await router.warm(1000)
  assert.deepEqual(calls.slice(1).sort(), ['http-warm', 'local-warm'], '两路都预热(内置常驻显存、外部端点拉模型)')
  const probed = await router.probe()
  assert.equal(probed.model, 'http-test', '双路时「测试连接」探外部端点')
  assert.equal(router.dimension(), 3, 'dimension 取首选路的已观测维度')
  assert.equal(router.backend().kind, 'gpu', 'backend() 透出内置那路的 GPU/CPU 信息')
  await router.dispose()
  assert.deepEqual(calls.filter((name) => name.endsWith('dispose')).sort(), ['http-dispose', 'local-dispose'], '两路资源都要释放')
})

test('写入入口:单路 embedChunks(text) 已删除,写入只认带工作区的 embedChunksFor', async () => {
  // C2:旧的 embedChunks(text) 没有工作区参数,注释声称"调用方都已按 ws.isPrivate 过滤",
  // 而那些过滤已经删光。它必须消失——写入路径唯一入口是 embedChunksFor(workspaceId, text)。
  const local = fakeBackend('local-test')
  const router = createEmbedRouter({ local })
  assert.equal(router.embedChunks, undefined, '旧单路写入入口不存在(否则隐私正文可以不带工作区就出站)')
  const written = await router.embedChunksFor('/pub', '正文')
  assert.deepEqual(written.map((item) => item.model), ['local-test'])
  assert.deepEqual(local.calls.chunks, ['正文'])
})

test('主人视角查询:配了内置一律走内置,外部零调用(即便外部更健康)', async () => {
  const local = fakeBackend('local-test', { vector: [0, 1, 0] })
  const external = fakeBackend('http-test', { vector: [1, 0, 0] })
  const router = createEmbedRouter({ local, external, privateWorkspaces: ['/priv'] })

  assert.equal(router.ownerQueryBlocked(), null, '有内置时主人视角不受隐私策略限制')
  const result = await router.embedQuery('记忆页查询', OWNER_SCOPE)
  assert.ok(result !== null)
  assert.equal(result.model, 'local-test', '主人视角的查询向量必须来自内置')
  assert.deepEqual(result.vector, [0, 1, 0])
  assert.equal(result.fellBack, false)
  assert.deepEqual(external.calls.query, [], '主人视角的查询文本绝不发往外部')

  // 命名入口与令牌入口是同一行为(两个都显式,空串不参与)。
  const named = await router.embedQueryForOwner('记忆页查询')
  assert.equal(named.model, 'local-test')
  assert.deepEqual(local.calls.query, ['记忆页查询', '记忆页查询'])
  assert.deepEqual(external.calls.query, [])
})

test('主人视角查询:只有外部且没配隐私工作区 → 允许外部;空串仍是"公开"的既有语义', async () => {
  const external = fakeBackend('http-test', { vector: [1, 0, 0] })
  const router = createEmbedRouter({ external, privateWorkspaces: [] })

  assert.equal(router.ownerQueryBlocked(), null, '池子里没有隐私工作区 → 主人视角可以走外部')
  const owner = await router.embedQuery('记忆页查询', OWNER_SCOPE)
  assert.ok(owner !== null)
  assert.equal(owner.model, 'http-test')
  assert.deepEqual(external.calls.query, ['记忆页查询'])

  // 对照:空串 = 公开工作区(外部优先),不是"全池"——两者在配置上恰好同路,但不是同一个参数。
  const publicQuery = await router.embedQuery('公开查询')
  assert.equal(publicQuery.model, 'http-test')
  assert.deepEqual(external.calls.query, ['记忆页查询', '公开查询'])
})

test('主人视角查询:只有外部 + 配了隐私工作区 → 策略挡住,外部零调用,返回可照做的文案', async () => {
  const external = fakeBackend('http-test', { vector: [1, 0, 0] })
  const router = createEmbedRouter({ external, privateWorkspaces: ['/priv'] })

  const blocked = router.ownerQueryBlocked()
  assert.ok(blocked !== null, '只有外部 + 隐私工作区 → 主人视角语义不可用')
  assert.equal(blocked.reason, 'private-workspace-external-only')
  assert.match(blocked.error, /不外发/, '文案要说清"不外发"')
  assert.match(blocked.error, /内置推理/, '文案要给出可照做的下一步')

  assert.equal(await router.embedQueryForOwner('记忆页查询'), null)
  assert.equal(await router.embedQuery('记忆页查询', OWNER_SCOPE), null)
  assert.deepEqual(external.calls.query, [], '被策略挡住时连"试一下"都不许')

  // 对照:空串(公开工作区)仍走外部——被挡住的只是主人视角,别的查询不受牵连。
  const publicQuery = await router.embedQuery('公开查询')
  assert.equal(publicQuery.model, 'http-test')
  assert.deepEqual(external.calls.query, ['公开查询'])
})

// ---------------------------------------------------------------------------
// semanticSearch.enabled=false:被关闭的 lane 不得进入任何路由决策(§5.12/D5)
// ---------------------------------------------------------------------------

test('disabled 后端:enabled=false 的 lane 不当 primary、不回落、不写向量;自动 paths 零调用,显式 probe 例外', async () => {
  const local = Object.assign(fakeBackend('local-test', { vector: [0, 1, 0] }), {
    enabled: false,
    load: async () => { throw new Error('已关闭的内置 lane 不得被 load') },
  })
  const external = Object.assign(fakeBackend('http-test', { vector: [1, 0, 0] }), {
    enabled: false,
    probe: async () => ({ ok: true, marker: 'explicit-probe' }),
  })
  const router = createEmbedRouter({ local, external, privateWorkspaces: ['/priv'] })

  assert.equal(await router.available(), false, '两路都关闭 → 向量路不可用')
  assert.equal(router.modelFor(''), '', '已关闭的外部 lane 不得冒充公开区首选模型')
  assert.equal(await router.embedQuery('公开区查询'), null)
  assert.equal(await router.embedQuery('隐私区查询', '/priv'), null)
  assert.equal(await router.embedQuery('记忆页查询', OWNER_SCOPE), null)
  assert.equal(await router.embedQueryForOwner('记忆页查询'), null)
  assert.deepEqual(await router.targets(''), [], '公开区不得写任何向量')
  assert.deepEqual(await router.targets('/priv'), [], '隐私区不得写任何向量')
  assert.deepEqual(await router.embedChunksFor('', '公开正文'), [])
  assert.deepEqual(await router.embedChunksFor('/priv', '隐私正文'), [])
  await router.load()
  const d = router.describe()
  assert.equal(d.activeLanes, 0)
  assert.equal(d.lanes.local, null, '面板不得把已关闭的内置 lane 报成在跑')
  assert.equal(d.lanes.external, null)
  assert.deepEqual(local.calls.query, [], '内置 lane 零查询调用')
  assert.deepEqual(local.calls.chunks, [], '内置 lane 零写入调用')
  assert.deepEqual(external.calls.query, [], '外部 lane 零查询调用')
  assert.deepEqual(external.calls.chunks, [], '外部 lane 零写入调用')

  // 显式探针是唯一例外:直接打到配置的后端,走它自己的 probe。
  const probed = await router.probe()
  assert.deepEqual(probed, { ok: true, marker: 'explicit-probe' })
})

test('disabled 外部 + 启用内置:公开区直接由内置作 primary,已关闭的外部零调用、不参与写入', async () => {
  const local = fakeBackend('local-test', { vector: [0, 1, 0] })
  const external = Object.assign(fakeBackend('http-test', { vector: [1, 0, 0] }), { enabled: false })
  const router = createEmbedRouter({ local, external, privateWorkspaces: [] })

  assert.equal(await router.available(), true)
  const q = await router.embedQuery('公开查询')
  assert.ok(q !== null)
  assert.equal(q.model, 'local-test', '已关闭的外部不得占 primary')
  assert.equal(q.fellBack, false, '这是正常首选内置,不是外部失败后的回落')
  assert.deepEqual(q.vector, [0, 1, 0])
  assert.deepEqual(external.calls.query, [], '外部零查询调用')
  const written = await router.embedChunksFor('', '公开正文')
  assert.deepEqual(written.map((w) => w.model), ['local-test'], '公开区也不再写已关闭外部那一路')
  assert.deepEqual(external.calls.chunks, [], '外部零写入调用')
  assert.deepEqual(local.calls.chunks, ['公开正文'])
})

test('disabled 内置 + 启用外部:隐私查询不得回落到关闭的内置;公开区可用外部', async () => {
  const local = Object.assign(fakeBackend('local-test', { vector: [0, 1, 0] }), { enabled: false })
  const external = fakeBackend('http-test', { vector: [1, 0, 0] })
  const router = createEmbedRouter({ local, external, privateWorkspaces: ['/priv'] })

  assert.equal(await router.available(), true)
  // 隐私工作区只该走内置;内置被关闭时不能拿外部补,也不能悄悄用"假内置"。
  assert.equal(await router.embedQuery('隐私查询', '/priv'), null)
  assert.deepEqual(await router.embedChunksFor('/priv', '隐私正文'), [])
  assert.equal(await router.embedQueryForOwner('记忆页查询'), null, '主人视角只认内置;内置关闭时不回落外部')
  assert.deepEqual(local.calls.query, [], '已关闭的内置零调用')
  assert.deepEqual(local.calls.chunks, [])
  assert.deepEqual(external.calls.query, [], '主人视角在只有(启用的)外部+有隐私区时仍被 ownerQueryBlocked 挡住,外部零调用')
  assert.deepEqual(external.calls.chunks, [], '隐私正文零外发')

  // 对照:公开查询照常走外部(证明 router 不是整体不可用,只是过滤了 disabled lane)。
  const pub = await router.embedQuery('公开查询')
  assert.equal(pub.model, 'http-test')
})
