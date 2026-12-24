/**
 * 来源档位(历史兼容):主题笔记与律法记录只保留通用 source / confirmedByUser 字段,
 * 工具回显和界面共用 `sourceTier` 做只读展示。旧记忆通道的“按原文角色反推来源”、
 * `userQuote` 原话核验与历史回填已随旧提炼/记住路径移除。
 */
export function sourceTier(record) {
  if (record?.confirmedByUser === true) return 'confirmed'
  const source = record?.source
  if (source === 'user') return 'user'
  if (source === 'unknown') return 'unknown'
  return typeof source === 'string' && source !== '' ? source : 'assistant'
}
