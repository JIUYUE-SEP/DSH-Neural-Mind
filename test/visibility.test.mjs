/**
 * 0.7.0 可见性回归:四条"出事了但界面看不见"的通道。
 *
 *  ① 旧库迁移失败 → store 标记 + 审计 + health.warnings + `/neural-mind/api` 快照;
 *  ② 运行日志落地 → `${DSH_HOME}/neural-mind.log` + `log` 动作(路径 / 末尾 N 行);
 *  ③ health.warnings 在 ready 之后**不被清空**(旧实现 `health.warnings = []`);
 *  ④ 向量路快照带 lanes(客户端据此区分加载失败 / 内核模型缺失 / 缺凭据)。
 *
 * 客户端渲染分别在 client-overview / client-shell / client-config 测试里钉;
 * 日志落地器本身在 logfile.test.mjs 里钉。这里走真实 apply + 真实 API 路由。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { apply, Config } from '../lib/index.js'
import { createObserveHandlers } from '../lib/api/observe.js'
import { createFakeCtx, memoryTable, testConfig, waitFor } from './helpers.mjs'

function fakeReqRes(body, headers = {}) {
  const req = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-neural-mind-client': '1', ...headers },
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

/** 在临时 DSH_HOME 里跑一段(日志文件会写到这里,不污染真实家目录)。 */
async function withTempHome(fn) {
  const home = await mkdtemp(join(tmpdir(), 'neural-mind-visibility-'))
  const previousHome = process.env.DSH_HOME
  const previousLog = process.env.NEURAL_MIND_LOG_PATH
  process.env.DSH_HOME = home
  // apply 在测试进程里默认不写真实日志;这里显式指到临时目录,才测得到"落地"本身。
  process.env.NEURAL_MIND_LOG_PATH = join(home, 'neural-mind.log')
  try {
    return await fn(home)
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousLog === undefined) delete process.env.NEURAL_MIND_LOG_PATH
    else process.env.NEURAL_MIND_LOG_PATH = previousLog
    await rm(home, { recursive: true, force: true })
  }
}

/**
 * 启动一个最小插件实例(webServer 捕获路由)。
 * `storage` 可换成"旧域打不开"的包装;`services` 可注入 tools 等假件。
 */
async function bootPlugin({ patch = {}, services = {}, storage } = {}) {
  const fake = createFakeCtx({})
  let route = null
  const webServer = { register: (definition) => { route = definition; return () => {} } }
  fake.ctx.get = (name) => {
    if (name === 'storageDomain') return storage ?? fake.fakeStorageDomain
    if (name === 'webServer') return webServer
    return services[name]
  }
  const config = Config['~standard'].validate({ extractEnabled: false, ...patch }).value
  await apply(fake.ctx, config)
  await waitFor(() => route !== null, { timeoutMs: 3000 })
  const call = async (body) => {
    const { req, res } = fakeReqRes(body)
    await route.handler(req, res)
    return JSON.parse(res.body)
  }
  return { fake, route, call }
}

// ── ② 日志落地 + log 动作 ────────────────────────────────────────────────────

test('运行日志:boot 消息写进 DSH_HOME/neural-mind.log,log 动作给路径与末尾 N 行', async () => {
  await withTempHome(async (home) => {
    const booted = await bootPlugin()
    try {
      const logPath = join(home, 'neural-mind.log')
      assert.ok(existsSync(logPath), '启动后日志文件已存在')
      const onDisk = readFileSync(logPath, 'utf8')
      assert.ok(onDisk.includes('memory:'), '日志里是已经写好的 memory 消息原文')
      assert.ok(onDisk.includes('首次运行'), '首启引导也落进了文件(默认级别下原本看不到)')

      const body = await booted.call({ action: 'log' })
      assert.equal(body.ok, true)
      assert.equal(body.path, logPath, '返回路径就是 DSH_HOME 同层的日志文件')
      assert.equal(body.limit, 80, '默认末尾 80 行')
      assert.ok(Array.isArray(body.lines) && body.lines.length > 0, '返回日志行')
      assert.ok(body.lines.join('\n').includes('memory:'), '行内容与文件一致')

      const one = await booted.call({ action: 'log', limit: 1 })
      assert.equal(one.lines.length, 1, 'limit=1 只给最后一行')
      assert.equal(one.lines[0], body.lines[body.lines.length - 1], '取的是末尾')

      const capped = await booted.call({ action: 'log', limit: 100000 })
      assert.equal(capped.limit, 500, '上限 500')
    } finally {
      await booted.fake.dispose()
    }
  })
})

test('启动失败:日志文件留下现场,下一次启动的 log 动作能看到', async () => {
  await withTempHome(async (home) => {
    // 第一次:注册期抛错 → boot 失败、API 未注册(用户这一轮没有任何界面可看)。
    const broken = createFakeCtx({})
    broken.ctx.get = (name) => {
      if (name === 'storageDomain') return broken.fakeStorageDomain
      // registerTools 抛错:boot 在上表面注册之后失败,API 来不及注册。
      if (name === 'tools') return { register: () => { throw new Error('tools boom(模拟 boot 第一行就失败)') } }
      if (name === 'webServer') return { register: () => () => {} }
      return undefined
    }
    await apply(broken.ctx, Config['~standard'].validate({ extractEnabled: false }).value)
    await broken.dispose()

    const logPath = join(home, 'neural-mind.log')
    assert.ok(existsSync(logPath), '失败这一轮也必须把日志落盘(API 没有注册,stderr 之外只剩这里)')
    const firstRun = readFileSync(logPath, 'utf8')
    assert.ok(firstRun.includes('启动失败'), '日志里有"启动失败"')
    assert.ok(firstRun.includes('tools boom'), '日志里带真实失败原因')

    // 第二次:修好后正常启动;用户现在能从 log 动作读到上一轮的现场。
    const healthy = await bootPlugin()
    try {
      const body = await healthy.call({ action: 'log', limit: 500 })
      assert.equal(body.ok, true)
      const lines = body.lines.join('\n')
      assert.ok(lines.includes('启动失败'), '下一次启动能看到上一次的启动失败')
      assert.ok(lines.includes('tools boom'), '原因也还在')
    } finally {
      await healthy.fake.dispose()
    }
  })
})

// ── ④ 向量路快照带 lanes ─────────────────────────────────────────────────────

test('overview:embedding.lanes 透传内置/外部两路状态(客户端据此分四态)', async () => {
  const cfg = testConfig({ semanticSearch: { enabled: true, baseUrl: 'http://127.0.0.1:9/v1', modelId: 'm1', apiKeyEnv: 'MISSING_KEY' } })
  const store = {
    memories: memoryTable(),
    hotbuffer: memoryTable(),
    outbox: memoryTable(),
    audit: memoryTable(),
    persisted: true,
  }
  const lanes = {
    local: { kind: 'local', status: 'failed', failure: '内置推理不可用(缺依赖或原生二进制): Cannot find package' },
    external: { kind: 'external', status: 'unknown', lastFailure: '缺少 embedding 凭据(apiKeyEnv=MISSING_KEY)' },
  }
  const embedder = {
    model: 'm1',
    available: async () => false,
    dimension: () => null,
    lastFailure: () => '缺少 embedding 凭据(apiKeyEnv=MISSING_KEY)',
    modelFor: () => 'm1',
    describe: () => ({ lanes, activeLanes: 2, model: 'm1', status: 'unknown', failure: '', dimension: null }),
  }
  const handlers = createObserveHandlers({
    cfg,
    store,
    logger: { info: () => {} },
    soul: undefined,
    profile: undefined,
    embedder,
    injectionLog: undefined,
    usage: undefined,
    health: { state: 'ready', error: '', warnings: [] },
    extractor: undefined,
    workspaces: () => ({ ok: true, workspaces: [] }),
    feedback: undefined,
    logSink: undefined,
  })
  const body = await handlers.overview()
  assert.equal(body.ok, true)
  assert.ok(body.embedding.lanes !== null && typeof body.embedding.lanes === 'object', 'lanes 必须进快照(旧实现没有这个字段)')
  assert.equal(body.embedding.lanes.local.status, 'failed', '内置路的加载状态原样透传')
  assert.match(body.embedding.lanes.local.failure, /缺依赖/, '内置路失败原因原样透传')
  assert.match(body.embedding.lanes.external.lastFailure, /缺少 embedding 凭据/, '外部路的凭据原因原样透传')
  assert.equal(body.embedding.lastFailure, '缺少 embedding 凭据(apiKeyEnv=MISSING_KEY)', '旧字段保留,兼容旧面板')
})
