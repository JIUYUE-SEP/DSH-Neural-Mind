#!/usr/bin/env node
/**
 * B3 升级 smoke（§16.14 **清库契约**）：上一版写在旧域里的记忆**不迁移**。
 *
 * 流程：固定上一版 tarball → 旧版写一条记忆（落在 `storages/memory`）
 * → 覆盖安装候选 tarball → 断言：
 *   ① 现行 notes 域 `storages/neural_mind_notes/notes` 里 0 篇（旧记录没有被搬过来）；
 *   ② 旧域目录（`storages/memory` / `memory_extract`）原样保留：文件一个不少、内容一字不改；
 *   ③ 候选版能正常启动，stderr / 会话日志里没有插件失败；
 *   ④ 候选版能写入新记忆（mock 的 `memory_remember`），经整理落在 notes 域；
 *   ⑤ 再跑一轮能读回并注入这条**新**记忆。
 *
 * 为什么不再断言"记忆还在"：§16.14 决定清库、不迁移旧域。旧版记忆留在旧目录里供人工取回，
 * 候选版不读它、也不往新域搬；升级是否成功只看"新版自己能不能正常工作"。
 *
 * 全程隔离 DSH_HOME 与插件独立数据主目录 NEURAL_MIND_HOME；不碰真实 profile 或真实记忆库；不 push / 不建 release。
 *
 * 候选包默认 = **当前仓库 `npm pack` 产物**（隔离临时目录），不再从 artifacts 里挑"最新"：
 * artifacts 里最新的是 0.6.8，它还带旧域迁移逻辑；拿它当"新版"验出来的结论不是当前代码的。
 * 显式传 `--candidate` 优先（`release-matrix` 就是传本次 pack 的候选 tarball）。
 *
 * 用法:
 *   node tools/upgrade-smoke.mjs
 *   node tools/upgrade-smoke.mjs --previous <old.tgz> --candidate <new.tgz>
 *   node tools/upgrade-smoke.mjs --keep          # 成功也保留临时 home 与候选包
 *   node tools/upgrade-smoke.mjs --home <dir>    # 指定空目录(必须不存在或为空)
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import { resolveAsarPath } from './lib/host-asar.mjs'
import { parseNpmPackJson } from './lib/npm-pack.mjs'

const REPO = fileURLToPath(new URL('..', import.meta.url))
const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const at = argv.indexOf(name)
  return at >= 0 && argv[at + 1] !== undefined ? argv[at + 1] : fallback
}
const keep = argv.includes('--keep')
const profile = flag('--profile', 'neural-mind-upgrade')
/**
 * 上一版固定用**改名前的 0.5.0 包**（文件名保留旧名，它是真实历史产物）：
 * 它的写入落在改名前的旧域 `storages/memory`；按 §16.14，候选版**不读也不迁移**这些记录。
 */
const previous = resolve(flag('--previous', join(REPO, 'bench-results', 'artifacts', 'dsh-plugin-memory-0.5.0-pre-f0ec867.tgz')))

/** 候选 tarball 与（默认打包时）临时目录；结束时清理。 */
let packedDir = ''
function packCurrentRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-upgrade-candidate-'))
  const nodeDir = dirname(process.execPath)
  const npmCli = join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
  const npmBin = process.env.NPM_BIN ?? (process.platform === 'win32' ? join(nodeDir, 'npm.cmd') : join(nodeDir, 'npm'))
  const args = ['pack', '--json', '--pack-destination', dir]
  const result = existsSync(npmCli)
    ? spawnSync(process.execPath, [npmCli, ...args], { cwd: REPO, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    : spawnSync(npmBin, args, {
      cwd: REPO,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      shell: process.platform === 'win32',
    })
  if (result.status !== 0) {
    throw new Error(`npm pack 当前仓库失败: ${`${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim().slice(-2000)}`)
  }
  const stdout = result.stdout ?? ''
  const packed = parseNpmPackJson(stdout)
  const entry = packed.find((item) => item !== null && typeof item.filename === 'string')
  if (entry === undefined) throw new Error(`npm pack 未返回 tarball 名: ${JSON.stringify(packed).slice(0, 500)}`)
  return { dir, tarball: join(dir, entry.filename) }
}

const candidateFlag = flag('--candidate', '')
let candidate
let candidateSource
if (candidateFlag !== '') {
  candidate = resolve(candidateFlag)
  candidateSource = 'explicit'
} else {
  try {
    const packed = packCurrentRepo()
    candidate = packed.tarball
    packedDir = packed.dir
    candidateSource = 'npm-pack-current-repo'
  } catch (error) {
    console.error(`UPGRADE SMOKE FAILED: ${error.message}`)
    process.exit(1)
  }
}
console.log(`candidate=${candidate} (${candidateSource})`)
/**
 * 版本断言从候选包文件名里取（而不是写死某个版本）：
 * npm pack 产物叫 `…-0.7.0.tgz`，artifacts 里叫 `…-0.6.8-candidate.tgz`，两种都要认。
 */
const candidateVersion = /neural-mind-(\d+\.\d+\.\d+)/.exec(basename(candidate))?.[1] ?? ''
const mockBundle = join(REPO, 'test', 'fixtures', 'mock-llm-bundle')
const mockRerankerBundle = join(REPO, 'test', 'fixtures', 'mock-reranker-bundle')
const reportPath = flag('--report', undefined)

for (const [label, path] of [['previous', previous], ['candidate', candidate], ['mock bundle', mockBundle], ['mock reranker bundle', mockRerankerBundle]]) {
  if (!existsSync(path)) {
    console.error(`UPGRADE SMOKE FAILED: 找不到 ${label}: ${path}`)
    process.exit(1)
  }
}

const asar = resolveAsarPath(process.env.DSH_E2E_ASAR ?? process.env.DSH_ASAR)
if (asar === '') {
  console.error('UPGRADE SMOKE FAILED: 找不到 DSH app.asar')
  process.exit(1)
}
const installRoot = dirname(dirname(asar))
const exe = process.env.DSH_E2E_EXE ?? join(installRoot, 'DeepSeek Harness.exe')
const cli = process.env.DSH_E2E_CLI_JS ?? join(asar, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
if (!existsSync(exe)) {
  console.error(`UPGRADE SMOKE FAILED: 找不到 DSH 可执行文件: ${exe}`)
  process.exit(1)
}

const requestedHome = flag('--home', undefined)
let home
if (requestedHome === undefined) {
  home = mkdtempSync(join(tmpdir(), 'dsh-upgrade-'))
} else {
  home = resolve(requestedHome)
  if (existsSync(home) && readdirSync(home).length > 0) {
    console.error(`UPGRADE SMOKE FAILED: --home 必须不存在或为空: ${home}`)
    process.exit(1)
  }
  mkdirSync(home, { recursive: true })
}
const workspace = join(home, 'workspace')
const mockLog = join(home, 'mock.log')
mkdirSync(workspace, { recursive: true })
writeFileSync(mockLog, '', 'utf8')
// 候选新版把自有数据放进独立主目录；仅 DSH_HOME 临时化会漏到真实 ~/.dsh-neural-mind。
// 旧版不认识该环境变量，仍全落在临时 DSH_HOME 的旧域，两条路径互不干扰。
const dataHome = join(home, 'neural-mind-home')

const env = {
  ...process.env,
  ELECTRON_RUN_AS_NODE: '1',
  DSH_HOME: home,
  NEURAL_MIND_HOME: dataHome,
  DSH_MOCK_LLM_LOG: mockLog,
}
const commands = []
function run(label, args) {
  commands.push({ label, args })
  const result = spawnSync(exe, ['--expose-internals', cli, ...args], {
    cwd: workspace,
    env,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  })
  console.log(`[${label}] exit=${result.status}`)
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim().slice(-4000)
    throw new Error(`${label} failed\n${detail}`)
  }
  return result
}

// ── 词袋 /embeddings 替身（与 tools/e2e-conversation.mjs 同一思路）────────────────
//
// 0.7.0 是纯向量召回：没有 embedding 端点就不会注入任何东西。升级 smoke 要验证
// "新版自己写的新记忆下一轮能注入"，就必须给一条真实的 /embeddings 通道。
// 端点跑在**独立子进程**里：run() 用 spawnSync，父进程在 DSH 运行期间被冻结，
// 父进程内的 HTTP 服务一次请求都处理不了。
const EMBED_SERVER_CODE = `
const { createServer } = require('node:http')
const DIM = 64
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) } return h >>> 0 }
const vec = (text) => {
  const v = new Array(DIM).fill(0)
  const tokens = String(text).toLowerCase().split(/[^a-z0-9\\u4e00-\\u9fa5]+/).filter(Boolean)
  for (const token of tokens) v[hash(token) % DIM] += 1
  const norm = Math.hypot(...v) || 1
  return v.map((x) => x / norm)
}
const server = createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => { body += chunk })
  req.on('end', () => {
    let texts = []
    try { const parsed = JSON.parse(body); texts = Array.isArray(parsed?.input) ? parsed.input : [parsed?.input ?? ''] } catch { texts = [] }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: texts.map((text) => ({ embedding: vec(text) })) }))
  })
})
server.listen(0, '127.0.0.1', () => { console.log(server.address().port) })
`
/** 起一个词袋 /embeddings 子进程；返回它的地址与关闭函数。 */
async function startEmbedEndpoint() {
  const child = spawn(process.execPath, ['-e', EMBED_SERVER_CODE], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: process.env,
    windowsHide: true,
  })
  const port = await new Promise((finish, reject) => {
    let buffer = ''
    const timer = setTimeout(() => reject(new Error('embed 端点启动超时')), 10_000)
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      const hit = /^(\d+)\s*$/m.exec(buffer)
      if (hit !== null) {
        clearTimeout(timer)
        finish(Number(hit[1]))
      }
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
  })
  return {
    url: `http://127.0.0.1:${port}/v1`,
    model: 'lex-upgrade',
    close: () => child.kill(),
  }
}

// ── 旧域/新域、日志与会话读取的小工具 ───────────────────────────────────────────
const legacyDomains = [join(home, 'storages', 'memory'), join(home, 'storages', 'memory_extract')]
const notesDir = join(dataHome, 'storages', 'neural_mind_notes', 'notes')
const newMemoriesDir = join(dataHome, 'storages', 'neural_mind', 'memories')

/** 整棵树 → { 相对路径: sha256 }；目录不存在时返回空对象。 */
function snapshotTree(dir) {
  const out = {}
  const walk = (current, rel) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const abs = join(current, entry.name)
      const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        walk(abs, relPath)
      } else if (entry.isFile()) {
        out[relPath] = createHash('sha256').update(readFileSync(abs)).digest('hex')
      }
    }
  }
  if (existsSync(dir)) walk(dir, '')
  return out
}

/** 两份快照逐文件比对（键序无关）。 */
function sameTree(left, right) {
  const leftKeys = Object.keys(left).sort()
  const rightKeys = Object.keys(right).sort()
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) => key === rightKeys[index] && left[key] === right[key])
}

/** 旧域完整快照：文件集合 + 每个文件的字节哈希。 */
function snapshotLegacy() {
  return Object.fromEntries(legacyDomains.map((dir) => [dir, snapshotTree(dir)]))
}

function legacyPreserved(snapshot) {
  return legacyDomains.every((dir) => sameTree(snapshot[dir] ?? {}, snapshotTree(dir)))
}

/** notes 域里的主题笔记文件（per-record，文件名 `n_*.json`）。 */
function newNoteFiles() {
  if (!existsSync(notesDir)) return []
  return readdirSync(notesDir)
    .filter((name) => name.startsWith('n_') && name.endsWith('.json'))
    .map((name) => join(notesDir, name))
}

/** 旧版现行 memories 模型（候选版普通流程不再写它）。 */
function newMemoryFiles() {
  if (!existsSync(newMemoriesDir)) return []
  return readdirSync(newMemoriesDir)
    .filter((name) => name.startsWith('m_') && name.endsWith('.json'))
    .map((name) => join(newMemoriesDir, name))
}

/** 读一条 per-record 记录（存储文件形状是 `{ version, record }`）。 */
function readRecord(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && parsed.record !== undefined ? parsed.record : parsed
  } catch {
    return undefined
  }
}

/** 从某个偏移往后读 mock JSONL 里的模型请求记录（排除 adapter-registered 等事件）。 */
function mockRequests(offset) {
  const text = readFileSync(mockLog, 'utf8').slice(offset)
  const rows = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const row = JSON.parse(line)
      if (row.event === 'request') rows.push(row)
    } catch {
      // 半行（进程被杀等）忽略：断言只看完整记录。
    }
  }
  return rows
}

function firstJsonLine(stdout) {
  for (const line of stdout.split('\n')) {
    if (line.trim() === '') continue
    try {
      return JSON.parse(line)
    } catch {
      // not JSON
    }
  }
  return undefined
}

/** 多帧 zstd 的帧长度（Session 日志按批次写帧，Node 的 zstdDecompressSync 只解第一帧）。 */
function zstdFrameLength(buf, offset) {
  if (buf.length - offset < 8) return undefined
  const magic = buf.readUInt32LE(offset)
  if (magic >= 0x184d2a50 && magic <= 0x184d2a5f) return 8 + buf.readUInt32LE(offset + 4)
  if (magic !== 0xfd2fb528) return undefined
  let pos = offset + 4
  const fhd = buf[pos]
  pos += 1
  const fcsFlag = (fhd >> 6) & 3
  const singleSegment = (fhd & 0x20) !== 0
  const checksum = (fhd & 0x04) !== 0
  const dictIdFlag = fhd & 3
  if (!singleSegment) pos += 1
  pos += [0, 1, 2, 4][dictIdFlag]
  pos += [singleSegment ? 1 : 0, 2, 4, 8][fcsFlag]
  for (;;) {
    if (buf.length - pos < 3) return undefined
    const header = buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16)
    const last = (header & 1) === 1
    const blockType = (header >> 1) & 3
    const blockSize = header >> 3
    pos += 3
    pos += blockType === 1 ? 1 : blockSize
    if (pos > buf.length) return undefined
    if (last) return pos - offset + (checksum ? 4 : 0)
  }
}

function decompressSessionLog(path) {
  const buf = readFileSync(path)
  const frames = []
  let offset = 0
  while (offset < buf.length) {
    const length = zstdFrameLength(buf, offset)
    if (length === undefined || length <= 0) break
    frames.push(buf.subarray(offset, offset + length))
    offset += length
  }
  if (frames.length === 0) throw new Error(`解析不到 zstd 帧:${path}`)
  const text = frames.map((frame) => zlib.zstdDecompressSync(frame).toString('utf8')).join('')
  return text.split('\n').filter((line) => line.trim() !== '').map((line, index) => {
    try {
      return JSON.parse(line)
    } catch (error) {
      throw new Error(`会话日志第 ${index + 1} 行不是 JSON:${String(error)}`)
    }
  })
}

function findSessionLog(sessionId) {
  const found = []
  const walk = (dir) => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (path.endsWith('.jsonl.zstd') && path.split(/[\\/]/).includes(sessionId)) found.push(path)
    }
  }
  walk(join(home, 'sessions'))
  if (found.length !== 1) throw new Error(`会话 ${sessionId} 的日志应恰好一个，实际 ${found.length}:${found.join(', ')}`)
  return found[0]
}

/** 插件注入消息（V4 生产者来源）的正文。 */
function messageText(data) {
  const content = data?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
}

/** 某一轮会话里插件注入的全部正文（没有注入返回空串）。 */
function injectedTextOf(sessionId) {
  const rows = decompressSessionLog(findSessionLog(sessionId))
  return rows
    .filter((row) => row.type === 'user/message' && row.data?.source?.kind === 'plugin:neural-mind')
    .map((row) => messageText(row.data))
    .join('\n')
}

/** 候选版一次运行后的健康检查：插件失败 / 会话格式错误都不许出现。 */
function assertCandidateHealthy(label, result) {
  const text = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  const failures = text.split('\n').filter((line) => line.includes('[memory]')
    || /SessionFormatError|producer-owned source kind/.test(line))
  if (failures.length > 0) {
    throw new Error(`${label} 有插件失败日志: ${failures.slice(0, 3).join(' | ')}`)
  }
}

let passed = false
let embedEndpoint = null
try {
  console.log(`home=${home}`)
  run('init-profile', ['--profile', profile, '--from-default-profile', 'headless', '--dump-config'])
  run('install-mock', ['plugin', '--profile', profile, 'add', mockBundle])
  run('install-mock-reranker', ['plugin', '--profile', profile, 'add', mockRerankerBundle])
  run('install-previous', ['plugin', '--profile', profile, 'add', previous])

  const profileDir = join(home, 'profiles', profile)
  if (!existsSync(profileDir)) throw new Error(`profile 未创建: ${profileDir}`)
  const patchHead = `- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: mock
    model: mock-1

`
  const patchTail = `
- id: session-title-llm
  disabled: true
`
  // ① 旧包（旧 entry id / 旧配置）：禁用提炼与 SOUL，只留确定性写入。
  writeFileSync(join(profileDir, 'cordis.patch.yml'), `${patchHead}- id: memory
  name: dsh-plugin-memory
  config:
    extractEnabled: false
    soulEnabled: false
${patchTail}`, 'utf8')

  run('run-old', ['--profile', profile, '--json', 'Remember this fact: BLUE-FALCON-42'])
  // 旧包落在改名前的域名里（0.5.0 没有 neural_mind 域）。
  const legacyMemoriesDir = join(home, 'storages', 'memory', 'memories')
  let before = existsSync(legacyMemoriesDir) ? readdirSync(legacyMemoriesDir).filter((n) => n.startsWith('m_')) : []
  if (before.length === 0) {
    // 0.5.0 的 apply 是"发起 boot 后立即返回"；DSH 0.2.x 启动更快，首轮工具集可能在
    // memory_remember 注册前就解析完了（UNKNOWN_TOOL）。旧包不能改，这里按**旧版存储格式**
    // 直接种一条旧域记录——本 smoke 要验证的是"旧域记录在升级后原样保留"，不是旧版写入时序。
    console.log('warn: 旧版没有落下记忆（旧版冷启动竞态）；按旧版格式在旧域种一条后继续')
    mkdirSync(legacyMemoriesDir, { recursive: true })
    const now = new Date().toISOString()
    const id = `m_${randomUUID()}`
    const record = {
      id,
      content: 'The secret code is BLUE-FALCON-42.',
      kind: 'fact',
      source: 'user',
      importance: 6,
      confidence: 0.9,
      temporal: 'pattern',
      eventTime: now,
      workspaceId: workspace,
      workspaceLabel: 'workspace',
      sessionId: 'session-upgrade-seed',
      evidence: [{ ts: now, weight: 1, kind: 'reinforce' }],
      status: 'active',
      createdAt: now,
    }
    writeFileSync(join(legacyMemoriesDir, `${id}.json`), `${JSON.stringify({ version: 2, record }, null, 2)}\n`, 'utf8')
    before = readdirSync(legacyMemoriesDir).filter((n) => n.startsWith('m_'))
  }
  const legacySnapshot = snapshotLegacy()
  const legacyFileCount = Object.values(legacySnapshot).reduce((sum, tree) => sum + Object.keys(tree).length, 0)
  console.log(`memories-before-upgrade=${before.length} (旧域 storages/memory)`)
  if (before.length === 0) throw new Error('旧版没有落下记忆，无法验证清库契约')
  if (legacyFileCount === 0) throw new Error('旧域目录里没有任何文件，无法验证“旧域原样保留”')

  // 候选版需要真实的 /embeddings 端点才会召回（0.7.0 纯向量单路），端点必须在写 profile 前起来。
  embedEndpoint = await startEmbedEndpoint()
  run('install-candidate', ['plugin', '--profile', profile, 'add', candidate])
  // ② 新包：禁用旧 entry、给新 entry 写配置。旧 entry 来自上一包的 bundle 层，
  //    不显式禁用会和新插件同时加载，两边各写一份记忆池。
  writeFileSync(join(profileDir, 'cordis.patch.yml'), `${patchHead}- id: memory
  disabled: true

- id: neural-mind
  config:
    extractEnabled: false
    soulEnabled: false
    semanticSearch:
      enabled: true
      baseUrl: ${embedEndpoint.url}
      modelId: ${embedEndpoint.model}
      apiKeyOptional: true
      timeoutMs: 3000
    rerank:
      enabled: true
      modelPath: /test/mock-reranker.gguf
${patchTail}`, 'utf8')
  const profilePkg = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
  const dep = String(profilePkg.dependencies?.['neural-mind'] ?? '')
  console.log(`profile-dep=${dep}`)
  if (!dep.includes('candidate') && (candidateVersion === '' || !dep.includes(candidateVersion))) {
    throw new Error(`profile 依赖没有切到候选包（${candidateVersion || '版本未知'}）: ${dep}`)
  }

  // ③ 候选版首轮：旧域记录**不应**出现在 notes 域或旧式 memories 表，也不应被注入。
  //    （迁移/回读发生在候选版启动路径上，所以这条检查必须在真的跑过一轮之后做。）
  const question = 'What is the secret code?'
  const preOffset = readFileSync(mockLog, 'utf8').length
  const pre = run('run-candidate-pre', ['--profile', profile, '--json', question])
  const afterUpgrade = newNoteFiles()
  console.log(`notes-after-upgrade=${afterUpgrade.length} (notes 域 storages/neural_mind_notes/notes，§16.14 清库契约期望 0)`)
  if (afterUpgrade.length !== 0) {
    throw new Error(`升级后 notes 域出现 ${afterUpgrade.length} 篇笔记：旧域记录被迁移了（§16.14 要求清库、不迁移）`)
  }
  const legacyModelAfterUpgrade = newMemoryFiles()
  if (legacyModelAfterUpgrade.length !== 0) {
    throw new Error(`升级后旧式 memories 表出现 ${legacyModelAfterUpgrade.length} 条记录：候选版不应再写它`)
  }
  assertCandidateHealthy('run-candidate-pre', pre)
  const preSession = firstJsonLine(pre.stdout)
  if (preSession?.sessionId === undefined) throw new Error('候选版首轮没有输出 session id，无法核对注入')
  const preInjectedText = injectedTextOf(preSession.sessionId)
  const preInjected = preInjectedText.includes('BLUE-FALCON-42')
  const preMockInjected = mockRequests(preOffset).some((row) => row.injectedMemorySeen === true)
  console.log(`injected-before-write=${preInjected} (旧域记录不迁移、不回读；mock=${preMockInjected})`)
  if (preInjected) throw new Error('候选版在写入新记忆前就注入了旧域记录（违反 §16.14 清库契约）')
  if (preMockInjected) throw new Error('候选版写入前的模型请求标记看到了注入（旧域记录不得出现在请求里）')
  let preserved = legacyPreserved(legacySnapshot)
  console.log(`legacy-domain-preserved=${preserved} (files=${legacyFileCount})`)
  if (!preserved) throw new Error('旧域目录被候选版改动或删除（应原样保留）')

  // ④ 候选版自己写一条新记忆：mock 发 memory_remember，经笔记整理必须落在 notes 域。
  const write = run('run-candidate-write', ['--profile', profile, '--json', 'Remember this fact: BLUE-FALCON-42'])
  assertCandidateHealthy('run-candidate-write', write)
  const writtenFiles = newNoteFiles()
  const writtenContents = writtenFiles.map((path) => String(readRecord(path)?.content ?? ''))
  console.log(`notes-written-by-candidate=${writtenFiles.length}`)
  if (writtenFiles.length === 0) throw new Error('候选版没有把新记忆整理成 notes 域 storages/neural_mind_notes/notes 下的主题笔记')
  // notes 域首轮是空的（上面刚验过），本轮 mock 只发一次 memory_remember：恰好 1 篇。
  if (writtenFiles.length !== 1) {
    throw new Error(`候选版一轮写入了 ${writtenFiles.length} 篇笔记（期望恰好 1 篇）：可能有额外记录/延迟迁移`)
  }
  if (!writtenContents.some((content) => content.includes('BLUE-FALCON-42'))) {
    throw new Error('notes 域里没有找到新写入的记忆正文（BLUE-FALCON-42）')
  }
  const writtenNoteIds = writtenFiles.map((path) => basename(path, '.json'))
  const notesSnapshot = snapshotTree(notesDir)
  if (newMemoryFiles().length !== 0) throw new Error('候选版写入时不应再写旧式 memories 表')
  if (!legacyPreserved(legacySnapshot)) throw new Error('候选版写入新记忆时改动了旧域目录（应原样保留）')

  // ⑤ 下一轮必须读回并注入这条**新**记忆（不是旧域记录，也不是"检索不可用"提示）。
  const recallOffset = readFileSync(mockLog, 'utf8').length
  const recall = run('run-candidate-recall', ['--profile', profile, '--json', question])
  assertCandidateHealthy('run-candidate-recall', recall)
  const recallSession = firstJsonLine(recall.stdout)
  if (recallSession?.sessionId === undefined) throw new Error('候选版 recall 轮没有输出 session id，无法核对注入')
  const recallInjectedText = injectedTextOf(recallSession.sessionId)
  const recallInjected = recallInjectedText.includes('BLUE-FALCON-42')
  const recallMockInjected = mockRequests(recallOffset).some((row) => row.injectedMemorySeen === true)
  console.log(`injected-after-write=${recallInjected} (新域记录下一轮注入；mock=${recallMockInjected})`)
  if (!recallInjected) {
    throw new Error(`候选版下一轮没有注入新写入的记忆（注入正文=${JSON.stringify(recallInjectedText.slice(0, 200))}）`)
  }
  if (!recallMockInjected) throw new Error('候选版下一轮的模型请求没有看到注入消息（mock log 未标记 injectedMemorySeen）')
  if (!writtenNoteIds.some((id) => recallInjectedText.includes(id))) {
    throw new Error(`候选版下一轮注入正文没有包含新写入的主题笔记 id（notes=${writtenNoteIds.join(',')}）`)
  }
  // 召回轮不该再新增笔记：仍应恰好是写入轮那 1 篇（延迟迁移会在这里露头）。
  const finalMemories = newNoteFiles()
  if (finalMemories.length !== writtenFiles.length) {
    throw new Error(`召回轮后 notes 域笔记数变了：${writtenFiles.length} → ${finalMemories.length}（不应新增记录）`)
  }
  if (!sameTree(notesSnapshot, snapshotTree(notesDir))) {
    throw new Error('召回轮改写了已写入的 notes 文件（不应新增、删除或改写）')
  }
  if (newMemoryFiles().length !== 0) throw new Error('候选版召回轮不应写旧式 memories 表')
  if (!legacyPreserved(legacySnapshot)) throw new Error('候选版 recall 轮改动了旧域目录（应原样保留）')

  const report = {
    generatedAt: new Date().toISOString(),
    home,
    profile,
    candidateSource,
    contract: 'clear-legacy-domain (§16.14: 旧域不迁移、旧目录保留)',
    previous,
    candidate,
    legacy: {
      memories: before.length,
      files: legacyFileCount,
      preserved: true,
    },
    notesDomain: {
      afterUpgrade: afterUpgrade.length,
      written: writtenFiles.length,
      writtenRecords: writtenFiles.map((path) => basename(path)),
    },
    injection: {
      beforeWrite: preInjected,
      afterWrite: recallInjected,
    },
    commands,
  }
  if (reportPath !== undefined) writeFileSync(resolve(reportPath), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  passed = true
  console.log('UPGRADE SMOKE PASS（清库契约：旧域不迁移、旧目录保留、新版可写入并召回）')
} catch (error) {
  console.error(`UPGRADE SMOKE FAILED: ${error.message}`)
  process.exitCode = 1
} finally {
  if (embedEndpoint !== null) {
    try {
      embedEndpoint.close()
    } catch {
      // 端点关闭失败不影响 smoke 结论。
    }
  }
  if (packedDir !== '') {
    if (passed && !keep) rmSync(packedDir, { recursive: true, force: true })
    else console.log(`keep candidate=${candidate}`)
  }
  if (passed && !keep) {
    rmSync(home, { recursive: true, force: true })
  } else {
    console.log(`keep home=${home}`)
  }
}
