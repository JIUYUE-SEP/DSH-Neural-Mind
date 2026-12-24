/** 纪要/笔记管线测试共享 boot 夹具(只运行现行 notes 管线,旧事件/未决专项测试已退役)。 */
import { apply } from '../lib/index.js'
import { createFakeCtx, lexicalReranker, memoryTable, testConfig } from './helpers.mjs'

export function makeConfig(overrides = {}) {
  // 测试默认放宽内联预算与查询 deadline(5000ms):全套并行时事件循环拥塞会超过默认值,
  // 预算门/查询超时会把注入整轮丢掉造成断言抖动(实测 flaky,1/6 左右)。
  // 这两个机制本身各由专门用例锁定,管线用例只关心"该注入的有没有注入"。
  return testConfig({
    inlineBudgetMs: 5000, timeoutMs: 5000,
    ...overrides,
    // 重排是必需组件:管线夹具默认给就绪词面替身,需测缺失的用例显式传 modelPath:'' / enabled:false。
    rerank: { enabled: true, modelPath: '/fake/lex-reranker.gguf', ...(overrides.rerank ?? {}) },
  })
}

export function bootPlugin({
  services = {}, config = {}, seed = [], hotSeed = [], outboxSeed = [], signalSeed = [], auditSeed = [], globalInitial,
  beforeApply,
} = {}) {
  const fake = createFakeCtx({ services, ...(globalInitial === undefined ? {} : { globalInitial }) })
  // 关系候选必须在 boot rebuild 前进表;put 是 async 但 map.set 同步完成。
  if (seed.length > 0) {
    fake.tables.memories = memoryTable()
    for (const [id, record] of seed) fake.tables.memories.put(id, record)
  }
  // R16b 用例需要"boot 前就存在的 L0/outbox 行"(模拟关掉提炼期间留下的未消化副本)
  if (hotSeed.length > 0) {
    fake.tables.hotbuffer = memoryTable()
    for (const [id, entry] of hotSeed) fake.tables.hotbuffer.put(id, entry)
  }
  if (outboxSeed.length > 0) {
    fake.tables.outbox = memoryTable()
    for (const [id, item] of outboxSeed) fake.tables.outbox.put(id, item)
  }
  // §4.4 周回顾:信号与审计要在 boot 前预置(提炼开始时判定已经算好)
  if (signalSeed.length > 0) {
    fake.tables.soul_signals = memoryTable()
    for (const [id, row] of signalSeed) fake.tables.soul_signals.put(id, row)
  }
  if (auditSeed.length > 0) {
    fake.tables.audit = memoryTable()
    for (const [id, row] of auditSeed) fake.tables.audit.put(id, row)
  }
  // 默认挂假 storageDomain,让测试可直查落盘表(tables.*)
  const svc = {
    storageDomain: fake.fakeStorageDomain,
    // 默认让重排就绪(词面替身);需要测缺失/加载失败/超时由用例显式覆盖。
    neuralMindTestReranker: lexicalReranker(),
    ...services,
  }
  fake.ctx.get = (name) => svc[name]
  const cfg = makeConfig(config)
  beforeApply?.(fake.ctx)
  apply(fake.ctx, cfg)
  return { ...fake, cfg }
}
