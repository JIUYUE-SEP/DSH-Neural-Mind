import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSearch } from '../lib/search.js'
import { eligible } from '../lib/access.js'
import { DAY_MS } from '../lib/util.js'
import { lexicalEmbedder, testConfig, withLexVectors, withVectors } from './helpers.mjs'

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
  return withLexVectors({
    id: over.id,
    content: over.content,
    kind: 'event',
    source: 'user',
    importance: 5,
    confidence: 0.9,
    topic: '依赖管理',
    eventTime: isoDaysAgo(1),
    workspaceId: '/repo/a',
    workspaceLabel: 'a',
    sessionId: 's1',
    evidence: [],
    status: 'active',
    createdAt: isoDaysAgo(1),
    ...over,
  }, embedder)
}

test('检索硬过滤(§5.4):hidden 全域不可见;sensitive 不跨域;private 只进不出;archived 仅 recall', async () => {
  const cfgPriv = testConfig({ privateWorkspaces: ['/repo/priv'], sensitiveNoCross: true, relevanceGate: { enabled: false } })
  const searchPriv = createSearch({ cfg: cfgPriv, rankCfg: { ...cfgPriv.decay, ...cfgPriv.scoring }, embedder, logger: console })
  searchPriv.upsertMemory(memory({ id: 'm_hidden', content: '隐藏的记忆 pnpm', hidden: true }))
  searchPriv.upsertMemory(memory({ id: 'm_sensitive', content: '敏感的记忆 pnpm', sensitive: true, workspaceId: '/repo/b', workspaceLabel: 'b' }))
  searchPriv.upsertMemory(memory({ id: 'm_private', content: '私有的记忆 pnpm', workspaceId: '/repo/priv', workspaceLabel: 'priv' }))
  searchPriv.upsertMemory(memory({ id: 'm_archived', content: '已归档的记忆 pnpm', status: 'archived' }))
  searchPriv.upsertMemory(memory({ id: 'm_normal', content: '正常的记忆 pnpm' }))

  const fromA = { workspaceId: '/repo/a', sessionId: 's2' }
  const hits = await searchPriv.search({ query: 'pnpm', current: fromA, purpose: 'inject', limit: 10 })
  const ids = hits.map((h) => h.id)
  assert.deepEqual(ids, ['m_normal'], `只有正常条目可注入,实际 ${ids}`)

  const recalled = await searchPriv.search({ query: 'pnpm', current: fromA, purpose: 'recall', includeArchived: true, limit: 10 })
  const rids = recalled.map((h) => h.id)
  assert.ok(rids.includes('m_archived'), 'archived recall 可见')
  assert.ok(!rids.includes('m_hidden'), 'hidden recall 也不可见')

  // 本地视角:sensitive 本地照常;private 本地可见
  const fromB = await searchPriv.search({ query: 'pnpm', current: { workspaceId: '/repo/b', sessionId: 's3' }, purpose: 'inject', limit: 10 })
  assert.ok(fromB.some((h) => h.id === 'm_sensitive'), 'sensitive 本地照常')
  const fromPriv = await searchPriv.search({ query: 'pnpm', current: { workspaceId: '/repo/priv', sessionId: 's4' }, purpose: 'inject', limit: 10 })
  assert.ok(fromPriv.some((h) => h.id === 'm_private'), 'private 本地可见')
})

test('主人视角(purpose:owner):除 hidden 外全池可见;语义与字面同一批(C5/C6)', async () => {
  // 记忆页三条路(列表 / 语义 / 字面)必须看到同一批记录:归档、隐私、sensitive 都在,
  // 只排除 hard forget 的 hidden。以前 ownerView 先 return true,hidden 也被搜出来;
  // 字面路又没传 purpose,隐私与 sensitive 全被默认域过滤掉——两处都要锁死。
  const cfgOwner = testConfig({ privateWorkspaces: ['/repo/priv'], sensitiveNoCross: true, coldStartMinLocal: 0, relevanceGate: { enabled: false } })
  const ownerSearch = createSearch({ cfg: cfgOwner, rankCfg: { ...cfgOwner.decay, ...cfgOwner.scoring }, embedder, logger: console })
  ownerSearch.upsertMemory(memory({ id: 'm_priv', content: 'pnpm owner', workspaceId: '/repo/priv/proj' }))
  ownerSearch.upsertMemory(memory({ id: 'm_sens', content: 'pnpm owner', workspaceId: '/repo/b', sensitive: true }))
  ownerSearch.upsertMemory(memory({ id: 'm_arch', content: 'pnpm owner', status: 'archived' }))
  ownerSearch.upsertMemory(memory({ id: 'm_hidden', content: 'pnpm owner', hidden: true }))

  const visible = ['m_arch', 'm_priv', 'm_sens']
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
  searchDefault.upsertMemory(memory({ id: 'm_marked', content: '标了敏感的 pnpm 技术记忆', sensitive: true, workspaceId: '/repo/b', workspaceLabel: 'b' }))
  const fromA = { workspaceId: '/repo/a', sessionId: 's2' }
  const openHits = await searchDefault.search({ query: 'pnpm', current: fromA, purpose: 'inject', limit: 10 })
  assert.ok(openHits.some((h) => h.id === 'm_marked'), '默认配置下 sensitive 标记不拦跨域(R4)')

  // 显式打开开关:同一份池子恢复跨域拦截(机制未删,只是默认关)
  const cfgStrict = testConfig({ sensitiveNoCross: true, relevanceGate: { enabled: false } })
  const searchStrict = createSearch({
    cfg: cfgStrict,
    rankCfg: { ...cfgStrict.decay, ...cfgStrict.scoring },
    embedder,
    logger: console,
  })
  searchStrict.upsertMemory(memory({ id: 'm_marked', content: '标了敏感的 pnpm 技术记忆', sensitive: true, workspaceId: '/repo/b', workspaceLabel: 'b' }))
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
  for (const current of [fromOther, fromOff]) {
    const hits = await s.search({ query: 'pnpm', current, purpose: 'inject', limit: 10 })
    assert.deepEqual(hits.map((h) => h.id), ['m_on'], `停用区记录不得被注入(当前=${current.workspaceId})`)
    const recalled = await s.search({ query: 'pnpm', current, purpose: 'recall', limit: 10 })
    assert.deepEqual(recalled.map((h) => h.id), ['m_on'], `停用区记录不得被 recall(当前=${current.workspaceId})`)
    const literal = await s.literal({ needle: 'pnpm', current, purpose: 'recall', limit: 10 })
    assert.deepEqual(literal.map((h) => h.id), ['m_on'], `字面检索同样不可见(当前=${current.workspaceId})`)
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
  assert.equal(s.canAccess(s.get('m_on').record, 'mem', { current: fromOff, includeArchived: true }), true, '对照:启用区记录照常可访问')
})

test('默认检索（不传 workspaceOnly）仍是全池：异地记忆照常可搜', async () => {
  // §16.11.1 的"同工作区优先"是注入编排的两遍检索，不是把 search() 改成只搜本地：
  // 手动 recall / 记忆页 / 第二遍回退都靠默认全池。这条锁住默认参数不会被顺手改窄。
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder, logger: console })
  search.upsertMemory(memory({ id: 'm_remote', content: '异地的 pnpm 记忆', workspaceId: '/repo/b' }))
  const hits = await search.search({ query: 'pnpm', current: { workspaceId: '/repo/a', sessionId: 's' }, purpose: 'inject', limit: 5 })
  assert.equal(hits.length, 1, '默认全池,异地记忆可见')
})

test('同工作区优先（第一遍）：只留同域 + entity=user 的异地偏好；recall 不受影响', async () => {
  // §16.11.1：注入的第一遍只取 `workspaceId` 相同的记录；`entity='user'` 的偏好
  // 天然跨项目，不受此限。回退（第二遍）由 inject.js 在"可注入集合为空"时发起，
  // 这里只锁 search 侧的两遍过滤口径。
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder, logger: console })
  search.rebuild([
    memory({ id: 'm_local', content: 'pnpm 本地事件' }),
    memory({ id: 'm_remote', content: 'pnpm 异地事件', workspaceId: '/repo/b', workspaceLabel: 'b' }),
    memory({ id: 'm_user_remote', content: 'pnpm 异地用户偏好', workspaceId: '/repo/b', workspaceLabel: 'b', entity: 'user' }),
    memory({ id: 'm_pending_local', content: 'pnpm 本地未决', kind: 'pending' }),
  ], [])
  const current = { workspaceId: '/repo/a', sessionId: 's' }
  const first = await search.search({ query: 'pnpm', current, purpose: 'inject', workspaceOnly: true, limit: 10 })
  assert.deepEqual(first.map((h) => h.id).sort(), ['m_local', 'm_pending_local', 'm_user_remote'],
    '第一遍：本地事件/未决 + entity=user 异地偏好；普通异地事件不出现')
  const full = await search.search({ query: 'pnpm', current, purpose: 'inject', limit: 10 })
  assert.deepEqual(full.map((h) => h.id).sort(), ['m_local', 'm_pending_local', 'm_remote', 'm_user_remote'],
    '第二遍/默认：全池都可见（回退由编排层决定）')
  const recall = await search.search({ query: 'pnpm', current, purpose: 'recall', workspaceOnly: true, limit: 10 })
  assert.deepEqual(recall.map((h) => h.id).sort(), ['m_local', 'm_pending_local', 'm_remote', 'm_user_remote'],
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
  assert.equal(search.has('m_rule'), false, 'upsertMemory 直接忽略 rule（不进语料）')
  assert.equal(search.size, 0, '语料池没有它')
  // rebuild 是第二条入口：从存储重建时也必须排除。
  search.rebuild([memory({ id: 'm_rule2', content: 'pnpm 已确认规则', kind: 'rule', status: 'active' })], [])
  assert.equal(search.has('m_rule2'), false, 'rebuild 同样排除 rule')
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

// ── 绝对相关性闸门(§5 v1.9 / 2026-11-24 裁决)──────────────────────────────────
// 纯向量单路之后闸门只剩 `{ enabled, soloCos }`:注入路径要求 `cos ≥ soloCos`,
// recall 不受影响;候选及格线 `vectorMinScore` 在向量路内部(先于闸门)。

/** 闸门配置:与默认一致,写全两个键,任何"把共识线加回来"的改动都会让下面用例失真。 */
const gateCfg = { enabled: true, soloCos: 0.55 }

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
  return withVectors(record, 'test-model', [{ text: record.content, embedding: [cos, y] }])
}

test('闸门:开关真的生效——关掉时弱条目照常注入,打开时同一夹具被挡', async () => {
  // 夹具:内容跟查询不沾边,向量 cos 0.40(< soloCos 0.55)。闸门只认余弦,
  // 所以"内容与查询逐字相同"的夹具区分不了开关——这里刻意让两者都不沾边。
  const record = withCos(memory({ id: 'm_weak', content: '完全不相干的内容' }), 0.4)
  const build = (enabled) => createSearch({
    cfg: { ...cfg, relevanceGate: { ...gateCfg, enabled } },
    rankCfg, embedder: vectorEmbedder(), logger: { info: () => {} },
  })
  const query = { query: '红烧肉怎么做才好吃', purpose: 'inject', current: { workspaceId: 'w', sessionId: 's' } }
  const off = build(false)
  off.rebuild([record], [])
  assert.equal((await off.search(query)).length, 1, '闸门关闭 → 弱条目照样注入')
  const on = build(true)
  on.rebuild([record], [])
  assert.equal((await on.search(query)).length, 0, '同一夹具在闸门打开时被挡(证明开关真的起作用)')
})

test('闸门:注入路径 cos < soloCos 被挡(单路时 soloCos 就是唯一门槛)', async () => {
  const search = createSearch({
    cfg: { ...cfg, relevanceGate: gateCfg }, rankCfg, embedder: vectorEmbedder(), logger: { info: () => {} },
  })
  // 0.40 已过候选及格线 vectorMinScore(0.2),但过不了闸门:挡它的必须是 soloCos。
  search.rebuild([withCos(memory({ id: 'm_weak', content: '完全不相干的内容' }), 0.40)], [])
  const hits = await search.search({ query: '红烧肉怎么做才好吃', purpose: 'inject', current: { workspaceId: 'w', sessionId: 's' } })
  assert.equal(hits.length, 0, 'cos 0.40 < soloCos 0.55 → 不注入')
})

test('闸门:注入路径 cos ≥ soloCos 放行', async () => {
  const search = createSearch({
    cfg: { ...cfg, relevanceGate: gateCfg }, rankCfg, embedder: vectorEmbedder(), logger: { info: () => {} },
  })
  search.rebuild([withCos(memory({ id: 'm_solo', content: '完全不相干的内容' }), 0.60)], [])
  const hits = await search.search({ query: '红烧肉怎么做才好吃', purpose: 'inject', current: { workspaceId: 'w', sessionId: 's' } })
  assert.equal(hits.length, 1, 'cos 0.60 ≥ soloCos 0.55 → 放行')
})

test('闸门:soloCos 是阈值本身——把它调到 0.65,同一条 0.60 的命中被挡', async () => {
  // 反阈值用例:只锁"开关"而不锁"阈值读的是哪个键"时,soloCos 改成常量也能全绿。
  const search = createSearch({
    cfg: { ...cfg, relevanceGate: { enabled: true, soloCos: 0.65 } }, rankCfg, embedder: vectorEmbedder(), logger: { info: () => {} },
  })
  search.rebuild([withCos(memory({ id: 'm_solo', content: '完全不相干的内容' }), 0.60)], [])
  const hits = await search.search({ query: '红烧肉怎么做才好吃', purpose: 'inject', current: { workspaceId: 'w', sessionId: 's' } })
  assert.equal(hits.length, 0, '0.60 < 调高后的 soloCos 0.65 → 被挡')
})

test('闸门:recall 路径不受影响(用户主动问,保持宽松)', async () => {
  const search = createSearch({
    cfg: { ...cfg, relevanceGate: gateCfg }, rankCfg, embedder: vectorEmbedder(), logger: { info: () => {} },
  })
  search.rebuild([withCos(memory({ id: 'm_weak', content: '完全不相干的内容' }), 0.40)], [])
  const hits = await search.search({ query: '红烧肉怎么做才好吃', purpose: 'recall', current: { workspaceId: 'w', sessionId: 's' } })
  assert.deepEqual(hits.map((h) => h.id), ['m_weak'], 'recall 不设闸门(同一夹具照常召回)')
})

test('候选及格线 vectorMinScore:cos 低于 0.2 的候选进不了向量路(闸门关也一样)', async () => {
  // 与闸门分开的一档:它是向量路自己的及格线,recall 也生效。
  const cfgLow = testConfig({ coldStartMinLocal: 0, relevanceGate: { enabled: false } })
  const search = createSearch({ cfg: cfgLow, rankCfg: { ...cfgLow.decay, ...cfgLow.scoring }, embedder: vectorEmbedder(), logger: { info: () => {} } })
  search.rebuild([
    withCos(memory({ id: 'm_below', content: '低相似度的一条' }), 0.15),
    withCos(memory({ id: 'm_above', content: '刚过及格线的一条' }), 0.25),
  ], [])
  const current = { workspaceId: 'w', sessionId: 's' }
  for (const purpose of ['inject', 'recall']) {
    const hits = await search.search({ query: '红烧肉怎么做才好吃', purpose, current, limit: 10 })
    const ids = hits.map((h) => h.id)
    assert.deepEqual(ids, ['m_above'], `${purpose}: cos 0.15 < vectorMinScore 0.2 不出现,0.25 出现`)
  }
  const diag = await search.diagnose({ query: '红烧肉怎么做才好吃', purpose: 'recall', current, limit: 10 })
  assert.equal(diag.cos.m_below, 0.15, '诊断仍记原始余弦(便于解释"为什么不召回")')
  assert.deepEqual(diag.vectorIds, ['m_above'], '向量候选集只含过线的那条')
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

test('纯向量单路:内容与查询逐字相同但向量正交 → 搜不到(词面路确实没了)', async () => {
  // 这是"删掉 BM25 辅路"的可观测判据:若有人把词面命中加回来,这条会红。
  //  - m_lexical:内容含查询词,但 chunk 向量与查询正交(cos=0)→ 只能在旧词面路上命中;
  //  - m_vector:内容与查询无共同词,但 chunk 向量同向(cos=1)→ 唯一应当命中的条目。
  const splitEmbedder = { ...embedder, embedQuery: async () => [1, 0] }
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder: splitEmbedder, logger: { info: () => {} } })
  // 两条都必须写在 splitEmbedder.model 这一组下(0.7.0):只认当前模型的向量组,
  // 写旧字段 chunks 等于两条都没有向量,这条"正交 vs 词面"的判据就失效了。
  search.upsertMemory(withVectors(memory({ id: 'm_lexical', content: 'anchor token 词面命中的配置' }),
    splitEmbedder.model, [{ text: 'anchor token 词面命中的配置', embedding: [0, 1] }]))
  search.upsertMemory(withVectors(memory({ id: 'm_vector', content: '完全不相干的描述' }),
    splitEmbedder.model, [{ text: '完全不相干的描述', embedding: [1, 0] }]))
  const current = { workspaceId: '/repo/a', sessionId: 's2' }
  const hits = await search.search({ query: 'anchor token', purpose: 'inject', current, limit: 5 })
  assert.deepEqual(hits.map((h) => h.id), ['m_vector'], '只有向量命中进入结果;词面逐字相同的那条不得出现')

  const diag = await search.diagnose({ query: 'anchor token', purpose: 'recall', current, limit: 5 })
  assert.equal(diag.vectorRan, true, '向量路确实跑了')
  assert.deepEqual(diag.vectorIds, ['m_vector'], '向量候选集只含向量命中的条目')
  assert.equal('bm25Ids' in diag, false, '诊断里不再有词面路候选集(2026-11-24 裁决)')
  assert.equal('bm25Raw' in diag, false, '诊断里不再有词面原始分')
})

test('排序:默认保真余弦强弱;显式 legacy 策略才回放 RRF 名次分', async () => {
  const records = [
    withCos(memory({ id: 'm_first', content: '余弦最高的一条' }), 0.90),
    withCos(memory({ id: 'm_second', content: '余弦次高的一条' }), 0.70),
  ]
  const build = (retrievalPolicy) => {
    const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder: vectorEmbedder(), logger: { info: () => {} }, retrievalPolicy })
    search.rebuild(records, [])
    return search
  }
  const opts = { query: '红烧肉怎么做才好吃', purpose: 'inject', current: { workspaceId: 'w', sessionId: 's' }, limit: 5 }
  const hits = await build({}).search(opts)
  assert.deepEqual(hits.map((h) => h.id), ['m_first', 'm_second'], '按余弦降序')
  assert.ok(Math.abs(hits[0].relevance - 0.90) < 1e-9, `第 1 名 relevance 保真余弦,实际 ${hits[0].relevance}`)
  assert.ok(Math.abs(hits[1].relevance - 0.70) < 1e-9, `第 2 名 relevance 保真余弦,实际 ${hits[1].relevance}`)
  assert.ok(Math.abs(hits[0].score / hits[1].score - 0.90 / 0.70) < 1e-9, '同为新鲜记录时最终分保留余弦比例')
  const legacy = await build({ relevance: 'rrf', timeMode: 'full', diversityPenalty: 1 }).search(opts)
  assert.ok(Math.abs(legacy[0].relevance - 1 / 61) < 1e-9, `兼容策略第 1 名 RRF=1/(k+1),实际 ${legacy[0].relevance}`)
  assert.ok(Math.abs(legacy[1].relevance - 1 / 62) < 1e-9, `兼容策略第 2 名 RRF=1/(k+2),实际 ${legacy[1].relevance}`)
})

test('排序:普通历史问题保真旧的高余弦;明确问现在/最新才让更新记录压过较早证据', async () => {
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder: vectorEmbedder(), logger: { info: () => {} } })
  search.rebuild([
    withCos(memory({ id: 'm_old_relevant', content: '较早但更相关的证据', sessionId: 's-old', createdAt: isoDaysAgo(60), eventTime: isoDaysAgo(60) }), 0.90),
    withCos(memory({ id: 'm_new_weaker', content: '较新但相似度低些', sessionId: 's-new', createdAt: isoDaysAgo(1), eventTime: isoDaysAgo(1) }), 0.70),
  ], [])
  const current = { workspaceId: 'w', sessionId: 's' }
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
  const diag = await search.diagnose({ query: '普通查询', purpose: 'inject', current: { workspaceId: 'w', sessionId: 's' }, limit: 5 })
  assert.equal(diag.dimMismatch, 0)
  assert.equal(diag.unvectored, 0)
  assert.equal(diag.queryDim, 2)
  assert.ok(Math.abs(diag.cosExact.m_typed - 0.8) < 1e-6, 'typed array 应按真实方向算出 0.8，而不是被当坏向量返回 0')
  assert.deepEqual(diag.hits.map((hit) => hit.id), ['m_typed'])
})

test('排序:最终名额按来源递减，同会话多条仍可入选但不挤满全部位置', async () => {
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder: vectorEmbedder(), logger: { info: () => {} } })
  const records = [
    ...[[0.95, 'a'], [0.90, 'b'], [0.85, 'c'], [0.80, 'd'], [0.75, 'e']].map(([cos, id]) => withCos(memory({ id: `m_same_${id}`, content: `同会话 ${id}`, sessionId: 's-repeat' }), cos)),
    withCos(memory({ id: 'm_other', content: '另一会话的证据', sessionId: 's-other' }), 0.65),
  ]
  search.rebuild(records, [])
  const hits = await search.search({ query: '普通查询', purpose: 'inject', current: { workspaceId: 'w', sessionId: 's' }, limit: 5 })
  assert.equal(hits.length, 5)
  assert.ok(hits.some((hit) => hit.id === 'm_other'), '其他来源的可用证据应有机会进入前 5')
  assert.equal(hits.filter((hit) => hit.record.sessionId === 's-repeat').length, 4, '同会话高相关事实不是硬性一条封顶')
  assert.deepEqual(hits.map((hit) => hit.id), ['m_same_a', 'm_same_b', 'm_same_c', 'm_other', 'm_same_d'], '按每次扣减来源惩罚后的优先序返回')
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
  const hits = await search.search({ query: '随便', purpose: 'inject', current: { workspaceId: 'w', sessionId: 's' } })
  assert.equal(hits, null, '抛错必须收敛成 null')
  assert.equal(logs.length, 1, '降级要留一行日志')

  // 对照组:"没有命中"仍是空数组,不能被当成故障(向量路可用、查询向量也有,但语料为空)
  const empty = createSearch({ cfg, rankCfg, embedder, logger: { info: () => {} } })
  assert.deepEqual(await empty.search({ query: '随便', current: { workspaceId: 'w', sessionId: 's' } }), [])
})

// ── 开场动态选择器(§4.2/§16.11)──────────────────────────────────────────────

test('openingDigest:(unknown) 不作为真实同域,也不跨域注入 sensitive', () => {
  // 本用例锁的是"打开 sensitive 开关时"的跨域拦截(R4 后默认关,机制仍需回归)
  const cfgDigest = testConfig({ sensitiveNoCross: true })
  const search = createSearch({
    cfg: cfgDigest,
    rankCfg: { ...cfgDigest.decay, ...cfgDigest.scoring },
    embedder: noEmbedder,
    logger: { info: () => {} },
  })
  search.rebuild([
    memory({ id: 'u1', workspaceId: '(unknown)', workspaceLabel: '未知', content: '未知位置的动态一', eventTime: isoDaysAgo(1) }),
    memory({ id: 'u2', workspaceId: '(unknown)', workspaceLabel: '未知', content: '未知位置的动态二', eventTime: isoDaysAgo(1) }),
    memory({ id: 'u3', workspaceId: '(unknown)', workspaceLabel: '未知', content: '未知位置的敏感动态', eventTime: isoDaysAgo(1), sensitive: true }),
  ], [])
  const digest = search.openingDigest({
    current: { workspaceId: '(unknown)', sessionId: 's' },
    nowMs: NOW,
    days: 7,
    limit: 3,
  })
  assert.deepEqual(digest, [], '(unknown) 不是可共享的真实域;敏感条目更不能借此跨会话')
})

test('openingDigest:近 N 天本地事件 top-N;未决/律法/异地/窗外都不入选;≥3 条启用', () => {
  // §16.11:数据源改成最新事件。旧用例里的 state/episode/validUntil/expiresAt/todo 语义
  // 全部随 B4 删除;如果谁把"过期/过去分区"加回来,下面"旧事件仍按窗口筛"的对照会红。
  const search = createSearch({ cfg, rankCfg, embedder: noEmbedder, logger: { info: () => {} } })
  search.rebuild([
    memory({ id: 'd_new', content: '昨天的新进展', eventTime: isoDaysAgo(1), importance: 5 }),
    memory({ id: 'd_mid', content: '三天前的进展', eventTime: isoDaysAgo(3), importance: 9 }),
    memory({ id: 'd_third', content: '五天前的进展', eventTime: isoDaysAgo(5), importance: 7 }),
    memory({ id: 'd_pending', content: '还没定的那件事', kind: 'pending', eventTime: isoDaysAgo(1) }),
    memory({ id: 'd_rule', content: '一条行为律法', kind: 'rule', status: 'active', eventTime: isoDaysAgo(1) }),
    memory({ id: 'd_old', content: '十天前的旧事不进窗', eventTime: isoDaysAgo(10) }),
    memory({ id: 'd_remote', content: '异地动态不选', eventTime: isoDaysAgo(1), workspaceId: '/repo/b' }),
  ], [])
  const digest = search.openingDigest({ current: { workspaceId: '/repo/a', sessionId: 's' }, nowMs: NOW, days: 7, limit: 3 })
  assert.deepEqual(digest.map((r) => r.id), ['d_new', 'd_mid', 'd_third'], '只取窗口内本地事件,近者优先')
  assert.equal(digest.some((r) => r.kind !== 'event'), false, '未决/律法不混进"近期动态"')
  assert.equal(digest.some((r) => r.workspaceId !== '/repo/a'), false, '异地事件不选')
  // 本地条目不足 3 条(本工作区只有 d_old 在窗外也算本地计数)时整体不启用
  const none = search.openingDigest({ current: { workspaceId: '/repo/empty', sessionId: 's' }, nowMs: NOW, days: 7, limit: 3 })
  assert.deepEqual(none, [], '本地 <3 条不启用')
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

test('entity 加权:cwd 子路径重合或近 N 轮提及 → ×entityBoost(§5.4,V1.1)', async () => {
  const turns = { recentTexts: (sessionId) => (sessionId === 's1' ? ['我们在聊 web 包的构建'] : []) }
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder, logger: { info: () => {} }, turns })
  search.rebuild([
    memory({ id: 'm_entity', content: '构建相关的约定 pnpm', entity: 'web' }),
    memory({ id: 'm_plain', content: '构建相关的约定 pnpm 二号' }),
  ], [])
  const find = (hits, id) => hits.find((h) => h.id === id)
  // 通道 1:cwd 子路径重合(workspaceId 含 'web')
  const hit1 = await search.search({ query: '构建 约定', current: { workspaceId: '/repo/a/packages/web', sessionId: 's9' }, purpose: 'inject', limit: 5 })
  assert.equal(find(hit1, 'm_entity').parts.entity, 1.1, 'cwd 重合 → entityBoost')
  assert.equal(find(hit1, 'm_plain').parts.entity, 1, '无 entity 字段不受影响')
  // 通道 2:近 N 轮提及(s1 近期文本含 'web')
  const hit2 = await search.search({ query: '构建 约定', current: { workspaceId: '/repo/a', sessionId: 's1' }, purpose: 'inject', limit: 5 })
  assert.equal(find(hit2, 'm_entity').parts.entity, 1.1, '近 N 轮提及 → entityBoost')
  // 未命中:无重合无提及
  const hit3 = await search.search({ query: '构建 约定', current: { workspaceId: '/repo/a', sessionId: 's2' }, purpose: 'inject', limit: 5 })
  assert.equal(find(hit3, 'm_entity').parts.entity, 1, '未命中 → ×1')
})

test('冷启动收紧:本地不足 coldStartMinLocal 时,异地及格线 ×2、系数 ×0.625;达标自动恢复(§2/§5.4,V1.1)', async () => {
  // 纯向量单路下收紧的判据只剩一条:异地候选的及格线 vectorMinScore 0.2 → 0.4。
  // 弱异地 cos 0.30 卡在两条线之间(过 0.2、过不了 0.4),强异地 0.90 两档都过:
  // 只收紧"一路"或没收紧的实现在这里会红。
  const cfgTight = testConfig({ relevanceGate: { enabled: false } })
  const rankTight = { ...cfgTight.decay, ...cfgTight.scoring }
  const search = createSearch({ cfg: cfgTight, rankCfg: rankTight, embedder: vectorEmbedder(), logger: { info: () => {} } })
  const mk = (id, over) => withCos(memory({ id, content: '异地的 pnpm 弱相关记录', workspaceId: '/repo/b', ...over }), 0.30)
  search.rebuild([
    memory({ id: 'm_local1', content: '本地记忆一' }),
    memory({ id: 'm_local2', content: '本地记忆二' }),
    mk('m_remote_weak'),
    withCos(memory({ id: 'm_remote_strong', content: 'pnpm pnpm pnpm pnpm pnpm pnpm pnpm pnpm 异地的强相关记录', workspaceId: '/repo/b' }), 0.90),
  ], [])
  const cold = await search.search({ query: 'pnpm', current: { workspaceId: '/repo/a', sessionId: 's' }, purpose: 'inject', limit: 10 })
  const coldIds = cold.map((h) => h.id)
  assert.ok(!coldIds.includes('m_remote_weak'), '收紧期:弱异地(cos 0.30 < 0.2×2)被 ×2 及格线切掉')
  assert.ok(coldIds.includes('m_remote_strong'), '收紧期:强异地(cos 0.90 ≥ 0.4)仍可进')
  assert.equal(cold.find((h) => h.id === 'm_remote_strong').parts.workspace, 0.5, '收紧期异地系数 0.8×0.625=0.5')
  // 本地达标(补足 10 条)→ 收紧解除,弱异地回留、系数回 0.8
  for (let i = 0; i < 9; i++) search.upsertMemory(memory({ id: `m_fill${i}`, content: `本地填充 ${i}` }))
  const warm = await search.search({ query: 'pnpm', current: { workspaceId: '/repo/a', sessionId: 's' }, purpose: 'inject', limit: 10 })
  assert.ok(warm.map((h) => h.id).includes('m_remote_weak'), '本地达标后收紧解除,弱异地回留')
  assert.equal(warm.find((h) => h.id === 'm_remote_strong').parts.workspace, 0.8, '恢复后异地系数回 0.8')
})

test('diagnose:返回单路诊断字段(hits / vectorIds / cos / vectorRan / coldStart / poolSize / gate + 模型口径)', async () => {
  const search = createSearch({ cfg: cfgNoGate, rankCfg: rankNoGate, embedder, logger: { info: () => {} } })
  search.rebuild([memory({ id: 'm_diag', content: '诊断 pnpm 记忆' })], [])
  const diag = await search.diagnose({ query: 'pnpm', purpose: 'inject', current: { workspaceId: '/repo/a', sessionId: 's' }, limit: 5 })
  assert.deepEqual(
    Object.keys(diag).sort(),
    ['coldStart', 'cos', 'cosExact', 'dimMismatch', 'gate', 'hits', 'policy', 'poolSize', 'queryDim', 'unvectored', 'vectorIds', 'vectorModel', 'vectorRan'],
    '诊断字段集合 = 单路口径 + 按模型取向量的解释字段(词面路字段已删)',
  )
  assert.ok(diag.hits.some((h) => h.id === 'm_diag'))
  assert.deepEqual(diag.vectorIds, ['m_diag'], '向量候选可见')
  assert.equal(diag.vectorRan, true, '向量路确实跑了')
  assert.equal(diag.cos.m_diag > 0.2, true, '诊断带该条的原始余弦')
  assert.equal(Math.abs(diag.cosExact.m_diag - diag.cos.m_diag) < 1e-4, true, 'cosExact 保留四位舍入前的余弦供离线精确消融')
  assert.equal(diag.poolSize, 1, '池子大小如实报')
  assert.equal(diag.coldStart, false, '本用例关掉冷启动收紧,便于单看候选与闸门')
  assert.equal(diag.gate, null, '闸门关时诊断为 null(注入路径才报闸门参数)')
  // 模型口径的三个字段要有真值,不能只在字段表里出现:召回试验台靠它们解释"为什么没召回"。
  assert.equal(diag.vectorModel, 'lex-test', '如实报当前模型(夹具向量就在这个模型下)')
  assert.equal(Number.isInteger(diag.queryDim) && diag.queryDim > 0, true, '列出查询向量维度，维度不符时可与模型向量对照')
  assert.equal(diag.unvectored, 0, '这条有当前模型的向量,不应计入 unvectored')
  assert.equal(diag.dimMismatch, 0, '维度一致 → 不计维度不符')

  // 冷启动标记本身仍要可从诊断里读出:默认配置下本地 active 1 条 < coldStartMinLocal 10。
  const coldSearch = createSearch({ cfg, rankCfg, embedder, logger: { info: () => {} } })
  coldSearch.rebuild([memory({ id: 'm_diag', content: '诊断 pnpm 记忆' })], [])
  const coldDiag = await coldSearch.diagnose({ query: 'pnpm', purpose: 'recall', current: { workspaceId: '/repo/a', sessionId: 's' }, limit: 5 })
  assert.equal(coldDiag.coldStart, true, '本地 active 1 条 < coldStartMinLocal(默认 10)')
})

// ── 可选本地重排排序层：宽闸门/宽候选、重排分入最终排序、失败完整回退 ─────────
const rerankEmbedder = {
  model: 'rerank-test',
  available: () => true,
  embedQuery: async () => [1, 0],
  embedChunks: async (text) => [{ text, embedding: [1, 0] }],
}

/** 给固定方向的查询向量 [1,0] 造精确余弦：embedding=[cos,sin] 且 eventTime 等系数全相同。 */
function semanticMemory(id, content, cos, over = {}) {
  const base = {
    id, content, kind: 'event', source: 'user', importance: 5, confidence: 0.9,
    topic: '依赖管理', eventTime: isoDaysAgo(2), workspaceId: '/repo/a', workspaceLabel: 'a',
    sessionId: `s-${id}`, evidence: [], status: 'active', createdAt: isoDaysAgo(2),
    ...over,
  }
  return withVectors(base, rerankEmbedder.model, [{ text: content, embedding: [cos, Math.sqrt(1 - cos * cos)] }])
}

function rerankCfg(patch = {}) {
  return testConfig({
    coldStartMinLocal: 0,
    inlineBudgetMs: 1000,
    rerank: { enabled: true, modelPath: '/fake/reranker.gguf', timeoutMs: 500, ...patch },
  })
}

test('本地重排:就绪时放宽到前20候选/闸门0.46，用重排分替代余弦决定注入顺序', async () => {
  const c = rerankCfg()
  const calls = []
  const reranker = {
    isReady: () => true,
    rank: async (query, docs, options) => {
      calls.push({ query, docs, options })
      // 故意与余弦顺序相反：余弦较低但重排最信的条目排第一。
      return { scores: docs.map((doc) => (doc.includes('低余弦但重排最信') ? 0.97 : 0.08)), elapsedMs: 23 }
    },
  }
  const search = createSearch({ cfg: c, rankCfg: { ...c.decay, ...c.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  search.rebuild([
    semanticMemory('m_high', '高余弦但重排不喜欢', 0.8),
    semanticMemory('m_low', '低余弦但重排最信', 0.5),
    semanticMemory('m_drop', '低于重排候选闸门', 0.44),
  ], [])
  const current = { workspaceId: '/repo/a', sessionId: 'current' }
  const diag = await search.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(diag.hits.map((hit) => hit.id), ['m_low', 'm_high'], '重排把低余弦候选抬到第一；0.44 连宽闸门都没过')
  assert.equal(diag.hits.find((hit) => hit.id === 'm_low').relevance, 0.97, '相关性分来自重排，不是余弦')
  assert.equal(diag.hits.find((hit) => hit.id === 'm_low').cos, undefined, 'hit 形状不新增 cos 字段')
  assert.equal(diag.hits.find((hit) => hit.id === 'm_high').relevance, 0.08)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].query, 'needle question', '重排只看查询与候选正文')
  assert.deepEqual([...calls[0].docs].sort(), ['低余弦但重排最信', '高余弦但重排不喜欢'].sort(), '只把过宽闸门的候选交给重排')
  assert.ok(calls[0].options.timeoutMs > 0 && calls[0].options.timeoutMs <= 1000, '单次等待受总预算约束')
  assert.equal(diag.rerank.active, true)
  assert.equal(diag.rerank.applied, true)
  assert.equal(diag.rerank.candidates, 2)
  assert.equal(diag.rerank.candidateMultiplier, 4)
  assert.equal(diag.rerank.gateSoloCos, 0.46)
  assert.equal(diag.rerank.input, 'content')
  assert.equal(diag.rerank.elapsedMs, 23)
  assert.deepEqual(diag.cosExact.m_low.toFixed(2), '0.50', '诊断仍保留原余弦供归因')

  // hitChunk 输入：只送最优命中片段，不送整条正文。
  const chunkCalls = []
  const chunkReranker = {
    isReady: () => true,
    rank: async (_query, docs) => { chunkCalls.push(docs); return { scores: docs.map(() => 0.8), elapsedMs: 1 } },
  }
  const cChunk = rerankCfg({ input: 'hitChunk' })
  const chunkSearch = createSearch({ cfg: cChunk, rankCfg: { ...cChunk.decay, ...cChunk.scoring }, embedder: rerankEmbedder, reranker: chunkReranker, logger: { info: () => {} } })
  chunkSearch.rebuild([withVectors({
    id: 'm_chunk', content: '整条很长的正文', kind: 'event', source: 'user', importance: 5, confidence: 0.9,
    eventTime: isoDaysAgo(2), workspaceId: '/repo/a', sessionId: 's-chunk', evidence: [], status: 'active', createdAt: isoDaysAgo(2),
  }, rerankEmbedder.model, [
    { text: '第一段命中片段 HIT_CHUNK', embedding: [0.8, 0.6] },
    { text: '别的不相关片段', embedding: [0, 1] },
  ])], [])
  const chunkDiag = await chunkSearch.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(chunkCalls, [['第一段命中片段 HIT_CHUNK']])
  assert.equal(chunkDiag.rerank.input, 'hitChunk')
  assert.equal(chunkDiag.hits[0].relevance, 0.8)
})

test('本地重排:最小注入阈值只按整题最高重排分拦截，不逐条删候选/不影响回退与手动召回', async () => {
  const current = { workspaceId: '/repo/a', sessionId: 'current' }
  const records = [
    semanticMemory('m_a', '候选甲', 0.8),
    semanticMemory('m_b', '候选乙', 0.5),
  ]
  let byDoc = new Map([['候选甲', 0.0005], ['候选乙', 0.0001]])
  const reranker = {
    isReady: () => true,
    rank: async (_query, docs) => ({ scores: docs.map((doc) => byDoc.get(doc)), elapsedMs: 3 }),
  }
  const c = rerankCfg()
  const search = createSearch({ cfg: c, rankCfg: { ...c.decay, ...c.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  search.rebuild(records, [])

  const below = await search.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(below.hits, [], '最高重排分 0.0005 < 0.001：本轮所有候选都不注入')
  const blockedReuse = {}
  assert.deepEqual(await search.search({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW, reuse: blockedReuse }), [], '正式 search 入口也返回空')
  assert.equal(blockedReuse.injectGate?.blocked, true, '整题拦截状态随本回合 reuse 传给调用方，禁止回退全池绕闸')
  assert.equal(blockedReuse.injectGate?.topRelevance, 0.0005)
  assert.equal(below.rerank.applied, true, '重排确实成功过，不能伪装成未生效')
  assert.equal(below.rerank.reason, 'inject-threshold')
  assert.equal(below.rerank.injectMinRelevance, 0.001)
  assert.equal(below.rerank.injectTopRelevance, 0.0005)
  assert.equal(below.rerank.injectGatePassed, false)

  byDoc = new Map([['候选甲', 0.001], ['候选乙', 0.0001]])
  const boundary = await search.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(boundary.hits.map((hit) => hit.id), ['m_a', 'm_b'], '等于阈值放行；整题通过后不逐条删低分候选')
  assert.equal(boundary.rerank.injectGatePassed, true)

  const off = rerankCfg({ injectMinRelevance: 0 })
  const offSearch = createSearch({ cfg: off, rankCfg: { ...off.decay, ...off.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  offSearch.rebuild(records, [])
  byDoc = new Map([['候选甲', 0.0005], ['候选乙', 0.0001]])
  assert.deepEqual((await offSearch.search({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })).map((hit) => hit.id), ['m_a', 'm_b'], '0 表示关闭阈值')
  assert.deepEqual((await offSearch.search({ query: 'needle question', purpose: 'recall', current, limit: 5, nowMs: NOW })).map((hit) => hit.id), ['m_a', 'm_b'], '手动召回不套重排阈值')

  const high = rerankCfg({ injectMinRelevance: 0.99 })
  const failed = { isReady: () => true, rank: async () => null }
  const fallback = createSearch({ cfg: high, rankCfg: { ...high.decay, ...high.scoring }, embedder: rerankEmbedder, reranker: failed, logger: { info: () => {} } })
  fallback.rebuild([semanticMemory('m_high', '稳定的高余弦', 0.8)], [])
  const fallbackDiag = await fallback.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(fallbackDiag.hits.map((hit) => hit.id), ['m_high'], '重排未生效而回退余弦时不拿余弦撞高阈值')
  assert.equal(fallbackDiag.rerank.reason, 'timeout-or-error')
  assert.equal(fallbackDiag.rerank.injectTopRelevance, undefined)

  const recallSearch = createSearch({ cfg: high, rankCfg: { ...high.decay, ...high.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  recallSearch.rebuild(records, [])
  byDoc = new Map([['候选甲', 0.0005], ['候选乙', 0.0001]])
  assert.deepEqual((await recallSearch.search({ query: 'needle question', purpose: 'recall', current, limit: 5, nowMs: NOW })).map((hit) => hit.id), ['m_a', 'm_b'], '手动召回不重排也不被 0.99 阈值拦截')

  // 调用方传入的回合预算起点已耗尽时，连第一次重排都不启动；更不会因为阈值清空后续跑而重新拿到预算。
  let lateCalls = 0
  const budgeted = rerankCfg({ injectMinRelevance: 0.001 })
  budgeted.inlineBudgetMs = 100
  const lateSearch = createSearch({
    cfg: budgeted, rankCfg: { ...budgeted.decay, ...budgeted.scoring }, embedder: rerankEmbedder,
    reranker: { isReady: () => true, rank: async () => { lateCalls += 1; return { scores: docsScores(), elapsedMs: 1 } } },
    logger: { info: () => {} },
  })
  lateSearch.rebuild(records, [])
  const lateDiag = await lateSearch.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW, budgetStartedAt: Date.now() - 100 })
  function docsScores() { return [0.0005, 0.0001] }
  assert.equal(lateCalls, 0, '共享预算起点已耗尽：不启动本地重排')
  assert.equal(lateDiag.rerank.applied, false)
  assert.equal(lateDiag.rerank.reason, 'budget')
  assert.deepEqual(lateDiag.hits.map((hit) => hit.id), ['m_a'], '预算不足回退旧余弦闸门，不套用重排阈值')
})

test('本地重排:返回 null/抛错/预算不足时完整回退原余弦候选、闸门与排序', async () => {
  const c = rerankCfg()
  const current = { workspaceId: '/repo/a', sessionId: 'current' }
  const records = [
    semanticMemory('m_high', '稳定的高余弦', 0.8),
    semanticMemory('m_low', '旧闸门会拦掉', 0.5),
    semanticMemory('m_drop', '更弱', 0.44),
  ]
  // 未配置重排的对照：旧路径只放行 m_high（0.5 < 0.55）。
  const baseline = createSearch({ cfg: rerankCfg({ enabled: false }), rankCfg: { ...c.decay, ...c.scoring }, embedder: rerankEmbedder, logger: { info: () => {} } })
  baseline.rebuild(records, [])
  const expected = await baseline.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(expected.hits.map((hit) => hit.id), ['m_high'])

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
    assert.deepEqual(diag.hits.map((hit) => hit.id), expected.hits.map((hit) => hit.id), `${mode}: 回退后结果与旧路径一致`)
    assert.equal(diag.hits[0].score, expected.hits[0].score, `${mode}: 评分也回到原余弦口径`)
    assert.equal(diag.rerank.active, true)
    assert.equal(diag.rerank.applied, false)
    assert.equal(diag.rerank.reason, 'timeout-or-error')
    assert.equal(diag.rerank.candidates, 1, '回退后的候选数按原闸门统计')
    assert.deepEqual(diag.vectorIds, ['m_high'], '回退不会再泄露宽闸门候选')
    assert.equal(calls.length, 1)
    assert.ok(calls[0].timeoutMs > 0 && calls[0].timeoutMs <= 1000)
    assert.equal(logs.some((line) => line.includes('SECRET_QUERY_TEXT')), false, '异常日志不记查询正文')
  }

  // 总预算不够时不再启动重排，更不可能让注入超时。
  const zeroCalls = []
  const zeroBudget = rerankCfg({ timeoutMs: 500 })
  zeroBudget.inlineBudgetMs = 1
  zeroBudget.coldStartMinLocal = 0
  const slowZeroEmbedder = { ...rerankEmbedder, embedQuery: async () => { await new Promise((resolve) => setTimeout(resolve, 8)); return [1, 0] } }
  const zeroSearch = createSearch({
    cfg: zeroBudget, rankCfg: { ...zeroBudget.decay, ...zeroBudget.scoring }, embedder: slowZeroEmbedder,
    reranker: { isReady: () => true, rank: async (...args) => { zeroCalls.push(args); return { scores: [1], elapsedMs: 0 } } },
    logger: { info: () => {} },
  })
  zeroSearch.rebuild(records, [])
  const zeroDiag = await zeroSearch.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.equal(zeroCalls.length, 0, '无剩余预算不调用重排')
  assert.deepEqual(zeroDiag.hits.map((hit) => hit.id), ['m_high'])
  assert.equal(zeroDiag.rerank.applied, false)
  assert.equal(zeroDiag.rerank.reason, 'budget')
})

test('本地重排:关闭开关或手动 recall 不重排、不换宽候选；未就绪的实例也不参与', async () => {
  const current = { workspaceId: '/repo/a', sessionId: 'current' }
  const records = [
    semanticMemory('m_high', '高余弦', 0.8),
    semanticMemory('m_low', '低余弦', 0.5),
    semanticMemory('m_drop', '更低', 0.44),
  ]
  let rankCalls = 0
  let readyChecks = 0
  const reranker = {
    isReady: () => { readyChecks += 1; return true },
    rank: async (_q, docs) => { rankCalls += 1; return { scores: docs.map(() => 0.9), elapsedMs: 1 } },
  }
  // 手动 recall：即使重排 ready 也走原路径（无注入闸门，余弦从高到低）。
  const c = rerankCfg()
  const search = createSearch({ cfg: c, rankCfg: { ...c.decay, ...c.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  search.rebuild(records, [])
  const recall = await search.diagnose({ query: 'needle question', purpose: 'recall', current, limit: 5, nowMs: NOW })
  assert.deepEqual(recall.hits.map((hit) => hit.id), ['m_high', 'm_low', 'm_drop'])
  assert.equal(rankCalls, 0)
  assert.equal(recall.rerank, undefined)

  // 重排开关关闭：注入回到旧闸门（0.5 被 0.55 拦住）。
  const cOff = rerankCfg({ enabled: false })
  const offSearch = createSearch({ cfg: cOff, rankCfg: { ...cOff.decay, ...cOff.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  offSearch.rebuild(records, [])
  const offDiag = await offSearch.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(offDiag.hits.map((hit) => hit.id), ['m_high'])
  assert.equal(rankCalls, 0)
  assert.equal(offDiag.rerank, undefined)

  // 实例未就绪（加载中/失败）：不扩大候选，甚至不查询 isReady 之外的接口。
  let notReadyRankCalls = 0
  const cNotReady = rerankCfg()
  const notReady = {
    isReady: () => false,
    rank: async () => { notReadyRankCalls += 1; return { scores: [], elapsedMs: 0 } },
  }
  const notReadySearch = createSearch({ cfg: cNotReady, rankCfg: { ...cNotReady.decay, ...cNotReady.scoring }, embedder: rerankEmbedder, reranker: notReady, logger: { info: () => {} } })
  notReadySearch.rebuild(records, [])
  const notReadyDiag = await notReadySearch.diagnose({ query: 'needle question', purpose: 'inject', current, limit: 5, nowMs: NOW })
  assert.deepEqual(notReadyDiag.hits.map((hit) => hit.id), ['m_high'])
  assert.equal(notReadyRankCalls, 0)
  assert.equal(notReadyDiag.rerank, undefined)
  assert.equal(readyChecks, 0, '就绪检查只在注入、策略为余弦且开关打开时发生（recall/关闭都不调用）')
})

test('本地重排:注入余弦闸门被用户关闭时仍做本机重排，且不额外套回 0.46 闸门', async () => {
  const c = testConfig({ coldStartMinLocal: 0, inlineBudgetMs: 1000, relevanceGate: { enabled: false }, rerank: { enabled: true, modelPath: '/fake/reranker.gguf', timeoutMs: 500 } })
  const seen = []
  const reranker = {
    isReady: () => true,
    rank: async (_q, docs) => { seen.push(docs.length); return { scores: docs.map((doc) => (doc.includes('最弱') ? 0.99 : 0.1)), elapsedMs: 2 } },
  }
  const search = createSearch({ cfg: c, rankCfg: { ...c.decay, ...c.scoring }, embedder: rerankEmbedder, reranker, logger: { info: () => {} } })
  search.rebuild([
    semanticMemory('m_high', '高余弦', 0.8),
    semanticMemory('m_mid', '中余弦', 0.5),
    semanticMemory('m_low', '最弱余弦', 0.3),
  ], [])
  const diag = await search.diagnose({ query: 'needle question', purpose: 'inject', current: { workspaceId: '/repo/a', sessionId: 'current' }, limit: 5, nowMs: NOW })
  assert.deepEqual(seen, [3], '闸门关闭时没有余弦门槛，三条候选都交给重排')
  assert.equal(diag.rerank.applied, true)
  assert.equal(diag.rerank.gateSoloCos, null, '没有生效余弦候选中止线时不谎报 0.46')
  assert.equal(diag.gate, null)
  assert.equal(diag.hits[0].id, 'm_low')
  assert.deepEqual(diag.hits.map((hit) => hit.id).sort(), ['m_high', 'm_low', 'm_mid'])
})
