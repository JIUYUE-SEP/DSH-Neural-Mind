/**
 * 宿主小修回归:
 *  1. 只放环境变量的 embedding Key:后台可用,记忆页面板也必须报"已配置"。
 *     credentials 服务存在时旧实现只看 describe(),与 embed.js 先 credentials.resolve
 *     再回落 process.env 的读取顺序不一致 → 面板显示未配置、清除按钮也不可用。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCredentialsHandlers } from '../lib/api/credentials.js'
import { createEmbedder } from '../lib/embed.js'

const KEY = 'NEURAL_MIND_HOST_SMALL_FIX_KEY'

/** 临时设置/清除测试用环境变量,结束后恢复原状。 */
async function withEnv(value, fn) {
  const had = Object.prototype.hasOwnProperty.call(process.env, KEY)
  const previous = process.env[KEY]
  if (value === undefined) delete process.env[KEY]
  else process.env[KEY] = value
  try {
    return await fn()
  } finally {
    if (had) process.env[KEY] = previous
    else delete process.env[KEY]
  }
}

const handlersFor = (credentials) => createCredentialsHandlers({
  ctx: { get: (name) => (name === 'credentials' ? credentials : undefined) },
  cfg: { semanticSearch: { apiKeyEnv: KEY, apiKeyOptional: false } },
  audit: { write: async () => {} },
  embedder: undefined,
})

test('embedKeyStatus:credentials 服务存在但未配置时回落环境变量,来源/可写性与读取顺序一致', async () => {
  const credentials = {
    async describe() {
      return { configured: false, writable: true }
    },
    async resolve() {
      return undefined
    },
    async set() {
      throw new Error('状态检测不应写 credentials')
    },
  }
  const handlers = handlersFor(credentials)
  await withEnv('sk-env-only-value', async () => {
    const status = await handlers.embedKeyStatus()
    assert.equal(status.ok, true)
    assert.equal(status.name, KEY)
    assert.equal(status.configured, true, '只放环境变量的 Key 不能报未配置')
    assert.equal(status.source, 'environment', '来源如实标成 environment')
    assert.equal(status.writable, false, '环境变量的值不能从 credentials 面板清除')
    assert.equal(status.credentials, true, 'credentials 服务仍在,沿用既有结构')
    assert.equal(status.optional, false)
    assert.equal(JSON.stringify(status).includes('sk-env-only-value'), false, '状态永不回显密钥值')

    // 与 embedder 实际读取一致:同一个环境变量足以让向量路可用(旧状态却报未配置)。
    const embedder = createEmbedder({
      cfg: { enabled: true, baseUrl: 'http://127.0.0.1:1/v1', modelId: 'test-embed', apiKeyEnv: KEY, apiKeyOptional: false, timeoutMs: 100 },
      chunkCfg: { chunkPlainMaxChars: 8192, chunkSize: 1000, chunkOverlap: 100 },
      ctx: { get: (name) => (name === 'credentials' ? credentials : undefined) },
      logger: { info() {} },
      audit: undefined,
    })
    assert.equal(await embedder.available(), true, 'embedder 实际能从环境变量解析到 Key')
  })
})

test('embedKeyStatus:credentials 已配置时优先于环境变量;两处都没有才是未配置', async () => {
  let stored = true
  const credentials = {
    async describe() {
      return stored
        ? { configured: true, source: 'stored', writable: true }
        : { configured: false, writable: true }
    },
  }
  const handlers = handlersFor(credentials)
  await withEnv('sk-env-only-value', async () => {
    const status = await handlers.embedKeyStatus()
    assert.equal(status.configured, true)
    assert.equal(status.source, 'stored', 'credentials 命中优先,并存时不改报 environment')
    assert.equal(status.writable, true)
  })
  stored = false
  await withEnv(undefined, async () => {
    const status = await handlers.embedKeyStatus()
    assert.equal(status.ok, true)
    assert.equal(status.configured, false, 'credentials 未配置且没有环境变量才是未配置')
    assert.equal(status.source, undefined)
    assert.equal(status.writable, true, '没有环境变量回落时沿用 credentials.describe 的可写状态')
  })
})
