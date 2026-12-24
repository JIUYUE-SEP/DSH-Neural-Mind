/**
 * 【关于用户】控制台契约:
 *  - 「画像」改名「用户说明」:导航/配置/总览/面板文案统一,不再残留“画像”字样(配置键/接口名不变);
 *  - 新增独立页签 about,原 9 个入口仍可达;空态文案为“还没有关于你的长期笔记”;
 *  - 有数据时展示标题/范围/正文/更新时间/来源/版本;隐藏的不显示,已归档的标“已归档”;
 *  - 归档/恢复/彻底隐藏走 noteArchive/noteRestore/noteHide,操作后刷新列表并通知总览;
 *  - 失败就地报错、行保持原态;英文界面无中文残留。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createHarness, collectText, collectByProp, mountMemoryPage, findTab, clickTab, makeFetchRouter,
} from './helpers-client.mjs'
import { healthyOverview } from './helpers-console-fixtures.mjs'
import { initRuntime, fmtDateTime } from '../lib/client/runtime.js'
import { zh, en } from '../lib/client/locale.js'
import { en as enAbout } from '../lib/client/i18n/about.js'
import { AboutCard } from '../lib/client/about-card.js'
import { TABS } from '../lib/client/shell.js'

const makeT = (dict) => (key, vars) => {
  let text = dict[key] ?? key
  for (const [name, value] of Object.entries(vars ?? {})) text = text.replaceAll('{' + name + '}', String(value))
  return text
}
const zhT = makeT(zh)
const enT = makeT(en)

const rowNode = (tree, id) => collectByProp(tree, 'data-about-note').find((n) => n.props['data-about-note'] === id)
const actionNode = (tree, id, action) => collectByProp(rowNode(tree, id), 'data-action').find((n) => n.props['data-action'] === action)
const allAction = (tree, action) => collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === action)

test('改名:「用户说明」统一导航/配置/总览/召回词典,英文同步;词典不再出现“画像”', () => {
  assert.equal(zh.navProfile, '用户说明')
  assert.equal(zh.navAbout, '关于用户')
  assert.equal(en.navProfile, 'User brief')
  assert.equal(en.navAbout, 'About you')
  for (const key of ['profileTitle', 'profileEmptyTitle', 'profileEditorTitle', 'groupProfile', 'ovCheckProfile', 'cfgDiagProfileEmpty', 'perUnconfigured']) {
    assert.ok(zh[key].includes('用户说明'), `${key} 应展示为“用户说明”: ${zh[key]}`)
  }
  assert.equal(zh.auKindProfileSaved, '用户说明已保存')
  const leftovers = Object.entries(zh).filter(([, value]) => String(value).includes('画像'))
  assert.deepEqual(leftovers, [], '中文词典里不再有面向用户的“画像”字样')
  assert.equal(TABS.find((tab) => tab.id === 'profile').label, 'navProfile', '页签 id 仍为 profile(配置键/API/文件名不变)')
  assert.equal(zh.f_profileFile, '用户说明文件路径', '字段标签改了,但配置键 profileFile 不变')
  for (const value of Object.values(enAbout)) assert.equal(/[\u4e00-\u9fff]/.test(value), false, `英文 about 片段含中文: ${value}`)
})

test('外壳:原 9 个入口仍可达并新增 about;进入前不取数,空态显示“还没有关于你的长期笔记”', async () => {
  const mounted = await mountMemoryPage({
    t: zhT,
    payloads: { overview: healthyOverview(), noteList: { ok: true, total: 0, rows: [] } },
  })
  try {
    let tree = mounted.harness.rerender()
    const ids = collectByProp(tree, 'data-tab').map((n) => n.props['data-tab'])
    assert.equal(ids.length, 10)
    for (const id of ['overview', 'memories', 'recall', 'profile', 'identity', 'soul', 'rules', 'config', 'audit', 'about']) {
      assert.ok(ids.includes(id), `入口 ${id} 仍可达`)
    }
    assert.ok(collectText(findTab(tree, 'profile')).join('').includes('用户说明'))
    assert.ok(collectText(findTab(tree, 'about')).join('').includes('关于用户'))
    assert.equal(mounted.calls.filter((call) => call.action === 'noteList').length, 0, '未进入 about 前不取数')

    await clickTab(mounted.harness, tree, 'about')
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.filter((call) => call.action === 'noteList').length, 1)
    const texts = collectText(tree).join('')
    assert.ok(texts.includes('关于用户'))
    assert.ok(texts.includes('还没有关于你的长期笔记'), '空态说明存在')
    assert.equal(collectByProp(tree, 'data-about-note').length, 0)
    assert.ok(collectText(findTab(tree, 'about')).join('').includes('关于用户'))
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('关于用户:展示标题/范围/正文/更新时间/来源/版本,隐藏不显示,归档/恢复/彻底隐藏后刷新列表', async () => {
  const notes = [
    {
      id: 'n_1', title: '回复偏好', scopeNote: '跨项目沟通风格', content: '【回复偏好】\n范围：跨项目沟通风格\n用户偏好简短回复。',
      blocks: [{ id: 'b1', role: 'summary', text: '用户偏好简短回复。' }], status: 'active', revision: 3,
      updatedAt: '2026-12-19T05:00:00.000Z', createdAt: '2026-12-18T01:00:00.000Z',
      sourceCaptureIds: ['c_1', 'c_2'], sourceWorkspaces: [{ id: 'A:/repo/a', label: 'repo-a' }, { id: 'A:/repo/b', label: 'repo-b' }],
      archiveReason: '',
    },
    {
      id: 'n_2', title: '称呼偏好', scopeNote: '称呼与语气', content: '【称呼偏好】\n范围：称呼与语气\n用户希望被叫小九。',
      status: 'archived', revision: 2, updatedAt: '2026-12-19T04:00:00.000Z', createdAt: '2026-12-17T01:00:00.000Z',
      sourceCaptureIds: ['c_1'], sourceWorkspaces: [{ id: 'A:/repo/a', label: 'repo-a' }], archiveReason: 'user-archived',
    },
    {
      id: 'n_3', title: '饮食偏好', scopeNote: '饮食忌口', content: '【饮食偏好】\n范围：饮食忌口\n用户不吃香菜。',
      status: 'active', revision: 1, updatedAt: '2026-12-19T03:00:00.000Z', createdAt: '2026-12-16T01:00:00.000Z',
      sourceCaptureIds: ['c_3'], sourceWorkspaces: [{ id: 'A:/repo/c', label: 'repo-c' }], archiveReason: '',
    },
    { id: 'n_hidden', title: '不该出现的秘密笔记', scopeNote: '隐藏', content: '秘密正文', status: 'active', hidden: true, revision: 1, updatedAt: '2026-12-19T09:00:00.000Z', sourceCaptureIds: [], sourceWorkspaces: [] },
  ]
  let failNext = ''
  const shareSource = (a, b) => (a.sourceCaptureIds ?? []).some((id) => (b.sourceCaptureIds ?? []).includes(id))
  const mounted = await mountMemoryPage({
    t: zhT,
    payloads: {
      overview: healthyOverview(),
      // 故意把一条 hidden:true 混进响应,客户端也必须不再显示(服务端本身已过滤)。
      noteList: () => ({ ok: true, total: notes.filter((n) => n.hidden !== true).length, rows: notes.map((n) => ({ ...n })) }),
      noteArchive: (body) => {
        if (failNext === 'noteArchive') return { ok: false, error: '归档写入被拒绝' }
        const target = notes.find((n) => n.id === body.id)
        target.status = 'archived'
        target.archiveReason = 'user-archived'
        return { ok: true }
      },
      noteRestore: (body) => {
        const target = notes.find((n) => n.id === body.id)
        target.status = 'active'
        target.archiveReason = ''
        return { ok: true }
      },
      noteHide: (body) => {
        if (failNext === 'noteHide') return new Error('隐藏时网络中断')
        const target = notes.find((n) => n.id === body.id)
        const affected = [target.id]
        target.hidden = true
        for (const other of notes) {
          if (other.id === target.id || other.hidden === true) continue
          if (shareSource(other, target)) { other.hidden = true; affected.push(other.id) }
        }
        return { ok: true, hidden: true, id: target.id, notesAffected: affected }
      },
    },
  })
  const listCalls = () => mounted.calls.filter((call) => call.action === 'noteList').length
  const overviewCalls = () => mounted.calls.filter((call) => call.action === 'overview').length
  try {
    await clickTab(mounted.harness, mounted.harness.rerender(), 'about')
    let tree = mounted.harness.rerender()
    assert.equal(listCalls(), 1)
    assert.deepEqual(collectByProp(tree, 'data-about-note').map((n) => n.props['data-about-note']), ['n_1', 'n_2', 'n_3'], '隐藏的不显示')
    assert.equal(rowNode(tree, 'n_hidden'), undefined, '即使响应混入 hidden 行也不显示')

    const n1 = rowNode(tree, 'n_1')
    assert.equal(n1.props['data-about-status'], 'active')
    const n1Text = collectText(n1).join(' ')
    assert.ok(n1Text.includes('回复偏好'), '标题')
    assert.ok(n1Text.includes('跨项目沟通风格'), '范围说明')
    assert.ok(n1Text.includes('用户偏好简短回复。'), '当前结论/正文')
    assert.ok(n1Text.includes(fmtDateTime('2026-12-19T05:00:00.000Z')), '更新时间')
    assert.ok(n1Text.includes('repo-a') && n1Text.includes('repo-b'), '来源工作区')
    assert.ok(n1Text.includes('c_1') && n1Text.includes('c_2'), '来源纪要 id')
    assert.ok(n1Text.includes('第 3 版'), '版本/变更')
    assert.ok(collectText(n1).join(' ').includes('生效中'))
    assert.deepEqual(collectByProp(n1, 'data-action').map((n) => n.props['data-action']), ['note-archive', 'note-hide'])

    const n2 = rowNode(tree, 'n_2')
    assert.equal(n2.props['data-about-status'], 'archived')
    assert.ok(collectText(n2).join(' ').includes('已归档'))
    assert.equal(collectText(n2).join(' ').includes('user-archived'), false, '内部归档原因不直接展示')
    assert.deepEqual(collectByProp(n2, 'data-action').map((n) => n.props['data-action']), ['note-restore', 'note-hide'])

    // 归档 n_1
    let beforeOverview = overviewCalls()
    let beforeList = listCalls()
    actionNode(tree, 'n_1', 'note-archive').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'noteArchive').map((c) => c.body), [{ action: 'noteArchive', id: 'n_1' }])
    assert.equal(notes.find((n) => n.id === 'n_1').status, 'archived')
    assert.equal(rowNode(tree, 'n_1').props['data-about-status'], 'archived', '刷新后行变已归档')
    assert.ok(collectText(rowNode(tree, 'n_1')).join(' ').includes('已归档'))
    assert.ok(actionNode(tree, 'n_1', 'note-restore'), '已归档行提供恢复')
    assert.equal(actionNode(tree, 'n_1', 'note-archive'), undefined)
    assert.ok(listCalls() > beforeList, '操作完刷新列表')
    assert.equal(overviewCalls(), beforeOverview + 1, '写成功通知共享总览')
    assert.ok(collectText(tree).join(' ').includes('已归档,可在列表里恢复。'))

    // 恢复 n_1
    beforeOverview = overviewCalls()
    beforeList = listCalls()
    actionNode(tree, 'n_1', 'note-restore').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'noteRestore').map((c) => c.body), [{ action: 'noteRestore', id: 'n_1' }])
    assert.equal(notes.find((n) => n.id === 'n_1').status, 'active')
    assert.equal(rowNode(tree, 'n_1').props['data-about-status'], 'active')
    assert.ok(actionNode(tree, 'n_1', 'note-archive'))
    assert.ok(actionNode(tree, 'n_1', 'note-hide'))
    assert.ok(listCalls() > beforeList)
    assert.equal(overviewCalls(), beforeOverview + 1)
    assert.ok(collectText(tree).join(' ').includes('已恢复。'))

    // 彻底隐藏先二次确认,可取消;确认后调用 noteHide 并刷新,级联隐藏同源 n_2
    const hideCallsBefore = mounted.calls.filter((c) => c.action === 'noteHide').length
    actionNode(tree, 'n_1', 'note-hide').props.onClick()
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.filter((c) => c.action === 'noteHide').length, hideCallsBefore, '第一下只进入确认态')
    assert.ok(actionNode(tree, 'n_1', 'note-hide-confirm'))
    assert.ok(collectText(tree).join(' ').includes('彻底隐藏后不会再出现在列表里'))
    actionNode(tree, 'n_1', 'note-hide-cancel').props.onClick()
    tree = mounted.harness.rerender()
    assert.equal(actionNode(tree, 'n_1', 'note-hide-confirm'), undefined, '取消不发请求')
    assert.ok(actionNode(tree, 'n_1', 'note-hide'))
    actionNode(tree, 'n_1', 'note-hide').props.onClick()
    tree = mounted.harness.rerender()
    beforeOverview = overviewCalls()
    beforeList = listCalls()
    actionNode(tree, 'n_1', 'note-hide-confirm').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'noteHide').map((c) => c.body), [{ action: 'noteHide', id: 'n_1' }])
    assert.equal(notes.find((n) => n.id === 'n_1').hidden, true)
    assert.equal(notes.find((n) => n.id === 'n_2').hidden, true, '同源笔记被级联隐藏')
    assert.equal(rowNode(tree, 'n_1'), undefined, '彻底隐藏后从列表消失')
    assert.equal(rowNode(tree, 'n_2'), undefined, '被级联的同源笔记也消失')
    assert.ok(rowNode(tree, 'n_3'), '未受牵连的 n_3 仍在')
    assert.ok(listCalls() > beforeList, '操作完刷新列表')
    assert.equal(overviewCalls(), beforeOverview + 1)
    assert.ok(collectText(tree).join(' ').includes('已彻底隐藏。'))

    // 业务失败:就地报错、行保持原态、不通知总览
    failNext = 'noteArchive'
    beforeOverview = overviewCalls()
    actionNode(tree, 'n_3', 'note-archive').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.equal(notes.find((n) => n.id === 'n_3').status, 'active')
    assert.equal(rowNode(tree, 'n_3').props['data-about-status'], 'active')
    const failedRow = rowNode(tree, 'n_3')
    assert.ok(collectText(failedRow).join(' ').includes('操作失败：归档写入被拒绝'))
    assert.ok(collectByProp(failedRow, 'role').some((n) => n.props.role === 'alert'))
    assert.equal(overviewCalls(), beforeOverview, '失败不刷新总览')
    assert.equal(actionNode(tree, 'n_3', 'note-archive').props.disabled, false, '失败后解除忙碌')

    // 网络失败(彻底隐藏)：同样就地报错,记录未被伪造为成功
    failNext = 'noteHide'
    actionNode(tree, 'n_3', 'note-hide').props.onClick()
    tree = mounted.harness.rerender()
    actionNode(tree, 'n_3', 'note-hide-confirm').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.notEqual(notes.find((n) => n.id === 'n_3').hidden, true)
    assert.ok(rowNode(tree, 'n_3'), '网络失败后行仍在')
    assert.ok(collectText(rowNode(tree, 'n_3')).join(' ').includes('隐藏时网络中断'))
    assert.equal(collectText(tree).join(' ').includes('已彻底隐藏。'), false, '失败不能显示成功通知')
    assert.equal(actionNode(tree, 'n_3', 'note-hide').props.disabled, false)
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('关于用户:首屏失败显示错误与重试,重试成功恢复列表;英文界面无中文残留', async () => {
  let attempts = 0
  const router = makeFetchRouter({
    noteList: () => {
      attempts += 1
      if (attempts === 1) return new Error('笔记列表暂时读不到')
      return {
        ok: true, total: 1, rows: [{
          id: 'n_1', title: 'Reply preference', scopeNote: 'Cross-project communication style',
          content: 'Keep replies short.', blocks: [], status: 'active', revision: 2,
          updatedAt: '2026-12-19T05:00:00.000Z', sourceCaptureIds: ['c_1'],
          sourceWorkspaces: [{ id: 'A:/repo/a', label: 'repo-a' }],
        }],
      }
    },
  })
  const harness = createHarness()
  initRuntime(harness.react)
  const previousFetch = globalThis.fetch
  globalThis.fetch = router.fetch
  try {
    harness.mount(() => harness.react.createElement(AboutCard, { t: enT, refreshKey: 0 }))
    await harness.settle(6)
    let tree = harness.rerender()
    assert.ok(collectText(tree).join(' ').includes('笔记列表暂时读不到'), '错误原因如实展示')
    assert.ok(collectByProp(tree, 'role').some((n) => n.props.role === 'alert'))
    assert.equal(collectByProp(tree, 'data-about-note').length, 0, '失败不当成空列表')
    assert.equal(collectText(tree).join(' ').includes('No long-term notes about you yet'), false, '失败不当成空态')

    allAction(tree, 'about-retry').props.onClick()
    await harness.settle(8)
    tree = harness.rerender()
    assert.equal(attempts, 2)
    assert.equal(collectByProp(tree, 'data-about-note').length, 1)
    const visible = collectText(tree).map(String)
    const joined = visible.join(' ')
    for (const expected of ['About you', 'Reply preference', 'Cross-project communication style', 'Keep replies short.', 'Active', 'Global', 'v2', 'Source workspace: repo-a', 'Source captures: c_1', 'Archive', 'Hide permanently']) {
      assert.ok(joined.includes(expected), `英文界面应出现 ${expected}`)
    }
    assert.deepEqual(visible.filter((text) => /[\u4e00-\u9fff]/.test(text)), [], '英文界面没有中文残留')
  } finally {
    harness.unmount()
    globalThis.fetch = previousFetch
  }
})

// ── 跨页签彻底隐藏:共享墓碑立即剔除旧行/详情正文,重载失败也不残留 ───────────────────

function transferFixture() {
  const mkNote = (over) => ({
    kind: 'note', scopeNote: '跨页签测试范围', blocks: [{ id: 'b1', role: 'summary', text: over.summary ?? over.content }],
    status: 'active', revision: 1, createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T05:00:00.000Z',
    hidden: false, archiveReason: '', sourceWorkspaces: [{ id: 'A:/repo/a', label: 'repo-a' }], ...over,
  })
  const notes = [
    mkNote({
      id: 'n_global_secret', scope: 'global', title: '全局秘密标题',
      content: '【全局秘密标题】\nGLOBAL_TRANSFER_SECRET_BODY', summary: 'GLOBAL_TRANSFER_SECRET_BODY',
      sourceCaptureIds: ['c_shared'], workspaceId: '__global__',
    }),
    mkNote({
      id: 'n_ws_secret', scope: 'workspace', title: '工作区秘密标题',
      content: '【工作区秘密标题】\nWORKSPACE_TRANSFER_SECRET_BODY', summary: 'WORKSPACE_TRANSFER_SECRET_BODY',
      sourceCaptureIds: ['c_shared'], workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a',
    }),
    mkNote({
      id: 'n_other_ws', scope: 'workspace', title: '保留的工作区笔记',
      content: '【保留的工作区笔记】\nOTHER_WS_KEEP_BODY', summary: 'OTHER_WS_KEEP_BODY',
      sourceCaptureIds: ['c_other'], workspaceId: 'A:/repo/a', workspaceLabel: 'repo-a',
    }),
  ]
  const shareSource = (a, b) => (a.sourceCaptureIds ?? []).some((id) => (b.sourceCaptureIds ?? []).includes(id))
  const visibleGlobal = () => notes.filter((n) => n.scope === 'global' && n.hidden !== true)
  const visibleWorkspace = () => notes.filter((n) => n.scope === 'workspace' && n.hidden !== true)
  const cascadeHide = (id) => {
    const target = notes.find((n) => n.id === id)
    target.hidden = true
    const affected = [target.id]
    for (const other of notes) {
      if (other.id === target.id || other.hidden === true) continue
      if (shareSource(other, target)) { other.hidden = true; affected.push(other.id) }
    }
    return { ok: true, hidden: true, id: target.id, notesAffected: affected }
  }
  const fixture = {
    notes,
    failReloads: false,
    payloads: {
      overview: healthyOverview(),
      noteList: () => {
        if (fixture.failReloads) return new Error('笔记列表读取失败')
        const rows = visibleGlobal().map((n) => ({ ...n }))
        return { ok: true, total: rows.length, rows }
      },
      list: () => {
        if (fixture.failReloads) return new Error('记忆列表读取失败')
        const rows = visibleWorkspace().map((n) => ({ ...n, evidence: [], filePaths: [], sourceExpandable: false }))
        return {
          ok: true, total: rows.length, rows,
          facets: { status: { active: rows.length, staged: 0, archived: 0 }, kinds: { event: 0, pending: 0, note: rows.length }, workspaces: [] },
        }
      },
      detail: (body) => {
        const row = visibleWorkspace().find((n) => n.id === body.id)
        if (row === undefined) return { ok: false, error: '记忆不存在' }
        return {
          ok: true,
          row: {
            ...row, evidence: [], filePaths: [], sourceExpandable: false, sessionId: '', sourceRange: null,
            vectors: { current: 'lex-test', currentHasVectors: true, count: 1, models: [] }, chunkCount: 1, embeddingModel: 'lex-test',
          },
        }
      },
      noteHide: (body) => cascadeHide(body.id),
      hide: (body) => cascadeHide(body.id),
    },
  }
  return fixture
}

const memoryIdsOf = (tree) => collectByProp(tree, 'data-memory-id').map((n) => n.props['data-memory-id'])
const allText = (tree) => collectText(tree).join('')
const detailIdOf = (tree) => collectByProp(tree, 'data-detail-id').map((n) => n.props['data-detail-id'])
const allActionNode = (tree, action) => collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === action)
const callCount = (mounted, action) => mounted.calls.filter((c) => c.action === action).length

test('跨页签彻底隐藏:先打开记忆页工作区笔记,再在【关于用户】隐藏同源全局笔记 → 工作区笔记行与详情正文立即消失并触发刷新;重载失败也不残留', async () => {
  const fixture = transferFixture()
  const mounted = await mountMemoryPage({ t: zhT, payloads: fixture.payloads })
  try {
    await clickTab(mounted.harness, mounted.harness.rerender(), 'memories')
    let tree = mounted.harness.rerender()
    assert.ok(memoryIdsOf(tree).includes('n_ws_secret'), '记忆页先列出工作区笔记')
    collectByProp(tree, 'data-memory-id').find((n) => n.props['data-memory-id'] === 'n_ws_secret').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(detailIdOf(tree).includes('n_ws_secret'), '已打开工作区笔记详情')
    assert.ok(allText(tree).includes('WORKSPACE_TRANSFER_SECRET_BODY'), '详情显示工作区笔记正文')

    await clickTab(mounted.harness, tree, 'about')
    tree = mounted.harness.rerender()
    assert.ok(rowNode(tree, 'n_global_secret'), '【关于用户】列出同源全局笔记')
    assert.ok(allText(tree).includes('GLOBAL_TRANSFER_SECRET_BODY'))
    assert.ok(allText(tree).includes('WORKSPACE_TRANSFER_SECRET_BODY'), '两端面板均保持挂载')

    const listBefore = callCount(mounted, 'list')
    const noteBefore = callCount(mounted, 'noteList')
    fixture.failReloads = true
    actionNode(tree, 'n_global_secret', 'note-hide').props.onClick()
    tree = mounted.harness.rerender()
    actionNode(tree, 'n_global_secret', 'note-hide-confirm').props.onClick()
    await mounted.harness.settle(12)
    tree = mounted.harness.rerender()

    assert.equal(fixture.notes.find((n) => n.id === 'n_ws_secret').hidden, true, '服务端级联隐藏工作区笔记')
    assert.equal(rowNode(tree, 'n_global_secret'), undefined, '全局笔记立即消失')
    assert.equal(allText(tree).includes('GLOBAL_TRANSFER_SECRET_BODY'), false, '全局笔记隐藏正文不残留')
    assert.equal(memoryIdsOf(tree).includes('n_ws_secret'), false, '另一页签的工作区笔记行立即剔除,不等重载')
    assert.equal(detailIdOf(tree).includes('n_ws_secret'), false, '另一页签的详情立即关闭清空')
    assert.equal(allText(tree).includes('WORKSPACE_TRANSFER_SECRET_BODY'), false, '被级联隐藏的工作区正文不残留于 DOM')
    assert.ok(memoryIdsOf(tree).includes('n_other_ws'), '未受影响的工作区笔记仍保留(重载失败只走陈旧提示)')
    assert.ok(callCount(mounted, 'list') > listBefore, '隐藏后记忆页已触发重新取数')
    assert.ok(callCount(mounted, 'noteList') > noteBefore, '隐藏后关于用户已触发重新取数')

    await clickTab(mounted.harness, mounted.harness.rerender(), 'memories')
    tree = mounted.harness.rerender()
    assert.equal(memoryIdsOf(tree).includes('n_ws_secret'), false, '切回记忆页后隐藏笔记仍不可见')
    assert.equal(allText(tree).includes('WORKSPACE_TRANSFER_SECRET_BODY'), false)
    assert.equal(allText(tree).includes('GLOBAL_TRANSFER_SECRET_BODY'), false)
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('跨页签彻底隐藏反向:先在【关于用户】加载全局笔记,再从记忆页详情隐藏工作区笔记 → 全局行/工作区详情立即消失并触发刷新;重载失败也不残留', async () => {
  const fixture = transferFixture()
  const mounted = await mountMemoryPage({ t: zhT, payloads: fixture.payloads })
  try {
    await clickTab(mounted.harness, mounted.harness.rerender(), 'about')
    let tree = mounted.harness.rerender()
    assert.ok(rowNode(tree, 'n_global_secret'))
    assert.ok(allText(tree).includes('GLOBAL_TRANSFER_SECRET_BODY'))

    await clickTab(mounted.harness, tree, 'memories')
    tree = mounted.harness.rerender()
    collectByProp(tree, 'data-memory-id').find((n) => n.props['data-memory-id'] === 'n_ws_secret').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(detailIdOf(tree).includes('n_ws_secret'))
    assert.ok(allText(tree).includes('WORKSPACE_TRANSFER_SECRET_BODY'))
    assert.ok(rowNode(tree, 'n_global_secret'), '【关于用户】保持挂载并保留全局笔记')

    const listBefore = callCount(mounted, 'list')
    const noteBefore = callCount(mounted, 'noteList')
    fixture.failReloads = true
    allActionNode(tree, 'memory-hide').props.onClick()
    tree = mounted.harness.rerender()
    allActionNode(tree, 'memory-hide-confirm').props.onClick()
    await mounted.harness.settle(12)
    tree = mounted.harness.rerender()

    assert.deepEqual(mounted.calls.filter((c) => c.action === 'hide').map((c) => c.body), [{ action: 'hide', id: 'n_ws_secret' }])
    assert.equal(fixture.notes.find((n) => n.id === 'n_ws_secret').hidden, true)
    assert.equal(fixture.notes.find((n) => n.id === 'n_global_secret').hidden, true, '服务端级联隐藏同源全局笔记')
    assert.equal(memoryIdsOf(tree).includes('n_ws_secret'), false, '工作区笔记行立即消失')
    assert.equal(detailIdOf(tree).includes('n_ws_secret'), false, '详情立即关闭清空')
    assert.equal(allText(tree).includes('WORKSPACE_TRANSFER_SECRET_BODY'), false, '工作区笔记正文不残留')
    assert.equal(rowNode(tree, 'n_global_secret'), undefined, '反向:已挂载的关于用户行立即剔除')
    assert.equal(allText(tree).includes('GLOBAL_TRANSFER_SECRET_BODY'), false, '反向:被级联隐藏的全局正文不残留于 DOM')
    assert.ok(memoryIdsOf(tree).includes('n_other_ws'), '未受影响的工作区笔记保留')
    assert.ok(callCount(mounted, 'list') > listBefore, '隐藏后记忆页重新取数')
    assert.ok(callCount(mounted, 'noteList') > noteBefore, '隐藏后关于用户重新取数')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('关于用户:全局主题笔记来源区显示来源分支并集，旧笔记不显示空标签', async () => {
  const rows = [
    {
      id: 'n_global_branch', title: '跨项目偏好', scopeNote: '长期沟通风格', content: '用户偏好简短回复。',
      blocks: [{ id: 'b1', role: 'summary', text: '用户偏好简短回复。' }], status: 'active', revision: 1,
      updatedAt: '2026-12-23T08:00:00.000Z', createdAt: '2026-12-23T08:00:00.000Z', archiveReason: '',
      sourceCaptureIds: ['c_1'], sourceWorkspaces: [{ id: 'A:/repo/a', label: 'repo-a' }], branchNames: ['main', 'fix/global'],
    },
    {
      id: 'n_global_legacy', title: '旧全局笔记', scopeNote: '旧记录', content: '旧正文。',
      blocks: [{ id: 'b1', role: 'summary', text: '旧正文。' }], status: 'active', revision: 1,
      updatedAt: '2026-12-22T08:00:00.000Z', createdAt: '2026-12-22T08:00:00.000Z', archiveReason: '',
      sourceCaptureIds: [], sourceWorkspaces: [],
    },
  ]
  const mounted = await mountMemoryPage({
    t: zhT,
    payloads: { overview: healthyOverview(), noteList: { ok: true, total: rows.length, rows } },
  })
  try {
    await clickTab(mounted.harness, mounted.harness.rerender(), 'about')
    const tree = mounted.harness.rerender()
    const tagged = collectText(rowNode(tree, 'n_global_branch')).join(' ')
    const legacy = collectText(rowNode(tree, 'n_global_legacy')).join(' ')
    assert.ok(tagged.includes('来源分支：main、fix/global'), `关于用户页展示来源分支并集：${tagged}`)
    assert.ok(tagged.includes('来源工作区：repo-a') && tagged.includes('来源纪要：c_1'), '原有来源工作区/纪要展示保留')
    assert.equal(legacy.includes('来源分支'), false, '旧全局笔记无分支不显示标签')
    assert.equal(enAbout.aboutSourceBranches, 'Source branches: {names}', '英文文案齐全')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})
