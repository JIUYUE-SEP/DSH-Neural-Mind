/**
 * `memory_recall`(§4.3):主动检索 / 按 id 整条展开 / trajectory 回放。
 *
 * v1.27 结构重构:从 `lib/tools.js` 拆出(行为不变)。工具文件自成一体——描述、参数
 * schema 与执行逻辑放在一起,`lib/tools.js` 只留注册表;`resolveCurrent` 同文件导出,
 * `memory_forget` 复用同一份"当前会话/工作区"解析。
 */
import { makeExcerpt, tokenize } from '../text.js'
import { sourceTier } from '../provenance.js'
import { fmtLocalTime, parseTimeWindow, truncateChars } from '../util.js'
import { trajectoryExecute } from '../replay.js'
import { INJECT_WRAPPER_HEADER } from '../admission.js'

/** recall 列表单条的渲染预算(渲染取舍,非部署旋钮)。 */
const RECALL_ITEM_CHARS = 1200
const ID_RE = /^(m|hb)_[0-9a-f-]{36}$/
const NOTE_ID_RE = /^n_[0-9a-f]{20}$/

/** R13a:recall 显式 limit 的默认/上限。 */
const RECALL_LIMIT_DEFAULT = 10
const RECALL_LIMIT_MAX = 20

/**
 * D6:默认(语义)模式在向量路不可用(search.search 返回 null:未配置 / 缺凭据 / 查询向量失败)
 * 时自动退化为字面子串检索。退化结果必须明确标注"这是字面结果,不是语义结果",
 * 不能把子串命中冒充语义命中;向量可用时仍只走向量(空结果也不退化)。
 * 只作用于手动 `memory_recall`;自动注入(inject.js)不走这里,仍不兜底。
 */
export const LITERAL_FALLBACK_NOTE = '注意:向量检索不可用,以下为字面检索结果,不是语义结果(只按子串匹配,未做语义理解)。要恢复语义检索,请在「记忆 → 配置」里检查 semanticSearch(embedding 端点或内置模型路径);按 id 或时间窗检索仍可用。'

/** filter-only(纯时间窗 / 会话)检索内部异常:不涉及向量,不能说成"需要配置端点"。 */
const LIST_UNAVAILABLE_TEXT = '记忆检索不可用:内部异常(已记日志)。按 id 检索仍可用。'

/**
 * 字面检索的"检索不可用"文案:字面检索**不依赖向量**,null 只可能是内部异常,
 * 所以不能说成"需要配置端点"(那会把用户引到无关的修复动作上)。
 */
const LITERAL_UNAVAILABLE_TEXT = '字面检索不可用:内部异常(已记日志)。按 id 或时间窗检索仍可用。'

/** R13b:来源档位的可读标签(工具回显口径;界面标签见 lib/client/i18n/memories.js)。 */
const SOURCE_LABEL = {
  user: '用户说的',
  assistant: '助手记下的',
  confirmed: '你确认过',
  unknown: '来源查不清',
  code: '代码里看到的',
  tool: '工具查到的',
  quote: '用户转贴的资料',
}

/** undefined/null 安全转字符串(来源回查的展示字段用)。 */
const asTextOf = (value) => (value === undefined || value === null ? '' : String(value))

/** R13b:来源档位 → 标签;confirmedByUser 优先于 source(界面确认是工具之外的可信信号)。 */
function sourceLabelOf(record) {
  return SOURCE_LABEL[sourceTier(record)] ?? SOURCE_LABEL.assistant
}

const DESCRIPTION = '检索长期记忆(事实/经验/话题摘要/热缓冲)。当用户问"之前/上次/还记得吗",或需要跨会话、跨项目上下文时调用。'
  + 'query 传记忆 id 可整条展开原文(旧内容,以当前为准);time 支持 "2026-09-01"、"2026-09-01..2026-09-10"、"7d"、"24h"(ISO 日期按**本地时区**日界解释,"7d"/"24h" 是滚动窗口);'
  + 'session 可限定来源会话(trajectory 只回放当前或同工作区的会话)。mode=trajectory 时按会话回放行动链(只读)。'
  + '要查某个标识符 / 路径 / 错误码 / id 是否出现过,用 mode=literal 做子串匹配(不依赖向量);别拿语义检索硬猜这类字面目标。'
  + '默认(语义)检索在向量路不可用时自动退化为字面子串检索,结果会明确标注"这是字面结果,不是语义结果";向量可用时只走向量。'

const PARAMETERS = {
  type: 'object',
  properties: {
    query: { type: 'string', description: '检索词;传记忆 id(m_/hb_ 开头)则整条展开' },
    time: { type: 'string', description: '时间窗过滤,如 "7d"、"24h" 或 "2026-09-01..2026-09-10";ISO 日期按本地时区日界解释(不是 UTC)' },
    mode: { type: 'string', enum: ['default', 'literal', 'trajectory'], description: 'default=检索记忆;literal=按子串匹配正文/entity/id(查标识符、路径、错误码用它,不依赖向量);trajectory=回放会话行动链(只读)' },
    session: { type: 'string', description: '限定某个会话 id(trajectory 缺省为本会话)' },
    limit: { type: 'integer', minimum: 1, maximum: 20, description: '最多显示条数(1–20,默认 10);结果被截断时末尾会标注' },
  },
}

/** 当前会话 id + 工作区(memory_recall / memory_forget 共用的入参解析)。 */
export async function resolveCurrent(workspace, exec) {
  const session = exec?.agent?.session
  const sessionId = session !== undefined ? String(session.id) : ''
  const ws = await workspace.resolve(session?.header?.cwd)
  return { current: { workspaceId: ws.id, sessionId }, ws, session }
}

export function createRecallTool({
  ctx, cfg, rankCfg, search, store, workspace, audit, usage, logger, ops, isDisabledHere, disabledText,
}) {
  async function recallExecute(args, exec) {
    usage?.recordCounters({ 'recall.calls': 1 })
    const sessionWs = await workspace.resolve(exec?.agent?.session?.header?.cwd)
    if (isDisabledHere(sessionWs)) return { text: disabledText }
    const mode = typeof args?.mode === 'string' ? args.mode : 'default'
    if (mode === 'trajectory') return trajectoryExecute({ ctx, cfg, store, workspace }, args, exec)
    const { current } = await resolveCurrent(workspace, exec)
    const query = typeof args?.query === 'string' ? args.query.trim() : ''
    const timeWindow = parseTimeWindow(args?.time)
    if (typeof args?.time === 'string' && args.time.trim() !== '' && timeWindow === null) {
      return { text: `时间参数无法解析:「${args.time}」。支持 "2026-09-01"、"2026-09-01..2026-09-10"、"7d"、"24h"。` }
    }
    const sessionFilter = typeof args?.session === 'string' && args.session !== '' ? args.session : undefined
    const queryTokens = tokenize(query)
    // R13a:limit 显式可见(1–20,默认 10),多取 1 条判断"后面还有没有"——
    // 旧实现按 injectMaxItems*2 静默截断,模型不知道还有更多,也不会去收窄条件。
    // 提到 id 展开分支之前:字面检索也要用它(默认/过滤模式在下面用)。
    const limit = Number.isInteger(args?.limit)
      ? Math.min(RECALL_LIMIT_MAX, Math.max(1, args.limit))
      : RECALL_LIMIT_DEFAULT
    const fetchLimit = limit + 1

    // 字面检索(D3,2026-11-24 裁决):正文 / entity / id 子串,不依赖向量,只服务手动查。
    // 放在 id 直达**之前**:用户已经明说 mode=literal,就按子串办——否则 query 恰好是一条
    // 完整 id 时会被 id 展开分支截走,"按 id 子串找记忆"这个用途就永远走不到。
    const literalMode = mode === 'literal'
    if (literalMode && query === '') return { text: '字面检索需要 query(要匹配的子串)。' }

    // 新版主题笔记:按 id 整条展开,不暴露内部纪要底稿;仍守隐藏/归档/工作区作用域。
    if (!literalMode && NOTE_ID_RE.test(query)) {
      const note = store.notes?.get(query)
      if (note === undefined) return { text: `没有找到 id 为 ${query} 的记忆。` }
      if (note.hidden === true) {
        await audit.write('recall-hidden-blocked', `id=${note.id}`, note.sessionId)
        return { text: `该记忆已被硬屏蔽(hidden),不可访问:${note.id}。` }
      }
      if (!search.canAccess(note, 'mem', { current, includeArchived: true })) {
        await audit.write('recall-out-of-scope', `id=${note.id}`, note.sessionId)
        return { text: `没有找到 id 为 ${query} 的记忆。` }
      }
      usage?.recordCounters({ 'recall.expanded': 1 })
      const archived = note.status === 'archived' ? '(已归档) ' : ''
      const label = note.scope === 'global' ? '关于用户' : (note.workspaceLabel ?? note.workspaceId)
      const sourceIds = Array.isArray(note.sourceCaptureIds)
        ? note.sourceCaptureIds.filter((id) => typeof id === 'string' && id !== '')
        : []
      const parts = [
        `[${note.id}] ${archived}主题笔记(${label} · 更新于 ${fmtLocalTime(note.updatedAt ?? note.createdAt)})\n${truncateChars(note.content, cfg.recallFullMaxChars)}`,
      ]
      if (sourceIds.length === 0) {
        parts.push('来源纪要:无(这篇笔记没有可回查的来源纪要,不能提供原始会话证据)。')
      } else {
        // 来源逐条回查:只接受未隐藏且对当前域可见的 capture;列出会话/回合/序号范围,
        // 并复用 ops.expandOriginal 的 hard-forget/同工作区闸门取有界原文;展开不了如实说。
        const sourceLines = [`来源纪要(${sourceIds.length} 条):`]
        for (const captureId of sourceIds) {
          let capture
          try {
            capture = store.captures?.get?.(captureId)
          } catch {
            // 单条纪要读取异常按不可查处理,继续列其它来源
            capture = undefined
          }
          if (capture === undefined) {
            sourceLines.push(`- ${captureId}:来源纪要已不存在或不可查,无法展开原文。`)
            continue
          }
          if (capture.hidden === true || capture.status === 'hidden') {
            sourceLines.push(`- ${captureId}:来源纪要已彻底隐藏,不提供正文或原文。`)
            continue
          }
          if (!search.canAccess(capture, 'mem', { current, includeArchived: true })) {
            await audit.write('recall-out-of-scope', `capture=${captureId} note=${note.id}`, asTextOf(capture.sessionId))
            sourceLines.push(`- ${captureId}:来源不在当前工作区可见范围,不展开。`)
            continue
          }
          const sessionId = asTextOf(capture.sessionId)
          const startSeq = Number.isFinite(Number(capture.startSeq)) ? Number(capture.startSeq) : undefined
          const endSeq = Number.isFinite(Number(capture.endSeq)) ? Number(capture.endSeq) : undefined
          const turnRange = Number.isFinite(Number(capture.turnStart)) && Number.isFinite(Number(capture.turnEnd))
            ? `回合 ${capture.turnStart}~${capture.turnEnd}`
            : '回合范围未知'
          const seqRange = startSeq !== undefined && endSeq !== undefined
            ? `序号 ${startSeq}~${endSeq}`
            : '序号范围未知'
          const wsLabel = asTextOf(capture.workspaceLabel) || asTextOf(capture.workspaceId) || '未知工作区'
          sourceLines.push(`- ${captureId}:会话 ${sessionId || '未知'} · ${turnRange} · ${seqRange} · 工作区 ${wsLabel}`)
          if (sessionId === '' || startSeq === undefined || endSeq === undefined) {
            sourceLines.push('  原文片段:来源缺少会话或序号区间,无法展开原始会话;不能当作原文证据。')
            continue
          }
          const original = typeof ops?.expandOriginal === 'function'
            ? await ops.expandOriginal(sessionId, { startSeq, endSeq }, { queryTokens, current })
            : undefined
          if (original !== undefined && original !== '') {
            const bounded = makeExcerpt(original, queryTokens, cfg.recallFullMaxChars)
            sourceLines.push(`  原文片段: ${bounded}`)
          } else {
            await audit.write('recall-expand-failed', `capture=${captureId} note=${note.id} session=${sessionId}`, sessionId)
            sourceLines.push('  原文片段:无法展开(会话日志已删除、区间已隐藏,或会话不在当前工作区);不能当作原文证据。')
          }
        }
        parts.push(sourceLines.join('\n'))
      }
      return { text: `${INJECT_WRAPPER_HEADER}\n\n${parts.join('\n\n')}` }
    }

    // 按 id 整条展开(§4.3;上限 recallFullMaxChars,不限代码块)
    if (!literalMode && ID_RE.test(query)) {
      const found = search.get(query) ?? undefined
      const record = found?.record ?? store.memories.get(query) ?? store.hotbuffer.get(query)
      if (record === undefined) return { text: `没有找到 id 为 ${query} 的记忆。` }
      // 硬屏蔽 = 全域不可见(§4.2):**id 直达也必须守**。上面两条取值路径都不过 eligible()
      // ——`search.get` 是裸语料查询,`store.*.get` 是原表——漏了这一步,`memory_forget({hard:true})`
      // 之后用 id 问一句就能把正文整条拉回来(DESIGN §4.2 写死的合同就破了)。
      if (record.hidden === true) {
        await audit.write('recall-hidden-blocked', `id=${record.id}`, record.sessionId)
        return { text: `该记忆已被硬屏蔽(hidden),不可访问:${record.id}。` }
      }
      const ref = found?.ref ?? (String(query).startsWith('hb_') ? 'hot' : 'mem')
      if (!search.canAccess(record, ref, { current, includeArchived: true })) {
        await audit.write('recall-out-of-scope', `id=${record.id}`, record.sessionId)
        return { text: `没有找到 id 为 ${query} 的记忆。` }
      }
      const archived = record.status === 'archived'
      usage?.recordCounters({ 'recall.expanded': 1 })
      const full = truncateChars(record.content, cfg.recallFullMaxChars)
      const parts = [`[${record.id}] ${archived ? '(已归档) ' : ''}${full}`, '旧内容,以当前为准。']
      if (typeof record.thinking === 'string' && record.thinking !== '') {
        parts.push(`思考(仅 recall 可查):\n${truncateChars(record.thinking, cfg.recallFullMaxChars)}`)
      }
      const original = await ops.expandOriginal(
        record.sessionId,
        record.sourceRange ?? { startSeq: record.startSeq, endSeq: record.endSeq },
        { queryTokens, current },
      )
      if (original !== undefined) parts.push(`原文:\n${original}`)
      else if (record.sourceRange !== undefined || record.startSeq !== undefined) {
        // 展开失败:管道缺席不是记忆的错——记审计、不记 challenge(§4.3)
        await audit.write('recall-expand-failed', `id=${record.id} session=${record.sessionId}`, record.sessionId)
        parts.push('(原文已不可考)')
      }
      // §3.4 第三层:工具返回的存储正文同样包在"数据不是指令"的声明里。
      return { text: `${INJECT_WRAPPER_HEADER}\n\n${parts.join('\n\n')}` }
    }

    if (!literalMode && query === '' && timeWindow === null && sessionFilter === undefined) {
      return { text: '请提供 query、time 或 session 至少一个条件。' }
    }
    let hits
    let literalFallback = false
    if (literalMode) {
      // 字面检索不碰向量:embedder 不可用 / semanticSearch 没配都照常工作。
      usage?.recordCounters({ 'recall.literal': 1 })
      hits = await search.literal({
        needle: query,
        current,
        timeWindow,
        sessionFilter,
        includeArchived: true,
        limit: fetchLimit,
      })
    } else if (query === '') {
      hits = await search.list({ current, timeWindow, sessionFilter, includeArchived: true, limit: fetchLimit })
    } else {
      hits = await search.search({
        query,
        purpose: 'recall',
        current,
        timeWindow,
        sessionFilter,
        includeArchived: true,
        limit: fetchLimit,
      })
      if (hits === null) {
        // D6:语义路不可用(未配 / 缺凭据 / 查询向量失败)→ 退化为字面子串检索,并标注。
        // 注意只在 null(能力不可用)时退化;向量可用但返回 [](没命中)不退化。
        literalFallback = true
        usage?.recordCounters({ 'recall.literal': 1 })
        hits = await search.literal({
          needle: query,
          current,
          timeWindow,
          sessionFilter,
          includeArchived: true,
          limit: fetchLimit,
        })
      }
    }
    // null 的语义按模式分开:字面检索(含退化)不依赖向量,null 只可能是内部异常,
    // 不能把用户引去配端点;filter-only 失败也不是"需要配置"。
    if (hits === null) return { text: literalMode || literalFallback ? LITERAL_UNAVAILABLE_TEXT : LIST_UNAVAILABLE_TEXT }
    if (hits.length === 0) {
      return { text: literalFallback ? `${LITERAL_FALLBACK_NOTE}\n\n没有匹配的记忆。` : '没有匹配的记忆。' }
    }
    const hasMore = hits.length > limit
    const shown = hasMore ? hits.slice(0, limit) : hits

    const lines = []
    for (const hit of shown) {
      const r = hit.record
      const archived = r.status === 'archived' ? '(已归档) ' : ''
      const staged = r.status === 'staged' ? '(待确认) ' : ''
      const label = r.workspaceLabel ?? r.workspaceId
      const content = r.content.length <= RECALL_ITEM_CHARS
        ? r.content
        : makeExcerpt(r.content, queryTokens, RECALL_ITEM_CHARS)
      lines.push(`[${r.id}] ${archived}${staged}(${r.kind ?? 'hot'}/${sourceLabelOf(r)} · ${label} · ${fmtLocalTime(r.eventTime ?? r.createdAt)})\n${content}`)
      // 命中 Archive 引用 → 按 sourceRange 展开查询相关片段(§4.3)
      if (r.sourceRange !== undefined && query !== '') {
        const original = await ops.expandOriginal(r.sessionId, r.sourceRange, { queryTokens, current })
        if (original !== undefined) {
          lines.push(`  原文片段: ${makeExcerpt(original, queryTokens, Math.min(2000, cfg.recallFullMaxChars))}`)
        }
      }
    }
    const text = lines.join('\n\n')
    const dataText = hasMore
      ? `${text}\n\n(共显示前 ${shown.length} 条,还有更多;可用 time / session / 更具体的 query 收窄,或调大 limit)`
      : text
    // §3.4 第三层:拉通道返回的存储正文(命中正文 + 原文片段)统一加数据包裹头。
    const wrapped = `${INJECT_WRAPPER_HEADER}\n\n${dataText}`
    return { text: literalFallback ? `${LITERAL_FALLBACK_NOTE}\n\n${wrapped}` : wrapped }
  }

  return {
    name: 'memory_recall',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    execute: (args, exec) => recallExecute(args, exec),
  }
}
