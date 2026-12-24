/**
 * 记忆时间标注回归:
 *  - 注入统一显示本地绝对时间(精确到分钟)+ 时区偏移;
 *  - 系统时区变化后不推翻原时区时间,只在旁边附当前时区换算说明;
 *  - 旧记录缺 tz 时按当前时区显示;主题笔记标"更新于",热缓冲行标"刚才";
 *  - 写入路径把当前 IANA 时区记入记录 tz,字段经 schema 校验不被剥掉。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatMemoryTime, currentTimeZone } from '../lib/time-label.js'
import { renderHit } from '../lib/inject-render.js'
import { renderNoteHit } from '../lib/notes-render.js'
import { assembleInjectionText, createAccumulator, TIME_LEGEND_LINE } from '../lib/inject-assemble.js'
import { INJECT_WRAPPER_HEADER } from '../lib/admission.js'
import { createHotBuffer } from '../lib/hotbuffer.js'
import { memoryRecord, hotEntry, noteRecord } from '../lib/schema.js'
import { memoryTable, testConfig } from './helpers.mjs'

test('时间标注:同区只标原时区;换区后保留原时区时间并在旁边注明当前时区换算', () => {
  const iso = '2026-12-20T11:45:00.000Z'
  assert.equal(
    formatMemoryTime(iso, { timeZone: 'Asia/Shanghai', currentTimeZone: 'Asia/Shanghai' }),
    '2026-12-20 19:45 (UTC+8)',
  )
  assert.equal(
    formatMemoryTime(iso, { timeZone: 'Asia/Shanghai', currentTimeZone: 'Australia/Sydney' }),
    '2026-12-20 19:45 (UTC+8)〔当前时区：2026-12-20 22:45 (UTC+11)〕',
    '澳大利亚夏令时 UTC+11:原北京时间保留,旁边附换算',
  )
  assert.equal(
    formatMemoryTime('2026-06-20T11:45:00.000Z', { timeZone: 'Asia/Shanghai', currentTimeZone: 'Australia/Sydney' }),
    '2026-06-20 19:45 (UTC+8)〔当前时区：2026-06-20 21:45 (UTC+10)〕',
    '澳大利亚冬令时按该时刻实际偏移 UTC+10 换算,不是写死 +11',
  )
  assert.equal(
    formatMemoryTime(iso, { timeZone: 'Asia/Kolkata', currentTimeZone: 'America/New_York' }),
    '2026-12-20 17:15 (UTC+5:30)〔当前时区：2026-12-20 06:45 (UTC-5)〕',
    '半小时时区与负偏移照常标注',
  )
  assert.equal(
    formatMemoryTime(iso, { timeZone: 'Asia/Shanghai', currentTimeZone: 'Asia/Singapore' }),
    '2026-12-20 19:45 (UTC+8)',
    '换到同一偏移的时区不重复附换算',
  )
})

test('时间标注:旧记录缺 tz 或 tz 非法时按当前时区显示;坏时间不崩', () => {
  const iso = '2026-12-20T11:45:00.000Z'
  assert.equal(formatMemoryTime(iso, { currentTimeZone: 'Australia/Sydney' }), '2026-12-20 22:45 (UTC+11)')
  assert.equal(formatMemoryTime(iso, { timeZone: 'Not/AZone', currentTimeZone: 'Australia/Sydney' }), '2026-12-20 22:45 (UTC+11)')
  assert.equal(formatMemoryTime('not-a-date', { timeZone: 'Asia/Shanghai' }), '时间未知')
  assert.equal(formatMemoryTime(undefined, { timeZone: 'Asia/Shanghai' }), '时间未知')
  assert.equal(typeof currentTimeZone(), 'string')
  assert.ok(currentTimeZone().length > 0)
})

test('注入渲染:热缓冲行与主题笔记统一带绝对时间与换算说明', () => {
  const iso = '2026-12-20T11:45:00.000Z'
  const sydney = 'Australia/Sydney'
  const shanghai = 'Asia/Shanghai'
  const cfg = testConfig({ excerptChars: 300 })
  const hotRecord = {
    id: 'hb_tz', content: '带时区的热缓冲原文', sessionId: 's-now',
    workspaceId: 'ws-a', workspaceLabel: 'proj', turn: 1, startSeq: 1, endSeq: 2,
    eventTime: iso, createdAt: iso, digested: false, tz: shanghai,
  }
  const hotText = renderHit({ id: 'hb_tz', ref: 'hot', record: hotRecord },
    { currentSessionId: 's-now', current: { workspaceId: 'ws-a' }, cfg, queryTokens: [], search: { excerptFor: () => '带时区的热缓冲原文' }, currentTimeZone: sydney })
  assert.equal(hotText.text, '[proj · 2026-12-20 19:45 (UTC+8)〔当前时区：2026-12-20 22:45 (UTC+11)〕] 刚才:「带时区的热缓冲原文」')
  const sameZoneText = renderHit({ id: 'hb_tz', ref: 'hot', record: hotRecord },
    { currentSessionId: 's-now', current: { workspaceId: 'ws-a' }, cfg, queryTokens: [], search: { excerptFor: () => '带时区的热缓冲原文' }, currentTimeZone: shanghai })
  assert.equal(sameZoneText.text, '[proj · 2026-12-20 19:45 (UTC+8)] 刚才:「带时区的热缓冲原文」')
  const otherSessionText = renderHit({ id: 'hb_tz', ref: 'hot', record: hotRecord },
    { currentSessionId: 's-other', current: { workspaceId: 'ws-a' }, cfg, queryTokens: [], search: { excerptFor: () => '带时区的热缓冲原文' }, currentTimeZone: shanghai })
  assert.ok(otherSessionText.text.includes('就在刚才(另一个会话里):「带时区的热缓冲原文」'), otherSessionText.text)
  const crossWorkspaceText = renderHit({ id: 'hb_tz', ref: 'hot', record: hotRecord },
    { currentSessionId: 's-now', current: { workspaceId: 'ws-b' }, cfg, queryTokens: [], search: { excerptFor: () => '带时区的热缓冲原文' }, currentTimeZone: shanghai })
  assert.ok(crossWorkspaceText.text.startsWith('[来自「proj」 · 2026-12-20 19:45 (UTC+8)]'), crossWorkspaceText.text)
  assert.throws(
    () => renderHit({ id: 'm_old', ref: 'mem', record: { id: 'm_old', content: '旧事件', createdAt: iso, tz: shanghai } },
      { currentSessionId: 's-now', current: { workspaceId: 'ws-a' }, cfg, queryTokens: [], search: { excerptFor: () => '旧事件' }, currentTimeZone: shanghai }),
    /仅用于 L0 热缓冲/,
    '旧式事件不再走注入渲染',
  )

  const note = {
    id: 'n_tz', kind: 'note', scope: 'workspace', scopeId: 'ws-a', workspaceId: 'ws-a', workspaceLabel: 'proj',
    title: '主题', scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '当前结论' }],
    content: '【主题】\n范围：范围\n当前结论', topic: '主题', sourceCaptureIds: [], revision: 1, status: 'active',
    source: 'unknown', importance: 6, confidence: 0.8, eventTime: iso, createdAt: iso, updatedAt: iso,
    evidence: [], sessionId: '', tz: shanghai,
  }
  const noteText = renderNoteHit({ record: note }, { currentTimeZone: sydney }).text
  assert.ok(noteText.startsWith('[n_tz] [proj · 更新于 2026-12-20 19:45 (UTC+8)〔当前时区：2026-12-20 22:45 (UTC+11)〕]\n'), noteText)
  const sameZoneNoteText = renderNoteHit({ record: note }, { currentTimeZone: shanghai }).text
  assert.ok(sameZoneNoteText.startsWith('[n_tz] [proj · 更新于 2026-12-20 19:45 (UTC+8)]\n'), sameZoneNoteText)
})

test('schema:memoryRecord/hotEntry/noteRecord 保留可选 tz;旧记录没有 tz 仍合法', () => {
  const mem = {
    id: 'm_1', content: '内容', kind: 'event', source: 'user', importance: 5, confidence: 0.8,
    eventTime: '2026-12-20T11:45:00.000Z', workspaceId: 'ws', sessionId: 's', evidence: [], status: 'active',
    createdAt: '2026-12-20T11:45:00.000Z', tz: 'Asia/Shanghai',
  }
  assert.equal(memoryRecord.parse(mem).tz, 'Asia/Shanghai')
  const { tz: _tz1, ...memNoTz } = mem
  assert.equal(memoryRecord.parse(memNoTz).tz, undefined)

  const hot = { id: 'hb_1', sessionId: 's', workspaceId: 'ws', turn: 1, startSeq: 1, endSeq: 2, content: '原文', digested: false, createdAt: mem.createdAt, tz: 'Asia/Shanghai' }
  assert.equal(hotEntry.parse(hot).tz, 'Asia/Shanghai')
  const { tz: _tz2, ...hotNoTz } = hot
  assert.equal(hotEntry.parse(hotNoTz).tz, undefined)

  const note = {
    id: 'n_1', kind: 'note', scope: 'workspace', scopeId: 'ws', workspaceId: 'ws', title: '题', scopeNote: '范围',
    blocks: [{ id: 'b1', role: 'summary', text: '正文' }], content: '正文', topic: '题', sourceCaptureIds: [],
    revision: 1, status: 'active', source: 'unknown', importance: 6, confidence: 0.8,
    eventTime: mem.createdAt, createdAt: mem.createdAt, updatedAt: mem.createdAt, evidence: [], sessionId: '', tz: 'Australia/Sydney',
  }
  assert.equal(noteRecord.parse(note).tz, 'Australia/Sydney')
  const { tz: _tz3, ...noteNoTz } = note
  assert.equal(noteRecord.parse(noteNoTz).tz, undefined)
})

test('写入路径:L0 热缓冲记下写入时的当前时区', async () => {
  const zone = currentTimeZone()
  const hotTable = memoryTable()
  const buffer = createHotBuffer({
    store: { hotbuffer: hotTable },
    search: { upsertHot: () => {}, removeHot: () => {} },
    cfg: testConfig({ hotBufferTtlHours: 48, hotBufferRetainDays: 7 }),
    embedder: { model: 'none', available: async () => false },
    audit: { write: async () => {} },
    logger: { info: () => {}, warn: () => {} },
  })
  await buffer.writeTurn({
    sessionId: 's-hot', turn: 1, startSeq: 1, endSeq: 2,
    userTexts: ['你好'], assistantTexts: ['在的'], toolCalls: [], thinkingTexts: [], truncated: false,
  }, { id: '/ws', label: 'ws' })
  const hotEntries = [...hotTable.entries()]
  assert.equal(hotEntries.length, 1)
  assert.equal(hotEntries[0][1].tz, zone, 'L0 写入时记下当前时区')
})

test('进程时区变化(重启/切到澳大利亚时区)后才发现的换区:原时间始终按记录 tz 保留', () => {
  const previous = process.env.TZ
  process.env.TZ = 'Asia/Shanghai'
  try {
    const iso = '2026-12-20T11:45:00.000Z'
    const shanghai = formatMemoryTime(iso, { timeZone: 'Asia/Shanghai' })
    assert.equal(shanghai, '2026-12-20 19:45 (UTC+8)')
    // 同一秒的 UTC 时刻,分别在两个进程时区下按记录的 tz=Asia/Shanghai 渲染:
    // 原时间不被改写;进程时区变化时旁边出现换算说明。
    process.env.TZ = 'Australia/Sydney'
    assert.equal(currentTimeZone(), 'Australia/Sydney')
    assert.equal(
      formatMemoryTime(iso, { timeZone: 'Asia/Shanghai' }),
      '2026-12-20 19:45 (UTC+8)〔当前时区：2026-12-20 22:45 (UTC+11)〕',
    )
    const rendered = renderHit({ id: 'hb_tz_default', ref: 'hot', record: {
      id: 'hb_tz_default', content: '换区后的热缓冲原文', sessionId: 's-now', turn: 1, startSeq: 1, endSeq: 2,
      eventTime: iso, createdAt: iso, workspaceId: 'ws-a', workspaceLabel: 'proj', digested: false, tz: 'Asia/Shanghai',
    } }, { currentSessionId: 's-now', current: { workspaceId: 'ws-a' }, cfg: testConfig(), queryTokens: [], search: { excerptFor: () => '换区后的热缓冲原文' } })
    assert.equal(
      rendered.text,
      '[proj · 2026-12-20 19:45 (UTC+8)〔当前时区：2026-12-20 22:45 (UTC+11)〕] 刚才:「换区后的热缓冲原文」',
      '真实注入渲染默认按进程当前时区附换算说明,原时区时间不变',
    )
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
})

test('注入时间说明:每次注入只在开头出现一行图例,不重复跟到每条记忆后面,并计入初始已用字数', () => {
  const text = assembleInjectionText({
    lines: ['- [m_1] [proj · 2026-12-20 19:45 (UTC+8)] 第一条', '- [m_2] [proj · 2026-12-20 20:00 (UTC+8)] 第二条'],
  })
  assert.equal(text.split(TIME_LEGEND_LINE).length - 1, 1, '图例每次注入只出现一次')
  const legendAt = text.indexOf(TIME_LEGEND_LINE)
  assert.ok(legendAt > text.indexOf(INJECT_WRAPPER_HEADER), '图例在包裹头之后')
  assert.ok(legendAt < text.indexOf('- [m_1]'), '图例在第一条记忆之前')
  assert.equal((text.match(/时间说明：/g) ?? []).length, 1, '不往每条记忆后面重复贴说明')
  assert.ok(text.includes('- [m_1] [proj · 2026-12-20 19:45 (UTC+8)] 第一条'), '记忆行保持干净')
  assert.equal(text.includes('待定'), false, '旧未决段不再拼进注入文本')
  assert.equal(createAccumulator().used, INJECT_WRAPPER_HEADER.length + 2 + TIME_LEGEND_LINE.length + 1, '初始已用字数包含包裹头、换行和图例')
})
