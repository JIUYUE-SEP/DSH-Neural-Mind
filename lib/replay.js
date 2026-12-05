/**
 * 会话回放与来源展开(§4.3,v1.27 结构重构)。
 *
 * 为什么单独一层:两处「按会话日志读原文」共用同一套 hard-forget 遮蔽口径——
 *  - `expandOriginal`:控制台「展开来源轮次」与工具 `memory_recall(id)`/命中片段展开;
 *  - `trajectoryExecute`:工具 `memory_recall({ mode: 'trajectory' })` 的行动链回放。
 * 遮蔽谓词(区间 / 正文)只有这一份实现:`lib/ops.js` 只留状态变更与级联,
 * `lib/tools.js` 不再复制第二份。
 *
 * 纪律:只读会话管道,不写记忆、不改状态;会话已删/读盘失败如实降级(undefined 或
 * 可读文案),不伪装成空会话。
 */
import { makeExcerpt } from './text.js'
import { eventsToTurnParts, mergeToolCalls } from './turns.js'
import { truncateChars } from './util.js'
import { renderOriginal } from './hotbuffer.js'

/** hard-forget 的隐藏区间命中(闭区间)。 */
const seqHidden = (seq, ranges) => ranges.some(([from, to]) => seq >= from && seq <= to)

/** hard-forget 的隐藏正文命中(逐字子串)。 */
const textHidden = (text, needles) => needles.some((needle) => text.includes(needle))

/**
 * 收集某会话的 hard-forget 隐藏区间/内容,供 trajectory / expandOriginal 过滤。
 * hard = 全域不可见(原文仍在会话日志,§9.9):隐藏标记同时存在于 L0 行与 L2 记录上。
 */
export function hiddenInfoFor(store, sessionId) {
  const ranges = []
  const needles = []
  for (const [, entry] of store.hotbuffer?.entries?.() ?? []) {
    if (entry.sessionId !== sessionId || entry.hidden !== true) continue
    if (Number.isFinite(entry.startSeq) && Number.isFinite(entry.endSeq)) ranges.push([entry.startSeq, entry.endSeq])
    if (typeof entry.content === 'string' && entry.content !== '') needles.push(entry.content)
  }
  for (const [, record] of store.memories?.entries?.() ?? []) {
    if (record.sessionId !== sessionId || record.hidden !== true) continue
    if (record.sourceRange !== undefined) ranges.push([record.sourceRange.startSeq, record.sourceRange.endSeq])
    if (typeof record.content === 'string' && record.content !== '') needles.push(record.content)
  }
  return { ranges, needles }
}

/**
 * 会话回放/原文展开的装配口:依赖创建时注入(与控制台、工具共用同一实现)。
 * @returns {{ expandOriginal: Function, hiddenInfoFor: (sessionId: string) => {ranges:number[][], needles:string[]} }}
 */
export function createReplay({ ctx, cfg, store, workspace, logger }) {
  /**
   * 按 `sourceRange` 读回会话原文并渲染(旧内容,以当前为准)。
   * @param options.queryTokens 超长时按 token 取摘录;
   * @param options.current 工具侧传入时启用"同工作区才展开"的跨域闸门;控制台(owner 页面)不传。
   * @returns 原文文本 | undefined(管道缺席/读不回/区间为空/全部被 hard forget)
   */
  async function expandOriginal(sessionId, sourceRange, { queryTokens, current } = {}) {
    const sessionQuery = ctx.get('sessionQuery')
    if (sessionQuery === undefined || sourceRange === undefined) return undefined
    try {
      const snapshot = await sessionQuery.readSession(sessionId)
      if (current !== undefined) {
        const targetCwd = snapshot?.session?.cwd ?? snapshot?.header?.cwd
        if (typeof targetCwd !== 'string'
          || current.workspaceId === '' || current.workspaceId === '(unknown)') return undefined
        const targetWs = await workspace.resolve(targetCwd)
        if (targetWs.id !== current.workspaceId) return undefined
      }
      const hidden = hiddenInfoFor(store, sessionId)
      const events = (snapshot.events ?? []).filter(
        (e) => e.seq >= sourceRange.startSeq && e.seq <= sourceRange.endSeq && !seqHidden(e.seq, hidden.ranges),
      )
      if (events.length === 0) return undefined
      const original = renderOriginal(eventsToTurnParts(events), { ...cfg, extractIncludeThinking: true })
      if (textHidden(original, hidden.needles)) return undefined
      if (original.trim() === '') return undefined
      return original.length <= cfg.recallFullMaxChars
        ? original
        : makeExcerpt(original, queryTokens ?? [], cfg.recallFullMaxChars)
    } catch (error) {
      // 会话管道缺席 / 读盘失败:返回 undefined,由调用方渲染"(原文已不可考)"并记审计
      logger?.info?.(`memory: 来源展开失败(已降级): ${error?.message ?? error}`)
      return undefined
    }
  }

  return { expandOriginal, hiddenInfoFor: (sessionId) => hiddenInfoFor(store, sessionId) }
}

/**
 * trajectory 回放(§4.3):按会话日志行动链复盘(turn 边界 × 工具调用);回放日志不计条目召回续期。
 * 跨域纪律(2026-09-19 用户裁决):只回放当前会话或同 workspace 的会话——回放原文不走
 * `eligible` 过滤,这是唯一不把会话内容跨域搬运的闸门。
 */
export async function trajectoryExecute({ ctx, cfg, store, workspace }, args, exec) {
  const sessionQuery = ctx.get('sessionQuery')
  if (sessionQuery === undefined) return { text: '会话日志管道缺席(sessionQuery 不可用),无法回放。' }
  const sessionId = typeof args?.session === 'string' && args.session.trim() !== ''
    ? args.session.trim()
    : String(exec?.agent?.session?.id ?? '')
  if (sessionId === '') return { text: '请用 session 参数指定要回放的会话。' }
  let snapshot
  try {
    snapshot = await sessionQuery.readSession(sessionId)
  } catch {
    // 会话已删/读盘失败:如实告知"不可考",不伪装成空会话(与 §4.3 展开失败的降级同款)
    return { text: `会话 ${sessionId} 的日志已不可考。` }
  }
  const currentSid = String(exec?.agent?.session?.id ?? '')
  if (sessionId !== currentSid) {
    // §8 v2.0 接缝:0.1.6 的 readSession 返回 `{ header, events }`,0.2.0 返回
    // `{ session, inheritedEventCount, events }`(header 改挂在 `session` 下)。两个键都认。
    const targetCwd = snapshot?.session?.cwd ?? snapshot?.header?.cwd
    const currentCwd = exec?.agent?.session?.header?.cwd
    if (typeof targetCwd !== 'string' || typeof currentCwd !== 'string') {
      return { text: `无法确认会话 ${sessionId} 与当前会话同工作区,trajectory 不回放它。可回到该会话里再回放。` }
    }
    const [wsT, wsC] = await Promise.all([workspace.resolve(targetCwd), workspace.resolve(currentCwd)])
    if (wsT.id !== wsC.id) {
      return { text: `会话 ${sessionId} 不在当前工作区,trajectory 只回放当前或同工作区的会话。` }
    }
  }
  const hidden = hiddenInfoFor(store, sessionId)
  const turns = []
  let current = null
  for (const event of snapshot.events ?? []) {
    if (seqHidden(event.seq, hidden.ranges)) continue
    if (event.type === 'turn/start') {
      current = { turn: event.data?.turn ?? turns.length + 1, user: [], assistant: [], toolCalls: new Map() }
      turns.push(current)
      continue
    }
    if (current === null) continue
    const parts = eventsToTurnParts([event])
    current.user.push(...parts.userTexts)
    current.assistant.push(...parts.assistantTexts)
    mergeToolCalls(current.toolCalls, parts.toolCalls)
  }
  const visibleTurns = turns.filter((t) => {
    const text = [...t.user, ...t.assistant, ...[...t.toolCalls.values()].map((c) => c.output ?? '')].join('\n')
    if (textHidden(text, hidden.needles)) return false
    return t.user.length > 0 || t.assistant.length > 0 || t.toolCalls.size > 0
  })
  if (visibleTurns.length === 0) return { text: `会话 ${sessionId} 没有可回放的回合(可能已 hard forget)。` }
  const lines = [`会话行动链(共 ${visibleTurns.length} 轮;旧内容,以当前为准):`]
  for (const t of visibleTurns) {
    const q = truncateChars(t.user.join(' '), 80)
    const calls = [...t.toolCalls.values()]
    const names = [...new Set(calls.map((c) => c.name))].join(' / ')
    const failed = calls.filter((c) => c.isError === true).length
    const a = truncateChars(t.assistant.join(' '), 120)
    lines.push(`第 ${t.turn} 轮:${q === '' ? '(无用户文本)' : ` ${q}`}`)
    if (names !== '') lines.push(`  调用: ${names}${failed > 0 ? `(${failed} 个失败)` : ''}`)
    if (a !== '') lines.push(`  回复: ${a}`)
  }
  return { text: truncateChars(lines.join('\n'), cfg.recallFullMaxChars) }
}
