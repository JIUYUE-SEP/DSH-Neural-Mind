/**
 * `lib/runtime.js`(D19 本地推理内核安装器)与 `lib/api/runtime.js` 的三个动作。
 *
 * 测试纪律(与 test/models.test.mjs 同源):
 *
 * 1. **绝不联网**。清单由 `manifest` 参数注入 2–3 个假包,tarball 是本文件里用极简 tar
 *    写入器现造、`gzipSync` 压缩的 Buffer。默认下载器那条用例也只打到 127.0.0.1 的本地源
 *    (把 `https.get` 换成同签名的 http 客户端,HTTP 语义——302、404、Content-Length——是真的)。
 * 2. **只替换传输层**。校验、解包、跳过条目、临时目录→改名、标记文件、跳过已装包这些
 *    被测逻辑一行不换;注入的 `fetchTarball` 只负责"把某个 URL 的字节交给安装器"。
 * 3. **每条断言都要能抓到破坏**。所以读回文件内容、数 fetch 调用次数、看临时目录有没有
 *    残留、拿 `entry()` 的真实路径去 open,而不是只看 `job.phase === 'done'`。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import http from 'node:http'
import https from 'node:https'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import tls from 'node:tls'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { registerApi } from '../lib/api.js'
import { apply, Config, modelDirOf, runtimeDirOf } from '../lib/index.js'
import { createRuntimeInstaller } from '../lib/runtime.js'
import { createFakeCtx, waitFor } from './helpers.mjs'
import { PLUGIN_STORAGE_DOMAINS } from '../lib/data-home.js'

const RUNTIME = 'node-llama-cpp'
const quiet = { info: () => {} }
/**
 * 测试宿主的平台键。注入它是为了让这些用例在 macOS / Linux 上跑同样是"平台一致":
 * 被测的是安装逻辑,不是"跑测试的机器恰好是 Windows";平台判据本身由专门用例注入 linux 覆盖。
 */
const HOST = 'win32-x64'

// ---------------------------------------------------------------------------
// 极简 tar 写入器(与 test/untar.test.mjs 同一路子;这里不需要 pax——假包名都很短)
// ---------------------------------------------------------------------------

const BLOCK = 512
const octalField = (value, width) => `${Math.max(0, Math.trunc(value)).toString(8).padStart(width - 1, '0')}\0`

function header({ name = '', size = 0, type = '0', mode = 0o644 } = {}) {
  const block = Buffer.alloc(BLOCK)
  Buffer.from(String(name), 'utf8').subarray(0, 100).copy(block, 0)
  block.write(octalField(mode, 8), 100, 8, 'latin1')
  block.write(octalField(0, 8), 108, 8, 'latin1')
  block.write(octalField(0, 8), 116, 8, 'latin1')
  block.write(octalField(size, 12), 124, 12, 'latin1')
  block.write(octalField(0, 12), 136, 12, 'latin1')
  block.write('        ', 148, 8, 'latin1')
  block.write(String(type).slice(0, 1), 156, 1, 'latin1')
  block.write('ustar\0', 257, 6, 'latin1')
  block.write('00', 263, 2, 'latin1')
  let sum = 0
  for (const byte of block) sum += byte
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'latin1')
  return block
}

const padToBlock = (buffer) => {
  const rest = buffer.length % BLOCK
  return rest === 0 ? buffer : Buffer.concat([buffer, Buffer.alloc(BLOCK - rest)])
}

function tar(entries) {
  const blocks = []
  for (const entry of entries) {
    const data = Buffer.from(entry.data ?? '', 'utf8')
    blocks.push(header({ name: entry.name, size: data.length, type: entry.type ?? '0', mode: entry.mode }))
    if (data.length > 0) blocks.push(padToBlock(data))
  }
  blocks.push(Buffer.alloc(BLOCK * 2))
  return Buffer.concat(blocks)
}

// ---------------------------------------------------------------------------
// 假包 / 假清单 / 假下载器
// ---------------------------------------------------------------------------

const sha512Integrity = (buffer) => `sha512-${createHash('sha512').update(buffer).digest('base64')}`

/**
 * 造一个 npm tarball:条目都带 `package/` 前缀(真 tarball 就是这样)。
 * `files` 是 `[路径, 内容]`;`entries` 用来塞畸形/恶意条目(名字不做任何清洗)。
 */
function makePackage({ name, version = '1.0.0', path, files = [], entries = [], integrity } = {}) {
  const buffer = gzipSync(tar([
    { name: 'package/package.json', data: JSON.stringify({ name, version }) },
    ...files.map(([path, data]) => ({ name: `package/${path}`, data })),
    ...entries,
  ]))
  return {
    name,
    // 嵌套包:清单用 `path` 记安装位置,缺省就是包名(与生产清单口径一致)
    path: path ?? name,
    version,
    buffer,
    tarball: `https://registry.test/${name.replace('/', '/-/')}-${version}.tgz`,
    integrity: integrity ?? sha512Integrity(buffer),
  }
}

/** 小清单:平台/版本对齐 `status()` 的返回,包数=注入的假包数(真实 76 包清单绝不进单测)。 */
function manifestOf(packages) {
  return {
    platform: 'win32-x64',
    runtime: RUNTIME,
    version: '0.0.0-test',
    packageCount: packages.length,
    packages: packages.map((pkg) => ({
      path: pkg.path ?? pkg.name,
      name: pkg.name,
      version: pkg.version,
      tarball: pkg.tarball,
      integrity: pkg.integrity,
      unpackedSize: pkg.buffer.length,
    })),
  }
}

/** 记录调用的下载器:URL → 造好的 tarball;没登记的 URL 直接失败(证明实现没乱发请求)。 */
function fetcherFor(packages) {
  const byUrl = new Map(packages.map((pkg) => [pkg.tarball, pkg.buffer]))
  const calls = []
  const fetchTarball = async (url) => {
    calls.push(url)
    const buffer = byUrl.get(url)
    if (buffer === undefined) throw new Error(`测试没有这个 URL 的 tarball: ${url}`)
    return buffer
  }
  return { fetchTarball, calls }
}

function installerFor(dir, packages, source = fetcherFor(packages), extra = {}) {
  const installer = createRuntimeInstaller({
    cfg: {},
    logger: quiet,
    dir,
    fetchTarball: source.fetchTarball,
    manifest: manifestOf(packages),
    hostPlatform: HOST,
    ...extra,
  })
  return { installer, calls: source.calls }
}

async function withDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-runtime-test-'))
  try {
    return await fn(dir)
  } finally {
    // 后台任务在失败用例里可能还在收尾:Windows 上删占用目录会 EPERM,给几次重试。
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}

/** 等到安装任务进终态;没等到就把最后相位打出来(不然只看到一句 assert.equal 失败)。 */
async function waitJob(installer, timeoutMs = 8000) {
  const finished = await waitFor(
    () => {
      const job = installer.status().job
      return job !== null && (job.phase === 'done' || job.phase === 'failed')
    },
    { timeoutMs },
  )
  assert.equal(finished, true, `安装没有在 ${timeoutMs}ms 内结束(当前相位:${installer.status().job?.phase ?? 'none'})`)
  return installer.status().job
}

/** 安装目录下的所有条目(相对路径),用来断言"跳过的没写、临时目录没残留"。 */
const listTree = (dir) => readdir(dir, { recursive: true })

const entryPathOf = (dir) => join(dir, 'node_modules', RUNTIME, 'dist', 'index.js')
/** 安装锁的位置与内容口径与 `lib/runtime.js` 的 `LOCK` 常量一致。 */
const lockPathOf = (dir) => join(dir, '.installing.json')

// ---------------------------------------------------------------------------
// 正常安装
// ---------------------------------------------------------------------------

test('正常安装:后台跑完、entry 指向真实文件、跳过运行不需要的大文件、写 .installed.json', async () => {
  const runtimePkg = makePackage({
    name: RUNTIME,
    version: '1.0.0',
    files: [
      ['dist/index.js', 'export const marker = "runtime-entry"\n'],
      ['dist/vendor.js', 'export const vendor = true\n'],
      // 这两个是 node-llama-cpp 里 35 MB 的后处理资源,运行不需要 → 解包时跳过
      ['llama/gitRelease.bundle', Buffer.alloc(2048, 0x42)],
      ['llama/templates/tmpl.txt', 'template'],
      ['llama/templates/nested/x.txt', 'nested template'],
    ],
  })
  const helperPkg = makePackage({
    name: '@fake/helper',
    version: '2.3.4',
    files: [['index.js', 'module.exports = 1\n']],
  })
  const packages = [runtimePkg, helperPkg]

  await withDir(async (dir) => {
    const { installer, calls } = installerFor(dir, packages)
    // 未安装:干净空态(不是"失败",也不是"正在装")
    const initial = installer.status()
    assert.equal(initial.job, null)
    assert.equal(initial.installed, false)
    assert.equal(initial.entry, null)
    assert.equal(installer.entry(), null)
    assert.equal(initial.platform, 'win32-x64')
    // 平台判据:清单平台与宿主键一致才是"能装";面板靠这两个字段决定给不给安装按钮。
    assert.equal(initial.hostPlatform, HOST)
    assert.equal(initial.supported, true)
    assert.equal(initial.version, '0.0.0-test')
    assert.equal(initial.dir, dir)

    assert.deepEqual(installer.install(), { started: true })
    // install() 必须**同步**就把 job 立起来:调用方/面板在这一刻轮询不能看到 null。
    assert.equal(installer.status().job.phase, 'downloading')
    assert.equal(installer.status().job.total, 2)
    assert.equal(installer.status().job.done, 0)

    const job = await waitJob(installer)
    assert.equal(job.phase, 'done')
    assert.equal(job.error, '')
    assert.equal(job.done, 2, 'done/total 是包数,不是字节数')
    assert.equal(job.total, 2)
    // bytes 是下载到的 tarball 字节数(两个包之和):注入下载器没报进度时按 Buffer 长度补记。
    assert.equal(job.bytes, runtimePkg.buffer.length + helperPkg.buffer.length)

    const status = installer.status()
    assert.equal(status.installed, true)
    const entry = installer.entry()
    assert.equal(entry, entryPathOf(dir))
    assert.equal(status.entry, entry)
    // 入口文件的内容必须真落盘(只看"文件存在"会放过写空文件/写错位置的实现)
    assert.equal(await readFile(entry, 'utf8'), 'export const marker = "runtime-entry"\n')
    assert.equal(
      await readFile(join(dir, 'node_modules', '@fake', 'helper', 'index.js'), 'utf8'),
      'module.exports = 1\n',
    )

    // 跳过的条目:文件与空目录都不该出现(省 ~36 MB 的实际位置就在这)
    assert.equal(existsSync(join(dir, 'node_modules', RUNTIME, 'llama', 'gitRelease.bundle')), false)
    assert.equal(existsSync(join(dir, 'node_modules', RUNTIME, 'llama', 'templates')), false)
    // 临时目录不留残留(改名成功之后必须消失)
    assert.deepEqual((await listTree(join(dir, 'node_modules'))).filter((name) => name.includes('.tmp-')), [])

    // 安装标记:版本/平台/包数三项都要写对——entry() 靠它判断"装完了";
    // digest 是清单 `path@version` 的摘要,清单变一条就不该再认这份标记。
    const marker = JSON.parse(await readFile(join(dir, '.installed.json'), 'utf8'))
    assert.equal(marker.version, '0.0.0-test')
    assert.equal(marker.platform, 'win32-x64')
    assert.equal(marker.packages, 2)
    assert.match(marker.digest, /^[0-9a-f]{64}$/)
    assert.match(marker.at, /^\d{4}-\d{2}-\d{2}T/)

    // 每个 URL 只请求一次(重复下载会在这里露出来)
    assert.deepEqual([...calls].sort(), packages.map((pkg) => pkg.tarball).sort())
  })
})

test('并发:两个包同时下(不是串行),第二次 install() 回 busy,安装中 remove() 被拒', async () => {
  const first = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  const second = makePackage({ name: '@fake/helper', version: '1.0.0', files: [['index.js', 'helper']] })
  const packages = [first, second]

  await withDir(async (dir) => {
    let release = null
    const gate = new Promise((resolve) => { release = resolve })
    const calls = []
    const fetchTarball = async (url) => {
      // 先记"请求已发出"再等闸门:并发度断言看的是同时有几个请求在飞。
      calls.push(url)
      await gate
      const pkg = packages.find((one) => one.tarball === url)
      if (pkg === undefined) throw new Error(`测试没有这个 URL 的 tarball: ${url}`)
      return pkg.buffer
    }
    const installer = createRuntimeInstaller({ cfg: {}, logger: quiet, dir, fetchTarball, manifest: manifestOf(packages), hostPlatform: HOST })

    assert.deepEqual(installer.install(), { started: true })
    // 并发度必须是 2:两个包的请求同时在飞(gate 还没放行),不是排队一个一个来。
    assert.equal(await waitFor(() => calls.length === 2), true, '并发 2 时两个包的请求应同时在飞')
    assert.equal(installer.status().job.done, 0)

    // 同一实例重复点击:如实回 busy,不能启动第二份(两个写同一目录会互相踩)
    assert.deepEqual(installer.install(), { started: false, reason: 'busy' })
    // 安装中删目录会被后台重新建出来,所以必须拒绝
    const refused = await installer.remove()
    assert.equal(refused.ok, false)
    assert.match(refused.error, /安装正在进行中/)
    assert.equal(existsSync(dir), true)

    release()
    const job = await waitJob(installer)
    assert.equal(job.phase, 'done')
    assert.equal(calls.length, 2, 'busy 的那次点击不该产生额外请求')

    // 装完再移除:目录整个消失、状态回到未安装、job 清空
    assert.deepEqual(await installer.remove(), { ok: true, removed: true })
    assert.equal(installer.status().installed, false)
    assert.equal(installer.entry(), null)
    assert.equal(installer.status().job, null)
    assert.equal(existsSync(dir), false)
    // 再点移除:如实回 removed:false(不是报错)
    assert.deepEqual(await installer.remove(), { ok: true, removed: false })
  })
})

// ---------------------------------------------------------------------------
// 宿主平台判据(A3):清单只有 win32-x64 的原生包,别的平台上装了也跑不起来
// ---------------------------------------------------------------------------

test('平台不匹配:install() 直接拒绝——不下包、不写标记、不造假的进行中任务', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  await withDir(async (dir) => {
    const source = fetcherFor([runtimePkg])
    const installer = createRuntimeInstaller({
      cfg: {},
      logger: quiet,
      dir,
      fetchTarball: source.fetchTarball,
      manifest: manifestOf([runtimePkg]),
      hostPlatform: 'linux-x64',
    })
    const before = installer.status()
    assert.equal(before.platform, 'win32-x64')
    assert.equal(before.hostPlatform, 'linux-x64')
    assert.equal(before.supported, false)
    assert.equal(before.job, null)

    // 文案按"清单平台 + 当前平台"拼:用户要知道这是"这个内核只有 Windows 版",
    // 而不是一个内部类名(NoBinaryFoundError)。
    assert.deepEqual(installer.install(), {
      started: false,
      reason: 'platform-mismatch',
      error: '本版本只提供 Windows x64 推理内核(当前 linux-x64)',
    })
    assert.equal(source.calls.length, 0, '平台不匹配时一个 tarball 都不该下')
    assert.equal(existsSync(join(dir, '.installed.json')), false, '拒绝安装不许写完成标记')
    assert.equal(existsSync(join(dir, 'node_modules')), false, '连 node_modules 都不该建')
    assert.equal(installer.status().job, null, '拒绝安装不该留下一个假的进行中任务')
    assert.equal(installer.status().installed, false)
    assert.equal(installer.entry(), null)
  })
})

test('平台支持:hostPlatform 缺省取真实宿主键,平台一致时才轮到"清单不可用"', async () => {
  await withDir(async (dir) => {
    const host = `${process.platform}-${process.arch}`
    const manifest = { platform: host, runtime: RUNTIME, version: '0.0.0-test', packages: [] }
    const installer = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball: async () => Buffer.alloc(0), manifest,
    })
    assert.equal(installer.status().hostPlatform, host)
    assert.equal(installer.status().supported, true)
    // 平台对上了也不能拿空清单假装能装:仍走 no-manifest
    assert.equal(installer.install().reason, 'no-manifest')
  })
})

// ---------------------------------------------------------------------------
// 校验与失败
// ---------------------------------------------------------------------------

test('sha512 不符:job 失败(带包名)、坏包一个文件都不落盘、不写标记、入口不可用', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  // 清单里的 integrity 与真 tarball 对不上(模拟被掉包/清单写错)
  const badPkg = makePackage({
    name: '@fake/bad',
    version: '1.0.0',
    files: [['index.js', 'bad']],
    integrity: sha512Integrity(Buffer.from('another tarball entirely')),
  })
  const packages = [runtimePkg, badPkg]

  await withDir(async (dir) => {
    const { installer } = installerFor(dir, packages)
    assert.deepEqual(installer.install(), { started: true })
    const job = await waitJob(installer)
    assert.equal(job.phase, 'failed')
    assert.match(job.error, /@fake\/bad@1\.0\.0/, '失败原因必须带包名,否则 65 个包里不知道是哪个')
    assert.match(job.error, /校验和不符/)

    // 校验发生在解包之前 → 坏包的目录连建都不该建
    assert.equal(existsSync(join(dir, 'node_modules', '@fake')), false)
    // 没装完就不许写标记;没有标记 → entry()/installed 一律 false(哪怕 runtime 包已解开)
    assert.equal(existsSync(join(dir, '.installed.json')), false)
    assert.equal(installer.status().installed, false)
    assert.equal(installer.entry(), null)
  })
})

test('失败重试:已解开的包留盘但不冒充已装;重试只补缺的包,成功后才写标记', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  const helperPkg = makePackage({ name: '@fake/helper', version: '1.0.0', files: [['index.js', 'helper']] })
  const brokenPkg = makePackage({ name: '@fake/broken', version: '1.0.0', files: [['index.js', 'broken']] })
  const packages = [runtimePkg, helperPkg, brokenPkg]

  await withDir(async (dir) => {
    // 坏包等用例放行后再失败:这样"两个好包已解开、安装还没完成"是确定状态,不是时序赌博。
    let release = null
    const gate = new Promise((resolve) => { release = resolve })
    const source = fetcherFor(packages)
    const fetchTarball = async (url, onBytes) => {
      if (url === brokenPkg.tarball) {
        await gate
        throw new Error('模拟断网')
      }
      return await source.fetchTarball(url, onBytes)
    }
    const installer = createRuntimeInstaller({ cfg: {}, logger: quiet, dir, fetchTarball, manifest: manifestOf(packages), hostPlatform: HOST })
    assert.deepEqual(installer.install(), { started: true })

    // 两个好包都解开之后(并发 2:第二个 worker 拿 helper,第一个拿 runtime,之后才轮到坏包)
    assert.equal(
      await waitFor(() => existsSync(entryPathOf(dir)) && existsSync(join(dir, 'node_modules', '@fake', 'helper', 'index.js'))),
      true,
      '两个好包应在前台被放行之前解开',
    )
    // 关键语义:包解开了、但安装没完成 → 不能报"已安装",否则 import 时缺依赖直接炸
    assert.equal(installer.status().installed, false)
    assert.equal(installer.entry(), null)
    assert.equal(installer.status().job.done, 2)
    assert.equal(existsSync(join(dir, '.installed.json')), false)

    release()
    const failed = await waitJob(installer)
    assert.equal(failed.phase, 'failed')
    assert.match(failed.error, /@fake\/broken@1\.0\.0/)
    assert.match(failed.error, /模拟断网/)
    // 已解开的包留在磁盘 —— 断点续装的前提就是它
    assert.equal(await readFile(join(dir, 'node_modules', '@fake', 'helper', 'index.js'), 'utf8'), 'helper')

    // 重试:两个好包按"package.json 版本一致"跳过,只补坏包
    const retrySource = fetcherFor(packages)
    const retry = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball: retrySource.fetchTarball, manifest: manifestOf(packages), hostPlatform: HOST,
    })
    assert.deepEqual(retry.install(), { started: true })
    const done = await waitJob(retry)
    assert.equal(done.phase, 'done')
    assert.deepEqual(retrySource.calls, [brokenPkg.tarball], '重试不该重新下载已装好的包')
    assert.equal(retry.status().installed, true)
    assert.equal(await readFile(retry.entry(), 'utf8'), 'entry')
  })
})

test('重复安装:全部包都已在盘上 → 一次下载都不发,状态机仍然走完并回 done', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  const helperPkg = makePackage({ name: '@fake/helper', version: '1.0.0', files: [['index.js', 'helper']] })
  const packages = [runtimePkg, helperPkg]

  await withDir(async (dir) => {
    const { installer, calls } = installerFor(dir, packages)
    installer.install()
    assert.equal((await waitJob(installer)).phase, 'done')
    assert.equal(calls.length, 2)
    const installedAt = (await readFile(join(dir, '.installed.json'), 'utf8'))

    // 再点一次安装:不是 busy、也不是假成功——后台跑一遍跳过判定,跳过的包算进 done。
    assert.deepEqual(installer.install(), { started: true })
    const again = await waitJob(installer)
    assert.equal(again.phase, 'done')
    assert.equal(again.done, 2)
    assert.equal(calls.length, 2, '重复安装不该再下载任何包')
    assert.equal(installer.status().installed, true)
    // 标记被重写(时间戳可以变),但入口仍然指向同一个真实文件
    assert.equal(installer.entry(), entryPathOf(dir))
    assert.equal(await readFile(installer.entry(), 'utf8'), 'entry')
    assert.match(installedAt, /"packages": 2/)
  })
})

// ---------------------------------------------------------------------------
// 嵌套包(A4):父包整目录改名会删掉已落盘的子包——顺序 / 跳过判定 / 完成判据三处都要对
// ---------------------------------------------------------------------------

/**
 * 一个父包 + 一个落在它 `node_modules` 里的子包(与真实清单的 cross-spawn / isexe 同形),
 * 外加运行时入口包:只有入口文件在,`status().installed` 才有意义(判据要求两者都在)。
 */
function nestedPackages({ parentVersion = '7.0.6' } = {}) {
  const runtime = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  const parent = makePackage({
    name: 'cross-spawn',
    path: 'cross-spawn',
    version: parentVersion,
    files: [['index.js', 'parent']],
  })
  const child = makePackage({
    name: 'isexe',
    path: 'cross-spawn/node_modules/isexe',
    version: '2.0.0',
    files: [['index.js', 'child']],
  })
  return { runtime, parent, child }
}

const childDirOf = (dir) => join(dir, 'node_modules', 'cross-spawn', 'node_modules', 'isexe')

test('嵌套包同批:父包改名晚于子包落盘也不会删掉子包,完成标记只在全量校验通过后写', async () => {
  const { runtime, parent, child } = nestedPackages()
  const packages = [runtime, parent, child]

  await withDir(async (dir) => {
    let releaseParent = null
    const gate = new Promise((resolve) => { releaseParent = resolve })
    const calls = []
    const byUrl = new Map(packages.map((pkg) => [pkg.tarball, pkg.buffer]))
    const fetchTarball = async (url) => {
      calls.push(url)
      // 父包的 tarball 卡在闸门上:子包会先落盘(旧实现就是这么丢掉子包的)。
      if (url === parent.tarball) {
        await gate
        return parent.buffer
      }
      const buffer = byUrl.get(url)
      if (buffer === undefined) throw new Error(`测试没有这个 URL 的 tarball: ${url}`)
      return buffer
    }
    const installer = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball, manifest: manifestOf(packages), hostPlatform: HOST,
    })
    assert.deepEqual(installer.install(), { started: true })
    // 旧实现:子包与父包同批,子包几毫秒就落盘 → 这里立刻命中,随后父包 rm -rf 掉它。
    // 新实现:子包要等父包这一层装完才开始,所以这里会等到超时再放行父包。
    await waitFor(() => existsSync(childDirOf(dir)), { timeoutMs: 600 })
    releaseParent()

    const job = await waitJob(installer)
    assert.equal(job.phase, 'done')
    assert.equal(existsSync(childDirOf(dir)), true, '父包整目录改名后,子包目录必须还在')
    const childMeta = JSON.parse(await readFile(join(childDirOf(dir), 'package.json'), 'utf8'))
    assert.equal(childMeta.version, '2.0.0')
    assert.equal(existsSync(join(dir, '.installed.json')), true, '全量校验通过后才写完成标记')
    assert.equal(installer.status().installed, true)
    assert.deepEqual([...calls].sort(), packages.map((pkg) => pkg.tarball).sort())
  })
})

test('升级路径:父包升版、子包版本不变 → 子包跟着重装,装完依赖齐全', async () => {
  await withDir(async (dir) => {
    const first = nestedPackages()
    const firstInstaller = installerFor(dir, [first.runtime, first.parent, first.child])
    firstInstaller.installer.install()
    assert.equal((await waitJob(firstInstaller.installer)).phase, 'done')
    assert.equal(JSON.parse(await readFile(join(childDirOf(dir), 'package.json'), 'utf8')).version, '2.0.0')

    // 父包换版本、子包保持原版本:启动时的跳过快照会把子包判成"已装",
    // 而父包重装会 rm -rf 整个 cross-spawn——旧实现从此少一个依赖却仍写"装完了"。
    const next = nestedPackages({ parentVersion: '7.0.7' })
    const packages = [next.runtime, next.parent, next.child]
    const source = fetcherFor(packages)
    const installer = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball: source.fetchTarball, manifest: manifestOf(packages), hostPlatform: HOST,
    })
    // 清单里有一条 path@version 变了,旧标记就不能再冒充"已安装"
    assert.equal(installer.status().installed, false)
    assert.deepEqual(installer.install(), { started: true })
    const job = await waitJob(installer)
    assert.equal(job.phase, 'done')
    assert.deepEqual(
      [...source.calls].sort(),
      [next.parent.tarball, next.child.tarball].sort(),
      '父包重装时子包必须跟着重装,不能沿用启动时的跳过快照',
    )
    assert.equal(JSON.parse(await readFile(join(childDirOf(dir), 'package.json'), 'utf8')).version, '2.0.0')
    assert.equal(installer.status().installed, true)
    assert.equal(installer.entry(), entryPathOf(dir))
  })
})

test('完整性:删掉一个中间包目录 → status().installed 立刻变 false(不是只查入口)', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  const helperPkg = makePackage({ name: '@fake/helper', version: '1.0.0', files: [['index.js', 'helper']] })
  const packages = [runtimePkg, helperPkg]

  await withDir(async (dir) => {
    const { installer } = installerFor(dir, packages)
    installer.install()
    assert.equal((await waitJob(installer)).phase, 'done')
    assert.equal(installer.status().installed, true)

    // 中间包(非入口)目录被删:marker 没变、入口文件还在,旧实现照样报"已安装",
    // 直到 import 时才 ERR_MODULE_NOT_FOUND。完整性判据必须逐条看清单里的 path。
    await rm(join(dir, 'node_modules', '@fake', 'helper'), { recursive: true, force: true })
    assert.equal(installer.status().installed, false)
    assert.equal(installer.status().entry, null)
    assert.equal(installer.entry(), null)
  })
})

test('入口文件缺失:直接重试会重装入口包并恢复 installed(不用先卸载)', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  const helperPkg = makePackage({ name: '@fake/helper', version: '1.0.0', files: [['index.js', 'helper']] })
  const packages = [runtimePkg, helperPkg]

  await withDir(async (dir) => {
    const { installer, calls } = installerFor(dir, packages)
    installer.install()
    assert.equal((await waitJob(installer)).phase, 'done')
    assert.equal(installer.status().installed, true)
    assert.equal(calls.length, 2)

    // 入口被删(升级脚本/清理工具/杀软都可能):marker 与包目录都没动,但 import 必然失败。
    await rm(entryPathOf(dir), { force: true })
    assert.equal(installer.status().installed, false, '入口没了就不许报"已安装"')
    assert.equal(installer.status().entry, null)
    assert.equal(installer.entry(), null)

    // 关键:直接点重试就能修好。旧实现按 package.json 版本把入口包也跳过——一次下载都不发、
    // marker 照写,面板永远停在 stopped 态("点重试重新安装"点了也没用)。
    assert.deepEqual(installer.install(), { started: true })
    const job = await waitJob(installer)
    assert.equal(job.phase, 'done')
    assert.equal(calls.length, 3, '入口包必须重新下载(其余包照旧跳过)')
    assert.equal(calls[2], runtimePkg.tarball)
    assert.equal(calls.filter((url) => url === helperPkg.tarball).length, 1, '没坏的包不陪着重下')
    assert.equal(installer.status().installed, true)
    assert.equal(await readFile(installer.entry(), 'utf8'), 'entry')
  })
})

test('包身份:目录里 package.json 的 name 不符 → status 未安装,重试只重装该包', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  const helperPkg = makePackage({ name: '@fake/helper', version: '1.0.0', files: [['index.js', 'helper']] })
  const packages = [runtimePkg, helperPkg]

  await withDir(async (dir) => {
    const { installer, calls } = installerFor(dir, packages)
    installer.install()
    assert.equal((await waitJob(installer)).phase, 'done')
    assert.equal(installer.status().installed, true)

    // 同名目录里换成另一个包(name 变、version 不变):旧实现只比 version,会一直报"已安装",
    // 重试也把这一条跳过——import 时才发现导出对不上。
    const helperMeta = join(dir, 'node_modules', '@fake', 'helper', 'package.json')
    await writeFile(helperMeta, JSON.stringify({ name: '@fake/imposter', version: '1.0.0' }))
    assert.equal(installer.status().installed, false)
    assert.equal(installer.entry(), null)

    assert.deepEqual(installer.install(), { started: true })
    assert.equal((await waitJob(installer)).phase, 'done')
    assert.deepEqual(calls.slice(2), [helperPkg.tarball], '只重装名字不符的那一个包')
    assert.equal(JSON.parse(await readFile(helperMeta, 'utf8')).name, '@fake/helper')
    assert.equal(installer.status().installed, true)
    assert.equal(await readFile(installer.entry(), 'utf8'), 'entry')
  })
})

test('落地身份:清单 name 与 tarball 内 package.json 的 name 不一致 → 拒绝落地', async () => {
  const real = makePackage({ name: '@fake/real', version: '1.0.0', files: [['index.js', 'real']] })
  // 清单说这个位置装 @fake/liar,内容却是 @fake/real(version 一样——只比版本的旧实现会放行)。
  const liar = { ...real, name: '@fake/liar', path: '@fake/liar' }

  await withDir(async (dir) => {
    const { installer } = installerFor(dir, [liar])
    installer.install()
    const job = await waitJob(installer)
    assert.equal(job.phase, 'failed')
    assert.match(job.error, /@fake\/liar@1\.0\.0/)
    assert.match(job.error, /包名是 @fake\/real/)
    assert.equal(existsSync(join(dir, 'node_modules', '@fake', 'liar')), false)
    assert.equal(existsSync(join(dir, 'node_modules', '@fake', 'real')), false, '不能按 tarball 里的名字落盘')
    assert.equal(existsSync(join(dir, '.installed.json')), false)
    assert.equal(installer.status().installed, false)
    // 临时目录不能残留(拒绝发生在改名之前,临时目录由 catch 清掉)
    assert.deepEqual((await listTree(join(dir, 'node_modules'))).filter((name) => name.includes('.tmp-')), [])
  })
})

test('旧标记(没有清单摘要):按"需要重装"处理、不崩;重装一次补上摘要', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  const helperPkg = makePackage({ name: '@fake/helper', version: '1.0.0', files: [['index.js', 'helper']] })
  const packages = [runtimePkg, helperPkg]
  const markerPath = (dir) => join(dir, '.installed.json')

  await withDir(async (dir) => {
    const { installer } = installerFor(dir, packages)
    installer.install()
    assert.equal((await waitJob(installer)).phase, 'done')
    const current = JSON.parse(await readFile(markerPath(dir), 'utf8'))
    assert.match(current.digest, /^[0-9a-f]{64}$/)

    // 0.7.0 之前的标记只有版本/平台/包数;读侧不能拿"入口文件在"冒充完整。
    const { digest: _digest, ...legacy } = current
    await writeFile(markerPath(dir), `${JSON.stringify(legacy, null, 2)}\n`)
    assert.equal(installer.status().installed, false, '没有摘要的旧标记按"需要重装"处理')
    assert.equal(installer.entry(), null)

    // 再点一次安装:包都在盘上 → 不下载,但会重新写出一份带摘要的标记(自愈,不要求用户删目录)。
    assert.deepEqual(installer.install(), { started: true })
    assert.equal((await waitJob(installer)).phase, 'done')
    assert.equal(installer.status().installed, true)
    assert.match(JSON.parse(await readFile(markerPath(dir), 'utf8')).digest, /^[0-9a-f]{64}$/)
  })
})

test('写标记前全量复核:收尾时依赖目录缺失或版本不对 → 不写标记、failed 并点名', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  const helperPkg = makePackage({ name: '@fake/helper', version: '1.0.0', files: [['index.js', 'helper']] })
  // 子包在第二层:取它的 tarball 时第一层已经全部落盘,可以稳定地制造"收尾时目录变了"。
  const child = makePackage({ name: 'isexe', path: 'restore-cursor/node_modules/isexe', version: '2.0.0', files: [['index.js', 'child']] })
  const packages = [runtimePkg, helperPkg, child]

  await withDir(async (dir) => {
    const source = fetcherFor(packages)
    const fetchTarball = async (url, onBytes) => {
      if (url === child.tarball) {
        // 模拟收尾前外部把依赖目录删了 / 改了(杀软隔离、用户清理、另一个包管理器):
        // 每个包自己都"装成功"了,只有全量回扫能发现。
        await rm(join(dir, 'node_modules', '@fake', 'helper'), { recursive: true, force: true })
        await writeFile(
          join(dir, 'node_modules', RUNTIME, 'package.json'),
          JSON.stringify({ name: RUNTIME, version: '9.9.9' }),
        )
      }
      return source.fetchTarball(url, onBytes)
    }
    const installer = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball, manifest: manifestOf(packages), hostPlatform: HOST,
    })
    installer.install()
    const job = await waitJob(installer)
    assert.equal(job.phase, 'failed')
    assert.match(job.error, /安装不完整/)
    assert.match(job.error, /@fake\/helper 缺失/)
    assert.match(job.error, /node-llama-cpp 版本是 9\.9\.9,应为 1\.0\.0/)
    assert.equal(existsSync(join(dir, '.installed.json')), false, '依赖不全就不许写完成标记')
    assert.equal(installer.status().installed, false)
    assert.equal(installer.entry(), null)
  })
})

// ---------------------------------------------------------------------------
// 清单与恶意输入
// ---------------------------------------------------------------------------

test('清单不可用:install() 回 no-manifest,不造一个假的"进行中"任务', async () => {
  await withDir(async (dir) => {
    const installer = createRuntimeInstaller({
      cfg: {},
      logger: quiet,
      dir,
      fetchTarball: async () => Buffer.alloc(0),
      manifest: { platform: '', runtime: RUNTIME, version: '', packages: [] },
      hostPlatform: HOST,
    })
    assert.equal(installer.status().job, null)
    const result = installer.install()
    assert.equal(result.started, false)
    assert.equal(result.reason, 'no-manifest')
    assert.match(result.error, /清单不可用/)
    assert.equal(installer.status().job, null, '没有可装的包就不该留下一个假的进行中任务')
  })
})

test('恶意清单:包名带 ../ → 拒绝安装,不会写出安装目录', async () => {
  const evilPkg = makePackage({ name: '../evil', version: '1.0.0', files: [['index.js', 'evil']] })
  await withDir(async (dir) => {
    const { installer } = installerFor(dir, [evilPkg])
    installer.install()
    const job = await waitJob(installer)
    assert.equal(job.phase, 'failed')
    assert.match(job.error, /包名不合法/)
    // 名字里的 `..` 不能变成"node_modules 上一级"的写入口
    assert.equal(existsSync(join(dir, 'evil')), false)
    assert.equal(existsSync(join(dirname(dir), 'evil')), false)
    assert.equal(installer.status().installed, false)
  })
})

test('恶意 tar 条目:../、盘符路径被丢弃,合法文件照装,安装目录外没有落盘', async () => {
  const runtimePkg = makePackage({
    name: RUNTIME,
    version: '1.0.0',
    files: [['dist/index.js', 'entry']],
    entries: [
      { name: '../escape-one.txt', data: 'x' },
      { name: 'package/../../escape-two.txt', data: 'x' },
      { name: 'C:/escape-three.txt', data: 'x' },
    ],
  })
  await withDir(async (dir) => {
    const { installer } = installerFor(dir, [runtimePkg])
    installer.install()
    const job = await waitJob(installer)
    assert.equal(job.phase, 'done', '恶意条目被跳过,不该让整个安装失败')
    assert.equal(installer.status().installed, true)
    // 安装目录里没有任何 escape* 文件,temp 也不残留
    const tree = await listTree(dir)
    assert.equal(tree.some((name) => /escape/.test(name)), false, `安装目录里出现了逃逸条目: ${tree.join(', ')}`)
    assert.equal(tree.some((name) => name.includes('.tmp-')), false)
    // 目录外更不该有
    for (const name of ['escape-one.txt', 'escape-two.txt', 'escape-three.txt']) {
      assert.equal(existsSync(join(dirname(dir), name)), false)
      assert.equal(existsSync(join(dir, name)), false)
    }
    assert.equal(await readFile(installer.entry(), 'utf8'), 'entry')
  })
})

// ---------------------------------------------------------------------------
// 安装锁与 dispose:同一份目录只能有一个写者,旧代不能在新代开始后继续写
// ---------------------------------------------------------------------------

test('安装锁:另一进程持锁时 install() 回 busy、不下包、不能移除;心跳过期可接管', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })

  await withDir(async (dir) => {
    const source = fetcherFor([runtimePkg])
    const installer = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball: source.fetchTarball, manifest: manifestOf([runtimePkg]), hostPlatform: HOST,
    })
    const fresh = { pid: 999999, token: 'other-process', startedAt: new Date().toISOString(), at: new Date().toISOString() }
    await writeFile(lockPathOf(dir), JSON.stringify(fresh))

    // 另一个进程(或另一个 DSH 实例)正拿着未过期的锁:不能装作"已开始",也不能下任何包。
    assert.deepEqual(installer.install(), { started: false, reason: 'busy', error: '另一个安装进程正在进行' })
    assert.equal(source.calls.length, 0, '持锁时一个 tarball 都不该下')
    assert.equal(installer.status().job, null, '被锁挡住不是一次"失败的安装",不造 job')
    assert.equal(existsSync(join(dir, 'node_modules')), false)
    // 另一个进程正在装:删目录会让它"删了又长回来",必须一起挡住
    const refused = await installer.remove()
    assert.equal(refused.ok, false)
    assert.match(refused.error, /另一个安装进程/)
    assert.equal(existsSync(lockPathOf(dir)), true, '拒绝移除时不能顺手动别人的锁')

    // 进程崩溃留下的残留锁:心跳过期 → 接管,装完把锁删掉(自愈,用户不用手删文件)
    await writeFile(lockPathOf(dir), JSON.stringify({ ...fresh, at: new Date(Date.now() - 120000).toISOString() }))
    assert.deepEqual(installer.install(), { started: true })
    assert.equal((await waitJob(installer)).phase, 'done')
    assert.equal(installer.status().installed, true)
    assert.equal(await waitFor(() => existsSync(lockPathOf(dir)) === false), true, '成功收尾要删锁')
  })
})

test('安装锁:收尾只删自己的锁——锁已被别的进程接管时不误删', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })

  await withDir(async (dir) => {
    let release = null
    const gate = new Promise((resolve) => { release = resolve })
    let fetched = 0
    const fetchTarball = async () => {
      fetched += 1
      await gate
      return runtimePkg.buffer
    }
    const installer = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball, manifest: manifestOf([runtimePkg]), hostPlatform: HOST,
    })
    assert.deepEqual(installer.install(), { started: true })
    assert.equal(await waitFor(() => fetched === 1), true)

    // 模拟本进程卡了超过 60 秒、锁被另一个安装进程接管:收尾的 rm 不能删掉别人刚写的锁,
    // 否则第三个安装进程会看到"没锁"而并发进来。
    const successor = { pid: 4242, token: 'successor', startedAt: new Date().toISOString(), at: new Date().toISOString() }
    await writeFile(lockPathOf(dir), JSON.stringify(successor))

    release()
    assert.equal((await waitJob(installer)).phase, 'done')
    // waitJob 观测到 done 时 finally 的 releaseLock 已经跑完(微任务先于下一次定时器轮询)
    assert.equal(JSON.parse(await readFile(lockPathOf(dir), 'utf8')).token, 'successor', '不能误删接管者的锁')
  })
})

test('dispose:在飞安装被释放后不再落盘,锁立刻释放,老实例拒绝再装', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  const helperPkg = makePackage({ name: '@fake/helper', version: '1.0.0', files: [['index.js', 'helper']] })
  const packages = [runtimePkg, helperPkg]

  await withDir(async (dir) => {
    // 下载卡在闸门上:dispose 一定落在"下载中"这个窗口里,而不是安装已经收尾之后。
    let release = null
    const gate = new Promise((resolve) => { release = resolve })
    let calls = 0
    const fetchTarball = async (url) => {
      calls += 1
      await gate
      const pkg = packages.find((one) => one.tarball === url)
      if (pkg === undefined) throw new Error(`测试没有这个 URL 的 tarball: ${url}`)
      return pkg.buffer
    }
    const old = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball, manifest: manifestOf(packages), hostPlatform: HOST,
    })
    assert.deepEqual(old.install(), { started: true })
    assert.equal(await waitFor(() => calls === 2), true, '两个 worker 应同时在等下载')
    assert.equal(existsSync(lockPathOf(dir)), true, '安装中必须有锁')
    // 锁的内容是排障用的:谁(pid)、什么时候开始、心跳到哪一刻——缺一项就无法分辨"活锁/残留锁"
    const lock = JSON.parse(await readFile(lockPathOf(dir), 'utf8'))
    assert.equal(lock.pid, process.pid)
    assert.match(lock.startedAt, /^\d{4}-\d{2}-\d{2}T/)
    assert.match(lock.at, /^\d{4}-\d{2}-\d{2}T/)

    await old.dispose()
    assert.equal(existsSync(lockPathOf(dir)), false, 'dispose 要立刻放锁,新代不能等 60 秒')
    // 旧代实例不能再起安装(它可能还挂在旧路由的闭包里)
    assert.deepEqual(old.install(), {
      started: false,
      reason: 'disposed',
      error: '安装器已释放(插件热重建或卸载),本次安装已取消',
    })
    // 幂等:重复 dispose 不抛错、不会再动锁
    await old.dispose()

    // 旧任务这时才拿到下载结果:它必须在解包前失败收尾——一个目录、一个文件都不写。
    release()
    assert.equal(
      await waitFor(() => /(?:node-llama-cpp|@fake\/helper)@1\.0\.0: .*已释放/.test(String(old.status().job?.error))),
      true,
      '旧代应在下载返回后的第一个检查点失败收尾',
    )
    assert.equal(existsSync(join(dir, 'node_modules')), false, 'dispose 之后旧代不能再写盘')
    assert.equal(existsSync(join(dir, '.installed.json')), false, '旧代不能写完成标记')
    assert.equal(old.status().installed, false)
    assert.equal(old.entry(), null)

    // 新实例可以立刻接手(锁已释放),并且装得完整
    const fresh = fetcherFor(packages)
    const next = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball: fresh.fetchTarball, manifest: manifestOf(packages), hostPlatform: HOST,
    })
    assert.deepEqual(next.install(), { started: true })
    assert.equal((await waitJob(next)).phase, 'done')
    assert.equal(next.status().installed, true)
    assert.equal(await readFile(next.entry(), 'utf8'), 'entry')
    assert.equal(await waitFor(() => existsSync(lockPathOf(dir)) === false), true, '新实例收尾也要删锁')
  })
})

test('安装锁接管并发:两个实例同时拿过期锁,守卫保证只有一个赢家', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  await withDir(async (dir) => {
    const stale = { pid: 999999, token: 'crashed-process', startedAt: new Date().toISOString(), at: new Date(Date.now() - 120000).toISOString() }
    await writeFile(lockPathOf(dir), JSON.stringify(stale))
    let release = null
    const gate = new Promise((resolve) => { release = resolve })
    let fetches = 0
    const fetchTarball = async () => {
      fetches += 1
      await gate
      return runtimePkg.buffer
    }
    let secondResult = null
    let injected = false
    const first = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball, manifest: manifestOf([runtimePkg]), hostPlatform: HOST,
      hooks: {
        afterLockRead: () => {
          if (injected) return
          injected = true
          // 在 A 已读到过期锁、但还没删除/接管之前,同步插入 B 的完整 install():
          // 旧实现里 B 会 rm 过期锁并写入自己的新锁,A 回来后把 B 的新锁删掉再写自己的,
          // 两人都返回 started:true;新实现只有一个能拿到守卫。
          secondResult = second.install()
        },
      },
    })
    const second = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball, manifest: manifestOf([runtimePkg]), hostPlatform: HOST,
    })
    const firstResult = first.install()
    const results = [firstResult, secondResult]
    const winners = results.filter((result) => result.started === true)
    assert.equal(winners.length, 1, `并发接管只能有一个赢家: ${JSON.stringify(results)}`)
    assert.equal(results.filter((result) => result.started === false && result.reason === 'busy').length, 1)
    assert.equal(injected, true)
    // 赢家任务还在等闸门:盘上的锁应是赢家写的新锁,不是过期 token,也不能在 A 的第二次尝试里被删。
    const lock = JSON.parse(await readFile(lockPathOf(dir), 'utf8'))
    assert.notEqual(lock.token, stale.token)
    assert.equal(await waitFor(() => fetches === 1), true, '只有赢家发出下载请求')
    release()
    const winner = firstResult.started === true ? first : second
    assert.equal((await waitJob(winner)).phase, 'done')
    assert.equal(fetches, 1, '输家不能补发下载')
    assert.equal(winner.status().installed, true)
    assert.equal(await readFile(winner.entry(), 'utf8'), 'entry')
    assert.equal(await waitFor(() => existsSync(lockPathOf(dir)) === false), true, '赢家收尾放锁')
  })
})

test('安装守卫:活着的守卫挡住接管,持守卫者崩溃留下的陈旧守卫可自愈', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  await withDir(async (dir) => {
    const stale = { pid: 999999, token: 'crashed-process', startedAt: new Date().toISOString(), at: new Date(Date.now() - 120000).toISOString() }
    // 先造一个带新鲜 mtime 的守卫:说明另一个接管者正在临界区里,此时不能删它的锁。
    mkdirSync(dir, { recursive: true })
    await writeFile(lockPathOf(dir), JSON.stringify(stale))
    const guard = join(dir, '.installing.guard')
    mkdirSync(guard)
    await writeFile(join(guard, 'owner'), 'live-taker')
    const source = fetcherFor([runtimePkg])
    const { installer } = installerFor(dir, [runtimePkg], source)
    assert.deepEqual(installer.install(), { started: false, reason: 'busy', error: '另一个安装进程正在进行' })
    assert.equal(source.calls.length, 0)
    assert.equal(JSON.parse(await readFile(lockPathOf(dir), 'utf8')).token, stale.token, '活守卫期间不能动锁')

    // 持守卫者崩溃:守卫 mtime 超过 60 秒过期线 → 原子接管陈旧守卫,再接管过期锁并装完。
    const old = new Date(Date.now() - 120000)
    utimesSync(guard, old, old)
    assert.deepEqual(installer.install(), { started: true })
    const job = await waitJob(installer)
    assert.equal(job.phase, 'done')
    assert.equal(installer.status().installed, true)
    assert.equal(existsSync(guard), false, '成功收尾要清掉守卫目录')
    assert.equal(await waitFor(() => existsSync(lockPathOf(dir)) === false), true)
  })
})

test('心跳:锁被新持有者接管后,旧实例的心跳与收尾都不能覆盖/误删新锁', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  await withDir(async (dir) => {
    let release = null
    const gate = new Promise((resolve) => { release = resolve })
    let fetched = 0
    const fetchTarball = async () => {
      fetched += 1
      await gate
      return runtimePkg.buffer
    }
    const installer = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball, manifest: manifestOf([runtimePkg]), hostPlatform: HOST, lockHeartbeatMs: 10,
    })
    assert.deepEqual(installer.install(), { started: true })
    assert.equal(await waitFor(() => fetched === 1), true)
    const oldLock = JSON.parse(await readFile(lockPathOf(dir), 'utf8'))
    assert.equal(oldLock.pid, process.pid)
    // 模拟本进程卡顿超过 60 秒、锁被 successor 接管(新 token/新心跳时间)。
    const successor = { pid: 4242, token: 'successor', startedAt: new Date().toISOString(), at: '2026-01-01T00:00:00.000Z' }
    // 同步覆盖:不能在 await 写盘的窗口里让旧代心跳先读到自己的锁、再把 successor 覆盖掉。
    writeFileSync(lockPathOf(dir), JSON.stringify(successor))
    // 等过多个心跳周期:旧代必须发现盘上锁已不是自己的,不能把自己的 token 写回去。
    await new Promise((resolve) => setTimeout(resolve, 120))
    const afterTicks = JSON.parse(await readFile(lockPathOf(dir), 'utf8'))
    assert.equal(afterTicks.token, 'successor', '旧代心跳覆盖了新持有者的锁')
    assert.equal(afterTicks.at, successor.at, '旧代心跳改写了新持有者的心跳时间')
    release()
    assert.equal((await waitJob(installer)).phase, 'done')
    assert.equal(JSON.parse(await readFile(lockPathOf(dir), 'utf8')).token, 'successor', '旧代收尾误删/改写了新锁')
  })
})

test('代际:dispose 落在临时目录写好之后、改名之前 → 旧代不得把包目录改名落盘', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  await withDir(async (dir) => {
    const source = fetcherFor([runtimePkg])
    let installer = null
    let fired = false
    installer = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball: source.fetchTarball, manifest: manifestOf([runtimePkg]), hostPlatform: HOST,
      hooks: {
        beforeCommit: () => {
          if (fired) return
          fired = true
          // 模拟另一条异步路径在 rm 旧目录与 rename 之间触发 dispose(同步置 disposed/代令牌)。
          void installer.dispose()
        },
      },
    })
    assert.deepEqual(installer.install(), { started: true })
    const job = await waitJob(installer)
    assert.equal(fired, true)
    assert.equal(job.phase, 'failed')
    assert.match(job.error, /已释放/)
    // dispose() 同步把 job 置 failed;等后台任务在下一个检查点真正收尾(清理临时目录)后再断言磁盘。
    assert.equal(
      await waitFor(() => /node-llama-cpp@1\.0\.0: .*已释放/.test(String(installer.status().job?.error))),
      true,
      '旧代应在改名前的检查点失败收尾',
    )
    assert.equal(existsSync(join(dir, 'node_modules', RUNTIME)), false, 'dispose 之后旧代不能把包目录改名落盘')
    assert.equal(existsSync(join(dir, '.installed.json')), false, '旧代不能写完成标记')
    assert.equal(installer.status().installed, false)
    const tree = await listTree(dir)
    assert.equal(tree.some((name) => name.includes('.tmp-')), false, `临时目录必须清掉: ${tree.join(', ')}`)
    // 锁已立刻释放,守卫目录也清干净。
    assert.equal(existsSync(lockPathOf(dir)), false)
    assert.equal(existsSync(join(dir, '.installing.guard')), false)
  })
})

test('代际:dispose 落在写完成标记之前 → 不得留下 .installed.json', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  await withDir(async (dir) => {
    const source = fetcherFor([runtimePkg])
    let installer = null
    let fired = false
    installer = createRuntimeInstaller({
      cfg: {}, logger: quiet, dir, fetchTarball: source.fetchTarball, manifest: manifestOf([runtimePkg]), hostPlatform: HOST,
      hooks: {
        beforeMarkerWrite: () => {
          if (fired) return
          fired = true
          void installer.dispose()
        },
      },
    })
    assert.deepEqual(installer.install(), { started: true })
    const job = await waitJob(installer)
    assert.equal(fired, true)
    assert.equal(job.phase, 'failed')
    assert.match(job.error, /已释放/)
    assert.equal(existsSync(join(dir, '.installed.json')), false, 'dispose 之后旧代不能写完成标记')
    assert.equal(installer.status().installed, false)
    assert.equal(existsSync(lockPathOf(dir)), false)
  })
})

// ---------------------------------------------------------------------------
// 解压上限与条目表上限:压缩炸弹不能把进程内存/条目数组撑爆
// ---------------------------------------------------------------------------

test('解压上限:小压缩包膨胀超过 maxUnpackedBytes → 失败,不写任何包目录/临时目录/标记', async () => {
  // 4 KB 重复字节 gzip 后只有几十字节:不生成大文件,但解压后远超注入的 1 KB 上限。
  const puff = 'a'.repeat(4096)
  const runtimePkg = makePackage({
    name: RUNTIME,
    version: '1.0.0',
    files: [['dist/index.js', 'entry'], ['puff.bin', puff]],
  })
  assert.ok(runtimePkg.buffer.length < 1024, `测试压缩包应很小(实际 ${runtimePkg.buffer.length})`)
  await withDir(async (dir) => {
    const source = fetcherFor([runtimePkg])
    const { installer } = installerFor(dir, [runtimePkg], source, { maxUnpackedBytes: 1024 })
    assert.deepEqual(installer.install(), { started: true })
    const job = await waitJob(installer)
    assert.equal(job.phase, 'failed')
    assert.match(job.error, /node-llama-cpp@1\.0\.0: .*解压失败/)
    assert.match(job.error, /解压后体积超过上限 1024 字节/)
    assert.equal(installer.status().installed, false)
    assert.equal(installer.entry(), null)
    // 超限在临时目录创建之前发生:node_modules / .tmp-* / 标记一个都不能留下。
    assert.equal(existsSync(join(dir, 'node_modules')), false, '解压超限不该留下 node_modules 或临时目录')
    assert.equal(existsSync(join(dir, '.installed.json')), false)
    assert.equal(existsSync(lockPathOf(dir)), false, '失败收尾要放锁')
  })
})

test('压缩包上限:注入下载器返回超过 maxTarballBytes 的 Buffer → 解压前拒绝,不落盘', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  assert.ok(runtimePkg.buffer.length > 32)
  await withDir(async (dir) => {
    const source = fetcherFor([runtimePkg])
    // 清单 integrity 正确、下载器返回的字节也完整,只是压缩包比注入上限大。
    const { installer } = installerFor(dir, [runtimePkg], source, { maxTarballBytes: 32 })
    assert.deepEqual(installer.install(), { started: true })
    const job = await waitJob(installer)
    assert.equal(job.phase, 'failed')
    assert.match(job.error, /压缩包体积 \d+ 字节超过上限 32 字节/)
    assert.equal(existsSync(join(dir, 'node_modules')), false)
    assert.equal(installer.status().installed, false)
  })
})

test('条目表上限:tar 条目数超过 maxTarEntries → 失败,临时目录/marker 都不留', async () => {
  const files = [['dist/index.js', 'entry'], ...Array.from({ length: 12 }, (_, i) => [`extra-${i}.txt`, 'x'])]
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files })
  await withDir(async (dir) => {
    const source = fetcherFor([runtimePkg])
    const { installer } = installerFor(dir, [runtimePkg], source, { maxTarEntries: 5 })
    assert.deepEqual(installer.install(), { started: true })
    const job = await waitJob(installer)
    assert.equal(job.phase, 'failed')
    assert.match(job.error, /tar 条目数超过上限\(5\)/)
    assert.equal(installer.status().installed, false)
    assert.equal(existsSync(join(dir, 'node_modules')), false, '条目超限不该留下临时目录')
    assert.equal(existsSync(join(dir, '.installed.json')), false)
  })
})

// ---------------------------------------------------------------------------
// 默认下载器:https + 合并 CA、重定向、非 200
// ---------------------------------------------------------------------------

/**
 * 起一个本地 registry,并把 `https.get` 换成打到它的同签名客户端。
 *
 * 只替换传输层:URL、状态码、302、404、Content-Length 都是真的;TLS 本身放不了假(本地源
 * 是明文),但"合并 CA 有没有传给 https"可以在调用参数上直接断言——这是拦截式代理下
 * 唯一活着的那条路。
 */
async function withLocalRegistry(handler, fn) {
  const seen = []
  const caSeen = []
  const server = createServer((req, res) => {
    seen.push(req.url)
    handler(req, res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const realHttpsGet = https.get
  https.get = (url, options, callback) => {
    caSeen.push(options?.ca)
    const target = new URL(String(url))
    const { ca: _ca, ...rest } = options ?? {}
    return http.get(`http://127.0.0.1:${port}${target.pathname}`, { ...rest, agent: false }, callback)
  }
  try {
    return await fn({ seen, caSeen })
  } finally {
    https.get = realHttpsGet
    server.closeAllConnections?.()
    await new Promise((resolve) => server.close(resolve))
  }
}

/** 每个请求都要带"内置根 + 系统根";只带内置根的话,拦截式代理后面必然校验失败。 */
function assertMergedCa(caSeen) {
  const system = typeof tls.getCACertificates === 'function' ? tls.getCACertificates('system') : []
  for (const ca of caSeen) {
    assert.ok(Array.isArray(ca) && ca.length >= tls.rootCertificates.length, '下载请求没有显式传 CA')
    for (const root of tls.rootCertificates) assert.ok(ca.includes(root), 'CA 里缺内置根')
    for (const cert of system.filter((one) => !tls.rootCertificates.includes(one))) {
      assert.ok(ca.includes(cert), 'CA 里缺系统根')
    }
  }
}

test('默认下载器:走 https + 合并 CA,并跟随 registry 的 302', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  await withDir(async (dir) => {
    const manifest = manifestOf([runtimePkg])
    manifest.packages[0].tarball = 'https://registry.test/redirect.tgz'
    await withLocalRegistry((req, res) => {
      if (req.url === '/redirect.tgz') {
        // registry 的 tarball 端点常见行为:302 到 CDN
        res.writeHead(302, { location: '/tarball.tgz' })
        res.end()
        return
      }
      if (req.url === '/tarball.tgz') {
        res.writeHead(200, { 'content-length': String(runtimePkg.buffer.length) })
        res.end(runtimePkg.buffer)
        return
      }
      res.writeHead(404)
      res.end('nope')
    }, async ({ seen, caSeen }) => {
      const installer = createRuntimeInstaller({ cfg: {}, logger: quiet, dir, manifest, hostPlatform: HOST })
      installer.install()
      const job = await waitJob(installer)
      assert.equal(job.phase, 'done')
      assert.deepEqual(seen, ['/redirect.tgz', '/tarball.tgz'], '302 必须被跟随,而不是当成失败')
      assert.equal(caSeen.length, 2)
      assertMergedCa(caSeen)
      assert.equal(await readFile(installer.entry(), 'utf8'), 'entry')
      // 默认下载器边收边报字节:面板的"已下载"不是 0
      assert.equal(job.bytes, runtimePkg.buffer.length)
    })
  })
})

test('默认下载器:声明体积超过 256 MB → 读到响应头即失败,不接收响应体(默认上限钉住)', async () => {
  const hugePkg = makePackage({ name: '@fake/huge', version: '1.0.0', files: [['index.js', 'x']] })
  await withDir(async (dir) => {
    const manifest = manifestOf([hugePkg])
    manifest.packages[0].tarball = 'https://registry.test/huge.tgz'
    await withLocalRegistry((_req, res) => {
      // 只声明、不真的发 256 MB:判据必须在读 body 之前生效,body 一个字节都不用给。
      res.writeHead(200, { 'content-length': '999999999999' })
      res.end()
    }, async () => {
      const installer = createRuntimeInstaller({ cfg: {}, logger: quiet, dir, manifest, hostPlatform: HOST })
      installer.install()
      const job = await waitJob(installer)
      assert.equal(job.phase, 'failed')
      // 文案里同时钉住"声明体积"这道判据与默认上限 256*1024*1024 —— 默认值被人改掉也会红。
      assert.match(job.error, /@fake\/huge@1\.0\.0/)
      assert.match(job.error, /声明的体积 999999999999 字节超过上限 268435456/)
      assert.equal(installer.status().installed, false)
      assert.equal(installer.entry(), null)
      assert.equal(existsSync(join(dir, '.installed.json')), false)
    })
  })
})

test('默认下载器:不给 Content-Length 时按实际流式字节封顶(单测注入 64 字节上限)', async () => {
  const streamPkg = makePackage({ name: '@fake/stream', version: '1.0.0', files: [['index.js', 'x']] })
  await withDir(async (dir) => {
    const manifest = manifestOf([streamPkg])
    manifest.packages[0].tarball = 'https://registry.test/stream.tgz'
    await withLocalRegistry((_req, res) => {
      // 不给 content-length(分块传输):"声明体积"那道判据不成立,只能靠累计的实际字节拦。
      res.writeHead(200)
      const chunk = Buffer.alloc(40, 0x42)
      res.write(chunk)
      res.write(chunk)
      res.end(chunk)
    }, async () => {
      const installer = createRuntimeInstaller({
        cfg: {},
        logger: quiet,
        dir,
        manifest,
        hostPlatform: HOST,
        // 生产默认是 256 MB;这里注入极小上限,否则单测得真发 256 MB。
        maxTarballBytes: 64,
      })
      installer.install()
      const job = await waitJob(installer)
      assert.equal(job.phase, 'failed')
      // 必须命中"实际体积"那道判据:删掉它,这里会变成 integrity 校验失败(错误文案不同)。
      assert.match(job.error, /@fake\/stream@1\.0\.0/)
      assert.match(job.error, /实际体积超过上限 64 字节/)
      assert.equal(installer.status().installed, false)
      assert.equal(installer.entry(), null)
    })
  })
})

test('默认下载器:非 200 如实报 HTTP 状态,失败原因带包名与 URL', async () => {
  const missingPkg = makePackage({ name: '@fake/missing', version: '1.0.0', files: [['index.js', 'x']] })
  await withDir(async (dir) => {
    await withLocalRegistry((_req, res) => {
      res.writeHead(404)
      res.end('nope')
    }, async ({ seen, caSeen }) => {
      const installer = createRuntimeInstaller({ cfg: {}, logger: quiet, dir, manifest: manifestOf([missingPkg]), hostPlatform: HOST })
      installer.install()
      const job = await waitJob(installer)
      assert.equal(job.phase, 'failed')
      assert.match(job.error, /@fake\/missing@1\.0\.0/)
      assert.match(job.error, /HTTP 404/)
      assert.match(job.error, /registry\.test/)
      assert.deepEqual(seen, ['/@fake/-/missing-1.0.0.tgz'])
      assert.equal(caSeen.length, 1)
      assertMergedCa(caSeen)
      assert.equal(installer.status().installed, false)
    })
  })
})

test('默认下载器:响应中途断开 → 如实失败(不挂死),同一实例重试能装完', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  let servedOnce = false
  await withDir(async (dir) => {
    await withLocalRegistry((_req, res) => {
      if (!servedOnce) {
        servedOnce = true
        // 声明完整长度、只给前 10 字节就掐断连接:模拟真实网络中断
        res.writeHead(200, { 'content-length': String(runtimePkg.buffer.length) })
        res.write(runtimePkg.buffer.subarray(0, 10))
        setTimeout(() => res.destroy(), 20)
        return
      }
      res.writeHead(200, { 'content-length': String(runtimePkg.buffer.length) })
      res.end(runtimePkg.buffer)
    }, async () => {
      const manifest = manifestOf([runtimePkg])
      manifest.packages[0].tarball = 'https://registry.test/flaky.tgz'
      const installer = createRuntimeInstaller({ cfg: {}, logger: quiet, dir, manifest, hostPlatform: HOST })
      installer.install()
      // waitJob 自带超时:实现若在断连时不收场,这条会红(而不是挂住整个测试进程)
      const failed = await waitJob(installer)
      assert.equal(failed.phase, 'failed')
      assert.match(failed.error, /node-llama-cpp@1\.0\.0/)
      assert.equal(installer.status().installed, false)
      assert.equal(installer.entry(), null)

      // 断点续装:重试只重新下这一个包,成功后才有标记与入口
      assert.deepEqual(installer.install(), { started: true })
      const retry = await waitJob(installer)
      assert.equal(retry.phase, 'done')
      assert.equal(await readFile(installer.entry(), 'utf8'), 'entry')
    })
  })
})

// ---------------------------------------------------------------------------
// /neural-mind/api 三个动作
// ---------------------------------------------------------------------------

function fakeReqRes(body) {
  const req = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-neural-mind-client': '1' },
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

/**
 * 用 `registerApi` 起一份真实路由(依赖里只有 runtime 是真的,其余按页签名忽略)。
 * 路由壳的分发、同源校验、JSON 装配都走真实现——这三个动作的最终形状由它决定。
 */
function routeWith(runtime) {
  let route = null
  const dispose = registerApi({
    ctx: {
      get: (name) => (name === 'webServer' ? { register: (definition) => { route = definition; return () => {} } } : undefined),
    },
    cfg: {},
    rankCfg: {},
    store: { memories: { entries: () => [] }, hotbuffer: { entries: () => [] } },
    search: {},
    audit: {},
    logger: { info: () => {} },
    soul: undefined,
    profile: undefined,
    embedder: undefined,
    injectionLog: {},
    usage: {},
    health: {},
    extractor: undefined,
    ops: {},
    models: undefined,
    runtime,
  })
  assert.equal(typeof dispose, 'function')
  assert.ok(route !== null, 'webServer 应注册 /neural-mind/api')
  return async (payload) => {
    const { req, res } = fakeReqRes(payload)
    await route.handler(req, res)
    return { status: res.status, body: JSON.parse(res.body) }
  }
}

test('/neural-mind/api:runtimeStatus / runtimeInstall / runtimeRemove 直通真实安装器', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })
  const helperPkg = makePackage({ name: '@fake/helper', version: '1.0.0', files: [['index.js', 'helper']] })
  const packages = [runtimePkg, helperPkg]

  await withDir(async (dir) => {
    const { installer } = installerFor(dir, packages)
    const call = routeWith(installer)

    const before = await call({ action: 'runtimeStatus' })
    assert.equal(before.status, 200)
    assert.equal(before.body.ok, true)
    assert.equal(before.body.installed, false)
    assert.equal(before.body.entry, null)
    assert.equal(before.body.job, null)
    assert.equal(before.body.platform, 'win32-x64')
    assert.equal(before.body.version, '0.0.0-test')
    assert.equal(before.body.dir, dir)

    // 安装动作**不 await 到结束**:返回形状固定,进度靠下一拍 runtimeStatus 看
    const started = await call({ action: 'runtimeInstall' })
    assert.equal(started.status, 200)
    assert.deepEqual(started.body, { ok: true, started: true })
    const during = await call({ action: 'runtimeStatus' })
    assert.notEqual(during.body.job, null, '刚点完安装的下一拍必须能看到进行中的任务')
    assert.equal(typeof during.body.job.total, 'number')

    assert.equal((await waitJob(installer)).phase, 'done')
    const after = await call({ action: 'runtimeStatus' })
    assert.equal(after.body.ok, true)
    assert.equal(after.body.installed, true)
    assert.equal(after.body.entry, entryPathOf(dir))
    assert.equal(after.body.job.phase, 'done')
    assert.equal(after.body.job.done, 2)

    const removed = await call({ action: 'runtimeRemove' })
    assert.equal(removed.status, 200)
    assert.deepEqual(removed.body, { ok: true, removed: true })
    const gone = await call({ action: 'runtimeStatus' })
    assert.equal(gone.body.installed, false)
    assert.equal(gone.body.entry, null)
    assert.equal(gone.body.job, null)
  })
})

test('/neural-mind/api:另一个安装进程持锁时 runtimeInstall 如实回 busy(不假装已开始)', async () => {
  const runtimePkg = makePackage({ name: RUNTIME, version: '1.0.0', files: [['dist/index.js', 'entry']] })

  await withDir(async (dir) => {
    const { installer } = installerFor(dir, [runtimePkg])
    await writeFile(lockPathOf(dir), JSON.stringify({
      pid: 999999,
      token: 'other-process',
      startedAt: new Date().toISOString(),
      at: new Date().toISOString(),
    }))
    const call = routeWith(installer)
    const response = await call({ action: 'runtimeInstall' })
    assert.equal(response.status, 200)
    // 锁的 busy 带实现给的原因(比面板兜底的"已有安装正在进行中"更具体),路由原文透传
    assert.deepEqual(response.body, { ok: false, error: '另一个安装进程正在进行' })
    assert.equal(installer.status().job, null, '被锁挡住不该留下一个假的进行中任务')
  })
})

test('/neural-mind/api:安装器缺席时三个动作如实报未就绪(页面不崩)', async () => {
  const call = routeWith(undefined)
  const status = await call({ action: 'runtimeStatus' })
  assert.equal(status.status, 200)
  assert.equal(status.body.ok, false)
  assert.match(status.body.error, /未就绪/)
  // 字段仍然齐全,面板不用为"没装安装器"另写一套空态渲染
  assert.equal(status.body.installed, false)
  assert.equal(status.body.entry, null)
  assert.equal(status.body.job, null)

  const install = await call({ action: 'runtimeInstall' })
  assert.equal(install.body.ok, false)
  assert.match(install.body.error, /未就绪/)

  const remove = await call({ action: 'runtimeRemove' })
  assert.equal(remove.body.ok, false)
  assert.equal(remove.body.removed, false)
})

// ---------------------------------------------------------------------------
// 安装目录口径:必须跟着 DSH_HOME(C3 回归)
// ---------------------------------------------------------------------------

/**
 * 起一份真实插件(存储与 webServer 是替身),返回路由调用助手。
 *
 * 目录口径由 `lib/index.js` 在 boot 时算好交给安装器 / 下载器,面板经 `runtimeStatus`
 * 与 `models` 读到的就是那一个值——所以下面那条断言抓的是**调用点**,不是纯函数本身:
 * 纯函数单测只能证明"传 env 时算得对",抓不到"调用点传了配置对象"。
 */
async function bootPlugin() {
  const fake = createFakeCtx({})
  let route = null
  fake.ctx.get = (name) => {
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'webServer') return { register: (definition) => { route = definition; return () => {} } }
    return undefined
  }
  await apply(fake.ctx, Config['~standard'].validate({}).value)
  assert.ok(route !== null, 'webServer 应注册 /neural-mind/api')
  const call = async (body) => {
    const { req, res } = fakeReqRes(body)
    await route.handler(req, res)
    return JSON.parse(res.body)
  }
  return { fake, call }
}

test('目录口径:内核与模型都在插件数据主目录；默认 ~/.dsh-neural-mind，显式 legacy 才回 DSH_HOME 旧名', () => {
  const home = join(tmpdir(), 'dsh-home-c3-unit')
  // `runtimeDirOf` 的入参是**环境变量对象**。把配置对象传进来会静默退到 ~/.dsh,
  // 所以这里钉住的是"第一个参数是 env"这个签名。
  assert.equal(runtimeDirOf({ DSH_HOME: home }), join(homedir(), '.dsh-neural-mind', 'runtime'))
  assert.equal(modelDirOf(undefined, { DSH_HOME: home }), join(homedir(), '.dsh-neural-mind', 'models'))
  assert.equal(runtimeDirOf({ DSH_HOME: '  ' }), join(homedir(), '.dsh-neural-mind', 'runtime'))
  assert.equal(modelDirOf({}, { DSH_HOME: '' }), join(homedir(), '.dsh-neural-mind', 'models'))
  assert.equal(runtimeDirOf({ DSH_HOME: home }, home), join(home, 'neural-mind-runtime'), '显式 legacy 保留旧内核目录')
  assert.equal(modelDirOf(undefined, { DSH_HOME: home }, home), join(home, 'neural-mind-models'), '显式 legacy 保留旧模型目录')
})

test('装配:内核与模型目录跟随插件数据主目录（NEURAL_MIND_HOME），不落 DSH_HOME(调用点不许把配置当 env)', async () => {
  const saved = process.env.DSH_HOME
  const savedPluginHome = process.env.NEURAL_MIND_HOME
  await withDir(async (dir) => {
    // 真实启动读的是 process.env:装配级断言必须经同一条路,才能抓到调用点传错参。
    process.env.DSH_HOME = dir
    const pluginHome = join(dir, 'my-independent-home')
    process.env.NEURAL_MIND_HOME = pluginHome
    try {
      const { fake, call } = await bootPlugin()
      try {
        const status = await call({ action: 'runtimeStatus' })
        assert.equal(status.ok, true)
        assert.equal(status.dir, join(pluginHome, 'runtime'), '内核目录必须跟着插件数据主目录，而不是 DSH_HOME')
        assert.equal(status.installed, false)
        assert.equal(status.entry, null)

        // 同一份插件数据主目录下,模型目录也必须同源(两处口径一致才算修好)
        const models = await call({ action: 'models' })
        assert.equal(models.ok, true)
        assert.equal(models.dir, join(pluginHome, 'models'))
      } finally {
        await fake.dispose()
      }
    } finally {
      if (saved === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = saved
      if (savedPluginHome === undefined) delete process.env.NEURAL_MIND_HOME
      else process.env.NEURAL_MIND_HOME = savedPluginHome
    }
  })
})

test('装配:真实启动分支先准备独立目录，再把同一主目录传给模型与内核并保持宿主存储路径可读', async () => {
  const saved = {
    dsh: process.env.DSH_HOME,
    plugin: process.env.NEURAL_MIND_HOME,
    flag: process.env.NEURAL_MIND_TEST_DATA_HOME,
  }
  await withDir(async (dir) => {
    const dsh = join(dir, 'dsh')
    const home = join(dir, 'plugin-independent')
    mkdirSync(dsh, { recursive: true })
    process.env.DSH_HOME = dsh
    process.env.NEURAL_MIND_HOME = home
    process.env.NEURAL_MIND_TEST_DATA_HOME = '1'
    try {
      const { fake, call } = await bootPlugin()
      try {
        const status = await call({ action: 'runtimeStatus' })
        assert.equal(status.ok, true)
        assert.equal(status.dir, join(home, 'runtime'))
        const models = await call({ action: 'models' })
        assert.equal(models.ok, true)
        assert.equal(models.dir, join(home, 'models'))
        for (const rel of ['models', 'runtime', 'logs', 'storages', ...PLUGIN_STORAGE_DOMAINS.map((n) => join('storages', n))]) {
          assert.equal(existsSync(join(home, rel)), true, `启动准备应建立 ${rel}`)
        }
        for (const name of PLUGIN_STORAGE_DOMAINS) {
          assert.equal(existsSync(join(dsh, 'storages', name)), true, `宿主固定存储路径仍可解析 ${name}`)
        }
      } finally {
        await fake.dispose()
      }
    } finally {
      for (const [key, value] of [['DSH_HOME', saved.dsh], ['NEURAL_MIND_HOME', saved.plugin], ['NEURAL_MIND_TEST_DATA_HOME', saved.flag]]) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})

test('装配:未显式指定测试目录时走进程专属沙箱，默认单测不读取或迁移开发机真实数据目录', async () => {
  const saved = {
    plugin: process.env.NEURAL_MIND_HOME,
    flag: process.env.NEURAL_MIND_TEST_DATA_HOME,
  }
  delete process.env.NEURAL_MIND_HOME
  delete process.env.NEURAL_MIND_TEST_DATA_HOME
  const sandbox = join(tmpdir(), `neural-mind-test-sandbox-${process.pid}`)
  try {
    const { fake, call } = await bootPlugin()
    try {
      const status = await call({ action: 'runtimeStatus' })
      const models = await call({ action: 'models' })
      assert.equal(status.dir, join(sandbox, 'runtime'))
      assert.equal(models.dir, join(sandbox, 'models'))
      assert.equal(basename(status.dir), 'runtime')
      assert.equal(basename(dirname(status.dir)), basename(sandbox))
      assert.equal(dirname(status.dir).startsWith(tmpdir()), true, '只在系统临时目录解析，不落到 homedir 的 .dsh-neural-mind')
    } finally {
      await fake.dispose()
    }
  } finally {
    for (const [key, value] of [['NEURAL_MIND_HOME', saved.plugin], ['NEURAL_MIND_TEST_DATA_HOME', saved.flag]]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
