/**
 * notes 整理层三项修复的回归:
 *  1) 只把真正被整理覆盖的 capture 标 done;未引用来源留在 pending 带退避,有限次数后 dead 留证;
 *  2) PLAN_CONFLICT 中途失败后重试幂等/可续跑,不把上一轮已落盘的新笔记当毒丸,仍拒绝复活隐藏/归档笔记;
 *  3) 提示词已有笔记选择:相关优先 + 最近补足 + 旧笔记轮转补扫,预算有界,超大单篇不独占。
 * 全部使用 fake ctx/store/LLM 与内存数据,不碰真实记忆库或 DSH。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testConfig, lexicalVector } from './helpers.mjs'
import { openStore } from '../lib/store.js'
import { createNoteCurator, boundNotesForPrompt } from '../lib/notes-curate.js'
import { sha1 } from '../lib/util.js'
import { noteBatchRecord, notesDomainSpec, NOTES_DOMAIN_NAME, NOTES_DOMAIN_VERSION } from '../lib/schema.js'
import { currentTimeZone } from '../lib/time-label.js'

const logger = { info: (message) => { if (process.env.DEBUG_NOTES_TEST === '1') console.error(message) } }
const auditLogs = []
const audit = { write: async (kind, text) => { auditLogs.push({ kind, text }) } }

// ── 0. schema / 旧域兼容 ─────────────────────────────────────────────────────

test('schema:notes 域为 v5、兼容当前 v4 且不放行已退役旧格式;旧批次缺 rotationCursor 仍可校验,新批次游标/时区/来源分支不被剥离', () => {
  const spec = notesDomainSpec()
  assert.equal(spec.name, NOTES_DOMAIN_NAME)
  assert.equal(spec.name, 'neural_mind_notes')
  assert.match(spec.name, /^[a-z][a-z0-9_]*$/)
  assert.equal(spec.version, NOTES_DOMAIN_VERSION)
  assert.equal(spec.version, 5, 'capture/note 新增可选 branchNames 按存储版本纪律升到 v5')
  assert.deepEqual(spec.compatibleVersions, [4], '保留当前 v4 数据兼容打开,不回填旧分支也不放行更早已退役格式')
  assert.ok(spec.compatibleVersions.every((v) => Number.isInteger(v) && v < spec.version))
  assert.equal(spec.layout, 'per-record')
  assert.equal(spec.invalidRecords, 'backup-and-skip')
  assert.deepEqual(Object.keys(spec.tables).sort(), ['batches', 'captures', 'notes'])
  for (const [name, table] of Object.entries(spec.tables)) {
    assert.match(name, /^[a-z][a-z0-9_]*$/)
    assert.ok(table.valueSchema !== undefined)
  }
  const legacyBatch = {
    id: 'batch_v1', workspaceId: 'A:/demo', captureIds: ['c_1'], notes: [], archiveNoteIds: [],
    status: 'applied', createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
  }
  const parsedLegacy = noteBatchRecord.parse(legacyBatch)
  assert.equal(parsedLegacy.rotationCursor, undefined, '旧批次没有 rotationCursor 仍合法')
  const withCursor = noteBatchRecord.parse({ ...legacyBatch, rotationCursor: 'n_cur_01' })
  assert.equal(withCursor.rotationCursor, 'n_cur_01', '新字段已在 schema 声明,不会被 zod strip')
  assert.throws(() => noteBatchRecord.parse({ ...legacyBatch, rotationCursor: 123 }), undefined, '游标必须是字符串笔记 id')
  const noteWithTz = {
    id: 'n_tz', kind: 'note', scope: 'workspace', scopeId: 'A:/demo', workspaceId: 'A:/demo',
    title: '时区', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '正文' }], content: '正文',
    topic: '时区', sourceCaptureIds: [], revision: 1, status: 'active', source: 'unknown',
    importance: 6, confidence: 0.8, eventTime: '2026-12-20T11:45:00.000Z',
    createdAt: '2026-12-20T11:45:00.000Z', updatedAt: '2026-12-20T11:45:00.000Z',
    evidence: [], sessionId: '', tz: 'Asia/Shanghai',
  }
  const parsedNote = notesDomainSpec().tables.notes.valueSchema.parse(noteWithTz)
  assert.equal(parsedNote.tz, 'Asia/Shanghai', '笔记 tz 字段已在 schema 声明,不会被 zod strip')
  const { tz: _omit, ...legacyNote } = noteWithTz
  const parsedLegacyNote = notesDomainSpec().tables.notes.valueSchema.parse(legacyNote)
  assert.equal(parsedLegacyNote.tz, undefined, '旧 v2 笔记缺 tz 仍合法')
})

function noteCfg() {
  return testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
}

function responderLlm(respond) {
  const calls = []
  return {
    calls,
    listProviders: () => [{ id: 'fake' }],
    stream: (options) => {
      calls.push(options)
      const text = respond(options, calls.length)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: typeof text === 'string' ? text : JSON.stringify(text) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}

function fakeEmbedder() {
  const calls = []
  return {
    calls,
    model: 'lex-test',
    available: () => true,
    embedQuery: async (text) => lexicalVector(text),
    embedChunksFor: async (_ws, text) => {
      calls.push(text)
      return [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }]
    },
  }
}

function ctxOf(llm) {
  return { get: (name) => (name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fake', model: 'fake-chat' }) } : undefined) }
}

function capture(id, workspaceId = 'A:/demo', overrides = {}) {
  return {
    id,
    workspaceId,
    workspaceLabel: workspaceId.split('/').pop(),
    sessionId: 's1',
    partIndex: 0,
    turnStart: 1,
    turnEnd: 2,
    startSeq: 1,
    endSeq: 2,
    content: `用户: ${id} 的内容。`,
    status: 'pending',
    attempts: 0,
    createdAt: '2026-12-19T01:00:00.000Z',
    updatedAt: '2026-12-19T01:00:00.000Z',
    ...overrides,
  }
}

function makeNote(id, { updatedAt = '2026-12-19T01:00:00.000Z', chars = 1000 } = {}) {
  const content = '记'.repeat(chars)
  return {
    id,
    kind: 'note',
    scope: 'workspace',
    scopeId: 'A:/demo',
    workspaceId: 'A:/demo',
    workspaceLabel: 'demo',
    title: `主题 ${id}`,
    scopeNote: '范围说明',
    blocks: [{ id: 'b1', role: 'summary', text: content }],
    content,
    topic: `主题 ${id}`,
    sourceCaptureIds: [],
    revision: 1,
    status: 'active',
    source: 'unknown',
    importance: 6,
    confidence: 0.8,
    eventTime: updatedAt,
    createdAt: updatedAt,
    updatedAt,
    evidence: [],
    sessionId: '',
  }
}

function storedNote(id, overrides = {}) {
  const updatedAt = overrides.updatedAt ?? '2026-12-19T01:00:00.000Z'
  const content = overrides.content ?? `正文 ${id}`
  const title = overrides.title ?? `主题${id}`
  const scopeNote = overrides.scopeNote ?? '测试范围'
  return {
    ...makeNote(id, { updatedAt }),
    title,
    scopeNote,
    blocks: [{ id: 'b1', role: 'summary', text: content }],
    content: `【${title}】\n范围：${scopeNote}\n${content}`,
    topic: title,
    ...overrides,
  }
}

async function setAllPendingDue(store) {
  for (const [, cap] of [...store.captures.entries()]) {
    if (cap.status === 'pending') await store.captures.update(cap.id, (c) => ({ ...c, nextRetryAt: '2000-01-01T00:00:00.000Z' }))
  }
}

// ── 1. 未被引用的纪要不得静默标 done ─────────────────────────────────────────

test('整理覆盖:只把被引用的纪要标 done,未引用纪要留在 pending 带退避说明,下轮明确 noop 才完成', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = noteCfg()
  const ws = 'A:/demo'
  await store.captures.put('c_1', capture('c_1', ws, { content: '用户: 项目统一用 pnpm 管理依赖。' }))
  await store.captures.put('c_2', capture('c_2', ws, { content: '用户: 周五下午三点开会。' }))
  const llm = responderLlm((_options, callNo) => {
    if (callNo === 1) {
      return {
        notes: [{
          scope: 'workspace', title: '依赖管理', scopeNote: '只记该项目的包管理器',
          blocks: [{ id: 'b1', role: 'summary', text: '项目统一使用 pnpm 管理依赖。' }],
          sourceCaptureIds: ['c_1'],
        }],
        archiveNoteIds: [],
      }
    }
    return { notes: [], archiveNoteIds: [] }
  })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
  try {
    const first = await curator.runNow()
    assert.equal(first.ok, true)
    assert.equal(first.status, 'applied')
    assert.equal(first.processed, 1, '只计入真正被覆盖的纪要')
    assert.equal(first.uncovered, 1)
    assert.equal(store.captures.get('c_1').status, 'done')
    const waiting = store.captures.get('c_2')
    assert.equal(waiting.status, 'pending', '未被引用的纪要不得被静默标 done')
    assert.equal(waiting.attempts, 1)
    assert.match(waiting.error, /未引用/)
    assert.ok(Date.parse(waiting.nextRetryAt) - Date.now() > 5_000, '未覆盖纪要必须带退避,不能立即热重试')
    assert.equal(waiting.content, '用户: 周五下午三点开会。', '保留原文以便后续重试')
    assert.equal([...store.notes.entries()].length, 1)
    assert.equal(store.noteBatches.get(sha1(`${ws}:c_1,c_2`)).status, 'applied')
    assert.ok(auditLogs.some((row) => row.kind === 'notes-curation-uncovered' && row.text.includes('c_2')), '未覆盖留有审计')

    // 未到退避点:不再调用模型
    const idle = await curator.runNow()
    assert.equal(idle.status, 'empty')
    assert.equal(llm.calls.length, 1)

    // 到点后单独重试 c_2,模型明确 noop 才整批 done
    await store.captures.update('c_2', (c) => ({ ...c, nextRetryAt: '2000-01-01T00:00:00.000Z' }))
    const second = await curator.runNow()
    assert.equal(second.ok, true)
    assert.equal(second.status, 'noop')
    assert.equal(store.captures.get('c_2').status, 'done')
    assert.equal(llm.calls.length, 2)
    const secondPrompt = llm.calls[1].messages[0].content[0].text
    assert.match(secondPrompt, /capture id=c_2/)
    assert.doesNotMatch(secondPrompt, /capture id=c_1/)
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('整理覆盖:模型持续漏引的纪要有次数上限,耗尽转 dead 留证而不会无限热重试', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = noteCfg()
  const ws = 'A:/demo'
  for (const id of ['c_1', 'c_2', 'c_3', 'c_4']) {
    await store.captures.put(id, capture(id, ws, { content: `用户: 第${id}条事实。` }))
  }
  const llm = responderLlm((options) => {
    const prompt = options.messages[0].content[0].text
    const first = /capture id=(c_[a-z0-9]+)/.exec(prompt)?.[1]
    return {
      notes: [{
        scope: 'workspace', title: `主题 ${first}`, scopeNote: '只记这一条',
        blocks: [{ id: 'b1', role: 'summary', text: `事实 ${first}` }],
        sourceCaptureIds: [first],
      }],
      archiveNoteIds: [],
    }
  })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
  try {
    for (let round = 1; round <= 3; round += 1) {
      await setAllPendingDue(store)
      const result = await curator.runNow()
      assert.equal(result.ok, true)
      assert.equal(result.status, 'applied')
    }
    assert.equal(llm.calls.length, 3)
    assert.equal(store.captures.get('c_1').status, 'done')
    assert.equal(store.captures.get('c_2').status, 'done')
    assert.equal(store.captures.get('c_3').status, 'done')
    const last = store.captures.get('c_4')
    assert.equal(last.status, 'dead', '连续三次未被引用后转 dead 留证')
    assert.equal(last.attempts, 3)
    assert.match(last.error, /未引用/)
    assert.equal(last.content, '用户: 第c_4条事实。', 'dead 仍保留纪要原文作证据')
    const idle = await curator.runNow()
    assert.equal(idle.status, 'empty')
    assert.equal(llm.calls.length, 3, '耗尽后不再继续调用模型')
  } finally {
    curator.dispose()
    await store.close()
  }
})

// ── 2. 冲突重试幂等 / 可续跑 ─────────────────────────────────────────────────

test('冲突重试:中途失败后重试撞上自己上一轮已创建的新笔记,整批幂等续跑成功而不转毒丸', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = noteCfg()
  const ws = 'A:/demo'
  await store.captures.put('c_1', capture('c_1', ws, { content: '用户: 新事实已确认。' }))
  await store.captures.put('c_2', capture('c_2', ws, { content: '用户: 旧主题有了补充。' }))
  await store.notes.put('n_old', storedNote('n_old', {
    title: '旧主题', scopeNote: '旧范围', content: '旧结论', sourceCaptureIds: ['c_0'],
  }))
  await store.notes.put('n_other', storedNote('n_other', {
    title: '另一个主题', scopeNote: '另一个范围', content: '另一个旧结论', sourceCaptureIds: ['c_0'],
  }))
  let bumped = false
  const inner = fakeEmbedder()
  const racingEmbedder = {
    ...inner,
    embedChunksFor: async (routeId, text) => {
      const out = await inner.embedChunksFor(routeId, text)
      // 模拟第二个操作嵌入等待期间,待更新的旧笔记被用户归档(只剩第二个操作失效)。
      if (!bumped && text.includes('旧主题')) {
        bumped = true
        const cur = store.notes.get('n_old')
        await store.notes.put('n_old', {
          ...cur, status: 'archived', archiveReason: 'user-archived', updatedAt: '2026-12-19T03:00:00.000Z',
        })
      }
      return out
    },
  }
  const newNotePayload = {
    scope: 'workspace', title: '新主题', scopeNote: '只记新事实',
    blocks: [{ id: 'b1', role: 'summary', text: '新事实已确认。' }],
    sourceCaptureIds: ['c_1'],
  }
  const llm = responderLlm((_options, callNo) => {
    if (callNo === 1) {
      return {
        notes: [
          newNotePayload,
          {
            id: 'n_old', baseRevision: 1, scope: 'workspace', title: '旧主题', scopeNote: '旧范围',
            blocks: [{ id: 'b1', role: 'summary', text: '第一次尝试写入的旧结论。' }], sourceCaptureIds: ['c_2'],
          },
        ],
        archiveNoteIds: [],
      }
    }
    return {
      notes: [
        newNotePayload,
        {
          id: 'n_other', baseRevision: 1, scope: 'workspace', title: '另一个主题', scopeNote: '另一个范围',
          blocks: [{ id: 'b1', role: 'summary', text: '重试后的旧结论。' }], sourceCaptureIds: ['c_2'],
        },
      ],
      archiveNoteIds: [],
    }
  })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: racingEmbedder, search: null, audit, logger })
  const batchId = sha1(`${ws}:c_1,c_2`)
  const newId = `n_${sha1(`${batchId}:0:新主题`).slice(0, 20)}`
  try {
    const first = await curator.runNow()
    assert.equal(first.ok, false)
    assert.equal(first.status, 'failed')
    assert.match(first.reason, /归档/)
    const created = store.notes.get(newId)
    assert.ok(created !== undefined, '第一个操作已落盘')
    assert.equal(created.revision, 1)
    assert.equal(store.notes.get('n_old').status, 'archived', '用户并发归档保留')
    assert.equal(store.captures.get('c_1').status, 'pending', '整批未收尾,来源不能标 done')
    assert.equal(store.captures.get('c_2').status, 'pending')
    assert.equal(store.captures.get('c_1').attempts, 1)
    assert.equal(store.noteBatches.get(batchId), undefined, '过时计划已删除,待重新生成')
    const firstCreatedAt = created.updatedAt
    const embedsAfterFirst = racingEmbedder.calls.length
    assert.equal(racingEmbedder.calls.filter((text) => text.includes('新主题')).length, 1)

    // 退避到点后重试:模型再次输出同一篇新主题 + 对旧主题的新一轮更新
    await setAllPendingDue(store)
    const second = await curator.runNow()
    assert.equal(second.ok, true, `重试应成功(实际:${second.reason ?? second.status})`)
    assert.equal(second.status, 'applied')
    assert.equal(second.processed, 2)
    assert.equal(second.uncovered, undefined)
    assert.equal(store.captures.get('c_1').status, 'done')
    assert.equal(store.captures.get('c_2').status, 'done')
    assert.equal(store.captures.get('c_1').attempts, 1, '成功后不再累计失败次数')
    assert.equal([...store.notes.entries()].length, 3, '不产生重复笔记(新笔记 + 两篇原有笔记)')
    const replayedCreated = store.notes.get(newId)
    assert.equal(replayedCreated.revision, 1, '已落盘且内容一致的新笔记不涨版本')
    assert.equal(replayedCreated.updatedAt, firstCreatedAt, '也不改更新时间')
    assert.equal(racingEmbedder.calls.filter((text) => text.includes('新主题')).length, 1, '已落盘新笔记不重复嵌入')
    assert.equal(store.notes.get('n_old').status, 'archived', '已归档的旧笔记不被复活')
    assert.equal(store.notes.get('n_old').revision, 1)
    const updatedOld = store.notes.get('n_other')
    assert.equal(updatedOld.revision, 2)
    assert.match(updatedOld.content, /重试后的旧结论/)
    assert.deepEqual(updatedOld.sourceCaptureIds, ['c_0', 'c_2'])
    assert.equal(store.noteBatches.get(batchId).status, 'applied')
    assert.ok(racingEmbedder.calls.length > embedsAfterFirst)
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('冲突重试:模型只补写剩余主题而不再提及已落盘的新笔记时,其来源仍算已覆盖并完成', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = noteCfg()
  const ws = 'A:/demo'
  await store.captures.put('c_1', capture('c_1', ws, { content: '用户: 新事实已确认。' }))
  await store.captures.put('c_2', capture('c_2', ws, { content: '用户: 旧主题有了补充。' }))
  await store.notes.put('n_old', storedNote('n_old', {
    title: '旧主题', scopeNote: '旧范围', content: '旧结论', sourceCaptureIds: ['c_0'],
  }))
  await store.notes.put('n_other', storedNote('n_other', {
    title: '另一个主题', scopeNote: '另一个范围', content: '另一个旧结论', sourceCaptureIds: ['c_0'],
  }))
  let bumped = false
  const inner = fakeEmbedder()
  const racingEmbedder = {
    ...inner,
    embedChunksFor: async (routeId, text) => {
      const out = await inner.embedChunksFor(routeId, text)
      if (!bumped && text.includes('旧主题')) {
        bumped = true
        const cur = store.notes.get('n_old')
        await store.notes.put('n_old', {
          ...cur, status: 'archived', archiveReason: 'user-archived', updatedAt: '2026-12-19T03:00:00.000Z',
        })
      }
      return out
    },
  }
  const llm = responderLlm((_options, callNo) => {
    if (callNo === 1) {
      return {
        notes: [
          {
            scope: 'workspace', title: '新主题', scopeNote: '只记新事实',
            blocks: [{ id: 'b1', role: 'summary', text: '新事实已确认。' }], sourceCaptureIds: ['c_1'],
          },
          {
            id: 'n_old', baseRevision: 1, scope: 'workspace', title: '旧主题', scopeNote: '旧范围',
            blocks: [{ id: 'b1', role: 'summary', text: '第一次尝试写入的旧结论。' }], sourceCaptureIds: ['c_2'],
          },
        ],
        archiveNoteIds: [],
      }
    }
    // 第二轮模型只看到旧主题还需要更新(新主题已作为现有笔记存在),不再输出它。
    return {
      notes: [{
        id: 'n_other', baseRevision: 1, scope: 'workspace', title: '另一个主题', scopeNote: '另一个范围',
        blocks: [{ id: 'b1', role: 'summary', text: '重试后的旧结论。' }], sourceCaptureIds: ['c_2'],
      }],
      archiveNoteIds: [],
    }
  })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: racingEmbedder, search: null, audit, logger })
  try {
    const first = await curator.runNow()
    assert.equal(first.ok, false)
    assert.equal(store.captures.get('c_1').status, 'pending')
    await setAllPendingDue(store)
    const second = await curator.runNow()
    assert.equal(second.ok, true, `重试应成功(实际:${second.reason ?? second.status})`)
    assert.equal(second.status, 'applied')
    assert.equal(second.processed, 2)
    assert.equal(second.uncovered, undefined)
    assert.equal(store.captures.get('c_1').status, 'done', '上一轮已落盘笔记引用的来源算已覆盖')
    assert.equal(store.captures.get('c_2').status, 'done')
    assert.equal([...store.notes.entries()].length, 3)
    assert.equal(store.notes.get('n_old').status, 'archived')
    assert.match(store.notes.get('n_other').content, /重试后的旧结论/)
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('冲突重试安全:预分配 id 已被隐藏或归档时仍判冲突,不复活旧笔记也不新建批次', async () => {
  for (const variant of ['hidden', 'archived']) {
    const store = await openStore({ get: () => undefined }, logger)
    const cfg = noteCfg()
    const ws = 'A:/demo'
    await store.captures.put('c_1', capture('c_1', ws, { content: '用户: 新事实。' }))
    const title = '被下架的主题'
    const batchKey = sha1(`${ws}:c_1`)
    const id = `n_${sha1(`${batchKey}:0:${title}`).slice(0, 20)}`
    const existing = storedNote(id, { title, scopeNote: '测试范围', content: '旧版正文', sourceCaptureIds: ['c_0'] })
    await store.notes.put(id, variant === 'hidden'
      ? { ...existing, status: 'archived', hidden: true, archiveReason: 'forget-cascade' }
      : { ...existing, status: 'archived', archiveReason: 'user-archived' })
    const llm = responderLlm(() => ({
      notes: [{
        scope: 'workspace', title, scopeNote: '测试范围',
        blocks: [{ id: 'b1', role: 'summary', text: '新正文尝试' }], sourceCaptureIds: ['c_1'],
      }],
      archiveNoteIds: [],
    }))
    const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
    try {
      const result = await curator.runNow()
      assert.equal(result.ok, false, `${variant}:应判失败`)
      assert.equal(result.status, 'failed')
      assert.match(result.reason, variant === 'hidden' ? /隐藏/ : /归档/)
      const after = store.notes.get(id)
      assert.equal(after.status, 'archived', `${variant}:不得被复活`)
      assert.equal(after.hidden === true, variant === 'hidden')
      assert.equal(after.revision, 1)
      assert.equal(after.content.includes('新正文尝试'), false)
      assert.equal(store.captures.get('c_1').status, 'pending')
      assert.equal(store.captures.get('c_1').attempts, 1)
      assert.equal(store.noteBatches.size, 0, '冲突不落 prepared 批次')
    } finally {
      curator.dispose()
      await store.close()
    }
  }
})

test('崩溃重放:prepared 新建计划对应的新笔记已落盘且一致时跳过重写与重嵌入,只补齐收尾', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = noteCfg()
  const ws = 'A:/demo'
  await store.captures.put('c_1', capture('c_1', ws, { content: '用户: 已写入的新事实。' }))
  const op = {
    id: 'n_replay_created', scope: 'workspace', title: '重放新笔记', scopeNote: '测试范围',
    blocks: [{ id: 'b1', role: 'summary', text: '已落盘结论。' }], sourceCaptureIds: ['c_1'], created: true,
  }
  await store.noteBatches.put('batch_replay_new', {
    id: 'batch_replay_new', workspaceId: ws, captureIds: ['c_1'], notes: [op], archiveNoteIds: [],
    status: 'prepared', createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
  })
  await store.notes.put(op.id, {
    id: op.id, kind: 'note', scope: 'workspace', scopeId: ws, workspaceId: ws, workspaceLabel: 'demo',
    title: op.title, scopeNote: op.scopeNote, blocks: op.blocks,
    content: `【${op.title}】\n范围：${op.scopeNote}\n已落盘结论。`,
    topic: op.title, sourceCaptureIds: ['c_1'], revision: 1, status: 'active', source: 'unknown',
    importance: 6, confidence: 0.8, eventTime: '2026-12-19T01:00:00.000Z',
    createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z', evidence: [], sessionId: '',
  })
  const llm = responderLlm(() => ({ notes: [], archiveNoteIds: [] }))
  const embedder = fakeEmbedder()
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder, search: null, audit, logger })
  try {
    const result = await curator.runNow()
    assert.equal(result.ok, true)
    assert.equal(result.replayed, true)
    assert.equal(result.processed, 1)
    assert.equal(llm.calls.length, 0, 'replayed 批次不重新调用模型')
    assert.equal(embedder.calls.length, 0, '已落盘的相同新笔记不重复嵌入')
    const note = store.notes.get(op.id)
    assert.equal(note.revision, 1)
    assert.equal(note.updatedAt, '2026-12-19T01:00:00.000Z')
    assert.equal(store.captures.get('c_1').status, 'done')
    assert.equal(store.noteBatches.get('batch_replay_new').status, 'applied')
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('崩溃重放安全:预分配新笔记已被用户归档时不覆盖回 active,批次按冲突清理', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = noteCfg()
  const ws = 'A:/demo'
  await store.captures.put('c_1', capture('c_1', ws, { content: '用户: 待重放事实。' }))
  const op = {
    id: 'n_replay_archived', scope: 'workspace', title: '已归档新笔记', scopeNote: '测试范围',
    blocks: [{ id: 'b1', role: 'summary', text: '结论。' }], sourceCaptureIds: ['c_1'], created: true,
  }
  await store.noteBatches.put('batch_replay_arch', {
    id: 'batch_replay_arch', workspaceId: ws, captureIds: ['c_1'], notes: [op], archiveNoteIds: [],
    status: 'prepared', createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
  })
  await store.notes.put(op.id, {
    id: op.id, kind: 'note', scope: 'workspace', scopeId: ws, workspaceId: ws, workspaceLabel: 'demo',
    title: op.title, scopeNote: op.scopeNote, blocks: op.blocks,
    content: `【${op.title}】\n范围：${op.scopeNote}\n结论。`,
    topic: op.title, sourceCaptureIds: ['c_1'], revision: 1, status: 'archived', archiveReason: 'user-archived',
    source: 'unknown', importance: 6, confidence: 0.8, eventTime: '2026-12-19T01:00:00.000Z',
    createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z', evidence: [], sessionId: '',
  })
  const llm = responderLlm(() => ({ notes: [], archiveNoteIds: [] }))
  const embedder = fakeEmbedder()
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder, search: null, audit, logger })
  try {
    const result = await curator.runNow()
    assert.equal(result.ok, false)
    assert.equal(result.status, 'failed')
    assert.match(result.reason, /归档/)
    assert.equal(store.notes.get(op.id).status, 'archived')
    assert.equal(embedder.calls.length, 0)
    assert.equal(store.noteBatches.get('batch_replay_arch'), undefined, '冲突批次被删除,不再当 prepared 重放')
    assert.equal(store.captures.get('c_1').status, 'pending')
    assert.equal(store.captures.get('c_1').attempts, 1)
  } finally {
    curator.dispose()
    await store.close()
  }
})

// ── 3. 旧笔记不饥饿 / 预算有界 / 超大不独占 ─────────────────────────────────

test('提示词笔记选择:预算有界,旧笔记按轮转游标逐个获得机会而不永久饥饿', () => {
  const notes = Array.from({ length: 12 }, (_, i) => makeNote(`n_${String(i).padStart(2, '0')}`, {
    updatedAt: `2026-12-${String(1 + i).padStart(2, '0')}T01:00:00.000Z`, chars: 1000,
  }))
  const budget = 4000
  const costOf = (n) => n.content.length + n.title.length + n.scopeNote.length + 120
  const oldestFirst = [...notes].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id))
  const seen = new Set()
  for (let rotation = 0; rotation < 12; rotation += 1) {
    const picked = boundNotesForPrompt(notes, budget, { rotation })
    const total = picked.reduce((sum, n) => sum + costOf(n), 0)
    assert.ok(total <= budget, `第 ${rotation} 轮总成本 ${total} 不超过预算 ${budget}`)
    assert.ok(picked.length >= 1)
    assert.ok(picked.some((n) => n.id === oldestFirst[rotation].id), `第 ${rotation} 轮应包含轮转目标 ${oldestFirst[rotation].id}`)
    for (const n of picked) seen.add(n.id)
    assert.deepEqual(
      boundNotesForPrompt(notes, budget, { rotation }).map((n) => n.id),
      picked.map((n) => n.id),
      '相同输入与游标得到相同选择',
    )
  }
  assert.equal(seen.size, notes.length, '每一篇笔记(含最旧的)都能在有限轮次内进入提示词')
})

test('提示词笔记选择:与当前批次相关的旧笔记优先于仅因较新而入选的笔记', () => {
  const notes = Array.from({ length: 10 }, (_, i) => makeNote(`n_${i}`, {
    updatedAt: `2026-12-${String(1 + i).padStart(2, '0')}T01:00:00.000Z`, chars: 1000,
  }))
  const target = notes[4]
  target.content = `${'记'.repeat(900)} 项目采用 pnpm 管理依赖并锁定版本`
  target.blocks = [{ id: 'b1', role: 'summary', text: target.content }]
  const captures = [{ id: 'c_1', content: '用户: 项目现在采用 pnpm 管理依赖。' }]
  const withCaptures = boundNotesForPrompt(notes, 4000, { captures, rotation: 0 })
  const ids = withCaptures.map((n) => n.id)
  assert.ok(ids.includes(target.id), '相关旧笔记应被优先带入')
  const total = withCaptures.reduce((sum, n) => sum + n.content.length + n.title.length + n.scopeNote.length + 120, 0)
  assert.ok(total <= 4000, '相关优先仍受总预算约束')
  const without = boundNotesForPrompt(notes, 4000, { rotation: 0 }).map((n) => n.id)
  assert.equal(without.includes(target.id), false, '对照:无相关批次时它既不在轮转位也不在最近补足里')
})

test('提示词笔记选择:超大最新笔记不独占预算,轮转时仍获得机会,全放不下时兜底至少一篇', () => {
  const small = [0, 1, 2].map((i) => makeNote(`n_small_${i}`, {
    updatedAt: `2026-12-0${i + 1}T01:00:00.000Z`, chars: 700,
  }))
  const huge = makeNote('n_huge', { updatedAt: '2026-12-20T01:00:00.000Z', chars: 15000 })
  const notes = [...small, huge]
  const costOf = (n) => n.content.length + n.title.length + n.scopeNote.length + 120
  const normal = boundNotesForPrompt(notes, 16000, { rotation: 0 })
  assert.equal(normal.some((n) => n.id === 'n_huge'), false, '超大最新笔记不应在常规轮次独占预算')
  assert.ok(small.every((s) => normal.some((n) => n.id === s.id)), '小笔记仍能进入提示词')
  assert.ok(normal.reduce((sum, n) => sum + costOf(n), 0) <= 16000)
  const rotatedToHuge = boundNotesForPrompt(notes, 16000, { rotation: 3 })
  assert.ok(rotatedToHuge.some((n) => n.id === 'n_huge'), '轮转到超大笔记时仍给它一次机会')
  assert.ok(rotatedToHuge.reduce((sum, n) => sum + costOf(n), 0) <= 16000, '即使含超大笔记也不超总预算')
  const next = boundNotesForPrompt(notes, 16000, { rotation: 0 })
  assert.equal(next.some((n) => n.id === 'n_huge'), false, '超大笔记不会永久占住轮转后的预算')
  const alone = boundNotesForPrompt([huge], 4000)
  assert.deepEqual(alone.map((n) => n.id), ['n_huge'], '所有笔记都放不进预算时仍兜底装入一篇')
})

test('提示词笔记选择:rotationCursor 指定下一轮起点并回写下一轮游标,游标失效时退回最久未更新', () => {
  const notes = ['a', 'b', 'c', 'd', 'e'].map((suffix, i) => makeNote(`n_${suffix}`, {
    updatedAt: `2025-11-${String(1 + i).padStart(2, '0')}T01:00:00.000Z`, chars: 600,
  }))
  const state = {}
  const picked = boundNotesForPrompt(notes, 4000, { rotationCursor: 'n_c', state })
  assert.ok(picked.some((n) => n.id === 'n_c'), '游标指向的笔记应作为本轮轮转起点被带入')
  assert.equal(state.rotationTargetId, 'n_c')
  assert.equal(state.nextCursorId, 'n_d', '下一轮游标取本轮快照里轮转目标的后一篇旧笔记')
  const state2 = {}
  const fromGone = boundNotesForPrompt(notes, 4000, { rotationCursor: 'n_gone', state: state2 })
  assert.ok(fromGone.some((n) => n.id === 'n_a'), '游标笔记已不在当前集合时退回最久未更新的一篇')
  assert.equal(state2.rotationTargetId, 'n_a')
  assert.equal(state2.nextCursorId, 'n_b')
})

test('整理提示词接线:每成功一批推进旧笔记轮转,旧笔记不会因最近预算被挤掉而永远看不到', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = noteCfg()
  const ws = 'A:/demo'
  const original = []
  for (let i = 0; i < 12; i += 1) {
    const id = `n_old_${String(i).padStart(2, '0')}`
    const updatedAt = `2026-11-${String(1 + i).padStart(2, '0')}T01:00:00.000Z`
    const content = `旧主题${i} ` + '旧'.repeat(1400)
    const record = {
      id, kind: 'note', scope: 'workspace', scopeId: ws, workspaceId: ws, workspaceLabel: 'demo',
      title: `旧主题${i}`, scopeNote: '旧范围说明',
      blocks: [{ id: 'b1', role: 'summary', text: content }],
      content: `【旧主题${i}】\n范围：旧范围说明\n${content}`,
      topic: `旧主题${i}`, sourceCaptureIds: [`c_seed_${i}`], revision: 1, status: 'active', source: 'unknown',
      importance: 6, confidence: 0.8, eventTime: updatedAt, createdAt: updatedAt, updatedAt, evidence: [], sessionId: '',
    }
    await store.notes.put(id, record)
    original.push(record)
  }
  const llm = responderLlm((options) => {
    const prompt = options.messages[0].content[0].text
    const captureId = /capture id=(c_[a-zA-Z0-9_]+)/.exec(prompt)?.[1]
    const callNo = llm.calls.length
    return {
      notes: [{
        scope: 'workspace', title: `新增主题${callNo}`, scopeNote: '新批次产生的主题',
        blocks: [{ id: 'b1', role: 'summary', text: `第 ${callNo} 次整理得到的新事实。` }],
        sourceCaptureIds: [captureId],
      }],
      archiveNoteIds: [],
    }
  })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
  try {
    for (let run = 1; run <= 3; run += 1) {
      await store.captures.put(`c_new_${run}`, capture(`c_new_${run}`, ws, {
        content: `用户: 全新的独立事项编号 ${run}。`,
        createdAt: `2026-12-20T0${run}:00:00.000Z`, updatedAt: `2026-12-20T0${run}:00:00.000Z`,
        startSeq: run, endSeq: run, turnStart: run, turnEnd: run,
      }))
      const result = await curator.runNow()
      assert.equal(result.ok, true, `第 ${run} 次要成功(实际:${result.reason ?? result.status})`)
      assert.equal(result.status, 'applied')
      const prompt = llm.calls[run - 1].messages[0].content[0].text
      const expectedOld = original[run - 1].id
      assert.ok(prompt.includes(`note id=${expectedOld}`), `第 ${run} 次整理提示词应轮转到旧笔记 ${expectedOld}`)
      const notesSection = prompt.split('<已有主题笔记 notes>')[1]?.split('</已有主题笔记 notes>')[0] ?? ''
      assert.ok(notesSection.length <= 16000 + 120 * 20, '提示词已有笔记部分保持有界')
    }
    assert.equal(store.notes.size, 15, '原有笔记保留,每批只新增一篇')
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('整理提示词接线:轮转游标随批次持久化,跨整理器重建和笔记持续增长仍逐个扫到全部旧笔记', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = noteCfg()
  const ws = 'A:/demo'
  const original = []
  for (let i = 0; i < 12; i += 1) {
    const id = `n_cur_${String(i).padStart(2, '0')}`
    const updatedAt = `2025-11-${String(1 + i).padStart(2, '0')}T01:00:00.000Z`
    const content = `旧主题${i} ` + '旧'.repeat(1400)
    const record = {
      id, kind: 'note', scope: 'workspace', scopeId: ws, workspaceId: ws, workspaceLabel: 'demo',
      title: `旧主题${i}`, scopeNote: '旧范围说明',
      blocks: [{ id: 'b1', role: 'summary', text: content }],
      content: `【旧主题${i}】\n范围：旧范围说明\n${content}`,
      topic: `旧主题${i}`, sourceCaptureIds: [`c_seed_${i}`], revision: 1, status: 'active', source: 'unknown',
      importance: 6, confidence: 0.8, eventTime: updatedAt, createdAt: updatedAt, updatedAt, evidence: [], sessionId: '',
    }
    await store.notes.put(id, record)
    original.push(record)
  }
  // 旧版本留下的已应用批次没有 rotationCursor:校验向后兼容,并且轮转从头开始。
  const legacyBatch = {
    id: 'legacy_applied', workspaceId: ws, captureIds: ['c_legacy'], notes: [], archiveNoteIds: [],
    status: 'applied', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  }
  await store.noteBatches.put(legacyBatch.id, legacyBatch)
  assert.equal(noteBatchRecord.parse(legacyBatch).rotationCursor, undefined, '旧批次缺少游标字段仍合法')
  const llm = responderLlm((options) => {
    const prompt = options.messages[0].content[0].text
    const captureId = /capture id=(c_[a-zA-Z0-9_]+)/.exec(prompt)?.[1]
    const callNo = llm.calls.length
    return {
      notes: [{
        scope: 'workspace', title: `持续新增主题${callNo}`, scopeNote: '新批次产生的主题',
        blocks: [{ id: 'b1', role: 'summary', text: `第 ${callNo} 次整理得到的新事实。` }],
        sourceCaptureIds: [captureId],
      }],
      archiveNoteIds: [],
    }
  })
  let curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
  try {
    const seen = new Set()
    for (let run = 1; run <= 12; run += 1) {
      await store.captures.put(`c_rot_${run}`, capture(`c_rot_${run}`, ws, {
        content: `用户: 全新的独立事项编号 ${run}。`,
        createdAt: `2026-12-20T${String(run).padStart(2, '0')}:00:00.000Z`,
        updatedAt: `2026-12-20T${String(run).padStart(2, '0')}:00:00.000Z`,
        startSeq: run, endSeq: run, turnStart: run, turnEnd: run,
      }))
      const result = await curator.runNow()
      assert.equal(result.ok, true, `第 ${run} 次要成功(实际:${result.reason ?? result.status})`)
      assert.equal(result.status, 'applied')
      const prompt = llm.calls[run - 1].messages[0].content[0].text
      for (const record of original) {
        if (prompt.includes(`note id=${record.id}`)) seen.add(record.id)
      }
      if (run === 4) {
        // 模拟插件重载:重建整理器但复用同一 store,轮转应从持久化游标续跑而非回到开头。
        await curator.dispose()
        curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
      }
    }
    assert.equal(seen.size, original.length, `12 轮内每篇旧笔记都应至少进入一次提示词(实际 ${seen.size}/${original.length})`)
    const createdNotes = [...store.notes.entries()].map(([, note]) => note).filter((note) => note.title.startsWith('持续新增主题'))
    assert.equal(createdNotes.length, 12)
    assert.ok(createdNotes.every((note) => note.tz === currentTimeZone()), '整理新建的笔记记下写入时的当前时区')
    const persisted = [...store.noteBatches.entries()].map(([, batch]) => batch)
      .filter((batch) => batch.status === 'applied' && typeof batch.rotationCursor === 'string')
    assert.ok(persisted.length >= 10, '每次成功应用都持久化下一轮游标')
    assert.equal(noteBatchRecord.parse(persisted[persisted.length - 1]).rotationCursor, persisted[persisted.length - 1].rotationCursor)
  } finally {
    await curator.dispose()
    await store.close()
  }
})

test('整理提示词接线:多工作区交错整理时轮转游标各管各的,别的工作区不会把本区轮转重置回最旧一篇', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = noteCfg()
  const wsA = 'A:/alpha'
  const wsB = 'B:/beta'
  for (const [ws, prefix] of [[wsA, 'a'], [wsB, 'b']]) {
    for (let i = 0; i < 3; i += 1) {
      const id = `n_${prefix}_${i}`
      const updatedAt = `2025-11-${String(1 + i).padStart(2, '0')}T01:00:00.000Z`
      await store.notes.put(id, {
        ...makeNote(id, { updatedAt, chars: 6900 }),
        scopeId: ws, workspaceId: ws, workspaceLabel: prefix,
        title: `旧主题 ${prefix}${i}`, content: `旧主题 ${prefix}${i} ` + '旧'.repeat(6900),
      })
    }
  }
  const llm = responderLlm((options) => {
    const prompt = options.messages[0].content[0].text
    const captureId = /capture id=(c_[a-zA-Z0-9_]+)/.exec(prompt)?.[1]
    const callNo = llm.calls.length
    return {
      notes: [{
        scope: 'workspace', title: `新批次主题${callNo}`, scopeNote: '新批次产生的主题',
        blocks: [{ id: 'b1', role: 'summary', text: `第 ${callNo} 次整理得到的新事实。` }],
        sourceCaptureIds: [captureId],
      }],
      archiveNoteIds: [],
    }
  })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
  const runOne = async (id, ws, createdAt) => {
    await store.captures.put(id, capture(id, ws, {
      content: `用户: 全新的独立事项 ${id}。`, createdAt, updatedAt: createdAt,
      startSeq: 1, endSeq: 1, turnStart: 1, turnEnd: 1,
    }))
    const result = await curator.runNow()
    assert.equal(result.ok, true, `${id} 整理应成功(实际:${result.reason ?? result.status})`)
    return llm.calls[llm.calls.length - 1].messages[0].content[0].text
  }
  try {
    const promptA1 = await runOne('c_alpha_1', wsA, '2026-12-20T01:00:00.000Z')
    assert.ok(promptA1.includes('note id=n_a_0'), 'alpha 第一次从最旧一篇开始轮转')
    const promptB1 = await runOne('c_beta_1', wsB, '2026-12-20T02:00:00.000Z')
    assert.ok(promptB1.includes('note id=n_b_0'), 'beta 从自己的最旧一篇开始轮转')
    const promptA2 = await runOne('c_alpha_2', wsA, '2026-12-20T03:00:00.000Z')
    assert.ok(promptA2.includes('note id=n_a_1'), 'beta 的批次不应把 alpha 的轮转重置回最旧一篇')
    assert.equal(promptA2.includes('note id=n_a_0'), false, 'alpha 已轮过的最旧一篇本轮不再重复占位')
  } finally {
    await curator.dispose()
    await store.close()
  }
})
