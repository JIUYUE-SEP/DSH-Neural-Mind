/**
 * 记忆页「记忆」页签动作:列表 / 详情 / 工作区选择器 / 召回试验台 / owner 搜索 /
 * 暂存确认与拒绝 / 记忆管理(归档、恢复、敏感、彻底隐藏、展开来源)/ 审计。
 * 依赖由 `registerApi` 统一传入;这里只做入参校验与响应装配,状态变更与级联走 `lib/ops.js`。
 */
import { detectInjection, detectSecret, normalizeForMatch } from '../text.js'
import { appendReinforce } from '../rank.js'
import { bestEffort, fmtLocalTime, truncateChars } from '../util.js'
import { isPrivateWorkspace, isWorkspaceDisabled, normalizeWorkspacePath } from '../workspace.js'
import { renderNoteHit } from '../notes-render.js'
import { INJECT_WRAPPER_HEADER } from '../admission.js'
import { asText, rowOf } from './shared.js'

/** 诊断分数保留 4 位小数(与检索诊断/eval 同口径)。 */
const round4 = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.round(n * 10_000) / 10_000 : 0
}

/** 控制台「长期记忆库」只收这两类;rule/soul 各有专属通道。 */
const isMemoryKind = (kind) => kind === 'event' || kind === 'pending'

/** 新版主题笔记:记忆页只服务工作区笔记;全局“关于用户”笔记走各自页签/noteList。 */
const isWorkspaceNote = (record) => record?.kind === 'note' && record.scope === 'workspace'

/**
 * 记忆页主题笔记行(展示标题/范围/正文/更新时间/来源/版本)。
 * 只读展示;hidden 笔记不经过这里(调用方先排除)。全局笔记仍可由 owner 搜索返回,
 * 标 scope:'global';记忆页 list/detail 只收 workspace scope。
 */
function noteConsoleRow(note, store, cfg) {
  const sourceCaptureIds = Array.isArray(note.sourceCaptureIds)
    ? note.sourceCaptureIds.filter((id) => typeof id === 'string' && id !== '')
    : []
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
  const active = records
    .filter((record) => record?.kind === 'rule' && record.status === 'active' && record.hidden !== true)
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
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
    // scope 可选:不传 = 旧行为(全部可见记录,含 rule/soul);memory = 只收长期记忆 event/pending;
    // rule = 只收律法。非法取值给稳定错误码,别静默退回旧口径。
    const scope = asText(payload.scope)
    if (scope !== '' && scope !== 'memory' && scope !== 'rule') {
      return {
        ok: false,
        code: 'invalid-scope',
        error: '不支持的 scope:仅支持 memory(长期记忆)或 rule(律法);旧调用请省略 scope。',
      }
    }
    const status = asText(payload.status)
    const kind = scope === 'rule' ? 'rule' : asText(payload.kind)
    const workspaceId = asText(payload.workspaceId)
    // 精确主题筛选(可选,与 workspaceId 一起构成"按主题看全部")。空串表示不筛。
    const topic = asText(payload.topic)
    // 归一与字面检索工具同一口径(NFKC + 小写):否则用户输入全角字母/数字时页面搜不到,
    // 而同样的串交给 memory_recall 却搜得到——两处口径不一致比都不能用更糟。
    const query = normalizeForMatch(asText(payload.query))
    const sort = ['new', 'old', 'importance'].includes(asText(payload.sort)) ? asText(payload.sort) : 'new'
    const offset = Math.max(0, Number(payload.offset) || 0)
    const limit = Math.min(200, Math.max(1, Number(payload.limit) || 50))
    const allRecords = [...store.memories.entries()].map(([, m]) => m)
    const workspaceNotes = [...(store.notes?.entries?.() ?? [])]
      .map(([, n]) => n)
      .filter((n) => isWorkspaceNote(n) && n.hidden !== true)
    // scope='memory' 的长期记忆列表纳入工作区主题笔记;显式 kind='note' 也可只查它们。
    // 省略 scope 且不指定 kind 时保持旧接口形状(不混入笔记);全局笔记永远不进记忆页列表。
    const includeNotes = scope === 'memory' || kind === 'note'
    let rows = [...allRecords, ...(includeNotes ? workspaceNotes : [])]
      // 记忆页是主人视角:只排除 hidden(§4.2 硬屏蔽),归档 / 隐私 / sensitive 都列。
      .filter((m) => m.hidden !== true)
    // 范围先于 facets/total/分页:rule/soul 混进长期记忆分面会让"共 N 条"与服务对象说谎。
    if (scope === 'memory') rows = rows.filter((m) => isMemoryKind(m.kind) || m.kind === 'note')
    else if (scope === 'rule') rows = rows.filter((m) => m.kind === 'rule')
    if (query !== '') {
      rows = rows.filter(
        (m) => normalizeForMatch(m.content).includes(query)
          || normalizeForMatch(m.entity).includes(query)
          || normalizeForMatch(m.id).includes(query)
          || (m.kind === 'note' && (
            normalizeForMatch(m.title).includes(query)
            || normalizeForMatch(m.scopeNote).includes(query)
            || normalizeForMatch(m.workspaceLabel).includes(query)
            || normalizeForMatch(m.topic).includes(query)
          )),
      )
    }
    if (topic !== '') rows = rows.filter((m) => asText(m.topic) === topic)
    const kindCounts = { event: 0, pending: 0, rule: 0, soul: 0 }
    // 旧 legacy 记录没有笔记时保持 facets.kinds 原形状(静态断言/旧调用兼容);有工作区笔记才加 note。
    if (includeNotes && workspaceNotes.length > 0) kindCounts.note = 0
    const facets = {
      status: { active: 0, staged: 0, archived: 0 },
      // §16.3.1:产物是三类语义角色 + SOUL 提议通道,kinds 码表按新枚举统计。
      kinds: kindCounts,
      workspaces: [],
    }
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
    if (status === 'active' || status === 'staged' || status === 'archived') {
      rows = rows.filter((m) => m.status === status)
    }
    if (kind === 'event' || kind === 'pending' || kind === 'rule' || kind === 'soul' || kind === 'note') {
      rows = rows.filter((m) => m.kind === kind)
    }
    if (workspaceId !== '') rows = rows.filter((m) => asText(m.workspaceId) === workspaceId)
    const sortTimeOf = (m) => (m.kind === 'note' ? asText(m.updatedAt) || asText(m.createdAt) : asText(m.createdAt))
    if (sort === 'old') rows.sort((a, b) => (sortTimeOf(a) < sortTimeOf(b) ? -1 : 1))
    else if (sort === 'importance') rows.sort((a, b) => ((Number(b.importance) || 0) - (Number(a.importance) || 0)) || (a.createdAt < b.createdAt ? 1 : -1))
    else rows.sort((a, b) => (sortTimeOf(a) < sortTimeOf(b) ? 1 : sortTimeOf(a) > sortTimeOf(b) ? -1 : asText(b.id).localeCompare(asText(a.id))))
    const total = rows.length
    // 律法查询(kind=rule 且不是 memory scope,或显式 scope=rule):预算/是否常驻由后端权威给出。
    const isRuleQuery = scope === 'rule' || (scope === '' && kind === 'rule')
    const mapped = rows.slice(offset, offset + limit).map((m) => (m.kind === 'note' ? noteConsoleRow(m, store, cfg) : rowOf(m, cfg)))
    if (!isRuleQuery) return { ok: true, total, rows: mapped, facets }
    const { residentIds, ruleBudget } = planRuleResidency(cfg, allRecords)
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
    }))
    return { ok: true, total, rows: page }
  }

  /** `sourceRange` 规整:只有两个序号都有效才算"可追溯"(旧数据/坏数据按无来源处理)。 */
  function rangeOf(sourceRange) {
    if (sourceRange === undefined || sourceRange === null || typeof sourceRange !== 'object') return null
    const startSeq = Number(sourceRange.startSeq)
    const endSeq = Number(sourceRange.endSeq)
    if (!Number.isFinite(startSeq) || !Number.isFinite(endSeq)) return null
    return { startSeq, endSeq }
  }

  /**
   * 单条详情(v1.15):浏览页点行进入详情时按需拉取,避免列表行携带证据/文件路径。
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
          evidence: Array.isArray(note.evidence) ? note.evidence.slice(-20) : [],
          filePaths: [],
          confidence: note.confidence,
          suspect: note.suspect === true,
          ...vectorsSummaryOf(note, embedder?.model),
          // 笔记的来源是整篇级 sourceCaptureIds;不是单会话 sourceRange,原文展开只在 memory_recall 按捕获逐条回查。
          sessionId: '',
          sourceRange: null,
          sourceExpandable: false,
        },
      }
    }
    const memory = store.memories.get(id)
    // hidden = 全域不可见(§4.2):与 list / search / expandSource 同一口径。
    // 彻底隐藏不物理删除,记录仍在表里;详情不得成为按 id 把正文读回来的后门。
    if (memory !== undefined && memory.hidden === true) return { ok: false, error: '记忆不存在' }
    if (memory !== undefined) {
      const sourceRange = rangeOf(memory.sourceRange)
      return {
        ok: true,
        row: {
          ...rowOf(memory, cfg),
          evidence: Array.isArray(memory.evidence) ? memory.evidence.slice(-20) : [],
          filePaths: Array.isArray(memory.filePaths) ? memory.filePaths : [],
          confidence: memory.confidence,
          anchorRoot: memory.anchorRoot,
          suspect: memory.suspect === true,
          // 0.7.0:向量按模型分组,这里报告"当前模型是哪个、它有没有向量、一共存了几种模型"。
          ...vectorsSummaryOf(memory, embedder?.model),
          // R1a:来源追溯——详情页据此给"展开来源轮次"入口(区间读不回时由 expandSource 如实报错)
          sessionId: asText(memory.sessionId),
          sourceRange,
          sourceExpandable: asText(memory.sessionId) !== '' && sourceRange !== null,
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
          eventTime: hot.eventTime ?? hot.createdAt,
          createdAt: hot.createdAt,
          evidence: [],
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
   *  ① **DSH 工作区注册表**(0.2.x `ctx.workspaceRegistry`):用户"那么多工作区"的真相源。
   *     即使记忆管道还没处理过任何回合(全新安装/刚清空数据),注册表里的工作区也应可见;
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
    if (registry !== undefined && typeof registry.list === 'function') {
      let list = []
      try {
        list = registry.list()
      } catch (error) {
        logger.info(`memory: 读取 DSH 工作区注册表失败(选择器退回已见工作区): ${error?.message ?? error}`)
      }
      let order = 0
      for (const workspace of Array.isArray(list) ? list : []) {
        const path = asText(workspace?.path)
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
      if (record.status === 'archived') continue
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
   * 召回试验台(v1.15):用**注入路径**跑一次检索并返回完整诊断(两路原始分/闸门/注入预览)。
   * 只读:不写记忆、不改状态(与 inject 的检索参数同口径,所以看到的就是下一轮的近似)。
   * 返回的 preview 是简化渲染(excerptChars 截断 + 包裹头字符数),用于估算注入预算。
   */
  async function recallPreview(payload) {
    const query = asText(payload.query)
    if (query.trim() === '') return { ok: false, error: 'missing query' }
    const workspaceId = asText(payload.workspaceId)
    const limit = Math.min(20, Math.max(1, Number(payload.limit) || cfg.injectMaxItems))
    const result = await search.diagnose({
      query,
      purpose: 'inject',
      current: { workspaceId, sessionId: '' },
      includeArchived: false,
      limit,
    })
    if (result === null) return { ok: false, error: '记忆检索不可用:需要配置 embedding 端点(semanticSearch);未配置时不再用关键词路兜底' }
    const header = INJECT_WRAPPER_HEADER
    // 与真实注入(inject.js)同口径:主题笔记走 renderNoteHit(标题/范围/当前结论,过长标“节选”),
    // fullMaxChars 取 max(800, excerptChars),maxChars 取当前剩余单轮/会话预算;旧事件行保持原样。
    const noteFullMaxChars = cfg.excerptChars >= 800 ? cfg.excerptChars : 800
    let used = header.length + 2
    let usedChars = 0
    const hits = []
    const lines = []
    for (const hit of result.hits) {
      // hidden 笔记/记录一律不回传(正常检索已过滤;这里是按 id/诊断结果组装前的兜底)。
      if (hit?.record?.hidden === true) continue
      const isNote = hit?.ref === 'mem' && hit?.record?.kind === 'note'
      const baseRow = {
        ...(isNote ? noteConsoleRow(hit.record, store, cfg) : rowOf(hit.record, cfg)),
        score: round4(hit.score),
        relevance: round4(hit.relevance),
        parts: roundParts(hit.parts),
        cos: Number(result.cos?.[hit.id]) || 0,
        lanes: { vector: result.vectorIds.includes(hit.id) },
        chunk: hit.hitChunkText ?? null,
      }
      if (isNote) {
        const remainingForNote = Math.min(cfg.injectMaxChars - used, cfg.sessionInjectMaxChars - usedChars) - 2
        const rendered = renderNoteHit(hit, { fullMaxChars: noteFullMaxChars, maxChars: remainingForNote })
        const addition = rendered.text.length + 2
        const fitsSingleTurn = used + addition <= cfg.injectMaxChars
        const highEvidence = hit.parts?.evidence >= 1.2 || hit.record.status === 'staged'
        const fitsSession = usedChars + used + addition <= cfg.sessionInjectMaxChars || highEvidence
        const included = fitsSingleTurn && fitsSession
        if (included) {
          used += addition
          lines.push(`- ${rendered.text}`)
        }
        hits.push({
          ...baseRow,
          notePreview: { mode: rendered.mode, text: rendered.text, blockIds: rendered.blockIds, included },
        })
        continue
      }
      const line = `- [${baseRow.workspaceLabel ?? baseRow.workspaceId ?? '?'} · ${fmtLocalTime(baseRow.eventTime ?? baseRow.createdAt, 'MM-DD')}] ${truncateChars(baseRow.content, cfg.excerptChars)}`
      lines.push(line)
      used += line.length + 1
      hits.push(baseRow)
    }
    const chars = header.length + 2 + lines.reduce((sum, line) => sum + line.length + 1, 0)
    const rerank = result.rerank !== null && typeof result.rerank === 'object' ? result.rerank : null
    const effectiveGate = rerank?.applied === true && Number.isFinite(rerank.gateSoloCos)
      ? { enabled: true, soloCos: rerank.gateSoloCos, source: 'rerank' }
      : (result.gate === null || result.gate === undefined ? { enabled: false } : result.gate)
    return {
      ok: true,
      query,
      workspaceId,
      vectorRan: result.vectorRan === true,
      coldStart: result.coldStart === true,
      lanes: { pool: Number(result.poolSize) || 0, vector: result.vectorIds.length, afterRerank: result.hits.length },
      gate: effectiveGate,
      // 召回试验台也返回真实重排/阈值诊断：被 0.001 阈值清空时不能只显示“候选 >0 但没命中”。
      rerank,
      budgets: {
        injectMaxItems: cfg.injectMaxItems,
        injectMaxChars: cfg.injectMaxChars,
        sessionInjectMaxChars: cfg.sessionInjectMaxChars,
        excerptChars: cfg.excerptChars,
      },
      // 只读透传 search.diagnose() 已有事实;缺失字段如实给 null(不拿 0 冒充"没有")。
      // candidates = 本次 owner 语料候选池大小(poolSize);vectorHits = 过向量及格/闸门后的命中 id 数。
      diagnostics: {
        vectorModel: typeof result.vectorModel === 'string' && result.vectorModel !== '' ? result.vectorModel : null,
        unvectored: Number.isFinite(result.unvectored) ? result.unvectored : null,
        dimMismatch: Number.isFinite(result.dimMismatch) ? result.dimMismatch : null,
        candidates: Number.isFinite(result.poolSize) ? result.poolSize : null,
        vectorHits: Array.isArray(result.vectorIds) ? result.vectorIds.length : null,
        vectorRan: typeof result.vectorRan === 'boolean' ? result.vectorRan : null,
      },
      hits,
      preview: { header, lines, chars },
    }
  }

  /**
   * 记忆页 owner 搜索:先语义,**语义不可用或没命中时自动回退字面**。
   *
   * 为什么要有回退:页面搜索框是给人用的,而人会往里输入路径、错误码、记忆 id ——
   * 这些向量根本算不准(P3 已把字面通道做进工具,页面这一侧当时漏了)。
   * 回退是**自动**的,不要求用户先理解"语义/字面"的区别;但返回里必须如实标出
   * `matchedBy`,面板据此告诉用户"这是字面匹配",不能让人以为语义找到了。
   *
   * 三条路(语义 search / 字面 literal / list)统一 `purpose:'owner'`:除 hidden 外
   * 全池可见。以前字面回退用空 workspace 走默认过滤,隐私与 sensitive 记录会悄悄消失(C5)。
   *
   * 隐私策略拦截(配了隐私工作区却只有外部后端)与"后端暂时不可用"要分开说:前者是
   * 配置问题,返回 `ok:false` + 能照做的文案;后一种照旧 `ok:true` + `semanticAvailable:false`。
   * 两种情况下字面结果都照常给——页面不能因为语义不跑就什么都搜不到。
   */
  async function searchAction(payload) {
    const query = asText(payload.query)
    if (query.trim() === '') return { ok: false, error: 'missing query' }
    // 可选 scope:'memory' = 只搜长期记忆(event/pending),不混入 L0 热缓冲、律法、SOUL。
    // 省略 = 旧行为(owner 语料仍含未消化 L0);未知取值给稳定码,避免静默用错范围。
    const scope = asText(payload.scope)
    if (scope !== '' && scope !== 'memory') {
      return {
        ok: false,
        code: 'invalid-scope',
        error: '不支持的搜索范围 scope:仅支持 memory(长期记忆);旧调用请省略 scope。',
      }
    }
    const memoryOnly = scope === 'memory'
    const memoryHit = (hit) => hit?.ref !== 'hot'
      && hit?.record?.hidden !== true
      && (isMemoryKind(hit?.record?.kind) || isWorkspaceNote(hit?.record))
      && !asText(hit?.id).startsWith('hb_')
    const limit = Math.min(50, Math.max(1, Number(payload.limit) || 20))
    const current = { workspaceId: '', sessionId: '' }
    const searchOpts = { current, purpose: 'owner', includeArchived: true, limit }
    const rawHits = await search.search({ query, ...searchOpts })
    // 语义命中先按范围筛;若筛空,下面自动走同一范围的字面回退(不把热缓冲结果冒充记忆)。
    const hits = rawHits !== null && memoryOnly ? rawHits.filter(memoryHit) : rawHits
    const toRows = (list) => list.map((h) => ({
      ...(h.record?.kind === 'note' ? noteConsoleRow(h.record, store, cfg) : rowOf(h.record, cfg)),
      score: Math.round(h.score * 10000) / 10000,
    }))
    if (hits !== null && hits.length > 0) {
      return { ok: true, matchedBy: 'semantic', rows: toRows(hits) }
    }
    // 语义没结果(或整条路不可用)→ 字面兜底。字面不需要向量,这两条都成立。
    const literal = await search.literal({ needle: query, ...searchOpts })
    if (literal === null) {
      return {
        ok: false,
        error: hits === null
          ? '记忆检索不可用:向量路与字面路都失败了(最近一次异常已写入运行日志,路径见「配置」页)'
          : '记忆检索不可用:内部异常(已记日志)',
      }
    }
    const rows = toRows(memoryOnly ? literal.filter(memoryHit) : literal)
    // 语义被隐私策略挡住时**如实**报错:让界面知道"不是没搜到,是这条配置下不发外部"。
    // 字面结果照样带上——ok:false 只描述语义那一条路。
    const blocked = typeof embedder?.ownerQueryBlocked === 'function' ? embedder.ownerQueryBlocked() : null
    if (blocked !== null) {
      // 这一档要回 `ok:true`:请求本身成功了,是"语义这一条路被隐私策略挡住",不是调用失败。
      // 回 ok:false 会让客户端把它当异常(清空 rows、只剩错误条),用户反而看不到字面结果。
      // `semanticAvailable:false` 才是界面该读的信号;理由单独给字段,别塞进 error。
      return {
        ok: true,
        matchedBy: 'literal',
        semanticAvailable: false,
        semanticBlocked: true,
        semanticBlockedReason: blocked.error,
        rows,
      }
    }
    return {
      ok: true,
      matchedBy: 'literal',
      // 语义路本身是否可用:面板据此区分"没搜到"与"语义根本没跑"。
      semanticAvailable: hits !== null,
      rows,
    }
  }

  /** 暂存区确认:staged → active(§16 起没有 state TTL,转正不再补有效期)。
   *  SOUL 提议(entity='soul')不走这个口:采纳/忽略在 SOUL 卡(§9-17,提议的归宿是 SOUL 不是普通记忆);
   *  行为律法(kind='rule')也不走这里——采纳/忽略是 `ruleAdopt` / `ruleIgnore`(§16.10.2)。 */
  async function confirm(payload) {
    const id = asText(payload.id)
    const memory = store.memories.get(id)
    if (memory === undefined) return { ok: false, error: '记忆不存在' }
    // 律法/SOUL 先分流:无论处于什么状态,confirm/reject 都不是它们的通道(稳定 code 供前端按码分支)。
    if (memory.entity === 'soul' || memory.kind === 'soul') {
      return { ok: false, code: 'use-soul-channel', error: '这是 SOUL 人格提议,请到 SOUL 卡采纳或忽略(§9-17)' }
    }
    if (memory.kind === 'rule') {
      return { ok: false, code: 'use-rule-channel', error: '这是行为律法候选,请到「律法」页签采纳或忽略(§16.10.2)' }
    }
    if (memory.status !== 'staged') return { ok: false, code: 'not-staged', error: '该记忆不在暂存区' }
    const updated = await bestEffort(store.memories.update(id, (cur) => appendReinforce({
      ...cur,
      status: 'active',
      stagedBy: 'user',
      // R13b:界面确认 = 工具之外的可信信号(来源措辞升到"你确认过";不经模型)
      confirmedByUser: true,
    }, {
      ts: new Date().toISOString(),
      // 人工确认 = 用户显式印证(§5.3 evidenceWeights.user;条数上界裁剪在 appendReinforce 里)
      weight: rankCfg.evidenceWeights.user,
    }, rankCfg)))
    if (updated === undefined) return { ok: false, error: '更新失败' }
    search.upsertMemory(updated)
    await audit.write('staging-confirmed', `${id}: ${truncateChars(memory.content, 120)}`, memory.sessionId)
    return { ok: true, row: rowOf(updated, cfg) }
  }

  /** 暂存区拒绝:staged → archived(可审计,不物理删除)。行为律法走 `ruleIgnore`(§16.10.2)。 */
  async function reject(payload) {
    const id = asText(payload.id)
    const memory = store.memories.get(id)
    if (memory === undefined) return { ok: false, error: '记忆不存在' }
    // SOUL 提议的归宿是 SOUL 卡(采纳 / 忽略),不走普通暂存的 reject:
    // 直接归档会跳过 `soulDecision:'ignored'` 与忽略理由过滤,让回执机制看不见它。
    if (memory.entity === 'soul' || memory.kind === 'soul') {
      return { ok: false, code: 'use-soul-channel', error: '这是 SOUL 人格提议,请到 SOUL 卡采纳或忽略(§9-17)' }
    }
    if (memory.kind === 'rule') {
      return { ok: false, code: 'use-rule-channel', error: '这是行为律法候选,请到「律法」页签采纳或忽略(§16.10.2)' }
    }
    if (memory.status !== 'staged') return { ok: false, code: 'not-staged', error: '该记忆不在暂存区' }
    const updated = await bestEffort(store.memories.update(id, (cur) => ({ ...cur, status: 'archived' })))
    if (updated === undefined) return { ok: false, error: '更新失败' }
    search.upsertMemory(updated)
    await audit.write('staging-rejected', `${id}: ${truncateChars(memory.content, 120)}`, memory.sessionId)
    return { ok: true, row: rowOf(updated, cfg) }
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
    if (memory.kind === 'rule') {
      return {
        ok: false,
        code: 'use-rule-channel',
        error: '行为律法不能从记忆页通用操作处理,请到「律法」页签采纳、忽略、归档或重新作为候选;未改动任何记录。',
      }
    }
    if (memory.entity === 'soul' || memory.kind === 'soul') {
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

  async function sensitive(payload) {
    const guarded = channelRejection(asText(payload.id))
    if (guarded !== null) return guarded
    if (store.notes?.get?.(asText(payload.id)) !== undefined) {
      return { ok: false, code: 'not-supported-for-note', error: '主题笔记不支持敏感标记;未改动任何记录。' }
    }
    if (ops === undefined) return { ok: false, error: '记忆操作未接线' }
    const result = await ops.setSensitive(asText(payload.id), payload.sensitive)
    if (result.ok !== true) return { ok: false, error: result.error }
    return { ok: true, row: rowOf(result.record, cfg) }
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

  /**
   * 展开来源轮次(R1a):详情页按 `sourceRange` 读回会话原文。
   * 这是**用户显式查看**(owner 页面),不受 agent 工具侧"同工作区才展开"那道闸门约束;
   * 但 hard forget 的隐藏区间/正文一律过滤(与 memory_recall 同一实现)。
   */
  async function expandSource(payload) {
    if (ops === undefined) return { ok: false, error: '记忆操作未接线' }
    const id = asText(payload.id)
    const memory = store.memories.get(id)
    const hot = memory === undefined ? store.hotbuffer.get(id) : undefined
    if (memory === undefined && hot === undefined) return { ok: false, error: '记忆不存在' }
    const source = memory ?? hot
    if (source.hidden === true) return { ok: false, error: '这条记忆已彻底隐藏,不能展开来源' }
    const sessionId = asText(source.sessionId)
    const sourceRange = memory !== undefined
      ? rangeOf(memory.sourceRange)
      : (Number.isFinite(hot.startSeq) && Number.isFinite(hot.endSeq) ? { startSeq: hot.startSeq, endSeq: hot.endSeq } : null)
    if (sessionId === '' || sourceRange === null) return { ok: false, error: '这条记忆没有可追溯的来源区间' }
    const text = await ops.expandOriginal(sessionId, sourceRange, {})
    if (text === undefined) return { ok: false, error: '来源区间读不回来(会话日志可能已删除,或区间已被彻底隐藏)' }
    return { ok: true, sessionId, sourceRange, text }
  }

  function auditList(payload) {
    const limit = Math.min(200, Math.max(1, Number(payload.limit) || 50))
    const rows = [...store.audit.entries()].map(([, a]) => a)
    rows.sort((a, b) => (a.ts < b.ts ? 1 : -1))
    return { ok: true, rows: rows.slice(0, limit) }
  }

  /**
   * 手动跑一次整理(§16.8.2):与「立即整理」同一套姿势——**只调度、不等待**。
   * 60 秒节流、并发闸、`curationEnabled=false` 的判定全在 `lib/curate-schedule.js`,
   * API 层不重复实现(否则两处口径一定会漂)。整理结果看健康卡(`latestRun`)。
   *
   * 调度器**总是**存在(`lib/index.js` 不再按开关决定建不建),所以正常路径连关闭的开关也走
   * `runNow()` → `unavailable` + `reason='curation-disabled'`(客户端有对应文案)。下面的
   * null 兜底只覆盖接线故障:构造调度器就抛错、或热重建交接时这一代还没拿到实例
   * ——那是"没接线",不是"已关闭"。
   */
  async function curateNow() {
    if (curation === undefined || curation === null || typeof curation.runNow !== 'function') {
      // 正常永远走不到这里(enabled=false 由调度器自己回 curation-disabled)。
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
    confirm, reject, archive, restore, sensitive, hide, expandSource, auditList, curateNow,
  }
}
