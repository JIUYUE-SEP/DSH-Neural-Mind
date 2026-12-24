/**
 * 常驻人格与规矩的独立开关:
 *  - 默认全开(配置里缺省/旧快照 undefined 也按开);
 *  - 关掉用户说明 / 身份卡 / 行为律法时,只让对应静态段返回空串,其它层照常;
 *  - 关闭律法不写注入漏斗计数,也不发预算溢出审计;规则记录与生效状态保留。
 * SOUL 的总开关由 soul.test.mjs / soul-wiring.test.mjs 覆盖,这里锁配置默认与各层互不牵连。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Config } from '../lib/config.js'
import { resolveConfig } from '../lib/compat.js'
import { IDENTITY_SECTION } from '../lib/identity.js'
import { registerIdentity, registerProfile, registerRules, RULE_SECTION } from '../lib/sections.js'
import { memoryTable } from './helpers.mjs'

const ROOT = { session: { header: { origin: 'root' } } }
const logger = { info: () => {} }

function captureCtx() {
  const sections = []
  const ctx = {
    inject: (deps, fn) => {
      const registered = []
      fn({
        systemPrompt: {
          section: (def) => {
            sections.push(def)
            const disposer = () => {}
            registered.push(disposer)
            return disposer
          },
        },
      })
      return { dispose: async () => { for (const dispose of registered.splice(0)) await dispose() } }
    },
  }
  return { ctx, sections }
}

const ruleRecord = (id, content) => ({
  id, content, kind: 'rule', source: 'assistant', stagedBy: 'model', importance: 6, confidence: 0.7,
  eventTime: '2026-12-01T00:00:00.000Z', workspaceId: '(unknown)', sessionId: 's-rule', evidence: [], status: 'active',
  createdAt: '2026-12-01T00:00:00.000Z',
})

test('常驻层开关默认全开且可分别写 false:与旧配置向后兼容,自动召回默认仍为 true', () => {
  const defaults = resolveConfig(Config['~standard'].validate(undefined).value)
  for (const key of ['autoRecall', 'soulEnabled', 'profileEnabled', 'identityEnabled', 'rulesEnabled']) {
    assert.equal(defaults[key], true, `${key} 默认开启`)
  }
  const off = resolveConfig(Config['~standard'].validate({
    autoRecall: false, soulEnabled: false, profileEnabled: false, identityEnabled: false, rulesEnabled: false,
  }).value)
  for (const key of ['autoRecall', 'soulEnabled', 'profileEnabled', 'identityEnabled', 'rulesEnabled']) {
    assert.equal(off[key], false, `${key} 可独立关闭`)
  }
  // 只关自动召回:四个常驻开关保持默认 true。
  const recallOnly = resolveConfig(Config['~standard'].validate({ autoRecall: false }).value)
  for (const key of ['soulEnabled', 'profileEnabled', 'identityEnabled', 'rulesEnabled']) {
    assert.equal(recallOnly[key], true, `只关自动召回时 ${key} 不变`)
  }
})

test('用户说明开关只停自己:关闭后注入空串,其余三层照常,文件和镜像保留', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'resident-profile-'))
  try {
    const profileFile = join(dir, 'profile.md')
    const content = '用户偏好：先给结论'
    await writeFile(profileFile, `${content}\n`, 'utf8')
    const baseCfg = {
      profileFile, profilePollSeconds: 5, curation: { ruleBudgetChars: 600 }, subagentStaticSections: 'same-mind',
    }
    const loggerInfo = logger
    const audit = { write: async () => {} }

    // 缺省 profileEnabled(旧配置/旧快照)照常注入。
    const defHost = captureCtx()
    const defProfile = await registerProfile({ ctx: defHost.ctx, cfg: baseCfg, logger: loggerInfo, audit })
    assert.match(defHost.sections.find((def) => def.name === 'memory:profile').text(ROOT), /先给结论/, '缺省开启')
    defProfile.dispose()

    const cfg = { ...baseCfg, profileEnabled: false }
    const host = captureCtx()
    const profile = await registerProfile({ ctx: host.ctx, cfg, logger: loggerInfo, audit })
    const store = { memories: memoryTable() }
    await store.memories.put('r1', ruleRecord('r1', '提交前先跑全量测试'))
    const rulesHost = captureCtx()
    const rules = registerRules({ ctx: rulesHost.ctx, store, cfg, logger: loggerInfo, audit, noteCounters: () => {} })
    const identityHost = captureCtx()
    const identity = registerIdentity({
      ctx: identityHost.ctx, cfg, logger: loggerInfo, audit,
      identity: { renderText: () => '# 身份卡\n\n我是维克托', current: () => '我是维克托' },
    })

    assert.equal(host.sections.find((def) => def.name === 'memory:profile').text(ROOT), '', '用户说明不注入')
    assert.match(profile.current(), /先给结论/, '内存镜像仍保留,页面/重新开启可用')
    assert.equal(await readFile(profileFile, 'utf8'), `${content}\n`, '文件保持原样')
    assert.match(rulesHost.sections.find((def) => def.name === RULE_SECTION).text(ROOT), /提交前先跑全量测试/, '律法照常注入')
    assert.match(identityHost.sections.find((def) => def.name === IDENTITY_SECTION).text(ROOT), /我是维克托/, '身份卡照常注入')
    profile.dispose()
    rules.dispose()
    identity.dispose()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('身份卡开关只停自己:关闭后注入空串,用户说明和律法照常,文件保留', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'resident-identity-'))
  try {
    const profileFile = join(dir, 'profile.md')
    await writeFile(profileFile, '用户偏好：别只说客套话\n', 'utf8')
    const content = '我是维克托。\n'
    const identityFile = join(dir, 'IDENTITY.md')
    await writeFile(identityFile, content, 'utf8')
    const cfg = {
      identityEnabled: false, profileFile, profilePollSeconds: 5, curation: { ruleBudgetChars: 600 }, subagentStaticSections: 'same-mind',
    }
    const audit = { write: async () => {} }
    const profileHost = captureCtx()
    const profile = await registerProfile({ ctx: profileHost.ctx, cfg, logger, audit })
    const rulesHost = captureCtx()
    const store = { memories: memoryTable() }
    await store.memories.put('r1', ruleRecord('r1', '不确定就说不确定'))
    const rules = registerRules({ ctx: rulesHost.ctx, store, cfg, logger, audit, noteCounters: () => {} })
    const identityHost = captureCtx()
    const identity = registerIdentity({
      ctx: identityHost.ctx, cfg, logger, audit,
      identity: { renderText: () => '# 身份卡\n\n我是维克托。', current: () => '我是维克托。' },
    })

    assert.equal(identityHost.sections.find((def) => def.name === IDENTITY_SECTION).text(ROOT), '', '身份卡不注入')
    assert.match(profileHost.sections.find((def) => def.name === 'memory:profile').text(ROOT), /别只说客套话/, '用户说明照常')
    assert.match(rulesHost.sections.find((def) => def.name === RULE_SECTION).text(ROOT), /不确定就说不确定/, '律法照常')
    assert.equal(await readFile(identityFile, 'utf8'), content, '身份卡文件保持原样')
    profile.dispose()
    rules.dispose()
    identity.dispose()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('行为律法开关只停注入:关闭后不渲染、不写注入计数/溢出审计;规则记录和生效状态保留,其它层照常', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'resident-rules-'))
  try {
    const profileFile = join(dir, 'profile.md')
    await writeFile(profileFile, '用户偏好：先看事实\n', 'utf8')
    const cfg = {
      rulesEnabled: false, profileFile, profilePollSeconds: 5,
      curation: { ruleBudgetChars: 4 }, subagentStaticSections: 'same-mind',
    }
    const store = { memories: memoryTable() }
    await store.memories.put('r1', ruleRecord('r1', '一条明显超出极小预算的生效律法'))
    await store.memories.put('r2', ruleRecord('r2', '短'))
    const counters = []
    const audits = []
    const rulesHost = captureCtx()
    const rules = registerRules({
      ctx: rulesHost.ctx, store, cfg, logger, audit: { write: async (kind) => { audits.push(kind) } },
      noteCounters: (patch) => counters.push(patch),
    })
    const def = rulesHost.sections.find((item) => item.name === RULE_SECTION)
    assert.equal(def.text(ROOT), '', '关闭时不注入任何律法')
    assert.equal(def.text(ROOT), '', '重复装配也不注入')
    assert.deepEqual(counters, [], '不写 inject.ruleChars / ruleOverflow,不把没注入算进漏斗')
    assert.deepEqual(audits, [], '不产生 rule-budget-overflow 等渲染期审计')
    assert.equal(rules.count(), 2, '记录仍是可统计的生效律法')
    assert.equal(store.memories.get('r1').status, 'active', '生效状态保留')
    assert.match(store.memories.get('r1').content, /生效律法/, '正文保留')

    // 同一实例把开关改回开(热更新会热重建,纯对象测试直接验证下一次渲染):预算机制照旧生效。
    cfg.rulesEnabled = true
    assert.match(def.text(ROOT), /^- 短$/m, '重新开启后预算内律法恢复注入,长律法仍受原预算约束')
    assert.ok(counters.length > 0 && counters[0]['inject.ruleOverflow'] === 1, '重新开启后计数恢复真实:注入 1 条、溢出 1 条')
    assert.deepEqual(audits, ['rule-budget-overflow'], '重新开启后才记溢出审计')
    rules.dispose()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
