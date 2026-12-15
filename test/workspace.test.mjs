/**
 * R29(worktree 锚根):`workspace.resolve` 暴露 worktree 顶层;写入链路把它带到 outbox/L0,
 * 提炼时写进 `anchorRoot`;注入核验按 worktreeRoot 判"跨副本"。
 *
 * 为什么这里注入 git runner、而不真的建 git worktree:本沙箱里 Node 子进程 pipe 会 EPERM
 * (`spawn EPERM`),真实 `git` 调不通。resolver 的 git 调用做成可注入后,worktreeRoot /
 * gitRoot / id 的判定可以纯函数化地覆盖;端到端链路(anchorRoot 落盘、跨副本不记 challenge)
 * 在 `test/pipeline.test.mjs` 用种子 outbox/L0 覆盖,同样不依赖 git。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { createHotBuffer } from '../lib/hotbuffer.js'
import { anchorRootPolicy } from '../lib/inject.js'
import { createOutbox } from '../lib/outbox.js'
import { createWorkspaceResolver, normalizeWorkspacePath } from '../lib/workspace.js'
import { eligible, sameKnownWorkspace } from '../lib/access.js'
import { createEmbedRouter } from '../lib/embed-route.js'
import { hotEntry, outboxItem } from '../lib/schema.js'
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
  assert.equal(normalizeWorkspacePath(atRoot.id), normalizeWorkspacePath(mainReal), '籍贯 id 仍归并主仓根')
  assert.equal(atRoot.subPath, '', 'worktree cwd 不在主仓根下 → 不下钻子路径')
  assert.equal(atRoot.label, basename(mainReal))
  assert.equal(atRoot.isPrivate, false)

  // worktree 子目录:文件仍在该 worktree 副本里 → worktreeRoot 不变(锚根语义按副本,不按 cwd)
  const atNested = await resolver.resolve(nested)
  assert.equal(atNested.worktreeRoot, worktreeReal, 'worktree 子目录仍以 worktree 顶层为锚根')
  assert.equal(atNested.gitRoot, mainReal)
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
  assert.equal(normalizeWorkspacePath(ws.id), normalizeWorkspacePath(real), '回退 canonical cwd')
  assert.equal(ws.subPath, '')
  assert.equal(ws.label, basename(real))

  const unknown = await resolver.resolve('')
  assert.equal(unknown.id, '(unknown)')
  assert.equal(unknown.worktreeRoot, undefined)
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
    { id: '/main', label: 'main', gitRoot: '/main', worktreeRoot: '/worktrees/a' },
  )
  const fresh = [...table.entries()][0][1]
  assert.equal(fresh.worktreeRoot, '/worktrees/a')
  assert.equal(fresh.gitRoot, '/main')
  assert.equal(fresh.workspaceId, '/main', '籍贯仍是主仓根')

  await outbox.register(
    { sessionId: 's', turn: 2, startSeq: 5, endSeq: 8 },
    { id: '/main', label: 'main', gitRoot: '/main' },
  )
  const legacy = [...table.entries()][1][1]
  assert.equal(Object.hasOwn(legacy, 'worktreeRoot'), false, '旧记录缺字段:不写 undefined 占位')
  assert.equal(legacy.gitRoot, '/main')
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
    id: '/main', label: 'main', gitRoot: '/main', worktreeRoot: '/worktrees/a', isPrivate: false,
  })
  assert.equal(entry.worktreeRoot, '/worktrees/a')
  assert.equal(table.get(entry.id).worktreeRoot, '/worktrees/a', '落盘副本也带该字段')

  const legacy = await buffer.writeTurn(pkg(2), { id: '/main', label: 'main', gitRoot: '/main', isPrivate: false })
  assert.equal(Object.hasOwn(legacy, 'worktreeRoot'), false, '旧调用方(无 worktreeRoot)不写该字段')
})

test('R29 schema:hotbuffer/outbox 的 worktreeRoot 必须声明(zod 默认 strip 未声明键)', () => {
  // 这条锁的是存储层的一个真实坑:valueSchema 未声明的键会在 open 时被 strip,
  // 后果是重启后 worktreeRoot 消失、锚根退回 git 根(见 globalState.seenWorkspaces 的注释)。
  const hot = hotEntry.parse({
    id: 'hb_1', sessionId: 's', workspaceId: '/main', turn: 1, startSeq: 1, endSeq: 4,
    content: 'x', digested: false, createdAt: '2026-11-17T00:00:00.000Z', worktreeRoot: '/worktrees/a',
  })
  assert.equal(hot.worktreeRoot, '/worktrees/a')
  const item = outboxItem.parse({
    id: 'ob_1', sessionId: 's', workspaceId: '/main', turn: 1, startSeq: 1, endSeq: 4,
    status: 'pending', retries: 0, createdAt: '2026-11-17T00:00:00.000Z', worktreeRoot: '/worktrees/a',
  })
  assert.equal(item.worktreeRoot, '/worktrees/a')
  // 旧记录缺字段仍然合法(向后兼容)
  const legacyHot = hotEntry.parse({
    id: 'hb_2', sessionId: 's', workspaceId: '/main', turn: 1, startSeq: 1, endSeq: 4,
    content: 'x', digested: false, createdAt: '2026-11-17T00:00:00.000Z',
  })
  assert.equal(legacyHot.worktreeRoot, undefined)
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
    worktreeRoot: '/worktrees/a', turn: 1, startSeq: 1, endSeq: 4,
    content: '[用户]\n补登记\n[助手]\n好。', digested: false, createdAt: new Date().toISOString(),
  })
  assert.equal(await outbox.registerOrphans({}), 1)
  const row = [...outTable.entries()][0][1]
  assert.equal(row.worktreeRoot, '/worktrees/a', '补登记不能丢 worktree 顶层')
  assert.equal(row.workspaceId, '/main', '籍贯仍是主仓根')
})

test('R29 anchorRootPolicy:同一 worktree 才算同副本;跨 worktree/跨仓只提示;只有缺锚根才 legacy', () => {
  const cases = [
    {
      name: '新记录,当前就是写入时的 worktree → 同副本(可 challenge)',
      record: { workspaceId: '/main', anchorRoot: '/worktrees/a' },
      ws: { id: '/main', gitRoot: '/main', worktreeRoot: '/worktrees/a' },
      expect: { root: '/worktrees/a', crossRoot: false, legacy: false },
    },
    {
      name: '新记录,另一个 worktree 读 → cross(只提示,不记 challenge)',
      record: { workspaceId: '/main', anchorRoot: '/worktrees/a' },
      ws: { id: '/main', gitRoot: '/main', worktreeRoot: '/worktrees/b' },
      expect: { root: '/worktrees/a', crossRoot: true, legacy: false },
    },
    {
      name: '新记录,主仓读 worktree 记录 → cross(不同副本)',
      record: { workspaceId: '/main', anchorRoot: '/worktrees/a' },
      ws: { id: '/main', gitRoot: '/main', worktreeRoot: '/main' },
      expect: { root: '/worktrees/a', crossRoot: true, legacy: false },
    },
    {
      // 主仓新记录与 R29 前的旧记录 shape 相同(anchorRoot 都是 git 根);
      // 只要锚根存在就参与 worktree 判定 —— 从别的 worktree 读时是另一个副本,只提示不记 challenge。
      name: 'anchorRoot 存在且 = git 根,从另一个 worktree 读 → cross(主仓新记录与旧记录同形)',
      record: { workspaceId: '/main', anchorRoot: '/main' },
      ws: { id: '/main', gitRoot: '/main', worktreeRoot: '/worktrees/b' },
      expect: { root: '/main', crossRoot: true, legacy: false },
    },
    {
      name: 'anchorRoot = git 根,从主仓读 → 同根,可正常 challenge',
      record: { workspaceId: '/main', anchorRoot: '/main' },
      ws: { id: '/main', gitRoot: '/main', worktreeRoot: '/main' },
      expect: { root: '/main', crossRoot: false, legacy: false },
    },
    {
      name: '旧记录缺 anchorRoot → legacy,回退 workspaceId',
      record: { workspaceId: '/main' },
      ws: { id: '/main', gitRoot: '/main', worktreeRoot: '/worktrees/b' },
      expect: { root: '/main', crossRoot: false, legacy: true },
    },
    {
      name: '旧 workspace 形状(没有 worktreeRoot)→ 用 gitRoot 兜底比较',
      // id 与 gitRoot 必须不同:同值时"走 gitRoot 兜底"与"退回 id"结论一样,测不出分支。
      record: { workspaceId: '/worktrees/b', anchorRoot: '/main' },
      ws: { id: '/worktrees/b', gitRoot: '/main' },
      expect: { root: '/main', crossRoot: false, legacy: false },
    },
    {
      name: '非 git 工作区,锚根 = 籍贯 id → 同根(可 challenge)',
      record: { workspaceId: '/plain', anchorRoot: '/plain' },
      ws: { id: '/plain', gitRoot: undefined, worktreeRoot: undefined },
      expect: { root: '/plain', crossRoot: false, legacy: false },
    },
    {
      name: '非 git 工作区读到别的锚根 → cross',
      record: { workspaceId: '/plain', anchorRoot: '/elsewhere' },
      ws: { id: '/plain', gitRoot: undefined, worktreeRoot: undefined },
      expect: { root: '/elsewhere', crossRoot: true, legacy: false },
    },
  ]
  for (const item of cases) {
    assert.deepEqual(anchorRootPolicy(item.record, item.ws), item.expect, item.name)
  }
})

test('R29 anchorRootPolicy:锚根比较走 normalizeWorkspacePath(分隔符/尾斜杠不误判跨副本)', () => {
  const got = anchorRootPolicy(
    { workspaceId: 'C:/main', anchorRoot: 'C:\\worktrees\\a\\' },
    { id: 'C:/main', gitRoot: 'C:/main', worktreeRoot: 'C:/worktrees/a' },
  )
  assert.deepEqual(got, { root: 'C:\\worktrees\\a\\', crossRoot: false, legacy: false })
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
