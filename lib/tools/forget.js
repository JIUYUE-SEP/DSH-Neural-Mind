/**
 * `memory_forget`(§4.3):归档 / 彻底隐藏,按 id 直接执行或按 query 先回显候选。
 *
 * v1.27 结构重构:从 `lib/tools.js` 拆出(行为不变)。状态变更与级联仍在 `lib/ops.js`
 * (`hardForget` 与控制台「彻底隐藏」共用同一实现);"当前会话/工作区"解析复用
 * `./recall.js` 的 `resolveCurrent`,不复制第二份。
 */
import { bestEffort, truncateChars } from '../util.js'
import { INJECT_WRAPPER_HEADER } from '../admission.js'
import { LITERAL_FALLBACK_NOTE, resolveCurrent } from './recall.js'

/** R13a:forget 同 entity 关联条目的回显上限。 */
const FORGET_RELATED_MAX = 10

/** 退化为字面检索后字面路也失败(内部异常):只可能是故障,不引导去配向量端点。 */
const LITERAL_UNAVAILABLE_TEXT = '字面检索不可用:内部异常(已记日志)。请改用 id 直接执行记忆遗忘。'

const DESCRIPTION = '归档一条记忆(立即退出一切注入;不物理删除,可审计)。按 id 直接执行;按 query 会先回显候选与同主体相关记忆,'
  + '确认后再以 id 执行。query 模式在向量路不可用时退化为字面子串检索(结果会明确标注"字面结果,不是语义结果")。'
  + 'hard=true 追加全域访问屏蔽并级联热缓冲副本(原文仍在会话日志里,README 有说明)。'

const PARAMETERS = {
  type: 'object',
  properties: {
    id: { type: 'string', description: '记忆 id(优先);提供 id 才执行' },
    query: { type: 'string', description: '按内容检索候选(只回显,不执行)' },
    hard: { type: 'boolean', description: 'true 时追加 hidden 屏蔽并级联 L0' },
  },
}

export function createForgetTool({ search, store, workspace, audit, ops, isDisabledHere, disabledText }) {
  async function forgetExecute(args, exec) {
    const { current, ws: sessionWs } = await resolveCurrent(workspace, exec)
    if (isDisabledHere(sessionWs)) return { text: disabledText }
    const hard = args?.hard === true
    const id = typeof args?.id === 'string' ? args.id.trim() : ''
    const query = typeof args?.query === 'string' ? args.query.trim() : ''

    if (id !== '') {
      const note = store.notes?.get(id)
      if (note !== undefined) {
        if (note.hidden === true) return { text: `该笔记已被彻底隐藏(hidden):${id}。` }
        if (!search.canAccess(note, 'mem', { current, includeArchived: true })) {
          await audit.write('forget-out-of-scope', `id=${id}`, note.sessionId)
          return { text: `没有找到 id 为 ${id} 的记忆。` }
        }
        if (hard) {
          const result = await ops.hardForget(id)
          if (result.ok !== true) return { text: `屏蔽主题笔记 ${id} 失败:${result.error}。` }
          return { text: `已彻底隐藏主题笔记 ${id},同源受影响笔记 ${Array.isArray(result.notesAffected) ? result.notesAffected.length : 1} 篇。` }
        }
        const result = await ops.archive(id)
        if (result.ok !== true) return { text: `归档主题笔记 ${id} 失败:${result.error}。` }
        return { text: `已归档(archived)主题笔记: ${truncateChars(note.content, 120)}` }
      }
      const capture = store.captures?.get(id)
      if (capture !== undefined) {
        if (capture.hidden === true) return { text: `该会话纪要已被彻底隐藏(hidden):${id}。` }
        if (!search.canAccess(capture, 'mem', { current, includeArchived: true })) {
          await audit.write('forget-out-of-scope', `id=${id}`, capture.sessionId)
          return { text: `没有找到 id 为 ${id} 的记忆。` }
        }
        if (!hard) return { text: `会话纪要是内部底稿,不支持归档;确要彻底遗忘请用 memory_forget({ id: ${id}, hard: true })。` }
        const result = await ops.hardForget(id)
        if (result.ok !== true) return { text: `屏蔽会话纪要 ${id} 失败:${result.error}。` }
        return { text: `已彻底隐藏会话纪要 ${id};受影响主题笔记 ${Array.isArray(result.notesAffected) ? result.notesAffected.length : 0} 篇。` }
      }
      const memory = store.memories.get(id)
      if (memory !== undefined) {
        if (memory.hidden === true) return { text: `该记忆已被屏蔽(hidden):${id}。` }
        if (!search.canAccess(memory, 'mem', { current, includeArchived: true })) {
          await audit.write('forget-out-of-scope', `id=${id}`, memory.sessionId)
          return { text: `没有找到 id 为 ${id} 的记忆。` }
        }
        if (hard) {
          // R1a:hard 的真实处理(级联 L0 / 终止 outbox / 审计打码)与控制台「彻底隐藏」共用一套实现
          const result = await ops.hardForget(id)
          if (result.ok !== true) return { text: `屏蔽 ${id} 失败:${result.error}。` }
          return { text: `已屏蔽(hidden,级联热缓冲副本): ${truncateChars(memory.content, 120)}` }
        }
        // 直接置 archived,立即退出注入(§4.3;不物理删除,可审计)
        // 缺陷 B(v1.27):归档 SOUL 提议 = 用户忽略,必须写 `soulDecision`——否则记录停在
        // "既非采纳也非忽略"的状态洞,`ignoredHistory` 看不见它,回执机制失效。
        const updated = await bestEffort(store.memories.update(id, (cur) => ({
          ...cur,
          status: 'archived',
          ...(cur.entity === 'soul' ? { soulDecision: 'ignored' } : {}),
        })))
        if (updated === undefined) return { text: `记忆 ${id} 更新失败。` }
        search.upsertMemory(updated)
        await audit.write('forget', `${id}: ${truncateChars(memory.content, 120)}`, memory.sessionId)
        return { text: `已归档(archived): ${truncateChars(memory.content, 120)}` }
      }
      const hot = store.hotbuffer.get(id)
      if (hot !== undefined) {
        if (hot.hidden === true) return { text: `该热缓冲条目已被屏蔽(hidden):${id}。` }
        if (!search.canAccess(hot, 'hot', { current, includeArchived: true })) {
          await audit.write('forget-out-of-scope', `id=${id}`, hot.sessionId)
          return { text: `没有找到 id 为 ${id} 的记忆。` }
        }
        if (hard) {
          const result = await ops.hardForget(id)
          if (result.ok !== true) return { text: `屏蔽热缓冲条目 ${id} 失败:${result.error}。` }
          return { text: `已屏蔽热缓冲条目 ${id}。` }
        }
        // L0 条目没有 archived 态(§4.3):hidden 是它唯一能"立即退出一切通道"的状态,
        // 所以软 forget 也走 hidden;但审计必须如实——记成 forget-hard 会让"谁被彻底屏蔽过"
        // 这件事失真,打码也只该发生在 hard(2026-09-17 一致性复核修正)。
        await bestEffort(store.hotbuffer.update(id, (cur) => ({ ...cur, hidden: true })))
        search.removeHot(id)
        await audit.write('forget', `热缓冲 ${id}(L0 无 archived 态,直接 hidden): ${truncateChars(hot.content, 120)}`, hot.sessionId)
        return { text: `已屏蔽热缓冲条目 ${id}(L0 无归档态,按屏蔽处理)。` }
      }
      return { text: `没有找到 id 为 ${id} 的记忆。` }
    }

    if (query === '') return { text: '请提供 id 或 query。' }
    // query 模式:先回显内容、列出同 entity 相关记忆供批量确认,确认后以 id 执行(§4.3)
    let found = await search.search({ query, purpose: 'recall', current, includeArchived: false, limit: 5 })
    let literalFallback = false
    if (found === null) {
      // D6:与 memory_recall 同一退化口径——向量路不可用时用字面子串找候选并明确标注;
      // 候选仍只回显、不执行,确认后以 id 遗忘。
      literalFallback = true
      found = await search.literal({ needle: query, current, includeArchived: false, limit: 5 })
      if (found === null) return { text: LITERAL_UNAVAILABLE_TEXT }
    }
    if (found.length === 0) {
      return { text: literalFallback ? `${LITERAL_FALLBACK_NOTE}\n\n没有匹配的记忆。` : '没有匹配的记忆。' }
    }
    const related = new Map()
    for (const hit of found) {
      const entity = hit.record.entity
      if (entity === undefined) continue
      for (const [mid, m] of store.memories.entries()) {
        if (m.entity !== entity || m.id === hit.id || m.status === 'archived') continue
        if (!search.canAccess(m, 'mem', { current, includeArchived: false })) continue
        related.set(mid, m)
      }
    }
    const lines = found.map((h) => `[${h.id}] ${truncateChars(h.record.content, 120)}`)
    // R13a:关联条目回显上限——记忆库越大,一次 forget 的回显越不能无限涨(总数照给)
    if (related.size > 0) {
      const shownCount = Math.min(related.size, FORGET_RELATED_MAX)
      lines.push('', `同 entity 相关记忆(共 ${related.size} 条,显示前 ${shownCount} 条;如需一并遗忘,逐个以 id 调用):`)
      let shown = 0
      for (const [mid, m] of related) {
        if (shown >= FORGET_RELATED_MAX) break
        lines.push(`[${mid}] ${truncateChars(m.content, 120)}`)
        shown += 1
      }
      if (related.size > FORGET_RELATED_MAX) lines.push(`…另有 ${related.size - FORGET_RELATED_MAX} 条未列出`)
    }
    // §3.4 第三层:回显的存储正文统一加数据包裹头;操作指引放在数据块之外。
    const wrapped = `${INJECT_WRAPPER_HEADER}\n\n${lines.join('\n')}`
    const footer = '以上尚未执行。确认要遗忘哪条后,用 memory_forget({ id }) 执行;需要彻底屏蔽加 hard=true。'
    return { text: literalFallback ? `${LITERAL_FALLBACK_NOTE}\n\n${wrapped}\n\n${footer}` : `${wrapped}\n\n${footer}` }
  }

  return {
    name: 'memory_forget',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    execute: (args, exec) => forgetExecute(args, exec),
  }
}
