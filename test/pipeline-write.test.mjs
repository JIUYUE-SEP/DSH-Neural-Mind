import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { apply } from '../lib/index.js'
import {
  createFakeCtx,
  fakeLlm,
  fakeSession,
  fakeToolsService,
  memoryTable,
  semanticSearchConfig,
  startLexicalEmbedEndpoint,
  turnEvents,
  waitFor,
} from './helpers.mjs'
import { bootPlugin, makeConfig } from './pipeline-helpers.mjs'

/** 向量路测试端点(2026-11-24:召回必须走向量路;手动 recall 也一样)。 */
const embedEndpoint = await startLexicalEmbedEndpoint()
after(() => embedEndpoint.close())

test('快速通道:合格 turn/end 进 outbox + 热缓冲;废轮不进(§3.0/§3.1)', async () => {
  const session = fakeSession('s1', { cwd: '/nonexistent-dir' })
  const { ctx, tables, emit, dispose } = bootPlugin({ config: { extractEnabled: false } })
  try {
    for (const e of turnEvents(1, 0, '项目依赖用什么管理?', '统一用 pnpm。')) emit('session/event', session, e)
    assert.ok(await waitFor(() => tables.hotbuffer?.size > 0), '热缓冲落盘')
    const entry = [...tables.hotbuffer.entries()][0][1]
    assert.ok(entry.content.includes('[用户]') && entry.content.includes('pnpm'))
    assert.equal(entry.digested, false)
    // extractEnabled=false:outbox 不登记
    assert.equal(tables.outbox?.size ?? 0, 0)

    // 废轮:aborted 不进热缓冲。**必须带真实内容**:空回合即使被收下也会因为
    // 渲染后为空串而写不进去,旧写法对"废轮过滤"完全没有区分力。
    const aborted = turnEvents(2, 10, '废轮里的用户问题', '废轮里的助手回答').map((event) => (
      event.type === 'turn/end'
        ? { ...event, data: { ...event.data, reason: { kind: 'aborted', reason: { kind: 'user' } } } }
        : event
    ))
    for (const e of aborted) emit('session/event', session, e)
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(tables.hotbuffer.size, 1, '废轮不写热缓冲')
  } finally {
    await dispose()
  }
})

test('慢速通道:攒批触发 → 一次 LLM 调用 → 落盘事件/未决/律法候选 + 消化标记(§3.2/§16)', async () => {
  const canned = JSON.stringify({
    events: [{
      topic: '选依赖管理器',
      content: '项目统一使用 pnpm 管理依赖',
      importance: 7,
      confidence: 0.9,
      eventTime: '2026-09-15T10:00:00+08:00',
      points: [{ text: '不要用 npm', filePaths: ['package.json'] }],
      pendings: ['还没定要不要锁 pnpm 的版本'],
      ruleHints: ['改依赖前先问一句'],
    }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const llm = fakeLlm(canned)
  const session = fakeSession('s2', { cwd: '/nonexistent-dir' })
  const { ctx, tables, emit, dispose } = bootPlugin({
    services: { llm, timer: {} },
    config: { extractBatchTurns: 1 },
  })
  try {
    for (const e of turnEvents(1, 0, '依赖管理用什么?', '用 pnpm,别用 npm。')) emit('session/event', session, e)
    assert.ok(await waitFor(() => (tables.memories?.size ?? 0) >= 2), '事件 + 未决各落一条')
    const rows = [...tables.memories.entries()].map(([, m]) => m)
    const event = rows.find((m) => m.kind === 'event')
    assert.ok(event !== undefined, '事件落 L2')
    assert.equal(event.content, '项目统一使用 pnpm 管理依赖')
    assert.equal(event.topic, '选依赖管理器', '事件带归堆键')
    assert.deepEqual(event.points, [{ text: '不要用 npm', filePaths: ['package.json'] }], 'points 随事件展示')
    assert.deepEqual(event.filePaths, ['package.json'], '记录的 filePaths = points 路径的并集')
    assert.deepEqual(event.sourceRange, { startSeq: 0, endSeq: 3 }, '事件带原文锚')
    assert.equal(rows.find((m) => m.kind === 'pending')?.topic, '选依赖管理器', '未决继承事件 topic(才能判"定了没")')
    const rule = rows.find((m) => m.kind === 'rule')
    assert.equal(rule, undefined, '写路径不直接建律法记录(§16.10.2:整理层统计 ≥2 次才建候选)')
    assert.deepEqual(event.ruleHints, ['改依赖前先问一句'], 'ruleHints 挂在事件上,供整理层计数')
    // 只有入输入的回合标已消化;outbox 完成即删
    assert.ok(await waitFor(() => [...tables.hotbuffer.entries()].every(([, e]) => e.digested)), '热缓冲已消化')
    assert.equal(tables.outbox.size, 0, 'outbox 已清空')
    assert.equal(llm.calls.length, 1, '一次调用产出多产物')
    assert.equal(llm.calls[0].provider, 'test-provider', '路由走 requestHeader().config')
  } finally {
    await dispose()
  }
})

test('工作区范围:停用工作区不写记忆、不注入、不提炼,但记录进工作区选择器(v1.14)', async () => {
  const iso = new Date().toISOString()
  const toolMap = new Map()
  const fake = bootPlugin({
    services: { tools: fakeToolsService(toolMap) },
    // 池子里有一条**命中查询**的记忆:否则"停用工作区不注入"会被空语料掩盖
    seed: [['m_off', {
      id: 'm_off', content: '项目统一用 pnpm 管理依赖', kind: 'event', source: 'user',
      importance: 5, confidence: 0.9, eventTime: iso,
      workspaceId: '/nonexistent-dir', sessionId: 's-off', evidence: [], status: 'active', createdAt: iso,
    }]],
    config: { extractEnabled: false, disabledWorkspaces: ['/nonexistent-dir'] },
  })
  try {
    assert.ok(await waitFor(() => toolMap.has('memory_recall')), 'boot 完成(检索语料已重建)')
    const session = fakeSession('s-off', { cwd: '/nonexistent-dir' })
    for (const e of turnEvents(1, 0, '项目统一用 pnpm 管理依赖', '好的,记下了')) fake.emit('session/event', session, e)
    await new Promise((r) => setTimeout(r, 120))
    assert.equal(fake.tables.hotbuffer?.size ?? 0, 0, '停用工作区不写 L0')
    assert.equal(fake.tables.outbox?.size ?? 0, 0, '停用工作区不登记 outbox(也就不会提炼)')
    // 停用也要记录进选择器,否则 UI 里它消失后没法再启用
    assert.ok(await waitFor(() => {
      const seen = fake.globals.neural_mind?.get?.()?.seenWorkspaces
      return Array.isArray(seen) && seen.some((w) => w.id === '/nonexistent-dir')
    }), '停用工作区仍记录进 seenWorkspaces')
    const agent = { session }
    const decision = await fake.runPreStep({
      agent,
      messages: [{ id: 'u', role: 'user', content: [{ type: 'text', text: 'pnpm 依赖管理怎么配?' }], source: { kind: 'user' } }],
      turn: 1, step: 1,
    })
    assert.equal(decision.messages.length, 1, '停用工作区不注入(池子里有命中的记忆)')
    for (const name of ['memory_recall', 'memory_remember', 'memory_forget']) {
      const tool = toolMap.get(name)
      const result = await tool.execute(name === 'memory_forget' ? { id: 'm_x' } : { content: '记一条', query: 'pnpm' }, { agent })
      assert.match(result.text, /停用/, `${name} 应明确拒绝: ${result.text}`)
    }
  } finally {
    await fake.dispose()
  }
})

test('召回总开关:关闭后仍写记忆,但对话不自动注入;手动 recall 照常(v1.14)', async () => {
  const toolMap = new Map()
  const fake = bootPlugin({
    services: { tools: fakeToolsService(toolMap) },
    config: { extractEnabled: false, autoRecall: false },
  })
  try {
    const session = fakeSession('s-quiet', { cwd: '/nonexistent-dir' })
    for (const e of turnEvents(1, 0, '项目统一用 pnpm 管理依赖', '好的,记下了')) fake.emit('session/event', session, e)
    assert.ok(await waitFor(() => (fake.tables.hotbuffer?.size ?? 0) > 0), '仍正常写 L0')
    const agent = { session }
    const remembered = await toolMap.get('memory_remember').execute({ content: '项目统一用 pnpm 管理依赖', confirm: true }, { agent })
    assert.ok(remembered.text.includes('已记住'), remembered.text)
    const decision = await fake.runPreStep({
      agent,
      messages: [{ id: 'u', role: 'user', content: [{ type: 'text', text: '依赖管理用什么来着?' }], source: { kind: 'user' } }],
      turn: 1, step: 1,
    })
    assert.equal(decision.messages.length, 1, '召回总开关关闭 → 不自动注入')
    // D6:默认 recall 在向量路不可用时退化为字面子串检索,必须明确标注"字面结果,不是语义结果"
    // 并真的命中正文;下一条用例锁"配了向量端点就能走语义检索"。
    const recalled = await toolMap.get('memory_recall').execute({ query: 'pnpm' }, { agent })
    assert.match(String(recalled.text), /字面检索结果/, String(recalled.text))
    assert.match(String(recalled.text), /不是语义结果/, '必须明示这是字面结果,不冒充语义结果')
    assert.match(String(recalled.text), /embedding/, String(recalled.text))
    assert.match(String(recalled.text), /semanticSearch/, '指出配置入口')
    assert.equal(String(recalled.text).includes('项目统一用 pnpm 管理依赖'), true, '字面退化要真的命中正文')
  } finally {
    await fake.dispose()
  }
})

test('召回总开关:配好向量端点后,手动 recall 照常找回记忆(总开关只停自动注入,§4.2)', async () => {
  const toolMap = new Map()
  const now = new Date().toISOString()
  const fake = bootPlugin({
    services: { tools: fakeToolsService(toolMap) },
    config: {
      extractEnabled: false,
      autoRecall: false,
      semanticSearch: semanticSearchConfig(embedEndpoint, { apiKeyOptional: true }),
    },
    seed: [['m_quiet', {
      id: 'm_quiet', content: '项目统一用 pnpm 管理依赖', kind: 'event', source: 'user',
      importance: 6, confidence: 0.9, eventTime: now,
      workspaceId: '/nonexistent-dir', sessionId: 's-quiet', evidence: [], status: 'active', createdAt: now,
    }]],
  })
  try {
    const agent = { session: fakeSession('s-quiet-recall', { cwd: '/nonexistent-dir' }) }
    assert.ok(await waitFor(() => toolMap.has('memory_recall')), '工具已注册')
    const recalled = await toolMap.get('memory_recall').execute({ query: 'pnpm' }, { agent })
    assert.ok(String(recalled.text).includes('pnpm 管理依赖'), `向量路可用时手动 recall 照常: ${recalled.text}`)
    assert.ok(String(recalled.text).includes('m_quiet'), 'recall 返回记忆 id')
    // 同一条路径下自动注入仍被总开关停掉(与上一条用例同口径,防止开关被绕开)
    const decision = await fake.runPreStep({
      agent,
      messages: [{ id: 'u', role: 'user', content: [{ type: 'text', text: 'pnpm 依赖怎么配' }], source: { kind: 'user' } }],
      turn: 1, step: 1,
    })
    assert.equal(decision.messages.length, 1, 'autoRecall=false 仍不自动注入')
  } finally {
    await fake.dispose()
  }
})

test('D1:重复 remember 返回同 ID,不重复落盘;重复出现记一次系统印证(R14)', async () => {
  const fake = createFakeCtx({})
  fake.ctx.get = (name) => {
    if (name === 'tools') return fakeToolsService(fake.tools)
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'timer') return {}
    return undefined
  }
  apply(fake.ctx, makeConfig({ extractEnabled: false }))
  try {
    assert.ok(await waitFor(() => fake.tools.has('memory_remember')), 'boot')
    const agent = { session: fakeSession('s-d1', { cwd: '/nonexistent-dir' }) }
    const remember = fake.tools.get('memory_remember')
    const first = await remember.execute({ content: 'D1-重复内容 42', confirm: true }, { agent })
    const second = await remember.execute({ content: '  D1-重复内容   42 ', confirm: true }, { agent })
    const id1 = first.text.match(/m_[0-9a-f-]{36}/)?.[0]
    const id2 = second.text.match(/m_[0-9a-f-]{36}/)?.[0]
    assert.ok(id1 !== undefined)
    assert.equal(id2, id1, '重复 remember 必须返回同一 id')
    assert.equal(fake.tables.memories.size, 1, '只落一条')
    const record = fake.tables.memories.get(id1)
    assert.equal(record.evidence.length, 2, '创建时的系统印证 1 条 + 重复出现的系统印证 1 条(R14)')
    assert.equal(record.evidence[0].weight, 0.5, 'R13b:confirm 是模型可填参数 → 系统权重,不是用户证据')
    assert.equal(record.evidence[1].weight, 0.5, '重复出现记系统权重(工具可被模型反复调用,防刷分)')
    assert.equal(record.evidence[1].kind, 'reinforce')
    assert.equal(record.source, 'assistant', 'R13b:没带用户原话引用 → 来源记助手,不冒充用户')
    assert.match(second.text, /已印证/, second.text)
  } finally {
    await fake.dispose()
  }
})

test('D1:同内容不同 entity 不合并;staged→confirm 转正而非新建', async () => {
  const fake = createFakeCtx({})
  fake.ctx.get = (name) => {
    if (name === 'tools') return fakeToolsService(fake.tools)
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'timer') return {}
    return undefined
  }
  apply(fake.ctx, makeConfig({ extractEnabled: false }))
  try {
    assert.ok(await waitFor(() => fake.tools.has('memory_remember')), 'boot')
    const agent = { session: fakeSession('s-d1b', { cwd: '/nonexistent-dir' }) }
    const remember = fake.tools.get('memory_remember')
    const a = await remember.execute({ content: 'D1-预算 50 万', entity: 'proj-a', confirm: true }, { agent })
    const b = await remember.execute({ content: 'D1-预算 50 万', entity: 'proj-b', confirm: true }, { agent })
    const idA = a.text.match(/m_[0-9a-f-]{36}/)?.[0]
    const idB = b.text.match(/m_[0-9a-f-]{36}/)?.[0]
    assert.notEqual(idA, idB, '不同主体不合并')
    assert.equal(fake.tables.memories.size, 2)

    const staged = await remember.execute({ content: 'D1-暂存转正', confirm: false }, { agent })
    const stagedId = staged.text.match(/m_[0-9a-f-]{36}/)?.[0]
    const confirmed = await remember.execute({ content: 'D1-暂存转正', confirm: true }, { agent })
    const confirmedId = confirmed.text.match(/m_[0-9a-f-]{36}/)?.[0]
    assert.equal(confirmedId, stagedId, 'confirm 复用既有暂存记录')
    assert.equal(fake.tables.memories.get(stagedId).status, 'active')
    assert.equal(fake.tables.memories.get(stagedId).evidence.length, 1, '转正补一条系统权重印证(R13b:confirm 不是用户证据),不新建')
  } finally {
    await fake.dispose()
  }
})

test('D1:并发 remember 只落一条', async () => {
  const fake = createFakeCtx({})
  fake.ctx.get = (name) => {
    if (name === 'tools') return fakeToolsService(fake.tools)
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'timer') return {}
    return undefined
  }
  apply(fake.ctx, makeConfig({ extractEnabled: false }))
  try {
    assert.ok(await waitFor(() => fake.tools.has('memory_remember')), 'boot')
    // 落盘加 15ms 延迟:假表默认的 put 在第一个 await 前就同步写进 Map,
    // "写队列串行"根本没机会被检验(第二个请求进来时第一条早已落盘)。
    const memories = fake.tables.memories
    const realPut = memories.put
    memories.put = async (key, value) => {
      await new Promise((resolve) => setTimeout(resolve, 15))
      return realPut(key, value)
    }
    const agent = { session: fakeSession('s-d1c', { cwd: '/nonexistent-dir' }) }
    const remember = fake.tools.get('memory_remember')
    const [a, b] = await Promise.all([
      remember.execute({ content: 'D1-并发去重 42', confirm: true }, { agent }),
      remember.execute({ content: 'D1-并发去重 42', confirm: true }, { agent }),
    ])
    assert.equal(fake.tables.memories.size, 1, '并发不双写')
    assert.equal(a.text.match(/m_[0-9a-f-]{36}/)?.[0], b.text.match(/m_[0-9a-f-]{36}/)?.[0])
  } finally {
    await fake.dispose()
  }
})
test('D1:extract 与既有 remember 同事实时不再落一条', async () => {
  const target = {
    id: 'm_extract_dup', content: 'EXTRACT-DUPLICATE-FACT 42', kind: 'event', source: 'user',
    importance: 6, confidence: 0.9, eventTime: '2026-09-10T10:00:00+08:00',
    topic: '核对重复事实',
    workspaceId: '/nonexistent-dir', sessionId: 's-extract', evidence: [], status: 'active', createdAt: '2026-09-10T10:00:00+08:00',
  }
  const canned = JSON.stringify({
    events: [{
      topic: '核对重复事实',
      content: 'EXTRACT-DUPLICATE-FACT 42',
      importance: 6,
      confidence: 0.9,
      eventTime: '2026-09-15T11:00:00+08:00',
    }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const fake = bootPlugin({
    services: { llm: fakeLlm(canned), timer: {} },
    config: { extractBatchTurns: 1 },
    seed: [['m_extract_dup', target]],
  })
  try {
    const session = fakeSession('s-extract', { cwd: '/nonexistent-dir' })
    for (const e of turnEvents(1, 0, 'EXTRACT-DUPLICATE-FACT 42', '好。')) fake.emit('session/event', session, e)
    assert.ok(await waitFor(() => fake.tables.audit !== undefined && [...fake.tables.audit.entries()].some(([, a]) => a.kind === 'extract-dedupe'), { timeoutMs: 5000 }), '提炼命中去重')
    assert.equal([...fake.tables.memories.entries()].length, 1, '不新增重复记忆')
    assert.ok(fake.tables.memories.get('m_extract_dup') !== undefined)
    // 去重命中 = 一次印证(§16.7 保留 reinforce):记录被真的更新过,而不是"看起来没变"。
    assert.deepEqual(
      fake.tables.memories.get('m_extract_dup').evidence.map((ev) => ev.kind),
      ['reinforce'],
      '命中去重时补一条系统权重印证',
    )
  } finally {
    await fake.dispose()
  }
})

test('D1:hidden 碰撞不复活旧记录也不泄露其存在;archived 不自动恢复', async () => {
  const fake = createFakeCtx({})
  fake.ctx.get = (name) => {
    if (name === 'tools') return fakeToolsService(fake.tools)
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'timer') return {}
    return undefined
  }
  const now = new Date().toISOString()
  fake.tables.memories = memoryTable()
  const base = {
    kind: 'event', source: 'user', importance: 6, confidence: 0.9,
    eventTime: now, workspaceId: '/nonexistent-dir', sessionId: 's-d1h', evidence: [], createdAt: now,
  }
  await fake.tables.memories.put('m_hidden_collision', { ...base, id: 'm_hidden_collision', content: 'D1-HIDDEN-COLLISION', status: 'archived', hidden: true })
  await fake.tables.memories.put('m_archived_collision', { ...base, id: 'm_archived_collision', content: 'D1-ARCHIVED-COLLISION', status: 'archived' })
  apply(fake.ctx, makeConfig({ extractEnabled: false }))
  try {
    assert.ok(await waitFor(() => fake.tools.has('memory_remember')), 'boot')
    const agent = { session: fakeSession('s-d1h', { cwd: '/nonexistent-dir' }) }
    const remember = fake.tools.get('memory_remember')
    const hidden = await remember.execute({ content: 'D1-HIDDEN-COLLISION', confirm: true }, { agent })
    // hidden 记录全域不可见:不泄露它的存在/id,也不复活它;按一条新的可见记录写入。
    assert.equal(hidden.text.includes('m_hidden_collision'), false, '不得在回话里泄露 hidden 记录的存在/id')
    const fresh = [...fake.tables.memories.entries()].map(([, m]) => m)
      .find((m) => m.id !== 'm_hidden_collision' && m.content === 'D1-HIDDEN-COLLISION')
    assert.ok(fresh !== undefined, 'hidden 记录不得把一次 remember 挡掉:应写入新的可见记录')
    assert.notEqual(fresh.hidden, true, '新记录是可见的')
    assert.equal(fresh.status, 'active')
    const archived = await remember.execute({ content: 'D1-ARCHIVED-COLLISION', confirm: true }, { agent })
    assert.match(archived.text, /归档/, 'archived 碰撞要明确不自动恢复')
    assert.equal(fake.tables.memories.size, 3, 'hidden 碰撞新建一条;archived 碰撞不新建')
    assert.equal(fake.tables.memories.get('m_hidden_collision').hidden, true, 'hidden 不被复活')
    assert.equal(fake.tables.memories.get('m_archived_collision').status, 'archived', 'archived 不被转正')
  } finally {
    await fake.dispose()
  }
})

test('R14(0.6.6):同一内容连续出现 3 次 → 记系统印证、不新建记录(§16.7 保留 reinforce)', async () => {
  // docs/legacy/REVIEW.md R14:去重命中原先只写一条"重复跳过",证据仍是 0——反复出现的事件照样随时间
  // 降权、退出候选。现在重复出现 = 一次系统权重(0.5)印证。
  const canned = JSON.stringify({
    events: [{
      topic: '重复出现的话',
      content: 'R14-REPEAT-FACT 42',
      importance: 6,
      confidence: 0.9,
      eventTime: '2026-09-15T10:00:00+08:00',
    }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const llm = fakeLlm(canned)
  const session = fakeSession('s-r14', { cwd: '/nonexistent-dir' })
  const { ctx, tables, emit, dispose } = bootPlugin({
    services: { llm, timer: {} },
    config: { extractBatchTurns: 1 },
  })
  try {
    const evidenceLen = () => {
      const rows = [...tables.memories?.entries() ?? []]
      return rows.length === 1 ? (rows[0][1].evidence ?? []).length : -1
    }
    for (const turn of [1, 2, 3]) {
      for (const e of turnEvents(turn, (turn - 1) * 10, '记住 R14-REPEAT-FACT 42', '好。')) emit('session/event', session, e)
      assert.ok(await waitFor(() => evidenceLen() === turn - 1), `第 ${turn} 次出现后应有 ${turn - 1} 条印证,实际 ${evidenceLen()}`)
    }
    const record = [...tables.memories.entries()][0][1]
    assert.equal(tables.memories.size, 1, '去重不产生新记录')
    assert.equal(record.evidence.length, 2, '第 2、3 次出现各记一次')
    assert.ok(
      record.evidence.every((ev) => ev.kind === 'reinforce' && ev.weight === 0.5),
      `重复出现记系统权重:${JSON.stringify(record.evidence)}`,
    )
    assert.equal(llm.calls.length, 3, '每批一次模型调用,重复不额外调用')
    const dedupes = [...tables.audit.entries()].filter(([, a]) => a.kind === 'extract-dedupe')
    assert.equal(dedupes.length, 2, '两次重复各留一条去重记录')
    assert.ok(dedupes.every(([, a]) => String(a.detail).includes(';reinforce')), JSON.stringify(dedupes.map(([, a]) => a.detail)))
  } finally {
    await dispose()
  }
})

test('R14(0.6.6):用户没质疑过 → 重复出现清 negativeSince(§16 起没有 state 续期)', async () => {
  const now = new Date()
  const nowIso = now.toISOString()
  const seed = {
    id: 'm_r14_clear', content: 'R14-CLEAR-NEG 42', kind: 'event', source: 'user',
    importance: 6, confidence: 0.9,
    eventTime: nowIso, workspaceId: '/nonexistent-dir', sessionId: 's-r14b',
    // 5 次系统 challenge(各 0.5)≈ E −2.5 ≤ −2:启动清扫不会提前清 negativeSince。
    // 不用 6 次:E 正好落在 −2 边界,是否 > −2 取决于毫秒级衰减,会让测试偶发红。
    // 两次重复各补 0.5 → E 升回 > −2,通用对账这时才清(证明是 R14 的印证带来的)。
    evidence: Array.from({ length: 5 }, () => ({ ts: nowIso, weight: 0.5, kind: 'challenge' })),
    status: 'active', createdAt: nowIso,
    negativeSince: new Date(now.getTime() - 86_400_000).toISOString(), // 1 天前:未到 14 天归档线
  }
  const canned = JSON.stringify({
    events: [{
      topic: '清掉负分',
      content: 'R14-CLEAR-NEG 42',
      importance: 6,
      confidence: 0.9,
      eventTime: nowIso,
    }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const session = fakeSession('s-r14b', { cwd: '/nonexistent-dir' })
  const { tables, emit, dispose } = bootPlugin({
    services: { llm: fakeLlm(canned), timer: {} },
    config: { extractBatchTurns: 1 },
    seed: [['m_r14_clear', seed]],
  })
  try {
    for (const turn of [1, 2]) {
      for (const e of turnEvents(turn, (turn - 1) * 10, 'R14-CLEAR-NEG 42', '好。')) emit('session/event', session, e)
      assert.ok(await waitFor(() => (tables.memories.get('m_r14_clear')?.evidence ?? []).length === 5 + turn), `第 ${turn} 次重复补一条印证`)
    }
    const record = tables.memories.get('m_r14_clear')
    assert.equal(tables.memories.size, 1)
    assert.equal(record.negativeSince, undefined, '没有用户质疑 → E 升回 > −2 即清')
    assert.equal(record.expiresAt, undefined, '§16 起 schema 里没有 expiresAt:不再有 state 续期')
    assert.equal(record.temporal, undefined, 'temporal 已被 schema strip')
    assert.equal(record.evidence[5].kind, 'reinforce')
    assert.equal(record.evidence[5].weight, 0.5)
  } finally {
    await dispose()
  }
})

test('R14(0.6.6):用户质疑过 → 重复出现不替用户翻案(negativeSince 保留)', async () => {
  const now = new Date()
  const nowIso = now.toISOString()
  const seed = {
    id: 'm_r14_keep', content: 'R14-KEEP-NEG 42', kind: 'event', source: 'user',
    importance: 6, confidence: 0.9,
    eventTime: nowIso, workspaceId: '/nonexistent-dir', sessionId: 's-r14c',
    // 3 次用户权重(1)的质疑 ≈ E −3。三次重复共补 1.5 → E ≈ −1.5 > −2,通用对账本会清零
    // ——但用户质疑过,R14 必须先拦住(系统重复不能替用户翻案)。
    evidence: Array.from({ length: 3 }, () => ({ ts: nowIso, weight: 1, kind: 'challenge' })),
    status: 'active', createdAt: nowIso,
    negativeSince: new Date(now.getTime() - 86_400_000).toISOString(), // 1 天前:未到 14 天归档线
  }
  const canned = JSON.stringify({
    events: [{
      topic: '保留负分',
      content: 'R14-KEEP-NEG 42',
      importance: 6,
      confidence: 0.9,
      eventTime: nowIso,
    }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const session = fakeSession('s-r14c', { cwd: '/nonexistent-dir' })
  const { tables, emit, dispose } = bootPlugin({
    services: { llm: fakeLlm(canned), timer: {} },
    config: { extractBatchTurns: 1 },
    seed: [['m_r14_keep', seed]],
  })
  try {
    for (const turn of [1, 2, 3]) {
      for (const e of turnEvents(turn, (turn - 1) * 10, 'R14-KEEP-NEG 42', '好。')) emit('session/event', session, e)
      assert.ok(await waitFor(() => (tables.memories.get('m_r14_keep')?.evidence ?? []).length === 3 + turn), `第 ${turn} 次重复补一条印证`)
    }
    const record = tables.memories.get('m_r14_keep')
    assert.equal(record.evidence.length, 6)
    assert.equal(record.negativeSince, seed.negativeSince, '用户质疑过 → 系统重复不能清 negativeSince')
  } finally {
    await dispose()
  }
})

test('R14(0.6.6):同一批里重复内容只记一次印证', async () => {
  const now = new Date().toISOString()
  const seed = {
    id: 'm_r14_batch', content: 'R14-BATCH-DUP 42', kind: 'event', source: 'user',
    importance: 6, confidence: 0.9,
    eventTime: now, workspaceId: '/nonexistent-dir', sessionId: 's-r14d',
    evidence: [], status: 'active', createdAt: now,
  }
  // LLM 在同一批里把同一条事件写了两遍:这是"一次观察",不能算成两次出现。
  const oneEvent = {
    topic: '同批重复',
    content: 'R14-BATCH-DUP 42',
    importance: 6,
    confidence: 0.9,
    eventTime: now,
  }
  const canned = JSON.stringify({
    events: [oneEvent, { ...oneEvent }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const session = fakeSession('s-r14d', { cwd: '/nonexistent-dir' })
  const { tables, emit, dispose } = bootPlugin({
    services: { llm: fakeLlm(canned), timer: {} },
    config: { extractBatchTurns: 1 },
    seed: [['m_r14_batch', seed]],
  })
  try {
    for (const e of turnEvents(1, 0, 'R14-BATCH-DUP 42', '好。')) emit('session/event', session, e)
    assert.ok(await waitFor(() => (tables.memories.get('m_r14_batch')?.evidence ?? []).length >= 1), '补一条印证')
    // 等批次收尾(第二次去重不再补第二笔)
    assert.ok(await waitFor(() => tables.outbox.size === 0), '批次收尾')
    const record = tables.memories.get('m_r14_batch')
    assert.equal(tables.memories.size, 1, '不新建记录')
    assert.equal(record.evidence.length, 1, `同批重复只算一次,实际 ${record.evidence.length}`)
    const dedupes = [...tables.audit.entries()].filter(([, a]) => a.kind === 'extract-dedupe')
    const withReinforce = dedupes.filter(([, a]) => String(a.detail).includes(';reinforce'))
    assert.equal(withReinforce.length, 1, '同批只记一次印证')
  } finally {
    await dispose()
  }
})

test('R16b(0.6.6):重新打开提炼 → 关掉期间写下的未消化 L0 补做提炼(不丢那段对话)', async () => {
  // 用户 2026-11-09 裁决"选 C":关掉提炼期间写下的回合,重新打开后补提炼,而不是等它们
  // 被 R16 清掉或永远留在池子里。
  const now = new Date().toISOString()
  const orphan = {
    id: 'hb_orphan', sessionId: 's-orphan', workspaceId: '/nonexistent-dir', workspaceLabel: 'ws',
    turn: 1, startSeq: 1, endSeq: 4,
    content: '[用户]\n补提炼这段对话 42\n[助手]\n好。',
    digested: false, createdAt: now,
  }
  const canned = JSON.stringify({
    events: [{ topic: '补提炼孤儿回合', content: '补提炼这段对话 42', importance: 6, confidence: 0.9, eventTime: now }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const llm = fakeLlm(canned)
  const { tables, dispose } = bootPlugin({
    services: { llm, timer: {}, agentDefaultModel: { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) } },
    hotSeed: [['hb_orphan', orphan]],
  })
  try {
    assert.ok(await waitFor(() => (tables.memories?.size ?? 0) >= 1), '补提炼产出了记忆')
    assert.ok(await waitFor(() => tables.outbox.size === 0), 'outbox 消化完')
    assert.equal(tables.hotbuffer.get('hb_orphan').digested, true, '补提炼后该 L0 标已消化')
    const kinds = [...tables.audit.entries()].map(([, a]) => a.kind)
    assert.ok(kinds.includes('hot-orphans-backfilled'), '补登记要留审计')
    assert.ok(kinds.includes('extract-fallback-hotcopy'), '没有会话日志时退化为 L0 副本提炼')
    assert.equal(llm.calls.length, 1, '补提炼只调一次模型(单批)')
  } finally {
    await dispose()
  }
})

test('R16b(0.6.6):停用工作区的孤儿 L0 不补提炼', async () => {
  const now = new Date().toISOString()
  const orphan = {
    id: 'hb_disabled', sessionId: 's-dis', workspaceId: '/nonexistent-dir', workspaceLabel: 'ws',
    turn: 1, startSeq: 1, endSeq: 4, content: '[用户]\n停用目录里的对话\n[助手]\n好。',
    digested: false, createdAt: now,
  }
  const llm = fakeLlm('{}')
  const { tables, dispose } = bootPlugin({
    services: { llm, timer: {} },
    config: { disabledWorkspaces: ['/nonexistent-dir'] },
    hotSeed: [['hb_disabled', orphan]],
  })
  try {
    await new Promise((r) => setTimeout(r, 120))
    assert.equal(tables.outbox?.size ?? 0, 0, '停用工作区不登记提炼')
    assert.equal(tables.memories?.size ?? 0, 0, '不产生记忆')
    assert.equal(llm.calls.length, 0, '不调模型')
    assert.ok(![...tables.audit.entries()].some(([, a]) => a.kind === 'hot-orphans-backfilled'), '无补登记审计')
  } finally {
    await dispose()
  }
})

test('R16b(0.6.6):已有 outbox 引用 / 已消化 / hidden 的 L0 不重复补登记', async () => {
  const now = new Date().toISOString()
  const base = {
    sessionId: 's-mix', workspaceId: '/nonexistent-dir', workspaceLabel: 'ws',
    startSeq: 1, endSeq: 4, content: '[用户]\n混着几种状态\n[助手]\n好。', createdAt: now,
  }
  const canned = JSON.stringify({
    events: [{ topic: '补齐孤儿状态', content: '混着几种状态', importance: 6, confidence: 0.9, eventTime: now }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const llm = fakeLlm(canned)
  const { tables, dispose } = bootPlugin({
    services: { llm, timer: {}, agentDefaultModel: { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) } },
    hotSeed: [
      ['hb_done', { ...base, id: 'hb_done', turn: 1, digested: true }],
      ['hb_hidden', { ...base, id: 'hb_hidden', turn: 2, hidden: true }],
      ['hb_ref', { ...base, id: 'hb_ref', turn: 3, startSeq: 10, endSeq: 13, digested: false }],
      // 死信引用:outbox 里已有 dead 行,补登记必须认这份引用(不能把死信重新拉活)
      ['hb_dead', { ...base, id: 'hb_dead', turn: 4, startSeq: 20, endSeq: 23, digested: false }],
    ],
    outboxSeed: [
      ['ob_ref', {
        id: 'ob_ref', sessionId: 's-mix', workspaceId: '/nonexistent-dir', workspaceLabel: 'ws',
        turn: 3, startSeq: 10, endSeq: 13, status: 'pending', retries: 0, createdAt: now,
      }],
      ['ob_dead', {
        id: 'ob_dead', sessionId: 's-mix', workspaceId: '/nonexistent-dir', workspaceLabel: 'ws',
        turn: 4, startSeq: 20, endSeq: 23, status: 'dead', retries: 3, lastError: 'boom', createdAt: now,
      }],
    ],
  })
  try {
    // pending 那条被消化;dead 行留给 outbox 自己处理(reconcile 不碰 dead/skipped)
    assert.ok(await waitFor(() => tables.outbox.size === 1 && tables.outbox.get('ob_dead') !== undefined),
      'pending 行被消化,死信原样保留')
    assert.equal(tables.outbox.get('ob_dead').status, 'dead', '死信不被补登记改写')
    assert.equal(tables.outbox.get('ob_dead').retries, 3, '死信的重试计数不被重置')
    assert.equal(tables.memories.size, 1, '只提炼原 outbox 那一条')
    assert.equal(llm.calls.length, 1, '已消化的 / hidden 的不补登记,不额外调模型')
    assert.ok(![...tables.audit.entries()].some(([, a]) => a.kind === 'hot-orphans-backfilled'), '本次没有补登记')
    assert.equal(tables.hotbuffer.get('hb_hidden').hidden, true, 'hidden 不被拉活')
  } finally {
    await dispose()
  }
})

test('R13b(0.6.6):整理来源按原文角色判定——对话回合→assistant,全用户回合→user', async () => {
  const canned = JSON.stringify({
    events: [{
      topic: '判定来源角色',
      content: 'R13B-SPEAKER 原文角色判定',
      importance: 5,
      confidence: 0.9,
      eventTime: '2026-09-15T10:00:00+08:00',
      // 模型自称 source: 旧实现直接采信;R13b 后由原文角色覆盖
      source: 'user',
    }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })

  // ① 普通对话回合(用户提问 + 助手回答)= mixed → 来源记 assistant(不冒充用户)
  {
    const llm = fakeLlm(canned)
    const session = fakeSession('s-r13b-mixed', { cwd: '/nonexistent-dir' })
    const { tables, emit, dispose } = bootPlugin({ services: { llm, timer: {} }, config: { extractBatchTurns: 1 } })
    try {
      for (const e of turnEvents(1, 0, '帮我记一下:R13B-SPEAKER 原文角色判定', '好的,记下了。')) emit('session/event', session, e)
      assert.ok(await waitFor(() => (tables.memories?.size ?? 0) >= 1), '提炼落盘')
      const record = [...tables.memories.entries()][0][1]
      assert.equal(record.source, 'assistant', '混合回合 → assistant(模型自称 user 不算)')
    } finally {
      await dispose()
    }
  }

  // ② 整段原文只有用户消息的回合 = user → 记 user(唯一能证明"用户说的"的整理路径)
  {
    const llm = fakeLlm(canned)
    const session = fakeSession('s-r13b-user', { cwd: '/nonexistent-dir' })
    const { tables, emit, dispose } = bootPlugin({ services: { llm, timer: {} }, config: { extractBatchTurns: 1 } })
    try {
      const time = Date.now()
      const events = [
        { type: 'turn/start', seq: 0, time, data: { turn: 1 } },
        { type: 'user/message', seq: 1, time, data: { id: 'u1', role: 'user', content: [{ type: 'text', text: 'R13B-SPEAKER 原文角色判定 记一下' }], source: { kind: 'user' } } },
        { type: 'turn/end', seq: 2, time, data: { turn: 1, reason: { kind: 'completed' } } },
      ]
      for (const e of events) emit('session/event', session, e)
      assert.ok(await waitFor(() => (tables.memories?.size ?? 0) >= 1), '全用户回合也照常提炼')
      const record = [...tables.memories.entries()][0][1]
      assert.equal(record.source, 'user', '全部原文都是用户 → user')
    } finally {
      await dispose()
    }
  }
})

test('R13b(0.6.6):旧记录来源回填——按 sourceRange 重算,无 provenance 标 unknown(不猜)', async () => {
  const iso = '2026-09-10T10:00:00+08:00'
  const time = Date.now()
  const sessionQuery = {
    readSession: async (id) => ({ session: { cwd: '/nonexistent-dir' }, events: id === 's-old' ? [
      { type: 'turn/start', seq: 1, time, data: { turn: 1 } },
      { type: 'user/message', seq: 2, time, data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '一旧对话的问题' }], source: { kind: 'user' } } },
      { type: 'assistant/message', seq: 3, time, data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '一旧对话的回答' }] } } },
      { type: 'turn/end', seq: 4, time, data: { turn: 1, reason: { kind: 'completed' } } },
      { type: 'turn/start', seq: 5, time, data: { turn: 2 } },
      { type: 'user/message', seq: 6, time, data: { id: 'u2', role: 'user', content: [{ type: 'text', text: '只有用户补了一句' }], source: { kind: 'user' } } },
      { type: 'turn/end', seq: 7, time, data: { turn: 2, reason: { kind: 'completed' } } },
    ] : [] }),
  }
  const record = (id, over) => ({
    id, content: `旧记录 ${id}`, kind: 'event', source: 'user', importance: 5, confidence: 0.9,
    eventTime: iso, workspaceId: '/nonexistent-dir', sessionId: 's-old',
    evidence: [], status: 'active', createdAt: iso, ...over,
  })
  const seed = [
    ['m_legacy_mixed', record('m_legacy_mixed', { sourceRange: { startSeq: 1, endSeq: 4 } })],
    ['m_legacy_useronly', record('m_legacy_useronly', { source: 'assistant', sourceRange: { startSeq: 5, endSeq: 7 } })],
    ['m_legacy_norange', record('m_legacy_norange', {})],
    ['m_legacy_confirmed', record('m_legacy_confirmed', { confirmedByUser: true })],
  ]
  const fake = bootPlugin({
    services: { sessionQuery, timer: {} },
    config: { extractEnabled: false },
    seed,
    globalInitial: { version: 1 }, // 不带 sourceRemapVersion → 回填真的跑
  })
  try {
    assert.ok(await waitFor(() => fake.tables.memories.get('m_legacy_norange')?.source === 'unknown'), '回填完成')
    assert.equal(fake.tables.memories.get('m_legacy_mixed').source, 'assistant', '混合区间 → assistant(不再冒充用户)')
    assert.equal(fake.tables.memories.get('m_legacy_useronly').source, 'user', '全用户区间 → 升级为 user')
    assert.equal(fake.tables.memories.get('m_legacy_norange').source, 'unknown', '没有 provenance → 来源查不清')
    assert.equal(fake.tables.memories.get('m_legacy_confirmed').source, 'user', '界面确认过的不动')
    assert.ok([...fake.tables.audit.entries()].some(([, a]) => a.kind === 'source-backfilled'), '回填留审计')
    assert.equal(fake.globals.neural_mind?.get?.().sourceRemapVersion, 1, '回填标记防重跑')
  } finally {
    await fake.dispose()
  }
})

test('§3.0 裁决(2026-09-17):max-tokens 回合收下并标注截断,aborted 仍丢弃', async () => {
  const session = fakeSession('s-max', { cwd: '/nonexistent-dir' })
  const { ctx, tables, emit, dispose } = bootPlugin({ config: { extractEnabled: false } })
  try {
    const events = [
      { type: 'turn/start', seq: 0, time: Date.now(), data: { turn: 1 } },
      {
        type: 'user/message', seq: 1, time: Date.now(),
        data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '把结论说完' }], source: { kind: 'user' } },
      },
      {
        type: 'assistant/message', seq: 2, time: Date.now(),
        data: {
          turn: 1,
          step: 1,
          message: {
            id: 'a1',
            role: 'assistant',
            content: [{ type: 'text', text: '所以结论是应该先' }],
            source: { kind: 'model', provider: 'p', model: 'm' },
          },
          stream: [],
        },
      },
      { type: 'turn/end', seq: 3, time: Date.now(), data: { turn: 1, reason: { kind: 'max-tokens' } } },
    ]
    for (const e of events) emit('session/event', session, e)
    assert.ok(await waitFor(() => (tables.hotbuffer?.size ?? 0) > 0), 'max-tokens 回合应进热缓冲(旧行为是整轮丢弃)')
    const entry = [...tables.hotbuffer.entries()][0][1]
    assert.ok(entry.content.includes('结论是应该先'), '正文照常保留')
    assert.ok(entry.content.includes('可能被截断'), `要留截断标记,实际:${entry.content}`)

    // 对照组:aborted 仍是废轮
    const aborted = [
      { type: 'turn/start', seq: 10, time: Date.now(), data: { turn: 2 } },
      { type: 'turn/end', seq: 11, time: Date.now(), data: { turn: 2, reason: { kind: 'aborted', reason: { kind: 'user' } } } },
    ]
    for (const e of aborted) emit('session/event', session, e)
    await new Promise((r) => setTimeout(r, 80))
    assert.equal(tables.hotbuffer.size, 1, 'aborted 不写热缓冲')
  } finally {
    await dispose()
  }
})

test('R15b:agent/disposed → 有待整理的会话立即排提炼(无 pending 时静默)', async () => {
  const canned = JSON.stringify({
    events: [{
      topic: '会话收尾提炼',
      content: '会话收尾时项目统一用 pnpm 管理依赖',
      importance: 6,
      confidence: 0.9,
      eventTime: new Date().toISOString(),
    }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const llm = fakeLlm(canned)
  const session = fakeSession('s-disposed', { cwd: '/nonexistent-dir' })
  const fake = bootPlugin({
    services: { llm },
    // 攒批与空闲都设得足够大:唯一能触发提炼的就是 agent/disposed
    config: { extractBatchTurns: 6, extractIdleMinutes: 60 },
  })
  try {
    fake.emit('agent/disposed', { agent: { session } })
    await new Promise((resolve) => setTimeout(resolve, 80))
    assert.equal(llm.calls.length, 0, '没有 pending 时完全不调用模型')

    for (const event of turnEvents(1, 0, '会话收尾测试:依赖怎么管?', '统一用 pnpm。')) {
      fake.emit('session/event', session, event)
    }
    assert.ok(await waitFor(() => (fake.tables.outbox?.size ?? 0) === 1), '回合进入待整理队列')
    assert.equal(llm.calls.length, 0, '攒批/空闲都还没到,证明随后是 disposed 触发的')

    fake.emit('agent/disposed', { agent: { session } })
    assert.ok(await waitFor(() => llm.calls.length === 1), '会话销毁立即排进提炼')
    assert.ok(await waitFor(() => (fake.tables.memories?.size ?? 0) >= 1), '长期记忆落盘')
    assert.equal(fake.tables.outbox.size, 0, '队列已清空')
  } finally {
    await fake.dispose()
  }
})

test('R15b:dispose(热重建/卸载)解绑 agent/disposed 监听,卸载后不再触发整理', async () => {
  const canned = JSON.stringify({
    events: [{
      topic: '验证卸载解绑',
      content: '卸载后不应再被提炼的记忆',
      importance: 6,
      confidence: 0.9,
      eventTime: new Date().toISOString(),
    }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const llm = fakeLlm(canned)
  const session = fakeSession('s-disposed-off', { cwd: '/nonexistent-dir' })
  /** agent/disposed 的活动监听数(用包装层数注册/注销,直接验证"有没有泄漏")。 */
  let activeDisposed = 0
  const fake = bootPlugin({
    services: { llm },
    config: { extractBatchTurns: 6, extractIdleMinutes: 60 },
    beforeApply: (ctx) => {
      const originalOn = ctx.on
      ctx.on = (event, listener) => {
        const off = originalOn(event, listener)
        if (event !== 'agent/disposed') return off
        activeDisposed += 1
        let released = false
        return () => {
          if (!released) {
            released = true
            activeDisposed -= 1
          }
          return off?.()
        }
      }
    },
  })
  try {
    for (const event of turnEvents(1, 0, '卸载测试:依赖怎么管?', '统一用 pnpm。')) {
      fake.emit('session/event', session, event)
    }
    assert.ok(await waitFor(() => (fake.tables.outbox?.size ?? 0) === 1), '回合进入待整理队列')
    assert.ok(activeDisposed >= 1, '整理侧已订阅 agent/disposed')

    await fake.dispose()
    assert.equal(activeDisposed, 0, '卸载后 agent/disposed 监听全部解绑(注入/SOUL/整理都不泄漏)')

    // 卸载后再发一次:若监听泄漏,这里会继续消费队列并调用模型
    llm.calls.length = 0
    fake.emit('agent/disposed', { agent: { session } })
    await new Promise((resolve) => setTimeout(resolve, 120))
    assert.equal(llm.calls.length, 0, '卸载后不再触发整理')
    assert.equal(fake.tables.outbox.size, 1, 'outbox 保持原样(没有被后台偷偷消费)')
  } finally {
    await fake.dispose()
  }
})

// ---------------------------------------------------------------------------
// T2 装配级隐私接线:`lib/index.js` 构造 router 时那行 `privateWorkspaces: cfg.privateWorkspaces`
// ---------------------------------------------------------------------------
//
// 这一行是隐私合同的**上游总开关**:路由、写入、检索的隐私分路都正确也无济于事,
// 只要这里传错配置,隐私正文照样会出站。审查时的变异实验:把它改成 `cfg.disabledWorkspaces`,
// 跑 6 个 boot 级测试文件 115 条全绿——因为既有的隐私用例全是在测试里**自己构造 router**
// (传 privateWorkspaces),绕过了装配层。下面这条用例走真实 `apply` 装配,只留一条外发通道
// (外部 embedding 端点替身),因此能抓到这一行。
test('装配层隐私接线:配置 privateWorkspaces 时隐私正文零外发;去掉配置后两段都外发(反证)', async () => {
  const PRIV = 'ZQ-PRIV-WIRE-7 隐私工作区的内部笔记:只该留在本机'
  const PUB = 'ZQ-PUB-WIRE-7 公开工作区的普通笔记:可以发给外部端点'
  const PRIV_CONTROL = 'ZQ-PRIV-WIRE-7-CONTROL 不配隐私名单时的隐私目录正文'
  const PUB_CONTROL = 'ZQ-PUB-WIRE-7-CONTROL 不配隐私名单时的公开目录正文'

  /** 走真实 boot 装配:这里没有手工构造 router 的机会,隐私分路只能来自 lib/index.js 的接线。 */
  const bootWithTools = async (config) => {
    const toolMap = new Map()
    const fake = bootPlugin({
      services: { tools: fakeToolsService(toolMap), timer: {} },
      config: {
        extractEnabled: false,
        // 只配外部端点、不配 localModelPath:外部端点是这段正文唯一可能的去向。
        semanticSearch: semanticSearchConfig(embedEndpoint, { apiKeyOptional: true }),
        ...config,
      },
    })
    assert.ok(await waitFor(() => toolMap.has('memory_remember')), 'boot 完成,memory_remember 已注册')
    const remember = async (sessionId, cwd, content) => {
      const result = await toolMap.get('memory_remember').execute(
        { content, confirm: true },
        { agent: { session: fakeSession(sessionId, { cwd }) } },
      )
      assert.match(result.text, /已记住/, result.text)
      return result
    }
    return { fake, remember }
  }
  const recordByContent = (fake, needle) => [...fake.tables.memories.entries()]
    .find(([, memory]) => String(memory.content).includes(needle))?.[1]

  // ① 配了隐私工作区:隐私正文不许进外部端点,公开正文必须进。
  {
    const { fake, remember } = await bootWithTools({ privateWorkspaces: ['/repo/priv'] })
    try {
      const before = embedEndpoint.calls.length
      await remember('s-priv', '/repo/priv', PRIV)
      await remember('s-pub', '/repo/pub', PUB)

      // 先证明"外发通道真的通":公开正文到了替身端点。否则"隐私没到"可能只是因为
      // 根本没配 embedding / 写入路径没触发嵌入,下面的断言就成了恒真。
      assert.ok(
        await waitFor(() => embedEndpoint.calls.slice(before).some((text) => text.includes('ZQ-PUB-WIRE-7'))),
        '公开正文应发往外部端点(证明这条通道确实在发)',
      )
      // 等一拍,让(如果存在的话)隐私请求也有机会落到本地替身;然后核对这一轮的全部请求。
      await new Promise((resolve) => setTimeout(resolve, 100))
      const markerCalls = embedEndpoint.calls.slice(before)
      // 用逐字正文比对而不是"请求条数 == 1":boot 的后置重嵌入有可能再补一次公开体,
      // 条数会受时序影响;隐私正文**一次都不许出现**才是这条用例要钉的合同。
      assert.equal(markerCalls.includes(PRIV), false, '配了隐私工作区时,外部端点不许收到隐私正文')
      assert.equal(markerCalls.includes(PUB), true, '公开正文照常发往外部端点')

      const privRecord = recordByContent(fake, 'ZQ-PRIV-WIRE-7')
      assert.ok(privRecord !== undefined, '隐私记录已落盘')
      assert.equal(privRecord.workspaceId, '/repo/priv', '记录必须带真实工作区——路由正是按它分路的')
      // 公开记录的向量写盘是 fire-and-forget,先等它落地,再核对隐私记录没被写外部向量。
      assert.ok(
        await waitFor(() => recordByContent(fake, 'ZQ-PUB-WIRE-7')?.vectors?.[embedEndpoint.model] !== undefined),
        '公开记录要存下外部模型那套向量',
      )
      assert.deepEqual(Object.keys(privRecord.vectors ?? {}), [], '隐私记录不该有外部模型那套向量')
    } finally {
      await fake.dispose()
    }
  }

  // ② 反证:同一替身、同样两段正文,只把 privateWorkspaces 从配置里删掉 → 两段都会外发。
  // 这条把 ① 钉在"配置接线"上:若 ① 的断言恒真(例如端点永远收不到东西),这里会红。
  {
    const { fake, remember } = await bootWithTools({ privateWorkspaces: [] })
    try {
      const before = embedEndpoint.calls.length
      await remember('s-priv-control', '/repo/priv', PRIV_CONTROL)
      await remember('s-pub-control', '/repo/pub', PUB_CONTROL)
      const sent = () => embedEndpoint.calls.slice(before).filter((text) => text.includes('WIRE-7-CONTROL'))
      assert.ok(
        await waitFor(() => new Set(sent()).size === 2),
        `不配隐私工作区时隐私与公开正文都会外发,实际收到 ${JSON.stringify(sent())}`,
      )
    } finally {
      await fake.dispose()
    }
  }
})

// ---------------------------------------------------------------------------
// 0.7.0 写入顺序:先 L0 后 outbox(旧顺序在下面两条上必红)
// ---------------------------------------------------------------------------
//
// 旧顺序漏掉的是一条**静默**路径:outbox 行先落盘,L0 没写成或进程在两步之间被杀 →
// 重启对账(outbox.reconcile)找不到 L0,把这行标 skipped 丢掉;而补登记只从 L0 反向查,
// 补不回来。于是这一轮永远进不了提炼,只留一行默认级别不可达的 info 日志。
// 对调之后只剩"有 L0、没引用",registerOrphans 可以从 L0 补。

/**
 * 用上一代留下的**同一批落盘表**重开一代插件(模拟进程被杀后重启)。
 *
 * 表对象原样搬过去,新 fake 的存储域会复用它们(helpers 里是 `tables[name] ??= memoryTable()`),
 * 于是 outbox 对账 / 孤儿补登记看到的正是"上一代留在盘上的样子"。直接 await apply:
 * 它内部 await 第一次 boot,返回时对账与补登记都跑完了。
 */
async function restartWithTables(tables, { services = {}, config = {} } = {}) {
  const fake = createFakeCtx({})
  for (const [name, table] of Object.entries(tables)) fake.tables[name] = table
  fake.ctx.get = (name) => {
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'timer') return {}
    return services[name]
  }
  await apply(fake.ctx, makeConfig(config))
  return fake
}

test('0.7.0:写 L0 失败 → 不登记 outbox,重启对账不会把它标成 skipped 丢掉', async () => {
  const fake = bootPlugin({
    services: { llm: fakeLlm('{}'), timer: {} },
    config: { extractBatchTurns: 6, extractIdleMinutes: 60 },
  })
  let realPut
  try {
    assert.ok(await waitFor(() => fake.tables.hotbuffer !== undefined && fake.tables.outbox !== undefined), 'boot')
    realPut = fake.tables.hotbuffer.put
    // ENOSPC/存储错误:写 L0 就是这一步失败
    fake.tables.hotbuffer.put = async () => { throw new Error('ENOSPC: no space left on device(模拟)') }
    const session = fakeSession('s-l0-fail', { cwd: '/nonexistent-dir' })
    for (const e of turnEvents(1, 0, 'L0 写失败这一轮也必须留下痕迹 42', '好。')) fake.emit('session/event', session, e)

    // 失败可见性:复用既有审计通道留一条可翻案的记录(以前只有一行不可达的 info 日志)
    assert.ok(await waitFor(() => [...(fake.tables.audit?.entries() ?? [])].some(([, a]) => a.kind === 'turn-write-failed')),
      '写 L0 失败要进审计')
    assert.equal(fake.tables.hotbuffer.size, 0, 'L0 确实没落盘')
    // 旧顺序会在这之前先登记 outbox:行留在盘上、L0 没有,重启就被 skipped 丢掉。
    assert.equal(fake.tables.outbox.size, 0, 'L0 没写成就不许登记 outbox(旧顺序这里会有 1 行)')
  } finally {
    if (realPut !== undefined) fake.tables.hotbuffer.put = realPut
    await fake.dispose()
  }

  // 重启对账:盘上不该有"引用悬空"的行(旧顺序下这里会多一条 skipped + outbox-dangling 审计)。
  const restarted = await restartWithTables(
    { hotbuffer: fake.tables.hotbuffer, outbox: fake.tables.outbox, audit: fake.tables.audit },
    { services: { llm: fakeLlm('{}') } },
  )
  try {
    const rows = [...restarted.tables.outbox.entries()].map(([, row]) => row)
    assert.equal(rows.filter((row) => row.status === 'skipped').length, 0, '重启后不许出现 skipped(那等于这一轮被静默丢弃)')
    const audits = [...restarted.tables.audit.entries()].map(([, a]) => a)
    assert.equal(audits.some((a) => a.kind === 'outbox-dangling'), false, '不许出现"引用悬空"审计')
  } finally {
    await restarted.dispose()
  }
})

test('0.7.0:L0 已写但 outbox 未登记(两步之间被杀)→ 重启后补登记并补做提炼', async () => {
  const canned = JSON.stringify({
    events: [{
      topic: '补齐崩溃窗口',
      content: 'L0 已写但没登记的那一轮 42',
      importance: 6,
      confidence: 0.9,
      eventTime: '2026-09-15T10:00:00+08:00',
    }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const fake = bootPlugin({
    services: { llm: fakeLlm(canned), timer: {} },
    config: { extractBatchTurns: 6, extractIdleMinutes: 60 },
  })
  let realPut
  try {
    assert.ok(await waitFor(() => fake.tables.hotbuffer !== undefined && fake.tables.outbox !== undefined), 'boot')
    realPut = fake.tables.outbox.put
    // 模拟"L0 写完、outbox 登记之前进程被杀":登记这一步失败,盘上留下的正是那份中间状态。
    fake.tables.outbox.put = async () => { throw new Error('simulated crash window') }
    const session = fakeSession('s-crash-window', { cwd: '/nonexistent-dir' })
    for (const e of turnEvents(1, 0, 'L0 已写但没登记的那一轮 42', '好。')) fake.emit('session/event', session, e)

    assert.ok(await waitFor(() => (fake.tables.hotbuffer?.size ?? 0) === 1), 'L0 已经落盘')
    assert.equal(fake.tables.outbox.size, 0, 'outbox 没登记成功')
    assert.ok(await waitFor(() => [...fake.tables.audit.entries()]
      .some(([, a]) => a.kind === 'turn-write-failed' && String(a.detail).includes('登记失败'))),
    '登记失败要进审计(旧顺序下连这一步都到不了)')
  } finally {
    if (realPut !== undefined) fake.tables.outbox.put = realPut
    await fake.dispose()
  }

  // 重启:没有 outbox 行可对账,L0 是唯一线索 → registerOrphans 从 L0 补登记,
  // wireMaintenance 随后的 flushAll 把这一轮补进提炼。旧顺序下 L0 根本没写成,补无从谈起。
  const restarted = await restartWithTables(
    { hotbuffer: fake.tables.hotbuffer, outbox: fake.tables.outbox, audit: fake.tables.audit },
    {
      services: {
        llm: fakeLlm(canned),
        agentDefaultModel: { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) },
      },
      config: { extractBatchTurns: 1 },
    },
  )
  try {
    assert.ok(await waitFor(() => (restarted.tables.memories?.size ?? 0) >= 1, { timeoutMs: 5000 }), '补登记后这一轮被提炼成记忆')
    const audits = [...restarted.tables.audit.entries()].map(([, a]) => a)
    assert.ok(audits.some((a) => a.kind === 'hot-orphans-backfilled'), '补登记要留审计')
    assert.equal(restarted.tables.outbox.size, 0, '补登记的行最终消化完')
    assert.equal([...restarted.tables.hotbuffer.entries()][0][1].digested, true, '补提炼后 L0 标已消化')
  } finally {
    await restarted.dispose()
  }
})

test('0.7.0:周期清扫把"有 L0 没引用"的孤儿补登记,不用等重启', async (t) => {
  // 启动路径的补登记由上面两条覆盖;这里钉的是"不重启也能补":孤儿挂在已有的 30 分钟
  // 清扫里(sweepAll)。没这一步的话,register 失败的回合要一直等到下次启动才进提炼。
  // 只 mock setInterval(不 mock setTimeout):boot 里的存储超时等仍走真实时钟。
  t.mock.timers.enable({ apis: ['setInterval'] })
  const canned = JSON.stringify({
    events: [{
      topic: '周期清扫补登记',
      content: '周期清扫补登记的孤儿 42',
      importance: 6,
      confidence: 0.9,
      eventTime: '2026-09-15T10:00:00+08:00',
    }],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const fake = createFakeCtx({})
  fake.ctx.get = (name) => {
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'llm') return fakeLlm(canned)
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) }
    if (name === 'timer') return {}
    return undefined
  }
  try {
    // 直接 await apply:它内部 await 第一次 boot,返回时启动补登记已经扫过(当时表是空的)。
    await apply(fake.ctx, makeConfig({ extractBatchTurns: 1 }))
    const orphan = {
      id: 'hb_sweep_orphan', sessionId: 's-sweep-orphan', workspaceId: '/nonexistent-dir', workspaceLabel: 'ws',
      turn: 1, startSeq: 1, endSeq: 4,
      content: '[用户]\n周期清扫补登记的孤儿 42\n[助手]\n好。',
      digested: false,
      // 比周期补登记的最小年龄(2 分钟)老:避开"handleTurn 正在写、登记还没发生"的窗口。
      createdAt: new Date(Date.now() - 3 * 60_000).toISOString(),
    }
    await fake.tables.hotbuffer.put(orphan.id, orphan)
    assert.equal(fake.tables.outbox.size, 0, '清扫前没有 outbox 引用')
    assert.equal(fake.tables.memories?.size ?? 0, 0, '清扫前还没被提炼')

    t.mock.timers.tick(30 * 60_000)
    assert.ok(await waitFor(() => [...fake.tables.audit.entries()].some(([, a]) => a.kind === 'hot-orphans-backfilled')),
      '周期清扫要补登记孤儿 L0')
    assert.ok(await waitFor(() => (fake.tables.memories?.size ?? 0) >= 1, { timeoutMs: 5000 }), '补登记后按正常节奏进提炼')
    assert.equal(fake.tables.outbox.size, 0, '补登记的行最终消化完')
    assert.equal(fake.tables.hotbuffer.get(orphan.id)?.digested, true, '补提炼后该 L0 标已消化')
  } finally {
    await fake.dispose()
    t.mock.timers.reset()
  }
})
