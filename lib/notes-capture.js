/**
 * 提炼层 v2:把待处理回合按预算切段,交给模型写成保真的“会话纪要”(capture)。
 * 纪要是证据,不嵌入、不注入、不产生旧 event/pending/rule 记录。
 */
import { createExtractionScheduler } from './extract-schedule.js'
import { createSoulChannel } from './extract-soul.js'
import { TURN_TRUNCATION_MARKER } from './extract-prompt.js'
import { eventsToTurnParts, toolCallsOf } from './turns.js'
import { renderOriginal } from './hotbuffer.js'
import { evacuateTurnL0 } from './outbox.js'
import { makeExcerpt, detectInjection, detectSecret } from './text.js'
import { isWorkspaceDisabled, mergeBranchNames } from './workspace.js'
import { isRouteConfigError } from './llmroute.js'
import { bestEffort, nowIso, safeJsonExtract, sha1, truncateChars } from './util.js'
import { withMemoryWrite } from './dedupe.js'
import {
  CAPTURE_SYSTEM, buildCapturePrompt,
} from './notes-prompt.js'
import {
  NotesModelError, callNotesModel, normalizeBlocks, parseJsonObject, resolveNotesRoute,
} from './notes-common.js'

/**
 * 待处理回合当前是否属于停用工作区。
 *
 * 不只看落盘时固定的 `workspaceId`：启用期间从 linked worktree 子目录写入的旧 id 是主仓根，
 * 之后才把该 worktree 或其子目录加入 disabledWorkspaces 时，旧 id 不会命中新规则。
 * 因此优先看随记录落盘的真实目录 workspacePath（新记录直接覆盖 worktree 子目录），
 * 再看 worktreeRoot（覆盖停用整个 worktree），旧记录缺路径时才从回合缓存/会话日志的 cwd
 * 按当前配置重新解析籍贯。临时解析结果不写回历史记录；拿不到 cwd 时保持原有证据判定，
 * 不猜测兄弟目录。
 */
export async function isTurnWorkspaceDisabled(item, {
  cfg, turns, workspace, ctx, sessionCwdCache,
} = {}) {
  const rules = Array.isArray(cfg?.disabledWorkspaces) ? cfg.disabledWorkspaces : []
  if (rules.length === 0) return false
  if (
    isWorkspaceDisabled(item?.workspaceId, rules)
    || isWorkspaceDisabled(item?.worktreeRoot, rules)
    || isWorkspaceDisabled(item?.workspacePath, rules)
  ) {
    return true
  }
  const sessionId = item?.sessionId
  const turn = item?.turn
  if (typeof sessionId !== 'string' || sessionId === '' || !Number.isFinite(turn)) return false
  let cwd = turns?.cachedTurn?.(sessionId, turn)?.cwd
  if ((typeof cwd !== 'string' || cwd === '') && sessionCwdCache !== undefined) {
    if (sessionCwdCache.has(sessionId)) {
      cwd = sessionCwdCache.get(sessionId)
    } else {
      const sessionQuery = typeof ctx?.get === 'function' ? ctx.get('sessionQuery') : undefined
      if (typeof sessionQuery?.readSession === 'function') {
        try {
          const snapshot = await sessionQuery.readSession(sessionId)
          cwd = snapshot?.session?.cwd ?? snapshot?.header?.cwd
        } catch {
          // 会话日志读不到时不据此判停用；仅保留已保存 id/worktreeRoot/workspacePath 的证据。
          cwd = undefined
        }
      }
      sessionCwdCache.set(sessionId, cwd)
    }
  }
  if (typeof cwd !== 'string' || cwd === '') return false
  if (typeof workspace?.resolve === 'function') {
    try {
      const resolved = await workspace.resolve(cwd)
      return isWorkspaceDisabled(resolved?.id, rules) || isWorkspaceDisabled(resolved?.worktreeRoot, rules)
    } catch {
      // 解析失败退回路径前缀判定，仍不把未知 cwd 当作启用。
    }
  }
  return isWorkspaceDisabled(cwd, rules)
}

export function createNoteCapture({
  ctx, store, cfg, hotbuffer, outbox, turns, audit, logger, usage, soul, hiddenRanges, onCaptured, workspace,
}) {
  const visibleStats = { lastExtract: null, drops: { injection: 0, secret: 0, oversized: 0 }, hiddenRangeSuppressed: 0 }
  const generation = { fenced: false }
  const fenceAbort = new AbortController()
  const soulChannel = createSoulChannel({ store, cfg, search: null, audit, soul })

  function stats() {
    return {
      lastExtract: visibleStats.lastExtract === null ? null : { ...visibleStats.lastExtract },
      drops: { lowConfidence: 0, ...visibleStats.drops, noTopic: 0, oversized: visibleStats.drops.oversized ?? 0 },
      hiddenRanges: {
        blocked: hiddenRanges?.blocked === true,
        reason: typeof hiddenRanges?.reason === 'string' ? hiddenRanges.reason : '',
        suppressed: visibleStats.hiddenRangeSuppressed,
      },
    }
  }

  function fenceGeneration() {
    if (generation.fenced) return
    generation.fenced = true
    try {
      fenceAbort.abort()
    } catch {
      // 取消监听器抛错不影响隔离状态
    }
  }

  function isFenced() {
    return generation.fenced === true
  }

  const scheduler = createExtractionScheduler({
    ctx, cfg, outbox, store, logger,
    flush: (sessionId) => flushSession(sessionId),
    abort: fenceGeneration,
    shouldFlush: (sessionId) => shouldFlushByBudget(sessionId),
  })

  function pendingTextLength(sessionId) {
    let total = 0
    const pending = outbox.pendingFor(sessionId)
    if (pending.length === 0) return 0
    const wanted = new Map(pending.map(({ item }) => [`${item.turn}`, item]))
    for (const [, entry] of store.hotbuffer.entries()) {
      if (entry.sessionId !== sessionId || entry.hidden === true) continue
      const row = wanted.get(String(entry.turn))
      if (row !== undefined) total += String(entry.content ?? '').length
    }
    return total
  }

  function shouldFlushByBudget(sessionId) {
    if (cfg.extractEnabled === false) return false
    const max = Math.max(256, Number(cfg.extractMaxInputChars) || 65536)
    const pending = outbox.pendingFor(sessionId)
    if (pending.length === 0) return false
    // 估算不出文本(pending 与 L0 尚未对齐)时不因 0 字符提前触发;等空闲或下一次触发。
    return pendingTextLength(sessionId) >= Math.max(256, Math.floor(max * 0.8))
  }

  function copiesOfTurn(sessionId, turn) {
    const out = []
    for (const [id, entry] of store.hotbuffer.entries()) {
      if (entry.sessionId === sessionId && entry.turn === turn) out.push({ id, entry })
    }
    return out
  }

  function capTextTo(text, maxChars) {
    const max = Math.max(32, maxChars)
    if (text.length <= max) return text
    const markerLine = `${TURN_TRUNCATION_MARKER}\n`
    const excerpt = max > markerLine.length ? makeExcerpt(text, [], max - markerLine.length) : ''
    return excerpt === '' ? TURN_TRUNCATION_MARKER.slice(0, max) : `${markerLine}${excerpt}`
  }

  function capText(text) {
    return capTextTo(text, Math.max(64, Number(cfg.hotBufferTurnMaxChars) || 32768))
  }

  async function turnText(item) {
    const copies = copiesOfTurn(item.sessionId, item.turn)
    if (copies.some(({ entry }) => entry.hidden === true)) return { hidden: true }
    const cached = turns?.cachedTurn?.(item.sessionId, item.turn)
    if (cached !== undefined) {
      const maxTool = Number(cfg.extractToolOutputMaxChars) || 8000
      return { text: capText(renderOriginal(cached, cfg, { toolOutputMaxChars: maxTool })), role: 'mixed' }
    }
    const sessionQuery = ctx.get('sessionQuery')
    if (sessionQuery !== undefined) {
      try {
        const snapshot = await sessionQuery.readSession(item.sessionId)
        const events = (snapshot.events ?? []).filter((e) => e.seq >= item.startSeq && e.seq <= item.endSeq)
        if (events.length > 0) {
          const parts = eventsToTurnParts(events)
          const maxTool = Number(cfg.extractToolOutputMaxChars) || 8000
          return { text: capText(renderOriginal(parts, cfg, { toolOutputMaxChars: maxTool })), role: 'mixed' }
        }
      } catch {
        // 退化到热缓冲副本
      }
    }
    const found = copies[0]
    if (found !== undefined) return { text: capText(String(found.entry.content ?? '')), degraded: true, role: 'mixed' }
    return null
  }

  function inputForgotten(inputs) {
    for (const { id, item } of inputs) {
      const row = store.outbox.get(id)
      if (row === undefined || (row.status !== 'pending' && row.status !== 'extracting')) return true
      if (copiesOfTurn(item.sessionId, item.turn).some(({ entry }) => entry.hidden === true)) return true
      if (hiddenRanges?.intersects?.(item.sessionId, item.startSeq, item.endSeq) === true) return true
    }
    return false
  }

  async function abortForgotten(inputIds, sessionId) {
    for (const id of inputIds) {
      const row = store.outbox.get(id)
      if (row !== undefined && (row.status === 'pending' || row.status === 'extracting')) {
        await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'skipped' })))
      }
    }
    await audit.write('capture-forgotten', '纪要输入已被彻底隐藏或覆盖,放弃本批采集', sessionId)
  }

  async function markInputsDone(inputs) {
    const failedIds = []
    for (const { id, item } of inputs) {
      let ok = true
      for (const copy of copiesOfTurn(item.sessionId, item.turn)) {
        if (copy.entry.digested === true) continue
        try {
          const marked = await hotbuffer.markDigested([copy.id])
          if (marked?.ok === false) ok = false
        } catch {
          // 标记抛错按未撤离处理：保留对应 outbox 稍后重试，不能假称已消化。
          ok = false
        }
      }
      if (!ok) failedIds.push(id)
    }
    if (failedIds.length === 0) {
      await outbox.markDone(inputs.map(({ id }) => id))
      return []
    }
    // 批次标识由本批全部 outbox id 决定。只要有一份 L0 未撤离，整批 outbox 都保留为同一批，
    // 否则删掉已成功项后重试会算出新 captureId、找不到已落盘纪要而重复调模型/写第二条。
    // 已成功撤离的副本由重试时的 digested 检查跳过，只补失败的；全部成功后才统一 markDone。
    const retryAt = new Date(Date.now() + 60_000).toISOString()
    for (const { id } of inputs) {
      await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'pending', nextRetryAt: retryAt })))
    }
    const sessionId = inputs[0]?.item?.sessionId ?? ''
    logger?.info?.(`memory: 纪要已落盘,但 ${failedIds.length} 条 L0 未能移出检索池;整批 ${inputs.length} 条 outbox 保留退避重试(${sessionId})`)
    await audit.write('capture-digest-failed', `纪要已落盘,但 ${failedIds.length} 条 L0 未能标已消化;整批 ${inputs.length} 条 outbox 一并保留待重试`, sessionId)
    scheduler.scheduleNextRetry(sessionId)
    return failedIds
  }

  function contextTurnsFor(inputs, budget = 4096) {
    const first = inputs[0].item
    const prior = []
    for (const [, entry] of store.hotbuffer.entries()) {
      if (entry.sessionId !== first.sessionId || entry.hidden === true) continue
      if (entry.digested !== true) continue
      if (entry.endSeq !== undefined && entry.endSeq >= first.startSeq) continue
      if (entry.startSeq !== undefined && entry.startSeq < 0) continue
      prior.push({ entry })
    }
    prior.sort((a, b) => (a.entry.startSeq ?? 0) - (b.entry.startSeq ?? 0))
    const perContext = Math.min(1000, Math.max(64, Math.floor(budget * 0.15)))
    const picked = prior.slice(-2)
    let remaining = Math.min(2000, Math.max(64, Math.floor(budget * 0.25)))
    const out = []
    for (const { entry } of picked) {
      if (remaining <= 0) break
      const text = capTextTo(String(entry.content ?? ''), Math.min(perContext, remaining))
      if (text === '') continue
      remaining -= text.length
      out.push({
        item: { turn: entry.turn, startSeq: entry.startSeq, endSeq: entry.endSeq },
        turn: entry.turn,
        text,
      })
    }
    return out
  }

  function cleanRuleHints(raw) {
    const out = []
    for (const value of Array.isArray(raw) ? raw : []) {
      const text = typeof value === 'string' ? value.trim() : ''
      if (text === '' || text.length > 300) continue
      if (cfg.injectionGuard?.enabled !== false && detectInjection(text, cfg.injectionGuard?.extraPatterns) !== null) {
        visibleStats.drops.injection += 1
        continue
      }
      if (detectSecret(text) !== null) {
        visibleStats.drops.secret += 1
        continue
      }
      if (!out.includes(text)) out.push(text)
      if (out.length >= 20) break
    }
    return out
  }

  async function flushSession(sessionId) {
    if (isFenced() || cfg.extractEnabled === false) return
    if (hiddenRanges?.blocked === true) {
      visibleStats.hiddenRangeSuppressed += 1
      await audit.write('extract-blocked-hidden-ranges', `禁止区间不可用(fail-closed),纪要采集已停:${hiddenRanges.reason ?? '未知原因'}`, sessionId)
      return
    }
    // 停用撤离连仍在退避期的 pending 也要扫到；非停用项仍只把已到期的放进 activePending。
    const allPending = outbox.pendingFor(sessionId, { includeBackoff: true })
    if (allPending.length === 0) return
    // 停用工作区的待提炼回合:不需要模型路线,先跳过 outbox。但跳过前必须把该回合所有
    // 未隐藏 L0 副本标为已消化并移出检索池——否则工作区重新启用/重启重建后,原始 L0
    // 会重新进入召回池。markDigested 明确失败时保持 outbox pending 待重试(不能假跳过),
    // 日志/审计只写会话与回合号,不带正文。
    const activePending = []
    const sessionCwdCache = new Map()
    const nowMs = Date.now()
    let evacuationFailed = false
    let blockedByBackoff = false
    for (const row of allPending) {
      const disabled = await isTurnWorkspaceDisabled(row.item, {
        cfg, turns, workspace, ctx, sessionCwdCache,
      })
      if (!disabled) {
        if (blockedByBackoff) continue
        const dueAt = row.item.nextRetryAt === undefined ? 0 : Date.parse(row.item.nextRetryAt)
        // 严格 FIFO:更早的未停用回合仍在退避时不越过它先做后面的行。否则纪要区间会跨过
        // 一个未处理的 pending，之后用区间判断“已捕获”时会把那个回合误当成已覆盖。
        if (dueAt > nowMs) {
          blockedByBackoff = true
          continue
        }
        activePending.push(row)
        continue
      }
      const evacuated = await evacuateTurnL0({
        store, hotbuffer, sessionId: row.item.sessionId, turn: row.item.turn,
      })
      if (!evacuated.ok) {
        const failed = Array.isArray(evacuated.failed) ? evacuated.failed.length : 0
        logger?.info?.(`memory: 停用工作区回合 ${row.item.sessionId}#${row.item.turn} 的 L0 未能移出检索池(保持待重试,失败 ${failed} 份)`)
        await audit.write('capture-skip-failed', `停用工作区回合 ${row.item.sessionId}#${row.item.turn} 的 L0 未能移出检索池,保持 outbox 待重试(失败 ${failed} 份)`, sessionId)
        evacuationFailed = true
        await bestEffort(store.outbox.update(row.id, (cur) => ({
          ...cur,
          status: 'pending',
          nextRetryAt: new Date(Date.now() + 60_000).toISOString(),
        })))
        continue
      }
      await bestEffort(store.outbox.update(row.id, (cur) => ({ ...cur, status: 'skipped' })))
    }
    if (evacuationFailed) scheduler.scheduleNextRetry(sessionId)
    if (activePending.length === 0) return
    const route = resolveNotesRoute({ ctx, cfg, kind: 'capture', sessionId, turns })
    if (route?.route === undefined) {
      await outbox.markDeferred(activePending.map(({ id }) => id), new NotesModelError(route?.error ?? 'model-route-unavailable', { config: true }))
      await audit.write('capture-deferred', `提炼模型不可用:${route?.error ?? '未配置或无可选会话模型'};回合留待重试`, sessionId)
      return
    }
    const usable = []
    const alreadyCaptured = []
    const savedCaptures = store.captures === undefined || typeof store.captures.entries !== 'function'
      ? []
      : [...store.captures.entries()].map(([, capture]) => capture).filter((capture) => capture?.sessionId === sessionId)
    for (const { id, item } of activePending) {
      if (hiddenRanges?.intersects?.(item.sessionId, item.startSeq, item.endSeq) === true) {
        await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'skipped' })))
        visibleStats.hiddenRangeSuppressed += 1
        continue
      }
      // 已落盘纪要覆盖的输入只差撤离 L0(例如上次 markDigested 失败留下整批 outbox)。
      // 重试时可能又来了新 pending:旧行必须在这里单独补标记，不能与新行混成新批次再调模型。
      const covered = savedCaptures.some((capture) => (
        Number.isFinite(capture.turnStart) && Number.isFinite(capture.turnEnd)
        && Number.isFinite(capture.startSeq) && Number.isFinite(capture.endSeq)
        && item.turn >= capture.turnStart && item.turn <= capture.turnEnd
        && item.startSeq >= capture.startSeq && item.endSeq <= capture.endSeq
      ))
      if (covered) {
        alreadyCaptured.push({ id, item })
        continue
      }
      usable.push({ id, item })
    }
    if (alreadyCaptured.length > 0) await markInputsDone(alreadyCaptured)
    if (usable.length === 0) return
    const budget = Math.max(256, Number(cfg.extractMaxInputChars) || 65536)
    // 给可能附带的已消化背景预留额度并计入总输入预算,避免主回合接近满额再额外叠背景超出配置上限。
    const inputBudget = Math.max(32, budget - Math.min(2000, Math.max(64, Math.floor(budget * 0.25))))
    const inputs = []
    let chars = 0
    for (const row of usable) {
      const got = await turnText(row.item)
      if (got === null) {
        await bestEffort(store.outbox.update(row.id, (cur) => ({ ...cur, status: 'skipped' })))
        continue
      }
      if (got.hidden === true) {
        await bestEffort(store.outbox.update(row.id, (cur) => ({ ...cur, status: 'skipped' })))
        continue
      }
      let text = got.text
      // 首回合自身超过配置预算时按预算留头留尾截断;后面的回合装不下就留给下一批。
      if (inputs.length === 0 && text.length > inputBudget) text = capTextTo(text, inputBudget)
      // 不拆回合:装不下时本次停在这里,留到下批;首回合超预算则截短后单独成批。
      if (inputs.length > 0 && chars + text.length > inputBudget) break
      inputs.push({ ...row, text, role: got.role })
      chars += text.length
      if (chars >= inputBudget) break
    }
    if (inputs.length === 0) return
    const inputIds = inputs.map(({ id }) => id)
    await outbox.markExtracting(inputIds)
    const batchKey = sha1(`${sessionId}:${inputIds.slice().sort().join(',')}`)
    const captureId = `c_${sha1(`${sessionId}:${batchKey}`).slice(0, 20)}`
    try {
      if (isFenced()) return
      const existing = store.captures?.get(captureId)
      if (existing !== undefined) {
        await markInputsDone(inputs)
        return
      }
      const review = soulChannel.reviewContext()
      const contextTurns = contextTurnsFor(inputs, budget)
      const prompt = buildCapturePrompt({ inputs, contextTurns, review, nowMs: Date.now() })
      const raw = await callNotesModel({
        ctx, route, system: CAPTURE_SYSTEM, userPrompt: prompt, sessionId, signal: fenceAbort.signal,
      })
      if (isFenced()) return
      if (inputForgotten(inputs)) {
        await abortForgotten(inputIds, sessionId)
        return
      }
      const parsed = parseJsonObject(raw)
      if (parsed === null) throw new NotesModelError('capture-json-invalid')
      let content = typeof parsed.note === 'string' ? parsed.note.trim() : ''
      let blocked = false
      if (content !== '' && cfg.injectionGuard?.enabled !== false && detectInjection(content, cfg.injectionGuard?.extraPatterns) !== null) {
        visibleStats.drops.injection += 1
        blocked = true
      }
      if (content !== '' && detectSecret(content) !== null) {
        visibleStats.drops.secret += 1
        blocked = true
      }
      if (blocked) {
        await audit.write('capture-rejected', '纪要命中注入或密钥特征,正文不落盘', sessionId)
        content = ''
      }
      const ruleHints = cleanRuleHints(parsed.ruleHints)
      const first = inputs[0].item
      // 纪要可能合并多个回合：保存这些原始 outbox 写入时的分支并集，不看整理时当前检出。
      const branchNames = mergeBranchNames(inputs.map(({ item }) => item.branchName))
      if (content !== '') {
        const now = nowIso()
        const priorCount = [...(store.captures?.entries?.() ?? [])].filter(([, c]) => c.sessionId === sessionId).length
        const capture = {
          id: captureId,
          workspaceId: first.workspaceId,
          ...(first.workspaceLabel !== undefined ? { workspaceLabel: first.workspaceLabel } : {}),
          ...(branchNames.length > 0 ? { branchNames } : {}),
          sessionId,
          partIndex: priorCount,
          turnStart: first.turn,
          turnEnd: inputs[inputs.length - 1].item.turn,
          startSeq: first.startSeq,
          endSeq: inputs[inputs.length - 1].item.endSeq,
          ...(contextTurns.length > 0 ? { contextStartSeq: contextTurns[0].item.startSeq ?? 0, contextEndSeq: contextTurns[contextTurns.length - 1].item.endSeq ?? 0 } : {}),
          content,
          ...(typeof parsed.soulSignal === 'string' && parsed.soulSignal.trim() !== '' ? { soulSignal: truncateChars(parsed.soulSignal.trim(), 200) } : {}),
          ...(ruleHints.length > 0 ? { ruleHints } : {}),
          status: 'pending',
          attempts: 0,
          createdAt: now,
          updatedAt: now,
        }
        let stored = false
        await withMemoryWrite(async () => {
          if (inputForgotten(inputs)) return
          await store.captures.put(captureId, capture)
          stored = true
        })
        if (!stored) {
          await abortForgotten(inputIds, sessionId)
          return
        }
        // SOUL 信号/周回顾提议带 sourceCaptureId 派生:先落纪要再写派生项,遗忘级联才能找到并撤回它们。
        if (typeof parsed.soulSignal === 'string' || typeof parsed.soulContent === 'string') {
          await soulChannel.handleSoulChannel({
            soulSignal: parsed.soulSignal,
            soulContent: parsed.soulContent,
            soulSummary: parsed.soulSummary,
          }, review, { id: first.workspaceId, label: first.workspaceLabel }, sessionId, batchKey, captureId)
        }
        visibleStats.lastExtract = { at: nowIso(), ok: true, reason: '', batchTurns: inputs.length, chars }
        await audit.write('capture-saved', `会话纪要 ${capture.id} 已保存(回合 ${capture.turnStart}~${capture.turnEnd},${content.length} 字符)`, sessionId)
        try {
          onCaptured?.(capture)
        } catch {
          // 触发整理失败不影响纪要与回合消化
        }
      } else if (ruleHints.length > 0 || typeof parsed.soulSignal === 'string' || typeof parsed.soulContent === 'string') {
        // 正文为空不等于这一轮没有可承接的人格/习惯信号:保存一条无正文、已消化的来源纪要供派生项挂靠,
        // 既不进入整理模型,又能被硬遗忘按来源级联撤销。
        const now = nowIso()
        const priorCount = [...(store.captures?.entries?.() ?? [])].filter(([, c]) => c.sessionId === sessionId).length
        const capture = {
          id: captureId,
          workspaceId: first.workspaceId,
          ...(first.workspaceLabel !== undefined ? { workspaceLabel: first.workspaceLabel } : {}),
          ...(branchNames.length > 0 ? { branchNames } : {}),
          sessionId,
          partIndex: priorCount,
          turnStart: first.turn,
          turnEnd: inputs[inputs.length - 1].item.turn,
          startSeq: first.startSeq,
          endSeq: inputs[inputs.length - 1].item.endSeq,
          content: '',
          ...(typeof parsed.soulSignal === 'string' && parsed.soulSignal.trim() !== '' ? { soulSignal: truncateChars(parsed.soulSignal.trim(), 200) } : {}),
          ...(ruleHints.length > 0 ? { ruleHints } : {}),
          status: 'done',
          attempts: 0,
          createdAt: now,
          updatedAt: now,
        }
        let stored = false
        await withMemoryWrite(async () => {
          if (inputForgotten(inputs)) return
          await store.captures.put(captureId, capture)
          stored = true
        })
        if (!stored) {
          await abortForgotten(inputIds, sessionId)
          return
        }
        if (typeof parsed.soulSignal === 'string' || typeof parsed.soulContent === 'string') {
          await soulChannel.handleSoulChannel({
            soulSignal: parsed.soulSignal,
            soulContent: parsed.soulContent,
            soulSummary: parsed.soulSummary,
          }, review, { id: first.workspaceId, label: first.workspaceLabel }, sessionId, batchKey, captureId)
        }
        visibleStats.lastExtract = { at: nowIso(), ok: true, reason: '', batchTurns: inputs.length, chars }
        await audit.write('capture-derived-only', `本批无纪要正文,保留派生信号 ${ruleHints.length > 0 ? `ruleHints×${ruleHints.length}` : ''}${typeof parsed.soulSignal === 'string' || typeof parsed.soulContent === 'string' ? ' SOUL' : ''}`.trim(), sessionId)
      } else {
        visibleStats.lastExtract = { at: nowIso(), ok: true, reason: '', batchTurns: inputs.length, chars }
        await audit.write('capture-empty', `本批 ${inputs.length} 回合没有值得保留的内容,不生成纪要`, sessionId)
      }
      await markInputsDone(inputs)
      if (outbox.pendingCount(sessionId) > 0) scheduler.scheduleNextRetry(sessionId)
    } catch (error) {
      if (isFenced()) {
        logger.info(`memory: 纪要采集代际已切换,放弃旧一代写入(${sessionId})`)
        return
      }
      const message = error?.message ?? String(error)
      if (error?.configError === true || isRouteConfigError(error?.code)) {
        await outbox.markDeferred(inputIds, error, { backoffMs: 60_000 })
        await audit.write('capture-deferred', `提炼模型不可用:${message};本批留待重试`, sessionId)
        logger.info(`memory: 纪要采集配置失败(${sessionId}): ${message}`)
      } else {
        await outbox.markFailure(inputIds, error)
        await audit.write('capture-failed', `纪要采集失败:${message}`, sessionId)
        visibleStats.lastExtract = { at: nowIso(), ok: false, reason: message, batchTurns: inputs.length, chars }
        logger.info(`memory: 纪要采集失败(${sessionId}): ${message}`)
      }
      if (outbox.pendingCount(sessionId) > 0) scheduler.scheduleNextRetry(sessionId)
    }
  }

  async function pruneBatchPayloads() {
    // 新流程没有独立批次答卷文件(纪要本身即证据),保留接口与调度器兼容。
  }

  return {
    notifyTurn: scheduler.notifyTurn,
    forceSession: scheduler.forceSession,
    flushAll: scheduler.flushAll,
    flushNow: scheduler.flushNow,
    pruneBatchPayloads,
    dispose: scheduler.dispose,
    stats,
  }
}
