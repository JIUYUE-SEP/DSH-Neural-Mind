/**
 * 总览工作台(§18)：问题 → 待决定 → 最近入库 → 最近召回 → 默认折叠的运行详情。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collectText, collectByProp, mountMemoryPage } from './helpers-client.mjs'
import { fmtWhen } from '../lib/client/runtime.js'
import { healthyOverview } from './helpers-console-fixtures.mjs'
import { healthItems, vectorState } from '../lib/client/overview-health.js'

const byClass = (tree, cls) => collectByProp(tree, 'className').filter((n) => String(n.props.className).split(/\s+/).includes(cls))
const findByAction = (tree, action, extra = () => true) => collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === action && extra(n))
const textOf = (node) => collectText(node).join('')

async function mountOverview(overview, extraPayloads = {}, options = {}) {
  return mountMemoryPage({ ...options, payloads: { overview, ...extraPayloads } })
}

test('总览:工作台顺序为待决定→最近更新的笔记→最近召回→运行详情;运行详情默认折叠', async () => {
  const recentNotes = Array.from({ length: 6 }, (_, i) => ({
    id: `n${i}`, title: `主题笔记 ${i}`, excerpt: `最近更新的第 ${i} 条`,
    status: i === 1 ? 'archived' : 'active', scope: i === 0 ? 'global' : 'workspace',
    workspaceLabel: 'dsh-memory', updatedAt: new Date(Date.now() - i * 60000).toISOString(),
  }))
  const overview = healthyOverview({ recentNotes })
  const mounted = await mountOverview(overview)
  try {
    const tree = mounted.harness.rerender()
    const cards = byClass(tree, 'mem-card').map((n) => n.props.className)
    const order = ['ov-decisions', 'ov-learned', 'ov-recall-card', 'ov-run'].map((name) => cards.findIndex((c) => c.includes(name)))
    assert.ok(order.every((v) => v >= 0), `四张工作台卡片都渲染: ${cards.join(' | ')}`)
    assert.deepEqual([...order].sort((a, b) => a - b), order, '首屏顺序是工作台而非指标墙')
    assert.equal(byClass(tree, 'ov-health-row').length, 0, '默认折叠:健康清单不在首屏')
    assert.equal(collectText(tree).includes('ovKpiLongTerm'), false, 'KPI 不占首屏')
    const toggle = findByAction(tree, 'toggle-run-details')
    assert.equal(toggle.props['aria-expanded'], false)
    assert.equal(textOf(tree).includes('ovUsageTitle'), false)

    // 最近更新的笔记只取五条，范围/归档标记可见;点击查看走一次性定位
    const learnedRows = byClass(tree, 'ov-learned-row')
    assert.equal(learnedRows.length, 5)
    assert.ok(collectText(tree).includes('ovRecentLearnedTitle'), '卡片标题为最近更新的笔记')
    assert.equal(textOf(learnedRows[0]).includes('最近更新的第 0 条'), true)
    assert.equal(textOf(tree).includes('最近更新的第 5 条'), false)
    assert.ok(textOf(learnedRows[0]).includes('ovScopeGlobal'), '全局笔记显示全局范围')
    assert.equal(textOf(learnedRows[0]).includes('ovStatusArchived'), false, '活跃笔记不显示归档标记')
    assert.ok(textOf(learnedRows[1]).includes('ovScopeWorkspace'), '工作区笔记显示工作区范围')
    assert.ok(textOf(learnedRows[1]).includes('ovStatusArchived'), '已归档笔记显示归档标记')
    assert.equal(textOf(learnedRows[2]).includes('ovStatusArchived'), false, '活跃笔记不显示归档标记')
    assert.equal(collectByProp(learnedRows[0], 'data-action').some((n) => n.props['data-action'] === 'view-learned'), true)

    // 待决定只有律法候选 + SOUL 提议
    const decisions = byClass(tree, 'ov-decision-row')
    assert.equal(decisions.length, 2)
    assert.ok(textOf(tree).includes('先读再改'))
    assert.equal(findByAction(tree, 'decision-rules').props.onClick instanceof Function, true)
    assert.equal(findByAction(tree, 'decision-soul').props.onClick instanceof Function, true)
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('总览:有告警时自动展开运行详情,告警卡在最前;健康/用量/构成/手动维护都在运行详情里', async () => {
  const overview = healthyOverview({
    extract: { enabled: true },
    stats: {
      hotTotal: 2, hotUndigested: 0, outboxPending: 0, outboxDead: 1, persisted: true,
      lastExtract: { at: '2026-12-16T07:00:00.000Z', ok: false, reason: 'LLM 超时', batchTurns: 3, chars: 900 },
      health: { warnings: ['冷启动时向量端点数不可达'] },
      drops: { lowConfidence: 1, injection: 0, secret: 0, oversized: 0 },
    },
    usage: {
      available: true, persisted: true,
      today: {
        'inject.inject': 2, 'inject.digest': 1, 'skip.no-hits': 3, 'extract.ok': 1, 'recall.calls': 4,
        'inject.relevanceSum': 1.44, 'inject.relevanceCount': 2, 'inject.confSum': 1.56, 'inject.confCount': 2,
      },
      retention: { days: 30, recentDays: 7, recentMax: 2000 },
    },
  })
  const mounted = await mountOverview(overview)
  try {
    const tree = mounted.harness.rerender()
    const issues = byClass(tree, 'ov-issue-row').map((n) => n.props['data-issue'])
    assert.ok(issues.includes('vector') === false)
    assert.ok(issues.includes('extract'), '提炼失败进入需要留意')
    assert.ok(issues.includes('warnings'), '启动告警进入需要留意')
    const cards = byClass(tree, 'mem-card').map((n) => n.props.className)
    assert.ok(cards.findIndex((c) => c.includes('ov-issues')) < cards.findIndex((c) => c.includes('ov-decisions')), '告警卡在待决定之前')
    assert.equal(findByAction(tree, 'toggle-run-details').props['aria-expanded'], true, '有告警自动展开运行详情')
    assert.ok(byClass(tree, 'ov-health-row').some((n) => n.props['data-check'] === 'extract' && n.props['data-tone'] === 'warn'))
    const texts = collectText(tree)
    assert.ok(texts.includes('ovCheckExtractFailed') && texts.includes('冷启动时向量端点数不可达'), '失败原因与启动告警可见')
    assert.ok(texts.includes('ovUsageInject') && texts.includes('ovUsageSkip') && texts.includes('ovUsageExtract') && texts.includes('ovUsageRecall'))
    assert.ok(textOf(tree).includes('ovUsageRelevance') && textOf(tree).includes('ovUsageConfidence') && textOf(tree).includes('ovUsageRetention'), '质量均值与保留口径只在展开后出现')
    assert.ok(texts.includes('ovCompScope') && texts.includes('ovCompStatus'))
    assert.ok(texts.includes('ovScopeGlobal') && texts.includes('ovScopeWorkspace'), '构成按范围分全局/工作区')
    assert.ok(texts.includes('ovStatusActive') && texts.includes('ovStatusArchived'), '构成按状态分活跃/归档')
    assert.ok(findByAction(tree, 'curate-now') && findByAction(tree, 'flush-now'), '手动维护在运行详情里')
    assert.ok(texts.includes('ovCheckExtractDrops'), '丢弃计数是 info 提示')
    // 可手动收起
    findByAction(tree, 'toggle-run-details').props.onClick()
    const collapsed = mounted.harness.rerender()
    assert.equal(findByAction(collapsed, 'toggle-run-details').props['aria-expanded'], false)
    assert.equal(byClass(collapsed, 'ov-health-row').length, 0)
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('总览:零长期记忆不摆指标墙;最近入库给新用户一句说明', async () => {
  const overview = healthyOverview({
    notes: {
      total: 0, active: 0, archived: 0, hidden: 0,
      global: { total: 0, active: 0, archived: 0 }, workspace: { total: 0, active: 0, archived: 0 },
    },
    decisions: { rules: { count: 0, items: [] }, soul: { count: 0, items: [] } }, recentNotes: [],
    stats: { hotTotal: 0, hotUndigested: 0, outboxPending: 0, outboxDead: 0, persisted: true },
  })
  const mounted = await mountOverview(overview)
  try {
    const tree = mounted.harness.rerender()
    const texts = collectText(tree)
    assert.ok(texts.includes('ovRecentLearnedEmpty'), '空池给简短引导')
    assert.equal(texts.includes('ovKpiLongTerm'), false, '不把零 KPI 摆首屏')
    assert.ok(texts.includes('ovAllClear'), '无告警无待办时给一句安心提示')
    assert.equal(findByAction(tree, 'toggle-run-details').props['aria-expanded'], false, '无告警不自动展开')
    assert.equal(collectByProp(tree, 'data-issue').length, 0)
    assert.ok(byClass(tree, 'ov-learned-row').length === 0)
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('总览:无告警无待办时给一句安心提示，不渲染空的问题/待决定卡', async () => {
  const mounted = await mountOverview(healthyOverview({
    decisions: { rules: { count: 0, items: [] }, soul: { count: 0, items: [] } },
  }))
  try {
    const tree = mounted.harness.rerender()
    assert.ok(collectText(tree).includes('ovAllClear'))
    assert.equal(byClass(tree, 'ov-issue-row').length, 0)
    assert.equal(byClass(tree, 'ov-decision-row').length, 0)
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('总览:load 失败横幅与重试;有旧数据时刷新失败保留旧看板并标明是上次数据', async () => {
  let n = 0
  const mounted = await mountOverview(() => {
    n += 1
    return n === 1 ? new Error('服务暂时不可用') : n === 2 ? healthyOverview() : new Error('仍然断开')
  })
  try {
    let tree = mounted.harness.rerender()
    assert.ok(collectText(tree).includes('服务暂时不可用'))
    assert.equal(findByAction(tree, 'overview-retry').props.disabled, undefined)
    findByAction(tree, 'overview-retry').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(collectText(tree).includes('ovRecentLearnedTitle'), '重试成功后显示看板')
    // 再刷新失败
    findByAction(tree, 'header-refresh').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(collectText(tree).includes('ovRecentLearnedTitle'), '旧看板仍在')
    assert.ok(collectText(tree).includes('headerStaleTitle'), '标明显示的是上次数据')
    assert.equal(byClass(tree, 'mem-banner-error').length, 0, '有旧数据时不用整屏错误态')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('总览:最近召回统一记录;展开按需拉明细并按 ts 保持展开态;正文缺失单条降级', async () => {
  const now = Date.now()
  const ts = new Date(now - 60_000).toISOString()
  const recent = Array.from({ length: 6 }, (_, i) => ({
    key: `k${i}`, ts: i === 0 ? ts : new Date(now - (i + 1) * 60000).toISOString(),
    mode: i === 1 ? 'skip' : 'inject', reason: i === 1 ? 'no-hits' : null,
    records: i === 0 ? 2 : 0, chars: i === 0 ? 120 : 0, sessionId: 'sess_abcdefghijkl', workspaceLabel: 'A:\\proj\\dsh-memory',
    resident: 0, digest: 0, detailAvailable: true,
    items: i === 0 ? [{ id: 'm1', score: 0.88, excerpt: '第一段注入正文', verdict: null }, { id: 'm2', score: 0.77, excerpt: '', verdict: 'useful' }] : [],
  }))
  const freshRows = [
    { ...recent[0], key: 'k_new', ts: new Date(now - 30_000).toISOString(), items: [{ id: 'm_new', score: 0.95, excerpt: '刚新来的一条注入正文', verdict: null }] },
    { ...recent[0], items: [{ id: 'm1', score: 0.88, excerpt: '第一段注入正文（重读）', verdict: null }, { id: 'm2', score: 0.77, excerpt: '', verdict: 'useful' }] },
    { ...recent[1], items: [] },
  ]
  const mounted = await mountOverview(healthyOverview({ injection: { ...healthyOverview().injection, recent } }), {
    injections: { ok: true, rows: freshRows, feedback: { useful: 1, useless: 0, total: 1, accuracy: 1 } },
    annotateInjection: (body) => ({
      ok: true, persisted: true,
      stats: body.verdict === 'useful' ? { useful: 2, useless: 0, total: 2, accuracy: 1 }
        : body.verdict === 'useless' ? { useful: 1, useless: 1, total: 2, accuracy: 0.5 }
          : { useful: 0, useless: 0, total: 0, accuracy: 0 },
    }),
    clearInjectionFeedback: { ok: true, persisted: true, removed: 1 },
  })
  try {
    let tree = mounted.harness.rerender()
    const rows = byClass(tree, 'ov-inj-row')
    assert.equal(rows.length, 5, '首屏最多五条最近召回')
    assert.equal(mounted.calls.some((c) => c.action === 'injections'), false, '未展开不拉明细')
    assert.ok(textOf(rows[0]).includes(fmtWhen(ts)), '时间按本地智能格式显示')
    assert.equal(textOf(rows[0]).includes('0.88'), false, '明细未展开时不泄露/不渲染正文')
    assert.ok(textOf(rows[1]).includes('ovReasonNoHits'), '跳过原因翻译为人话')
    assert.ok(textOf(rows[0]).includes('sess_abcde…'), '会话短 id 可辨识')

    // 展开首行:按需拉 injections，旧行数据被新 source 替换后展开态仍留原 ts 行
    rows[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.filter((c) => c.action === 'injections').length, 1)
    assert.equal(mounted.calls.find((c) => c.action === 'injections').body.limit, 5)
    const freshEntries = byClass(tree, 'ov-inj-entry')
    assert.equal(freshEntries.length, 3)
    // 新记录插在最前，让原来下标 0 的行漂到下标 1；仍按 key/ts 保持打开。
    assert.deepEqual(freshEntries.map((n) => n.props['data-open']), ['false', 'true', 'false'])
    const openEntry = freshEntries[1]
    assert.ok(textOf(openEntry).includes('第一段注入正文（重读）'))
    assert.equal(textOf(freshEntries[0]).includes('第一段注入正文（重读）'), false)
    assert.ok(textOf(openEntry).includes('说明') === false)
    // 正文缺失但 detailAvailable=true 的条目显示占位，不显示空字符串
    assert.ok(textOf(openEntry).includes('ovInjGone'))
    // voteSummary 包含已有 useful（漂到下标 1 的旧行，不是新插入的首行）
    assert.equal(textOf(byClass(tree, 'ov-inj-row')[0]).includes('ovInjVotes'), false)
    assert.ok(textOf(byClass(tree, 'ov-inj-row')[1]).includes('ovInjVotes'))
    // 反馈条出现且展示累计
    assert.ok(byClass(tree, 'ov-inj-feedback').length === 1)
    assert.ok(textOf(byClass(tree, 'ov-inj-feedback')[0]).includes('100%'))

    // 标注 useful:局部更新、不重拉 overview；再点同键 => 撤销
    const beforeOverview = mounted.calls.filter((c) => c.action === 'overview').length
    byClass(tree, 'ov-inj-vote').find((n) => n.props['data-action'] === 'vote-useful' && n.props['data-record-id'] === 'm1').props.onClick()
    await mounted.harness.settle(8)
    assert.deepEqual(mounted.calls.filter((c) => c.action === 'annotateInjection').map((c) => c.body), [{ action: 'annotateInjection', ts, recordId: 'm1', verdict: 'useful' }])
    assert.equal(mounted.calls.filter((c) => c.action === 'overview').length, beforeOverview, '标注不重拉整页')
    tree = mounted.harness.rerender()
    let usefulButton = byClass(tree, 'ov-inj-vote').find((n) => n.props['data-action'] === 'vote-useful' && n.props['data-record-id'] === 'm1')
    assert.equal(usefulButton.props['aria-pressed'], true)
    assert.ok(textOf(byClass(tree, 'ov-inj-feedback')[0]).includes('100%'))
    usefulButton.props.onClick()
    await mounted.harness.settle(8)
    assert.equal(mounted.calls.filter((c) => c.action === 'annotateInjection')[1].body.verdict, null, '再点同一按钮 = 撤销')
    tree = mounted.harness.rerender()
    usefulButton = byClass(tree, 'ov-inj-vote').find((n) => n.props['data-action'] === 'vote-useful' && n.props['data-record-id'] === 'm1')
    assert.equal(usefulButton.props['aria-pressed'], false)

    // 清空标注:原地二次确认，确认后调 clearInjectionFeedback
    findByAction(tree, 'clear-feedback').props.onClick()
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.some((c) => c.action === 'clearInjectionFeedback'), false, '第一下只进入确认态')
    findByAction(tree, 'clear-feedback-confirm').props.onClick()
    await mounted.harness.settle(10)
    assert.equal(mounted.calls.filter((c) => c.action === 'clearInjectionFeedback').length, 1)
    tree = mounted.harness.rerender()
    assert.ok(textOf(tree).includes('ovFbCleared'))
    // m2 初始带 useful verdict：清空后任何按钮都不得残留按下，票数摘要/百分比同时归零
    assert.equal(byClass(tree, 'ov-inj-vote').filter((n) => n.props['aria-pressed'] === true).length, 0, '清空后所有条目的旧 verdict 都不再显示')
    assert.equal(byClass(tree, 'ov-inj-votes').length, 0, '清空后不残留旧票数摘要')
    assert.equal(textOf(byClass(tree, 'ov-inj-feedback')[0]).includes('100%'), false)
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('总览:标注落盘失败用显式 persisted:false 保留本地状态并说明重启会丢;不回退也不误报网络失败', async () => {
  const ts = new Date(Date.now() - 30000).toISOString()
  const recent = [{
    key: 'k', ts, mode: 'inject', reason: null, records: 1, chars: 30, sessionId: 's', workspaceLabel: 'ws', resident: 0, digest: 0,
    detailAvailable: true, items: [{ id: 'm1', score: 0.9, excerpt: '正文', verdict: null }],
  }]
  const mounted = await mountOverview(healthyOverview({ injection: { ...healthyOverview().injection, recent } }), {
    injections: { ok: true, rows: recent, feedback: { useful: 0, useless: 0, total: 0, accuracy: 0 } },
    // 与后端真实失败响应一致：ok:false + persisted:false；runtime 抛错时保留 persisted 供客户端区分
    annotateInjection: { ok: false, error: '标注未保存(磁盘写入失败,重启后会丢失)', persisted: false },
    clearInjectionFeedback: { ok: false, error: '清空未保存(磁盘写入失败,重启后会丢失)', removed: 1, persisted: false },
  })
  try {
    let tree = mounted.harness.rerender()
    byClass(tree, 'ov-inj-row')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    byClass(tree, 'ov-inj-vote').find((n) => n.props['data-action'] === 'vote-useful').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(byClass(tree, 'ov-inj-vote').find((n) => n.props['data-action'] === 'vote-useful').props['aria-pressed'], true, '内存镜像已改，保留本地标注')
    assert.ok(textOf(tree).includes('标注未保存(磁盘写入失败,重启后会丢失)'), '就地显示服务端错误原因')
    assert.equal(textOf(tree).includes('ovInjVoteFailed'), false, '不显示成普通失败')
    assert.equal(textOf(byClass(tree, 'ov-inj-feedback')[0]).includes('100%'), true)

    // 清空也按 persisted:false 保留已清空的内存状态，并明确提醒
    findByAction(tree, 'clear-feedback').props.onClick()
    tree = mounted.harness.rerender()
    findByAction(tree, 'clear-feedback-confirm').props.onClick()
    await mounted.harness.settle(10)
    tree = mounted.harness.rerender()
    assert.ok(textOf(tree).includes('清空未保存(磁盘写入失败,重启后会丢失)'))
    assert.equal(byClass(tree, 'ov-inj-vote').filter((n) => n.props['aria-pressed'] === true).length, 0, '界面按内存镜像清空，不残留旧按下态')
    assert.equal(textOf(tree).includes('ovInjVotes'), false, '清空后不残留旧票数摘要')
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('总览:保留 detailAvailable=false 的不可标注说明;通用失败回退并就地报错', async () => {
  const ts = new Date(Date.now() - 30000).toISOString()
  const recent = [{
    key: 'legacy', ts, mode: 'inject', reason: null, records: 1, chars: 30, sessionId: 's', workspaceLabel: 'ws', resident: 0, digest: 0,
    detailAvailable: false, items: [],
  }, {
    key: 'normal', ts: new Date(Date.now() - 60000).toISOString(), mode: 'inject', reason: null, records: 1, chars: 20, sessionId: 's', workspaceLabel: 'ws', resident: 0, digest: 0,
    detailAvailable: true, items: [{ id: 'm2', score: 0.8, excerpt: '正文二', verdict: null }],
  }]
  const mounted = await mountOverview(healthyOverview({ injection: { ...healthyOverview().injection, recent } }), {
    injections: { ok: true, rows: recent, feedback: { useful: 0, useless: 0, total: 0, accuracy: 0 } },
    annotateInjection: { ok: false, error: '标注未保存：参数非法', code: 'bad-annotate' },
  })
  try {
    let tree = mounted.harness.rerender()
    byClass(tree, 'ov-inj-row')[0].props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.ok(byClass(tree, 'ov-inj-entry').some((n) => n.props['data-open'] === 'true' && textOf(n).includes('ovInjDetailUnavailable')))
    assert.equal(byClass(tree, 'ov-inj-vote').length, 0, '无明细不给投票按钮')
    byClass(tree, 'ov-inj-row')[1].props.onClick()
    tree = mounted.harness.rerender()
    byClass(tree, 'ov-inj-vote').find((n) => n.props['data-action'] === 'vote-useless').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(byClass(tree, 'ov-inj-vote').find((n) => n.props['data-action'] === 'vote-useless').props['aria-pressed'], false, '非落盘失败必须回退')
    assert.ok(textOf(tree).includes('ovInjVoteFailed'))
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('总览:立即归并/立即整理都要两步确认,取消不发请求,结果映射人话', async () => {
  const mounted = await mountOverview(healthyOverview(), {
    flushNow: { ok: true, status: 'scheduled', sessions: 2 },
    curateNow: { ok: true, status: 'running' },
  })
  try {
    let tree = mounted.harness.rerender()
    findByAction(tree, 'toggle-run-details').props.onClick()
    tree = mounted.harness.rerender()
    // 立即整理
    findByAction(tree, 'flush-now').props.onClick()
    tree = mounted.harness.rerender()
    assert.ok(byClass(tree, 'ov-flush-hint').length > 0)
    assert.equal(mounted.calls.some((c) => c.action === 'flushNow'), false)
    findByAction(tree, 'flush-now-cancel').props.onClick()
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.some((c) => c.action === 'flushNow'), false)
    findByAction(tree, 'flush-now').props.onClick()
    tree = mounted.harness.rerender()
    findByAction(tree, 'flush-now-confirm').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.filter((c) => c.action === 'flushNow').length, 1)
    assert.ok(textOf(tree).includes('ovFlushScheduled'))
    // 立即归并
    findByAction(tree, 'curate-now').props.onClick()
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.some((c) => c.action === 'curateNow'), false)
    findByAction(tree, 'curate-now-confirm').props.onClick()
    await mounted.harness.settle(8)
    tree = mounted.harness.rerender()
    assert.equal(mounted.calls.filter((c) => c.action === 'curateNow').length, 1)
    assert.ok(textOf(tree).includes('ovCurateRunning'))
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('总览:用量未落盘时如实说明，不假装有统计', async () => {
  const mounted = await mountOverview(healthyOverview({ usage: { available: false } }))
  try {
    let tree = mounted.harness.rerender()
    findByAction(tree, 'toggle-run-details').props.onClick()
    tree = mounted.harness.rerender()
    const texts = collectText(tree)
    assert.ok(texts.includes('ovUsageUnavailable') && texts.includes('ovUsageUnavailableHint'))
    assert.equal(texts.includes('ovUsageInject'), false)
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('总览:展开运行详情才读取记忆池统计，展示计数/估算体积/队列，可强制重算且失败保留旧数据显示就地错误', async () => {
  const t = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars));
  let fail = false;
  const pool = {
    ok: true,
    available: true,
    partial: false,
    generatedAt: '2026-12-16T08:00:00.000Z',
    counts: { active: 3, note: 4, hotTotal: 3, hotUndigested: 2, outboxPending: 1, outboxDead: 1, auditTotal: 9 },
    volume: { memories: 0, notes: 1536, hotbuffer: 0, totalBytes: 1536 },
    duplicates: { groups: 1, maxGroup: 2 },
    queue: { outboxPending: 1, outboxDead: 1, oldestPendingAgeDays: 1.5, hotUndigested: 2 },
    audit: { total: 9, oldest: null },
    cacheTtlMs: 60000,
  };
  const mounted = await mountOverview(healthyOverview(), {
    pool: () => (fail ? new Error('池统计暂时读不到') : pool),
  }, { t });
  try {
    let tree = mounted.harness.rerender();
    const poolCalls = () => mounted.calls.filter((call) => call.action === 'pool');
    assert.equal(poolCalls().length, 0, '运行详情折叠时不发池统计请求');
    assert.equal(byClass(tree, 'ov-pool-body').length, 0);

    findByAction(tree, 'toggle-run-details').props.onClick();
    await mounted.harness.settle(8);
    tree = mounted.harness.rerender();
    assert.equal(poolCalls().length, 1);
    assert.deepEqual(poolCalls()[0].body, { action: 'pool' });
    assert.equal(byClass(tree, 'ov-pool-body').length, 1);
    const cells = byClass(byClass(tree, 'ov-pool-body')[0], 'ov-usage-cell').map(textOf);
    assert.deepEqual(cells, ['ovPoolNotes4', 'ovPoolHot3', 'ovPoolPending1', 'ovPoolDead1']);
    const text = textOf(tree);
    assert.ok(text.includes('ovPoolVolume{"size":"1.5 KB"}'), '体积按 KB 估算展示');
    assert.ok(text.includes('ovPoolUndigested{"n":"2"}'));
    assert.ok(text.includes('ovPoolOldest{"days":1.5}'));
    assert.ok(text.includes('ovPoolDuplicate{"n":1}'), '只有确有重复候选组时才展示');
    assert.ok(text.includes('ovPoolUpdated{"time":'), '展示统计生成时间');
    assert.equal(text.includes('ovPoolPartial'), false);

    findByAction(tree, 'pool-refresh').props.onClick();
    await mounted.harness.settle(8);
    tree = mounted.harness.rerender();
    assert.equal(poolCalls().length, 2);
    assert.deepEqual(poolCalls()[1].body, { action: 'pool', refresh: true }, '手动刷新绕过统计缓存');

    fail = true;
    findByAction(tree, 'pool-refresh').props.onClick();
    await mounted.harness.settle(8);
    tree = mounted.harness.rerender();
    assert.equal(poolCalls().length, 3);
    const staleText = textOf(tree);
    assert.ok(staleText.includes('ovPoolError') && staleText.includes('池统计暂时读不到'), '刷新失败就地报错');
    assert.equal(byClass(tree, 'ov-pool-body').length, 1, '失败时保留上次统计，不清空看板');
    assert.ok(staleText.includes('ovPoolNotes') && staleText.includes('ovPoolSub'), '旧统计仍可见');

    fail = false;
    findByAction(tree, 'pool-retry').props.onClick();
    await mounted.harness.settle(8);
    tree = mounted.harness.rerender();
    assert.equal(poolCalls().length, 4);
    assert.deepEqual(poolCalls()[3].body, { action: 'pool', refresh: true });
    assert.equal(textOf(tree).includes('ovPoolError'), false, '重试成功后清掉错误');
    assert.equal(findByAction(tree, 'pool-retry'), undefined);
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})

test('健康判定:向量路多态不混称缺凭据,存储/提炼/召回/告警/丢弃各自给对 tone 与原因', () => {
  const kind = (embedding) => vectorState(embedding).kind
  assert.equal(kind({ enabled: false, available: false }), 'disabled')
  assert.equal(kind({ enabled: true, available: true }), 'ready')
  assert.equal(kind({ enabled: true, available: false, lanes: { local: { status: 'loading' } } }), 'loading')
  assert.equal(kind({ enabled: true, available: false, lanes: { local: { status: 'failed', failure: '本地模型文件缺失' } } }), 'missing')
  assert.equal(kind({ enabled: true, available: false, lanes: { local: { status: 'failed', failure: '缺少 embedding 凭据: apiKeyEnv 未设' } } }), 'no-key')
  assert.equal(kind({ enabled: true, available: false, lanes: { local: { status: 'failed', failure: '模型加载崩溃' } } }), 'load-failed')
  assert.equal(kind({ enabled: true, available: false, lanes: { external: { lastFailure: 'missing embedding credential' } } }), 'no-key')
  assert.equal(kind({ enabled: true, available: false, configured: false }), 'unconfigured')
  assert.equal(kind({ enabled: true, available: false, configured: true, lastFailure: 'socket hang up' }), 'load-failed')
  assert.equal(kind({ enabled: true, available: false, configured: true, lastFailure: '' }), 'unavailable')

  const tv = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  const base = healthyOverview()
  const items = ({ stats = {}, ...patch }) => Object.fromEntries(healthItems({
    t: tv,
    data: { ...base, ...patch, stats: { ...base.stats, ...stats } },
  }).map((item) => [item.key, item]))

  const warn = items({ embedding: { enabled: false }, injection: { ...base.injection, autoRecall: false }, extract: { enabled: false }, workspaces: { total: 3, disabled: 2, enabled: 1 }, profile: { configured: false }, soul: { enabled: false, chars: 0, versions: 0 }, stats: { persisted: false, hotUndigested: 4, outboxDead: 2, drops: { lowConfidence: 1, injection: 2, secret: 0, oversized: 1 }, health: { warnings: ['启动时向量端不可达'] } } })
  assert.equal(warn.storage.tone, 'warn')
  assert.ok(warn.storage.desc.includes('ovCheckStorageWarn'))
  // 主存储已落盘、但笔记独立域仅内存态:必须单独告警重启丢失,不能因为 persisted=true 全绿。
  const notesDegraded = items({ stats: { notesPersisted: false } })
  assert.equal(notesDegraded.storage.tone, 'ok')
  assert.equal(notesDegraded.notesStorage.tone, 'warn')
  assert.ok(notesDegraded.notesStorage.desc.includes('ovCheckNotesStorageWarn'))
  assert.equal(items({ stats: { notesPersisted: true } }).notesStorage, undefined, '笔记本就落盘不误报')
  const notesViaCuration = items({ stats: {}, curation: { persisted: false } })
  assert.equal(notesViaCuration.notesStorage.tone, 'warn', '旧快照缺 notesPersisted 时用 curation.persisted 兜底')
  assert.equal(warn.notesStorage, undefined, '整个主存储都是内存态时只显示总存储告警,不重复刷两条')
  assert.deepEqual([warn.vector.tone, warn.vector.desc], ['info', 'ovCheckVectorOff'])
  assert.equal(warn.extract.tone, 'warn')
  assert.ok(warn.extract.desc.includes('ovCheckExtractOff'), '显式关闭优先于积压/死信')
  assert.equal(warn.extractDrops.tone, 'info')
  assert.ok(warn.extractDrops.desc.includes('"n":4') && warn.extractDrops.desc.includes('"injection":2'), '丢弃原因计数不被吞')
  assert.deepEqual([warn.recall.tone, warn.recall.desc], ['warn', 'ovCheckRecallWarn'])
  assert.equal(warn.workspace.tone, 'info')
  assert.ok(warn.workspace.desc.includes('"n":2'))
  assert.deepEqual([warn.profile.tone, warn.profile.desc], ['info', 'ovCheckProfileInfo'])
  assert.equal(warn.soul.tone, 'info')
  assert.equal(warn.warnings.tone, 'warn')
  assert.deepEqual(warn.warnings.warnings, ['启动时向量端不可达'])

  const failed = items({ stats: { hotUndigested: 4, outboxDead: 2, lastExtract: { ok: false, at: '2026-12-16T07:00:00.000Z', reason: 'LLM 超时' } } })
  assert.equal(failed.extract.tone, 'warn')
  assert.ok(failed.extract.desc.includes('ovCheckExtractFailed') && failed.extract.desc.includes('LLM 超时'), '上次整理失败原因原样可见')
  const backlog = items({ stats: { hotUndigested: 4, outboxDead: 2 } })
  assert.ok(backlog.extract.desc.includes('ovCheckExtractBacklog') && backlog.extract.desc.includes('"n":4'))
  const dead = items({ stats: { hotUndigested: 0, outboxDead: 2 } })
  assert.ok(dead.extract.desc.includes('ovCheckExtractDead') && dead.extract.desc.includes('"n":2'))
  const lastOk = items({ stats: { lastExtract: { ok: true, at: '2026-12-16T07:00:00.000Z', batchTurns: 3, chars: 1200 } } })
  assert.equal(lastOk.extract.tone, 'ok')
  assert.ok(lastOk.extract.desc.includes('ovCheckExtractLastOk') && lastOk.extract.desc.includes('"turns":3'))
  assert.equal(items({}).vector.tone, 'ok')

  // 常驻层独立关闭:总览如实说明"关闭不注入、内容保留",不能仍说已注入或当成缺失警告。
  const profileOff = items({ profile: { ...base.profile, enabled: false, injectionChars: 0 } })
  assert.deepEqual([profileOff.profile.tone, profileOff.profile.desc], ['info', 'ovCheckProfileDisabled'])
  const staticOff = items({ profile: { ...base.profile, enabled: false, injectionChars: 0 }, identity: { enabled: false }, rules: { enabled: false } })
  assert.deepEqual([staticOff.identity.tone, staticOff.identity.desc], ['info', 'ovCheckIdentityOff'])
  assert.deepEqual([staticOff.rules.tone, staticOff.rules.desc], ['info', 'ovCheckRulesOff'])
  // 旧宿主快照没下发 enabled:按默认开启处理,不误报关闭。
  assert.deepEqual([items({}).profile.tone, items({}).profile.desc], ['ok', 'ovCheckProfileOk'])
  assert.equal(items({}).identity, undefined)
  assert.equal(items({}).rules, undefined)
})

test('健康自检:本地重排是必需项,未选用/加载中/失败/关闭都给出明确提示与下一步', () => {
  const tv = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  const base = healthyOverview()
  const rerankItem = (rerank) => healthItems({ t: tv, data: { ...base, rerank } }).find((item) => item.key === 'rerank')
  assert.equal(rerankItem(undefined), undefined, '旧响应没有 rerank 字段时不凭空造出错误')
  const missing = rerankItem({ required: true, ready: false, status: 'missing', failure: '' })
  assert.deepEqual([missing.tone, missing.desc], ['warn', 'ovCheckRerankMissing'])
  const loading = rerankItem({ required: true, ready: false, status: 'loading', failure: '' })
  assert.deepEqual([loading.tone, loading.desc], ['info', 'ovCheckRerankLoading'])
  const failed = rerankItem({ required: true, ready: false, status: 'failed', failure: '本地重排加载失败:模型损坏' })
  assert.equal(failed.tone, 'warn')
  assert.ok(failed.desc.includes('ovCheckRerankFailed') && failed.desc.includes('模型损坏'), '失败原因原样展示')
  const disabled = rerankItem({ required: true, ready: false, status: 'disabled', failure: '' })
  assert.deepEqual([disabled.tone, disabled.desc], ['warn', 'ovCheckRerankDisabled'])
  const ready = rerankItem({ required: true, ready: true, status: 'ready', failure: '' })
  assert.deepEqual([ready.tone, ready.desc], ['ok', 'ovCheckRerankOk'])
})

test('运行详情:立即归并/整理的全部返回状态、节流秒数、不可用原因与请求失败都映射为正确反馈', async () => {
  const tv = (key, vars) => (vars === undefined ? key : key + JSON.stringify(vars))
  let flushResult = { ok: true, status: 'scheduled', sessions: 2 }
  let curateResult = { ok: true, status: 'scheduled' }
  const mounted = await mountMemoryPage({
    t: tv,
    payloads: {
      overview: healthyOverview(),
      flushNow: () => flushResult,
      curateNow: () => curateResult,
    },
  })
  const action = (tree, name) => collectByProp(tree, 'data-action').find((n) => n.props['data-action'] === name)
  try {
    let tree = mounted.harness.rerender()
    action(tree, 'toggle-run-details').props.onClick()
    tree = mounted.harness.rerender()
    const flushCases = [
      [{ ok: true, status: 'scheduled', sessions: 2 }, 'ok', 'ovFlushScheduled{"n":2}'],
      [{ ok: true, status: 'throttled', retryInMs: 12500 }, 'info', 'ovFlushThrottled{"s":13}'],
      [{ ok: true, status: 'empty' }, 'info', 'ovFlushEmpty'],
      [{ ok: true, status: 'unavailable' }, 'warn', 'ovFlushUnavailable'],
      [new Error('归并请求超时'), 'error', 'ovFlushFailed{"reason":"归并请求超时"}'],
    ]
    for (const [result, tone, text] of flushCases) {
      flushResult = result
      action(tree, 'flush-now').props.onClick()
      tree = mounted.harness.rerender()
      assert.equal(action(tree, 'flush-now-confirm').props.className.includes('mem-btn-primary'), true)
      action(tree, 'flush-now-confirm').props.onClick()
      await mounted.harness.settle(8)
      tree = mounted.harness.rerender()
      const feedback = byClass(tree, 'ov-flush-feedback')
      assert.equal(feedback.length, 1)
      assert.equal(feedback[0].props['data-tone'], tone, `flush ${String(text)} tone`)
      assert.equal(textOf(feedback[0]), text)
      assert.equal(action(tree, 'flush-now').props.disabled, false, '结束/失败后解除忙碌可再次请求')
    }
    const curateCases = [
      [{ ok: true, status: 'scheduled' }, 'ok', 'ovCurateScheduled'],
      [{ ok: true, status: 'running' }, 'info', 'ovCurateRunning'],
      [{ ok: true, status: 'throttled', retryInMs: 5000 }, 'info', 'ovCurateThrottled{"s":5}'],
      [{ ok: true, status: 'unavailable', reason: 'curation-disabled' }, 'warn', 'ovCurateDisabled'],
      [{ ok: true, status: 'unavailable', reason: 'other' }, 'warn', 'ovCurateUnavailable'],
      // notes 管线新状态:完成/无新增/无待整理/已关闭/失败原因都如实反馈,不再一律落“不可用”。
      [{ ok: true, status: 'applied', processed: 2, notes: 1, archived: 0 }, 'ok', 'ovCurateApplied{"processed":2,"notes":1,"archived":0}'],
      [{ ok: true, status: 'noop', processed: 1 }, 'info', 'ovCurateNoop'],
      [{ ok: true, status: 'empty', processed: 0 }, 'info', 'ovCurateEmpty'],
      [{ ok: true, status: 'disabled', processed: 0 }, 'warn', 'ovCurateDisabled'],
      [{ ok: false, status: 'failed', reason: '非法 JSON 输出' }, 'error', 'ovCurateFailed{"reason":"非法 JSON 输出"}'],
      [{ ok: false, status: 'model-unavailable', reason: '模型路由未配置' }, 'error', 'ovCurateModelUnavailable{"reason":"模型路由未配置"}'],
      [{ ok: false, status: 'hidden-ranges-blocked', reason: '区间表不可读' }, 'warn', 'ovCurateHiddenRanges{"reason":"区间表不可读"}'],
      [{ ok: true, status: 'abandoned' }, 'info', 'ovCurateAbandoned'],
      // API 异常边界:旧后端 ok:false + unavailable + curation-error 无 error 时曾把 HTTP 200 当原因;现在给稳定提示。
      [{ ok: false, status: 'unavailable', reason: 'curation-error', error: '整理未完成，请稍后重试' }, 'error', 'ovCurateUnfinished'],
      [new Error('整理请求超时'), 'error', 'ovCurateFailed{"reason":"整理请求超时"}'],
    ]
    for (const [result, tone, text] of curateCases) {
      curateResult = result
      action(tree, 'curate-now').props.onClick()
      tree = mounted.harness.rerender()
      action(tree, 'curate-now-confirm').props.onClick()
      await mounted.harness.settle(8)
      tree = mounted.harness.rerender()
      const feedback = byClass(tree, 'ov-flush-feedback')
      assert.equal(feedback.length, 2, '归并反馈与整理反馈各一枚')
      const curateFeedback = feedback.find((n) => textOf(n) === text)
      assert.ok(curateFeedback, `curate feedback ${text} 应可见`)
      assert.equal(textOf(curateFeedback), text)
      assert.equal(curateFeedback.props['data-tone'], tone, `curate ${text} tone`)
      assert.equal(action(tree, 'curate-now').props.disabled, false, '结束/失败后解除忙碌')
    }
  } finally {
    mounted.harness.unmount()
    mounted.restore()
  }
})
