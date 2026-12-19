import assert from 'node:assert/strict'
import { test } from 'node:test'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createLocalReranker } from '../lib/local-rerank.js'

/** 假 llama 运行时：记录调用与释放，rankAll 的行为可由用例替换。 */
function fakeRuntime({ rankAll, failLoad = false } = {}) {
  const events = []
  const calls = []
  const ctx = {
    rankAll: async (query, docs, options) => {
      calls.push({ query, docs: [...docs], options })
      if (typeof rankAll === 'function') return await rankAll(query, docs, options)
      return docs.map((doc) => (doc.includes('HIT') ? 0.93 : 0.04))
    },
  }
  ctx.dispose = async () => { events.push('ctx.dispose') }
  const model = {
    createRankingContext: async ({ contextSize }) => {
      events.push(`create:${contextSize}`)
      if (failLoad) throw new Error('context explode')
      return ctx
    },
    dispose: async () => { events.push('model.dispose') },
  }
  const llama = {
    loadModel: async ({ modelPath }) => {
      events.push(`load:${modelPath}`)
      return model
    },
    getGpuDeviceNames: async () => ['Fake GPU'],
    dispose: async () => { events.push('llama.dispose') },
  }
  return {
    calls,
    events,
    loadModule: async () => ({ getLlama: async () => llama }),
  }
}

const baseCfg = { enabled: true, modelPath: '/fake/reranker.gguf', contextSize: 512, timeoutMs: 200 }

test('本地重排:未配置/关闭时不加载；配置后先预热，rank 返回与 docs 对齐的分数', async () => {
  const offRuntime = fakeRuntime()
  const off = createLocalReranker({ cfg: { ...baseCfg, modelPath: '' }, loadModule: offRuntime.loadModule })
  assert.equal(off.enabled, false)
  assert.equal(off.isReady(), false)
  assert.equal(await off.warm(), false)
  assert.equal(await off.rank('q', ['HIT']), null)
  assert.equal(offRuntime.calls.length, 0, '未配置模型路径不该触发运行时加载')
  await off.dispose()

  const disabledRuntime = fakeRuntime()
  const disabled = createLocalReranker({ cfg: { ...baseCfg, enabled: false }, loadModule: disabledRuntime.loadModule })
  assert.equal(disabled.enabled, false)
  assert.equal(await disabled.warm(), false)
  assert.equal(disabledRuntime.calls.length, 0)
  await disabled.dispose()

  const runtime = fakeRuntime()
  const logs = []
  const reranker = createLocalReranker({
    cfg: baseCfg,
    loadModule: runtime.loadModule,
    logger: { info: (message) => logs.push(message) },
  })
  assert.equal(reranker.isReady(), false, '预热完成前不接单')
  assert.equal(await reranker.rank('q', ['HIT']), null)
  assert.equal(runtime.calls.length, 0)

  assert.equal(await reranker.warm(), true)
  assert.equal(reranker.isReady(), true)
  assert.equal(runtime.calls.length, 1)
  assert.deepEqual(runtime.calls[0], { query: 'warmup', docs: ['warmup'], options: { onOverflow: 'maxChunk' } })
  assert.deepEqual(reranker.describe().backend.devices, ['Fake GPU'])
  assert.equal(reranker.describe().contextSize, 512)

  const ranked = await reranker.rank('QUERY_SENTINEL', ['plain doc', 'HIT doc'], { timeoutMs: 500 })
  assert.deepEqual(ranked.scores, [0.04, 0.93])
  assert.ok(Number.isInteger(ranked.elapsedMs) && ranked.elapsedMs >= 0)
  assert.equal(runtime.calls[1].query, 'QUERY_SENTINEL')
  assert.deepEqual(runtime.calls[1].docs, ['plain doc', 'HIT doc'])
  assert.equal(reranker.lastFailure(), '')
  assert.deepEqual(await reranker.rank('q', []), { scores: [], elapsedMs: 0 }, '空候选不再调用模型')
  assert.equal(runtime.calls.length, 2)
  assert.equal(logs.some((line) => line.includes('QUERY_SENTINEL') || line.includes('HIT doc')), false, '日志不记查询/正文')
  await reranker.dispose()
})

test('本地重排:加载失败只降级不抛，失败后 rank 返回 null 且状态可读', async () => {
  const reasons = []
  const runtime = fakeRuntime({ failLoad: true })
  const reranker = createLocalReranker({
    cfg: baseCfg,
    loadModule: runtime.loadModule,
    onDegraded: (reason) => reasons.push(reason),
  })
  assert.equal(await reranker.warm(), false)
  assert.equal(reranker.isReady(), false)
  assert.equal(reranker.describe().status, 'failed')
  assert.match(reranker.lastFailure(), /本地重排加载失败/)
  assert.equal(await reranker.rank('q', ['HIT']), null)
  assert.deepEqual(reasons, ['rerank-load-failed'])
  assert.ok(runtime.events.includes('model.dispose'), '半加载失败的模型资源也要释放')
  assert.ok(runtime.events.includes('llama.dispose'))
  await reranker.dispose()
})

test('本地重排:单次超时返回 null 但不判死模型；忙时不排队，晚到结果不污染状态且随后可恢复', async () => {
  const reasons = []
  let mode = 'slow'
  const runtime = fakeRuntime({
    rankAll: async (_query, docs) => {
      if (mode === 'slow') {
        await new Promise((resolve) => setTimeout(resolve, 40))
        return docs.map(() => 0.77)
      }
      return docs.map(() => 0.88)
    },
  })
  const reranker = createLocalReranker({ cfg: { ...baseCfg, timeoutMs: 300 }, loadModule: runtime.loadModule, onDegraded: (reason) => reasons.push(reason) })
  // 预热也走 rankAll，此时 slow 会拖 40ms；足以完成加载，但远低于默认 300ms 等待。
  assert.equal(await reranker.warm(), true)
  assert.equal(reranker.isReady(), true)
  const started = Date.now()
  assert.equal(await reranker.rank('q', ['HIT'], { timeoutMs: 5 }), null)
  assert.ok(Date.now() - started < 35, '超时应当及时返回，不等底层推理')
  assert.equal(reranker.isReady(), true, '一次超时不该把 ready 判死')
  assert.equal(reranker.lastFailure(), '', '超时不算查询失败状态')
  assert.deepEqual(reasons, [], '单次超时只回退，不写降级账')
  assert.equal(await reranker.rank('q', ['HIT'], { timeoutMs: 500 }), null, '旧推理未收尾时新请求立即回退，不排队保留正文')
  assert.equal(runtime.calls.length, 2, '忙时不再启动新的底层推理')
  // 等 40ms 旧推理自然收尾后再调用：晚到成功不写坏状态，新请求恢复正常。
  await new Promise((resolve) => setTimeout(resolve, 80))
  mode = 'fast'
  const next = await reranker.rank('q', ['HIT'], { timeoutMs: 500 })
  assert.deepEqual(next?.scores, [0.88])
  assert.equal(reranker.lastFailure(), '')
  await reranker.dispose()
})

test('本地重排:已超时作废的旧推理晚到失败不写 failure/降级账/日志，后续成功可继续', async () => {
  const reasons = []
  const logs = []
  let mode = 'slow-fail'
  const runtime = fakeRuntime({
    rankAll: async (query, docs) => {
      if (query === 'warmup') return docs.map(() => 0.5)
      if (mode === 'slow-fail') {
        await new Promise((resolve) => setTimeout(resolve, 25))
        throw new Error('SECRET_LATE_FAILURE_TEXT')
      }
      return docs.map(() => 0.91)
    },
  })
  const reranker = createLocalReranker({
    cfg: baseCfg,
    loadModule: runtime.loadModule,
    logger: { info: (message) => logs.push(message) },
    onDegraded: (reason) => reasons.push(reason),
  })
  assert.equal(await reranker.warm(), true)
  assert.equal(await reranker.rank('SECRET_QUERY_TEXT', ['SECRET_DOC_TEXT'], { timeoutMs: 5 }), null)
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(reranker.lastFailure(), '', '作废任务的迟到失败不得污染共享 failure')
  assert.deepEqual(reasons, [], '作废任务不得写降级账')
  assert.equal(logs.some((line) => line.includes('本地重排失败') || line.includes('SECRET')), false, '作废任务不得刷失败日志或泄漏正文')
  mode = 'fast'
  const next = await reranker.rank('SECRET_QUERY_TEXT', ['SECRET_DOC_TEXT'], { timeoutMs: 500 })
  assert.deepEqual(next?.scores, [0.91])
  assert.equal(reranker.lastFailure(), '')
  await reranker.dispose()
})

test('本地重排:加载收尾取设备名时 dispose，不发布 ready、不复活且局部资源全部释放', async () => {
  const events = []
  let asked
  let releaseDevices
  const deviceAsked = new Promise((resolve) => { asked = resolve })
  const ctx = { rankAll: async (_q, docs) => docs.map(() => 0.5), dispose: async () => { events.push('ctx.dispose') } }
  const model = { createRankingContext: async () => ctx, dispose: async () => { events.push('model.dispose') } }
  const llama = {
    loadModel: async () => model,
    getGpuDeviceNames: () => {
      asked()
      return new Promise((resolve) => { releaseDevices = resolve })
    },
    dispose: async () => { events.push('llama.dispose') },
  }
  const reranker = createLocalReranker({ cfg: baseCfg, loadModule: async () => ({ getLlama: async () => llama }) })
  const warming = reranker.warm()
  await deviceAsked
  const disposing = reranker.dispose()
  releaseDevices(['Late GPU'])
  assert.equal(await warming, false)
  await disposing
  assert.equal(reranker.describe().status, 'disposed')
  assert.equal(reranker.isReady(), false)
  assert.deepEqual(events, ['ctx.dispose', 'model.dispose', 'llama.dispose'])
  await reranker.dispose()
  assert.equal(events.length, 3, '再次 dispose 不得重复/复活')
})

test('本地重排:设备名已解析后同队列微任务安排 dispose，发布与释放仍有序且不复活', async () => {
  const events = []
  let asked
  let releaseDevices
  const deviceAsked = new Promise((resolve) => { asked = resolve })
  const ctx = { rankAll: async (_q, docs) => docs.map(() => 0.5), dispose: async () => { events.push('ctx.dispose') } }
  const model = { createRankingContext: async () => ctx, dispose: async () => { events.push('model.dispose') } }
  const llama = {
    loadModel: async () => model,
    getGpuDeviceNames: () => {
      asked()
      return new Promise((resolve) => { releaseDevices = resolve })
    },
    dispose: async () => { events.push('llama.dispose') },
  }
  const reranker = createLocalReranker({ cfg: baseCfg, loadModule: async () => ({ getLlama: async () => llama }) })
  const warming = reranker.warm()
  await deviceAsked
  releaseDevices(['Late GPU'])
  // 续体 L（发布）已在微任务队列里；D 排在其后。若发布前还 await 检查函数，
  // 会变成 L 检查未释放 → D dispose（看不到尚未发布的句柄）→ 检查续体再发布 ready。
  queueMicrotask(() => { void reranker.dispose() })
  assert.equal(await warming, false)
  // dispose 是异步释放：等队列清空后再看最终状态与资源释放次数。
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(reranker.describe().status, 'disposed')
  assert.equal(reranker.isReady(), false)
  assert.deepEqual(events, ['ctx.dispose', 'model.dispose', 'llama.dispose'])
  assert.equal(await reranker.warm(), false)
  await reranker.dispose()
  assert.equal(events.length, 3, '后续释放不得重复或复活')
})

test('本地重排:预热中 dispose 后预热再失败，局部句柄仍释放且不算失败降级', async () => {
  const events = []
  const reasons = []
  let started
  let rejectWarm
  const warmStarted = new Promise((resolve) => { started = resolve })
  const ctx = {
    rankAll: () => { started(); return new Promise((_resolve, reject) => { rejectWarm = reject }) },
    dispose: async () => { events.push('ctx.dispose') },
  }
  const model = { createRankingContext: async () => ctx, dispose: async () => { events.push('model.dispose') } }
  const llama = { loadModel: async () => model, dispose: async () => { events.push('llama.dispose') } }
  const reranker = createLocalReranker({ cfg: baseCfg, loadModule: async () => ({ getLlama: async () => llama }), onDegraded: (reason) => reasons.push(reason) })
  const warming = reranker.warm()
  await warmStarted
  const disposing = reranker.dispose()
  rejectWarm(new Error('SECRET_WARM_FAILURE_TEXT'))
  assert.equal(await warming, false)
  await disposing
  assert.equal(reranker.describe().status, 'disposed')
  assert.equal(reranker.isReady(), false)
  assert.deepEqual(events, ['ctx.dispose', 'model.dispose', 'llama.dispose'])
  assert.deepEqual(reasons, [], '被释放打断的加载不算运行失败降级')
})

test('本地重排:模型路径支持 ~/ 展开，单独写 ~ 被拒绝而不加载运行时', async () => {
  const runtime = fakeRuntime()
  const reranker = createLocalReranker({ cfg: { ...baseCfg, modelPath: '~/models/reranker-test.gguf' }, loadModule: runtime.loadModule })
  assert.equal(await reranker.warm(), true)
  assert.ok(runtime.events.includes(`load:${join(homedir(), 'models', 'reranker-test.gguf')}`), '~/ 应展开到用户主目录再交给运行时')
  await reranker.dispose()

  const badRuntime = fakeRuntime()
  const bad = createLocalReranker({ cfg: { ...baseCfg, modelPath: '~' }, loadModule: badRuntime.loadModule })
  assert.equal(await bad.warm(), false)
  assert.equal(bad.isReady(), false)
  assert.equal(bad.describe().status, 'failed')
  assert.match(bad.lastFailure(), /路径无效/)
  assert.equal(badRuntime.events.length, 0, '非法路径不加载运行时')
  await bad.dispose()
})

test('本地重排:返回数量不符/非有限分数视为本次失败；错误状态不泄露查询或正文', async () => {
  const reasons = []
  const logs = []
  let mode = 'bad-length'
  const runtime = fakeRuntime({
    rankAll: async (_query, docs) => {
      if (mode === 'warmup') return docs.map(() => 0.5)
      if (mode === 'bad-length') return [0.9]
      if (mode === 'nan') return docs.map(() => Number.NaN)
      throw new Error('SECRET_QUERY_TEXT in runtime error')
    },
  })
  // 预热成功用 0.5；随后切换故障模式。
  mode = 'warmup'
  const reranker = createLocalReranker({
    cfg: baseCfg,
    loadModule: runtime.loadModule,
    logger: { info: (message) => logs.push(message) },
    onDegraded: (reason) => reasons.push(reason),
  })
  assert.equal(await reranker.warm(), true)

  mode = 'bad-length'
  assert.equal(await reranker.rank('SECRET_QUERY_TEXT', ['SECRET_DOC_TEXT', 'second'], { timeoutMs: 500 }), null)
  assert.match(reranker.lastFailure(), /数量不符/)
  mode = 'nan'
  assert.equal(await reranker.rank('SECRET_QUERY_TEXT', ['SECRET_DOC_TEXT'], { timeoutMs: 500 }), null)
  assert.match(reranker.lastFailure(), /非有限分数/)
  mode = 'throw'
  assert.equal(await reranker.rank('SECRET_QUERY_TEXT', ['SECRET_DOC_TEXT'], { timeoutMs: 500 }), null)
  assert.match(reranker.lastFailure(), /本地重排失败/)
  assert.equal(reranker.isReady(), true)
  assert.deepEqual(reasons, ['rerank-query-failed', 'rerank-query-failed', 'rerank-query-failed'])
  assert.equal(logs.some((line) => line.includes('SECRET_QUERY_TEXT') || line.includes('SECRET_DOC_TEXT')), false, '日志/失败原因不包含查询与正文')
  await reranker.dispose()
})

test('本地重排:dispose 幂等释放上下文、模型与 llama；释放后不再接单', async () => {
  const runtime = fakeRuntime()
  const reranker = createLocalReranker({ cfg: baseCfg, loadModule: runtime.loadModule })
  assert.equal(await reranker.warm(), true)
  assert.equal(reranker.isReady(), true)
  await reranker.dispose()
  assert.equal(reranker.isReady(), false)
  assert.equal(reranker.describe().status, 'disposed')
  assert.equal(await reranker.warm(), false)
  assert.equal(await reranker.rank('q', ['HIT']), null)
  assert.deepEqual(runtime.events.filter((x) => x.endsWith('.dispose')), ['ctx.dispose', 'model.dispose', 'llama.dispose'])
  await reranker.dispose()
  assert.equal(runtime.events.filter((x) => x.endsWith('.dispose')).length, 3, '重复释放不重复调用')
})
