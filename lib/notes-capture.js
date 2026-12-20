/**
 * 提炼层 v2:把待处理回合按预算切段,交给模型写成保真的“会话纪要”(capture)。
 * 纪要是证据,不嵌入、不注入、不产生旧 event/pending/rule 记录。
 */
import { createExtractionScheduler } from './extract-schedule.js'
import { createSoulChannel } from './extract-soul.js'
import { TURN_TRUNCATION_MARKER } from './extract-prompt.js'
import { eventsToTurnParts, toolCallsOf } from './turns.js'
import { renderOriginal } from './hotbuffer.js'
import { makeExcerpt, detectInjection, detectSecret } from './text.js'
import { isWorkspaceDisabled } from './workspace.js'
import { isRouteConfigError } from './llmroute.js'
import { bestEffort, nowIso, safeJsonExtract, sha1, truncateChars } from './util.js'
import { withMemoryWrite } from './dedupe.js'
import {
  CAPTURE_SYSTEM, buildCapturePrompt,
} from './notes-prompt.js'
import {
  NotesModelError, callNotesModel, normalizeBlocks, parseJsonObject, resolveNotesRoute,
} from './notes-common.js'

export function createNoteCapture({
  ctx, store, cfg, hotbuffer, outbox, turns, audit, logger, usage, soul, hiddenRanges, onCaptured,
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
    for (const { item } of inputs) {
      for (const copy of copiesOfTurn(item.sessionId, item.turn)) {
        if (copy.entry.digested !== true) await bestEffort(hotbuffer.markDigested([copy.id]))
      }
    }
    await outbox.markDone(inputs.map(({ id }) => id))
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
    const allPending = outbox.pendingFor(sessionId)
    if (allPending.length === 0) return
    const route = resolveNotesRoute({ ctx, cfg, kind: 'capture', sessionId, turns })
    if (route?.route === undefined) {
      await outbox.markDeferred(allPending.map(({ id }) => id), new NotesModelError(route?.error ?? 'model-route-unavailable', { config: true }))
      await audit.write('capture-deferred', `提炼模型不可用:${route?.error ?? '未配置或无可选会话模型'};回合留待重试`, sessionId)
      return
    }
    const usable = []
    for (const { id, item } of allPending) {
      if (isWorkspaceDisabled(item.workspaceId, cfg.disabledWorkspaces)) {
        await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'skipped' })))
        continue
      }
      if (hiddenRanges?.intersects?.(item.sessionId, item.startSeq, item.endSeq) === true) {
        await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'skipped' })))
        visibleStats.hiddenRangeSuppressed += 1
        continue
      }
      usable.push({ id, item })
    }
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
      if (content !== '') {
        const now = nowIso()
        const priorCount = [...(store.captures?.entries?.() ?? [])].filter(([, c]) => c.sessionId === sessionId).length
        const capture = {
          id: captureId,
          workspaceId: first.workspaceId,
          ...(first.workspaceLabel !== undefined ? { workspaceLabel: first.workspaceLabel } : {}),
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
