/**
 * boot 级模型路由接线回归:配置项 `llm.overview` 现在是主题笔记整理(curation)的模型路由。
 *
 * 走真实 bootPlugin(apply → wireCuration)与真实 /neural-mind/api 的 curateNow 入口,
 * 只把 llm 服务换成脚本替身并预置一条待整理会话纪要。
 * 破坏点:把 lib/index.js / notes-common 的 route 接线改回 undefined、丢掉 providers →
 * 配了模型却仍走默认、带 `/` 的 provider 被切错、配错时仍发默认模型请求,下面三条会红。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { waitFor } from './helpers.mjs'
import { bootPlugin } from './pipeline-helpers.mjs'

function scriptedLlm(providers, respond) {
  const calls = []
  return {
    calls,
    listProviders: () => providers.map((id) => ({ id, name: id })),
    stream: (options) => {
      calls.push(options)
      return (async function* () {
        const reply = typeof respond === 'function' ? respond(options, calls.length) : respond
        if (reply?.finishError !== undefined) {
          yield {
            type: 'finish',
            reason: { kind: 'error', failure: reply.finishError },
          }
          return
        }
        yield {
          type: 'text-delta',
          index: 0,
          text: typeof reply === 'string' ? reply : JSON.stringify(reply),
        }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}

const captureId = 'c_ov_route'

function seedCapture(id = captureId) {
  const now = '2026-12-22T01:00:00.000Z'
  return [id, {
    id,
    workspaceId: '/repo/overview-test',
    workspaceLabel: 'overview-test',
    sessionId: 's-overview',
    partIndex: 0,
    turnStart: 1,
    turnEnd: 2,
    startSeq: 1,
    endSeq: 2,
    content: '用户说：整理模型路由必须真正被 boot 后的整理入口使用。',
    status: 'pending',
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  }]
}

function scriptedCurationReply(id = captureId) {
  return {
    notes: [{
      scope: 'workspace',
      title: '整理路由主题',
      scopeNote: '只用于验证整理模型接线',
      blocks: [{ id: 'b1', role: 'summary', text: '整理路由返回的新笔记。' }],
      sourceCaptureIds: [id],
    }],
    archiveNoteIds: [],
  }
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
 * 起一代插件,捕获 API 路由;预置纪要后调用真实 curateNow 手动整理入口。
 * @returns `{ fake, llm, trigger }`
 */
function bootWithOverview({ overview, providers, respond }) {
  let route = null
  const llm = scriptedLlm(providers, respond ?? scriptedCurationReply())
  const webServer = {
    register: (def) => {
      route = def
      return () => {}
    },
  }
  const fake = bootPlugin({
    services: {
      llm,
      timer: {},
      webServer,
      agentDefaultModel: { currentSelection: () => ({ provider: 'default-provider', model: 'default-model' }) },
    },
    config: { curation: { enabled: true }, llm: { overview } },
  })
  const trigger = async (capture = seedCapture()) => {
    assert.ok(await waitFor(() => route !== null, { timeoutMs: 5000 }), 'API 路由已注册')
    assert.ok(fake.tables.captures !== undefined, '笔记域已打开')
    await fake.tables.captures.put(capture[0], capture[1])
    const { req, res } = fakeReqRes({ action: 'curateNow' })
    await route.handler(req, res)
    return JSON.parse(res.body)
  }
  return { fake, llm, trigger }
}

const auditRowsOf = (tables, kind) => [...(tables.audit?.entries?.() ?? [])]
  .map(([, row]) => row)
  .filter((row) => row.kind === kind)

test('boot 接线:llm.overview 配了就用它整理笔记(不落回默认模型),provider id 带 `/` 也按最长前缀解析', async () => {
  const { fake, llm, trigger } = bootWithOverview({
    overview: 'cfg/provider/model-x',
    providers: ['cfg', 'cfg/provider'],
  })
  try {
    const payload = await trigger()
    assert.equal(payload.ok, true, JSON.stringify(payload))
    assert.equal(payload.resultOk, true, JSON.stringify(payload))
    assert.equal(payload.status, 'applied', JSON.stringify(payload))
    assert.equal(payload.notes, 1)
    assert.equal(llm.calls.length, 1, '整理模型恰好被调用一次')
    assert.equal(llm.calls[0].provider, 'cfg/provider', '带 `/` 的 provider 按最长前缀消歧')
    assert.equal(llm.calls[0].model, 'model-x')
    assert.match(llm.calls[0].system, /长期记忆整理编辑/, '是现行主题笔记整理 prompt')
    const notes = [...fake.tables.notes.entries()].map(([, note]) => note)
    assert.equal(notes.length, 1)
    assert.match(notes[0].content, /整理路由返回的新笔记/)
    assert.equal(fake.tables.captures.get(captureId).status, 'done')
  } finally {
    await fake.dispose()
  }
})

test('boot 接线:llm.overview 配错(格式非法)时整理零调用、不回退默认,并留审计', async () => {
  const { fake, llm, trigger } = bootWithOverview({ overview: 'not-a-route', providers: ['cfg'] })
  try {
    const capture = seedCapture('c_ov_bad')
    const payload = await trigger(capture)
    assert.equal(payload.ok, true, JSON.stringify(payload))
    assert.equal(payload.resultOk, false, JSON.stringify(payload))
    assert.equal(payload.status, 'model-unavailable', JSON.stringify(payload))
    assert.match(String(payload.reason), /not-a-route|provider\/model/)
    assert.equal(llm.calls.length, 0, '配错不调用任何模型(不回退)')
    assert.ok(
      await waitFor(() => auditRowsOf(fake.tables, 'notes-curation-deferred').length >= 1, { timeoutMs: 5000 }),
      '留下 notes-curation-deferred 审计',
    )
    assert.ok(
      auditRowsOf(fake.tables, 'notes-curation-deferred').some((row) => (
        String(row.detail).includes('整理模型不可用') && String(row.detail).includes('not-a-route')
      )),
      '审计说明是配置的整理模型路由不可用',
    )
    const after = fake.tables.captures.get('c_ov_bad')
    assert.equal(after.status, 'pending', '配置错误不丢弃纪要')
    assert.equal(after.attempts, 0, '配置错误不涨普通重试')
  } finally {
    await fake.dispose()
  }
})

test('boot 接线:llm.overview 指向未注册 provider 时不改投默认模型,宿主的模型错误如实保留', async () => {
  const { fake, llm, trigger } = bootWithOverview({
    overview: 'gone-provider/gpt',
    providers: ['cfg-provider'],
    respond: { finishError: { code: 'UNKNOWN_MODEL', message: '模型不存在' } },
  })
  try {
    const capture = seedCapture('c_ov_gone')
    const payload = await trigger(capture)
    assert.equal(payload.ok, true, JSON.stringify(payload))
    assert.equal(payload.resultOk, false, JSON.stringify(payload))
    assert.equal(payload.status, 'model-unavailable', JSON.stringify(payload))
    assert.match(String(payload.reason), /模型不存在/)
    assert.equal(llm.calls.length, 1, '仍按配置路由尝试一次,不静默改投默认模型')
    assert.equal(llm.calls[0].provider, 'gone-provider')
    assert.equal(llm.calls[0].model, 'gpt')
    assert.ok(
      auditRowsOf(fake.tables, 'notes-curation-failed').some((row) => String(row.detail).includes('模型不存在')),
      '失败如实留审计',
    )
    const after = fake.tables.captures.get('c_ov_gone')
    assert.equal(after.status, 'pending')
    assert.equal(after.attempts, 0, '模型配置类失败不涨重试')
  } finally {
    await fake.dispose()
  }
})
