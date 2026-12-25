/**
 * 配置默认值回归:默认值本身就是用户可见行为,改默认值必须改这里。
 *
 * R4(0.6.6,2026-11-08 决定,见 docs/legacy/REVIEW.md R4):个人单人使用场景下不做敏感自动标记——
 * `sensitiveKeywords` 默认空、`sensitiveNoCross` 默认关;字段、开关与手动标记保留。
 * 理由是实测 5/5 条 L0 被"包含就算"的初筛误标(emo⊂memory、NDA⊂standard、诊断⊂诊断卡),
 * 而 sensitive 唯一效果是不跨 workspace 注入——对单人本机没有价值,误伤却是实打实的。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Config } from '../lib/config.js'
import { resolveConfig } from '../lib/compat.js'
import { apply } from '../lib/index.js'
import { DEFAULT_SENSITIVE_KEYWORDS, prescreenSensitive } from '../lib/text.js'
import { createFakeCtx, fakeLlm, fakeSession, lexicalReranker, testConfig, turnEvents, waitFor } from './helpers.mjs'

const defaults = () => resolveConfig(Config['~standard'].validate(undefined).value)

test('默认值:敏感自动标记关闭(sensitiveNoCross=false、sensitiveKeywords=[])', () => {
  const cfg = defaults()
  assert.equal(cfg.sensitiveNoCross, false, 'R4:sensitive 默认不跨域拦截(开关默认关)')
  assert.deepEqual(cfg.sensitiveKeywords, [], 'R4:默认词表为空,不做关键词初筛')
})

test('默认值:预设敏感词表仍保留,供用户手动开启时参考', () => {
  assert.ok(DEFAULT_SENSITIVE_KEYWORDS.length >= 40, '预设清单保留(不随默认值删除)')
  assert.ok(DEFAULT_SENSITIVE_KEYWORDS.includes('诊断'), '预设清单仍是原来那套类目')
  // 词表为空 = 初筛恒不命中:技术文本不再被误标(默认行为)
  assert.equal(prescreenSensitive('memory standard 诊断卡 NDA', []), false, '空词表不误标技术文本')
  // 机制本身还在:显式传入词表时照常命中(用户打开开关后可用)
  assert.equal(prescreenSensitive('memory standard 诊断卡', ['诊断']), true, '显式词表仍生效')
})

test('默认值可被用户显式覆盖(打开开关 + 自填词表)', () => {
  const cfg = resolveConfig(Config['~standard'].validate({
    sensitiveNoCross: true,
    sensitiveKeywords: ['诊断', '薪酬'],
  }).value)
  assert.equal(cfg.sensitiveNoCross, true, '显式打开开关生效')
  assert.deepEqual(cfg.sensitiveKeywords, ['诊断', '薪酬'], '显式词表生效')
})

test('默认值:唯一注入门槛是重排分 0.001;旧余弦闸门/及格线/冷启动配置已撤', () => {
  const cfg = defaults()
  assert.equal(cfg.relevanceGate, undefined, 'relevanceGate(开关+soloCos)整套撤掉')
  assert.equal(cfg.vectorMinScore, undefined, '旧余弦候选及格线已撤')
  assert.equal(cfg.coldStartMinLocal, undefined, '旧冷启动余弦收紧已撤')
  assert.equal(cfg.candidateMultiplier, undefined, '旧顶层候选倍数已撤(归入 rerank)')
  assert.equal(cfg.bm25, undefined, 'bm25 配置对象已随关键词路整体删除')
  assert.equal(cfg.rerank.injectMinRelevance, 0.001, '唯一注入门槛默认 0.001')
  assert.equal(cfg.rerank.gateSoloCos, undefined, '重排后的余弦门槛已撤')
  assert.equal(cfg.rerank.candidateMultiplier, 4)
})

test('旧保存配置可打开:含已撤 relevanceGate/gateSoloCos/vectorMinScore 等键仍校验通过,保留的新字段照常生效', () => {
  const old = {
    relevanceGate: { enabled: true, soloCos: 0.55 },
    vectorMinScore: 0.2,
    coldStartMinLocal: 10,
    candidateMultiplier: 2,
    rerank: { enabled: true, modelPath: '/old/reranker.gguf', gateSoloCos: 0.46, candidateMultiplier: 4, injectMinRelevance: 0.001 },
  }
  const result = Config['~standard'].validate(old)
  assert.equal(result.issues, undefined, `旧配置不得校验失败:${JSON.stringify(result.issues ?? [])}`)
  const cfg = resolveConfig(result.value)
  assert.equal(cfg.rerank.modelPath, '/old/reranker.gguf', '仍保留的必需重排路径照常读入')
  assert.equal(cfg.rerank.injectMinRelevance, 0.001)
  assert.equal(cfg.inlineBudgetMs, 600, '其它现行默认值照常补齐')
})

// ── §16.12 记忆整理:新增 4 项、移除 10+ 项 ─────────────────────────────────
//
// 这些键进的是"配置账本"而不是"任意可选值":值错了 → 整理层默认行为错;
// 键长回来 → `check-config-ledger` 与 §10 账本对不上,而账本门禁不在本文件里,
// 所以这里用**键集合**断言把"悄悄加回退役键"挡在单测阶段。

test('默认值:整理层三项(curation.enabled/intervalHours/ruleBudgetChars)', () => {
  const cfg = defaults()
  assert.deepEqual(
    cfg.curation,
    { enabled: true, intervalHours: 5, ruleBudgetChars: 600 },
    '旧 idleDays 已随旧整理器删除,只保留现行三项',
  )
  assert.deepEqual(
    Object.keys(cfg.curation).sort(),
    ['enabled', 'intervalHours', 'ruleBudgetChars'],
    '旧整理器专用的 idleDays 等键不得长回来',
  )
  // 显式关闭:整理层总开关可关,且不改变其余两项的值。
  const off = resolveConfig(Config['~standard'].validate({ curation: { enabled: false } }).value)
  assert.equal(off.curation.enabled, false)
  assert.equal(off.curation.intervalHours, 5, '只关开关不影响其余默认值')
  assert.equal(off.curation.ruleBudgetChars, 600)
})

test('配置账本:§16 移除的键不得长回来(顶层 + decay + scoring 键集合)', () => {
  const cfg = defaults()
  const removedTop = [
    'lessonResidentItems', // 常驻 lesson 取消(§16.11)
    'residentLineChars', // 只服务常驻 lesson 行的截断
    'pastStateDays', // "过去的事"分区随 temporal 删除(B4=b)
    'pastEpisodeDays',
    'extractMaxFacts', // "一批 N 条"退役
  ]
  for (const key of removedTop) {
    assert.equal(Object.hasOwn(cfg, key), false, `${key} 已从 schema 删除(§16.12.2)`)
  }
  // decay / scoring 是嵌套对象:用键集合锁住,加回任意一个退役键都会红。
  assert.deepEqual(
    Object.keys(cfg.decay).sort(),
    ['timeDecayBands'],
    '只保留现行时间衰减阶梯;旧证据半衰期/旧自动归档字段均已移除',
  )
  assert.deepEqual(
    Object.keys(cfg.scoring).sort(),
    ['remoteFactor', 'workspaceBoost'],
    '只保留工作区与异地系数;实体、暂存、证据与旧融合系数均已移除',
  )
  assert.equal(Object.hasOwn(cfg, 'rrfK'), false, '旧 RRF 常数已从默认配置移除')
  assert.equal(Object.hasOwn(Config.dict, 'rrfK'), false)
  for (const key of [
    'reinforceHalfLifeDays', 'challengeHalfLifeDays', 'evidenceLogisticSlope',
    'evidenceWeights', 'evidenceMaxEntries', 'archiveThreshold', 'archiveDurationDays',
  ]) {
    assert.equal(Object.hasOwn(Config.dict.decay.dict, key), false, `decay.${key} 不应再定义`)
  }
  for (const key of ['stagedFactor', 'entityBoost', 'entityWindowTurns']) {
    assert.equal(Object.hasOwn(Config.dict.scoring.dict, key), false, `scoring.${key} 不应再定义`)
  }
  for (const key of ['stateTtlDays', 'stateTtlNumericDays', 'highImportanceMin', 'highQuotaRatio']) {
    assert.equal(Object.hasOwn(cfg.decay, key), false, `decay.${key} 已移除(§16.12.3)`)
  }
  for (const key of ['supersededFactor', 'validUntilFactor']) {
    assert.equal(Object.hasOwn(cfg.scoring, key), false, `scoring.${key} 已移除(§16.12.2)`)
  }
})

test('旧提炼/核验/整理配置已从默认配置面退场', () => {
  const cfg = defaults()
  for (const key of [
    'memoryPipeline', 'extractBatchTurns', 'verifyBeforeInject', 'verifyIntervalDays',
    'nonTextExts', 'verifyContentReserveMs', 'relationCandidateTopK', 'stagingAutoArchiveDays',
  ]) {
    assert.equal(Object.hasOwn(cfg, key), false, `${key} 不应再出现在默认配置`)
    assert.equal(Object.hasOwn(Config.dict, key), false, `${key} 不应再定义在 Config schema`)
  }
  assert.equal(Object.hasOwn(cfg.curation, 'idleDays'), false, 'curation.idleDays 已删除')
  assert.equal(Object.hasOwn(Config.dict.curation.dict, 'idleDays'), false)
})

test('旧保存配置兼容:memoryPipeline:"legacy" 与其它已撤键仍被接受,但不再定义也不生效', () => {
  const legacy = {
    memoryPipeline: 'legacy',
    extractBatchTurns: 6,
    verifyBeforeInject: true,
    verifyIntervalDays: 7,
    nonTextExts: ['.png', '.pdf'],
    verifyContentReserveMs: 50,
    relationCandidateTopK: 8,
    stagingAutoArchiveDays: 30,
    curation: { enabled: true, idleDays: 90, ruleBudgetChars: 600 },
    rrfK: 60,
    scoring: { workspaceBoost: 1.5, stagedFactor: 0.7, entityBoost: 1.1, entityWindowTurns: 3 },
    decay: {
      timeDecayBands: [[7, 1], [30, 0.8]], reinforceHalfLifeDays: 30, challengeHalfLifeDays: 180,
      evidenceWeights: { user: 1, system: 0.5 }, evidenceLogisticSlope: 1, evidenceMaxEntries: 64,
      archiveThreshold: -2, archiveDurationDays: 14,
    },
  }
  const result = Config['~standard'].validate(legacy)
  assert.equal(result.issues, undefined, `旧配置不得校验失败:${JSON.stringify(result.issues ?? [])}`)
  const cfg = resolveConfig(result.value)
  // schemastery 对未声明的旧键按原样带过(与既有 identityMaxChars/openingDigest 回归一致),
  // 但现行配置面未定义它们,运行时代码也不读取;保留的现行项仍按默认值解包。
  assert.equal(cfg.curation.enabled, true)
  assert.equal(cfg.curation.intervalHours, 5, '未提供的现行整理字段照常补默认值')
  assert.equal(cfg.curation.ruleBudgetChars, 600)
  assert.equal(cfg.autoRecall, true)
  assert.equal(cfg.inlineBudgetMs, 600)
  assert.equal(cfg.scoring.workspaceBoost, 1.5, '仍保留的现行排序项照常读入')
  assert.deepEqual(cfg.decay.timeDecayBands, [[7, 1], [30, 0.8]], '仍保留的时间阶梯照常读入')
  assert.equal(Object.hasOwn(Config.dict, 'rrfK'), false, '旧键仅被校验器宽容透传,不在现行配置面定义')
  for (const [group, key] of [
    ['scoring', 'stagedFactor'], ['scoring', 'entityBoost'], ['scoring', 'entityWindowTurns'],
    ['decay', 'reinforceHalfLifeDays'], ['decay', 'challengeHalfLifeDays'], ['decay', 'evidenceWeights'],
    ['decay', 'evidenceLogisticSlope'], ['decay', 'evidenceMaxEntries'], ['decay', 'archiveThreshold'],
    ['decay', 'archiveDurationDays'],
  ]) {
    assert.equal(Object.hasOwn(Config.dict[group].dict, key), false, `${group}.${key} 不再定义`)
  }
  for (const key of ['memoryPipeline', 'extractBatchTurns', 'verifyBeforeInject', 'verifyIntervalDays', 'nonTextExts', 'verifyContentReserveMs', 'relationCandidateTopK', 'stagingAutoArchiveDays']) {
    assert.equal(Object.hasOwn(defaults(), key), false, `${key} 已从现行默认配置剔除`)
    assert.equal(Object.hasOwn(Config.dict, key), false, `${key} 已从配置 schema 剔除`)
  }
  assert.equal(Object.hasOwn(Config.dict.curation.dict, 'idleDays'), false, 'curation.idleDays 已从配置 schema 剔除')
})

test('旧配置 memoryPipeline:"legacy" 启动后仍只走现行纪要→主题笔记通道,不产出旧 event/pending', async () => {
  const canned = JSON.stringify({ note: '用户说这个项目统一使用 pnpm 管理依赖。', ruleHints: [], soulSignal: null, soulContent: null, soulSummary: null })
  const llm = fakeLlm(canned)
  llm.listProviders = () => [{ id: 'fake', name: 'Fake' }]
  const services = {
    llm,
    timer: {},
    agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) },
  }
  const fake = createFakeCtx({ services })
  fake.ctx.get = (name) => {
    if (name === 'storageDomain') return fake.fakeStorageDomain
    if (name === 'neuralMindTestReranker') return lexicalReranker()
    return services[name]
  }
  // 与生产同路:先经 Config 校验并解包,旧键被接受但不进入任何现行分支。
  const legacy = testConfig({
    memoryPipeline: 'legacy',
    extractEnabled: true,
    extractMaxInputChars: 256,
    curation: { enabled: false },
    llm: { extract: 'fake/model', overview: 'fake/model' },
  })
  assert.equal(legacy.memoryPipeline, 'legacy', '旧值保留用于诊断,但运行时不再读取')
  await apply(fake.ctx, legacy)
  try {
    const session = fakeSession('s-legacy-config', { cwd: '/nonexistent-dir' })
    const userText = '我们项目依赖管理统一用 pnpm，别的不要用。'.repeat(20)
    for (const event of turnEvents(1, 0, userText, '好的。')) fake.emit('session/event', session, event)
    assert.ok(await waitFor(() => (fake.tables.captures?.size ?? 0) === 1, { timeoutMs: 4000 }), '现行纪要通道照常产出 capture')
    const captured = [...fake.tables.captures.entries()][0][1]
    assert.equal(captured.content.includes('pnpm'), true)
    const legacyRows = [...(fake.tables.memories?.entries?.() ?? [])].map(([, row]) => row).filter((row) => row.kind === 'event' || row.kind === 'pending')
    assert.deepEqual(legacyRows, [], '明确写 legacy 也不再产出旧 event/pending')
    assert.equal(llm.calls.length, 1, '只调用一次纪要模型')
  } finally {
    await fake.dispose()
  }
})

// ── §17 身份卡 + §4.6 子代理可见性:新增 4 项 ─────────────────────────────────

test('默认值:身份卡保留路径与轮询两项;identityMaxChars 与 soulMaxChars 已从配置退场', () => {
  const cfg = defaults()
  // identityFile 空串不是"没配"的含糊状态:它明确表示"用默认位置",所以默认值必须是空串,
  // 不能预填一个绝对路径(那样换 DSH_HOME 的用户会被钉死在旧机器路径上)。
  assert.equal(cfg.identityFile, '', '默认走 $DSH_HOME/IDENTITY.md')
  assert.equal(cfg.identityPollSeconds, 5, '外部手改探测默认 5 秒')
  for (const key of ['identityMaxChars', 'soulMaxChars', 'openingDigest', 'openingDigestDays', 'digestLineChars', 'digestBlockChars']) {
    assert.equal(Object.hasOwn(cfg, key), false, `${key} 已从现行配置退场`)
  }
  const custom = resolveConfig(Config['~standard'].validate({
    identityFile: '~/IDENTITY.md',
    identityPollSeconds: 0,
  }).value)
  assert.equal(custom.identityFile, '~/IDENTITY.md', '显式配置原样保留(展开在代码侧做)')
  assert.equal(custom.identityPollSeconds, 0, '0 是合法取值(代码侧夹到 1 秒),不在 schema 层拒绝')
})

test('旧配置兼容:已撤字数上限与近期动态键不报错、不生效、不成为现行配置', () => {
  for (const legacy of [
    { identityMaxChars: 0 },
    { identityMaxChars: 50_000 },
    { soulMaxChars: 2000 },
    { openingDigest: true, openingDigestDays: 7, digestLineChars: 100, digestBlockChars: 300 },
  ]) {
    const result = Config['~standard'].validate(legacy)
    assert.equal(result.issues, undefined, `旧键不应让配置校验失败: ${JSON.stringify(legacy)}`)
    const cfg = resolveConfig(result.value)
    // schemastery 会原样带过未知旧键供迁移审计,但默认配置面不再定义它们,运行时代码也不读取。
    for (const key of Object.keys(legacy)) {
      assert.equal(Object.hasOwn(defaults(), key), false, `${key} 不在现行默认配置`)
    }
    assert.equal(cfg.autoRecall, true, '其它现行默认值照常生效')
  }
})

test('默认值:subagentStaticSections 默认 same-mind,且只接受三档枚举(写错即校验失败)', () => {
  const cfg = defaults()
  assert.equal(cfg.subagentStaticSections, 'same-mind', '默认"同一颗心":子代理看律法 + SOUL,不看画像与身份卡')
  // 三档都收(页面下拉的候选就是这三个)
  for (const mode of ['rules-only', 'same-mind', 'all']) {
    const picked = resolveConfig(Config['~standard'].validate({ subagentStaticSections: mode }).value)
    assert.equal(picked.subagentStaticSections, mode, `${mode} 是合法取值`)
  }
  // 四层段的过滤按这个枚举走,拼错就是"隐私面说不清":
  // 保存一个错值时宿主配置校验必须当场拒绝,而不是静默落到某个档。
  const bad = Config['~standard'].validate({ subagentStaticSections: 'same_mind' })
  assert.ok(Array.isArray(bad.issues) && bad.issues.length > 0, '非法取值必须被 schema 拒绝')
  assert.match(JSON.stringify(bad.issues), /rules-only/, '错误信息要列出合法取值')
})

test('默认值:本地重排是必需组件(模型仍需手选)，参数为宽池4倍/唯一门槛0.001', () => {
  const cfg = defaults()
  assert.equal(cfg.rerank.enabled, true, '重排开关默认开')
  assert.equal(cfg.rerank.modelPath, '', '默认不指定重排模型:由用户通过模型面板下载并选用,未选时语义检索不可用而不是退余弦')
  assert.equal(cfg.rerank.gateSoloCos, undefined, '不再有重排后的余弦门槛')
  assert.equal(cfg.rerank.candidateMultiplier, 4, '重排就绪时 4×injectMaxItems=20 条候选')
  assert.equal(cfg.rerank.injectMinRelevance, 0.001, '唯一注入门槛:最高重排分低于 0.001 则本轮零注入')
  assert.equal(cfg.rerank.contextSize, 1024)
  assert.equal(cfg.rerank.timeoutMs, 1500, '单次重排等待上限；在线还受 inlineBudgetMs 总预算约束')
  assert.equal(cfg.rerank.input, 'content', '默认把整条记忆正文交给重排')
  assert.equal(cfg.relevanceGate, undefined, '旧余弦闸门已不存在')
  assert.equal(cfg.inlineBudgetMs, 600, '正式在线内联延迟总预算默认 600ms（用户 2026-12-18 明确选择）')

  const badInput = Config['~standard'].validate({ rerank: { input: 'full' } })
  assert.ok(Array.isArray(badInput.issues) && badInput.issues.length > 0, '不认识的输入模式要被 schema 拒绝')
  const badContext = Config['~standard'].validate({ rerank: { contextSize: 8 } })
  assert.ok(Array.isArray(badContext.issues) && badContext.issues.length > 0, '重排上下文过小要被拒绝')
  const badMinRelevance = Config['~standard'].validate({ rerank: { injectMinRelevance: 1.1 } })
  assert.ok(Array.isArray(badMinRelevance.issues) && badMinRelevance.issues.length > 0, '注入阈值必须在 0..1')
})

// ── 配置说明如实:与实现对齐 ─────────────────────────────────────────────────
//
// 说明文案会进宿主设置镜像,也是用户判断"要不要清空 baseUrl"的唯一依据之一;
// 文案与实现相反比没有说明更糟,所以把关键语义钉在单测里。

test('配置说明:内置模型与外部端点可并存,纯本地需清空 baseUrl/modelId', () => {
  const semantic = Config.dict.semanticSearch.dict
  const local = semantic.localModelPath.meta.description
  const baseUrl = semantic.baseUrl.meta.description
  const modelId = semantic.modelId.meta.description
  // 实现(lib/embed-route.js):双路并存、公开工作区外部优先并同时写内置、隐私工作区只走内置、外部失败回落内置。
  for (const needle of ['并存', '公开工作区', '外部优先', '同时写内置', '隐私工作区只走内置', '回落内置', '清空 baseUrl']) {
    assert.ok(local.includes(needle), `localModelPath 说明应包含「${needle}」: ${local}`)
  }
  assert.doesNotMatch(local, /二选一|不再看/, '不能再写与实现相反的"二选一/不再看 baseUrl"')
  assert.doesNotMatch(baseUrl, /空 = 不召回/, '只配内置模型时 baseUrl 留空仍可召回')
  assert.match(baseUrl, /内置/, 'baseUrl 说明要讲清留空只是不用外部端点')
  assert.match(modelId, /baseUrl|外部端点/, 'modelId 说明要讲清外部端点需两项都填')
})

test('配置说明:soulEditDailyBudget 按本地日界;旧 extractBatchTurns 配置项已移除', () => {
  const budget = Config.dict.soulEditDailyBudget.meta.description
  assert.ok(budget.includes('本地日界'), `应说明按本地日界: ${budget}`)
  assert.equal(budget.includes('UTC'), false, '实现(lib/soul.js dayOf → util.localDate)统一按本地日,不按 UTC')
  assert.equal(Config.dict.extractBatchTurns, undefined, '只服务旧提炼管线的配置项已删除')
})

test('配置说明:自定义下载镜像后只用该镜像,不再自动回退官方或内置镜像', () => {
  const mirror = Config.dict.semanticSearch.dict.modelMirror.meta.description
  for (const needle of ['自定义镜像', '只用该镜像', '不再自动回退', '官方', '内置']) {
    assert.ok(mirror.includes(needle), `modelMirror 说明应包含「${needle}」: ${mirror}`)
  }
  assert.match(mirror, /hf-mirror\.com/, '内置回退镜像域名要写清,用户才知道默认走什么')
})
