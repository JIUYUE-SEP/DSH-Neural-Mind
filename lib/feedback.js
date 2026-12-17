/**
 * 注入标注(P2 / §14 可观测性):用户对「某一轮注入的某条记忆」标「有用 / 没用」,
 * 累计出**人工准确率**——它和检索分数不是一回事:相关度是模型的判断,准确率是人的判断。
 *
 * 为什么单独一个模块:注入日志只存 id 与分数(绝不存正文),而标注要能按
 * 「哪一轮(ts)的哪一条(recordId)」寻址、并且跨重启还在。所以用 `(ts, recordId)` 做键,
 * 落 `store.global.injectionFeedback`——不新建存储域、不改 schema、不升主域版本
 * (它是 UI 辅助数据,不是记忆数据;写坏了最多丢标注,不动记忆池)。
 *
 * 纪律:
 *  - **标注是用户数据**:除 2000 条上限与用户显式 `clear()` 外,任何路径都不许清掉。
 *  - **观测失败绝不影响注入主流程**:`store.global` 读写抛错只记一行日志,`annotate` 永不 reject。
 *  - **落盘失败要如实告诉用户**:内存镜像照常更新(这一眼还能看到自己点了什么),但返回值必须是
 *    `ok:false`——否则"看着标上了、重启全没了",用户会以为是别的毛病(0.7.0 复审)。
 *  - 同一 key 重复标注是**覆盖**:先点「有用」再点「没用」是改主意,不是追加一条。
 */
import { createGlobalWriter } from './globalstate.js'

const MAX_ANNOTATIONS = 2000
const GLOBAL_FIELD = 'injectionFeedback'
const VERDICTS = new Set(['useful', 'useless'])

/** 从 `ts|recordId` 键里取 ts 的毫秒值;拿不到(脏 key)按"最旧"算,先被裁剪。 */
function tsMsOf(key) {
  const at = key.indexOf('|')
  const ts = at > 0 ? key.slice(0, at) : ''
  const ms = Date.parse(ts)
  return Number.isFinite(ms) ? ms : 0
}

export function createFeedback({ store, logger } = {}) {
  /** @type {Map<string, 'useful'|'useless'>|null} 内存镜像;首次使用时从 global 懒加载 */
  let mirror = null
  let loadFailureLogged = false
  // global 是「读已提交 / 写排队」的槽:读改写必须串行,否则两处同时落盘会整份互相覆盖(见 globalstate.js)。
  const { updateGlobal } = createGlobalWriter(store)

  /** 观测失败的日志也包一层:日志服务本身抛错不能反过来打断标注。 */
  function warn(message) {
    try {
      logger?.info?.(message)
    } catch {
      // 日志不可用:标注优先,这一行放弃
    }
  }

  /**
   * 超上限按 ts 最旧丢弃。只裁镜像(和落盘形态),不碰别的 global 字段。
   * 排序一次性做:标注是一条一条进来的,只有跨上限那一次会真的删。
   */
  function trim(map) {
    if (map.size <= MAX_ANNOTATIONS) return
    const ordered = [...map.keys()].sort((a, b) => tsMsOf(a) - tsMsOf(b) || (a < b ? -1 : a > b ? 1 : 0))
    for (const key of ordered.slice(0, map.size - MAX_ANNOTATIONS)) map.delete(key)
  }

  /** 懒加载:盘上的形状可能是 null / 缺字段 / 脏值,一律按"没有标注"处理。 */
  function load() {
    if (mirror !== null) return mirror
    mirror = new Map()
    let raw
    try {
      const state = store?.global?.get?.()
      raw = state !== null && typeof state === 'object' ? state[GLOBAL_FIELD] : undefined
    } catch (error) {
      // 读失败不是致命错误:本次运行按"没有标注"起步,下一次写会把镜像重新落盘
      if (!loadFailureLogged) {
        loadFailureLogged = true
        warn(`memory: 注入标注读取失败(按无标注继续,不影响注入): ${error?.message ?? error}`)
      }
      raw = undefined
    }
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [key, value] of Object.entries(raw)) {
        if (VERDICTS.has(value)) mirror.set(key, value)
      }
    }
    trim(mirror)
    return mirror
  }

  /**
   * 落盘:`{ ...当前 global, injectionFeedback }`。
   *
   * 读改写交给 `createGlobalWriter` 串行化:基值在**轮到自己提交时**才读,所以同时写进 global 的
   * 其它字段(seenWorkspaces / onboardedAt / sourceRemapVersion)不会因为"我在它落盘途中读了旧值"
   * 而被整份覆盖(0.7.0 复审:竞态表现为标注丢失)。
   * 失败只记日志并返回 false;要不要告诉用户由调用方决定(标注走 ok:false,见 annotate)。
   */
  async function persist() {
    try {
      await updateGlobal((base) => ({ ...base, [GLOBAL_FIELD]: Object.fromEntries(load()) }))
      return true
    } catch (error) {
      warn(`memory: 注入标注落盘失败(不影响注入): ${error?.message ?? error}`)
      return false
    }
  }

  /** 全部标注(拷贝,调用方改不动内存镜像)。 */
  function read() {
    return Object.fromEntries(load())
  }

  /** 某一轮某一条的标注;未标/参数非法/无标注时为 null。 */
  function verdictOf(ts, recordId) {
    if (typeof ts !== 'string' || ts === '' || typeof recordId !== 'string' || recordId === '') return null
    return load().get(`${ts}|${recordId}`) ?? null
  }

  /**
   * 人工准确率:useful / (useful + useless),0 标注时为 0;保留 3 位小数。
   * 注意它只算"被标过的条目",不是"全部注入条目"的准确率(没标的没人判断,不能算过错)。
   */
  function stats() {
    let useful = 0
    let useless = 0
    for (const verdict of load().values()) {
      if (verdict === 'useful') useful += 1
      else if (verdict === 'useless') useless += 1
    }
    const total = useful + useless
    const accuracy = total === 0 ? 0 : Math.round((useful / total) * 1000) / 1000
    return { useful, useless, total, accuracy }
  }

  /**
   * 标注 / 撤销。
   *
   * 顺序是**先改内存镜像、再落盘**:落盘失败时用户这一眼仍要看到自己点了什么(按钮不弹回去),
   * 但返回值必须是 `ok:false`——不这么报的话,用户以为存住了,重启后全丢,还会以为是别的毛病。
   *
   * @param params.ts - 该轮注入日志的 ts(原样回传,不重排格式)
   * @param params.recordId - 注入条目 id
   * @param params.verdict - 'useful' | 'useless' | null(null = 撤销这条标注)
   * 返回值里的 `persisted` 是**落盘结果**(不是内存镜像是否已改):
   *  - 成功:`{ ok:true, stats, persisted:true }`
   *  - 已接受但落盘失败:`{ ok:false, error, persisted:false }`(内存镜像已改,重启会丢)
   *  - 参数非法、尚未尝试落盘:`{ ok:false, error }`(不带 persisted;不是部分成功)
   * 前端按 `persisted` 分支,不再匹配 error 的中文后缀。
   */
  async function annotate(params) {
    const { ts, recordId, verdict } = params ?? {}
    if (typeof ts !== 'string' || ts === '') return { ok: false, error: 'ts 缺失' }
    if (typeof recordId !== 'string' || recordId === '') return { ok: false, error: 'recordId 缺失' }
    if (verdict !== null && !VERDICTS.has(verdict)) {
      return { ok: false, error: 'verdict 非法(只接受 useful / useless / null)' }
    }
    const map = load()
    const key = `${ts}|${recordId}`
    if (verdict === null) map.delete(key)
    else map.set(key, verdict)
    trim(map)
    const saved = await persist()
    if (!saved) return { ok: false, error: '标注未保存(磁盘写入失败,重启后会丢失)', persisted: false }
    return { ok: true, stats: stats(), persisted: true }
  }

  /**
   * 清空全部标注(用户显式清理);返回删掉的条数,便于页面回显。
   * 与 annotate 同一口径:内存镜像立刻清空,落盘失败回 `ok:false`(界面要能说"重启后会回来")。
   */
  async function clear() {
    const map = load()
    const removed = map.size
    map.clear()
    const saved = await persist()
    if (!saved) return { ok: false, error: '清空未保存(磁盘写入失败,重启后会丢失)', removed, persisted: false }
    return { ok: true, removed, persisted: true }
  }

  /** 可选:把当前镜像再落一次盘(标注每次都已写,留给"想确保落盘"的调用方)。 */
  async function flush() {
    return { ok: await persist() }
  }

  return { read, verdictOf, annotate, stats, clear, flush }
}
