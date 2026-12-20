/**
 * 提炼调度(§3.2 / R15b):串行队列、攒批/空闲/退避/手动整理与 dispose。
 *
 * 从 `lib/extract.js` 拆出(2026-11-19 结构重构,行为不变):`flush` 注入原地 `flushSession`
 * 闭包,调度器只负责"什么时候排一次",不持有提炼流程状态。`dispose()` 必须解绑
 * `agent/disposed` 监听(热重建不泄漏,R15b)。
 */
import { bestEffort, fireAndForget, SerialQueue } from './util.js'

/**
 * R15b:手动触发整理的节流窗口。只作用在 `flushNow` 这一条手动通道上(全局一次),
 * 自动调度(攒批/空闲/退避/收尾)不受影响。
 */
const MANUAL_FLUSH_THROTTLE_MS = 60_000
/**
 * 热重建/卸载时等待在飞整理收尾的上限。超过即由调用方 abort 当前 LLM 调用并隔离旧代
 * (旧代此后不得再写盘),新一代替它重做——不能因为一次慢模型调用把插件卸载永久卡住。
 */
export const EXTRACTION_DRAIN_TIMEOUT_MS = 1500

export function createExtractionScheduler({ ctx, cfg, outbox, store, logger, flush, abort, shouldFlush }) {
  const queue = new SerialQueue()
  const idleTimers = new Map()
  const retryTimers = new Map()
  /** R15b:dispose 后不再接受新的整理调度(在飞的队列任务照常收尾)。 */
  let disposed = false
  /** 已入队但尚未结束的整理任务数(含等待队列中的)。dispose 靠它等在飞任务收尾。 */
  let outstanding = 0
  /** 等 outstanding 归零的等待者。 */
  const quietWaiters = new Set()
  /** R15b:最近一次被接受的手动整理时间(全局节流锚点,0=从未触发)。 */
  let lastManualFlushAt = 0
  /** R15b:`agent/disposed` 的注销器(必须在 dispose/热重建时解绑,不能泄漏监听)。 */
  let offDisposed

  function notifyTurn(pkg) {
    resetIdleTimer(pkg.sessionId)
    const ready = typeof shouldFlush === 'function'
      ? shouldFlush(pkg.sessionId) === true
      : outbox.pendingCount(pkg.sessionId) >= cfg.extractBatchTurns
    if (ready) {
      scheduleFlush(pkg.sessionId)
    }
  }

  function forceSession(sessionId) {
    scheduleFlush(sessionId)
  }

  function scheduleFlush(sessionId) {
    if (disposed) return
    outstanding += 1
    fireAndForget(
      queue.run(async () => {
        try {
          // dispose 时仍在排队的任务:直接跳过(没开始 = 还没读 outbox,交给新一代重排)。
          if (disposed) return
          return await flush(sessionId)
        } finally {
          outstanding -= 1
          if (outstanding === 0) {
            for (const resolve of [...quietWaiters]) resolve(true)
            quietWaiters.clear()
          }
        }
      }),
      logger,
      'memory: 提炼',
    )
  }

  function resetIdleTimer(sessionId) {
    if (disposed) return
    const old = idleTimers.get(sessionId)
    if (old !== undefined) clearTimeout(old)
    const handle = setTimeout(() => {
      idleTimers.delete(sessionId)
      if (outbox.pendingCount(sessionId) > 0) scheduleFlush(sessionId)
    }, Math.max(1, cfg.extractIdleMinutes) * 60_000)
    handle.unref?.()
    idleTimers.set(sessionId, handle)
  }

  /** 有 pending 的会话(含还在退避中的;`sessionId` 给了就只算那一个)。 */
  function pendingSessionIds(sessionId) {
    const ids = new Set()
    for (const [, item] of store.outbox.entries()) {
      if (item.status !== 'pending') continue
      if (sessionId !== undefined && item.sessionId !== sessionId) continue
      ids.add(item.sessionId)
    }
    return ids
  }

  /** 启动对账后:所有有 pending 的会话都排一次(尽快消化积压)。 */
  function flushAll() {
    for (const sessionId of pendingSessionIds()) scheduleFlush(sessionId)
  }

  /**
   * R15b:手动触发整理(总览「立即整理」与 `/neural-mind/api` 的 `flushNow` 共用)。
   * - 不带 sessionId = 全部有 pending 的会话;带了 = 只排那一个;
   * - 60 秒节流在**提炼器**这一层做,API 只透传,不重复实现;
   * - 手动触发会清掉该会话 pending 的退避时间(用户明确要求"现在就试一次"),
   *   否则处于退避中的队列会"排了但立刻又睡回去",按钮看起来没反应。
   *
   * @returns `{status:'scheduled'|'throttled'|'empty'|'unavailable', …}`(纯数据)。
   */
  async function flushNow(sessionId) {
    const target = typeof sessionId === 'string' && sessionId.trim() !== '' ? sessionId.trim() : undefined
    if (cfg.extractEnabled === false) {
      return { status: 'unavailable', reason: 'extract-disabled', sessions: 0, pending: 0, throttled: 0 }
    }
    if (ctx.get('llm') === undefined) {
      return { status: 'unavailable', reason: 'llm-unavailable', sessions: 0, pending: 0, throttled: 0 }
    }
    const now = Date.now()
    // 全局一次:手动通道不区分会话,避免"点一下没反应、再点一下才动"。
    const remaining = Math.min(MANUAL_FLUSH_THROTTLE_MS, Math.max(0, MANUAL_FLUSH_THROTTLE_MS - (now - lastManualFlushAt)))
    const pending = pendingSessionIds(target)
    if (remaining > 0) {
      return { status: 'throttled', sessions: 0, pending: pending.size, throttled: 1, retryInMs: remaining }
    }
    if (pending.size === 0) {
      return { status: 'empty', sessions: 0, pending: 0, throttled: 0 }
    }
    lastManualFlushAt = now
    for (const id of pending) {
      await clearRetryGate(id)
      scheduleFlush(id)
    }
    return { status: 'scheduled', sessions: pending.size, pending: pending.size, throttled: 0 }
  }

  /** 手动整理前的退避闸门清理:只清该会话 pending 行的 `nextRetryAt`。 */
  async function clearRetryGate(sessionId) {
    for (const [id, item] of [...store.outbox.entries()]) {
      if (item.sessionId !== sessionId || item.status !== 'pending' || item.nextRetryAt === undefined) continue
      await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, nextRetryAt: undefined })))
    }
  }

  /** 按 outbox 的 nextRetryAt 安排一次退避重试;没有新回合也能恢复。 */
  function scheduleRetry(sessionId, dueAt) {
    if (disposed) return
    const at = Number.isFinite(dueAt) ? dueAt : Date.now() + 60_000
    const current = retryTimers.get(sessionId)
    if (current !== undefined && current.at <= at) return
    if (current !== undefined) clearTimeout(current.handle)
    // +25ms 让 setTimeout 的取整不早于 nextRetryAt,避免醒来时 pendingFor 仍为空。
    const handle = setTimeout(() => {
      retryTimers.delete(sessionId)
      if (outbox.pendingCount(sessionId) > 0) scheduleFlush(sessionId)
    }, Math.max(0, at - Date.now()) + 25)
    handle.unref?.()
    retryTimers.set(sessionId, { handle, at })
  }

  /** 只按 outbox 的真实 due 时间排下一次;没有 pending 就静默。 */
  function scheduleNextRetry(sessionId) {
    if (disposed) return
    if (outbox.pendingCount(sessionId) === 0) return
    scheduleRetry(sessionId, outbox.nextDueAt(sessionId) ?? Date.now())
  }

  /**
   * R15b:整理这一侧订阅 `agent/disposed`——会话一结束就把该会话的 pending 排进提炼
   * (「关窗口、切会话」不再等 5 分钟空闲或下次启动)。与 `inject`/SOUL 的
   * `agent/disposed` 监听并存:各订阅各的,互不等待;只处理有 pending 的会话,
   * 没有积压时完全静默。注销器在 `dispose()` 里解绑(热重建不泄漏)。
   */
  if (typeof ctx.on === 'function') {
    offDisposed = ctx.on('agent/disposed', ({ agent } = {}) => {
      if (disposed || cfg.extractEnabled === false) return
      const sessionId = String(agent?.session?.id ?? '')
      if (sessionId === '') return
      if (outbox.pendingCount(sessionId) === 0) return
      scheduleFlush(sessionId)
    })
  }

  /** 等已入队的任务全部收尾;超时返回 false(调用方随后 abort 并隔离旧代)。 */
  function waitQuiet(timeoutMs) {
    if (outstanding === 0) return Promise.resolve(true)
    return new Promise((resolve) => {
      let settled = false
      let timer
      const finish = (quiet) => {
        if (settled) return
        settled = true
        if (timer !== undefined) clearTimeout(timer)
        quietWaiters.delete(onQuiet)
        resolve(quiet)
      }
      const onQuiet = () => finish(true)
      quietWaiters.add(onQuiet)
      timer = setTimeout(() => finish(false), Math.max(0, timeoutMs))
      timer.unref?.()
    })
  }

  /**
   * 停止接受新调度并等待在飞整理收尾。
   *  - 在飞任务在超时前正常完成:它会照常落盘/清 outbox(同一代、store 尚未关闭),新一代
   *    启动后看不到这批 pending,不会重复提炼;
   *  - 超时:调用 abort(取消当前 LLM 调用 + 隔离旧代写入),cleanup 继续关存储;旧代迟到的
   *    结果会被 extract.js 的代际栅栏丢弃,由新一代重做。
   * @returns {Promise<boolean>} true = 已静默;false = 超时并已请求取消。
   */
  async function dispose({ timeoutMs = EXTRACTION_DRAIN_TIMEOUT_MS } = {}) {
    if (!disposed) {
      disposed = true
      offDisposed?.()
      offDisposed = undefined
      for (const handle of idleTimers.values()) clearTimeout(handle)
      idleTimers.clear()
      for (const { handle } of retryTimers.values()) clearTimeout(handle)
      retryTimers.clear()
      lastManualFlushAt = 0
    }
    const quiet = await waitQuiet(timeoutMs)
    if (!quiet) {
      try {
        abort?.()
      } catch {
        // 取消失败不阻断关停:调用方仍会 close store,旧代栅栏在 extract.js 的写入前复查。
      }
    }
    return quiet
  }

  return { notifyTurn, forceSession, flushAll, flushNow, dispose, scheduleNextRetry }
}
