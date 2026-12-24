/**
 * 「关于用户」页签动作:全局主题笔记列表、归档、恢复、彻底隐藏。
 *
 * 只服务新版主题笔记(note);状态变更与遗忘级联复用 `lib/ops.js`(与 `memory_forget` 同一口径),
 * 这里只做入参校验与展示行装配。请求校验沿用 `lib/api.js` 的同源 JSON 路由闸门,不新开路由。
 * 列表只返回 `scope === 'global'` 且 `hidden !== true` 的笔记;hidden 不提供任何读取入口。
 */
import { asText } from './shared.js'
import { normalizeBranchNames } from '../workspace.js'

/** 列表行:只下发展示所需字段,不下发向量本体。来源工作区由来源纪要回查。 */
function noteRowOf(note, store) {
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
      // 单条来源纪要读不到时按"无来源工作区"展示,不让整篇笔记列表失败
      capture = undefined
    }
    const id = asText(capture?.workspaceId)
    if (id === '' || seen.has(id)) continue
    seen.add(id)
    sourceWorkspaces.push({ id, label: asText(capture?.workspaceLabel) || id })
  }
  const revision = Number(note.revision)
  const branchNames = normalizeBranchNames(note.branchNames)
  return {
    id: asText(note.id),
    kind: 'note',
    scope: 'global',
    title: asText(note.title),
    scopeNote: asText(note.scopeNote),
    content: typeof note.content === 'string' ? note.content : '',
    blocks: Array.isArray(note.blocks)
      ? note.blocks.map((block) => ({ id: asText(block?.id), role: asText(block?.role), text: asText(block?.text) }))
      : [],
    status: note.status === 'archived' ? 'archived' : 'active',
    revision: Number.isFinite(revision) ? revision : 0,
    createdAt: asText(note.createdAt),
    updatedAt: asText(note.updatedAt) || asText(note.createdAt),
    archiveReason: asText(note.archiveReason),
    sourceCaptureIds,
    sourceWorkspaces,
    ...(branchNames.length > 0 ? { branchNames } : {}),
  }
}

export function createNotesHandlers({ store, ops }) {
  /** 当前全局主题笔记(含已归档,排除已彻底隐藏),按更新时间新→旧。 */
  function noteList() {
    const rows = []
    let entries = []
    try {
      entries = store?.notes?.entries?.() ?? []
    } catch {
      // 笔记表读取异常按空列表处理,页面显示空态而不是整页报错
      entries = []
    }
    for (const [, note] of entries) {
      if (note === null || typeof note !== 'object') continue
      if (note.scope !== 'global' || note.hidden === true) continue
      rows.push(noteRowOf(note, store))
    }
    rows.sort((a, b) => {
      if (a.updatedAt === b.updatedAt) return a.id.localeCompare(b.id)
      return a.updatedAt < b.updatedAt ? 1 : -1
    })
    return { ok: true, total: rows.length, rows }
  }

  /** 入参校验:只接受已存在的主题笔记 id,不把旧记忆/热缓冲/纪要 id 混进笔记专用动作。 */
  function findNote(payload) {
    const id = asText(payload?.id).trim()
    if (id === '') return { error: { ok: false, code: 'missing-id', error: '缺少主题笔记 id' } }
    let note
    try {
      note = store?.notes?.get?.(id)
    } catch {
      // 笔记表读取异常按"不存在"回应,不把存储错误伪装成操作成功
      note = undefined
    }
    // 本页动作只管理全局【关于用户】笔记;工作区笔记不通过该接口归档/隐藏,避免误操作与展示作用域串位。
    if (note === undefined || note === null || note.scope !== 'global') {
      return { error: { ok: false, code: 'note-not-found', error: '主题笔记不存在' } }
    }
    return { id, note }
  }

  async function noteArchive(payload) {
    const target = findNote(payload)
    if (target.error !== undefined) return target.error
    if (ops === undefined) return { ok: false, error: '记忆操作未接线' }
    const result = await ops.archive(target.id)
    if (result.ok !== true) return { ok: false, error: result.error }
    return { ok: true, note: noteRowOf(result.record, store) }
  }

  async function noteRestore(payload) {
    const target = findNote(payload)
    if (target.error !== undefined) return target.error
    if (ops === undefined) return { ok: false, error: '记忆操作未接线' }
    const result = await ops.restore(target.id)
    if (result.ok !== true) return { ok: false, error: result.error }
    return { ok: true, note: noteRowOf(result.record, store) }
  }

  async function noteHide(payload) {
    const target = findNote(payload)
    if (target.error !== undefined) return target.error
    if (ops === undefined) return { ok: false, error: '记忆操作未接线' }
    const result = await ops.hardForget(target.id)
    if (result.ok !== true) return { ok: false, error: result.error }
    // 彻底隐藏的正文不再回传给浏览器;只回 id 与受级联影响的笔记 id(用于提示/刷新)。
    return {
      ok: true,
      hidden: true,
      id: target.id,
      notesAffected: Array.isArray(result.notesAffected) ? result.notesAffected.filter((id) => typeof id === 'string') : [],
    }
  }

  return { noteList, noteArchive, noteRestore, noteHide }
}
