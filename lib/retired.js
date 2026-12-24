/**
 * 已退役的旧式记忆种类。
 *
 * 旧事件/未决产品能力已整条移除:新代码不再产出它们,也不得把仍躺在旧存储表里的历史行
 * 重新当成记忆读取/检索/注入/操作。共享 `store.memories` 表仍保行为律法(`kind='rule'`)
 * 与 SOUL 提议(`kind='soul'`)——它们不是事件/未决,继续正常使用。
 */
export function isRetiredMemoryRecord(record) {
  const kind = record?.kind
  return kind === 'event' || kind === 'pending'
}

/**
 * 现行 SOUL 提议只认专用 kind。旧事件/未决即使历史夹具或损坏数据里带着
 * `entity:'soul'`,也不得进入 SOUL 列表、采纳、忽略、周回顾、去重或预算统计。
 */
export function isSoulProposalRecord(record) {
  return record?.kind === 'soul'
}

/** 已退役旧通道专有的历史审计种类(现行 notes/规则/SOUL 路径不再写这些 kind)。 */
const RETIRED_AUDIT_KINDS = new Set([
  'extract-created', 'staging-staged', 'staging-confirmed', 'staging-rejected',
  'staging-auto-archived', 'staging-superseded', 'auto-archive', 'memory-sensitive-set',
  'dedupe-hit', 'duplicate-r2', 'extract-batch-done', 'reinforce', 'challenge',
])

/** 收集共享旧表里仍在原地的退役记录 id,仅供展示层识别历史审计引用。 */
export function retiredAuditIds(store) {
  const ids = []
  for (const [key, record] of store?.memories?.entries?.() ?? []) {
    if (!isRetiredMemoryRecord(record)) continue
    ids.push(typeof record.id === 'string' && record.id !== '' ? record.id : key)
  }
  return ids
}

/**
 * 历史审计底层数据不删除;但展示层不能借旧审计行回显已退役事件/未决的正文或 id。
 * 只替换可疑行的 detail,保留时间与 kind 供历史留档。
 */
export function redactRetiredAudit(entry, retiredIds) {
  if (entry === null || typeof entry !== 'object') return entry
  const detail = typeof entry.detail === 'string' ? entry.detail : ''
  const referencesRetired = retiredIds.some((id) => id !== '' && detail.includes(id))
  if (!RETIRED_AUDIT_KINDS.has(entry.kind) && !referencesRetired) return entry
  return { ...entry, detail: '旧事件/未决记录已退役,历史审计内容不再展示原文或编号。' }
}
