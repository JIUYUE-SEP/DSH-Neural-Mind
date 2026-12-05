import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { apply } from '../lib/index.js'
import {
  createFakeCtx,
  fakeLlm,
  fakeSession,
  fakeToolsService,
  startLexicalEmbedEndpoint,
  turnEvents,
  waitFor,
} from './helpers.mjs'
import { bootPlugin, makeConfig } from './pipeline-helpers.mjs'
import { makeExcerpt } from '../lib/text.js'
import { TURN_TRUNCATION_MARKER, EVENT_MAX_PER_BATCH } from '../lib/extract.js'

/** 向量路测试端点(提炼候选检索 search(purpose:'relation') 需要一个能返回向量的替身)。 */
const embedEndpoint = await startLexicalEmbedEndpoint()
after(() => embedEndpoint.close())

// ── 两轮提炼的 LLM 替身 ───────────────────────────────────────────────────────
//
// 第一轮与第二轮是**两次** LLM 调用(第二轮带「已记录」清单),所以不能用 fakeLlm 那种
// "每次都吐同一份"的替身:那样永远无法区分"第二轮跑了"和"第一轮被重复写了一遍"。
// 脚本替身按调用顺序吐;吐 Error 表示这一轮调用失败(用来锁"第二轮失败不回滚第一轮")。
function scriptedLlm(steps) {
  const calls = []
  let index = 0
  return {
    calls,
    get callCount() { return calls.length },
    stream: (options) => {
      calls.push(options)
      const step = steps[Math.min(index, steps.length - 1)]
      index += 1
      return (async function* () {
        if (step instanceof Error) throw step
        yield { type: 'text-delta', index: 0, text: typeof step === 'string' ? step : JSON.stringify(step) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}

/** 一条事件的模型输出(§16.5.1 的 `events[*]` 形状)。 */
function eventOf({ topic, content, importance = 6, confidence = 0.9, basis, points, pendings, ruleHints }) {
  return {
    topic,
    content,
    importance,
    confidence,
    ...(basis === undefined ? {} : { basis }),
    ...(points === undefined ? {} : { points }),
    ...(pendings === undefined ? {} : { pendings }),
    ...(ruleHints === undefined ? {} : { ruleHints }),
  }
}

/** 第一轮/第二轮通用外壳:第一轮带 SOUL 三字段(§16.5.1)。 */
function round1(events) {
  return JSON.stringify({ events, soulSignal: null, soulContent: null, soulSummary: null })
}
function round2(events) {
  return JSON.stringify({ events })
}

/** 按 id/内容取事件记录(排除 pending/rule)。 */
function eventsOf(tables) {
  return [...tables.memories.entries()].map(([, m]) => m).filter((m) => m.kind === 'event')
}

/**
 * 等插件 boot 完成再 emit:store 是异步打开的,`apply()` 返回时 outbox/hotbuffer 表
 * 还可能不存在——太早 emit 的回合会被直接丢掉(表现为"批次永远不开始")。
 */
async function waitBoot(tables) {
  assert.ok(
    await waitFor(() => tables.outbox !== undefined && tables.hotbuffer !== undefined, { timeoutMs: 3000 }),
    '插件 boot 完成(store 已打开)',
  )
}

/**
 * 等本批**真的跑完**:只等 `outbox.size === 0` 会假绿——emit 之后 outbox 还没登记时
 * 它本来就是 0。这里同时要求出现批次完成审计。
 */
async function waitBatchDone(tables) {
  assert.ok(
    await waitFor(() => tables.audit !== undefined
      && [...tables.audit.entries()].some(([, a]) => a.kind === 'extract-batch-done')
      && tables.outbox.size === 0, { timeoutMs: 5000 }),
    '批次完成(有 extract-batch-done 且 outbox 已清空)',
  )
}

test('慢速通道:单回合超提炼上限 → outbox 跳过,且 L0 副本按死信交给 TTL(不留永久占池)', async () => {
  // R8a(0.6.6)起单回合会先按 hotBufferTurnMaxChars 截断,这条分支只剩"配置互相矛盾"
  // (extractMaxInputChars < hotBufferTurnMaxChars)时的安全网——本用例用 50/1200 这种
  // 故意矛盾的配置锁住安全网本身:标记跳过防死循环,且 L0 副本必须按死信交给 TTL。
  const session = fakeSession('s-big', { cwd: '/nonexistent-dir' })
  const { ctx, tables, emit, dispose } = bootPlugin({
    services: { llm: fakeLlm('{}'), timer: {} },
    config: { extractBatchTurns: 1, extractMaxInputChars: 50 },
  })
  try {
    const big = 'x'.repeat(600)
    for (const e of turnEvents(1, 0, big, big)) emit('session/event', session, e)
    assert.ok(await waitFor(() => (tables.outbox?.size ?? 0) > 0), 'outbox 登记')
    assert.ok(
      await waitFor(() => [...tables.outbox.entries()][0][1].status === 'skipped'),
      '超限回合标记 skipped(防死循环)',
    )
    // 回归:旧实现只把 outbox 置 skipped,对应的 L0 副本既不消化也不过期(TTL 只清死信),
    // 会永久留在检索池里并一直计入"未消化"条数。
    const hot = [...tables.hotbuffer.entries()][0][1]
    assert.equal(hot.deadLettered, true, 'L0 副本按死信处理(TTL 到期即清)')
    assert.ok(
      [...tables.audit.entries()].some(([, a]) => a.kind === 'extract-oversized-turn'),
      '跳过要留审计',
    )
  } finally {
    await dispose()
  }
})

test('停用工作区:排队期间被停用的旧回合也不再提炼(只拦新回合不够)', async () => {
  // 隐私承诺是"命中 disabledWorkspaces 就完全不写、不提炼",但 flush 路径原先只看新回合:
  // 重启 / 会话结束 / 手动整理这三次触发都会把停用前排进队的回合提炼成新记忆。
  const now = new Date().toISOString()
  const row = {
    id: 'ob_off', sessionId: 's-off', workspaceId: '/off-proj', workspaceLabel: 'off-proj',
    gitRoot: '/off-proj', turn: 1, startSeq: 1, endSeq: 4, status: 'pending', retries: 0, createdAt: now,
  }
  const llm = fakeLlm(JSON.stringify({ events: [] }))
  const fake = bootPlugin({
    services: {
      llm,
      timer: {},
      agentDefaultModel: { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) },
    },
    config: { disabledWorkspaces: ['/off-proj'], extractBatchTurns: 1 },
    outboxSeed: [[row.id, row]],
    // 必须有对应的 L0 副本:否则启动对账会把它当"引用悬空"提前标 skipped(那是另一条路径)。
    hotSeed: [['hb_off', {
      id: 'hb_off', sessionId: 's-off', turn: 1, workspaceId: '/off-proj', workspaceLabel: 'off-proj',
      digested: false, createdAt: now,
      parts: [{ role: 'user', text: '停用前说过的话' }, { role: 'assistant', text: '好的' }],
    }]],
  })
  try {
    assert.ok(
      await waitFor(() => [...fake.tables.outbox.entries()][0][1].status === 'skipped'),
      '排队中的旧回合被标 skipped(不再重试)',
    )
    assert.equal(llm.calls.length, 0, '一次模型都不调')
    assert.ok(
      [...fake.tables.audit.entries()].some(([, entry]) => entry.kind === 'extract-workspace-disabled'),
      '跳过要留审计(停用不是静默)',
    )
    assert.equal(fake.tables.memories?.size ?? 0, 0, '不产生任何记忆')
  } finally {
    await fake.dispose()
  }
})

test('R8a(0.6.6):工具输出拼起来超 64K 的回合不再整粒丢弃——只截整理输入,结论与报错特征保留', async () => {
  // 本机证据(docs/legacy/REVIEW.md R8):5 条 L0 里 3 条因单回合 > extractMaxInputChars=65536 被标成
  // 彻底失败、48h 后删除;写代码场景最值钱的长会话反而最先丢。R8a 只截"送去整理"这条路的
  // 工具输出(默认 8000/个),用户/助手正文不动,失败调用的报错特征留头留尾。
  const canned = round1([eventOf({
    topic: '排查构建失败',
    content: '构建失败是因为依赖没装好,先跑 pnpm install',
    importance: 7,
    confidence: 0.9,
  })])
  const llm = fakeLlm(canned)
  const session = fakeSession('s-r8a-tool', { cwd: '/nonexistent-dir' })
  const { ctx, tables, emit, dispose } = bootPlugin({
    services: { llm, timer: {} },
    config: { extractBatchTurns: 1 },
  })
  try {
    const okOutput = `${'成功日志行\n'.repeat(6000)}成功日志尾部-SHOULD-BE-CUT`
    const errOutput = `${'E'.repeat(30000)}报错特征-ENOENT-AT-TAIL`
    const time = Date.now()
    const events = [
      { type: 'turn/start', seq: 10, time, data: { turn: 1 } },
      { type: 'user/message', seq: 11, time, data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '跑一下构建,看看哪一步失败了' }], source: { kind: 'user' } } },
      {
        type: 'assistant/message', seq: 12, time,
        data: {
          turn: 1,
          step: 1,
          message: {
            id: 'a1', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' },
            content: [
              { type: 'text', text: '我先跑两条命令看日志。' },
              { type: 'tool-call', id: 'tc-ok', name: 'bash', arguments: '{"cmd":"build"}' },
              { type: 'tool-call', id: 'tc-err', name: 'bash', arguments: '{"cmd":"install"}' },
            ],
          },
        },
      },
      { type: 'tool/result', seq: 13, time, data: { turn: 1, step: 1, message: { id: 't1', role: 'tool', toolCallId: 'tc-ok', source: { kind: 'tool', callId: 'tc-ok' }, content: [{ type: 'text', text: okOutput }], isError: false } } },
      { type: 'tool/result', seq: 14, time, data: { turn: 1, step: 1, message: { id: 't2', role: 'tool', toolCallId: 'tc-err', source: { kind: 'tool', callId: 'tc-err' }, content: [{ type: 'text', text: errOutput }], isError: true } } },
      {
        type: 'assistant/message', seq: 15, time,
        data: { turn: 1, step: 2, message: { id: 'a2', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' }, content: [{ type: 'text', text: '结论:依赖没装好,先跑 pnpm install。' }] } },
      },
      { type: 'turn/end', seq: 16, time, data: { turn: 1, reason: { kind: 'completed' } } },
    ]
    for (const e of events) emit('session/event', session, e)

    assert.ok(await waitFor(() => (tables.memories?.size ?? 0) >= 1), '长回合仍然产出了记忆(旧行为是整粒丢弃)')
    assert.equal(llm.calls.length, 1, '大模型调用次数不因长回合增加')
    assert.equal(tables.outbox.size, 0, 'outbox 清空:没有 skipped/dead 的残留')
    assert.ok([...tables.hotbuffer.entries()].every(([, e]) => e.digested), '热缓冲已消化')
    const kinds = [...tables.audit.entries()].map(([, a]) => a.kind)
    assert.ok(kinds.includes('extract-tool-output-truncated'), '截断要留审计,不能悄悄发生')
    assert.ok(!kinds.includes('extract-oversized-turn'), '不再进"单回合超限整粒跳过"')
    assert.ok(!kinds.includes('extract-truncated-turn'), '工具输出截短后单回合没超 32768,不必再留头留尾截正文')

    const prompt = llm.calls[0].messages[0].content[0].text
    assert.ok(prompt.includes('结论:依赖没装好'), '助手结论(回合尾部)保留')
    assert.ok(prompt.includes('报错特征-ENOENT-AT-TAIL'), '失败调用的报错特征(尾部)保留')
    assert.ok(!prompt.includes('成功日志尾部-SHOULD-BE-CUT'), '成功输出只留头部')
  } finally {
    await dispose()
  }
})

test('R8b(0.7.0):正文超单回合上限 → 留头留尾 + 截断标记,仍落盘且不标死信', async () => {
  // docs/legacy/REVIEW.md §5.2 R8b:整轮仍超 hotBufferTurnMaxChars 时不再 truncateChars
  // 只留头——改用 makeExcerpt 留头 60% / 留尾 40%,顶部加显式截断标记,审计
  // extract-truncated-turn 记原长/截后长度;仍放行、不标死信、不整粒丢弃。
  const canned = round1([eventOf({
    topic: '排查连接超时',
    content: '用户贴过长日志排查 connect timeout',
    confidence: 0.8,
  })])
  const llm = fakeLlm(canned)
  const session = fakeSession('s-r8b-turn', { cwd: '/nonexistent-dir' })
  const toolMap = new Map()
  // 用户直接贴长日志(没有工具调用):单回合渲染后超过 hotBufferTurnMaxChars=32768。
  // 头部/中段/尾部各放可辨认特征,用来区分"只留头"与"留头留尾"。
  const line = '日志行: connect timeout retry\n'
  const hugeUser = `日志开头-HEAD-FEATURE\n${line.repeat(800)}中段-MIDDLE-应被截掉\n${line.repeat(600)}用户日志尾部-TAIL`
  const assistantText = '收到,我看下这段日志:结论是连接超时后重试。'
  assert.ok(hugeUser.length > 32768, '前置:正文确实超过单回合上限')
  // makeExcerpt 是长度保证的出处:它自己必须守住 maxChars,不能靠调用方猜省略号长度。
  assert.ok(makeExcerpt(hugeUser, [], 1000).length <= 1000, '无查询词路径 ≤ maxChars')
  assert.ok(makeExcerpt(hugeUser, ['用户日志尾部-TAIL'], 1000).length <= 1000, '查询窗口路径 ≤ maxChars')
  const events = turnEvents(1, 0, hugeUser, assistantText)
  const sessionQuery = {
    readSession: async () => ({ session: { cwd: '/nonexistent-dir' }, events }),
  }
  const { tables, emit, dispose } = bootPlugin({
    services: { llm, timer: {}, tools: fakeToolsService(toolMap), sessionQuery },
    config: { extractBatchTurns: 1, recallFullMaxChars: 100000 },
  })
  try {
    for (const e of events) emit('session/event', session, e)

    assert.ok(await waitFor(() => (tables.memories?.size ?? 0) >= 1), '超长正文回合仍然产出了记忆')
    assert.ok(await waitFor(() => tables.outbox.size === 0), 'outbox 消化完:没有 skipped/dead 的残留')
    assert.equal(llm.calls.length, 1, '大模型调用次数不因长回合增加')

    // (a) 审计:新名字 + detail 记原长/截后长度
    const audits = [...tables.audit.entries()].map(([, a]) => a)
    const truncAudit = audits.find((a) => a.kind === 'extract-truncated-turn')
    assert.ok(truncAudit !== undefined, '留头留尾截断要留审计 extract-truncated-turn')
    assert.ok(!audits.some((a) => a.kind === 'extract-turn-truncated'), '旧审计名 extract-turn-truncated 不再出现')
    assert.ok(!audits.some((a) => a.kind === 'extract-oversized-turn'), '不再进"超 65536 整粒跳过"')
    const lengths = /原文 (\d+) 字符.*截断到 (\d+) 字符/.exec(truncAudit.detail)
    assert.ok(lengths !== null, `审计 detail 要带原长/截后长度: ${truncAudit.detail}`)
    const originalLen = Number(lengths[1])
    const cappedLen = Number(lengths[2])

    // (b) 提炼输入:头/尾特征都在,中段确实被截掉,且有明确截断标记
    const prompt = llm.calls[0].messages[0].content[0].text
    assert.ok(prompt.includes('日志开头-HEAD-FEATURE'), '头部保留')
    assert.ok(prompt.includes('用户日志尾部-TAIL'), '尾部保留(旧实现只留头,这一句会失败)')
    assert.ok(prompt.includes('结论是连接超时后重试'), '回合结尾(助手回复)保留')
    assert.ok(!prompt.includes('中段-MIDDLE-应被截掉'), '中段被截掉')
    assert.ok(prompt.includes(TURN_TRUNCATION_MARKER), '回合正文顶部有明确截断标记')
    assert.ok(!prompt.includes('[本轮回复撞到输出上限'), '不能和 max-tokens 的截断标记混用')
    assert.ok(String(llm.calls[0].system).includes(TURN_TRUNCATION_MARKER), '提炼系统提示词说明该标记')
    assert.ok(String(llm.calls[0].system).includes('中段已缺失'), '提示词说明中段缺失/结尾可能是半句')
    assert.ok(
      prompt.indexOf(TURN_TRUNCATION_MARKER) < prompt.indexOf('日志开头-HEAD-FEATURE'),
      '标记在回合正文顶部(不是事后附注)',
    )

    // (c) 截后长度严格 ≤ hotBufferTurnMaxChars,且审计数字 = 实际送进 prompt 的长度
    const turnPrefix = '--- 回合 turn=1 ---\n'
    const start = prompt.indexOf(turnPrefix) + turnPrefix.length
    const end = prompt.indexOf('\n</对话原文>', start)
    const turnInPrompt = prompt.slice(start, end)
    assert.equal(turnInPrompt.length, cappedLen, '审计里的截后长度 = 实际送进 prompt 的回合长度')
    assert.ok(cappedLen <= 32768, `截后长度 ${cappedLen} 必须 ≤ hotBufferTurnMaxChars`)
    assert.ok(cappedLen < originalLen, '原长 > 截后长度')

    // (d) 记忆真的落盘(不是"有审计、没记忆"二选一)
    assert.equal(tables.memories.size, 1, '至少一条记忆落盘')

    // (e) L0/outbox 没有被标成死信/等待删除
    assert.equal(tables.outbox.size, 0, 'outbox 无 skipped/dead 残留')
    const hot = [...tables.hotbuffer.entries()][0][1]
    assert.equal(hot.deadLettered, undefined, 'L0 不再标死信')
    assert.equal(hot.digested, true, 'L0 已消化')
    assert.ok(!audits.some((a) => a.kind === 'outbox-dead-letter'), '没有死信审计')

    // (f) recall 展开原文不受提炼截断影响(只受 recallFullMaxChars 约束)
    const mem = [...tables.memories.entries()][0][1]
    const recalled = await toolMap.get('memory_recall').execute({ query: mem.id }, { agent: { session } })
    assert.ok(recalled.text.includes(hugeUser), 'recall 展开原文仍是全文(长度不受提炼截断影响)')
  } finally {
    await dispose()
  }
})

// ── §16.5.1 两轮提炼 ─────────────────────────────────────────────────────────

test('两轮提炼:第一轮 2 条 + 第二轮补 1 条,合计 3 条;第二轮 prompt 带已记录清单', async () => {
  const llm = scriptedLlm([
    round1([
      eventOf({ topic: '改事件模型', content: 'AA-把写入侧改成事件模型', importance: 7, basis: '前 3 轮改代码,后 3 轮问机制' }),
      eventOf({ topic: '问加载机制', content: 'BB-问清了客户端 bundle 的加载机制' }),
      eventOf({ topic: '收尾文档', content: 'CC-补写了设计文档的索引行' }),
    ]),
    round2([eventOf({ topic: '收尾文档', content: 'DD-又补了一条第二轮才发现的事件' })]),
  ])
  const session = fakeSession('s-two-round', { cwd: '/nonexistent-dir' })
  const { tables, emit, dispose } = bootPlugin({
    services: { llm, timer: {} },
    config: { extractBatchTurns: 1 },
  })
  try {
    await waitBoot(tables)
    for (const e of turnEvents(1, 0, '一段很长的工作过程', '好。')) emit('session/event', session, e)
    assert.ok(await waitFor(() => eventsOf(tables).length === 3, { timeoutMs: 5000 }), '两轮合计 3 条事件')
    assert.equal(llm.calls.length, 2, '第一轮 + 第二轮各一次调用')
    const contents = eventsOf(tables).map((m) => m.content).sort()
    assert.deepEqual(contents, ['AA-把写入侧改成事件模型', 'BB-问清了客户端 bundle 的加载机制', 'DD-又补了一条第二轮才发现的事件'])
    // 第二轮 prompt:带「已记录事件」清单,并明确只列尚未记录的新事件、最多 1 条。
    const prompt2 = llm.calls[1].messages[0].content[0].text
    assert.ok(prompt2.includes('已记录事件'), '第二轮 prompt 带已记录清单')
    assert.ok(prompt2.includes('AA-把写入侧改成事件模型') && prompt2.includes('BB-问清了客户端 bundle 的加载机制'), '清单里是第一轮实际写入的两条')
    assert.ok(prompt2.includes('只列**尚未记录**的新事件,最多 1 条'), '第二轮硬约束:最多 1 条')
    assert.ok(!prompt2.includes('soulSignal'), '第二轮只含 events,不再重复 SOUL 通道')
    // 第一轮只写前 2 条(§16.5.1);第三件没有在第一轮里被塞进 points 或记忆。
    const firstRoundIds = [...tables.memories.entries()]
      .filter(([, m]) => m.batchKey !== undefined && m.batchKey.includes(':r2'))
      .map(([id]) => id)
    assert.equal(firstRoundIds.length, 1, '第二轮记录用 :r2 键落盘(batchKey 带后缀)')
    const done = [...tables.audit.entries()].map(([, a]) => a).find((a) => a.kind === 'extract-batch-done')
    assert.ok(/事件 3/.test(done.detail), `批次完成审计如实记 3 条事件: ${done.detail}`)
  } finally {
    await dispose()
  }
})

test('两轮溢出:第二轮多出的第 4 件丢弃并审计 extract-event-overflow(不塞进 points)', async () => {
  const llm = scriptedLlm([
    round1([
      eventOf({ topic: '改事件模型', content: 'AA-第一件事', basis: '两段不共享对象' }),
      eventOf({ topic: '改注入', content: 'BB-第二件事' }),
      eventOf({ topic: '改文档', content: 'CC-第三件事' }),
    ]),
    round2([
      eventOf({ topic: '改文档', content: 'DD-第三件事的补炼' }),
      eventOf({ topic: '改测试', content: 'EE-第四件事(必须被丢弃)' }),
    ]),
  ])
  const session = fakeSession('s-overflow', { cwd: '/nonexistent-dir' })
  const { tables, emit, dispose } = bootPlugin({
    services: { llm, timer: {} },
    config: { extractBatchTurns: 1 },
  })
  try {
    await waitBoot(tables)
    for (const e of turnEvents(1, 0, '一次报回四件事', '好。')) emit('session/event', session, e)
    await waitBatchDone(tables)
    const events = eventsOf(tables)
    assert.deepEqual(events.map((m) => m.content).sort(), ['AA-第一件事', 'BB-第二件事', 'DD-第三件事的补炼'])
    // 破坏点:把第二轮改成 `fresh.slice(0, 2)` → EE 进库,这里红。
    assert.equal(events.some((m) => m.content.includes('EE-第四件事')), false, '两轮合计最多 3 条,第 4 条不进库')
    assert.equal(EVENT_MAX_PER_BATCH + 1, 3, '常量契约:第一轮 2 + 第二轮 1 = 3')
    const audits = [...tables.audit.entries()].map(([, a]) => a)
    const overflow = audits.find((a) => a.kind === 'extract-event-overflow')
    assert.ok(overflow !== undefined, '溢出要留审计(否则"模型拆对没拆对"没有记录)')
    assert.match(overflow.detail, /两轮合计超过 3 条.*丢弃 2 条/, `审计 detail 写清丢了几条(第一轮多报的 CC 也算丢): ${overflow.detail}`)
    // 被丢弃的正文没有被塞进任何 points(塞进去等于永久不可见)。
    const allPoints = events.flatMap((m) => (m.points ?? []).map((p) => p.text))
    assert.equal(allPoints.some((text) => text.includes('EE-第四件事')), false, '溢出内容不得塞进 points')
  } finally {
    await dispose()
  }
})

test('第二轮失败:保留第一轮已写的事件、不回滚、不重跑整批(§16.5.1)', async () => {
  const llm = scriptedLlm([
    round1([
      eventOf({ topic: '改事件模型', content: 'AA-第一轮就写好的事件', basis: '两段不共享对象' }),
      eventOf({ topic: '改注入', content: 'BB-第一轮的另一条' }),
      eventOf({ topic: '改文档', content: 'CC-触发第二轮的那一条' }),
    ]),
    new Error('round2 exploded'),
  ])
  const session = fakeSession('s-r2-fail', { cwd: '/nonexistent-dir' })
  const { tables, emit, dispose } = bootPlugin({
    services: { llm, timer: {} },
    config: { extractBatchTurns: 1 },
  })
  try {
    await waitBoot(tables)
    for (const e of turnEvents(1, 0, '一次报回三件事', '好。')) emit('session/event', session, e)
    await waitBatchDone(tables)
    const events = eventsOf(tables)
    assert.deepEqual(events.map((m) => m.content).sort(), ['AA-第一轮就写好的事件', 'BB-第一轮的另一条'], '第一轮两条保留')
    assert.ok(events.every((m) => m.status === 'active'), '保留的事件仍是 active(没有被回滚/归档)')
    assert.equal(llm.calls.length, 2, '第二轮失败后不重跑整批(否则这里会 >2)')
    assert.ok(
      [...tables.audit.entries()].some(([, a]) => a.kind === 'extract-round-abandoned' && /第二轮失败/.test(a.detail)),
      '第二轮失败要留审计,并写明保留第一轮',
    )
    assert.ok(
      [...tables.audit.entries()].some(([, a]) => a.kind === 'extract-batch-done'),
      '批次算完成(不能因为第二轮失败就留着重试整批)',
    )
  } finally {
    await dispose()
  }
})

test('第二轮与第一轮重述:记 duplicate-r2、不写;第一轮多报的第三条仍按丢弃计数', async () => {
  const llm = scriptedLlm([
    round1([
      eventOf({ topic: '改事件模型', content: 'AA-把写入侧改成事件模型', basis: '两段不共享对象' }),
      eventOf({ topic: '改注入', content: 'BB-把注入改成事件渲染' }),
      eventOf({ topic: '改文档', content: 'CC-写了设计文档' }),
    ]),
    round2([eventOf({ topic: '改事件模型', content: 'AA-把写入侧改成事件模型' })]),
  ])
  const session = fakeSession('s-r2-dup', { cwd: '/nonexistent-dir' })
  const { tables, emit, dispose } = bootPlugin({
    services: { llm, timer: {} },
    config: { extractBatchTurns: 1 },
  })
  try {
    await waitBoot(tables)
    for (const e of turnEvents(1, 0, '一次报回三件事', '好。')) emit('session/event', session, e)
    await waitBatchDone(tables)
    const events = eventsOf(tables)
    assert.equal(events.length, 2, '重述不产生第三条')
    const target = events.find((m) => m.content === 'AA-把写入侧改成事件模型')
    assert.deepEqual(target.evidence, [], '重述不算一次出现,不 reinforce')
    assert.ok(
      [...tables.audit.entries()].some(([, a]) => a.kind === 'duplicate-r2'),
      '重述要留审计 duplicate-r2',
    )
    // 重述本身不新增事件,但第一轮多报的第三条(CC)确实没写下去:不能静默丢,按丢弃审计。
    const overflow = [...tables.audit.entries()].map(([, a]) => a).find((a) => a.kind === 'extract-event-overflow')
    assert.ok(overflow !== undefined, '第一轮多报未补上要留审计')
    assert.match(overflow.detail, /丢弃 1 条/, `审计写清丢的是哪一轮多报的: ${overflow.detail}`)
  } finally {
    await dispose()
  }
})

test('第二轮同内容不同 topic:去重命中也不补印证(一次观察不能算成两次出现)', async () => {
  const llm = scriptedLlm([
    round1([
      eventOf({ topic: '改事件模型', content: 'AA-只该被算一次观察的事件', basis: '两段不共享对象' }),
      eventOf({ topic: '改注入', content: 'BB-另一条' }),
      eventOf({ topic: '改文档', content: 'CC-触发第二轮的那一条' }),
    ]),
    // topic 不同 → 不算"重述"(isRestatement 要求同 topic);但内容相同 → 去重命中。
    // 这条记录是本批刚建出来的,同批重复输出不得再记一次印证。
    round2([eventOf({ topic: '换个说法归堆', content: 'AA-只该被算一次观察的事件' })]),
  ])
  const session = fakeSession('s-r2-same-batch', { cwd: '/nonexistent-dir' })
  const { tables, emit, dispose } = bootPlugin({
    services: { llm, timer: {} },
    config: { extractBatchTurns: 1 },
  })
  try {
    await waitBoot(tables)
    for (const e of turnEvents(1, 0, '一次报回三件事', '好。')) emit('session/event', session, e)
    await waitBatchDone(tables)
    const events = eventsOf(tables)
    assert.equal(events.length, 2, '第二轮同内容被去重,不新建记录')
    const target = events.find((m) => m.content === 'AA-只该被算一次观察的事件')
    // 破坏点:去掉 extract.js 的 sameBatchRecord 判定 → 这里 evidence 变成 1 条,红。
    assert.deepEqual(target.evidence, [], '本批刚建出的记录,第二轮重复输出不算第二次出现')
    const dedupe = [...tables.audit.entries()].map(([, a]) => a).find((a) => a.kind === 'extract-dedupe')
    assert.ok(dedupe !== undefined, '走的是去重路径')
    assert.equal(String(dedupe.detail).includes(';reinforce'), false, '同批判定命中时不再补印证')
  } finally {
    await dispose()
  }
})

// ── §16.5.1 拆分保护 / §16.6 清洗 ────────────────────────────────────────────

test('拆分无效:basis 缺失 → 合并成一条,其余正文进 points 并审计 extract-split-invalid', async () => {
  const llm = scriptedLlm([
    round1([
      eventOf({ topic: '改事件模型', content: 'AA-第一条正文', points: [{ text: '甲的补充' }], pendings: ['甲的未决'] }),
      eventOf({ topic: '改注入', content: 'BB-第二条正文', ruleHints: ['乙的习惯'] }),
    ]),
  ])
  const session = fakeSession('s-split', { cwd: '/nonexistent-dir' })
  const { tables, emit, dispose } = bootPlugin({
    services: { llm, timer: {} },
    config: { extractBatchTurns: 1 },
  })
  try {
    await waitBoot(tables)
    for (const e of turnEvents(1, 0, '两段其实是一件事', '好。')) emit('session/event', session, e)
    await waitBatchDone(tables)
    const events = eventsOf(tables)
    assert.equal(events.length, 1, '缺 basis 时不拆:只写一条')
    const merged = events[0]
    assert.equal(merged.content, 'AA-第一条正文')
    assert.deepEqual(merged.points.map((p) => p.text).sort(), ['BB-第二条正文', '甲的补充'], '其余正文进 points')
    // 合并不能顺手扔掉挂在其余事件上的 pendings / ruleHints(§16.10.2:hints 挂在事件上)。
    assert.deepEqual(merged.ruleHints, ['乙的习惯'], '其余事件的 ruleHints 并入本条事件')
    const derived = [...tables.memories.entries()].map(([, m]) => m).filter((m) => m.kind !== 'event')
    assert.deepEqual(derived.map((m) => m.content).sort(), ['甲的未决'], '未决仍单独成记录;律法候选不再由写路径直接建')
    assert.ok(
      [...tables.audit.entries()].some(([, a]) => a.kind === 'extract-split-invalid'),
      '拆分无效要审计',
    )
    // 破坏点:删掉 applySplitGuard 里的合并分支 → 两条事件落库,这里红。
    assert.equal(llm.calls.length, 1, '合并只发生在第一轮内部,不触发第二轮')
  } finally {
    await dispose()
  }
})

test('points:最多 3 条,目录形态/绝对路径的 filePaths 落盘前被过滤,记录 filePaths 取并集', async () => {
  const llm = scriptedLlm([
    round1([
      eventOf({
        topic: '改锚核验',
        content: 'AA-锚路径卫生改了',
        points: [
          { text: '点一', filePaths: ['src/a.js', 'C:\\abs\\x.js', 'docs/'] },
          { text: '点二', filePaths: ['src/b.js', '../escape.js'] },
          { text: '点三' },
          { text: '点四-超出上限应被丢掉' },
        ],
      }),
    ]),
  ])
  const session = fakeSession('s-points', { cwd: '/nonexistent-dir' })
  const { tables, emit, dispose } = bootPlugin({
    services: { llm, timer: {} },
    config: { extractBatchTurns: 1 },
  })
  try {
    await waitBoot(tables)
    for (const e of turnEvents(1, 0, '整理一下 points', '好。')) emit('session/event', session, e)
    await waitBatchDone(tables)
    const [event] = eventsOf(tables)
    assert.equal(event.points.length, 3, 'points 最多 3 条(§16.5.1)')
    assert.deepEqual(event.points.map((p) => p.text), ['点一', '点二', '点三'])
    assert.deepEqual(event.points[0].filePaths, ['src/a.js'], '绝对路径与目录形态被拒,只留相对文件路径')
    assert.deepEqual(event.points[1].filePaths, ['src/b.js'], '.. 逃逸被拒')
    assert.equal(event.points[2].filePaths, undefined, '没有安全路径时不写空数组')
    assert.deepEqual(event.filePaths, ['src/a.js', 'src/b.js'], '记录的 filePaths = points 路径并集')
    const [first] = event.points
    assert.equal(first.text, '点一')
    assert.equal(event.anchorRoot, '/nonexistent-dir', '有 filePaths 时同时记锚根(核验基准)')
  } finally {
    await dispose()
  }
})

test('清洗:没有 topic 的事件整条丢弃并计数 drop.noTopic(§16.5.1;没有归堆键不能聚合也不能判未决)', async () => {
  const llm = scriptedLlm([
    round1([
      eventOf({ topic: '正常事件', content: 'AA-有归堆键的事件' }),
      { content: 'BB-没有 topic 的事件', importance: 6, confidence: 0.9 },
      { topic: '   ', content: 'CC-topic 只有空白的事件', importance: 6, confidence: 0.9 },
    ]),
  ])
  const session = fakeSession('s-notopic', { cwd: '/nonexistent-dir' })
  const fake = bootPlugin({
    services: { llm, timer: {} },
    config: { extractBatchTurns: 1 },
  })
  try {
    await waitBoot(fake.tables)
    for (const e of turnEvents(1, 0, '一条有 topic 两条没有', '好。')) fake.emit('session/event', session, e)
    await waitBatchDone(fake.tables)
    const events = eventsOf(fake.tables)
    assert.deepEqual(events.map((m) => m.content), ['AA-有归堆键的事件'], '没有 topic 的事件不进库')
    // 计数端到端:noteDrop → usage.recordCounters → 3s 防抖落盘。等它落盘,而不是只看内存变量。
    assert.ok(
      await waitFor(() => [...(fake.tables.days?.entries() ?? [])]
        .some(([, row]) => (row?.counters?.['drop.noTopic'] ?? 0) >= 2), { timeoutMs: 6000 }),
      'drop.noTopic 计数要落使用观测(两条:缺 topic / 空白 topic)',
    )
    // 破坏点:把 cleanEvents 里的 topic 判空删掉 → 三条都落库,这里红。
    assert.equal(fake.tables.memories.size, 1, '只落一条事件')
  } finally {
    await fake.dispose()
  }
})

// ── 崩溃重放:A10 批次答卷 ────────────────────────────────────────────────────

test('A10:第二轮写到一半被杀 → 重启按已保存答卷补齐第 3 条,不静默丢弃(§16.5.1)', async () => {
  // 破坏点:把第二轮 done:false 的重放分支改回"只审计、跳过"(旧实现)→ 重启后第 3 条永远不在,红。
  const llm = scriptedLlm([
    round1([
      eventOf({ topic: '改事件模型', content: 'RR-第一件', basis: '两段不共享对象' }),
      eventOf({ topic: '改注入', content: 'RR-第二件' }),
      eventOf({ topic: '改文档', content: 'RR-第三件' }),
    ]),
    round2([eventOf({ topic: '改文档', content: 'RR-第三件的补炼' })]),
  ])
  const fake = bootPlugin({ services: { llm, timer: {} }, config: { extractBatchTurns: 1 } })
  let originalPut
  try {
    await waitBoot(fake.tables)
    originalPut = fake.tables.memories.put
    fake.tables.memories.put = async (id, record) => {
      if (String(record?.content ?? '').includes('RR-第三件的补炼')) throw new Error('simulated r2 crash')
      return originalPut(id, record)
    }
    const session = fakeSession('s-r2-crash', { cwd: '/nonexistent-dir' })
    for (const e of turnEvents(1, 0, '一次报回三件', '好。')) fake.emit('session/event', session, e)
    assert.ok(await waitFor(() => [...fake.tables.outbox.entries()].some(([, o]) => o.status === 'pending')), '第二轮写失败后 outbox 留待重试')
    const r2Row = [...fake.tables.batches.entries()].map(([, row]) => row)
      .find((row) => String(row?.batchKey ?? '').endsWith(':r2'))
    assert.ok(r2Row !== undefined, '第二轮答卷已先落盘')
    assert.equal(JSON.parse(r2Row.payload).done, false, '答卷标记为未完成')
    fake.tables.memories.put = originalPut
    await fake.dispose()

    const replayLlm = fakeLlm(round2([eventOf({ topic: '改文档', content: 'REPLAYED-SHOULD-NOT-BE-USED' })]))
    const fake2 = createFakeCtx({})
    fake2.tables.memories = fake.tables.memories
    fake2.tables.hotbuffer = fake.tables.hotbuffer
    fake2.tables.outbox = fake.tables.outbox
    fake2.tables.audit = fake.tables.audit
    fake2.tables.batches = fake.tables.batches
    fake2.ctx.get = (name) => {
      if (name === 'llm') return replayLlm
      if (name === 'storageDomain') return fake2.fakeStorageDomain
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'test', model: 'test' }) }
      if (name === 'timer') return {}
      return undefined
    }
    apply(fake2.ctx, makeConfig({ extractBatchTurns: 1 }))
    try {
      assert.ok(await waitFor(() => {
        const contents = [...fake2.tables.memories.entries()].map(([, m]) => m.content)
        return contents.includes('RR-第三件的补炼')
      }, { timeoutMs: 5000 }), '重启重放补齐第 3 条')
      const contents = [...fake2.tables.memories.entries()].map(([, m]) => m.content)
      assert.equal(contents.filter((c) => c === 'RR-第三件的补炼').length, 1, '补齐不重复')
      assert.equal(contents.some((c) => c.includes('REPLAYED-SHOULD-NOT-BE-USED')), false, '重放不消费第二次模型输出')
      assert.equal(replayLlm.calls.length, 0, '答卷命中时不再调用 LLM')
      assert.equal(fake2.tables.batches.size, 0, '两轮 payload 完成即删')
    } finally {
      await fake2.dispose()
    }
  } finally {
    // 正常路径已在切到 fake2 前 dispose;这里只在前面断言失败时兜底,避免域句柄泄漏。
    await fake.dispose().catch(() => {})
  }
})


test('A10:批次中途 put 失败后重启补齐剩余事件,已落盘不重复、不消费第二次模型输出', async () => {
  const canned = round1([
    // basis 必须给:两条事件缺依据会被 applySplitGuard 合并成一条,put 只发生一次,
    // 第二次 put 的故障就永远触发不到(这条用例会变成"测了个空")。
    eventOf({ topic: '半批事件', content: 'FACT-ONE', basis: '两段不共享对象' }),
    eventOf({ topic: '半批事件', content: 'FACT-TWO' }),
  ])
  // 重放时故意换措辞:payload 命中就不应再调模型,旧实现会因此写出第三条。
  const cannedReplay = round1([
    eventOf({ topic: '半批事件', content: 'FACT-ONE-REWORDED', basis: '两段不共享对象' }),
    eventOf({ topic: '半批事件', content: 'FACT-TWO-REWORDED' }),
  ])
  const fake = bootPlugin({ services: { llm: fakeLlm(canned), timer: {} }, config: { extractBatchTurns: 1 } })
  let originalPut
  try {
    await waitBoot(fake.tables)
    originalPut = fake.tables.memories.put
    let puts = 0
    fake.tables.memories.put = async (id, record) => {
      puts += 1
      if (puts === 2) throw new Error('simulated disk failure')
      return originalPut(id, record)
    }
    const session = fakeSession('s-half', { cwd: '/nonexistent-dir' })
    for (const e of turnEvents(1, 0, '一次提炼两条事件', '好。')) fake.emit('session/event', session, e)
    assert.ok(await waitFor(() => [...fake.tables.memories.entries()].length === 1), '半批只落一条')
    assert.ok(await waitFor(() => [...fake.tables.outbox.entries()].some(([, o]) => o.status === 'pending')), 'outbox 留待重试')
    assert.ok(fake.tables.batches?.size > 0, 'payload 已先落盘')
    fake.tables.memories.put = originalPut
    await fake.dispose()

    const replayLlm = fakeLlm(cannedReplay)
    const fake2 = createFakeCtx({})
    fake2.tables.memories = fake.tables.memories
    fake2.tables.hotbuffer = fake.tables.hotbuffer
    fake2.tables.outbox = fake.tables.outbox
    fake2.tables.audit = fake.tables.audit
    fake2.tables.batches = fake.tables.batches
    fake2.ctx.get = (name) => {
      if (name === 'llm') return replayLlm
      if (name === 'storageDomain') return fake2.fakeStorageDomain
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'test', model: 'test' }) }
      if (name === 'timer') return {}
      return undefined
    }
    apply(fake2.ctx, makeConfig({ extractBatchTurns: 1 }))
    try {
      assert.ok(await waitFor(() => {
        const contents = [...fake2.tables.memories.entries()].map(([, m]) => m.content)
        return contents.includes('FACT-ONE') && contents.includes('FACT-TWO')
      }, { timeoutMs: 5000 }), '重启重放补齐剩余事件')
      const contents = [...fake2.tables.memories.entries()].map(([, m]) => m.content)
      assert.equal(contents.filter((c) => c === 'FACT-ONE').length, 1, '已落盘不重复')
      assert.equal(contents.some((c) => c.includes('REWORDED')), false, '重放不得消费第二次 LLM 输出')
      assert.equal(replayLlm.calls.length, 0, 'payload 命中时不再调用 LLM')
      assert.equal(fake2.tables.outbox.size, 0, 'outbox 完成')
      assert.equal(fake2.tables.batches.size, 0, 'payload 完成即删')
    } finally {
      await fake2.dispose()
    }
  } finally {
    if (originalPut !== undefined) fake.tables.memories.put = originalPut
    await fake.dispose()
  }
})
