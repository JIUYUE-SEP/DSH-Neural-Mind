/**
 * R29(worktree 籍贯):`workspace.resolve` 暴露 worktree 顶层;写入链路把它带到 outbox/L0。
 * 旧式事件锚根与注入前核验已随旧记忆通道退役,这里只保留现行的 workspace/outbox/L0
 * 与隐私 worktree 路由/可见性回归。
 *
 * 为什么这里注入 git runner、而不真的建 git worktree:本沙箱里 Node 子进程 pipe 会 EPERM
 * (`spawn EPERM`),真实 `git` 调不通。resolver 的 git 调用做成可注入后,worktreeRoot /
 * gitRoot / id 的判定可以纯函数化地覆盖,不依赖 git。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { createHotBuffer } from '../lib/hotbuffer.js'
import { createOutbox } from '../lib/outbox.js'
import { createWorkspaceResolver, isWorkspaceDisabled, normalizeWorkspacePath, workspaceFromStoredL0 } from '../lib/workspace.js'
import { eligible, sameKnownWorkspace } from '../lib/access.js'
import { createEmbedRouter } from '../lib/embed-route.js'
import { hotEntry, outboxItem, WORKSPACE_PATH_MAX_CHARS } from '../lib/schema.js'
import { memoryTable, testConfig } from './helpers.mjs'

/** 临时目录 + 测试结束自动清理。 */
async function tempDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

/** 按 `rev-parse` 的两个查询返回假 git 输出(契约与生产 git() 相同:已 trim 的 stdout)。 */
function fakeGit({ top, commonDir }) {
  const calls = []
  const run = async (args) => {
    calls.push(args.join(' '))
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return top
    if (args[0] === 'rev-parse' && args[1] === '--git-common-dir') return commonDir
    throw new Error(`意外的 git 调用: ${args.join(' ')}`)
  }
  return { run, calls }
}

test('R29 workspace.resolve:worktree 返回真实顶层 worktreeRoot;id/gitRoot 仍归并主仓根', async (t) => {
  const root = await tempDir(t, 'r29-wt-')
  const main = join(root, 'main')
  const worktree = join(root, 'feat-x')
  const nested = join(worktree, 'packages', 'api')
  await mkdir(join(main, 'packages', 'api'), { recursive: true })
  await mkdir(nested, { recursive: true })
  const mainReal = await realpath(main)
  const worktreeReal = await realpath(worktree)
  const git = fakeGit({ top: worktree, commonDir: join(mainReal, '.git') })
  const resolver = createWorkspaceResolver({ git: git.run })

  // worktree 顶层:worktreeRoot = worktree 自己;gitRoot = 主仓根;id 归并到主仓根(§2 同仓归并不变)
  const atRoot = await resolver.resolve(worktree)
  assert.equal(atRoot.worktreeRoot, worktreeReal, 'worktreeRoot = 实际 worktree 顶层(真实路径)')
  assert.equal(atRoot.gitRoot, mainReal, 'gitRoot 仍是主仓根')
  assert.equal(atRoot.workspacePath, worktreeReal, 'workspacePath = 实际副本顶层真实路径')
  assert.equal(normalizeWorkspacePath(atRoot.id), normalizeWorkspacePath(mainReal), '籍贯 id 仍归并主仓根')
  assert.equal(atRoot.subPath, '', 'worktree cwd 不在主仓根下 → 不下钻子路径')
  assert.equal(atRoot.label, basename(mainReal))
  assert.equal(atRoot.isPrivate, false)

  // worktree 子目录:文件仍在该 worktree 副本里 → worktreeRoot 不变(锚根语义按副本,不按 cwd)
  const atNested = await resolver.resolve(nested)
  assert.equal(atNested.worktreeRoot, worktreeReal, 'worktree 子目录仍以 worktree 顶层为锚根')
  assert.equal(atNested.gitRoot, mainReal)
  assert.equal(atNested.workspacePath, await realpath(nested), 'workspacePath 保留 worktree 内部真实子目录')
  assert.equal(normalizeWorkspacePath(atNested.id), normalizeWorkspacePath(mainReal), '籍贯不因 worktree 子目录而变')

  // 每个 cwd 各查两次 rev-parse;缓存命中不再调 git
  assert.equal(git.calls.length, 4, `git 调用: ${git.calls.join(' | ')}`)
  const again = await resolver.resolve(worktree)
  assert.equal(again, atRoot, '同一 cwd 走缓存')
  assert.equal(git.calls.length, 4, '缓存命中不重复调 git')
})

test('R29 workspace.resolve:普通仓 worktreeRoot = gitRoot;monorepo 子路径籍贯保留', async (t) => {
  const root = await tempDir(t, 'r29-repo-')
  const repo = join(root, 'repo')
  const sub = join(repo, 'packages', 'web')
  await mkdir(sub, { recursive: true })
  const repoReal = await realpath(repo)
  const git = fakeGit({ top: repoReal, commonDir: join(repoReal, '.git') })
  const resolver = createWorkspaceResolver({ git: git.run })

  const ws = await resolver.resolve(sub)
  assert.equal(ws.worktreeRoot, repoReal, '非 worktree 仓:worktreeRoot 与 gitRoot 相同')
  assert.equal(ws.gitRoot, repoReal)
  assert.equal(ws.workspacePath, await realpath(sub), '普通仓子目录也保存实际路径')
  assert.equal(ws.subPath, join('packages', 'web'))
  assert.equal(normalizeWorkspacePath(ws.id), normalizeWorkspacePath(join(repoReal, 'packages', 'web')), 'monorepo 二级籍贯')
  assert.equal(ws.label, `${basename(repoReal)}/${join('packages', 'web')}`)
})

test('R29 workspace.resolve:非 git 目录 worktreeRoot/gitRoot 都是 undefined;占位形状带该键', async (t) => {
  const dir = await tempDir(t, 'r29-plain-')
  const real = await realpath(dir)
  const resolver = createWorkspaceResolver({ git: async () => { throw new Error('not a git repository') } })

  const ws = await resolver.resolve(dir)
  assert.equal(ws.worktreeRoot, undefined, '非 git 目录没有锚根顶层')
  assert.equal(ws.gitRoot, undefined)
  assert.equal(ws.workspacePath, real, '非 git 目录仍返回规范化真实路径')
  assert.equal(normalizeWorkspacePath(ws.id), normalizeWorkspacePath(real), '回退 canonical cwd')
  assert.equal(ws.subPath, '')
  assert.equal(ws.label, basename(real))

  const unknown = await resolver.resolve('')
  assert.equal(unknown.id, '(unknown)')
  assert.equal(unknown.worktreeRoot, undefined)
  assert.equal(unknown.workspacePath, undefined)
  assert.ok(Object.hasOwn(unknown, 'worktreeRoot'), '占位形状也带 worktreeRoot 键,调用方可无脑展开')
})

test('R29 outbox.register:worktreeRoot 随引用落盘;旧调用方(只给 gitRoot)不凭空造字段', async () => {
  const table = memoryTable()
  const outbox = createOutbox({
    store: { outbox: table },
    cfg: testConfig(undefined),
    audit: { write: async () => {} },
    logger: { info: () => {} },
  })
  await outbox.register(
    { sessionId: 's', turn: 1, startSeq: 1, endSeq: 4 },
    { id: '/main', label: 'main', gitRoot: '/main', worktreeRoot: '/worktrees/a', workspacePath: '/worktrees/a/packages/off' },
  )
  const fresh = [...table.entries()][0][1]
  assert.equal(fresh.worktreeRoot, '/worktrees/a')
  assert.equal(fresh.workspacePath, '/worktrees/a/packages/off', '实际目录随 outbox 引用落盘')
  assert.equal(fresh.gitRoot, '/main')
  assert.equal(fresh.workspaceId, '/main', '籍贯仍是主仓根')

  await outbox.register(
    { sessionId: 's', turn: 2, startSeq: 5, endSeq: 8 },
    { id: '/main', label: 'main', gitRoot: '/main' },
  )
  const legacy = [...table.entries()][1][1]
  assert.equal(Object.hasOwn(legacy, 'worktreeRoot'), false, '旧记录缺字段:不写 undefined 占位')
  assert.equal(legacy.gitRoot, '/main')
  assert.equal(Object.hasOwn(legacy, 'workspacePath'), false, '旧调用方/旧记录不写 undefined 占位')
})

test('R29 hotbuffer.writeTurn:L0 副本记 worktreeRoot(可选字段)', async () => {
  const table = memoryTable()
  const buffer = createHotBuffer({
    store: { hotbuffer: table },
    search: { upsertHot: () => {}, removeHot: () => {} },
    cfg: testConfig(undefined),
    embedder: { available: async () => false, model: 'none' },
    audit: { write: async () => {} },
    logger: { info: () => {}, warn: () => {} },
    onFuse: () => {},
  })
  const pkg = (turn) => ({
    sessionId: 's', turn, startSeq: turn * 10, endSeq: turn * 10 + 3, cwd: '/x',
    userTexts: ['hello'], assistantTexts: ['world'], toolCalls: [], thinkingTexts: [], truncated: false,
  })

  const entry = await buffer.writeTurn(pkg(1), {
    id: '/main', label: 'main', gitRoot: '/main', worktreeRoot: '/worktrees/a', workspacePath: '/worktrees/a/packages/off', isPrivate: false,
  })
  assert.equal(entry.worktreeRoot, '/worktrees/a')
  assert.equal(table.get(entry.id).worktreeRoot, '/worktrees/a', '落盘副本也带该字段')
  assert.equal(entry.workspacePath, '/worktrees/a/packages/off')
  assert.equal(table.get(entry.id).workspacePath, '/worktrees/a/packages/off', '实际目录随 L0 落盘')

  const legacy = await buffer.writeTurn(pkg(2), { id: '/main', label: 'main', gitRoot: '/main', isPrivate: false })
  assert.equal(Object.hasOwn(legacy, 'worktreeRoot'), false, '旧调用方(无 worktreeRoot)不写该字段')
  assert.equal(Object.hasOwn(legacy, 'workspacePath'), false, '旧调用方(无 workspacePath)不写该字段')
})

test('R29 schema:hotbuffer/outbox 的 worktreeRoot 必须声明(zod 默认 strip 未声明键)', () => {
  // 这条锁的是存储层的一个真实坑:valueSchema 未声明的键会在 open 时被 strip,
  // 后果是重启后 worktreeRoot 消失、锚根退回 git 根(见 globalState.seenWorkspaces 的注释)。
  const hot = hotEntry.parse({
    id: 'hb_1', sessionId: 's', workspaceId: '/main', turn: 1, startSeq: 1, endSeq: 4,
    content: 'x', digested: false, createdAt: '2026-11-17T00:00:00.000Z', worktreeRoot: '/worktrees/a', workspacePath: '/worktrees/a/packages/off',
  })
  assert.equal(hot.worktreeRoot, '/worktrees/a')
  assert.equal(hot.workspacePath, '/worktrees/a/packages/off', 'workspacePath 必须在 schema 声明,不能被 zod strip')
  const item = outboxItem.parse({
    id: 'ob_1', sessionId: 's', workspaceId: '/main', turn: 1, startSeq: 1, endSeq: 4,
    status: 'pending', retries: 0, createdAt: '2026-11-17T00:00:00.000Z', worktreeRoot: '/worktrees/a', workspacePath: '/worktrees/a/packages/off',
  })
  assert.equal(item.worktreeRoot, '/worktrees/a')
  assert.equal(item.workspacePath, '/worktrees/a/packages/off', 'outbox 的新字段同样不能被 strip')
  // 旧记录缺字段仍然合法(向后兼容)
  const legacyHot = hotEntry.parse({
    id: 'hb_2', sessionId: 's', workspaceId: '/main', turn: 1, startSeq: 1, endSeq: 4,
    content: 'x', digested: false, createdAt: '2026-11-17T00:00:00.000Z',
  })
  assert.equal(legacyHot.worktreeRoot, undefined)
  assert.equal(legacyHot.workspacePath, undefined)
  for (const bad of ['', 'x'.repeat(WORKSPACE_PATH_MAX_CHARS + 1)]) {
    assert.throws(() => hotEntry.parse({
      id: 'hb_bad', sessionId: 's', workspaceId: '/main', turn: 1, startSeq: 1, endSeq: 4,
      content: 'x', digested: false, createdAt: '2026-11-17T00:00:00.000Z', workspacePath: bad,
    }), 'hotEntry 拒绝空串/超长 workspacePath')
    assert.throws(() => outboxItem.parse({
      id: 'ob_bad', sessionId: 's', workspaceId: '/main', turn: 1, startSeq: 1, endSeq: 4,
      status: 'pending', retries: 0, createdAt: '2026-11-17T00:00:00.000Z', workspacePath: bad,
    }), 'outboxItem 拒绝空串/超长 workspacePath')
  }
})

test('workspacePath 超长/空串/非字符串在 L0/outbox 写入时省略，不因异常调用污染记录或让写入失败', async () => {
  const hotTable = memoryTable()
  const outTable = memoryTable()
  const audit = { write: async () => {} }
  const buffer = createHotBuffer({
    store: { hotbuffer: hotTable },
    search: { upsertHot: () => {}, removeHot: () => {} },
    cfg: testConfig(undefined),
    embedder: { available: async () => false, model: 'none' },
    audit, logger: { info: () => {}, warn: () => {} }, onFuse: () => {},
  })
  const outbox = createOutbox({ store: { outbox: outTable }, cfg: testConfig(undefined), audit, logger: { info: () => {} } })
  const pkg = (turn) => ({
    sessionId: 's-bad', turn, startSeq: turn * 10, endSeq: turn * 10 + 3, cwd: '/x',
    userTexts: ['hello'], assistantTexts: ['world'], toolCalls: [], thinkingTexts: [], truncated: false,
  })
  const badValues = ['x'.repeat(WORKSPACE_PATH_MAX_CHARS + 1), '', 12345, null]
  for (let i = 0; i < badValues.length; i += 1) {
    const ws = { id: '/main', label: 'main', workspacePath: badValues[i] }
    const entry = await buffer.writeTurn(pkg(100 + i), ws)
    assert.equal(Object.hasOwn(entry, 'workspacePath'), false, `L0 省略非法路径 #${i}`)
    assert.equal(await outbox.register(pkg(100 + i), ws), true)
  }
  for (const [, row] of outTable.entries()) assert.equal(Object.hasOwn(row, 'workspacePath'), false)
  // 上限本身允许；超过一个字符就拒绝。
  const maxEntry = await buffer.writeTurn(pkg(200), { id: '/main', label: 'main', workspacePath: 'y'.repeat(WORKSPACE_PATH_MAX_CHARS) })
  assert.equal(maxEntry.workspacePath.length, WORKSPACE_PATH_MAX_CHARS)
})

test('workspaceFromStoredL0:重复投递补登记优先沿用既有 L0 的路径/归并证据，不被缺 cwd 或异地重投包覆盖；旧 L0 才用新 ws 兜底', () => {
  const stored = { workspaceId: '/main', workspaceLabel: 'main', worktreeRoot: '/wt', workspacePath: '/wt/packages/off' }
  const unknown = workspaceFromStoredL0({ id: '(unknown)', label: '未知位置' }, stored)
  assert.equal(unknown.id, '/main')
  assert.equal(unknown.label, 'main')
  assert.equal(unknown.worktreeRoot, '/wt')
  assert.equal(unknown.workspacePath, '/wt/packages/off')
  const elsewhere = workspaceFromStoredL0({ id: '/other', label: 'other', gitRoot: '/other', worktreeRoot: '/other-wt', workspacePath: '/other-wt/x' }, stored)
  assert.equal(elsewhere.id, '/main')
  assert.equal(elsewhere.workspacePath, '/wt/packages/off')
  assert.equal(elsewhere.worktreeRoot, '/wt')
  assert.equal(Object.hasOwn(elsewhere, 'gitRoot'), false, '不借用别处仓库的 gitRoot')
  // 同一主仓/归并 id 的新解析只补充旧 L0 缺失的证据，不覆盖已存真实路径。
  const sameRepo = workspaceFromStoredL0({ id: '/main', gitRoot: '/main', worktreeRoot: '/wt', workspacePath: '/wt/packages/on' }, stored)
  assert.equal(sameRepo.workspacePath, '/wt/packages/off', 'L0 的原始子目录优先')
  assert.equal(sameRepo.gitRoot, '/main')
  // 旧 L0 无 workspacePath 时，新 ws 只作兜底（保持原补登记行为）。
  const legacyMerged = workspaceFromStoredL0({ id: '/main', label: 'main', workspacePath: '/wt/packages/on' }, { workspaceId: '/main', worktreeRoot: '/wt' })
  assert.equal(legacyMerged.workspacePath, '/wt/packages/on')
  assert.equal(legacyMerged.worktreeRoot, '/wt')
})

test('R29 registerOrphans:没有 wsFor 时也把 L0 上的 worktreeRoot 带进 outbox', async () => {
  const outTable = memoryTable()
  const hotTable = memoryTable()
  const outbox = createOutbox({
    store: { outbox: outTable, hotbuffer: hotTable },
    cfg: testConfig(undefined),
    audit: { write: async () => {} },
    logger: { info: () => {} },
  })
  await hotTable.put('hb_orphan', {
    id: 'hb_orphan', sessionId: 's', workspaceId: '/main', workspaceLabel: 'main',
    worktreeRoot: '/worktrees/a', workspacePath: '/worktrees/a/packages/off', turn: 1, startSeq: 1, endSeq: 4,
    content: '[用户]\n补登记\n[助手]\n好。', digested: false, createdAt: new Date().toISOString(),
  })
  assert.equal(await outbox.registerOrphans({}), 1)
  const row = [...outTable.entries()][0][1]
  assert.equal(row.worktreeRoot, '/worktrees/a', '补登记不能丢 worktree 顶层')
  assert.equal(row.workspacePath, '/worktrees/a/packages/off', '补登记不能丢实际目录')
  assert.equal(row.workspaceId, '/main', '籍贯仍是主仓根')
})

test('linked worktree 填进 privateWorkspaces:籍贯改用 worktree 自身顶层,路由只写内置、跨域不可见,主仓与其他 worktree 不误伤', async (t) => {
  const root = await tempDir(t, 'priv-wt-')
  const main = join(root, 'main')
  const worktree = join(root, 'feat-priv')
  const nested = join(worktree, 'packages', 'api')
  const other = join(root, 'feat-pub')
  await mkdir(join(main, 'packages', 'api'), { recursive: true })
  await mkdir(nested, { recursive: true })
  await mkdir(other, { recursive: true })
  const mainReal = await realpath(main)
  const wtReal = await realpath(worktree)
  const otherReal = await realpath(other)

  // 只把 worktree 路径填进 privateWorkspaces。
  const resolver = createWorkspaceResolver({
    privateWorkspaces: [wtReal],
    git: fakeGit({ top: worktree, commonDir: join(mainReal, '.git') }).run,
  })
  const ws = await resolver.resolve(worktree)
  assert.equal(normalizeWorkspacePath(ws.id), normalizeWorkspacePath(wtReal), '隐私 worktree 的籍贯必须是自身顶层,而不是归并后的主仓根')
  assert.equal(ws.gitRoot, mainReal, 'gitRoot 语义不变:仍归并主仓根')
  assert.equal(ws.worktreeRoot, wtReal, 'worktreeRoot 语义不变:实际副本顶层')
  assert.equal(ws.isPrivate, true, 'worktree 命中隐私列表')
  assert.equal(sameKnownWorkspace({ workspaceId: ws.id }, { workspaceId: ws.id }), true, '同 worktree 内仍然同域')

  // 子目录沿用 worktree 顶层下的二级籍贯,并同样被判为隐私。
  const inNested = await resolver.resolve(nested)
  assert.equal(
    normalizeWorkspacePath(inNested.id),
    normalizeWorkspacePath(join(wtReal, 'packages', 'api')),
    '子目录籍贯挂在 worktree 自身顶层下',
  )
  assert.equal(inNested.isPrivate, true)
  assert.equal(inNested.gitRoot, mainReal)
  assert.equal(inNested.worktreeRoot, wtReal)

  // 主仓与另一个 worktree 仍归并主仓根、非隐私 —— 只填了 worktree 路径不该误伤它们。
  const mainWs = await createWorkspaceResolver({
    privateWorkspaces: [wtReal],
    git: fakeGit({ top: mainReal, commonDir: join(mainReal, '.git') }).run,
  }).resolve(main)
  assert.equal(normalizeWorkspacePath(mainWs.id), normalizeWorkspacePath(mainReal))
  assert.equal(mainWs.isPrivate, false, '主仓不因 worktree 路径被误判隐私')
  const otherWs = await createWorkspaceResolver({
    privateWorkspaces: [wtReal],
    git: fakeGit({ top: otherReal, commonDir: join(mainReal, '.git') }).run,
  }).resolve(otherReal)
  assert.equal(normalizeWorkspacePath(otherWs.id), normalizeWorkspacePath(mainReal), '其他 worktree 仍归并主仓根')
  assert.equal(otherWs.isPrivate, false, '其他 worktree 不因这个配置被误判隐私')

  // 路由:该 worktree 的写入/查询只走内置,外部替身零调用。
  const localCalls = []
  const externalCalls = []
  const local = {
    model: 'local-test',
    available: async () => true,
    dimension: () => 3,
    lastFailure: () => '',
    embedQuery: async (text) => { localCalls.push(text); return [0, 1, 0] },
    embedChunks: async (text) => { localCalls.push(text); return [{ text, embedding: [0, 1, 0] }] },
  }
  const external = {
    model: 'http-test',
    available: async () => true,
    dimension: () => 3,
    lastFailure: () => '',
    embedQuery: async (text) => { externalCalls.push(text); return [1, 0, 0] },
    embedChunks: async (text) => { externalCalls.push(text); return [{ text, embedding: [1, 0, 0] }] },
  }
  const router = createEmbedRouter({ local, external, privateWorkspaces: [wtReal] })
  const written = await router.embedChunksFor(ws.id, 'PRIVATE-WORKTREE-BODY')
  assert.deepEqual(written.map((w) => w.model), ['local-test'], '私有 worktree 只写内置那一套向量')
  const q = await router.embedQuery('private worktree query', ws.id)
  assert.equal(q?.model, 'local-test', '私有 worktree 的查询只走内置')
  assert.deepEqual(localCalls, ['PRIVATE-WORKTREE-BODY', 'private worktree query'])
  assert.deepEqual(externalCalls, [], '私有 worktree 的正文与查询都不得发往外部端点')

  // 可见性:从主仓或其他 worktree 查不到,同 worktree 内仍可见。
  const record = { id: 'm_wt', content: 'PRIVATE-WORKTREE-BODY', kind: 'event', workspaceId: ws.id, status: 'active', hidden: false }
  const accessCfg = { privateWorkspaces: [wtReal], disabledWorkspaces: [], sensitiveNoCross: false }
  const baseOpts = {
    purpose: 'inject', timeWindow: null, sessionFilter: undefined, includeArchived: false,
    cfg: accessCfg, isShadowed: () => false, ownerView: false,
  }
  const item = { ref: 'mem', record }
  assert.equal(eligible(item, { ...baseOpts, current: { workspaceId: mainReal, sessionId: 's2' } }), false, '主仓视角不可见')
  assert.equal(eligible(item, { ...baseOpts, current: { workspaceId: otherWs.id, sessionId: 's2' } }), false, '其他 worktree 视角不可见')
  assert.equal(eligible(item, { ...baseOpts, current: { workspaceId: ws.id, sessionId: 's3' } }), true, '同 worktree 内可见')
})

test('linked worktree 子目录填进 privateWorkspaces:命中子目录保留 worktree 路径且隐私,兄弟目录/主仓/其他 worktree 不误伤', async (t) => {
  const root = await tempDir(t, 'priv-wt-sub-')
  const main = join(root, 'main')
  const worktree = join(root, 'feat-subpriv')
  const secret = join(worktree, 'packages', 'secret')
  const deeper = join(secret, 'nested')
  const sibling = join(worktree, 'packages', 'public')
  const other = join(root, 'feat-other')
  await mkdir(join(main, 'packages', 'secret'), { recursive: true })
  await mkdir(deeper, { recursive: true })
  await mkdir(sibling, { recursive: true })
  await mkdir(other, { recursive: true })
  const mainReal = await realpath(main)
  const wtReal = await realpath(worktree)
  const secretReal = await realpath(secret)
  const deeperReal = join(secretReal, 'nested')
  const otherReal = await realpath(other)
  const git = fakeGit({ top: worktree, commonDir: join(mainReal, '.git') })
  const resolver = createWorkspaceResolver({ privateWorkspaces: [secretReal], git: git.run })

  // 配置写的是 worktree 内部子目录:籍贯保留 worktree 自身顶层下的真实路径,隐私判定命中。
  const inSecret = await resolver.resolve(secret)
  assert.equal(normalizeWorkspacePath(inSecret.id), normalizeWorkspacePath(secretReal), 'worktree 子目录籍贯保留实际副本路径,不归并丢失')
  assert.equal(inSecret.subPath, join('packages', 'secret'))
  assert.equal(inSecret.gitRoot, mainReal, 'gitRoot 仍归并主仓根')
  assert.equal(inSecret.worktreeRoot, wtReal, 'worktreeRoot 仍是实际副本顶层')
  assert.equal(inSecret.isPrivate, true, 'worktree 子目录命中隐私配置')

  // 更深的子目录同样前缀命中,id 挂在 worktree 路径下。
  const inDeeper = await resolver.resolve(deeper)
  assert.equal(normalizeWorkspacePath(inDeeper.id), normalizeWorkspacePath(deeperReal))
  assert.equal(inDeeper.isPrivate, true, '隐私子目录下钻目录仍命中')

  // 同一 worktree 的兄弟目录、worktree 顶层与主仓不被子目录规则误伤。
  const inSibling = await resolver.resolve(sibling)
  assert.equal(inSibling.isPrivate, false, '同 worktree 的兄弟目录不因该子目录规则变隐私')
  assert.equal(normalizeWorkspacePath(inSibling.id), normalizeWorkspacePath(mainReal), '未命中的兄弟目录仍按既有规则归并主仓根')
  const atWorktreeRoot = await resolver.resolve(worktree)
  assert.equal(atWorktreeRoot.isPrivate, false, 'worktree 顶层自身不在隐私子目录前缀内')
  const mainWs = await createWorkspaceResolver({
    privateWorkspaces: [secretReal],
    git: fakeGit({ top: mainReal, commonDir: join(mainReal, '.git') }).run,
  }).resolve(main)
  assert.equal(mainWs.isPrivate, false, '主仓不因 worktree 子目录配置被误判隐私')
  assert.equal(normalizeWorkspacePath(mainWs.id), normalizeWorkspacePath(mainReal))
  const otherWs = await createWorkspaceResolver({
    privateWorkspaces: [secretReal],
    git: fakeGit({ top: otherReal, commonDir: join(mainReal, '.git') }).run,
  }).resolve(otherReal)
  assert.equal(otherWs.isPrivate, false, '其他 worktree 不因该配置被误判隐私')
  assert.equal(normalizeWorkspacePath(otherWs.id), normalizeWorkspacePath(mainReal), '其他 worktree 仍归并主仓根')
})

test('linked worktree 子目录/顶层填进 disabledWorkspaces:籍贯保留 worktree 路径并可被停用判定命中,兄弟目录/主仓/其他 worktree 不误伤', async (t) => {
  const root = await tempDir(t, 'off-wt-')
  const main = join(root, 'main')
  const worktree = join(root, 'feat-off')
  const offDir = join(worktree, 'packages', 'off')
  const sibling = join(worktree, 'packages', 'on')
  const other = join(root, 'feat-other')
  await mkdir(join(main, 'packages', 'off'), { recursive: true })
  await mkdir(offDir, { recursive: true })
  await mkdir(sibling, { recursive: true })
  await mkdir(other, { recursive: true })
  const mainReal = await realpath(main)
  const wtReal = await realpath(worktree)
  const offReal = await realpath(offDir)
  const otherReal = await realpath(other)
  const git = fakeGit({ top: worktree, commonDir: join(mainReal, '.git') })

  // 只把 worktree 内部子目录列进 disabledWorkspaces。
  const resolver = createWorkspaceResolver({ disabledWorkspaces: [offReal], git: git.run })
  const inOff = await resolver.resolve(offDir)
  assert.equal(normalizeWorkspacePath(inOff.id), normalizeWorkspacePath(offReal), '停用子目录籍贯保留 worktree 路径')
  assert.equal(inOff.subPath, join('packages', 'off'))
  assert.equal(inOff.worktreeRoot, wtReal)
  assert.equal(inOff.gitRoot, mainReal)
  assert.equal(inOff.isPrivate, false, '停用规则不改写 isPrivate(那是 privateWorkspaces 的口径)')
  assert.equal(isWorkspaceDisabled(inOff.id, [offReal]), true, '解析出的 id 被 isWorkspaceDisabled 命中')

  const inSibling = await resolver.resolve(sibling)
  assert.equal(isWorkspaceDisabled(inSibling.id, [offReal]), false, '同 worktree 的兄弟目录不被误判停用')
  assert.equal(inSibling.isPrivate, false)
  const mainWs = await createWorkspaceResolver({
    disabledWorkspaces: [offReal],
    git: fakeGit({ top: mainReal, commonDir: join(mainReal, '.git') }).run,
  }).resolve(main)
  assert.equal(isWorkspaceDisabled(mainWs.id, [offReal]), false, '主仓不被误判停用')
  const otherWs = await createWorkspaceResolver({
    disabledWorkspaces: [offReal],
    git: fakeGit({ top: otherReal, commonDir: join(mainReal, '.git') }).run,
  }).resolve(otherReal)
  assert.equal(isWorkspaceDisabled(otherWs.id, [offReal]), false, '其他 worktree 不被误判停用')
  assert.equal(normalizeWorkspacePath(otherWs.id), normalizeWorkspacePath(mainReal), '其他 worktree 仍归并主仓根')

  // 顶层停用 worktree 的既有意图同样不能被归并吞掉:其子目录 id 仍带 worktree 路径并被判停用。
  const topResolver = createWorkspaceResolver({ disabledWorkspaces: [wtReal], git: git.run })
  const inTopSub = await topResolver.resolve(sibling)
  assert.equal(normalizeWorkspacePath(inTopSub.id), normalizeWorkspacePath(join(wtReal, 'packages', 'on')))
  assert.equal(isWorkspaceDisabled(inTopSub.id, [wtReal]), true, '停用 worktree 顶层时子目录也命中')
  const mainTopWs = await createWorkspaceResolver({
    disabledWorkspaces: [wtReal],
    git: fakeGit({ top: mainReal, commonDir: join(mainReal, '.git') }).run,
  }).resolve(main)
  assert.equal(isWorkspaceDisabled(mainTopWs.id, [wtReal]), false, '只停用 worktree 顶层不误伤主仓')
})

test('workspace.resolve 缓存随 private/disabled 配置变化失效:同一 resolver 原地更新数组后重新解析', async (t) => {
  const root = await tempDir(t, 'cfg-cache-wt-')
  const main = join(root, 'main')
  const worktree = join(root, 'feat-cache')
  const secret = join(worktree, 'packages', 'secret')
  await mkdir(main, { recursive: true })
  await mkdir(secret, { recursive: true })
  const mainReal = await realpath(main)
  const secretReal = await realpath(secret)
  const privateWorkspaces = []
  const disabledWorkspaces = []
  const resolver = createWorkspaceResolver({
    privateWorkspaces,
    disabledWorkspaces,
    git: fakeGit({ top: worktree, commonDir: join(mainReal, '.git') }).run,
  })

  const before = await resolver.resolve(secret)
  assert.equal(before.isPrivate, false)
  assert.equal(normalizeWorkspacePath(before.id), normalizeWorkspacePath(mainReal), '无规则时按既有规则归并主仓根')
  const cached = await resolver.resolve(secret)
  assert.equal(cached, before, '配置未变时仍走缓存(返回同一结果对象)')

  privateWorkspaces.push(secretReal)
  const withPrivate = await resolver.resolve(secret)
  assert.notEqual(withPrivate, before, '配置变化后不复用旧配置下的缓存')
  assert.equal(withPrivate.isPrivate, true, '新隐私规则立即生效')
  assert.equal(normalizeWorkspacePath(withPrivate.id), normalizeWorkspacePath(secretReal))

  privateWorkspaces.length = 0
  disabledWorkspaces.push(secretReal)
  const withDisabled = await resolver.resolve(secret)
  assert.equal(withDisabled.isPrivate, false, '移除隐私规则后不再沿用旧隐私结果')
  assert.equal(isWorkspaceDisabled(withDisabled.id, disabledWorkspaces), true, '新停用规则立即生效')
})
