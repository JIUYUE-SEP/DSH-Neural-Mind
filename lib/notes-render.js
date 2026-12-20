/**
 * 主题笔记的注入渲染:短笔记整条带;长笔记只带标题、范围、当前结论与命中段并标“节选”。
 * 注入与召回试验台共用本函数,避免两处口径漂移。
 */
export const NOTE_FULL_MAX_CHARS = 800

function headerOf(note) {
  const label = note.scope === 'global' ? '关于用户' : (note.workspaceLabel ?? note.workspaceId ?? '')
  const date = String(note.updatedAt ?? note.createdAt ?? '').slice(0, 10)
  return `[${note.id}] [${label} · ${date}]`
}

export function renderNoteHit(hit, { fullMaxChars = NOTE_FULL_MAX_CHARS, maxChars = Infinity } = {}) {
  const note = hit.record
  const content = String(note.content ?? '')
  const header = headerOf(note)
  const summaryBlock = (note.blocks ?? []).find((b) => b.role === 'summary')
  const hitBlock = Array.isArray(note.blocks)
    ? note.blocks.find((b) => b.id === hit.hitChunkBlockId && b.role === hit.hitChunkRole)
    : undefined
  const canFull = content.length <= fullMaxChars && (hitBlock === undefined || hitBlock.role === 'summary' || hitBlock.text.length <= fullMaxChars)
  const fullText = `${header}\n${content}`
  // 剩余预算放得下整篇就整篇;否则优先退回“标题+范围+当前结论+命中段”的节选,而不是把整篇跳过。
  if (canFull && fullText.length <= maxChars) return { text: fullText, mode: 'full', blockIds: [] }
  const lines = [header, `【${note.title}】`, `范围：${note.scopeNote}`]
  if (summaryBlock !== undefined) lines.push(summaryBlock.text)
  if (hitBlock !== undefined && hitBlock.id !== summaryBlock?.id) lines.push(hitBlock.text)
  lines.push('（节选）')
  const excerptText = lines.join('\n')
  return { text: excerptText, mode: 'excerpt', blockIds: [summaryBlock?.id, hitBlock?.id].filter(Boolean) }
}

/** 消息里实际放入的一行(带 "- " 前缀),预算以这个最终字符串长度为准。 */
export function renderNoteLine(hit, opts) {
  return `- ${renderNoteHit(hit, opts).text}`
}
