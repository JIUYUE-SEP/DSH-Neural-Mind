/** 测试基建:假 Cordis ctx(事件/瀑布/工具/服务探测)+ 内存表 + 词袋向量 + 轮询等待。 */
import { createServer } from 'node:http'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Config } from '../lib/config.js'
import { resolveConfig } from '../lib/compat.js'
import { tokenize } from '../lib/text.js'
import { createSearch as rawCreateSearch } from '../lib/search.js'

/**
 * 本机能不能建符号链接?**探测,不猜平台**。
 *
 * 纪律(交接单 §5.3-3 的教训):"Windows 上跳过"这种写法判据错位——真正的条件不是
 * 平台,而是"能不能建 symlink"(Windows 需要开发者模式/管理员,Linux/macOS 不需要)。
 * 按平台写死会让"在能建 symlink 的 Windows 上"漏测,也说不清为什么跳过。
 *
 * 结果缓存在模块级(每个测试进程探一次)。
 */
let symlinkProbe = null
export async function symlinkUsable() {
  if (symlinkProbe !== null) return symlinkProbe
  const dir = await mkdtemp(join(tmpdir(), 'dsh-symlink-probe-'))
  try {
    const target = join(dir, 'target')
    await writeFile(target, 'x', 'utf8')
    await symlink(target, join(dir, 'link'))
    symlinkProbe = { ok: true, reason: '' }
  } catch (error) {
    symlinkProbe = { ok: false, reason: error?.code ?? String(error) }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  return symlinkProbe
}

/**
 * 权限位要不要断言?
 *
 * POSIX 的 `mode` 是可执行的契约;Windows 上 `chmod` 只影响只读位,`stat().mode`
 * 读回的是 NTFS 合成的权限(实测 0o666),**这一侧本来就测不到东西**。
 * 判据用 `process.platform !== 'win32'` 就够(没有"能落实 mode 的 Windows"),
 * 但仍把理由返回给调用方,让 skip 显示为可解释的跳过而不是静默。
 */
export const modeBitsMeaningful = process.platform !== 'win32'

/**
 * 按**生产环境同一条路**造配置:校验 → 解包 volatile 引用。
 *
 * 0.2.0 起,`Config` 里标了 `.volatile()` 的字段在解析后是引用对象(`{get()}`),
 * 真实的 `apply` 拿到的 `config` 就是这个形状,插件内部一律经 `getConfig()` →
 * `resolveConfig()` 读成纯值。测试直接用 `Config['~standard'].validate(x).value`
 * 就会把引用对象喂进 `createSearch` / `createInjection` 之类按纯值写的模块
 * ——那不是被测代码的缺陷,是测试没走同一条装配路径。统一从这里取配置。
 *
 * @param patch - 想覆盖的配置片段(可为 undefined = 全默认)。
 * @returns 解包后的纯值配置。
 */
export function testConfig(patch) {
  const supplied = patch ?? {}
  return resolveConfig(Config['~standard'].validate({
    ...supplied,
    // 语义检索必须 embedding + 重排:夹具默认给就绪词面替身与路径;缺重排的用例显式覆盖为空/关闭。
    rerank: { enabled: true, modelPath: '/fake/lex-reranker.gguf', ...(supplied.rerank ?? {}) },
  }).value)
}

// ── 词袋向量(2026-11-24:向量路是唯一召回入口,测试必须能"真有向量")──────────────
//
// 为什么用词面替身算余弦:2026-11-24 起向量路是**唯一**召回入口,夹具必须真的"有向量"才能被检索到;
// 而真实 embedding 模型不可用于单测(网络/随机/慢)。词面替身同时满足"同一组词 → cos=1""无共同词 → cos≈0",
// 让旧夹具在向量路上得到可解释的候选集;它的桶碰撞地板偏高(64 桶),断言里要的"完全无关"请先核对 cos。
//
// 口径与 `lib/text.js` 的 `tokenize` 一致(同一分词器 -> 索引与查询同构),64 维哈希桶,
// token 频次落桶后单位归一化。

/** 词袋向量维度。 */
export const LEXICAL_DIMS = 64

/** 32 位 FNV-1a:稳定、无依赖(同一 token 永远落同一个桶)。 */
function hashToken(token) {
  let hash = 0x811c9dc5
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** 文本 → 64 维单位词袋向量(与 `lexicalEmbedder` 同一规则,夹具可直接核对)。 */
export function lexicalVector(text) {
  const vector = new Array(LEXICAL_DIMS).fill(0)
  for (const token of tokenize(text)) vector[hashToken(token) % LEXICAL_DIMS] += 1
  let norm = 0
  for (const value of vector) norm += value * value
  norm = Math.sqrt(norm)
  return norm === 0 ? vector : vector.map((value) => value / norm)
}

/** 文本 → chunks 形状(与 `lib/embed.js` 的写入路一致,同步版给夹具造数据用)。 */
export function lexicalChunks(text) {
  return typeof text === 'string' && text !== ''
    ? [{ text, embedding: lexicalVector(text) }]
    : []
}

/**
 * 共享的词面 embedder(2026-11-24 起它是**唯一**的检索替身,不需要另造 embedder)。
 *
 * `model: 'lex-test'` 是向量指纹:夹具记录要用 `withLexVectors()` 打上同一个指纹,
 * 否则向量路按 §5 的防呆规则直接跳过(chunks 不参与打分)。
 * 注意词袋 cos 常常低于注入闸门默认的 0.55:凡"原本靠词面命中就能注入"的夹具,
 * 要么关闸门(`relevanceGate: { enabled: false }`),要么让查询与内容逐字相同。
 * 两个方法都返回 Promise:写入路 `embedAfterWrite` 直接对返回值 `.then`,
 * 同步返回会让真代码在测试里炸(与 lib/embed.js 的契约保持一致)。
 */
export function lexicalEmbedder() {
  return {
    model: 'lex-test',
    available: () => true,
    /** 查询向量:词面完全相同的两组词 -> cos=1;无共同词 -> cos=0(桶撞车除外)。 */
    embedQuery: async (text) => lexicalVector(text),
    /** 写入路形状与 lib/embed.js 一致:`[{ text, embedding }]`。 */
    embedChunks: async (text) => lexicalChunks(text),
  }
}

/**
 * 测试用词面重排替身:分数等于查询与候选的词袋余弦，用来让既有词面夹具在单一路径下
 * (embedding 粗召回 → 重排打分)继续有可解释的排序。真实插件由模型面板配置的本地重排加载。
 */
export function lexicalReranker() {
  return {
    isReady: () => true,
    describe: () => ({ status: 'ready', failure: '', modelPath: '/fake/lex-reranker.gguf' }),
    load: async () => true,
    lastFailure: () => '',
    dispose: async () => {},
    rank: async (query, docs) => {
      const q = lexicalVector(String(query ?? ''))
      const scores = docs.map((doc) => {
        const v = lexicalVector(String(doc ?? ''))
        let sum = 0
        for (let i = 0; i < q.length; i += 1) sum += q[i] * v[i]
        return sum
      })
      return { scores, elapsedMs: 1 }
    },
  }
}

/** 单元检索夹具:默认注入就绪词面重排;显式传 reranker(含 null)时原样使用。 */
export function createTestSearch(deps) {
  return rawCreateSearch({ ...deps, reranker: deps.reranker === undefined ? lexicalReranker() : deps.reranker })
}

/** 夹具向量组的固定时间戳:向量是"某时刻"的快照,测试不读时钟。 */
export const FIXTURE_VECTORS_AT = '2026-01-01T00:00:00.000Z'

/**
 * 给记录挂上**指定模型**的向量组(夹具用)。
 *
 * 与生产实现分开写:夹具若调用 `setVectors` 造数据,`setVectors` 坏了会连夹具一起坏,
 * 测试就看不到"实现把 vectors 写错"的破坏。这里直接写字面结构(0.7.0 的存储形状)。
 *
 * @param record - L2 记录或 L0 条目
 * @param model - 模型指纹;检索只认 `embedder.model` 这一个键
 * @param chunks - `[{ text, embedding }]`;允许空数组(表示"有这一组但 0 段")
 */
export function withVectors(record, model, chunks, at = FIXTURE_VECTORS_AT) {
  const dim = Array.isArray(chunks[0]?.embedding) ? chunks[0].embedding.length : 0
  return {
    ...record,
    vectors: {
      ...(record.vectors ?? {}),
      [model]: { dim, at, chunks },
    },
  }
}

/**
 * 给检索夹具补上 `lexicalEmbedder()` 指纹的向量组。
 * 传 `embedder` 便于测试里与 `createSearch` 用同一实例口径(模型名即指纹)。
 * 旧字段 `chunks`/`embeddingModel` 自 0.7.0 起不再写入,夹具也不再产生它们——
 * 只有这样,"检索是否只看 vectors[当前模型]"才会被测试真正观察到。
 */
export function withLexVectors(record, embedder = lexicalEmbedder()) {
  return withVectors(record, embedder.model, lexicalChunks(record.content))
}

// ── 向量路"配置已就绪、凭据后补"的进程级开关(注入链路测试用)──────────────
//
// 为什么要这个开关:插件 boot 时只要向量路 available() 就 fire-and-forget 重嵌入整库,
// 直接让 available()=true 会让注入用例与后台重嵌入赛跑(记录时有时无向量,断言抖动)。
// 真实语义是"端点配好了、凭据还没补"——`available()` 每次调用都重新解析凭据
// (lib/embed.js 明确不缓存),所以先 boot 再补环境变量即可,重嵌入不会在 boot 时被 kick。
export const TEST_EMBED_KEY_ENV = 'NEURAL_MIND_TEST_EMBED_KEY'

/** 回到"缺凭据"档(重开插件前调用,避免 boot 触发整库重嵌入)。 */
export function lockVectors() {
  delete process.env[TEST_EMBED_KEY_ENV]
}

/** 补上凭据:此后 `search.vectorReady()` 为 true、`embedQuery` 真的发请求。 */
export function unlockVectors() {
  process.env[TEST_EMBED_KEY_ENV] = 'test-embed-key'
}

/**
 * 起一个本地 OpenAI 兼容 `/embeddings` 端点(词袋向量,确定性、无外网)。
 * 注入链路测试用它让真实 `createEmbedder` 走到"向量路可用"。
 *
 * `calls` 记录每一次请求里的 `input` 文本(按请求顺序摊平):注入链路拿不到 embedder 替身,
 * 想断言"进 embed 的是哪一句话"(而不是靠检索结果反推)就只能从这里看。
 *
 * @returns {Promise<{ url: string, model: string, calls: string[], close: () => Promise<void> }>}
 */
export async function startLexicalEmbedEndpoint() {
  const calls = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      let input = []
      try {
        input = JSON.parse(body)?.input ?? []
      } catch {
        input = []
      }
      const texts = Array.isArray(input) ? input : [input]
      for (const text of texts) calls.push(String(text))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: texts.map((text) => ({ embedding: lexicalVector(String(text)) })) }))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    model: 'lex-test',
    calls,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

/**
 * 指向 `startLexicalEmbedEndpoint()` 的 semanticSearch 配置片段。
 * 用 `apiKeyEnv` 引用而不是 apiKeyOptional:凭据未补时 available()=false(见上面开关)。
 */
export function semanticSearchConfig(endpoint, over = {}) {
  return {
    enabled: true,
    baseUrl: endpoint.url,
    modelId: endpoint.model,
    apiKeyEnv: TEST_EMBED_KEY_ENV,
    timeoutMs: 5000,
    ...over,
  }
}

export function memoryTable() {
  const map = new Map()
  return {
    get: (key) => map.get(key),
    put: async (key, value) => { map.set(key, value) },
    delete: async (key) => map.delete(key),
    update: async (key, fn) => {
      if (!map.has(key)) throw new Error(`missing-key: ${key}`)
      const next = fn(map.get(key))
      map.set(key, next)
      return next
    },
    entries: () => [...map.entries()][Symbol.iterator](),
    keys: () => [...map.keys()][Symbol.iterator](),
    get size() { return map.size },
  }
}

/**
 * @param options.globalInitial 覆盖 global 槽初值。默认把 `sourceRemapVersion` 记为 1:
 *   R13b 的旧记录来源回填只在真实升级时跑一次,测试默认不跑(否则所有种子记录的
 *   source:'user' 都会被重算)。专门测回填的用例传 `{ version: 1 }` 让迁移真的执行。
 */
export function createFakeCtx({ services = {}, config, globalInitial } = {}) {
  // 重排是必需组件:测试默认给就绪的词面替身;模拟未配置/未就绪的用例显式传 null 或坏替身。
  services = { neuralMindTestReranker: lexicalReranker(), ...services }
  const listeners = new Map()
  const disposers = []
  const logs = []
  const tools = new Map()
  const sections = []
  const logger = { info: (m) => logs.push(String(m)), warn: (m) => logs.push(String(m)), error: (m) => logs.push(String(m)), debug: (m) => logs.push(String(m)) }

  const tables = {}
  const globals = {}
  /**
   * 域生命周期。真宿主对「同名域未 close 又 open」直接 reject,插件随后会静默降级成
   * 纯内存态(日志里只有一行)——这不是可接受的测试盲区:漏掉 store.close() 时
   * 测试必须能看见。这里按真语义记账:open 时若同名域还开着就抛;close 才复位。
   */
  const openedDomains = new Map()
  const fakeStorageDomain = {
    opened: openedDomains,
    open: async (spec) => {
      // global 槽按域分开持有:测试要能读到插件写的 global 状态(如 seenWorkspaces),
      // 否则"见过的工作区"这类 UI 辅助数据在测试里不可观测。
      const key = typeof spec?.name === 'string' && spec.name !== '' ? spec.name : 'default'
      const existing = openedDomains.get(key)
      if (existing !== undefined && existing.closed !== true) {
        throw new Error(`storageDomain.open(${key}): 同名域已打开且未 close(真宿主会 reject → 插件降级内存态)`)
      }
      const state = { closed: false }
      openedDomains.set(key, state)
      // spec.tables 是 { 表名: schema } 的映射;访问未声明的表名要当场报错,
      // 否则"表名写错"会被替身悄悄补一张空表(真宿主 rejected)。
      const declared = new Set(Object.keys(spec?.tables ?? {}))
      const global = (globals[key] ??= (() => {
        let state = globalInitial ?? { ...(spec.global?.initial ?? {}), sourceRemapVersion: 1 }
        return {
          get: () => state,
          /**
           * 真宿主的 `set`:在写链上排队,`unit.setGlobal`(落盘 + fsync + rename,实测中位 5.45ms)
           * 成功后才改内存。替身原先**同步提交**,于是「set 还没落盘时另一处 get 到旧值,
           * 再整份写回」这类竞态在测试里根本走不到——`await Promise.resolve()` 保留的正是
           * 「调用方 await 之后才可见」这一条,而不再给"同步就可见"的假象。
           */
          set: async (value) => {
            await Promise.resolve()
            state = value
          },
        }
      })())
      /**
       * 宿主 `storageDomain.open` 会用 `spec.global.schema` 解析 global 槽(zod 默认 strip
       * 未声明的键)。替身原先不跑 schema —— 这正是「写了没声明」能一路全绿的原因:
       * 字段写进去、测试读得到,只有真实 open/热重建才静默丢掉。这里按真语义解析,
       * 且**每次 open 都解析**(热重建会重新打开同一个域)。
       */
      if (spec?.global?.schema !== undefined) {
        const parsed = spec.global.schema.parse(global.get() ?? spec.global.initial ?? {})
        await global.set(parsed)
      }
      return {
        table: (name) => {
          if (declared.size > 0 && !declared.has(String(name))) {
            throw new Error(`storageDomain(${key}).table(${name}): 表名未在 spec.tables 声明`)
          }
          return (tables[name] ??= memoryTable())
        },
        global,
        close: async () => { state.closed = true },
      }
    },
  }

  let rawGet = (name) => {
    if (name === 'storageDomain' && services.storageDomain !== undefined) return services.storageDomain
    return services[name]
  }
  // 测试常直接重写 ctx.get(只回自己的几个服务)。重排替身作为兜底服务随 get 包装保留,
  // 避免每处重写都漏掉必需组件;需要测未就绪/缺失的用例用配置或显式 null 关闭。
  const effectiveGet = (name) => {
    const value = rawGet(name)
    if (value !== undefined) return value
    return name === 'neuralMindTestReranker' ? services.neuralMindTestReranker : undefined
  }
  const ctxBase = {
    logger: () => logger,
    /**
     * 真 cordis 在插件 ctx 上暴露 `.fiber`(本轮 `settings.configure({auto:false}, ctx.fiber)`
     * 的 owner 参数就取它)。假件原先**没有这个属性** → 它是 `undefined`,而宿主签名是
     * `configure(presentation, owner = this.ctx.fiber)`——显式传 `undefined` 与不传**完全等价**,
     * 所以就算有人把 `ctx.fiber` 删掉、策略记到 settings 服务自己的 fiber 上,测试照样全绿。
     * 这里给一个可Identity比对的替身,配合 settings.test.mjs 断言 owner 真的是插件自己的 fiber。
     */
    fiber: { name: 'neural-mind', uid: 7, state: 2, runtime: null },
    /** 镜像 cordis ctx.inject:依赖齐全即同步执行子插件,否则跳过(主插件不阻塞)。 */
    inject: (deps, fn) => {
      if (deps.every((d) => ctx.get(d) !== undefined)) fn(ctx)
    },
    /**
     * 真 cordis 的 `ctx.on` 返回**注销器**;假件原先返回 `() => {}`(空转),于是
     * `disposers.push(ctx.on(...))` 这类"卸载时摘监听"从未被真正验证过——摘不摘都一样。
     * 现在真的把 listener 从表里移掉:漏注销会表现为"卸载后仍在响应",能被测出来。
     */
    on: (event, listener) => {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {
        const at = list.indexOf(listener)
        if (at >= 0) list.splice(at, 1)
      }
    },
    effect: (fn) => {
      const result = fn()
      if (result !== undefined) disposers.push(result)
      return result
    },
    timeout: (cb, ms) => { const h = setTimeout(cb, ms); return () => clearTimeout(h) },
    interval: (cb, ms) => { const h = setInterval(cb, ms); h.unref?.(); return () => clearInterval(h) },
  }
  Object.defineProperty(ctxBase, 'get', {
    enumerable: true,
    configurable: true,
    get: () => effectiveGet,
    set: (fn) => { rawGet = typeof fn === 'function' ? fn : () => undefined },
  })
  // 镜像 cordis 的 ctx.<service> 属性解析(经当前 get,测试覆盖 get 后一致生效)
  const ctx = new Proxy(ctxBase, {
    get(target, prop, receiver) {
      if (Reflect.has(target, prop)) return Reflect.get(target, prop, receiver)
      const service = target.get(prop)
      return service === undefined ? undefined : service
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value)
    },
  })
  ctx.logger.logs = logs

  return {
    ctx,
    tables,
    globals,
    logs,
    tools,
    sections,
    fakeStorageDomain,
    emit: (event, ...args) => {
      for (const l of listeners.get(event) ?? []) l(...args)
    },
    /** agent/pre-step 瀑布:next() 委托;末游返回默认 decision。 */
    runPreStep: async (payload) => {
      const list = listeners.get('agent/pre-step') ?? []
      let index = -1
      const dispatch = (i) => {
        if (i <= index) throw new Error('next() called multiple times')
        index = i
        if (i >= list.length) return Promise.resolve({ kind: 'enter', messages: payload.messages })
        return list[i](payload, () => dispatch(i + 1))
      }
      return dispatch(0)
    },
    dispose: async () => {
      for (const d of disposers.splice(0).reverse()) await (await d)?.() ?? undefined
    },
  }
}

/**
 * 注册工具服务假件:register 收定义,按名字可取出直接调 execute。
 *
 * `output` 不再可有可无:真宿主对没有 `output.schema` / `output.render` 的注册当场
 * 抛 TypeError,`registerTools` 失败会让整代插件回滚。替身原先照收不误,于是删掉
 * `lib/tools.js` 里那一行照样全绿 —— 现在按真契约校验,漏了就当场炸。
 */
export function fakeToolsService(tools) {
  return {
    register: (definition) => {
      if (definition === null || typeof definition !== 'object' || typeof definition.name !== 'string' || definition.name === '') {
        throw new TypeError('tools.register: 定义缺少 name')
      }
      const output = definition.output
      if (output === null || typeof output !== 'object'
        || output.schema === null || typeof output.schema !== 'object'
        || typeof output.render !== 'function') {
        throw new TypeError(`tools.register(${definition.name}): 缺少 output.schema / output.render(真宿主会抛 TypeError 并回滚整代)`)
      }
      tools.set(definition.name, definition)
      return () => tools.delete(definition.name)
    },
  }
}

export function fakeSession(id, { cwd, origin } = {}) {
  return {
    id,
    header: { id, cwd, origin, createdAt: Date.now(), isSeeded: false },
    requestHeader: () => ({ config: { provider: 'test-provider', model: 'test-model' } }),
  }
}

export function turnEvents(turn, seqStart, userText, assistantText) {
  return [
    { type: 'turn/start', seq: seqStart, time: Date.now(), data: { turn } },
    {
      type: 'user/message', seq: seqStart + 1, time: Date.now(),
      data: { id: `u${turn}`, role: 'user', content: [{ type: 'text', text: userText }], source: { kind: 'user' } },
    },
    {
      type: 'assistant/message', seq: seqStart + 2, time: Date.now(),
      data: {
        turn, step: 1,
        message: { id: `a${turn}`, role: 'assistant', content: [{ type: 'text', text: assistantText }], source: { kind: 'model', provider: 'p', model: 'm' } },
        stream: [],
      },
    },
    { type: 'turn/end', seq: seqStart + 3, time: Date.now(), data: { turn, reason: { kind: 'completed' } } },
  ]
}

export async function waitFor(condition, options = {}) {
  // 第二个参数必须是选项对象。历史上 7 处写成 waitFor(fn, 5000)，解构拿到 undefined
  // 后静默退回 3000ms 默认值——比直接失败更难查，所以这里改成显式报错。
  if (typeof options === 'number') {
    throw new TypeError('waitFor 的第二个参数是选项对象：waitFor(fn, { timeoutMs: 5000 })')
  }
  const { timeoutMs = 3000, stepMs = 20 } = options ?? {}
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await condition()) return true
    await new Promise((r) => setTimeout(r, stepMs))
  }
  return false
}

/** 假 llm.stream:一次性吐出 canned 文本 + stop。 */
export function fakeLlm(cannedText) {
  const calls = []
  return {
    calls,
    stream: (options) => {
      calls.push(options)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: cannedText }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}
