/**
 * `memory_forget`(§4.3):归档 / 彻底隐藏,按 id 直接执行或按 query 先回显候选。
 *
 * v1.27 结构重构:从 `lib/tools.js` 拆出(行为不变)。状态变更与级联仍在 `lib/ops.js`
 * (`hardForget` 与控制台「彻底隐藏」共用同一实现);"当前会话/工作区"解析复用
 * `./recall.js` 的 `resolveCurrent`,不复制第二份。
 */
import { bestEffort, truncateChars } from '../util.js'
import { INJECT_WRAPPER_HEADER } from '../admission.js'
import { isRetiredMemoryRecord } from '../retired.js'
import { resolveCurrent } from './recall.js'

const DESCRIPTION = '归档一条主题笔记或隐藏一条热缓冲/纪要(立即退出一切注入;不物理删除,可审计)。按 id 直接执行;按 query 会先回显候选,'
  + '确认后再以 id 执行。query 模式只走 embedding + 本地重排的语义检索;重排/embedding 不可用时明确报不可用及原因,不退回字面匹配,可按 id 执行。'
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
    // 只保留现行控制类记录(行为律法/SOUL 提议)的软归档;退役事件/未决仍走"没有找到"。
    if (memory !== undefined && !isRetiredMemoryRecord(memory)
      && (memory.kind === 'rule' || memory.kind === 'soul' || memory.entity === 'soul')) {
      if (memory.hidden === true) return { text: `该记录已被屏蔽(hidden):${id}。` }
      if (!search.canAccess(memory, 'mem', { current, includeArchived: true })) {
        await audit.write('forget-out-of-scope', `id=${id}`, memory.sessionId)
        return { text: `没有找到 id 为 ${id} 的记忆。` }
      }
      if (hard) return { text: `${memory.kind === 'rule' ? '行为律法' : 'SOUL 提议'}不走记忆工具的彻底隐藏;未改动任何记录,请使用对应专用页签归档或忽略。` }
      // 归档 SOUL 提议 = 用户忽略,必须同时写 soulDecision;否则回执/忽略历史出现状态洞。
      const updated = await bestEffort(store.memories.update(id, (cur) => ({
        ...cur,
        status: 'archived',
        ...(cur.entity === 'soul' || cur.kind === 'soul' ? { soulDecision: 'ignored' } : {}),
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
    if (found === null) {
      let reason = ''
      try {
        reason = typeof search.lastFailure === 'function' ? String(search.lastFailure() ?? '') : ''
      } catch {
        // 取最近失败原因本身出错只回退通用不可用提示,不把用户引去另一条检索路。
        reason = ''
      }
      return { text: `记忆语义检索不可用${reason !== '' ? `:${reason}` : ''};无法用 query 找候选。本次未退回字面匹配;请按 id 执行遗忘,或先确认 embedding 与本地重排模型已就绪。` }
    }
    // 只回显现行笔记/热缓冲候选;退役事件/未决等即使误入检索结果也不展示正文或 id。
    const liveFound = found.filter((hit) => hit?.ref === 'hot'
      ? hit.record?.hidden !== true && !hit.record?.digested
      : hit?.ref === 'mem' && hit.record?.kind === 'note' && hit.record?.hidden !== true)
    if (liveFound.length === 0) {
      return { text: '没有匹配的记忆。' }
    }
    const lines = liveFound.map((h) => `[${h.id}] ${truncateChars(h.record.content, 120)}`)
    // §3.4 第三层:回显的存储正文统一加数据包裹头;操作指引放在数据块之外。
    const wrapped = `${INJECT_WRAPPER_HEADER}\n\n${lines.join('\n')}`
    const footer = '以上尚未执行。确认要遗忘哪条后,用 memory_forget({ id }) 执行;需要彻底屏蔽加 hard=true。'
    return { text: `${wrapped}\n\n${footer}` }
  }

  return {
    name: 'memory_forget',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    execute: (args, exec) => forgetExecute(args, exec),
  }
}
