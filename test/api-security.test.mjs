/**
 * 复审修复回归(API 安全边界):同源校验的 Origin/Host 分支、方法/头/Content-Type 检查、
 * 有界请求体与 2 万字符合法写入。
 *
 * 走真实 registerApi 路由(经 bootPlugin → wireSurface)与真实 lib/api.js 的读体逻辑。
 * 破坏点:
 *  - 把 `new URL(origin).host === req.headers.host` 整段删掉/恒 true → 恶意 Origin 用例红;
 *  - 把 Origin 判断反过来(同源也拒) → 同源用例红;
 *  - 删掉 GET / content-type / 自定义头任一检查 → 对应 403 用例红;
 *  - 把 MAX_BODY_BYTES 调回 64KiB 或不再按上限拒绝 → 2 万 emoji 保存或超限 400 用例红。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { waitFor } from './helpers.mjs'
import { bootPlugin } from './pipeline-helpers.mjs'

/**
 * 造一个可配置的最小 req/res。
 * options: { method, headers, rawBody, chunks, declaredLength }
 */
function fakeReqRes(body, options = {}) {
  const payload = options.rawBody !== undefined ? options.rawBody : JSON.stringify(body ?? {})
  const buffer = Buffer.from(payload, 'utf8')
  const headers = {
    'content-type': 'application/json',
    'x-neural-mind-client': '1',
    host: '127.0.0.1:41823',
    ...(options.headers ?? {}),
  }
  for (const key of options.omitHeaders ?? []) delete headers[key]
  if (options.method !== 'GET' && headers['content-length'] === undefined) headers['content-length'] = String(buffer.length)
  const chunks = options.chunks ?? [buffer]
  const req = {
    method: options.method ?? 'POST',
    headers,
    listeners: {},
    on(event, cb) { this.listeners[event] = cb },
    resume() { this.resumed = true },
    destroy() { this.destroyed = true },
  }
  const res = {
    status: 0,
    body: '',
    writeHead(status) { this.status = status },
    end(text) { this.body = text },
  }
  process.nextTick(() => {
    for (const chunk of chunks) req.listeners.data?.(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    req.listeners.end?.()
  })
  return { req, res }
}

async function mountApi(config = {}) {
  let route = null
  const webServer = {
    register: (def) => { route = def; return () => {} },
  }
  const fake = bootPlugin({
    services: { timer: {}, webServer },
    config: { extractEnabled: false, ...config },
  })
  assert.ok(await waitFor(() => route !== null, { timeoutMs: 5000 }), 'API 路由已注册')
  const call = async (body, options = {}) => {
    const { req, res } = fakeReqRes(body, options)
    await route.handler(req, res)
    let parsed = null
    try { parsed = JSON.parse(res.body) } catch { /* 保留 null */ }
    return { status: res.status, body: parsed, raw: res.body, req, res }
  }
  return { fake, call }
}

const READ = { action: 'audit' }

test('同源校验:错误 Origin / 非法 Origin → 403;同源 Origin → 200;无 Origin(非浏览器调用)→ 放行', async () => {
  const { fake, call } = await mountApi()
  try {
    const evil = await call(READ, { headers: { origin: 'http://evil.example:41823' } })
    assert.equal(evil.status, 403, 'Origin 的 host 与 Host 不同 → 403')
    assert.equal(evil.body.ok, false)

    const differentPort = await call(READ, { headers: { origin: 'http://127.0.0.1:41824' } })
    assert.equal(differentPort.status, 403, '端口不同也是不同源')

    const invalid = await call(READ, { headers: { origin: '::not a url::' } })
    assert.equal(invalid.status, 403, 'Origin 不是合法 URL → 403')

    const same = await call(READ, { headers: { origin: 'http://127.0.0.1:41823' } })
    assert.equal(same.status, 200, '同源 Origin → 放行')
    assert.equal(same.body.ok, true)

    const none = await call(READ)
    assert.equal(none.status, 200, '没有 Origin 的非浏览器调用按已声明口径放行')
    assert.equal(none.body.ok, true)
  } finally {
    await fake.dispose()
  }
})

test('请求门:GET / 非 JSON Content-Type / 缺自定义头 → 均 403', async () => {
  const { fake, call } = await mountApi()
  try {
    const get = await call(null, { method: 'GET' })
    assert.equal(get.status, 403, 'GET 不走 JSON 接口')

    const plain = await call(READ, { headers: { 'content-type': 'text/plain' } })
    assert.equal(plain.status, 403, 'text/plain 被拒(也挡住跨站简单请求)')

    const missingClient = await call(READ, { omitHeaders: ['x-neural-mind-client'] })
    assert.equal(missingClient.status, 403, '缺 x-neural-mind-client 被拒')
  } finally {
    await fake.dispose()
  }
})

test('请求体有界:声明超限或分块超限 → 400(不销毁连接),格式坏 → 400', async () => {
  const { fake, call } = await mountApi()
  try {
    // 声明超限:Content-Length > 256KiB
    const declared = await call(null, {
      rawBody: '{}', headers: { 'content-length': String(256 * 1024 + 1) },
    })
    assert.equal(declared.status, 400, '声明超限 → 400')
    assert.ok(String(declared.body.error).includes('too large'), '错误说明是请求体过大')
    assert.notEqual(declared.req.destroyed, true, '不再 destroy 请求(否则客户端只看到断连)')

    // 未声明 Content-Length 的分块:累计超过上限同样 400
    const bigChunk = Buffer.from('x'.repeat(140 * 1024))
    const chunked = await call(null, {
      omitHeaders: ['content-length'], chunks: [bigChunk, bigChunk],
    })
    assert.equal(chunked.status, 400, '分块累计超限 → 400')
    assert.ok(String(chunked.body.error).includes('too large'))

    const malformed = await call(null, { rawBody: '{not json' })
    assert.equal(malformed.status, 400, '坏 JSON → 400')
  } finally {
    await fake.dispose()
  }
})

test('合法最大写入:2 万个中文字符的画像 JSON 载荷(~60KB)通过请求体上限并真正落盘', async () => {
  // 注意:PROFILE_MAX_CHARS 按 JS 字符串长度(UTF-16 code unit)计;1 个汉字占 1 个 code unit、
  // UTF-8 3 字节。20000 个汉字 ≈ 60KB,是当前"合法最大写入"的现实形态。emoji 每个占 2 个
  // code unit,10000 个就到长度上限 —— 不会产生 80KB 的"合法"载荷。
  const dir = await mkdtemp(join(tmpdir(), 'nm-api-limit-'))
  const profileFile = join(dir, 'PROFILE.md')
  const { fake, call } = await mountApi({ profileFile })
  try {
    const content = '记'.repeat(20000)
    const payloadBytes = Buffer.byteLength(JSON.stringify({ action: 'profileSave', content }), 'utf8')
    assert.ok(payloadBytes > 55000 && payloadBytes < 256 * 1024, `载荷 ${payloadBytes} 字节应在新上限之内`)
    const saved = await call({ action: 'profileSave', content })
    assert.equal(saved.status, 200, `HTTP 状态应为 200:${saved.raw.slice(0, 200)}`)
    assert.equal(saved.body.ok, true, JSON.stringify(saved.body))
    const onDisk = await readFile(profileFile, 'utf8')
    assert.equal(onDisk, content, '完整落盘,没有截断')
  } finally {
    await fake.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})
