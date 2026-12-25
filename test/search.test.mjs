import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSearch as rawCreateSearch } from '../lib/search.js'
import { eligible } from '../lib/access.js'
import { DAY_MS } from '../lib/util.js'
import { lexicalEmbedder, lexicalVector, testConfig, withLexVectors, withVectors } from './helpers.mjs'

const rerankFixtures = new Map()
function lexicalCosine(query, doc) {
  const q = lexicalVector(String(query ?? ''))
  const d = lexicalVector(String(doc ?? ''))
  let sum = 0
  for (let i = 0; i < q.length; i += 1) sum += q[i] * d[i]
  return sum
}
/** 旧排序/过滤用例用来复现 embedding 粗召回 → 重排打分的测试替身;显式传入的 reranker 原样使用。 */
function defaultReranker() {
  return {
    isReady: () => true,
    describe: () => ({ status: 'ready', failure: '', modelPath: '/fake/lex-reranker.gguf' }),
    load: async () => true,
    lastFailure: () => '',
    dispose: async () => {},
    rank: async (query, docs) => ({
      scores: docs.map((doc) => (rerankFixtures.has(doc) ? rerankFixtures.get(doc) : lexicalCosine(query, doc))),
      elapsedMs: 1,
    }),
  }
}
function createSearch(deps) {
  const rerank = { ...(deps.cfg.rerank ?? {}) }
  if ((rerank.modelPath ?? '') === '' && rerank.enabled !== false) rerank.modelPath = '/fake/lex-reranker.gguf'
  return rawCreateSearch({
    ...deps,
    cfg: { ...deps.cfg, rerank },
    reranker: deps.reranker === undefined ? defaultReranker() : deps.reranker,
  })
}

const cfg = testConfig(undefined)
const rankCfg = { ...cfg.decay, ...cfg.scoring }
// 2026-11-24 裁决:检索是**纯向量单路**,没有向量路就不召回(返回 null)。
// 所以"只看检索机制本身"的用例必须给可用 embedder;夹具内容与查询共享词面时词袋 cos
// 常常低于闸门默认线 0.55,而本文件多数用例测的是硬过滤 / 排序列 / 冷启动,不是准入:
// 这些用例显式关闸门(项目既有做法),闸门本身另有专门用例(见下方"绝对相关性闸门")。
const cfgNoGate = testConfig({ coldStartMinLocal: 0, relevanceGate: { enabled: false } })
const rankNoGate = { ...cfgNoGate.decay, ...cfgNoGate.scoring }
const NOW = Date.parse('2026-09-15T12:00:00Z')
const isoDaysAgo = (d) => new Date(NOW - d * DAY_MS).toISOString()

/** 词面 embedder:夹具通过 `withLexVectors` 带上同一指纹的向量。 */
const embedder = lexicalEmbedder()
/** 无法走向量路(未配端点 / 缺凭据 / 服务降级)——只给"必须返回 null"的用例。 */
const noEmbedder = { available: async () => false, model: '', embedQuery: async () => null, embedChunks: async () => undefined }

function memory(over) {
  const createdAt = over.createdAt ?? isoDaysAgo(1)
  const eventTime = over.eventTime ?? createdAt
  const workspaceId = over.workspaceId ?? '/repo/a'
  const scope = over.scope ?? 'workspace'
  return withLexVectors({
    id: over.id,
    content: over.content,
    kind: 'note',
    scope,
    scopeId: over.scopeId ?? (scope === 'global' ? '__global__' : workspaceId),
    title: over.title ?? over.topic ?? over.id,
    scopeNote: '范围',
    blocks: [{ id: 'summary', role: 'summary', text: over.content }],
    topic: '依赖管理',
    sourceCaptureIds: [],
    revision: 1,
    vectorsRevision: 1,
    source: 'user',
    importance: 5,
    confidence: 0.9,
    eventTime,
    workspaceId,
    workspaceLabel: over.workspaceLabel ?? (workspaceId === '/repo/a' ? 'a' : workspaceId),
    sessionId: 's1',
    status: 'active',
    createdAt,
    updatedAt: over.updatedAt ?? eventTime,
    ...over,
  }, embedder)
}

test('检索硬过滤(§5.4):hidden 全域不可见;sensitive 不跨域;private 只进不出;archived 不入现行语料', async () => {
  const cfgPriv = testConfig({ privateWorkspaces: ['/repo/priv'], sensitiveNoCross: true, relevanceGate: { enabled: false } })
  const searchPriv = createSearch({ cfg: cfgPriv, rankCfg: { ...cfgPriv.decay, ...cfgPriv.scoring }, embedder, logger: console })
  searchPriv.upsertMemory(memory({ id: 'm_hidden', content: '隐藏的记忆 pnpm', hidden: true }))
  searchPriv.upsertMemory(memory({ id: 'm_sensitive', content: '敏感的记忆 pnpm', sensitive: true, scope: 'global', workspaceId: '/repo/b', workspaceLabel: 'b' }))
  searchPriv.upsertMemory(memory({ id: 'm_private', content: '私有的记忆 pnpm', workspaceId: '/repo/priv', workspaceLabel: 'priv' }))
  searchPriv.upsertMemory(memory({ id: 'm_archived', content: '已归档的记忆 pnpm', status: 'archived' }))
  searchPriv.upsertMemory(memory({ id: 'm_normal', content: '正常的记忆 pnpm' }))
  assert.equal(searchPriv.has('m_archived'), false, 'archived 主题笔记不进检索语料(upsertMemory 移除)')

  const fromA = { workspaceId: '/repo/a', sessionId: 's2' }
  const hits = await searchPriv.search({ query: 'pnpm', current: fromA, purpose: 'inject', limit: 10 })
  const ids = hits.map((h) => h.id)
  assert.deepEqual(ids, ['m_normal'], `只有正常条目可注入,实际 ${ids}`)

  const recalled = await searchPriv.search({ query: 'pnpm', current: fromA, purpose: 'recall', includeArchived: true, limit: 10 })
  const rids = recalled.map((h) => h.id)
  assert.ok(!rids.includes('m_archived'), 'archived 即使显式 includeArchived 也不在现行检索语料里')
  assert.ok(!rids.includes('m_hidden'), 'hidden recall 也不可见')

  // 本地视角:sensitive 本地照常;private 本地可见
  const fromB = await searchPriv.search({ query: 'pnpm', current: { workspaceId: '/repo/b', sessionId: 's3' }, purpose: 'inject', limit: 10 })
  assert.ok(fromB.some((h) => h.id === 'm_sensitive'), 'sensitive 本地照常')
  const fromPriv = await searchPriv.search({ query: 'pnpm', current: { workspaceId: '/repo/priv', sessionId: 's4' }, purpose: 'inject', limit: 10 })
  assert.ok(fromPriv.some((h) => h.id === 'm_private'), 'private 本地可见')
})

test('主人视角(purpose:owner):除 hidden / 不入语料的 archived 外全池可见;语义与字面同一批(C5/C6)', async () => {
  // 记忆页三条路(列表 / 语义 / 字面)必须看到同一批记录:归档、隐私、sensitive 都在,
  // 只排除 hard forget 的 hidden。以前 ownerView 先 return true,hidden 也被搜出来;
  // 字面路又没传 purpose,隐私与 sensitive 全被默认域过滤掉——两处都要锁死。
  const cfgOwner = testConfig({ privateWorkspaces: ['/repo/priv'], sensitiveNoCross: true, coldStartMinLocal: 0, relevanceGate: { enabled: false } })
  const ownerSearch = createSearch({ cfg: cfgOwner, rankCfg: { ...cfgOwner.decay, ...cfgOwner.scoring }, embedder, logger: console })
  ownerSearch.upsertMemory(memory({ id: 'm_priv', content: 'pnpm owner', workspaceId: '/repo/priv/proj' }))
  ownerSearch.upsertMemory(memory({ id: 'm_sens', content: 'pnpm owner', workspaceId: '/repo/b', sensitive: true }))
  ownerSearch.upsertMemory(memory({ id: 'm_arch', content: 'pnpm owner', status: 'archived' }))
  ownerSearch.upsertMemory(memory({ id: 'm_hidden', content: 'pnpm owner', hidden: true }))

  assert.equal(ownerSearch.has('m_arch'), false, 'archived 不再进语料')
  assert.equal(ownerSearch.has('m_hidden'), false, 'hidden 不进语料')
  const visible = ['m_priv', 'm_sens']
  const semantic = await ownerSearch.search({ query: 'pnpm owner', purpose: 'owner', limit: 10 })
  assert.deepEqual(semantic.map((hit) => hit.id).sort(), visible, '语义:除 hidden 外全池可见')
  const literal = await ownerSearch.literal({ needle: 'pnpm owner', purpose: 'owner', limit: 10 })
  assert.deepEqual(literal.map((hit) => hit.id).sort(), visible, '字面:与语义同一批')

  // 对照:默认 recall 口径仍按域过滤(证明 owner 视角确实换了口径,不是恒真)。
  const recall = await ownerSearch.search({ query: 'pnpm owner', purpose: 'recall', limit: 10 })
  assert.deepEqual(recall, [], '默认口径下隐私/sensitive 不跨域、archived 默认不列、hidden 不可见')
})

test('R4(0.6.6):默认配置 sensitive 开关关闭——标记不拦跨域;显式打开仍拦', async () => {
  // 默认(sensitiveNoCross=false):标了 sensitive 的技术记忆可跨工作区带入(R4 的目的)
  const searchDefault = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder, logger: console })
  searchDefault.upsertMemory(memory({ id: 'm_marked', content: '标了敏感的 pnpm 技术记忆', sensitive: true, scope: 'global', workspaceId: '/repo/b', workspaceLabel: 'b' }))
  const fromA = { workspaceId: '/repo/a', sessionId: 's2' }
  const openHits = await searchDefault.search({ query: 'pnpm', current: fromA, purpose: 'inject', limit: 10 })
  assert.ok(openHits.some((h) => h.id === 'm_marked'), '默认配置下 sensitive 标记不拦跨域的全局笔记(R4)')

  // 显式打开开关:同一份池子恢复跨域拦截(机制未删,只是默认关)
  const cfgStrict = testConfig({ sensitiveNoCross: true, relevanceGate: { enabled: false } })
  const searchStrict = createSearch({
    cfg: cfgStrict,
    rankCfg: { ...cfgStrict.decay, ...cfgStrict.scoring },
    embedder,
    logger: console,
  })
  searchStrict.upsertMemory(memory({ id: 'm_marked', content: '标了敏感的 pnpm 技术记忆', sensitive: true, scope: 'global', workspaceId: '/repo/b', workspaceLabel: 'b' }))
  const blocked = await searchStrict.search({ query: 'pnpm', current: fromA, purpose: 'inject', limit: 10 })
  assert.ok(!blocked.some((h) => h.id === 'm_marked'), '打开开关后仍跨域拦截')
})

test('本会话排除:当前会话的 L0 条目不参与动态注入(§4.2)', async () => {
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder, logger: console })
  const hot = withLexVectors({
    id: 'hb_1', sessionId: 's1', workspaceId: '/repo/a', workspaceLabel: 'a',
    turn: 1, startSeq: 0, endSeq: 3, content: '刚才讨论的 pnpm 内容', digested: false, createdAt: isoDaysAgo(0),
  }, embedder)
  search.upsertHot(hot)
  const sameSession = await search.search({ query: 'pnpm', current: { workspaceId: '/repo/a', sessionId: 's1' }, purpose: 'inject', limit: 5 })
  assert.equal(sameSession.length, 0, '本会话 L0 排除')
  const otherSession = await search.search({ query: 'pnpm', current: { workspaceId: '/repo/a', sessionId: 's2' }, purpose: 'inject', limit: 5 })
  assert.equal(otherSession.length, 1, '其他会话可见')
  // 消化后退出检索池(§1)
  search.upsertHot({ ...hot, digested: true })
  const afterDigest = await search.search({ query: 'pnpm', current: { workspaceId: '/repo/a', sessionId: 's2' }, purpose: 'inject', limit: 5 })
  assert.equal(afterDigest.length, 0)
})

test('D5 停用工作区:旧记录对自动召回/注入/工具检索全域不可见(即便在自己的工作区),owner 管理视图仍可见', async () => {
  const cfgOff = testConfig({ disabledWorkspaces: ['/repo/off'], coldStartMinLocal: 0, relevanceGate: { enabled: false } })
  const rankOff = { ...cfgOff.decay, ...cfgOff.scoring }
  const s = createSearch({ cfg: cfgOff, rankCfg: rankOff, embedder, logger: console })
  s.upsertMemory(memory({ id: 'm_off', content: '停用区里的 pnpm 旧记忆', workspaceId: '/repo/off/app', workspaceLabel: 'off' }))
  s.upsertMemory(memory({ id: 'm_on', content: '启用区里的 pnpm 记忆', workspaceId: '/repo/a', workspaceLabel: 'a' }))
  s.upsertHot(withLexVectors({
    id: 'hb_off', sessionId: 's9', workspaceId: '/repo/off', workspaceLabel: 'off',
    turn: 1, startSeq: 0, endSeq: 1, content: '停用区里的 pnpm 热缓冲', digested: false, createdAt: isoDaysAgo(0),
  }, embedder))

  const fromOther = { workspaceId: '/repo/a', sessionId: 's2' }
  const fromOff = { workspaceId: '/repo/off/app', sessionId: 's3' }
  // 启用的别的项目仍能看到启用区笔记;在停用区里看,停用记录与其它工作区的工作区笔记都不可见。
  for (const [current, expected] of [[fromOther, ['m_on']], [fromOff, []]]) {
    const hits = await s.search({ query: 'pnpm', current, purpose: 'inject', limit: 10 })
    assert.deepEqual(hits.map((h) => h.id), expected, `停用区记录不得被注入(当前=${current.workspaceId})`)
    const recalled = await s.search({ query: 'pnpm', current, purpose: 'recall', limit: 10 })
    assert.deepEqual(recalled.map((h) => h.id), expected, `停用区记录不得被 recall(当前=${current.workspaceId})`)
    const literal = await s.literal({ needle: 'pnpm', current, purpose: 'recall', limit: 10 })
    assert.deepEqual(literal.map((h) => h.id), expected, `字面检索同样不可见(当前=${current.workspaceId})`)
  }

  // owner 管理视图:除 hidden 外全池可见,停用工作区的旧记录照样能列出/搜到。
  const ownerSemantic = await s.search({ query: 'pnpm', purpose: 'owner', limit: 10 })
  assert.deepEqual(ownerSemantic.map((h) => h.id).sort(), ['hb_off', 'm_off', 'm_on'])
  const ownerLiteral = await s.literal({ needle: '停用区里的', purpose: 'owner', limit: 10 })
  assert.deepEqual(ownerLiteral.map((h) => h.id).sort(), ['hb_off', 'm_off'])

  // 直接谓词:ownerView=false 拒;ownerView=true 放行。工具 ID 直达(canAccess)也拒。
  const item = s.get('m_off')
  const baseOpts = {
    current: fromOther, purpose: 'recall', timeWindow: null, sessionFilter: undefined,
    includeArchived: false, cfg: cfgOff, isShadowed: () => false,
  }
  assert.equal(eligible(item, { ...baseOpts, ownerView: false }), false, '非 owner 一律不可见')
  assert.equal(eligible(item, { ...baseOpts, ownerView: true }), true, 'owner 观点仍可见')
  assert.equal(s.canAccess(item.record, 'mem', { current: fromOff, includeArchived: true }), false, '工具 ID 直达也拒绝停用区记录')
  assert.equal(s.canAccess(s.get('m_on').record, 'mem', { current: fromOther, includeArchived: true }), true, '对照:所属工作区的笔记照常可访问')
  assert.equal(s.canAccess(s.get('m_on').record, 'mem', { current: fromOff, includeArchived: true }), false, '工作区主题笔记不跨工作区直达')
})

test('默认检索（不传 workspaceOnly）仍是全池：全局笔记照常可搜,工作区笔记仍只在所属工作区可见', async () => {
  // §16.11.1 的"同工作区优先"是注入编排的两遍检索，不是把 search() 改成只搜本地：
  // 手动 recall / 记忆页 / 第二遍回退都靠默认全池。这条锁住默认参数不会被顺手改窄。
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder, logger: console })
  search.rebuild([
    memory({ id: 'm_local', content: '本地的 pnpm 记忆' }),
    memory({ id: 'm_remote_global', content: '异地的 pnpm 全局笔记', scope: 'global', workspaceId: '/repo/b', workspaceLabel: 'b' }),
    memory({ id: 'm_remote_ws', content: '异地的 pnpm 工作区笔记', workspaceId: '/repo/b', workspaceLabel: 'b' }),
  ], [])
  const hits = await search.search({ query: 'pnpm', current: { workspaceId: '/repo/a', sessionId: 's' }, purpose: 'inject', limit: 5 })
  assert.deepEqual(hits.map((h) => h.id).sort(), ['m_local', 'm_remote_global'], '默认不限制同域:全局笔记跨域可见,异地工作区笔记由可见性边界挡住')
})

test('同工作区优先（第一遍）：注入只留同域笔记/全局笔记/同域热缓冲；recall 不受影响', async () => {
  // §16.11.1：注入的第一遍只取 `workspaceId` 相同的记录；现行语料里跨工作区的只有
  // 全局笔记(显式放行)与热缓冲(只在全池/回退/recall 可见)。回退（第二遍）由 inject.js
  // 在"可注入集合为空"时发起，这里只锁 search 侧的两遍过滤口径。
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder, logger: console })
  const hotRemote = withLexVectors({
    id: 'hb_remote', sessionId: 's-hot', workspaceId: '/repo/b', workspaceLabel: 'b',
    turn: 1, startSeq: 1, endSeq: 2, content: 'pnpm 异地热缓冲', digested: false, createdAt: isoDaysAgo(0),
  }, embedder)
  search.rebuild([
    memory({ id: 'm_local', content: 'pnpm 本地笔记' }),
    memory({ id: 'm_remote', content: 'pnpm 异地笔记', workspaceId: '/repo/b', workspaceLabel: 'b' }),
    memory({ id: 'm_global_remote', content: 'pnpm 异地全局笔记', scope: 'global', workspaceId: '/repo/b', workspaceLabel: 'b', entity: 'user' }),
    memory({ id: 'm_pending_local', content: 'pnpm 本地未决', kind: 'pending' }),
    memory({ id: 'm_event_local', content: 'pnpm 本地事件', kind: 'event' }),
  ], [hotRemote])
  assert.equal(search.has('m_pending_local'), false, '旧未决不进语料')
  assert.equal(search.has('m_event_local'), false, '旧事件不进语料')
  const current = { workspaceId: '/repo/a', sessionId: 's' }
  const first = await search.search({ query: 'pnpm', current, purpose: 'inject', workspaceOnly: true, limit: 10 })
  assert.deepEqual(first.map((h) => h.id).sort(), ['m_global_remote', 'm_local'],
    '第一遍：本地笔记 + 全局笔记；异地工作区笔记与异地热缓冲不出现')
  const full = await search.search({ query: 'pnpm', current, purpose: 'inject', limit: 10 })
  assert.deepEqual(full.map((h) => h.id).sort(), ['hb_remote', 'm_global_remote', 'm_local'],
    '第二遍/默认：全池热缓冲可见；异地工作区笔记仍受工作区边界约束')
  const recall = await search.search({ query: 'pnpm', current, purpose: 'recall', workspaceOnly: true, limit: 10 })
  assert.deepEqual(recall.map((h) => h.id).sort(), ['hb_remote', 'm_global_remote', 'm_local'],
    '手动召回/记忆页不受"同工作区优先"约束（workspaceOnly 只对注入生效）')
})

test('两遍检索复用查询向量：reuse 命中时不再调用 embedQuery（只算一次）', async () => {
  // §16.11.1 实现约束：查询向量只算一次，第二遍复用。这里用计数 embedder 直接观察调用次数：
  // 不传 reuse 时两遍 = 两次；传同一个 reuse 对象时两遍 = 一次。若有人把 reuse 短路删掉，
  // 第二条断言会红（嵌入一次查询的成本会翻倍，且两遍可能落到不同模型上）。
  let calls = 0
  const counting = {
    model: 'count-model',
    available: async () => true,
    embedQuery: async () => { calls += 1; return [1, 0] },
    embedChunks: async () => undefined,
  }
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder: counting, logger: console })
  const record = withVectors(memory({ id: 'm_reuse', content: 'pnpm 复用查询向量' }), counting.model,
    [{ text: 'pnpm 复用查询向量', embedding: [1, 0] }])
  search.rebuild([record], [])
  const current = { workspaceId: '/repo/a', sessionId: 's' }
  const reuse = {}
  await search.search({ query: 'pnpm', current, purpose: 'inject', workspaceOnly: true, reuse, limit: 5 })
  await search.search({ query: 'pnpm', current, purpose: 'inject', reuse, limit: 5 })
  assert.equal(calls, 1, '两遍检索共用同一份查询向量（reuse）')
  await search.search({ query: 'pnpm', current, purpose: 'inject', limit: 5 })
  assert.equal(calls, 2, '对照组：不复用时每遍都 embed（证明计数真的在涨）')
})

test('行为律法不进检索语料：upsert 被忽略，owner 视角/字面/列表都看不到（§16.10.2）', async () => {
  // 两处都要排除：`search.upsertMemory` 与 `access.eligible`。只做一处的话，
  // 另一条入口（rebuild / literal / owner）会把 staged 规则当普通命中注入，等于"没确认就生效"。
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder, logger: console })
  search.upsertMemory(memory({ id: 'm_rule', content: 'pnpm 规则候选', kind: 'rule', status: 'staged', stagedBy: 'model' }))
  search.upsertMemory(memory({ id: 'm_event', content: 'pnpm 旧事件', kind: 'event' }))
  search.upsertMemory(memory({ id: 'm_pending', content: 'pnpm 旧未决', kind: 'pending' }))
  search.upsertMemory(memory({ id: 'm_soul', content: 'pnpm SOUL 提议', kind: 'soul' }))
  assert.equal(search.has('m_rule'), false, 'upsertMemory 直接忽略 rule（不进语料）')
  assert.equal(search.has('m_event'), false, '旧事件不进语料')
  assert.equal(search.has('m_pending'), false, '旧未决不进语料')
  assert.equal(search.has('m_soul'), false, 'SOUL 提议不进语料')
  assert.equal(search.size, 0, '语料池没有它')
  // rebuild 是第二条入口：从存储重建时也必须排除。
  search.rebuild([
    memory({ id: 'm_rule2', content: 'pnpm 已确认规则', kind: 'rule', status: 'active' }),
    memory({ id: 'm_event2', content: 'pnpm 历史事件', kind: 'event' }),
    memory({ id: 'm_pending2', content: 'pnpm 历史未决', kind: 'pending' }),
  ], [])
  assert.equal(search.has('m_rule2'), false, 'rebuild 同样排除 rule')
  assert.equal(search.has('m_event2'), false, 'rebuild 排除旧事件')
  assert.equal(search.has('m_pending2'), false, 'rebuild 排除旧未决')
  assert.equal(search.size, 0)
  const semantic = await search.search({ query: 'pnpm', purpose: 'owner', limit: 10 })
  assert.equal(semantic.some((h) => h.record.kind === 'rule'), false, 'owner 语义搜索也不含 rule')
  const literal = await search.literal({ needle: 'pnpm', purpose: 'owner', limit: 10 })
  assert.equal(literal.some((h) => h.record.kind === 'rule'), false, '字面搜索也不含 rule')
  const listed = await search.list({ current: { workspaceId: '/repo/a', sessionId: 's' }, limit: 10 })
  assert.equal(listed.some((h) => h.record.kind === 'rule'), false, 'filter-only 列表也不含 rule')
  // 直接核对 access.eligible 的排除位次：ownerView 也不能把它放出来。
  assert.equal(eligible({ ref: 'mem', record: { id: 'm_x', kind: 'rule', status: 'active', workspaceId: '/repo/a', hidden: false } }, {
    current: { workspaceId: '/repo/a', sessionId: 's' }, purpose: 'owner', ownerView: true, cfg: cfgNoGate,
  }), false, 'rule 在 ownerView 之前就被排除')
})

test('privateWorkspaces:Windows 正/反斜杠和尾斜杠归一', async () => {
  const cfgPath = testConfig({ privateWorkspaces: ['C:/repo/priv/'] })
  const search = createSearch({ cfg: cfgPath, rankCfg: { ...cfgPath.decay, ...cfgPath.scoring }, embedder: noEmbedder, logger: console })
  const record = memory({ id: 'm_priv', content: 'private pnpm', workspaceId: 'C:\\repo\\priv\\sub' })
  search.upsertMemory(record)
  assert.equal(search.canAccess(record, 'mem', {
    current: { workspaceId: 'C:/repo/priv/sub', sessionId: 's' }, includeArchived: true,
  }), true, '同域不同分隔符可访问')
  assert.equal(search.canAccess(record, 'mem', {
    current: { workspaceId: 'C:/repo/other', sessionId: 's' }, includeArchived: true,
  }), false, '异地 private 不可访问')
})

test('filter-only list:纯时间窗/纯 session 可枚举', async () => {
  const search = createSearch({ cfg, rankCfg, embedder: noEmbedder, logger: console })
  const now = Date.now()
  search.upsertMemory(memory({ id: 'm_t1', content: '时间窗一', sessionId: 's1', eventTime: new Date(now - 86_400_000).toISOString() }))
  search.upsertMemory(memory({ id: 'm_t2', content: '时间窗二', sessionId: 's2', eventTime: new Date(now - 2 * 86_400_000).toISOString() }))
  const bySession = await search.list({ current: { workspaceId: '/repo/a', sessionId: 's1' }, sessionFilter: 's1', limit: 10 })
  assert.deepEqual(bySession.map((h) => h.id), ['m_t1'])
  const byTime = await search.list({
    current: { workspaceId: '/repo/a', sessionId: 's1' },
    timeWindow: { from: now - 36 * 3_600_000, to: now }, limit: 10,
  })
  assert.deepEqual(byTime.map((h) => h.id), ['m_t1'])
})

// ── 唯一注入门槛(2026-12-21):embedding 粗召回 → 重排打分 → 重排分门槛 ──────────

/** 可控 embedder:查询向量固定 [1,0],便于用 withCos() 精确构造"命中余弦"。 */
function vectorEmbedder() {
  return {
    model: 'test-model',
    available: async () => true,
    embedQuery: async () => [1, 0],
    embedChunks: async () => undefined,
  }
}

/**
 * 构造"与查询向量夹角恰好为 cos"的记录:查询向量是 [1,0],所以单位向量取 [cos, √(1-cos²)]。
 * 注意别写成 [cos, 0] —— 那样与 [1,0] 的余弦恒为 1,缩放不改变方向(实测踩过)。
 */
function withCos(record, cos) {
  const y = Math.sqrt(Math.max(0, 1 - cos * cos))
  // 向量挂在**当前模型**的组下(0.7.0):检索按模型键取向量,写旧字段 chunks 会变成"这条没有向量"。
  const made = withVectors(record, 'test-model', [{ text: record.content, embedding: [cos, y] }])
  rerankFixtures.set(made.content, cos)
  return made
}

test('唯一门槛:重排分决定顺序与整题准入,低余弦高重排压过高余弦;注入与手动召回同口径', async () => {
  const c = testConfig({ rerank: { modelPath: '/fake/reranker.gguf', injectMinRelevance: 0.55 } })
  const search = createSearch({ cfg: c, rankCfg: { ...c.decay, ...c.scoring }, embedder: vectorEmbedder(), logger: { info: () => {} } })
  const highCos = withCos(memory({ id: 'm_high_cos', content: '余弦高但重排不相关' }), 0.90)
  const lowCos = withCos(memory({ id: 'm_low_cos', content: '余弦低但重排很相关' }), 0.10)
  rerankFixtures.set(highCos.content, 0.30)
  rerankFixtures.set(lowCos.content, 0.90)
  search.rebuild([highCos, lowCos], [])
  for (const purpose of ['inject', 'recall']) {
    const hits = await search.search({ query: '红烧肉怎么做才好吃', purpose, current: { workspaceId: '/repo/a', sessionId: 's' }, limit: 10 })
    assert.deepEqual(hits.map((h) => h.id), ['m_low_cos', 'm_high_cos'], `${purpose}: 排序看重排分,低余弦高重排排第一;余弦不再卡准入`)
    assert.equal(hits[0].relevance, 0.90, '排序相关性分是重排分,不是余弦')
    assert.equal(hits[1].relevance, 0.30)
  }
  // 二者都进入重排候选(不再有 0.2/0.46/0.55 余弦门槛),门槛只卡在最终重排分上。
  const diag = await search.diagnose({ query: '红烧肉怎么做才好吃', purpose: 'inject', current: { workspaceId: '/repo/a', sessionId: 's' }, limit: 10 })
  assert.deepEqual(diag.vectorIds.sort(), ['m_high_cos', 'm_low_cos'])
  assert.deepEqual(diag.gate, { enabled: true, kind: 'rerank', threshold: 0.55 })
  assert.equal(diag.rerank.injectGatePassed, true)
  assert.equal(diag.rerank.injectTopRelevance, 0.9)
})

test('余弦只做粗召回:低于旧及格线/旧闸门的候选仍交重排决定,重排分过线即可命中', async () => {
  const search = createSearch({ cfg, rankCfg, embedder: vectorEmbedder(), logger: { info: () => {} } })
  search.rebuild([
    withCos(memory({ id: 'm_below', content: '低相似度的一条' }), 0.15),
    withCos(memory({ id: 'm_above', content: '刚过旧及格线的一条' }), 0.25),
  ], [])
  const current = { workspaceId: '/repo/a', sessionId: 's' }
  for (const purpose of ['inject', 'recall']) {
    const hits = await search.search({ query: '红烧肉怎么做才好吃', purpose, current, limit: 10 })
    assert.deepEqual(hits.map((h) => h.id).sort(), ['m_above', 'm_below'], `${purpose}: 不再用余弦门槛淘汰,由重排分 0.001 唯一门槛决定`)
  }
  const diag = await search.diagnose({ query: '红烧肉怎么做才好吃', purpose: 'recall', current, limit: 10 })
  assert.equal(diag.cos.m_below, 0.15, '诊断仍记原始余弦')
  assert.deepEqual(diag.vectorIds.sort(), ['m_above', 'm_below'], '两条都进入重排候选')
})

test('重排必需:未配置/关闭/加载失败/未就绪都返回不可用(不召回、不回退余弦),原因明确', async () => {
  const baseCfg = testConfig()
  const record = withCos(memory({ id: 'm_ready', content: '即使余弦很高也不能绕过重排' }), 0.99)
  const current = { workspaceId: '/repo/a', sessionId: 's' }
  const cases = [
    ['未配置重排模型', { ...baseCfg, rerank: { ...baseCfg.rerank, modelPath: '' } }, defaultReranker(), 'rerank-missing'],
    ['重排已关闭', { ...baseCfg, rerank: { ...baseCfg.rerank, enabled: false, modelPath: '/fake/reranker.gguf' } }, defaultReranker(), 'rerank-disabled'],
    ['加载失败', { ...baseCfg, rerank: { ...baseCfg.rerank, modelPath: '/fake/reranker.gguf' } }, { ...defaultReranker(), isReady: () => false, describe: () => ({ status: 'failed', failure: '本地重排加载失败:模型文件不存在' }) }, 'rerank-failed'],
    ['加载中', { ...baseCfg, rerank: { ...baseCfg.rerank, modelPath: '/fake/reranker.gguf' } }, { ...defaultReranker(), isReady: () => false, describe: () => ({ status: 'loading', failure: '' }) }, 'rerank-loading'],
    ['状态检查异常', { ...baseCfg, rerank: { ...baseCfg.rerank, modelPath: '/fake/reranker.gguf' } }, { ...defaultReranker(), isReady: () => { throw new Error('probe failed') } }, 'rerank-failed'],
  ]
  for (const [label, cfgCase, reranker, code] of cases) {
    const search = rawCreateSearch({ cfg: cfgCase, rankCfg: { ...cfgCase.decay, ...cfgCase.scoring }, embedder: vectorEmbedder(), reranker, logger: { info: () => {} } })
    search.rebuild([record], [])
    const status = await search.semanticStatus()
    assert.equal(status.ready, false, label)
    assert.equal(status.kind, 'rerank', label)
    assert.equal(status.code, code, label)
    for (const purpose of ['inject', 'recall']) {
      assert.equal(await search.search({ query: '任意查询', purpose, current }), null, `${label}: ${purpose} 必须不可用,不能拿余弦兜底`)
      const diag = await search.diagnose({ query: '任意查询', purpose, current })
      assert.equal(diag.hits.length, 0, `${label}: 诊断不返回余弦命中`)
      assert.equal(diag.unavailable.code, code)
      assert.ok(diag.unavailable.reason.length > 0)
    }
  }
})

test('向量路不可用 → search.search 返回 null(没有第二条召回通道),vectorReady() 为 false', async () => {
  // 2026-11-24 裁决:向量路是唯一召回入口。null 表示"检索这个能力不可用",
  // 与"确实没想起事"的空数组分开(注入侧据此给"需要配 embedding"的诚实提示)。
  const search = createSearch({ cfg, rankCfg, embedder: noEmbedder, logger: { info: () => {} } })
  // 池子里放一条与查询逐字相同的记录:证明"词面命中"不会被任何旁路捡回来。
  search.upsertMemory(memory({ id: 'm_target', content: '红烧肉怎么做才好吃' }))
  const current = { workspaceId: '/repo/a', sessionId: 's2' }
  assert.equal(await search.vectorReady(), false, 'embedder.available() 为 false → vectorReady() 为 false')
  for (const purpose of ['inject', 'recall']) {
    const hits = await search.search({ query: '红烧肉怎么做才好吃', purpose, current })
    assert.equal(hits, null, `${purpose}: 向量路不可用必须返回 null(不是空数组,也不是词面结果)`)
  }
})

test('查询向量失败(embedQuery 返回 null / 空数组)→ 同样返回 null,不拿别的东西充数', async () => {
  // 与"端点根本没配"分开:端点本身可用(vectorReady=true),但这一条查询没有向量。
  const builds = [
    ['返回 null', { available: async () => true, model: 'test-model', embedQuery: async () => null, embedChunks: async () => undefined }],
    ['返回空数组', { available: async () => true, model: 'test-model', embedQuery: async () => [], embedChunks: async () => undefined }],
  ]
  for (const [label, brokenQuery] of builds) {
    const search = createSearch({ cfg, rankCfg, embedder: brokenQuery, logger: { info: () => {} } })
    search.rebuild([memory({ id: 'm_target', content: '红烧肉怎么做才好吃' })], [])
    assert.equal(await search.vectorReady(), true, `${label}: 端点可用`)
    const hits = await search.search({
      query: '红烧肉怎么做才好吃',
      purpose: 'inject',
      current: { workspaceId: '/repo/a', sessionId: 's2' },
    })
    assert.equal(hits, null, `${label}: 查询向量失败 → null(不拿别的东西充数,也不是空数组)`)
  }
})

test('单一路径:embedding 负责粗召回,重排决定命中与排序;不再有词面辅路', async () => {
  const splitEmbedder = { ...embedder, embedQuery: async () => [1, 0] }
  const preferVector = {
    ...defaultReranker(),
    rank: async (_query, docs) => ({ scores: docs.map((doc) => (doc.includes('不相干的描述') ? 0.9 : 0.02)), elapsedMs: 1 }),
  }
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder: splitEmbedder, reranker: preferVector, logger: { info: () => {} } })
  search.upsertMemory(withVectors(memory({ id: 'm_orthogonal', content: 'anchor token 词面命中但向量正交' }),
    splitEmbedder.model, [{ text: 'anchor token 词面命中但向量正交', embedding: [0, 1] }]))
  search.upsertMemory(withVectors(memory({ id: 'm_vector', content: '完全不相干的描述' }),
    splitEmbedder.model, [{ text: '完全不相干的描述', embedding: [1, 0] }]))
  const current = { workspaceId: '/repo/a', sessionId: 's2' }
  const hits = await search.search({ query: 'anchor token', purpose: 'inject', current, limit: 5 })
  assert.deepEqual(hits.map((h) => h.id), ['m_vector', 'm_orthogonal'], 'embedding 余弦为 0 的候选也交给重排;结果按重排分决定')
  assert.equal(hits[0].relevance, 0.9, '相关性分来自重排')
  assert.equal(hits[1].relevance, 0.02)
  const diag = await search.diagnose({ query: 'anchor token', purpose: 'recall', current, limit: 5 })
  assert.equal(diag.vectorRan, true)
  assert.deepEqual(diag.vectorIds, ['m_vector', 'm_orthogonal'], '两条都有候选向量并送重排')
  assert.equal('bm25Ids' in diag, false, '诊断里不再有词面路候选集')
  assert.equal('bm25Raw' in diag, false, '诊断里不再有词面原始分')
})

test('排序:只有 embedding 粗召回 → 重排一条机制,不再接受 legacy RRF/余弦策略回放', () => {
  for (const relevance of ['rrf', 'cosine']) {
    assert.throws(
      () => createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder: vectorEmbedder(), logger: { info: () => {} }, retrievalPolicy: { relevance } }),
      /只有一条路/,
      `retrievalPolicy.relevance=${relevance} 不得再开第二套检索`,
    )
  }
})

test('排序:普通历史问题保真旧的高余弦;明确问现在/最新才让更新记录压过较早证据', async () => {
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder: vectorEmbedder(), logger: { info: () => {} } })
  search.rebuild([
    withCos(memory({ id: 'm_old_relevant', content: '较早但更相关的证据', sessionId: 's-old', createdAt: isoDaysAgo(60), eventTime: isoDaysAgo(60) }), 0.90),
    withCos(memory({ id: 'm_new_weaker', content: '较新但相似度低些', sessionId: 's-new', createdAt: isoDaysAgo(1), eventTime: isoDaysAgo(1) }), 0.70),
  ], [])
  const current = { workspaceId: '/repo/a', sessionId: 's' }
  const history = await search.search({ query: 'When did I visit the museum?', purpose: 'inject', current, nowMs: NOW, limit: 5 })
  assert.deepEqual(history.map((h) => h.id), ['m_old_relevant', 'm_new_weaker'], '普通历史问题不让时间衰减压过更高的余弦')
  const latest = await search.search({ query: 'What is my current preference now?', purpose: 'inject', current, nowMs: NOW, limit: 5 })
  assert.deepEqual(latest.map((h) => h.id), ['m_new_weaker', 'm_old_relevant'], '明确问最新时仍用时间衰减解决新旧冲突')
})

test('向量存储：Float32Array 等数值 typed array 与普通数组同样参与余弦和维度防呆', async () => {
  const record = withCos(memory({ id: 'm_typed', content: '二进制缓存解出的向量' }), 0.9)
  record.vectors['test-model'].chunks[0].embedding = Float32Array.from([0.8, 0.6])
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder: vectorEmbedder(), logger: { info: () => {} } })
  search.rebuild([record], [])
  const diag = await search.diagnose({ query: '普通查询', purpose: 'inject', current: { workspaceId: '/repo/a', sessionId: 's' }, limit: 5 })
  assert.equal(diag.dimMismatch, 0)
  assert.equal(diag.unvectored, 0)
  assert.equal(diag.queryDim, 2)
  assert.ok(Math.abs(diag.cosExact.m_typed - 0.8) < 1e-6, 'typed array 应按真实方向算出 0.8，而不是被当坏向量返回 0')
  assert.deepEqual(diag.hits.map((hit) => hit.id), ['m_typed'])
})

test('排序:最终名额按来源递减——热缓冲同会话多条仍可入选但不挤满全部位置', async () => {
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder: vectorEmbedder(), logger: { info: () => {} } })
  const hot = (id, content, sessionId, cos) => withCos({
    id, content, sessionId, workspaceId: '/repo/a', workspaceLabel: 'a',
    turn: 1, startSeq: 1, endSeq: 2, digested: false, createdAt: isoDaysAgo(0),
  }, cos)
  const records = [
    ...[[0.95, 'a'], [0.90, 'b'], [0.85, 'c'], [0.80, 'd'], [0.75, 'e']].map(([cos, id]) => hot(`hb_same_${id}`, `同会话 ${id}`, 's-repeat', cos)),
    hot('hb_other', '另一会话的证据', 's-other', 0.65),
  ]
  search.rebuild([], records)
  const hits = await search.search({ query: '普通查询', purpose: 'inject', current: { workspaceId: '/repo/a', sessionId: 's' }, limit: 5 })
  assert.equal(hits.length, 5)
  assert.ok(hits.some((hit) => hit.id === 'hb_other'), '其他来源的可用证据应有机会进入前 5')
  assert.equal(hits.filter((hit) => hit.record.sessionId === 's-repeat').length, 4, '同会话高相关事实不是硬性一条封顶')
  assert.deepEqual(hits.map((hit) => hit.id), ['hb_same_a', 'hb_same_b', 'hb_same_c', 'hb_other', 'hb_same_d'], '按每次扣减来源惩罚后的优先序返回')
})

test('向量防呆:库中向量维度与端点不符 → 跳过不混算,并触发一次重嵌入回调', async () => {
  const mismatches = []
  const embedder = {
    model: 'test-model',
    available: async () => true,
    embedQuery: async () => [1, 0, 0],
    embedChunks: async () => undefined,
    dimension: () => 3,
    noteDegraded: () => {},
  }
  const search = createSearch({
    cfg, rankCfg, embedder, logger: { info: () => {} },
    onVectorMismatch: () => mismatches.push(1),
  })
  search.rebuild([withVectors(memory({ id: 'm_old_dim', content: '完全不相干的内容' }),
    'test-model', [{ text: '完全不相干的内容', embedding: [1, 0] }])], [])
  const current = { workspaceId: '/repo/a', sessionId: 's2' }
  const hits = await search.search({ query: '红烧肉怎么做才好吃', purpose: 'inject', current })
  assert.deepEqual(hits.map((h) => h.id), [], '维度不符的向量不参与打分(不会被当成命中)')
  assert.equal(mismatches.length, 1, '触发一次重嵌入')
  await search.search({ query: '红烧肉怎么做才好吃', purpose: 'inject', current })
  assert.equal(mismatches.length, 1, '5 分钟内不重复触发(日志/kick 节流)')
})

test('检索失败契约:抛错返回 null(区分"没想起事"与"检索坏了")', async () => {
  const logs = []
  const broken = {
    available: async () => { throw new Error('embedder 炸了') },
    model: '',
    embedQuery: async () => null,
    embedChunks: async () => undefined,
  }
  const search = createSearch({ cfg, rankCfg, embedder: broken, logger: { info: (m) => logs.push(m) } })
  search.rebuild([memory({ id: 'm_1', content: '随便一条' })], [])

  // 回归:旧实现把异常直接抛给调用方,于是 inject/tools 两侧的 `hits === null` 是死代码,
  // §4.2 承诺的"记忆检索暂时不可用"永远说不出口(真实失败被静默吞成"没想起事")。
  const hits = await search.search({ query: '随便', purpose: 'inject', current: { workspaceId: '/repo/a', sessionId: 's' } })
  assert.equal(hits, null, '抛错必须收敛成 null')
  assert.equal(logs.length, 1, '降级要留一行日志')
  assert.equal(logs[0].includes('embedder 炸了'), false, '意外异常 message 不进日志,只记安全错误类型')
  assert.equal(search.lastFailure().includes('embedder 炸了'), false, '失败原因同样不携带底层 message')

  // 对照组:"没有命中"仍是空数组,不能被当成故障(向量路可用、查询向量也有,但语料为空)
  const empty = createSearch({ cfg, rankCfg, embedder, logger: { info: () => {} } })
  assert.deepEqual(await empty.search({ query: '随便', current: { workspaceId: '/repo/a', sessionId: 's' } }), [])
})

test('检索安全日志:embedQuery 意外抛错时 search/diagnose 只记错误类型,不泄露查询正文', async () => {
  const logs = []
  const secret = 'SECRET_USER_QUERY_TOKEN_42'
  const broken = {
    available: async () => true,
    model: 'm',
    embedQuery: async () => { throw new Error(`failed for ${secret}`) },
    embedChunks: async () => undefined,
  }
  const search = createSearch({ cfg, rankCfg, embedder: broken, logger: { info: (m) => logs.push(m) } })
  search.rebuild([], [])
  const current = { workspaceId: '/repo/a', sessionId: 's' }
  assert.equal(await search.search({ query: secret, purpose: 'inject', current }), null)
  assert.equal(search.lastFailure().includes(secret), false)
  assert.equal(logs.some((line) => line.includes(secret)), false)
  assert.equal(logs.at(-1), 'memory: 检索失败(诚实降级为 null): Error')
  logs.length = 0
  assert.equal(await search.diagnose({ query: secret, purpose: 'inject', current }), null)
  assert.equal(search.lastFailure().includes(secret), false)
  assert.equal(logs.some((line) => line.includes(secret)), false)
  assert.equal(logs.at(-1), 'memory: 检索诊断失败(降级为 null): Error')
})

// ── 近期动态旧选择器已整条删除 ────────────────────────────────────────────────

test('近期动态已删除:search 不再暴露 openingDigest 选择器,普通语料维护与检索仍正常', async () => {
  const search = createSearch({ cfg, rankCfg, embedder: noEmbedder, logger: { info: () => {} } })
  // 即使池里有很多近日本地事件,也不再存在“零命中时挑几条补位”的入口。
  search.rebuild([
    memory({ id: 'd_new', content: '昨天的新进展', eventTime: isoDaysAgo(1), importance: 5 }),
    memory({ id: 'd_mid', content: '三天前的进展', eventTime: isoDaysAgo(3), importance: 9 }),
    memory({ id: 'd_third', content: '五天前的进展', eventTime: isoDaysAgo(5), importance: 7 }),
  ], [])
  assert.equal('openingDigest' in search, false)
  assert.equal(search.get('d_new').record.content, '昨天的新进展', '历史事件仍留在语料中,不因删功能被删数据')
  assert.equal(search.has('d_mid'), true)
  assert.equal(typeof search.recentUserTexts, 'function', '查询增强用的 recentUserTexts 保留')
  assert.equal(typeof search.canAccess, 'function')
})

test('段即片段精修:只有多段长文本的命中段直出;未分段长条目仍裁到 excerptChars(§4.2,V1.1)', () => {
  const search = createSearch({ cfg, rankCfg, embedder: noEmbedder, logger: { info: () => {} } })
  const longContent = '很长的分段内容。'.repeat(100) // ≈800 字符 > excerptChars(300)
  const hitChunk = '命中段本体。'.repeat(60) // ≈360 字符,也超 300
  // 真正被滑动窗切成多段:命中段整段直出。
  // 段数由检索从**当前模型**那一组向量带出来(hit.hitChunkCount),不是读 record.chunks
  // ——多模型并存时别的模型段数不能拿来判断"这条是不是分段文本"。
  assert.equal(search.excerptFor({
    record: { content: longContent },
    hitChunkText: hitChunk,
    hitChunkCount: 2,
  }, ['内容']), hitChunk)
  // 单 chunk 的 hitChunkText 就是全文:必须裁到 excerptChars
  const oneChunk = search.excerptFor({
    record: { content: longContent },
    hitChunkText: longContent,
    hitChunkCount: 1,
  }, ['分段'])
  assert.ok(oneChunk.length <= cfg.excerptChars + 30, `单 chunk 应裁到 excerptChars 附近,实际 ${oneChunk.length}`)
  // 未分段长条目:仍按查询词窗口裁剪
  const clipped = search.excerptFor({ record: { content: longContent } }, ['分段'])
  assert.ok(clipped.length <= cfg.excerptChars + 30, `应裁到 excerptChars 附近,实际 ${clipped.length}`)
  assert.ok(clipped.length < longContent.length)
})

test('旧 entity 加权已移除:entity 字段、路径重合与近期对话都不改变最终分', async () => {
  // 传一个仍会被调用但不应再影响排序的 turns 替身:旧 entity 窗口及 recentTexts 已删除。
  let recentReads = 0
  const turns = { recentTexts: () => { recentReads += 1; return ['我们在聊 web 包的构建'] } }
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder, logger: { info: () => {} }, turns })
  const withEntity = memory({ id: 'm_entity', content: '构建相关的约定 pnpm 甲', entity: 'web', scope: 'global', workspaceId: '/repo/a' })
  const plain = memory({ id: 'm_plain', content: '构建相关的约定 pnpm 乙', scope: 'global', workspaceId: '/repo/a' })
  // 两条同分同源,避免内容/重排差干扰;若旧 entity 加权仍在,m_entity 会被抬高。
  rerankFixtures.set(withEntity.content, 0.8)
  rerankFixtures.set(plain.content, 0.8)
  search.rebuild([withEntity, plain], [])
  const find = (hits, id) => hits.find((h) => h.id === id)
  for (const current of [
    { workspaceId: '/repo/a/packages/web', sessionId: 's1' },
    { workspaceId: '/repo/a', sessionId: 's1' },
    { workspaceId: '/repo/a', sessionId: 's9' },
  ]) {
    const hits = await search.search({ query: '构建 约定', current, purpose: 'inject', limit: 5 })
    const a = find(hits, 'm_entity')
    const b = find(hits, 'm_plain')
    assert.equal(a.parts.entity, undefined)
    assert.deepEqual(Object.keys(a.parts).sort(), ['branch', 'relevance', 'time', 'workspace'])
    assert.equal('entity' in a.parts, false, '排序明细不再有 entity')
    assert.equal(a.score, b.score, '带 entity 字段不改变最终分')
    assert.equal(a.parts.workspace, 1, '路径只是 workspaceId 的普通组成部分,不再额外按 entity 重合加权')
  }
  assert.equal(recentReads, 0, '排序不读取近期对话做实体匹配')
})

test('单一路径:不再按冷启动收紧异地候选;跨域热缓冲取决于重排,不设余弦及格线', async () => {
  const search = createSearch({ cfg: testConfig(), rankCfg: { ...cfg.decay, ...cfg.scoring }, embedder: vectorEmbedder(), logger: { info: () => {} } })
  const remote = withCos({
    id: 'hb_remote_weak', sessionId: 's-hot', workspaceId: '/repo/b', workspaceLabel: 'b',
    turn: 1, startSeq: 1, endSeq: 2, content: '异地弱相关记录', digested: false, createdAt: isoDaysAgo(1),
  }, 0.10)
  rerankFixtures.set(remote.content, 0.60)
  search.rebuild([memory({ id: 'm_local1', content: '本地记忆一' }), memory({ id: 'm_local2', content: '本地记忆二' })], [remote])
  const hits = await search.search({ query: 'pnpm', current: { workspaceId: '/repo/a', sessionId: 's' }, purpose: 'inject', limit: 10 })
  assert.ok(hits.some((h) => h.id === 'hb_remote_weak'), '弱余弦异地热缓冲也交重排,重排分过线即命中')
  assert.equal(hits.find((h) => h.id === 'hb_remote_weak').parts.workspace, 0.8, '异地系数始终 0.8,没有冷启动 ×0.625 旧路径')
  const diag = await search.diagnose({ query: 'pnpm', current: { workspaceId: '/repo/a', sessionId: 's' }, purpose: 'inject', limit: 10 })
  assert.equal(diag.coldStart, false, '单一路径不再报冷启动余弦收紧')
})

test('diagnose:返回单路诊断字段(hits / vectorIds / cos / vectorRan / coldStart / poolSize / gate + 模型口径)', async () => {
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder, logger: { info: () => {} } })
  search.rebuild([memory({ id: 'm_diag', content: '诊断 pnpm 记忆' })], [])
  const diag = await search.diagnose({ query: 'pnpm', purpose: 'inject', current: { workspaceId: '/repo/a', sessionId: 's' }, limit: 5 })
  assert.deepEqual(
    Object.keys(diag).sort(),
    ['coldStart', 'cos', 'cosExact', 'dimMismatch', 'gate', 'hits', 'policy', 'poolSize', 'queryDim', 'rerank', 'unvectored', 'vectorIds', 'vectorModel', 'vectorRan'],
    '诊断字段集合 = 单一路径 + 重排诊断;词面路字段已删',
  )
  assert.ok(diag.hits.some((h) => h.id === 'm_diag'))
  assert.deepEqual(diag.vectorIds, ['m_diag'], '向量候选可见')
  assert.equal(diag.vectorRan, true, '向量路确实跑了')
  assert.equal(diag.cos.m_diag > 0.2, true, '诊断带该条的原始余弦')
  assert.equal(Math.abs(diag.cosExact.m_diag - diag.cos.m_diag) < 1e-4, true, 'cosExact 保留四位舍入前的余弦供离线精确消融')
  assert.equal(diag.poolSize, 1, '池子大小如实报')
  assert.equal(diag.coldStart, false, '单一路径无冷启动余弦收紧')
  assert.deepEqual(diag.gate, { enabled: true, kind: 'rerank', threshold: 0.001 }, '诊断只报重排分这一条门槛')
  assert.equal(diag.rerank.applied, true, '重排确实生效')
  // 模型口径的三个字段要有真值,不能只在字段表里出现:召回试验台靠它们解释"为什么没召回"。
  assert.equal(diag.vectorModel, 'lex-test', '如实报当前模型(夹具向量就在这个模型下)')
  assert.equal(Number.isInteger(diag.queryDim) && diag.queryDim > 0, true, '列出查询向量维度，维度不符时可与模型向量对照')
  assert.equal(diag.unvectored, 0, '这条有当前模型的向量,不应计入 unvectored')
  assert.equal(diag.dimMismatch, 0, '维度一致 → 不计维度不符')
})

// ── 单一语义路径:embedding 粗召回 → 重排定序 → 重排分唯一门槛 ──────────────────
const rerankEmbedder = {
  model: 'rerank-test',
  available: () => true,
  embedQuery: async () => [1, 0],
  embedChunks: async (text) => [{ text, embedding: [1, 0] }],
}

/** 给固定方向的查询向量 [1,0] 造精确余弦：embedding=[cos,sin] 且 eventTime 等系数全相同。 */
function semanticMemory(id, content, cos, over = {}) {
  const base = {
    id, content, kind: 'note', scope: 'workspace', scopeId: '/repo/a', title: content,
    scopeNote: '范围', blocks: [{ id: 'summary', role: 'summary', text: content }],
    topic: '依赖管理', sourceCaptureIds: [], revision: 1, vectorsRevision: 1,
    source: 'user', importance: 5, confidence: 0.9,
    eventTime: isoDaysAgo(2), workspaceId: '/repo/a', workspaceLabel: 'a',
    sessionId: `s-${id}`, status: 'active', createdAt: isoDaysAgo(2), updatedAt: isoDaysAgo(2),
    ...over,
  }
  return withVectors(base, rerankEmbedder.model, [{ text: content, embedding: [cos, Math.sqrt(1 - cos * cos)] }])
}

function rerankCfg(patch = {}) {
  return testConfig({
    inlineBudgetMs: 1000,
    rerank: { enabled: true, modelPath: '/fake/reranker.gguf', timeoutMs: 500, ...patch },
  })
}

test('本地重排:embedding 粗召回的候选全部送重排,重排分决定顺序;支持 hitChunk 输入', async () => {
  const c = rerankCfg()
  const calls = []
  const reranker = {
    isReady: () => true,
    rank: async (query, docs, options) => {
      calls.push({ query, docs, options })
      return { scores: docs.map((doc) => (doc.includes('低余弦但重排最信') ? 0.97 : doc.includes('高余弦') ? 0.08 : 0.06)), elapsedMs: 23 }
    },
  }
  const search = createSearch({ cfg: c, rankCfg: { ...c.decay, ...c.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  search.rebuild([
    semanticMemory('m_high', '高余弦但重排不喜欢', 0.8),
    semanticMemory('m_low', '低余弦但重排最信', 0.5),
    semanticMemory('m_drop', '低于旧宽闸门也照样送重排', 0.44),
  ], [])
  const current = { workspaceId: '/repo/a', sessionId: 'current' }
  const diag = await search.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(diag.hits.map((hit) => hit.id), ['m_low', 'm_high', 'm_drop'], '重排把低余弦候选抬到第一;没有余弦候选门槛')
  assert.equal(diag.hits.find((hit) => hit.id === 'm_low').relevance, 0.97, '相关性分来自重排,不是余弦')
  assert.equal(diag.hits.find((hit) => hit.id === 'm_high').relevance, 0.08)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].query, 'needle question', '重排只看查询与候选正文')
  assert.equal(calls[0].docs.length, 3, '三条 embedding 候选都交给重排')
  assert.ok(calls[0].options.timeoutMs > 0 && calls[0].options.timeoutMs <= 1000, '单次等待受总预算约束')
  assert.equal(diag.rerank.active, true)
  assert.equal(diag.rerank.required, true)
  assert.equal(diag.rerank.applied, true)
  assert.equal(diag.rerank.candidates, 3)
  assert.equal(diag.rerank.candidateMultiplier, 4)
  assert.equal(diag.rerank.input, 'content')
  assert.equal(diag.rerank.elapsedMs, 23)
  assert.equal('gateSoloCos' in diag.rerank, false, '重排专用余弦门槛已撤掉')
  assert.deepEqual(diag.cosExact.m_low.toFixed(2), '0.50', '诊断仍保留原余弦供归因')

  // hitChunk 输入:只送最优命中片段,不送整条正文。
  const chunkCalls = []
  const chunkReranker = {
    isReady: () => true,
    rank: async (_query, docs) => { chunkCalls.push(docs); return { scores: docs.map(() => 0.8), elapsedMs: 1 } },
  }
  const cChunk = rerankCfg({ input: 'hitChunk' })
  const chunkSearch = createSearch({ cfg: cChunk, rankCfg: { ...cChunk.decay, ...cChunk.scoring }, embedder: rerankEmbedder, reranker: chunkReranker, logger: { info: () => {} } })
  chunkSearch.rebuild([withVectors({
    id: 'm_chunk', content: '整条很长的正文', kind: 'note', scope: 'workspace', scopeId: '/repo/a',
    title: '长笔记', scopeNote: '范围', blocks: [{ id: 'summary', role: 'summary', text: '整条很长的正文' }],
    topic: 'chunk', sourceCaptureIds: [], revision: 1, vectorsRevision: 1,
    source: 'user', importance: 5, confidence: 0.9, workspaceLabel: 'a',
    eventTime: isoDaysAgo(2), workspaceId: '/repo/a', sessionId: 's-chunk', status: 'active',
    createdAt: isoDaysAgo(2), updatedAt: isoDaysAgo(2),
  }, rerankEmbedder.model, [
    { text: '第一段命中片段 HIT_CHUNK', embedding: [0.8, 0.6] },
    { text: '别的不相关片段', embedding: [0, 1] },
  ])], [])
  const chunkDiag = await chunkSearch.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(chunkCalls, [['第一段命中片段 HIT_CHUNK']])
  assert.equal(chunkDiag.rerank.input, 'hitChunk')
  assert.equal(chunkDiag.hits[0].relevance, 0.8)
})

test('唯一注入门槛:整题最高重排分低于 0.001 才全拦;自动注入与手动召回同口径;0 可关闭', async () => {
  const current = { workspaceId: '/repo/a', sessionId: 'current' }
  const records = [semanticMemory('m_a', '候选甲', 0.8), semanticMemory('m_b', '候选乙', 0.5)]
  let byDoc = new Map([['候选甲', 0.0005], ['候选乙', 0.0001]])
  const reranker = {
    isReady: () => true,
    rank: async (_query, docs) => ({ scores: docs.map((doc) => byDoc.get(doc)), elapsedMs: 3 }),
  }
  const c = rerankCfg()
  const search = createSearch({ cfg: c, rankCfg: { ...c.decay, ...c.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  search.rebuild(records, [])

  const below = await search.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(below.hits, [], '最高重排分 0.0005 < 0.001:本轮所有候选都不注入')
  const blockedReuse = {}
  assert.deepEqual(await search.search({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW, reuse: blockedReuse }), [], '正式 search 入口也返回空')
  assert.equal(blockedReuse.injectGate?.blocked, true, '整题拦截状态随本回合 reuse 传出,禁止回退全池绕闸')
  assert.equal(blockedReuse.injectGate?.topRelevance, 0.0005)
  assert.equal(below.rerank.applied, true)
  assert.equal(below.rerank.reason, 'inject-threshold')
  assert.equal(below.rerank.injectMinRelevance, 0.001)
  assert.equal(below.rerank.injectTopRelevance, 0.0005)
  assert.equal(below.rerank.injectGatePassed, false)
  assert.deepEqual(await search.search({ query: 'needle question', purpose: 'recall', current, limit: 5, nowMs: NOW }), [], '手动语义召回同一门槛,不再绕过')

  byDoc = new Map([['候选甲', 0.001], ['候选乙', 0.0001]])
  const boundary = await search.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(boundary.hits.map((hit) => hit.id), ['m_a', 'm_b'], '等于阈值放行;整题通过后不逐条删低分候选')
  assert.equal(boundary.rerank.injectGatePassed, true)

  const off = rerankCfg({ injectMinRelevance: 0 })
  const offSearch = createSearch({ cfg: off, rankCfg: { ...off.decay, ...off.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  offSearch.rebuild(records, [])
  byDoc = new Map([['候选甲', 0.0005], ['候选乙', 0.0001]])
  assert.deepEqual((await offSearch.search({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })).map((hit) => hit.id), ['m_a', 'm_b'], '0 表示关闭阈值')
  assert.deepEqual((await offSearch.search({ query: 'needle question', purpose: 'recall', current, limit: 5, nowMs: NOW })).map((hit) => hit.id), ['m_a', 'm_b'], '手动召回同样可关阈值')

  // 预算不足:不启动重排、不回退余弦,诊断给出明确不可用原因。
  let lateCalls = 0
  const budgeted = rerankCfg({ injectMinRelevance: 0.001 })
  budgeted.inlineBudgetMs = 100
  const lateSearch = createSearch({
    cfg: budgeted, rankCfg: { ...budgeted.decay, ...budgeted.scoring }, embedder: rerankEmbedder,
    reranker: { isReady: () => true, rank: async () => { lateCalls += 1; return { scores: [0.9, 0.8], elapsedMs: 1 } } },
    logger: { info: () => {} },
  })
  lateSearch.rebuild(records, [])
  const lateDiag = await lateSearch.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW, budgetStartedAt: Date.now() - 100 })
  assert.equal(lateCalls, 0, '共享预算起点已耗尽:不启动本地重排')
  assert.equal(lateDiag.rerank.applied, false)
  assert.equal(lateDiag.unavailable.code, 'rerank-budget')
  assert.deepEqual(lateDiag.hits, [], '预算不足不注入,也不回退余弦')
  assert.equal(await lateSearch.search({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW, budgetStartedAt: Date.now() - 100 }), null)
})

test('本地重排失败:返回 null/抛错/预算为零都 fail-closed,绝不回退余弦', async () => {
  const c = rerankCfg()
  const current = { workspaceId: '/repo/a', sessionId: 'current' }
  const records = [
    semanticMemory('m_high', '稳定的高余弦', 0.8),
    semanticMemory('m_low', '旧闸门会拦掉', 0.5),
  ]
  for (const mode of ['null', 'throw']) {
    const logs = []
    const calls = []
    const reranker = {
      isReady: () => true,
      rank: async (_query, _docs, options) => {
        calls.push(options)
        if (mode === 'throw') throw new Error('SECRET_QUERY_TEXT adapter crash')
        return null
      },
    }
    const search = createSearch({ cfg: c, rankCfg: { ...c.decay, ...c.scoring }, embedder: rerankEmbedder, reranker, logger: { info: (message) => logs.push(message) } })
    search.rebuild(records, [])
    const diag = await search.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
    assert.deepEqual(diag.hits, [], `${mode}: 重排失败本轮不注入,不拿余弦充数`)
    assert.equal(diag.rerank.active, true)
    assert.equal(diag.rerank.applied, false)
    assert.equal(diag.rerank.reason, 'rerank-failed')
    assert.equal(diag.unavailable.code, 'rerank-failed')
    assert.equal(diag.unavailable.kind, 'rerank')
    assert.equal(calls.length, 1)
    assert.ok(calls[0].timeoutMs > 0 && calls[0].timeoutMs <= 1000)
    assert.equal(logs.some((line) => line.includes('SECRET_QUERY_TEXT')), false, '异常日志不记查询正文')
    assert.equal(await search.search({ query: 'needle question', purpose: 'recall', current, limit: 5, nowMs: NOW }), null, '手动语义召回同样不可用,不返回另一套结果')
  }

  // 总预算不够时不再启动重排,更不可能让注入超时或回退余弦。
  const zeroCalls = []
  const zeroBudget = rerankCfg({ timeoutMs: 500 })
  zeroBudget.inlineBudgetMs = 1
  const slowZeroEmbedder = { ...rerankEmbedder, embedQuery: async () => { await new Promise((resolve) => setTimeout(resolve, 8)); return [1, 0] } }
  const zeroSearch = createSearch({
    cfg: zeroBudget, rankCfg: { ...zeroBudget.decay, ...zeroBudget.scoring }, embedder: slowZeroEmbedder,
    reranker: { isReady: () => true, rank: async (...args) => { zeroCalls.push(args); return { scores: [0.9, 0.8], elapsedMs: 0 } } },
    logger: { info: () => {} },
  })
  zeroSearch.rebuild(records, [])
  const zeroDiag = await zeroSearch.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.equal(zeroCalls.length, 0, '无剩余预算不调用重排')
  assert.deepEqual(zeroDiag.hits, [], '预算不足不注入')
  assert.equal(zeroDiag.rerank.applied, false)
  assert.equal(zeroDiag.unavailable.code, 'rerank-budget')
})

test('手动语义召回同一路径:经重排打分、受同一门槛;不再有"recall 只看余弦"的第二套', async () => {
  const current = { workspaceId: '/repo/a', sessionId: 'current' }
  const records = [
    semanticMemory('m_high', '高余弦', 0.8),
    semanticMemory('m_low', '低余弦但重排最信', 0.3),
  ]
  let rankCalls = 0
  const reranker = {
    isReady: () => true,
    rank: async (_q, docs) => { rankCalls += 1; return { scores: docs.map((doc) => (doc.includes('最信') ? 0.9 : 0.1)), elapsedMs: 2 } },
  }
  const c = rerankCfg({ injectMinRelevance: 0.5 })
  const search = createSearch({ cfg: c, rankCfg: { ...c.decay, ...c.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  search.rebuild(records, [])
  const recall = await search.diagnose({ query: 'needle question', purpose: 'recall', current, limit: 5, nowMs: NOW })
  assert.equal(rankCalls, 1, '手动语义召回也经过重排')
  assert.deepEqual(recall.hits.map((hit) => hit.id), ['m_low', 'm_high'], '整题过 0.5 门槛后按重排分排序,不再用余弦重排')
  assert.equal(recall.hits[0].relevance, 0.9, '手动召回相关性也来自重排')
  assert.equal(recall.rerank.applied, true)
})

test('重排关闭/未就绪/只有空候选:显式不可用或无命中,不调用余弦排序', async () => {
  const current = { workspaceId: '/repo/a', sessionId: 'current' }
  const records = [semanticMemory('m_high', '高余弦', 0.8), semanticMemory('m_drop', '更低', 0.44)]
  let rankCalls = 0
  const reranker = {
    isReady: () => false,
    rank: async () => { rankCalls += 1; return { scores: [], elapsedMs: 0 } },
  }
  const offCfg = rerankCfg({ enabled: false })
  const offSearch = rawCreateSearch({ cfg: offCfg, rankCfg: { ...offCfg.decay, ...offCfg.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  offSearch.rebuild(records, [])
  const offDiag = await offSearch.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(offDiag.hits, [])
  assert.equal(offDiag.unavailable.code, 'rerank-disabled')
  assert.equal(await offSearch.search({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW }), null)
  assert.equal(offSearch.lastFailure().includes('重排已关闭'), true)

  const cNotReady = rerankCfg()
  const notReadySearch = rawCreateSearch({ cfg: cNotReady, rankCfg: { ...cNotReady.decay, ...cNotReady.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  notReadySearch.rebuild(records, [])
  const notReadyDiag = await notReadySearch.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(notReadyDiag.hits, [])
  assert.equal(notReadyDiag.unavailable.code, 'rerank-unavailable')
  assert.equal(rankCalls, 0, '未就绪不调用重排,也不回退余弦')
  assert.equal((await notReadySearch.semanticStatus()).reason.includes('未就绪'), true)
})
