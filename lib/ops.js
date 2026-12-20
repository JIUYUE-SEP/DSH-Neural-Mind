/**
 * 记忆写操作(§4.3,v1.26 R1a)。
 *
 * 为什么单独一层:控制台(`/neural-mind/api`)与记忆工具(`memory_forget` / `memory_recall`)
 * 必须共用同一套状态变更与级联口径——否则「彻底隐藏」在页面点一次、在对话里点一次,
 * 可能一边级联了 L0/终止了待提炼任务、另一边没有,用户看到的就是"同一件事两个结果"。
 *
 * 共用范围:
 *  - `archive` / `restore` / `setSensitive`:控制台按钮(工具侧不提供这三个);
 *  - `hardForget`:控制台「彻底隐藏」 = 工具 `memory_forget(hard=true)`;
 *  - `expandOriginal` / `hiddenInfoFor`:来源展开与会话回放的遮蔽口径,实现在 `lib/replay.js`,
 *    这里**只转发**——v1.27 结构重构,调用方(`lib/api/*`、`lib/tools.js`)零改动。
 *
 * 纪律:不升存储格式、不物理删除;所有变更都写操作记录;恢复/停用只改 `status`。
 * 恢复时清 `negativeSince`(§16 起没有 state TTL / 续期:那套语义随 `temporal` 删除,B4=b)。
 */
import { createReplay } from './replay.js'
import { withMemoryWrite } from './dedupe.js'
import { bestEffort, nowIso, truncateChars } from './util.js'

export function createMemoryOps({ ctx, cfg, rankCfg, store, search, hotbuffer, audit, turns, workspace, logger }) {
  // 会话回放/来源展开与控制台共用一份实现(§4.3);这里只作为对外入口转发。
  const replay = createReplay({ ctx, cfg, store, workspace, logger })

  // ── hard forget 的级联面(hard = 全域不可见;原文仍在会话日志,§9.9)────────────

  /** hard forget 后终止同源 outbox,并从 TurnTracker 丢掉对应回合缓存。 */
  async function skipOutboxFor({ sessionId, turn, startSeq, endSeq, content }) {
    let skipped = 0
    for (const [id, item] of store.outbox?.entries?.() ?? []) {
      if (item.sessionId !== sessionId || item.status === 'dead' || item.status === 'skipped') continue
      let match = false
      if (typeof turn === 'number' && item.turn === turn) match = true
      if (!match && Number.isFinite(startSeq) && Number.isFinite(endSeq)) {
        match = item.startSeq <= endSeq && item.endSeq >= startSeq
      }
      if (!match && typeof content === 'string' && content.trim() !== '') {
        const hot = hotbuffer.findByTurn(item.sessionId, item.turn)
        match = hot !== undefined && hot.entry.content.includes(content.trim())
      }
      if (!match) continue
      await bestEffort(store.outbox.update(id, (cur) => ({ ...cur, status: 'skipped' })))
      skipped += 1
    }
    if (skipped > 0) await audit.write('forget-hard-outbox-skipped', `终止 ${skipped} 条待提炼 outbox`, sessionId)
    if (typeof turn === 'number') turns?.dropTurn?.(sessionId, turn)
    if (Number.isFinite(startSeq) && Number.isFinite(endSeq)) turns?.dropTurns?.(sessionId, startSeq, endSeq)
    if (typeof content === 'string') turns?.dropTurnsByContent?.(sessionId, content)
  }

  /**
   * hard 屏蔽后,把审计里承载该记忆正文的记录打码。
   * 保留"何时、对哪条、做了什么"的操作记录(可翻案),只去掉正文摘要——
   * 否则 hidden 之后正文仍以摘要形式留在审计表里(审查 M5)。
   */
  async function redactAudit(memoryId, content, sessionId) {
    const needle = truncateChars(content, 120)
    let redacted = 0
    for (const [key, row] of [...store.audit.entries()]) {
      const carriesId = String(row.detail).includes(memoryId)
      const carriesText = needle !== '' && String(row.detail).includes(needle)
      if (!carriesId && !carriesText) continue
      await bestEffort(store.audit.update(key, (cur) => ({
        ...cur,
        detail: `(正文已按 hard 屏蔽打码)[${memoryId}] ${cur.kind}`,
      })))
      redacted += 1
    }
    if (redacted > 0) await audit.write('forget-hard-redacted', `${memoryId}: 打码 ${redacted} 条审计正文`, sessionId)
    return redacted
  }

  /**
   * 彻底隐藏(控制台「彻底隐藏」与工具 `memory_forget(hard=true)` 共用):
   *  - 长期记忆:archived + hidden,级联同源 L0 副本,终止同源待提炼任务,审计正文打码;
   *  - L0 条目:直接 hidden(没有 archived 态),移出检索,终止 outbox,审计打码。
   * @returns {{ok:boolean, record?:object, error?:string}}
   */
  function overlaps(aStart, aEnd, bStart, bEnd) {
    if (aStart === undefined || aEnd === undefined || bStart === undefined || bEnd === undefined) return false
    return aStart <= bEnd && bStart <= aEnd
  }

  /** 新域遗忘级联:隐藏纪要(清正文/附字段) → 引用它的主题笔记立即下架。返回受影响 id。 */
  async function cascadeNotesFor({ sessionId = '', startSeq, endSeq, noteId = '', captureIds = [] }) {
    if (store.captures === undefined || store.notes === undefined) return []
    const hideCaps = new Set(captureIds)
    if (noteId === '' && sessionId !== '' && (startSeq !== undefined || endSeq !== undefined)) {
      for (const [id, cap] of [...store.captures.entries()]) {
        if (cap.hidden === true || cap.status === 'hidden') continue
        if (cap.sessionId !== sessionId) continue
        if (!overlaps(cap.startSeq, cap.endSeq, startSeq, endSeq)) continue
        hideCaps.add(id)
      }
    }
    // 若按 noteId 级联:把该笔记的全部来源纪要也拉进来
    if (noteId !== '') {
      const target = store.notes.get(noteId)
      for (const id of target?.sourceCaptureIds ?? []) hideCaps.add(id)
    }
    const hiddenCaps = []
    for (const id of hideCaps) {
      const cap = store.captures.get(id)
      if (cap === undefined) continue
      hiddenCaps.push(id)
      if (cap.hidden === true && cap.content === '') continue
      const next = {
        ...cap,
        status: 'hidden',
        hidden: true,
        content: '',
        updatedAt: nowIso(),
      }
      delete next.soulSignal
      delete next.ruleHints
      // 级联隐藏是隐私承诺的硬操作:写失败必须抛出,不能吞错后返回 ok:true 让用户以为已忘掉。
      await store.captures.update(id, () => next)
      if (typeof cap.content === 'string' && cap.content !== '') await redactAudit(id, cap.content, cap.sessionId)
    }
    // 由这些纪要派生的未采纳律法候选 / SOUL 信号与提议同样下架:不能只清 capture 而让候选正文继续可展示、可采纳。
    const sourcedByHidden = (record) => Array.isArray(record?.sourceCaptureIds)
      && record.sourceCaptureIds.some((cid) => hideCaps.has(cid))
    for (const [id, record] of [...(store.memories?.entries?.() ?? [])]) {
      if (record?.hidden === true) continue
      const isDerived = (record?.kind === 'rule' || record?.entity === 'soul') && sourcedByHidden(record)
      if (!isDerived) continue
      const next = {
        ...record,
        status: 'archived',
        hidden: true,
        updatedAt: nowIso(),
        ...(record.entity === 'soul' ? { soulDecision: 'ignored' } : {}),
      }
      await store.memories.update(id, () => next)
      search.upsertMemory(next)
      await redactAudit(id, record.content, record.sessionId ?? '')
      await audit.write('forget-cascade-derived', `${record.kind === 'rule' ? '律法候选' : 'SOUL 提议'} ${id} 随来源纪要一并隐藏`, record.sessionId ?? '')
    }
    let removedSignals = 0
    for (const [id, row] of [...(store.soulSignals?.entries?.() ?? [])]) {
      if (typeof row?.sourceCaptureId === 'string' && hideCaps.has(row.sourceCaptureId)) {
        await store.soulSignals.delete(id)
        await redactAudit(id, row.quote ?? '', row.sessionId ?? sessionId)
        removedSignals += 1
      }
    }
    if (removedSignals > 0) {
        await audit.write('forget-cascade-soul-signals', `撤销 ${removedSignals} 条来自被遗忘纪要的未消费 SOUL 信号`, sessionId)
    }
    const affected = []
    for (const [id, note] of [...store.notes.entries()]) {
      if (note.hidden === true) continue
      const references = (note.sourceCaptureIds ?? []).some((cid) => hideCaps.has(cid))
      if (!references && id !== noteId) continue
      affected.push(id)
      const next = {
        ...note,
        status: 'archived',
        hidden: true,
        archiveReason: 'forget-cascade',
        updatedAt: nowIso(),
      }
      delete next.vectors
      delete next.vectorsRevision
      await store.notes.update(id, () => next)
      search.removeMemory(id)
      await redactAudit(id, note.content, note.sessionId ?? '')
    }
    return affected
  }

  async function hardForget(id) {
    // 新版主题笔记 / 纪要的直接硬遗忘入口:先隐藏并下架,再级联所有引用同一来源的笔记。
    if (store.notes?.get(id) !== undefined) {
      const note = store.notes.get(id)
      if (note.hidden === true) return { ok: false, error: '这篇笔记已经彻底隐藏了' }
      const myNoteId = id
      // cascadeNotesFor 的 noteId 分支按 id 找 note,同时会自动拉全其来源纪要
      const affected = await withMemoryWrite(() => cascadeNotesFor({ noteId: myNoteId, sessionId: note.sessionId }))
      await audit.write('forget-hard-note', `主题笔记 ${id} 已彻底隐藏并下架;同源受影响笔记 ${affected.length} 篇`, note.sessionId)
      return { ok: true, record: store.notes.get(id), notesAffected: affected }
    }
    if (store.captures?.get(id) !== undefined) {
      const cap = store.captures.get(id)
      if (cap.hidden === true) return { ok: false, error: '这条会话纪要已经彻底隐藏了' }
      const affected = await withMemoryWrite(() => cascadeNotesFor({ captureIds: [id], sessionId: cap.sessionId }))
      await audit.write('forget-hard-capture', `会话纪要 ${id} 已彻底隐藏;受影响主题笔记 ${affected.length} 篇`, cap.sessionId)
      return { ok: true, record: store.captures.get(id), notesAffected: affected }
    }
    const memory = store.memories.get(id)
    if (memory !== undefined) {
      if (memory.hidden === true) return { ok: false, error: '这条记忆已经彻底隐藏了' }
      // A9 落盘竞态:记忆隐藏、级联隐藏同源 L0、终止同源 outbox 三步放进同一个
      // `withMemoryWrite` 串行闸。提炼的 persistRound 临界区走同一条队列并在闸内复查
      // 本批输入是否已被 hard forget——否则"记忆已 hidden、L0 还没 hidden"的级联 await
      // 窗口里,在飞的提炼会把刚忘掉的内容重新写成 active。
      let cascaded = 0
      const updated = await withMemoryWrite(async () => {
        const next = await bestEffort(store.memories.update(id, (cur) => ({
          ...cur,
          status: 'archived',
          hidden: true,
          // 缺陷 B(v1.27):归档 SOUL 提议 = 用户拒绝这条提议。必须同时写 `soulDecision`,
          // 否则记录停在"既非采纳也非忽略"的状态洞——`ignoredHistory` 看不见它,回执机制失效
          // (与 SOUL 卡「忽略」同一语义,只是入口不同)。
          ...(cur.entity === 'soul' ? { soulDecision: 'ignored' } : {}),
        })))
        if (next === undefined) return undefined
        // hard 屏蔽级联对应 L0 热缓冲副本(§4.3);原文仍在 DSH 会话日志(§9.9 坦白)
        cascaded = await hotbuffer.cascadeHidden(memory.sessionId, memory.sourceRange, memory.content)
        await skipOutboxFor({
          sessionId: memory.sessionId,
          startSeq: memory.sourceRange?.startSeq,
          endSeq: memory.sourceRange?.endSeq,
          content: memory.content,
        })
        await cascadeNotesFor({
          sessionId: memory.sessionId,
          startSeq: memory.sourceRange?.startSeq,
          endSeq: memory.sourceRange?.endSeq,
        })
        return next
      })
      if (updated === undefined) return { ok: false, error: `记忆 ${id} 更新失败` }
      if (memory.sourceRange === undefined && (cascaded ?? 0) === 0) {
        await audit.write('forget-hard-no-cascade', `${id}: 无 sourceRange 且未匹配到 L0,未扩大隐藏面`, memory.sessionId)
      }
      // 审计里那条正文摘要也要打码:否则"抹掉"之后它还以摘要形式留在审计表里
      await redactAudit(id, memory.content, memory.sessionId)
      search.upsertMemory(updated)
      await audit.write('forget-hard', `${id}(正文不打码进审计,共 ${memory.content.length} 字符)`, memory.sessionId)
      return { ok: true, record: updated }
    }
    const hot = store.hotbuffer.get(id)
    if (hot !== undefined) {
      if (hot.hidden === true) return { ok: false, error: '这条热缓冲记录已经彻底隐藏了' }
      // 同 A9:隐藏 L0 与终止同源 outbox 放进同一个写入闸,在飞提炼的闸内复查才能看到。
      const updated = await withMemoryWrite(async () => {
        const next = await bestEffort(store.hotbuffer.update(id, (cur) => ({ ...cur, hidden: true })))
        if (next === undefined) return undefined
        search.removeHot(id)
        await skipOutboxFor({
          sessionId: hot.sessionId,
          turn: hot.turn,
          startSeq: hot.startSeq,
          endSeq: hot.endSeq,
          content: hot.content,
        })
        await cascadeNotesFor({
          sessionId: hot.sessionId,
          startSeq: hot.startSeq,
          endSeq: hot.endSeq,
        })
        return next
      })
      if (updated === undefined) return { ok: false, error: `热缓冲 ${id} 更新失败` }
      await redactAudit(id, hot.content, hot.sessionId)
      await audit.write('forget-hard', `热缓冲 ${id}(直接 hidden,正文不打码进审计,共 ${hot.content.length} 字符)`, hot.sessionId)
      return { ok: true, record: updated, hot: true }
    }
    return { ok: false, error: `没有找到 id 为 ${id} 的记忆` }
  }

  // ── 状态与标记(控制台)──────────────────────────────────────────────────────

  /** 停用(archived):立即退出注入与自动召回,可再恢复;不物理删除。 */
  async function archive(id) {
    const note = store.notes?.get(id)
    if (note !== undefined) {
      if (note.hidden === true) return { ok: false, error: '这篇笔记已彻底隐藏,不能再停用/恢复' }
      if (note.status === 'archived') return { ok: true, record: note, unchanged: true }
      const updated = await withMemoryWrite(() => store.notes.update(id, (cur) => {
        if (cur.hidden === true || cur.status === 'archived') return cur
        // updatedAt 只表示正文/revision 的更新时间;归档/恢复只变状态,不能把旧内容伪装成刚更新。
        return { ...cur, status: 'archived', archiveReason: 'user-archived' }
      }))
      search.upsertMemory(updated)
      await audit.write('memory-archived', `主题笔记 ${id} 已归档`, '')
      return { ok: true, record: updated }
    }
    const memory = store.memories.get(id)
    if (memory === undefined) return { ok: false, error: '记忆不存在' }
    if (memory.hidden === true) return { ok: false, error: '这条记忆已彻底隐藏,不能再停用/恢复' }
    if (memory.status === 'archived') return { ok: true, record: memory, unchanged: true }
    const updated = await bestEffort(store.memories.update(id, (cur) => ({
      ...cur,
      status: 'archived',
      // 缺陷 B(v1.27):归档 SOUL 提议 = 用户忽略,写 `soulDecision:'ignored'`(回执机制依赖它)。
      ...(cur.entity === 'soul' ? { soulDecision: 'ignored' } : {}),
    })))
    if (updated === undefined) return { ok: false, error: '更新失败' }
    search.upsertMemory(updated)
    await audit.write('memory-archived', `${id}: ${truncateChars(memory.content, 120)}`, memory.sessionId)
    return { ok: true, record: updated }
  }

  /**
   * 恢复(archived → active)。用户显式恢复 = 不再按旧的质疑计时自动归档,所以清 `negativeSince`。
   * §16 起没有 state TTL(随 `temporal` 删除),恢复不再需要续期。
   */
  async function restore(id) {
    const note = store.notes?.get(id)
    if (note !== undefined) {
      if (note.hidden === true) return { ok: false, error: '这篇笔记已彻底隐藏,不能恢复' }
      if (note.status !== 'archived') return { ok: true, record: note, unchanged: true }
      const updated = await withMemoryWrite(() => store.notes.update(id, (cur) => {
        if (cur.hidden === true || cur.status !== 'archived') return cur
        const next = { ...cur, status: 'active' }
        delete next.archiveReason
        return next
      }))
      search.upsertMemory(updated)
      await audit.write('memory-restored', `主题笔记 ${id} 已恢复`, '')
      return { ok: true, record: updated }
    }
    const memory = store.memories.get(id)
    if (memory === undefined) return { ok: false, error: '记忆不存在' }
    if (memory.hidden === true) return { ok: false, error: '这条记忆已彻底隐藏,不能恢复' }
    if (memory.status !== 'archived') return { ok: true, record: memory, unchanged: true }
    // SOUL 提议(entity='soul')的归宿是"待采纳":被忽略后从记忆页恢复时回到 staged,
    // 否则会停在 active —— 既不在 SOUL 提议列表(要求 staged),也不能按普通记忆确认。
    const isSoulProposal = memory.entity === 'soul'
    const updated = await bestEffort(store.memories.update(id, (cur) => {
      const next = { ...cur, status: isSoulProposal ? 'staged' : 'active' }
      if (!isSoulProposal) delete next.negativeSince
      return next
    }))
    if (updated === undefined) return { ok: false, error: '更新失败' }
    search.upsertMemory(updated)
    await audit.write(
      'memory-restored',
      isSoulProposal ? `${id}: 用户恢复为 SOUL 提议(待采纳)` : `${id}: 用户恢复(清旧质疑计时)`,
      memory.sessionId,
    )
    return { ok: true, record: updated }
  }

  /** 手动改敏感标记(R4 之后纯手动):为 true 打标,sensitiveNoCross 打开时参与跨工作区拦截。 */
  async function setSensitive(id, sensitive) {
    if (typeof sensitive !== 'boolean') return { ok: false, error: 'sensitive 参数必须是布尔值' }
    const memory = store.memories.get(id)
    if (memory === undefined) return { ok: false, error: '记忆不存在' }
    if (memory.hidden === true) return { ok: false, error: '这条记忆已彻底隐藏,不能再改标记' }
    const updated = await bestEffort(store.memories.update(id, (cur) => {
      const next = { ...cur }
      if (sensitive) next.sensitive = true
      else delete next.sensitive
      return next
    }))
    if (updated === undefined) return { ok: false, error: '更新失败' }
    search.upsertMemory(updated)
    await audit.write('memory-sensitive-set', `${id}: sensitive=${sensitive}`, memory.sessionId)
    return { ok: true, record: updated }
  }

  return {
    archive,
    restore,
    setSensitive,
    hardForget,
    // §4.3 来源展开(控制台「展开来源轮次」/ 工具 memory_recall 按 id):内部转发到 lib/replay.js
    expandOriginal: replay.expandOriginal,
    hiddenInfoFor: replay.hiddenInfoFor,
  }
}
