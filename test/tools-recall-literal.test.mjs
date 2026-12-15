/**
 * 字面检索(§4.3 / D3,2026-11-24 裁决):`memory_recall({ mode: 'literal' })` 与 `search.literal()`。
 *
 * 为什么单开一层:纯向量单路之后,"找某个路径 / 标识符 / 错误码出现过的记忆"是向量的盲区
 * (bge-m3 实测 R@1 只有 2/12)。字面检索补的正是这个缺口,所以它有三条不能破的合同:
 *  ① **不依赖向量**——semanticSearch 没配、embedder 不可用时照常可用(不探测向量);
 *  ② 可见性与默认模式**同一套** `eligible()`——隐私工作区、停用工作区、硬屏蔽、归档、时间窗、
 *     会话过滤都不许另写一套;
 *  ③ **不进入自动注入**——注入 pre-step 走一圈,`search.literal` 的计数替身必须为 0。
 *
 * 归一(大小写 / 全角半角)的用例必须能在"把归一去掉、直接 includes"时变红;做不到就是白测。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerInjection } from '../lib/inject.js'
import { createSearch } from '../lib/search.js'
import { registerTools } from '../lib/tools.js'
import { fakeSession, createFakeCtx, fakeToolsService, lexicalEmbedder, memoryTable, testConfig, withLexVectors } from './helpers.mjs'

const cfg = testConfig(undefined)
const rankCfg = { ...cfg.decay, ...cfg.scoring }
const embedder = lexicalEmbedder()
/** 向量路不可用(未配端点 / 缺凭据):字面检索照样得能跑。 */
const noEmbedder = { available: async () => false, model: '', embedQuery: async () => null, embedChunks: async () => undefined }

function memory(over) {
  const now = new Date().toISOString()
  return withLexVectors({
    id: over.id,
    content: over.content,
    kind: 'event',
    source: 'user',
    importance: 5,
    confidence: 0.9,
        eventTime: now,
    workspaceId: '/repo/a',
    workspaceLabel: 'a',
    sessionId: 's1',
    evidence: [],
    status: 'active',
    createdAt: now,
    ...over,
  }, embedder)
}

/** 造一套最小的真实依赖:真 createSearch + 内存表 + 假审计/工作区/usage。 */
async function build({ memories = [], hot = [], config, workspace, embedder: activeEmbedder = embedder } = {}) {
  const activeCfg = config ?? cfg
  const activeRankCfg = { ...activeCfg.decay, ...activeCfg.scoring }
  const search = createSearch({ cfg: activeCfg, rankCfg: activeRankCfg, embedder: activeEmbedder, logger: { info: () => {} } })
  const store = { memories: memoryTable(), hotbuffer: memoryTable(), audit: memoryTable() }
  for (const m of memories) {
    await store.memories.put(m.id, m)
    search.upsertMemory(m)
  }
  for (const h of hot) {
    await store.hotbuffer.put(h.id, h)
    search.upsertHot(h)
  }
  const audit = {
    writes: [],
    write: async (kind, detail, sessionId) => { audit.writes.push({ kind, detail, sessionId }) },
  }
  const usage = {
    counters: {},
    recordCounters(patch) {
      for (const [key, value] of Object.entries(patch)) this.counters[key] = (this.counters[key] ?? 0) + value
    },
  }
  const toolsMap = new Map()
  const fake = createFakeCtx({ services: { tools: fakeToolsService(toolsMap) } })
  registerTools({
    ctx: fake.ctx,
    cfg: activeCfg,
    rankCfg: activeRankCfg,
    search,
    store,
    hotbuffer: { cascadeHidden: async () => {} },
    workspace: workspace ?? { resolve: async () => ({ id: '/repo/a', label: 'a' }) },
    audit,
    embedder: activeEmbedder,
    logger: { info: () => {} },
    soul: undefined,
    usage,
  })
  const call = async (name, args) => {
    const definition = toolsMap.get(name)
    assert.ok(definition !== undefined, `工具 ${name} 应已注册`)
    return definition.execute(args, { agent: { session: { id: 's1' } } })
  }
  return { search, store, audit, usage, call, toolsMap, cfg: activeCfg, rankCfg: activeRankCfg }
}

const ID_ERROR = 'm_33333333-3333-4333-8333-333333333333'

// ── 1. 它到底能查到什么:标识符 / 路径 / 错误码 / id 子串 ─────────────────────

test('字面检索:标识符、路径、错误码、id 子串都能命中(向量做不到的那一类)', async () => {
  const env = await build({
    memories: [
      memory({ id: 'm_11111111-1111-4111-8111-111111111111', content: '跑构建时报错 spawn EPERM,把 cwd 换到仓库根后恢复' }),
      memory({ id: 'm_22222222-2222-4222-8222-222222222222', content: '资源目录固定在 A:\\deepseek-harness\\resources\\app.asar,不要动' }),
      memory({ id: ID_ERROR, content: 'pnpm 报错 ERR_PNPM_NO_SCRIPT,通常是 package.json 少了 scripts' }),
      memory({ id: 'm_99999999-9999-4999-8999-999999999999', content: '完全无关的一条:今天天气不错' }),
    ],
  })

  // ① 错误信息里的标识符(带空格的多词子串)
  const eperm = await env.call('memory_recall', { mode: 'literal', query: 'spawn EPERM' })
  assert.ok(eperm.text.includes('m_11111111-1111-4111-8111-111111111111'), eperm.text)
  assert.ok(eperm.text.includes('把 cwd 换到仓库根后恢复'), '命中条目要带正文')
  assert.ok(!eperm.text.includes('完全无关'), '无关条目不得出现')
  // 渲染沿用默认模式那套(来源档位 + 工作区 + 日期)
  assert.match(eperm.text, /用户说的 · a · \d{4}-\d{2}-\d{2}/, eperm.text)

  // ② Windows 路径(反斜杠是字面字符,不是转义/正则)
  const path = await env.call('memory_recall', { mode: 'literal', query: 'deepseek-harness\\resources' })
  assert.ok(path.text.includes('m_22222222-2222-4222-8222-222222222222'), path.text)
  assert.ok(path.text.includes('A:\\deepseek-harness\\resources\\app.asar'), path.text)

  // ③ 错误码
  const code = await env.call('memory_recall', { mode: 'literal', query: 'ERR_PNPM_NO_SCRIPT' })
  assert.ok(code.text.includes('m_33333333-3333-4333-8333-333333333333'), code.text)
  assert.ok(!code.text.includes('spawn EPERM'), '错误码查询不该顺带命中别的条目')

  // ④ id 子串:正文与 entity 都不含这串字符,只能靠 id 字段命中
  const byId = await env.call('memory_recall', { mode: 'literal', query: '33333333-3333' })
  assert.ok(byId.text.includes(ID_ERROR), byId.text)
  assert.ok(!byId.text.includes('m_11111111'), 'id 子串只命中那一条')

  // ⑤ 不存在的子串:空结果是空数组路径的文案
  const none = await env.call('memory_recall', { mode: 'literal', query: '这件事根本没发生过_42' })
  assert.equal(none.text, '没有匹配的记忆。')

  // usage:字面检索单独计数(默认模式那条 recall.calls 也照记)
  assert.equal(env.usage.counters['recall.literal'], 5)
  assert.equal(env.usage.counters['recall.calls'], 5)
})

// ── 2. 归一:大小写与全角半角(与分词同口径)──────────────────────────────────

test('字面检索:大小写双向忽略(内容小写/查询大写,反之亦然)', async () => {
  const lower = await build({ memories: [memory({ id: 'm_lower', content: '服务启动时报 spawn eperm(小写),重启即恢复' })] })
  const upperQuery = await lower.call('memory_recall', { mode: 'literal', query: 'SPAWN EPERM' })
  assert.ok(upperQuery.text.includes('服务启动时报'), `小写正文应被大写查询命中:${upperQuery.text}`)

  const upper = await build({ memories: [memory({ id: 'm_upper', content: '另一条 SPAWN EPERM 大写正文' })] })
  const lowerQuery = await upper.call('memory_recall', { mode: 'literal', query: 'spawn eperm' })
  assert.ok(lowerQuery.text.includes('另一条 SPAWN EPERM'), `大写正文应被小写查询命中:${lowerQuery.text}`)
})

test('字面检索:全角半角按 NFKC 归一(全角正文/半角查询,半角正文/全角查询)', async () => {
  const fullwidthContent = await build({ memories: [memory({ id: 'm_fw', content: '报错 ＳＰＡＷＮ 后已修好' })] })
  const halfwidthQuery = await fullwidthContent.call('memory_recall', { mode: 'literal', query: 'spawn' })
  assert.ok(halfwidthQuery.text.includes('ＳＰＡＷＮ'), `全角正文应被半角查询命中:${halfwidthQuery.text}`)

  const halfwidthContent = await build({ memories: [memory({ id: 'm_hw', content: '报错 spawn 后已修好' })] })
  const fullwidthQuery = await halfwidthContent.call('memory_recall', { mode: 'literal', query: 'ＳＰＡＷＮ' })
  assert.ok(fullwidthQuery.text.includes('报错 spawn'), `半角正文应被全角查询命中:${fullwidthQuery.text}`)

  // 全角数字一并归一(错误码里很常见)
  const digits = await build({ memories: [memory({ id: 'm_digits', content: '退出码 ＥＲＲ １２３ 的说明' })] })
  const digitsHit = await digits.call('memory_recall', { mode: 'literal', query: 'ERR 123' })
  assert.ok(digitsHit.text.includes('退出码'), `全角数字应被半角查询命中:${digitsHit.text}`)
})

// ── 3. entity / id 字段:正文不含也能命中 ────────────────────────────────────

test('字面检索:正文不含但 entity 含(缺 entity 的条目照常按内容匹配)', async () => {
  const env = await build({
    memories: [
      memory({ id: 'm_entity', content: '这条正文完全不含目标串', entity: 'EPERM-Tracker' }),
      memory({ id: 'm_plain', content: '普通正文里写着 EPERM-Tracker 的条目' }),
    ],
  })
  const byEntity = await env.call('memory_recall', { mode: 'literal', query: 'EPERM-Tracker' })
  assert.ok(byEntity.text.includes('m_entity'), `entity 命中应出现在结果里:${byEntity.text}`)
  assert.ok(byEntity.text.includes('这条正文完全不含目标串'), 'entity 命中的条目也要渲染正文')
  assert.ok(byEntity.text.includes('m_plain'), '正文命中的那条同样出现')
  // 前置:那条正文确实不含目标串(否则"entity 命中"可能是正文命中的假象)
  assert.ok(!env.store.memories.get('m_entity').content.toLowerCase().includes('eperm-tracker'))

  // 热缓冲条目没有 entity 字段,按内容匹配不得因为字段缺失而崩
  const hot = await build({
    hot: [{ id: 'hb_11111111-2222-3333-4444-555555555555', content: '热缓冲里的 LITERAL-HOT 内容', sessionId: 's2', createdAt: new Date().toISOString() }],
  })
  const hotHit = await hot.call('memory_recall', { mode: 'literal', query: 'LITERAL-HOT' })
  assert.ok(hotHit.text.includes('热缓冲里的 LITERAL-HOT'), `L0 条目缺 entity 也应能命中:${hotHit.text}`)
})

// ── 4. 不依赖向量:sentinel 证明字面检索一次都没碰向量 ───────────────────────

test('字面检索不依赖向量:embedder 不可用时 literal 可用且不探测向量;default 退化为字面并标注(D6)', async () => {
  const probing = {
    availableCalls: 0,
    embedQueryCalls: 0,
    model: '',
    available: async () => { probing.availableCalls += 1; return false },
    embedQuery: async () => { probing.embedQueryCalls += 1; return null },
    embedChunks: async () => undefined,
  }
  const env = await build({
    embedder: probing,
    memories: [memory({ id: 'm_needle', content: '需要按字面查的标识符 ERR_42' })],
  })

  // 字面检索:照常命中,而且**一次都没问向量路**
  const literal = await env.call('memory_recall', { mode: 'literal', query: 'ERR_42' })
  assert.ok(literal.text.includes('需要按字面查的标识符'), literal.text)
  assert.ok(!literal.text.includes('semanticSearch'), `字面检索的文案不得把用户引去配端点:${literal.text}`)
  assert.equal(probing.availableCalls, 0, '字面检索不得探测向量可用性')
  assert.equal(probing.embedQueryCalls, 0, '字面检索不得请求查询向量')

  // 同一份池子、同一个查询:D6 起默认模式在向量不可用时退化为字面检索,但必须明确标注
  // "这是字面结果,不是语义结果"——不能把子串命中冒充语义命中,也不退回"只报配置缺失"。
  const fallback = await env.call('memory_recall', { query: 'ERR_42' })
  assert.ok(fallback.text.includes('需要按字面查的标识符'), `无向量时默认模式应退化为字面命中:${fallback.text}`)
  assert.match(fallback.text, /字面检索结果/, '必须标注这是字面结果')
  assert.match(fallback.text, /不是语义结果/, '必须说明不是语义结果')
  assert.match(fallback.text, /embedding/, fallback.text)
  assert.match(fallback.text, /semanticSearch/, '默认模式要给配置入口')
  assert.ok(probing.availableCalls > 0, '默认模式确实问过向量路')
  assert.equal(probing.embedQueryCalls, 0, '向量路不可用时连查询向量都不请求')

  // search 层直测:vectorReady=false 时 literal 仍返回结果
  assert.equal(await env.search.vectorReady(), false)
  const direct = await env.search.literal({ needle: 'ERR_42', current: { workspaceId: '/repo/a', sessionId: 's1' } })
  assert.deepEqual(direct.map((h) => h.id), ['m_needle'])
  assert.equal(direct[0].score, 1, '字面命中的 score 固定 1')
  assert.equal(direct[0].relevance, 1, 'relevance 同样固定 1')
  assert.deepEqual(direct[0].parts, {}, '形状与 list() 一致(parts 为空对象)')
})

// ── 5. 可见性:与默认模式同一套 eligible ────────────────────────────────────

test('字面检索:隐私工作区 / 硬屏蔽 / 归档口径与默认模式一致', async () => {
  const buildScoped = (workspaceId) => build({
    config: testConfig({ privateWorkspaces: ['/repo/priv'], relevanceGate: { enabled: false } }),
    workspace: { resolve: async () => ({ id: workspaceId, label: workspaceId }) },
    memories: [
      memory({ id: 'm_scope_local', content: 'SCOPE 本地可见条目' }),
      memory({ id: 'm_scope_priv', content: 'SCOPE 私密目录条目', workspaceId: '/repo/priv', workspaceLabel: 'priv' }),
      memory({ id: 'm_scope_hidden', content: 'SCOPE 已硬屏蔽条目', hidden: true }),
      memory({ id: 'm_scope_archived', content: 'SCOPE 已归档条目', status: 'archived' }),
    ],
  })

  const fromA = await buildScoped('/repo/a')
  const outA = await fromA.call('memory_recall', { mode: 'literal', query: 'SCOPE' })
  assert.ok(outA.text.includes('SCOPE 本地可见条目'), outA.text)
  assert.ok(!outA.text.includes('SCOPE 私密目录条目'), '跨域 private 不得出现(与默认模式同一套 eligible)')
  assert.ok(!outA.text.includes('SCOPE 已硬屏蔽条目'), 'hidden 全域不可见')
  assert.match(outA.text, /SCOPE 已归档条目/, 'includeArchived=true 时归档仍可 recall(与默认模式一致)')
  assert.match(outA.text, /已归档/, '归档条目要带"(已归档)"标记')

  // 本地视角:私密目录自己能看到自己的记录
  const fromPriv = await buildScoped('/repo/priv')
  const outPriv = await fromPriv.call('memory_recall', { mode: 'literal', query: 'SCOPE' })
  assert.ok(outPriv.text.includes('SCOPE 私密目录条目'), 'private 本地可见')

  // 热缓冲里的 hidden 条目同样不出现
  const hotEnv = await build({
    hot: [{ id: 'hb_hidden_literal', content: 'SCOPE 热缓冲屏蔽条目', hidden: true, sessionId: 's1', createdAt: new Date().toISOString() }],
  })
  const outHot = await hotEnv.call('memory_recall', { mode: 'literal', query: 'SCOPE' })
  assert.equal(outHot.text, '没有匹配的记忆。')
})

test('字面检索:工作区停用时连字面检索也不介入', async () => {
  const env = await build({
    config: testConfig({ disabledWorkspaces: ['/repo/off'] }),
    workspace: { resolve: async () => ({ id: '/repo/off', label: 'off' }) },
    memories: [memory({ id: 'm_off', content: 'SCOPE 停用工作区的条目' })],
  })
  const out = await env.call('memory_recall', { mode: 'literal', query: 'SCOPE' })
  assert.match(out.text, /已停用/, out.text)
  assert.ok(!out.text.includes('SCOPE 停用工作区的条目'), '停用工作区不返回任何记忆')
})

test('字面检索:memory_forget(hard) 之后按子串也查不到(端到端)', async () => {
  const env = await build({ memories: [memory({ id: 'm_hard_target', content: 'HARD-SUBSTRING-TARGET 的正文' })] })
  const before = await env.call('memory_recall', { mode: 'literal', query: 'HARD-SUBSTRING-TARGET' })
  assert.ok(before.text.includes('的正文'), '屏蔽前查得到')

  await env.call('memory_forget', { id: 'm_hard_target', hard: true })
  const after = await env.call('memory_recall', { mode: 'literal', query: 'HARD-SUBSTRING-TARGET' })
  assert.equal(after.text, '没有匹配的记忆。', '硬屏蔽后字面检索也必须查不到')
  assert.deepEqual(await env.search.literal({ needle: 'HARD-SUBSTRING-TARGET' }), [])
})

// ── 6. needle 为空 / limit / 截断标注 ───────────────────────────────────────

test('字面检索:空 needle 返回 [] 而不是匹配全部;工具层给可行动的提示', async () => {
  const env = await build({ memories: [memory({ id: 'm_any', content: '随便一条会被空串匹配的正文' })] })
  const current = { workspaceId: '/repo/a', sessionId: 's1' }
  assert.deepEqual(await env.search.literal({ needle: '', current }), [], '空串不得匹配全部')
  assert.deepEqual(await env.search.literal({ needle: '   ', current }), [], '纯空白同样判空')
  assert.deepEqual(await env.search.literal({ current }), [], '缺 needle 同样返回 []')
  assert.notEqual(await env.search.literal({ needle: '', current }), null, '空 needle 是"不匹配",不是"检索坏了"')

  const empty = await env.call('memory_recall', { mode: 'literal', query: '' })
  assert.equal(empty.text, '字面检索需要 query(要匹配的子串)。')
  const blank = await env.call('memory_recall', { mode: 'literal', query: '   ' })
  assert.equal(blank.text, '字面检索需要 query(要匹配的子串)。', '工具层 trim 后同样按空处理')
  // 与默认模式"没有条件"的提示区分开(literal 只接受 query)
  const noCondition = await env.call('memory_recall', { mode: 'literal', time: '7d' })
  assert.equal(noCondition.text, '字面检索需要 query(要匹配的子串)。')
  assert.equal(env.usage.counters['recall.literal'], undefined, '空 query 不算一次字面检索')
})

test('字面检索:limit 与 hasMore 行为与默认模式一致(取 limit+1 判"还有更多")', async () => {
  const memories = []
  for (let i = 1; i <= 15; i += 1) {
    memories.push(memory({
      id: `m_batch_${String(i).padStart(2, '0')}`,
      content: `BATCH-LITERAL 批量命中 ${i} 号`,
      importance: 15 - i,
    }))
  }
  const env = await build({ memories })

  const dflt = await env.call('memory_recall', { mode: 'literal', query: 'BATCH-LITERAL' })
  assert.equal((dflt.text.match(/^\[m_batch_/gm) ?? []).length, 10, '默认显示前 10 条')
  assert.match(dflt.text, /共显示前 10 条/, '截断要有标注')
  assert.match(dflt.text, /还有更多/, '提示收窄条件')

  const three = await env.call('memory_recall', { mode: 'literal', query: 'BATCH-LITERAL', limit: 3 })
  assert.equal((three.text.match(/^\[m_batch_/gm) ?? []).length, 3, 'limit=3 生效')
  assert.match(three.text, /共显示前 3 条/)

  const all = await env.call('memory_recall', { mode: 'literal', query: 'BATCH-LITERAL', limit: 20 })
  assert.equal((all.text.match(/^\[m_batch_/gm) ?? []).length, 15, 'limit=20 全量显示')
  assert.ok(!all.text.includes('还有更多'), '全量显示时不提示截断')

  const low = await env.call('memory_recall', { mode: 'literal', query: 'BATCH-LITERAL', limit: 0 })
  assert.equal((low.text.match(/^\[m_batch_/gm) ?? []).length, 1, 'limit 下界夹到 1')

  // 恰好等于 limit 时不得误报"还有更多"(取 limit+1 才能区分)
  const exactly = await env.call('memory_recall', { mode: 'literal', query: 'BATCH-LITERAL', limit: 15 })
  assert.equal((exactly.text.match(/^\[m_batch_/gm) ?? []).length, 15)
  assert.ok(!exactly.text.includes('还有更多'), '恰好 15 条时没有更多')
})

test('字面检索:排序与 filter-only list 完全同序(eventTime 降序,其次 importance 降序)', async () => {
  const day = 86_400_000
  const iso = (deltaDays) => new Date(Date.now() - deltaDays * day).toISOString()
  const env = await build({
    memories: [
      memory({ id: 'm_sort_a', content: 'SORT-TARGET 同一天早先', eventTime: iso(1), importance: 5 }),
      memory({ id: 'm_sort_b', content: 'SORT-TARGET 更旧但更重要', eventTime: iso(3), importance: 9 }),
      memory({ id: 'm_sort_c', content: 'SORT-TARGET 同一天更重要', eventTime: iso(1), importance: 8 }),
    ],
  })
  const current = { workspaceId: '/repo/a', sessionId: 's1' }
  const literal = await env.search.literal({ needle: 'SORT-TARGET', current, limit: 10 })
  const listed = await env.search.list({ current, includeArchived: true, limit: 10 })
  assert.deepEqual(literal.map((h) => h.id), ['m_sort_c', 'm_sort_a', 'm_sort_b'], '时间降序,同时间按 importance 降序')
  assert.deepEqual(literal.map((h) => h.id), listed.map((h) => h.id), '与 list() 同序(共用同一个排序列)')
})

test('字面检索:时间窗与会话过滤照常生效(与默认模式同一套 eligible)', async () => {
  const day = 86_400_000
  const env = await build({
    memories: [
      memory({ id: 'm_filter_recent', content: 'FILTER-TARGET 最近的一条', sessionId: 's1' }),
      memory({ id: 'm_filter_old', content: 'FILTER-TARGET 十天前的一条', sessionId: 's1', eventTime: new Date(Date.now() - 10 * day).toISOString() }),
      memory({ id: 'm_filter_other', content: 'FILTER-TARGET 别的会话', sessionId: 's-other' }),
    ],
  })
  const byTime = await env.call('memory_recall', { mode: 'literal', query: 'FILTER-TARGET', time: '7d' })
  assert.ok(byTime.text.includes('m_filter_recent'), byTime.text)
  assert.ok(byTime.text.includes('m_filter_other'), '时间窗内别的会话也算')
  assert.ok(!byTime.text.includes('m_filter_old'), '十天前的不在 7d 窗内')

  const bySession = await env.call('memory_recall', { mode: 'literal', query: 'FILTER-TARGET', session: 's-other' })
  assert.ok(bySession.text.includes('m_filter_other'))
  assert.ok(!bySession.text.includes('m_filter_recent'), '会话过滤生效')

  const both = await env.call('memory_recall', { mode: 'literal', query: 'FILTER-TARGET', session: 's-other', time: '7d' })
  assert.ok(both.text.includes('m_filter_other'))
  assert.ok(!both.text.includes('m_filter_recent'))
})

test('字面检索:内部异常返回 null(不是空数组),工具层给"内部异常"而不是"去配端点"', async () => {
  const boom = memory({ id: 'm_boom', content: '正常正文' })
  // content 读取即抛:模拟记录损坏。literal 必须按 list() 的方式收敛成 null,
  // 否则异常会直接穿出工具层;而空数组会被渲染成"没有匹配的记忆",把故障说成"没查到"。
  Object.defineProperty(boom, 'content', { get() { throw new Error('content 读取炸了') } })

  const logs = []
  const search = createSearch({ cfg, rankCfg, embedder: noEmbedder, logger: { info: (m) => logs.push(m) } })
  search.upsertMemory(boom)
  const direct = await search.literal({ needle: '正常', current: { workspaceId: '/repo/a', sessionId: 's1' } })
  assert.equal(direct, null, '异常 → null(与"没命中"的空数组区分)')
  assert.match(logs.at(-1) ?? '', /字面检索失败/, '降级要留一行日志')

  const env = await build({ memories: [boom] })
  const out = await env.call('memory_recall', { mode: 'literal', query: '正常' })
  assert.match(out.text, /字面检索不可用/, out.text)
  assert.match(out.text, /内部异常/, 'null 只可能是内部异常')
  assert.ok(!out.text.includes('semanticSearch'), '不得把用户引去配置端点(字面检索不需要向量)')
  assert.ok(!out.text.includes('没有匹配的记忆'), '故障不得伪装成"没查到"')
})

// ── 7. 不进入自动注入 ──────────────────────────────────────────────────────

/**
 * 走**真实**注入 pre-step(registerInjection),只把 `search.literal` 换成计数替身。
 * 这样断言的是"注入这条路径不会调用它",而不是"代码里没写"——后者一改就看不出来。
 */
async function buildInjection({ embedder: activeEmbedder = embedder, memories = [] } = {}) {
  const activeCfg = testConfig({ relevanceGate: { enabled: false }, inlineBudgetMs: 5000 })
  const activeRankCfg = { ...activeCfg.decay, ...activeCfg.scoring }
  const real = createSearch({ cfg: activeCfg, rankCfg: activeRankCfg, embedder: activeEmbedder, logger: { info: () => {} } })
  const store = { memories: memoryTable(), hotbuffer: memoryTable() }
  for (const m of memories) {
    await store.memories.put(m.id, m)
    real.upsertMemory(m)
  }
  const literalCalls = []
  const search = { ...real, literal: (...args) => { literalCalls.push(args); return real.literal(...args) } }
  const fake = createFakeCtx({})
  const dispose = registerInjection({
    ctx: fake.ctx,
    cfg: activeCfg,
    rankCfg: activeRankCfg,
    search,
    store,
    workspace: { resolve: async (cwd) => ({ id: cwd ?? '/repo/a', label: 'a' }) },
    audit: { write: async () => {} },
    logger: { info: () => {} },
    soul: undefined,
    profile: undefined,
    injectionLog: undefined,
  })
  const session = fakeSession('s-inject', { cwd: '/repo/a' })
  const messages = [{
    id: 'u1',
    role: 'user',
    content: [{ type: 'text', text: '项目统一用 pnpm 管理依赖' }],
    source: { kind: 'user' },
  }]
  return {
    fake,
    search,
    real,
    literalCalls,
    agent: { session },
    messages,
    dispose,
    cfg: activeCfg,
    run: () => fake.runPreStep({ agent: { session }, messages, turn: 1, step: 1 }),
  }
}

test('字面检索不进入自动注入:pre-step 真的注入了,而 search.literal 一次都没被调用', async () => {
  const env = await buildInjection({
    memories: [memory({ id: 'm_inject_hit', content: '项目统一用 pnpm 管理依赖' })],
  })
  try {
    // 替身自检:先确认计数真的会涨——否则下面的 0 可能只是"替身根本没接上"。
    await env.search.literal({ needle: '项目统一用 pnpm 管理依赖' })
    assert.equal(env.literalCalls.length, 1, '计数替身已接在注入所用的同一个 search 对象上')
    env.literalCalls.length = 0

    const decision = await env.run()
    // 先证明注入路径真的跑起来了:否则"没调用 literal"是空断言(路径根本没走)。
    assert.equal(decision.messages.length, 2, 'pre-step 确实追加了注入消息')
    assert.match(decision.messages[1].content[0].text, /项目统一用 pnpm 管理依赖/, '注入内容是检索结果')
    assert.equal(env.literalCalls.length, 0, '注入路径不得调用 search.literal(计数替身为 0)')
  } finally {
    env.dispose?.()
  }
})

test('字面检索不进入自动注入:向量路不可用也不拿字面检索兜底', async () => {
  const env = await buildInjection({
    embedder: noEmbedder,
    memories: [memory({ id: 'm_inject_unavailable', content: '项目统一用 pnpm 管理依赖' })],
  })
  try {
    const decision = await env.run()
    // 向量路不可用 → 注入"要配向量后端"的提示;绝不许改成"用字面检索兜底"
    assert.equal(decision.messages.length, 2, '向量不可用时给提示(不是静默)')
    assert.match(decision.messages[1].content[0].text, /需要向量后端/)
    assert.equal(env.literalCalls.length, 0, '没有向量也不得拿字面检索冒充召回')
  } finally {
    env.dispose?.()
  }
})

test('行为律法不进字面召回:staged / active 规则都不出现在 memory_recall(§16.10.2)', async () => {
  // 排除在 access.eligible 里,所以语义、字面、列表、owner 四条路同一口径。
  // 若只在 upsertMemory 排除而漏掉 eligible,rebuild 出来的规则会在这里被召回(红)。
  const RULE_ID = 'm_77777777-7777-4777-8777-777777777777'
  const EVENT_ID = 'm_88888888-8888-4888-8888-888888888888'
  const env = await build({
    memories: [
      memory({ id: RULE_ID, content: 'LAW-NEEDLE 动手前先给方案确认', kind: 'rule', status: 'staged', stagedBy: 'model' }),
      memory({ id: EVENT_ID, content: 'LAW-NEEDLE 这件事发生在别处' }),
    ],
  })
  const res = await env.call('memory_recall', { mode: 'literal', query: 'LAW-NEEDLE' })
  assert.ok(res.text.includes(EVENT_ID), '普通事件照常命中')
  assert.equal(res.text.includes(RULE_ID), false, '行为律法不得以普通命中出现在召回结果里')
  assert.equal(res.text.includes('动手前先给方案确认'), false, '律法正文也不得被引述')
})
