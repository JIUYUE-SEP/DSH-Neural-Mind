/**
 * 复审修复回归(API 安全边界):同源校验的 Origin/Host 分支、方法/头/Content-Type 检查、
 * 普通请求有界与三层常驻设定保存无字数/请求体上限。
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

test('回归:2 万个中文字符的画像 JSON 载荷(~60KB)不带动作头仍走普通请求体上限并真正落盘', async () => {
  // 取消字数上限后这不再是“合法最大值”,保留它作为普通请求体路径的回归基准。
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

test('三层常驻设定页面保存不设请求体上限:超过 256KiB 的画像/身份卡/SOUL 全文落盘并可读回', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nm-api-unbounded-save-'))
  const profileFile = join(dir, 'PROFILE.md')
  const identityFile = join(dir, 'IDENTITY.md')
  const soulFile = join(dir, 'SOUL.md')
  const { fake, call } = await mountApi({ profileFile, identityFile, soulFile })
  const content = '长'.repeat(300_000) + '\n超过旧请求体上限的尾部'
  const save = (action) => call(
    { action, content },
    { headers: { 'x-neural-mind-action': action, 'content-type': 'application/json' } },
  )
  try {
    assert.ok(Buffer.byteLength(JSON.stringify({ action: 'profileSave', content }), 'utf8') > 256 * 1024)
    const mismatch = await call({ action: 'audit' }, { headers: { 'x-neural-mind-action': 'profileSave' } })
    assert.equal(mismatch.status, 400, '声明保存动作却发别的 action 必须拒绝')
    assert.match(mismatch.body.error, /action header mismatch/)
    const badOrigin = await call({ action: 'profileSave', content }, {
      headers: { 'x-neural-mind-action': 'profileSave', origin: 'http://evil.example:41823' },
    })
    assert.equal(badOrigin.status, 403, '非法 Origin 的大保存请求先被同源校验拒绝,不进入读体')
    const noHeader = await call({ action: 'profileSave', content })
    assert.equal(noHeader.status, 400, '缺少动作头的大保存仍走普通请求体上限')
    assert.match(noHeader.body.error, /request body too large/)
    const wrongHeader = await call({ action: 'profileSave', content }, {
      headers: { 'x-neural-mind-action': 'audit' },
    })
    assert.equal(wrongHeader.status, 400, '保存动作配错非保存动作头不放开上限')
    assert.match(wrongHeader.body.error, /request body too large/)
    const largeNonSave = await call({ action: 'audit', pad: 'x'.repeat(300_000) }, {
      headers: { 'x-neural-mind-action': 'audit' },
    })
    assert.equal(largeNonSave.status, 400, '非保存动作即使声明自己的动作头也仍受 256KiB 护栏')
    assert.match(largeNonSave.body.error, /request body too large/)
    for (const [action, file] of [
      ['profileSave', profileFile],
      ['identitySave', identityFile],
      ['soulSave', soulFile],
    ]) {
      const saved = await save(action)
      assert.equal(saved.status, 200, `${action}: ${saved.raw.slice(0, 160)}`)
      assert.equal(saved.body.ok, true, JSON.stringify(saved.body))
      assert.equal(saved.body.chars, content.length, `${action} 返回全文长度`)
      assert.equal((await readFile(file, 'utf8')).trim(), content, `${action} 完整落盘,尾部未截断`)
    }
    const profile = await call({ action: 'profile' })
    assert.equal(profile.body.content, content, '画像快照读回全文')
    const identity = await call({ action: 'identity' })
    assert.equal(identity.body.content.trim(), content, '身份卡快照读回全文')
    assert.equal(identity.body.injectionChars, content.length)
    const soul = await call({ action: 'soul' })
    assert.equal(soul.body.content, content, 'SOUL 快照读回全文')
  } finally {
    await fake.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})
