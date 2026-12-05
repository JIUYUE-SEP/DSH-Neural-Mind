import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { apply } from '../lib/index.js'
import {
  createFakeCtx,
  fakeLlm,
  fakeSession,
  fakeToolsService,
  semanticSearchConfig,
  startLexicalEmbedEndpoint,
  turnEvents,
  waitFor,
} from './helpers.mjs'
import { bootPlugin, makeConfig } from './pipeline-helpers.mjs'
import { DEFAULT_SENSITIVE_KEYWORDS } from '../lib/text.js'

/** 向量路测试端点(2026-11-24:注入/召回都先要向量路可用)。 */
const embedEndpoint = await startLexicalEmbedEndpoint()
after(() => embedEndpoint.close())

/**
 * 本文件的检索路径都要走向量路:注入路径 pre-step 先过 `vectorReady()`,false 时整轮跳过。
 * 夹具池子很小、词袋向量对中文的 cos 常低于注入闸门默认线 0.55,显式关掉闸门,
 * 把被测对象收敛到治理行为本身(闸门由 search.test.mjs 覆盖)。
 */
function vectorConfig(over = {}) {
  return makeConfig({
    semanticSearch: semanticSearchConfig(embedEndpoint, { apiKeyOptional: true }),
    relevanceGate: { enabled: false },
    ...over,
  })
}

/** 一条 §16.5.1 形状的事件(治理用例只关心正文/派生项)。 */
function eventOf({ topic = '治理用例', content, importance = 6, confidence = 0.9, points, pendings, ruleHints }) {
  return {
    topic,
    content,
    importance,
    confidence,
    ...(points === undefined ? {} : { points }),
    ...(pendings === undefined ? {} : { pendings }),
    ...(ruleHints === undefined ? {} : { ruleHints }),
  }
}

test('A6:hard forget 只级联匹配的 L0,不误伤无关回合', async () => {
  const fake = createFakeCtx({})
  fake.ctx.get = (name) => {
    if (name === 'tools') return fakeToolsService(fake.tools)
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'timer') return {}
    return undefined
  }
  apply(fake.ctx, vectorConfig({ extractEnabled: false }))
  try {
    assert.ok(await waitFor(() => fake.tools.has('memory_remember')), 'boot')
    const session = fakeSession('s-cascade', { cwd: '/nonexistent-dir' })
    const agent = { session }
    for (const e of turnEvents(1, 0, '要彻底忘掉的 gamma', '收到')) fake.emit('session/event', session, e)
    for (const e of turnEvents(2, 10, '无关的 alpha 内容', '好的')) fake.emit('session/event', session, e)
    assert.ok(await waitFor(() => (fake.tables.hotbuffer?.size ?? 0) >= 2), '两条 L0')
    const remembered = await fake.tools.get('memory_remember').execute({ content: '要彻底忘掉的 gamma', confirm: true }, { agent })
    const id = remembered.text.match(/m_[0-9a-f-]{36}/)?.[0]
    assert.ok(id !== undefined)
    await fake.tools.get('memory_forget').execute({ id, hard: true }, { agent })
    const entries = [...fake.tables.hotbuffer.entries()].map(([, e]) => e)
    const related = entries.find((e) => e.content.includes('gamma'))
    const unrelated = entries.find((e) => e.content.includes('alpha'))
    assert.equal(related?.hidden, true, '匹配的 L0 被隐藏')
    assert.notEqual(unrelated?.hidden, true, '无关 L0 不被隐藏')
  } finally {
    await fake.dispose()
  }
})

test('A9:hard forget L0 会终止待提炼 outbox,不再复活成 L2', async () => {
  const fake = createFakeCtx({})
  fake.ctx.get = (name) => {
    if (name === 'tools') return fakeToolsService(fake.tools)
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'timer') return {}
    return undefined
  }
  apply(fake.ctx, makeConfig({ extractEnabled: true }))
  try {
    assert.ok(await waitFor(() => fake.tools.has('memory_remember')), 'boot')
    const session = fakeSession('s-hidden-outbox', { cwd: '/nonexistent-dir' })
    for (const e of turnEvents(1, 0, 'RESURRECT-SECRET 要彻底消失', '收到')) fake.emit('session/event', session, e)
    assert.ok(await waitFor(() => (fake.tables.outbox?.size ?? 0) === 1, { timeoutMs: 3000 }), 'outbox 已登记')
    const hot = [...fake.tables.hotbuffer.entries()][0]?.[1]
    assert.ok(hot !== undefined)
    await fake.tools.get('memory_forget').execute({ id: hot.id, hard: true }, { agent: { session } })
    assert.equal(fake.tables.hotbuffer.get(hot.id).hidden, true, 'L0 已隐藏')
    const outboxItem = [...fake.tables.outbox.entries()][0]?.[1]
    assert.equal(outboxItem.status, 'skipped', '待提炼 outbox 被终止,不会复活')
  } finally {
    await fake.dispose()
  }
})

test('forget:id 直接归档;hard 级联 hidden;query 只回显不执行(§4.3)', async () => {
  const fake = createFakeCtx({})
  fake.ctx.get = (name) => {
    if (name === 'tools') return fakeToolsService(fake.tools)
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'timer') return {}
    return undefined
  }
  apply(fake.ctx, vectorConfig({ extractEnabled: false }))
  try {
    assert.ok(await waitFor(() => fake.tools.has('memory_forget')))
    const remember = fake.tools.get('memory_remember')
    const forget = fake.tools.get('memory_forget')
    const agent = { session: fakeSession('s11', {}) }
    await remember.execute({ content: '用户讨厌 emoji', confirm: true }, { agent })
    const id = [...fake.tables.memories.keys()][0]

    const probe = await forget.execute({ query: 'emoji' }, { agent })
    assert.ok(probe.text.includes('尚未执行'), 'query 模式不执行')
    assert.ok(probe.text.includes(id))
    // 文案之外还要看状态:query 分支真把记录归档的话,后面 id 路径仍会走到 archived/hidden,
    // 只查文本("尚未执行")发现不了这个副作用。
    assert.equal(fake.tables.memories.get(id).status, 'active', 'query 预览不得改动记录')
    assert.notEqual(fake.tables.memories.get(id).hidden, true, 'query 预览不得屏蔽记录')

    const done = await forget.execute({ id, hard: true }, { agent })
    assert.ok(done.text.includes('hidden'), done.text)
    const record = fake.tables.memories.get(id)
    assert.equal(record.status, 'archived')
    assert.equal(record.hidden, true, 'hard 追加全域屏蔽')
  } finally {
    await fake.dispose()
  }
})

test('hard 屏蔽:审计里的正文摘要被就地打码,操作记录保留(M5)', async () => {
  const fake = createFakeCtx({})
  fake.ctx.get = (name) => {
    if (name === 'tools') return fakeToolsService(fake.tools)
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'timer') return {}
    return undefined
  }
  apply(fake.ctx, vectorConfig({ extractEnabled: false }))
  try {
    assert.ok(await waitFor(() => fake.tools.has('memory_remember')), '工具已注册')
    const agent = { session: fakeSession('s-hard', {}) }
    await fake.tools.get('memory_remember').execute({ content: '一条要被彻底抹掉的私密内容', confirm: true }, { agent })
    const id = [...fake.tables.memories.entries()][0][0]

    // 先普通归档:这条审计会带正文摘要 + id
    await fake.tools.get('memory_forget').execute({ id }, { agent })
    const before = [...fake.tables.audit.entries()].map(([, a]) => a)
    assert.ok(before.some((a) => a.detail.includes('私密内容')), '归档审计里确实带了正文')

    // 再 hard 屏蔽:匹配的审计应被就地打码,且新行的审计不再带正文
    await fake.tools.get('memory_forget').execute({ id, hard: true }, { agent })
    const after = [...fake.tables.audit.entries()].map(([, a]) => a)
    assert.equal(after.some((a) => a.detail.includes('私密内容')), false, '审计里不再有该正文')
    assert.ok(after.some((a) => a.kind === 'forget-hard-redacted'), '打码动作本身留痕')
    assert.ok(after.some((a) => a.kind === 'forget-hard' && a.detail.includes(id)), '操作记录仍在(id 可查)')
    assert.equal(fake.tables.memories.get(id).hidden, true, '记忆已 hidden')
  } finally {
    await fake.dispose()
  }
})

test('L0 初筛覆盖 thinking:思考块里的敏感内容也标 sensitive(§2/§3.1;R4 起需显式开词表)', async () => {
  const session = fakeSession('s-think', { cwd: '/nonexistent-dir' })
  // R4(0.6.6)起自动初筛默认关(sensitiveKeywords 默认空):本用例锁的是"机制本身",
  // 显式传入预设词表,不依赖默认值。
  const { ctx, tables, emit, dispose } = bootPlugin({
    config: { extractEnabled: false, sensitiveKeywords: DEFAULT_SENSITIVE_KEYWORDS },
  })
  try {
    const events = [
      { type: 'turn/start', seq: 0, time: Date.now(), data: { turn: 1 } },
      {
        type: 'user/message', seq: 1, time: Date.now(),
        data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '帮我看下这个函数' }], source: { kind: 'user' } },
      },
      {
        type: 'assistant/message', seq: 2, time: Date.now(),
        data: {
          turn: 1,
          step: 1,
          message: {
            id: 'a1',
            role: 'assistant',
            content: [
              { type: 'reasoning', text: '用户最近情绪很低落,还提到失眠,先别追问细节。' },
              { type: 'text', text: '这个函数的问题在返回值。' },
            ],
            source: { kind: 'model', provider: 'p', model: 'm' },
          },
          stream: [],
        },
      },
      { type: 'turn/end', seq: 3, time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } },
    ]
    for (const e of events) emit('session/event', session, e)
    assert.ok(await waitFor(() => tables.hotbuffer?.size > 0), '热缓冲落盘')
    const entry = [...tables.hotbuffer.entries()][0][1]
    // 前置:可见正文里没有敏感词,敏感信号只存在于思考块
    assert.ok(!/失眠|情绪/.test(entry.content), '可见正文不含敏感词')
    assert.ok(/失眠/.test(entry.thinking ?? ''), '思考块确实落盘了')
    // 回归:旧实现只对 content 做初筛,thinking 里的敏感内容会绕过 §5.4 的跨域硬过滤
    assert.equal(entry.sensitive, true, 'thinking 命中敏感词也要标记')
  } finally {
    await dispose()
  }
})

test('R4(0.6.6):默认配置下技术文本不被标 sensitive(emo/NDA/诊断误伤回归)', async () => {
  // 证据见 docs/legacy/REVIEW.md R4:本机 5/5 条 L0 被"包含就算"的初筛误标——
  // emo⊂memory、NDA⊂standard/descendant、诊断⊂诊断卡;默认开着 sensitiveNoCross,
  // 技术记忆于是失去跨工作区带入资格。R4 决定默认不做自动标记。
  const session = fakeSession('s-r4', { cwd: '/nonexistent-dir' })
  const { ctx, tables, emit, dispose } = bootPlugin({ config: { extractEnabled: false } })
  try {
    const events = turnEvents(
      1, 0,
      '看下 memory 插件里的 standard 诊断卡实现',
      '这段是 descendant 里提到的 NDA 段落,和 memory 模块无关。',
    )
    for (const e of events) emit('session/event', session, e)
    assert.ok(await waitFor(() => tables.hotbuffer?.size > 0), '热缓冲落盘')
    const entry = [...tables.hotbuffer.entries()][0][1]
    assert.match(entry.content, /memory/, '正文确实含旧词表里的技术词(memory/emo)')
    assert.match(entry.content, /standard/, '正文确实含旧词表里的技术词(standard/NDA)')
    assert.equal(entry.sensitive, undefined, '默认不再自动标 sensitive(R4)')
  } finally {
    await dispose()
  }
})

// ── §16.7 关系机制全退役(B5=a)──────────────────────────────────────────────

test('关系退役:提炼输出里的 relations 段被忽略——不写 challenge、不写 supersededBy,旧记录证据不变', async () => {
  const oldAt = '2026-09-10T10:00:00+08:00'
  // 旧版模型还会吐 relations:新解析器必须**忽略**它,不能把"取代/争议"写回记录。
  const canned = JSON.stringify({
    episode: null,
    facts: [],
    lessons: [],
    events: [eventOf({ topic: '换依赖管理器', content: '项目改用 yarn 管理依赖' })],
    relations: [
      { factIndex: 0, targetId: 'm_retired_old', type: 'contradict', note: '改口' },
      { factIndex: 0, targetId: 'm_retired_old', type: 'dispute', note: '两派' },
    ],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const fake = bootPlugin({
    services: { llm: fakeLlm(canned), timer: {} },
    config: vectorConfig({ extractBatchTurns: 1 }),
    seed: [['m_retired_old', {
      id: 'm_retired_old', content: '项目用 pnpm 管理依赖', kind: 'event', source: 'user', entity: 'web',
      topic: '选依赖管理器',
      importance: 6, confidence: 0.9, eventTime: oldAt,
      workspaceId: '/nonexistent-dir', sessionId: 's-retired', evidence: [], status: 'active', createdAt: oldAt,
    }]],
  })
  try {
    assert.ok(await waitFor(() => fake.tables.outbox !== undefined), 'boot')
    const session = fakeSession('s-retired', { cwd: '/nonexistent-dir' })
    for (const e of turnEvents(1, 0, '项目依赖改用 yarn 了', '好的,记下了。')) fake.emit('session/event', session, e)
    assert.ok(await waitFor(() => [...fake.tables.memories.entries()].some(([, m]) => m.content.includes('改用 yarn'))), '事件照常落盘')
    // 等批次收尾(关系处理若存在会在这之后写证据)
    assert.ok(await waitFor(() => [...fake.tables.audit.entries()].some(([, a]) => a.kind === 'extract-batch-done')), '批次完成')
    await new Promise((resolve) => setTimeout(resolve, 120))

    const old = fake.tables.memories.get('m_retired_old')
    assert.deepEqual(old.evidence, [], '旧事件的证据账不被关系机制改写(challenge 停写)')
    assert.equal(Object.hasOwn(old, 'supersededBy'), false, 'supersededBy 字段已删除,不能被重新写回')
    assert.equal(old.status, 'active', '旧事件不因"被取代"而退场(旧的自然沉下去)')
    const allEvidence = [...fake.tables.memories.entries()].flatMap(([, m]) => m.evidence ?? [])
    assert.equal(allEvidence.some((ev) => ev.kind === 'challenge'), false, '任何记录都不再出现 challenge 证据')
    // 破坏点:恢复关系写回 → 出现 relation-* 审计 / challenge 证据,这两条立刻红。
    const relationAudits = [...fake.tables.audit.entries()].filter(([, a]) => String(a.kind).startsWith('relation'))
    assert.deepEqual(relationAudits, [], `关系审计已整段退役: ${JSON.stringify(relationAudits.map(([, a]) => a.kind))}`)
    const created = [...fake.tables.memories.entries()].map(([, m]) => m).find((m) => m.content.includes('改用 yarn'))
    assert.equal(created.kind, 'event')
    assert.deepEqual(created.evidence, [], '新事件也不写 challenge')
  } finally {
    await fake.dispose()
  }
})

test('关系退役:两个关系模块已删除,lib 里没有残留 import(§16.15)', async () => {
  const libDir = fileURLToPath(new URL('../lib/', import.meta.url))
  assert.equal(existsSync(`${libDir}relation.js`), false, 'lib/relation.js 应删除')
  assert.equal(existsSync(`${libDir}extract-relations.js`), false, 'lib/extract-relations.js 应删除')
  // 破坏点:任何一处 `import … from './relation.js'` 都能让整代插件在加载期炸;
  // 门禁之外再留一条零依赖的静态断言(测试自己也不许 import 它们)。
  const offenders = []
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = `${dir}${entry.name}`
      if (entry.isDirectory()) { await walk(`${full}/`); continue }
      if (!entry.name.endsWith('.js')) continue
      const text = await readFile(full, 'utf8')
      if (/['"][^'"]*(?:extract-)?relations?\.js['"]/.test(text)) offenders.push(full)
    }
  }
  await walk(libDir)
  assert.deepEqual(offenders, [], `还有文件在引用已删除的关系模块: ${JSON.stringify(offenders)}`)
})

// ── §16.6 / §16.10.2:派生项治理 ──────────────────────────────────────────────

test('派生项:未决进检索语料(active);ruleHints 只挂在事件上,写路径不直接建律法记录', async () => {
  const toolMap = new Map()
  const pendingText = '还没定:要不要锁 pnpm 的版本'
  const ruleText = '动手前先给方案确认'
  const canned = JSON.stringify({
    events: [eventOf({
      topic: '选依赖管理器',
      content: '项目统一使用 pnpm 管理依赖',
      pendings: [pendingText],
      ruleHints: [ruleText],
    })],
    soulSignal: null,
    soulContent: null,
    soulSummary: null,
  })
  const fake = bootPlugin({
    services: { llm: fakeLlm(canned), timer: {}, tools: fakeToolsService(toolMap) },
    config: vectorConfig({ extractBatchTurns: 1 }),
  })
  try {
    assert.ok(await waitFor(() => toolMap.has('memory_recall')), 'boot')
    const session = fakeSession('s-derived', { cwd: '/nonexistent-dir' })
    for (const e of turnEvents(1, 0, '依赖定下来了吗', '先用 pnpm,版本还没定。')) fake.emit('session/event', session, e)
    assert.ok(
      await waitFor(() => [...fake.tables.memories.entries()]
        .some(([, m]) => m.kind === 'event' && Array.isArray(m.ruleHints) && m.ruleHints.includes(ruleText))),
      'ruleHints 挂在事件上',
    )

    const rows = [...fake.tables.memories.entries()].map(([, m]) => m)
    const pending = rows.find((m) => m.kind === 'pending')
    const event = rows.find((m) => m.kind === 'event')
    assert.equal(event?.ruleHints?.[0], ruleText)
    assert.equal(rows.some((m) => m.kind === 'rule'), false,
      '写路径不直接建律法记录:同一 hint 出现 ≥2 次才由整理层建候选(§16.10.2)')
    assert.equal(pending?.content, pendingText)
    assert.equal(pending?.status, 'active', '未决照常 active(单独成段由注入侧负责)')
    assert.equal(pending?.topic, '选依赖管理器', '未决继承事件 topic(判定"定了没"的前提)')

    const pendingRecall = await toolMap.get('memory_recall').execute({ query: pendingText }, { agent: { session } })
    assert.ok(String(pendingRecall.text).includes(pendingText), `未决应能被召回: ${pendingRecall.text}`)
  } finally {
    await fake.dispose()
  }
})
