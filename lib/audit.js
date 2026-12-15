/**
 * 审计(§8):写插件自有 storageDomain 审计表,不碰会话日志。
 * 拦截、降级、死信、展开失败、配额降级等全在这里,可人工翻案。
 */
import { bestEffort, newId, nowIso, truncateChars } from './util.js'

const AUDIT_MAX_ENTRIES = 2000

export function createAudit({ store, logger }) {
  let sincePrune = 0

  async function write(kind, detail, sessionId) {
    const entry = {
      id: newId('au'),
      ts: nowIso(),
      kind,
      detail: truncateChars(String(detail), 500),
      ...(sessionId !== undefined ? { sessionId: String(sessionId) } : {}),
    }
    try {
      await store.audit.put(entry.id, entry)
      sincePrune += 1
      if (sincePrune >= 100) {
        sincePrune = 0
        await prune()
      }
    } catch (error) {
      logger.info(`memory: 审计写入失败(已忽略): ${error?.message ?? error}`)
    }
  }

  /**
   * 有界:超上限删最老。**例外:永久保留最新一条 `soul-review-run`**——
   * 它是 SOUL 周回顾频率的锚点(`soulreview.lastReviewTs` 只读审计表);被裁掉会让
   * "距上次回顾满 N 天"的判据提前失效、重复触发周回顾。只钉这一条,上限最多多 1 条。
   */
  async function prune() {
    const all = [...store.audit.entries()]
    if (all.length <= AUDIT_MAX_ENTRIES) return
    all.sort((a, b) => (a[1].ts < b[1].ts ? -1 : a[1].ts > b[1].ts ? 1 : 0))
    /** 最新一条周回顾标记(按 ts 升序排完后最后命中的那条)。 */
    let pinnedId = null
    for (const [id, row] of all) {
      if (row?.kind === 'soul-review-run') pinnedId = id
    }
    let excess = all.length - AUDIT_MAX_ENTRIES
    for (const [id] of all) {
      if (excess <= 0) break
      if (id === pinnedId) continue
      await bestEffort(store.audit.delete(id))
      excess -= 1
    }
  }

  return {
    write,
    prune,
    list: () => [...store.audit.entries()].map(([, v]) => v),
  }
}
