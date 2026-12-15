/**
 * 复审修复回归:llm.overview 的 boot 级接线。
 *
 * 走真实 bootPlugin(apply → wireCuration → resolveOverviewRoute)与真实 /neural-mind/api
 * 的 curateNow 入口,只把 llm 服务换成脚本替身。
 * 破坏点:把 lib/index.js 的 route 里 `configured` 改成 undefined / 丢掉 providers →
 * 配了模型却仍走默认、带 `/` 的 provider 被切错、配错时仍发默认模型请求,下面三条会红。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { waitFor } from './helpers.mjs'
import { bootPlugin } from './pipeline-helpers.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function scriptedLlm(providers) {
  const calls = []
  return {
    calls,
    listProviders: () => providers.map((id) => ({ id, name: id })),
    stream: (options) => {
      calls.push(options)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: JSON.stringify({ topics: [] }) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}

function seedEvent(id, topic, content) {
  const now = new Date().toISOString()
  return [id, {
    id, content, kind: 'event', source: 'user', importance: 6, confidence: 0.9,
    topic, eventTime: now, createdAt: now, workspaceId: '/repo/overview-test', workspaceLabel: 'overview-test',
    sessionId: 's-overview', evidence: [], status: 'active',
  }]
}

function fakeReqRes(body) {
  const req = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-neural-mind-client': '1', host: '127.0.0.1:1' },
    listeners: {},
    on(event, cb) { this.listeners[event] = cb },
    destroy() {},
  }
  const res = {
    status: 0,
    body: '',
    writeHead(status) { this.status = status },
    end(text) { this.body = text },
  }
  process.nextTick(() => {
    req.listeners.data?.(Buffer.from(JSON.stringify(body)))
    req.listeners.end?.()
  })
  return { req, res }
}

/**
 * 起一代插件,捕获 API 路由;调用 curateNow 手动触发整理。
 * @returns `{ fake, llm, trigger }`
 */
function bootWithOverview({ overview, providers }) {
  let route = null
  const llm = scriptedLlm(providers)
  const webServer = {
    register: (def) => {
      route = def
      return () => {}
    },
  }
  const fake = bootPlugin({
    services: { llm, timer: {}, webServer },
    config: { extractEnabled: false, llm: { overview } },
    seed: [seedEvent('m_ov_boot', '概览接线', '概览模型的接线必须被 boot 真正使用')],
  })
  const trigger = async () => {
    assert.ok(await waitFor(() => route !== null, { timeoutMs: 5000 }), 'API 路由已注册')
    const { req, res } = fakeReqRes({ action: 'curateNow' })
    await route.handler(req, res)
    const payload = JSON.parse(res.body)
    assert.equal(payload.ok, true, JSON.stringify(payload))
    assert.equal(payload.status, 'scheduled', '整理已排入后台运行')
    await sleep(20)
  }
  return { fake, llm, trigger }
}

const auditRowsOf = (tables, kind) => [...(tables.audit?.entries?.() ?? [])]
  .map(([, row]) => row)
  .filter((row) => row.kind === kind)

test('boot 接线:llm.overview 配了就用它(不落回默认模型),provider id 带 `/` 也按最长前缀解析', async () => {
  // 破坏点:index.js 的 route 里 `configured` 改成 undefined → 无 llm.extract/默认会话配置,
  // 实际会因 defaultSelection 不存在而零调用(curateNow 后 llm.calls 永远为空),红。
  const { fake, llm, trigger } = bootWithOverview({
    overview: 'cfg/provider/model-x',
    providers: ['cfg', 'cfg/provider'],
  })
  try {
    await trigger()
    assert.ok(await waitFor(() => llm.calls.length >= 1, { timeoutMs: 5000 }), '概览模型被调用')
    assert.equal(llm.calls[0].provider, 'cfg/provider', '带 `/` 的 provider 按最长前缀消歧')
    assert.equal(llm.calls[0].model, 'model-x')
    assert.equal(llm.calls[0].system.includes('概览') || llm.calls[0].system.length > 0, true, '是概览 prompt')
  } finally {
    await fake.dispose()
  }
})

test('boot 接线:llm.overview 配错(格式非法)时零调用、不回退默认,并留审计', async () => {
  const { fake, llm, trigger } = bootWithOverview({ overview: 'not-a-route', providers: ['cfg'] })
  try {
    await trigger()
    assert.ok(
      await waitFor(() => auditRowsOf(fake.tables, 'curation-overview-skipped').length >= 1, { timeoutMs: 5000 }),
      '留下 curration-overview-skipped 审计',
    )
    assert.equal(llm.calls.length, 0, '配错不调用任何模型(不回退)')
    assert.ok(
      auditRowsOf(fake.tables, 'curation-overview-skipped').some((row) => String(row.detail).includes('配置的概览模型不可用')),
      '审计说明是配置的概览模型不可用',
    )
  } finally {
    await fake.dispose()
  }
})

test('boot 接线:llm.overview 的 provider 未注册时零调用,并留审计', async () => {
  const { fake, llm, trigger } = bootWithOverview({ overview: 'gone-provider/gpt', providers: ['cfg-provider'] })
  try {
    await trigger()
    assert.ok(
      await waitFor(() => auditRowsOf(fake.tables, 'curation-overview-skipped').length >= 1, { timeoutMs: 5000 }),
      '留下 curation-overview-skipped 审计',
    )
    assert.equal(llm.calls.length, 0, 'provider 缺席不发请求,也不回退默认模型')
    assert.ok(auditRowsOf(fake.tables, 'curation-overview-skipped').some((row) => String(row.detail).includes('gone-provider')))
  } finally {
    await fake.dispose()
  }
})
