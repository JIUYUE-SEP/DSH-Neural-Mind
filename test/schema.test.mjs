/**
 * domain spec 契约测试:表名/域名必须通过存储层的命名规则。
 *
 * 为什么单独有这个文件:`@deepseek-ai/dsh-storage` 的 `UNIT_NAME_RE = /^[a-z][a-z0-9_]*$/`
 * (packages/storage/storage/src/backend.ts:10)不允许驼峰,而 `storageDomain.open()` 对不合规的表名
 * **抛错**——插件的 `openStore` 会因此静默降级成纯内存态(重启失忆)。
 * 这条真实事故发生在 v1.9 第 1 步(表名写成 `soulHistory`),只在真机 e2e 里暴露;
 * 这里补一条无依赖的断言,把同类错误挡在单测阶段。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  domainSpec, DOMAIN_NAME, DOMAIN_VERSION, batchDomainSpec, BATCH_DOMAIN_NAME, globalState,
  digestDomainSpec, DIGEST_DOMAIN_NAME, DIGEST_DOMAIN_VERSION, topicRecord, runRecord,
  usageDomainSpec, USAGE_DOMAIN_NAME, USAGE_DOMAIN_VERSION, usageDayRecord, usageRecentRecord,
  memoryRecord, hotEntry, noteRecord, captureRecord, notesDomainSpec, NOTES_DOMAIN_VERSION,
} from '../lib/schema.js'

/** 与 @deepseek-ai/dsh-storage 的 UNIT_NAME_RE 保持一致(域名与表名共用同一条规则)。 */
const UNIT_NAME_RE = /^[a-z][a-z0-9_]*$/

test('domain spec:域名与每个表名都符合存储层命名规则(禁驼峰/连字符)', () => {
  const spec = domainSpec()
  assert.match(spec.name, UNIT_NAME_RE, `域名不合规: ${spec.name}`)
  for (const name of Object.keys(spec.tables)) {
    assert.match(name, UNIT_NAME_RE, `表名不合规(会被 storageDomain.open 拒绝): ${name}`)
  }
  assert.equal(spec.name, DOMAIN_NAME)
})

test('domain spec:声明了本次用到的六张表,版本纪律按 §1/§16.3.2 执行', () => {
  const spec = domainSpec()
  assert.deepEqual(
    Object.keys(spec.tables).sort(),
    ['audit', 'hotbuffer', 'memories', 'outbox', 'soul_history', 'soul_signals'],
  )
  // v1 → v2(V1.1 第 3 步):evidenceEvent 新增可选 targetId;
  // v2 → v3(2026-11-09 改名):域名换新 + global 增迁移标记;
  // v3 → v4(2026-11-24,P0 向量按模型存):`vectors[模型指纹]` 语义变更;
  // v4 → v5(2026-12-03,§16):kind 换成 event/pending/rule/soul、删 temporal 等、新增 topic/points。
  // v5 → v6(2026-12-21):memoryRecord / hotEntry 新增可选 tz(写入时区),旧记录缺省合法。
  // v6 → v7(2026-12-22):hotEntry / outboxItem 新增可选 workspacePath(实际工作目录),旧记录缺省合法。
  // v7 → v8(2026-12-23):hotEntry / outboxItem 新增可选 branchName(来源 git 分支),旧记录缺省合法。
  // v8 → v9(2026-12-25):移除已废弃的 evidence/evidenceEvent 与 negativeSince,旧域仍可打开读取。
  assert.equal(spec.version, 9, '移除已废弃字段按存储版本纪律升到 v9')
  assert.equal(DOMAIN_VERSION, 9)
  assert.deepEqual(spec.compatibleVersions, [1, 2, 3, 4, 5, 6, 7, 8], '旧版本号保留,旧域可照常打开读取')
  assert.equal(spec.layout, 'per-record')
  assert.equal(spec.invalidRecords, 'backup-and-skip')
})

test('domain spec:旧域名 spec 已退场(§16.14.1 清库上线,不写迁移)', async () => {
  // 迁移逻辑同批删除后,模块里不应再有任何 legacyDomainSpec / LEGACY_DOMAIN_NAME 导出。
  // 破坏点:有人把旧域读侧加回来 → 这里红(清库后首次启动会去读不存在的旧域)。
  const schema = await import('../lib/schema.js')
  for (const name of ['legacyDomainSpec', 'LEGACY_DOMAIN_NAME', 'LEGACY_DOMAIN_VERSION', 'legacyBatchDomainSpec', 'LEGACY_BATCH_DOMAIN_NAME']) {
    assert.equal(Object.hasOwn(schema, name), false, `${name} 应随旧域迁移一起删除`)
  }
})

test('batch domain spec:独立 neural_mind_extract 域,不改主域版本', () => {
  const spec = batchDomainSpec()
  assert.equal(spec.name, BATCH_DOMAIN_NAME)
  assert.equal(spec.name, 'neural_mind_extract')
  assert.match(spec.name, UNIT_NAME_RE)
  assert.equal(spec.version, 1)
  assert.deepEqual(Object.keys(spec.tables), ['batches'])
  assert.match(Object.keys(spec.tables)[0], UNIT_NAME_RE)
  assert.equal(spec.layout, 'per-record')
  assert.equal(spec.invalidRecords, 'backup-and-skip')
})

/**
 * §14 使用观测域(0.6.7):独立短命域 + 两表。与 batch 域同一裁决——不升主域版本,
 * 旧插件回滚时忽略它即可。
 */
test('usage domain spec:独立 neural_mind_usage 域升级自身版本,兼容读 v1 且不跟主域升版', () => {
  const spec = usageDomainSpec()
  assert.equal(spec.name, USAGE_DOMAIN_NAME)
  assert.equal(spec.name, 'neural_mind_usage')
  assert.match(spec.name, UNIT_NAME_RE)
  assert.equal(spec.version, 2, '移除旧评分观测字段按存储版本纪律升到 v2')
  assert.deepEqual(spec.compatibleVersions, [1], 'v1 使用观测记录仍可打开读取')
  assert.equal(spec.layout, 'per-record')
  assert.equal(spec.invalidRecords, 'backup-and-skip')
  assert.deepEqual(Object.keys(spec.tables).sort(), ['days', 'recent'])
  for (const name of Object.keys(spec.tables)) assert.match(name, UNIT_NAME_RE)
  assert.notEqual(spec.name, DOMAIN_NAME, '不能写进主域')
  // 记录形状:日汇总 / 明细各一条最小合法样本
  assert.equal(usageDayRecord.parse({ id: 'u_2026-11-10', date: '2026-11-10', counters: { 'inject.inject': 1 }, updatedAt: '2026-11-10T00:00:00.000Z' }).date, '2026-11-10')
  const recent = usageRecentRecord.parse({
    id: 'r_1794238785501_1', ts: '2026-11-10T00:19:45.000Z', mode: 'inject', records: 3, chars: 420, sessionId: 'sess',
    items: [{ id: 'm_1', r: 0.72, s: 0.41, c: 0.8, src: 'user', k: 'event', v: true }],
  })
  assert.equal(recent.items[0].src, 'user')
  assert.equal(Object.hasOwn(recent.items[0], 'e'), false)
  assert.throws(() => usageRecentRecord.parse({ id: 'x', ts: 't', mode: 'nope', records: 0, chars: 0, sessionId: '' }), /mode/)
})

test('digest domain spec:独立 neural_mind_digest 域(§16.8.3),两表合法且不跟主域升版', () => {
  const spec = digestDomainSpec()
  assert.equal(spec.name, DIGEST_DOMAIN_NAME)
  assert.equal(spec.name, 'neural_mind_digest')
  assert.match(spec.name, UNIT_NAME_RE)
  assert.equal(spec.version, DIGEST_DOMAIN_VERSION)
  assert.equal(spec.version, 1, '独立域先 1;改表/字段单独升这个域')
  assert.equal(spec.layout, 'per-record')
  assert.equal(spec.invalidRecords, 'backup-and-skip')
  assert.deepEqual(Object.keys(spec.tables).sort(), ['runs', 'topics'], '整理结果只有主题概览与运行记录两张表')
  for (const name of Object.keys(spec.tables)) assert.match(name, UNIT_NAME_RE)
  assert.notEqual(spec.name, DOMAIN_NAME, '不能写进主域——丢了要能整域删除并重算')

  // topics:最小合法样本 + 必填字段缺失要当场判非法(否则坏记录在 open 时 backup-and-skip)。
  const topic = topicRecord.parse({
    id: 't_1', name: '改记忆整理', workspaceId: '/repo/a', eventIds: ['m_1'], latestAt: '2026-12-03T00:00:00.000Z',
    overview: '', updatedAt: '2026-12-03T00:00:00.000Z',
  })
  assert.equal(topic.name, '改记忆整理', '主题规范名原样保留')
  assert.equal(topic.overview, '', '新 topic 没有概览时允许空串')
  assert.equal(topic.overviewAt, undefined)
  assert.throws(() => topicRecord.parse({ id: 't_1', name: 'x', workspaceId: '/a', eventIds: [], latestAt: 't' }), /updatedAt/, '缺 updatedAt 判非法')

  // runs:一次整理一行,水位是 (watermarkAt, watermarkId) 二元组(§16.8.4)。
  const run = runRecord.parse({
    id: 'r_1', at: '2026-12-03T00:00:00.000Z', finishedAt: '2026-12-03T00:00:01.000Z', ok: true,
    eventsSeen: 3, topicsMerged: 1, pendingsClosed: 0, pendingsExpired: 0, rulesStaged: 0,
    overviewModelCalls: 1, watermarkAt: '2026-12-03T00:00:00.000Z', watermarkId: 'm_9', durationMs: 1000,
  })
  assert.equal(run.watermarkId, 'm_9')
  assert.throws(() => runRecord.parse({ id: 'r_1', at: 't', finishedAt: 't', ok: true, eventsSeen: 0 }), /topicsMerged/, '缺计数字段判非法')
})

test('global schema:seenWorkspaces 必须被保留(不能被 zod strip)', () => {
  const seen = [{ id: 'A:\\proj\\dsh-memory', label: 'dsh-memory', lastSeenMs: 1_700_000_000_000 }]
  const parsed = globalState.parse({ version: 1, onboardedAt: '2026-11-07T00:00:00.000Z', seenWorkspaces: seen })
  assert.equal(Object.hasOwn(parsed, 'seenWorkspaces'), true, '未声明就会被 strip → 重启后列表清空')
  assert.deepEqual(parsed.seenWorkspaces, seen)
  // 老 profile(没有该字段)仍然合法:向后兼容
  assert.deepEqual(globalState.parse({ version: 1 }), { version: 1 })
})

/**
 * 0.7.0 真实事故:注入标注写进 global 却没在 schema 里声明 → 每次 open 被 strip,
 * 随后任意一次 global 写把盘上那份也挤掉。这条必须红在"声明"上,而不是红在别处。
 */
test('global schema:injectionFeedback 必须被保留(0.7.0 标注跨重启的前提)', () => {
  const feedback = { '2026-11-27T00:00:00.000Z|m_1': 'useful', '2026-11-27T00:00:01.000Z|m_2': 'useless' }
  const parsed = globalState.parse({ version: 1, injectionFeedback: feedback, seenWorkspaces: [] })
  assert.equal(Object.hasOwn(parsed, 'injectionFeedback'), true, '未声明就会被 strip → 重启后标注全丢')
  assert.deepEqual(parsed.injectionFeedback, feedback)
  // 老 profile 没有该字段仍然合法
  assert.deepEqual(globalState.parse({ version: 1 }), { version: 1 })
  // 值用宽松的 string:盘上有脏值时不能让整条 global 记录判非法(否则插件降级纯内存态)
  assert.doesNotThrow(() => globalState.parse({ version: 1, injectionFeedback: { 'k': 'maybe' } }))
})

/**
 * `vectors` 必须在记录 schema 里**声明**:zod 默认 strip 未声明的键,漏声明会让
 * 每次 open/热重建都把向量剥掉——外在表现是"刚嵌完,重启全丢"(与 seenWorkspaces 同一个坑)。
 *
 * 旧字段 `chunks`/`embeddingModel` 也必须继续被接受并保留:读侧只加不减(§1)。
 * 删掉它们不会影响新写入,但旧记录在 open 校验时会整条进 backup-and-skip——
 * 那是把用户已有的记忆当坏数据跳过,比"字段过时"严重得多。
 */
test('记录 schema:vectors 按模型保留(不被 strip);旧 chunks/embeddingModel 仍可读', () => {
  const group = {
    'bge-m3': {
      dim: 2,
      at: '2026-11-24T00:00:00.000Z',
      chunks: [{ text: '甲', embedding: [0.1, 0.2] }],
    },
  }
  const base = {
    id: 'm_schema',
    content: '甲',
    kind: 'event',
    source: 'user',
    topic: '核对 schema',
    importance: 5,
    confidence: 0.9,
    eventTime: '2026-11-24T00:00:00.000Z',
    workspaceId: '/repo/a',
    sessionId: 's',
    status: 'active',
    createdAt: '2026-11-24T00:00:00.000Z',
  }
  const parsed = memoryRecord.parse({ ...base, vectors: group })
  assert.deepEqual(parsed.vectors, group, 'vectors 未被 strip,且每个模型的 dim/at/chunks 逐字保留')

  // 改造前写入的旧记录仍合法,旧字段原样保留(读旧数据不升级也不丢)。
  const legacy = memoryRecord.parse({ ...base, embeddingModel: 'bge-m3', chunks: group['bge-m3'].chunks })
  assert.equal(legacy.embeddingModel, 'bge-m3', '旧模型字段不能被 strip(否则旧记录等于没模型信息)')
  assert.deepEqual(legacy.chunks, group['bge-m3'].chunks, '旧 chunks 不能被 strip(否则旧向量凭空消失)')

  // L0 与 L2 共用同一套向量结构;漏声明同样会在 open 时被剥掉,所以两边都要锁定。
  const hot = hotEntry.parse({
    id: 'hb_schema',
    sessionId: 's',
    workspaceId: '/repo/a',
    turn: 1,
    startSeq: 1,
    endSeq: 2,
    content: '甲',
    digested: false,
    createdAt: '2026-11-24T00:00:00.000Z',
    vectors: { 'bge-m3': group['bge-m3'] },
  })
  assert.deepEqual(hot.vectors, { 'bge-m3': group['bge-m3'] }, 'L0 的 vectors 也必须被保留')
})

// ── §16.3.1 记录形状:kind 枚举、topic/points、退役字段 ──────────────────────

/** 一条最小合法事件记录(必填面全给,可选项一个不给)。 */
function eventRecord(over = {}) {
  return {
    id: 'm_event',
    content: '把记忆整理改成事件模型:写入侧改完',
    kind: 'event',
    source: 'user',
    importance: 6,
    confidence: 0.8,
    eventTime: '2026-12-03T00:00:00.000Z',
    workspaceId: '/repo/a',
    sessionId: 's',
    status: 'active',
    createdAt: '2026-12-03T00:00:00.000Z',
    ...over,
  }
}

test('记录 schema:kind 只认 event/pending/rule/soul(fact/lesson/episode 已退役)', () => {
  for (const kind of ['event', 'pending', 'rule', 'soul']) {
    assert.equal(memoryRecord.parse(eventRecord({ kind })).kind, kind, `${kind} 合法`)
  }
  // 破坏点:把旧枚举留一个作兼容分支 → 这里红(§16.14 清库上线,不做兼容)。
  for (const kind of ['fact', 'lesson', 'episode']) {
    assert.throws(() => memoryRecord.parse(eventRecord({ kind })), /kind/, `${kind} 必须被拒收`)
  }
})

test('记录 schema:topic / points 被保留且形状受限;points 不单独成条', () => {
  const points = [
    { text: '单批上限是解析侧常量' },
    { text: '路径要相对', filePaths: ['lib/notes-curate.js'] },
  ]
  const parsed = memoryRecord.parse(eventRecord({ points }))
  assert.deepEqual(parsed.points, points, 'points 逐字保留(不被 strip)')
  assert.equal(parsed.topic, undefined, 'topic 是可选字段,没给就不应凭空出现')

  const withTopic = memoryRecord.parse(eventRecord({ topic: '改记忆整理' }))
  assert.equal(withTopic.topic, '改记忆整理', 'topic 是归堆键,写路径必填、schema 可选')

  // points 元素必须带 text;filePaths 必须是字符串数组。
  assert.throws(() => memoryRecord.parse(eventRecord({ points: [{ filePaths: ['a.js'] }] })), /text/)
  assert.throws(() => memoryRecord.parse(eventRecord({ points: [{ text: 'x', filePaths: 'a.js' }] })), /filePaths/)
})

test('记录 schema:历史 event/pending 行仍可加载(旧库可打开,不因退役通道整行判非法)', () => {
  const pending = memoryRecord.parse(eventRecord({
    id: 'm_old_pending',
    kind: 'pending',
    topic: '旧未决',
    points: [{ text: '历史待定事项' }],
    status: 'archived',
  }))
  assert.equal(pending.id, 'm_old_pending')
  assert.equal(pending.kind, 'pending')
  assert.equal(pending.status, 'archived')
  assert.equal(pending.topic, '旧未决')
  assert.deepEqual(pending.points, [{ text: '历史待定事项' }])

  const event = memoryRecord.parse(eventRecord({ id: 'm_old_event', kind: 'event', status: 'active' }))
  assert.equal(event.id, 'm_old_event')
  assert.equal(event.kind, 'event')
  assert.equal(event.content, eventRecord().content, '历史 event 正文原样可读')
})

test('记录 schema:退役字段不再被保留(temporal / supersededBy / expiresAt / validUntil / lastVerifiedAt / todo / noExemption)', () => {
  // zod 的 object 默认 strip 未声明键:字段还能写进去 / 还能被读出来 = schema 里还声明着。
  // 破坏点:把任意一个字段加回 memoryRecord → 对应那条 hasOwn 立刻红。
  const retired = {
    temporal: 'pattern',
    supersededBy: 'm_other',
    expiresAt: '2027-01-01T00:00:00.000Z',
    validUntil: '2027-01-01T00:00:00.000Z',
    lastVerifiedAt: '2026-12-03T00:00:00.000Z',
    todo: true,
    noExemption: true,
  }
  const parsed = memoryRecord.parse(eventRecord(retired))
  for (const [field, value] of Object.entries(retired)) {
    assert.equal(Object.hasOwn(parsed, field), false, `${field} 已随 §16(B4/B5)删除,不应被 schema 保留`)
  }
  assert.equal(parsed.temporal, undefined)
  // 事件记录的最小必填面:少一个必填字段,下次 open 会把整条当坏数据搬进备份并跳过。
  for (const field of ['kind', 'content', 'source', 'importance', 'confidence', 'eventTime', 'workspaceId', 'sessionId', 'status', 'createdAt']) {
    const broken = eventRecord()
    delete broken[field]
    assert.throws(() => memoryRecord.parse(broken), undefined, `缺 ${field} 必须判非法(否则 open 时被 backup-and-skip)`)
  }
})

test('v9 清理旧评分存储:主域/notes 域升版兼容旧库,旧 evidence 与负分计时被剥离,notes 拒绝 processing', async () => {
  const schema = await import('../lib/schema.js')
  assert.equal(Object.hasOwn(schema, 'evidenceEvent'), false, 'evidenceEvent 定义已随 v9 移除')
  assert.equal(DOMAIN_VERSION, 9)
  assert.deepEqual(domainSpec().compatibleVersions, [1, 2, 3, 4, 5, 6, 7, 8])
  // 主域:旧库记录可继续解析打开,但废弃字段不再进入现行记录。
  const legacyMemory = memoryRecord.parse(eventRecord({
    evidence: [{ ts: '2026-12-03T00:00:00.000Z', weight: 1, kind: 'reinforce', targetId: 'm_other' }],
    negativeSince: '2026-12-03T00:00:00.000Z',
  }))
  assert.equal(Object.hasOwn(legacyMemory, 'evidence'), false, '读取旧记录后 evidence 被 schema 剥离')
  assert.equal(Object.hasOwn(legacyMemory, 'negativeSince'), false, '读取旧记录后 negativeSince 被 schema 剥离')
  assert.equal(legacyMemory.content, eventRecord().content, '正文等现行字段保持原样')
  assert.equal('evidence' in eventRecord(), false)

  const notesSpec = notesDomainSpec()
  assert.equal(notesSpec.version, NOTES_DOMAIN_VERSION)
  assert.equal(notesSpec.version, 6)
  assert.deepEqual(notesSpec.compatibleVersions, [4, 5], 'v4/v5 旧笔记与纪要可打开')
  const now = '2026-12-25T00:00:00.000Z'
  const note = noteRecord.parse({
    id: 'n_v6', kind: 'note', scope: 'workspace', scopeId: 'ws-a', workspaceId: 'ws-a', title: '现行笔记',
    scopeNote: '范围', blocks: [{ id: 'b1', role: 'summary', text: '正文' }], content: '正文', topic: '主题',
    sourceCaptureIds: [], revision: 1, status: 'active', source: 'unknown', importance: 6, confidence: 0.8,
    eventTime: now, createdAt: now, updatedAt: now, sessionId: '',
  })
  assert.equal(Object.hasOwn(note, 'evidence'), false, '现行笔记无需写 evidence')
  const legacyNote = notesSpec.tables.notes.valueSchema.parse({
    ...note, tz: 'Asia/Shanghai', evidence: [{ ts: now, weight: 1, kind: 'challenge' }],
  })
  assert.equal(legacyNote.tz, 'Asia/Shanghai', 'v5 旧笔记其他字段照常保留')
  assert.equal(Object.hasOwn(legacyNote, 'evidence'), false, 'v5 旧笔记的空/旧 evidence 数组在 v6 被剥离')
  assert.equal(Object.hasOwn(legacyNote, 'branchNames'), false, '旧记录缺可选分支字段仍合法')

  const captureBase = {
    id: 'c_v6', workspaceId: 'ws-a', sessionId: 's-a', partIndex: 0, turnStart: 1, turnEnd: 1,
    startSeq: 1, endSeq: 2, content: '纪要正文', attempts: 0, createdAt: now, updatedAt: now,
  }
  for (const status of ['pending', 'done', 'dead', 'hidden']) {
    assert.equal(notesSpec.tables.captures.valueSchema.parse({ ...captureBase, status }).status, status, `${status} 仍是现行纪要状态`)
  }
  assert.throws(
    () => notesSpec.tables.captures.valueSchema.parse({ ...captureBase, status: 'processing' }),
    /status/,
    '从未写入过的 processing 已从 v6 状态枚举移除',
  )
  // 使用观测域 v2:v1 旧明细（带 e/eAvg）仍可解析,已废弃的评分观测字段被剥离。
  assert.equal(USAGE_DOMAIN_VERSION, 2)
  const legacyUsage = usageRecentRecord.parse({
    id: 'r_old_1', ts: now, mode: 'inject', records: 1, chars: 42, sessionId: 's',
    items: [{ id: 'm_old', r: 0.72, s: 0.41, c: 0.8, e: 1.3, src: 'user', k: 'event', v: true }],
    quality: { n: 1, rAvg: 0.72, rMin: 0.72, sAvg: 0.41, cAvg: 0.8, cMin: 0.8, eAvg: 1.3, lowTrust: 0, unverified: 0 },
  })
  assert.equal(Object.hasOwn(legacyUsage.items[0], 'e'), false, '旧观测明细的 e 被剥离')
  assert.equal(Object.hasOwn(legacyUsage.quality, 'eAvg'), false, '旧观测聚合的 eAvg 被剥离')
  assert.equal(legacyUsage.items[0].r, 0.72)
  assert.equal(legacyUsage.quality.cAvg, 0.8)
})
