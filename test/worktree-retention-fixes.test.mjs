/**
 * 本次边缘缺陷修复的专属回归(bug 7:停用工作区跳过的待提炼回合原始 L0 残留)。
 *
 * 覆盖:
 *  - flushSession 停用分支:跳过前把回合所有未隐藏 L0 副本标消化并同步移出检索池;
 *    outbox 标 skipped;不调模型;重新启用 + 重启重建不召回原始 L0;启用工作区正常采集。
 *  - markDigested 明确返回 ok:false 时 outbox 保持 pending 待重试,不误标 skipped,审计不含正文。
 *  - registerOrphans 停用跳过经 onSkipped 撤离 L0;启用孤儿照常补登记;幂等。
 *  - 启动/重启接线:停用工作区孤儿 L0 不送模型且撤离检索池;重新启用后重启不复活。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../lib/index.js'
import { openStore } from '../lib/store.js'
import { createHotBuffer } from '../lib/hotbuffer.js'
import { createOutbox, evacuateTurnL0 } from '../lib/outbox.js'
import { createNoteCapture, isTurnWorkspaceDisabled } from '../lib/notes-capture.js'
import { createWorkspaceResolver } from '../lib/workspace.js'
import {
  createFakeCtx,
  createTestSearch as createSearch,
  fakeLlm,
  lexicalReranker,
  lexicalVector,
  memoryTable,
  testConfig,
  waitFor,
} from './helpers.mjs'

const OFF_CANARY = 'OFF-RAW-SECRET-7788'
const ON_CANARY = 'ON-RAW-PLAIN-9911'
const logger = { info: () => {}, warn: () => {}, error: () => {} }

function collectingAudit() {
  const rows = []
  return {
    rows,
    write: async (kind, detail, sessionId) => {
      rows.push({ kind, detail, ...(sessionId === undefined ? {} : { sessionId }) })
    },
  }
}

function fakeEmbedder() {
  return {
    model: 'lex-test',
    available: () => true,
    embedQuery: async (text) => lexicalVector(text),
    embedChunksFor: async (_ws, text) => [{ model: 'lex-test', chunks: [{ text, embedding: lexicalVector(text) }] }],
  }
}

function makeLlm(canned) {
  const llm = fakeLlm(canned)
  llm.listProviders = () => [{ id: 'fake', name: 'Fake' }]
  return llm
}

function ctxOf(llm) {
  return {
    get: (name) => (name === 'llm'
      ? llm
      : name === 'agentDefaultModel'
        ? { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) }
        : undefined),
  }
}

function hotEntryOf({ id, sessionId, workspaceId, turn = 1, startSeq = 0, endSeq = 3, content, digested = false, ...rest }) {
  return {
    id,
    sessionId,
    workspaceId,
    workspaceLabel: workspaceId,
    turn,
    startSeq,
    endSeq,
    content,
    digested,
    createdAt: new Date().toISOString(),
    ...rest,
  }
}

async function ownerFind(search, needle) {
  const hits = await search.literal({ needle, purpose: 'owner', includeArchived: true, limit: 20 })
  assert.ok(Array.isArray(hits), 'owner 字面枚举应返回数组')
  return hits
}

test('停用工作区跳过待提炼回合:未隐藏 L0 副本全部标消化并移出检索池,outbox 标 skipped;重新启用重建不召回,启用工作区正常采集', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({
    disabledWorkspaces: ['A:/off'],
    llm: { extract: 'fake/model', overview: 'fake/model' },
    extractMaxInputChars: 4096,
  })
  const embedder = fakeEmbedder()
  const search = createSearch({ cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, embedder, logger })
  const audit = collectingAudit()
  const hotbuffer = createHotBuffer({
    store, search, cfg, embedder, audit, logger, onFuse: () => {}, restoreCheck: async () => false,
  })
  const outbox = createOutbox({ store, cfg, audit, logger })
  const llm = makeLlm(JSON.stringify({ note: '启用工作区纪要正文', ruleHints: [], soulSignal: null }))
  const extractor = createNoteCapture({
    ctx: ctxOf(llm), store, cfg, hotbuffer, outbox,
    turns: { routeOf: () => undefined, cachedTurn: () => undefined },
    audit, logger, soul: undefined,
    hiddenRanges: { blocked: false, intersects: () => false },
  })
  try {
    const entries = [
      hotEntryOf({ id: 'hb_off', sessionId: 's-off', workspaceId: 'A:/off', content: `[用户]\n${OFF_CANARY}\n[助手]\n好的` }),
      hotEntryOf({ id: 'hb_off_dup', sessionId: 's-off', workspaceId: 'A:/off', content: `[用户]\n${OFF_CANARY}\n[助手]\n重复副本` }),
      hotEntryOf({ id: 'hb_on', sessionId: 's-on', workspaceId: 'A:/on', content: `[用户]\n${ON_CANARY}\n[助手]\n好的` }),
    ]
    for (const entry of entries) {
      await store.hotbuffer.put(entry.id, entry)
      search.upsertHot(entry)
    }
    await outbox.register({ sessionId: 's-off', turn: 1, startSeq: 0, endSeq: 3 }, { id: 'A:/off', label: 'off' })
    const obId = [...store.outbox.keys()][0]
    assert.ok(obId !== undefined)
    // 即使该停用行仍在退避期，forceSession 的停用扫描也必须立即撤离它的 L0，而不是等到期后再走模型。
    await store.outbox.update(obId, (cur) => ({ ...cur, nextRetryAt: new Date(Date.now() + 60_000).toISOString() }))

    extractor.forceSession('s-off')
    assert.ok(
      await waitFor(() => store.outbox.get(obId)?.status === 'skipped'
        && store.hotbuffer.get('hb_off')?.digested === true
        && store.hotbuffer.get('hb_off_dup')?.digested === true, { timeoutMs: 3000 }),
      '停用回合跳过时同步标消化并移出检索池',
    )
    assert.equal(llm.calls.length, 0, '停用工作区跳过不需要/不调用模型')
    for (const id of ['hb_off', 'hb_off_dup']) {
      const entry = store.hotbuffer.get(id)
      assert.equal(entry.digested, true, `${id} 标为已消化`)
      assert.equal(entry.hidden, undefined, '只标消化,不误标 hidden')
      assert.equal(entry.content, entries.find((row) => row.id === id).content, '原文不删除、不改写(仍可由 id 回查/会话日志重叠)')
    }
    assert.equal((await ownerFind(search, OFF_CANARY)).some((hit) => hit.id === 'hb_off' || hit.id === 'hb_off_dup'), false, '标消化同时 removeHot,原始 L0 已不在检索池')
    assert.equal((await ownerFind(search, ON_CANARY)).some((hit) => hit.id === 'hb_on'), true, '启用工作区的未消化 L0 仍在检索池')
    assert.equal(store.hotbuffer.get('hb_on').digested, false, '未处理的启用回合不被提前标消化')

    // 模拟重新启用 + 重启:新检索实例按最新配置从落盘 hotbuffer 重建。
    const cfgOpen = { ...cfg, disabledWorkspaces: [] }
    const searchOpen = createSearch({ cfg: cfgOpen, rankCfg: { ...cfgOpen.decay, ...cfgOpen.scoring }, embedder, logger })
    searchOpen.rebuild([], [...store.hotbuffer.entries()].map(([, value]) => value), [])
    const afterReenable = await ownerFind(searchOpen, OFF_CANARY)
    assert.equal(afterReenable.some((hit) => hit.id === 'hb_off' || hit.id === 'hb_off_dup'), false, '重新启用/重启重建后原始 L0 不回到检索池')
    assert.equal((await ownerFind(searchOpen, ON_CANARY)).some((hit) => hit.id === 'hb_on'), true, '真正未消化的 L0 重建后照常可检索')

    // 启用工作区正常登记、采集,纪要落盘后才标消化。
    assert.equal(await outbox.register({ sessionId: 's-on', turn: 1, startSeq: 0, endSeq: 3 }, { id: 'A:/on', label: 'on' }), true)
    extractor.forceSession('s-on')
    assert.ok(
      await waitFor(() => outbox.pendingCount('s-on') === 0 && store.hotbuffer.get('hb_on')?.digested === true, { timeoutMs: 3000 }),
      '启用工作区正常采集并消化',
    )
    const captures = [...store.captures.entries()].map(([, capture]) => capture)
    assert.equal(captures.length, 1, '只为启用工作区生成一条纪要')
    assert.equal(captures[0].workspaceId, 'A:/on')
    assert.match(captures[0].content, /启用工作区纪要正文/)
    assert.equal(llm.calls.length, 1, '启用工作区照常调用一次模型')
  } finally {
    await extractor.dispose()
    await store.close()
  }
})

test('停用工作区跳过时 markDigested 明确失败:outbox 保持 pending 可重试,不误标 skipped/不提前消化,审计不含正文;恢复后成功跳过', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({
    disabledWorkspaces: ['A:/off'],
    llm: { extract: 'fake/model', overview: 'fake/model' },
    extractMaxInputChars: 4096,
  })
  const audit = collectingAudit()
  const outbox = createOutbox({ store, cfg, audit, logger })
  const removedHot = []
  const search = { upsertHot: () => {}, removeHot: (id) => { removedHot.push(id) } }
  let failMark = true
  const hotbuffer = {
    entries: () => store.hotbuffer.entries(),
    markDigested: async (ids) => {
      if (failMark) return { ok: false, failed: ids.map((id) => ({ id, error: 'simulated-update-failure' })) }
      for (const id of ids) {
        await store.hotbuffer.update(id, (cur) => ({ ...cur, digested: true }))
        search.removeHot(id)
      }
      return { ok: true, failed: [] }
    },
  }
  const llm = makeLlm(JSON.stringify({ note: '不应调用', ruleHints: [], soulSignal: null }))
  const extractor = createNoteCapture({
    ctx: ctxOf(llm), store, cfg, hotbuffer, outbox,
    turns: { routeOf: () => undefined, cachedTurn: () => undefined },
    audit, logger, soul: undefined,
    hiddenRanges: { blocked: false, intersects: () => false },
  })
  try {
    const entry = hotEntryOf({ id: 'hb_off', sessionId: 's-off', workspaceId: 'A:/off', content: `[用户]\n${OFF_CANARY}` })
    await store.hotbuffer.put(entry.id, entry)
    await outbox.register({ sessionId: 's-off', turn: 1, startSeq: 0, endSeq: 3 }, { id: 'A:/off', label: 'off' })
    const obId = [...store.outbox.keys()][0]

    extractor.forceSession('s-off')
    assert.ok(
      await waitFor(() => audit.rows.some((row) => row.kind === 'capture-skip-failed'), { timeoutMs: 3000 }),
      '撤离失败留审计',
    )
    assert.equal(store.outbox.get(obId).status, 'pending', 'markDigested 失败不得把 outbox 误标 skipped')
    assert.equal(store.hotbuffer.get('hb_off').digested, false, '失败时未标消化')
    assert.equal(store.hotbuffer.get('hb_off').hidden, undefined, '失败时也不误标 hidden')
    assert.deepEqual(removedHot, [], '失败时未移除检索池条目')
    assert.equal(llm.calls.length, 0, '停用回合不送模型')
    const failedAudit = audit.rows.find((row) => row.kind === 'capture-skip-failed')
    assert.equal(String(failedAudit.detail).includes(OFF_CANARY), false, '失败审计不泄露正文')
    assert.equal(audit.rows.some((row) => String(row.detail).includes(OFF_CANARY)), false, '所有审计都不含被停用回合正文')

    failMark = false
    extractor.forceSession('s-off')
    assert.ok(
      await waitFor(() => store.outbox.get(obId)?.status === 'skipped' && store.hotbuffer.get('hb_off')?.digested === true, { timeoutMs: 3000 }),
      '恢复后重试成功跳过',
    )
    assert.ok(removedHot.includes('hb_off'), '成功后移出检索池')
    assert.equal(store.hotbuffer.get('hb_off').hidden, undefined)
    assert.equal(store.hotbuffer.get('hb_off').content.includes(OFF_CANARY), true, '原文仍保留')
    assert.equal(llm.calls.length, 0)
  } finally {
    await extractor.dispose()
    await store.close()
  }
})

test('registerOrphans 跳过停用工作区孤儿时经 onSkipped 撤离所有未隐藏 L0 副本;启用孤儿照常补登记且幂等', async () => {
  const outTable = memoryTable()
  const hotTable = memoryTable()
  const audit = collectingAudit()
  const store = { outbox: outTable, hotbuffer: hotTable }
  const cfg = testConfig(undefined)
  const outbox = createOutbox({ store, cfg, audit, logger })
  const removed = []
  const hotbuffer = {
    markDigested: async (ids) => {
      for (const id of ids) {
        await hotTable.update(id, (cur) => ({ ...cur, digested: true }))
        removed.push(id)
      }
      return { ok: true, failed: [] }
    },
  }
  const now = new Date().toISOString()
  const entries = [
    { ...hotEntryOf({ id: 'hb_off_a', sessionId: 's-off', workspaceId: '/repo/off', content: `[用户]\n${OFF_CANARY}` }), createdAt: now },
    { ...hotEntryOf({ id: 'hb_off_b', sessionId: 's-off', workspaceId: '/repo/off', content: `[用户]\n${OFF_CANARY}\n重复` }), createdAt: now },
    // 单独的回合:同回合已有 hidden 终态时 registerOrphans 的既有 terminalTurns 规则会跳过其它副本,
    // 这里只想验证 hidden 副本不在停用撤离范围内(不标消化、不调 removeHot)。
    { ...hotEntryOf({ id: 'hb_off_hidden', sessionId: 's-off', workspaceId: '/repo/off', turn: 2, startSeq: 10, endSeq: 13, content: '已隐藏副本', hidden: true }), createdAt: now },
    { ...hotEntryOf({ id: 'hb_on', sessionId: 's-on', workspaceId: '/repo/on', content: `[用户]\n${ON_CANARY}` }), createdAt: now },
  ]
  for (const entry of entries) await hotTable.put(entry.id, entry)

  const skipped = []
  const options = {
    skip: (entry) => entry.workspaceId === '/repo/off',
    onSkipped: async (entry) => {
      skipped.push(entry.id)
      const result = await evacuateTurnL0({ store, hotbuffer, sessionId: entry.sessionId, turn: entry.turn })
      assert.equal(result.ok, true)
    },
  }
  const first = await outbox.registerOrphans(hotbuffer, options)
  assert.equal(first, 1, '只补登记启用工作区的孤儿')
  assert.deepEqual(skipped.sort(), ['hb_off_a', 'hb_off_b'], '每个被跳过的未隐藏副本都触发 onSkipped;hidden 副本不在检索池,不重复处理')
  assert.equal(hotTable.get('hb_off_a').digested, true)
  assert.equal(hotTable.get('hb_off_b').digested, true)
  assert.equal(hotTable.get('hb_off_a').hidden, undefined, '不误标 hidden')
  assert.equal(hotTable.get('hb_off_a').content.includes(OFF_CANARY), true, '原文保留')
  assert.equal(hotTable.get('hb_off_hidden').hidden, true, '原本 hidden 的副本保持 hidden')
  assert.equal(hotTable.get('hb_off_hidden').digested, false, '不触碰 hidden 副本的消化标记')
  assert.equal(hotTable.get('hb_on').digested, false, '启用工作区孤儿不被撤离或提前消化')
  const outRows = [...outTable.entries()].map(([, row]) => row)
  assert.equal(outRows.length, 1)
  assert.equal(outRows[0].sessionId, 's-on')
  assert.equal(outRows[0].workspaceId, '/repo/on')
  assert.equal(removed.includes('hb_off_hidden'), false)
  assert.equal(removed.includes('hb_on'), false)

  // 幂等:再跑一次不重复登记、不重复触发 onSkipped,启用行仍只有一条。
  skipped.length = 0
  const second = await outbox.registerOrphans(hotbuffer, options)
  assert.equal(second, 0)
  assert.deepEqual(skipped, [], '已消化的停用副本不会再当孤儿处理')
  assert.equal(outTable.size, 1)
})

test('启动/重启接线:停用工作区孤儿 L0 不送模型且撤离检索池;启用工作区孤儿正常补登记采集;重新启用重启不复活原始 L0', async () => {
  const llm = makeLlm(JSON.stringify({ note: '启用工作区孤儿纪要', ruleHints: [], soulSignal: null }))
  const services = {
    llm,
    timer: {},
    agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) },
  }
  const makeFake = () => {
    const fake = createFakeCtx({ services })
    fake.ctx.get = (name) => {
      if (name === 'storageDomain') return fake.fakeStorageDomain
      if (name === 'neuralMindTestReranker') return lexicalReranker()
      return services[name]
    }
    return fake
  }
  const configFor = (disabledWorkspaces) => testConfig({
    disabledWorkspaces,
    extractEnabled: true,
    extractIdleMinutes: 60,
    extractMaxInputChars: 256,
    curation: { enabled: false },
    llm: { extract: 'fake/model', overview: 'fake/model' },
  })

  const fake = makeFake()
  fake.tables.hotbuffer = memoryTable()
  fake.tables.outbox = memoryTable()
  const now = new Date().toISOString()
  await fake.tables.hotbuffer.put('hb_off_orphan', hotEntryOf({
    id: 'hb_off_orphan', sessionId: 's-off-orphan', workspaceId: 'A:/off', content: `[用户]\n${OFF_CANARY}`, createdAt: now,
  }))
  await fake.tables.hotbuffer.put('hb_on_orphan', hotEntryOf({
    id: 'hb_on_orphan', sessionId: 's-on-orphan', workspaceId: 'A:/on', content: `[用户]\n${ON_CANARY}`, createdAt: now,
  }))
  let fake2 = null
  try {
    await apply(fake.ctx, configFor(['A:/off']))
    assert.ok(
      await waitFor(() => {
        const off = fake.tables.hotbuffer.get('hb_off_orphan')
        const on = fake.tables.hotbuffer.get('hb_on_orphan')
        const caps = [...(fake.tables.captures?.entries?.() ?? [])].map(([, capture]) => capture)
        return off?.digested === true && on?.digested === true && caps.some((capture) => capture.workspaceId === 'A:/on')
      }, { timeoutMs: 4000 }),
      '启动后停用孤儿被撤离、启用孤儿正常补登记采集',
    )
    const off = fake.tables.hotbuffer.get('hb_off_orphan')
    assert.equal(off.hidden, undefined, '只标消化,不误标 hidden')
    assert.equal(off.content.includes(OFF_CANARY), true, '原文不删除')
    assert.equal(fake.tables.outbox.size, 0, '停用孤儿不登记 outbox;启用回合采集后 outbox 清空')
    const captures = [...fake.tables.captures.entries()].map(([, capture]) => capture)
    assert.equal(captures.length, 1, '只为启用工作区孤儿生成纪要')
    assert.equal(captures[0].workspaceId, 'A:/on')
    assert.equal(
      llm.calls.some((call) => String(call.system ?? '').includes(OFF_CANARY)
        || JSON.stringify(call.messages ?? []).includes(OFF_CANARY)),
      false,
      '停用工作区孤儿原文不送模型',
    )
  } finally {
    await fake.dispose()
  }

  // 模拟重新启用 + 重启:用同一批持久表新建一代插件(不读真实存储)。
  fake2 = makeFake()
  Object.assign(fake2.tables, fake.tables)
  const callsBefore = llm.calls.length
  try {
    await apply(fake2.ctx, configFor([]))
    await new Promise((resolve) => setTimeout(resolve, 80))
    const offAfter = fake2.tables.hotbuffer.get('hb_off_orphan')
    assert.equal(offAfter.digested, true, '重新启用并重启后仍是已消化状态')
    assert.equal(offAfter.hidden, undefined)
    assert.equal(fake2.tables.outbox.size, 0, '重新启用并重启不会把已消化原始 L0 再当孤儿登记')
    assert.equal(llm.calls.length, callsBefore, '重新启用后不再对原始 L0 调模型')
    const capturesAfter = [...(fake2.tables.captures?.entries?.() ?? [])].map(([, capture]) => capture)
    assert.equal(capturesAfter.some((capture) => capture.workspaceId === 'A:/off'), false, '重新启用不得从原始 L0 产出纪要')
  } finally {
    if (fake2 !== null) await fake2.dispose()
  }
})

test('启用期间在 linked worktree 子目录写入的旧 outbox/L0，之后只停用该子目录：按会话 cwd 重新解析并撤离、不调模型；兄弟目录仍正常采集', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'edge-stale-wt-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  const main = join(root, 'main')
  const worktree = join(root, 'feat-stale')
  const offDir = join(worktree, 'packages', 'off')
  const sibling = join(worktree, 'packages', 'on')
  await mkdir(main, { recursive: true })
  await mkdir(offDir, { recursive: true })
  await mkdir(sibling, { recursive: true })
  const mainReal = await realpath(main)
  const wtReal = await realpath(worktree)
  const offReal = await realpath(offDir)
  const runGit = async (args) => {
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return worktree
    if (args[0] === 'rev-parse' && args[1] === '--git-common-dir') return join(mainReal, '.git')
    throw new Error(`意外的 git 调用: ${args.join(' ')}`)
  }
  // 写入时规则为空:linked worktree 子目录按既有规则归并到主仓根 id，只留下 worktreeRoot。
  const enabled = await createWorkspaceResolver({ privateWorkspaces: [], disabledWorkspaces: [], git: runGit }).resolve(offDir)
  assert.equal(enabled.id, mainReal, '启用时旧记录的 workspaceId 是主仓根')
  assert.equal(enabled.worktreeRoot, wtReal)
  const siblingEnabled = await createWorkspaceResolver({ privateWorkspaces: [], disabledWorkspaces: [], git: runGit }).resolve(sibling)
  assert.equal(siblingEnabled.id, mainReal)

  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({
    disabledWorkspaces: [offReal],
    llm: { extract: 'fake/model', overview: 'fake/model' },
    extractMaxInputChars: 4096,
  })
  const audit = collectingAudit()
  const outbox = createOutbox({ store, cfg, audit, logger })
  const removed = []
  const hotbuffer = {
    entries: () => store.hotbuffer.entries(),
    markDigested: async (ids) => {
      for (const id of ids) {
        await store.hotbuffer.update(id, (cur) => ({ ...cur, digested: true }))
        removed.push(id)
      }
      return { ok: true, failed: [] }
    },
  }
  const llm = makeLlm(JSON.stringify({ note: '兄弟目录正常纪要', ruleHints: [], soulSignal: null }))
  const cwdBySession = new Map([['s-stale-off', offDir], ['s-stale-on', sibling]])
  const ctx = {
    get: (name) => (name === 'llm'
      ? llm
      : name === 'agentDefaultModel'
        ? { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) }
        : name === 'sessionQuery'
          ? { readSession: async (id) => ({ session: { cwd: cwdBySession.get(id) } }) }
          : undefined),
  }
  const currentWorkspace = createWorkspaceResolver({ privateWorkspaces: [], disabledWorkspaces: cfg.disabledWorkspaces, git: runGit })
  const extractor = createNoteCapture({
    ctx, store, cfg, hotbuffer, outbox, workspace: currentWorkspace,
    turns: { cachedTurn: () => undefined, routeOf: () => undefined },
    audit, logger, soul: undefined, hiddenRanges: { blocked: false, intersects: () => false },
  })
  try {
    const offEntry = hotEntryOf({
      id: 'hb_stale_off', sessionId: 's-stale-off', workspaceId: enabled.id, workspaceLabel: enabled.label,
      worktreeRoot: enabled.worktreeRoot, content: `[用户]\n${OFF_CANARY}\n[助手]\n好的`,
    })
    const onEntry = hotEntryOf({
      id: 'hb_stale_on', sessionId: 's-stale-on', workspaceId: siblingEnabled.id, workspaceLabel: siblingEnabled.label,
      worktreeRoot: siblingEnabled.worktreeRoot, content: `[用户]\n${ON_CANARY}\n[助手]\n好的`,
    })
    for (const entry of [offEntry, onEntry]) await store.hotbuffer.put(entry.id, entry)
    await outbox.register({ sessionId: 's-stale-off', turn: 1, startSeq: 0, endSeq: 3 }, enabled)
    await outbox.register({ sessionId: 's-stale-on', turn: 1, startSeq: 0, endSeq: 3 }, siblingEnabled)
    const offRow = [...store.outbox.entries()].map(([, row]) => row).find((row) => row.sessionId === 's-stale-off')
    assert.equal(offRow.workspaceId, mainReal, '旧 outbox 仍保存主仓根 id,无法直接命中子目录停用规则')

    extractor.forceSession('s-stale-off')
    assert.ok(
      await waitFor(() => store.outbox.get(offRow.id)?.status === 'skipped' && store.hotbuffer.get('hb_stale_off')?.digested === true, { timeoutMs: 3000 }),
      '按当前会话 cwd 重解析为停用子目录后撤离并跳过旧 pending',
    )
    assert.equal(llm.calls.length, 0, '停用子目录的旧 pending 绝不送模型')
    assert.deepEqual(removed, ['hb_stale_off'], '对应原始 L0 移出检索池')
    assert.equal(store.hotbuffer.get('hb_stale_off').hidden, undefined, '只标消化不误标 hidden')

    extractor.forceSession('s-stale-on')
    assert.ok(
      await waitFor(() => outbox.pendingCount('s-stale-on') === 0 && store.hotbuffer.get('hb_stale_on')?.digested === true, { timeoutMs: 3000 }),
      '同 worktree 兄弟目录的旧 pending 照常采集',
    )
    assert.equal(llm.calls.length, 1, '兄弟目录仍可调用模型一次')
    const captures = [...store.captures.entries()].map(([, capture]) => capture)
    assert.equal(captures.length, 1)
    assert.match(captures[0].content, /兄弟目录正常纪要/)
    assert.equal(store.captures.size > 0 && audit.rows.some((row) => String(row.detail).includes(OFF_CANARY)), false, '审计不泄露停用原文')
  } finally {
    await extractor.dispose()
    await store.close()
  }
})

test('停用整个 linked worktree 时，旧 pending 仅凭已存 worktreeRoot 即撤离；无 cwd 不误伤同 worktree 兄弟规则', async () => {
  const cfgTop = testConfig({ disabledWorkspaces: ['A:/wt-top'] })
  const cfgChild = testConfig({ disabledWorkspaces: ['A:/wt-top/packages/off'] })
  const stale = { workspaceId: 'A:/main', worktreeRoot: 'A:/wt-top', sessionId: 's-none', turn: 1 }
  const opts = { turns: { cachedTurn: () => undefined }, ctx: { get: () => undefined } }
  assert.equal(await isTurnWorkspaceDisabled(stale, { ...opts, cfg: cfgTop }), true, '停用 worktree 顶层可仅凭 worktreeRoot 命中，无需 cwd')
  assert.equal(await isTurnWorkspaceDisabled(stale, { ...opts, cfg: cfgChild }), false, '子目录规则在无 cwd 证据时不猜测整个 worktree 停用')
})

test('启动补登记：旧孤儿可按会话 cwd 重解析；新孤儿自带 workspacePath 时无 cwd 也能识别停用子目录并撤离，不送模型', async () => {
  const llm = makeLlm(JSON.stringify({ note: '不应调用', ruleHints: [], soulSignal: null }))
  if (llm.calls !== undefined) llm.calls.length = 0
  const root = await mkdtemp(join(tmpdir(), 'edge-orphan-stale-'))
  try {
    const offDir = join(root, 'packages', 'off')
    await mkdir(offDir, { recursive: true })
    const offReal = await realpath(offDir)
    const services = {
      llm,
      timer: {},
      agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) },
      sessionQuery: { readSession: async (id) => (id === 's-orphan-stale' ? { session: { cwd: offReal } } : { events: [] }) },
    }
    const fake = createFakeCtx({ services })
    fake.ctx.get = (name) => {
      if (name === 'storageDomain') return fake.fakeStorageDomain
      if (name === 'neuralMindTestReranker') return lexicalReranker()
      return services[name]
    }
    fake.tables.hotbuffer = memoryTable()
    fake.tables.outbox = memoryTable()
    const stale = hotEntryOf({
      id: 'hb_orphan_stale', sessionId: 's-orphan-stale', workspaceId: 'A:/main-root',
      worktreeRoot: join(root, 'feat'), content: `[用户]\n${OFF_CANARY}\n[助手]\n旧原文`,
    })
    await fake.tables.hotbuffer.put(stale.id, stale)
    const storedPathOrphan = hotEntryOf({
      id: 'hb_orphan_stored_path', sessionId: 's-orphan-stored', workspaceId: 'A:/main-root',
      worktreeRoot: join(root, 'feat'), workspacePath: offReal, content: `[用户]\n${OFF_CANARY}\n[助手]\n带真实目录的新孤儿`,
    })
    await fake.tables.hotbuffer.put(storedPathOrphan.id, storedPathOrphan)
    try {
      await apply(fake.ctx, testConfig({
        disabledWorkspaces: [offReal],
        extractEnabled: true,
        extractIdleMinutes: 60,
        extractMaxInputChars: 256,
        curation: { enabled: false },
        llm: { extract: 'fake/model', overview: 'fake/model' },
      }))
      assert.ok(
        await waitFor(() => fake.tables.hotbuffer.get('hb_orphan_stale')?.digested === true
          && fake.tables.hotbuffer.get('hb_orphan_stored_path')?.digested === true, { timeoutMs: 4000 }),
        '启动补登记分别按会话 cwd 与落盘真实目录识别停用子目录孤儿并撤离 L0',
      )
      assert.equal(fake.tables.hotbuffer.get('hb_orphan_stale').hidden, undefined)
      assert.equal(fake.tables.hotbuffer.get('hb_orphan_stored_path').hidden, undefined)
      assert.equal(fake.tables.outbox.size, 0, '停用孤儿不登记 outbox')
      assert.equal(fake.tables.captures?.size ?? 0, 0, '停用孤儿不生成纪要')
      assert.equal(llm.calls?.length ?? 0, 0, '停用孤儿原文绝不送模型')
      assert.equal(
        (llm.calls ?? []).some((call) => String(call.system ?? '').includes(OFF_CANARY) || JSON.stringify(call.messages ?? []).includes(OFF_CANARY)),
        false,
      )
    } finally {
      await fake.dispose()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('双回合纪要已落盘但部分 markDigested 失败：整批 outbox 保留；新回合到来/重启清退避后重试仍只补旧批标记，旧批不重复调模型，新回合另行采集', async () => {
  const store = await openStore({ get: () => undefined }, logger)
  const cfg = testConfig({
    llm: { extract: 'fake/model', overview: 'fake/model' },
    extractMaxInputChars: 4096,
  })
  const audit = collectingAudit()
  const embedder = fakeEmbedder()
  const search = createSearch({ cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, embedder, logger })
  const realHotbuffer = createHotBuffer({
    store, search, cfg, embedder, audit, logger, onFuse: () => {}, restoreCheck: async () => false,
  })
  let failMark = true
  const hotbuffer = {
    ...realHotbuffer,
    markDigested: async (ids) => {
      if (failMark && ids.includes('hb_keep_b')) return { ok: false, failed: ids.map((id) => ({ id, error: 'simulated-disposal-failure' })) }
      return realHotbuffer.markDigested(ids)
    },
  }
  const outbox = createOutbox({ store, cfg, audit, logger })
  const llm = makeLlm(JSON.stringify({ note: '已落盘纪要正文', ruleHints: [], soulSignal: null }))
  const extractor = createNoteCapture({
    ctx: ctxOf(llm), store, cfg, hotbuffer, outbox,
    turns: { routeOf: () => undefined, cachedTurn: () => undefined },
    audit, logger, soul: undefined, hiddenRanges: { blocked: false, intersects: () => false },
  })
  try {
    const entryA = hotEntryOf({ id: 'hb_keep_a', sessionId: 's-keep', workspaceId: 'A:/on', turn: 1, startSeq: 0, endSeq: 3, content: `[用户]\n第一回合先记下。\n[助手]\n好的` })
    const entryB = hotEntryOf({ id: 'hb_keep_b', sessionId: 's-keep', workspaceId: 'A:/on', turn: 2, startSeq: 4, endSeq: 7, content: `[用户]\n${ON_CANARY}\n[助手]\n好的` })
    for (const entry of [entryA, entryB]) {
      await store.hotbuffer.put(entry.id, entry)
      search.upsertHot(entry)
    }
    await outbox.register({ sessionId: 's-keep', turn: 1, startSeq: 0, endSeq: 3 }, { id: 'A:/on', label: 'on' })
    await outbox.register({ sessionId: 's-keep', turn: 2, startSeq: 4, endSeq: 7 }, { id: 'A:/on', label: 'on' })
    const obIds = [...store.outbox.keys()]
    assert.equal(obIds.length, 2)

    extractor.forceSession('s-keep')
    assert.ok(
      await waitFor(() => audit.rows.some((row) => row.kind === 'capture-digest-failed'), { timeoutMs: 3000 }),
      '标记失败有独立审计',
    )
    assert.equal(store.captures.size, 1, '纪要已经落盘')
    for (const obId of obIds) {
      assert.equal(store.outbox.get(obId)?.status, 'pending', '部分失败时整批 outbox 都保留，批次 id 集合不变')
      assert.ok(Date.parse(store.outbox.get(obId).nextRetryAt) > Date.now(), '整批安排同一退避，不立即死循环')
    }
    assert.equal(store.hotbuffer.get('hb_keep_a').digested, true, '已成功撤离的副本保留已消化状态')
    assert.equal(store.hotbuffer.get('hb_keep_b').digested, false, '失败副本不谎称已消化')
    assert.equal(llm.calls.length, 1)
    const failureRow = audit.rows.find((row) => row.kind === 'capture-digest-failed')
    assert.equal(String(failureRow.detail).includes(ON_CANARY), false, '失败审计不含正文')

    // 退避窗口内同一会话又来了新回合 C；即使重启对账清掉旧批的 nextRetryAt，也不能把 A/B/C
    // 混成新批次再调模型重复写 A/B。A/B 必须凭已落盘纪要只补标记，C 单独成为下一条纪要。
    const entryC = hotEntryOf({ id: 'hb_keep_c', sessionId: 's-keep', workspaceId: 'A:/on', turn: 3, startSeq: 8, endSeq: 11, content: `[用户]\n第三回合新约定。\n[助手]\n收到` })
    await store.hotbuffer.put(entryC.id, entryC)
    search.upsertHot(entryC)
    await outbox.register({ sessionId: 's-keep', turn: 3, startSeq: 8, endSeq: 11 }, { id: 'A:/on', label: 'on' })
    const obC = [...store.outbox.entries()].map(([, row]) => row).find((row) => row.turn === 3)
    assert.ok(obC !== undefined)
    await outbox.reconcile(realHotbuffer)
    for (const obId of [...obIds, obC.id]) assert.equal(store.outbox.get(obId).nextRetryAt, undefined, '重启对账清掉旧批退避，批次归属仍由已落盘纪要决定')

    failMark = false
    // 对账后所有行立即到期，直接强制 flush。
    extractor.forceSession('s-keep')
    assert.ok(
      await waitFor(() => store.outbox.size === 0
        && store.hotbuffer.get('hb_keep_a')?.digested === true
        && store.hotbuffer.get('hb_keep_b')?.digested === true
        && store.hotbuffer.get('hb_keep_c')?.digested === true, { timeoutMs: 3000 }),
      '重跑补标旧批并采集新回合，最后清空全部 outbox',
    )
    assert.equal(llm.calls.length, 2, '旧批 A/B 只补标记不再次调模型；总共只多出 C 的一次调用')
    const captures = [...store.captures.entries()].map(([, capture]) => capture)
    assert.equal(captures.length, 2, '原 A/B 纪要一条 + C 新纪要一条，不为 A/B 重复落纪要')
    const captureAb = captures.find((capture) => capture.turnStart === 1)
    const captureC = captures.find((capture) => capture.turnStart === 3)
    assert.ok(captureAb !== undefined && captureC !== undefined)
    assert.equal(captureAb.turnEnd, 2)
    assert.equal(captureC.turnEnd, 3)
    const cPrompt = JSON.stringify(llm.calls[1])
    // 已消化旧回合可作为衔接背景出现在 contextTurns，故不能以提示全文包含旧词判重复；
    // 关键看 C 的纪要覆盖范围仅为自己的回合，没有把 A/B 再作为待采集输入产出第二条覆盖纪要。
    assert.equal(cPrompt.includes('第三回合新约定'), true, 'C 的新内容正常进入自己的批次')
    for (const canary of [ON_CANARY, '第三回合新约定']) {
      const hits = await search.literal({ needle: canary, purpose: 'owner', includeArchived: true, limit: 20 })
      assert.equal(hits.some((hit) => hit.id === 'hb_keep_a' || hit.id === 'hb_keep_b' || hit.id === 'hb_keep_c'), false, '成功后原始 L0 同步移出检索池')
    }
    assert.equal(store.hotbuffer.get('hb_keep_a').hidden, undefined, '仍不误标 hidden')
    assert.equal(store.hotbuffer.get('hb_keep_b').hidden, undefined, '仍不误标 hidden')
  } finally {
    await extractor.dispose()
    await store.close()
  }
})

test('新写入的 linked worktree 子目录 L0/outbox 自带真实目录：之后只停用该子目录，无会话日志/无回合缓存也直接撤离不送模型，兄弟目录照常采集', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'edge-stored-path-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  const main = join(root, 'main')
  const worktree = join(root, 'feat-path')
  const offDir = join(worktree, 'packages', 'off')
  const sibling = join(worktree, 'packages', 'on')
  await mkdir(main, { recursive: true })
  await mkdir(offDir, { recursive: true })
  await mkdir(sibling, { recursive: true })
  const mainReal = await realpath(main)
  const offReal = await realpath(offDir)
  const siblingReal = await realpath(sibling)
  const runGit = async (args) => {
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return worktree
    if (args[0] === 'rev-parse' && args[1] === '--git-common-dir') return join(mainReal, '.git')
    throw new Error(`意外的 git 调用: ${args.join(' ')}`)
  }
  const enabled = createWorkspaceResolver({ privateWorkspaces: [], disabledWorkspaces: [], git: runGit })
  const wsOff = await enabled.resolve(offDir)
  const wsOn = await enabled.resolve(sibling)
  assert.equal(wsOff.id, mainReal, '归并 id 仍为主仓根，不改变既有语义')
  assert.equal(wsOff.workspacePath, offReal, '解析结果带真实子目录')
  assert.equal(wsOn.workspacePath, siblingReal)

  const store = await openStore({ get: () => undefined }, logger)
  const writeCfg = testConfig(undefined)
  const cfg = testConfig({
    disabledWorkspaces: [offReal],
    llm: { extract: 'fake/model', overview: 'fake/model' },
    extractMaxInputChars: 4096,
  })
  const audit = collectingAudit()
  const removed = []
  const realHotbuffer = createHotBuffer({
    store,
    search: { upsertHot: () => {}, removeHot: (id) => { removed.push(id) } },
    cfg: writeCfg,
    embedder: { available: async () => false, model: 'none' },
    audit, logger, onFuse: () => {}, restoreCheck: async () => false,
  })
  const outbox = createOutbox({ store, cfg: writeCfg, audit, logger })
  const pkgOff = {
    sessionId: 's-stored-off', turn: 1, startSeq: 0, endSeq: 3, cwd: offDir,
    userTexts: [`${OFF_CANARY} 只在停用子目录里说`], assistantTexts: ['好的'], toolCalls: [], thinkingTexts: [], truncated: false,
  }
  const pkgOn = {
    sessionId: 's-stored-on', turn: 1, startSeq: 0, endSeq: 3, cwd: sibling,
    userTexts: [`${ON_CANARY} 兄弟目录正常内容`], assistantTexts: ['好的'], toolCalls: [], thinkingTexts: [], truncated: false,
  }
  const llm = makeLlm(JSON.stringify({ note: '兄弟目录正常纪要', ruleHints: [], soulSignal: null }))
  // 全程没有 sessionQuery，turns.cachedTurn 也永远取不到 cwd：只能靠落盘的真实目录判定。
  const ctx = ctxOf(llm)
  const currentWorkspace = createWorkspaceResolver({ privateWorkspaces: [], disabledWorkspaces: cfg.disabledWorkspaces, git: runGit })
  const extractor = createNoteCapture({
    ctx, store, cfg, hotbuffer: realHotbuffer, outbox, workspace: currentWorkspace,
    turns: { cachedTurn: () => undefined, routeOf: () => undefined },
    audit, logger, soul: undefined, hiddenRanges: { blocked: false, intersects: () => false },
  })
  try {
    const l0Off = await realHotbuffer.writeTurn(pkgOff, wsOff)
    const l0On = await realHotbuffer.writeTurn(pkgOn, wsOn)
    assert.equal(l0Off.workspacePath, offReal, 'L0 落盘真实目录')
    assert.equal(l0On.workspacePath, siblingReal)
    assert.equal(await outbox.register(pkgOff, wsOff), true)
    assert.equal(await outbox.register(pkgOn, wsOn), true)
    const offRow = [...store.outbox.entries()].map(([, row]) => row).find((row) => row.sessionId === pkgOff.sessionId)
    const onRow = [...store.outbox.entries()].map(([, row]) => row).find((row) => row.sessionId === pkgOn.sessionId)
    assert.equal(offRow.workspacePath, offReal, 'outbox 也保存真实目录，日志丢失仍有证据')
    assert.equal(offRow.workspaceId, mainReal, '旧 id 仍会归并，但不再作为唯一停用依据')
    assert.equal(onRow.workspacePath, siblingReal)

    extractor.forceSession(pkgOff.sessionId)
    assert.ok(
      await waitFor(() => store.outbox.get(offRow.id)?.status === 'skipped' && store.hotbuffer.get(l0Off.id)?.digested === true, { timeoutMs: 3000 }),
      '无日志/无缓存也能凭 workspacePath 命中停用子目录并跳过',
    )
    assert.equal(llm.calls.length, 0, '停用子目录原文不送模型')
    assert.deepEqual(removed, [l0Off.id], '同步移出检索池')
    assert.equal(store.hotbuffer.get(l0Off.id).hidden, undefined, '只标消化不误标 hidden')

    extractor.forceSession(pkgOn.sessionId)
    assert.ok(
      await waitFor(() => outbox.pendingCount(pkgOn.sessionId) === 0 && store.hotbuffer.get(l0On.id)?.digested === true, { timeoutMs: 3000 }),
      '同 worktree 兄弟目录不被误伤，正常采集',
    )
    assert.equal(llm.calls.length, 1)
    const captures = [...store.captures.entries()].map(([, capture]) => capture)
    assert.equal(captures.length, 1)
    assert.match(captures[0].content, /兄弟目录正常纪要/)
    assert.equal(JSON.stringify(audit.rows).includes(OFF_CANARY), false, '记录/审计不额外复制停用原文')
  } finally {
    await extractor.dispose()
    await store.close()
  }
})

test('启动/周期补登记 wsFor：启用的新孤儿把 L0 原始 workspacePath 透传到新 outbox；旧 L0 缺字段不拿归并主仓路径冒充', async () => {
  const services = {
    timer: {},
    agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) },
  }
  const fake = createFakeCtx({ services })
  fake.ctx.get = (name) => {
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'neuralMindTestReranker') return lexicalReranker()
    return services[name]
  }
  fake.tables.hotbuffer = memoryTable()
  fake.tables.outbox = memoryTable()
  const storedPath = 'A:/open-wt/packages/on'
  const now = new Date().toISOString()
  await fake.tables.hotbuffer.put('hb_wsfor_new', hotEntryOf({
    id: 'hb_wsfor_new', sessionId: 's-wsfor-new', workspaceId: 'A:/open-main', workspaceLabel: 'open-main',
    worktreeRoot: 'A:/open-wt', workspacePath: storedPath, content: `[用户]\n${ON_CANARY}\n[助手]\n启用孤儿`,
    createdAt: now,
  }))
  await fake.tables.hotbuffer.put('hb_wsfor_old', hotEntryOf({
    id: 'hb_wsfor_old', sessionId: 's-wsfor-old', workspaceId: 'A:/legacy-main', workspaceLabel: 'legacy-main',
    content: `[用户]\n旧孤儿没有路径字段\n[助手]\n兼容`, createdAt: now,
  }))
  try {
    await apply(fake.ctx, testConfig({
      disabledWorkspaces: [],
      extractEnabled: true,
      extractIdleMinutes: 60,
      extractMaxInputChars: 256,
      curation: { enabled: false },
      llm: { extract: 'fake/model', overview: 'fake/model' },
    }))
    assert.ok(
      await waitFor(() => fake.tables.outbox.size === 2, { timeoutMs: 4000 }),
      '两条启用孤儿都被补登记为 outbox(pending/deferred 保留即可)',
    )
    const rows = [...fake.tables.outbox.entries()].map(([, row]) => row)
    const fresh = rows.find((row) => row.sessionId === 's-wsfor-new')
    const legacy = rows.find((row) => row.sessionId === 's-wsfor-old')
    assert.equal(fresh.workspacePath, storedPath, '新 outbox 沿用 L0 实际保存的子目录路径，不被归并主仓 workspaceId 覆盖')
    assert.equal(fresh.workspaceId, 'A:/open-main')
    assert.equal(fresh.worktreeRoot, 'A:/open-wt')
    assert.equal(Object.hasOwn(legacy, 'workspacePath'), false, '旧 L0 缺字段时不能拿 resolve 出的归并主仓路径冒充原始子目录')
    assert.equal(legacy.workspaceId, 'A:/legacy-main')
    for (const row of [fresh, legacy]) assert.equal(row.status, 'pending', '没有可用模型时批次保留 pending 供重试，不丢路径证据')
  } finally {
    await fake.dispose()
  }
})
