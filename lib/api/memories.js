/**
 * 记忆页「记忆」页签动作:主题笔记/热缓冲列表与详情 / 工作区选择器 / 召回试验台 /
 * owner 搜索 / 笔记归档、恢复、彻底隐藏 / 审计。旧式事件/未决及暂存确认/拒绝/敏感标记
 * 已随旧记忆通道退役;律法与 SOUL 提议仍各有专用通道。
 * 依赖由 `registerApi` 统一传入;这里只做入参校验与响应装配,状态变更与级联走 `lib/ops.js`。
 */
import { detectInjection, detectSecret, makeExcerpt, normalizeForMatch, tokenize } from '../text.js'
import { bestEffort, parseTimeReference, truncateChars } from '../util.js'
import { isPrivateWorkspace, isWorkspaceDisabled, normalizeBranchName, normalizeBranchNames, normalizeWorkspacePath } from '../workspace.js'
import { renderNoteHit } from '../notes-render.js'
import { budgetAdmission, INJECT_WRAPPER_HEADER } from '../admission.js'
import { createAccumulator, TIME_LEGEND_LINE } from '../inject-assemble.js'
import { renderHit } from '../inject-render.js'
import { isRetiredMemoryRecord, isSoulProposalRecord, redactRetiredAudit, retiredAuditIds } from '../retired.js'
import { asText, rowOf } from './shared.js'

/** 诊断分数保留 4 位小数(与检索诊断/eval 同口径)。 */
const round4 = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.round(n * 10_000) / 10_000 : 0
}

/** 新版主题笔记:记忆页只服务工作区笔记;全局“关于用户”笔记走各自页签/noteList。 */
const isWorkspaceNote = (record) => record?.kind === 'note' && record.scope === 'workspace'
const sourceCaptureIdsOf = (note) => Array.isArray(note?.sourceCaptureIds)
  ? note.sourceCaptureIds.filter((id) => typeof id === 'string' && id !== '')
  : []

/**
 * 记忆页主题笔记行(展示标题/范围/正文/更新时间/来源/版本)。
 * 只读展示;hidden 笔记不经过这里(调用方先排除)。全局笔记仍可由 owner 搜索返回,
 * 标 scope:'global';记忆页 list/detail 只收 workspace scope。
 */
function noteConsoleRow(note, store, cfg) {
  const sourceCaptureIds = sourceCaptureIdsOf(note)
  const sourceWorkspaces = []
  const seen = new Set()
  for (const captureId of sourceCaptureIds) {
    let capture
    try {
      capture = store?.captures?.get?.(captureId)
    } catch {
      // 单条来源纪要读不到时只少一个来源工作区,不让详情/列表失败
      capture = undefined
    }
    const id = asText(capture?.workspaceId)
    if (id === '' || seen.has(id)) continue
    seen.add(id)
    sourceWorkspaces.push({ id, label: asText(capture?.workspaceLabel) || id })
  }
  const scope = note.scope === 'global' ? 'global' : 'workspace'
  const workspaceId = asText(note.workspaceId ?? note.scopeId)
  const workspaceLabel = asText(note.workspaceLabel) || workspaceId
  const revision = Number(note.revision)
  const branchNames = normalizeBranchNames(note.branchNames)
  return {
    id: asText(note.id),
    kind: 'note',
    scope,
    title: asText(note.title),
    scopeNote: asText(note.scopeNote),
    content: typeof note.content === 'string' ? note.content : '',
    blocks: Array.isArray(note.blocks)
      ? note.blocks.map((block) => ({ id: asText(block?.id), role: asText(block?.role), text: asText(block?.text) }))
      : [],
    status: note.status === 'archived' ? 'archived' : 'active',
    revision: Number.isFinite(revision) ? revision : 0,
    source: asText(note.source) || 'unknown',
    confirmedByUser: note.confirmedByUser === true,
    topic: asText(note.topic ?? note.title),
    importance: note.importance,
    sensitive: note.sensitive === true,
    hidden: false,
    workspaceId,
    workspaceLabel,
    private: scope === 'workspace' && isPrivateWorkspace(workspaceId, cfg.privateWorkspaces),
    eventTime: asText(note.eventTime) || asText(note.updatedAt) || asText(note.createdAt),
    createdAt: asText(note.createdAt),
    updatedAt: asText(note.updatedAt) || asText(note.createdAt),
    archiveReason: asText(note.archiveReason),
    sourceCaptureIds,
    sourceWorkspaces,
    ...(branchNames.length > 0 ? { branchNames } : {}),
  }
}

/**
 * 律法常驻预算的只读预演:必须与 `lib/sections.js` 的 registerRules().renderText()
 * 同一算法(新→旧、跳过空正文、再拦注入/密钥特征、"- " 前缀计入预算、只用行字符数)。
 * 这里只算"谁真正进入常驻",不写审计/计数,不改变实际渲染。
 */
function planRuleResidency(cfg, records) {
  const budget = Number(cfg?.curation?.ruleBudgetChars)
  const limit = Number.isFinite(budget) && budget > 0 ? budget : 600
  const privateWorkspaces = Array.isArray(cfg?.privateWorkspaces) ? cfg.privateWorkspaces : []
  const disabledWorkspaces = Array.isArray(cfg?.disabledWorkspaces) ? cfg.disabledWorkspaces : []
  const active = records
    .filter((record) => record?.kind === 'rule' && record.status === 'active' && record.hidden !== true)
    // 与 sections.js registerRules().activeRules() 同一读时过滤:隐私/停用工作区的 active 律法
    // 不进常驻段,预算预演也不把它们算作常驻(否则「律法」页统计与真实注入漂移)。
    .filter((record) => !isPrivateWorkspace(record.workspaceId, privateWorkspaces)
      && !isWorkspaceDisabled(record.workspaceId, disabledWorkspaces))
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
  const enabled = cfg?.rulesEnabled !== false
  if (!enabled) {
    // 常驻注入关闭:规则记录与生效状态保留,但没有任何一条实际注入;预算页如实显示关闭,
    // 不能继续把行标成"每轮常驻",也不能让它们看起来像"超出预算"。
    return {
      residentIds: new Set(),
      ruleBudget: {
        enabled,
        limit,
        used: 0,
        residentCount: 0,
        totalActive: active.length,
        overflowCount: 0,
      },
    }
  }
  const residentIds = new Set()
  let used = 0
  let overflowCount = 0
  for (const record of active) {
    const body = String(record.content ?? '').trim()
    if (body === '') continue
    if (detectInjection(body) || detectSecret(body)) continue
    const line = `- ${body}`
    if (used + line.length > limit) {
      overflowCount += 1
      continue
    }
    used += line.length
    residentIds.add(asText(record.id))
  }
  return {
    residentIds,
    ruleBudget: {
      enabled,
      limit,
      used,
      residentCount: residentIds.size,
      totalActive: active.length,
      overflowCount,
    },
  }
}

/** 系数明细也做 4 位收敛,避免把浮点尾巴送进浏览器。 */
function roundParts(parts) {
  if (parts === null || typeof parts !== 'object') return {}
  const out = {}
  for (const [key, value] of Object.entries(parts)) out[key] = typeof value === 'number' ? round4(value) : value
  return out
}

/**
 * 详情页的向量信息(0.7.0,§5):一条记录可能同时存着多个模型的向量,
 * 「一个 embeddingModel + 一个 chunkCount」已经说不清「哪个模型的向量能用」。
 *
 * 所以这里报告**结构事实**(有哪些模型的键、每个模型多少段),并在拿得到当前模型时额外回答
 * 「当前模型有没有向量」。不下发向量本体(体积);拿不到 embedder 时 `current: null`,
 * 不猜当前模型——猜错比留白更误导(面板上会显示"这个模型有向量",实际检索根本用不上)。
 *
 * @param record - L2 记忆或 L0 条目
 * @param currentModel - `embedder.model`;拿不到时传 undefined
 */
function vectorsSummaryOf(record, currentModel) {
  const vectors = record !== null && typeof record === 'object'
    && record.vectors !== null && typeof record.vectors === 'object'
    ? record.vectors
    : {}
  const models = []
  for (const [model, group] of Object.entries(vectors)) {
    if (group === null || typeof group !== 'object') continue
    models.push({
      model,
      dim: Number.isInteger(group.dim) ? group.dim : null,
      chunks: Array.isArray(group.chunks) ? group.chunks.length : 0,
      at: typeof group.at === 'string' ? group.at : '',
    })
  }
  const current = typeof currentModel === 'string' && currentModel !== '' ? currentModel : null
  const hit = current === null ? undefined : models.find((row) => row.model === current)
  const totalChunks = models.reduce((sum, row) => sum + row.chunks, 0)
  return {
    // 浏览器「向量」一格仍读这两个旧字段:embeddingModel 现在指"当前模型"。
    // chunkCount 有当前模型时指"当前模型有几段"(检索真正能用的段数);拿不到当前模型时
    // 退回"所有模型合计段数"——这是结构事实,不是猜一个当前模型。两种情况都写清在 `vectors` 里。
    embeddingModel: current ?? undefined,
    chunkCount: current === null ? totalChunks : (hit?.chunks ?? 0),
    vectors: { current, currentHasVectors: hit !== undefined, count: models.length, models },
  }
}

export function createMemoriesHandlers({ ctx, cfg, rankCfg, store, search, audit, logger, ops, embedder, curation }) {
  /**
   * 列表(v1.15 扩展):状态/类型/工作区/关键词筛选 + 排序 + facets。
   * facets 在"关键词收窄之后、状态/类型/工作区筛选之前"统计——筛选条上的计数跟着搜索走,
   * 但不被自己的筛选条件清零(否则点进"暂存"后其它状态计数全没了)。
   */
  function list(payload) {
    // scope:memory=只收工作区主题笔记;rule=只收行为律法。旧事件/未决已退役,不再可列。
    const scope = asText(payload.scope)
    if (scope !== '' && scope !== 'memory' && scope !== 'rule') {
      return { ok: false, code: 'invalid-scope', error: '不支持的 scope:仅支持 memory(主题笔记)或 rule(律法)' }
    }
    const status = asText(payload.status)
    const kind = scope === 'rule' ? 'rule' : asText(payload.kind)
    const workspaceId = asText(payload.workspaceId)
    const topic = asText(payload.topic)
    const query = normalizeForMatch(asText(payload.query))
    const sort = ['new', 'old', 'importance'].includes(asText(payload.sort)) ? asText(payload.sort) : 'new'
    const offset = Math.max(0, Number(payload.offset) || 0)
    const limit = Math.min(200, Math.max(1, Number(payload.limit) || 50))
    // 共享旧表只保留仍生效的控制类记录(律法候选/已生效律法、SOUL 提议);历史事件/未决永不列出。
    const controlRecords = [...store.memories.entries()].map(([, m]) => m)
      .filter((m) => !isRetiredMemoryRecord(m) && m.hidden !== true)
    const workspaceNotes = [...(store.notes?.entries?.() ?? [])]
      .map(([, n]) => n)
      .filter((n) => isWorkspaceNote(n) && n.hidden !== true)
    let rows
    if (scope === 'memory') rows = workspaceNotes
    else if (scope === 'rule') rows = controlRecords.filter((m) => m.kind === 'rule')
    else rows = [...controlRecords, ...workspaceNotes]
    if (query !== '') {
      rows = rows.filter((m) => normalizeForMatch(m.content).includes(query)
        || normalizeForMatch(m.entity).includes(query)
        || normalizeForMatch(m.id).includes(query)
        || (m.kind === 'note' && (
          normalizeForMatch(m.title).includes(query)
          || normalizeForMatch(m.scopeNote).includes(query)
          || normalizeForMatch(m.workspaceLabel).includes(query)
          || normalizeForMatch(m.topic).includes(query)
        )))
    }
    if (topic !== '') rows = rows.filter((m) => asText(m.topic) === topic)
    const kindCounts = { rule: 0, soul: 0 }
    if (rows.some((m) => m.kind === 'note')) kindCounts.note = 0
    const facets = { status: { active: 0, staged: 0, archived: 0 }, kinds: kindCounts, workspaces: [] }
    const byWorkspace = new Map()
    for (const m of rows) {
      if (facets.status[m.status] !== undefined) facets.status[m.status] += 1
      if (facets.kinds[m.kind] !== undefined) facets.kinds[m.kind] += 1
      const wid = asText(m.workspaceId)
      if (wid !== '') {
        const row = byWorkspace.get(wid) ?? { id: wid, label: asText(m.workspaceLabel) || wid, count: 0 }
        row.count += 1
        byWorkspace.set(wid, row)
      }
    }
    facets.workspaces = [...byWorkspace.values()].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
    if (status === 'active' || status === 'staged' || status === 'archived') rows = rows.filter((m) => m.status === status)
    // 空 = 不限;非空按 kind 精确过滤(含已退役的 event/pending:自然得到 0 行,不回落成不限)。
    if (kind !== '') rows = rows.filter((m) => m.kind === kind)
    if (workspaceId !== '') rows = rows.filter((m) => asText(m.workspaceId) === workspaceId)
    const sortTimeOf = (m) => (m.kind === 'note' ? asText(m.updatedAt) || asText(m.createdAt) : asText(m.createdAt))
    if (sort === 'old') rows.sort((a, b) => (sortTimeOf(a) < sortTimeOf(b) ? -1 : 1))
    else if (sort === 'importance') rows.sort((a, b) => ((Number(b.importance) || 0) - (Number(a.importance) || 0)) || (a.createdAt < b.createdAt ? 1 : -1))
    else rows.sort((a, b) => (sortTimeOf(a) < sortTimeOf(b) ? 1 : sortTimeOf(a) > sortTimeOf(b) ? -1 : asText(b.id).localeCompare(asText(a.id))))
    const total = rows.length
    const isRuleQuery = scope === 'rule' || (scope === '' && kind === 'rule')
    const mapped = rows.slice(offset, offset + limit).map((m) => (m.kind === 'note' ? noteConsoleRow(m, store, cfg) : rowOf(m, cfg)))
    if (!isRuleQuery) return { ok: true, total, rows: mapped, facets }
    const { residentIds, ruleBudget } = planRuleResidency(cfg, controlRecords)
    for (const row of mapped) row.resident = residentIds.has(asText(row.id))
    return { ok: true, total, rows: mapped, facets, ruleBudget }
  }

  /**
   * 只读 L0 热缓冲列表(刚说过的话):仅 store.hotbuffer、排除 hidden、按 createdAt 倒序。
   * 不经过检索/向量/后台提炼,不写任何表;详情继续用 detail(hb_… 只读)。
   * excerpt 最长 160 字符,正文全文只在详情接口给。
   */
  function hotList(payload) {
    const query = normalizeForMatch(asText(payload?.query))
    const workspaceId = asText(payload?.workspaceId)
    let sinceMs = null
    const rawSince = payload?.since
    if (rawSince !== undefined && rawSince !== null && rawSince !== '') {
      if (typeof rawSince !== 'string' || !Number.isFinite(Date.parse(rawSince))) {
        return { ok: false, code: 'invalid-since', error: 'since 必须是可解析的 ISO 时间字符串。' }
      }
      sinceMs = Date.parse(rawSince)
    }
    const offset = Math.max(0, Math.trunc(Number(payload?.offset) || 0))
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(payload?.limit) || 20)))
    let rows = [...(store.hotbuffer?.entries?.() ?? [])]
      .map(([, entry]) => entry)
      .filter((entry) => entry?.hidden !== true)
    if (workspaceId !== '') rows = rows.filter((entry) => asText(entry.workspaceId) === workspaceId)
    if (sinceMs !== null) {
      rows = rows.filter((entry) => {
        const ms = Date.parse(asText(entry.createdAt))
        return Number.isFinite(ms) && ms >= sinceMs
      })
    }
    if (query !== '') rows = rows.filter((entry) => normalizeForMatch(entry.content).includes(query))
    rows.sort((a, b) => {
      const at = asText(a.createdAt)
      const bt = asText(b.createdAt)
      if (at === bt) return asText(a.id).localeCompare(asText(b.id))
      return at < bt ? 1 : -1
    })
    const total = rows.length
    const page = rows.slice(offset, offset + limit).map((entry) => ({
      id: asText(entry.id),
      excerpt: truncateChars(typeof entry.content === 'string' ? entry.content : '', 160),
      workspaceId: asText(entry.workspaceId),
      workspaceLabel: asText(entry.workspaceLabel) || asText(entry.workspaceId),
      sessionId: asText(entry.sessionId),
      turn: typeof entry.turn === 'number' && Number.isFinite(entry.turn) ? entry.turn : null,
      createdAt: asText(entry.createdAt),
      digested: entry.digested === true,
      sensitive: entry.sensitive === true,
      ...(normalizeBranchName(entry.branchName) !== undefined ? { branchName: normalizeBranchName(entry.branchName) } : {}),
    }))
    return { ok: true, total, rows: page }
  }

  /**
   * 单条详情(v1.15):浏览页点行进入详情时按需拉取,避免列表行携带全文与重字段。
   * R1a:补来源追溯(`sessionId` / `sourceRange`);`hb_…` 临时原文缓存也支持**只读**详情。
   */
  function detail(payload) {
    const id = asText(payload.id)
    const note = store.notes?.get?.(id)
    // 主题笔记详情:只服务工作区笔记(全局走【关于用户】);hidden 全域不可见,不因按 id 查询复活。
    if (note !== undefined) {
      if (note.hidden === true) return { ok: false, error: '记忆不存在' }
      if (!isWorkspaceNote(note)) {
        return { ok: false, code: 'use-about-channel', error: '全局主题笔记请在「关于用户」页签查看' }
      }
      return {
        ok: true,
        row: {
          ...noteConsoleRow(note, store, cfg),
          filePaths: [],
          confidence: note.confidence,
          suspect: note.suspect === true,
          ...vectorsSummaryOf(note, embedder?.model),
          // 笔记的来源是整篇级 sourceCaptureIds;不是单会话 sourceRange,展开时按来源纪要逐条回查。
          sessionId: '',
          sourceRange: null,
          sourceExpandable: sourceCaptureIdsOf(note).length > 0,
        },
      }
    }
    const memory = store.memories.get(id)
    // 旧式事件/未决已退役:即使历史行仍在存储里,按 id 也不能读回正文或当成可用记录。
    // hidden 同理,详情不得成为后门。
    if (memory !== undefined && (memory.hidden === true || isRetiredMemoryRecord(memory))) {
      return { ok: false, error: '记忆不存在' }
    }
    if (memory !== undefined) {
      return {
        ok: true,
        row: {
          ...rowOf(memory, cfg),
          filePaths: Array.isArray(memory.filePaths) ? memory.filePaths : [],
          confidence: memory.confidence,
          anchorRoot: memory.anchorRoot,
          suspect: memory.suspect === true,
          // 0.7.0:向量按模型分组,这里报告"当前模型是哪个、它有没有向量、一共存了几种模型"。
          ...vectorsSummaryOf(memory, embedder?.model),
          sessionId: '',
          sourceRange: null,
          sourceExpandable: false,
        },
      }
    }
    const hot = store.hotbuffer.get(id)
    if (hot !== undefined && hot.hidden === true) return { ok: false, error: '记忆不存在' }
    if (hot !== undefined) {
      const sourceRange = Number.isFinite(hot.startSeq) && Number.isFinite(hot.endSeq)
        ? { startSeq: hot.startSeq, endSeq: hot.endSeq }
        : null
      return {
        ok: true,
        row: {
          id: hot.id,
          content: hot.content,
          // §16.15:L0 是热缓冲原文,展示成 'hot' 而不是伪装成某个 kind(只影响展示,不写库)。
          kind: 'hot',
          status: 'hot',
          readOnly: true,
          hidden: hot.hidden === true,
          sensitive: hot.sensitive === true,
          workspaceId: hot.workspaceId,
          workspaceLabel: hot.workspaceLabel ?? hot.workspaceId,
          sessionId: asText(hot.sessionId),
          sourceRange,
          sourceExpandable: asText(hot.sessionId) !== '' && sourceRange !== null,
          turn: Number.isFinite(hot.turn) ? hot.turn : undefined,
          ...(normalizeBranchName(hot.branchName) !== undefined ? { branchName: normalizeBranchName(hot.branchName) } : {}),
          eventTime: hot.eventTime ?? hot.createdAt,
          createdAt: hot.createdAt,
          filePaths: [],
          // L0 也会补向量(§5),旧实现这里恒报 0——按同一套结构如实报告,免得面板说"没向量"。
          ...vectorsSummaryOf(hot, embedder?.model),
        },
      }
    }
    return { ok: false, error: '记忆不存在' }
  }

  /**
   * 工作区选择器(v1.16):三源合并,任一源为空都不该让选择器空着——
   *  ① **DSH 工作区注册表**(0.2.x–0.4.x `ctx.workspaceRegistry`):用户"那么多工作区"的真相源。
   *     即使记忆管道还没处理过任何回合(全新安装/刚清空数据),注册表里的工作区也应可见;
   *     0.4.0-alpha.1 起 Workspace 实体不再带 `path`,主目录改由
   *     `registry.environments.mainDirectory(workspace.defaultEnvironmentId)` 解析;
   *     旧宿主(≤0.3.x)仍读实体上的 `path`,两边最终都落到同一个“路径”行 id。
   *  ② `global.seenWorkspaces`:插件处理过回合的工作区(含已停用的,否则停用后再也回不来);
   *  ③ 记忆池里的 `workspaceId`:历史数据兜底。
   * 行 id 用**路径**(`disabledWorkspaces` 的写入口径就是路径前缀),label 优先注册表标题。
   * 注册表只读;服务缺席/读取失败时安静跳过(选择器退回 ②③,不影响其它数据)。
   */
  function workspaces() {
    const byKey = new Map()
    const asNumber = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
    const addRow = (id, patch) => {
      const key = normalizeWorkspacePath(id)
      if (key === '') return undefined
      const existing = byKey.get(key)
      if (existing !== undefined) return existing
      const row = { id, label: id, count: 0, lastSeenMs: 0, ...patch }
      byKey.set(key, row)
      return row
    }

    // ① DSH 工作区注册表:先放,保住用户熟悉的名字与顺序
    const registry = ctx.get('workspaceRegistry')
    const registryEnvironments = registry?.environments
    /** 读取一个注册表工作区的主目录:0.4+ 从默认环境解析,旧宿主退回实体自带的 path。 */
    const registryDirectoryOf = (workspace) => {
      const environmentId = asText(workspace?.defaultEnvironmentId)
      if (environmentId !== '' && typeof registryEnvironments?.mainDirectory === 'function') {
        try {
          const directory = asText(registryEnvironments.mainDirectory(environmentId))
          if (directory !== '') return directory
        } catch (error) {
          logger?.info?.(`memory: 读取 DSH 工作区主目录失败(已跳过该工作区): ${error?.message ?? error}`)
          return ''
        }
      }
      return asText(workspace?.path)
    }
    if (registry !== undefined && typeof registry.list === 'function') {
      let list = []
      try {
        list = registry.list()
      } catch (error) {
        logger.info(`memory: 读取 DSH 工作区注册表失败(选择器退回已见工作区): ${error?.message ?? error}`)
      }
      let order = 0
      for (const workspace of Array.isArray(list) ? list : []) {
        const path = registryDirectoryOf(workspace)
        if (path === '') continue
        addRow(path, {
          label: asText(workspace?.title) || path,
          order: order++,
          source: 'dsh',
        })
      }
    }

    // ② 见过的工作区:已存在的行只补 label/时间,不覆盖注册表标题
    const seen = store.global.get()?.seenWorkspaces
    if (Array.isArray(seen)) {
      for (const item of seen) {
        if (item === null || typeof item !== 'object' || typeof item.id !== 'string' || item.id === '') continue
        const row = addRow(item.id, {
          label: typeof item.label === 'string' && item.label !== '' ? item.label : item.id,
          lastSeenMs: asNumber(item.lastSeenMs),
          source: 'seen',
        })
        if (row === undefined) continue
        row.lastSeenMs = Math.max(asNumber(row.lastSeenMs), asNumber(item.lastSeenMs))
        if (row.source !== 'dsh' && typeof item.label === 'string' && item.label !== '') row.label = item.label
      }
    }

    // ③ 记忆池兜底:精确条数;注册表行还要把子路径(monorepo 二级籍贯)算进同一行
    const exact = new Map()
    const coveredByPrefix = (key) => [...byKey.keys()].some((other) => other !== key && key.startsWith(`${other}/`))
    for (const [, record] of store.memories.entries()) {
      // 旧式事件/未决已退役:即使历史行还在,也不出现在工作区计数/名称兜底里。
      if (record.hidden === true || record.status === 'archived' || isRetiredMemoryRecord(record)) continue
      const id = record.workspaceId
      if (typeof id !== 'string' || id === '') continue
      const key = normalizeWorkspacePath(id)
      exact.set(key, (exact.get(key) ?? 0) + 1)
      // 子路径已被某个已存在的行(注册表根)覆盖 → 不再单列一行,计数在下面并进根行
      if (coveredByPrefix(key)) continue
      addRow(id, {
        label: typeof record.workspaceLabel === 'string' && record.workspaceLabel !== '' ? record.workspaceLabel : id,
        source: 'memory',
      })
    }
    // 现行工作区主题笔记(含归档)也算同一个工作区来源,历史事件不再参与。
    for (const [, note] of store.notes?.entries?.() ?? []) {
      if (!isWorkspaceNote(note) || note.hidden === true) continue
      const id = note.workspaceId
      if (typeof id !== 'string' || id === '') continue
      const key = normalizeWorkspacePath(id)
      exact.set(key, (exact.get(key) ?? 0) + 1)
      if (coveredByPrefix(key)) continue
      addRow(id, {
        label: typeof note.workspaceLabel === 'string' && note.workspaceLabel !== '' ? note.workspaceLabel : id,
        source: 'memory',
      })
    }
    for (const row of byKey.values()) {
      const key = normalizeWorkspacePath(row.id)
      let count = exact.get(key) ?? 0
      // 子路径归属:注册表行(仓库根)把 `root/sub` 的记忆一起计数,与 isWorkspaceDisabled 口径一致
      for (const [memoryKey, n] of exact) {
        if (memoryKey !== key && memoryKey.startsWith(`${key}/`)) count += n
      }
      row.count = Math.max(row.count, count)
    }

    const rows = [...byKey.values()]
      .map((row) => ({ ...row, disabled: isWorkspaceDisabled(row.id, cfg.disabledWorkspaces) }))
      .sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9)
        || b.count - a.count
        || b.lastSeenMs - a.lastSeenMs
        || a.id.localeCompare(b.id))
    return { ok: true, workspaces: rows }
  }

  /**
   * 召回试验台(v1.15→2026-12-21):用**注入路径**跑一次检索并返回完整诊断(embedding 候选/重排分/唯一门槛/注入预览)。
   * 只读:不写记忆、不改状态;检索引数与渲染/预算口径对齐 inject.js 当前逻辑(§16.11.1):
   *  - 无时间窗时第一遍同工作区优先(workspaceOnly);第一遍可注入集合为空且未被重排
   *    阈值整题拦截(reuse.injectGate.blocked)时回退全池(第二遍,coldStartTighten:false,
   *    两遍共用同一查询向量缓存 reuse;只读多一次诊断调用);
   *  - 解析时间指代(parseTimeReference):有时间窗时传 timeWindowLane,跳过同域优先与回退;
   *  - 只渲染主题笔记(renderNoteHit)与 L0 热缓冲(renderHit);旧式事件/未决即使混入诊断
   *    结果也标 previewSkip='retired-kind',绝不进入 preview.lines。两类都走同一个 budgetAdmission,
   *    逐条标 included / previewSkip,preview.lines 只收 included 的行。
   * 近似边界(诊断没有真实会话状态,且只读不产生副作用):
   *  - 会话已用字符 usedChars 从 0 起、已注入 id 集合为空;跨轮去重/会话预算只能按"本轮从零开始"预演;
   *  - 不读当前会话最近消息/上一轮用户文本:不拼 R22 上下文,当前会话 id 视为空;
   *  - 不写回任何状态;不模拟 inlineBudgetMs 超时。
   */
  async function recallPreview(payload) {
    const query = asText(payload.query)
    const queryText = query.trim()
    if (queryText === '') return { ok: false, error: 'missing query' }
    const workspaceId = asText(payload.workspaceId)
    const limit = Math.min(20, Math.max(1, Number(payload.limit) || cfg.injectMaxItems))
    const nowMs = Date.now()
    const current = { workspaceId, sessionId: '' }
    const queryTokens = tokenize(queryText)
    const timeWindow = parseTimeReference(queryText, nowMs)
    const queryReuse = {}
    const searchRequest = {
      query: queryText,
      intentQuery: queryText,
      nowMs,
      current,
      purpose: 'inject',
      includeArchived: false,
      limit,
      reuse: queryReuse,
      budgetStartedAt: nowMs,
      excludeIds: new Set(),
    }
    const unavailablePreview = (result) => {
      const un = result?.unavailable
      let reason = typeof un?.reason === 'string' && un.reason.trim() !== '' ? un.reason.trim() : ''
      if (reason === '') {
        try {
          reason = typeof search?.lastFailure === 'function' ? String(search.lastFailure() ?? '').trim() : ''
        } catch {
          // 最近失败原因只是诊断补充;探针异常时退回通用不可用文案。
          reason = ''
        }
      }
      return {
        ok: false,
        error: `记忆检索不可用${reason !== '' ? `:${reason}` : ''}。语义检索必须有 embedding 和本地重排模型;本轮不会回退余弦或字面匹配。`,
        ...(un === undefined ? {} : { unavailable: un }),
      }
    }
    const firstResult = await search.diagnose({
      ...searchRequest,
      ...(timeWindow !== null ? { timeWindowLane: timeWindow } : { workspaceOnly: true }),
    })
    if (firstResult === null || firstResult.unavailable !== undefined) return unavailablePreview(firstResult)
    const acc = createAccumulator()
    const lines = []
    const rows = []
    const rowIds = new Set()
    const includedIds = new Set()
    /** 片段裁剪:正常走 search.excerptFor;替身缺方法时按同规则兜底。 */
    const excerptFor = (hit, tokens) => {
      if (typeof search?.excerptFor === 'function') return search.excerptFor(hit, tokens)
      if (typeof hit?.hitChunkText === 'string' && (hit?.hitChunkCount ?? 0) > 1) return hit.hitChunkText
      const body = typeof hit?.record?.content === 'string' ? hit.record.content : ''
      if (body.length <= cfg.excerptChars) return body
      return makeExcerpt(body, tokens, cfg.excerptChars)
    }
    const renderSearch = { excerptFor }
    /**
     * 只读预演自动注入:只接受主题笔记与 L0 热缓冲,旧式事件/未决即使混进结果也标
     * previewSkip='retired-kind' 且绝不进入 preview.lines。不写 store/会话状态。
     */
    const absorb = (result) => {
      for (const hit of Array.isArray(result?.hits) ? result.hits : []) {
        if (hit === null || typeof hit !== 'object') continue
        if (hit.record?.hidden === true) continue
        const id = asText(hit.id)
        if (id === '' || rowIds.has(id)) continue
        rowIds.add(id)
        const isNote = hit.ref === 'mem' && hit.record?.kind === 'note'
          && hit.record?.status === 'active'
        const isHot = hit.ref === 'hot'
        // 即使检索替身/旧索引混入退役事件、未决、律法或 SOUL 提议,也不下发其行、id 或正文。
        if (!isNote && !isHot) continue
        const hotSourceBranch = normalizeBranchName(hit.record?.branchName)
        const baseRow = {
          ...(isNote
            ? noteConsoleRow(hit.record, store, cfg)
            : { ...rowOf(hit.record, cfg), ...(isHot && hotSourceBranch !== undefined ? { branchName: hotSourceBranch } : {}) }),
          score: round4(hit.score),
          relevance: round4(hit.relevance),
          parts: roundParts(hit.parts),
          cos: Number(result?.cos?.[hit.id]) || 0,
          lanes: { vector: Array.isArray(result?.vectorIds) && result.vectorIds.includes(hit.id) },
          chunk: hit.hitChunkText ?? null,
        }
        let skip = null
        let notePreview
        // 与真实注入同一账法：首行前的换行已在累加器初始 used，多行时后续每行另计行间换行。
        const lineOverhead = acc.lines.length > 0 ? 1 : 0
        if (isNote) {
          const remainingForNote = Math.min(cfg.injectMaxChars - acc.used, cfg.sessionInjectMaxChars) - 2 - lineOverhead
          const rendered = renderNoteHit(hit, {
            fullMaxChars: cfg.excerptChars >= 800 ? cfg.excerptChars : 800,
            maxChars: remainingForNote,
          })
          if (includedIds.has(hit.id)) {
            skip = 'already-injected'
          } else {
            const reason = budgetAdmission(hit, {
              used: acc.used,
              addition: rendered.text.length + 2 + lineOverhead,
              usedChars: 0,
              injectMaxChars: cfg.injectMaxChars,
              sessionInjectMaxChars: cfg.sessionInjectMaxChars,
            })
            if (reason !== null) {
              skip = reason
            } else {
              acc.used += rendered.text.length + 2 + lineOverhead
              acc.hitIds.push(hit.id)
              includedIds.add(hit.id)
              lines.push(`- ${rendered.text}`)
            }
          }
          notePreview = {
            mode: rendered.mode,
            text: rendered.text,
            blockIds: rendered.blockIds,
            included: skip === null,
          }
        } else if (isHot) {
          const rendered = renderHit(hit, {
            nowMs, currentSessionId: '', current, cfg, queryTokens, search: renderSearch,
          })
          const addition = rendered.text.length + 2 + lineOverhead
          const reason = budgetAdmission(hit, {
            used: acc.used,
            addition,
            usedChars: 0,
            injectMaxChars: cfg.injectMaxChars,
            sessionInjectMaxChars: cfg.sessionInjectMaxChars,
          })
          if (reason !== null) skip = reason
          else {
            acc.used += addition
            acc.hitIds.push(hit.id)
            includedIds.add(hit.id)
            lines.push(`- ${rendered.text}`)
          }
        }
        rows.push({
          ...baseRow,
          ...(isNote ? { notePreview } : {}),
          included: skip === null,
          previewSkip: skip,
        })
      }
    }
    let effective = firstResult
    absorb(firstResult)
    const fallback = { attempted: false, used: false }
    if (timeWindow === null && acc.hitIds.length === 0 && queryReuse.injectGate?.blocked !== true) {
      fallback.attempted = true
      const secondResult = await search.diagnose({ ...searchRequest, coldStartTighten: false })
      if (secondResult === null || secondResult.unavailable !== undefined) return unavailablePreview(secondResult)
      fallback.used = true
      effective = secondResult
      absorb(secondResult)
    }
    const header = INJECT_WRAPPER_HEADER
    const chars = header.length + 2 + TIME_LEGEND_LINE.length + lines.reduce((sum, line) => sum + line.length + 1, 0)
    const rerank = effective.rerank !== null && typeof effective.rerank === 'object' ? effective.rerank : null
    const effectiveGate = effective.gate !== null && effective.gate !== undefined
      ? effective.gate
      : { enabled: false, kind: 'rerank', threshold: Number(cfg.rerank?.injectMinRelevance) || 0 }
    const vectorIds = Array.isArray(effective.vectorIds) ? effective.vectorIds : []
    return {
      ok: true, query, workspaceId,
      vectorRan: effective.vectorRan === true,
      coldStart: effective.coldStart === true,
      lanes: { pool: Number(effective.poolSize) || 0, vector: vectorIds.length, afterRerank: rows.length },
      gate: effectiveGate, rerank,
      budgets: {
        injectMaxItems: cfg.injectMaxItems,
        injectMaxChars: cfg.injectMaxChars,
        sessionInjectMaxChars: cfg.sessionInjectMaxChars,
        excerptChars: cfg.excerptChars,
      },
      diagnostics: {
        vectorModel: typeof effective.vectorModel === 'string' && effective.vectorModel !== '' ? effective.vectorModel : null,
        unvectored: Number.isFinite(effective.unvectored) ? effective.unvectored : null,
        dimMismatch: Number.isFinite(effective.dimMismatch) ? effective.dimMismatch : null,
        candidates: Number.isFinite(effective.poolSize) ? effective.poolSize : null,
        vectorHits: Array.isArray(effective.vectorIds) ? effective.vectorIds.length : null,
        vectorRan: typeof effective.vectorRan === 'boolean' ? effective.vectorRan : null,
      },
      hits: rows,
      preview: { header, lines, chars },
      timeLegend: TIME_LEGEND_LINE,
      fallback,
      approximations: {
        sessionUsedChars: 0,
        sessionInjectedIds: 'empty',
        anchorVerification: 'not-applicable',
        recentContext: 'ignored',
        inlineBudget: 'not-simulated',
      },
    }
  }

  /**
   * 记忆页 owner 语义搜索(2026-12-21 单一路径):与自动注入、memory_recall 共用
   * embedding 粗召回 → 本地重排 → 重排分唯一门槛,不可用时明确失败,不自动退回字面。
   *
   * 要按字面查精确串,请关闭「语义」开关走 list 的 query 管理筛选;它不假装成语义结果。
   * `purpose:'owner'` 除 hidden 外全池可见,语义命中仍按当前 scope 过滤。
   *
   * 隐私策略拦截(配了隐私工作区却只有外部后端)与"后端不可用/重排未就绪"都返回
   * `ok:false` + 原因;隐私拦截另带 `semanticBlocked/semanticBlockedReason`,不返回行。
   */
  async function searchAction(payload) {
    const query = asText(payload.query)
    if (query.trim() === '') return { ok: false, error: 'missing query' }
    // 可选 scope:'memory' = 只搜工作区主题笔记,不混入 L0 热缓冲、律法、SOUL。
    // 省略 = owner 语料(主题笔记 + 未消化 L0);旧式事件/未决不在检索语料里。
    const scope = asText(payload.scope)
    if (scope !== '' && scope !== 'memory') {
      return {
        ok: false,
        code: 'invalid-scope',
        error: '不支持的搜索范围 scope:仅支持 memory(长期记忆);旧调用请省略 scope。',
      }
    }
    const memoryOnly = scope === 'memory'
    const memoryHit = (hit) => hit?.ref === 'mem'
      && hit?.record?.hidden !== true
      && hit?.record?.status === 'active'
      && isWorkspaceNote(hit?.record)
    const limit = Math.min(50, Math.max(1, Number(payload.limit) || 20))
    const current = { workspaceId: '', sessionId: '' }
    const searchOpts = { current, purpose: 'owner', includeArchived: true, limit }
    const rawHits = await search.search({ query, ...searchOpts })
    const toRows = (list) => list.map((h) => {
      const hotSourceBranch = normalizeBranchName(h.record?.branchName)
      return {
        ...(h.record?.kind === 'note'
          ? noteConsoleRow(h.record, store, cfg)
          : { ...rowOf(h.record, cfg), ...(hotSourceBranch !== undefined ? { branchName: hotSourceBranch } : {}) }),
        score: Math.round(h.score * 10000) / 10000,
      }
    })
    const blocked = typeof embedder?.ownerQueryBlocked === 'function' ? embedder.ownerQueryBlocked() : null
    if (blocked !== null) {
      return {
        ok: false,
        error: `记忆语义检索不可用:${blocked.error}`,
        semanticAvailable: false,
        semanticBlocked: true,
        semanticBlockedReason: blocked.error,
      }
    }
    if (rawHits === null) {
      let reason = ''
      try {
        reason = typeof search.lastFailure === 'function' ? String(search.lastFailure() ?? '') : ''
      } catch {
        // 取最近失败原因本身出错只回退通用不可用提示,不退回另一套检索结果。
        reason = ''
      }
      return {
        ok: false,
        error: `记忆语义检索不可用${reason !== '' ? `:${reason}` : ''}。需要 embedding 与本地重排模型;本轮不会退回余弦或字面匹配。可关闭语义开关用列表的字面筛选,或按 id/时间查看。`,
        semanticAvailable: false,
      }
    }
    // 语义命中先剔除退役/非法行(即使旧索引或替身误返回),再按范围筛;筛空就是语义 0 命中。
    const liveHit = (hit) => {
      if (hit?.ref === 'hot') return hit.record?.hidden !== true && !hit.record?.digested
      return hit?.ref === 'mem' && hit.record?.kind === 'note'
        && hit.record?.hidden !== true && hit.record?.status === 'active'
    }
    const hits = memoryOnly ? rawHits.filter(memoryHit) : rawHits.filter(liveHit)
    return {
      ok: true,
      matchedBy: 'semantic',
      semanticAvailable: true,
      rows: toRows(hits),
    }
  }

  // ── 记忆管理操作(R1a,§4.3)────────────────────────────────────────────────

  /**
   * 控制台手动操作:停用 / 恢复 / 改敏感标记 / 彻底隐藏。
   * 状态变更与级联逻辑全部在 `lib/ops.js`(与 memory_forget 共用),这里只做入参校验与响应。
   */
  // 控制台通用管理口只服务普通记忆;rule/SOUL 提议各有专用状态机。
  // 在 API 层拦截(不改 lib/ops.js):memory_forget 等工具仍沿用共享 ops 的旧语义。
  function channelRejection(id) {
    const note = store.notes?.get?.(id)
    if (note !== undefined) {
      // 全局“关于用户”笔记的归档/恢复/彻底隐藏走各自页签动作(noteArchive/noteRestore/noteHide);
      // 工作区笔记允许在记忆页通过通用 archive/restore/hide 操作(ops 已支持主题笔记 id)。
      if (note.scope !== 'workspace') {
        return {
          ok: false,
          code: 'use-about-channel',
          error: '全局主题笔记请到「关于用户」页签归档、恢复或彻底隐藏;未改动任何记录。',
        }
      }
      return null
    }
    const memory = store.memories.get(id)
    if (memory === undefined) return null
    if (isRetiredMemoryRecord(memory)) return { ok: false, error: '记忆不存在' }
    if (memory.kind === 'rule') {
      return {
        ok: false,
        code: 'use-rule-channel',
        error: '行为律法不能从记忆页通用操作处理,请到「律法」页签采纳、忽略、归档或重新作为候选;未改动任何记录。',
      }
    }
    if (isSoulProposalRecord(memory) || memory.entity === 'soul') {
      return {
        ok: false,
        code: 'use-soul-channel',
        error: 'SOUL 提议只能走 SOUL 通道采纳或忽略,记忆页通用操作不适用;未改动任何记录。',
      }
    }
    return null
  }

  async function archive(payload) {
    const guarded = channelRejection(asText(payload.id))
    if (guarded !== null) return guarded
    if (ops === undefined) return { ok: false, error: '记忆操作未接线' }
    const result = await ops.archive(asText(payload.id))
    if (result.ok !== true) return { ok: false, error: result.error }
    return { ok: true, row: result.record?.kind === 'note' ? noteConsoleRow(result.record, store, cfg) : rowOf(result.record, cfg) }
  }

  async function restore(payload) {
    const guarded = channelRejection(asText(payload.id))
    if (guarded !== null) return guarded
    if (ops === undefined) return { ok: false, error: '记忆操作未接线' }
    const result = await ops.restore(asText(payload.id))
    if (result.ok !== true) return { ok: false, error: result.error }
    return { ok: true, row: result.record?.kind === 'note' ? noteConsoleRow(result.record, store, cfg) : rowOf(result.record, cfg) }
  }

  async function hide(payload) {
    const targetId = asText(payload.id)
    const guarded = channelRejection(targetId)
    if (guarded !== null) return guarded
    if (ops === undefined) return { ok: false, error: '记忆操作未接线' }
    // ops.hardForget 对普通记忆/热缓冲会级联隐藏同源主题笔记但不回传清单;这里用表前后差集补出,
    // 让控制台能按 notesAffected 立即剔除跨页签残留,而不是等(可能失败的)重载。
    const notesEntries = () => {
      try {
        return [...(store.notes?.entries?.() ?? [])]
      } catch {
        // 笔记表读取异常只影响级联隐藏清单的补全,不阻断 ops.hardForget 本身的隐藏与错误返回
        return []
      }
    }
    const hiddenNotesBefore = new Set(notesEntries().filter(([, note]) => note?.hidden === true).map(([id]) => id))
    const result = await ops.hardForget(targetId)
    if (result.ok !== true) return { ok: false, error: result.error }
    const notesAffected = Array.isArray(result.notesAffected)
      ? result.notesAffected.filter((id) => typeof id === 'string' && id !== '')
      : []
    if (result.record?.kind === 'note') {
      if (!notesAffected.includes(targetId)) notesAffected.push(targetId)
      return { ok: true, hidden: true, id: targetId, notesAffected }
    }
    if (result.record?.kind === 'capture') return { ok: true, hidden: true, id: targetId, notesAffected }
    for (const [id, note] of notesEntries()) {
      if (note?.hidden === true && !hiddenNotesBefore.has(id) && !notesAffected.includes(id)) notesAffected.push(id)
    }
    if (notesAffected.length > 0) return { ok: true, hidden: true, id: targetId, notesAffected }
    return { ok: true, hidden: true, ...(result.hot === true ? { hot: true } : { row: rowOf(result.record, cfg) }) }
  }

  /** 展开主题笔记的来源纪要原文,或 L0 热缓冲条目的原始对话区间(只读;旧式记忆条目的来源展开已退役)。 */
  async function expandSource(payload) {
    if (ops === undefined) return { ok: false, error: '记忆操作未接线' }
    const id = asText(payload.id)
    const note = store.notes?.get?.(id)
    if (note !== undefined) {
      if (note.hidden === true) return { ok: false, error: '记忆不存在' }
      const captureIds = sourceCaptureIdsOf(note)
      if (captureIds.length === 0) return { ok: false, error: '这篇主题笔记没有可回查的来源纪要' }
      const lines = []
      for (const captureId of captureIds) {
        let capture
        try {
          capture = store.captures?.get?.(captureId)
        } catch {
          // 单条来源纪要读取异常按不可查处理,继续列出其它来源。
          capture = undefined
        }
        if (capture === undefined) {
          lines.push(`[${captureId}] 来源纪要已不存在或不可查，无法展开原文。`)
          continue
        }
        if (capture.hidden === true || capture.status === 'hidden') {
          lines.push(`[${captureId}] 来源纪要已彻底隐藏，不提供正文或原文。`)
          continue
        }
        const sessionId = asText(capture.sessionId)
        const startSeq = Number.isFinite(Number(capture.startSeq)) ? Number(capture.startSeq) : undefined
        const endSeq = Number.isFinite(Number(capture.endSeq)) ? Number(capture.endSeq) : undefined
        const turnRange = Number.isFinite(Number(capture.turnStart)) && Number.isFinite(Number(capture.turnEnd))
          ? `回合 ${capture.turnStart}~${capture.turnEnd}`
          : '回合范围未知'
        const seqRange = startSeq !== undefined && endSeq !== undefined
          ? `序号 ${startSeq}~${endSeq}`
          : '序号范围未知'
        const workspaceLabel = asText(capture.workspaceLabel) || asText(capture.workspaceId) || '未知工作区'
        const header = `[${captureId}] 会话 ${sessionId || '未知'} · ${turnRange} · ${seqRange} · 工作区 ${workspaceLabel}`
        if (sessionId === '' || startSeq === undefined || endSeq === undefined) {
          lines.push(`${header}\n原文片段：来源缺少会话或序号区间，无法展开原始会话。`)
          continue
        }
        const original = await ops.expandOriginal(sessionId, { startSeq, endSeq }, {})
        if (typeof original === 'string' && original !== '') lines.push(`${header}\n${original}`)
        else lines.push(`${header}\n原文片段：无法展开（会话日志已删除、区间已隐藏，或来源已不可查）。`)
      }
      return { ok: true, kind: 'note', id, sourceCaptureIds: captureIds, text: lines.join('\n\n') }
    }
    const hot = store.hotbuffer.get(id)
    if (hot === undefined) return { ok: false, error: '记忆不存在' }
    if (hot.hidden === true) return { ok: false, error: '这条记忆已彻底隐藏,不能展开来源' }
    const sessionId = asText(hot.sessionId)
    const sourceRange = Number.isFinite(hot.startSeq) && Number.isFinite(hot.endSeq) ? { startSeq: hot.startSeq, endSeq: hot.endSeq } : null
    if (sessionId === '' || sourceRange === null) return { ok: false, error: '这条记忆没有可追溯的来源区间' }
    const text = await ops.expandOriginal(sessionId, sourceRange, {})
    if (text === undefined) return { ok: false, error: '来源区间读不回来(会话日志可能已删除,或区间已被彻底隐藏)' }
    return { ok: true, sessionId, sourceRange, text }
  }

  function auditList(payload) {
    const limit = Math.min(200, Math.max(1, Number(payload.limit) || 50))
    const retiredIds = retiredAuditIds(store)
    const rows = [...store.audit.entries()].map(([, a]) => redactRetiredAudit(a, retiredIds))
    rows.sort((a, b) => (a.ts < b.ts ? 1 : -1))
    return { ok: true, rows: rows.slice(0, limit) }
  }

  /**
   * 手动跑一次现行主题笔记整理:直接交 notes curator 的 `runNow()`,业务失败保留
   * `status/reason` 与 `resultOk:false`;整理结果看总览的 notes 整理状态。
   * 下面的 null 兜底只覆盖接线故障,不是"已关闭"。
   */
  async function curateNow() {
    if (curation === undefined || curation === null || typeof curation.runNow !== 'function') {
      // 正常永远走不到这里(enabled=false 由 notes curator 自己回 curation-disabled)。
      // 宁可如实回"不可用",也不假装已排队;reason 与"已关闭"分开,便于排查接线而非配置。
      return { ok: true, status: 'unavailable', reason: 'curation-unwired', throttled: 0 }
    }
    try {
      // API 边界规范化:顶层 ok 只表示动作已受理;业务失败体现在 status/reason + resultOk:false,
      // 这样客户端 api() 不会把 model-unavailable/failed 当成 HTTP 失败丢掉真实原因。
      // 直接调用 curator.runNow() 仍保留 ok:false 的业务语义。
      const result = await curation.runNow()
      return { ...result, ok: true, resultOk: result?.ok !== false }
    } catch (error) {
      logger.info(`memory: 手动整理失败: ${error?.message ?? error}`)
      // 内部异常只留在服务端日志;回给浏览器的是稳定、可展示且不含敏感细节的提示。
      return { ok: false, status: 'unavailable', reason: 'curation-error', error: '整理未完成，请稍后重试', throttled: 0 }
    }
  }

  return {
    list, hotList, detail, workspaces, recallPreview, searchAction,
    archive, restore, hide, expandSource, auditList, curateNow,
  }
}
