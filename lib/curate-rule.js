/**
 * 行为律法候选与未决判定(§16.4.1 / §16.10.2 / §16.9)。
 *
 * 这一层只放**规则与纯函数**,不放调度、不碰 `search`:
 *  - 未决"是否已决"的判定(同一套规则被三处消费:整理层归档、注入侧读时抑制、
 *    将来的面板诊断)。三处必须共用一份**结论词表**与**字面交集**实现,各写一份必然漂移
 *    ——漂移的外在表现是"页面上说已定、对话里还在问"。
 *  - 行为律法候选的汇总(同一 hint 出现 ≥2 次才提)与生命周期(暂存超期 / 长期无活动归档)。
 *
 * 纪律:
 *  - 判定只读 `content`(§16.4.1 第 2 条),不读别的字段;
 *  - 必须与 pending 有**长度 ≥2 的实词**交集,防"一条'改完了'关掉整个 topic 的未决";
 *  - 候选写入前过与提炼同一道闸(`detectInjection` + `detectSecret`),命中丢弃并审计
 *    `rule-candidate-rejected`(§16.6);
 *  - 行为律法**不进检索语料**(§16.10.2),所以本模块写记录时不调 `search.upsertMemory`。
 */
import { withMemoryWrite } from './dedupe.js'
import { EVENT_CONTENT_MAX } from './extract-items.js'
import { normalizeForMatch, detectInjection, detectSecret, tokenize } from './text.js'
import { ageDays, bestEffort, newId, truncateChars, truncatePlain } from './util.js'
import { overlapSimilarity, topicKeyOf } from './curate-topic.js'
import { isWorkspaceDisabled } from './workspace.js'

/**
 * 结论词表(§16.4.1 第 2 条:集中成一个常量表,不散写在各处)。
 *
 * 刻意保守:只收"这件事定了"的明确说法,不收"决定/确认"这种日常高频词——
 * 误判的代价是一条还没定的问题被悄悄沉底,比漏判危险得多(漏判只是多问一句)。
 */
export const CONCLUSION_WORDS = [
  '定了', '敲定', '改成', '改用', '换成', '不用了', '不再用', '放弃', '取消',
]

/** 结论词检测:只认字面出现(归一后),返回命中的词或 `null`。 */
export function conclusionWordIn(text) {
  const normalized = normalizeForMatch(text)
  if (normalized === '') return null
  for (const word of CONCLUSION_WORDS) {
    if (normalized.includes(word)) return word
  }
  return null
}

/**
 * 两段文本是否至少共享一个**长度 ≥2 的实词**(§16.4.1 第 3 条)。
 *
 * 用 `lib/text.js` 的分词器(CJK 2/3-gram + 标识符二级切分)而不是另造一套:
 * 同一套分词保证"什么算一个词"在检索、未决判定、去重三处是同一个答案。
 */
export function sharesLiteralTerm(a, b) {
  const termsA = new Set(tokenize(normalizeForMatch(a)).filter((token) => token.length >= 2))
  if (termsA.size === 0) return false
  for (const token of tokenize(normalizeForMatch(b))) {
    if (token.length >= 2 && termsA.has(token)) return true
  }
  return false
}

/** pending 的归堆键(空串 = 没有 topic,判不了"同一件事",调用方必须放过)。 */
export function pendingTopicKey(record) {
  return topicKeyOf(record)
}

/** 记录的时间锚:`eventTime` 优先,退化到 `createdAt`(与排序/衰减同一口径)。 */
function timeOf(record) {
  const at = Date.parse(record?.eventTime ?? record?.createdAt ?? '')
  return Number.isNaN(at) ? null : at
}

/**
 * 按 topic 建事件索引(注入侧读时抑制与整理层共用):键是规范化的 topic,值是按时间升序的事件。
 * 只收 `kind='event'` 且非 hidden 的记录——hidden 的内容不该再参与任何判定(§4.3)。
 */
/**
 * 未决归属槽:`workspaceId\0topicKey`。
 *
 * §16.4.1 的四条判据是"同一件事对不对得上";topic 名只在工作区内唯一
 * (A 项目的「部署」和 B 项目的「部署」不是一个话题),所以判定与抑制都必须带工作区,
 * 否则一个项目的结论能关掉另一个项目的未决。
 */
export function pendingSlotKey(record) {
  const topic = pendingTopicKey(record)
  if (topic === '') return ''
  return `${String(record?.workspaceId ?? '')}\u0000${topic}`
}

/** topic → 事件索引(键含工作区;值为按时间升序的事件)。 */
export function buildTopicEventIndex(records) {
  const index = new Map()
  for (const record of records ?? []) {
    if (record?.kind !== 'event' || record.hidden === true) continue
    const key = pendingSlotKey(record)
    if (key === '') continue
    const list = index.get(key)
    if (list === undefined) index.set(key, [record])
    else list.push(record)
  }
  for (const list of index.values()) {
    list.sort((a, b) => (timeOf(a) ?? 0) - (timeOf(b) ?? 0))
  }
  return index
}

/**
 * 找出把这条未决"关掉"的结论事件(§16.4.1 第 1–3 条),没有则 `null`。
 *
 * 四条缺一不可:同一 topic、**晚于**它、正文里有结论词、与它的正文有字面交集。
 * 任何一条缺失都必须判"没关"——误关一条用户还在等答复的问题,比多显示一行更糟。
 *
 * @param pending - `kind='pending'` 的记录
 * @param events - 候选事件(可以是同 topic 的一批,也可以是全部;内部自行按 topic 过滤)
 * @returns `{ event, word } | null`
 */
export function findClosingEvent(pending, events) {
  const key = pendingSlotKey(pending)
  if (key === '') return null
  const pendingAt = timeOf(pending)
  let best = null
  let bestAt = Number.NEGATIVE_INFINITY
  for (const event of events ?? []) {
    if (event?.kind !== 'event' || event.hidden === true) continue
    if (pendingSlotKey(event) !== key) continue
    const at = timeOf(event)
    if (at === null) continue
    if (pendingAt !== null && at <= pendingAt) continue // 必须严格晚于未决
    const word = conclusionWordIn(event.content)
    if (word === null) continue
    if (!sharesLiteralTerm(event.content, pending.content)) continue
    // 多条都满足时取最早的那条:它才是"这件事定了"的那一刻(后续事件可能又在讨论别的)。
    if (at < bestAt) continue
    bestAt = at
    best = { event, word }
  }
  return best
}

// ── 行为律法候选(§16.10.2)──────────────────────────────────────────────────

/** 同一 hint 至少出现几次才提候选(§16.10.2;用户当场说"记住这个习惯"按 2 次计)。 */
export const RULE_MIN_OCCURRENCES = 2

/** 候选落盘的重要度/置信度:行为律法不参与检索排序,这两个值只为满足 schema 必填面。 */
export const RULE_CANDIDATE_IMPORTANCE = 6
export const RULE_CANDIDATE_CONFIDENCE = 0.7

/** 两条 hint 文本算不算"同一个习惯"的重合度阈值(比 topic 严:这里是整句)。 */
export const RULE_TEXT_SIMILARITY = 0.75

/**
 * 用户当场要求"记成习惯"的措辞(§16.8.1:用户明说"记住这个习惯"视为出现 2 次)。
 *
 * 只能按事件正文近似判断:提炼把原话改写成了事件,原话本身不落盘(§16.3.3 不带过程)。
 * 这是**近似**,判不到的代价是"要再出现一次才提",方向安全。
 */
const USER_REMEMBER_RE = /记住(这个|这条|我的)?(习惯|规矩|偏好|做法)|以后(都|就)(这么|这样|照这个)|按这个(习惯|规矩)来/

/** hint 文本归一:NFKC + 大小写折叠 + 去掉空白与标点(分组键)。 */
export function normalizeRuleText(text) {
  if (typeof text !== 'string') return ''
  return text.normalize('NFKC')
    .toLowerCase()
    .replace(/[\s~!@#$%^&*()\-_=+[\]{}\\|;:'",.<>/?`·~!@#$%^&*()\-_=+[\]{}\\|;:'",.<>/?`。，、；：？！…—～《》「」『』【】（）]/g, '')
}

/** 两条 hint 文本的重合度(0–1);用于把"同一习惯的两种说法"并成一簇。 */
export function ruleTextSimilarity(a, b) {
  return overlapSimilarity(normalizeRuleText(a), normalizeRuleText(b))
}

/**
 * 汇总一个工作区里的 hint 出现情况(纯函数)。
 *
 * 两个来源:
 *  ① 事件记录上挂的 `ruleHints`(§16.10.2):写路径的唯一产物;整理层按"同一 hint 出现 ≥2 次"提候选;
 *  ② `kind='rule'` 的既有记录(非归档):用户显式记下或已采纳的准则也算一次出现,
 *     用于"已有准则又被提到"时凑门槛、并刷新它的活动时钟。
 *
 * @returns `[{ text, weight, occurrences, eventIds, sessionId, records }]`,只返回达到次数门槛的
 */
export function collectRuleCandidates({
  records,
  workspaceId,
  minOccurrences = RULE_MIN_OCCURRENCES,
  similarity = RULE_TEXT_SIMILARITY,
  disabledWorkspaces = [],
}) {
  // 停用工作区完全不介入(§2 / §16.8):不为它汇总候选、不刷新任何活动时钟。
  if (workspaceId !== undefined && isWorkspaceDisabled(workspaceId, disabledWorkspaces)) return []
  const occurrences = []
  for (const record of records ?? []) {
    if (record?.hidden === true) continue
    if (workspaceId !== undefined && record.workspaceId !== workspaceId) continue
    if (record.kind === 'rule' && record.status !== 'archived') {
      const text = typeof record.content === 'string' ? record.content.trim() : ''
      if (text === '') continue
      occurrences.push({
        text,
        weight: 1,
        ts: record.createdAt ?? record.eventTime ?? '',
        recordId: record.id,
        sessionId: record.sessionId,
        fromRule: true,
      })
      continue
    }
    // 新版“会话纪要”也携带 ruleHints(capture 没有旧 kind:'event',按 id 前缀与字段识别)。
    if (record.kind !== 'event' && !(typeof record.id === 'string' && record.id.startsWith('c_') && Array.isArray(record.ruleHints))) continue
    if (!Array.isArray(record.ruleHints)) continue
    // 「记住这个习惯」= 用户当场授权,视为出现 2 次(§16.8.1)。
    const explicit = (record.kind === 'event' ? record.source === 'user' : true) && USER_REMEMBER_RE.test(String(record.content ?? ''))
    for (const raw of record.ruleHints) {
      const text = typeof raw === 'string' ? raw.trim() : ''
      if (text === '') continue
      occurrences.push({
        text,
        weight: explicit ? 2 : 1,
        ts: record.createdAt ?? record.eventTime ?? '',
        recordId: record.id,
        sessionId: record.sessionId,
        fromRule: false,
      })
    }
  }

  // 先按规范化文本精确分组,再把"相似但措辞不同"的组并进来(星形:与组代表比)。
  const groups = []
  for (const item of occurrences) {
    const key = normalizeRuleText(item.text)
    if (key === '') continue
    const hit = groups.find((group) => group.key === key
      || ruleTextSimilarity(group.key, key) >= similarity)
    if (hit === undefined) groups.push({ key, items: [item] })
    else hit.items.push(item)
  }

  const out = []
  for (const group of groups) {
    const weight = group.items.reduce((sum, item) => sum + item.weight, 0)
    if (weight < minOccurrences) continue
    // 候选正文优先用**已经是 rule 记录**的那条(用户可能已经在页面见过它);否则用第一条 hint。
    const preferred = group.items.find((item) => item.fromRule) ?? group.items[0]
    // 与事件正文同一个长度上限(§16.3.3 的 120 字):truncatePlain 会补一个省略号,所以只留 max-1。
    const text = truncatePlain(String(preferred.text).trim(), EVENT_CONTENT_MAX - 1)
    out.push({
      text,
      weight,
      occurrences: group.items.length,
      eventIds: [...new Set(group.items.map((item) => item.eventId ?? item.recordId).filter(Boolean))],
      sessionId: preferred.sessionId ?? '',
      workspaceId: workspaceId ?? '',
      records: group.items,
      sourceCaptureIds: [...new Set(group.items
        .map((item) => item.recordId)
        .filter((id) => typeof id === 'string' && id.startsWith('c_')))],
    })
  }
  return out
}

/**
 * 落一批 `kind='rule'` 暂存候选(§16.10.2 生命周期第一跳)。
 *
 * 幂等:同一工作区里已经存在**同义**的 rule 记录(无论 active / staged / archived)就跳过——
 * archived 通常是用户"忽略"过的,重建等于把用户否掉的东西又摆回来。
 *
 * @returns `{ created, rejected, skipped }`:新建 / 过闸被拒 / 已有
 */
export async function stageRuleCandidates({ store, cfg, audit, logger, nowMs = Date.now() }) {
  const records = [
    ...[...store.memories.entries()].map(([, record]) => record),
    ...[...(store.captures?.entries?.() ?? [])].map(([, record]) => record),
  ]
  const disabled = Array.isArray(cfg?.disabledWorkspaces) ? cfg.disabledWorkspaces : []
  /**
   * 已有律法按**工作区**分桶:去重与"重提刷新 lastActiveAt"只认同一工作区的 rule。
   * 旧实现一把 Map 混所有工作区:A 里一条同义或已被忽略的准则会挡住 B 的候选,
   * 还会被 B 的事件刷新 A 的活动时钟——跨项目串扰。
   * @type {Map<string, Map<string, object>>} workspaceId → (规范正文 → rule 记录)
   */
  const ruleByKey = new Map()
  for (const record of records) {
    if (record?.kind !== 'rule') continue
    if (record.hidden === true) continue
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
    const isCapture = record?.kind !== 'event' && record?.kind !== 'rule'
      && typeof record?.id === 'string' && record.id.startsWith('c_') && Array.isArray(record?.ruleHints)
    if (record?.kind !== 'event' && record?.kind !== 'rule' && !isCapture) continue
    if (typeof record.workspaceId !== 'string' || record.workspaceId === '') continue
    // 停用工作区不建候选、不刷新已有律法(§2:完全不介入)。
    if (isWorkspaceDisabled(record.workspaceId, disabled)) continue
    workspaces.add(record.workspaceId)
  }

  let created = 0
  let rejected = 0
  let skipped = 0
  const extraPatterns = Array.isArray(cfg?.injectionGuard?.extraPatterns) ? cfg.injectionGuard.extraPatterns : []
  for (const workspaceId of workspaces) {
    for (const candidate of collectRuleCandidates({ records, workspaceId, disabledWorkspaces: disabled })) {
      const key = normalizeRuleText(candidate.text)
      if (key === '') continue
      // §16.6:候选写入前过与提炼同一道闸;命中即丢弃并审计(规则以 systemPrompt 指令身份
      // 每轮生效,写入时的闸不能当唯一防线,但这一道必须有)。
      const injection = detectInjection(candidate.text, extraPatterns)
      const secret = detectSecret(candidate.text)
      if (injection !== null || secret !== null) {
        rejected += 1
        await bestEffort(audit?.write?.(
          'rule-candidate-rejected',
          `${workspaceId}:命中${injection !== null ? `注入特征 ${injection}` : `密钥形态 ${secret}`},候选丢弃:${truncateChars(candidate.text, 120)}`,
          candidate.sessionId,
        ))
        continue
      }
      const at = new Date(nowMs).toISOString()
      const record = {
        id: newId('m'),
        content: candidate.text,
        kind: 'rule',
        // 行为律法是模型从多次出现里归纳的准则,不是用户原话(来源口径同写路径的 rule 候选)。
        source: 'assistant',
        importance: RULE_CANDIDATE_IMPORTANCE,
        confidence: RULE_CANDIDATE_CONFIDENCE,
        eventTime: typeof candidate.records?.[0]?.ts === 'string' && candidate.records[0].ts !== ''
          ? candidate.records[0].ts
          : at,
        workspaceId,
        sessionId: candidate.sessionId,
        evidence: [],
        status: 'staged',
        stagedBy: 'model',
        createdAt: at,
        // 新候选本身算一次活动,避免"刚生成就按 createdAt 老日期归档"。
        lastActiveAt: at,
        ...(Array.isArray(candidate.sourceCaptureIds) && candidate.sourceCaptureIds.length > 0
          ? { sourceCaptureIds: candidate.sourceCaptureIds }
          : {}),
      }
      // 候选判定、写/刷新、写审计全放进同一条写锁:与硬遗忘序列化,锁内重读来源,不留下遗忘后才落盘的候选或正文审计。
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
        // 只与同一工作区的既有律法比对:别的工作区的同文/已忽略记录不挡本工作区,也不被本工作区刷新。
        const hit = [...bucket.entries()]
          .find(([existing]) => existing === key || ruleTextSimilarity(existing, key) >= RULE_TEXT_SIMILARITY)
        if (hit !== undefined) {
          skipped += 1
          const existing = hit[1]
          // hidden/archived 的既有律法不刷新活动时间;hidden 也不该阻挡以后从其他未遗忘来源重新提出。
          if (existing.hidden === true) {
            bucket.delete(hit[0])
            return
          }
          if (existing.status === 'archived') return
          const sourceCaptureIds = [...new Set([...(existing.sourceCaptureIds ?? []), ...sourceIds])]
          await bestEffort(store.memories.update(existing.id, (cur) => {
            if (cur.hidden === true || cur.status === 'archived') return cur
            return {
              ...cur,
              lastActiveAt: at,
              ...(sourceCaptureIds.length > 0 ? { sourceCaptureIds } : {}),
            }
          }))
          return
        }
        await store.memories.put(record.id, record)
        bucket.set(key, record)
        created += 1
        // 审计也在锁内落:紧接着发生的硬遗忘能看见并打码这条包含候选正文的记录。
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

/**
 * 行为律法生命周期归档(§16.9):暂存超 `stagingAutoArchiveDays` 未确认、active 超
 * `curation.idleDays` 无活动。归档 = `status:'archived'`,不删数据。
 * 计龄都看最近一次活动:staged 用 `lastActiveAt ?? createdAt`(新候选/重新作为候选会刷新
 * lastActiveAt,旧数据没有该字段仍按 createdAt),active 用 `lastActiveAt ?? createdAt ?? eventTime`。
 *
 * @returns `{ archived }`
 */
export async function expireRules({ store, cfg, audit, nowMs = Date.now() }) {
  const idleDays = Number(cfg?.curation?.idleDays)
  const stagingDays = Number(cfg?.stagingAutoArchiveDays)
  let archived = 0
  for (const [id, record] of [...store.memories.entries()]) {
    if (record?.kind !== 'rule' || record.hidden === true) continue
    if (record.status === 'archived') continue
    // 停用工作区完全不介入(§2):其律法既不刷新也不归档。
    if (isWorkspaceDisabled(record.workspaceId, cfg?.disabledWorkspaces)) continue
    let reason = null
    if (record.status === 'staged') {
      // 暂存超时按最近一次成为候选/活动的时间计龄:ruleRestore 会把老归档律法的 lastActiveAt
      // 刷新为重新候选的时刻,否则旧 createdAt 会让它在下一次整理立刻被过期。旧数据无该字段退回 createdAt。
      if (Number.isFinite(stagingDays) && stagingDays > 0
        && ageDays(record.lastActiveAt ?? record.createdAt, nowMs) >= stagingDays) reason = 'rule-staged-expired'
    } else if (record.status === 'active') {
      if (Number.isFinite(idleDays) && idleDays > 0) {
        // §16.9:活动看 lastActiveAt(首次采纳 / 再次出现时刷新);旧记录没有该字段时退回 createdAt。
        const touched = Date.parse(record.lastActiveAt ?? record.createdAt ?? record.eventTime)
        if (Number.isFinite(touched) && touched > 0 && ageDays(new Date(touched).toISOString(), nowMs) >= idleDays) {
          reason = 'rule-idle'
        }
      }
    }
    if (reason === null) continue
    const updated = await bestEffort(withMemoryWrite(() => store.memories.update(id, (cur) => ({ ...cur, status: 'archived' }))))
    if (updated === undefined) continue
    archived += 1
    await bestEffort(audit?.write?.('auto-archive', `${id}(${reason}): ${truncateChars(record.content, 120)}`, record.sessionId))
  }
  return { archived }
}
