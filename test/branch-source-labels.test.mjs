/**
 * 来源分支标签与当前分支软优先：
 *  - 分支读取独立于工作区身份缓存，切换分支立即可见；非 git/detached/异常不阻断且不留假分支。
 *  - L0/outbox/capture/note 可选字段落盘与汇总；旧记录缺省；异常值过滤；重复投递/孤儿不回填当前分支。
 *  - 排序只在同工作区主题笔记来源含当前分支时乘 1.05，不硬过滤、不绕过最小阈值。
 *  - 自动注入与召回展示来源分支；仅当实际给出的记忆含分支信息时附当前分支标注并计入预算。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BRANCH_NAME_MAX_CHARS, NOTE_BRANCH_NAMES_MAX, DOMAIN_VERSION, NOTES_DOMAIN_VERSION,
  hotEntry, outboxItem, noteRecord, captureRecord, noteBatchRecord, domainSpec, notesDomainSpec,
} from '../lib/schema.js'
import {
  createWorkspaceResolver, mergeBranchNames, normalizeBranchName, normalizeBranchNames, workspaceFromStoredL0,
} from '../lib/workspace.js'
import { createHotBuffer } from '../lib/hotbuffer.js'
import { createOutbox } from '../lib/outbox.js'
import { createNoteCapture } from '../lib/notes-capture.js'
import { createNoteCurator } from '../lib/notes-curate.js'
import { composeNoteContent } from '../lib/notes-common.js'
import { computeFinalScore, BRANCH_BOOST_FACTOR } from '../lib/rank.js'
import { TurnTracker } from '../lib/turns.js'
import { createRememberTool } from '../lib/tools/remember.js'
import { formatBranchName } from '../lib/branch-display.js'
import { openStore } from '../lib/store.js'
import {
  createTestSearch, fakeSession, lexicalEmbedder, lexicalVector,
  memoryTable, testConfig, withLexVectors, waitFor,
} from './helpers.mjs'

const embedder = lexicalEmbedder()
const logger = { info: () => {} }
const audit = { write: async () => {} }
const NOW = '2026-12-23T08:00:00.000Z'

function pkgOf(turn, over = {}) {
  return {
    sessionId: 's-branch', turn, startSeq: turn * 10, endSeq: turn * 10 + 3, cwd: '/repo/a',
    userTexts: ['用户问题'], assistantTexts: ['助手回答'], toolCalls: [], thinkingTexts: [], truncated: false, ...over,
  }
}

function noteOf(over = {}) {
  const ws = over.workspaceId ?? '/repo/a'
  return {
    id: over.id ?? 'n_1', kind: 'note', scope: 'workspace', scopeId: ws, workspaceId: ws, workspaceLabel: 'a',
    title: over.title ?? '主题', scopeNote: '测试范围', blocks: [{ id: 'b1', role: 'summary', text: over.content ?? '正文内容' }],
    content: over.content ?? '正文内容', topic: over.title ?? '主题', sourceCaptureIds: [], revision: 1, status: 'active',
    source: 'user', importance: 5, confidence: 0.9, eventTime: NOW, createdAt: NOW, updatedAt: NOW, evidence: [],
    sessionId: 's-source', hidden: false, vectorsRevision: 1, ...over,
  }
}

test('分支解析实时反映 checkout，不进工作区身份缓存；归一/合并有界且不把 HEAD/控制字符当分支', async () => {
  let active = 'feat/first'
  let mode = 'branch'
  const calls = []
  const git = async (args, cwd) => {
    calls.push(`${cwd}:${args.join(' ')}`)
    if (args[0] === 'symbolic-ref') {
      if (mode === 'error') throw new Error('not a git repository / detached')
      return active
    }
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return '/repo/a'
    if (args[0] === 'rev-parse' && args[1] === '--git-common-dir') return '/repo/a/.git'
    throw new Error(`unexpected git ${args.join(' ')}`)
  }
  const resolver = createWorkspaceResolver({ git })
  assert.equal(await resolver.branchOf('/repo/a'), 'feat/first', '实时读取当前分支')
  active = ' fix/second '
  assert.equal(await resolver.branchOf('/repo/a'), 'fix/second', '同一 cwd 切换分支后立即读到新值（首尾空白归一）')
  assert.equal(calls.filter((call) => call.includes('symbolic-ref --quiet --short HEAD')).length, 2)
  // 工作区身份仍可缓存；分支不属于该身份对象且不受其缓存影响。
  const ws1 = await resolver.resolve('/repo/a')
  active = 'feat/third'
  const ws2 = await resolver.resolve('/repo/a')
  assert.equal(ws2, ws1, '工作区身份照旧缓存')
  assert.equal(Object.hasOwn(ws1, 'branchName'), false, '缓存身份不带会陈旧的分支字段')
  assert.equal(await resolver.branchOf('/repo/a'), 'feat/third', '解析仍为最新分支')

  mode = 'error'
  assert.equal(await resolver.branchOf('/repo/a'), undefined, 'detached/非 git/命令失败静默 undefined')
  mode = 'branch'
  for (const bad of ['HEAD', '', '   ', 'feature/line\nbreak', 'feature/\tbad', 'feat/\u2028separator', 'feat/\u0085next', 'feat/\u2029para', 'feat/\u202eexe', 'feat/\u2066iso\u2069', 'x'.repeat(BRANCH_NAME_MAX_CHARS + 1)]) {
    active = bad
    assert.equal(await resolver.branchOf('/repo/a'), undefined, `异常分支名被拒绝: ${JSON.stringify(bad.slice(0, 24))}`)
  }
  active = 'feature/中文-分支'
  assert.equal(await resolver.branchOf('/repo/a'), 'feature/中文-分支', '保留合法非 ASCII 分支名原文')
  assert.equal(await resolver.branchOf(''), undefined)
  assert.equal(await resolver.branchOf(undefined), undefined)
  assert.equal(calls.some((call) => call.startsWith(':<')), false, '空 cwd 不调用 git')

  assert.equal(normalizeBranchName('  feature/x  '), 'feature/x')
  assert.equal(formatBranchName('feat/\u2028x\u0085y\u2029z'), 'feat/ x y z', '展示层也会把旧/异常存储中的 Unicode 行分隔符折叠为空格')
  assert.equal(formatBranchName('feat/\u202eEXE\u2066x'), 'feat/\uFFFDEXE\uFFFDx', '旧/异常存储中的双向文本控制符被替换为可见占位，不原样展示')
  assert.equal(normalizeBranchName(42), undefined)
  assert.deepEqual(mergeBranchNames(['main', 'fix/x', 'main', ''], undefined, ['feat/a', 'HEAD']), ['feat/a', 'fix/x', 'main'])
  const many = Array.from({ length: 90 }, (_, i) => `b-${String(i).padStart(2, '0')}`)
  assert.deepEqual(normalizeBranchNames(many), many.slice(0, NOTE_BRANCH_NAMES_MAX), '稳定排序并封顶')
})

test('schema 升版与写入链：主域 v8、纪要域 v5 兼容 v4；L0/outbox/孤儿保留原分支，异常与旧记录省略', async () => {
  assert.equal(DOMAIN_VERSION, 8)
  assert.deepEqual(domainSpec().compatibleVersions, [1, 2, 3, 4, 5, 6, 7])
  assert.equal(NOTES_DOMAIN_VERSION, 5)
  assert.deepEqual(notesDomainSpec().compatibleVersions, [4])
  const hotBase = { id: 'hb_s', sessionId: 's', workspaceId: '/a', turn: 1, startSeq: 1, endSeq: 2, content: 'x', digested: false, createdAt: NOW }
  assert.equal(hotEntry.parse({ ...hotBase, branchName: 'feat/x' }).branchName, 'feat/x', 'hot 新字段不被 strip')
  assert.equal(Object.hasOwn(hotEntry.parse(hotBase), 'branchName'), false, '旧 hot 缺字段合法')
  const outBase = { id: 'ob_s', sessionId: 's', workspaceId: '/a', turn: 1, startSeq: 1, endSeq: 2, status: 'pending', retries: 0, createdAt: NOW }
  assert.equal(outboxItem.parse({ ...outBase, branchName: 'fix/y' }).branchName, 'fix/y')
  assert.equal(Object.hasOwn(outboxItem.parse(outBase), 'branchName'), false)
  for (const bad of ['', 'x'.repeat(BRANCH_NAME_MAX_CHARS + 1)]) {
    assert.throws(() => hotEntry.parse({ ...hotBase, branchName: bad }))
    assert.throws(() => outboxItem.parse({ ...outBase, branchName: bad }))
  }
  const noteBase = {
    id: 'n_s', kind: 'note', scope: 'workspace', scopeId: '/a', workspaceId: '/a', workspaceLabel: 'a', title: 't', scopeNote: 's',
    blocks: [{ id: 'b1', role: 'summary', text: '正文' }], content: '正文', topic: 't', sourceCaptureIds: [], revision: 1,
    status: 'active', source: 'user', importance: 5, confidence: 0.9, eventTime: NOW, createdAt: NOW, updatedAt: NOW, evidence: [], sessionId: '',
  }
  assert.deepEqual(noteRecord.parse({ ...noteBase, branchNames: ['main', 'fix/x'] }).branchNames, ['main', 'fix/x'], 'note 新字段不被 strip')
  assert.equal(Object.hasOwn(noteRecord.parse(noteBase), 'branchNames'), false, '旧 note 缺字段合法')
  assert.throws(() => noteRecord.parse({ ...noteBase, branchNames: Array.from({ length: NOTE_BRANCH_NAMES_MAX + 1 }, (_, i) => `b${i}`) }))
  const capBase = {
    id: 'c_s', workspaceId: '/a', workspaceLabel: 'a', sessionId: 's', partIndex: 0, turnStart: 1, turnEnd: 1, startSeq: 1, endSeq: 2,
    content: '纪要', status: 'pending', attempts: 0, createdAt: NOW, updatedAt: NOW,
  }
  assert.deepEqual(captureRecord.parse({ ...capBase, branchNames: ['fix/x', 'main'] }).branchNames, ['fix/x', 'main'])
  assert.equal(Object.hasOwn(captureRecord.parse(capBase), 'branchNames'), false)

  const hotTable = memoryTable()
  const outTable = memoryTable()
  const buffer = createHotBuffer({
    store: { hotbuffer: hotTable }, search: { upsertHot: () => {}, removeHot: () => {} }, cfg: testConfig(undefined),
    embedder: { available: async () => false, model: 'none' }, audit, logger, onFuse: () => {},
  })
  const outbox = createOutbox({ store: { outbox: outTable }, cfg: testConfig(undefined), audit, logger })
  const ws = { id: '/repo/a', label: 'a', branchName: '  feat/label  ' }
  const l0 = await buffer.writeTurn(pkgOf(1), ws)
  assert.equal(l0.branchName, 'feat/label', 'L0 保存 trim 后的真实分支')
  assert.equal(hotTable.get(l0.id).branchName, 'feat/label')
  await outbox.register(pkgOf(1), ws)
  assert.equal([...outTable.entries()][0][1].branchName, 'feat/label', 'outbox 保存同源分支')
  const legacyHot = await buffer.writeTurn(pkgOf(2), { id: '/repo/a', label: 'a' })
  assert.equal(Object.hasOwn(legacyHot, 'branchName'), false, '无分支旧调用方不写占位')
  for (const [i, bad] of ['', '   ', 'HEAD', 'bad\nname', 'x'.repeat(BRANCH_NAME_MAX_CHARS + 1), 42, null].entries()) {
    const h = await buffer.writeTurn(pkgOf(10 + i), { id: '/repo/a', label: 'a', branchName: bad })
    assert.equal(Object.hasOwn(h, 'branchName'), false, `异常 L0 分支省略: ${String(bad).slice(0, 12)}`)
    await outbox.register(pkgOf(10 + i), { id: '/repo/a', label: 'a', branchName: bad })
  }
  assert.equal([...outTable.entries()].every(([, row]) => !Object.hasOwn(row, 'branchName') || row.branchName === 'feat/label'), true)

  assert.equal(workspaceFromStoredL0({ id: '/repo/a', branchName: 'current/new' }, { id: '/repo/a', branchName: 'old/branch' }).branchName, 'old/branch', '重复投递沿用 L0 原始分支，不被当前检出覆盖')
  assert.equal(Object.hasOwn(workspaceFromStoredL0({ id: '/repo/a', branchName: 'current/new' }, { id: '/repo/a' }), 'branchName'), false, '旧 L0 无分支时不用新 ws 回填')

  const orphanL0 = memoryTable()
  const orphanOut = memoryTable()
  await orphanL0.put('hb_orphan_branch', { ...hotBase, id: 'hb_orphan_branch', workspaceId: '/repo/a', workspaceLabel: 'a', branchName: 'old/orphan' })
  const orphanBox = createOutbox({ store: { outbox: orphanOut, hotbuffer: orphanL0 }, cfg: testConfig(undefined), audit, logger })
  assert.equal(await orphanBox.registerOrphans(null), 1)
  assert.equal([...orphanOut.entries()][0][1].branchName, 'old/orphan', '没有 wsFor 的孤儿补登记仍透传 L0 原始分支')
})

test('写入到整理：outbox 跨分支回合 → 纪要保存并集 → 新笔记取来源，更新笔记保留旧标签并与新来源合并', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const responderLlm = (respond) => {
    const calls = []
    return {
      calls,
      listProviders: () => [{ id: 'fake' }],
      stream: (options) => {
        calls.push(options)
        const payload = respond(options, calls.length)
        return (async function* () {
          yield { type: 'text-delta', index: 0, text: JSON.stringify(payload) }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    }
  }
  const ctxOf = (llm) => ({
    get: (name) => (name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fake', model: 'fake-chat' }) } : undefined),
    on: () => () => {},
    emit: () => {},
  })
  const fakeEmbedder = {
    model: 'lex-test', available: () => true,
    embedChunksFor: async (_ws, text) => [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }],
  }
  const outbox = createOutbox({ store, cfg, audit, logger })
  for (const [turn, branch, seq] of [[1, 'main', 1], [2, 'fix/a', 11]]) {
    await store.hotbuffer.put(`hb_${turn}`, {
      id: `hb_${turn}`, sessionId: 's1', workspaceId: 'A:/demo', workspaceLabel: 'demo', turn, startSeq: seq, endSeq: seq + 1,
      content: `用户: 第 ${turn} 轮部署约定。`, digested: false, createdAt: NOW,
    })
    await outbox.register({ sessionId: 's1', turn, startSeq: seq, endSeq: seq + 1 }, { id: 'A:/demo', label: 'demo', branchName: branch })
  }
  assert.deepEqual([...store.outbox.entries()].map(([, row]) => row.branchName).sort(), ['fix/a', 'main'])
  const hotbuffer = {
    entries: () => store.hotbuffer.entries(),
    markDigested: async (ids) => { for (const id of ids) await store.hotbuffer.update(id, (e) => ({ ...e, digested: true })) },
  }
  const extractLlm = responderLlm(() => ({ note: '# 部署约定\n- 部署前先检查分支与测试。', ruleHints: [], soulSignal: null }))
  const extractor = createNoteCapture({
    ctx: ctxOf(extractLlm), store, cfg, hotbuffer, outbox,
    turns: { routeOf: () => undefined, cachedTurn: () => undefined }, audit, logger, soul: undefined,
    hiddenRanges: { blocked: false, intersects: () => false }, onCaptured: undefined,
  })
  let curator
  try {
    extractor.forceSession('s1')
    assert.ok(await waitFor(() => store.captures.size === 1, { timeoutMs: 3000 }), '应生成一条纪要')
    const capture = [...store.captures.entries()][0][1]
    assert.deepEqual(capture.branchNames, ['fix/a', 'main'], '一批含多个分支回合，纪要保存来源分支并集')
    assert.equal(store.outbox.size, 0)

    let reply = {
      notes: [{
        scope: 'workspace', title: '部署约定', scopeNote: '只记部署检查约定',
        blocks: [{ id: 'b1', role: 'summary', text: '部署前先检查分支与测试。' }], sourceCaptureIds: [capture.id],
      }],
      archiveNoteIds: [],
    }
    const curateLlm = responderLlm(() => reply)
    curator = createNoteCurator({ ctx: ctxOf(curateLlm), store, cfg, embedder: fakeEmbedder, search: null, audit, logger })
    let result = await curator.runNow()
    assert.equal(result.ok, true, JSON.stringify(result))
    let notes = [...store.notes.entries()].map(([, n]) => n)
    assert.equal(notes.length, 1)
    const first = notes[0]
    assert.deepEqual(first.branchNames, ['fix/a', 'main'], '新笔记汇总全部来源分支')

    // 后续来源仍在 main 和另一个 fix/b；整理时当前检出/纪要没有 main，更新也必须保留旧的 fix/a/main 并加 fix/b。
    await store.captures.put('c_next_branch', {
      id: 'c_next_branch', workspaceId: 'A:/demo', workspaceLabel: 'demo', sessionId: 's1', partIndex: 1,
      turnStart: 3, turnEnd: 4, startSeq: 21, endSeq: 25, content: '用户: 补充部署窗口是周五。', status: 'pending', attempts: 0,
      createdAt: NOW, updatedAt: NOW, branchNames: ['main', 'fix/b'],
    })
    reply = {
      notes: [{
        id: first.id, baseRevision: 1, scope: 'workspace', title: '部署约定', scopeNote: '只记部署检查约定',
        blocks: [
          { id: 'b1', role: 'summary', text: '部署前先检查分支与测试。' },
          { id: 'b2', role: 'detail', text: '部署窗口是周五。' },
        ],
        sourceCaptureIds: ['c_next_branch'],
      }],
      archiveNoteIds: [],
    }
    result = await curator.runNow()
    assert.equal(result.ok, true, JSON.stringify(result))
    notes = [...store.notes.entries()].map(([, n]) => n)
    assert.equal(notes.length, 1)
    const updated = notes[0]
    assert.equal(updated.revision, 2)
    assert.deepEqual(updated.branchNames, ['fix/a', 'fix/b', 'main'], '更新笔记保留已有来源并并入新来源分支')
    assert.deepEqual(updated.sourceCaptureIds, [capture.id, 'c_next_branch'])
    assert.equal(store.captures.get('c_next_branch').status, 'done')

    // 只有来源分支变化、正文/块/标题完全没变时也必须落盘新并集：不能因“正文已相同”跳过更新。
    const settledContent = updated.content
    await store.captures.put('c_branch_only', {
      id: 'c_branch_only', workspaceId: 'A:/demo', workspaceLabel: 'demo', sessionId: 's1', partIndex: 2,
      turnStart: 5, turnEnd: 5, startSeq: 31, endSeq: 35, content: '用户: 发布分支也遵循这一约定。', status: 'pending', attempts: 0,
      createdAt: NOW, updatedAt: NOW, branchNames: ['release/main'],
    })
    reply = {
      notes: [{
        id: first.id, baseRevision: 2, scope: 'workspace', title: '部署约定', scopeNote: '只记部署检查约定',
        blocks: [
          { id: 'b1', role: 'summary', text: '部署前先检查分支与测试。' },
          { id: 'b2', role: 'detail', text: '部署窗口是周五。' },
        ],
        sourceCaptureIds: ['c_branch_only'],
      }],
      archiveNoteIds: [],
    }
    result = await curator.runNow()
    assert.equal(result.ok, true, JSON.stringify(result))
    const reTagged = store.notes.get(first.id)
    assert.equal(reTagged.revision, 3, '正文相同但来源分支并集变了也要更新 revision')
    assert.equal(reTagged.content, settledContent, '正文保持同一份，不因来源标签改写')
    assert.deepEqual(reTagged.branchNames, ['fix/a', 'fix/b', 'main', 'release/main'], '只新增来源分支也持久合并')
    assert.deepEqual(reTagged.sourceCaptureIds, [capture.id, 'c_next_branch', 'c_branch_only'])
  } finally {
    curator?.dispose?.()
    await extractor.dispose?.()
    await store.close()
  }
})

test('持久计划与重放：noteOp.branchNames 不被 schema strip；旧版无字段 prepared 批次从存活纪要补出并集，归档保留旧标签', async () => {
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const planBase = {
    id: 'batch_legacy', workspaceId: '/repo/a', captureIds: ['c1', 'c2'], archiveNoteIds: [],
    notes: [{
      id: 'n_replayed_branch', scope: 'workspace', title: '重放主题', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '重放结论' }],
      sourceCaptureIds: ['c1', 'c2'], created: true,
    }],
    status: 'prepared', createdAt: NOW, updatedAt: NOW,
  }
  const parsed = noteBatchRecord.parse({ ...planBase, notes: [{ ...planBase.notes[0], branchNames: ['fix/a', 'main'], inheritsFrom: ['n_old_archive'] }] })
  assert.deepEqual(parsed.notes[0].branchNames, ['fix/a', 'main'], 'prepared 计划落盘/重启解析后分支字段仍在，不靠应用时上下文重算')
  assert.deepEqual(parsed.notes[0].inheritsFrom, ['n_old_archive'], 'prepared 计划保留每篇笔记明确承接的归档来源映射')
  const store = await openStore({ get: () => undefined }, logger)
  const embed = {
    model: 'lex-test', available: () => true,
    embedChunksFor: async (_ws, text) => [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }],
  }
  let modelCalls = 0
  const neverLlm = {
    listProviders: () => [{ id: 'fake' }],
    stream: () => {
      modelCalls += 1
      return (async function* () { yield { type: 'finish', reason: { kind: 'stop' } } })()
    },
  }
  const curator = createNoteCurator({
    ctx: { get: (name) => (name === 'llm' ? neverLlm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fake', model: 'fake-chat' }) } : undefined), on: () => () => {} },
    store, cfg, embedder: embed, search: null, audit, logger,
  })
  try {
    const capBase = { workspaceId: '/repo/a', workspaceLabel: 'a', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 1, startSeq: 1, endSeq: 2, attempts: 0, content: '原始纪要', createdAt: NOW, updatedAt: NOW }
    await store.captures.put('c1', { ...capBase, id: 'c1', status: 'done', branchNames: ['legacy/main', 'fix/a'] })
    await store.captures.put('c2', { ...capBase, id: 'c2', partIndex: 1, status: 'pending', branchNames: ['main'] })
    const archivedBefore = { ...noteOf({ id: 'n_keep_archive', branchNames: ['old/archive'] }), title: '旧归档', scopeId: '/repo/a', workspaceId: '/repo/a', status: 'active' }
    await store.notes.put(archivedBefore.id, archivedBefore)
    await store.noteBatches.put('batch_legacy', { ...planBase, archiveNoteIds: ['n_keep_archive'] })
    const result = await curator.runNow()
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.replayed, true)
    assert.equal(modelCalls, 0, '重放已准备批次不调用模型')
    const replayed = store.notes.get('n_replayed_branch')
    assert.deepEqual(replayed.branchNames, ['fix/a', 'legacy/main', 'main', 'old/archive'], '旧版 prepared 计划缺字段时由实际引用纪要补出并集，并继承同批被归档旧笔记的来源分支')
    assert.equal(store.captures.get('c2').status, 'done')
    const archivedAfter = store.notes.get('n_keep_archive')
    assert.equal(archivedAfter.status, 'archived')
    assert.deepEqual(archivedAfter.branchNames, ['old/archive'], '归档只改状态，来源分支原文保留')
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('手动记住：新纪要保存调用时实时分支，整理模型不可用落独立兜底笔记仍保留该来源分支', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  store.notesPersisted = true // 内存表测试显式声明可写纪要/笔记（生产由打开域的持久标记决定）
  const cfg = testConfig({ llm: { extract: '', overview: '' } })
  let branch = 'feat/manual'
  const tool = createRememberTool({
    ctx: { get: () => undefined }, cfg, rankCfg: { ...cfg.decay, ...cfg.scoring },
    search: { upsertMemory: () => {} }, store,
    workspace: { resolve: async () => ({ id: 'A:/demo', label: 'demo' }), branchOf: async () => branch },
    audit, logger, isDisabledHere: () => false, disabledText: '', curator: { request: () => {} },
  })
  const content = '项目发布前统一先跑全部测试(手动分支兜底)。'
  const exec = { agent: { session: fakeSession('s-manual-branch', { cwd: '/repo/a' }) } }
  let curator
  try {
    const reply = await tool.execute({ content, topic: '发布流程' }, exec)
    assert.match(reply.text, /已记下/)
    const capture = [...store.captures.entries()][0][1]
    assert.deepEqual(capture.branchNames, ['feat/manual'], '手动新纪要保存调用时分支（不是旧记录或整理时分支）')
    // 同一内容仍在等待整理时，另一个分支上再次明确记住：不新建重复纪要，但来源并集要补上这次分支。
    branch = 'feat/second'
    const duplicate = await tool.execute({ content, topic: '发布流程' }, exec)
    assert.match(duplicate.text, /未重复写入/)
    assert.equal(store.captures.size, 1)
    assert.deepEqual(store.captures.get(capture.id).branchNames, ['feat/manual', 'feat/second'], '重复投递来自新分支时并入原待整理纪要')
    branch = 'feat/other-after-remember'
    const llm = { listProviders: () => [], stream: () => { throw new Error('should not call model') } }
    curator = createNoteCurator({
      ctx: { get: (name) => (name === 'llm' ? llm : undefined) },
      store, cfg, embedder: {
        model: 'lex-test', available: () => true,
        embedChunksFor: async (_ws, contentText) => [{ model: 'lex-test', chunks: [{ text: contentText, embedding: lexicalVector(contentText) }] }],
      }, search: null, audit, logger,
    })
    const result = await curator.runNow()
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.fallback, true)
    const note = [...store.notes.entries()][0][1]
    assert.ok(note.content.includes(content), '兜底原句逐字保留')
    assert.deepEqual(note.branchNames, ['feat/manual', 'feat/second'], '兜底笔记继承纪要保存的全部原始分支，不被整理时新分支覆盖')
  } finally {
    curator?.dispose?.()
    await store.close()
  }
})

/** 并发回归夹具：在嵌入 await 处卡住落盘，供另一分支的重复手动记住先更新纪要。 */
function barrierEmbedder(skipCalls = 0) {
  let release = () => {}
  const gate = new Promise((resolve) => { release = resolve })
  let markReached = () => {}
  const reached = new Promise((resolve) => { markReached = resolve })
  let blocked = true
  let seen = 0
  return {
    release: () => release(),
    reached,
    embedder: {
      model: 'lex-test', available: () => true,
      embedChunksFor: async (_ws, text) => {
        if (blocked) {
          if (seen === skipCalls) {
            blocked = false
            markReached()
            await gate
          }
          seen += 1
        }
        return [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }]
      },
    },
  }
}

test('并发兜底：嵌入等待期间另一分支重复记住并入纪要，锁内落盘的兜底笔记必须包含最新分支并集', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  store.notesPersisted = true
  const cfg = testConfig({ llm: { extract: '', overview: '' } })
  let branch = 'feat/a'
  const tool = createRememberTool({
    cfg, store, rankCfg: { ...cfg.decay, ...cfg.scoring }, search: { upsertMemory: () => {} }, embedder: {},
    workspace: { resolve: async () => ({ id: 'A:/demo', label: 'demo' }), branchOf: async () => branch },
    audit, logger, isDisabledHere: () => false, disabledText: '', curator: { request: () => {} },
  })
  const content = '发布前必须运行全部测试(兜底并发分支)。'
  const exec = { agent: { session: fakeSession('s-race-fallback', { cwd: '/repo/a' }) } }
  const barrier = barrierEmbedder()
  let curator
  let runPromise
  try {
    assert.match((await tool.execute({ content, topic: '发布检查' }, exec)).text, /已记下/)
    curator = createNoteCurator({ ctx: { get: () => undefined }, store, cfg, embedder: barrier.embedder, search: null, audit, logger })
    runPromise = curator.runNow()
    await barrier.reached
    branch = 'feat/b'
    const duplicate = await tool.execute({ content, topic: '发布检查' }, exec)
    assert.match(duplicate.text, /未重复写入/)
    assert.deepEqual(store.captures.get([...store.captures.entries()][0][0]).branchNames, ['feat/a', 'feat/b'], '并发重复投递已把新分支并入纪要')
    barrier.release()
    const result = await runPromise
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.fallback, true)
    const note = [...store.notes.entries()][0][1]
    assert.ok(note.content.includes(content))
    assert.deepEqual(note.branchNames, ['feat/a', 'feat/b'], '锁内按最新纪要重算，兜底笔记不丢嵌入期间并入的分支')
  } finally {
    barrier.release()
    await runPromise?.catch(() => {})
    curator?.dispose?.()
    await store.close()
  }
})

test('并发整理：applyPlan 嵌入等待期间另一分支重复记住并入纪要，最终主题笔记与检索索引都收全分支', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  store.notesPersisted = true
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  let branch = 'feat/a'
  const tool = createRememberTool({
    cfg, store, rankCfg: { ...cfg.decay, ...cfg.scoring }, search: { upsertMemory: () => {} }, embedder: {},
    workspace: { resolve: async () => ({ id: 'A:/demo', label: 'demo' }), branchOf: async () => branch },
    audit, logger, isDisabledHere: () => false, disabledText: '', curator: { request: () => {} },
  })
  const content = '发布前必须运行全部测试(整理并发分支)。'
  const exec = { agent: { session: fakeSession('s-race-apply', { cwd: '/repo/a' }) } }
  const reply = {
    notes: [{
      scope: 'workspace', title: '发布并发约定', scopeNote: '手动记住的发布检查约定',
      blocks: [{ id: 'b1', role: 'summary', text: content }],
    }],
    archiveNoteIds: [],
  }
  const llm = {
    listProviders: () => [{ id: 'fake' }],
    stream: () => (async function* () {
      yield { type: 'text-delta', index: 0, text: JSON.stringify(reply) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })(),
  }
  const barrier = barrierEmbedder()
  const upserted = []
  let curator
  let runPromise
  try {
    assert.match((await tool.execute({ content, topic: '发布检查' }, exec)).text, /已记下/)
    const captureId = [...store.captures.entries()][0][0]
    reply.notes[0].sourceCaptureIds = [captureId]
    curator = createNoteCurator({
      ctx: { get: (name) => (name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fake', model: 'fake-chat' }) } : undefined), on: () => () => {} },
      store, cfg, embedder: barrier.embedder, search: { upsertMemory: (note) => upserted.push(note) }, audit, logger,
    })
    runPromise = curator.runNow()
    await barrier.reached
    branch = 'feat/b'
    const duplicate = await tool.execute({ content, topic: '发布检查' }, exec)
    assert.match(duplicate.text, /未重复写入/)
    assert.deepEqual(store.captures.get(captureId).branchNames, ['feat/a', 'feat/b'])
    barrier.release()
    const result = await runPromise
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.fallback, undefined)
    const note = [...store.notes.entries()][0][1]
    assert.ok(note.content.includes(content), '正常整理路径保住手动原句')
    assert.deepEqual(note.branchNames, ['feat/a', 'feat/b'], '锁内按 op/既有笔记/最新纪要重算并集，不被嵌入前快照覆盖')
    assert.deepEqual(upserted.at(-1).branchNames, ['feat/a', 'feat/b'], '检索索引写入的是最终落盘分支并集，不只是内存存储对')
    assert.equal(store.captures.get(captureId).status, 'done')
  } finally {
    barrier.release()
    await runPromise?.catch(() => {})
    curator?.dispose?.()
    await store.close()
  }
})

test('并发多篇整理：note1 已先落盘，note2 嵌入等待期间另一分支并入 note1 的来源纪要，收尾锁内对账刷新 note1 与索引', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  store.notesPersisted = true
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  let branch = 'feat/a'
  const tool = createRememberTool({
    cfg, store, rankCfg: { ...cfg.decay, ...cfg.scoring }, search: { upsertMemory: () => {} }, embedder: {},
    workspace: { resolve: async () => ({ id: 'A:/demo', label: 'demo' }), branchOf: async () => branch },
    audit, logger, isDisabledHere: () => false, disabledText: '', curator: { request: () => {} },
  })
  const content1 = '发布前必须运行全部测试(多篇并发一)。'
  const content2 = '发布窗口固定为每周五(多篇并发二)。'
  const exec = { agent: { session: fakeSession('s-race-multi', { cwd: '/repo/a' }) } }
  const reply = {
    notes: [
      { scope: 'workspace', title: '发布并发约定一', scopeNote: '手动记住的发布检查约定', blocks: [{ id: 'b1', role: 'summary', text: content1 }] },
      { scope: 'workspace', title: '发布并发约定二', scopeNote: '手动记住的发布窗口约定', blocks: [{ id: 'b1', role: 'summary', text: content2 }] },
    ],
    archiveNoteIds: [],
  }
  const llm = {
    listProviders: () => [{ id: 'fake' }],
    stream: () => (async function* () {
      yield { type: 'text-delta', index: 0, text: JSON.stringify(reply) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })(),
  }
  const barrier = barrierEmbedder(1) // 第一篇的嵌入直接放行并落盘，第二篇嵌入时卡住
  const upserted = []
  let curator
  let runPromise
  try {
    assert.match((await tool.execute({ content: content1, topic: '发布检查' }, exec)).text, /已记下/)
    branch = 'feat/other'
    assert.match((await tool.execute({ content: content2, topic: '发布窗口' }, exec)).text, /已记下/)
    const [cap1, cap2] = [...store.captures.entries()].map(([, cap]) => cap)
    assert.deepEqual(cap1.branchNames, ['feat/a'])
    assert.deepEqual(cap2.branchNames, ['feat/other'])
    reply.notes[0].sourceCaptureIds = [cap1.id]
    reply.notes[1].sourceCaptureIds = [cap2.id]
    curator = createNoteCurator({
      ctx: { get: (name) => (name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fake', model: 'fake-chat' }) } : undefined), on: () => () => {} },
      store, cfg, embedder: barrier.embedder, search: { upsertMemory: (note) => upserted.push(note) }, audit, logger,
    })
    runPromise = curator.runNow()
    await barrier.reached
    const firstNote = [...store.notes.entries()].map(([, note]) => note).find((note) => note.title === '发布并发约定一')
    assert.ok(firstNote !== undefined, 'note1 已在 note2 嵌入前先落盘')
    assert.deepEqual(firstNote.branchNames, ['feat/a'])
    branch = 'feat/b'
    const duplicate = await tool.execute({ content: content1, topic: '发布检查' }, exec)
    assert.match(duplicate.text, /未重复写入/)
    assert.deepEqual(store.captures.get(cap1.id).branchNames, ['feat/a', 'feat/b'], 'note2 嵌入期间 note1 的来源纪要已并入新分支')
    barrier.release()
    const result = await runPromise
    assert.equal(result.ok, true, JSON.stringify(result))
    const final1 = store.notes.get(firstNote.id)
    const final2 = [...store.notes.entries()].map(([, note]) => note).find((note) => note.title === '发布并发约定二')
    assert.deepEqual(final1.branchNames, ['feat/a', 'feat/b'], '收尾锁按最新纪要刷新已先落盘的 note1 来源并集')
    assert.equal(final1.revision, firstNote.revision, '仅并发来源元数据对账不虚增内容 revision，prepared 重放仍幂等')
    assert.ok(final1.content.includes(content1) && final2.content.includes(content2))
    assert.deepEqual(final2.branchNames, ['feat/other'], '另一篇只保留自己的来源分支，不串来源')
    assert.equal(store.captures.get(cap1.id).status, 'done')
    assert.equal(store.captures.get(cap2.id).status, 'done')
    assert.deepEqual(upserted.filter((note) => note.id === final1.id).at(-1).branchNames, ['feat/a', 'feat/b'], '检索索引同步最终 note1 分支并集')
    assert.deepEqual(upserted.filter((note) => note.id === final2.id).at(-1).branchNames, ['feat/other'])
  } finally {
    barrier.release()
    await runPromise?.catch(() => {})
    curator?.dispose?.()
    await store.close()
  }
})

test('合并/拆分归档：本批写出笔记继承被归档旧笔记的来源分支，旧笔记归档保留自身标签', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const noteA = { ...noteOf({ id: 'n_merge_a', title: '旧主题甲', content: '甲来源结论。', branchNames: ['feat/a'] }), scopeNote: '范围甲' }
  const noteB = { ...noteOf({ id: 'n_merge_b', title: '合并目标乙', content: '乙既有结论。', branchNames: ['feat/b'] }), scopeNote: '范围乙' }
  await store.notes.put(noteA.id, noteA)
  await store.notes.put(noteB.id, noteB)
  await store.captures.put('c_merge_new', {
    id: 'c_merge_new', workspaceId: '/repo/a', workspaceLabel: 'a', sessionId: 's1', partIndex: 0, turnStart: 3, turnEnd: 3,
    startSeq: 21, endSeq: 25, content: '新结论合并甲乙。', status: 'pending', attempts: 0, createdAt: NOW, updatedAt: NOW, branchNames: ['feat/new'],
  })
  const reply = {
    notes: [{
      id: noteB.id, baseRevision: 1, scope: 'workspace', title: noteB.title, scopeNote: noteB.scopeNote,
      blocks: noteB.blocks, sourceCaptureIds: ['c_merge_new'],
    }],
    archiveNoteIds: [noteA.id],
  }
  const llm = {
    listProviders: () => [{ id: 'fake' }],
    stream: () => (async function* () {
      yield { type: 'text-delta', index: 0, text: JSON.stringify(reply) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })(),
  }
  const embed = {
    model: 'lex-test', available: () => true,
    embedChunksFor: async (_ws, text) => [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }],
  }
  const curator = createNoteCurator({
    ctx: { get: (name) => (name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fake', model: 'fake-chat' }) } : undefined), on: () => () => {} },
    store, cfg, embedder: embed, search: null, audit, logger,
  })
  try {
    const result = await curator.runNow()
    assert.equal(result.ok, true, JSON.stringify(result))
    const merged = store.notes.get(noteB.id)
    assert.equal(merged.status, 'active')
    assert.deepEqual(merged.branchNames, ['feat/a', 'feat/b', 'feat/new'], '被合并旧笔记的来源分支随知识并入目标笔记，且不覆盖目标/新纪要来源')
    assert.deepEqual(merged.sourceCaptureIds, ['c_merge_new'], '不改既有 sourceCaptureIds 语义，只补来源分支并集')
    const archivedSource = store.notes.get(noteA.id)
    assert.equal(archivedSource.status, 'archived')
    assert.deepEqual(archivedSource.branchNames, ['feat/a'], '被归档旧笔记仍保留自身来源标签')
    const appliedPlan = [...store.noteBatches.entries()].map(([, batch]) => batch).find((batch) => batch.status === 'applied')
    assert.deepEqual(appliedPlan.notes[0].branchNames, ['feat/a', 'feat/b', 'feat/new'], '新计划冻结合并后的分支并集')
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('prepared 部分应用重放：created 新笔记仅来源分支落后于最新纪要时同 revision 刷新并收尾，不误删批次', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  store.notesPersisted = true
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  let branch = 'feat/a'
  const tool = createRememberTool({
    cfg, store, rankCfg: { ...cfg.decay, ...cfg.scoring }, search: { upsertMemory: () => {} }, embedder: {},
    workspace: { resolve: async () => ({ id: 'A:/demo', label: 'demo' }), branchOf: async () => branch },
    audit, logger, isDisabledHere: () => false, disabledText: '', curator: { request: () => {} },
  })
  const content = '发布前必须运行全部测试(重放分支补齐)。'
  const exec = { agent: { session: fakeSession('s-replay-branch', { cwd: '/repo/a' }) } }
  const noteId = 'n_abcdef0123456789abcd'
  let curator
  try {
    assert.match((await tool.execute({ content, topic: '重放检查' }, exec)).text, /已记下/)
    const captureId = [...store.captures.entries()][0][0]
    const op = {
      id: noteId, scope: 'workspace', title: '重放检查', scopeNote: '手动记住的发布检查约定',
      blocks: [{ id: 'b1', role: 'summary', text: content }], sourceCaptureIds: [captureId], branchNames: ['feat/a'], created: true,
    }
    const plan = {
      id: 'batch_replay_created_branch', workspaceId: 'A:/demo', captureIds: [captureId], notes: [op], archiveNoteIds: [],
      status: 'prepared', createdAt: NOW, updatedAt: NOW,
    }
    await store.notes.put(noteId, {
      id: noteId, kind: 'note', scope: 'workspace', scopeId: 'A:/demo', workspaceId: 'A:/demo', workspaceLabel: 'demo',
      title: op.title, scopeNote: op.scopeNote, blocks: op.blocks, content: composeNoteContent(op), topic: op.title,
      sourceCaptureIds: [captureId], branchNames: ['feat/a'], revision: 1, status: 'active', source: 'unknown', importance: 6, confidence: 0.8,
      eventTime: NOW, createdAt: NOW, updatedAt: NOW, evidence: [], sessionId: '',
    })
    await store.noteBatches.put(plan.id, plan)
    branch = 'feat/b'
    assert.match((await tool.execute({ content, topic: '重放检查' }, exec)).text, /未重复写入/)
    assert.deepEqual(store.captures.get(captureId).branchNames, ['feat/a', 'feat/b'], '部分应用后新分支确实进入尚未 done 的纪要')
    const upserted = []
    const embed = {
      model: 'lex-test', available: () => true,
      embedChunksFor: async (_ws, text) => [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }],
    }
    curator = createNoteCurator({
      ctx: { get: () => undefined }, store, cfg, embedder: embed, search: { upsertMemory: (note) => upserted.push(note) }, audit, logger,
    })
    const result = await curator.runNow()
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.replayed, true)
    assert.equal(result.status, 'applied')
    const note = store.notes.get(noteId)
    assert.deepEqual(note.branchNames, ['feat/a', 'feat/b'], '重放按最新纪要刷新既有 created 笔记的并集')
    assert.equal(note.revision, 1, '仅来源分支落后的自写笔记刷新不虚增 revision')
    assert.equal(store.captures.get(captureId).status, 'done')
    assert.equal(store.captures.get(captureId).attempts, 0, '不误记失败重试')
    assert.equal(store.noteBatches.get(plan.id).status, 'applied', '批次正常收尾而非删除')
    assert.deepEqual(upserted.at(-1).branchNames, ['feat/a', 'feat/b'], '检索索引同步刷新后的并集')
  } finally {
    curator?.dispose?.()
    await store.close()
  }
})

test('并发手动记住：两个会话同工作区同内容同时调用，锁内查重只创建一条纪要并并入各自真实来源分支', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  store.notesPersisted = true
  const cfg = testConfig()
  const tool = createRememberTool({
    cfg, store, rankCfg: { ...cfg.decay, ...cfg.scoring }, search: { upsertMemory: () => {} }, embedder: {},
    workspace: {
      resolve: async () => ({ id: 'A:/demo', label: 'demo' }),
      branchOf: async (cwd) => (String(cwd).endsWith('/repo/b') ? 'feat/b' : 'feat/a'),
    },
    audit, logger, isDisabledHere: () => false, disabledText: '', curator: { request: () => {} },
  })
  const content = '并发记住同一件事只应留一条待整理纪要。'
  const execA = { agent: { session: fakeSession('s-manual-race-a', { cwd: '/repo/a' }) } }
  const execB = { agent: { session: fakeSession('s-manual-race-b', { cwd: '/repo/b' }) } }
  try {
    const replies = await Promise.all([tool.execute({ content, topic: '并发约定' }, execA), tool.execute({ content, topic: '并发约定' }, execB)])
    assert.equal(store.captures.size, 1, '并发查重与新建在同一写锁内，不得产生两条同内容纪要')
    const capture = [...store.captures.entries()][0][1]
    assert.deepEqual(capture.branchNames, ['feat/a', 'feat/b'], '只留一条纪要且保留两个会话写入时所在分支')
    assert.equal(capture.content, content)
    assert.equal(replies.filter((r) => r.text.includes('未重复写入')).length, 1, '恰有一个调用回未重复写入')
    assert.equal(replies.filter((r) => r.text.includes('已记下')).length, 1, '只有创建者回执已记下并触发整理')
  } finally {
    await store.close()
  }
})

test('prepared 更新重放：baseRevision+1 且正文一致仅来源分支落后时同 revision 刷新成功，不误报冲突', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const now = NOW
  const oldCap = { id: 'c_update_old', workspaceId: '/repo/a', workspaceLabel: 'a', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 1, startSeq: 1, endSeq: 2, content: '旧来源', status: 'done', attempts: 0, createdAt: now, updatedAt: now, branchNames: ['feat/old'] }
  const newCap = { ...oldCap, id: 'c_update_new', partIndex: 1, turnStart: 3, turnEnd: 3, startSeq: 11, endSeq: 12, content: '新结论', status: 'pending', attempts: 0, branchNames: ['feat/a', 'feat/b'] }
  await store.captures.put(oldCap.id, oldCap)
  await store.captures.put(newCap.id, newCap)
  const noteId = 'n_updatebranch0000001'
  const op = {
    id: noteId, baseRevision: 1, scope: 'workspace', title: '更新分支主题', scopeNote: '只记更新来源对账',
    blocks: [{ id: 'b1', role: 'summary', text: '更新后的当前结论。' }], sourceCaptureIds: [oldCap.id, newCap.id],
    branchNames: ['feat/a', 'feat/old'], created: false,
  }
  const oldBranch = ['feat/a', 'feat/old']
  await store.notes.put(noteId, {
    id: noteId, kind: 'note', scope: 'workspace', scopeId: '/repo/a', workspaceId: '/repo/a', workspaceLabel: 'a',
    title: op.title, scopeNote: op.scopeNote, blocks: op.blocks, content: composeNoteContent(op), topic: op.title,
    sourceCaptureIds: [...op.sourceCaptureIds], branchNames: [...oldBranch], revision: 2, status: 'active', source: 'unknown', importance: 6, confidence: 0.8,
    eventTime: now, createdAt: now, updatedAt: now, evidence: [], sessionId: '',
  })
  const plan = {
    id: 'batch_replay_update_branch', workspaceId: '/repo/a', captureIds: [newCap.id], notes: [op], archiveNoteIds: [],
    status: 'prepared', createdAt: now, updatedAt: now,
  }
  await store.noteBatches.put(plan.id, plan)
  const upserted = []
  const embed = {
    model: 'lex-test', available: () => true,
    embedChunksFor: async (_ws, text) => [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }],
  }
  let curator
  try {
    curator = createNoteCurator({ ctx: { get: () => undefined }, store, cfg, embedder: embed, search: { upsertMemory: (note) => upserted.push(note) }, audit, logger })
    const result = await curator.runNow()
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.replayed, true)
    const refreshed = store.notes.get(noteId)
    assert.equal(refreshed.revision, 2, '自己 base+1 已写入版本只刷新来源分支，不再涨 revision')
    assert.equal(refreshed.vectorsRevision, 2, '重嵌入生成的向量版本必须等于最终落盘 revision，不能停留在 base+2')
    assert.ok(Array.isArray(refreshed.vectors?.['lex-test']?.chunks) && refreshed.vectors['lex-test'].chunks.length > 0, '刷新后仍有可用向量')
    assert.deepEqual(refreshed.branchNames, ['feat/a', 'feat/b', 'feat/old'], '同时保留旧标签并并入最新纪要的新分支')
    assert.ok(refreshed.content.includes('更新后的当前结论'))
    assert.equal(store.captures.get(newCap.id).status, 'done')
    assert.equal(store.captures.get(newCap.id).attempts, 0)
    assert.equal(store.noteBatches.get(plan.id).status, 'applied')
    assert.deepEqual(upserted.at(-1).branchNames, ['feat/a', 'feat/b', 'feat/old'])
    assert.equal(upserted.at(-1).vectorsRevision, 2)
    // 不只看落盘字段：真实 upsert 到检索语料后应能被语义路召回，而不是因 vectorsRevision ≠ revision 被跳过。
    const rankCfg = { ...cfg.decay, ...cfg.scoring }
    const search = createTestSearch({ cfg, rankCfg, embedder, logger, turns: new TurnTracker() })
    search.upsertMemory(refreshed)
    const hits = await search.search({ query: '更新后的当前结论', current: { workspaceId: '/repo/a', sessionId: 's-semantic-refresh' }, purpose: 'inject', limit: 5 })
    assert.ok(Array.isArray(hits) && hits.some((hit) => hit.id === noteId), '刷新分支后的笔记应立即进入语义召回，不需等后台重嵌入')
  } finally {
    curator?.dispose?.()
    await store.close()
  }
})

test('prepared 更新冲突：baseRevision+1 但正文是别的批次时真正拒绝，不把本批纪要误标 done 或补入分支', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const now = NOW
  const cap = { id: 'c_conflict_new', workspaceId: '/repo/a', workspaceLabel: 'a', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 1, startSeq: 1, endSeq: 2, content: '本批的新结论', status: 'pending', attempts: 0, createdAt: now, updatedAt: now, branchNames: ['feat/new'] }
  await store.captures.put(cap.id, cap)
  const noteId = 'n_updateconflict00001'
  const op = {
    id: noteId, baseRevision: 1, scope: 'workspace', title: '冲突主题', scopeNote: '本批范围',
    blocks: [{ id: 'b1', role: 'summary', text: '本批真正要写入的结论。' }], sourceCaptureIds: [cap.id],
    branchNames: ['feat/new'], created: false,
  }
  const foreignNote = {
    id: noteId, kind: 'note', scope: 'workspace', scopeId: '/repo/a', workspaceId: '/repo/a', workspaceLabel: 'a',
    title: '另一个批次的主题', scopeNote: '另一范围', blocks: [{ id: 'b9', role: 'summary', text: '其他批次已经写入的正文。' }],
    content: '【另一个批次的主题】\n范围：另一范围\n其他批次已经写入的正文。', topic: '另一个批次的主题',
    sourceCaptureIds: ['c_foreign'], branchNames: ['feat/foreign'], revision: 2, status: 'active', source: 'unknown', importance: 6, confidence: 0.8,
    eventTime: now, createdAt: now, updatedAt: now, evidence: [], sessionId: '',
  }
  await store.notes.put(noteId, foreignNote)
  const plan = { id: 'batch_replay_update_conflict', workspaceId: '/repo/a', captureIds: [cap.id], notes: [op], archiveNoteIds: [], status: 'prepared', createdAt: now, updatedAt: now }
  await store.noteBatches.put(plan.id, plan)
  const embed = {
    model: 'lex-test', available: () => true,
    embedChunksFor: async (_ws, text) => [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }],
  }
  let curator
  try {
    curator = createNoteCurator({ ctx: { get: () => undefined }, store, cfg, embedder: embed, search: { upsertMemory: () => { throw new Error('冲突不得写索引') } }, audit, logger })
    const result = await curator.runNow()
    assert.equal(result.ok, false, JSON.stringify(result))
    assert.equal(result.status, 'failed')
    assert.match(result.reason, /笔记在整理期间被更新/)
    const stored = store.notes.get(noteId)
    assert.equal(stored.title, foreignNote.title)
    assert.equal(stored.content, foreignNote.content)
    assert.equal(stored.revision, 2)
    assert.deepEqual(stored.branchNames, ['feat/foreign'], '不把本批来源分支补到别人的正文')
    assert.equal(store.captures.get(cap.id).status, 'pending', '本批内容未落盘，纪要不得标 done')
    assert.equal(store.captures.get(cap.id).attempts, 1)
    assert.equal(store.noteBatches.get(plan.id), undefined, '冲突 prepared 批次按既有规则清理，不假装 applied')
  } finally {
    curator?.dispose?.()
    await store.close()
  }
})

test('同批多主题精准继承：B 显式承接被归档 A 的来源分支，独立更新 C 不继承 A；旧响应歧义时不猜测', async () => {
  const makeStore = async () => {
    const store = await openStore({ get: () => undefined }, logger)
    for (const [id, title, content, branch] of [
      ['n_multi_a', '旧主题甲', '甲的旧结论。', 'feat/a'],
      ['n_multi_b', '保留主题乙', '乙的既有结论。', 'feat/b'],
      ['n_multi_c', '独立主题丙', '丙的独立结论。', 'feat/c'],
    ]) {
      const note = noteOf({ id, title, content, branchNames: [branch] })
      await store.notes.put(id, note)
    }
    const baseCap = { workspaceId: '/repo/a', workspaceLabel: 'a', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 1, status: 'pending', attempts: 0, createdAt: NOW, updatedAt: NOW }
    await store.captures.put('c_multi_one', { ...baseCap, id: 'c_multi_one', startSeq: 1, endSeq: 2, content: '乙合并甲的新结论。', branchNames: ['feat/new1'] })
    await store.captures.put('c_multi_two', { ...baseCap, id: 'c_multi_two', partIndex: 1, startSeq: 3, endSeq: 4, content: '丙独立的新结论。', branchNames: ['feat/new2'] })
    return store
  }
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const embed = {
    model: 'lex-test', available: () => true,
    embedChunksFor: async (_ws, text) => [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }],
  }
  const runWithReply = async (reply) => {
    const store = await makeStore()
    const llm = {
      listProviders: () => [{ id: 'fake' }],
      stream: () => (async function* () {
        yield { type: 'text-delta', index: 0, text: JSON.stringify(reply) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })(),
    }
    const curator = createNoteCurator({
      ctx: { get: (name) => (name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fake', model: 'fake-chat' }) } : undefined), on: () => () => {} },
      store, cfg, embedder: embed, search: null, audit, logger,
    })
    try {
      const result = await curator.runNow()
      assert.equal(result.ok, true, JSON.stringify(result))
      return {
        a: store.notes.get('n_multi_a'), b: store.notes.get('n_multi_b'), c: store.notes.get('n_multi_c'),
        plan: [...store.noteBatches.entries()].map(([, batch]) => batch).find((batch) => batch.status === 'applied'),
      }
    } finally {
      curator.dispose()
      await store.close()
    }
  }
  const noteUpdate = (id, sourceCaptureIds, extra = {}) => {
    const source = id === 'n_multi_b' ? { title: '保留主题乙', scopeNote: '测试范围', blocks: [{ id: 'b1', role: 'summary', text: '乙合并甲的新结论。' }] } : { title: '独立主题丙', scopeNote: '测试范围', blocks: [{ id: 'b1', role: 'summary', text: '丙独立的新结论。' }] }
    return { id, baseRevision: 1, scope: 'workspace', ...source, sourceCaptureIds, ...extra }
  }
  const explicit = await runWithReply({
    notes: [noteUpdate('n_multi_b', ['c_multi_one'], { inheritsFrom: ['n_multi_a'] }), noteUpdate('n_multi_c', ['c_multi_two'])],
    archiveNoteIds: ['n_multi_a'],
  })
  assert.deepEqual(explicit.b.branchNames, ['feat/a', 'feat/b', 'feat/new1'], '显式承接者继承被合并旧笔记的来源分支')
  assert.deepEqual(explicit.c.branchNames, ['feat/c', 'feat/new2'], '无关独立主题不继承 A 的分支，也不错误获得分支软优先/标注')
  assert.deepEqual(explicit.a.branchNames, ['feat/a'], '旧笔记归档保留自身来源')
  assert.equal(explicit.a.status, 'archived')
  assert.deepEqual(explicit.plan.notes.find((op) => op.id === 'n_multi_b').inheritsFrom, ['n_multi_a'])
  assert.deepEqual(explicit.plan.notes.find((op) => op.id === 'n_multi_c').inheritsFrom, [], '未声明承接的 op 冻结为空映射')

  // 旧模型响应没有 inheritsFrom 且同批有两篇更新：无法安全判定 A 归 B 还是 C，宁可不传也不污染任一主题。
  const ambiguousLegacy = await runWithReply({
    notes: [noteUpdate('n_multi_b', ['c_multi_one']), noteUpdate('n_multi_c', ['c_multi_two'])],
    archiveNoteIds: ['n_multi_a'],
  })
  assert.deepEqual(ambiguousLegacy.b.branchNames, ['feat/b', 'feat/new1'], '无语义映射的旧响应不猜测承接者')
  assert.deepEqual(ambiguousLegacy.c.branchNames, ['feat/c', 'feat/new2'], '更不把归档来源套给无关主题')
})

test('归档承接无歧义边界：两篇归档拆成两篇新建且旧响应无映射时不串来源；显式空 inheritsFrom 不被回退覆盖', async () => {
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const embed = {
    model: 'lex-test', available: () => true,
    embedChunksFor: async (_ws, text) => [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }],
  }
  const runWithReply = async (reply) => {
    const store = await openStore({ get: () => undefined }, logger)
    for (const [id, title, content, branch] of [
      ['n_split_a', '旧规范甲', '甲规范旧结论。', 'feat/a'],
      ['n_split_b', '旧规范乙', '乙规范旧结论。', 'feat/b'],
    ]) {
      await store.notes.put(id, noteOf({ id, title, content, branchNames: [branch] }))
    }
    const baseCap = { workspaceId: '/repo/a', workspaceLabel: 'a', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 1, status: 'pending', attempts: 0, createdAt: NOW, updatedAt: NOW }
    await store.captures.put('c_split_one', { ...baseCap, id: 'c_split_one', startSeq: 1, endSeq: 2, content: '甲拆出的新规范。', branchNames: ['feat/new1'] })
    await store.captures.put('c_split_two', { ...baseCap, id: 'c_split_two', partIndex: 1, startSeq: 3, endSeq: 4, content: '乙拆出的新规范。', branchNames: ['feat/new2'] })
    const llm = {
      listProviders: () => [{ id: 'fake' }],
      stream: () => (async function* () {
        yield { type: 'text-delta', index: 0, text: JSON.stringify(reply) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })(),
    }
    const curator = createNoteCurator({
      ctx: { get: (name) => (name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fake', model: 'fake-chat' }) } : undefined), on: () => () => {} },
      store, cfg, embedder: embed, search: null, audit, logger,
    })
    try {
      const result = await curator.runNow()
      assert.equal(result.ok, true, JSON.stringify(result))
      return {
        notes: [...store.notes.entries()].map(([, note]) => note),
        plan: [...store.noteBatches.entries()].map(([, batch]) => batch).find((batch) => batch.status === 'applied'),
      }
    } finally {
      curator.dispose()
      await store.close()
    }
  }
  const legacyAmbiguous = await runWithReply({
    notes: [
      { scope: 'workspace', title: '甲拆出子篇', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '甲拆出的新结论。' }], sourceCaptureIds: ['c_split_one'] },
      { scope: 'workspace', title: '乙拆出子篇', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '乙拆出的新结论。' }], sourceCaptureIds: ['c_split_two'] },
    ],
    archiveNoteIds: ['n_split_a', 'n_split_b'],
  })
  const childA = legacyAmbiguous.notes.find((note) => note.title === '甲拆出子篇')
  const childB = legacyAmbiguous.notes.find((note) => note.title === '乙拆出子篇')
  assert.deepEqual(childA.branchNames, ['feat/new1'], '两篇归档对两篇新建且无声明时，甲子篇只算自己的新来源，不带入乙的 feat/b')
  assert.deepEqual(childB.branchNames, ['feat/new2'], '乙子篇也不带入甲的 feat/a')
  assert.equal(legacyAmbiguous.plan.notes.every((op) => Array.isArray(op.inheritsFrom) && op.inheritsFrom.length === 0), true, '歧义映射冻结为空而非全局归档并集')
  assert.equal(legacyAmbiguous.notes.find((note) => note.id === 'n_split_a').status, 'archived')
  assert.equal(legacyAmbiguous.notes.find((note) => note.id === 'n_split_b').status, 'archived')

  const explicitEmpty = await runWithReply({
    notes: [{
      id: 'n_split_b', baseRevision: 1, scope: 'workspace', title: '旧规范乙', scopeNote: '只更新乙',
      blocks: [{ id: 'b1', role: 'summary', text: '乙承接的新结论。' }], sourceCaptureIds: ['c_split_one'], inheritsFrom: [],
    }],
    archiveNoteIds: ['n_split_a'],
  })
  const retained = explicitEmpty.notes.find((note) => note.id === 'n_split_b')
  assert.deepEqual(retained.branchNames, ['feat/b', 'feat/new1'], '模型显式声明无承接时，即使只有一篇写出也不回退继承已归档 A 的 feat/a')
  assert.deepEqual(explicitEmpty.plan.notes[0].inheritsFrom, [], '显式空数组原样冻结，供重放只读')
  assert.equal(explicitEmpty.notes.find((note) => note.id === 'n_split_a').status, 'archived')
})

test('软优先评分矩阵：同工作区且来源包含当前分支的笔记才 ×1.05；旧/全局/跨区/别分支/L0 中性，不硬过滤也不绕过阈值', async () => {
  const cfg = testConfig()
  const rankCfg = { ...cfg.decay, ...cfg.scoring }
  const score = (record, currentBranch = 'feat/x') => computeFinalScore({
    relevance: 0.8, record, nowMs: Date.parse(NOW), cfg: rankCfg, currentWorkspaceId: '/repo/a',
    timeMode: 'none', currentBranch,
  })
  const matched = score(noteOf({ branchNames: ['main', 'feat/x'] }))
  assert.equal(matched.parts.branch, 1.05)
  assert.equal(matched.parts.branch, BRANCH_BOOST_FACTOR)
  assert.equal(matched.score, 0.8 * matched.parts.workspace * 1.05, '只多乘分支因子 1.05')
  assert.equal(score(noteOf({ branchNames: ['main'] })).parts.branch, 1, '不同分支中性')
  assert.equal(score(noteOf()).parts.branch, 1, '无分支旧记录中性')
  assert.equal(score(noteOf({ branchNames: ['feat/x'] }), null).parts.branch, 1, '当前分支未知中性')
  assert.equal(score(noteOf({ branchNames: ['feat/x'], scope: 'global' })).parts.branch, 1, '全局笔记不参与分支优先')
  assert.equal(score(noteOf({ branchNames: ['feat/x'], workspaceId: '/repo/b', scopeId: '/repo/b' })).parts.branch, 1, '其他工作区不参与')
  assert.equal(score({ id: 'hb_1', workspaceId: '/repo/a', branchName: 'feat/x' }).parts.branch, 1, '热缓冲 L0 不套用笔记分支因子')

  let current = 'feat/x'
  const scores = { match: 0.79, other: 0.80 }
  const reranker = {
    isReady: () => true, describe: () => ({ status: 'ready', modelPath: '/fake' }), load: async () => true, lastFailure: () => '',
    rank: async (_query, docs) => ({ scores: docs.map((doc) => (doc.includes('MATCHBRANCH') ? scores.match : scores.other)), elapsedMs: 1 }),
  }
  const makeSearch = () => {
    const s = createTestSearch({ cfg: testConfig({ injectMaxItems: 2 }), rankCfg: { ...testConfig().decay, ...testConfig().scoring }, embedder, logger, turns: new TurnTracker(), reranker })
    s.upsertMemory(withLexVectors(noteOf({ id: 'n_match', title: 'MATCHBRANCH shared branch ranking token', content: 'MATCHBRANCH shared branch ranking token', branchNames: ['main', current] }), embedder))
    s.upsertMemory(withLexVectors(noteOf({ id: 'n_other', title: 'OTHERBRANCH shared branch ranking token', content: 'OTHERBRANCH shared branch ranking token', branchNames: ['main', 'other'] }), embedder))
    return s
  }
  const s = makeSearch()
  const query = (branchName) => ({ query: 'shared branch ranking token', current: { workspaceId: '/repo/a', sessionId: 's', ...(branchName !== undefined ? { branchName } : {}) }, purpose: 'inject', limit: 2 })
  let hits = await s.search(query(current))
  assert.deepEqual(hits.map((h) => h.id), ['n_match', 'n_other'], '低 0.01 的匹配来源经 1.05 软优先排前，但另一分支仍返回（非硬过滤）')
  hits = await s.search(query('other'))
  assert.deepEqual(hits.map((h) => h.id), ['n_other', 'n_match'], '切到其他分支次序随之翻转，没有排除不同分支')
  hits = await s.search(query(undefined))
  assert.deepEqual(hits.map((h) => h.id), ['n_other', 'n_match'], '当前分支未知时按原始相关性，无分支因子')

  scores.match = 0.0005
  scores.other = 0.0004
  const below = makeSearch()
  assert.deepEqual(await below.search(query(current)), [], '匹配来源的原始相关性低于最小阈值时仍整体不放行，分支因子不能绕过闸门')
})
