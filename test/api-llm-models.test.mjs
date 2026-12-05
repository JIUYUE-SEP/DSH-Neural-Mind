/**
 * 记忆页「模型」组的下拉数据源(`lib/api/llm.js` 的 `llmModels` 动作)。
 *
 * 这条动作的失败会直接表现为"下拉是空的",而空下拉看起来和"DSH 没配任何模型"一模一样
 * ——所以边界必须锁:单个 provider 拉清单失败只废那一条、llm 服务缺席要如实回 ok:false,
 * 不能让整张表崩掉或静默变空。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLlmHandlers } from '../lib/api/llm.js'

const quietLogger = { info: () => {} }

/** 假 ctx:只有 `get('llm')` 有意义;与宿主一样,服务缺席返回 undefined。 */
const ctxWith = (llm) => ({ get: (name) => (name === 'llm' ? llm : undefined) })

/** 假 llm:按 provider 决定 listModels 行为,并记账被问过哪些 provider。 */
function fakeLlm({ providers, models = {}, fail = {} } = {}) {
  const asked = []
  return {
    asked,
    listProviders: () => providers,
    listModels: (provider) => {
      asked.push(provider)
      const outcome = fail[provider]
      if (outcome instanceof Error) return Promise.reject(outcome)
      return Promise.resolve(models[provider] ?? [])
    },
  }
}

test('llmModels:列出 DSH 已注册的 provider 与各自模型(id 与显示名都带上)', async () => {
  const llm = fakeLlm({
    providers: [
      { id: 'opencode', name: 'OpenCode Go' },
      { id: 'qwen4', name: 'Qwen4 本地' },
    ],
    models: {
      opencode: [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' }],
      qwen4: [{ id: 'qwen4' }],
    },
  })
  const { llmModelsAction } = createLlmHandlers({ ctx: ctxWith(llm), logger: quietLogger })
  const result = await llmModelsAction()

  assert.equal(result.ok, true)
  assert.deepEqual(llm.asked, ['opencode', 'qwen4'], '逐个 provider 拉清单')
  assert.deepEqual(result.providers, [
    {
      id: 'opencode',
      name: 'OpenCode Go',
      models: [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' }],
      error: '',
    },
    // 没给 name 时用 id 兜底:下拉里不能出现空白行。
    { id: 'qwen4', name: 'Qwen4 本地', models: [{ id: 'qwen4', name: 'qwen4' }], error: '' },
  ])
})

test('llmModels:单个 provider 拉清单失败只废那一条,其余照常返回', async () => {
  const llm = fakeLlm({
    providers: [{ id: 'broken', name: 'Broken' }, { id: 'fine', name: 'Fine' }],
    models: { fine: [{ id: 'ok-model', name: 'OK' }] },
    fail: { broken: new Error('endpoint down') },
  })
  const { llmModelsAction } = createLlmHandlers({ ctx: ctxWith(llm), logger: quietLogger })
  const result = await llmModelsAction()

  assert.equal(result.ok, true, '整张表不能因为一个 provider 坏掉而失败')
  assert.equal(result.providers.length, 2)
  assert.equal(result.providers[0].id, 'broken')
  assert.equal(result.providers[0].models.length, 0)
  assert.ok(result.providers[0].error.includes('endpoint down'), '原因要带到面板上')
  assert.deepEqual(result.providers[1].models, [{ id: 'ok-model', name: 'OK' }])
})

test('llmModels:模型行缺 id / id 为空 → 丢弃(下拉里不能出现选中就写空值的选项)', async () => {
  const llm = fakeLlm({
    providers: [{ id: 'p', name: 'P' }],
    models: { p: [{ name: '没有 id' }, { id: '  ' }, { id: 'good', name: 'Good' }] },
  })
  const { llmModelsAction } = createLlmHandlers({ ctx: ctxWith(llm), logger: quietLogger })
  const result = await llmModelsAction()
  assert.deepEqual(result.providers[0].models, [{ id: 'good', name: 'Good' }])
})

test('llmModels:多个 provider 并行拉取(一个慢的不拖住另一个)', async () => {
  // 破坏点:把 Promise.all 改回 for...await → 第二个 provider 在第一个返回前不会被问到,
  // 下面的等待会超时、started 只有 ['slow'],红。
  const started = []
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const llm = {
    listProviders: () => [{ id: 'slow', name: 'Slow' }, { id: 'fast', name: 'Fast' }],
    listModels: (provider) => {
      started.push(provider)
      if (provider === 'slow') return gate.then(() => [])
      return Promise.resolve([{ id: 'm', name: 'M' }])
    },
  }
  const { llmModelsAction } = createLlmHandlers({ ctx: ctxWith(llm), logger: quietLogger })
  const pending = llmModelsAction()
  const deadline = Date.now() + 1000
  while (started.length < 2 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(started, ['slow', 'fast'], '第二个 provider 必须在第一个返回前就开始')
  release([])
  const result = await pending
  assert.equal(result.ok, true)
  assert.deepEqual(result.providers.map((row) => row.id), ['slow', 'fast'], '返回顺序按注册顺序')
})

test('llmModels:llm 服务缺席 / listProviders 抛错 → ok:false 且带原因(不假装"没有模型")', async () => {
  const missing = createLlmHandlers({ ctx: ctxWith(undefined), logger: quietLogger })
  const missingResult = await missing.llmModelsAction()
  assert.equal(missingResult.ok, false)
  assert.ok(missingResult.error.length > 0)
  assert.deepEqual(missingResult.providers, [])

  const broken = createLlmHandlers({
    ctx: ctxWith({ listProviders: () => { throw new Error('registry poisoned') } }),
    logger: quietLogger,
  })
  const brokenResult = await broken.llmModelsAction()
  assert.equal(brokenResult.ok, false)
  assert.ok(brokenResult.error.includes('registry poisoned'))
})
