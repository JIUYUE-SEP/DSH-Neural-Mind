/**
 * 整理层 v2:把未整理的会话纪要并入/新建主题笔记。
 * 单进程单 worker;模型输出先整批校验再落 prepared 批次,按单篇原子更新幂等应用;
 * 无待整理纪要时不调用模型、不写笔记。
 */
import { detectInjection, detectSecret } from './text.js'
import { isPrivateWorkspace, isWorkspaceDisabled } from './workspace.js'
import { bestEffort, nowIso, sha1, truncateChars } from './util.js'
import { NotesModelError, callNotesModel, chunkGroupCovers, composeNoteContent, embedNoteChunks, normalizeBlocks, parseJsonObject, resolveNotesRoute, GLOBAL_SCOPE_ID } from './notes-common.js'
import { CURATION_SYSTEM, buildCurationPrompt } from './notes-prompt.js'
import { stageRuleCandidates } from './curate-rule.js'
import { withMemoryWrite } from './dedupe.js'

const MAX_CAPTURES_PER_BATCH = 24
const MAX_CAPTURE_ATTEMPTS = 3

export function createNoteCurator({ ctx, store, cfg, embedder, search, audit, logger, usage, turns, hiddenRanges }) {
  let running = null
  let debounceTimer = null
  let intervalTimer = null
  let wakeTimer = null
  let rerunRequested = false
  let disposed = false
  let epoch = 0
  let activeAbort = null
  const stats = { lastRun: null }

  function request(delayMs = 800) {
    if (disposed || cfg.curation?.enabled === false) return
    if (running !== null) {
      rerunRequested = true
      return
    }
    if (debounceTimer !== null) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      if (running !== null) {
        rerunRequested = true
        return
      }
      void runNow().catch((error) => logger?.info?.(`memory: 整理触发失败: ${error?.message ?? error}`))
    }, Math.max(0, delayMs))
    debounceTimer.unref?.()
  }

  function start() {
    if (intervalTimer !== null || disposed || cfg.curation?.enabled === false) return
    // 上次写入时向量后端缺席/失败留下的缺向量笔记:启动后补一次(不阻塞 boot)。
    queueMicrotask(() => {
      void reembedMissing().catch((error) => logger?.info?.(`memory: 笔记补向量失败(将等下一轮): ${error?.message ?? error}`))
    })
    // 重启/重新启用后续跑:上次进程留下的 pending 纪要(含未到退避点的)不能等用户再发一轮才处理。
    request(0)
    const hours = Math.max(1 / 60, Number(cfg.curation?.intervalHours) || 24)
    intervalTimer = setInterval(() => {
      void runNow()
        .then(() => reembedMissing())
        .catch((error) => logger?.info?.(`memory: 周期整理失败: ${error?.message ?? error}`))
    }, Math.max(1000, hours * 3600_000))
    intervalTimer.unref?.()
  }

  /**
   * 补嵌缺失/过期的主题笔记向量:只处理 active、未隐藏且 vectorsRevision 不等于当前 revision 的笔记。
   * 写入时复查 revision/隐藏状态,旧一代或旧正文的迟到向量不得回写。
   */
  async function reembedMissing() {
    if (disposed) return 0
    let updatedCount = 0
    for (const [, note] of [...(store.notes?.entries?.() ?? [])]) {
      if (disposed) break
      if (note.hidden === true || note.status !== 'active' || note.kind !== 'note') continue
      let expectedModels = null
      if (typeof embedder?.targets === 'function') {
        try {
          const lanes = await embedder.targets(note.scope === 'global' ? GLOBAL_SCOPE_ID : note.scopeId)
          expectedModels = [...new Set((Array.isArray(lanes) ? lanes : []).map((lane) => lane?.model).filter((m) => typeof m === 'string' && m !== ''))]
        } catch {
          // 取不到当前应具备的向量路时退回旧口径:至少按 revision 判断,不阻断已有补嵌
          expectedModels = null
        }
      }
      const haveModels = new Set(Object.entries(note.vectors ?? {})
        .filter(([, group]) => chunkGroupCovers(group, note))
        .map(([model]) => model))
      const lanesComplete = expectedModels === null || expectedModels.every((model) => haveModels.has(model))
      if (note.vectorsRevision === note.revision && note.vectors !== undefined && lanesComplete) continue
      if (expectedModels !== null && expectedModels.length === 0) continue
      const myEpoch = epoch
      const myRevision = note.revision
      // 调用嵌入前重读:快照之后被硬遗忘/归档/代际切换的笔记绝不把正文送出去。
      const before = store.notes.get(note.id)
      if (disposed || myEpoch !== epoch) return updatedCount
      if (before === undefined || before.hidden === true || before.status !== 'active' || before.revision !== myRevision) continue
      const vectors = await embedNoteChunks(embedder, before)
      if (Object.keys(vectors).length === 0) continue
      if (disposed || myEpoch !== epoch) return updatedCount
      let wrote = false
      await withMemoryWrite(async () => {
        if (disposed || myEpoch !== epoch) return
        const current = store.notes.get(note.id)
        if (current === undefined || current.hidden === true || current.status !== 'active' || current.revision !== myRevision) return
        const next = { ...current, vectors, vectorsRevision: myRevision }
        await store.notes.put(note.id, next)
        search?.upsertMemory(next)
        wrote = true
      })
      if (wrote) updatedCount += 1
    }
    return updatedCount
  }

  async function dispose() {
    disposed = true
    epoch += 1
    if (debounceTimer !== null) clearTimeout(debounceTimer)
    if (intervalTimer !== null) clearInterval(intervalTimer)
    if (wakeTimer !== null) clearTimeout(wakeTimer)
    debounceTimer = null
    intervalTimer = null
    wakeTimer = null
    rerunRequested = false
    try {
      activeAbort?.abort()
    } catch {
      // abort 监听器异常不影响卸载
    }
    // 有界等待在飞整理真正收尾(模型调用被 abort、写入前 epoch 复查失败);超时后旧代也已失去提交权。
    const current = running
    if (current === null || current === undefined) return
    await Promise.race([
      Promise.resolve(current).catch((error) => {
        logger?.info?.(`memory: 整理在飞任务收尾失败(已忽略): ${error?.message ?? error}`)
      }),
      new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500)
        timer.unref?.()
      }),
    ])
  }

  function capturesOfStatus(status) {
    const out = []
    for (const [, c] of (store.captures?.entries?.() ?? [])) {
      if (c.status === status) out.push(c)
    }
    out.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id))
    return out
  }

  function notesOfWorkspace(workspaceId, canWriteGlobal) {
    const out = []
    for (const [, n] of (store.notes?.entries?.() ?? [])) {
      if (n.hidden === true || n.status !== 'active') continue
      if (n.scope === 'workspace' && n.scopeId === workspaceId) out.push(n)
      else if (n.scope === 'global' && canWriteGlobal) out.push(n)
    }
    out.sort((a, b) => a.id.localeCompare(b.id))
    return out
  }

  /** 整理提示词里的已有笔记预算:按最近更新优先装入,至少保留一篇;超出预算的旧笔记留待后续相关批次。 */
  function boundNotesForPrompt(notes, budget) {
    const sorted = [...notes].sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')) || a.id.localeCompare(b.id))
    const out = []
    let used = 0
    for (const note of sorted) {
      const cost = String(note.content ?? '').length + String(note.title ?? '').length + String(note.scopeNote ?? '').length + 120
      if (out.length > 0 && used + cost > budget) continue
      out.push(note)
      used += cost
    }
    return out.sort((a, b) => a.id.localeCompare(b.id))
  }

  function captureDue(capture, now = Date.now()) {
    if (typeof capture?.nextRetryAt !== 'string' || capture.nextRetryAt === '') return true
    const at = Date.parse(capture.nextRetryAt)
    return Number.isNaN(at) || at <= now
  }

  function pickPendingWorkspace() {
    const now = Date.now()
    const pending = capturesOfStatus('pending').filter((c) => captureDue(c, now))
    for (const capture of pending) {
      if (isWorkspaceDisabled(capture.workspaceId, cfg.disabledWorkspaces)) continue
      const group = [capture]
      let chars = capture.content.length
      const max = Math.max(512, Number(cfg.extractMaxInputChars) || 65536)
      for (const next of pending) {
        if (next.id === capture.id || next.workspaceId !== capture.workspaceId) continue
        if (String(next.createdAt) < String(capture.createdAt)) continue
        if (group.length >= MAX_CAPTURES_PER_BATCH) break
        if (chars + next.content.length > max) break
        group.push(next)
        chars += next.content.length
      }
      return { workspaceId: capture.workspaceId, workspaceLabel: capture.workspaceLabel ?? capture.workspaceId, captures: group }
    }
    return null
  }

  function validationError(message) {
    const error = new NotesModelError(message)
    error.code = 'PLAN_INVALID'
    return error
  }

  function conflictError(message) {
    const error = new NotesModelError(message)
    error.code = 'PLAN_CONFLICT'
    return error
  }
  function pausedError(message) {
    const error = new NotesModelError(message)
    error.code = 'CURATION_PAUSED'
    return error
  }

  function cleanText(text, max = 20_000) {
    const s = typeof text === 'string' ? text.trim() : ''
    return s.length > max ? s.slice(0, max) : s
  }

  function textBlocked(text) {
    if (cfg.injectionGuard?.enabled !== false && detectInjection(text, cfg.injectionGuard?.extraPatterns) !== null) return true
    return detectSecret(text) !== null
  }

  function buildPlan({ workspaceId, workspaceLabel, captures, existingNotes, raw }) {
    const parsed = parseJsonObject(raw)
    if (parsed === null) throw validationError('整理模型输出不是合法 JSON 对象')
    const canWriteGlobal = !isPrivateWorkspace(workspaceId, cfg.privateWorkspaces)
    const captureIds = captures.map((c) => c.id)
    const captureSet = new Set(captureIds)
    const existingById = new Map(existingNotes.map((n) => [n.id, n]))
    if (!Array.isArray(parsed.notes ?? [])) throw validationError('notes 必须是数组')
    if (!Array.isArray(parsed.archiveNoteIds ?? [])) throw validationError('archiveNoteIds 必须是数组')
    const now = nowIso()
    const usedIds = new Set()
    const notes = []
    const batchKey = sha1(`${workspaceId}:${captureIds.slice().sort().join(',')}`)
    const createdAt = now
    const sourceOp = { workspaceId, captureIds: [...captureIds] }
    for (const [index, rawOp] of (parsed.notes ?? []).entries()) {
      if (rawOp === null || typeof rawOp !== 'object' || Array.isArray(rawOp)) throw validationError('notes 项必须是对象')
      const scope = rawOp.scope
      if (scope !== 'workspace' && scope !== 'global') throw validationError('笔记 scope 非法')
      if (scope === 'global' && !canWriteGlobal) throw validationError('隐私工作区的整理结果不得包含全局笔记')
      const cited = [...new Set(Array.isArray(rawOp.sourceCaptureIds) ? rawOp.sourceCaptureIds.filter((s) => typeof s === 'string') : [])]
      if (cited.length === 0) throw validationError('每篇笔记必须引用至少一条本次来源纪要')
      if (cited.some((id) => !captureSet.has(id))) throw validationError('笔记引用了未提供给本次整理的纪要')
      const title = cleanText(rawOp.title, 120)
      const scopeNote = cleanText(rawOp.scopeNote, 400)
      if (title === '' || scopeNote === '') throw validationError('笔记必须有标题和范围说明')
      const blocks = normalizeBlocks(rawOp.blocks)
      if (blocks.length === 0 || !blocks.some((b) => b.role === 'summary')) throw validationError('笔记必须含当前结论块')
      if (blocks.some((b) => b.text.length > 4000)) throw validationError('单个笔记块超过 4000 字上限,拒绝整批落盘')
      if (blocks.reduce((sum, b) => sum + b.text.length, 0) > 16000) throw validationError('单篇笔记正文超过 16000 字上限,请拆成更具体主题')
      if (blocks.some((b) => textBlocked(b.text)) || textBlocked(title) || textBlocked(scopeNote)) throw validationError('整理结果命中注入或密钥特征')
      let id = typeof rawOp.id === 'string' ? rawOp.id.trim() : ''
      const existing = id === '' ? null : existingById.get(id)
      if (id !== '') {
        if (existing === undefined || existing === null) throw validationError('更新/合并引用了不存在的或不在本次上下文的笔记')
        if (usedIds.has(id)) throw validationError('同一篇笔记在一个批次里被重复操作')
        if (existing.scope !== scope) throw validationError('不得改变已有笔记的作用域')
        if (rawOp.baseRevision !== existing.revision) throw validationError('笔记基础版本不匹配(可能已被并发更新)')
      } else {
        if (rawOp.baseRevision !== undefined && rawOp.baseRevision !== null) throw validationError('新建笔记不应带 baseRevision')
        id = `n_${sha1(`${batchKey}:${index}:${title}`).slice(0, 20)}`
        if (store.notes?.get(id) !== undefined) throw conflictError('预分配笔记 id 已存在')
      }
      usedIds.add(id)
      const sourceCaptureIds = existing === null ? cited : [...new Set([...(existing.sourceCaptureIds ?? []), ...cited])]
      const op = {
        id,
        ...(existing !== null ? { baseRevision: existing.revision } : {}),
        scope,
        title,
        scopeNote,
        blocks,
        sourceCaptureIds,
        ...(Number.isInteger(rawOp.importance) && rawOp.importance >= 1 && rawOp.importance <= 10 ? { importance: rawOp.importance } : {}),
        ...(typeof rawOp.confidence === 'number' && rawOp.confidence >= 0 && rawOp.confidence <= 1 ? { confidence: rawOp.confidence } : {}),
        created: existing === null,
      }
      notes.push(op)
    }
    const archiveNoteIds = []
    for (const rawId of parsed.archiveNoteIds ?? []) {
      if (typeof rawId !== 'string' || rawId.trim() === '') throw validationError('archiveNoteIds 含非法 id')
      const id = rawId.trim()
      if (!existingById.has(id)) throw validationError('归档引用了不在本次上下文的笔记')
      if (usedIds.has(id) || archiveNoteIds.includes(id)) throw validationError('归档列表与更新列表重复或自重复')
      archiveNoteIds.push(id)
    }
    void sourceOp
    return {
      id: batchKey,
      workspaceId,
      captureIds: [...captureIds],
      notes,
      archiveNoteIds,
      status: 'prepared',
      createdAt,
      updatedAt: createdAt,
    }
  }

  /** 只在 withMemoryWrite 临界区里调用:重新从 store 读取来源,绝不拿模型时刻的快照当授权。 */
  async function assertSourcesWritable(plan) {
    for (const captureId of plan.captureIds) {
      const cap = store.captures?.get(captureId)
      if (cap === undefined || cap.hidden === true || cap.status === 'hidden') {
        throw conflictError('来源纪要已隐藏,放弃本批整理')
      }
      if (hiddenRanges?.intersects?.(cap.sessionId, cap.startSeq, cap.endSeq) === true) {
        await bestEffort(store.captures.update(captureId, (cur) => ({
          ...cur, status: 'hidden', hidden: true, content: '', updatedAt: nowIso(), error: 'hidden-range',
        })))
        throw conflictError('来源纪要落入新的禁止区间,放弃本批整理')
      }
    }
  }

  async function applyPlan(plan, { workspaceLabel }) {
    const myEpoch = epoch
    if (isWorkspaceDisabled(plan.workspaceId, cfg.disabledWorkspaces)) throw pausedError('工作区已停用,暂停本批整理写入')
    // 先做一次快速只读检查,避免明显失效的计划进入嵌入;真正的授权检查在每次写入的锁内。
    const precheck = plan.captureIds.map((id) => store.captures?.get(id))
    if (precheck.some((cap) => cap === undefined || cap.hidden === true || cap.status === 'hidden')) {
      throw conflictError('来源纪要已隐藏,放弃本批整理')
    }
    for (const op of plan.notes) {
      if (myEpoch !== epoch || disposed) throw conflictError('整理代际已切换')
      const snapshot = store.notes.get(op.id)
      const existing = snapshot !== undefined && !op.created ? snapshot : null
      if (op.created) {
        if (snapshot !== undefined && snapshot.hidden === true) throw conflictError('预分配笔记 id 已被隐藏')
      } else {
        if (existing === null || existing.hidden === true) throw conflictError('待更新笔记已消失或被隐藏')
        if (existing.revision === op.baseRevision + 1) continue // 本批这一篇已写入(重放)
        if (existing.revision !== op.baseRevision) throw conflictError('笔记在整理期间被更新,放弃过时计划')
      }
      if (op.scope === 'global' && isPrivateWorkspace(plan.workspaceId, cfg.privateWorkspaces)) {
        throw conflictError('隐私工作区不得写入全局笔记')
      }
      const revision = existing === null ? 1 : existing.revision + 1
      const now = nowIso()
      const scopeId = op.scope === 'global' ? GLOBAL_SCOPE_ID : plan.workspaceId
      const workspaceId = op.scope === 'global' ? GLOBAL_SCOPE_ID : plan.workspaceId
      const base = {
        id: op.id,
        kind: 'note',
        scope: op.scope,
        scopeId,
        workspaceId,
        ...(op.scope === 'workspace' && workspaceLabel !== undefined ? { workspaceLabel } : {}),
        title: op.title,
        scopeNote: op.scopeNote,
        blocks: op.blocks,
        content: composeNoteContent(op),
        topic: op.title,
        sourceCaptureIds: op.sourceCaptureIds,
        revision,
        status: 'active',
        source: 'unknown',
        importance: op.importance ?? 6,
        confidence: op.confidence ?? 0.8,
        eventTime: now,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        evidence: [],
        sessionId: '',
      }
      // 嵌入在锁外做(可能慢);写回前的锁内检查会再次确认来源未遗忘、revision 未变。
      const vectors = await embedNoteChunks(embedder, base)
      const indexed = Object.keys(vectors).length > 0
      const note = { ...base, ...(indexed ? { vectors, vectorsRevision: revision } : {}) }
      let skipped = false
      await withMemoryWrite(async () => {
        if (disposed || myEpoch !== epoch) throw conflictError('整理代际已切换')
        if (isWorkspaceDisabled(plan.workspaceId, cfg.disabledWorkspaces)) throw pausedError('工作区已停用,暂停本批整理写入')
        await assertSourcesWritable(plan)
        const currentNow = store.notes.get(op.id)
        if (op.created) {
          if (currentNow !== undefined && currentNow.hidden === true) throw conflictError('预分配笔记 id 已被隐藏')
          if (currentNow !== undefined && currentNow.status !== 'active') throw conflictError('预分配笔记 id 已被归档')
        } else {
          if (currentNow === undefined || currentNow.hidden === true) throw conflictError('待更新笔记已消失或被隐藏')
          if (currentNow.status !== 'active') throw conflictError('笔记已被用户归档,放弃覆盖为生效')
          if (currentNow.revision === op.baseRevision + 1) { skipped = true; return }
          if (currentNow.revision !== op.baseRevision) throw conflictError('笔记在整理期间被更新,放弃过时计划')
        }
        const finalNote = {
          ...note,
          revision: op.created ? 1 : op.baseRevision + 1,
          createdAt: currentNow?.createdAt ?? note.createdAt,
          updatedAt: nowIso(),
        }
        await store.notes.put(finalNote.id, finalNote)
        search?.upsertMemory(finalNote)
      })
      if (!skipped) logger?.info?.(`memory: 主题笔记 ${note.id} 已${existing === null ? '新建' : '更新'}到 r${revision}`)
    }
    for (const id of plan.archiveNoteIds) {
      if (myEpoch !== epoch || disposed) throw conflictError('整理代际已切换')
      await withMemoryWrite(async () => {
        if (disposed || myEpoch !== epoch) throw conflictError('整理代际已切换')
        if (isWorkspaceDisabled(plan.workspaceId, cfg.disabledWorkspaces)) throw pausedError('工作区已停用,暂停本批整理写入')
        await assertSourcesWritable(plan)
        const current = store.notes.get(id)
        if (current === undefined || current.hidden === true || current.status === 'archived') return
        const archived = {
          ...current,
          status: 'archived',
          archiveReason: 'curation-merged-or-split',
          updatedAt: nowIso(),
        }
        // 归档已由 search.upsertMemory 移出可召回语料;保留与当前 revision 匹配的向量,用户恢复归档后能立即重新检索。
        await store.notes.put(id, archived)
        search?.upsertMemory(archived)
      })
    }
    // 收尾也放进同一写锁:外部已 hidden/done 的纪要绝不覆盖;来源在收尾前被遗忘则整批不标 applied。
    await withMemoryWrite(async () => {
      if (disposed || myEpoch !== epoch) throw conflictError('整理代际已切换')
      if (isWorkspaceDisabled(plan.workspaceId, cfg.disabledWorkspaces)) throw pausedError('工作区已停用,暂停本批整理写入')
      await assertSourcesWritable(plan)
      for (const captureId of plan.captureIds) {
        const cur = store.captures.get(captureId)
        if (cur === undefined || cur.hidden === true || cur.status !== 'pending') continue
        await store.captures.update(captureId, (c) => {
          if (c.hidden === true || c.status !== 'pending') return c
          return { ...c, status: 'done', updatedAt: nowIso(), error: undefined }
        })
      }
      // 先把成员标完 done 再把批次标 applied:若中途崩溃,批次仍是 prepared,重启可按旧成员重放补齐;
      // 反过来会出现“批次 applied、成员还 pending”的孤儿。
      await store.noteBatches.put(plan.id, { ...plan, status: 'applied', updatedAt: nowIso() })
    })
  }

  async function markFailure(captures, message, { config = false, prepared = null } = {}) {
    for (const capture of captures) {
      const current = store.captures?.get(capture.id)
      if (current === undefined || current.hidden === true || current.status === 'hidden' || current.status === 'done') continue
      const attempts = config ? current.attempts : (current.attempts ?? 0) + 1
      const status = !config && attempts >= MAX_CAPTURE_ATTEMPTS ? 'dead' : 'pending'
      const backoffMs = config ? 60_000 : Math.min(5 * 60_000, 15_000 * 2 ** Math.max(0, attempts - 1))
      await bestEffort(store.captures.update(capture.id, (cur) => ({
        ...cur,
        status,
        attempts,
        nextRetryAt: new Date(Date.now() + backoffMs).toISOString(),
        error: truncateChars(message, 300),
        updatedAt: nowIso(),
      })))
    }
    if (prepared !== null) await bestEffort(store.noteBatches.put(prepared.id, { ...prepared, status: 'prepared', updatedAt: nowIso() }))
  }

  async function runOnce() {
    if (disposed || cfg.curation?.enabled === false) return { ok: true, status: 'disabled', processed: 0 }
    if (hiddenRanges?.blocked === true) {
      return { ok: false, status: 'hidden-ranges-blocked', reason: hiddenRanges.reason ?? '禁止区间不可用', processed: 0 }
    }
    // 整理入口也复查禁止区间:外部更新的隐藏范围在纪要落盘后仍必须 fail-closed,不能先送给模型。
    for (const [, cap] of [...(store.captures?.entries?.() ?? [])]) {
      if (cap.status !== 'pending' || cap.hidden === true) continue
      if (hiddenRanges?.intersects?.(cap.sessionId, cap.startSeq, cap.endSeq) !== true) continue
      await bestEffort(store.captures.update(cap.id, (cur) => ({ ...cur, status: 'hidden', hidden: true, content: '', updatedAt: nowIso(), error: 'hidden-range' })))
      await audit.write('notes-curation-hidden-range', `纪要 ${cap.id} 落入禁止区间,未送模型并隐藏`, cap.sessionId)
    }
    // 崩溃重放:优先续跑已持久化的 prepared 批次,哪怕其中部分成员已标 done,也不会拿剩余子集重新算批次身份。
    for (const [, prepared] of [...(store.noteBatches?.entries?.() ?? [])]) {
      if (prepared?.status !== 'prepared') continue
      if (isWorkspaceDisabled(prepared.workspaceId, cfg.disabledWorkspaces)) continue
      const remaining = (prepared.captureIds ?? []).map((id) => store.captures?.get(id)).filter((c) => c !== undefined && c.status === 'pending' && c.hidden !== true)
      if (remaining.length === 0) continue
      try {
        await applyPlan(prepared, { workspaceLabel: remaining[0].workspaceLabel ?? remaining[0].workspaceId })
        stats.lastRun = { at: nowIso(), ok: true, workspaceId: prepared.workspaceId, captures: prepared.captureIds.length, notes: prepared.notes.length, archived: prepared.archiveNoteIds.length }
        await audit.write('notes-curation-replayed', `补齐已准备批次 ${prepared.id} 的剩余来源纪要 ${remaining.length} 条`, '')
        return { ok: true, status: 'applied', processed: remaining.length, notes: prepared.notes.length, archived: prepared.archiveNoteIds.length, replayed: true }
      } catch (error) {
        if (disposed) return { ok: true, status: 'abandoned', processed: 0 }
        const code = error?.code ?? ''
        if (code === 'CURATION_PAUSED') {
          return { ok: false, status: 'disabled', reason: error?.message ?? '工作区已停用', processed: 0 }
        }
        if (code === 'PLAN_CONFLICT' || code === 'PLAN_INVALID') {
          await bestEffort(store.noteBatches.delete(prepared.id))
          await markFailure(remaining, error.message ?? String(error), {})
        }
        if (code !== 'PLAN_CONFLICT' && code !== 'PLAN_INVALID') {
          await markFailure(remaining, error?.message ?? String(error), { config: error?.configError === true, prepared })
        }
        await audit.write('notes-curation-replay-failed', `重放批次 ${prepared.id} 失败:${truncateChars(error?.message ?? String(error), 200)}`, '')
        return { ok: false, status: code === 'PLAN_CONFLICT' || code === 'PLAN_INVALID' ? 'failed' : 'failed', reason: error?.message ?? String(error), processed: 0 }
      }
    }
    const picked = pickPendingWorkspace()
    if (picked === null) return { ok: true, status: 'empty', processed: 0 }
    const workspaceId = picked.workspaceId
    const capturesById = new Map(picked.captures.map((c) => [c.id, c]))
    const batchId = sha1(`${workspaceId}:${picked.captures.map((c) => c.id).sort().join(',')}`)
    let plan = store.noteBatches?.get(batchId) ?? null
    let pendingForFailure = picked.captures
    try {
      if (plan === null) {
        // 执行前确认 capture 仍待整理且未隐藏
        const fresh = []
        for (const c of picked.captures) {
          const cur = store.captures.get(c.id)
          if (cur === undefined || cur.hidden === true || cur.status !== 'pending') continue
          fresh.push(cur)
        }
        if (fresh.length === 0) return { ok: true, status: 'empty', processed: 0 }
        picked.captures = fresh
        pendingForFailure = fresh
        const route = resolveNotesRoute({ ctx, cfg, kind: 'curate', sessionId: '', turns })
        if (route?.route === undefined) {
          const error = new NotesModelError(route?.error ?? 'model-route-unavailable', { config: true })
          await markFailure(fresh, error.message, { config: true })
          await audit.write('notes-curation-deferred', `整理模型不可用:${route?.error ?? '未配置'}`, '')
          return { ok: false, status: 'model-unavailable', reason: error.message, processed: 0 }
        }
        const canWriteGlobal = !isPrivateWorkspace(workspaceId, cfg.privateWorkspaces)
        const noteBudget = Math.max(4000, Math.floor(Math.min(Number(cfg.extractMaxInputChars) || 65536, 32000) * 0.5))
        const existingNotes = boundNotesForPrompt(notesOfWorkspace(workspaceId, canWriteGlobal), noteBudget)
        const prompt = buildCurationPrompt({
          captures: fresh,
          notes: existingNotes,
          workspaceLabel: picked.workspaceLabel,
          canWriteGlobal,
        })
        activeAbort = new AbortController()
        const myEpoch = epoch
        const raw = await callNotesModel({
          ctx, route, system: CURATION_SYSTEM, userPrompt: prompt, sessionId: fresh[0].sessionId, signal: activeAbort.signal,
        })
        activeAbort = null
        if (disposed || epoch !== myEpoch) return { ok: true, status: 'abandoned', processed: 0 }
        plan = buildPlan({ workspaceId, workspaceLabel: picked.workspaceLabel, captures: fresh, existingNotes, raw })
        if (plan.notes.length === 0 && plan.archiveNoteIds.length === 0) {
          try {
            await stageRuleCandidates({ store, cfg, audit, logger, nowMs: Date.now() })
          } catch (error) {
            logger?.info?.(`memory: 整理无新增时的律法候选汇总失败(已忽略): ${error?.message ?? error}`)
          }
          await withMemoryWrite(async () => {
            for (const capture of fresh) {
              const cur = store.captures.get(capture.id)
              if (cur === undefined || cur.hidden === true || cur.status !== 'pending') continue
              await store.captures.update(capture.id, (c) => (c.hidden === true || c.status !== 'pending' ? c : { ...c, status: 'done', updatedAt: nowIso(), error: undefined }))
            }
          })
          await audit.write('notes-curation-noop', `整理模型判断本批 ${fresh.length} 条纪要没有有效新增`, '')
          stats.lastRun = { at: nowIso(), ok: true, workspaceId, captures: fresh.length, notes: 0, archived: 0, noop: true }
          return { ok: true, status: 'noop', processed: fresh.length }
        }
        await store.noteBatches.put(plan.id, plan)
      } else {
        pendingForFailure = picked.captures
      }
      await applyPlan(plan, { workspaceLabel: picked.workspaceLabel })
      stats.lastRun = { at: nowIso(), ok: true, workspaceId, captures: plan.captureIds.length, notes: plan.notes.length, archived: plan.archiveNoteIds.length }
      try {
        await stageRuleCandidates({ store, cfg, audit, logger, nowMs: Date.now() })
      } catch (error) {
        logger?.info?.(`memory: 律法候选汇总失败(笔记已落盘,不影响整理结果): ${error?.message ?? error}`)
      }
      await audit.write('notes-curated', `整理完成:新建/更新 ${plan.notes.length} 篇笔记,归档 ${plan.archiveNoteIds.length} 篇,来源纪要 ${plan.captureIds.length} 条`, '')
      usage?.recordCounters?.({ 'curation.runs': 1 })
      return { ok: true, status: 'applied', processed: plan.captureIds.length, notes: plan.notes.length, archived: plan.archiveNoteIds.length }
    } catch (error) {
      if (disposed) return { ok: true, status: 'abandoned', processed: 0 }
      const message = error?.message ?? String(error)
      const code = error?.code ?? ''
      if (code === 'CURATION_PAUSED') {
        stats.lastRun = { at: nowIso(), ok: false, workspaceId, reason: message }
        await audit.write('notes-curation-paused', `整理暂停:${truncateChars(message, 200)}`, '')
        return { ok: false, status: 'disabled', reason: message, processed: 0 }
      }
      const conflict = code === 'PLAN_CONFLICT' || code === 'PLAN_INVALID'
      if (code === 'PLAN_CONFLICT' || code === 'PLAN_INVALID') {
        // 过时/非法计划不可重放:删除批次,回到 pending 重新生成
        if (plan !== null) await bestEffort(store.noteBatches.delete(plan.id))
      }
      const config = error?.configError === true
      await markFailure(pendingForFailure, message, { config, prepared: conflict ? null : plan })
      stats.lastRun = { at: nowIso(), ok: false, workspaceId, reason: message }
      await audit.write('notes-curation-failed', `整理失败:${truncateChars(message, 200)}`, '')
      logger?.info?.(`memory: 整理失败: ${message}`)
      return { ok: false, status: config ? 'model-unavailable' : 'failed', reason: message, processed: 0 }
    }
  }

  async function runNow() {
    if (disposed) return { ok: false, status: 'disposed', processed: 0 }
    if (running !== null) {
      rerunRequested = true
      return running
    }
    running = (async () => {
      let total = 0
      let last = { ok: true, status: 'empty', processed: 0 }
      // 一次只做一轮:本轮最多处理一个有货工作区;后续由 request/周期触发。
      try {
        last = await runOnce()
        total = last.processed ?? 0
        return { ...last, processed: total }
      } finally {
        running = null
        if (!disposed && rerunRequested) {
          rerunRequested = false
          armWake(0)
        } else if (!disposed) {
          armNextWake()
        }
      }
    })()
    return running
  }

  function armWake(delayMs) {
    if (disposed) return
    if (wakeTimer !== null) clearTimeout(wakeTimer)
    wakeTimer = setTimeout(() => {
      wakeTimer = null
      if (disposed || running !== null) {
        if (running !== null) rerunRequested = true
        return
      }
      void runNow().catch((error) => logger?.info?.(`memory: 整理续跑失败: ${error?.message ?? error}`))
    }, Math.max(0, delayMs))
    wakeTimer.unref?.()
  }

  /** 失败退避/有未来重试时间的 pending:到点自动唤醒,不依赖用户再发一轮或新纪要。 */
  function armNextWake() {
    if (disposed || wakeTimer !== null) return
    const now = Date.now()
    let soonest = null
    let hasDue = false
    for (const [, cap] of (store.captures?.entries?.() ?? [])) {
      if (cap.status !== 'pending' || cap.hidden === true) continue
      if (isWorkspaceDisabled(cap.workspaceId, cfg.disabledWorkspaces)) continue
      if (typeof cap.nextRetryAt !== 'string' || cap.nextRetryAt === '') {
        hasDue = true
        continue
      }
      const at = Date.parse(cap.nextRetryAt)
      if (Number.isNaN(at) || at <= now) {
        hasDue = true
        continue
      }
      if (soonest === null || at < soonest) soonest = at
    }
    if (hasDue) armWake(50)
    else if (soonest !== null) armWake(Math.min(60_000, Math.max(50, soonest - now)))
  }

  function statsSnapshot() {
    let pending = 0
    let done = 0
    let dead = 0
    let notes = 0
    for (const [, c] of (store.captures?.entries?.() ?? [])) {
      if (c.status === 'pending') pending += 1
      else if (c.status === 'done') done += 1
      else if (c.status === 'dead') dead += 1
    }
    for (const [, n] of (store.notes?.entries?.() ?? [])) {
      if (n.status === 'active' && n.hidden !== true) notes += 1
    }
    return { pending, done, dead, notes, lastRun: stats.lastRun }
  }

  return { request, start, runNow, reembedMissing, dispose, stats: statsSnapshot }
}
