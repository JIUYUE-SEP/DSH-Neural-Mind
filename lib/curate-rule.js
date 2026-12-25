/**
 * 行为律法候选(§16.10.2 / §16.9):只从“会话纪要上的 ruleHints”与既有律法记录汇总候选,
 * 达门槛后落 `kind='rule'` 的暂存候选,等你到律法页采纳才生效。
 *
 * 旧式事件/未决已整条退役:这里不再读取 `event`/`pending`,也没有未决判定/归档逻辑。
 * 行为律法不进检索语料(§16.10.2),写记录时不调 `search.upsertMemory`。
 */
import { withMemoryWrite } from './dedupe.js'
import { detectInjection, detectSecret, tokenize } from './text.js'
import { bestEffort, newId, truncateChars, truncatePlain } from './util.js'
import { isPrivateWorkspace, isWorkspaceDisabled } from './workspace.js'

/** 候选正文长度上限(与旧事件正文同口径):truncatePlain 会补一个省略号,所以只留 max-1。 */
const RULE_TEXT_MAX = 120

/** 同一 hint 至少出现几次才提候选(§16.10.2;用户当场说“记住这个习惯”按 2 次计)。 */
export const RULE_MIN_OCCURRENCES = 2

/** 候选落盘的重要度/置信度:行为律法不参与检索排序,这两个值只为满足 schema 必填面。 */
export const RULE_CANDIDATE_IMPORTANCE = 6
export const RULE_CANDIDATE_CONFIDENCE = 0.7

/** 两条 hint 文本算不算“同一个习惯”的重合度阈值(比 topic 严:这里是整句)。 */
export const RULE_TEXT_SIMILARITY = 0.75

/**
 * 用户当场要求“记成习惯”的措辞(§16.8.1:用户明说“记住这个习惯”视为出现 2 次)。
 * 手动/保真纪要里的原话按近似匹配计两次;判不到的代价只是要再出现一次。
 */
const USER_REMEMBER_RE = /记住(这个|这条|我的)?(习惯|规矩|偏好|做法)|以后(都|就)(这么|这样|照这个)|按这个(习惯|规矩)来/

/** hint 文本归一:NFKC + 大小写折叠 + 去掉空白与标点(分组键)。 */
export function normalizeRuleText(text) {
  if (typeof text !== 'string') return ''
  return text.normalize('NFKC')
    .toLowerCase()
    .replace(/[\s~!@#$%^&*()\-_=+[\]{}\\|;:'",.<>/?`·~!@#$%^&*()\-_=+[\]{}\\|;:'",.<>/?`。，、；：？！…—～《》「」『』【】（）]/g, '')
}

/** 两段已归一文本的重合度(0–1):分词后取 |交集| / min(|A|,|B|),与旧版规则相似度同口径。 */
function overlapSimilarity(a, b) {
  const keyA = typeof a === 'string' ? a : ''
  const keyB = typeof b === 'string' ? b : ''
  if (keyA === '' || keyB === '') return 0
  if (keyA === keyB) return 1
  const tokensA = new Set(tokenize(keyA))
  const tokensB = new Set(tokenize(keyB))
  if (tokensA.size === 0 || tokensB.size === 0) return 0
  let shared = 0
  for (const token of tokensA) if (tokensB.has(token)) shared += 1
  return shared / Math.min(tokensA.size, tokensB.size)
}
/** 两条 hint 文本的重合度(0–1);用于把“同一习惯的两种说法”并成一簇。 */
export function ruleTextSimilarity(a, b) {
  return overlapSimilarity(normalizeRuleText(a), normalizeRuleText(b))
}

/** 是否是现行会话纪要(capture):旧事件/未决与其它记录都不算来源。 */
function isRuleSourceCapture(record) {
  return record?.kind !== 'rule'
    && typeof record?.id === 'string' && record.id.startsWith('c_') && Array.isArray(record?.ruleHints)
}

/**
 * 汇总一个工作区里的 hint 出现情况(纯函数)。
 * 来源:① 会话纪要上的 `ruleHints`;② 既有 `kind='rule'` 记录(非归档)也算一次出现。
 * @returns `[{ text, weight, occurrences, eventIds, sessionId, records }]`,只返回达到次数门槛的
 */
export function collectRuleCandidates({
  records,
  workspaceId,
  minOccurrences = RULE_MIN_OCCURRENCES,
  similarity = RULE_TEXT_SIMILARITY,
  disabledWorkspaces = [],
  privateWorkspaces = [],
}) {
  if (workspaceId !== undefined && isWorkspaceDisabled(workspaceId, disabledWorkspaces)) return []
  if (workspaceId !== undefined && isPrivateWorkspace(workspaceId, privateWorkspaces)) return []
  const occurrences = []
  for (const record of records ?? []) {
    if (record?.hidden === true) continue
    if (workspaceId !== undefined && record.workspaceId !== workspaceId) continue
    if (isWorkspaceDisabled(record.workspaceId, disabledWorkspaces)) continue
    if (isPrivateWorkspace(record.workspaceId, privateWorkspaces)) continue
    if (record.kind === 'rule' && record.status !== 'archived') {
      const text = typeof record.content === 'string' ? record.content.trim() : ''
      if (text === '') continue
      occurrences.push({
        text, weight: 1, ts: record.createdAt ?? record.eventTime ?? '',
        recordId: record.id, sessionId: record.sessionId, fromRule: true,
      })
      continue
    }
    // 只认现行会话纪要;旧式 event/pending 即使仍在存储里也绝不参与律法候选汇总。
    if (!isRuleSourceCapture(record)) continue
    const explicit = USER_REMEMBER_RE.test(String(record.content ?? ''))
    for (const raw of record.ruleHints) {
      const text = typeof raw === 'string' ? raw.trim() : ''
      if (text === '') continue
      occurrences.push({
        text, weight: explicit ? 2 : 1, ts: record.createdAt ?? record.eventTime ?? '',
        recordId: record.id, sessionId: record.sessionId, fromRule: false,
      })
    }
  }

  const groups = []
  for (const item of occurrences) {
    const key = normalizeRuleText(item.text)
    if (key === '') continue
    const hit = groups.find((group) => group.key === key || ruleTextSimilarity(group.key, key) >= similarity)
    if (hit === undefined) groups.push({ key, items: [item] })
    else hit.items.push(item)
  }

  const out = []
  for (const group of groups) {
    const weight = group.items.reduce((sum, item) => sum + item.weight, 0)
    if (weight < minOccurrences) continue
    const preferred = group.items.find((item) => item.fromRule) ?? group.items[0]
    const text = truncatePlain(String(preferred.text).trim(), RULE_TEXT_MAX - 1)
    out.push({
      text, weight, occurrences: group.items.length,
      eventIds: [...new Set(group.items.map((item) => item.eventId ?? item.recordId).filter(Boolean))],
      sessionId: preferred.sessionId ?? '', workspaceId: workspaceId ?? '', records: group.items,
      sourceCaptureIds: [...new Set(group.items
        .map((item) => item.recordId)
        .filter((id) => typeof id === 'string' && id.startsWith('c_')))],
    })
  }
  return out
}

/**
 * 落一批 `kind='rule'` 暂存候选。幂等:同工作区已有同义 rule(无论状态)就跳过;
 * archived 是用户忽略过的,不重建。候选先过注入/密钥闸,写锁内复查来源纪要仍在。
 */
export async function stageRuleCandidates({ store, cfg, audit, logger, nowMs = Date.now() }) {
  const records = [
    ...[...store.memories.entries()].map(([, record]) => record),
    ...[...(store.captures?.entries?.() ?? [])].map(([, record]) => record),
  ]
  const disabled = Array.isArray(cfg?.disabledWorkspaces) ? cfg.disabledWorkspaces : []
  const privateList = Array.isArray(cfg?.privateWorkspaces) ? cfg.privateWorkspaces : []
  const ruleByKey = new Map()
  for (const record of records) {
    if (record?.kind !== 'rule' || record.hidden === true) continue
    const key = normalizeRuleText(record.content)
    if (key === '') continue
    const bucketKey = String(record.workspaceId ?? '')
    let bucket = ruleByKey.get(bucketKey)
    if (bucket === undefined) {
      bucket = new Map()
      ruleByKey.set(bucketKey, bucket)
    }
    bucket.set(key, record)
  }
  const workspaces = new Set()
  for (const record of records) {
    if (record?.kind !== 'rule' && !isRuleSourceCapture(record)) continue
    if (typeof record.workspaceId !== 'string' || record.workspaceId === '') continue
    if (isWorkspaceDisabled(record.workspaceId, disabled)) continue
    if (isPrivateWorkspace(record.workspaceId, privateList)) continue
    workspaces.add(record.workspaceId)
  }

  let created = 0
  let rejected = 0
  let skipped = 0
  const extraPatterns = Array.isArray(cfg?.injectionGuard?.extraPatterns) ? cfg.injectionGuard.extraPatterns : []
  for (const workspaceId of workspaces) {
    for (const candidate of collectRuleCandidates({
      records, workspaceId, disabledWorkspaces: disabled, privateWorkspaces: privateList,
    })) {
      const key = normalizeRuleText(candidate.text)
      if (key === '') continue
      const injection = detectInjection(candidate.text, extraPatterns)
      const secret = detectSecret(candidate.text)
      if (injection !== null || secret !== null) {
        rejected += 1
        const hits = []
        if (injection !== null) hits.push(`注入特征 ${injection}`)
        if (secret !== null) hits.push(`密钥形态 ${secret}`)
        await bestEffort(audit?.write?.(
          'rule-candidate-rejected',
          `${workspaceId}:命中${hits.join('、')},候选丢弃(长度 ${[...candidate.text].length} 字,不记录原文)`,
          candidate.sessionId,
        ))
        continue
      }
      const at = new Date(nowMs).toISOString()
      const record = {
        id: newId('m'),
        content: candidate.text,
        kind: 'rule',
        source: 'assistant',
        importance: RULE_CANDIDATE_IMPORTANCE,
        confidence: RULE_CANDIDATE_CONFIDENCE,
        eventTime: typeof candidate.records?.[0]?.ts === 'string' && candidate.records[0].ts !== ''
          ? candidate.records[0].ts : at,
        workspaceId,
        sessionId: candidate.sessionId,
        status: 'staged',
        stagedBy: 'model',
        createdAt: at,
        lastActiveAt: at,
        ...(Array.isArray(candidate.sourceCaptureIds) && candidate.sourceCaptureIds.length > 0
          ? { sourceCaptureIds: candidate.sourceCaptureIds } : {}),
      }
      await withMemoryWrite(async () => {
        const sourceIds = Array.isArray(candidate.sourceCaptureIds) ? candidate.sourceCaptureIds : []
        if (sourceIds.length > 0 && sourceIds.some((id) => {
          const cap = store.captures?.get(id)
          return cap === undefined || cap.hidden === true || cap.status === 'hidden'
        })) return
        let bucket = ruleByKey.get(String(workspaceId))
        if (bucket === undefined) {
          bucket = new Map()
          ruleByKey.set(String(workspaceId), bucket)
        }
        const hit = [...bucket.entries()]
          .find(([existing]) => existing === key || ruleTextSimilarity(existing, key) >= RULE_TEXT_SIMILARITY)
        if (hit !== undefined) {
          skipped += 1
          const existing = hit[1]
          if (existing.hidden === true) {
            bucket.delete(hit[0])
            return
          }
          if (existing.status === 'archived') return
          const sourceCaptureIds = [...new Set([...(existing.sourceCaptureIds ?? []), ...sourceIds])]
          await bestEffort(store.memories.update(existing.id, (cur) => {
            if (cur.hidden === true || cur.status === 'archived') return cur
            const next = { ...cur, lastActiveAt: at, ...(sourceCaptureIds.length > 0 ? { sourceCaptureIds } : {}) }
            // 旧库记录可能带已废弃的 evidence;更新时顺手剥离,不让它随对象展开继续留存。
            delete next.evidence
            return next
          }))
          return
        }
        await store.memories.put(record.id, record)
        bucket.set(key, record)
        created += 1
        await bestEffort(audit?.write?.(
          'rule-candidate-staged',
          `${workspaceId}:hint 出现 ${candidate.weight} 次(记录 ${candidate.occurrences} 条)→ 暂存候选 ${record.id}:${truncateChars(candidate.text, 120)}`,
          candidate.sessionId,
        ))
        return record
      })
      if (store.memories.get(record.id) !== undefined && store.memories.get(record.id).hidden !== true) {
        logger?.info?.(`memory: 行为律法候选已暂存(${candidate.weight} 次出现): ${truncateChars(candidate.text, 60)}`)
      }
    }
  }
  return { created, rejected, skipped }
}
