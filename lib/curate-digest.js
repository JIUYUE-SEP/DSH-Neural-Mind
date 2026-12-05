/**
 * 整理结果域 `neural_mind_digest` 的读写(§16.8.3/§16.8.4):topic 概览缓存 + 整理水位。
 *
 * 为什么单独一个模块:整理层(§16.8)与记忆页健康卡(§16.13)都要读"上次整理到哪了",
 * 而水位/概览的读写口径必须只有一份——散在两个文件里迟早会出现"写的时候按 finishedAt、
 * 读的时候按 at"这种偏差,表现是每次重扫上一轮的窗口或**永久漏掉**整理期间写入的事件。
 *
 * 两条硬约束:
 *  - **只处理严格大于水位的记录**:水位是 `(createdAt, id)` 二元组,不是单个时间
 *    (同一毫秒按 id 推进);只有 `ok:true` 的那行才推进水位。
 *  - **域不可用不抛错**:`store.digestPersisted === false`(域没打开 / 纯内存态)时退化为
 *    进程内表——事件、检索、注入全都照常,只是重启后水位丢失、下次整理全量重跑。
 *    重跑由 §16.8.4 的幂等兜底,不会产生第二份概览。
 */
import { topicMatchKey } from './curate-topic.js'
import { bestEffort, nowIso, sha1 } from './util.js'

/** 一次整理一行的 id 前缀(`r_<at>`,§16.8.3)。 */
const RUN_ID_PREFIX = 'r_'

/** 与 `lib/store.js` 的内存表同形(域不可用时兜底,行为与 KvTable 一致)。 */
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

/** 域里的两张表;`store.digest` 缺失(手工装配的测试替身)时给进程内表,不抛错。 */
function tablesOf(store) {
  const digest = store?.digest
  if (digest !== null && typeof digest === 'object') {
    return {
      topics: digest.topics ?? memoryTable(),
      runs: digest.runs ?? memoryTable(),
    }
  }
  return { topics: memoryTable(), runs: memoryTable() }
}

/** topic 的规范键(与整理层/注入共用):空白、标点、大小写都不参与"是不是同一个 topic"的判定。 */
export function topicKeyOf(value) {
  return typeof value === 'string' ? topicMatchKey(value) : ''
}

/**
 * topic 记录的 id(§16.8.3:`t_…`,改名不换 id)。
 *
 * 用 `(workspaceId, 规范名)` 的哈希而不是自增/随机:改名是把事件改到**目标名字**上,
 * 目标名字的 id 从头到尾不变;随机 id 则要靠一张"旧名→id"的别名表才能维持,
 * 而设计明确不做别名表(§16.17)。
 */
export function topicIdOf(workspaceId, name) {
  return `t_${sha1(`${workspaceId ?? ''}\u0000${topicKeyOf(name)}`).slice(0, 16)}`
}

/** run 的 id:`r_<at>`。记录 id 必须匹配存储层的 `^[a-zA-Z0-9_-]+$`,所以把 `:` `.` 折成 `-`。 */
export function runIdOf(at) {
  const stamp = String(at ?? nowIso()).replace(/[:.]/g, '-')
  return `${RUN_ID_PREFIX}${stamp}`
}

/** 全部 **topic** 记录(域不可用时读进程内表)。 */
export function readTopics(store) {
  try {
    return [...tablesOf(store).topics.entries()].map(([, v]) => v)
  } catch {
    // 整理域是缓存:读失败按"没有 topic"处理,本次从事件重建(§16.8.4),不让整理整体失败。
    return []
  }
}

/** 全部 **run** 记录,按 `(finishedAt, at)` 倒序(最新在前)。 */
export function readRuns(store) {
  try {
    return [...tablesOf(store).runs.entries()]
      .map(([, v]) => v)
      .sort((a, b) => String(b?.finishedAt ?? '').localeCompare(String(a?.finishedAt ?? ''))
        || String(b?.at ?? '').localeCompare(String(a?.at ?? '')))
  } catch {
    // 同 readTopics:水位读不到就当"从未整理过",全量重跑由幂等兜底(§16.8.4)。
    return []
  }
}

/**
 * 最近一次整理(成功或失败)。健康卡要能回答"上次整理是什么时候、结果如何、为什么失败"
 * ——整理层静默坏掉等于不存在(§16.13)。
 */
export function latestRun(store) {
  return readRuns(store)[0] ?? null
}

/**
 * 最近一次**成功**整理的水位;一次都没成功过时返回 `null`(表示全量处理)。
 *
 * 只认 `ok:true`:失败那行不推进水位(§16.8.4),否则一次失败会把那段时间的事件永久跳过。
 */
export function watermarkOf(store) {
  for (const run of readRuns(store)) {
    if (run?.ok !== true) continue
    const watermarkAt = typeof run.watermarkAt === 'string' ? run.watermarkAt : ''
    const watermarkId = typeof run.watermarkId === 'string' ? run.watermarkId : ''
    // 处理过 0 个事件的成功行不构成水位(空水位会把下一次全量扫描挡掉)。
    if (watermarkAt === '' && watermarkId === '') return null
    return { watermarkAt, watermarkId }
  }
  return null
}

/**
 * `(createdAt, id)` 是否严格晚于水位。水位为 `null` 时恒为 true(全量)。
 *
 * 比较是字符串序(ISO 时间与 uuid 都按字典序可比),与 §16.8.4 的"同一毫秒按 id 推进"一致。
 */
export function isAfterWatermark(record, watermark) {
  if (watermark === null || watermark === undefined) return true
  const createdAt = String(record?.createdAt ?? '')
  const id = String(record?.id ?? '')
  if (createdAt !== watermark.watermarkAt) return createdAt > watermark.watermarkAt
  return id > watermark.watermarkId
}

/**
 * 整理结果域的读写门面。
 *
 * @param options.store - `openStore()` 的返回值(`store.digest = { topics, runs }`)
 * @param options.audit - 审计(`digest-domain-unavailable` 只记一次)
 * @param options.logger
 */
export function createDigest({ store, audit, logger }) {
  const tables = tablesOf(store)
  const persisted = store?.digestPersisted === true
  let degradedAudited = false

  /**
   * 域不可用只留一次痕:这是"降级"不是"每次整理都要报一遍的故障"。
   * 与 §16.8.3 的"打开失败/超时 → 记审计 digest-domain-unavailable + stderr 一行"同一口径,
   * 区别只在**不停止整理**:域丢了也能从事件重算(概览与水位是缓存,不是真相)。
   */
  async function noteDegraded() {
    if (persisted || degradedAudited) return
    degradedAudited = true
    logger?.info?.('memory: 整理结果域未持久化,整理水位与概览仅进程内(重启后全量重跑,幂等兜底)')
    process.stderr.write('[memory] 整理结果域(neural_mind_digest)不可用:整理水位与概览仅进程内,重启后重跑\n')
    await bestEffort(audit?.write?.(
      'digest-domain-unavailable',
      'neural_mind_digest 域未打开:整理照常跑,水位与概览退化为进程内(重启后全量重跑)',
    ))
  }

  async function writeTopic(record) {
    await noteDegraded()
    await tables.topics.put(record.id, record)
    return record
  }

  async function writeRun(record) {
    await noteDegraded()
    await tables.runs.put(record.id, record)
    return record
  }

  async function deleteTopic(id) {
    await noteDegraded()
    await bestEffort(tables.topics.delete(id))
  }

  return {
    /** 是否落盘(健康卡/审计用);false 时整理照常,只是重启丢水位。 */
    persisted,
    readTopics: () => readTopics(store),
    readRuns: () => readRuns(store),
    latestRun: () => latestRun(store),
    watermark: () => watermarkOf(store),
    writeTopic,
    writeRun,
    deleteTopic,
    /** 已整理过的事件 id 集(topic 记录里 `eventIds` 的并集):时钟回拨时用来判断"这条到底处理过没"。 */
    seenEventIds() {
      const seen = new Set()
      for (const topic of readTopics(store)) {
        for (const id of Array.isArray(topic?.eventIds) ? topic.eventIds : []) seen.add(id)
      }
      return seen
    },
  }
}
