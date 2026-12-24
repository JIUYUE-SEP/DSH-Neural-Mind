/**
 * 分支展示三处中的模型可见两处：自动注入文本 + memory_recall。
 * 来源分支标签来自存储；当前分支标注只在本次实际纳入/返回的记忆带来源分支时出现，
 * 其它情况逐字保持旧文本；标注计入注入预算。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerInjection } from '../lib/inject.js'
import { createRecallTool } from '../lib/tools/recall.js'
import { TurnTracker } from '../lib/turns.js'
import {
  createTestSearch, createFakeCtx, fakeSession, lexicalEmbedder, memoryTable,
  testConfig, turnEvents, withLexVectors,
} from './helpers.mjs'

const embedder = lexicalEmbedder()
const logger = { info: () => {} }
const audit = { write: async () => {} }
const NOW = '2026-12-23T08:00:00.000Z'
const BRANCH_CONTENT = 'deploy staging blue theme checks packaging pipeline'
const PLAIN_CONTENT = 'deploy staging standard release notes packaging pipeline'
const QUERY = 'deploy staging packaging pipeline'

function note({ id, content, branchNames }) {
  return withLexVectors({
    id, kind: 'note', scope: 'workspace', scopeId: '/repo/a', workspaceId: '/repo/a', workspaceLabel: 'a',
    title: content, scopeNote: '测试范围', blocks: [{ id: 'b1', role: 'summary', text: content }], content,
    topic: content, sourceCaptureIds: [], revision: 1, status: 'active', source: 'user', importance: 5, confidence: 0.9,
    eventTime: NOW, createdAt: NOW, updatedAt: NOW, evidence: [], sessionId: 's-source', hidden: false,
    vectorsRevision: 1, ...(branchNames !== undefined ? { branchNames } : {}),
  }, embedder)
}

function hot({ id, content, branchName, sessionId = 's-other' }) {
  return withLexVectors({
    id, sessionId, workspaceId: '/repo/a', workspaceLabel: 'a', turn: 1, startSeq: 1, endSeq: 2, content,
    digested: false, createdAt: NOW, eventTime: NOW, ...(branchName !== undefined ? { branchName } : {}),
  }, embedder)
}

function buildInjection({ notes = [], hotEntries = [], config = {}, branchOf } = {}) {
  const cfg = testConfig({ injectMaxChars: 2000, ...config })
  const turns = new TurnTracker()
  const search = createTestSearch({ cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, embedder, logger, turns })
  for (const item of notes) search.upsertMemory(item)
  for (const item of hotEntries) search.upsertHot(item)
  const fake = createFakeCtx({ services: {} })
  const log = []
  const workspace = { resolve: async () => ({ id: '/repo/a', label: 'a' }), branchOf: branchOf ?? (async () => undefined) }
  const dispose = registerInjection({
    ctx: fake.ctx, cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, search, store: { notes: memoryTable(), hotbuffer: memoryTable() },
    workspace, audit, logger, soul: undefined, profile: undefined, identity: undefined,
    injectionLog: { record: (entry) => log.push(entry) },
  })
  const run = (sessionId, query = QUERY) => fake.runPreStep({
    agent: { session: fakeSession(sessionId, { cwd: '/repo/a' }) },
    messages: [{ id: 'u1', role: 'user', content: [{ type: 'text', text: query }], source: { kind: 'user' } }],
    turn: 1, step: 1,
  })
  const textOf = (decision) => (decision.messages.length > 1
    ? decision.messages.at(-1).content?.map((b) => b.text).join('') ?? ''
    : '')
  return { fake, turns, search, log, run, textOf, dispose }
}

test('自动注入：分支相关笔记显示全部来源分支，并在同块附当前分支；旧无分支笔记逐字不带当前分支', async () => {
  const branchEnv = buildInjection({
    notes: [note({ id: 'n_branch', content: BRANCH_CONTENT, branchNames: ['main', 'feat/x'] })],
    branchOf: async () => 'feat/x',
  })
  const plainEnv = buildInjection({ notes: [note({ id: 'n_plain', content: PLAIN_CONTENT })] })
  try {
    const decision = await branchEnv.run('s-branch-note')
    assert.equal(decision.messages.length, 2)
    const text = branchEnv.textOf(decision)
    assert.match(text, /来源分支：feat\/x、main/, '主题笔记显示来源分支并集')
    assert.match(text, /^当前分支：feat\/x$/m, '实际注入分支相关笔记时在同块标注当前分支')
    assert.equal((text.match(/当前分支：/g) ?? []).length, 1, '多条只标一次（此轮一条）')
    const log = branchEnv.log.find((e) => e.sessionId === 's-branch-note' && e.mode === 'inject')
    assert.equal(log.chars, text.length, '注入日志字符数含来源标签与当前分支标注')
    assert.ok(log.chars > note({ id: 'n_plain', content: PLAIN_CONTENT }).content.length)

    const plain = await plainEnv.run('s-plain-note')
    assert.equal(plain.messages.length, 2)
    const plainText = plainEnv.textOf(plain)
    assert.match(plainText, /deploy staging standard release notes/)
    assert.equal(plainText.includes('当前分支'), false, '注入的记忆与分支无关时不带当前分支标注')
    assert.equal(plainText.includes('来源分支'), false, '旧记录无来源标签不伪造')
    assert.equal(plainEnv.log.find((e) => e.sessionId === 's-plain-note' && e.mode === 'inject').chars, plainText.length)
  } finally {
    branchEnv.dispose()
    plainEnv.dispose()
  }
})

test('自动注入热缓冲：有自身来源分支的 L0 显示来源并触发当前分支标注；detached/未知如实标未检测到', async () => {
  // 热缓冲来自另一个会话，内容与当前分支无关也可被注入；标签来自 L0 保存的写入分支。
  const env = buildInjection({
    hotEntries: [hot({ id: 'hb_branch', content: BRANCH_CONTENT, branchName: 'main' })],
    branchOf: async () => 'fix/working',
  })
  try {
    const decision = await env.run('s-branch-hot')
    assert.equal(decision.messages.length, 2)
    const text = env.textOf(decision)
    assert.match(text, /来源分支：main/)
    assert.match(text, /^当前分支：fix\/working$/m, '当前分支来自实时读取当前目录，不是旧记忆来源 main')
  } finally {
    env.dispose()
  }
  let detached = true
  const envUnknown = buildInjection({
    notes: [note({ id: 'n_branch_unknown', content: BRANCH_CONTENT, branchNames: ['main'] })],
    branchOf: async () => { if (detached) { detached = false; return undefined } return 'should-not-be-used' },
  })
  try {
    const text = envUnknown.textOf(await envUnknown.run('s-branch-detached'))
    assert.match(text, /来源分支：main/)
    assert.match(text, /当前分支：未检测到/, '当前无分支时如实说明未检测到，不拿记忆来源冒充')
    assert.doesNotMatch(text, /当前分支：should-not-be-used/)
  } finally {
    envUnknown.dispose()
  }
})

test('条件标注与预算：先为标注预留再选整篇/节选，放得下时保留节选正文；标注计入上限、预算差 1 字符不超限', async () => {
  const longDetail = '补充实现细节与回滚步骤。'.repeat(40)
  const branchNote = withLexVectors({
    ...note({ id: 'n_budget_branch', content: BRANCH_CONTENT, branchNames: ['feat/budget'] }),
    title: '部署预算',
    blocks: [
      { id: 'b1', role: 'summary', text: `${BRANCH_CONTENT}。` },
      { id: 'b2', role: 'detail', text: longDetail },
    ],
    content: `【部署预算】\n范围：测试范围\n${BRANCH_CONTENT}。\n${longDetail}`,
  }, embedder)
  const roomy = buildInjection({ notes: [branchNote], branchOf: async () => 'feat/budget' })
  let fullText
  try {
    const decision = await roomy.run('s-budget-full')
    fullText = roomy.textOf(decision)
    assert.match(fullText, /当前分支：feat\/budget/)
    assert.equal(fullText.includes('（节选）'), false, '预算充足时与旧行为一致，整篇注入并带来源/当前分支标签')
    assert.ok(fullText.includes(longDetail))
  } finally {
    roomy.dispose()
  }
  // 只差 1 字符容不下整篇：预算先扣标注后应选择更短的节选，保留当前结论与标题而非整条丢弃。
  const compactGap = buildInjection({ notes: [branchNote], branchOf: async () => 'feat/budget', config: { injectMaxChars: fullText.length - 1 } })
  let excerptText
  try {
    const decision = await compactGap.run('s-budget-compact')
    excerptText = compactGap.textOf(decision)
    assert.equal(decision.messages.length, 2, '整篇+标注放不下但节选+标注放得下时仍注入分支笔记')
    assert.ok(excerptText.includes('（节选）'))
    assert.ok(excerptText.includes(BRANCH_CONTENT), '保留标题/范围/当前结论正文')
    assert.ok(excerptText.includes('来源分支：feat/budget') && excerptText.includes('当前分支：feat/budget'), '节选仍带来源分支和条件当前分支标注')
    assert.ok(excerptText.length <= fullText.length - 1, '不因标注超出本轮上限')
    assert.equal(compactGap.log.find((e) => e.sessionId === 's-budget-compact' && e.mode === 'inject')?.chars, excerptText.length, '日志字符数包含节选上的标注')
  } finally {
    compactGap.dispose()
  }
  assert.ok(excerptText.length + 100 < fullText.length, '夹具确实使节选明显短于整篇')
  const exact = buildInjection({ notes: [branchNote], branchOf: async () => 'feat/budget', config: { injectMaxChars: excerptText.length } })
  const short = buildInjection({ notes: [branchNote], branchOf: async () => 'feat/budget', config: { injectMaxChars: excerptText.length - 1 } })
  try {
    const exactText = exact.textOf(await exact.run('s-budget-exact'))
    assert.equal(exactText, excerptText, '恰好容纳节选正文+来源标签+当前分支标注时允许注入')
    assert.equal(exact.log.find((e) => e.sessionId === 's-budget-exact' && e.mode === 'inject')?.chars, excerptText.length)
    const shortDecision = await short.run('s-budget-short')
    assert.equal(shortDecision.messages.length, 1, '少 1 字符连节选+标注也放不下时按预算舍弃候选，不静默去掉标注或超限')
    assert.equal(short.textOf(shortDecision).includes('当前分支'), false)
    assert.equal(short.log.some((e) => e.sessionId === 's-budget-short' && e.mode === 'inject'), false)
  } finally {
    exact.dispose()
    short.dispose()
  }

  // 已说过的分支笔记被上下文重复保护拦掉，没有任何实际注入 → 不应只发一条孤立的当前分支标注。
  const filtered = buildInjection({ notes: [note({ id: 'n_filter_branch', content: BRANCH_CONTENT, branchNames: ['feat/budget'] })], branchOf: async () => 'feat/budget' })
  try {
    for (const event of turnEvents(1, 0, '我们约定部署检查流程', `好的，我们约定：${BRANCH_CONTENT}。`)) {
      filtered.turns.onEvent(fakeSession('s-budget-filtered', { cwd: '/repo/a' }), event)
    }
    const decision = await filtered.run('s-budget-filtered')
    assert.equal(decision.messages.length, 1)
    assert.equal(filtered.textOf(decision).includes('当前分支'), false, '候选全被过滤时不发当前分支标注')
  } finally {
    filtered.dispose()
  }
})

test('多行注入预算：行间换行与当前分支标注都计入上限，两篇恰好容纳、少 1 字符只纳入第一篇且不超限', async () => {
  const notes = [
    note({ id: 'n_multi_branch', content: BRANCH_CONTENT, branchNames: ['feat/multi'] }),
    note({ id: 'n_multi_plain', content: PLAIN_CONTENT }),
  ]
  const branchOf = async () => 'feat/multi'
  const roomy = buildInjection({ notes, branchOf })
  let fullText
  try {
    const decision = await roomy.run('s-multi-roomy')
    assert.equal(decision.messages.length, 2)
    fullText = roomy.textOf(decision)
    assert.ok(fullText.includes('blue theme') && fullText.includes('standard release notes'), '两篇不同来源命中都纳入')
    assert.equal((fullText.match(/^- /gm) ?? []).length, 2, '两行之间有一个额外换行')
    assert.match(fullText, /^当前分支：feat\/multi$/m)
  } finally {
    roomy.dispose()
  }
  const exact = buildInjection({ notes, branchOf, config: { injectMaxChars: fullText.length } })
  const tight = buildInjection({ notes, branchOf, config: { injectMaxChars: fullText.length - 1 } })
  try {
    const exactDecision = await exact.run('s-multi-exact')
    const exactText = exact.textOf(exactDecision)
    assert.equal(exactDecision.messages.length, 2)
    assert.equal(exactText, fullText, '字符上限恰好等于两行+标注最终文本时两篇都能注入')
    assert.equal(exactText.length, fullText.length)
    assert.equal(exact.log.find((e) => e.sessionId === 's-multi-exact' && e.mode === 'inject')?.chars, exactText.length, '日志 chars 等于实际最终文本长度')

    const tightDecision = await tight.run('s-multi-tight')
    const tightText = tight.textOf(tightDecision)
    assert.equal(tightDecision.messages.length, 2, '差 1 字符仍可纳入第一篇及标注')
    assert.ok(tightText.length <= fullText.length - 1, '最终注入文本严格不超过上限，不因漏计行间换行超出 1 字')
    assert.ok(tightText.includes('blue theme') && tightText.includes('当前分支：feat/multi'))
    assert.equal(tightText.includes('standard release notes'), false, '第二篇放不下时按既有预算舍弃')
    assert.equal(tight.log.find((e) => e.sessionId === 's-multi-tight' && e.mode === 'inject')?.chars, tightText.length)
  } finally {
    exact.dispose()
    tight.dispose()
  }
})

test('memory_recall：分支相关命中带来源分支与当前分支；普通/旧命中不带当前分支；按 id 展开沿用同一规则', async () => {
  const cfg = testConfig({ injectMaxChars: 2000 })
  const rankCfg = { ...cfg.decay, ...cfg.scoring }
  const search = createTestSearch({ cfg, rankCfg, embedder, logger, turns: new TurnTracker() })
  const notesTable = memoryTable()
  const hotTable = memoryTable()
  const branchNoteId = 'n_abcdef0123456789abcd'
  const hotId = 'hb_00000000-0000-4000-8000-000000000001'
  const branchNote = note({ id: branchNoteId, content: BRANCH_CONTENT, branchNames: ['main', 'feat/recall'] })
  const plainNote = note({ id: 'n_recall_plain', content: PLAIN_CONTENT })
  for (const item of [branchNote, plainNote]) {
    search.upsertMemory(item)
    await notesTable.put(item.id, item)
  }
  let currentBranch = 'feat/recall'
  const tool = createRecallTool({
    ctx: { get: () => undefined }, cfg, rankCfg, search, store: { notes: notesTable, hotbuffer: hotTable },
    workspace: { resolve: async () => ({ id: '/repo/a', label: 'a' }), branchOf: async () => currentBranch },
    audit, usage: undefined, logger, ops: { expandOriginal: async () => undefined },
    isDisabledHere: () => false, disabledText: '',
  })
  const exec = { agent: { session: fakeSession('s-recall', { cwd: '/repo/a' }) } }
  const onlyBranch = await tool.execute({ query: 'deploy staging blue theme checks packaging pipeline' }, exec)
  assert.ok(onlyBranch.text.includes(`[${branchNoteId}]`))
  assert.match(onlyBranch.text, /来源分支：feat\/recall、main/)
  assert.match(onlyBranch.text, /^当前分支：feat\/recall$/m, '召回结果有分支相关命中时附带当前分支')
  const onlyPlain = await tool.execute({ query: 'deploy staging standard release notes packaging pipeline', limit: 1 }, exec)
  assert.match(onlyPlain.text, /\[n_recall_plain\]/)
  assert.equal(onlyPlain.text.includes('当前分支'), false, '返回的旧笔记无分支信息，不附当前分支')
  assert.equal(onlyPlain.text.includes('来源分支'), false)
  const expanded = await tool.execute({ query: branchNoteId }, exec)
  assert.match(expanded.text, /来源分支：feat\/recall、main/)
  assert.match(expanded.text, /^当前分支：feat\/recall$/m)
  currentBranch = undefined
  const detached = await tool.execute({ query: branchNoteId }, exec)
  assert.match(detached.text, /当前分支：未检测到/)
  // 原始热缓冲带自身分支时，召回同样显示来源并附当前分支。
  await hotTable.put(hotId, hot({ id: hotId, content: PLAIN_CONTENT, branchName: 'main', sessionId: 's-other' }))
  currentBranch = 'fix/active'
  const hotExpand = await tool.execute({ query: hotId }, { agent: { session: fakeSession('s-recall', { cwd: '/repo/a' }) } })
  assert.match(hotExpand.text, /来源分支：main/)
  assert.match(hotExpand.text, /^当前分支：fix\/active$/m)
})
