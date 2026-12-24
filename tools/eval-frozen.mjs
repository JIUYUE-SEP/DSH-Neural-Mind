#!/usr/bin/env node
/**
 * B1 冻结评估集(frozen-v1 15 条 / frozen-v2 215 条):合成数据 + 确定性伪向量,
 * 不读 live pool、不发网络请求。
 *
 * ## 先说清:这套夹具证明不了语义召回质量
 * 语料里的"向量"是**离线词袋哈希替身**(`vectorOf`:分词后用 FNV 哈希落桶),只保留词面重合,
 * **量不了语义**——一句同义改写、一次跨语言提问,在它眼里就是几组不相干的桶。所以:
 *   - 能证明:管线还跑得通(硬过滤、注入闸门、排序系数、时间基准、隐私边界、结果不随时钟漂移);
 *   - **不能**证明:语义召回质量。真评估必须换**真 embedding 端点**、对真池子跑
 *     `tools/inject-eval.mjs`;拿这里的数字说"检索质量 0.9x"是错的,本文件也不写"评估通过"。
 *
 * ## 单一机制与两份指标(2026-12-21)
 * 现行记忆只有 embedding 粗召回 → 必需本地重排 → 重排分唯一门槛 0.001(0 关闭)。
 * 本离线夹具没有真实重排模型,用确定性词面替身模拟"交叉编码器给相关候选正分、给仅撞词的
 * 负候选零分";它的 `0.25` 校准是替身行为,不是线上门槛。同一批查询仍分别调用
 * purpose:'recall' 与 purpose:'inject' 报 `retrieval` / `metrics`,两者走同一重排门槛,
 * 不再存在"注入比检索更窄"的第二套余弦闸门。注入口径仍是 purpose:'inject' 的候选结果;
 * 最终渲染注入(预算/核验)由后续 D3 再加一层。
 *
 * ## 用法
 *   node tools/eval-frozen.mjs                       # frozen-v2 摘要(打印两行:检索 / 注入)
 *   node tools/eval-frozen.mjs --dataset frozen-v1   # 历史基线(v1 保留作对照,冻结不改)
 *   node tools/eval-frozen.mjs --json                # 机器可读
 * 报告落 bench-results/<dataset>.json。
 *
 * 2026-11-24 裁决:BM25 关键词路与 RRF 双路融合已移除,向量路不可用即不召回,
 * 所以没有"纯 BM25 档"可评估;旧的 `--lane` 已删,传了当场报错,不静默当成单路跑出一份
 * "看起来一样"的数字。
 *
 * 旧事件/未决退役后,检索语料只收现行主题笔记与未消化 L0。冻结集里的历史 `fact` / `lesson`
 * 行仍按原样冻结(不改写历史数据),在 `loadFrozen()` 读取时统一映射为现行 `note` 形状;
 * 旧 `staged` 生命周期已不存在,映射为 `active` 主题笔记以保留原来的正例目标,
 * `archived` / `hidden` 仍保持不可见,隐私字段(workspaceId / sensitive)原样保留。
 *
 * 数据集差异(为什么 v2 用更高维):
 *   - v1 是 15 条小池,64 维桶太少,词袋哈希碰撞会制造大量假"语义命中";
 *   - v2 扩到 215 条 + 20 条 L0,维度提到 1024(对齐现实模型),碰撞率显著下降。
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Config } from '../lib/config.js'
import { resolveConfig } from '../lib/compat.js'
import { createSearch } from '../lib/search.js'
import { tokenize } from '../lib/text.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURE_ROOT = join(HERE, '..', 'test', 'fixtures', 'eval')

/**
 * 每个冻结集钉死自己的向量几何与评估基准时间,改任何一边都算新建数据集(不原地改历史基线)。
 * 维度说明:这是**离线确定性假向量的哈希桶数**(不是插件限制)。插件本身不限定维度,
 * 真实端点返回多少维就存多少(bge-m3 / qwen3-embedding = 1024,text-embedding-3-large = 3072);
 * 这里对齐现实维度只是为了"评估口径不落后于真实模型",v1 保留 64 维以维持历史基线可比。
 */
const DATASETS = {
  'frozen-v1': { dim: 64, model: 'frozen-v1', nowMs: Date.parse('2026-10-26T19:18:15.446Z') },
  'frozen-v2': { dim: 1024, model: 'frozen-v2', nowMs: Date.parse('2026-11-07T00:00:00.000Z') },
}
const DEFAULT_DATASET = 'frozen-v2'

/** 伪向量声明:写进报告 `vector.note`,防止下游把这份数字当成真实语义指标。 */
const VECTOR_NOTE = '离线词袋哈希替身:只能回归管线,不代表真实语义向量'

function readJson(dataset, name) {
  return JSON.parse(readFileSync(join(FIXTURE_ROOT, dataset, name), 'utf8'))
}

/** 确定性 bag-of-words 向量:同一文本/同一维度永远同一向量,不依赖模型/网络。 */
function vectorOf(text, dim = 64) {
  const v = new Array(dim).fill(0)
  for (const token of tokenize(String(text))) {
    let h = 2166136261
    for (let i = 0; i < token.length; i += 1) {
      h ^= token.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    v[Math.abs(h) % dim] += 1
  }
  return v
}

export function loadFrozen(dataset = DEFAULT_DATASET) {
  const meta = DATASETS[dataset]
  if (meta === undefined) throw new Error(`未知冻结集: ${dataset}(可选 ${Object.keys(DATASETS).join(' / ')})`)
  const pool = readJson(dataset, 'pool.json')
  const queries = readJson(dataset, 'queries.json')
  const relations = readJson(dataset, 'relations.json')
  /**
   * 历史冻结夹具 → 现行主题笔记。保留正文、时间、工作区、隐私标记与来源会话;
   * 旧证据账不再参与笔记计分,时间基准取原创建时间(或最近一次 reinforce,保持老的时间衰减口径)。
   */
  const asNote = (record) => {
    const created = record.createdAt ?? record.eventTime ?? '1970-01-01T00:00:00.000Z'
    const baseMs = Date.parse(created)
    let touchMs = Number.isNaN(baseMs) ? 0 : baseMs
    for (const ev of record.evidence ?? []) {
      if (ev?.kind !== 'reinforce') continue
      const ms = Date.parse(ev.ts)
      if (!Number.isNaN(ms) && ms > touchMs) touchMs = ms
    }
    const updatedAt = touchMs > 0 ? new Date(touchMs).toISOString() : created
    const scope = record.scope === 'global' ? 'global' : 'workspace'
    const workspaceId = scope === 'global' ? '__global__' : record.workspaceId
    const legacyStaged = record.status === 'staged'
    return {
      ...record,
      kind: 'note',
      scope,
      scopeId: workspaceId,
      workspaceId,
      workspaceLabel: record.workspaceLabel ?? (scope === 'global' ? '关于用户' : record.workspaceId),
      title: record.title ?? record.topic ?? record.id,
      scopeNote: record.scopeNote ?? '冻结评估集合成笔记',
      blocks: Array.isArray(record.blocks) && record.blocks.length > 0
        ? record.blocks
        : [{ id: 'summary', role: 'summary', text: record.content }],
      topic: record.topic ?? record.id,
      sourceCaptureIds: Array.isArray(record.sourceCaptureIds) ? record.sourceCaptureIds : [],
      revision: Number.isInteger(record.revision) && record.revision > 0 ? record.revision : 1,
      status: record.status === 'active' || legacyStaged ? 'active' : 'archived',
      source: ['user', 'assistant', 'code', 'tool', 'quote', 'unknown'].includes(record.source) ? record.source : 'unknown',
      importance: Number.isInteger(record.importance) ? record.importance : 5,
      confidence: typeof record.confidence === 'number' ? record.confidence : 0.9,
      eventTime: record.eventTime ?? created,
      createdAt: created,
      updatedAt,
      evidence: [],
      sessionId: typeof record.sessionId === 'string' ? record.sessionId : '',
    }
  }
  const withEmbedding = (record) => ({
    ...record,
    // 按模型分组存(0.7.0):冻结集的向量就挂在它自己的模型键下,`dim` 也一并写进分组。
    vectors: {
      [meta.model]: {
        dim,
        at: '1970-01-01T00:00:00.000Z',
        chunks: [{ text: record.content, embedding: vectorOf(record.content, dim) }],
      },
    },
  })
  // 数据集可在 pool.json 里自带维度(自描述);缺省用 DATASETS 的钉死值。
  const dim = Number.isInteger(pool.dim) && pool.dim > 0 ? pool.dim : meta.dim
  return {
    dataset,
    dim,
    model: meta.model,
    // 冻结集自带评估基准时间时以它为准:时间衰减必须可复现,不能随"今天跑的日期"漂移。
    nowMs: typeof pool.now === 'string' ? Date.parse(pool.now) : meta.nowMs,
    memories: (pool.memories ?? []).map((record) => {
      const note = asNote(record)
      return withEmbedding({ ...note, vectorsRevision: note.revision })
    }),
    hot: (pool.hot ?? []).map(withEmbedding),
    queries: queries.queries ?? [],
    current: queries.current ?? { workspaceId: '/frozen/ws-a', sessionId: 's-eval-query' },
    relations: relations.relations ?? [],
  }
}

export function createFrozenSearch(frozen = loadFrozen()) {
  const cfg = resolveConfig(Config['~standard'].validate({
    privateWorkspaces: ['/frozen/ws-private'],
    sensitiveNoCross: true,
    injectMaxItems: 5,
    lessonResidentItems: 0,
    // 单一语义路径:evaluation must also run embedding → rerank; offline fixture uses a
    // deterministic lexical scorer (never production behavior, no model downloaded).
    rerank: { enabled: true, modelPath: '/offline/frozen-reranker.gguf' },
  }).value)
  // 只评估向量单路:向量路是唯一召回入口,未配端点就没有可测的档位(不再有"纯 BM25"兜底)。
  const embedder = {
    model: frozen.model,
    available: async () => true,
    embedQuery: async (text) => vectorOf(text, frozen.dim),
    embedChunks: async (text) => [{ text, embedding: vectorOf(text, frozen.dim) }],
  }
  const rankCfg = { ...cfg.decay, ...cfg.scoring }
  const reranker = {
    isReady: () => true,
    describe: () => ({ status: 'ready', failure: '', modelPath: '/offline/frozen-reranker.gguf' }),
    lastFailure: () => '',
    rank: async (query, docs) => {
      const q = vectorOf(query, frozen.dim)
      let qn = 0
      for (const x of q) qn += x * x
      qn = Math.sqrt(qn)
      return {
        scores: docs.map((doc) => {
          const d = vectorOf(doc, frozen.dim)
          let dot = 0
          let dn = 0
          for (let i = 0; i < q.length; i += 1) { dot += q[i] * d[i]; dn += d[i] * d[i] }
          const similarity = qn === 0 || dn === 0 ? 0 : dot / (qn * Math.sqrt(dn))
          // 离线替身模拟"交叉编码器对仅词面撞车的候选给零分"的行为(不是线上门槛):
          // 线上唯一门槛仍是 rerank.injectMinRelevance;该基线只回归管线可否运行。
          return Math.max(0, similarity - 0.25)
        }),
        elapsedMs: 0,
      }
    },
  }
  return { cfg, rankCfg, search: createSearch({ cfg, rankCfg, embedder, reranker, logger: { info: () => {} } }) }
}

function firstHit(ids, targets) {
  return ids.findIndex((id) => targets.includes(id))
}

const ratio = (num, den) => (den === 0 ? 0 : Number((num / den).toFixed(3)))
const mean = (num, den) => (den === 0 ? 0 : Number((num / den).toFixed(2)))

/** 一套口径的原始计数(检索 / 注入各一份,最后折算成指标)。 */
function newTally() {
  return { positive: 0, r1: 0, r5: 0, mrr: 0, negativeQueries: 0, negativeInjected: 0, negativeItems: 0, positiveItems: 0 }
}

/** 把一条查询的结果记进计数,返回目标首次出现的位置(负例恒 -1)。 */
function tally(t, ids, targets) {
  const idx = firstHit(ids, targets)
  if (targets.length === 0) {
    t.negativeQueries += 1
    t.negativeItems += ids.length
    if (ids.length > 0) t.negativeInjected += 1
  } else {
    t.positive += 1
    t.positiveItems += ids.length
    if (idx === 0) t.r1 += 1
    if (idx >= 0 && idx < 5) t.r5 += 1
    if (idx >= 0) t.mrr += 1 / (idx + 1)
  }
  return idx
}

/** 检索口径指标(字段与 `metrics` 同名同算法;现行两者同一重排门槛)。 */
function summarize(t, relationCandidateRecall) {
  return {
    positiveQueries: t.positive,
    recallAt1: ratio(t.r1, t.positive),
    recallAt5: ratio(t.r5, t.positive),
    mrr: ratio(t.mrr, t.positive),
    negativeQueries: t.negativeQueries,
    negativeInjected: t.negativeInjected,
    positiveItems: t.positiveItems,
    avgItemsPositive: mean(t.positiveItems, t.positive),
    avgItemsNegative: mean(t.negativeItems, t.negativeQueries),
    relationCandidateRecall,
  }
}

async function runFrozen(frozen) {
  const { cfg, rankCfg, search } = createFrozenSearch(frozen)
  search.rebuild(frozen.memories, frozen.hot)

  const rows = []
  const injTally = newTally()
  const recallTally = newTally()
  for (const q of frozen.queries) {
    const targets = q.targets ?? []
    // 两份指标跑**同一批查询、同一个池子、同一个 limit 与同一重排门槛**,唯一差别是 purpose。
    const common = {
      query: q.query,
      nowMs: frozen.nowMs,
      // 查询可自带"当前工作区"(真实场景是"在项目 X 里问 X");缺省用数据集默认工作区。
      // 不带上它时,同主题的其它项目记忆会因 ×0.8 异地系数压过目标——这不是检索缺陷,是 §5.4 设计。
      current: q.current ?? frozen.current,
      limit: cfg.injectMaxItems,
    }
    const injected = await search.search({ ...common, purpose: 'inject' })
    const candidates = await search.search({ ...common, purpose: 'recall' })
    // null = "检索这个能力不可用"(纯向量单路下就是向量路坏了)。冻结集用假 embedder 走不到这里;
    // 真走到了说明评估前提没了,当场报错——别把 0 条当作"确实没想起事"记进指标。
    if (injected === null || candidates === null) {
      throw new Error(`检索返回 null(向量路不可用),冻结评估前提不成立: ${q.id}`)
    }
    const ids = injected.map((h) => h.id)
    const candidateIds = candidates.map((h) => h.id)
    const idx = tally(injTally, ids, targets)
    tally(recallTally, candidateIds, targets)
    rows.push({
      id: q.id,
      query: q.query,
      ids, // purpose:'inject'
      candidateIds, // purpose:'recall'(同一重排门槛)
      targetIndex: idx,
      negative: targets.length === 0,
      ...(q.hard === true ? { hard: true } : {}),
    })
  }

  const relationRows = []
  for (const rel of frozen.relations) {
    const fact = frozen.memories.find((m) => m.id === rel.factId)
    if (fact === undefined) continue
    // 关系候选走 purpose:'relation',同样经过 embedding → 重排 → 唯一门槛。
    const hits = await search.search({
      query: fact.content,
      nowMs: frozen.nowMs,
      // 关系判断发生在提炼时,那时的工作区就是该记忆的籍贯;用它当 current 才有意义。
      current: { workspaceId: fact.workspaceId, sessionId: 's-eval-relation' },
      purpose: 'relation',
      // relationCandidateTopK 已随旧提炼关系判断一起从配置删除;评估沿用原默认值 8。
      limit: Math.max(8, Number.isFinite(cfg.relationCandidateTopK) ? cfg.relationCandidateTopK : 8),
    })
    const ids = (hits ?? []).map((h) => h.id)
    relationRows.push({ ...rel, candidateIds: ids, targetInCandidates: ids.includes(rel.targetId) })
  }
  const relationCandidateRecall = relationRows.length === 0
    ? 0
    : Number((relationRows.filter((r) => r.targetInCandidates).length / relationRows.length).toFixed(3))

  // 注入口径:`metrics` 保持历史字段与顺序,负例细分在这里。
  const metrics = {
    positiveQueries: injTally.positive,
    recallAt1: ratio(injTally.r1, injTally.positive),
    recallAt5: ratio(injTally.r5, injTally.positive),
    mrr: ratio(injTally.mrr, injTally.positive),
    negativeQueries: injTally.negativeQueries,
    negativeInjected: injTally.negativeInjected,
    negativeItems: injTally.negativeItems,
    hardNegativeQueries: rows.filter((r) => r.negative && r.hard === true).length,
    hardNegativeInjected: rows.filter((r) => r.negative && r.hard === true && r.ids.length > 0).length,
    chitChatNegativeInjected: rows.filter((r) => r.negative && r.hard !== true && r.ids.length > 0).length,
    positiveItems: injTally.positiveItems,
    avgItemsPositive: mean(injTally.positiveItems, injTally.positive),
    avgItemsNegative: mean(injTally.negativeItems, injTally.negativeQueries),
    relationCandidateRecall,
  }

  return {
    metrics,
    retrieval: summarize(recallTally, relationCandidateRecall),
    queries: rows,
    relations: relationRows,
  }
}

/**
 * 跑冻结集评估:同一批查询分别给出注入口径(`metrics`)与检索口径(`retrieval`)。
 * 单一机制下两者共用同一重排门槛;都建在词袋哈希替身上,量不了语义质量。
 */
export async function runFrozenEval({ dataset = DEFAULT_DATASET, lane } = {}) {
  // 防回退:旧调用方若还传 lane,必须当场报错,不能静默按单路跑出一份"看起来一样"的数字。
  if (lane !== undefined) throw new Error(`不接收 lane 参数:纯 BM25 档已于 2026-11-24 移除(收到 ${String(lane)})`)
  const frozen = loadFrozen(dataset)
  const result = await runFrozen(frozen)
  return {
    dataset,
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    vector: { model: frozen.model, dim: frozen.dim, note: VECTOR_NOTE },
    pool: { memories: frozen.memories.length, hot: frozen.hot.length },
    metrics: result.metrics,
    retrieval: result.retrieval,
    queries: result.queries,
    relations: result.relations,
  }
}

function argValue(name) {
  const at = process.argv.indexOf(name)
  return at >= 0 ? process.argv[at + 1] : undefined
}

async function main() {
  const dataset = argValue('--dataset') ?? DEFAULT_DATASET
  const report = await runFrozenEval({ dataset })
  const outDir = join(HERE, '..', 'bench-results')
  mkdirSync(outDir, { recursive: true })
  const outFile = join(outDir, `${dataset}.json`)
  writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    const m = report.metrics
    const r = report.retrieval
    console.log(`${dataset}: ${report.pool.memories} 记忆 + ${report.pool.hot} L0 · 伪向量 ${report.vector.dim} 维(离线词袋替身,量不了语义)`)
  console.log(`检索(recall,含唯一重排门槛):R@1 ${r.recallAt1} · R@5 ${r.recallAt5} · MRR ${r.mrr} | 正例均召回 ${r.avgItemsPositive} 条 · 负例非空 ${r.negativeInjected}/${r.negativeQueries}(均 ${r.avgItemsNegative} 条) · 关系候选召回 ${r.relationCandidateRecall}`)
  console.log(`注入(inject,同一重排门槛):R@1 ${m.recallAt1} · R@5 ${m.recallAt5} · MRR ${m.mrr} | 正例均注入 ${m.avgItemsPositive} 条 · 负例注入 ${m.negativeInjected}/${m.negativeQueries}(均 ${m.avgItemsNegative} 条) · 关系候选召回 ${m.relationCandidateRecall}`)
    console.log(`报告:${outFile}`)
  }
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main()
}
