/**
 * 整理层调度(§16.8.2):每 `curationIntervalHours`(默认 5)小时自动跑一次 + 手动入口 + `dispose`。
 *
 * 为什么单独一个文件、且**不 import `lib/curate.js`**:
 * 整理编排要 import 检索、去重、清洗…；调度只该知道"什么时候跑一次"。构造参数收 `run` 回调,
 * 与 `lib/extract-schedule.js` 同一姿势——反过来 import 编排模块会形成 `curate ↔ schedule`
 * 的环,而热重建时代码加载顺序又不固定,环上的模块谁先坏都不好查。
 *
 * 三条纪律(同 §3.2 提炼调度):
 *  - `curationEnabled=false` → **不挂定时器**,手动入口返回"已关闭"(事件写入与注入不受影响);
 *  - 手动入口 60 秒节流(与「立即整理」同一套;两步确认是客户端的事,服务端只做节流);
 *  - `dispose()` 必须解绑定时器——热重建/卸载不泄漏(§16.8.2)。
 */
import { fireAndForget } from './util.js'

/** 手动整理的节流窗口(与 `lib/extract-schedule.js` 的 60 秒同一口径)。 */
export const MANUAL_CURATE_THROTTLE_MS = 60_000

/** 默认间隔(小时);配置非法时退化到它,不让定时器变成 0ms 自旋。 */
export const DEFAULT_CURATION_INTERVAL_HOURS = 5

/**
 * @param options.cfg - 纯值配置(`curation.enabled` / `curation.intervalHours`)
 * @param options.logger - 日志
 * @param options.run - `(trigger) => Promise<...>`:一次整理(见 `createCurator().run`)
 * @param options.now - 时钟(测试注入)
 * @returns `{ runNow, dispose, state, enabled, intervalMs }`
 */
export function createCurationScheduler({ cfg, logger, run, now = () => Date.now() }) {
  const enabled = cfg?.curation?.enabled !== false
  const configured = Number(cfg?.curation?.intervalHours)
  const intervalHours = Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_CURATION_INTERVAL_HOURS
  const intervalMs = Math.max(1, Math.round(intervalHours * 3_600_000))
  let timer = null
  let disposed = false
  /** 最近一次被接受的手动整理时间(全局节流锚点,0=从未触发)。 */
  let lastManualAt = 0
  /** 在飞的整理(重入会写两份 runs、推两次水位,编排层也有一道闸,这里先挡住)。 */
  let inFlight = false

  /**
   * 真正发起一次整理。**不等结果**:自动与手动共用同一条后台通道,
   * 失败只留一行日志(编排层自己会写 `runs(ok:false)` 与审计)。
   */
  function kick(trigger) {
    if (disposed || !enabled) return false
    if (inFlight) return false
    inFlight = true
    const task = Promise.resolve()
      .then(() => run(trigger))
      .finally(() => { inFlight = false })
    fireAndForget(task, logger, `memory: 整理(${trigger})`)
    return true
  }

  // 定时器:第一次触发在**一个完整间隔之后**(启动时不立刻跑——刚启动那一刻事件还没几条,
  // 却要为概览付一次模型调用;设计也说"每 N 小时一次",没说启动即跑)。
  if (enabled) {
    timer = setInterval(() => kick('timer'), intervalMs)
    timer.unref?.()
  }

  /**
   * 手动入口(记忆页「立即整理」/ API `curateNow`)。只做 60 秒节流与状态,不等待整理结果
   * ——一次整理要调模型,页面请求不该挂几分钟;结果看 `runs`(健康卡读 `latestRun`)。
   *
   * @returns `{ status: 'scheduled' | 'throttled' | 'running' | 'unavailable', … }`(纯数据)
   */
  async function runNow() {
    if (disposed) return { status: 'unavailable', reason: 'disposed', throttled: 0 }
    if (!enabled) return { status: 'unavailable', reason: 'curation-disabled', throttled: 0 }
    if (inFlight) return { status: 'running', throttled: 0 }
    const nowMs = now()
    const remaining = Math.min(
      MANUAL_CURATE_THROTTLE_MS,
      Math.max(0, MANUAL_CURATE_THROTTLE_MS - (nowMs - lastManualAt)),
    )
    if (remaining > 0) return { status: 'throttled', retryInMs: remaining, throttled: 1 }
    lastManualAt = nowMs
    return kick('manual')
      ? { status: 'scheduled', throttled: 0 }
      : { status: 'running', throttled: 0 }
  }

  /** 只读状态(健康卡/测试用)。 */
  function state() {
    return {
      enabled,
      disposed,
      intervalHours,
      intervalMs,
      inFlight,
      lastManualAt,
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    if (timer !== null) clearInterval(timer)
    timer = null
    lastManualAt = 0
  }

  return { runNow, dispose, state, enabled, intervalMs }
}
