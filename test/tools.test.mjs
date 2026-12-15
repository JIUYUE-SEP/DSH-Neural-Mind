/**
 * 工具层直测(§4.3):`registerTools` 注册的 memory_recall / memory_forget 走真实执行路径。
 *
 * 立这一层的起因(第四轮评审必修 #1):`memory_recall` 按 id 整条展开时并不经过
 * `search.search()` 的 `eligible()`,所以「hidden 全域不可见」这条合同只被 search 路径兑现,
 * id 直达能绕过。search.test.mjs 覆盖的是 search 路径,工具层此前**零测试**。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Config } from '../lib/config.js'
import { createEmbedRouter } from '../lib/embed-route.js'
import { createSearch } from '../lib/search.js'
import { registerTools } from '../lib/tools.js'
import { createSoulProposeTool } from '../lib/tools/soul-propose.js'
import { createFakeCtx, fakeToolsService, lexicalChunks, lexicalEmbedder, memoryTable, testConfig, waitFor, withLexVectors } from './helpers.mjs'

const cfg = testConfig(undefined)
const rankCfg = { ...cfg.decay, ...cfg.scoring }
/** 向量路是唯一召回入口(2026-11-24):夹具记录都带上词面向量的指纹与 chunks。 */
const embedder = lexicalEmbedder()
/** 向量路不可用:只给"检索返回 null 时文案"的用例。 */
const noEmbedder = { available: async () => false, model: '', embedQuery: async () => null, embedChunks: async () => undefined }
const SECRET = '用户的私密内容:银行密码是 123456'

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

/** 造一套最小的真实依赖:真 createSearch + 内存表 + 假审计/工作区。 */
async function build({ memories = [], hot = [], services = {}, workspace, config, embedder: activeEmbedder = embedder } = {}) {
  const activeCfg = config ?? cfg
  const activeRankCfg = { ...activeCfg.decay, ...activeCfg.scoring }
  const search = createSearch({ cfg: activeCfg, rankCfg: activeRankCfg, embedder: activeEmbedder, logger: console })
  const store = { memories: memoryTable(), hotbuffer: memoryTable(), audit: memoryTable() }
  for (const m of memories) {
    await store.memories.put(m.id, m)
    search.upsertMemory(m)
  }
  for (const h of hot) await store.hotbuffer.put(h.id, h)

  const audit = {
    writes: [],
    write: async (kind, detail, sessionId) => { audit.writes.push({ kind, detail, sessionId }) },
  }
  const toolsMap = new Map()
  const fake = createFakeCtx({ services: { tools: fakeToolsService(toolsMap), ...services } })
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
    logger: console,
    soul: undefined,
  })
  const call = async (name, args) => {
    const definition = toolsMap.get(name)
    assert.ok(definition !== undefined, `工具 ${name} 应已注册`)
    return definition.execute(args, { agent: { session: { id: 's1' } } })
  }
  return { search, store, audit, call, toolsMap, cfg: activeCfg, rankCfg: activeRankCfg }
}

const HIDDEN_ID = 'm_11111111-2222-3333-4444-555555555555'

test('工具注册契约:每个定义都带 output.schema/render,render 产出模型可读的 text 块(§4.3)', async () => {
  const env = await build({})
  for (const name of ['memory_recall', 'memory_remember', 'memory_forget']) {
    const definition = env.toolsMap.get(name)
    assert.ok(definition !== undefined, `${name} 应已注册`)
    assert.deepEqual(definition.output.schema, { type: 'object' }, `${name}: output.schema 形状`)
    // 模型实际看到的是 render 的返回值,不是 execute 的返回值:两者不分测,
    // 删掉 render / 改成空数组,断言 execute.text 的旧用例照样全绿。
    assert.deepEqual(definition.output.render({}, { text: '人类可读的摘要' }),
      [{ type: 'text', text: '人类可读的摘要' }])
    const [block] = definition.output.render({}, { ok: true, rows: [] })
    assert.equal(block.type, 'text')
    assert.equal(block.text, '{"ok":true,"rows":[]}', '非 text 结果按 canonical JSON 渲染')
  }
})
const NORMAL_ID = 'm_66666666-7777-8888-9999-000000000000'
const HIDDEN_HOT_ID = 'hb_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'

test('工具:hard 屏蔽后按 id recall 必须拒绝,不返回正文(§4.2 全域不可见)', async () => {
  const env = await build({
    memories: [
      memory({ id: HIDDEN_ID, content: SECRET, hidden: true, status: 'archived' }),
      memory({ id: NORMAL_ID, content: '用户的公开偏好:示例偏好' }),
    ],
  })

  // 前置事实:hidden 条目确实还在语料里(search.get 是裸查询、不过 eligible)——这正是后门所在
  assert.equal(env.search.get(HIDDEN_ID)?.record.content, SECRET, '语料里仍可取到 hidden 记录(故守卫必须在工具层)')
  const viaSearch = await env.search.search({ query: SECRET, purpose: 'recall', includeArchived: true, limit: 10 })
  assert.ok(!viaSearch.map((h) => h.id).includes(HIDDEN_ID), 'search 路径本来就不返回 hidden')

  const blocked = await env.call('memory_recall', { query: HIDDEN_ID })
  assert.ok(!blocked.text.includes('123456'), `正文不得出现,实际:${blocked.text}`)
  assert.match(blocked.text, /硬屏蔽/)
  assert.equal(env.audit.writes.filter((w) => w.kind === 'recall-hidden-blocked').length, 1, '拒绝要留审计')

  // 对照组:非 hidden 条目按 id 照常展开(守卫不能过宽)
  const normal = await env.call('memory_recall', { query: NORMAL_ID })
  assert.ok(normal.text.includes('示例偏好'), `正常条目应返回正文,实际:${normal.text}`)
})

test('工具:热缓冲里的 hidden 条目走 store 兜底路径也要被拒', async () => {
  const env = await build({
    hot: [{ id: HIDDEN_HOT_ID, content: SECRET, hidden: true, sessionId: 's1', createdAt: new Date().toISOString() }],
  })
  // 该条不在语料里(hot 未 upsert),只能由 store.hotbuffer 直取命中 → 守着的是兜底那一条
  assert.equal(env.search.get(HIDDEN_HOT_ID), undefined, '语料里没有它,只能走 store 兜底')
  const blocked = await env.call('memory_recall', { query: HIDDEN_HOT_ID })
  assert.ok(!blocked.text.includes('123456'), `正文不得出现,实际:${blocked.text}`)
  assert.match(blocked.text, /硬屏蔽/)
})

test('工具:memory_forget(hard) 之后,同一条的 id 通道立即关闭(端到端)', async () => {
  const env = await build({ memories: [memory({ id: NORMAL_ID, content: SECRET })] })
  const before = await env.call('memory_recall', { query: NORMAL_ID })
  assert.ok(before.text.includes('123456'), '屏蔽前按 id 可读')

  const forgotten = await env.call('memory_forget', { id: NORMAL_ID, hard: true })
  assert.match(forgotten.text, /屏蔽/)

  const after = await env.call('memory_recall', { query: NORMAL_ID })
  assert.ok(!after.text.includes('123456'), `屏蔽后正文不得再出现,实际:${after.text}`)
  assert.match(after.text, /硬屏蔽/)

  // 普通(非 hard)归档不受影响:仍可 recall,渲染带"(已归档)"
  const archivedOnly = await build({ memories: [memory({ id: NORMAL_ID, content: SECRET })] })
  await archivedOnly.call('memory_forget', { id: NORMAL_ID })
  const recalled = await archivedOnly.call('memory_recall', { query: NORMAL_ID })
  assert.ok(recalled.text.includes('123456'), 'archived 仍可 recall(设计如此)')
  assert.match(recalled.text, /已归档/)
})

test('工具:L0 条目软遗忘不得记成 forget-hard,打码只发生在 hard(§4.3)', async () => {
  const SOFT_HOT = 'hb_11111111-2222-3333-4444-555555555555'
  const HARD_HOT = 'hb_22222222-3333-4444-5555-666666666666'
  const env = await build({
    hot: [
      { id: SOFT_HOT, content: '热缓冲里的普通内容', sessionId: 's1', createdAt: new Date().toISOString() },
      { id: HARD_HOT, content: SECRET, sessionId: 's1', createdAt: new Date().toISOString() },
    ],
  })

  // 软遗忘:L0 没有 archived 态,按 hidden 处理,但审计要如实记 forget(不是 forget-hard)
  const soft = await env.call('memory_forget', { id: SOFT_HOT })
  assert.match(soft.text, /L0 无归档态/)
  assert.equal(env.store.hotbuffer.get(SOFT_HOT).hidden, true, '软遗忘也要立刻退出一切通道')
  const softAudit = env.audit.writes.filter((w) => w.kind.startsWith('forget'))
  assert.deepEqual(softAudit.map((w) => w.kind), ['forget'], '软遗忘不得记成 forget-hard')

  // hard:记 forget-hard,并且审计里不留正文
  await env.call('memory_forget', { id: HARD_HOT, hard: true })
  const hardAudit = env.audit.writes.filter((w) => w.kind === 'forget-hard')
  assert.equal(hardAudit.length, 1)
  assert.ok(!hardAudit[0].detail.includes('123456'), `hard 审计不得带正文,实际:${hardAudit[0].detail}`)
})

test('工具:trajectory 回放会话行动链;缺省本会话;回放不触动任何记忆(§4.3)', async () => {
  const seen = []
  const turn = (n, user, assistant, toolName) => [
    { type: 'turn/start', seq: n * 10, time: Date.now(), data: { turn: n } },
    { type: 'user/message', seq: n * 10 + 1, time: Date.now(), data: { id: `u${n}`, role: 'user', content: [{ type: 'text', text: user }], source: { kind: 'user' } } },
    { type: 'assistant/message', seq: n * 10 + 2, time: Date.now(), data: { turn: n, step: 1, message: { id: `a${n}`, role: 'assistant', content: [
      { type: 'text', text: assistant },
      ...(toolName !== undefined ? [{ type: 'tool-call', id: `tc${n}`, name: toolName, arguments: '{}' }] : []),
    ] } } },
  ]
  const sessionQuery = {
    readSession: async (id) => { seen.push(id); return { events: [
      ...turn(1, '怎么装这个依赖', '先看下 package.json', 'bash'),
      // V4 tool/result(DSH 0.2.0-rc.1 起):tool 角色消息,toolCallId/isError 在顶层,content 直接是内容块
      {
        type: 'tool/result', seq: 13, time: Date.now(),
        data: { turn: 1, step: 1, message: { id: 't1', role: 'tool', toolCallId: 'tc1', source: { kind: 'tool', callId: 'tc1' }, content: [{ type: 'text', text: 'npm error E404' }], isError: true } },
      },
      ...turn(2, '报错了怎么办', '是版本问题,升级即可'),
    ] } },
  }
  const trajRecord = memory({ id: 'm_state', content: '进行中的事项' })
  const beforeReplay = JSON.stringify(trajRecord)
  const env = await build({ memories: [trajRecord], services: { sessionQuery } })

  const out = await env.call('memory_recall', { mode: 'trajectory' })
  assert.ok(out.text.includes('会话行动链(共 2 轮'), out.text)
  assert.ok(out.text.includes('怎么装这个依赖') && out.text.includes('调用: bash'), out.text)
  assert.ok(out.text.includes('(1 个失败)'), `V4 tool/result 的 isError 要计入失败数:${out.text}`)
  assert.deepEqual(seen, ['s1'], '不传 session 时回放本会话')
  // 回放的是会话日志,不触碰记忆记录(§4.3):记录逐字不变(§16 起没有 expiresAt 续期这回事,
  // 但"回放不写记忆"这条纪律本身仍是契约,用整条记录比对锁住)。
  assert.equal(JSON.stringify(env.store.memories.get('m_state')), beforeReplay, '回放不得改动记忆记录')

  const explicit = await env.call('memory_recall', { mode: 'trajectory', session: 's-other' })
  assert.deepEqual(seen[1], 's-other', 'session 参数显式指定')
  // 管道缺席时如实告知(§7 降级)
  const env2 = await build({})
  const degraded = await env2.call('memory_recall', { mode: 'trajectory' })
  assert.match(degraded.text, /管道缺席/)
})

test('工具:A1 current 让普通 recall 看到本域 private/sensitive,跨域仍隐藏', async () => {
  const env = await build({
    config: testConfig({ privateWorkspaces: ['/repo/priv'], sensitiveNoCross: true }),
    memories: [
      memory({ id: 'm_local_vis', content: '本地 pnpm 偏好' }),
      memory({ id: 'm_priv_vis', content: '私有目录 pnpm 偏好', workspaceId: '/repo/priv' }),
      memory({ id: 'm_sens_vis', content: '敏感 pnpm 偏好', workspaceId: '/repo/b', sensitive: true }),
    ],
  })
  const recalled = await env.call('memory_recall', { query: 'pnpm' })
  assert.ok(recalled.text.includes('本地 pnpm'), recalled.text)
  assert.ok(!recalled.text.includes('私有目录'), '跨域 private 不出现')
  assert.ok(!recalled.text.includes('敏感 pnpm'), '跨域 sensitive 不出现')

  const blockedForget = await env.call('memory_forget', { id: 'm_priv_vis' })
  assert.match(blockedForget.text, /没有找到/)
  assert.equal(env.store.memories.get('m_priv_vis').status, 'active', '跨域 private 不得被修改')
})

test('工具:filter-only recall 支持纯 session / 纯时间窗', async () => {
  const now = new Date().toISOString()
  const env = await build({
    memories: [
      memory({ id: 'm_time_1', content: '纯时间窗记忆一', sessionId: 's-time', eventTime: now }),
      memory({ id: 'm_time_2', content: '纯时间窗记忆二', sessionId: 's-other', eventTime: now }),
    ],
  })
  const bySession = await env.call('memory_recall', { session: 's-time' })
  assert.ok(bySession.text.includes('纯时间窗记忆一'), bySession.text)
  assert.ok(!bySession.text.includes('纯时间窗记忆二'), bySession.text)
  const byTime = await env.call('memory_recall', { time: '7d' })
  assert.ok(byTime.text.includes('纯时间窗记忆一'), byTime.text)
  assert.ok(byTime.text.includes('纯时间窗记忆二'), byTime.text)
})

test('memory_recall:time 参数说明写明 ISO 日期按本地时区日界(P2-B)', async () => {
  const env = await build({})
  const definition = env.toolsMap.get('memory_recall')
  // 模型靠 description/parameters 决定怎么传 time;口径不写清,UTC 用户与 +8 用户会得到不同的窗口。
  assert.match(definition.description, /本地时区/, '工具说明要写清 time 的日界口径')
  assert.match(definition.parameters.properties.time.description, /本地时区/, 'time 参数说明同样要写')
  assert.match(definition.parameters.properties.time.description, /不是 UTC/, '明确否定 UTC 口径,别让模型自己猜')
})

test('工具:A9 trajectory / expandOriginal 过滤 hard-forget 隐藏区间', async () => {
  const hiddenHot = {
    id: 'hb_99999999-9999-9999-9999-999999999999', content: 'HIDDEN-HOT-SECRET',
    sessionId: 's1', hidden: true, startSeq: 1, endSeq: 5, createdAt: new Date().toISOString(),
  }
  const hiddenMem = memory({
    id: 'm_hidden_range', content: 'HIDDEN-MEM-SECRET', hidden: true,
    sessionId: 's1', sourceRange: { startSeq: 1, endSeq: 5 },
  })
  const visible = memory({
    id: 'm_aaaaaaaa-0000-0000-0000-000000000000', content: '可见结论', sessionId: 's1',
    sourceRange: { startSeq: 1, endSeq: 5 },
  })
  const sessionQuery = {
    readSession: async () => ({
      session: { cwd: '/repo/a' },
      events: [
        { type: 'turn/start', seq: 1, time: Date.now(), data: { turn: 1 } },
        { type: 'user/message', seq: 2, time: Date.now(), data: { id: 'u1', role: 'user', content: [{ type: 'text', text: 'HIDDEN-HOT-SECRET' }], source: { kind: 'user' } } },
        { type: 'assistant/message', seq: 3, time: Date.now(), data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'HIDDEN-MEM-SECRET' }] } } },
        { type: 'turn/end', seq: 4, time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } },
        { type: 'turn/start', seq: 6, time: Date.now(), data: { turn: 2 } },
        { type: 'user/message', seq: 7, time: Date.now(), data: { id: 'u2', role: 'user', content: [{ type: 'text', text: '可见内容' }], source: { kind: 'user' } } },
        { type: 'assistant/message', seq: 8, time: Date.now(), data: { turn: 2, step: 1, message: { id: 'a2', role: 'assistant', content: [{ type: 'text', text: '可见回复' }] } } },
        { type: 'turn/end', seq: 9, time: Date.now(), data: { turn: 2, reason: { kind: 'completed' } } },
      ],
    }),
  }
  const env = await build({ memories: [hiddenMem, visible], hot: [hiddenHot], services: { sessionQuery } })
  const trajectory = await env.call('memory_recall', { mode: 'trajectory' })
  assert.ok(!trajectory.text.includes('HIDDEN-HOT-SECRET'), trajectory.text)
  assert.ok(!trajectory.text.includes('HIDDEN-MEM-SECRET'), trajectory.text)
  assert.ok(trajectory.text.includes('可见内容'), trajectory.text)
  const expanded = await env.call('memory_recall', { query: 'm_aaaaaaaa-0000-0000-0000-000000000000' })
  assert.ok(!expanded.text.includes('HIDDEN-HOT-SECRET'), expanded.text)
  assert.ok(!expanded.text.includes('HIDDEN-MEM-SECRET'), expanded.text)
  assert.match(expanded.text, /原文已不可考/)
})

test('R8a(0.6.6):recall 展开原文不受整理用的工具输出上限影响(长度不变)', async () => {
  // docs/legacy/REVIEW.md R8 的关键约束:renderOriginal 同时供后台整理与 memory_recall 展开原文;
  // 整理路径按 extractToolOutputMaxChars(默认 8000)截工具输出,展开原文必须仍是全文
  // (只受 recallFullMaxChars 约束)。这里 9,000+ 字符的单个工具输出正好卡在两者之间。
  const bigOutput = `${'详细日志行\n'.repeat(1500)}FULL-DETAIL-TAIL`
  assert.ok(bigOutput.length > 8000 && bigOutput.length < 16384, '前置:超过整理上限、低于展开上限')
  const sessionQuery = {
    readSession: async () => ({
      session: { cwd: '/repo/a' },
      events: [
        { type: 'turn/start', seq: 1, time: Date.now(), data: { turn: 1 } },
        { type: 'user/message', seq: 2, time: Date.now(), data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '看下构建日志' }], source: { kind: 'user' } } },
        {
          type: 'assistant/message', seq: 3, time: Date.now(),
          data: {
            turn: 1, step: 1,
            message: {
              id: 'a1', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' },
              content: [
                { type: 'text', text: '我跑一下' },
                { type: 'tool-call', id: 'tc1', name: 'bash', arguments: '{"cmd":"build"}' },
              ],
            },
          },
        },
        { type: 'tool/result', seq: 4, time: Date.now(), data: { turn: 1, step: 1, message: { id: 't1', role: 'tool', toolCallId: 'tc1', source: { kind: 'tool', callId: 'tc1' }, content: [{ type: 'text', text: bigOutput }], isError: false } } },
        { type: 'turn/end', seq: 5, time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } },
      ],
    }),
  }
  const visible = memory({
    id: 'm_cccccccc-0000-0000-0000-000000000000', content: '构建日志的结论', sessionId: 's1',
    sourceRange: { startSeq: 1, endSeq: 5 },
  })
  const env = await build({ memories: [visible], services: { sessionQuery } })
  const expanded = await env.call('memory_recall', { query: visible.id })
  assert.ok(expanded.text.includes('FULL-DETAIL-TAIL'), `展开原文不该被整理上限截掉: ${expanded.text.slice(0, 300)}`)
})

test('R13b(0.6.6):remember 带真实用户原话核对通过 → 来源 user + 用户权重印证', async () => {
  const sessionQuery = {
    readSession: async () => ({
      session: { cwd: '/repo/a' },
      events: [
        { type: 'turn/start', seq: 1, time: Date.now(), data: { turn: 1 } },
        { type: 'user/message', seq: 2, time: Date.now(), data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '帮我记一下:项目统一用 pnpm 管理依赖' }], source: { kind: 'user' } } },
        { type: 'turn/end', seq: 3, time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } },
      ],
    }),
  }
  const env = await build({ services: { sessionQuery } })
  await env.call('memory_remember', {
    content: '项目统一用 pnpm 管理依赖',
    confirm: true,
    userQuote: '项目统一用 pnpm 管理依赖',
  })
  const record = [...env.store.memories.entries()][0][1]
  assert.equal(record.source, 'user', '原话核对通过 → 用户说的')
  assert.equal(record.evidence[0].weight, 1, '用户权重印证(evidenceWeights.user)')
})

test('R13b(0.6.6):remember 不带引用 / 引用对不上 → 来源 assistant + 系统权重', async () => {
  const sessionQuery = {
    readSession: async () => ({
      session: { cwd: '/repo/a' },
      events: [
        { type: 'turn/start', seq: 1, time: Date.now(), data: { turn: 1 } },
        { type: 'user/message', seq: 2, time: Date.now(), data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '今天天气不错' }], source: { kind: 'user' } } },
        { type: 'turn/end', seq: 3, time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } },
      ],
    }),
  }
  const env = await build({ services: { sessionQuery } })
  // ① 不带引用
  await env.call('memory_remember', { content: 'R13B-NO-QUOTE 42', confirm: true })
  const noQuote = [...env.store.memories.entries()].find(([, m]) => m.content === 'R13B-NO-QUOTE 42')[1]
  assert.equal(noQuote.source, 'assistant', '没引用 → 助手说的(confirm 不是证据)')
  assert.equal(noQuote.evidence[0].weight, 0.5, '系统权重')
  // ② 引用对不上(编造原话)
  await env.call('memory_remember', { content: 'R13B-FAKE-QUOTE 42', confirm: true, userQuote: '用户原话里根本没这句' })
  const fakeQuote = [...env.store.memories.entries()].find(([, m]) => m.content === 'R13B-FAKE-QUOTE 42')[1]
  assert.equal(fakeQuote.source, 'assistant', '引用对不上 → 助手说的')
  assert.equal(fakeQuote.evidence[0].weight, 0.5)
})

test('R13b(0.6.6):recall 列表显示来源档位(用户说的 / 助手记下的 / 来源查不清 / 你确认过)', async () => {
  const env = await build({
    memories: [
      memory({ id: 'm_11111111-0000-0000-0000-000000000001', content: 'TIER-LABEL 42 用户档', source: 'user' }),
      memory({ id: 'm_11111111-0000-0000-0000-000000000002', content: 'TIER-LABEL 42 助手档', source: 'assistant' }),
      memory({ id: 'm_11111111-0000-0000-0000-000000000003', content: 'TIER-LABEL 42 查不清档', source: 'unknown' }),
      memory({ id: 'm_11111111-0000-0000-0000-000000000004', content: 'TIER-LABEL 42 确认档', source: 'assistant', confirmedByUser: true }),
    ],
  })
  const out = await env.call('memory_recall', { query: 'TIER-LABEL' })
  assert.ok(out.text.includes('用户说的'), out.text)
  assert.ok(out.text.includes('助手记下的'), out.text)
  assert.ok(out.text.includes('来源查不清'), out.text)
  assert.ok(out.text.includes('你确认过'), out.text)
})

test('工具:trajectory 跨域纪律——只回放当前或同工作区会话(2026-09-19 裁决)', async () => {
  const sessionQuery = {
    readSession: async (id) => ({
      header: { id, cwd: id === 's-far' ? '/other/place' : '/repo/a' },
      events: [
        { type: 'turn/start', seq: 1, time: Date.now(), data: { turn: 1 } },
        { type: 'user/message', seq: 2, time: Date.now(), data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '远端会话内容' }], source: { kind: 'user' } } },
      ],
    }),
  }
  const env = await build({ services: { sessionQuery }, workspace: { resolve: async (cwd) => ({ id: cwd, label: cwd }) } })
  const recall = env.toolsMap.get('memory_recall')
  const execFor = (cwd) => ({ agent: { session: { id: 's-here', header: { cwd } } } })
  // 同工作区回放:放行
  const near = await recall.execute({ mode: 'trajectory', session: 's-near' }, execFor('/repo/a'))
  assert.ok(near.text.includes('远端会话内容'), `同工作区回放放行: ${near.text}`)
  // 不同工作区:拒
  const far = await recall.execute({ mode: 'trajectory', session: 's-far' }, execFor('/repo/a'))
  assert.ok(!far.text.includes('远端会话内容') && far.text.includes('不在当前工作区'), `跨工作区回放拒绝: ${far.text}`)
  // 无法确认同工作区(无 cwd):保守拒绝
  const unknown = await recall.execute({ mode: 'trajectory', session: 's-near' }, { agent: { session: { id: 's-here' } } })
  assert.ok(unknown.text.includes('无法确认'), `无法确认时拒绝: ${unknown.text}`)
})

test('工具:R13a recall 截断标注 + limit(1–20,默认 10)', async () => {
  const memories = []
  for (let i = 1; i <= 15; i += 1) {
    memories.push(memory({ id: `m_limit_${String(i).padStart(2, '0')}`, content: `相同主题的记忆内容 ${i} 号,都在讲同一个关键词。` }))
  }
  const env = await build({ memories })
  const dflt = await env.call('memory_recall', { query: '相同主题的记忆内容' })
  assert.equal((dflt.text.match(/^\[m_limit_/gm) ?? []).length, 10, '默认显示前 10 条')
  assert.match(dflt.text, /共显示前 10 条/, '截断要有标注')
  assert.match(dflt.text, /还有更多/, '提示收窄条件')

  const three = await env.call('memory_recall', { query: '相同主题的记忆内容', limit: 3 })
  assert.equal((three.text.match(/^\[m_limit_/gm) ?? []).length, 3, 'limit=3 生效')
  assert.match(three.text, /共显示前 3 条/)

  const all = await env.call('memory_recall', { query: '相同主题的记忆内容', limit: 20 })
  assert.equal((all.text.match(/^\[m_limit_/gm) ?? []).length, 15, 'limit=20 全量显示')
  assert.ok(!all.text.includes('还有更多'), '全量显示时不提示截断')

  const low = await env.call('memory_recall', { query: '相同主题的记忆内容', limit: 0 })
  assert.equal((low.text.match(/^\[m_limit_/gm) ?? []).length, 1, 'limit 下界夹到 1')
})

test('工具:R13a forget 关联记忆回显上限(10 条 + 总数)', async () => {
  const memories = [memory({ id: 'm_ft_main', content: '唯一目标 pnpm 项目记录', entity: '项目X' })]
  for (let i = 1; i <= 15; i += 1) {
    memories.push(memory({ id: `m_ft_rel_${i}`, content: `无关对象 Z 的记录 ${i}`, entity: '项目X' }))
  }
  const env = await build({ memories })
  const out = await env.call('memory_forget', { query: '唯一目标 pnpm 项目记录' })
  assert.match(out.text, /同 entity 相关记忆\(共 15 条,显示前 10 条/, out.text)
  assert.equal((out.text.match(/^\[m_ft_rel_/gm) ?? []).length, 10, '相关条目最多列 10 条')
  assert.match(out.text, /另有 5 条未列出/, '未列出的给总数')
})

test('工具:D6 向量不可用时默认 recall / forget(query) 退化为字面检索并明确标注(不再只报配置缺失)', async () => {
  // D6(复审修订):search.search 返回 null(未配 / 缺凭据 / 查询向量失败)时,
  // 手动 recall 与 forget(query) 退化为字面子串检索,并明确标注"字面结果,不是语义结果"、
  // 同时仍给出配置入口;不能把子串命中冒充语义命中,也不能退回旧文案"暂时不可用"。
  const env = await build({ memories: [memory({ id: 'm_embed_hint', content: '需要配端点的记忆' })], embedder: noEmbedder })
  const recall = await env.call('memory_recall', { query: '需要配端点的记忆' })
  assert.match(recall.text, /字面检索结果/, recall.text)
  assert.match(recall.text, /不是语义结果/, '必须明确标注这不是语义结果')
  assert.match(recall.text, /需要配端点的记忆/, '字面命中必须返回')
  assert.match(recall.text, /embedding/, recall.text)
  assert.match(recall.text, /semanticSearch/, '给出配置入口(semanticSearch)')
  assert.equal(recall.text.includes('暂时不可用'), false, '旧文案必须消失')

  const forget = await env.call('memory_forget', { query: '需要配端点的记忆' })
  assert.match(forget.text, /字面检索结果/, forget.text)
  assert.match(forget.text, /不是语义结果/, 'forget 的退化候选同样要标注')
  assert.match(forget.text, /需要配端点的记忆/, '字面候选必须回显')
  assert.match(forget.text, /embedding/, forget.text)
  assert.match(forget.text, /semanticSearch/, 'forget 也指向同一配置入口')
  assert.equal(forget.text.includes('暂时不可用'), false, '旧文案必须消失')
})

// ---------------------------------------------------------------------------
// remember × 双后端路由:隐私分路只发生在路由层(C8 回归)
// ---------------------------------------------------------------------------

test('remember × 双后端:隐私工作区的正文只进内置,外部后端零调用(不在此处再判 skip)', async () => {
  // C8 的教训:remember 曾把 `skip: ws.isPrivate` 传给 embedAfterWrite,而后者早已没有这个参数
  // (隐私判定搬到了路由的 targets())。多传的键被静默忽略,于是读代码的人以为工具层还兼做过滤。
  // 这条用例固定真正的契约:**隐私只由路由按 record.workspaceId 决定**——写入记录带对工作区,
  // 正文就只到内置后端,外部一次都不碰。
  const calls = { local: [], external: [] }
  const backend = (model, sink) => ({
    model,
    available: async () => true,
    dimension: () => 2,
    lastFailure: () => '',
    embedQuery: async () => [1, 0],
    embedChunks: async (text) => {
      sink.push(text)
      return [{ text, embedding: [0.5, 0.5] }]
    },
    noteDegraded: () => {},
  })
  const router = createEmbedRouter({
    local: backend('local-model', calls.local),
    external: backend('external-model', calls.external),
    privateWorkspaces: ['/repo/priv'],
  })
  const env = await build({
    embedder: router,
    config: testConfig({ privateWorkspaces: ['/repo/priv'] }),
    workspace: { resolve: async () => ({ id: '/repo/priv', label: 'priv', isPrivate: true }) },
  })

  const content = '隐私工作区里的偏好:只用本地笔记'
  await env.call('memory_remember', { content, confirm: true })
  const [id, record] = [...env.store.memories.entries()][0]
  // 路由按这条字段分路:它错了,隐私正文就会出站。
  assert.equal(record.workspaceId, '/repo/priv', '写入记录必须带真实工作区,路由才能按它分路')

  // 向量是 fire-and-forget 回填的:等结果,不等固定时长。
  assert.equal(
    await waitFor(() => env.store.memories.get(id)?.vectors !== undefined),
    true,
    '写入后应补上向量',
  )
  const stored = env.store.memories.get(id)
  assert.deepEqual(Object.keys(stored.vectors), ['local-model'], '隐私记录只该有内置那一套向量')
  assert.deepEqual(calls.local, [content], '内置后端必须收到正文')
  assert.deepEqual(calls.external, [], '隐私工作区的正文绝不能发往外部后端')
})


// ── 时间显示:本地时区,不是 UTC 切片(2026-11-27)───────────────────────────
//
// nowIso() 产的是 UTC 串;工具回话里按 slice(0, 10) 取日期,在 UTC+8 下会把本地
// 11-27 00:30 显示成 11-26。这里把进程时区钉成 UTC+8,断言"用的是本地字段"。

/** UTC 11-26 16:30 = 本地(UTC+8)11-27 00:30:跨日,UTC 切片必错。 */
const CROSS_DAY_TS = '2026-11-26T16:30:00.000Z'

/** 在固定时区下跑用例,结束后还原(不影响同进程的其它测试)。 */
async function withTz(tz, fn) {
  const previous = process.env.TZ
  process.env.TZ = tz
  try {
    return await fn()
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

const pad2 = (n) => String(n).padStart(2, '0')

/** 用 `new Date(iso)` 的本地字段拼期望日期,不复用被测函数。 */
function localDayOf(iso) {
  const at = new Date(iso)
  return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`
}

test('时间显示:memory_recall 列表用本地日期,不是 UTC 切片', () => withTz('Asia/Shanghai', async () => {
  assert.equal(new Date(CROSS_DAY_TS).getTimezoneOffset(), -480, '本用例要求进程按 UTC+8 解析时间')
  const localDay = localDayOf(CROSS_DAY_TS)
  assert.notEqual(localDay, CROSS_DAY_TS.slice(0, 10), '夹具必须跨日,否则断言"不等于 UTC 切片"无意义')

  const env = await build({
    memories: [memory({ id: 'm_local_day', content: 'LOCALDAY 跨日显示检查', eventTime: CROSS_DAY_TS })],
  })
  const out = await env.call('memory_recall', { query: 'LOCALDAY' })
  assert.ok(out.text.includes(` · ${localDay})`), `应显示本地日期 ${localDay}:${out.text}`)
  assert.equal(
    out.text.includes(` · ${CROSS_DAY_TS.slice(0, 10)})`),
    false,
    `不得把 UTC 日期当本地日期:${out.text}`,
  )
}))

test('时间显示:soul_propose 回执日期用本地时间,不是 UTC 切片', () => withTz('Asia/Shanghai', async () => {
  assert.equal(new Date(CROSS_DAY_TS).getTimezoneOffset(), -480, '本用例要求进程按 UTC+8 解析时间')
  const localDay = localDayOf(CROSS_DAY_TS)
  const utcDay = CROSS_DAY_TS.slice(0, 10)
  assert.notEqual(localDay, utcDay, '夹具必须跨日,否则断言"不等于 UTC 切片"无意义')

  // 预置一条"已忽略"的旧提议:createdAt 跨日,回执里的日期只能按本地显示。
  const store = { memories: memoryTable(), audit: memoryTable() }
  await store.memories.put('m_ignored_local', {
    id: 'm_ignored_local',
    content: '我说话总像在泼冷水。',
    kind: 'soul',
    source: 'assistant',
    entity: 'soul',
    stagedBy: 'model',
    soulDecision: 'ignored',
    importance: 6,
    confidence: 0.7,
    eventTime: CROSS_DAY_TS,
    workspaceId: '(unknown)',
    sessionId: 's-old',
    evidence: [],
    status: 'archived',
    createdAt: CROSS_DAY_TS,
  })
  const writes = []
  const tool = createSoulProposeTool({
    cfg: { soulSelfEditEnabled: true, soulEditDailyBudget: 5 },
    store,
    search: {},
    workspace: {},
    audit: { write: async (kind, detail, sessionId) => { writes.push({ kind, detail, sessionId }) } },
    soul: { checks: () => ({ ok: true }), current: () => '', dailyUsed: () => 0 },
    isDisabledHere: () => false,
    disabledText: '',
  })
  const blocked = await tool.execute(
    { content: '我说话更直一点。', reason: '这次会具体' },
    { agent: { session: { id: 's1' } } },
  )
  assert.match(blocked.text, /ackIgnoredId/, '有忽略史先给回执')
  assert.ok(blocked.text.includes(`- ${localDay} [m_ignored_local]`), `回执日期应为本地 ${localDay}:${blocked.text}`)
  assert.equal(blocked.text.includes(`- ${utcDay} [m_ignored_local]`), false, '不得把 UTC 日期当本地日期')
  assert.deepEqual(writes.map((w) => w.kind), ['soul-proposal-ack-required'], '被拦下仍留审计')
}))

// ── §16.3.1 / §16.10.2:remember 的新枚举与"律法不进检索语料" ──────────────────

test('memory_remember:kind 只认 event/pending、temporal 参数已删;rule 兜底成 event,不进语料的律法只来自旧数据', async () => {
  // 写入路补向量要经路由入口 `embedChunksFor`(helpers 的单路 embedder 只给检索侧用),
  // 这里补一个最薄的替代,让 pending 真的"有向量可检索"。
  const embedder = {
    ...lexicalEmbedder(),
    embedChunksFor: async (_workspaceId, text) => [{ model: 'lex-test', chunks: lexicalChunks(text) }],
  }
  // 启动重建时就把一条 rule 放进池子:锁的是 search.upsertMemory 的 `kind==='rule'` 排除
  // (旧数据里的律法仍可能存在于池中,重建时不能进语料)。
  const env = await build({
    embedder,
    memories: [
      memory({ id: 'm_rule_seed', kind: 'rule', content: 'RULE-SEED 启动重建不进语料' }),
      memory({ id: 'm_event_seed', content: 'EVENT-SEED 启动重建照常进语料' }),
    ],
  })
  assert.equal(env.search.has('m_rule_seed'), false, '重建时 rule 不进检索语料')
  assert.equal(env.search.has('m_event_seed'), true, '重建时 event 照常进语料(否则上面那条是空转)')
  const definition = env.toolsMap.get('memory_remember')
  // 破坏点:把 rule 加回 enum → 这一条红(§16.15:这个工具只认 event/pending)。
  assert.deepEqual(definition.parameters.properties.kind.enum, ['event', 'pending'])
  assert.equal(definition.parameters.properties.temporal, undefined, 'temporal 参数已随 B4 删除')
  assert.equal(definition.parameters.required.includes('content'), true)

  // rule 已不是合法 kind:传进来按 event 兜底落盘。行为律法只能由整理层提候选、
  // 用户在「律法」页签确认,不能从这个工具绕过状态机直接 active(§16.10.2)。
  const ruleText = 'RULE-NOT-SEARCHED 动手前先给方案'
  const written = await env.call('memory_remember', { content: ruleText, kind: 'rule', confirm: true })
  assert.match(written.text, /已记住/, written.text)
  const writtenRecord = [...env.store.memories.entries()].map(([, m]) => m).find((m) => m.content === ruleText)
  assert.equal(writtenRecord.kind, 'event', '非法 kind 兜底成 event')
  assert.equal(writtenRecord.status, 'active')

  // pending 照常进语料(未决要能被召回,只是注入时单独成段)。
  const pendingText = 'PENDING-IN-CORPUS 还没定版本口径'
  await env.call('memory_remember', { content: pendingText, kind: 'pending', confirm: true })
  const pendingRecall = await env.call('memory_recall', { query: pendingText })
  assert.ok(pendingRecall.text.includes('PENDING-IN-CORPUS'), `pending 应能被召回:${pendingRecall.text}`)
})
