/**
 * 整理层 v2:把未整理的会话纪要并入/新建主题笔记。
 * 单进程单 worker;模型输出先整批校验再落 prepared 批次,按单篇原子更新幂等应用;
 * 无待整理纪要时不调用模型、不写笔记。
 */
import { detectInjection, detectSecret, normalizeForMatch, tokenize } from './text.js'
import { isPrivateWorkspace, isWorkspaceDisabled, mergeBranchNames } from './workspace.js'
import { bestEffort, nowIso, sha1, truncateChars } from './util.js'
import { NotesModelError, callNotesModel, chunkGroupCovers, composeNoteContent, embedNoteChunks, normalizeBlocks, parseJsonObject, resolveNotesRoute, GLOBAL_SCOPE_ID } from './notes-common.js'
import { CURATION_SYSTEM, buildCurationPrompt } from './notes-prompt.js'
import { stageRuleCandidates } from './curate-rule.js'
import { withMemoryWrite } from './dedupe.js'
import { isRouteConfigError } from './llmroute.js'
import { currentTimeZone } from './time-label.js'

const MAX_CAPTURES_PER_BATCH = 24
const MAX_CAPTURE_ATTEMPTS = 3
/** 临时性模型/传输错误:退避后继续保留待整理,不因一两次服务抖动转 dead。 */
const TRANSIENT_BACKOFF_MS = [60_000, 300_000, 900_000, 3_600_000]
/** 整理结果未引用某些来源纪要时的说明:保留 pending 退避重试,达到次数上限后转 dead 留证。 */
const UNCOVERED_CAPTURE_ERROR = '整理结果未引用本条纪要,未计入已完成'

/** 估算一篇笔记进入整理提示词的成本(正文字符数 + 标题/范围 + 块包装开销)。 */
function notePromptCost(note) {
  return String(note?.content ?? '').length + String(note?.title ?? '').length + String(note?.scopeNote ?? '').length + 120
}

/**
 * 整理提示词里的已有笔记选择:相关优先,其次最近更新,并保留一部分预算按最久未更新顺序轮转补扫,
 * 避免旧笔记在大笔记库中永久饥饿。单篇常规入选不超过预算一半;超过单篇上限的大笔记只在轮转到它时
 * 给一次机会(仍受总预算约束),若所有笔记都放不进预算则兜底装入优先序第一篇以保持“至少一篇”。
 * 纯函数且确定性:生产路径用 rotationCursor(持久化的下一轮转起点笔记 id)推进,直接调用可用
 * 数值 rotation 指定起点下标;传入 state 时回写本轮轮转目标与下一轮游标。返回按 id 排序的笔记子集。
 */
export function boundNotesForPrompt(notes, budget, { captures = [], rotation = 0, rotationCursor = null, state = null } = {}) {
  const list = Array.isArray(notes) ? notes.filter((note) => note !== null && typeof note === 'object') : []
  const totalBudget = Math.max(0, Math.floor(Number(budget) || 0))
  if (list.length === 0 || totalBudget <= 0) return []
  const captureText = (Array.isArray(captures) ? captures : []).map((c) => String(c?.content ?? '')).join('\n')
  const queryTokens = new Set(tokenize(normalizeForMatch(captureText)).filter((token) => token.length >= 2))
  const entries = list.map((note) => {
    let score = 0
    if (queryTokens.size > 0) {
      const headText = normalizeForMatch(`${note.title ?? ''} ${note.scopeNote ?? ''}`)
      const head = new Set(tokenize(headText).filter((token) => token.length >= 2))
      const body = new Set(tokenize(normalizeForMatch(`${headText} ${note.content ?? ''}`)).filter((token) => token.length >= 2))
      for (const token of body) {
        if (!queryTokens.has(token)) continue
        score += head.has(token) ? 3 : 1
      }
    }
    return { note, cost: notePromptCost(note), score }
  })
  const idOf = (entry) => String(entry.note.id ?? '')
  const byRecent = [...entries].sort((a, b) => String(b.note.updatedAt ?? '').localeCompare(String(a.note.updatedAt ?? '')) || idOf(a).localeCompare(idOf(b)))
  const byStale = [...entries].sort((a, b) => String(a.note.updatedAt ?? '').localeCompare(String(b.note.updatedAt ?? '')) || idOf(a).localeCompare(idOf(b)))
  const cursorIndex = typeof rotationCursor === 'string' && rotationCursor !== ''
    ? byStale.findIndex((entry) => idOf(entry) === rotationCursor)
    : -1
  const offset = cursorIndex >= 0
    ? cursorIndex
    : ((Math.floor(Number(rotation) || 0) % byStale.length) + byStale.length) % byStale.length
  const rotated = [...byStale.slice(offset), ...byStale.slice(0, offset)]
  const relevant = entries
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || String(b.note.updatedAt ?? '').localeCompare(String(a.note.updatedAt ?? '')) || idOf(a).localeCompare(idOf(b)))
  const selected = new Map()
  let used = 0
  const perNoteCap = Math.max(1, Math.floor(totalBudget / 2))
  const rotationQuota = Math.max(1, Math.floor(totalBudget / 4))
  const take = (entry, limit) => {
    if (selected.has(entry.note.id) || entry.cost > limit || used + entry.cost > totalBudget) return false
    selected.set(entry.note.id, entry.note)
    used += entry.cost
    return true
  }
  // 1) 轮转补扫:游标指向的最久未更新笔记至少获得一次机会(哪怕超过单篇常规上限,只要能装进总预算);
  //    配额内继续装入相邻旧笔记。超出单篇上限的大笔记只在这里被看到,不会在常规补足阶段独占预算。
  let rotationUsed = 0
  let rotationPicked = false
  let rotationTarget = null
  for (const entry of rotated) {
    if (selected.has(entry.note.id)) continue
    if (!rotationPicked) {
      if (entry.cost <= totalBudget) {
        selected.set(entry.note.id, entry.note)
        used += entry.cost
        rotationUsed += entry.cost
        rotationPicked = true
        rotationTarget = entry
      }
      continue
    }
    if (rotationUsed >= rotationQuota) break
    if (entry.cost > perNoteCap || rotationUsed + entry.cost > rotationQuota || used + entry.cost > totalBudget) continue
    selected.set(entry.note.id, entry.note)
    used += entry.cost
    rotationUsed += entry.cost
  }
  // 2) 相关优先:与当前批次纪要词面重合的笔记按相关度装入(单篇不超过预算一半)。
  for (const entry of relevant) take(entry, perNoteCap)
  // 3) 最近更新补足剩余预算。
  for (const entry of byRecent) take(entry, perNoteCap)
  // 4) 所有笔记都放不进预算时才兜底装入优先序第一篇,保持“至少给模型一篇已有笔记”的旧语义。
  if (selected.size === 0) {
    const fallback = relevant[0] ?? byRecent[0]
    if (fallback !== undefined) selected.set(fallback.note.id, fallback.note)
  }
  if (state !== null && typeof state === 'object') {
    // 下一轮游标按“本轮提示词生成时的最久未更新顺序”取轮转目标的后一篇:即使目标本轮被更新到最新,
    // 下一轮也能接着扫后面的旧笔记,不会跳过它们,也不会去追新追加到末尾的笔记。
    const advanceFrom = rotationTarget ?? byStale[offset]
    const advanceIndex = advanceFrom === undefined ? -1 : byStale.indexOf(advanceFrom)
    state.rotationTargetId = rotationTarget?.note?.id ?? null
    state.nextCursorId = advanceIndex >= 0 ? idOf(byStale[(advanceIndex + 1) % byStale.length]) : null
  }
  return [...selected.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)))
}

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

  /** 本工作区最近一次已应用批次持久化的旧笔记轮转游标(下一轮起点笔记 id);没有则从头(最久未更新)开始。 */
  function currentRotationCursor(workspaceId) {
    let latest = null
    for (const [, batch] of (store.noteBatches?.entries?.() ?? [])) {
      if (batch?.status !== 'applied' || typeof batch.rotationCursor !== 'string' || batch.rotationCursor === '') continue
      // 游标按工作区独立推进:别的工作区的批次不能把这里的轮转重置回最旧一篇。
      if (batch.workspaceId !== workspaceId) continue
      if (latest === null) {
        latest = batch
        continue
      }
      const cmp = String(batch.updatedAt ?? '').localeCompare(String(latest.updatedAt ?? ''))
      if (cmp > 0 || (cmp === 0 && String(batch.id).localeCompare(String(latest.id)) > 0)) latest = batch
    }
    return latest?.rotationCursor ?? null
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

  function manualGuardError(message) {
    const error = new NotesModelError(message)
    error.code = 'MANUAL_GUARD'
    return error
  }

  /** 手动记住的原句比对:忽略大小写、全半角、空白与常见标点/排版符,只认连续原句还在。 */
  function compactForManual(text) {
    return normalizeForMatch(String(text ?? ''))
      .replace(/[\s`*_~>#【】\[\]()（）「」《》"'“”‘’.,，。!！?？:：;；、—\-·]/g, '')
  }

  /** 本批标记为手动明确记住的纪要:必须被某篇操作引用且该篇块文本逐字(规范化后)包含原句。 */
  function missingManualCaptures(plan, captures) {
    const missing = []
    for (const capture of captures) {
      if (capture?.manual !== true) continue
      const needle = compactForManual(capture.content)
      if (needle === '') continue
      const kept = (plan.notes ?? []).some((op) => {
        if (!Array.isArray(op.sourceCaptureIds) || !op.sourceCaptureIds.includes(capture.id)) return false
        const text = (op.blocks ?? []).map((block) => String(block?.text ?? '')).join('\n')
        return compactForManual(text).includes(needle)
      })
      if (!kept) missing.push(capture)
    }
    return missing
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
      let existing = id === '' ? null : existingById.get(id)
      if (id !== '') {
        if (existing === undefined || existing === null) throw validationError('更新/合并引用了不存在的或不在本次上下文的笔记')
        if (usedIds.has(id)) throw validationError('同一篇笔记在一个批次里被重复操作')
        if (existing.scope !== scope) throw validationError('不得改变已有笔记的作用域')
        if (rawOp.baseRevision !== existing.revision) throw validationError('笔记基础版本不匹配(可能已被并发更新)')
      } else {
        if (rawOp.baseRevision !== undefined && rawOp.baseRevision !== null) throw validationError('新建笔记不应带 baseRevision')
        id = `n_${sha1(`${batchKey}:${index}:${title}`).slice(0, 20)}`
        if (usedIds.has(id)) throw validationError('同一篇笔记在一个批次里被重复操作')
        const reserved = store.notes?.get(id)
        if (reserved !== undefined && reserved !== null) {
          // 预分配 id 由“本批纪要集合 + 序号 + 标题”确定性生成:如果它已存在,通常是上一轮尝试
          // 中途冲突前已落盘的新笔记。只要它仍 active 且属于本作用域,就按当前版本作为更新续跑,
          // 而不是把它当毒丸让整批反复冲突;已隐藏/已归档/越出作用域的仍按冲突拒绝,绝不复活。
          if (reserved.hidden === true) throw conflictError('预分配笔记 id 已被隐藏')
          if (reserved.status !== 'active') throw conflictError('预分配笔记 id 已被归档')
          if (reserved.scope !== scope) throw validationError('不得改变已有笔记的作用域')
          const expectedScopeId = scope === 'global' ? GLOBAL_SCOPE_ID : workspaceId
          if (reserved.scopeId !== expectedScopeId) throw conflictError('预分配笔记 id 不属于当前整理作用域')
          existing = reserved
        }
      }
      usedIds.add(id)
      const sourceCaptureIds = existing === null ? cited : [...new Set([...(existing.sourceCaptureIds ?? []), ...cited])]
      const branchNames = mergeBranchNames(
        existing?.branchNames,
        ...cited.map((captureId) => captures.find((capture) => capture.id === captureId)?.branchNames),
      )
      const op = {
        id,
        ...(existing !== null ? { baseRevision: existing.revision } : {}),
        scope,
        title,
        scopeNote,
        blocks,
        sourceCaptureIds,
        ...(branchNames.length > 0 ? { branchNames } : {}),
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
    // 合并/拆分只向“承接该旧笔记知识”的写出笔记传播来源分支，不能把整批归档并集套给无关主题：
    //  - 新提示词要求模型在对应 op 给出 inheritsFrom:[被归档旧笔记 id]；只认可本批 archiveNoteIds。
    //  - 旧响应没有声明映射时，仅在无歧义拓扑推断：本批只有一篇写出笔记（多篇/单篇并入它），
    //    或本批只有一篇归档旧笔记且写出全是新建（纯拆分出的子篇）。多对多未声明时宁可暂不传播，
    //    也不伪造其他主题的来源；显式空数组 inheritsFrom:[] 表示无承接，不再触发回退继承。
    const declaredInherits = notes.map((_, index) => {
      const raw = parsed.notes?.[index]?.inheritsFrom
      if (raw === undefined || raw === null) return { declared: false, ids: [] }
      if (!Array.isArray(raw)) throw validationError('inheritsFrom 必须是数组')
      const ids = []
      for (const rawId of raw) {
        if (typeof rawId !== 'string' || rawId.trim() === '') throw validationError('inheritsFrom 含非法笔记 id')
        const id = rawId.trim()
        if (!archiveNoteIds.includes(id)) throw validationError('inheritsFrom 只能引用本批归档的旧笔记 id')
        if (!ids.includes(id)) ids.push(id)
      }
      return { declared: true, ids }
    })
    const anyExplicitDeclares = declaredInherits.some((item) => item.declared)
    const canInferUnambiguousSplitOrMerge = !anyExplicitDeclares && archiveNoteIds.length > 0 && notes.length > 0
      && (notes.length === 1 || (archiveNoteIds.length === 1 && notes.every((op) => op.created === true)))
    for (let index = 0; index < notes.length; index += 1) {
      const op = notes[index]
      const inheritedIds = declaredInherits[index].declared
        ? declaredInherits[index].ids
        : (canInferUnambiguousSplitOrMerge ? [...archiveNoteIds] : [])
      const merged = mergeBranchNames(op.branchNames, ...inheritedIds.map((id) => existingById.get(id)?.branchNames))
      notes[index] = {
        ...op,
        ...(archiveNoteIds.length > 0 ? { inheritsFrom: inheritedIds } : {}),
        ...(merged.length > 0 ? { branchNames: merged } : {}),
      }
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

  function sameBlocks(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i += 1) {
      if (a[i]?.id !== b[i]?.id || a[i]?.role !== b[i]?.role || a[i]?.text !== b[i]?.text) return false
    }
    return true
  }

  function sameIdSet(a, b) {
    const left = [...new Set(Array.isArray(a) ? a : [])].sort()
    const right = [...new Set(Array.isArray(b) ? b : [])].sort()
    return left.length === right.length && left.every((value, index) => value === right[index])
  }

  /** 该 op 明确承接的归档旧笔记 id；旧版 prepared 缺 inheritsFrom 时只做无歧义拓扑回退。 */
  function inheritedArchiveIds(op, plan) {
    if (Array.isArray(op?.inheritsFrom)) return op.inheritsFrom
    const notes = Array.isArray(plan?.notes) ? plan.notes : []
    const archived = Array.isArray(plan?.archiveNoteIds) ? plan.archiveNoteIds : []
    if (notes.length > 0 && (notes.length === 1 || (archived.length === 1 && notes.every((item) => item.created === true)))) {
      return archived
    }
    return []
  }

  /**
   * 某个笔记操作应得到的来源分支并集：保留已落盘旧标签 + 计划冻结标签 + 实际引用纪要的标签
   * + 仅该 op 承接的归档旧笔记标签。旧版 prepared 计划没有 branchNames 时，也能从仍存在的
   * 纪要/归档来源补出并幂等重放；不把归档列表全局套到无关主题，避免来源串位。
   */
  function targetBranchNames(note, op, plan = undefined) {
    return mergeBranchNames(
      note?.branchNames,
      op?.branchNames,
      ...(Array.isArray(op?.sourceCaptureIds) ? op.sourceCaptureIds : []).map((captureId) => store.captures?.get(captureId)?.branchNames),
      ...inheritedArchiveIds(op, plan).map((id) => store.notes?.get(id)?.branchNames),
    )
  }

  /** 正文字段/范围/来源/重要度是否等于该操作要写出的状态（不含来源分支、revision、时间戳、向量）。 */
  function noteMatchesIgnoringBranches(note, op, plan) {
    if (note === undefined || note === null) return false
    if (note.kind !== 'note' || note.hidden === true || note.status !== 'active') return false
    const scopeId = op.scope === 'global' ? GLOBAL_SCOPE_ID : plan.workspaceId
    if (note.id !== op.id || note.scope !== op.scope || note.scopeId !== scopeId) return false
    if (note.title !== op.title || note.scopeNote !== op.scopeNote || note.content !== composeNoteContent(op)) return false
    if (!sameBlocks(note.blocks, op.blocks)) return false
    if (!sameIdSet(note.sourceCaptureIds, op.sourceCaptureIds)) return false
    if ((note.importance ?? 6) !== (op.importance ?? 6)) return false
    if ((note.confidence ?? 0.8) !== (op.confidence ?? 0.8)) return false
    return true
  }

  /** 已落盘笔记是否已经等于该操作要写出的完整状态(忽略 revision、时间戳与向量)。 */
  function noteAlreadyMatches(note, op, plan) {
    if (!noteMatchesIgnoringBranches(note, op, plan)) return false
    return sameIdSet(note.branchNames ?? [], targetBranchNames(note, op, plan))
  }

  /**
   * 本次整理真正覆盖的批次来源:
   *  - 计划里任一笔记操作引用的来源(更新操作含其原有来源,与批次 id 取交集);
   *  - 或已经是本作用域某篇 active 未隐藏笔记的来源(同批上一轮已落盘、尚未标 done 的部分应用)。
   * 未被覆盖的来源不得标 done,由调用方留在 pending 退避重试。
   */
  function coveredBatchCaptures(plan) {
    const batchIds = new Set(plan.captureIds ?? [])
    const covered = new Set()
    for (const op of plan.notes ?? []) {
      for (const captureId of op.sourceCaptureIds ?? []) {
        if (batchIds.has(captureId)) covered.add(captureId)
      }
    }
    const canWriteGlobal = !isPrivateWorkspace(plan.workspaceId, cfg.privateWorkspaces)
    for (const [, note] of (store.notes?.entries?.() ?? [])) {
      if (note?.hidden === true || note?.status !== 'active') continue
      const eligible = note.scope === 'workspace'
        ? note.scopeId === plan.workspaceId
        : (note.scope === 'global' && canWriteGlobal)
      if (!eligible) continue
      for (const captureId of note.sourceCaptureIds ?? []) {
        if (batchIds.has(captureId)) covered.add(captureId)
      }
    }
    return covered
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
      if (op.scope === 'global' && isPrivateWorkspace(plan.workspaceId, cfg.privateWorkspaces)) {
        throw conflictError('隐私工作区不得写入全局笔记')
      }
      const snapshot = store.notes.get(op.id)
      const existing = snapshot !== undefined && !op.created ? snapshot : null
      if (op.created) {
        if (snapshot !== undefined) {
          if (snapshot.hidden === true) throw conflictError('预分配笔记 id 已被隐藏')
          if (snapshot.status !== 'active') throw conflictError('预分配笔记 id 已被归档')
          // 重放/重试时这篇新笔记已由同一确定性计划落盘:已是目标状态则跳过,不重嵌入也不改版本。
          // 若正文等完全一致、仅并入了后来新增的来源分支，则继续走同 revision 的标签刷新，不误判冲突。
          if (noteAlreadyMatches(snapshot, op, plan)) continue
          if (!noteMatchesIgnoringBranches(snapshot, op, plan)) throw conflictError('预分配笔记 id 已存在且内容不同,放弃覆盖')
        }
      } else {
        if (existing === null || existing.hidden === true) throw conflictError('待更新笔记已消失或被隐藏')
        if (existing.status !== 'active') throw conflictError('笔记已被用户归档,放弃覆盖为生效')
        if (existing.revision === op.baseRevision + 1) {
          // base+1 只有在正文/来源等完全等于自己的计划时才是“本批已写入”；否则是真正冲突。
          if (!noteMatchesIgnoringBranches(existing, op, plan)) throw conflictError('笔记在整理期间被更新,放弃过时计划')
          if (noteAlreadyMatches(existing, op, plan)) continue
          // 正文一致、仅来源分支落后：落到下方重嵌入并按当前纪要对账刷新同 revision 标签。
        } else {
          if (existing.revision !== op.baseRevision) throw conflictError('笔记在整理期间被更新,放弃过时计划')
          // 模型重写了与现有版本完全一致的正文(例如冲突重试撞上自己上一轮已创建的新笔记):不涨版本。
          if (noteAlreadyMatches(existing, op, plan)) continue
        }
      }
      // 自己 baseRevision+1 已写入、只是来源分支落后的刷新沿用同一 revision，嵌入的 vectorsRevision
      // 必须与最终落盘 revision 一致，否则搜索会把新向量当成旧版本跳过。
      const refreshOwnWritten = !op.created && existing !== null && existing.revision === op.baseRevision + 1
      const revision = existing === null ? 1 : (refreshOwnWritten ? existing.revision : existing.revision + 1)
      const now = nowIso()
      const tz = currentTimeZone()
      const scopeId = op.scope === 'global' ? GLOBAL_SCOPE_ID : plan.workspaceId
      const workspaceId = op.scope === 'global' ? GLOBAL_SCOPE_ID : plan.workspaceId
      const branchNames = targetBranchNames(existing, op, plan)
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
        ...(branchNames.length > 0 ? { branchNames } : {}),
        revision,
        status: 'active',
        source: 'unknown',
        importance: op.importance ?? 6,
        confidence: op.confidence ?? 0.8,
        eventTime: now,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        tz,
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
          if (currentNow !== undefined) {
            if (currentNow.hidden === true) throw conflictError('预分配笔记 id 已被隐藏')
            if (currentNow.status !== 'active') throw conflictError('预分配笔记 id 已被归档')
            if (noteAlreadyMatches(currentNow, op, plan)) { skipped = true; return }
            if (!noteMatchesIgnoringBranches(currentNow, op, plan)) throw conflictError('预分配笔记 id 已存在且内容不同,放弃覆盖')
          }
        } else {
          if (currentNow === undefined || currentNow.hidden === true) throw conflictError('待更新笔记已消失或被隐藏')
          if (currentNow.status !== 'active') throw conflictError('笔记已被用户归档,放弃覆盖为生效')
          if (currentNow.revision === op.baseRevision + 1) {
            // 只有正文/来源等一致才是自己上一轮已写入：分支落后则继续到下方按当前纪要刷新；其余是真冲突。
            if (!noteMatchesIgnoringBranches(currentNow, op, plan)) throw conflictError('笔记在整理期间被更新,放弃过时计划')
            if (noteAlreadyMatches(currentNow, op, plan)) { skipped = true; return }
          } else {
            if (currentNow.revision !== op.baseRevision) throw conflictError('笔记在整理期间被更新,放弃过时计划')
            if (noteAlreadyMatches(currentNow, op, plan)) { skipped = true; return }
          }
        }
        // 嵌入在锁外等待期间可能又有同一内容的手动重复投递把新分支并入来源纪要；
        // 锁内以当前落盘纪要与当前已有笔记为准重算并集，不把嵌入前的旧快照写回。
        const latestBranchNames = targetBranchNames(currentNow ?? existing, op, plan)
        const { branchNames: _staleBranches, ...noteWithoutBranches } = note
        const finalNote = {
          ...noteWithoutBranches,
          ...(latestBranchNames.length > 0 ? { branchNames: latestBranchNames } : {}),
          revision: op.created ? 1 : op.baseRevision + 1,
          createdAt: currentNow?.createdAt ?? note.createdAt,
          updatedAt: nowIso(),
          tz: currentTimeZone(),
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
          tz: currentTimeZone(),
        }
        // 归档已由 search.upsertMemory 移出可召回语料;保留与当前 revision 匹配的向量,用户恢复归档后能立即重新检索。
        await store.notes.put(id, archived)
        search?.upsertMemory(archived)
      })
    }
    // 收尾也放进同一写锁:外部已 hidden/done 的纪要绝不覆盖;来源在收尾前被遗忘则整批不标 applied。
    // 只把真正被本次整理覆盖的纪要标 done;未被引用的留在 pending 带退避与说明,达到次数上限转 dead 留证。
    return await withMemoryWrite(async () => {
      if (disposed || myEpoch !== epoch) throw conflictError('整理代际已切换')
      if (isWorkspaceDisabled(plan.workspaceId, cfg.disabledWorkspaces)) throw pausedError('工作区已停用,暂停本批整理写入')
      await assertSourcesWritable(plan)
      // 多篇计划里，较早的笔记可能在本批后续嵌入/归档等待期间被并发重复投递补入新来源分支。
      // 在标纪要 done 前、同一把写锁内对账本批所有仍生效的笔记；此时来源纪要仍在 pending/dead，
      // 取到的并集已包含整批写盘期间的全部变更。仅元数据变化沿用当前 revision，保证 prepared 重放仍幂等。
      for (const op of plan.notes ?? []) {
        const storedNote = store.notes.get(op.id)
        if (storedNote === undefined || storedNote === null || storedNote.hidden === true || storedNote.status !== 'active') continue
        const latestBranchNames = targetBranchNames(storedNote, op, plan)
        if (sameIdSet(storedNote.branchNames ?? [], latestBranchNames)) continue
        const { branchNames: _staleReconciled, ...storedWithoutBranches } = storedNote
        const reconciled = {
          ...storedWithoutBranches,
          ...(latestBranchNames.length > 0 ? { branchNames: latestBranchNames } : {}),
          updatedAt: nowIso(),
        }
        await store.notes.put(reconciled.id, reconciled)
        search?.upsertMemory?.(reconciled)
      }
      const covered = coveredBatchCaptures(plan)
      const coveredIds = []
      const uncoveredIds = []
      for (const captureId of plan.captureIds) {
        const cur = store.captures.get(captureId)
        if (cur === undefined || cur.hidden === true || cur.status !== 'pending') continue
        if (!covered.has(captureId)) {
          uncoveredIds.push(captureId)
          continue
        }
        await store.captures.update(captureId, (c) => {
          if (c.hidden === true || c.status !== 'pending') return c
          return { ...c, status: 'done', updatedAt: nowIso(), error: undefined }
        })
        coveredIds.push(captureId)
      }
      for (const captureId of uncoveredIds) {
        await store.captures.update(captureId, (c) => {
          if (c.hidden === true || c.status !== 'pending') return c
          const attempts = (c.attempts ?? 0) + 1
          const status = attempts >= MAX_CAPTURE_ATTEMPTS ? 'dead' : 'pending'
          const backoffMs = Math.min(5 * 60_000, 15_000 * 2 ** Math.max(0, attempts - 1))
          return {
            ...c,
            status,
            attempts,
            nextRetryAt: new Date(Date.now() + backoffMs).toISOString(),
            error: UNCOVERED_CAPTURE_ERROR,
            updatedAt: nowIso(),
          }
        })
      }
      // 先把成员标完 done 再把批次标 applied:若中途崩溃,批次仍是 prepared,重启可按旧成员重放补齐;
      // 反过来会出现“批次 applied、成员还 pending”的孤儿。
      await store.noteBatches.put(plan.id, { ...plan, status: 'applied', updatedAt: nowIso() })
      return { coveredIds, uncoveredIds }
    })
  }

  async function markFailure(captures, message, { config = false, transient = false, prepared = null } = {}) {
    for (const capture of captures) {
      const current = store.captures?.get(capture.id)
      if (current === undefined || current.hidden === true || current.status === 'hidden' || current.status === 'done') continue
      const attempts = config ? current.attempts : (current.attempts ?? 0) + 1
      const status = !config && !transient && attempts >= MAX_CAPTURE_ATTEMPTS ? 'dead' : 'pending'
      let backoffMs
      if (config) backoffMs = 60_000
      else if (transient) backoffMs = TRANSIENT_BACKOFF_MS[Math.min(Math.max(0, attempts - 1), TRANSIENT_BACKOFF_MS.length - 1)]
      else backoffMs = Math.min(5 * 60_000, 15_000 * 2 ** Math.max(0, attempts - 1))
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

  /**
   * 手动记住的最终兜底:不经过整理模型直接落一篇独立单主题笔记(当前工作区),原句逐字保留。
   * 幂等:同一纪要对应固定笔记 id;已落盘时只补标纪要 done,不重复建。
   */
  async function fallbackManualNote(capture, reason = '') {
    if (disposed || capture?.manual !== true) return false
    if (isWorkspaceDisabled(capture.workspaceId, cfg.disabledWorkspaces)) return false
    const current = store.captures?.get?.(capture.id)
    const eligible = (c) => c !== undefined && c.hidden !== true && (c.status === 'pending' || c.status === 'dead')
    if (!eligible(current)) return false
    const text = String(current.content ?? '')
    if (text.trim() === '') return false
    const noteId = `n_${sha1(`manual:${current.id}`).slice(0, 20)}`
    const existing = store.notes?.get?.(noteId)
    if (existing !== undefined && existing !== null) {
      if (existing.hidden === true || existing.status !== 'active') return false
      if (!(existing.sourceCaptureIds ?? []).includes(current.id)) return false
      let marked = false
      await withMemoryWrite(async () => {
        const cur = store.captures.get(current.id)
        if (!eligible(cur)) return
        await store.captures.update(current.id, (c) => (!eligible(c) ? c : {
          ...c, status: 'done', updatedAt: nowIso(), error: undefined,
        }))
        marked = true
      })
      return marked
    }
    const rawTopic = typeof current.manualTopic === 'string' ? current.manualTopic.trim() : ''
    const firstLine = text.replace(/\r?\n/g, ' ').trim()
    const title = truncateChars(rawTopic !== '' ? rawTopic : (firstLine || '手动记住的事'), 60)
    const scopeNote = '用户明确要求记住的内容(整理未能保住原句,先单独成篇)'
    const chars = Array.from(text)
    const blocks = []
    // 每块 600 字:摘要 600 + 命中详情 600 连同标题/范围仍可放进默认单轮 1500 字预算;
    // 内容再长则分块完整保存原文,以后再由召回按 id 整篇展开。
    for (let offset = 0, index = 0; offset < chars.length; offset += 600, index += 1) {
      blocks.push({ id: `b${index + 1}`, role: index === 0 ? 'summary' : 'detail', text: chars.slice(offset, offset + 600).join('') })
    }
    if (blocks.length === 0) return false
    const now = nowIso()
    const branchNames = mergeBranchNames(current.branchNames)
    const base = {
      id: noteId,
      kind: 'note',
      scope: 'workspace',
      scopeId: current.workspaceId,
      workspaceId: current.workspaceId,
      ...(current.workspaceLabel !== undefined ? { workspaceLabel: current.workspaceLabel } : {}),
      title,
      scopeNote,
      blocks,
      content: composeNoteContent({ title, scopeNote, blocks }),
      topic: title,
      sourceCaptureIds: [current.id],
      ...(branchNames.length > 0 ? { branchNames } : {}),
      revision: 1,
      status: 'active',
      source: 'unknown',
      importance: 6,
      confidence: 0.9,
      eventTime: now,
      createdAt: now,
      updatedAt: now,
      tz: currentTimeZone(),
      evidence: [],
      sessionId: '',
    }
    const vectors = await embedNoteChunks(embedder, base)
    const indexed = Object.keys(vectors).length > 0
    const note = { ...base, ...(indexed ? { vectors, vectorsRevision: 1 } : {}) }
    let created = false
    let persistedNote = null
    await withMemoryWrite(async () => {
      if (disposed) return
      if (isWorkspaceDisabled(current.workspaceId, cfg.disabledWorkspaces)) return
      const cur = store.captures.get(current.id)
      if (!eligible(cur)) return
      if (store.notes.get(noteId) !== undefined) return
      // 与 applyPlan 同一纪律：等待嵌入期间并发重复投递可能给纪要并入新分支，锁内用最新纪要重算。
      const latestBranchNames = mergeBranchNames(cur.branchNames)
      const { branchNames: _staleBranches, ...noteWithoutBranches } = note
      const finalNote = { ...noteWithoutBranches, ...(latestBranchNames.length > 0 ? { branchNames: latestBranchNames } : {}) }
      await store.notes.put(noteId, finalNote)
      await store.captures.update(current.id, (c) => (!eligible(c) ? c : {
        ...c, status: 'done', updatedAt: nowIso(), error: undefined,
      }))
      created = true
      persistedNote = finalNote
    })
    if (created) {
      search?.upsertMemory?.(persistedNote)
      await audit.write('notes-manual-fallback', `手动纪要 ${current.id} 未能按普通整理保住原句${reason !== '' ? `(${truncateChars(reason, 120)})` : ''},已落独立主题笔记 ${noteId}`, current.sessionId)
    }
    return created
  }

  /** 整理失败后对达到上限的手动纪要兜底;返回成功落成独立笔记的条数。 */
  async function fallbackFailedManual(captures, reason, { immediate = false } = {}) {
    let count = 0
    for (const capture of captures) {
      if (capture?.manual !== true) continue
      const cur = store.captures?.get?.(capture.id)
      if (cur === undefined || cur.hidden === true || (cur.status !== 'pending' && cur.status !== 'dead')) continue
      if (!immediate && (cur.attempts ?? 0) < MAX_CAPTURE_ATTEMPTS) continue
      if (await fallbackManualNote(cur, reason)) count += 1
    }
    return count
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
        const coverage = await applyPlan(prepared, { workspaceLabel: remaining[0].workspaceLabel ?? remaining[0].workspaceId })
        const coveredCount = coverage?.coveredIds?.length ?? 0
        const uncoveredCount = coverage?.uncoveredIds?.length ?? 0
        stats.lastRun = { at: nowIso(), ok: true, workspaceId: prepared.workspaceId, captures: coveredCount, notes: prepared.notes.length, archived: prepared.archiveNoteIds.length }
        await audit.write('notes-curation-replayed', `补齐已准备批次 ${prepared.id} 的已覆盖来源纪要 ${coveredCount} 条` + (uncoveredCount > 0 ? `,未覆盖 ${uncoveredCount} 条保留待重试` : ''), '')
        if (uncoveredCount > 0) {
          await audit.write('notes-curation-uncovered', `批次 ${prepared.id} 的整理结果未引用 ${uncoveredCount} 条纪要,保留待重试:${(coverage?.uncoveredIds ?? []).join(',')}`, '')
        }
        return { ok: true, status: 'applied', processed: coveredCount, notes: prepared.notes.length, archived: prepared.archiveNoteIds.length, replayed: true, ...(uncoveredCount > 0 ? { uncovered: uncoveredCount } : {}) }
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
          await markFailure(remaining, error?.message ?? String(error), {
            config: error?.configError === true || isRouteConfigError(code),
            prepared,
          })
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
    const existingBatch = store.noteBatches?.get(batchId) ?? null
    // 只有 prepared 批次可续跑;同 id 的 applied 记录只是历史,不能拿来重复套用而不调用模型。
    let plan = existingBatch?.status === 'prepared' ? existingBatch : null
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
          const fallbackCount = await fallbackFailedManual(fresh, error.message, { immediate: true })
          const remaining = fresh.filter((capture) => store.captures.get(capture.id)?.status === 'pending')
          if (remaining.length > 0) await markFailure(remaining, error.message, { config: true })
          await audit.write('notes-curation-deferred', `整理模型不可用:${route?.error ?? '未配置'}`, '')
          if (fallbackCount > 0) {
            stats.lastRun = { at: nowIso(), ok: true, workspaceId, captures: fallbackCount, notes: fallbackCount, archived: 0, fallback: true }
            return { ok: true, status: 'applied', processed: fallbackCount, notes: fallbackCount, fallback: true }
          }
          return { ok: false, status: 'model-unavailable', reason: error.message, processed: 0 }
        }
        const canWriteGlobal = !isPrivateWorkspace(workspaceId, cfg.privateWorkspaces)
        const noteBudget = Math.max(4000, Math.floor(Math.min(Number(cfg.extractMaxInputChars) || 65536, 32000) * 0.5))
        const promptRotation = {}
        const existingNotes = boundNotesForPrompt(notesOfWorkspace(workspaceId, canWriteGlobal), noteBudget, {
          captures: fresh,
          rotationCursor: currentRotationCursor(workspaceId),
          state: promptRotation,
        })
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
        if (typeof promptRotation.nextCursorId === 'string' && promptRotation.nextCursorId !== '') {
          // 随批次持久化下一轮轮转起点:只有本批真正应用后才成为新的轮转游标。
          plan = { ...plan, rotationCursor: promptRotation.nextCursorId }
        }
        const missingManual = missingManualCaptures(plan, fresh)
        if (missingManual.length > 0) {
          throw manualGuardError(`整理结果没有逐字保留手动记住的原句(纪要 ${missingManual.map((c) => c.id).join(',')})`)
        }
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
      const coverage = await applyPlan(plan, { workspaceLabel: picked.workspaceLabel })
      const coveredCount = coverage?.coveredIds?.length ?? 0
      const uncoveredCount = coverage?.uncoveredIds?.length ?? 0
      stats.lastRun = { at: nowIso(), ok: true, workspaceId, captures: coveredCount, notes: plan.notes.length, archived: plan.archiveNoteIds.length }
      try {
        await stageRuleCandidates({ store, cfg, audit, logger, nowMs: Date.now() })
      } catch (error) {
        logger?.info?.(`memory: 律法候选汇总失败(笔记已落盘,不影响整理结果): ${error?.message ?? error}`)
      }
      await audit.write('notes-curated', `整理完成:新建/更新 ${plan.notes.length} 篇笔记,归档 ${plan.archiveNoteIds.length} 篇,已覆盖来源纪要 ${coveredCount} 条` + (uncoveredCount > 0 ? `,未覆盖 ${uncoveredCount} 条保留待重试` : ''), '')
      if (uncoveredCount > 0) {
        await audit.write('notes-curation-uncovered', `批次 ${plan.id} 的整理结果未引用 ${uncoveredCount} 条纪要,保留待重试:${(coverage?.uncoveredIds ?? []).join(',')}`, '')
      }
      usage?.recordCounters?.({ 'curation.runs': 1 })
      return { ok: true, status: 'applied', processed: coveredCount, notes: plan.notes.length, archived: plan.archiveNoteIds.length, ...(uncoveredCount > 0 ? { uncovered: uncoveredCount } : {}) }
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
      const config = error?.configError === true || isRouteConfigError(code)
      const manualGuard = code === 'MANUAL_GUARD'
      // 模型调用本身的临时失败(超时/限流/5xx/空输出等)只退避,不耗尽成 dead;
      // 配置类错误不涨重试;非法计划与写入冲突仍是有限重试后 dead。
      const transient = !config && !conflict && !manualGuard && error?.name === 'NotesModelError'
      await markFailure(pendingForFailure, message, { config, transient, prepared: conflict || manualGuard ? null : plan })
      stats.lastRun = { at: nowIso(), ok: false, workspaceId, reason: message }
      await audit.write('notes-curation-failed', `整理失败:${truncateChars(message, 200)}`, '')
      logger?.info?.(`memory: 整理失败: ${message}`)
      const fallbackCount = await fallbackFailedManual(pendingForFailure, message, { immediate: config })
      if (fallbackCount > 0) {
        stats.lastRun = { at: nowIso(), ok: true, workspaceId, captures: fallbackCount, notes: fallbackCount, archived: 0, fallback: true }
        return { ok: true, status: 'applied', processed: fallbackCount, notes: fallbackCount, fallback: true }
      }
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

  /** 手动记住入队后的入口:正常自动整理启用则立刻触发;自动整理关闭时直接落独立兜底笔记。 */
  async function acceptManual(captureId) {
    if (disposed) return false
    const cap = store.captures?.get?.(captureId)
    if (cap === undefined || cap.hidden === true) return false
    if (cfg.curation?.enabled === false) {
      return (await fallbackManualNote(cap, '自动整理已关闭')) ? 'fallback' : false
    }
    try {
      request(0)
    } catch {
      // 定时器异常不阻碍纪要落盘,周期整理或重启续跑。
    }
    return 'queued'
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

  return { request, start, runNow, reembedMissing, dispose, stats: statsSnapshot, acceptManual }
}
