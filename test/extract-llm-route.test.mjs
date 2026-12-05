/**
 * 提炼的模型路由接线(§3.2;2026-12-05):`llm.extract` 配了就用它,配错/缺席直接失败。
 *
 * 走真实装配(bootPlugin → apply → 事件 → outbox → 提炼),只把 `llm` 换成脚本替身,
 * 所以断的是"调用真的发到哪条路由"而不是某个纯函数。
 *
 * 破坏点写在各用例里。
 */
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fakeLlm, fakeSession, turnEvents, waitFor } from './helpers.mjs'
import { bootPlugin } from './pipeline-helpers.mjs'

/** 第一轮合法输出(没有事件 → 不触发第二轮)。 */
const ROUND1_EMPTY = JSON.stringify({ events: [], soulSignal: null, soulContent: null, soulSummary: null })

/** 一条能过清洗闸的事件(topic + 正文 + confidence ≥ 0.5)。 */
function eventOf(topic, content, basis) {
  return { topic, content, importance: 6, confidence: 0.9, ...(basis === undefined ? {} : { basis }) }
}

/** 按调用顺序吐脚本;每步是对象(会序列化)、Error(直接抛)或 `{ finish }`(走 finish 失败块)。 */
function scriptedLlm(steps) {
  const calls = []
  let index = 0
  return {
    calls,
    stream: (options) => {
      calls.push(options)
      const step = steps[Math.min(index, steps.length - 1)]
      index += 1
      return (async function* () {
        if (step instanceof Error) throw step
        if (step?.finish !== undefined) {
          yield { type: 'finish', reason: step.finish }
          return
        }
        yield { type: 'text-delta', index: 0, text: JSON.stringify(step) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}

const CONFIG_BASE = { extractBatchTurns: 1 }

/** 起一代插件并喂一个回合;返回可断言的句柄。 */
function boot({ llm, llmConfig, config = {} }) {
  const fake = bootPlugin({
    services: { llm, timer: {} },
    config: {
      ...CONFIG_BASE,
      ...config,
      ...(llmConfig === undefined ? {} : { llm: llmConfig }),
    },
  })
  const session = fakeSession(`s-llm-${Math.random().toString(36).slice(2, 8)}`, { cwd: '/nonexistent-dir' })
  for (const event of turnEvents(1, 0, '用户说一件事', '助手回一句话')) fake.emit('session/event', session, event)
  return fake
}

const auditKinds = (tables) => [...(tables.audit?.entries?.() ?? [])].map(([, row]) => row.kind)
const auditRowsOf = (tables, kind) => [...(tables.audit?.entries?.() ?? [])]
  .map(([, row]) => row)
  .filter((row) => row.kind === kind)

test('提炼:配置了 llm.extract 就发到那条路由,不再用会话请求头', async () => {
  // 破坏点:
  //  ① 配置分支被删 / 仍先取会话路由 → provider 变 test-provider,红;
  //  ② 走到 agentDefaultModel 而不是配置 → provider 变默认,红。
  const llm = fakeLlm(ROUND1_EMPTY)
  const { dispose, tables } = boot({ llm, llmConfig: { extract: 'cfg-provider/cfg-model' } })
  try {
    assert.ok(
      await waitFor(() => auditKinds(tables).includes('extract-batch-done'), { timeoutMs: 5000 }),
      '批次跑完(有 extract-batch-done)',
    )
  } finally {
    await dispose()
  }
  assert.equal(llm.calls.length, 1, '第一轮只调一次')
  assert.equal(llm.calls[0].provider, 'cfg-provider')
  assert.equal(llm.calls[0].model, 'cfg-model')
  // fakeSession 的请求头是 test-provider/test-model:配了就不该再出现它。
  assert.notEqual(llm.calls[0].provider, 'test-provider', '会话路由不能顶掉配置')
})

test('提炼:两轮都用配置的路由(第二轮不是另走默认)', async () => {
  // 破坏点:第二轮 callLlm 的 route 被改成重新解析(或丢掉配置)→ 第二次调用的 provider 変,红。
  const llm = scriptedLlm([
    {
      events: [
        eventOf('检索', '检索改成向量单路', '两段都在说检索'),
        eventOf('归档', '归档改成无活动归档'),
        eventOf('规则', '规则汇总改成跨天两次'),
      ],
      soulSignal: null, soulContent: null, soulSummary: null,
    },
    { events: [] },
  ])
  const { dispose, tables } = boot({
    llm,
    llmConfig: { extract: 'cfg-provider/cfg-model' },
    // 第二轮要解析 overflow,必须让候选检索不拖后腿(semanticSearch 默认不可用已足够)
  })
  try {
    assert.ok(
      await waitFor(() => auditKinds(tables).includes('extract-batch-done'), { timeoutMs: 5000 }),
      '两轮跑完',
    )
  } finally {
    await dispose()
  }
  assert.ok(llm.calls.length >= 2, `应有第二轮调用,实际 ${llm.calls.length} 次`)
  for (const [index, call] of llm.calls.entries()) {
    assert.equal(call.provider, 'cfg-provider', `第 ${index + 1} 次调用用配置的 provider`)
    assert.equal(call.model, 'cfg-model', `第 ${index + 1} 次调用用配置的 model`)
  }
})

test('提炼:配置格式不对 → 直接失败,零模型调用、批次留 pending、审计留痕', async () => {
  // 破坏点:
  //  ① 把 error 当成"没配"继续走会话路由 → llm.calls 变 1,红;
  //  ② 把批次标 skipped / dead → outbox.status 断言红(配置改好后应能补提炼);
  //  ③ 不写 extract-llm-route-unavailable → 审计断言红。
  const llm = fakeLlm(ROUND1_EMPTY)
  const { dispose, tables } = boot({ llm, llmConfig: { extract: 'no-slash' } })
  try {
    assert.ok(
      await waitFor(() => auditKinds(tables).includes('extract-llm-route-unavailable'), { timeoutMs: 5000 }),
      '审计写明配置不可用',
    )
    const detail = auditRowsOf(tables, 'extract-llm-route-unavailable')[0].detail
    assert.ok(detail.includes('provider/model'), `原因要写清正确形态,实际:${detail}`)
    // 再等一拍,确认没有偷偷换模型补跑
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(llm.calls.length, 0, '一次模型调用都不该发生')
    const rows = [...tables.outbox.entries()].map(([, row]) => row)
    assert.equal(rows.length, 1, '回合仍在 outbox 里')
    assert.equal(rows[0].status, 'pending', '批次留待配置修正,不标死信')
  } finally {
    await dispose()
  }
})

test('提炼:配置的 model 不存在(UNKNOWN_MODEL)→ 不烧重试、不标死信,批次留 pending', async () => {
  // 破坏点:
  //  ① 去掉 catch 里的 isRouteConfigError 分支 → markFailure 把 retries 涨到 1,红;
  //  ② 把配置类错误也标 dead → outbox.status 断言红;
  //  ③ 不保留 finish.failure.code(callLlm 丢了 code)→ 走普通失败,retries 断言红。
  const llm = scriptedLlm([{
    finish: {
      kind: 'error',
      failure: { message: 'opencode-go has no model "typo-model"', code: 'UNKNOWN_MODEL' },
    },
  }])
  const { dispose, tables } = boot({ llm, llmConfig: { extract: 'cfg-provider/typo-model' } })
  try {
    assert.ok(
      await waitFor(() => auditKinds(tables).includes('extract-llm-route-unavailable'), { timeoutMs: 5000 }),
      '审计写明配置不可用',
    )
    const detail = auditRowsOf(tables, 'extract-llm-route-unavailable')[0].detail
    assert.ok(detail.includes('模型不可用'), `原因要写清是模型不可用,实际:${detail}`)
    assert.ok(detail.includes('typo-model'), `原因要带上配错的模型,实际:${detail}`)
    assert.equal(auditKinds(tables).includes('outbox-dead-letter'), false, '不能打死亡证明')
    const row = [...tables.outbox.entries()][0][1]
    assert.equal(row.status, 'pending', '批次留待配置修正')
    assert.equal(row.retries, 0, '配置问题不烧重试额度')
  } finally {
    await dispose()
  }
  assert.equal(llm.calls.length, 1, '失败那次确实调了模型(区别于 provider 预检的零调用)')
})

test('提炼:普通调用失败仍按重试处理,不误判成配置错误', async () => {
  // 破坏点:把 isRouteConfigError 改成"有错误就算配置类" → retries 停在 0,红。
  const llm = scriptedLlm([new Error('upstream 502')])
  const { dispose, tables } = boot({ llm, llmConfig: { extract: 'cfg-provider/cfg-model' } })
  try {
    assert.ok(
      await waitFor(() => [...(tables.outbox?.entries?.() ?? [])].some(([, row]) => row.retries === 1), { timeoutMs: 5000 }),
      '普通失败要涨 retries',
    )
    const row = [...tables.outbox.entries()][0][1]
    assert.equal(row.status, 'pending', '还没到死信阈值')
    assert.equal(row.lastError.includes('502'), true, '错误原因要留下')
    assert.equal(auditKinds(tables).includes('extract-llm-route-unavailable'), false, '不能报成配置不可用')
  } finally {
    await dispose()
  }
})

test('提炼:配置的 provider 已不在 → 直接失败,不烧重试、不调模型', async () => {
  // 破坏点:删掉 providerRegistered 检查 → 会去调 stream(替身不报错)并写成成功,红。
  const llm = fakeLlm(ROUND1_EMPTY)
  // 只声明另一个 provider:配置里的 gone-provider 能证明缺席。
  llm.listProviders = () => [{ id: 'other-provider', name: 'Another' }]
  const { dispose, tables } = boot({ llm, llmConfig: { extract: 'gone-provider/gpt' } })
  try {
    assert.ok(
      await waitFor(() => auditKinds(tables).includes('extract-llm-route-unavailable'), { timeoutMs: 5000 }),
      '审计写明 provider 缺席',
    )
    const detail = auditRowsOf(tables, 'extract-llm-route-unavailable')[0].detail
    assert.ok(detail.includes('gone-provider'), `原因要带上 provider 名,实际:${detail}`)
    assert.equal(llm.calls.length, 0, '不该发请求')
    const row = [...tables.outbox.entries()][0][1]
    assert.equal(row.status, 'pending', '不烧重试额度')
  } finally {
    await dispose()
  }
})
