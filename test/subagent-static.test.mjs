/**
 * 静态段的子代理可见性(§4.6):一个三选一枚举管四层常驻段。
 *
 * 默认 `same-mind` = 子代理看行为律法与 SOUL、不看用户画像与身份卡。
 * 这条默认是**行为变更**(用户画像第一次对子代理不可见),所以矩阵要逐格钉死:
 *  - 三档 × 四层 × (root / subagent) 全表断言,任何一格漂移都红;
 *  - 四层段各自的 provider 都吃到过滤(段注册正确 ≠ 文本被过滤);
 *  - 律法的**计数在过滤之后**(子代理轮次不许写 inject.ruleChars);
 *  - root 会话不受枚举影响(过滤只认 origin,不是"配了 same-mind 就少给谁")。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { IDENTITY_SECTION, IDENTITY_SECTION_ORDER } from '../lib/identity.js'
// registerIdentity 走 `./inject.js` 的门面转出(§2.4):宿主接线只从 inject 取注册器,
// 这里顺带锁住那条转出路径没有被删掉。
import { registerIdentity } from '../lib/inject.js'
import {
  registerProfile,
  registerRules,
  registerSoul,
  RULE_SECTION,
  RULE_SECTION_ORDER,
  SOUL_SECTION,
  staticSectionVisible,
  SUBAGENT_STATIC_MODES,
} from '../lib/sections.js'
import { SOUL_SECTION_ORDER } from '../lib/soul.js'
import { memoryTable } from './helpers.mjs'

/** 段 provider 收到的装配上下文:宿主按 `session.header.origin` 标出子代理。 */
const ROOT = { session: { header: { origin: 'root' } } }
const SUBAGENT = { session: { header: { origin: 'subagent' } } }
const NO_CONTEXT = undefined

/** 期望表(直接照合同写;不从被测代码推)。 */
const EXPECTED = {
  'rules-only': { rules: true, soul: false, profile: false, identity: false },
  'same-mind': { rules: true, soul: true, profile: false, identity: false },
  all: { rules: true, soul: true, profile: true, identity: true },
}

const LAYERS = ['rules', 'soul', 'profile', 'identity']

/** 只收集段注册的假 ctx(registerProfile / registerRules / registerIdentity 用的就是这条接缝)。 */
function captureCtx({ agents } = {}) {
  const sections = []
  /** 段注册返回的注销器调用记录:卸载必须真的走到它(与 cordis 的 fiber 同语义)。 */
  const disposals = []
  const ctx = {
    get: (name) => (name === 'agents' ? agents : undefined),
    inject: (deps, fn) => {
      const registered = []
      fn({
        systemPrompt: {
          section: (def) => {
            sections.push(def)
            const disposer = () => { disposals.push(def.name) }
            registered.push(disposer)
            return disposer
          },
        },
      })
      // 假 fiber:与真 cordis 一样——fiber 一卸载,作用域里注册的段跟着卸。
      return { dispose: async () => { for (const disposer of registered.splice(0)) await disposer() } }
    },
    on: () => () => {},
  }
  return { ctx, sections, disposals }
}

/** 假 agent:段的注册作用域在 agent.ctx 上(与 SOUL 的生产姿势一致)。 */
function fakeAgent(sections) {
  const agent = {
    id: 'a1',
    session: { id: 'a1', header: {} },
    ctx: {
      inject: (deps, fn) => {
        fn({ systemPrompt: { section: (def) => { sections.push(def); return () => {} } } })
        return { dispose: async () => {} }
      },
    },
  }
  return agent
}

const ruleRecord = (id, content, status = 'active') => ({
  id, content, kind: 'rule', source: 'assistant', stagedBy: 'model', importance: 6, confidence: 0.7,
  eventTime: '2026-12-01T00:00:00.000Z', workspaceId: '(unknown)', sessionId: 's-rule', evidence: [], status,
  createdAt: '2026-12-01T00:00:00.000Z',
})

test('子代理可见性矩阵:三档 × 四层 × root/subagent 逐格钉死', () => {
  assert.deepEqual([...SUBAGENT_STATIC_MODES], ['rules-only', 'same-mind', 'all'], '枚举与配置项/页面下拉同一份取值')
  for (const mode of SUBAGENT_STATIC_MODES) {
    const cfg = { subagentStaticSections: mode }
    for (const layer of LAYERS) {
      // root(或用例拿不到上下文的历史装配路径)一律放行:过滤只针对子代理
      assert.equal(staticSectionVisible(cfg, layer, ROOT), true, `${mode}/${layer}:root 会话必须可见`)
      assert.equal(staticSectionVisible(cfg, layer, NO_CONTEXT), true, `${mode}/${layer}:上下文缺席按可见处理(安全方向)`)
      assert.equal(
        staticSectionVisible(cfg, layer, SUBAGENT),
        EXPECTED[mode][layer],
        `${mode}/${layer}:子代理可见性与合同矩阵不一致`,
      )
    }
  }
})

test('子代理可见性:配置缺省/非法取值都按默认 same-mind(不会因为值写错把画像放给子代理)', () => {
  // 缺省:直接调用方不传 cfg
  for (const layer of LAYERS) {
    assert.equal(staticSectionVisible(undefined, layer, SUBAGENT), EXPECTED['same-mind'][layer], `cfg 缺省/「${layer}」按 same-mind`)
    assert.equal(staticSectionVisible({}, layer, SUBAGENT), EXPECTED['same-mind'][layer], `空 cfg/「${layer}」按 same-mind`)
  }
  // 非法取值(旧配置/手改 yaml 写错):同样落到 same-mind,而不是"一个都不过滤"
  const typo = { subagentStaticSections: 'same_mind' }
  assert.equal(staticSectionVisible(typo, 'profile', SUBAGENT), false, '非法值不得把用户画像放给子代理')
  assert.equal(staticSectionVisible(typo, 'identity', SUBAGENT), false, '非法值不得把身份卡放给子代理')
  assert.equal(staticSectionVisible(typo, 'soul', SUBAGENT), true, '非法值落到 same-mind:SOUL 仍可见')
})

test('四层段的 provider 真的吃到过滤:root 有文本、subagent 空串(mode=same-mind)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'subagent-static-'))
  try {
    const profileFile = join(dir, 'profile.md')
    await writeFile(profileFile, '用户偏好:先给结论\n', 'utf8')
    const cfg = { profileFile, profilePollSeconds: 5, subagentStaticSections: 'same-mind', curation: { ruleBudgetChars: 600 } }
    const logger = { info: () => {} }

    // ① L1 画像(宿主层)
    const profileHost = captureCtx()
    const profile = await registerProfile({ ctx: profileHost.ctx, cfg, logger })
    const profileSection = profileHost.sections.find((def) => def.name === 'memory:profile')
    assert.ok(profileSection !== undefined, '画像段已注册')
    assert.match(profileSection.text(ROOT), /用户偏好:先给结论/, 'root:画像照常注入')
    assert.equal(profileSection.text(SUBAGENT), '', 'subagent:画像不外泄')

    // ② 行为律法(宿主层)
    const rulesHost = captureCtx()
    const store = { memories: memoryTable() }
    await store.memories.put('m_rule_1', ruleRecord('m_rule_1', '动手前先给方案确认'))
    const rulesCounters = []
    const rules = registerRules({
      ctx: rulesHost.ctx, store, cfg, logger, audit: { write: async () => {} },
      noteCounters: (patch) => rulesCounters.push(patch),
    })
    const rulesSection = rulesHost.sections.find((def) => def.name === RULE_SECTION)
    assert.ok(rulesSection !== undefined, '律法段已注册')
    assert.match(rulesSection.text(ROOT), /动手前先给方案确认/, 'root:律法照常注入(安全约束)')
    assert.match(rulesSection.text(SUBAGENT), /动手前先给方案确认/, 'same-mind:子代理仍拿到律法')

    // ③ 身份卡(宿主层)
    const identityHost = captureCtx()
    const identityDef = {
      text: '我叫小北',
      renderText: () => '# 身份卡\n\n我叫小北',
    }
    const identity = registerIdentity({ ctx: identityHost.ctx, identity: identityDef, cfg, logger })
    const identitySection = identityHost.sections.find((def) => def.name === IDENTITY_SECTION)
    assert.ok(identitySection !== undefined, '身份卡段已注册')
    assert.equal(identitySection.text(ROOT), '# 身份卡\n\n我叫小北', 'root:身份卡照常注入')
    assert.equal(identitySection.text(SUBAGENT), '', 'subagent:身份卡不外泄(称呼类事实属用户隐私面)')
    // 返回的是 `{dispose}`:卸载必须真的调到段 fiber(热重建要收干净)。
    // 宿主接线层把它包成函数再交给 disposers —— 那一层由 api-console 的"随插件卸载一起卸掉"用例守。
    identity.dispose()
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(identityHost.disposals, [IDENTITY_SECTION], 'dispose() 调到段 fiber 的注销器')

    // ④ SOUL(按 agent 装段)
    const agentSections = []
    const soul = { renderText: () => '# 我的自我设定(SOUL)\n\n我谨慎。', refresh: async () => {} }
    const soulDispose = registerSoul({
      ctx: captureCtx({ agents: { list: () => [fakeAgent(agentSections)] } }).ctx,
      soul, cfg, logger, audit: { write: async () => {} },
    })
    const soulSection = agentSections.find((def) => def.name === SOUL_SECTION)
    assert.ok(soulSection !== undefined, 'SOUL 段已注册')
    assert.match(soulSection.text(ROOT), /我谨慎/, 'root:SOUL 照常注入')
    assert.match(soulSection.text(SUBAGENT), /我谨慎/, 'same-mind:子代理也拿 SOUL(同一颗心)')
    await soulDispose()

    // ⑤ all 档:画像与身份卡对子代理也放行(明示的隐私取舍,由配置决定)
    const allCfg = { ...cfg, subagentStaticSections: 'all' }
    const allHost = captureCtx()
    const allProfile = await registerProfile({ ctx: allHost.ctx, cfg: allCfg, logger })
    assert.equal(allHost.sections.find((def) => def.name === 'memory:profile').text(SUBAGENT).includes('用户偏好'), true, 'all:画像进子代理')
    allProfile.dispose()

    rules.dispose()
    profile.dispose()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('律法可见性矩阵:三档 + 缺省 + 非法值下都对子代理可见(过滤分支在这套枚举下不可达)', () => {
  // 复核结论(不要再造场景了):`registerRules` 的 provider 里确实包着
  // `staticSectionVisible(cfg,'rules',context) ? renderText() : ''`,但三档集合**都**含 rules,
  // 所以"子代理被过滤 ⇒ 不计数"这条路径在当前 schema 取值下**走不到**。这里只把真正成立的东西钉死:
  //   · 每一档(含缺省与非法值兜底)子代理都能拿到律法——安全约束不许漏;
  //   · 有律法才写 `inject.ruleChars`,空律法不刷 0。
  // 破坏点:把 rules 从任一份集合里删掉 → 下面的"子代理必须拿到律法"先红。
  for (const value of [undefined, 'rules-only', 'same-mind', 'all', 'unknown-mode', 'constructor']) {
    assert.equal(
      staticSectionVisible({ subagentStaticSections: value }, 'rules', SUBAGENT),
      true,
      `${String(value)}:子代理必须拿到律法(安全约束)`,
    )
  }

  const cfg = { subagentStaticSections: 'same-mind', curation: { ruleBudgetChars: 600 } }
  const host = captureCtx()
  const store = { memories: memoryTable() }
  store.memories.put('m_rule_1', ruleRecord('m_rule_1', '提交前先跑全量测试'))
  const counters = []
  const logger = { info: () => {} }
  const rules = registerRules({
    ctx: host.ctx, store, cfg, logger, audit: { write: async () => {} },
    noteCounters: (patch) => counters.push(patch),
  })
  const def = host.sections.find((item) => item.name === RULE_SECTION)

  assert.match(def.text(ROOT), /提交前先跑全量测试/, 'root 拿到律法')
  assert.ok(counters.length > 0, '有律法时写注入漏斗计数')
  assert.ok(counters[0]['inject.ruleChars'] > 0, 'root 轮次记律法字数')

  const afterRoot = counters.length
  assert.match(def.text(SUBAGENT), /提交前先跑全量测试/, '子代理同样拿到律法(每一档都含 rules)')
  assert.ok(counters.length > afterRoot, '子代理轮次同样写计数(律法确实渲染了)')
  rules.dispose()

  // 空律法:段返回空串,也不写计数(否则每轮都会刷两个 0)
  const emptyHost = captureCtx()
  const emptyCounters = []
  const emptyRules = registerRules({
    ctx: emptyHost.ctx, store: { memories: memoryTable() }, cfg, logger, audit: { write: async () => {} },
    noteCounters: (patch) => emptyCounters.push(patch),
  })
  const emptyDef = emptyHost.sections.find((item) => item.name === RULE_SECTION)
  assert.equal(emptyDef.text(ROOT), '', '没有律法 → 空段')
  assert.deepEqual(emptyCounters, [], '空律法不写计数')
  emptyRules.dispose()
})

test('非法取值(原型链键)不炸:constructor / __proto__ 等一律按 same-mind 兜底', () => {
  // 复核缺陷:`SUBAGENT_SECTIONS` 曾是普通对象字面量,配置写 'constructor' / '__proto__'
  // 会顺原型链取到函数,`set.has` 直接抛 TypeError —— 注入路径每轮崩。
  for (const value of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', 'same_mind']) {
    for (const layer of LAYERS) {
      let visible
      assert.doesNotThrow(
        () => { visible = staticSectionVisible({ subagentStaticSections: value }, layer, SUBAGENT) },
        `${value}/${layer}:不得抛`,
      )
      assert.equal(visible, EXPECTED['same-mind'][layer], `${value}/${layer}:按 same-mind 兜底(画像/身份卡不放给子代理)`)
    }
  }
})

test('子代理判据:origin 缺失时用 delegationDepth > 0 兜底;{header:{}} 与深度 0 仍按 root 放行', () => {
  const cfg = { subagentStaticSections: 'same-mind' }
  // 宿主明确写了 origin 就以它为准:root 即使带委派深度也按 root 处理
  assert.equal(
    staticSectionVisible(cfg, 'profile', { session: { header: { origin: 'root', delegationDepth: 2 } } }),
    true,
    'origin=root 优先,不被 delegationDepth 干扰',
  )
  // origin 缺失(老派发路径/别的宿主版本)+ 深度 >0:二级判据按子代理过滤
  const depthOnly = { session: { header: { delegationDepth: 1 } } }
  assert.equal(staticSectionVisible(cfg, 'profile', depthOnly), false, '没有 origin 但深度 >0 → 按子代理过滤')
  assert.equal(staticSectionVisible(cfg, 'identity', depthOnly), false, '身份卡同样过滤')
  assert.equal(staticSectionVisible(cfg, 'soul', depthOnly), true, 'same-mind 下 SOUL 仍可见')
  assert.equal(staticSectionVisible(cfg, 'rules', depthOnly), true, '律法永远可见')
  // origin 为 null/空串同样视为"缺失",深度照常生效
  assert.equal(staticSectionVisible(cfg, 'profile', { session: { header: { origin: null, delegationDepth: 1 } } }), false)
  assert.equal(staticSectionVisible(cfg, 'profile', { session: { header: { origin: '', delegationDepth: 1 } } }), false)
  // 深度 0 / 缺失 / 空 header / 连上下文都没有:一律放行(默认可见是安全方向)
  for (const header of [{}, { delegationDepth: 0 }, { origin: '', delegationDepth: 0 }, { origin: null }]) {
    assert.equal(
      staticSectionVisible(cfg, 'profile', { session: { header } }),
      true,
      `header=${JSON.stringify(header)} → 放行`,
    )
  }
  assert.equal(staticSectionVisible(cfg, 'identity', undefined), true, '拿不到装配上下文 → 放行')
})

test('registerIdentity 的 dispose 返回 Promise 并等 fiber 卸完(热重建不会新旧段并存)', async () => {
  // 任务板复核项:dispose 若 fire-and-forget,`await dispose()` 返回时 fiber 可能还没卸干净,
  // 热重建装新段时同一作用域会短暂出现两段同名段。
  let fiberGone = false
  const ctx = {
    get: () => undefined,
    inject: () => ({
      dispose: async () => {
        await new Promise((resolve) => { setTimeout(resolve, 20) })
        fiberGone = true
      },
    }),
    on: () => () => {},
  }
  const identity = registerIdentity({ ctx, identity: { renderText: () => 'x' }, cfg: { subagentStaticSections: 'same-mind' } })
  const pending = identity.dispose()
  assert.equal(typeof pending?.then, 'function', 'dispose 返回可等待的 Promise')
  await pending
  assert.equal(fiberGone, true, 'await 之后 fiber 已卸完(fire-and-forget 时这里还是 false)')
})

test('rules-only 档:子代理只看律法(SOUL 也停);四层序位 405 < 410 < 420 < 430,都关插值', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'subagent-order-'))
  try {
    const profileFile = join(dir, 'profile.md')
    await writeFile(profileFile, '画像正文\n', 'utf8')
    const cfg = { profileFile, profilePollSeconds: 5, subagentStaticSections: 'rules-only' }
    const logger = { info: () => {} }
    const host = captureCtx()
    const profile = await registerProfile({ ctx: host.ctx, cfg, logger })
    const identity = registerIdentity({ ctx: host.ctx, identity: { renderText: () => 'ID' }, cfg, logger })
    const store = { memories: memoryTable() }
    store.memories.put('m_rule_1', ruleRecord('m_rule_1', '先给结论'))
    const rules = registerRules({ ctx: host.ctx, store, cfg, logger, audit: { write: async () => {} } })

    const byName = (name) => host.sections.find((def) => def.name === name)
    // 序位与插值:身份卡 405(SOUL 之前)、画像 420、律法 430;四段都关插值
    assert.equal(byName(IDENTITY_SECTION).order, IDENTITY_SECTION_ORDER)
    assert.equal(IDENTITY_SECTION_ORDER, 405, '身份卡固定在 SOUL(410)之前')
    assert.ok(IDENTITY_SECTION_ORDER < SOUL_SECTION_ORDER, '身份卡先于 SOUL')
    assert.ok(SOUL_SECTION_ORDER < byName('memory:profile').order, 'SOUL 先于画像')
    assert.equal(byName('memory:profile').order, 420)
    assert.ok(byName('memory:profile').order < RULE_SECTION_ORDER, '画像先于律法')
    assert.equal(RULE_SECTION_ORDER, 430)
    for (const name of [IDENTITY_SECTION, 'memory:profile', RULE_SECTION]) {
      assert.equal(byName(name).interpolate, false, `${name} 必须关插值(正文里的 {{…}} 原样保留)`)
    }

    // rules-only 档:子代理只剩律法
    assert.match(byName(RULE_SECTION).text(SUBAGENT), /先给结论/, '子代理拿到律法')
    assert.equal(byName('memory:profile').text(SUBAGENT), '', '子代理不拿画像')
    assert.equal(byName(IDENTITY_SECTION).text(SUBAGENT), '', '子代理不拿身份卡')

    // ⑤ SOUL 在同一档下对子代理为空(用同一份 cfg)
    const agentSections = []
    const disposeSoul = registerSoul({
      ctx: captureCtx({ agents: { list: () => [fakeAgent(agentSections)] } }).ctx,
      soul: { renderText: () => 'SOUL-BODY', refresh: async () => {} },
      cfg, logger, audit: { write: async () => {} },
    })
    const soulDef = agentSections.find((def) => def.name === SOUL_SECTION)
    assert.equal(soulDef.text(SUBAGENT), '', 'rules-only:子代理不拿 SOUL')
    assert.equal(soulDef.text(ROOT), 'SOUL-BODY', 'root 照常')

    // cfg 缺省(旧装配/直接调用方):不过滤,SOUL 对所有上下文可见
    const legacySections = []
    const disposeLegacy = registerSoul({
      ctx: captureCtx({ agents: { list: () => [fakeAgent(legacySections)] } }).ctx,
      soul: { renderText: () => 'SOUL-BODY', refresh: async () => {} },
      logger, audit: { write: async () => {} },
    })
    assert.equal(legacySections.find((def) => def.name === SOUL_SECTION).text(SUBAGENT), 'SOUL-BODY', 'cfg 缺省 → 全部可见(向后兼容)')

    await disposeLegacy()
    await disposeSoul()
    rules.dispose()
    identity.dispose()
    profile.dispose()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
