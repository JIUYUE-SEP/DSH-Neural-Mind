import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestSearch as createSearch, testConfig, lexicalVector, fakeSession, turnEvents, waitFor } from './helpers.mjs'
import { bootPlugin } from './pipeline-helpers.mjs'
import { openStore } from '../lib/store.js'
import { createOutbox } from '../lib/outbox.js'
import { createNoteCapture } from '../lib/notes-capture.js'
import { createNoteCurator } from '../lib/notes-curate.js'
import { renderNoteHit } from '../lib/notes-render.js'
import { createMemoryOps } from '../lib/ops.js'
import { stageRuleCandidates } from '../lib/curate-rule.js'

const logger = { info: (message) => { if (process.env.DEBUG_NOTES_TEST === '1') console.error(message) } }
const auditLogs = []
const audit = { write: async (kind, text) => { auditLogs.push({ kind, text }) } }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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
  return {
    model: 'lex-test',
    available: () => true,
    embedQuery: async (text) => lexicalVector(text),
    embedChunksFor: async (_ws, text) => [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }],
  }
}

function ctxOf(llm) {
  return { get: (name) => (name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fake', model: 'fake-chat' }) } : undefined) }
}

test('纪要采集:空闲/触发后写 capture,空内容不写;模型非法输出不生成纪要', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const outbox = createOutbox({ store, cfg, audit, logger })
  await store.hotbuffer.put('hb_1', { id: 'hb_1', sessionId: 's1', turn: 1, startSeq: 1, endSeq: 2, content: '用户: 我们房贷预批是35万，银行经理叫张明。', digested: false })
  const hotbuffer = {
    entries: () => store.hotbuffer.entries(),
    markDigested: async (ids) => { for (const id of ids) await store.hotbuffer.update(id, (e) => ({ ...e, digested: true })) },
  }
  let capture = null
  const llm = responderLlm(() => ({
    note: '# 房贷\n- 用户说预批额度是 35 万，银行经理张明。',
    ruleHints: [],
    soulSignal: null,
  }))
  const extractor = createNoteCapture({
    ctx: ctxOf(llm), store, cfg, hotbuffer, outbox,
    turns: { routeOf: () => undefined, cachedTurn: () => undefined },
    audit, logger, soul: undefined,
    hiddenRanges: { blocked: false, intersects: () => false },
    onCaptured: (c) => { capture = c },
  })
  try {
    await outbox.register({ sessionId: 's1', turn: 1, startSeq: 1, endSeq: 2 }, { id: 'A:/demo', label: 'demo' })
    extractor.forceSession('s1')
    for (let i = 0; i < 100 && capture === null; i += 1) await sleep(10)
    assert.ok(capture !== null, '应生成一条会话纪要')
    assert.equal(capture.status, 'pending')
    assert.match(capture.content, /35 万/)
    assert.equal(store.outbox.size, 0, '已进入纪要的回合才标记消化')
    assert.equal(store.hotbuffer.get('hb_1').digested, true)
    assert.equal(llm.calls.length, 1)
    assert.equal(store.memories.size, 0, '新提炼层不写旧事件/未决/律法记录')
  } finally {
    await extractor.dispose()
    await store.close()
  }
})

test('整理层:新纪要新建主题笔记,后续更新同一篇为完整新版并保留历史', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const ws = 'A:/demo'
  const base = { workspaceId: ws, workspaceLabel: 'demo', sessionId: 's1', turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2, status: 'pending', attempts: 0, createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' }
  let reply = null
  let llmCalls = 0
  const llm = responderLlm(() => { llmCalls += 1; return reply })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
  try {
    // 没有待整理纪要:不调用模型
    assert.equal((await curator.runNow()).status, 'empty')
    assert.equal(llmCalls, 0)
    await store.captures.put('c_1', { ...base, id: 'c_1', partIndex: 0, content: '用户: 我们房贷预批是35万。' })

    reply = {
      notes: [{
        scope: 'workspace', title: '房贷预批', scopeNote: '只记用户当前房贷预批额度，不含其他贷款',
        blocks: [
          { id: 'b1', role: 'summary', text: '预批额度 35 万元。' },
          { id: 'b2', role: 'detail', text: '银行经理张明。' },
        ],
        sourceCaptureIds: ['c_1'],
      }],
      archiveNoteIds: [],
    }
    let result = await curator.runNow()
    assert.equal(result.ok, true)
    assert.equal(result.status, 'applied')
    const first = [...store.notes.entries()].map(([, n]) => n)[0]
    assert.ok(first !== undefined)
    assert.equal(first.revision, 1)
    assert.equal(first.scope, 'workspace')
    assert.equal(first.scopeId, ws)
    assert.match(first.content, /35 万元/)
    assert.equal(first.vectorsRevision, 1, '新笔记正文与向量版本绑定')
    assert.ok(first.vectors['lex-test'].chunks.length >= 2, '按块生成结构化向量')
    assert.equal(first.vectors['lex-test'].chunks[0].blockId, 'b1')
    assert.equal(store.captures.get('c_1').status, 'done')

    await store.captures.put('c_2', { ...base, id: 'c_2', partIndex: 1, turnStart: 3, turnEnd: 4, startSeq: 3, endSeq: 4, createdAt: '2026-12-19T02:00:00.000Z', content: '用户: 更正一下，预批是40万，不是35万。' })
    reply = {
      notes: [{
        id: first.id, baseRevision: 1, scope: 'workspace', title: '房贷预批', scopeNote: '只记用户当前房贷预批额度，不含其他贷款',
        blocks: [
          { id: 'b1', role: 'summary', text: '预批额度 40 万元。' },
          { id: 'b2', role: 'detail', text: '银行经理张明。' },
          { id: 'b3', role: 'history', text: '用户最初说 35 万元，后更正为 40 万元。' },
        ],
        sourceCaptureIds: ['c_2'],
      }],
      archiveNoteIds: [],
    }
    result = await curator.runNow()
    assert.equal(result.ok, true)
    const notes = [...store.notes.entries()].map(([, n]) => n)
    assert.equal(notes.length, 1, '同一主题只更新一篇,不新建重复笔记')
    const updated = notes[0]
    assert.equal(updated.revision, 2)
    assert.deepEqual(updated.sourceCaptureIds, ['c_1', 'c_2'])
    assert.match(updated.content, /预批额度 40 万元/)
    assert.match(updated.content, /history|最初说 35 万元/)
    assert.equal(updated.vectorsRevision, 2, '更新后向量版本必须同步到新 revision')
    assert.equal(renderNoteHit({ record: updated }, {}).mode, 'full')
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('整理层:非法来源/隐私工作区写全局被拒,不落笔记且保留纪要待重试', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' }, privateWorkspaces: ['A:/secret'] })
  const ws = 'A:/secret'
  const cap = { id: 'c_1', workspaceId: ws, workspaceLabel: 'secret', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2, content: '用户的个人偏好', status: 'pending', attempts: 0, createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' }
  await store.captures.put('c_1', cap)
  const llm = responderLlm(() => ({
    notes: [{ scope: 'global', title: '用户偏好', scopeNote: '关于用户的偏好', blocks: [{ id: 'b1', role: 'summary', text: '偏好某物。' }], sourceCaptureIds: ['c_1'] }],
    archiveNoteIds: [],
  }))
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
  try {
    const result = await curator.runNow()
    assert.equal(result.ok, false)
    assert.equal(store.notes.size, 0, '隐私工作区不得写全局笔记')
    const after = store.captures.get('c_1')
    assert.equal(after.status, 'pending')
    assert.equal(after.attempts, 1)
    assert.match(after.error, /隐私/)
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('整理退避:模型配置类错误不涨重试、不进 dead,修好后照常落笔记', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const ws = 'A:/demo'
  await store.captures.put('c_cfg', {
    id: 'c_cfg', workspaceId: ws, workspaceLabel: 'demo', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2,
    content: '用户: 项目统一用 pnpm 管理依赖。', status: 'pending', attempts: 0,
    createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
  })
  let mode = 'config'
  const calls = []
  const llm = {
    calls,
    listProviders: () => [{ id: 'fake' }],
    stream: (options) => {
      calls.push(options)
      return (async function* () {
        if (mode === 'config') {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'UNKNOWN_MODEL', message: '模型不存在' } } }
          return
        }
        yield {
          type: 'text-delta', index: 0,
          text: JSON.stringify({
            notes: [{
              scope: 'workspace', title: '依赖管理', scopeNote: '只记这个项目的包管理器',
              blocks: [{ id: 'b1', role: 'summary', text: '项目统一使用 pnpm。' }],
              sourceCaptureIds: ['c_cfg'],
            }],
            archiveNoteIds: [],
          }),
        }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
  const makeDue = () => store.captures.update('c_cfg', (c) => ({ ...c, nextRetryAt: '2000-01-01T00:00:00.000Z' }))
  try {
    for (let i = 0; i < 4; i += 1) {
      await makeDue()
      const result = await curator.runNow()
      assert.equal(result.ok, false)
      assert.equal(result.status, 'model-unavailable')
      const cap = store.captures.get('c_cfg')
      assert.equal(cap.status, 'pending', `第 ${i + 1} 次配置错误后仍保留待整理`)
      assert.equal(cap.attempts, 0, '配置类错误不涨普通重试')
    }
    mode = 'ok'
    await makeDue()
    const result = await curator.runNow()
    assert.equal(result.ok, true)
    assert.equal(store.captures.get('c_cfg').status, 'done')
    assert.equal(store.notes.size, 1)
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('整理退避:模型临时失败持续退避不转 dead,服务恢复后补成笔记', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const ws = 'A:/demo'
  await store.captures.put('c_tmp', {
    id: 'c_tmp', workspaceId: ws, workspaceLabel: 'demo', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2,
    content: '用户: 项目统一用 pnpm 管理依赖。', status: 'pending', attempts: 0,
    createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
  })
  let healed = false
  const llm = {
    listProviders: () => [{ id: 'fake' }],
    stream: () => (async function* () {
      if (!healed) {
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'UPSTREAM_UNAVAILABLE', message: '服务暂时不可用' } } }
        return
      }
      yield {
        type: 'text-delta', index: 0,
        text: JSON.stringify({
          notes: [{
            scope: 'workspace', title: '依赖管理', scopeNote: '只记这个项目的包管理器',
            blocks: [{ id: 'b1', role: 'summary', text: '项目统一使用 pnpm。' }],
            sourceCaptureIds: ['c_tmp'],
          }],
          archiveNoteIds: [],
        }),
      }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })(),
  }
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
  const makeDue = () => store.captures.update('c_tmp', (c) => ({ ...c, nextRetryAt: '2000-01-01T00:00:00.000Z' }))
  try {
    for (let i = 1; i <= 5; i += 1) {
      await makeDue()
      const result = await curator.runNow()
      assert.equal(result.ok, false)
      assert.equal(result.status, 'failed')
      const cap = store.captures.get('c_tmp')
      assert.equal(cap.status, 'pending', `第 ${i} 次临时失败不应转 dead`)
      assert.equal(cap.attempts, i)
      const backoffMs = Date.parse(cap.nextRetryAt) - Date.now()
      assert.ok(backoffMs > 30_000, `仍会退避后再试(实际 ${backoffMs}ms)`)
      if (i >= 4) assert.ok(backoffMs > 3_000_000, `连续失败退避应拉长到约 1 小时(实际 ${backoffMs}ms)`)
    }
    healed = true
    await makeDue()
    const result = await curator.runNow()
    assert.equal(result.ok, true)
    assert.equal(store.captures.get('c_tmp').status, 'done')
    assert.equal(store.notes.size, 1)
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('整理退避:模型非法输出仍有限重试后转 dead,不会永久反复调用', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  await store.captures.put('c_bad', {
    id: 'c_bad', workspaceId: 'A:/demo', workspaceLabel: 'demo', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2,
    content: '用户: 项目统一用 pnpm 管理依赖。', status: 'pending', attempts: 0,
    createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
  })
  const curator = createNoteCurator({ ctx: ctxOf(responderLlm(() => '不是 JSON')), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
  const makeDue = () => store.captures.update('c_bad', (c) => ({ ...c, nextRetryAt: '2000-01-01T00:00:00.000Z' }))
  try {
    for (let i = 1; i <= 3; i += 1) {
      await makeDue()
      const result = await curator.runNow()
      assert.equal(result.ok, false)
      assert.equal(result.status, 'failed')
      assert.equal(store.captures.get('c_bad').attempts, i)
    }
    assert.equal(store.captures.get('c_bad').status, 'dead', '非法计划三次后转 dead')
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('默认 notes 管线接线:回合→会话纪要→自动整理成主题笔记', async () => {
  const llm = responderLlm((options) => {
    if (String(options.system).includes('长期记忆整理编辑')) {
      const user = options.messages?.[0]?.content?.[0]?.text ?? ''
      const captureId = /id=(c_[a-zA-Z0-9]+)/.exec(user)?.[1]
      return {
        notes: [{
          scope: 'workspace', title: '依赖管理', scopeNote: '只记这个项目使用的包管理器',
          blocks: [{ id: 'b1', role: 'summary', text: '项目统一使用 pnpm 管理依赖。' }],
          sourceCaptureIds: [captureId],
        }],
        archiveNoteIds: [],
      }
    }
    return { note: '用户说这个项目统一使用 pnpm 管理依赖。', ruleHints: [], soulSignal: null }
  })
  const booted = bootPlugin({
    services: { llm, timer: {} },
    config: { llm: { extract: 'fake/model', overview: 'fake/model' }, extractBatchTurns: 1, extractMaxInputChars: 256, curation: { enabled: true } },
  })
  try {
    const session = fakeSession('s-notes-e2e', { cwd: '/notes-demo' })
    for (const e of turnEvents(1, 0, '我们项目依赖管理统一用 pnpm，别的别用。'.repeat(40), '好的。')) booted.emit('session/event', session, e)
    assert.ok(await waitFor(() => (booted.tables.captures?.size ?? 0) === 1, { timeoutMs: 3000 }), 'capture 落盘')
    assert.equal(booted.tables.memories?.size ?? 0, 0, '默认管线不写旧 event/pending')
    assert.ok(await waitFor(() => [...(booted.tables.notes?.entries?.() ?? [])].length > 0, { timeoutMs: 4000 }), '笔记由自动整理生成')
    const note = [...booted.tables.notes.entries()][0][1]
    assert.match(note.content, /pnpm/)
    assert.equal(note.scope, 'workspace')
  } finally {
    await booted.dispose()
  }
})

test('主题笔记检索:按块命中并归并到父笔记;版本戳不匹配的旧向量不召回', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const embedder = fakeEmbedder()
  const search = createSearch({ cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, embedder, logger })
  const ws = 'A:/demo'
  const cap = { id: 'c_1', workspaceId: ws, workspaceLabel: 'demo', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2, content: '预批额度40万元。', status: 'pending', attempts: 0, createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' }
  await store.captures.put('c_1', cap)
  const llm = responderLlm(() => ({
    notes: [{
      scope: 'workspace', title: '房贷预批', scopeNote: '只记当前房贷预批额度',
      blocks: [
        { id: 'b1', role: 'summary', text: '预批额度40万元，银行经理张明。' },
        { id: 'b2', role: 'detail', text: '还款方式为等额本息。' },
      ],
      sourceCaptureIds: ['c_1'],
    }],
    archiveNoteIds: [],
  }))
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder, search, audit, logger })
  try {
    const result = await curator.runNow()
    assert.equal(result.ok, true)
    const note = [...store.notes.entries()][0][1]
    let hits = await search.search({ query: '房贷预批额度40万元银行经理', current: { workspaceId: ws, sessionId: 's2' }, purpose: 'inject', nowMs: Date.now(), limit: 5 })
    assert.ok(Array.isArray(hits) && hits.some((h) => h.id === note.id), '新笔记应被向量召回')
    const hit = hits.find((h) => h.id === note.id)
    assert.equal(hit.hitChunkBlockId, 'b1')
    assert.equal(renderNoteHit(hit).mode, 'full')

    // 模拟正文更新但向量未换版本:旧向量绝不能当作新正文被检索
    const stale = { ...note, revision: 2, blocks: [{ id: 'b1', role: 'summary', text: '预批额度变成99万元。' }], content: '【房贷预批】\n范围：只记当前房贷预批额度\n预批额度变成99万元。' }
    await store.notes.put(note.id, stale)
    search.upsertMemory(stale)
    hits = await search.search({ query: '房贷预批额度40万元银行经理', current: { workspaceId: ws, sessionId: 's2' }, purpose: 'inject', nowMs: Date.now(), limit: 5 })
    assert.ok(Array.isArray(hits) && !hits.some((h) => h.id === note.id), '旧版本向量不参与检索')
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('硬遗忘主题笔记:先下架受影响笔记并清空来源纪要,不牵连无来源关系的其他笔记', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ privateWorkspaces: [], disabledWorkspaces: [] })
  const baseCapture = { workspaceId: 'A:/demo', workspaceLabel: 'demo', sessionId: 's1', turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2, status: 'pending', attempts: 0, createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' }
  await store.captures.put('c_1', { ...baseCapture, id: 'c_1', partIndex: 0, content: '来源一秘密' })
  await store.captures.put('c_2', { ...baseCapture, id: 'c_2', partIndex: 1, turnStart: 3, turnEnd: 4, startSeq: 3, endSeq: 4, content: '来源二普通事实' })
  const baseNote = { kind: 'note', scope: 'workspace', scopeId: 'A:/demo', workspaceId: 'A:/demo', workspaceLabel: 'demo', title: '主题', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '结论' }], content: '【主题】\n范围：范围\n结论', topic: '主题', revision: 1, status: 'active', source: 'unknown', importance: 6, confidence: 0.8, eventTime: '2026-12-19T01:00:00.000Z', createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z', evidence: [], sessionId: '', vectorsRevision: 1, vectors: { 'lex-test': { dim: 1, at: '2026-12-19T01:00:00.000Z', chunks: [{ text: 'x', embedding: [1] }] } } }
  await store.notes.put('n_1', { ...baseNote, id: 'n_1', sourceCaptureIds: ['c_1'] })
  await store.notes.put('n_2', { ...baseNote, id: 'n_2', sourceCaptureIds: ['c_1', 'c_2'] })
  await store.notes.put('n_3', { ...baseNote, id: 'n_3', sourceCaptureIds: ['c_2'] })
  const removed = []
  const ops = createMemoryOps({
    ctx: {}, cfg, rankCfg: {}, store,
    search: { removeMemory: (id) => removed.push(id), upsertMemory: () => {} },
    hotbuffer: { cascadeHidden: async () => 0 }, audit, turns: {}, workspace: {}, logger,
  })
  try {
    const result = await ops.hardForget('n_1')
    assert.equal(result.ok, true)
    assert.equal(store.captures.get('c_1').hidden, true)
    assert.equal(store.captures.get('c_1').content, '', '被遗忘来源正文必须清空,避免重整理再捞回')
    assert.equal(store.captures.get('c_2').hidden, undefined)
    assert.equal(store.notes.get('n_1').hidden, true)
    assert.equal(store.notes.get('n_2').hidden, true, '混合来源笔记也被下架,而不是只切半块')
    assert.equal(store.notes.get('n_3').hidden, undefined, '未引用被遗忘来源的笔记不受牵连')
    assert.ok(removed.includes('n_1') && removed.includes('n_2') && !removed.includes('n_3'))
    assert.equal(store.notes.get('n_2').vectors, undefined, '下架笔记不再携带可召回向量')
  } finally {
    await store.close()
  }
})

test('全局笔记:非隐私工作区整理生成;其他/隐私工作区可检索,停用工作区不可见', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({
    privateWorkspaces: ['A:/priv'], disabledWorkspaces: ['A:/off'],
    llm: { extract: 'fake/model', overview: 'fake/model' },
  })
  await store.captures.put('c_1', {
    id: 'c_1', workspaceId: 'A:/pub', workspaceLabel: 'pub', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2,
    content: '用户说不管在哪个项目，都更喜欢把回复写简短。', status: 'pending', attempts: 0,
    createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
  })
  const llm = responderLlm(() => ({
    notes: [{
      scope: 'global', title: '回复偏好', scopeNote: '关于用户本人的跨项目沟通偏好，不含具体项目规则',
      blocks: [{ id: 'b1', role: 'summary', text: '用户偏好把回复写得简短，不要长篇大论。' }],
      sourceCaptureIds: ['c_1'],
    }],
    archiveNoteIds: [],
  }))
  const embedder = fakeEmbedder()
  const search = createSearch({ cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, embedder, logger })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder, search, audit, logger })
  try {
    assert.equal((await curator.runNow()).ok, true)
    const note = [...store.notes.entries()][0][1]
    assert.equal(note.scope, 'global')
    assert.equal(note.scopeId, '__global__')
    const other = await search.search({ query: '回复写得简短', current: { workspaceId: 'A:/other', sessionId: 's9' }, purpose: 'inject', nowMs: Date.now(), limit: 5 })
    assert.ok(Array.isArray(other) && other.some((h) => h.id === note.id), '其他工作区可读全局笔记')
    const priv = await search.search({ query: '回复写得简短', current: { workspaceId: 'A:/priv', sessionId: 's10' }, purpose: 'inject', nowMs: Date.now(), limit: 5 })
    assert.ok(Array.isArray(priv) && priv.some((h) => h.id === note.id), '隐私工作区只读全局笔记(不回写)')
    const off = await search.search({ query: '回复写得简短', current: { workspaceId: 'A:/off', sessionId: 's11' }, purpose: 'inject', nowMs: Date.now(), limit: 5 })
    assert.ok(Array.isArray(off) && !off.some((h) => h.id === note.id), '停用工作区不召回')
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('缺向量补嵌:只按当前 revision 回写;旧 revision 迟到的向量不得覆盖新正文', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const embedder = fakeEmbedder()
  const baseNote = {
    id: 'n_1', kind: 'note', scope: 'workspace', scopeId: 'A:/demo', workspaceId: 'A:/demo', workspaceLabel: 'demo',
    title: '旧标题', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '旧结论alpha' }],
    content: '【旧标题】\n范围：范围\n旧结论alpha', topic: '旧标题', sourceCaptureIds: ['c_1'], revision: 1,
    status: 'active', source: 'unknown', importance: 6, confidence: 0.8, eventTime: '2026-12-19T01:00:00.000Z',
    createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z', evidence: [], sessionId: '',
  }
  await store.notes.put('n_1', baseNote)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const slowEmbedder = {
    model: 'lex-test', available: () => true,
    embedChunksFor: async (_ws, text) => { await gate; return [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }] },
  }
  const curator = createNoteCurator({ ctx: ctxOf(responderLlm(() => '{}')), store, cfg, embedder: slowEmbedder, search: null, audit, logger })
  try {
    const pending = curator.reembedMissing()
    // 补嵌途中正文更新到 r2:迟到的 r1 向量必须被丢弃
    await store.notes.put('n_1', { ...baseNote, revision: 2, title: '新标题', blocks: [{ id: 'b1', role: 'summary', text: '新结论beta' }], content: '【新标题】\n范围：范围\n新结论beta' })
    release()
    await pending
    const after = store.notes.get('n_1')
    assert.equal(after.revision, 2)
    assert.equal(after.vectorsRevision, undefined, 'r1 的迟到向量不得挂到 r2 正文上')
    assert.equal(after.content.includes('beta'), true)
    // 再补一次:按当前 r2 正文生成向量并回写
    const fixed = await curator.reembedMissing()
    assert.equal(fixed, 1)
    assert.equal(store.notes.get('n_1').vectorsRevision, 2)
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('行为律法候选:新流程的 ruleHints 从会话纪要汇总,重复出现两次才进入暂存', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ disabledWorkspaces: [] })
  const base = { workspaceId: 'A:/demo', workspaceLabel: 'demo', sessionId: 's1', turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2, status: 'pending', attempts: 0, createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' }
  await store.captures.put('c_1', { ...base, id: 'c_1', partIndex: 0, content: '用户说回答先给结论再展开。', ruleHints: ['回答先给结论再展开'] })
  let result = await stageRuleCandidates({ store, cfg, audit, logger, nowMs: Date.now() })
  assert.equal(result.created, 0, '出现一次不足两次,不建候选')
  await store.captures.put('c_2', { ...base, id: 'c_2', partIndex: 1, turnStart: 3, turnEnd: 4, startSeq: 3, endSeq: 4, content: '用户再次要求回答先给结论再展开。', ruleHints: ['回答先给结论再展开'] })
  result = await stageRuleCandidates({ store, cfg, audit, logger, nowMs: Date.now() })
  assert.equal(result.created, 1)
  const rules = [...store.memories.entries()].map(([, r]) => r).filter((r) => r.kind === 'rule')
  assert.equal(rules.length, 1)
  assert.equal(rules[0].status, 'staged')
  assert.match(rules[0].content, /先给结论/)
  await store.close()
})

test('遗忘与在飞整理竞态:模型调用期间硬遗忘来源纪要,返回的旧计划不得写成 active 笔记', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  await store.captures.put('c_1', {
    id: 'c_1', workspaceId: 'A:/demo', workspaceLabel: 'demo', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2,
    content: '已遗忘的原文秘密', status: 'pending', attempts: 0,
    createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
  })
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let calls = 0
  const llm = {
    calls: [],
    listProviders: () => [{ id: 'fake' }],
    stream: () => {
      calls += 1
      return (async function* () {
        await gate
        yield { type: 'text-delta', index: 0, text: JSON.stringify({ notes: [{ scope: 'workspace', title: '秘密主题', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '已遗忘的原文秘密' }], sourceCaptureIds: ['c_1'] }], archiveNoteIds: [] }) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const ops = createMemoryOps({
    ctx: {}, cfg, rankCfg: {}, store,
    search: { removeMemory: () => {}, upsertMemory: () => {} },
    hotbuffer: { cascadeHidden: async () => 0 }, audit, turns: {}, workspace: {}, logger,
  })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
  try {
    const running = curator.runNow()
    for (let i = 0; i < 100 && calls === 0; i += 1) await sleep(5)
    assert.equal(calls, 1, '模型调用已开始')
    const forgotten = await ops.hardForget('c_1')
    assert.equal(forgotten.ok, true)
    release()
    await running
    const notes = [...store.notes.entries()].map(([, n]) => n)
    assert.equal(notes.some((n) => n.hidden !== true && String(n.content).includes('秘密')), false, '旧代模型结果不得复活已遗忘内容')
    assert.equal(store.captures.get('c_1').hidden, true)
    assert.equal(store.captures.get('c_1').status, 'hidden', '失败路径不得把已隐藏纪要改回 pending/done')
    assert.equal(store.captures.get('c_1').content, '')
  } finally {
    curator.dispose()
    await store.close()
  }
})

test('硬遗忘纪要:由它派生的暂存律法候选、SOUL 信号与暂存提议一并撤销', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ disabledWorkspaces: [] })
  const base = { workspaceId: 'A:/demo', workspaceLabel: 'demo', sessionId: 's1', turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2, status: 'pending', attempts: 0, createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' }
  await store.captures.put('c_1', { ...base, id: 'c_1', partIndex: 0, content: '用户说以后回答先给结论。', ruleHints: ['以后都用一句话回答'] })
  await store.captures.put('c_2', { ...base, id: 'c_2', partIndex: 1, turnStart: 3, turnEnd: 4, startSeq: 3, endSeq: 4, content: '用户又说以后都用一句话回答。', ruleHints: ['以后都用一句话回答'] })
  await stageRuleCandidates({ store, cfg, audit, logger, nowMs: Date.now() })
  await store.soulSignals.put('ss_1', { id: 'ss_1', ts: '2026-12-19T01:00:00.000Z', sessionId: 's1', quote: '用户原话秘密', status: 'open', sourceCaptureId: 'c_1' })
  await store.soulSignals.put('ss_2', { id: 'ss_2', ts: '2026-12-19T01:00:00.000Z', sessionId: 's1', quote: '另一条', status: 'open', sourceCaptureId: 'c_2' })
  const soul = { id: 'm_soul', kind: 'soul', entity: 'soul', status: 'staged', hidden: false, content: '由遗忘内容归纳的 SOUL', sourceCaptureIds: ['c_1'], workspaceId: 'A:/demo', workspaceLabel: 'demo', sessionId: 's1', source: 'assistant', importance: 6, confidence: 0.7, eventTime: '2026-12-19T01:00:00.000Z', createdAt: '2026-12-19T01:00:00.000Z', evidence: [] }
  await store.memories.put('m_soul', soul)
  const ops = createMemoryOps({
    ctx: {}, cfg, rankCfg: {}, store,
    search: { removeMemory: () => {}, upsertMemory: () => {} },
    hotbuffer: { cascadeHidden: async () => 0 }, audit, turns: {}, workspace: {}, logger,
  })
  try {
    const result = await ops.hardForget('c_1')
    assert.equal(result.ok, true)
    const rule = [...store.memories.entries()].map(([, r]) => r).find((r) => r.kind === 'rule')
    assert.ok(rule !== undefined)
    assert.equal(rule.hidden, true, '派生律法候选必须下架')
    assert.equal(rule.status, 'archived')
    assert.equal(store.memories.get('m_soul').hidden, true)
    assert.equal(store.soulSignals.get('ss_1'), undefined, '来源被遗忘的 SOUL 信号必须撤下')
    assert.notEqual(store.soulSignals.get('ss_2'), undefined, '其他来源的信号不受牵连')
  } finally {
    await store.close()
  }
})

test('整理与用户归档竞态:嵌入等待期间归档的笔记不得被旧计划覆盖回 active', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const baseCapture = { workspaceId: 'A:/demo', workspaceLabel: 'demo', sessionId: 's1', turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2, status: 'pending', attempts: 0, createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' }
  await store.captures.put('c_1', { ...baseCapture, id: 'c_1', partIndex: 0, content: '用户更新了结论。' })
  const baseNote = { id: 'n_1', kind: 'note', scope: 'workspace', scopeId: 'A:/demo', workspaceId: 'A:/demo', workspaceLabel: 'demo', title: '旧主题', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '旧结论' }], content: '【旧主题】\n范围：范围\n旧结论', topic: '旧主题', sourceCaptureIds: ['c_0'], revision: 1, status: 'active', source: 'unknown', importance: 6, confidence: 0.8, eventTime: '2026-12-19T01:00:00.000Z', createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z', evidence: [], sessionId: '' }
  await store.notes.put('n_1', baseNote)
  let releaseEmbed
  const embedGate = new Promise((resolve) => { releaseEmbed = resolve })
  let embedStarted = false
  const slowEmbedder = {
    model: 'lex-test', available: () => true,
    embedChunksFor: async (_ws, text) => { embedStarted = true; await embedGate; return [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }] },
  }
  const llm = responderLlm(() => ({
    notes: [{ id: 'n_1', baseRevision: 1, scope: 'workspace', title: '新主题', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '新结论' }], sourceCaptureIds: ['c_1'] }],
    archiveNoteIds: [],
  }))
  const searchStub = { removeMemory: () => {}, upsertMemory: () => {} }
  const ops = createMemoryOps({ ctx: {}, cfg, rankCfg: {}, store, search: searchStub, hotbuffer: { cascadeHidden: async () => 0 }, audit, turns: {}, workspace: {}, logger })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: slowEmbedder, search: searchStub, audit, logger })
  try {
    const running = curator.runNow()
    for (let i = 0; i < 100 && !embedStarted; i += 1) await sleep(5)
    assert.equal(embedStarted, true)
    assert.equal((await ops.archive('n_1')).ok, true)
    releaseEmbed()
    await running
    const after = store.notes.get('n_1')
    assert.equal(after.status, 'archived', '整理不得把用户的归档覆盖回 active')
    assert.equal(after.title, '旧主题')
    assert.equal(after.revision, 1)
  } finally {
    await curator.dispose()
    await store.close()
  }
})

test('崩溃重放:prepared 批次部分成员已 done 时按旧成员补齐,不重新调用模型', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const baseCapture = { workspaceId: 'A:/demo', workspaceLabel: 'demo', sessionId: 's1', turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2, attempts: 0, createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' }
  await store.captures.put('c_1', { ...baseCapture, id: 'c_1', partIndex: 0, content: '源一', status: 'done' })
  await store.captures.put('c_2', { ...baseCapture, id: 'c_2', partIndex: 1, content: '源二', status: 'pending' })
  const plan = { id: 'batch_1', workspaceId: 'A:/demo', captureIds: ['c_1', 'c_2'], notes: [{ id: 'n_replay', scope: 'workspace', title: '重放主题', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '结论' }], sourceCaptureIds: ['c_1', 'c_2'], created: true }], archiveNoteIds: [], status: 'prepared', createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' }
  await store.noteBatches.put(plan.id, plan)
  let llmCalls = 0
  const llm = responderLlm(() => { llmCalls += 1; return { notes: [], archiveNoteIds: [] } })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: fakeEmbedder(), search: null, audit, logger })
  try {
    const result = await curator.runNow()
    assert.equal(result.ok, true)
    assert.equal(result.replayed, true)
    assert.equal(llmCalls, 0, '已准备批次重放不应重新调模型')
    assert.equal(store.notes.get('n_replay')?.title, '重放主题')
    assert.equal(store.captures.get('c_2').status, 'done')
    assert.equal(store.captures.get('c_1').status, 'done')
    assert.equal(store.noteBatches.get('batch_1').status, 'applied')
  } finally {
    await curator.dispose()
    await store.close()
  }
})

test('律法候选与硬遗忘交错:写锁内复查来源,被遗忘的第二组规则不会留下可见暂存或候选审计', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ disabledWorkspaces: [] })
  const base = { workspaceId: 'A:/demo', workspaceLabel: 'demo', sessionId: 's1', turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2, status: 'pending', attempts: 0, createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' }
  for (const [i, hint] of [[1, '第一条规则'], [2, '第一条规则'], [3, '第二条规则'], [4, '第二条规则']]) {
    await store.captures.put(`c_${i}`, { ...base, id: `c_${i}`, partIndex: i - 1, startSeq: i, endSeq: i, content: `来源${i}:${hint}`, ruleHints: [hint] })
  }
  let releaseAudit
  const auditGate = new Promise((resolve) => { releaseAudit = resolve })
  let enteredFirstAudit = false
  const gatedAudit = {
    write: async (kind, detail) => {
      if (kind === 'rule-candidate-staged' && String(detail).includes('第一条规则')) {
        enteredFirstAudit = true
        await auditGate
      }
    },
  }
  const ops = createMemoryOps({
    ctx: {}, cfg, rankCfg: {}, store,
    search: { removeMemory: () => {}, upsertMemory: () => {} },
    hotbuffer: { cascadeHidden: async () => 0 }, audit: gatedAudit, turns: {}, workspace: {}, logger,
  })
  try {
    const staging = stageRuleCandidates({ store, cfg, audit: gatedAudit, logger, nowMs: Date.now() })
    for (let i = 0; i < 100 && !enteredFirstAudit; i += 1) await sleep(5)
    assert.equal(enteredFirstAudit, true, '第一条候选已进入锁内审计')
    const forgetting = ops.hardForget('c_3')
    releaseAudit()
    await Promise.all([staging, forgetting])
    const visibleSecond = [...store.memories.entries()].map(([, r]) => r)
      .filter((r) => r.kind === 'rule' && String(r.content).includes('第二条规则') && r.hidden !== true && r.status !== 'archived')
    assert.equal(visibleSecond.length, 0, '来源被遗忘的候选不得保持可见暂存')
    assert.equal(store.captures.get('c_3').hidden, true)
    assert.notEqual(store.captures.get('c_4').hidden, true, '未点名的同组来源不被误隐藏')
  } finally {
    await store.close()
  }
})

test('停用工作区:prepared 批次重启不重放、不嵌入、不写笔记且保留批次', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ disabledWorkspaces: ['A:/off'], llm: { extract: 'fake/model', overview: 'fake/model' } })
  await store.captures.put('c_off', {
    id: 'c_off', workspaceId: 'A:/off', workspaceLabel: 'off', sessionId: 's-off', partIndex: 0, turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2,
    content: '停用区来源', status: 'pending', attempts: 0, createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
  })
  await store.noteBatches.put('batch_off', {
    id: 'batch_off', workspaceId: 'A:/off', captureIds: ['c_off'], archiveNoteIds: [],
    notes: [{ id: 'n_off', scope: 'workspace', title: '停用区主题', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '不应写入' }], sourceCaptureIds: ['c_off'], created: true }],
    status: 'prepared', createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
  })
  let embeds = 0
  const countingEmbedder = { ...fakeEmbedder(), embedChunksFor: async (ws, text) => { embeds += 1; return fakeEmbedder().embedChunksFor(ws, text) } }
  let llmCalls = 0
  const llm = responderLlm(() => { llmCalls += 1; return { notes: [], archiveNoteIds: [] } })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: countingEmbedder, search: null, audit, logger })
  try {
    const result = await curator.runNow()
    assert.equal(result.ok, true)
    assert.equal(embeds, 0, '停用工作区不得调用嵌入')
    assert.equal(llmCalls, 0)
    assert.equal(store.notes.get('n_off'), undefined)
    assert.equal(store.captures.get('c_off').status, 'pending')
    assert.equal(store.noteBatches.get('batch_off').status, 'prepared', '停用时不删除批次')
  } finally {
    await curator.dispose()
    await store.close()
  }
})

test('工作区主题笔记只在所属工作区可检索与访问:其他公开/隐私工作区不召回也不可按 id 读到', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ privateWorkspaces: ['A:/priv'], llm: { extract: 'fake/model', overview: 'fake/model' } })
  await store.captures.put('c_scope', {
    id: 'c_scope', workspaceId: 'A:/alpha', workspaceLabel: 'alpha', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2,
    content: '用户在 alpha 项目决定统一使用 pnpm 管理依赖。', status: 'pending', attempts: 0,
    createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
  })
  const llm = responderLlm(() => ({
    notes: [{
      scope: 'workspace', title: 'alpha 项目依赖管理', scopeNote: '只适用于 alpha 项目',
      blocks: [{ id: 'b1', role: 'summary', text: 'alpha 项目统一使用 pnpm 管理依赖。' }],
      sourceCaptureIds: ['c_scope'],
    }],
    archiveNoteIds: [],
  }))
  const embedder = fakeEmbedder()
  const search = createSearch({ cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, embedder, logger })
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder, search, audit, logger })
  try {
    assert.equal((await curator.runNow()).ok, true)
    const note = [...store.notes.entries()][0][1]
    const query = 'alpha 项目统一使用 pnpm 管理依赖'
    const alpha = await search.search({ query, current: { workspaceId: 'A:/alpha', sessionId: 's-a' }, purpose: 'inject', nowMs: Date.now(), limit: 5 })
    assert.ok(alpha.some((h) => h.id === note.id), '所属工作区应能召回')
    for (const ws of ['A:/beta', 'A:/priv']) {
      const hits = await search.search({ query, current: { workspaceId: ws, sessionId: `s-${ws}` }, purpose: 'inject', nowMs: Date.now(), limit: 5 })
      assert.equal(hits.some((h) => h.id === note.id), false, `${ws} 不得召回 alpha 的工作区笔记`)
      assert.equal(search.canAccess(note, 'mem', { current: { workspaceId: ws, sessionId: 's-x' }, includeArchived: true, cfg }), false, `${ws} 不得按 id 访问或修改 alpha 的笔记`)
    }
    assert.equal(search.canAccess(note, 'mem', { current: { workspaceId: 'A:/alpha', sessionId: 's-a' }, includeArchived: true, cfg }), true)
  } finally {
    await curator.dispose()
    await store.close()
  }
})

test('分块嵌入部分失败不冒充完整版本:缺失块在 reembedMissing 中补回后才挂 vectorsRevision', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  await store.captures.put('c_vec', {
    id: 'c_vec', workspaceId: 'A:/demo', workspaceLabel: 'demo', sessionId: 's1', partIndex: 0, turnStart: 1, turnEnd: 2, startSeq: 1, endSeq: 2,
    content: '项目用 pnpm，构建执行 pnpm build。', status: 'pending', attempts: 0,
    createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z',
  })
  let calls = 0
  const flakyEmbedder = {
    model: 'lex-test', available: () => true,
    embedChunksFor: async (_ws, text) => {
      calls += 1
      if (calls === 1) return [] // 第一块这次失败,第二块成功
      return [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }]
    },
  }
  const llm = responderLlm(() => ({
    notes: [{
      scope: 'workspace', title: '构建与依赖', scopeNote: '项目构建约定',
      blocks: [{ id: 'b1', role: 'summary', text: '项目用 pnpm 管理依赖。' }, { id: 'b2', role: 'detail', text: '构建执行 pnpm build。' }],
      sourceCaptureIds: ['c_vec'],
    }],
    archiveNoteIds: [],
  }))
  const curator = createNoteCurator({ ctx: ctxOf(llm), store, cfg, embedder: flakyEmbedder, search: null, audit, logger })
  try {
    const result = await curator.runNow()
    assert.equal(result.status, 'applied')
    const noteId = [...store.notes.entries()][0][0]
    let note = store.notes.get(noteId)
    assert.equal(note.vectorsRevision, undefined, '只成功一块时不得标记完整向量版本')
    assert.equal(note.vectors, undefined)
    assert.equal(await curator.reembedMissing(), 1, '补嵌应重新尝试并补回缺失块')
    note = store.notes.get(noteId)
    assert.equal(note.vectorsRevision, 1)
    assert.deepEqual(note.vectors['lex-test'].chunks.map((c) => c.blockId).sort(), ['b1', 'b2'])
  } finally {
    await curator.dispose()
    await store.close()
  }
})

test('纪要正文为空但带 SOUL 信号/ruleHints:保留已消化的空正文来源并写出派生信号,不送整理模型', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' } })
  const outbox = createOutbox({ store, cfg, audit, logger })
  await store.hotbuffer.put('hb_empty', { id: 'hb_empty', sessionId: 's1', turn: 1, startSeq: 1, endSeq: 2, content: '用户: 以后回答都先给结论再解释。', digested: false })
  const hotbuffer = {
    entries: () => store.hotbuffer.entries(),
    markDigested: async (ids) => { for (const id of ids) await store.hotbuffer.update(id, (e) => ({ ...e, digested: true })) },
  }
  const llm = responderLlm(() => ({ note: '', ruleHints: ['回答先给结论再解释'], soulSignal: '以后回答都先给结论，再解释。', soulContent: null }))
  const extractor = createNoteCapture({
    ctx: ctxOf(llm), store, cfg, hotbuffer, outbox,
    turns: { routeOf: () => undefined, cachedTurn: () => undefined },
    audit, logger, soul: undefined,
    hiddenRanges: { blocked: false, intersects: () => false },
    onCaptured: () => { throw new Error('空正文纪要不应触发整理') },
  })
  try {
    await outbox.register({ sessionId: 's1', turn: 1, startSeq: 1, endSeq: 2 }, { id: 'A:/demo', label: 'demo' })
    extractor.forceSession('s1')
    for (let i = 0; i < 100 && store.outbox.size > 0; i += 1) await sleep(10)
    assert.equal(store.outbox.size, 0)
    const captures = [...store.captures.entries()].map(([, c]) => c)
    assert.equal(captures.length, 1)
    assert.equal(captures[0].content, '')
    assert.equal(captures[0].status, 'done', '无正文来源不应停留在 pending 进入整理')
    assert.deepEqual(captures[0].ruleHints, ['回答先给结论再解释'])
    const signals = [...store.soulSignals.entries()].map(([, s]) => s)
    assert.equal(signals.length, 1)
    assert.equal(signals[0].quote, '以后回答都先给结论，再解释。')
    assert.equal(signals[0].sourceCaptureId, captures[0].id)
  } finally {
    await extractor.dispose()
    await store.close()
  }
})
