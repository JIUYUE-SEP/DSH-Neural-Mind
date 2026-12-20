/**
 * 存储装配:storageDomain 在则落盘(per-record,§8),缺席则纯内存态(§7:重启失忆,
 * 功能照常)。两半对上层暴露同一形状:KvTable 兼容接口 + global 槽 + close。
 *
 * §16 改造后同时打开四个独立域:主域、批次答卷、使用观测、整理结果。任何一个附加域
 * 打不开都只降级那半边,不拖垮主存储。
 */
import { batchDomainSpec, digestDomainSpec, domainSpec, notesDomainSpec, usageDomainSpec } from './schema.js'
import { bestEffort } from './util.js'

/** 与 KvTable 同形的内存表(entries/keys 返回快照迭代器)。 */
function memoryTable() {
  const map = new Map()
  return {
    get: (key) => map.get(key),
    put: async (key, value) => {
      map.set(key, value)
    },
    delete: async (key) => map.delete(key),
    update: async (key, fn) => {
      if (!map.has(key)) throw new Error(`missing-key: ${key}`)
      const next = fn(map.get(key))
      map.set(key, next)
      return next
    },
    entries: () => [...map.entries()][Symbol.iterator](),
    keys: () => [...map.keys()][Symbol.iterator](),
    get size() {
      return map.size
    },
  }
}

function memoryStore() {
  let state = { version: 1 }
  return {
    memories: memoryTable(),
    hotbuffer: memoryTable(),
    outbox: memoryTable(),
    audit: memoryTable(),
    soulHistory: memoryTable(),
    /** §4.4 周回顾:人格信号(用户原话)候选池。 */
    soulSignals: memoryTable(),
    batches: memoryTable(),
    batchesPersisted: false,
    /** §14 使用观测:独立域,打开失败时这半边退化为内存态。 */
    usage: { days: memoryTable(), recent: memoryTable() },
    usagePersisted: false,
    /** §16.8.3 整理结果域:独立域,丢了可从事件重算。 */
    digest: { topics: memoryTable(), runs: memoryTable() },
    digestPersisted: false,
    /** 新版自动记忆:会话纪要、主题笔记、整理批次。 */
    notes: memoryTable(),
    captures: memoryTable(),
    noteBatches: memoryTable(),
    notesPersisted: false,
    global: {
      get: () => state,
      set: async (value) => {
        state = value
      },
    },
    persisted: false,
    close: async () => {},
  }
}

/**
 * 给可能挂住的调用套超时:存储后端异常时 `open()` 可能既不 resolve 也不 reject,
 * 而它在我们启动路径的第一行 —— 卡住就意味着工具/API/SOUL 段全都不注册且毫无提示
 * (实测:open 永不返回时插件完全静默失效,应用照常服务)。
 */
function withTimeout(promise, ms, what, onLateResolve) {
  return new Promise((resolve, reject) => {
    let settled = false
    const settle = () => {
      if (settled) return false
      settled = true
      clearTimeout(timer)
      return true
    }
    const timer = setTimeout(() => {
      if (!settle()) return
      reject(new Error(`${what} 超时(${ms}ms)`))
    }, ms)
    timer.unref?.()
    Promise.resolve(promise).then(
      (value) => {
        if (!settle()) {
          // 超时后底层才成功:调用方已降级,这里必须把晚到的域关掉,避免句柄/锁泄漏。
          onLateResolve?.(value)
          return
        }
        resolve(value)
      },
      (error) => {
        if (!settle()) return
        reject(error)
      },
    )
  })
}

/** 打开一个附加域;失败只降级那半边,返回 undefined。 */
async function openAuxDomain(storageDomain, spec, timeoutMs, logger, closeLate, label) {
  try {
    return await withTimeout(
      storageDomain.open(spec),
      timeoutMs,
      `storageDomain.open(${spec.name})`,
      closeLate,
    )
  } catch (error) {
    logger.info(`memory: ${spec.name} 域打开失败,${label}退化为进程内: ${error?.message ?? error}`)
    process.stderr.write(`[memory] ${spec.name} 域打开失败,${label}仅进程内: ${error?.message ?? error}\n`)
    return undefined
  }
}

/**
 * @param {object} [options] - `{ timeoutMs }`:open 的超时(超时按降级处理)。
 * @returns 统一 Store;storageDomain 存在但 open 失败或超时时响亮降级到内存态并记日志。
 */
export async function openStore(ctx, logger, { timeoutMs = 5000 } = {}) {
  const storageDomain = ctx.get('storageDomain')
  if (storageDomain === undefined) {
    logger.info('memory: storageDomain 缺席,以纯内存态运行(重启失忆,功能照常)')
    // 启动级降级必须留 stderr 一行(§13 工程结论:默认日志级别下 info/warn 不可达)
    process.stderr.write('[memory] storageDomain 服务缺席:以纯内存态运行,本次进程不落盘(重启失忆)\n')
    return memoryStore()
  }
  try {
    const closeLate = (lateDomain) => {
      // 晚到清理失败不影响主流程;bestEffort 留名,避免匿名 catch 破坏纪律。
      bestEffort(Promise.resolve().then(() => lateDomain?.close?.()))
    }
    const domain = await withTimeout(
      storageDomain.open(domainSpec()),
      timeoutMs,
      'storageDomain.open',
      closeLate,
    )
    // 独立短命域:只存 A10 批次答卷。失败不拖垮主存储——退化为进程内 payload。
    const batchDomain = await openAuxDomain(
      storageDomain, batchDomainSpec(), timeoutMs, logger, closeLate, '批次 payload ',
    )
    // §14 使用观测域(0.6.7):失败不拖垮主存储——观测退化为进程内(等价 0.6.6 行为)。
    const usageDomain = await openAuxDomain(
      storageDomain, usageDomainSpec(), timeoutMs, logger, closeLate, '使用观测',
    )
    // §16.8.3 整理结果域:丢了只丢概览与水位,事件本身不受影响。
    const digestDomain = await openAuxDomain(
      storageDomain, digestDomainSpec(), timeoutMs, logger, closeLate, '整理结果',
    )
    const notesDomain = await openAuxDomain(
      storageDomain, notesDomainSpec(), timeoutMs, logger, closeLate, '笔记与纪要',
    )
    return {
      memories: domain.table('memories'),
      hotbuffer: domain.table('hotbuffer'),
      outbox: domain.table('outbox'),
      audit: domain.table('audit'),
      soulHistory: domain.table('soul_history'), // 域内表名用下划线(存储层命名规则),JS 键保持驼峰
      soulSignals: domain.table('soul_signals'),
      batches: batchDomain?.table('batches') ?? memoryTable(),
      batchesPersisted: batchDomain !== undefined,
      usage: {
        days: usageDomain?.table('days') ?? memoryTable(),
        recent: usageDomain?.table('recent') ?? memoryTable(),
      },
      usagePersisted: usageDomain !== undefined,
      digest: {
        topics: digestDomain?.table('topics') ?? memoryTable(),
        runs: digestDomain?.table('runs') ?? memoryTable(),
      },
      digestPersisted: digestDomain !== undefined,
      notes: notesDomain?.table('notes') ?? memoryTable(),
      captures: notesDomain?.table('captures') ?? memoryTable(),
      noteBatches: notesDomain?.table('batches') ?? memoryTable(),
      notesPersisted: notesDomain !== undefined,
      global: domain.global,
      persisted: true,
      close: async () => {
        for (const aux of [batchDomain, usageDomain, digestDomain, notesDomain]) {
          try {
            await aux?.close?.()
          } catch {
            // 附加域关闭失败不影响主域;句柄随进程回收。
          }
        }
        await domain.close()
      },
    }
  } catch (error) {
    logger.info(`memory: storageDomain 打开失败,降级纯内存态: ${error?.message ?? error}`)
    process.stderr.write(`[memory] storageDomain 打开失败,降级纯内存态(本次进程不落盘): ${error?.message ?? error}\n`)
    return memoryStore()
  }
}
