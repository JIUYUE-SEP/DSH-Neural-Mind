/**
 * 总览「最近注入」主题笔记摘要回归(task-5):
 *  - excerptOf 除 memories/hotbuffer 外还按 id 回查 store.notes(n_…),真实 noteRecord 形状;
 *  - 进程内 injectionLog 紧凑 items 行与 usage 持久化 hitIds 行都能回查到笔记正文摘要;
 *  - 摘要截断到 ITEM_EXCERPT_CHARS(160),hard hidden 后摘要在读侧为空(不泄露正文);
 *  - store.notes 缺席/读失败时安静为空,不拖垮整页。
 * 全部内存替身,不碰真实库。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createObserveHandlers } from '../lib/api/observe.js'
import { createInjectionLog } from '../lib/injectionlog.js'
import { memoryTable, testConfig } from './helpers.mjs'

const cfg = testConfig(undefined)
const logger = { info: () => {} }

function noteRecord(id, over = {}) {
  const title = over.title ?? `主题 ${id}`
  const scopeNote = over.scopeNote ?? '范围说明'
  const blocks = over.blocks ?? [{ id: 'b1', role: 'summary', text: `${id} 的当前结论` }]
  return {
    id,
    kind: 'note',
    scope: 'workspace',
    scopeId: 'A:/repo/a',
    workspaceId: 'A:/repo/a',
    workspaceLabel: 'repo-a',
    title,
    scopeNote,
    blocks,
    content: `【${title}】\n范围：${scopeNote}\n${blocks.map((block) => block.text).join('\n')}`,
    topic: title,
    sourceCaptureIds: ['c_1'],
    revision: 1,
    status: 'active',
    source: 'unknown',
    importance: 6,
    confidence: 0.8,
    eventTime: '2026-12-19T01:00:00.000Z',
    createdAt: '2026-12-19T01:00:00.000Z',
    updatedAt: '2026-12-19T02:00:00.000Z',
    evidence: [],
    sessionId: '',
    hidden: false,
    ...over,
  }
}

function makeStore({ notes = true } = {}) {
  const store = {
    memories: memoryTable(),
    hotbuffer: memoryTable(),
    outbox: memoryTable(),
    audit: memoryTable(),
    persisted: true,
  }
  if (notes) store.notes = memoryTable()
  return store
}

test('injections/overview 最近注入:紧凑 items 命中 n_ 主题笔记时回查 store.notes 摘要,截断 160,hidden 为空', async () => {
  const store = makeStore()
  const visible = noteRecord('n_visible', {
    title: '回复偏好',
    scopeNote: '跨项目沟通风格',
    blocks: [{ id: 'b1', role: 'summary', text: '用户偏好简短回复。' }],
  })
  const globalNote = noteRecord('n_global', {
    scope: 'global', scopeId: '__global__', workspaceId: '__global__', workspaceLabel: '关于用户',
    title: '称呼偏好', scopeNote: '跨项目称呼', blocks: [{ id: 'b1', role: 'summary', text: '用户希望被叫小九。' }],
  })
  const longContent = '长'.repeat(200)
  const longNote = noteRecord('n_long', { title: '长主题', content: longContent })
  const hiddenText = '隐藏主题笔记正文-不得回显'
  const hiddenNote = noteRecord('n_hidden', { title: '秘密主题', content: hiddenText, hidden: true })
  for (const note of [visible, globalNote, longNote, hiddenNote]) await store.notes.put(note.id, note)

  const injectionLog = createInjectionLog({ max: 10 })
  // 真实 notes 管线注入记录带紧凑 quality items(含 n_ id)与 hitIds;老行可能只有 hitIds。
  const ts = '2026-12-19T06:00:00.000Z'
  injectionLog.record({
    ts, mode: 'inject', sessionId: 'sess-notes', workspaceLabel: 'repo-a', records: 5, chars: 400,
    hitIds: ['n_visible', 'n_global', 'n_long', 'n_hidden', 'm_gone'],
    items: [
      { id: 'n_visible', r: 0.91, s: 0.95, c: 0.8, e: 0, src: 'unknown', k: 'note' },
      { id: 'n_global', r: 0.82, s: 0.88, c: 0.8, e: 0, src: 'unknown', k: 'note' },
      { id: 'n_long', r: 0.71, s: 0.72, c: 0.8, e: 0, src: 'unknown', k: 'note' },
      { id: 'n_hidden', r: 0.69, s: 0.7, c: 0.8, e: 0, src: 'unknown', k: 'note' },
      { id: 'm_gone', r: 0.5, s: 0.5, c: 0.5, e: 0, src: 'user', k: 'event' },
    ],
  })
  const observe = createObserveHandlers({ cfg, store, logger, injectionLog, workspaces: () => ({ ok: true, workspaces: [] }) })

  const res = observe.injections({ limit: 10 })
  assert.equal(res.ok, true)
  assert.equal(res.rows.length, 1)
  const items = new Map(res.rows[0].items.map((item) => [item.id, item]))
  assert.equal(items.get('n_visible').excerpt, visible.content, '可见主题笔记摘要应含正文(旧实现 excerptOf 不查 notes → 空串)')
  assert.ok(items.get('n_visible').excerpt.includes('用户偏好简短回复。'))
  assert.equal(items.get('n_global').excerpt, globalNote.content, '全局主题笔记同样可按 id 回查')
  assert.equal(items.get('n_long').excerpt, `${'长'.repeat(160)}…[截断,原 200 字符]`, '截断到 ITEM_EXCERPT_CHARS=160')
  assert.equal(items.get('n_hidden').excerpt, '', 'hard hidden 的主题笔记摘要必须为空')
  assert.equal(items.get('m_gone').excerpt, '', '记录已不在时摘要为空,整行仍在')
  assert.equal(JSON.stringify(res).includes(hiddenText), false, '响应里不得出现 hidden 笔记正文')

  const overview = await observe.overview()
  assert.equal(overview.ok, true)
  assert.equal(overview.injection.recent.length, 1)
  const unified = new Map(overview.injection.recent[0].items.map((item) => [item.id, item]))
  assert.equal(unified.get('n_visible').excerpt, visible.content, 'overview.injection.recent 走同一摘要回查')
  assert.equal(unified.get('n_long').excerpt.startsWith('长'.repeat(160)), true)
  assert.equal(unified.get('n_hidden').excerpt, '')
  assert.equal(JSON.stringify(overview).includes(hiddenText), false)
})

test('injections/overview:usage 持久化行 hitIds 命中 n_ 笔记可回查;hard hidden 后摘要立即为空', async () => {
  const store = makeStore()
  const visible = noteRecord('n_persisted', { title: '部署习惯', content: '部署习惯:先跑完整测试再发版。' })
  const hidden = noteRecord('n_hidden_persisted', { title: '隐私主题', content: 'PRIV_NOTE_BODY 不应泄露', hidden: true })
  await store.notes.put(visible.id, visible)
  await store.notes.put(hidden.id, hidden)
  const persisted = {
    id: 'r_note_persist', ts: '2026-12-19T05:00:00.000Z', mode: 'inject', records: 2, chars: 120,
    sessionId: 'abcd1234', workspaceLabel: 'repo-a', hitIds: ['n_persisted', 'n_hidden_persisted'],
  }
  const usage = {
    snapshot: ({ recent = 20 } = {}) => ({
      available: true,
      persisted: true,
      days: [],
      totals: { counters: {}, quality: null },
      recent: [persisted].slice(0, recent),
      lastFlushAt: '',
      lastPrunedAt: '',
      retention: null,
    }),
  }
  const observe = createObserveHandlers({ cfg, store, logger, usage, workspaces: () => ({ ok: true, workspaces: [] }) })
  const before = observe.injections({ limit: 10 })
  assert.equal(before.ok, true)
  const byId = new Map(before.rows[0].items.map((item) => [item.id, item]))
  assert.equal(byId.get('n_persisted').excerpt, visible.content, 'usage 持久化行按 id 回查到主题笔记正文')
  assert.equal(byId.get('n_hidden_persisted').excerpt, '', '已硬隐藏的笔记摘要为空')
  assert.equal(JSON.stringify(before).includes('PRIV_NOTE_BODY'), false)

  // hard hidden 后(in-component 表更新)同一持久化行再读:摘要闭嘴,行仍在。
  await store.notes.update(visible.id, (cur) => ({ ...cur, hidden: true }))
  const after = observe.injections({ limit: 10 })
  const afterById = new Map(after.rows[0].items.map((item) => [item.id, item]))
  assert.equal(afterById.get('n_persisted').excerpt, '', 'hard hidden 后正文摘要必须为空')
  const detail = JSON.stringify(after)
  assert.equal(detail.includes('先跑完整测试再发版'), false)
  assert.equal(after.rows[0].items.length, 2, '摘要为空不丢整行/明细项')

  const overview = await observe.overview()
  const unified = new Map(overview.injection.recent[0].items.map((item) => [item.id, item]))
  assert.equal(unified.get('n_persisted').excerpt, '')
  assert.equal(unified.get('n_hidden_persisted').excerpt, '')
})

test('injections:store.notes 缺席或读取抛错时摘要按空处理,不拖垮整页', async () => {
  const store = makeStore({ notes: false })
  const injectionLog = createInjectionLog({ max: 5 })
  injectionLog.record({ mode: 'inject', hitIds: ['n_missing_table'], records: 1, chars: 10 })
  const observe = createObserveHandlers({ cfg, store, logger, injectionLog })
  const res = observe.injections({ limit: 5 })
  assert.equal(res.ok, true)
  assert.equal(res.rows[0].items[0].excerpt, '')

  const broken = makeStore()
  broken.notes = { get: () => { throw new Error('notes table broken') } }
  const observeBroken = createObserveHandlers({ cfg, store: broken, logger, injectionLog })
  const brokenRes = observeBroken.injections({ limit: 5 })
  assert.equal(brokenRes.ok, true)
  assert.equal(brokenRes.rows[0].items[0].excerpt, '')
})

test('笔记存储域降级:主域落盘但 notes 域不可用时 stats/overview 明确标记未落盘，正常时如实为 true', async () => {
  const healthy = makeStore()
  healthy.notesPersisted = true
  await healthy.notes.put('n_ok', noteRecord('n_ok'))
  const observeHealthy = createObserveHandlers({ cfg, store: healthy, logger, workspaces: () => ({ ok: true, workspaces: [] }) })
  const okStats = observeHealthy.stats()
  assert.equal(okStats.persisted, true)
  assert.equal(okStats.notesPersisted, true)
  const okOverview = await observeHealthy.overview()
  assert.equal(okOverview.stats.notesPersisted, true)
  assert.equal(okOverview.curation.persisted, true)
  assert.equal(okOverview.notes.total, 1)

  // 主域打开成功、notes 独立域打开失败(store.open 的实际降级形态):内存表仍有本轮数据,
  // 但 API 必须明确 notesPersisted=false / curation.persisted=false,不能只报 persisted=true。
  const degraded = makeStore()
  degraded.notesPersisted = false
  await degraded.notes.put('n_volatile', noteRecord('n_volatile'))
  const observeDegraded = createObserveHandlers({ cfg, store: degraded, logger, workspaces: () => ({ ok: true, workspaces: [] }) })
  const badStats = observeDegraded.stats()
  assert.equal(badStats.persisted, true, '主域真实状态不变')
  assert.equal(badStats.notesPersisted, false, '笔记域降级必须下发 false')
  assert.equal(badStats.notes.total, 1, '本轮内存里仍能看到条目,因此更需要告警')
  const badOverview = await observeDegraded.overview()
  assert.equal(badOverview.stats.persisted, true)
  assert.equal(badOverview.stats.notesPersisted, false)
  assert.equal(badOverview.curation.persisted, false)
})
