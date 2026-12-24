/**
 * 默认 notes 管线下的“手动记住”:
 *  - memory_remember 不再写老式 event/pending,改为写 manual 纪要并触发整理;
 *  - 整理结果漏掉/改写原句会被守卫拒绝、有限重试;
 *  - 整理模型不可用或重试耗尽时,原句逐字落独立主题笔记兜底。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRememberTool } from '../lib/tools/remember.js'
import { createNoteCurator } from '../lib/notes-curate.js'
import { captureRecord } from '../lib/schema.js'
import { buildCurationPrompt, CURATION_SYSTEM } from '../lib/notes-prompt.js'
import { currentTimeZone } from '../lib/time-label.js'
import { lexicalVector, memoryTable, testConfig } from './helpers.mjs'

const logger = { info: () => {} }
const CONTENT = '项目发布前统一先跑全部测试。'

function noteCfg(overrides = {}) {
  return testConfig({ llm: { extract: 'fake/model', overview: 'fake/model' }, ...overrides })
}

function manualCapture(id, overrides = {}) {
  const now = new Date().toISOString()
  return {
    id, workspaceId: 'ws-a', workspaceLabel: 'proj', sessionId: 's-manual', partIndex: 0,
    turnStart: 0, turnEnd: 0, startSeq: -1, endSeq: -1, content: CONTENT,
    status: 'pending', attempts: 0, manual: true, createdAt: now, updatedAt: now, ...overrides,
  }
}

function emptyStore() {
  return {
    memories: memoryTable(), captures: memoryTable(), notes: memoryTable(),
    noteBatches: memoryTable(), outbox: memoryTable(), audit: memoryTable(),
  }
}

function responderLlm(respond, { providers = [{ id: 'fake' }] } = {}) {
  const calls = []
  return {
    calls,
    listProviders: () => providers,
    stream: (options) => {
      calls.push(options)
      const payload = respond(options, calls.length)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: typeof payload === 'string' ? payload : JSON.stringify(payload) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}

function ctxOf(llm) {
  return { get: (name) => (name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'fake', model: 'fake-chat' }) } : undefined) }
}

function fakeEmbedder() {
  return {
    model: 'lex-test',
    available: () => true,
    embedQuery: async (text) => lexicalVector(text),
    embedChunksFor: async (_ws, text) => [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }],
  }
}

test('手动记住(notes):写带标记的待整理纪要、触发整理,不再生成老式记忆;重复内容不重复入队', async () => {
  const store = emptyStore()
  store.notesPersisted = true
  const requested = []
  const audits = []
  const cfg = noteCfg()
  const tool = createRememberTool({
    ctx: { get: () => undefined }, cfg, rankCfg: { ...cfg.decay, ...cfg.scoring },
    search: { upsertMemory: () => {} }, store,
    workspace: { resolve: async () => ({ id: 'ws-a', label: 'proj' }) },
    audit: { write: async (kind, detail) => { audits.push({ kind, detail }) } },
    embedder: {}, logger, isDisabledHere: () => false, disabledText: '',
    curator: { request: (delay) => { requested.push(delay) } },
  })
  assert.ok(tool.description.includes('待整理纪要'), '工具描述说明新管线写入待整理纪要')
  assert.equal('kind' in tool.parameters.properties, false, '新参数面不再暴露旧 event/pending 类型')
  const exec = { agent: { session: { id: 's-manual', header: { cwd: '/ws-a' } } } }
  const first = await tool.execute({ content: CONTENT, topic: '发布流程', kind: 'pending', confirm: false }, exec)
  assert.ok(first.text.includes('正在并入主题笔记'), first.text)
  assert.equal(store.memories.size, 0, '不写老式 event/pending')
  const captures = [...store.captures.entries()].map(([, c]) => c)
  assert.equal(captures.length, 1)
  assert.equal(captures[0].manual, true)
  assert.equal(captures[0].manualTopic, '发布流程')
  assert.equal(captures[0].status, 'pending')
  assert.equal(captures[0].content, CONTENT)
  assert.equal(captures[0].startSeq < 0 && captures[0].endSeq < 0, true)
  assert.deepEqual(requested, [0], '写完后立刻通知整理器')
  assert.equal(captureRecord.parse(captures[0]).manual, true)
  assert.ok(audits.some((a) => a.kind === 'manual-remember-queued'))

  const again = await tool.execute({ content: CONTENT }, exec)
  assert.ok(again.text.includes('未重复写入'), again.text)
  assert.equal(store.captures.size, 1)
})

test('手动记住提示词:手动标记、主题提示与“逐字保留原句/拿不准新建”规则明确给出', () => {
  assert.ok(CURATION_SYSTEM.includes('手动明确记住'), '整理系统提示包含手动纪要规则')
  assert.ok(CURATION_SYSTEM.includes('逐字保留其原句'))
  const prompt = buildCurationPrompt({
    captures: [manualCapture('c_m1', { manualTopic: '发布流程' })],
    notes: [], workspaceLabel: 'proj', canWriteGlobal: false,
  })
  assert.ok(prompt.includes('capture id=c_m1'), prompt)
  assert.ok(prompt.includes('手动明确记住'), prompt)
  assert.ok(prompt.includes('主题提示=发布流程'), prompt)
})

test('手动记住守卫:模型只引用却改写/漏掉原句 → 拒绝且不标完成;重试耗尽后独立主题兜底逐字保留', async () => {
  const store = emptyStore()
  // 直接用固定 capture id 便于模型响应引用。
  const cap = manualCapture('c_manualguard00000001', { manualTopic: '发布流程' })
  await store.captures.put(cap.id, cap)
  const audits = []
  const llm = responderLlm(() => ({
    notes: [{
      scope: 'workspace', title: '发布流程', scopeNote: '项目的发布前检查',
      blocks: [{ id: 'b1', role: 'summary', text: '发布前要测一下。' }],
      sourceCaptureIds: [cap.id],
    }],
    archiveNoteIds: [],
  }))
  const curator = createNoteCurator({
    ctx: ctxOf(llm), store, cfg: noteCfg(), embedder: fakeEmbedder(), search: null,
    audit: { write: async (kind, detail) => { audits.push({ kind, detail }) } }, logger,
  })
  try {
    const first = await curator.runNow()
    assert.equal(first.ok, false)
    assert.equal(first.status, 'failed')
    const afterFirst = store.captures.get(cap.id)
    assert.equal(afterFirst.status, 'pending', '原句没保住不得标 done')
    assert.equal(afterFirst.attempts, 1)
    assert.ok(String(afterFirst.error).includes('逐字保留'), String(afterFirst.error))
    assert.equal(store.notes.size, 0, '失败计划不落盘')
    assert.ok(audits.some((a) => a.kind === 'notes-curation-failed'))

    // 模拟已重试到上限前一次;再失败一次应触发独立主题兜底(不再等模型)。
    await store.captures.update(cap.id, (c) => ({ ...c, attempts: 2, nextRetryAt: new Date(0).toISOString() }))
    const beforeCalls = llm.calls.length
    const second = await curator.runNow()
    assert.equal(second.ok, true)
    assert.equal(second.status, 'applied')
    assert.equal(second.fallback, true)
    assert.equal(llm.calls.length, beforeCalls + 1, '最后一次仍先尝试整理模型')
    const done = store.captures.get(cap.id)
    assert.equal(done.status, 'done')
    assert.equal(done.error, undefined)
    const notes = [...store.notes.entries()].map(([, n]) => n)
    assert.equal(notes.length, 1)
    const fallback = notes[0]
    assert.equal(fallback.scope, 'workspace')
    assert.equal(fallback.scopeId, 'ws-a')
    assert.equal(fallback.title, '发布流程')
    assert.deepEqual(fallback.sourceCaptureIds, [cap.id])
    assert.ok(fallback.blocks.some((b) => b.text.includes(CONTENT)), '兜底笔记必须逐字包含原句')
    assert.ok(fallback.content.includes(CONTENT))
    assert.ok(audits.some((a) => a.kind === 'notes-manual-fallback'))
  } finally {
    await curator.dispose()
  }
})

test('手动记住守卫:标点/空白排版差异不算改写;通过后由正常整理落主题笔记并标完成', async () => {
  const store = emptyStore()
  const cap = manualCapture('c_manualok0000000001', { manualTopic: '发布流程' })
  await store.captures.put(cap.id, cap)
  const llm = responderLlm(() => ({
    notes: [{
      scope: 'workspace', title: '发布流程', scopeNote: '项目的发布前检查与测试',
      blocks: [
        { id: 'b1', role: 'summary', text: '发布前先完成全部测试。' },
        { id: 'b2', role: 'detail', text: '原话:**项目发布前统一先跑全部测试**。' },
      ],
      sourceCaptureIds: [cap.id], importance: 7, confidence: 0.9,
    }],
    archiveNoteIds: [],
  }))
  const curator = createNoteCurator({
    ctx: ctxOf(llm), store, cfg: noteCfg(), embedder: fakeEmbedder(), search: null,
    audit: { write: async () => {} }, logger,
  })
  try {
    const result = await curator.runNow()
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.status, 'applied')
    assert.equal(store.captures.get(cap.id).status, 'done')
    const notes = [...store.notes.entries()].map(([, n]) => n)
    assert.equal(notes.length, 1)
    assert.equal(notes[0].title, '发布流程')
    assert.equal(notes[0].blocks.some((b) => b.text.includes('项目发布前统一先跑全部测试')), true)
    assert.equal(result.fallback, undefined)
  } finally {
    await curator.dispose()
  }
})

test('手动记住兜底:整理模型不可用时立即落独立主题笔记(标题取自原句或主题提示),原句逐字保留', async () => {
  const store = emptyStore()
  const cap = manualCapture('c_manualunavail00001', { manualTopic: '' })
  await store.captures.put(cap.id, cap)
  const audits = []
  const llm = { listProviders: () => [], stream: () => { throw new Error('should not call model') } }
  const curator = createNoteCurator({
    ctx: { get: (name) => (name === 'llm' ? llm : undefined) },
    store, cfg: noteCfg({ llm: { extract: '', overview: '' } }), embedder: fakeEmbedder(), search: null,
    audit: { write: async (kind, detail) => { audits.push({ kind, detail }) } }, logger,
  })
  try {
    const result = await curator.runNow()
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.status, 'applied')
    assert.equal(result.fallback, true)
    assert.equal(store.captures.get(cap.id).status, 'done')
    const notes = [...store.notes.entries()].map(([, n]) => n)
    assert.equal(notes.length, 1)
    assert.equal(notes[0].title, CONTENT, '没有 topic 提示时取原句短标题')
    assert.ok(notes[0].blocks.some((b) => b.text === CONTENT))
    assert.equal(notes[0].tz, currentTimeZone())
    assert.ok(audits.some((a) => a.kind === 'notes-manual-fallback'))
  } finally {
    await curator.dispose()
  }
})

test('手动记住:自动整理关闭时不入队空等,直接落独立主题笔记;工具回执如实说明', async () => {
  const store = emptyStore()
  const cfg = noteCfg({ curation: { enabled: false } })
  const curator = createNoteCurator({
    ctx: { get: () => undefined }, store, cfg, embedder: fakeEmbedder(), search: null,
    audit: { write: async () => {} }, logger,
  })
  const tool = createRememberTool({
    ctx: { get: () => undefined }, cfg, rankCfg: { ...cfg.decay, ...cfg.scoring },
    search: { upsertMemory: () => {} }, store,
    workspace: { resolve: async () => ({ id: 'ws-a', label: 'proj' }) },
    audit: { write: async () => {} }, embedder: fakeEmbedder(), logger,
    isDisabledHere: () => false, disabledText: '', curator,
  })
  try {
    const res = await tool.execute({ content: CONTENT, topic: '发布流程' }, { agent: { session: { id: 's-manual', header: { cwd: '/ws-a' } } } })
    assert.ok(res.text.includes('独立主题笔记'), res.text)
    const captures = [...store.captures.entries()].map(([, c]) => c)
    assert.equal(captures.length, 1)
    assert.equal(captures[0].status, 'done')
    const notes = [...store.notes.entries()].map(([, n]) => n)
    assert.equal(notes.length, 1)
    assert.equal(notes[0].title, '发布流程')
    assert.ok(notes[0].blocks.some((b) => b.text === CONTENT))
    assert.equal(store.memories.size, 0)
  } finally {
    await curator.dispose()
  }
})
