/**
 * 「记忆」页工作区主题笔记分支 + 立即整理新状态文案:
 *  - 长期记忆列表能列出工作区主题笔记(标题/范围/当前结论/更新时间/已归档);
 *  - 可按“主题笔记”类型筛选;请求仍显式 scope:'memory';
 *  - 详情展示范围/版本/正文/来源纪要;归档/恢复/彻底隐藏复用既有按钮动作并刷新列表/总览;
 *  - 立即整理(applied/noop/empty/disabled/failed/model-unavailable)给明确完成/原因文案。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collectText, collectByProp, mountMemoryPage, clickTab } from './helpers-client.mjs'
import { healthyOverview } from './helpers-console-fixtures.mjs'
import { zh, en } from '../lib/client/locale.js'

const textOf = (node) => collectText(node).join('')

const noteRow = (over = {}) => ({
  id: 'n_0123456789abcdef0123', kind: 'note', scope: 'workspace', status: 'active',
  title: '依赖管理', scopeNote: '只记这个项目使用的包管理器',
  content: '【依赖管理】\n范围：只记这个项目使用的包管理器\n项目统一用 pnpm 管理依赖。\n不要用 npm。',
  blocks: [
    { id: 'b1', role: 'summary', text: '项目统一用 pnpm 管理依赖。' },
    { id: 'b2', role: 'detail', text: '不要用 npm。' },
  ],
  revision: 2, updatedAt: '2026-12-19T06:00:00.000Z', createdAt: '2026-12-19T01:00:00.000Z',
  workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a', sourceCaptureIds: ['c_1', 'c_2'], sourceWorkspaces: [{ id: 'A:/repo/a', label: 'repo-a' }],
  private: false, hidden: false, ...over,
})
const eventRow = {
  id: 'm_event', kind: 'event', status: 'active', content: '旧事件正文', workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a',
  createdAt: '2026-12-19T01:00:00.000Z', eventTime: '2026-12-19T01:00:00.000Z',
}

test('记忆页:工作区主题笔记可列出/按类型筛选/看详情,并归档、恢复、彻底隐藏后刷新', async () => {
  const state = {
    event: { ...eventRow },
    note: noteRow(),
    archivedNote: noteRow({
      id: 'n_aaaaaaaaaaaaaaaaaaaa', title: '发布流程', status: 'archived', archiveReason: 'user-archived',
      content: '【发布流程】\n范围：发布步骤\n先跑测试再发版。', blocks: [{ id: 'b1', role: 'summary', text: '先跑测试再发版。' }],
      updatedAt: '2026-12-19T04:00:00.000Z', sourceCaptureIds: ['c_3'], revision: 1,
    }),
  }
  let hidden = new Set()
  const visible = () => [state.event, state.note, state.archivedNote].filter((r) => !hidden.has(r.id))
  const mounted = await mountMemoryPage({
    payloads: {
      overview: healthyOverview(),
      list: (body) => {
        let rows = visible()
        if (body.kind) rows = rows.filter((r) => r.kind === body.kind)
        if (body.status) rows = rows.filter((r) => r.status === body.status)
        return {
          ok: true, total: rows.length, rows: rows.map((r) => ({ ...r })),
          facets: {
            status: {
              active: visible().filter((r) => r.status === 'active').length,
              staged: 0,
              archived: visible().filter((r) => r.status === 'archived').length,
            },
            kinds: { event: visible().filter((r) => r.kind === 'event').length, note: visible().filter((r) => r.kind === 'note').length },
            workspaces: [{ id: 'A:/repo/a', label: 'repo-a', count: visible().length }],
          },
        }
      },
      detail: (body) => {
        const row = visible().find((r) => r.id === body.id)
        if (row === undefined || hidden.has(body.id)) return { ok: false, error: '记忆不存在' }
        if (row.kind === 'note') {
          return {
            ok: true,
            row: {
              ...row, evidence: [], filePaths: [], confidence: 0.8, suspect: false, vectors: { current: 'lex-test', currentHasVectors: true, count: 1, models: [] },
              chunkCount: 2, embeddingModel: 'lex-test', sessionId: '', sourceRange: null, sourceExpandable: false,
            },
          }
        }
        return { ok: true, row: { ...row, evidence: [], filePaths: [], sessionId: 'sess-abcdefghijkl', sourceExpandable: false } }
      },
      archive: (body) => {
        for (const row of [state.event, state.note, state.archivedNote]) if (row.id === body.id) row.status = 'archived'
        return { ok: true }
      },
      restore: (body) => {
        for (const row of [state.event, state.note, state.archivedNote]) if (row.id === body.id) row.status = 'active'
        return { ok: true }
      },
      hide: (body) => {
        hidden.add(body.id)
        return { ok: true, hidden: true }
      },
    },
  })
  try {
    let tree = await clickTab(mounted.harness, mounted.harness.rerender(), 'memories')
    await mounted.harness.settle(6)
    tree = mounted.harness.rerender()
    const listCalls = () => mounted.calls.filter((c) => c.action === 'list')
    assert.equal(listCalls()[0].body.scope, 'memory')
    let items = collectByProp(tree, 'data-memory-id')
    assert.deepEqual(items.map((n) => n.props['data-memory-id']), [state.event.id, state.note.id, state.archivedNote.id])
    const noteItem = collectByProp(tree, 'data-memory-id').find((n) => n.props['data-memory-id'] === state.note.id)
    assert.equal(noteItem.props['data-memory-kind'], 'note')
    const noteText = textOf(noteItem)
    assert.ok(noteText.includes('依赖管理'), '列表显示标题')
    assert.ok(noteText.includes('只记这个项目使用的包管理器'), '列表显示范围说明')
    assert.ok(noteText.includes('项目统一用 pnpm 管理依赖。'), '列表显示当前结论')
    assert.ok(noteText.includes('memKindNote'), '类型徽章为主题笔记')
    assert.ok(noteText.includes('memActive'))
    const noteTime = collectByProp(noteItem, 'title').find((n) => n.props.className?.includes('mem-item-time'))
    assert.equal(noteTime.props.title, '2026-12-19T06:00:00.000Z', '主题笔记列表时间用 updatedAt')
    const archivedItem = collectByProp(tree, 'data-memory-id').find((n) => n.props['data-memory-id'] === state.archivedNote.id)
    assert.ok(textOf(archivedItem).includes('memArchived'), '已归档笔记显示已归档')
    assert.ok(textOf(archivedItem).includes('先跑测试再发版。'))

    // 类型筛选:主题笔记
    const kindBtn = collectByProp(tree, 'data-filter-kind').find((n) => n.props['data-filter-kind'] === 'note')
    assert.ok(kindBtn, '类型筛选提供“主题笔记”')
    assert.ok(textOf(kindBtn).includes('memKindNote'))
    kindBtn.props.onClick()
    await mounted.harness.settle(6)
    tree = mounted.harness.rerender()
    assert.equal(listCalls().at(-1).body.kind, 'note')
    assert.deepEqual(collectByProp(tree, 'data-memory-id').map((n) => n.props['data-memory-id']), [state.note.id, state.archivedNote.id])
    // 回到全部类型
    collectByProp(tree, 'data-filter-kind').find((n) => n.props['data-filter-kind'] === 'all').props.onClick()
    await mounted.harness.settle(6)
    tree = mounted.harness.rerender()

    // 打开详情
    collectByProp(tree, 'data-memory-id').find((n) => n.props['data-memory-id'] === state.note.id).props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.filter((c) => c.action === 'detail').at(-1).body.id, state.note.id)
    assert.equal(collectByProp(tree, 'data-note-title')[0].children[0], '依赖管理')
    assert.ok(textOf(tree).includes('只记这个项目使用的包管理器'))
    assert.ok(textOf(tree).includes('项目统一用 pnpm 管理依赖。'))
    assert.ok(textOf(tree).includes('不要用 npm。'))
    assert.ok(textOf(tree).includes('c_1, c_2'), '详情显示来源纪要 id')
    assert.ok(textOf(tree).includes('memNoteRevision'))
    assert.equal(collectByProp(tree, 'data-action').some((n) => n.props['data-action'] === 'memory-sensitive'), false, '主题笔记不显示敏感标记按钮')
    assert.ok(collectByProp(tree, 'data-action').some((n) => n.props['data-action'] === 'memory-archive'))
    assert.ok(collectByProp(tree, 'data-action').some((n) => n.props['data-action'] === 'memory-hide'))

    // 归档
    const overviewBefore = mounted.calls.filter((c) => c.action === 'overview').length
    collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === 'memory-archive').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'archive').map((c) => c.body), [{ action: 'archive', id: state.note.id }])
    assert.equal(state.note.status, 'archived')
    assert.ok(collectByProp(tree, 'data-action').some((n) => n.props['data-action'] === 'memory-restore'), '归档后详情给恢复按钮')
    assert.equal(mounted.calls.filter((c) => c.action === 'list').length >= 3, true, '写后重载列表')
    assert.equal(mounted.calls.filter((c) => c.action === 'overview').length, overviewBefore + 1)

    // 恢复
    collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === 'memory-restore').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'restore').map((c) => c.body), [{ action: 'restore', id: state.note.id }])
    assert.equal(state.note.status, 'active')
    assert.ok(collectByProp(tree, 'data-action').some((n) => n.props['data-action'] === 'memory-archive'))

    // 彻底隐藏(两步确认)
    collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === 'memory-hide').props.onClick()
    tree = mounted.harness.rerender()
    assert.ok(collectByProp(tree, 'data-action').some((n) => n.props['data-action'] === 'memory-hide-confirm'))
    collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === 'memory-hide-confirm').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'hide').map((c) => c.body), [{ action: 'hide', id: state.note.id }])
    assert.equal(hidden.has(state.note.id), true)
    assert.equal(collectByProp(tree, 'data-memory-id').some((n) => n.props['data-memory-id'] === state.note.id), false, '隐藏后列表不再显示')
    assert.equal(collectByProp(tree, 'data-detail-id').length, 0, '隐藏后详情退回占位')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('立即整理新状态文案:完成/无新增/无待整理/已关闭/失败原因都走中文与英文词典,旧状态键仍保留', () => {
  for (const key of ['ovCurateApplied', 'ovCurateNoop', 'ovCurateEmpty', 'ovCurateDisabled', 'ovCurateFailed', 'ovCurateModelUnavailable', 'ovCurateHiddenRanges', 'ovCurateAbandoned', 'ovCurateUnfinished']) {
    assert.ok(typeof zh[key] === 'string' && zh[key].trim() !== '', `zh 缺 ${key}`)
    assert.ok(typeof en[key] === 'string' && en[key].trim() !== '', `en 缺 ${key}`)
  }
  assert.ok(zh.ovCurateApplied.includes('整理完成') && zh.ovCurateApplied.includes('{processed}') && zh.ovCurateApplied.includes('{notes}'))
  assert.ok(zh.ovCurateEmpty.includes('没有待整理'))
  assert.ok(zh.ovCurateNoop.includes('没有可写入的新增内容'))
  assert.ok(zh.ovCurateModelUnavailable.includes('{reason}'))
  assert.ok(zh.ovCurateFailed.includes('{reason}'))
  assert.ok(zh.ovCurateUnfinished.includes('稍后重试') && /[\u4e00-\u9fff]/.test(zh.ovCurateUnfinished))
  assert.equal(/[\u4e00-\u9fff]/.test(en.ovCurateApplied), false)
  assert.equal(/[\u4e00-\u9fff]/.test(en.ovCurateUnfinished), false)
  for (const key of ['ovCurateScheduled', 'ovCurateRunning', 'ovCurateThrottled', 'ovCurateDisabled', 'ovCurateUnavailable', 'ovCurateFailed']) {
    assert.ok(typeof zh[key] === 'string' && typeof en[key] === 'string', `旧状态文案保留:${key}`)
  }
})
