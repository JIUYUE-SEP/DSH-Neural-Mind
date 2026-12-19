/**
 * 模型目录与下载器(§5,0.7.0 P1):清单、已安装判定、下载、续传、校验、取消。
 *
 * 三条测试纪律,坏一条这文件就没意义:
 *
 * 1. **绝不连 HuggingFace,也绝不出现 605 MB**。`MODEL_CATALOG` 是导出的可变数组,每个
 *    用例 `splice` 进一个几十字节的假条目、用完还原。这样断网、无模型、CI 上都能跑,
 *    而且"下载"这件事本身仍然是真跑的。
 * 2. **只替换传输层,被测逻辑一行不换**。实现把 `node:https` 写死(为了显式传合并 CA,
 *    见文件头注释),所以这里把 `https.get` 换成打到本地 `node:http` 服务器的同签名函数:
 *    TLS 放不了假(本地源是明文),但 HTTP 语义——状态码、Range、分块、断连、Content-Length
 *    ——全是真的。URL 拼装、范围请求、落盘、大小与哈希校验、改名、取消,都走真实实现。
 * 3. **每条断言都要能抓到破坏**。所以不只看 `ok:true`,还要读回文件内容、查 `.part` 是否
 *    残留、数服务器收到几个请求、看 Range 头具体是多少。例如"已安装"用例专门造一个
 *    "大小对但内容错"的文件,证明 list 确实没有重算 sha256——把 sha256 加回 list 这条会红。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import http from 'node:http'
import https from 'node:https'
import { mkdtemp, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tls from 'node:tls'
import { after, test } from 'node:test'
import { MODEL_CATALOG, createModelStore, sha256Of } from '../lib/models.js'
import { waitFor } from './helpers.mjs'

/** 假模型内容:几十字节,长度与哈希都由它算出来。 */
const PAYLOAD = Buffer.from('neural-mind fake gguf payload: 0123456789abcdef', 'utf8')
const EVERYTHING_WRONG_SAME_LENGTH = Buffer.alloc(PAYLOAD.length, 0x2a)
const quiet = { info: () => {} }
const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms))
const digestOf = (buffer) => createHash('sha256').update(buffer).digest('hex')

test('重排模型目录:钉死上游 gpustack LFS 的字节数/SHA-256，与嵌入模型区分类型，默认路径为空', () => {
  const item = MODEL_CATALOG.find((entry) => entry.id === 'bge-reranker-v2-m3-q8')
  assert.ok(item !== undefined, '必须有本地重排模型条目供面板下载/校验')
  assert.equal(item.kind, 'rerank', '重排模型不能伪装成 embedding 被写进向量模型路径')
  assert.equal(item.repo, 'gpustack/bge-reranker-v2-m3-GGUF')
  assert.equal(item.file, 'bge-reranker-v2-m3-Q8_0.gguf')
  assert.equal(item.bytes, 635_676_416)
  assert.equal(item.sha256, 'a43c7c9b11a4c1517e5bf95151960e1621d1b72f7a493364b01e386cf1aaa1d3')
  assert.equal(item.license, 'Apache-2.0')
  assert.equal(item.dim, null, '交叉编码器没有向量维度')
  for (const embed of MODEL_CATALOG.filter((entry) => entry.id !== item.id)) {
    assert.equal(embed.kind, undefined, '既有嵌入模型条目标记仍是省略/embedding，面板行为不变')
    assert.ok(Number.isInteger(embed.dim) && embed.dim > 0)
  }
})

/**
 * 清单里的假条目。`bytes`/`sha256` 默认跟着 `body` 走;个别用例可以显式覆盖,用来验证
 * "清单说的大小/哈希与服务端给的不一致"。真实模型条目绝不进这个文件。
 */
function fakeItem(patch = {}) {
  const body = patch.body ?? PAYLOAD
  const { body: _ignored, ...rest } = patch
  return {
    id: 'fake-model',
    label: '假模型（测试注入）',
    repo: 'test/fake',
    file: 'fake-model.gguf',
    bytes: body.length,
    sha256: digestOf(body),
    dim: 8,
    contextSize: 64,
    license: 'MIT',
    note: '测试注入的几十字节假条目；真实 605 MB 模型绝不进单测。',
    ...rest,
  }
}

/** 替换清单并在结束时还原。`splice` 保持数组引用不变,store 里捕获的就是同一份。 */
function installCatalog(...items) {
  const saved = MODEL_CATALOG.splice(0, MODEL_CATALOG.length, ...items)
  return () => {
    MODEL_CATALOG.splice(0, MODEL_CATALOG.length, ...saved)
  }
}

/** 临时模型目录。放系统 temp,不写仓库;结束无条件删。 */
async function withDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-models-test-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const sizeOrNull = async (file) => {
  try {
    const info = await stat(file)
    return info.isFile() ? info.size : null
  } catch {
    return null
  }
}

const storeFor = (dir, cfg = {}) => createModelStore({ cfg, logger: quiet, dir })

// ---------------------------------------------------------------------------
// 传输层替身
// ---------------------------------------------------------------------------
const realHttpsGet = https.get
/** 每个用例的本地源端口。`withSource` 负责设置/清理。 */
let routedPort = null
/** 原始 URL 与请求选项(含 ca、Range),供断言"发出去的到底是什么"。 */
const sent = []

/**
 * 只替换传输层:保留原始 URL 传给实现之外的观察面,实际请求改写到 127.0.0.1 的
 * 本地 HTTP 源(https→http,`ca` 对明文源无意义所以剥掉)。`agent:false` 让每个请求
 * 独立连接,免得 keep-alive 把服务器 close 拖住。
 *
 * 注意:**不能**在测试里跳过"校验"或换掉下载实现——那样测的就不是真实现了。
 */
https.get = (url, options, callback) => {
  sent.push({ url: String(url), options: options ?? {} })
  const target = new URL(String(url))
  const { ca: _ca, ...rest } = options ?? {}
  return http.get(`http://127.0.0.1:${routedPort}${target.pathname}${target.search}`, { ...rest, agent: false }, callback)
}
after(() => {
  https.get = realHttpsGet
})

/**
 * 起一个本地下载源,跑完 fn 就拆。
 *
 * handler 拿到的 `nth` 是本次用例第几个请求(从 1 数),用来编排"第一次断连、第二次续传"。
 * 请求记录 `seen` 只记 URL 和头,**不记内容**,断言的主动权留在用例里。
 */
async function withSource(handler, fn) {
  sent.length = 0
  const seen = []
  const sockets = new Set()
  const server = createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers })
    try {
      Promise.resolve(handler(req, res, seen.length)).catch(() => {})
    } catch {
      // 故意吞掉:处理器里出错不该把测试进程打崩,失败会由用例的断言暴露。
    }
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  routedPort = server.address().port
  try {
    return await fn({ seen, sent, port: routedPort })
  } finally {
    routedPort = null
    for (const socket of sockets) socket.destroy()
    await new Promise((resolve) => server.close(resolve))
  }
}

/** `bytes=N-` 里的 N;没有 Range 返回 null。 */
function rangeOffset(req) {
  const raw = req.headers.range
  if (raw === undefined) return null
  const match = /^bytes=(\d+)-$/.exec(raw)
  return match === null ? null : Number(match[1])
}

// ---------------------------------------------------------------------------
// 清单与已安装判定
// ---------------------------------------------------------------------------
test('list():字段完整,installed 只按"文件在且大小相等"判定(不重算 sha256)', async () => {
  const restore = installCatalog(
    fakeItem({ id: 'present', file: 'present.gguf' }),
    fakeItem({ id: 'missing', file: 'missing.gguf' }),
    fakeItem({ id: 'wrong-size', file: 'wrong-size.gguf' }),
    fakeItem({ id: 'same-size-bad-content', file: 'same-size-bad-content.gguf' }),
  )
  try {
    await withDir(async (dir) => {
      await writeFile(join(dir, 'present.gguf'), PAYLOAD)
      // 内容全错但长度与清单一致:list 一旦重算 sha256 就会把这条判成未安装。
      await writeFile(join(dir, 'same-size-bad-content.gguf'), EVERYTHING_WRONG_SAME_LENGTH)
      // 长度不对:哪怕文件存在也必须判未安装,否则面板会让用户拿半个文件去加载。
      await writeFile(join(dir, 'wrong-size.gguf'), Buffer.from('short'))
      const rows = await storeFor(dir).list()

      // 顺序必须跟清单一致:面板按这个顺序渲染,乱序会让按钮对错行。
      assert.deepEqual(rows.map((row) => row.id), ['present', 'missing', 'wrong-size', 'same-size-bad-content'])
      const byId = Object.fromEntries(rows.map((row) => [row.id, row]))
      assert.equal(byId.present.installed, true)
      assert.equal(byId.missing.installed, false)
      assert.equal(byId['wrong-size'].installed, false)
      // 大小对、内容错 → 仍算已安装:启动时不读 605 MB,完整校验留给下载结束与手动 verify。
      assert.equal(byId['same-size-bad-content'].installed, true)
      // path 是"目录 + 清单文件名",与 resolvePath / 下载落点必须是同一个。
      assert.equal(byId.present.path, join(dir, 'present.gguf'))
      for (const field of ['label', 'bytes', 'dim', 'contextSize', 'license', 'note']) {
        assert.deepEqual(byId.present[field], MODEL_CATALOG[0][field], `list() 丢了清单字段 ${field}`)
      }
    })
  } finally {
    restore()
  }
})

test('resolvePath():大小对才算已安装,其余一律 null', async () => {
  const restore = installCatalog(fakeItem())
  try {
    await withDir(async (dir) => {
      const store = storeFor(dir)
      // 没装 → null:上层据此决定"要下载",不能拿到一个不存在的路径。
      assert.equal(await store.resolvePath('fake-model'), null)
      assert.equal(await store.resolvePath('no-such-model'), null)
      // 大小不对(半成品 / 别的文件冒充)→ null。
      await writeFile(join(dir, 'fake-model.gguf'), Buffer.from('half'))
      assert.equal(await store.resolvePath('fake-model'), null)
      // 大小对 → 绝对路径。
      await writeFile(join(dir, 'fake-model.gguf'), PAYLOAD)
      assert.equal(await store.resolvePath('fake-model'), join(dir, 'fake-model.gguf'))
    })
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// 入口守卫与幂等
// ---------------------------------------------------------------------------
test('未知 id:download/verify/resolvePath 明确报未知,且一发请求都不该发出', async () => {
  const restore = installCatalog(fakeItem())
  try {
    await withDir(async (dir) => {
      // 处理器正常应答;如果守卫生效,它根本不会被调用(seen.length 会自证)。
      await withSource(
        (_req, res) => {
          res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
          res.end(PAYLOAD)
        },
        async ({ seen }) => {
          const store = storeFor(dir)
          const download = await store.download('no-such-model')
          assert.equal(download.ok, false)
          assert.match(download.error, /未知模型:no-such-model/)
          // verify 不能把"未知模型"说成"文件不存在",否则用户会去查一个不存在的文件。
          const verify = await store.verify('no-such-model')
          assert.equal(verify.ok, false)
          assert.match(verify.error, /未知模型/)
          assert.equal(await store.resolvePath('no-such-model'), null)
          // 守卫必须在网络之前:打错一个 id 不该换来一次 605 MB 的请求。
          assert.equal(seen.length, 0)
          assert.equal(sent.length, 0)
          // 没有下载任务时状态是 null(面板据此显示"未开始"而不是"失败")。
          assert.equal(store.status(), null)
        },
      )
    })
  } finally {
    restore()
  }
})

test('已安装幂等:already:true,不发请求、不建 .part、status 保持 null', async () => {
  const restore = installCatalog(fakeItem())
  try {
    await withDir(async (dir) => {
      await writeFile(join(dir, 'fake-model.gguf'), PAYLOAD)
      await withSource(
        (_req, res) => {
          res.writeHead(500)
          res.end('不该被调用')
        },
        async ({ seen }) => {
          const store = storeFor(dir)
          const result = await store.download('fake-model')
          assert.equal(result.ok, true)
          assert.equal(result.already, true)
          assert.equal(result.path, join(dir, 'fake-model.gguf'))
          // 已装就是已装,不该再拉一遍。
          assert.equal(seen.length, 0)
          assert.equal(sent.length, 0)
          assert.equal(await sizeOrNull(join(dir, 'fake-model.gguf.part')), null)
          assert.equal(store.status(), null)
          // 幂等:再点一次还是 already,不会变成"下载中"。
          assert.equal((await store.download('fake-model')).already, true)
        },
      )
    })
  } finally {
    restore()
  }
})

test('并发:第一个在跑时第二个直接 busy,且不会发出第二个请求', async () => {
  const restore = installCatalog(fakeItem())
  try {
    await withDir(async (dir) => {
      let release = null
      const gate = new Promise((resolve) => {
        release = resolve
      })
      await withSource(
        async (_req, res) => {
          await gate
          res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
          res.end(PAYLOAD)
        },
        async ({ seen }) => {
          const store = storeFor(dir)
          const first = store.download('fake-model')
          assert.equal(await waitFor(() => seen.length === 1), true)
          assert.equal(store.status().phase, 'downloading')
          assert.equal(store.status().total, PAYLOAD.length)
          // 第二个必须被 busy 挡住:两个写同一个 .part 会把文件搅坏。
          const second = await store.download('fake-model')
          assert.equal(second.ok, false)
          assert.match(second.error, /已有下载在进行中/)
          assert.equal(seen.length, 1)
          release()
          const done = await first
          assert.equal(done.ok, true)
          // 完成后再点:不是 busy,而是 already(状态机要能从 done 走出去)。
          const again = await store.download('fake-model')
          assert.equal(again.ok, true)
          assert.equal(again.already, true)
        },
      )
    })
  } finally {
    restore()
  }
})

test('并发占位:同一 tick 直接并发调用 download() 只有一个赢家,第二个立即 busy 且不发请求', async () => {
  const first = fakeItem({ id: 'first-model', file: 'first.gguf' })
  const second = fakeItem({ id: 'second-model', file: 'second.gguf' })
  const restore = installCatalog(first, second)
  try {
    await withDir(async (dir) => {
      await withSource(
        async (_req, res) => {
          // 拖一点时间,保证旧实现里两个 download 都会穿过"job 尚未占位"的窗口去发请求。
          await settle(40)
          res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
          res.end(PAYLOAD)
        },
        async ({ seen }) => {
          const store = storeFor(dir)
          // 关键:两个调用之间没有 await(不是等第一个进入 downloading 后再点第二个)。
          const pendingFirst = store.download(first.id)
          const pendingSecond = store.download(second.id)
          const resultSecond = await pendingSecond
          const resultFirst = await pendingFirst
          assert.equal(resultFirst.ok, true, `第一个调用应成功: ${JSON.stringify(resultFirst)}`)
          assert.equal(resultSecond.ok, false, `第二个调用必须被 store 级占位挡住: ${JSON.stringify(resultSecond)}`)
          assert.match(resultSecond.error, /已有下载在进行中/)
          assert.equal(seen.length, 1, 'busy 的第二个调用不能发出第二个请求')
          assert.equal(await sizeOrNull(join(dir, second.file)), null)
          assert.deepEqual(await readFile(join(dir, first.file)), PAYLOAD)
        },
      )
    })
  } finally {
    restore()
  }
})

test('并发占位:下载失败后占位释放,下一次 download 不会被"已有下载在进行中"挡住', async () => {
  const item = fakeItem()
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      let requests = 0
      await withSource(
        (_req, res) => {
          requests += 1
          if (requests === 1) {
            res.writeHead(503)
            res.end('temporarily unavailable')
            return
          }
          res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
          res.end(PAYLOAD)
        },
        async ({ seen }) => {
          // 单源(自定义镜像)时 503 不会自动换兜底源,第一次如实失败。
          const store = storeFor(dir, { modelMirror: 'https://mirror.test' })
          const failed = await store.download(item.id)
          assert.equal(failed.ok, false)
          assert.equal(store.status().phase, 'failed')
          // 立刻重试:旧的 job.phase 是 failed,占位也必须已经释放。
          const retried = await store.download(item.id)
          assert.equal(retried.ok, true, `失败后仍被占位: ${JSON.stringify(retried)}`)
          assert.equal(seen.length, 2)
          assert.deepEqual(await readFile(join(dir, item.file)), PAYLOAD)
        },
      )
    })
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// 正常下载与状态机
// ---------------------------------------------------------------------------
test('下载成功:200 全量 → 大小与校验都过才改名,.part 不残留,status 到 done', async () => {
  const item = fakeItem()
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      await withSource(
        (_req, res) => {
          res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
          res.end(PAYLOAD)
        },
        async ({ seen, sent: captured }) => {
          const store = storeFor(dir)
          assert.equal(store.status(), null)
          const result = await store.download(item.id)

          assert.equal(result.ok, true)
          assert.equal(result.path, join(dir, item.file))
          assert.deepEqual(await readFile(join(dir, item.file)), PAYLOAD)
          // 正式文件在、`.part` 不在:rename 是原子的,半成品不能留在正式名下。
          assert.equal(await sizeOrNull(join(dir, `${item.file}.part`)), null)

          // 状态机:loading → done,并带上总大小(面板进度条据此收尾)。
          const status = store.status()
          assert.equal(status.phase, 'done')
          assert.equal(status.received, PAYLOAD.length)
          assert.equal(status.total, PAYLOAD.length)
          assert.equal(status.error, '')

          // 请求走清单的 repo/file 拼出来的路径(拼错就是 404,不是"网络问题")。
          assert.equal(seen.length, 1)
          assert.equal(seen[0].url, '/test/fake/resolve/main/fake-model.gguf')
          // 全新下载不应带 Range(带了就是从某个旧断点续,内容可能错位)。
          assert.equal(seen[0].headers.range, undefined)
          // 走的必须是 https(生产里合并 CA 就是挂在 https 上的);换回 http/fetch 这条会红。
          assert.equal(captured[0].url, 'https://huggingface.co/test/fake/resolve/main/fake-model.gguf')
        },
      )
    })
  } finally {
    restore()
  }
})

test('TLS:下载显式传"内置根 + 系统根"的合并 CA(拦截式代理下不降级为跳过校验)', async () => {
  const restore = installCatalog(fakeItem())
  try {
    await withDir(async (dir) => {
      await withSource(
        (_req, res) => {
          res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
          res.end(PAYLOAD)
        },
        async ({ sent: captured }) => {
          const result = await storeFor(dir).download('fake-model')
          assert.equal(result.ok, true)
          const ca = captured[0].options.ca
          // 不传 ca → 拦截式代理(公司代理 / 杀软解密)下必然 UNABLE_TO_VERIFY_LEAF_SIGNATURE。
          assert.ok(Array.isArray(ca) && ca.length > 0, '下载请求没有显式传 CA')
          for (const root of tls.rootCertificates) {
            assert.ok(ca.includes(root), 'CA 里缺内置根')
          }
          // 系统根是这套机制存在的理由:只传内置根的话,这段在拦截式代理后面就是红的。
          const system = typeof tls.getCACertificates === 'function' ? tls.getCACertificates('system') : []
          for (const cert of system.filter((one) => !tls.rootCertificates.includes(one))) {
            assert.ok(ca.includes(cert), 'CA 里缺系统根')
          }
        },
      )
    })
  } finally {
    restore()
  }
})

test('镜像:cfg.modelMirror 只替换 origin,路径与文件名不变;无效地址回退官方源', async () => {
  const restore = installCatalog(fakeItem())
  try {
    await withDir(async (dir) => {
      await withSource(
        (_req, res) => {
          res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
          res.end(PAYLOAD)
        },
        async ({ seen, sent: captured }) => {
          // 带尾斜杠的镜像:URL 拼装不能拼出双斜杠或丢掉 repo 段。
          const mirrored = await storeFor(dir, { modelMirror: 'https://mirror.example/' }).download('fake-model')
          assert.equal(mirrored.ok, true)
          assert.equal(captured[0].url, 'https://mirror.example/test/fake/resolve/main/fake-model.gguf')
          assert.equal(seen[0].url, '/test/fake/resolve/main/fake-model.gguf')

          // 用户填错镜像(不是合法 URL)时回退官方源,而不是让下载直接崩。
          await unlink(join(dir, 'fake-model.gguf'))
          const fallback = await storeFor(dir, { modelMirror: 'not-a-url' }).download('fake-model')
          assert.equal(fallback.ok, true)
          assert.equal(captured[1].url, 'https://huggingface.co/test/fake/resolve/main/fake-model.gguf')
        },
      )
    })
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// 重定向跟随:HuggingFace 与镜像都会 302 到 CDN
// ---------------------------------------------------------------------------

/**
 * 两条用例对应 `openFollowingRedirects()` 的承诺:跟随重定向,且**每一跳都重带 Range**。
 * 旧实现把 302 当失败("下载失败:HTTP 302"),删掉整段分支后本文件其余用例仍会全绿——
 * 所以这里用"第一跳 302 → 第二跳才是真字节"的编排把这条路径单独钉住。
 */
test('302 跟随:第一跳 302、第二跳 200 → 下载成功,恰好两个请求,落盘等于完整 payload', async () => {
  const item = fakeItem()
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      await withSource(
        (req, res) => {
          if (req.url === `/test/fake/resolve/main/${item.file}`) {
            // 官方源 / 镜像站点的常见行为:清单地址 302 到 CDN
            res.writeHead(302, { Location: '/cdn/fake-model.gguf' })
            res.end()
            return
          }
          if (req.url === '/cdn/fake-model.gguf') {
            res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
            res.end(PAYLOAD)
            return
          }
          res.writeHead(404)
          res.end('不该请求这里')
        },
        async ({ seen }) => {
          const store = storeFor(dir)
          const result = await store.download(item.id)
          // 不跟重定向时这里会报「下载失败:HTTP 302」,随后回退镜像再吃一次 302。
          assert.equal(result.ok, true, `302 应被跟随,实际:${result.error ?? ''}`)
          // 恰好两跳:少了跟随会变成"官方源 + 镜像源"各吃一次 302(也是两个请求,但 URL 不同)。
          assert.equal(seen.length, 2)
          assert.equal(seen[0].url, `/test/fake/resolve/main/${item.file}`)
          assert.equal(seen[1].url, '/cdn/fake-model.gguf')
          // 相对 Location 必须按第一跳的 URL 解析,落到 CDN 的绝对地址上再请求。
          assert.equal(sent[1].url, 'https://huggingface.co/cdn/fake-model.gguf')
          // 落盘的是第二跳给的字节:把"跟随了但没写"当成功会在这里露馅。
          assert.deepEqual(await readFile(join(dir, item.file)), PAYLOAD)
          assert.equal(store.status().phase, 'done')
        },
      )
    })
  } finally {
    restore()
  }
})

test('302 续传:已有 .part 时,重定向后的第二跳仍然带 Range(续传语义跨跳保持)', async () => {
  const item = fakeItem()
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      const half = Math.floor(PAYLOAD.length / 2)
      await writeFile(join(dir, `${item.file}.part`), PAYLOAD.subarray(0, half))
      await withSource(
        (req, res) => {
          if (req.url === `/test/fake/resolve/main/${item.file}`) {
            res.writeHead(302, { Location: '/cdn/fake-model.gguf' })
            res.end()
            return
          }
          if (req.url !== '/cdn/fake-model.gguf') {
            res.writeHead(404)
            res.end('不该请求这里')
            return
          }
          const offset = rangeOffset(req)
          if (offset === null) {
            // 第二跳丢了 Range:如实回 200 全量。这条用例专门断言 Range,
            // 所以"丢了续传"必须让断言红,而不是让下载碰巧还能成功。
            res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
            res.end(PAYLOAD)
            return
          }
          res.writeHead(206, {
            'Content-Range': `bytes ${offset}-${PAYLOAD.length - 1}/${PAYLOAD.length}`,
            'Content-Length': String(PAYLOAD.length - offset),
          })
          res.end(PAYLOAD.subarray(offset))
        },
        async ({ seen }) => {
          const store = storeFor(dir)
          const result = await store.download(item.id)
          assert.equal(result.ok, true, `302 后应续传完成,实际:${result.error ?? ''}`)
          assert.equal(seen.length, 2)
          // 第一跳带 Range 是"断点续传";关键在第二跳:跟随重定向时不能把 Range 丢掉,
          // 否则 CDN 会把整个 605 MB 从头再发一遍(与已有 .part 拼起来还会错位)。
          assert.equal(seen[0].headers.range, `bytes=${half}-`)
          assert.equal(seen[1].headers.range, `bytes=${half}-`)
          assert.deepEqual(await readFile(join(dir, item.file)), PAYLOAD)
          assert.equal(store.status().phase, 'done')
          assert.equal(store.status().received, PAYLOAD.length)
        },
      )
    })
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// 校验失败的两条路:大小不符、校验和不符
// ---------------------------------------------------------------------------
test('校验失败:内容与 sha256 不符 → 报校验和不符,正式文件不存在,坏残卷当场删除', async () => {
  const item = fakeItem()
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      // 长度与清单一致、内容不同:这条只能靠哈希发现(只比大小会漏)。
      await withSource(
        (_req, res) => {
          res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
          res.end(EVERYTHING_WRONG_SAME_LENGTH)
        },
        async () => {
          const store = storeFor(dir)
          const result = await store.download(item.id)
          assert.equal(result.ok, false)
          assert.match(result.error, /校验和不符/)
          // 坏模型绝不能落到正式文件名下——上层会直接拿它去加载推理。
          assert.equal(await sizeOrNull(join(dir, item.file)), null)
          // 坏残卷必须删掉(审查 C4):留下会让下一轮"尺寸刚好"的早退再进校验,永久自锁。
          // 与"断连/取消保留 .part 续传"不冲突——那些残卷是**内容可信但没下完**的。
          assert.equal(await sizeOrNull(join(dir, `${item.file}.part`)), null, '校验失败后不许留下坏残卷')
          assert.equal(store.status().phase, 'failed')
          assert.match(store.status().error, /校验和不符/)
          assert.equal(store.status().received, 0, '残卷删除后,失败任务里不应还报着已下载字节')
        },
      )
    })
  } finally {
    restore()
  }
})

test('大小不符:服务端少给字节 → 报大小不符、删残卷并换下一个源,正式文件不存在', async () => {
  const item = fakeItem()
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      const short = PAYLOAD.subarray(0, PAYLOAD.length - 5)
      await withSource(
        (_req, res) => {
          res.writeHead(200, { 'Content-Length': String(short.length) })
          res.end(short)
        },
        async ({ seen }) => {
          const store = storeFor(dir)
          const result = await store.download(item.id)
          assert.equal(result.ok, false)
          assert.match(result.error, /大小不符/)
          // 错误文案必须点出"可能是镜像返回了网页":否则用户只会去查网络,不知道是源给错了内容。
          assert.match(result.error, /可能是镜像返回了网页/)
          assert.match(result.error, /huggingface\.co/)
          assert.equal(await sizeOrNull(join(dir, item.file)), null)
          // 内容不对的残卷**必须删掉**:留着的话下次会按它的长度发 Range,拼出更坏的残卷。
          // 与"断连/取消保留 .part 续传"不冲突——那些残卷是内容可信但没下完的。
          assert.equal(await sizeOrNull(join(dir, `${item.file}.part`)), null, '内容不符的残卷不许留下')
          // 第一个源内容不对 = 这个源失败,兜底镜像仍要被尝试(而不是整次下载就这么结束)。
          assert.equal(seen.length, 2, '第一个源内容不对时应继续尝试兜底镜像')
          assert.equal(store.status().phase, 'failed')
          assert.equal(store.status().received, 0, '残卷删除后,失败任务里不应还报着已下载字节')
        },
      )
    })
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// 续传
// ---------------------------------------------------------------------------
test('续传:已有 .part 时发 Range,206 追加,拼起来等于完整内容', async () => {
  const item = fakeItem()
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      const half = Math.floor(PAYLOAD.length / 2)
      await writeFile(join(dir, `${item.file}.part`), PAYLOAD.subarray(0, half))
      await withSource(
        (req, res) => {
          const offset = rangeOffset(req) ?? 0
          res.writeHead(206, {
            'Content-Range': `bytes ${offset}-${PAYLOAD.length - 1}/${PAYLOAD.length}`,
            'Content-Length': String(PAYLOAD.length - offset),
          })
          res.end(PAYLOAD.subarray(offset))
        },
        async ({ seen }) => {
          const store = storeFor(dir)
          const result = await store.download(item.id)
          assert.equal(result.ok, true)
          // 断点必须是从 .part 的**当前字节数**接着发,不是从 0 或某个记在内存里的数。
          assert.equal(seen[0].headers.range, `bytes=${half}-`)
          // 追加而不是覆盖:少了这段,文件会是后半截,大小与校验都不对。
          assert.deepEqual(await readFile(join(dir, item.file)), PAYLOAD)
          assert.equal(await sizeOrNull(join(dir, `${item.file}.part`)), null)
          // 状态里如实记下这次是从第几字节续的(面板显示"续传"而不是"重下")。
          const status = store.status()
          assert.equal(status.phase, 'done')
          assert.equal(status.resumedFrom, half)
          assert.equal(status.received, PAYLOAD.length)
        },
      )
    })
  } finally {
    restore()
  }
})

test('服务端忽略 Range 回 200:从头覆盖写,不能把旧 .part 追加到新内容前面', async () => {
  const item = fakeItem()
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      // 旧 .part 是垃圾前缀:如果实现把 200 也当 206 追加,最终文件 = 垃圾 + 全量。
      const garbage = Buffer.alloc(9, 0x00)
      await writeFile(join(dir, `${item.file}.part`), garbage)
      await withSource(
        (_req, res) => {
          // 明确忽略 Range:回 200 + 全量,这是镜像/CDN 常见行为。
          res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
          res.end(PAYLOAD)
        },
        async ({ seen }) => {
          const store = storeFor(dir)
          const result = await store.download(item.id)
          assert.equal(result.ok, true)
          // 客户端确实尝试过续传(否则这条用例没测到 200 覆盖的分支)。
          assert.equal(seen[0].headers.range, `bytes=${garbage.length}-`)
          // 结果必须与完整内容逐字节相等,而不是 garbage + PAYLOAD。
          assert.deepEqual(await readFile(join(dir, item.file)), PAYLOAD)
          assert.equal(store.status().phase, 'done')
        },
      )
    })
  } finally {
    restore()
  }
})

test('已有 .part 比清单还大:先删掉再从 0 下,不能对超长断点发 Range', async () => {
  const item = fakeItem()
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      // 比期望还大的 .part 只可能是坏文件(或清单变小了),续传它只会拼出更大的错文件。
      await writeFile(join(dir, `${item.file}.part`), Buffer.concat([PAYLOAD, Buffer.from('extra')]))
      let release = null
      const gate = new Promise((resolve) => {
        release = resolve
      })
      await withSource(
        async (_req, res) => {
          res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
          // 先发一小段就卡住:进度断言要读的是"下载进行中"的状态,不能等下载结束再读。
          res.write(PAYLOAD.subarray(0, 8))
          await gate
          res.end(PAYLOAD.subarray(8))
        },
        async ({ seen }) => {
          const store = storeFor(dir)
          const pending = store.download(item.id)
          // 请求到达 = 残骸已被丢弃,此时读到的进度才是面板真正会显示的数值。
          assert.equal(await waitFor(() => seen.length === 1), true, '下载请求应已发出')
          const during = store.status()
          assert.equal(during.phase, 'downloading')
          // 残骸(比目标大)的字节数绝不能算进进度:旧实现这里 received 以残骸大小为起点,
          // 面板会显示"已下载 52 字节 / 47 字节"(>100%)。
          assert.ok(during.received <= during.total, `下载中 received(${during.received}) 超过了 total(${during.total})`)

          release()
          const result = await pending
          assert.equal(result.ok, true)
          // 超长断点被丢弃,这次是全新请求。
          assert.equal(seen.length, 1)
          assert.equal(seen[0].headers.range, undefined)
          assert.deepEqual(await readFile(join(dir, item.file)), PAYLOAD)
          // 完成后必须恰好是 total(面板收尾不能停在残骸时代的数字上)。
          const done = store.status()
          assert.equal(done.phase, 'done')
          assert.equal(done.received, done.total)
          assert.equal(done.received, PAYLOAD.length)
        },
      )
    })
  } finally {
    restore()
  }
})

test('断连后续传:第一次下到一半被断开,第二次按实际字节数发 Range 并补齐', async () => {
  const item = fakeItem()
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      const partPath = join(dir, `${item.file}.part`)
      const firstChunk = 20
      await withSource(
        (req, res, nth) => {
          // 前两个请求分别对应"官方源"与"内置镜像源":都断在传输中途,
          // 这样自动回退也救不了,才会走到"失败 → 用户重试 → 续传"这条路径。
          if (nth <= 2) {
            // 声明完整长度,但只发一段就断:模拟真实网络中断。
            res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
            res.write(PAYLOAD.subarray(0, firstChunk))
            setTimeout(() => res.destroy(), 100)
            return
          }
          const offset = rangeOffset(req) ?? 0
          res.writeHead(206, {
            'Content-Range': `bytes ${offset}-${PAYLOAD.length - 1}/${PAYLOAD.length}`,
            'Content-Length': String(PAYLOAD.length - offset),
          })
          res.end(PAYLOAD.subarray(offset))
        },
        async ({ seen }) => {
          const store = storeFor(dir)
          const first = await store.download(item.id)
          // 断连必须报失败,而不是把半截文件当成功改名。
          assert.equal(first.ok, false)
          // .part 必须留着:删掉它,605 MB 每次断线都要重下。
          assert.equal(await waitFor(async () => ((await sizeOrNull(partPath)) ?? 0) > 0), true)
          await settle()
          const partSize = await sizeOrNull(partPath)
          assert.ok(partSize > 0 && partSize < PAYLOAD.length, `断连后 .part 大小异常: ${partSize}`)
          assert.equal(store.status().phase, 'failed')
          assert.equal(store.status().received, partSize)

          const second = await store.download(item.id)
          assert.equal(second.ok, true)
          // 第二次的 Range 必须正好从已落盘的字节数开始(多一个字节都会错位)。
          assert.equal(seen[1].headers.range, `bytes=${partSize}-`)
          assert.deepEqual(await readFile(join(dir, item.file)), PAYLOAD)
          assert.equal(store.status().phase, 'done')
        },
      )
    })
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// 取消
// ---------------------------------------------------------------------------
test('取消:下载中 cancel() → 失败态、.part 保留,再次下载能续传完成', async () => {
  const item = fakeItem()
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      const partPath = join(dir, `${item.file}.part`)
      await withSource(
        (req, res, nth) => {
          if (nth === 1) {
            // 发一小段后保持连接,让 cancel 落在"下载中"而不是"已完成"。
            res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
            res.write(PAYLOAD.subarray(0, 12))
            return
          }
          const offset = rangeOffset(req) ?? 0
          res.writeHead(206, {
            'Content-Range': `bytes ${offset}-${PAYLOAD.length - 1}/${PAYLOAD.length}`,
            'Content-Length': String(PAYLOAD.length - offset),
          })
          res.end(PAYLOAD.subarray(offset))
        },
        async ({ seen }) => {
          const store = storeFor(dir)
          const pending = store.download(item.id)
          // 等字节真的落盘再取消,断言才不依赖调度时序。
          assert.equal(await waitFor(async () => ((await sizeOrNull(partPath)) ?? 0) > 0), true)
          assert.equal(store.status().phase, 'downloading')
          assert.equal(store.cancel(), true)

          const result = await pending
          assert.equal(result.ok, false)
          assert.match(result.error, /已取消/)
          assert.equal(store.status().phase, 'failed')
          // 取消不是"删进度":.part 保留,下次点下载就是续传。
          await settle()
          const partSize = await sizeOrNull(partPath)
          assert.ok(partSize > 0 && partSize < PAYLOAD.length, `取消后 .part 大小异常: ${partSize}`)

          // 取消后状态机允许重试,并且从已落盘的字节继续。
          const again = await store.download(item.id)
          assert.equal(again.ok, true)
          assert.equal(seen[1].headers.range, `bytes=${partSize}-`)
          assert.deepEqual(await readFile(join(dir, item.file)), PAYLOAD)
        },
      )
    })
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// verify / 哈希工具
// ---------------------------------------------------------------------------
test('verify():文件不存在报错,内容对通过,内容不符报校验和不符,.part 不算数', async () => {
  const item = fakeItem()
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      const store = storeFor(dir)
      const target = join(dir, item.file)

      const missing = await store.verify(item.id)
      assert.equal(missing.ok, false)
      assert.match(missing.error, /文件不存在/)

      await writeFile(target, PAYLOAD)
      assert.deepEqual(await store.verify(item.id), { ok: true })

      // 同长度、内容不同:必须靠哈希发现(只比大小会让坏模型通过)。
      await writeFile(target, EVERYTHING_WRONG_SAME_LENGTH)
      const bad = await store.verify(item.id)
      assert.equal(bad.ok, false)
      assert.match(bad.error, /校验和不符/)

      // 只有 .part 时 verify 必须报"文件不存在":半成品不能冒充已安装模型。
      await unlink(target)
      await writeFile(`${target}.part`, EVERYTHING_WRONG_SAME_LENGTH)
      const partOnly = await store.verify(item.id)
      assert.equal(partOnly.ok, false)
      assert.match(partOnly.error, /文件不存在/)
    })
  } finally {
    restore()
  }
})

test('sha256Of():流式摘要就是标准 sha256(空文件用已知向量锚住)', async () => {
  await withDir(async (dir) => {
    const target = join(dir, 'payload.bin')
    await writeFile(target, PAYLOAD)
    assert.equal(await sha256Of(target), digestOf(PAYLOAD))

    // 空文件的 sha256 是公开已知向量:e3b0… 对不上说明哈希实现/编码有问题。
    const empty = join(dir, 'empty.bin')
    await writeFile(empty, Buffer.alloc(0))
    assert.equal(
      await sha256Of(empty),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    )

    // 文件不存在要 reject(调用方靠它报"文件不存在",不能静默返回空串)。
    await assert.rejects(() => sha256Of(join(dir, 'no-such.bin')), /ENOENT/)
  })
})

test('.part 恰好等于目标大小:早退不发 Range;坏残卷当场删除,再点一次从头下成功(自锁回归)', async () => {
  // 回归用例(审查 C4):校验失败、或进程在 rename 前崩掉,都会留下"大小正好等于清单"的 .part。
  // 旧实现两条规则互锁:早退(不发 Range)→ 校验失败 → 保留残卷 → 又是早退,永久卡死;
  // 面板没有清残卷入口,用户连"重下"都做不到。
  const restore = installCatalog(fakeItem({ id: 'stuck', file: 'stuck.gguf' }))
  try {
    await withDir(async (dir) => {
      const store = storeFor(dir)
      const partPath = join(dir, 'stuck.gguf.part')
      // 现场:大小正好、内容错误(模拟上次校验失败 / rename 前崩溃)
      await writeFile(partPath, EVERYTHING_WRONG_SAME_LENGTH)
      await withSource((_req, res) => {
        res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
        res.end(PAYLOAD)
      }, async ({ seen }) => {
        const first = await store.download('stuck')
        // 早退要保留:断点已满时再发 `Range: bytes=<size>-` 只会换回 416,那是另一种死循环。
        assert.equal(seen.length, 0, '断点已满时不该再请求远端')
        assert.equal(first.ok, false)
        assert.match(first.error, /校验和不符/)
        // 坏残卷必须消失,否则下一轮又会走"早退 → 校验失败"
        assert.equal(await sizeOrNull(partPath), null, '校验失败后坏残卷应被删除')
        assert.equal(store.status().phase, 'failed')

        // 第二轮:残卷没了 → 真的从 0 重下(不带 Range),下完校验通过、可安装
        const second = await store.download('stuck')
        assert.equal(second.ok, true, `第二轮应从零下成功,实际: ${second.error ?? ''}`)
        assert.equal(seen.length, 1)
        assert.equal(seen[0].headers.range, undefined, '残卷删除后必须从头下载,不能带旧断点')
        assert.deepEqual(await readFile(join(dir, 'stuck.gguf')), PAYLOAD)
        assert.equal(await sizeOrNull(partPath), null)
        assert.equal(store.status().phase, 'done')
      })
    })
  } finally {
    restore()
  }
})

test('官方源连不上时自动回退镜像源,并记下实际用的那个', async () => {
  // 真实网络里 huggingface.co 会被 DNS 污染到不相干的地址(本机实测 31.13.75.5),
  // 表现为 connect ETIMEDOUT。这种失败必须**自动**换镜像,否则用户只能自己去配。
  // 安全性由清单里的 sha256 兜底:镜像给错字节,校验不会过。
  const restore = installCatalog(fakeItem({ id: 'fallback', file: 'fallback.gguf' }))
  try {
    await withDir(async (dir) => {
      const store = storeFor(dir)
      await withSource((req, res, nth) => {
        // 第一个请求 = 官方源,直接掐掉连接;第二个请求 = 镜像源,正常返回。
        if (nth === 1) { req.destroy(); return }
        res.writeHead(200)
        res.end(PAYLOAD)
      }, async ({ seen }) => {
        const result = await store.download('fallback')
        assert.equal(result.ok, true, '第二个源应当把文件下完')
        assert.ok(seen.length >= 2, '应当至少请求过两个源')
        assert.match(sent[0].url, /^https:\/\/huggingface\.co\//, '第一个源应是官方源')
        assert.match(sent[1].url, /^https:\/\/hf-mirror\.com\//, '失败后应回退到内置镜像源')
        assert.equal(store.status().source, sent[1].url, 'job.source 记下实际用到的源')
      })
    })
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// 体积上限:bytes 不只是进度条分母
// ---------------------------------------------------------------------------
test('体积上限:源超量发送 → 当场断开、删残卷、报"超过期望体积"(带期望值)', async () => {
  const TIMEOUT = Symbol('timed out')
  const item = fakeItem({ id: 'oversize', file: 'oversize.gguf' })
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      // 比清单多一个字节就触发上限;此后服务端**不再结束**响应——实现若不在超量处断开,
      // 就会一直读下去(模拟镜像/中间人灌到磁盘满)。
      const overflow = Buffer.concat([PAYLOAD, Buffer.alloc(1, 0x7f)])
      const closed = []
      await withSource((_req, res) => {
        res.on('close', () => closed.push(1))
        res.writeHead(200) // chunked:没有 Content-Length,可以一直发
        res.write(overflow)
      }, async ({ seen }) => {
        const store = storeFor(dir)
        const pending = store.download(item.id)
        // 坏实现会挂在这里;用超时把它变成一条可读的失败,而不是让整个测试进程卡死。
        const settled = await Promise.race([pending, settle(3000).then(() => TIMEOUT)])
        pending.catch(() => {}) // 超时分支由 withSource 拆 socket 收尾,别让 rejection 逃逸
        assert.notEqual(settled, TIMEOUT, '超量后必须立刻结束下载,不能等源把数据发完')
        const result = settled

        assert.equal(result.ok, false)
        // 旧实现会在"读完之后"报大小不符;这里要的是超量那一刻就判死。
        assert.match(result.error, /超过期望体积/)
        // 期望值必须写进文案:面板只有这一句,用户得知道自己要下的到底是什么大小。
        assert.match(result.error, new RegExp(`期望 ${item.bytes} 字节`))
        // 超量残卷按定义比清单大,下一次只会被当残骸删掉:留着没有意义,还占盘。
        assert.equal(await sizeOrNull(join(dir, `${item.file}.part`)), null, '超量残卷必须删除')
        assert.equal(await sizeOrNull(join(dir, item.file)), null)
        // 进度不能超过总数:面板的百分比/进度条都按 received / total 算。
        const status = store.status()
        assert.equal(status.phase, 'failed')
        assert.ok(status.received <= status.total, `received(${status.received}) 超过 total(${status.total})`)
        // 每个被请求过的源都应立刻看到连接断开,而不是等我们把它灌完。
        assert.equal(await waitFor(() => closed.length === seen.length), true, '超量时必须立刻 res.destroy() 断开源')
      })
    })
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// 镜像回 200 HTML:内容明显不对 = 这个源失败
// ---------------------------------------------------------------------------
test('镜像回 200 HTML:删残卷并换下一个源;两个源都给网页时报可读原因', async () => {
  const item = fakeItem({ id: 'html', file: 'html.gguf' })
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      // 网页通常比 605 MB 的模型短一个数量级(这里 25 字节 vs 47 字节):走"大小不符"那条路。
      // 比清单还长的网页会先撞上体积上限(见上一条用例),两者都是"这个源内容不对"。
      const html = Buffer.from('<html>mirror login</html>')
      await withSource((_req, res, nth) => {
        // 第 1 个请求 = 官方源(回网页);第 2 个 = 兜底镜像(给真字节);
        // 第 3 个起 = 两个源都回网页,用来验错误文案。
        if (nth === 1 || nth >= 3) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(html)
          return
        }
        res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
        res.end(PAYLOAD)
      }, async ({ seen }) => {
        const store = storeFor(dir)
        const result = await store.download(item.id)
        // 旧实现:第一个源 200 就被当成成功(mark 到 used、break),随后的整体大小校验失败,
        // 兜底镜像根本轮不到——这里会停在 ok:false。
        assert.equal(result.ok, true, `第一个源回网页时应继续试兜底镜像,实际:${result.error ?? ''}`)
        assert.equal(seen.length, 2, '应当先吃一次网页,再向镜像要一次')
        assert.match(sent[0].url, /^https:\/\/huggingface\.co\//)
        assert.match(sent[1].url, /^https:\/\/hf-mirror\.com\//)
        // 落盘的必须是第二个源的真字节,HTML 一个都不要。
        assert.deepEqual(await readFile(join(dir, item.file)), PAYLOAD)
        assert.equal(store.status().phase, 'done')
        // 换源前要删掉网页残卷:留着的话下一次 Range 会从 HTML 长度开始,拼出更坏的残卷。
        assert.equal(await sizeOrNull(join(dir, `${item.file}.part`)), null, '网页残卷不许留下')

        // 第二轮:两个源都回网页 → 整次失败,但原因要说清"是源给了网页"并带上源地址。
        await unlink(join(dir, item.file))
        const store2 = storeFor(dir)
        const failed = await store2.download(item.id)
        assert.equal(failed.ok, false)
        assert.match(failed.error, /大小不符/)
        assert.match(failed.error, /可能是镜像返回了网页/)
        assert.match(failed.error, /huggingface\.co/, '错误文案要带源地址,否则用户不知道该找谁')
        assert.equal(await sizeOrNull(join(dir, `${item.file}.part`)), null)
        assert.equal(store2.status().phase, 'failed')
      })
    })
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// 损坏模型:verify 判损坏后必须能真重下,不能永远 already
// ---------------------------------------------------------------------------
test('损坏重下:verify 判损坏后 download 不再 already,删文件并真的重新请求', async () => {
  const item = fakeItem({ id: 'corrupt', file: 'corrupt.gguf' })
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      // 大小与清单一致、内容全错:只比大小的 installedOf 会把它当成已安装(正是死锁现场)。
      await writeFile(join(dir, item.file), EVERYTHING_WRONG_SAME_LENGTH)
      await withSource((_req, res) => {
        res.writeHead(200, { 'Content-Length': String(PAYLOAD.length) })
        res.end(PAYLOAD)
      }, async ({ seen }) => {
        const store = storeFor(dir)
        const before = (await store.list()).find((row) => row.id === item.id)
        assert.equal(before.installed, true, '启动判定只看大小(不重算 605 MB)')
        assert.equal(before.corrupt, false)

        const verified = await store.verify(item.id)
        assert.equal(verified.ok, false)
        assert.match(verified.error, /校验和不符/)
        const marked = (await store.list()).find((row) => row.id === item.id)
        assert.equal(marked.corrupt, true, '校验失败后实例内要记成 corrupt')

        // 旧实现:installedOf 只看大小 → 这里直接 already:true,坏文件永远换不掉。
        const result = await store.download(item.id)
        assert.equal(result.ok, true, `损坏模型应重新下载,实际: ${result.error ?? ''}`)
        assert.notEqual(result.already, true, '损坏模型不许再走 already 早退')
        assert.equal(seen.length, 1, '必须真的发一次下载请求')
        assert.equal(seen[0].headers.range, undefined, '重下从头开始,不能拿损坏文件当断点')
        assert.deepEqual(await readFile(join(dir, item.file)), PAYLOAD)
        assert.equal(store.status().phase, 'done')

        // 下完 + 校验通过 → corrupt 标记清掉,否则下一次点击又会删文件重下。
        const after = (await store.list()).find((row) => row.id === item.id)
        assert.equal(after.corrupt, false)
        assert.equal((await store.download(item.id)).already, true)
      })
    })
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// 释放:热重建后旧实例的下载不能再写盘
// ---------------------------------------------------------------------------
test('dispose():在飞下载当场断开并收尾,之后不再写盘、不再接受新下载', async () => {
  const TIMEOUT = Symbol('pending did not settle')
  const item = fakeItem({ id: 'dispose', file: 'dispose.gguf' })
  const restore = installCatalog(item)
  try {
    await withDir(async (dir) => {
      const partPath = join(dir, `${item.file}.part`)
      await withSource((_req, res) => {
        res.writeHead(200) // chunked:发一小段后保持连接,模拟 605 MB 进行中
        res.write(PAYLOAD.subarray(0, 10))
      }, async ({ seen }) => {
        // 记日志:runDownload 的收尾("随实例释放中止")必须发生在 dispose 返回**之前**,
        // 否则 cleanup 已经跑完、新实例已经起来了,旧下载还在后台多跑一段。
        const logs = []
        const store = createModelStore({ cfg: {}, logger: { info: (message) => logs.push(String(message)) }, dir })
        const pending = store.download(item.id)
        assert.equal(await waitFor(() => seen.length === 1), true, '下载请求应已发出')
        assert.equal(store.status().phase, 'downloading')
        assert.equal(await waitFor(async () => ((await sizeOrNull(partPath)) ?? 0) > 0), true, '已有一小段落盘')

        // 旧实现没有 dispose → 这里直接 TypeError;就算补了"只置标记"的版本,
        // 在飞流也会继续往同一个 .part 写(热重建后两路写同一文件)。
        await store.dispose()
        // dispose 必须**等任务收尾**:返回时收尾日志已经在账上,而不是"稍后自己失败"。
        assert.ok(logs.some((message) => message.includes('随实例释放中止')), 'dispose 返回前必须等下载任务收尾')
        // 请求断开/任务收尾后,pending 必须已经落地,不能挂在那里(挂住的就是旧实现的泄漏)。
        const settled = await Promise.race([pending, settle(1000).then(() => TIMEOUT)])
        pending.catch(() => {}) // 超时分支由 withSource 拆 socket 收尾,别让 rejection 逃逸
        assert.notEqual(settled, TIMEOUT, 'dispose 必须断开在飞请求并等它收尾')
        const result = settled
        assert.equal(result.ok, false)
        assert.match(result.error, /已释放/)

        // 旧实例的状态与任务都清空:面板不会再看到一条"永远进行中"的下载。
        assert.equal(store.status(), null)
        // 释放后再等一拍:任何晚到的分片都不得再写盘(代令牌在 data 回调里也拦了一道)。
        const sizeAtDispose = await sizeOrNull(partPath)
        await settle(120)
        assert.equal(await sizeOrNull(partPath), sizeAtDispose, 'dispose 之后旧实例不得再写 .part')

        // 释放后不再接受新下载,也不该再发请求。
        const again = await store.download(item.id)
        assert.equal(again.ok, false)
        assert.match(again.error, /已释放/)
        assert.equal(seen.length, 1, '释放后不得再发出下载请求')
        assert.equal(store.cancel(), false, '没有在飞任务时 cancel 如实回 false')
        // 幂等:再释放一次不抛、也不改变任何状态。
        await store.dispose()
        assert.equal(store.status(), null)
      })
    })
  } finally {
    restore()
  }
})
