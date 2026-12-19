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
import { DEFAULT_SENSITIVE_KEYWORDS, prescreenSensitive } from '../lib/text.js'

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

test('默认值:相关性闸门只剩开关 + 单路余弦线(2026-11-24 裁决:纯向量单路)', () => {
  const cfg = defaults()
  assert.equal(cfg.relevanceGate.enabled, true, '闸门默认开(v1.13)')
  // 2026-11-24 裁决:BM25 关键词路删除,闸门只剩 `{ enabled, soloCos }`。
  // 按**键集合**断言(而不是只删旧值断言):把共识线 / BM25 档加回来的实现必须让这条红。
  assert.deepEqual(
    Object.keys(cfg.relevanceGate).sort(),
    ['enabled', 'soloCos'],
    '闸门只有开关 + 注入余弦下限',
  )
  assert.equal(cfg.relevanceGate.soloCos, 0.55, '注入余弦下限默认 0.55(与 DESIGN §5 一致)')
  // 配置账本删除项:整个 bm25 配置对象与两个纯 BM25 档键都不该再出现。
  assert.equal(cfg.bm25, undefined, 'bm25 配置对象已随关键词路整体删除')
  assert.equal(cfg.relevanceGate.consensusCos, undefined, '共识线(cos)已删')
  assert.equal(cfg.relevanceGate.consensusBm25, undefined, '共识线(BM25)已删')
  assert.equal(cfg.relevanceGate.soloBm25, undefined, 'BM25 单路线已删')
  assert.equal(cfg.relevanceGate.bm25OnlyMin, undefined, '纯 BM25 档已删')
  assert.equal(cfg.relevanceGate.bm25OnlyMinPoolSize, undefined, '纯 BM25 档池子阈值已删')
})

// ── §16.12 记忆整理:新增 4 项、移除 10+ 项 ─────────────────────────────────
//
// 这些键进的是"配置账本"而不是"任意可选值":值错了 → 整理层默认行为错;
// 键长回来 → `check-config-ledger` 与 §10 账本对不上,而账本门禁不在本文件里,
// 所以这里用**键集合**断言把"悄悄加回退役键"挡在单测阶段。

test('默认值:整理层四项(curation.enabled/intervalHours/idleDays/ruleBudgetChars)', () => {
  const cfg = defaults()
  assert.deepEqual(
    cfg.curation,
    { enabled: true, intervalHours: 5, idleDays: 90, ruleBudgetChars: 600 },
    '§16.12.1 的四项与默认值',
  )
  // 破坏点:把 EVENT_MAX_PER_BATCH 做成配置项塞进 curation → 键集合断言红。
  assert.deepEqual(
    Object.keys(cfg.curation).sort(),
    ['enabled', 'idleDays', 'intervalHours', 'ruleBudgetChars'],
    '单批事件上限是解析侧常量(§16.5.1),不做配置项',
  )
  // 显式关闭:整理层总开关可关,且不改变其余三项的值。
  const off = resolveConfig(Config['~standard'].validate({ curation: { enabled: false } }).value)
  assert.equal(off.curation.enabled, false)
  assert.equal(off.curation.intervalHours, 5, '只关开关不影响其余默认值')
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
    [
      'archiveDurationDays', 'archiveThreshold', 'challengeHalfLifeDays', 'evidenceLogisticSlope',
      'evidenceMaxEntries', 'evidenceWeights', 'reinforceHalfLifeDays', 'timeDecayBands',
    ],
    'state TTL / 高重要度豁免 / 配额三组键都已移除',
  )
  assert.deepEqual(
    Object.keys(cfg.scoring).sort(),
    ['entityBoost', 'entityWindowTurns', 'remoteFactor', 'stagedFactor', 'workspaceBoost'],
    'supersededFactor / validUntilFactor 随关系与有效期退役',
  )
  for (const key of ['stateTtlDays', 'stateTtlNumericDays', 'highImportanceMin', 'highQuotaRatio']) {
    assert.equal(Object.hasOwn(cfg.decay, key), false, `decay.${key} 已移除(§16.12.3)`)
  }
  for (const key of ['supersededFactor', 'validUntilFactor']) {
    assert.equal(Object.hasOwn(cfg.scoring, key), false, `scoring.${key} 已移除(§16.12.2)`)
  }
})

test('默认值:relationCandidateTopK 保留且默认 8(§16.5.3 候选集只用于判 topic 归属)', () => {
  const cfg = defaults()
  // 关系判断退役 ≠ 候选集退役:提炼仍要拿本批原文检索 top-K 既有事件来判 topic 归属。
  // 破坏点:把它当"关系相关键"一并删掉 → 提炼候选集恒空,topic 复用失效。
  assert.equal(Object.hasOwn(cfg, 'relationCandidateTopK'), true, '候选集大小仍是配置项')
  assert.equal(cfg.relationCandidateTopK, 8, '默认 8(§16.5.3)')
})

// ── §17 身份卡 + §4.6 子代理可见性:新增 4 项 ─────────────────────────────────

test('默认值:身份卡三项(identityFile 空 = $DSH_HOME/IDENTITY.md / identityMaxChars 2000 / identityPollSeconds 5)', () => {
  const cfg = defaults()
  // identityFile 空串不是"没配"的含糊状态:它明确表示"用默认位置",所以默认值必须是空串,
  // 不能预填一个绝对路径(那样换 DSH_HOME 的用户会被钉死在旧机器路径上)。
  assert.equal(cfg.identityFile, '', '默认走 $DSH_HOME/IDENTITY.md')
  assert.equal(cfg.identityMaxChars, 2000, '写入与注入上限默认 2000(与 SOUL 同量级)')
  assert.equal(cfg.identityPollSeconds, 5, '外部手改探测默认 5 秒')
  // 破坏点:把默认值改成别的数字/预填路径 → 上面三条红
  const custom = resolveConfig(Config['~standard'].validate({
    identityFile: '~/IDENTITY.md',
    identityMaxChars: 500,
    identityPollSeconds: 0,
  }).value)
  assert.equal(custom.identityFile, '~/IDENTITY.md', '显式配置原样保留(展开在代码侧做)')
  assert.equal(custom.identityMaxChars, 500)
  assert.equal(custom.identityPollSeconds, 0, '0 是合法取值(代码侧夹到 1 秒),不在 schema 层拒绝')
})

test('边界:identityMaxChars 只收 1–20000(0 / 负数 / 超硬顶在 schema 层拒绝)', () => {
  // 复核修复:上限与页面预览(20k)是同一个数;0/负数会让"上限"变成"不注入"或"不设防",
  // 都在 schema 层挡掉,而不是等运行时猜。
  for (const value of [0, -1, 0.5, 20_001, 100_000]) {
    const result = Config['~standard'].validate({ identityMaxChars: value })
    assert.ok(Array.isArray(result.issues) && result.issues.length > 0, `${value} 越界必须被拒绝`)
  }
  for (const value of [1, 20_000]) {
    const cfg = resolveConfig(Config['~standard'].validate({ identityMaxChars: value }).value)
    assert.equal(cfg.identityMaxChars, value, `${value} 是合法取值`)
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

test('默认值:本地重排默认不配置模型(旧余弦行为不变)，开启后的冻结策略默认值为宽池4倍/闸门0.46', () => {
  const cfg = defaults()
  assert.equal(cfg.rerank.enabled, true, '重排总开关默认允许，但必须配置模型路径且模型就绪才生效')
  assert.equal(cfg.rerank.modelPath, '', '默认不指定重排模型：未配置时检索完全走旧余弦路径')
  assert.equal(cfg.rerank.gateSoloCos, 0.46, '重排就绪时的注入候选余弦下限')
  assert.equal(cfg.rerank.candidateMultiplier, 4, '重排就绪时 4×injectMaxItems=20 条候选')
  assert.equal(cfg.rerank.injectMinRelevance, 0.001, '重排生效后最高重排分低于 0.001 则本轮零注入')
  assert.equal(cfg.rerank.contextSize, 1024)
  assert.equal(cfg.rerank.timeoutMs, 1500, '单次重排等待上限；在线还受 inlineBudgetMs 总预算约束')
  assert.equal(cfg.rerank.input, 'content', '默认把整条记忆正文交给重排')
  assert.equal(cfg.relevanceGate.soloCos, 0.55, '既有原闸门默认值不动：未启用重排时行为原样')
  assert.equal(cfg.candidateMultiplier, 2, '既有候选倍数默认值不动')
  assert.equal(cfg.inlineBudgetMs, 600, '正式在线内联延迟总预算默认 600ms（用户 2026-12-18 明确选择）')

  const badInput = Config['~standard'].validate({ rerank: { input: 'full' } })
  assert.ok(Array.isArray(badInput.issues) && badInput.issues.length > 0, '不认识的输入模式要被 schema 拒绝')
  const badContext = Config['~standard'].validate({ rerank: { contextSize: 8 } })
  assert.ok(Array.isArray(badContext.issues) && badContext.issues.length > 0, '重排上下文过小要被拒绝')
  const badMinRelevance = Config['~standard'].validate({ rerank: { injectMinRelevance: 1.1 } })
  assert.ok(Array.isArray(badMinRelevance.issues) && badMinRelevance.issues.length > 0, '注入阈值必须在 0..1')
})
