#!/usr/bin/env node
/**
 * **绝对相关性闸门**扫描(§5 · 单路余弦版;2026-11-24 裁决:纯向量单路)。
 *
 * 背景:RRF 是名次制——噪声查询的 rank-1 与真实相关的 rank-1 同样得 1/61,于是"相关度"对
 * 排序几乎无信息,负例照样注入。所以注入前加一道**绝对信号闸门**:用该路自己的原始分过线
 * 才允许进注入集(宁缺勿滥)。单路之后只剩一个绝对信号——余弦,于是本工具只扫两个旋钮:
 *   - `vectorMinScore`(候选及格线):进**候选**的门槛;
 *   - `relevanceGate.soloCos`(注入闸门):真正进上下文的门槛(比候选线更严)。
 * 全局 minScore(设计否决过)= 给 RRF 分设线,而 RRF 分是名次函数,设线≈取前 N,所以不扫它。
 *
 * 复刻范围:全池 cos → 候选及格线 → laneLimit 截断 → soloCos 闸门 → rrfFuse → computeFinalScore
 * (直接用 lib 的导出)→ 取 top-K。
 *
 * ⚠ 口径纪律:**这是独立复刻,与线上 `eligible` 不逐条等价**。它没走 `eligible`(只做了
 * `loadPool` 的粗过滤:active/staged 记忆 + 未消化 L0),没算冷启动收紧(异地线 ×2、异地系数
 * ×0.625),也没算 entity 加权。数字用来看趋势,不能替代线上实测;要在真实注入路径上复验,
 * 跑 `tools/inject-eval.mjs`,两边数字必须一起看。
 *
 * 用法:node tools/gate-sweep.mjs   (需要真 embedding 端点,走 eval-fixtures 的 EVAL_EMBED)
 */
import { cosine, createEmbedder } from '../lib/embed.js'
import { rrfFuse, computeFinalScore } from '../lib/rank.js'
import { vectorsOf } from '../lib/schema.js'
import { loadPool, currentWorkspaceOf, POS, CROSS, NEG, firstHit, evalConfig, assertVectorLane, loadLiveConfig } from './eval-fixtures.mjs'

const base = loadLiveConfig()
const logger = { info: () => {} }
const { memories, hot } = loadPool()
const currentWorkspace = currentWorkspaceOf(memories)
const K = base.injectMaxItems
const LANE_LIMIT = Math.max(1, Math.floor(base.candidateMultiplier * K))
const rankCfg = { ...base.decay, ...base.scoring }

const corpus = new Map([...memories, ...hot].map((r) => [r.id, r]))

const embedder = createEmbedder({ cfg: evalConfig(base).semanticSearch, chunkCfg: base, ctx: { get: () => undefined }, logger })
await assertVectorLane(embedder)

/** 每条查询只 embed 一次,把全池余弦算好;后面所有档位都是纯过滤,不重复打网络。 */
async function precompute(query) {
  const qv = await embedder.embedQuery(query)
  if (!Array.isArray(qv) || qv.length === 0) throw new Error(`查询向量为空(端点异常): ${query}`)
  const all = []
  for (const [id, record] of corpus) {
    // 按模型取向量(0.7.0):多模型并存时只有当前模型那一份能用,别的一律不参与打分。
    const vec = vectorsOf(record, embedder.model)
    if (vec === undefined) continue
    let best = 0
    for (const chunk of vec.chunks) {
      // 维度防呆同 lib/search.js:旧模型维度的向量不参与打分(cosine 对不等长返回 0,
      // 不显式跳过会把"这条永远搜不到"伪装成"它就是不相关")。
      if (!Array.isArray(chunk?.embedding) || chunk.embedding.length !== qv.length) continue
      const s = cosine(qv, chunk.embedding)
      if (s > best) best = s
    }
    all.push({ id, raw: best })
  }
  all.sort((a, b) => b.raw - a.raw)
  return all
}

/**
 * 跑一次"注入集":候选及格线 → laneLimit → 绝对闸门(soloCos) → 融合 → 系数 → top-K。
 * @param all 这条查询的全池余弦(降序)
 * @param vectorMinScore 候选及格线
 * @param soloCos 注入闸门;null = 闸门关闭
 */
function injectIds(all, vectorMinScore, soloCos) {
  const lane = all.filter((h) => h.raw >= vectorMinScore).slice(0, LANE_LIMIT)
  const gated = soloCos === null ? lane : lane.filter((h) => h.raw >= soloCos)
  const fused = rrfFuse([gated], base.rrfK)
  const out = []
  for (const [id, relevance] of fused) {
    const record = corpus.get(id)
    if (record === undefined) continue
    const { score } = computeFinalScore({
      relevance, record, nowMs: Date.now(), cfg: rankCfg, currentWorkspaceId: currentWorkspace,
    })
    out.push({ id, score })
  }
  out.sort((a, b) => b.score - a.score)
  return out.slice(0, K).map((r) => r.id)
}

const POSITIVES = [...POS, ...CROSS]
const allQueries = [...POSITIVES.map(([q]) => q), ...NEG]
const pre = new Map()
for (const q of allQueries) pre.set(q, await precompute(q))

const liveSoloCos = base.relevanceGate?.enabled === true ? (base.relevanceGate.soloCos ?? 0) : null
const liveLabel = liveSoloCos === null ? '关(线上闸门关闭)' : String(liveSoloCos)

function evaluate(vectorMinScore, soloCos) {
  let r1 = 0; let r5 = 0; let mrr = 0; let posShown = 0
  for (const [q, targets] of POSITIVES) {
    const ids = injectIds(pre.get(q), vectorMinScore, soloCos)
    posShown += ids.length
    const idx = firstHit(ids, targets)
    if (idx === 0) r1 += 1
    if (idx >= 0 && idx < 5) r5 += 1
    if (idx >= 0) mrr += 1 / (idx + 1)
  }
  let negNonEmpty = 0; let negShown = 0
  for (const q of NEG) {
    const n = injectIds(pre.get(q), vectorMinScore, soloCos).length
    negShown += n
    if (n > 0) negNonEmpty += 1
  }
  const n = POSITIVES.length
  return { r1: r1 / n, r5: r5 / n, mrr: mrr / n, posShown: posShown / n, negNonEmpty, negShown: negShown / NEG.length }
}

const SOLO_TIERS = [null, 0.35, 0.45, 0.55, 0.65]
const VMIN_TIERS = [0.2, 0.3, 0.4]

// 目标自身的余弦分布:解释"闸门到底拦掉了多少本来能命中的答案"。
const targetCos = POSITIVES.map(([q, targets]) => {
  const hits = pre.get(q).filter((h) => targets.some((t) => h.id.startsWith(t)))
  return hits.length === 0 ? 0 : Math.max(...hits.map((h) => h.raw))
}).sort((a, b) => a - b)
const median = targetCos[Math.floor(targetCos.length / 2)]

console.log(`池子:${memories.length} 记忆 + ${hot.length} 热缓冲 · 当前工作区 ${currentWorkspace.slice(0, 14)} · 正例 ${POSITIVES.length}(含 ${CROSS.length} 跨语言) / 负例 ${NEG.length} · K=${K} · laneLimit=${LANE_LIMIT}`)
console.log(`线上配置:vectorMinScore=${base.vectorMinScore} · 注入闸门 soloCos=${liveLabel} · rrfK=${base.rrfK}`)
console.log('口径:独立复刻,与线上 `eligible` 不逐条等价(不含隐私/工作区硬过滤、冷启动收紧与 entity 加权);趋势可看,数字不能替代 inject-eval。\n')

function fmt(soloCosLabel, vMin, r) {
  return `${soloCosLabel.padEnd(22)} ${String(vMin).padEnd(10)} ${r.r1.toFixed(2)}   ${r.r5.toFixed(2)}   ${r.mrr.toFixed(3)}     ${String(r.negNonEmpty).padStart(2)}/${NEG.length}      ${r.negShown.toFixed(1).padStart(4)}      ${r.posShown.toFixed(1)}`
}

console.log('注入闸门 soloCos       候选及格线 vectorMinScore   R@1   R@5   MRR     负例非空  负例均注入  正例均注入')
console.log(fmt(`${liveLabel} ←线上现状`, base.vectorMinScore, evaluate(base.vectorMinScore, liveSoloCos)))
console.log('')
for (const soloCos of SOLO_TIERS) {
  for (const vMin of VMIN_TIERS) {
    console.log(fmt(soloCos === null ? '关(=不设闸门)' : String(soloCos), vMin, evaluate(vMin, soloCos)))
  }
  console.log('')
}
const blocked = targetCos.filter((c) => liveSoloCos !== null && c < liveSoloCos).length
console.log(`正例目标余弦:最低 ${targetCos[0].toFixed(3)} · 中位 ${median.toFixed(3)} · 最高 ${targetCos[targetCos.length - 1].toFixed(3)} · `
  + (liveSoloCos === null
    ? '线上闸门关闭,不统计被拦条数'
    : `低于线上 soloCos(${liveSoloCos})的 ${blocked}/${targetCos.length} 条`))
