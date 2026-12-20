/**
 * memory_recall 按 n_ 主题笔记 id 展开:回查未隐藏且对当前域可见的来源纪要,
 * 列出会话/回合/序号范围,复用 ops.expandOriginal 取有界原文片段;隐藏/跨域/越界/缺失
 * 一律不提供原文并明确说明。旧 m_/hb_ 与字面/时间/轨迹行为由既有 tools*.test 继续覆盖。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSearch } from '../lib/search.js'
import { createMemoryOps } from '../lib/ops.js'
import { createRecallTool } from '../lib/tools/recall.js'
import { INJECT_WRAPPER_HEADER } from '../lib/admission.js'
import { createFakeCtx, lexicalEmbedder, memoryTable, testConfig } from './helpers.mjs'

const NOTE_ID = 'n_0123456789abcdef0123'
const HIDDEN_NOTE_ID = 'n_aaaaaaaaaaaaaaaaaaaa'

function capture(id, over = {}) {
  return {
    id, workspaceId: '/repo/a', workspaceLabel: 'repo-a', sessionId: `sess-${id}`, partIndex: 0,
    turnStart: 1, turnEnd: 2, startSeq: 2, endSeq: 4, content: `纪要正文 ${id}`, status: 'done',
    hidden: false, createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z', ...over,
  }
}
function note(id, over = {}) {
  const title = over.title ?? '主题笔记'
  return {
    id, kind: 'note', scope: 'workspace', scopeId: '/repo/a', workspaceId: '/repo/a', workspaceLabel: 'repo-a',
    title, scopeNote: '范围说明', blocks: [{ id: 'b1', role: 'summary', text: '当前结论' }],
    content: `【${title}】\n范围：范围说明\n当前结论`, sourceCaptureIds: [], revision: 1, status: 'active',
    createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T02:00:00.000Z', hidden: false, ...over,
  }
}
function sessionEvents(userText, assistantText = '好的。') {
  const now = Date.now()
  return [
    { type: 'turn/start', seq: 1, time: now, data: { turn: 1 } },
    { type: 'user/message', seq: 2, time: now, data: { id: 'u1', role: 'user', content: [{ type: 'text', text: userText }], source: { kind: 'user' } } },
    { type: 'assistant/message', seq: 3, time: now, data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' }, content: [{ type: 'text', text: assistantText }] } } },
    { type: 'turn/end', seq: 4, time: now, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'user/message', seq: 8, time: now, data: { id: 'u8', role: 'user', content: [{ type: 'text', text: 'OUT_OF_RANGE_SECRET' }], source: { kind: 'user' } } },
  ]
}

async function buildEnv({ notes = [], captures = [], sessions = {}, hot = [], withSessionQuery = true, cfgOver = {} } = {}) {
  const cfg = testConfig({
    memoryPipeline: 'notes', recallFullMaxChars: 120,
    privateWorkspaces: ['/repo/secret'], disabledWorkspaces: ['/repo/off'], ...cfgOver,
  })
  const rankCfg = { ...cfg.decay, ...cfg.scoring }
  const search = createSearch({ cfg, rankCfg, embedder: lexicalEmbedder(), logger: { info: () => {} } })
  const store = { memories: memoryTable(), hotbuffer: memoryTable(), notes: memoryTable(), captures: memoryTable(), audit: memoryTable() }
  for (const c of captures) await store.captures.put(c.id, c)
  for (const h of hot) await store.hotbuffer.put(h.id, h)
  for (const n of notes) {
    await store.notes.put(n.id, n)
    search.upsertMemory(n)
  }
  const reads = []
  const services = withSessionQuery
    ? { sessionQuery: { readSession: async (id) => { reads.push(id); return sessions[id] ?? null } } }
    : {}
  const fake = createFakeCtx({ services })
  const workspace = {
    resolve: async (cwd) => {
      const id = String(cwd ?? '')
      const label = id.split('/').filter(Boolean).pop() ?? id
      return { id, label }
    },
  }
  const audit = { writes: [], write: async (kind, detail, sessionId) => { audit.writes.push({ kind, detail, sessionId }) } }
  const logger = { info: () => {} }
  const ops = createMemoryOps({ ctx: fake.ctx, cfg, rankCfg, store, search, hotbuffer: { cascadeHidden: async () => {} }, turns: undefined, workspace, audit, logger })
  const tool = createRecallTool({
    ctx: fake.ctx, cfg, rankCfg, search, store, workspace, audit, usage: undefined, logger, ops,
    isDisabledHere: () => false, disabledText: 'disabled',
  })
  const execute = (args, cwd = '/repo/a') => tool.execute(args, { agent: { session: { id: 'sess-current', header: { cwd } } } })
  return { cfg, store, reads, audit, execute, search }
}

test('memory_recall 按 n_ 展开:逐条列出可见来源的会话/回合/序号并给有界原文;隐藏/跨域/停用/缺失来源不泄原文', async () => {
  const captures = [
    capture('c_pub', { sessionId: 'sess-pub', turnStart: 1, turnEnd: 2, startSeq: 2, endSeq: 4, content: 'CAPTURE_BODY_NOT_EXPOSED' }),
    capture('c_hidden', { sessionId: 'sess-hidden', hidden: true, status: 'hidden', content: 'HIDDEN_CAPTURE_SECRET' }),
    capture('c_private', { workspaceId: '/repo/secret', workspaceLabel: 'secret', sessionId: 'sess-private', content: 'PRIVATE_CAPTURE_SECRET' }),
    capture('c_off', { workspaceId: '/repo/off', workspaceLabel: 'off', sessionId: 'sess-off', content: 'DISABLED_CAPTURE_SECRET' }),
    capture('c_second', { sessionId: 'sess-pub', turnStart: 5, turnEnd: 6, startSeq: 12, endSeq: 14, content: 'SECOND_CAPTURE_BODY' }),
  ]
  const longUser = `PUBLIC_ORIGINAL_HEAD ${'X'.repeat(600)} TAIL_ORIGINAL_MARK`
  const sessions = {
    'sess-pub': { session: { cwd: '/repo/a' }, events: sessionEvents(longUser) },
    'sess-hidden': { session: { cwd: '/repo/a' }, events: sessionEvents('HIDDEN_SESSION_SECRET') },
    'sess-private': { session: { cwd: '/repo/secret' }, events: sessionEvents('PRIVATE_SESSION_SECRET') },
    'sess-off': { session: { cwd: '/repo/off' }, events: sessionEvents('DISABLED_SESSION_SECRET') },
  }
  const notes = [
    note(NOTE_ID, {
      title: '回复偏好', sourceCaptureIds: ['c_pub', 'c_hidden', 'c_private', 'c_off', 'c_missing', 'c_second'],
    }),
    note(HIDDEN_NOTE_ID, { hidden: true, sourceCaptureIds: ['c_pub'] }),
  ]
  const env = await buildEnv({ notes, captures, sessions })
  const out = await env.execute({ query: NOTE_ID })
  const text = out.text
  assert.ok(text.startsWith(INJECT_WRAPPER_HEADER), '统一数据包裹头')
  assert.ok(text.includes(`[${NOTE_ID}]`) && text.includes('主题笔记(repo-a'), '含笔记标题行/工作区标签')
  assert.ok(text.includes('【回复偏好】') && text.includes('当前结论'), '展开笔记正文')
  assert.ok(text.includes('来源纪要(6 条):'))

  assert.ok(text.includes('- c_pub:会话 sess-pub · 回合 1~2 · 序号 2~4 · 工作区 repo-a'), '列出来源的会话/回合/序号范围')
  assert.ok(text.includes('原文片段:'), '可见来源尝试展开原文')
  assert.ok(text.includes('PUBLIC_ORIGINAL_HEAD'), '原文片段来自 ops.expandOriginal 的会话区间')
  assert.equal(text.includes('OUT_OF_RANGE_SECRET'), false, '区间外会话内容不出现')
  assert.equal(text.includes('CAPTURE_BODY_NOT_EXPOSED'), false, '不直接暴露纪要底稿正文')
  const marker = '  原文片段: '
  const fragStart = text.indexOf(marker, text.indexOf('- c_pub:'))
  assert.ok(fragStart >= 0, '找到公开来源的原文片段行')
  const fragEnd = text.indexOf('\n- c_hidden:', fragStart)
  const fragment = text.slice(fragStart + marker.length, fragEnd < 0 ? undefined : fragEnd)
  assert.ok(fragment.includes('PUBLIC_ORIGINAL_HEAD'), '原文片段来自会话区间')
  assert.ok(fragment.length <= env.cfg.recallFullMaxChars, `原文片段受 recallFullMaxChars(${env.cfg.recallFullMaxChars}) 约束: ${fragment.length}`)

  assert.ok(text.includes('- c_second:会话 sess-pub · 回合 5~6 · 序号 12~14 · 工作区 repo-a'), '同会话多条来源各自列范围')
  assert.ok(text.includes('- c_hidden:来源纪要已彻底隐藏'), '隐藏来源明确提示')
  assert.equal(text.includes('HIDDEN_CAPTURE_SECRET') || text.includes('HIDDEN_SESSION_SECRET'), false, '隐藏来源正文/原文不出现')
  assert.ok(text.includes('- c_private:来源不在当前工作区可见范围,不展开。'), '隐私跨域来源拒绝展开')
  assert.equal(text.includes('PRIVATE_CAPTURE_SECRET') || text.includes('PRIVATE_SESSION_SECRET'), false, '跨域来源正文/原文不出现')
  assert.ok(text.includes('- c_off:来源不在当前工作区可见范围,不展开。'), '停用工作区来源拒绝展开')
  assert.equal(text.includes('DISABLED_CAPTURE_SECRET') || text.includes('DISABLED_SESSION_SECRET'), false)
  assert.ok(text.includes('- c_missing:来源纪要已不存在或不可查,无法展开原文。'), '缺失来源明确说明')
  assert.deepEqual([...new Set(env.reads)], ['sess-pub'], '只对可见来源的会话读盘;隐藏/跨域/停用来源不读')
  assert.equal(env.audit.writes.some((w) => w.kind === 'recall-out-of-scope'), true, '越界来源留审计')

  // 彻底隐藏的笔记:id 直达仍拒绝,不展开任何来源
  const hidden = await env.execute({ query: HIDDEN_NOTE_ID })
  assert.ok(hidden.text.includes('硬屏蔽'), hidden.text)
  assert.equal(hidden.text.includes('PUBLIC_ORIGINAL_HEAD'), false)
})

test('memory_recall 按 n_ 展开:无法展开或日志缺失时明确提示而非假装有原文;隐藏区间内原文不出现', async () => {
  const captures = [capture('c_pub', { sessionId: 'sess-pub', startSeq: 1, endSeq: 4, turnStart: 1, turnEnd: 1 })]
  const notes = [note(NOTE_ID, { sourceCaptureIds: ['c_pub'] })]

  const noPipe = await buildEnv({ notes, captures, withSessionQuery: false })
  const out1 = await noPipe.execute({ query: NOTE_ID })
  assert.ok(out1.text.includes('原文片段:无法展开'), '会话管道缺席时明确无法展开')
  assert.ok(out1.text.includes('不能当作原文证据'), '不把缺失原文伪装成证据')
  assert.equal(out1.text.includes('原始会话内容'), false)

  const emptyLog = await buildEnv({ notes, captures, sessions: { 'sess-pub': { session: { cwd: '/repo/a' }, events: [] } } })
  const out2 = await emptyLog.execute({ query: NOTE_ID })
  assert.ok(out2.text.includes('原文片段:无法展开'))
  assert.equal(emptyLog.audit.writes.some((w) => w.kind === 'recall-expand-failed'), true, '展开失败记审计')

  // hard forget 的隐藏区间/正文由 ops.expandOriginal 守:同一会话区间被隐藏后不返回原文
  const hot = [{ id: 'hb_hidden_range', sessionId: 'sess-pub', startSeq: 1, endSeq: 4, hidden: true, content: 'SECRET_HIDDEN_SESSION_BODY', turn: 1 }]
  const hiddenRange = await buildEnv({
    notes, captures, hot,
    sessions: { 'sess-pub': { session: { cwd: '/repo/a' }, events: sessionEvents('SECRET_HIDDEN_SESSION_BODY') } },
  })
  const out3 = await hiddenRange.execute({ query: NOTE_ID })
  assert.ok(out3.text.includes('原文片段:无法展开'), 'ops.expandOriginal 守 hidden 后不展开')
  assert.equal(out3.text.includes('SECRET_HIDDEN_SESSION_BODY'), false, '隐藏区间正文不泄露')

  // 来源缺少会话/区间:不调用读盘,明确说明
  const incomplete = [capture('c_pub', { sessionId: '', startSeq: undefined, endSeq: undefined, turnStart: undefined, turnEnd: undefined })]
  const missingRange = await buildEnv({ notes: [note(NOTE_ID, { sourceCaptureIds: ['c_pub'] })], captures: incomplete })
  const out4 = await missingRange.execute({ query: NOTE_ID })
  assert.ok(out4.text.includes('会话 未知') && out4.text.includes('回合范围未知') && out4.text.includes('序号范围未知'))
  assert.ok(out4.text.includes('来源缺少会话或序号区间,无法展开原始会话;不能当作原文证据。'))
  assert.equal(missingRange.reads.length, 0, '信息不全时不读会话日志')
})
