/** 管线测试共享夹具:由原 test/pipeline.test.mjs 顶部抽出(行为不变)。 */
import { apply } from '../lib/index.js'
import { createFakeCtx, memoryTable, testConfig } from './helpers.mjs'

export function makeConfig(overrides = {}) {
  // 测试默认放宽内联预算与查询 deadline(5000ms):全套并行时事件循环拥塞会超过默认值,
  // 预算门/查询超时会把注入整轮丢掉造成断言抖动(实测 flaky,1/6 左右)。
  // 这两个机制本身各由专门用例锁定,管线用例只关心"该注入的有没有注入"。
  // 旧管线(事件/未决/旧整理器)的回归夹具显式锁到 legacy;默认生产管线是 notes,
  // 新管线的契约测试见 test/notes-pipeline.test.mjs 与其他显式指定 notes 的用例。
  return testConfig({ inlineBudgetMs: 5000, timeoutMs: 5000, memoryPipeline: 'legacy', ...overrides })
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
  const svc = { storageDomain: fake.fakeStorageDomain, ...services }
  fake.ctx.get = (name) => svc[name]
  const cfg = makeConfig(config)
  beforeApply?.(fake.ctx)
  apply(fake.ctx, cfg)
  return { ...fake, cfg }
}
