/**
 * 内置本地 embedding(§5,0.7.0):懒加载、就绪判定、失败降级、指纹、默认值与两条队列。
 *
 * 单测**绝不加载真实模型**:`createLocalEmbedder` 的 `loadModule` 是测试注入口,
 * 本文件所有用例都注入假模块。真实 `node-llama-cpp` 是原生模块,加载它既慢又依赖平台
 * 二进制;更要紧的是,生产里最常见的恰恰是**失败路径**(用户没批准安装脚本、模型文件
 * 不存在、GPU 不可用),真实模块没法按剧本失败,只有假模块能把这些路径走完。
 *
 * 断言纪律:每条都问一句"实现坏了会不会红"。例如懒加载用例不只看 `available()` 的返回值,
 * 还数 `loadModule` 的调用次数——否则把懒加载删成"永不加载"也能通过。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createLocalEmbedder } from '../lib/local-embed.js'
import { testConfig, waitFor } from './helpers.mjs'

const base = testConfig(undefined)
const quiet = { info: () => {} }

/** 默认向量 4 维;内容随文本变一点,便于确认"返回的确实是这次调用算出来的向量"。 */
const defaultVectorOf = (text) => [text.length, 1, 0, 0]

/**
 * 假 `loadModule`:按需注入失败点。
 * `calls` 是本文件的主要观察面(导入次数、getLlama 参数、上下文参数、每条被嵌入的文本)。
 *
 * `gate` 返回 Promise 时,该条 embedding 会卡住,用于编排"加载中/写入中"的时序。
 * `importGate` / `contextGate` 分别卡住"模块导入"与"第一条上下文创建"——后者用来验
 * "加载造到一半被 dispose,晚到的资源由谁释放"。
 *
 * `calls.created` / `calls.disposed` 是资源账:造出来过哪些后端对象、谁被释放过。
 * 两句排序后逐项相等,才能发现"晚到的模型/上下文没人释放"这类泄漏。
 *
 * `importFailures` 用来编"前 N 次导入失败、之后成功":内核是进程运行期间才装上的,
 * 这正好是 failed → retry 的那条恢复路径。
 */
function fakeModule({
  devices = [],
  vectorOf = defaultVectorOf,
  importError,
  importFailures = 0,
  getLlamaError,
  loadModelError,
  contextError,
  embeddingError,
  gate,
  importGate,
  contextGate,
} = {}) {
  const calls = {
    imports: 0,
    getLlama: [],
    loadModel: [],
    contexts: [],
    embeddings: [],
    created: [],
    disposed: [],
  }
  const module = {
    getLlama: async (options) => {
      calls.getLlama.push(options)
      if (getLlamaError !== undefined) throw getLlamaError
      const llama = {
        dispose: async () => { calls.disposed.push('llama') },
        getGpuDeviceNames: async () => devices,
        loadModel: async (options) => {
          calls.loadModel.push(options)
          if (loadModelError !== undefined) throw loadModelError
          const model = {
            dispose: async () => { calls.disposed.push('model') },
            createEmbeddingContext: async (options) => {
              calls.contexts.push(options)
              if (contextError !== undefined) throw contextError
              // 1 = 查询上下文,2 = 写入上下文(load 里按这个顺序创建)。
              const contextIndex = calls.contexts.length
              if (contextIndex === 1 && contextGate !== undefined) await contextGate
              const context = {
                dispose: async () => { calls.disposed.push(`context:${contextIndex}`) },
                getEmbeddingFor: async (text) => {
                  calls.embeddings.push({ text, contextIndex })
                  if (embeddingError !== undefined) throw embeddingError
                  const hold = gate?.(text, contextIndex)
                  if (hold !== undefined) await hold
                  const vector = vectorOf(text, contextIndex)
                  return { vector: vector === null ? null : Float32Array.from(vector) }
                },
              }
              calls.created.push(`context:${contextIndex}`)
              return context
            },
          }
          calls.created.push('model')
          return model
        },
      }
      calls.created.push('llama')
      return llama
    },
  }
  const loadModule = async () => {
    calls.imports += 1
    // importFailures > 0 时只让前 N 次失败(模拟"内核晚装好");缺省 0 = 永远失败。
    if (importError !== undefined && (importFailures === 0 || calls.imports <= importFailures)) throw importError
    if (importGate !== undefined) await importGate
    return module
  }
  return { calls, loadModule }
}

/** 本地推理配置片段:只覆盖被测模块读的四个键;默认路径非空,避免每条用例都先失败。 */
function localCfg(over = {}) {
  return {
    ...base.semanticSearch,
    localModelPath: '/models/bge-m3.gguf',
    localModelId: 'bge-m3-local',
    contextSize: 1024,
    localGpu: true,
    ...over,
  }
}

function makeEmbedder({ cfg = localCfg(), chunkCfg = base, inlineBudgetMs, fake = fakeModule(), logger = quiet } = {}) {
  const embedder = createLocalEmbedder({ cfg, chunkCfg, inlineBudgetMs, logger, loadModule: fake.loadModule })
  return { embedder, fake }
}

function deferred() {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

/**
 * 造一个**真的存在**的模型文件,跑完删掉。
 *
 * 自动重试的前置条件就是"模型文件在磁盘上":用不存在的路径测,available() 永远不会踢那一脚,
 * 断言会变成恒真。这里给真实文件,才测得到"文件出现 → 自动重试"这条路径。
 */
async function withModelFile(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-local-model-'))
  const file = join(dir, 'bge-m3.gguf')
  await writeFile(file, 'fake gguf bytes')
  try {
    return await fn(file)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const BLOCKED = Symbol('blocked')

/** 给"查询必须独立完成"这类断言加超时:超时返回哨兵值,坏实现变红而不是把测试挂死;成功即时清掉定时器。 */
function withTimeout(promise, ms) {
  let timer
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(BLOCKED), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

test('懒加载:available() 在 idle 时触发 load();load() 幂等只导入一次', async () => {
  const { embedder, fake } = makeEmbedder()
  // 构造 embedder 不能碰原生模块:启动路径要轻,加载时机由调用方决定。
  assert.equal(fake.calls.imports, 0, '构造时不得 import node-llama-cpp')
  assert.equal(embedder.describe().status, 'idle')

  // available() 只负责"踢一脚"、不等待加载完成:冷加载要几秒,注入侧不能被它拖住。
  assert.equal(await embedder.available(), false, '加载中一律不可用')
  assert.equal(embedder.describe().status, 'loading', 'available() 必须真的触发加载,而不是永远 idle')
  assert.ok(await waitFor(() => fake.calls.imports === 1))

  // 重复 load() 必须复用同一个 promise:否则模型/上下文会被建两遍,显存与句柄都翻倍。
  await Promise.all([embedder.load(), embedder.load()])
  assert.equal(fake.calls.imports, 1, '重复 load() 只导入一次')
  assert.equal(embedder.describe().status, 'ready')
  assert.equal(await embedder.available(), true)
  assert.equal(fake.calls.getLlama.length, 1, 'getLlama 只调一次(模型实例只建一份)')
  assert.equal(fake.calls.contexts.length, 2, '查询/写入各一条上下文')
})

test('就绪判定:预热三条文本全部返回向量前 available() 恒 false,完成后才 ready', async () => {
  const gate = deferred()
  const fake = fakeModule({ gate: () => gate.promise })
  const { embedder } = makeEmbedder({ fake })

  const loading = embedder.load()
  assert.ok(await waitFor(() => fake.calls.embeddings.length === 1), '加载已走到预热第一条')
  // 关键断言:预热没完就报 ready,第一次真实注入必然撞在冷路径上(实测首条慢 20 倍)。
  assert.equal(embedder.describe().status, 'loading', '预热没完不能算 ready')
  assert.equal(await embedder.available(), false, '冷路径不参与召回')

  gate.resolve()
  await loading
  assert.equal(embedder.describe().status, 'ready')
  assert.equal(fake.calls.embeddings.length, 3, '三条预热文本都跑过')
  // 三种不同长度都要预热:只热一条短文本时,长正文第一次进来还要重新分配缓冲。
  assert.equal(new Set(fake.calls.embeddings.map((call) => call.text.length)).size, 3, '三条预热文本长度互不相同')
})

test('就绪判定:预热拿不到向量 → status=failed,绝不进入 ready', async () => {
  // 第一条预热就返回空向量:模型在但推理没产出,属于"看起来能用其实不能用"。
  const fake = fakeModule({ vectorOf: (text) => (text === '预热' ? null : defaultVectorOf(text)) })
  const { embedder } = makeEmbedder({ fake })
  await embedder.load()

  const snap = embedder.describe()
  assert.equal(snap.status, 'failed', '预热失败必须落 failed,不能带着半热状态进 ready')
  assert.match(snap.failure, /预热失败/)
  assert.equal(await embedder.available(), false)
  assert.equal(await embedder.embedQuery('查询'), null)
  assert.equal(await embedder.embedChunks('写入'), undefined)
})

test('永不抛:缺依赖(loadModule 抛错)→ failed,load() 不 reject,查询/写入静默降级', async () => {
  const fake = fakeModule({ importError: new Error('Cannot find package node-llama-cpp') })
  const { embedder } = makeEmbedder({ fake })
  // 插件启动会 await load();这里 reject 一次,整个插件就带不动了。
  await assert.doesNotReject(embedder.load(), '启动路径绝不能把插件带走')

  const snap = embedder.describe()
  assert.equal(snap.status, 'failed')
  assert.match(snap.failure, /缺依赖/, '失败原因要能直接区分"没装依赖"和"模型坏了"')
  assert.match(snap.failure, /Cannot find package/)
  assert.equal(await embedder.available(), false, '失败后 available() 仍是 false,不重试不抛错')
  assert.equal(await embedder.embedQuery('查询'), null, '本轮检索不召回')
  assert.equal(await embedder.embedChunks('写入'), undefined, '本轮写入不落向量')
  assert.deepEqual(fake.calls.embeddings, [], '依赖没装上,不可能有推理调用')
})

test('模型不存在:loadModel 抛错 → failed 且 failure 带上原因,调用侧仍静默降级', async () => {
  const fake = fakeModule({ loadModelError: new Error('模型文件不存在: /models/missing.gguf') })
  const { embedder } = makeEmbedder({ fake })
  await assert.doesNotReject(embedder.load())

  const snap = embedder.describe()
  assert.equal(snap.status, 'failed')
  assert.match(snap.failure, /本地模型加载失败/)
  // 只写"加载失败"不够:面板/健康检查要靠这句话告诉用户是路径写错了还是模型坏了。
  assert.match(snap.failure, /模型文件不存在/)
  assert.equal(snap.modelPath, '/models/bge-m3.gguf')
  assert.equal(await embedder.available(), false)
  assert.equal(await embedder.embedQuery('查询'), null)
  assert.equal(await embedder.embedChunks('写入'), undefined)
})

test('指纹:localModelId 优先;为空取路径 basename;路径为空给空串且不尝试导入', async () => {
  const explicit = makeEmbedder({ cfg: localCfg({ localModelId: 'custom-key' }) }).embedder
  assert.equal(explicit.model, 'custom-key', '配置了指纹就原样用')
  assert.equal(explicit.describe().model, 'custom-key')

  // 指纹是 vectors 的分组键:没配时必须用文件名,否则换模型后新旧向量会被当成同一模型。
  const byPath = makeEmbedder({ cfg: localCfg({ localModelId: '' }) }).embedder
  assert.equal(byPath.model, 'bge-m3.gguf', '空指纹回落为模型文件名')

  const fake = fakeModule()
  const noPath = makeEmbedder({ cfg: localCfg({ localModelPath: '', localModelId: '' }), fake }).embedder
  assert.equal(noPath.model, '', '路径为空 → 指纹为空串(不能把 undefined 写进 vectors 键)')
  await noPath.load()
  assert.equal(noPath.describe().status, 'failed')
  assert.match(noPath.describe().failure, /未配置本地模型路径/)
  assert.equal(fake.calls.imports, 0, '没有模型路径时不该去 import 原生模块')
})

test('默认值:contextSize 非正整数一律回落 1024;合法值原样传给两条上下文', async () => {
  for (const bad of [0, -5, 1.5, '2048', undefined, null, NaN]) {
    const fake = fakeModule()
    const { embedder } = makeEmbedder({ cfg: localCfg({ contextSize: bad }), fake })
    // 配置 schema 虽有限制,但插件可能拿到旧配置/手改配置;这里按"读侧防御"要求回落。
    assert.equal(embedder.describe().contextSize, 1024, `contextSize=${String(bad)} 必须回落 1024`)
    await embedder.load()
    assert.deepEqual(fake.calls.contexts, [{ contextSize: 1024 }, { contextSize: 1024 }])
  }

  const fake = fakeModule()
  const { embedder } = makeEmbedder({ cfg: localCfg({ contextSize: 4096 }), fake })
  await embedder.load()
  assert.deepEqual(fake.calls.contexts, [{ contextSize: 4096 }, { contextSize: 4096 }], '合法值不能被默认值顶掉')
})

test('默认值:localGpu 缺省按 auto 传,显式 false 才传 false', async () => {
  const autoFake = fakeModule()
  const auto = makeEmbedder({ cfg: localCfg({ localGpu: undefined }), fake: autoFake }).embedder
  await auto.load()
  // 缺省 = 优先 GPU,不可用时由 llama.cpp 自己回落 CPU;传 false 会把 GPU 用户按在 CPU 上。
  assert.deepEqual(autoFake.calls.getLlama, [{ gpu: 'auto' }], '缺省必须传 auto')

  const trueFake = fakeModule()
  const wantTrue = makeEmbedder({ cfg: localCfg({ localGpu: true }), fake: trueFake }).embedder
  await wantTrue.load()
  assert.deepEqual(trueFake.calls.getLlama, [{ gpu: 'auto' }])

  const falseFake = fakeModule()
  const off = makeEmbedder({ cfg: localCfg({ localGpu: false }), fake: falseFake }).embedder
  await off.load()
  assert.deepEqual(falseFake.calls.getLlama, [{ gpu: false }], '显式关 GPU 必须真的传 false,而不是被当成缺省')
})

test('两条队列:未完成的写入不阻塞查询(查询走 query 上下文,写入走 write 上下文)', async () => {
  const hold = deferred()
  const fake = fakeModule({
    gate: (text) => (text === '写入内容' ? hold.promise : undefined),
    vectorOf: (text) => (text === '写入内容' ? [0, 1, 0, 0] : [1, 0, 0, 0]),
  })
  const { embedder } = makeEmbedder({ fake })
  await embedder.load()

  const writing = embedder.embedChunks('写入内容')
  assert.ok(await waitFor(() => fake.calls.embeddings.some((call) => call.text === '写入内容')), '写入已开始并卡住')

  // 写入卡住时查询必须在独立队列上完成:共用一条队列时,一次整库回填能把注入查询饿死。
  // 给足 1s:查询本身是微秒级,慢机器/CI 抖动不该被误判成"队列被阻塞"。
  let queried
  try {
    queried = await withTimeout(embedder.embedQuery('查询内容'), 1000)
  } finally {
    // 无论断言是否通过都放行,避免坏实现把测试挂死(挂死比红更难查)。
    hold.resolve()
  }
  assert.notEqual(queried, BLOCKED, '写入未完成时查询被阻塞 → 两条队列退化成一条')
  assert.deepEqual(queried, [1, 0, 0, 0])
  const chunks = await writing
  assert.deepEqual(chunks, [{ text: '写入内容', embedding: [0, 1, 0, 0] }])

  // 队列分离还不够:两条队列必须各用一条 llama.cpp 上下文(上下文本身不是并发安全的)。
  const queryCall = fake.calls.embeddings.find((call) => call.text === '查询内容')
  const writeCall = fake.calls.embeddings.find((call) => call.text === '写入内容')
  assert.equal(queryCall.contextIndex, 1, '查询用第一条上下文')
  assert.equal(writeCall.contextIndex, 2, '写入用第二条上下文')
})

test('后端:设备名非空 → gpu;空数组 → cpu(describe 同步同一份快照)', async () => {
  const gpuFake = fakeModule({ devices: ['NVIDIA GeForce RTX 4090'] })
  const gpu = makeEmbedder({ fake: gpuFake }).embedder
  await gpu.load()
  // 面板靠这个字段告诉用户"现在跑在 GPU 还是 CPU",判反了用户会白查一圈驱动。
  assert.deepEqual(gpu.backend(), { kind: 'gpu', devices: ['NVIDIA GeForce RTX 4090'] })
  assert.deepEqual(gpu.describe().backend, gpu.backend(), 'describe 与 backend() 必须是同一份信息')

  const cpuFake = fakeModule({ devices: [] })
  const cpu = makeEmbedder({ fake: cpuFake }).embedder
  await cpu.load()
  assert.deepEqual(cpu.backend(), { kind: 'cpu', devices: [] }, '没有设备名就是 CPU 后端')
  assert.equal(cpu.describe().backend.kind, 'cpu')
})

test('维度:首次成功 embedding 后 dimension() 与 describe() 都是向量长度', async () => {
  // 用 float32 能精确表示的数:实现走的是 Float32Array → Array.from,小数会带浮点误差。
  const fake = fakeModule({ vectorOf: () => [1, 2, 0.5, 0.25, -1] })
  const { embedder } = makeEmbedder({ fake })
  assert.equal(embedder.dimension(), null, '还没算过就没有维度(面板不能瞎报)')
  await embedder.load()
  assert.equal(embedder.dimension(), 5, '首次成功响应确定维度')
  assert.equal(embedder.describe().dimension, 5)
  assert.deepEqual(await embedder.embedQuery('查询'), [1, 2, 0.5, 0.25, -1])
  assert.equal(embedder.dimension(), 5, '后续查询不会把已观测维度改掉')
})

test('空内容:embedChunks(\'\') 返回 undefined 且不触发推理', async () => {
  const fake = fakeModule()
  const { embedder } = makeEmbedder({ fake })
  await embedder.load()
  const before = fake.calls.embeddings.length

  // chunkText('') = []:空内容 = 没有可写向量,必须和"嵌入失败"一样返回 undefined。
  assert.equal(await embedder.embedChunks(''), undefined)
  assert.equal(fake.calls.embeddings.length, before, '空串不该排队,更不该调模型')
})

test('load 在飞时 dispose:晚到的资源自己释放,绝不进入 ready', async () => {
  // 场景 A:模块导入还没回来就 dispose。旧实现对在飞的 load 不设防,导入一回来就继续造模型,
  // 最后把 status 置成 ready——一个已经被丢弃的实例带着 605 MB 模型活着。
  const importGate = deferred()
  const importFake = fakeModule({ importGate: importGate.promise })
  const first = makeEmbedder({ fake: importFake }).embedder
  const importing = first.load()
  assert.ok(await waitFor(() => importFake.calls.imports === 1), '加载已走到模块导入')
  await first.dispose()
  importGate.resolve()
  await importing

  assert.notEqual(first.describe().status, 'ready', '已释放的实例绝不能被晚到的加载重新点亮')
  assert.equal(importFake.calls.getLlama.length, 0, '放弃的加载不得再去拿 llama 实例')
  assert.deepEqual(importFake.calls.created, [], '导入晚到时还没造资源,自然无可释放')

  // 场景 B:上下文创建途中 dispose。这时模型与运行时已经造出来了,但还没写回共享变量——
  // 修复前这些资源既不在 dispose 的清单里,也没有任何路径会再释放它们(真正的泄漏点)。
  // 只卡 import 证明不了这一点:那时一个资源都还没造,断言会变成恒真。
  const contextGate = deferred()
  const lateFake = fakeModule({ contextGate: contextGate.promise })
  const second = makeEmbedder({ fake: lateFake }).embedder
  const loading = second.load()
  assert.ok(await waitFor(() => lateFake.calls.contexts.length === 1), '加载已走到创建查询上下文')
  await second.dispose()
  contextGate.resolve()
  await loading

  assert.notEqual(second.describe().status, 'ready', '释放之后绝不能置 ready')
  assert.equal(lateFake.calls.embeddings.length, 0, '放弃的加载不得继续预热')
  assert.deepEqual(
    [...lateFake.calls.disposed].sort(),
    [...lateFake.calls.created].sort(),
    '晚到的运行时/模型/上下文必须由加载路径自己全部释放',
  )
})

test('dispose 后 available() 恒 false 且不再触发加载', async () => {
  const fake = fakeModule()
  const { embedder } = makeEmbedder({ fake })
  await embedder.load()
  assert.equal(embedder.describe().status, 'ready')
  assert.equal(fake.calls.imports, 1)

  await embedder.dispose()
  const importsBefore = fake.calls.imports
  // 旧实现把 status 设回 idle,available() 见到 idle 就 void load()——拿着旧实例的调用
  // (注入、面板、重嵌入调度都可能)会再加载一份,而这一份同样没人释放。
  assert.equal(await embedder.available(), false, '已释放的实例绝不能被当成可用')
  assert.equal(fake.calls.imports, importsBefore, 'available() 不得把已释放的实例重新拉起来')
  // 再等一拍:万一 available() 偷偷 kick 了一次加载,导入计数会在随后增加。
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(fake.calls.imports, importsBefore, '等一拍后仍不得出现新的导入')
  // 状态必须是终态 disposed,而不是 idle/loading——后者都会让 available() 再踢一脚。
  assert.equal(embedder.describe().status, 'disposed')
})

test('ready 后 dispose:两条上下文与模型各释放一次,所有入口降级且不再碰后端', async () => {
  const fake = fakeModule()
  const { embedder } = makeEmbedder({ fake })
  await embedder.load()
  assert.equal(embedder.describe().status, 'ready')
  assert.deepEqual(
    [...fake.calls.created].sort(),
    ['context:1', 'context:2', 'llama', 'model'],
    '加载确实造出了运行时、模型与两条上下文',
  )

  await embedder.dispose()

  assert.notEqual(embedder.describe().status, 'ready', '释放后 describe 不能再报 ready')
  assert.equal(embedder.describe().status, 'disposed', '终态必须是 disposed,不能回 idle')
  // 每条资源只能释放一次:重复 dispose 同一个句柄是 use-after-free 级别的错误。
  for (const name of ['context:1', 'context:2', 'model']) {
    assert.equal(fake.calls.disposed.filter((item) => item === name).length, 1, `${name} 必须且只能释放一次`)
  }

  // 释放后的每个入口都只降级、不再碰后端:再加载一份 605 MB 是这里最贵的错误。
  const importsBefore = fake.calls.imports
  const embeddingsBefore = fake.calls.embeddings.length
  assert.equal(await embedder.available(), false, 'available() 恒 false')
  assert.equal(await embedder.warm(), false, 'warm() 不得重新加载')
  const probed = await embedder.probe()
  assert.equal(probed.ok, false, 'probe() 不得重新加载')
  assert.match(probed.error, /已释放/)
  assert.equal(await embedder.retry(), false, 'retry() 对已释放的实例是空操作')
  assert.equal(await embedder.load(), undefined, 'load() 对已释放的实例是空操作')
  assert.equal(fake.calls.imports, importsBefore, '释放后任何入口都不得再 import 原生模块')
  assert.equal(fake.calls.embeddings.length, embeddingsBefore, '释放后不得再做推理')
  assert.equal(await embedder.embedQuery('查询'), null, '查询静默降级')
  assert.equal(await embedder.embedChunks('写入'), undefined, '写入静默降级')
})

// ---------------------------------------------------------------------------
// failed 不是终态:显式 retry / available 自愈 / 测试连接
// ---------------------------------------------------------------------------

test('retry():把 failed 重置成 idle 再加载,成功后回到 ready(旧实现根本没有这个入口)', async () => {
  // 内核在进程运行期间才装好:前一次导入失败,第二次成功。
  const fake = fakeModule({ importError: new Error('Cannot find package node-llama-cpp'), importFailures: 1 })
  const { embedder } = makeEmbedder({ fake })
  await embedder.load()
  assert.equal(embedder.describe().status, 'failed')
  assert.match(embedder.describe().failure, /缺依赖/)
  assert.equal(fake.calls.imports, 1)

  // 旧实现里 failed 是终态:没有 retry,只能重启 DSH。
  assert.equal(await embedder.retry(), true, '内核装好后 retry() 应把实例拉回 ready')
  assert.equal(embedder.describe().status, 'ready')
  assert.equal(embedder.describe().failure, '', '重试成功后旧的失败原因要清掉')
  assert.equal(fake.calls.imports, 2, 'retry 必须真的重新导入,而不是只把状态改成 ready')
  assert.equal(fake.calls.contexts.length, 2, '重试要重建查询/写入两条上下文')
  assert.equal(await embedder.available(), true)
})

test('available():failed 后模型文件出现 → 节流自愈一次并恢复 ready(旧实现永远停在 failed)', async () => {
  const fake = fakeModule({ importError: new Error('Cannot find package node-llama-cpp'), importFailures: 1 })
  await withModelFile(async (modelFile) => {
    const { embedder } = makeEmbedder({ cfg: localCfg({ localModelPath: modelFile }), fake })
    // 第一次加载:模型文件已在,但内核还没装好 → failed。
    await embedder.load()
    assert.equal(embedder.describe().status, 'failed')
    assert.equal(fake.calls.imports, 1)

    // 模型/内核就绪(user 重下/装好)之后,下一次 available() 应自动踢一次重试。
    assert.equal(await embedder.available(), false, '自愈在后台跑,这一拍还不是 ready')
    assert.equal(await waitFor(() => fake.calls.imports === 2), true, '模型文件就绪后应自动重新导入')
    assert.equal(await waitFor(() => embedder.describe().status === 'ready'), true, '自愈成功后应回到 ready')
    assert.equal(await embedder.available(), true)
    assert.equal(fake.calls.imports, 2, '自愈只踢一次,不会每次 available() 都重开模型')
  })
})

test('available():自动重试有节流,失败后不会每拍都重开原生加载', async () => {
  // 永远失败:模拟"内核还是没装好"。
  const fake = fakeModule({ importError: new Error('仍然没有内核') })
  await withModelFile(async (modelFile) => {
    const { embedder } = makeEmbedder({ cfg: localCfg({ localModelPath: modelFile }), fake })
    await embedder.load()
    assert.equal(fake.calls.imports, 1)

    // 第一次 available() 触发自愈:导入计数到 2,然后再次失败。
    assert.equal(await embedder.available(), false)
    assert.equal(await waitFor(() => fake.calls.imports === 2), true, '第一次应触发一次自动重试')
    assert.equal(await waitFor(() => embedder.describe().status === 'failed'), true)

    // 节流窗内反复调用 available() 不得再导入:否则每次召回都会起一次原生加载。
    for (let i = 0; i < 5; i += 1) assert.equal(await embedder.available(), false)
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.equal(fake.calls.imports, 2, '节流窗内不得无限重试')
  })
})

test('probe():内置路 failed 时「测试连接」会重试一次,而不是只把旧失败原因念一遍', async () => {
  const fake = fakeModule({ importError: new Error('transient kernel missing'), importFailures: 1 })
  const { embedder } = makeEmbedder({ fake })
  await embedder.load()
  assert.equal(embedder.describe().status, 'failed')

  // 面板的「测试连接」只调 probe();内核已就绪时它必须重新加载,而不是返回上次的 failed。
  const result = await embedder.probe()
  assert.equal(result.ok, true, `failed 后 probe 应重试,实际:${result.error ?? ''}`)
  assert.equal(result.dimensions, 4)
  assert.equal(fake.calls.imports, 2)
  assert.equal(embedder.describe().status, 'ready')
})

// ---------------------------------------------------------------------------
// P2-B 查询 deadline:内置路此前只有事后判定的 inlineBudgetMs,排队+推理可以无限拖
// ---------------------------------------------------------------------------

test('查询 deadline:排队+推理超过 timeoutMs 返回 null,实例仍 ready(慢机器不判死)', async () => {
  const hold = deferred()
  const fake = fakeModule({
    gate: (text) => (text === '慢查询' || text === '排队查询' ? hold.promise : undefined),
  })
  const { embedder } = makeEmbedder({ cfg: localCfg({ timeoutMs: 30 }), fake })
  await embedder.load()

  // 一次推理被卡住:旧实现会一直等下去(注入被吊死),新实现必须在 deadline 附近返回 null。
  const startedAt = Date.now()
  const first = await withTimeout(embedder.embedQuery('慢查询'), 500)
  const elapsed = Date.now() - startedAt
  assert.notEqual(first, BLOCKED, '查询必须自己返回,不能把注入拖住')
  assert.equal(first, null, '超时那一轮按"检索不可用"降级')
  assert.ok(elapsed >= 20 && elapsed < 400, `应在 deadline 附近返回(实际 ${elapsed}ms)`)
  assert.equal(embedder.describe().status, 'ready', '一次超时不得把实例判死')
  assert.match(embedder.lastFailure(), /超时/, '失败原因要能说明是超时(注入提示靠它)')
  assert.match(embedder.lastFailure(), /timeoutMs=30/, '原因里带上实际 deadline,便于排障')

  // 排队时间同样计入 deadline:前一次推理还占着查询队列,第二次也不许无限等。
  const second = await withTimeout(embedder.embedQuery('排队查询'), 500)
  assert.notEqual(second, BLOCKED, '排队中的查询也要能被 deadline 收回')
  assert.equal(second, null)

  // 放行底层推理后,实例照常工作:deadline 只决定"这一轮还等不等",不改变 ready 状态。
  hold.resolve()
  assert.deepEqual(await withTimeout(embedder.embedQuery('恢复查询'), 500), defaultVectorOf('恢复查询'))
  assert.equal(embedder.describe().status, 'ready')
})

test('查询 deadline:timeoutMs 非正数视为不设 deadline(0 不能把内置路立即判死)', async () => {
  const hold = deferred()
  const fake = fakeModule({ gate: (text) => (text === '慢查询' ? hold.promise : undefined) })
  const { embedder } = makeEmbedder({ cfg: localCfg({ timeoutMs: 0 }), fake })
  await embedder.load()

  const pending = embedder.embedQuery('慢查询')
  assert.equal(await withTimeout(pending, 120), BLOCKED, 'timeoutMs=0 = 不设 deadline,查询仍在等推理')
  hold.resolve()
  assert.deepEqual(await withTimeout(pending, 500), defaultVectorOf('慢查询'), '放行后拿到真实向量')
})

test('查询 deadline:顶层 inlineBudgetMs 接上后,内置路下限为 2×inlineBudgetMs 而不是裸 timeoutMs', async () => {
  const hold = deferred()
  const fake = fakeModule({ gate: (text) => (text === '慢查询' ? hold.promise : undefined) })
  // timeoutMs=25 原本 25ms 就会超时;显式传入顶层 inlineBudgetMs=60 后 deadline 应为 max(25, 2×60)=120ms。
  const { embedder } = makeEmbedder({ cfg: localCfg({ timeoutMs: 25 }), inlineBudgetMs: 60, fake })
  await embedder.load()
  const startedAt = Date.now()
  const first = await withTimeout(embedder.embedQuery('慢查询'), 500)
  const elapsed = Date.now() - startedAt
  assert.equal(first, null, '仍会在 deadline 处超时降级')
  assert.ok(elapsed >= 90, `不得按裸 timeoutMs=25 提前结束(实际 ${elapsed}ms)`)
  assert.match(embedder.lastFailure(), /timeoutMs=120ms/, '实际 deadline 应为 max(25, 2×60)=120ms')
  hold.resolve()
})

test('装配接线:生产创建内置 embedder 时显式传入顶层 inlineBudgetMs', async () => {
  const source = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8')
  const start = source.indexOf('createLocalEmbedder({')
  assert.notEqual(start, -1)
  const call = source.slice(start, source.indexOf('})', start))
  assert.match(call, /inlineBudgetMs:\s*cfg\.inlineBudgetMs/, '顶层 inlineBudgetMs 必须传进内置 embedder,否则查询时限退回裸 timeoutMs')
})

// ---------------------------------------------------------------------------
// semanticSearch.enabled=false:不加载、不查询、不写入、不预热(模块级防御)
// ---------------------------------------------------------------------------

test('enabled=false:不 import 原生模块、不加载、不查询、不写向量;显式探针仍可测', async () => {
  const fake = fakeModule()
  const { embedder } = makeEmbedder({ cfg: localCfg({ enabled: false }), fake })
  assert.equal(embedder.enabled, false, '后端要如实暴露自己已关闭,路由才不会把它当可用路')
  assert.equal(await embedder.available(), false)
  await embedder.load()
  assert.equal(await embedder.retry(), false)
  assert.equal(await embedder.warm(), false)
  assert.equal(await embedder.embedQuery('关掉后不该推理的查询'), null)
  assert.equal(await embedder.embedChunks('关掉后不该写入的正文'), undefined)
  assert.equal(fake.calls.imports, 0, '关闭后连原生模块 import 都不发生')
  assert.deepEqual(fake.calls.embeddings, [], '零推理')
  assert.notEqual(embedder.describe().status, 'ready')

  // 显式探针(用户点「测试连接」)是唯一例外:加载后跑固定预热 + 一条固定探针文本。
  const probed = await embedder.probe()
  assert.equal(probed.ok, true)
  assert.equal(fake.calls.imports, 1)
  assert.equal(embedder.describe().status, 'ready')
  assert.deepEqual(fake.calls.embeddings.map((e) => e.text).slice(-1), ['memory embedding connectivity test'])
  const seen = fake.calls.embeddings.length
  // 即使实例已被探针加载成 ready,自动入口仍必须保持关闭。
  assert.equal(await embedder.available(), false)
  assert.equal(await embedder.warm(), false)
  assert.equal(await embedder.embedQuery('探针后仍关闭'), null)
  assert.equal(await embedder.embedChunks('探针后仍关闭'), undefined)
  assert.equal(fake.calls.embeddings.length, seen, '探针之后自动入口不得再触发任何推理')
})
