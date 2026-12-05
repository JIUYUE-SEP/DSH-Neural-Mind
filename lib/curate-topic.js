/**
 * topic 归一与合并(§16.8.5):名字不同、实为同一件事的 topic 合并成一条。
 *
 * 三条写死的口径:
 *  - **只改名,不建别名表**(§16.17):合并 = 把事件记录的 `topic` 改成目标名,
 *    `topics.mergedFrom` 只记来源名;topic 记录的 id 由 `(workspaceId, 规范名)` 决定,
 *    所以目标名字的 id 从头到尾不变。
 *  - **只在同一个 `workspaceId` 内合并**:两个项目里都有"改注入",合在一起会把
 *    甲项目的事说成乙项目的(§16.11.1 的同一类代价)。
 *  - **相似度阈值是模块参数,不做配置项**:它是"归并得像不像"的实现细节,
 *    暴露成旋钮只会让人为了让两条合并去调参;测试要构造场景时直接传参。
 *
 * 合并必须重灌检索语料(§16.8.5):`search.upsertMemory(record)` 是唯一重索引入口
 * (`lib/extract.js`、`lib/ops.js` 都这么做),不重灌的话内存语料里还是旧 topic,
 * 注入侧的"到哪了"聚合会读错。
 */
import { withMemoryWrite } from './dedupe.js'
import { bestEffort } from './util.js'
import { tokenize } from './text.js'

/**
 * 相似度阈值(重合度,见 `topicSimilarity`)。默认 0.6:实测"把整流改成事件模型"与
 * "整流改成事件模型"这类同一件事的两种写法落在 0.6–0.85,而"改注入"与"改配置"恒为 0。
 */
export const DEFAULT_TOPIC_SIMILARITY = 0.6

/** 标点与空白:匹配时一律不参与比较(全角标点经 NFKC 已折成半角)。 */
const TOPIC_PUNCT_RE = /[\s~!@#$%^&*()\-_=+[\]{}\\|;:'",.<>/?`·~!@#$%^&*()\-_=+[\]{}\\|;:'",.<>/?`。，、；：？！…—～《》「」『』【】（）]/g

/**
 * topic 显示名归一:NFKC(全角英数/标点收敛)+ trim + 空白折叠。
 * 不改动文字本身——"记忆 整理"归成"记忆 整理",显示名不该被悄悄改写。
 */
export function normalizeTopicName(raw) {
  if (typeof raw !== 'string') return ''
  return raw.normalize('NFKC').replace(/\s+/g, ' ').trim()
}

/** 匹配键:显示名再折掉空白、标点与大小写。空 topic 的键是 `''`(调用方据此跳过)。 */
export function topicMatchKey(raw) {
  return normalizeTopicName(raw).replace(TOPIC_PUNCT_RE, '').toLowerCase()
}

/**
 * 记录的归堆键(整理层与注入侧共用):topic 走同一套匹配键;空串 = 没有 topic。
 * `pendingSlotKey` 在它前面再拼 `workspaceId`,所以"同 topic"的判定只有一个出处。
 */
export function topicKeyOf(record) {
  return typeof record?.topic === 'string' ? topicMatchKey(record.topic) : ''
}

/**
 * 两段已归一的文本的重合度(0–1):分词后取 `|交集| / min(|A|,|B|)`。
 *
 * 为什么不用 Jaccard:"把整流改成事件模型"与"整流改成事件模型"是包含关系,
 * Jaccard 会被长句的那一半差异压低到 0.4 以下,漏合并;重合度对"同一件事多说了半句"
 * 更宽容,而"改注入"与"改配置"这类真正不同的名字交集为空,仍然是 0。
 *
 * 分词用 `lib/text.js` 的同一套(CJK 2/3-gram):不同模块各造一套分词必然漂移。
 * 行为律法的 hint 相似度(§16.10.2)也复用这一个实现,只是先各自归一再传进来。
 */
export function overlapSimilarity(a, b) {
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

/** 两个 topic 名字的相似度(0–1);归一成匹配键后走共用的重合度实现。 */
export function topicSimilarity(a, b) {
  return overlapSimilarity(topicMatchKey(a), topicMatchKey(b))
}

/**
 * 把一组 topic 名字聚成簇(星形聚类:每个簇只跟**簇心**比)。
 *
 * 排序决定簇心:事件多的优先(它才是用户实际在用的名字),平手按名字字典序。
 * 星形而不是"两两全连通":全连通会把"A≈B、B≈C 但 A≉C"的链整串并成一条,
 * 主题归并的代价是错的,宁可少合并。
 *
 * @param rows - `[{ name, eventIds, latestAt }]`
 * @returns `[{ canonical: row, members: row[] }]`(簇内成员含簇心自己)
 */
export function clusterTopicNames(rows, { threshold = DEFAULT_TOPIC_SIMILARITY } = {}) {
  const ordered = [...rows].sort((a, b) => (b.eventIds.length - a.eventIds.length)
    || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const used = new Set()
  const clusters = []
  for (let i = 0; i < ordered.length; i += 1) {
    if (used.has(i)) continue
    used.add(i)
    const members = [ordered[i]]
    const key = topicMatchKey(ordered[i].name)
    for (let j = i + 1; j < ordered.length; j += 1) {
      if (used.has(j)) continue
      if (topicSimilarity(key, topicMatchKey(ordered[j].name)) < threshold) continue
      used.add(j)
      members.push(ordered[j])
    }
    clusters.push({ canonical: ordered[i], members })
  }
  return clusters
}

/** 时间串比较:空串沉底(`latestAt` 用)。 */
function laterOf(a, b) {
  const left = String(a ?? '')
  const right = String(b ?? '')
  return left > right ? left : right
}

/**
 * 一个工作区的归并计划(纯函数,不碰 store)。
 *
 * @param options.events - 该工作区的**全部**非 hidden 事件(改名要覆盖旧事件,不能只看新增)
 * @param options.topics - 该工作区已有的 topic 记录(只为拿 `overview` / `mergedFrom` 的旧值)
 * @param options.threshold - 相似度阈值(测试注入)
 * @returns `{ clusters, pairs }`:clusters 用于写 topic 记录,pairs 用于改名(`from` → `to`)
 */
export function planWorkspaceTopics({ events, topics = [], threshold = DEFAULT_TOPIC_SIMILARITY }) {
  const byName = new Map()
  for (const event of events) {
    if (event?.kind !== 'event' || event.hidden === true) continue
    const raw = typeof event.topic === 'string' ? event.topic : ''
    if (topicMatchKey(raw) === '') continue // 没有归堆键的事件不参与(写路径的清洗闸已挡过一道)
    const name = normalizeTopicName(raw)
    const row = byName.get(name) ?? { name, eventIds: [], latestAt: '' }
    if (typeof event.id === 'string') row.eventIds.push(event.id)
    row.latestAt = laterOf(row.latestAt, event.eventTime ?? event.createdAt)
    byName.set(name, row)
  }
  const clusters = clusterTopicNames([...byName.values()], { threshold })
  const previous = new Map()
  for (const topic of topics) {
    if (topic === null || typeof topic !== 'object') continue
    previous.set(normalizeTopicName(topic.name), topic)
  }

  const pairs = []
  const rows = []
  for (const cluster of clusters) {
    const canonicalRow = cluster.canonical
    const name = normalizeTopicName(canonicalRow.name)
    const eventIds = []
    const mergedFrom = []
    for (const member of cluster.members) {
      if (member.name !== name) mergedFrom.push(member.name)
      for (const id of member.eventIds) eventIds.push(id)
    }
    const old = previous.get(name)
    const oldMerged = Array.isArray(old?.mergedFrom) ? old.mergedFrom : []
    rows.push({
      name,
      eventIds: [...new Set(eventIds)].sort(),
      latestAt: cluster.members.reduce((acc, member) => laterOf(acc, member.latestAt), ''),
      mergedFrom: [...new Set([...oldMerged, ...mergedFrom])],
      overview: typeof old?.overview === 'string' ? old.overview : '',
      ...(typeof old?.overviewAt === 'string' && old.overviewAt !== '' ? { overviewAt: old.overviewAt } : {}),
    })
    for (const member of cluster.members) {
      if (member.name === name) continue
      pairs.push({ from: member.name, to: name, eventIds: member.eventIds.slice() })
    }
  }
  return { clusters: rows, pairs }
}

/**
 * 执行改名:把事件记录的 `topic` 从 `from` 改成 `to`,并**重灌检索语料**。
 *
 * 每次改名一条短写,**单条写进 `withMemoryWrite` 串行链、整段不包**(§16.8.4:临界区要短),
 * LLM 与概览都在锁外。
 *
 * 审计 `topic-merged` 记 `from → to`、改名事件数与样本 id:审计 detail 有 500 字上限,
 * 合并事件很多时只留样本与计数——诚实声明,回退靠人工判断(§16.8.5)。
 *
 * @returns `{ merged, renamed }`:合并(改名)次数与事件条数
 */
export async function applyTopicMerges({ store, search, audit, workspaceId, pairs }) {
  let merged = 0
  let renamedTotal = 0
  for (const pair of Array.isArray(pairs) ? pairs : []) {
    const from = normalizeTopicName(pair.from)
    const to = normalizeTopicName(pair.to)
    if (from === '' || to === '' || from === to) continue
    const sample = []
    let renamed = 0
    for (const [id, record] of [...store.memories.entries()]) {
      // 空串与 undefined 都算"未标工作区"(分组键也是这么折的),否则这类记录永远改不到名。
      if (record?.kind !== 'event' || String(record.workspaceId ?? '') !== workspaceId) continue
      if (typeof record.topic !== 'string' || normalizeTopicName(record.topic) !== from) continue
      const updated = await bestEffort(withMemoryWrite(() => store.memories.update(id, (cur) => ({ ...cur, topic: to }))))
      if (updated === undefined) continue
      search?.upsertMemory?.(updated)
      renamed += 1
      if (sample.length < 3) sample.push(id)
    }
    if (renamed === 0) continue
    merged += 1
    renamedTotal += renamed
    await audit?.write?.(
      'topic-merged',
      `${workspaceId === '' ? '(未标工作区)' : workspaceId}:「${from}」→「${to}」,改名事件 ${renamed} 条;样本 ${sample.join('、')}`,
    )
  }
  return { merged, renamed: renamedTotal }
}
