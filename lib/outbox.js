/**
 * 慢速通道 outbox(§3.0/§3.2):
 *  - 顺序纪律(0.7.0 修正):先把回合写进热缓冲 L0,成功后才在这里登记引用。
 *    反过来(旧顺序)一旦 L0 没写成或进程在两步之间被杀,本文件的对账会把那行标
 *    skipped——它找不到 L0,而补登记只从 L0 反向查,补不回来,这一轮就永远丢了。
 *    "有 L0、没引用"才是可恢复的(registerOrphans 从 L0 补)。
 *  - 幂等键 = (sessionId, startSeq, endSeq):落盘前查重,防重复提炼
 *  - 至少一次投递 + 启动对账;失败重试耗尽进 dead-letter(MVP 仅日志,V2 记忆页重放)
 */
import { bestEffort, newId, nowIso } from './util.js'
import { WORKSPACE_PATH_MAX_CHARS } from './schema.js'
import { normalizeBranchName } from './workspace.js'

/**
 * 重试退避:1m / 5m / 15m / 1h。
 * 口径:`outboxMaxRetries` 是"总共最多尝试多少次"(默认 5):前 4 次失败各排一档退避,
 * 第 5 次失败进死信。所以默认上限下只有 4 个退避间隔,表里不留永远走不到的档;
 * 配置把上限调高时,超出的失败次数沿用最后一档(1h)封顶。
 */
export const RETRY_BACKOFF_MS = [60_000, 300_000, 900_000, 3_600_000]

/**
 * 把一个回合的所有未隐藏 L0 副本标为已消化并移出检索池(停用工作区跳过时用)。
 *
 * - 只动 `digested`,不置 hidden、不改正文、不级联其他记录;
 * - `markDigested` 明确返回 `ok:false`(或抛错)时返回 `{ok:false, failed}`,调用方不得把
 *   对应 outbox 标 skipped——否则原文仍是未消化 L0,工作区重新启用后会回到召回池;
 * - 没有任何未隐藏副本时视为已撤离(ok:true);幂等,重试安全。
 */
export async function evacuateTurnL0({ store, hotbuffer, sessionId, turn }) {
  const ids = []
  for (const [id, entry] of store.hotbuffer.entries()) {
    if (entry.sessionId !== sessionId || entry.turn !== turn) continue
    if (entry.hidden === true) continue
    ids.push(id)
  }
  if (ids.length === 0) return { ok: true, failed: [] }
  try {
    const result = await hotbuffer.markDigested(ids)
    if (result?.ok === false) {
      return { ok: false, failed: Array.isArray(result.failed) ? result.failed : [] }
    }
    return { ok: true, failed: [] }
  } catch (error) {
    return { ok: false, failed: [{ id: ids.join(','), error: error?.message ?? String(error) }] }
  }
}

export function createOutbox({ store, cfg, audit, logger }) {
  /**
   * 登记引用;幂等键命中则跳过(防重复提炼)。返回是否新登记。
   *
   * 0.7.0 起调用方**在 L0 写成功之后**才调这里(反过来会造出"有引用、没 L0"的
   * 死行,见文件头)。0.7.x:去重识别**任何状态**的同一回合(sessionId+turn)或同一
   * 区间(sessionId+startSeq+endSeq)——已完成的行虽然已被删除,但调用方在写 L0 之前
   * 会先按 (sessionId, turn) 查 L0 的 digested/hidden/deadLettered 终态,不会走到这里。
   * dead/skipped 也拦:重试/放弃语义归 outbox 自己,重复投递不能把死信重新拉活。
   */
  async function register(pkg, ws) {
    for (const [, item] of store.outbox.entries()) {
      if (item.sessionId !== pkg.sessionId) continue
      const sameTurn = item.turn === pkg.turn
      const sameRange = item.startSeq === pkg.startSeq && item.endSeq === pkg.endSeq
      if (sameTurn || sameRange) return false
    }
    const id = newId('ob')
    const branchName = normalizeBranchName(ws.branchName)
    await store.outbox.put(id, {
      id,
      sessionId: pkg.sessionId,
      workspaceId: ws.id,
      ...(ws.label !== undefined ? { workspaceLabel: ws.label } : {}),
      ...(ws.gitRoot !== undefined ? { gitRoot: ws.gitRoot } : {}),
      // R29:worktree 顶层随引用一起落盘(可选字段,旧记录没有)。提炼侧据此写 anchorRoot;
      // 缺字段时回退 resolve(workspaceId),旧 outbox 记录行为不变。
      ...(ws.worktreeRoot !== undefined ? { worktreeRoot: ws.worktreeRoot } : {}),
      // 实际所在规范化目录:停用子目录/整个 worktree 的规则日后变化时可直接对照当前配置复核。
      ...(typeof ws.workspacePath === 'string' && ws.workspacePath !== '' && ws.workspacePath.length <= WORKSPACE_PATH_MAX_CHARS ? { workspacePath: ws.workspacePath } : {}),
      ...(branchName !== undefined ? { branchName } : {}),
      turn: pkg.turn,
      startSeq: pkg.startSeq,
      endSeq: pkg.endSeq,
      status: 'pending',
      retries: 0,
      createdAt: nowIso(),
    })
    return true
  }

  function pendingFor(sessionId, { includeBackoff = false } = {}) {
    const out = []
    for (const [id, item] of store.outbox.entries()) {
      if (item.sessionId === sessionId && item.status === 'pending') {
        // 退避中未到点的不取
        if (!includeBackoff && item.nextRetryAt !== undefined && Date.parse(item.nextRetryAt) > Date.now()) continue
        out.push({ id, item })
      }
    }
    out.sort((a, b) => a.item.startSeq - b.item.startSeq)
    return out
  }

  function pendingCount(sessionId) {
    let n = 0
    for (const [, item] of store.outbox.entries()) {
      if (item.sessionId === sessionId && item.status === 'pending') n += 1
    }
    return n
  }

  /**
   * 下一次该醒来的时间(epoch ms):取该会话所有 pending 里最早的 nextRetryAt。
   * 没有 nextRetryAt 的 pending 按“现在”算;没有 pending 返回 undefined。
   * 调度器只读这里,不再自己硬编码 60s。
   */
  function nextDueAt(sessionId) {
    let next
    for (const [, item] of store.outbox.entries()) {
      if (item.sessionId !== sessionId || item.status !== 'pending') continue
      const parsed = item.nextRetryAt === undefined ? Date.now() : Date.parse(item.nextRetryAt)
      const at = Number.isNaN(parsed) ? Date.now() : parsed
      if (next === undefined || at < next) next = at
    }
    return next
  }

  /** 实际进入提炼输入的回合才标完成(§3.2);完成即删除(outbox 对账容忍引用悬空)。 */
  async function markDone(ids) {
    for (const id of ids) await bestEffort(store.outbox.delete(id))
  }

  async function markExtracting(ids) {
    for (const id of ids) {
      await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'extracting' })))
    }
  }

  /** 失败:重试耗尽 → dead-letter + 审计;否则回 pending 带退避。 */
  async function markFailure(ids, error) {
    const message = error?.message ?? String(error)
    for (const id of ids) {
      const item = store.outbox.get(id)
      if (item === undefined) continue
      const retries = item.retries + 1
      if (retries >= cfg.outboxMaxRetries) {
        await bestEffort(store.outbox
          .update(id, (cur) => ({ ...cur, status: 'dead', retries, lastError: message })))
        await audit.write('outbox-dead-letter', `回合 ${item.sessionId}#${item.turn} 提炼重试耗尽: ${message}`, item.sessionId)
        logger.info(`memory: outbox 死信 ${item.sessionId}#${item.turn}(重试 ${retries} 次)`)
      } else {
        const backoff = RETRY_BACKOFF_MS[Math.min(retries - 1, RETRY_BACKOFF_MS.length - 1)]
        await bestEffort(store.outbox
          .update(id, (cur) => ({
            ...cur,
            status: 'pending',
            retries,
            lastError: message,
            nextRetryAt: new Date(Date.now() + backoff).toISOString(),
          })))
      }
    }
  }

  /**
   * 配置类失败(模型名写错 / 凭据没配):退回 pending,**不涨** `retries`。
   * 死信会连 L0 一起清掉,那等于用户配错一次就丢记忆;配置修好后下一次触发照常提炼。
   * `nextRetryAt` 置为当前时刻:新回合 / 空闲 / 启动 / 手动整理都会再试,不额外排闹钟。
   */
  async function markDeferred(ids, error, { backoffMs = 0 } = {}) {
    const message = error?.message ?? String(error)
    const wait = Number.isFinite(backoffMs) && backoffMs > 0 ? backoffMs : 0
    for (const id of ids) {
      const item = store.outbox.get(id)
      if (item === undefined) continue
      await bestEffort(store.outbox
        .update(id, (cur) => ({
            ...cur,
            status: 'pending',
            lastError: message,
            nextRetryAt: new Date(Date.now() + wait).toISOString(),
          })))
    }
  }

  /**
   * 启动对账(§3.0):pending/extracting 条目引用悬空(热缓冲副本缺失)→ 标记跳过;
   * extracting 半成品(崩溃窗口)→ 回 pending 重提。
   *
   * "引用悬空"在 0.7.0 之后只应来自旧版本留下的数据:回合管道已改成先写 L0、后登记,
   * 新回合不会再有"有行、没 L0"。这里仍保留跳过语义(没有 L0 就没有可提炼的副本),
   * 但两件事不能做反:不能把顺序换回去来"避免悬空",那样丢的是整轮对话。
   */
  async function reconcile(hotbuffer) {
    for (const [id, item] of [...store.outbox.entries()]) {
      if (item.status === 'dead') {
        // 崩溃窗口补标:outbox 已 dead、L0 还没来得及标 deadLettered。不补的话 L0 既不消化
        // 也不过期(registerOrphans 又因 dead 行存在而跳过),会永久滞留在检索池里。
        const copies = typeof hotbuffer.findByTurnAll === 'function'
          ? hotbuffer.findByTurnAll(item.sessionId, item.turn)
          : [hotbuffer.findByTurn(item.sessionId, item.turn)].filter((v) => v !== undefined)
        for (const copy of copies) {
          if (copy.entry.deadLettered !== true) await hotbuffer.markDeadLettered(copy.id)
        }
        continue
      }
      if (item.status === 'skipped') continue
      const found = hotbuffer.findByTurn(item.sessionId, item.turn)
      if (found === undefined) {
        await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'skipped' })))
        await audit.write('outbox-dangling', `引用悬空,标记跳过: ${item.sessionId}#${item.turn}`, item.sessionId)
      } else if (item.status === 'extracting') {
        await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'pending', nextRetryAt: undefined })))
      } else if (item.status === 'pending' && item.nextRetryAt !== undefined) {
        // 重启后不能因为上次的退避时间而永远不重试:清掉时间戳,flushAll 立即安排一次。
        await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, nextRetryAt: undefined })))
      }
    }
  }

  /**
   * 从 L0 反向补登记"没有 outbox 引用"的未消化回合。两个来源,同一套纪律:
   *
   *  ① R16b(0.6.6,2026-11-09 用户裁决"选 C"):重新打开提炼后,补提炼关掉期间写下的回合。
   *     关掉提炼时 `handleTurn` 只写 L0、不登记 outbox,那些回合永远进不了提炼。
   *  ② 0.7.0:回合管道改成"先 L0 后 outbox"之后,`outbox.register` 失败(存储抖动,或进程
   *     恰好在这两步之间被杀)留下的孤儿。它不丢(落盘了、能搜到),但没人补登记就永远
   *     进不了提炼。调用方:启动后置步骤与周期清扫(见 lib/index.js 的 backfillOrphanL0)。
   *
   * 纪律:
   *  - 只处理未消化且非 hidden/死信、字段完整的条目;已有 outbox 行(**任何状态,含 dead/skipped**)
   *    的不重复登记——重试/放弃语义归 outbox 自己,补登记不能把死信重新拉活。
   *  - `skip(entry)`(如工作区已停用)与 `wsFor(entry)`(解析籍贯/gitRoot/worktreeRoot)由调用方给;
   *    `wsFor` 返回 `null` 表示跳过该条。没有 `wsFor` 时直接用 L0 上记的 `worktreeRoot`(旧记录没有该字段)。
   *  - `onSkipped(entry)` 可选:条目被 `skip` 跳过时调用,供调用方把停用工作区的原始 L0 撤离
   *    检索池(见 evacuateTurnL0)。回调抛错不阻断其它孤儿补登记,只记日志留待下次清扫重试。
   *  - `minAgeMs`(默认 0)只在周期清扫时给:避开"`handleTurn` 刚写完 L0、还没 register"
   *    的同一个回合,免得补登记和正常登记各插一行。启动路径不给(那一刻没有并发的写入者,
   *    也给"写完 L0 就被杀"的回合立即补登记的机会)。
   *  - 积压规模由 R16 的 `hotBufferUndigestedTtlHours`(默认 168h)兜底:关掉期间更老的副本
   *    已被清扫掉,所以补提炼最多约一周的回合。
   * @returns 补登记条数(0 不写审计,避免每次启动刷一条)
   */
  async function registerOrphans(hotbuffer, { skip, onSkipped, wsFor, minAgeMs = 0 } = {}) {
    const keyOf = (x) => `${x.sessionId}\u0000${x.turn}\u0000${x.startSeq}\u0000${x.endSeq}`
    const known = new Set([...store.outbox.entries()].map(([, item]) => keyOf(item)))
    // 同一 (sessionId, turn) 只要已有终态副本(消化/隐藏/死信),其它残留副本就不能再当孤儿
    // 补登记:重复投递留下的第二条 L0、或 markDigested 部分失败留下的副本,都会被这里接住。
    const terminalTurns = new Set()
    for (const [, entry] of store.hotbuffer.entries()) {
      if (entry.digested === true || entry.hidden === true || entry.deadLettered === true) {
        terminalTurns.add(`${entry.sessionId}\u0000${entry.turn}`)
      }
    }
    const nowMs = Date.now()
    const orphans = []
    const skippedEntries = []
    for (const [, entry] of store.hotbuffer.entries()) {
      if (entry.digested === true || entry.hidden === true || entry.deadLettered === true) continue
      if (terminalTurns.has(`${entry.sessionId}\u0000${entry.turn}`)) continue
      if (typeof entry.sessionId !== 'string' || !Number.isFinite(entry.turn)) continue
      if (!Number.isFinite(entry.startSeq) || !Number.isFinite(entry.endSeq)) continue
      if (known.has(keyOf(entry))) continue
      if (minAgeMs > 0) {
        // 时间戳坏掉的条目照旧参与补登记(不认识就当"够老"),与旧行为一致。
        const ageMs = nowMs - Date.parse(entry.createdAt)
        if (Number.isFinite(ageMs) && ageMs < minAgeMs) continue
      }
      if (skip !== undefined && (await skip(entry)) === true) {
        if (typeof onSkipped === 'function') skippedEntries.push(entry)
        continue
      }
      orphans.push(entry)
    }
    for (const entry of skippedEntries) {
      try {
        await onSkipped(entry)
      } catch (error) {
        logger?.info?.(`memory: 跳过孤儿 L0 时撤离检索池失败(${entry.sessionId}#${entry.turn}): ${error?.message ?? error}`)
      }
    }
    orphans.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    let registered = 0
    for (const entry of orphans) {
          const ws = wsFor === undefined
        ? {
            id: entry.workspaceId ?? '(unknown)',
            label: entry.workspaceLabel,
            // R29:没有 wsFor 时也别丢 L0 上记的 worktree 顶层(旧 L0 记录没有该字段)。
            ...(entry.worktreeRoot !== undefined ? { worktreeRoot: entry.worktreeRoot } : {}),
            ...(entry.workspacePath !== undefined ? { workspacePath: entry.workspacePath } : {}),
            ...(normalizeBranchName(entry.branchName) !== undefined ? { branchName: normalizeBranchName(entry.branchName) } : {}),
          }
        : await wsFor(entry)
      if (ws === null) continue
      const ok = await register(
        { sessionId: entry.sessionId, turn: entry.turn, startSeq: entry.startSeq, endSeq: entry.endSeq },
        ws,
      )
      if (ok) registered += 1
    }
    if (registered > 0) {
      // 两种来源都可能是这一条:关掉提炼期间写下的,或 register 失败留下的。审计里都如实写,
      // 别让"补登记"这个名字把人引向单一原因。
      await audit.write('hot-orphans-backfilled', `补登记 ${registered} 个没有 outbox 引用的未消化 L0 副本(关掉提炼期间写下的 / 登记失败的),按正常节奏补做提炼`)
      logger.info(`memory: 补登记 ${registered} 个未消化 L0 副本(没有 outbox 引用),开始补提炼`)
    }
    return registered
  }

  return { register, pendingFor, pendingCount, nextDueAt, markDone, markExtracting, markFailure, markDeferred, reconcile, registerOrphans }
}
