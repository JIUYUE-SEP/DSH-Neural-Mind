/**
 * 复审修复回归(写路径,现行 notes 管线:会话纪要 → 主题笔记):
 *  - 默认/会话路由的配置类错误(UNKNOWN_MODEL)走 capture-deferred:不烧重试、
 *    不进死信、不标 L0 deadLettered;
 *  - 热重建时在飞纪要采集被隔离:旧一代迟到答复丢弃,新一代只采集一次、不落旧内容;
 *  - 同一回合重复投递幂等:不重写 L0、不再调模型、不重复生成纪要;
 *  - semanticSearch.enabled=false 的显式探针例外,以及自动写入零外部调用/不落向量。
 *
 * 旧 extract.js 的 markDigested 答卷保留 / 旧 outbox 重试专项已随旧提炼模块删除,
 * 由 notes-pipeline、manual-remember、pipeline-anchor-soul、outbox-backoff 等现行测试承接。
 * 走真实 bootPlugin → apply → 事件 → outbox → 纪要采集;只把 llm 换成可控脚本替身。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fakeSession, startLexicalEmbedEndpoint, turnEvents, waitFor } from './helpers.mjs'
import { bootPlugin } from './pipeline-helpers.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const auditRowsOf = (tables, kind) => [...(tables.audit?.entries?.() ?? [])]
  .map(([, row]) => row)
  .filter((row) => row.kind === kind)

/** 足够长以越过 notes capture 的 80% 输入预算(extractMaxInputChars=256),在回合结束时立即触发采集。 */
const LONG_USER = '用户希望我回答时先给结论，再给理由，不要绕弯子。'.repeat(14)

function capturePayload(note) {
  return JSON.stringify({ note, ruleHints: [], soulSignal: null, soulContent: null, soulSummary: null })
}

/** 可脚本化的流式 llm:`steps` 每项为 `{text}` / `{failure}` / `{gate}`(先等 gate 再输出 text)。 */
function scriptedLlm(steps) {
  const calls = []
  let index = 0
  return {
    calls,
    listProviders: () => [{ id: 'fake' }],
    stream: (options) => {
      const step = steps[Math.min(index, steps.length - 1)]
      index += 1
      calls.push({ ...options, step })
      return (async function* () {
        if (step.gate !== undefined) await step.gate
        if (step.failure !== undefined) {
          yield { type: 'finish', reason: { kind: 'error', failure: step.failure } }
          return
        }
        yield { type: 'text-delta', index: 0, text: step.text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}

/** 启动 notes 采集路径(关掉自动笔记整理,避免整理模型调用干扰调用顺序)。 */
function bootNotes({ llm, config = {}, hotSeed = [] } = {}) {
  return bootPlugin({
    services: {
      llm,
      timer: {},
      agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) },
    },
    config: {
      extractEnabled: true,
      extractMaxInputChars: 256,
      curation: { enabled: false },
      llm: { extract: 'fake/model', overview: 'fake/model' },
      ...config,
    },
    hotSeed,
  })
}

function emitTurn(fake, session, turn, userText, assistantText) {
  for (const event of turnEvents(turn, 0, userText, assistantText)) fake.emit('session/event', session, event)
}

test('默认/会话路由遇配置类错误(UNKNOWN_MODEL):纪要采集走 capture-deferred,不烧重试不进死信,不标 L0 deadLettered', async () => {
  // 破坏点:把 notes-capture catch 里的 isRouteConfigError 分支删掉 → 本用例走普通失败
  // (重试 1 次、retries>0、lastError 保留、甚至耗尽后 dead),红。
  const llm = scriptedLlm([{ failure: { code: 'UNKNOWN_MODEL', message: '模型不存在' } }])
  const session = fakeSession(`s-cfg-${Math.random().toString(36).slice(2, 8)}`, { cwd: '/nonexistent-dir' })
  const fake = bootNotes({ llm })
  try {
    emitTurn(fake, session, 1, LONG_USER, '好的。')
    assert.ok(await waitFor(() => auditRowsOf(fake.tables, 'capture-deferred').length >= 1, { timeoutMs: 5000 }), '路由不可用已记账')
    const rows = [...fake.tables.outbox.entries()].map(([, row]) => row)
    assert.equal(rows.length, 1, 'outbox 里仍留着待重试的批次')
    const row = rows[0]
    assert.equal(row.status, 'pending', '退回 pending,不是 dead')
    assert.equal(row.retries, 0, '不涨重试额度')
    assert.ok(String(row.lastError).includes('模型不存在'), '保留可读失败原因')
    const l0 = [...fake.tables.hotbuffer.entries()].map(([, e]) => e)
    assert.equal(l0.length, 1)
    assert.notEqual(l0[0].deadLettered, true, '配置类错误不把 L0 标死信(避免 TTL 清理)')
    assert.notEqual(l0[0].digested, true, '未完成,不能标已消化')
    assert.equal(llm.calls.length, 1)
  } finally {
    await fake.dispose()
  }
})

test('热重建时在飞纪要采集被隔离:旧一代迟到答复丢弃,新一代只采集一次、不落旧内容', async () => {
  // 破坏点:去掉 extractor.dispose 的等待/abort 或 notes-capture 的 isFenced 复查
  // → 旧一代迟到答复照常落盘,captures 里出现"旧一代纪要",红;
  // 或 cleanup 不等待 → 新一代启动时旧代仍在飞,同一批被两代各调一次 LLM。
  let releaseFirst
  const firstGate = new Promise((resolve) => { releaseFirst = resolve })
  const llm = scriptedLlm([
    { gate: firstGate, text: capturePayload('旧一代纪要不应落盘') },
    { text: capturePayload('新一代替换纪要') },
    { text: capturePayload('不应再调用模型') },
  ])
  const session = fakeSession(`s-reboot-${Math.random().toString(36).slice(2, 8)}`, { cwd: '/nonexistent-dir' })
  const fake = bootNotes({ llm })
  try {
    emitTurn(fake, session, 1, LONG_USER, '先记下这个发布约定。')
    assert.ok(await waitFor(() => llm.calls.length === 1, { timeoutMs: 5000 }), '第一代已进入 LLM 纪要采集调用')
    // volatile 配置变更触发热重建(cleanup 等 1.5s 超时 → abort+代际隔离 → 新一代 boot)
    fake.emit('loader/volatile-update', [['injectMaxChars']])
    assert.ok(await waitFor(() => llm.calls.length >= 2, { timeoutMs: 8000 }), '新一代重新发起纪要采集调用')
    // 放行旧一代的迟到答复:必须被丢弃,不得写出任何纪要
    releaseFirst()
    assert.ok(
      await waitFor(() => {
        const entries = [...(fake.tables.hotbuffer?.entries?.() ?? [])]
        return entries.length > 0
          && entries.every(([, e]) => e.digested === true)
          && (fake.tables.outbox?.size ?? 1) === 0
          && (fake.tables.captures?.size ?? 0) === 1
      }, { timeoutMs: 6000 }),
      '新一代完成:L0 已消化、outbox 清空、纪要落盘',
    )
    await sleep(120)
    const captures = [...fake.tables.captures.entries()].map(([, c]) => c)
    assert.equal(captures.length, 1, `只应有一条纪要,实际:${captures.map((c) => c.content).join(' / ')}`)
    assert.equal(captures[0].content, '新一代替换纪要', '落盘的是新一代的结果')
    assert.equal(captures.some((c) => c.content.includes('旧一代')), false, '旧一代迟到答复被代际栅栏丢弃')
    assert.equal(llm.calls.length, 2, '同一批总共只问两次(旧代被取消的调用 + 新一代一次),没有多代重复')
    const hot = [...fake.tables.hotbuffer.entries()].map(([, e]) => e)
    assert.equal(hot.length, 1, '没有第二条重复 L0')
  } finally {
    releaseFirst?.()
    await fake.dispose()
  }
})

test('同一回合重复投递幂等:不重写 L0、不再调模型、不重复采集纪要', async () => {
  // 破坏点:去掉 handleTurn 的 L0 终态检查(或只查 pending 的 outbox) → 第二次投递会再写 L0/再调模型,红。
  const llm = scriptedLlm([
    { text: capturePayload('同一回合只应被采集一次') },
    { text: capturePayload('重复投递不该写出这条') },
  ])
  const session = fakeSession(`s-dup-${Math.random().toString(36).slice(2, 8)}`, { cwd: '/nonexistent-dir' })
  const fake = bootNotes({ llm })
  try {
    const events = turnEvents(1, 0, LONG_USER, '重复投递的助手回复')
    for (const event of events) fake.emit('session/event', session, event)
    assert.ok(
      await waitFor(() => {
        const entries = [...(fake.tables.hotbuffer?.entries?.() ?? [])]
        return entries.length > 0
          && entries.every(([, e]) => e.digested === true)
          && (fake.tables.outbox?.size ?? 1) === 0
          && (fake.tables.captures?.size ?? 0) === 1
      }, { timeoutMs: 5000 }),
      '第一次投递完成',
    )
    assert.equal(llm.calls.length, 1)
    // 重投同一回合的全部事件(turn/end 会再次触发 handleTurn)
    for (const event of events) fake.emit('session/event', session, event)
    await sleep(300)
    assert.equal(fake.tables.hotbuffer.size, 1, '没有第二条 L0')
    assert.equal(llm.calls.length, 1, '重复投递没有再次调用模型')
    const captures = [...fake.tables.captures.entries()].map(([, c]) => c)
    assert.equal(captures.length, 1, '只有一次采集的纪要')
    assert.equal(captures[0].content, '同一回合只应被采集一次')
  } finally {
    await fake.dispose()
  }
})

test('semanticSearch.enabled=false 的显式例外:自动写入零外部调用;面板「测试连接」仍只发一条固定探针', async () => {
  // 破坏点:
  //  - 把 index.js 的 lane 构造重新加回 `lanesEnabled &&` → probe 返回"向量路未配置",红;
  //  - 去掉 embed.js 的 explicitProbe 放行 → probe 被 enabled=false 挡掉,红;
  //  - 去掉 embed.js 的自动路 guard → 写 L0 时就会访问端点(endpoint.calls>0),红。
  const endpoint = await startLexicalEmbedEndpoint()
  let route = null
  const webServer = { register: (def) => { route = def; return () => {} } }
  const session = fakeSession(`s-probe-${Math.random().toString(36).slice(2, 8)}`, { cwd: '/nonexistent-dir' })
  const fake = bootPlugin({
    services: { timer: {}, webServer },
    config: {
      extractEnabled: false,
      semanticSearch: {
        enabled: false, baseUrl: endpoint.url, modelId: endpoint.model,
        apiKeyOptional: true, timeoutMs: 3000,
      },
    },
  })
  try {
    assert.ok(await waitFor(() => route !== null, { timeoutMs: 5000 }), 'API 路由已注册')
    emitTurn(fake, session, 1, '关掉向量后的写入', '只写热缓冲,不请求 embedding 端点。')
    assert.ok(await waitFor(() => [...(fake.tables.hotbuffer?.entries?.() ?? [])].length >= 1, { timeoutMs: 5000 }), 'L0 已写')
    await sleep(200)
    assert.equal(endpoint.calls.length, 0, '自动写入路径零外部 embedding 调用')
    for (const [, entry] of fake.tables.hotbuffer.entries()) {
      assert.equal(Object.keys(entry.vectors ?? {}).length, 0, '不写向量')
    }

    // 用户亲手点「测试连接」:经真实 API action:
    const req = {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-neural-mind-client': '1', host: '127.0.0.1:41823' },
      listeners: {},
      on(event, cb) { this.listeners[event] = cb }, destroy() {}, resume() {},
    }
    const res = { status: 0, body: '', writeHead(s) { this.status = s }, end(t) { this.body = t } }
    const body = JSON.stringify({ action: 'embedTest' })
    process.nextTick(() => {
      req.listeners.data?.(Buffer.from(body))
      req.listeners.end?.()
    })
    await route.handler(req, res)
    const parsed = JSON.parse(res.body)
    assert.equal(res.status, 200, JSON.stringify(parsed))
    assert.equal(parsed.ok, true, `显式探针应成功:${res.body}`)
    assert.equal(endpoint.calls.length, 1, '显式探针只发一条固定短文本')
    assert.match(endpoint.calls[0], /connectivity test/i)
  } finally {
    await fake.dispose()
    await endpoint.close()
  }
})

test('semanticSearch.enabled=false 时接线不加载内置模型、写入不落向量', async () => {
  const llm = scriptedLlm([{ text: capturePayload('关闭向量开关后纪要照常落盘') }])
  const session = fakeSession(`s-off-${Math.random().toString(36).slice(2, 8)}`, { cwd: '/nonexistent-dir' })
  const fake = bootNotes({
    llm,
    config: {
      semanticSearch: {
        enabled: false,
        baseUrl: 'http://127.0.0.1:9/v1',
        modelId: 'bge-m3',
        apiKeyOptional: true,
        localModelPath: 'Z:/definitely-missing/model.gguf',
      },
    },
  })
  try {
    emitTurn(fake, session, 1, LONG_USER, '不应产生任何向量。')
    assert.ok(await waitFor(() => [...(fake.tables.hotbuffer?.entries?.() ?? [])].length >= 1, { timeoutMs: 5000 }), 'L0 已写')
    assert.ok(await waitFor(() => [...(fake.tables.captures?.entries?.() ?? [])].length >= 1, { timeoutMs: 5000 }), '纪要照常落盘')
    for (const [, entry] of fake.tables.hotbuffer.entries()) {
      assert.equal(Object.keys(entry.vectors ?? {}).length, 0, 'enabled=false 的 L0 不写向量')
    }
    for (const [, capture] of fake.tables.captures.entries()) {
      assert.equal(Object.keys(capture.vectors ?? {}).length, 0, 'enabled=false 的纪要同样不落向量')
    }
    assert.equal(fake.logs.some((line) => line.includes('本地模型加载失败')), false, '不会尝试加载内置模型')
  } finally {
    await fake.dispose()
  }
})
