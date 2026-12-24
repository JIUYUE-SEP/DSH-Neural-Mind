#!/usr/bin/env node
/**
 * LongMemEval-S 的**插件记忆读侧基线**(2026-12-17)。
 *
 * 这不是官方端到端问答分数，也不调用提炼 LLM：
 *   - 把公开样本 haystack 里的每条 user/assistant 回合直接建成一条隔离主题笔记(note)，
 *     用真实 embedding 模型(默认本机 bge-m3)生成向量，再调用插件真实的 `createSearch`；
 *   - 只调用 `search.diagnose({ purpose: 'inject' })`，看插件实际会不会召回、过不过唯一重排分门槛；
 *   - 不经过 `registerInjection` 的查询增强、时间窗通道、渲染预算、提炼压缩与回答模型。
 * 因而它量的是"检索 + 闸门 + 排序"这一层，不能冒充 LongMemEval 官方 QA 分数。
 *
 * 数据不随仓库分发。先下载公开清理版(约 277 MB)：
 *   https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned
 * 然后运行(默认分层抽 14 题，每类 2 题；正式全量传 `--limit 0`)：
 *   node tools/eval-longmemeval.mjs --data /path/to/longmemeval_s_cleaned.json \
 *     --rerank-model /path/to/bge-reranker-v2-m3.gguf \
 *     --out bench-results/longmemeval-s-memory-smoke.json
 * 重排是记忆检索必需组件，必须显式提供 --rerank-model；未就绪/失败不召回、不回退余弦。
 * 只读公开数据与本地模型；不读写 DSH 的用户存储池。
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile, truncate, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Config } from '../lib/config.js'
import { resolveConfig } from '../lib/compat.js'
import { chunkText } from '../lib/embed.js'
import { createLocalEmbedder } from '../lib/local-embed.js'
import { createLocalReranker } from '../lib/local-rerank.js'
import { createSearch, DEFAULT_RETRIEVAL_POLICY } from '../lib/search.js'

const TYPE_ORDER = [
  'single-session-user',
  'single-session-assistant',
  'single-session-preference',
  'temporal-reasoning',
  'knowledge-update',
  'multi-session',
  'abstention',
]

/** 归一化 LongMemEval 日期(`2023/05/23 (Tue) 13:01`，无时区)为本地时刻。 */
export function parseLongMemDate(text) {
  if (typeof text !== 'string' || text.trim() === '') throw new Error('LongMemEval 日期为空')
  const cleaned = text.trim().replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\//g, '-')
  const ms = new Date(cleaned).getTime()
  if (!Number.isFinite(ms)) throw new Error(`LongMemEval 日期无法解析: ${text}`)
  return { ms, iso: new Date(ms).toISOString() }
}

/** 公开数据题目的实际类别；官方约定 `_abs` 题是拒答/不可回答(abstention)。 */
export function categoryOf(instance) {
  return String(instance?.question_id ?? '').endsWith('_abs') ? 'abstention' : String(instance?.question_type ?? '')
}

/** 校验一条公开数据的最小字段，避免把错文件/空数据静默评成 0 分。 */
export function validateInstance(instance) {
  if (instance === null || typeof instance !== 'object') throw new Error('LongMemEval 样本不是对象')
  const { question_id: id, question, question_date: date, haystack_session_ids: ids, haystack_sessions: sessions, haystack_dates: dates, answer_session_ids: answers } = instance
  if (typeof id !== 'string' || id === '') throw new Error('样本缺少 question_id')
  if (typeof question !== 'string' || question.trim() === '') throw new Error(`${id}: 缺少 question`)
  parseLongMemDate(date)
  if (!Array.isArray(ids) || !Array.isArray(sessions) || !Array.isArray(dates) || !Array.isArray(answers)) throw new Error(`${id}: 历史或证据字段不是数组`)
  if (ids.length !== sessions.length || ids.length !== dates.length) throw new Error(`${id}: 会话 id / 正文 / 日期数量不一致`)
  for (let i = 0; i < ids.length; i++) {
    parseLongMemDate(dates[i])
    if (!Array.isArray(sessions[i])) throw new Error(`${id}: 会话 ${ids[i]} 正文不是数组`)
  }
}

/**
 * 确定性分层抽样：按类别轮流取，类内按 question_id 排序；显式 ids 优先。
 * limit=0 表示全量；limit 默认 14(7 类各 2 题)，不是官方全量口径。
 */
export function selectInstances(all, { ids = null, limit = 14 } = {}) {
  if (!Array.isArray(all) || all.length === 0) throw new Error('LongMemEval 数据为空')
  if (ids !== null && ids.length > 0) {
    const byId = new Map(all.map((item) => [item.question_id, item]))
    const missing = ids.filter((id) => !byId.has(id))
    if (missing.length > 0) throw new Error(`找不到指定题目: ${missing.join(', ')}`)
    return ids.map((id) => byId.get(id))
  }
  const groups = new Map(TYPE_ORDER.map((type) => [type, []]))
  for (const item of all) {
    const type = categoryOf(item)
    if (!groups.has(type)) groups.set(type, [])
    groups.get(type).push(item)
  }
  for (const list of groups.values()) list.sort((a, b) => a.question_id.localeCompare(b.question_id))
  const picked = []
  const max = limit === 0 ? all.length : limit
  for (let round = 0; picked.length < max; round++) {
    let added = false
    for (const type of TYPE_ORDER) {
      const item = groups.get(type)?.[round]
      if (item === undefined) continue
      picked.push(item)
      added = true
      if (picked.length >= max) break
    }
    if (!added) break
  }
  return picked
}

/**
 * 前瞻性调参纪律：按类内稳定哈希切开发/保留集，默认开发 70%、保留 30%。
 * 同一题号在任何输入顺序下都落同一边；开发集用于选策略，保留集只在策略冻结后验一次。
 * 保留集并不等于全新外部测试集，不能替代换数据复测。
 */
export function stratifiedSplit(all, { ratio = 0.7, salt = 'longmemeval-s-v1' } = {}) {
  if (!Array.isArray(all)) throw new Error('切分输入应为题目数组')
  if (!(ratio > 0 && ratio < 1)) throw new Error(`切分比例需在 (0,1) 内: ${ratio}`)
  const groups = new Map()
  for (const item of all) {
    const type = categoryOf(item)
    if (!groups.has(type)) groups.set(type, [])
    groups.get(type).push(item)
  }
  const dev = new Set()
  const holdout = new Set()
  for (const [type, items] of groups) {
    const ranked = items
      .map((item) => ({
        id: item.question_id,
        order: createHash('sha256').update(`${salt}\0${type}\0${item.question_id}`).digest('hex'),
      }))
      .sort((a, b) => a.order.localeCompare(b.order) || a.id.localeCompare(b.id))
    const devCount = Math.round(ranked.length * ratio)
    ranked.forEach((item, index) => (index < devCount ? dev : holdout).add(item.id))
  }
  return { dev, holdout, ratio, salt }
}

/**
 * 评估配置：沿用默认检索/闸门参数，只改本地模型装载、放宽查询截止与**读侧分块上限**。
 * 原始 LongMemEval 回合可能超过 1024 上下文窗口；把正文切成 ≤1000 字符的段再嵌入，
 * 避免把它误记为模型不可用；多段向量由插件按最大余弦取分。这不是线上提炼记忆的长度。
 */
export function evaluationConfig(base, { modelPath, modelId, cpu = false }) {
  return {
    ...base,
    chunkPlainMaxChars: 1000,
    semanticSearch: {
      ...base.semanticSearch, enabled: true, timeoutMs: 30_000,
      localModelPath: modelPath, localModelId: modelId, localGpu: cpu !== true,
    },
  }
}

/**
 * 把公开样本 haystack 里的每条 user/assistant 回合建成隔离的插件主题笔记(note)。没有 LLM 提炼；
 * eventTime 取会话时间，内容来自原始回合，保留 has_answer 仅用于打分，**不**写进记录。
 */
export async function buildTurnRecords(instance, { embedder, nowIso }) {
  const { question_id: qid, haystack_session_ids: ids, haystack_dates: dates, haystack_sessions: sessions } = instance
  const workspaceId = `longmemeval:${qid}`
  const records = []
  const meta = new Map()
  for (let i = 0; i < ids.length; i++) {
    const date = parseLongMemDate(dates[i])
    for (let j = 0; j < sessions[i].length; j++) {
      const turn = sessions[i][j]
      const text = typeof turn?.content === 'string' ? turn.content.trim() : ''
      // 公开数据里有只含零宽空格 U+200B 的 assistant 占位回包；它没有可索引信息，
      // 本地 Vulkan 后端对纯零宽输入不给向量，应与空串一样跳过而不是把整题判成失败。
      if (text.replace(/[\s\u200b-\u200d\u2060\ufeff]+/gu, '') === '') continue
      const id = `lme:${qid}:${ids[i]}:${j}`
      const chunks = await embedder.embedChunks(text)
      if (!Array.isArray(chunks) || chunks.length === 0) throw new Error(`${id}: embedding 不可用(${embedder.lastFailure?.() ?? 'unknown'})`)
      const content = `[${date.iso}] [${turn.role}] ${text}`
      const record = {
        id,
        content,
        kind: 'note',
        scope: 'workspace',
        scopeId: workspaceId,
        workspaceId,
        workspaceLabel: 'LongMemEval',
        title: `LongMemEval ${ids[i]} #${j + 1}`,
        scopeNote: 'LongMemEval 公开样本原始回合直索评估',
        blocks: [{ id: 'summary', role: 'summary', text: content }],
        topic: ids[i],
        sourceCaptureIds: [],
        revision: 1,
        vectorsRevision: 1,
        source: turn.role === 'user' ? 'user' : 'assistant',
        status: 'active',
        importance: 5,
        confidence: 0.9,
        eventTime: date.iso,
        createdAt: date.iso,
        updatedAt: date.iso,
        sessionId: ids[i],
        evidence: [],
        vectors: {
          [embedder.model]: { dim: chunks[0].embedding.length, at: nowIso, chunks },
        },
      }
      records.push(record)
      meta.set(id, {
        id, sessionId: ids[i], turnIndex: j, role: turn.role, hasAnswer: turn.has_answer === true, eventTime: date.iso,
      })
    }
  }
  return { workspaceId, records, meta }
}

function evidenceSessionsOf(instance) {
  return new Set((instance.answer_session_ids ?? []).filter((id) => typeof id === 'string'))
}

/** knowledge-update 的最新证据会话：按历史时间取最晚的 answer_session_ids；同刻并列都保留。 */
export function latestEvidenceSessions(instance) {
  const wanted = evidenceSessionsOf(instance)
  const dated = []
  for (let i = 0; i < (instance.haystack_session_ids ?? []).length; i++) {
    const sid = instance.haystack_session_ids[i]
    if (!wanted.has(sid)) continue
    dated.push({ sid, ms: parseLongMemDate(instance.haystack_dates[i]).ms })
  }
  if (dated.length === 0) return new Set()
  const latest = Math.max(...dated.map((row) => row.ms))
  return new Set(dated.filter((row) => row.ms === latest).map((row) => row.sid))
}

export function scoreRanked(ids, meta, evidenceSessions) {
  const sessions = []
  for (const id of ids) {
    const sid = meta.get(id)?.sessionId
    if (sid !== undefined && !sessions.includes(sid)) sessions.push(sid)
  }
  const evidenceRank = sessions.findIndex((sid) => evidenceSessions.has(sid))
  const turnHit = ids.some((id) => meta.get(id)?.hasAnswer === true)
  const any = evidenceRank >= 0
  const all = evidenceSessions.size > 0 && [...evidenceSessions].every((sid) => sessions.includes(sid))
  return {
    ids: [...ids],
    sessions,
    any,
    all,
    top1: sessions.length > 0 && evidenceSessions.has(sessions[0]),
    mrr: evidenceRank >= 0 ? 1 / (evidenceRank + 1) : 0,
    turnHit,
  }
}

function newBucket() {
  return {
    count: 0, any: 0, all: 0, top1: 0, mrr: 0, turnHit: 0, hits: 0,
    rawAny: 0, rawAll: 0, rawTop1: 0, rawMrr: 0, rawHits: 0,
      missUnavailable: 0, missBelowThreshold: 0, missRankedOrCut: 0,
  }
}

function addBucket(bucket, row) {
  bucket.count += 1
  bucket.any += row.any ? 1 : 0
  bucket.all += row.all ? 1 : 0
  bucket.top1 += row.top1 ? 1 : 0
  bucket.mrr += row.mrr
  bucket.turnHit += row.turnHit ? 1 : 0
  bucket.hits += row.hits.length
  bucket.rawAny += row.rawVector.any ? 1 : 0
  bucket.rawAll += row.rawVector.all ? 1 : 0
  bucket.rawTop1 += row.rawVector.top1 ? 1 : 0
  bucket.rawMrr += row.rawVector.mrr
  bucket.rawHits += row.rawVector.ids.length
  if (!row.any) {
      if (row.miss === 'rerank-unavailable') bucket.missUnavailable += 1
      else if (row.miss === 'below-inject-threshold') bucket.missBelowThreshold += 1
      else bucket.missRankedOrCut += 1
  }
}

function finishBucket(bucket) {
  const n = bucket.count
  const r = (value) => (n === 0 ? null : Math.round((value / n) * 10000) / 10000)
  return {
    count: n,
    evidenceSessionRecallAt1: r(bucket.top1),
    evidenceSessionRecallAtKAny: r(bucket.any),
    evidenceSessionRecallAtKAll: r(bucket.all),
    evidenceSessionMrr: r(bucket.mrr),
    evidenceTurnHitAtK: r(bucket.turnHit),
    avgInjected: r(bucket.hits),
    rawVectorTopK: {
      evidenceSessionRecallAt1: r(bucket.rawTop1),
      evidenceSessionRecallAtKAny: r(bucket.rawAny),
      evidenceSessionRecallAtKAll: r(bucket.rawAll),
      evidenceSessionMrr: r(bucket.rawMrr),
      avgHits: r(bucket.rawHits),
    },
    missedEvidenceSessionAttribution: {
      rerankUnavailable: bucket.missUnavailable,
      belowInjectThreshold: bucket.missBelowThreshold,
      rankedOrCut: bucket.missRankedOrCut,
    },
  }
}

/**
 * 用传入的真实/替身 embedder 运行隔离评估。每个实例各建一个 search 实例和一个工作区，
 * 池间不串；不会写磁盘或 DSH 存储。
 */
export async function runLongMemEval({
  instances, embedder, cfg, k = cfg.injectMaxItems, nowIso = new Date().toISOString(), reranker = null,
  onProgress = () => {}, onRow = () => {}, onTrace = () => {}, initialRows = [], traceTop = 64,
  retrievalPolicy = {},
}) {
  if (!Array.isArray(instances) || instances.length === 0) throw new Error('没有可评估题目')
  // 唯一注入门槛是重排分(0=关闭)。重排是必需组件:未就绪时 fail-closed,不回退余弦。
  const gateThreshold = Number(cfg.rerank?.injectMinRelevance) || 0
  const gateEnabled = gateThreshold > 0
  const rerankSummary = {
    configured: reranker !== null,
    readyAtStart: reranker !== null && typeof reranker?.isReady === 'function' ? reranker.isReady() === true : false,
    active: 0, applied: 0, notApplied: 0, candidatesTotal: 0, elapsedMsTotal: 0, elapsedMsCount: 0,
    maxCandidates: 0,
  }
  const rows = []
  const buckets = new Map()
  const allBucket = newBucket()
  const kuRows = []
  let abstentionCount = 0
  let abstentionFalse = 0
  const accumulate = (row) => {
    rows.push(row)
    if (row.abstention) {
      abstentionCount += 1
      if (row.injectedAny) abstentionFalse += 1
    } else {
      if (!buckets.has(row.category)) buckets.set(row.category, newBucket())
      addBucket(buckets.get(row.category), row)
      addBucket(allBucket, row)
      if (row.category === 'knowledge-update') kuRows.push(row)
    }
  }
  const selectedIds = new Set(instances.map((instance) => instance.question_id))
  const doneIds = new Set()
  for (const row of initialRows) {
    if (selectedIds.has(row?.questionId) !== true || doneIds.has(row.questionId)) continue
    if (row.category !== categoryOf({ question_id: row.questionId, question_type: row.category })) {
      throw new Error(`${row.questionId}: 断点行的类别与问卷不一致`)
    }
    doneIds.add(row.questionId)
    accumulate(row)
  }
  const resumed = doneIds.size
  for (let index = 0; index < instances.length; index++) {
    const instance = instances[index]
    validateInstance(instance)
    const type = categoryOf(instance)
    if (doneIds.has(instance.question_id)) {
      await onProgress({ index: index + 1, total: instances.length, questionId: instance.question_id, category: type, hitCount: null, resumed: true })
      continue
    }
    const abstention = type === 'abstention'
    const built = await buildTurnRecords(instance, { embedder, nowIso })
    if (built.records.length === 0) throw new Error(`${instance.question_id}: 没有可索引的历史回合`)
    const logs = []
    const search = createSearch({
      cfg, rankCfg: { ...cfg.decay, ...cfg.scoring }, embedder, reranker, logger: { info: (message) => logs.push(message) }, retrievalPolicy,
    })
    for (const record of built.records) search.upsertMemory(record)
    const current = { workspaceId: built.workspaceId, sessionId: `longmemeval-current:${instance.question_id}` }
    const nowMs = parseLongMemDate(instance.question_date).ms
    const diag = await search.diagnose({ query: instance.question, purpose: 'inject', current, nowMs, limit: k })
    if (diag === null || diag === undefined) throw new Error(`${instance.question_id}: 插件检索不可用(${embedder.lastFailure?.() || logs.at(-1) || 'unknown'})`)
    const unavailable = diag.unavailable
    const hits = (diag.hits ?? []).slice(0, k)
    const hitIds = hits.map((hit) => hit.id)
    const cos = diag.cos ?? {}
    const cosExact = diag.cosExact ?? cos
    const rerankDiag = diag.rerank ?? null
    if (rerankDiag?.active === true) {
      rerankSummary.active += 1
      if (rerankDiag.applied === true) {
        rerankSummary.applied += 1
        if (Number.isFinite(rerankDiag.elapsedMs)) {
          rerankSummary.elapsedMsTotal += rerankDiag.elapsedMs
          rerankSummary.elapsedMsCount += 1
        }
      } else {
        rerankSummary.notApplied += 1
      }
      if (Number.isFinite(rerankDiag.candidates)) {
        rerankSummary.candidatesTotal += rerankDiag.candidates
        if (rerankDiag.candidates > rerankSummary.maxCandidates) rerankSummary.maxCandidates = rerankDiag.candidates
      }
    }
    // 纯余弦 top-K 对照：不看重排分；只用于归因，不是插件实际行为。
    const rawIds = Object.entries(cos)
      .filter(([, value]) => Number.isFinite(value) && value > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, k)
      .map(([id]) => id)
    const evidence = evidenceSessionsOf(instance)
    const actual = scoreRanked(hitIds, built.meta, evidence)
    const rawVector = scoreRanked(rawIds, built.meta, evidence)
    const targetCosValues = built.records
      .filter((record) => evidence.has(built.meta.get(record.id).sessionId))
      .map((record) => cos[record.id] ?? 0)
    const targetBestCos = targetCosValues.length > 0 ? Math.max(...targetCosValues) : 0
    let miss = null
    if (!abstention && !actual.any) {
      if (rerankDiag?.reason === 'inject-threshold') miss = 'below-inject-threshold'
      else if (unavailable !== undefined || rerankDiag?.applied !== true) miss = 'rerank-unavailable'
      else miss = 'ranked-out'
    }
    const hitSessions = actual.sessions
    const latest = type === 'knowledge-update' ? latestEvidenceSessions(instance) : new Set()
    const latestInjected = type === 'knowledge-update' ? hitSessions.some((sid) => latest.has(sid)) : null
    const olderEvidenceOnly = type === 'knowledge-update'
      ? hitSessions.some((sid) => evidence.has(sid)) && !latestInjected
      : null
    const row = {
      questionId: instance.question_id,
      category: type,
      abstention,
      answerSessionCount: evidence.size,
      hits: hits.map((hit) => ({
        id: hit.id,
        sessionId: built.meta.get(hit.id)?.sessionId ?? null,
        hasAnswer: built.meta.get(hit.id)?.hasAnswer === true,
        score: hit.score,
        relevance: hit.relevance,
        cos: cos[hit.id] ?? null,
      })),
      any: actual.any,
      all: actual.all,
      top1: actual.top1,
      mrr: actual.mrr,
      turnHit: actual.turnHit,
      rawVector,
      latestEvidenceInjected: latestInjected,
      olderEvidenceOnly,
      targetBestCos: Math.round(targetBestCos * 10000) / 10000,
      miss,
      injectedAny: hits.length > 0,
      searchDiagnostics: {
        poolSize: diag.poolSize,
        vectorModel: diag.vectorModel,
        vectorRan: diag.vectorRan,
        vectorHitsAfterGate: (diag.vectorIds ?? []).length,
        unvectored: diag.unvectored, dimMismatch: diag.dimMismatch,
        queryDim: diag.queryDim,
        rerank: rerankDiag,
        ...(unavailable === undefined ? {} : { unavailable }),
      },
    }
    if (typeof onTrace === 'function') {
      const candidates = Object.entries(cosExact)
        .filter(([id, value]) => built.meta.has(id) && Number.isFinite(value) && value > 0)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, traceTop)
        .map(([id, value]) => {
          const meta = built.meta.get(id)
          return { id, sessionId: meta.sessionId, hasAnswer: meta.hasAnswer === true, eventTime: meta.eventTime, cos: value }
        })
      await onTrace({
        questionId: instance.question_id, category: type, abstention, question: instance.question, questionDate: instance.question_date, nowMs,
        evidenceSessionIds: [...evidence], latestEvidenceSessionIds: [...latest],
        gate: { enabled: gateEnabled, kind: 'rerank', threshold: gateThreshold }, rerank: rerankDiag,
        candidates,
      })
    }
    accumulate(row)
    await onRow(row)
    await onProgress({ index: index + 1, total: instances.length, questionId: instance.question_id, category: type, hitCount: hits.length })
  }
  const order = new Map(instances.map((instance, index) => [instance.question_id, index]))
  rows.sort((a, b) => (order.get(a.questionId) ?? 0) - (order.get(b.questionId) ?? 0))
  const byCategory = {}
  for (const type of TYPE_ORDER) {
    const bucket = type === 'abstention' ? null : buckets.get(type)
    if (bucket !== undefined && bucket !== null) byCategory[type] = finishBucket(bucket)
  }
  const overall = finishBucket(allBucket)
  // 断点续跑行与新算行用同一口径重算摘要；阈值拦截单独计数，不伪装成重排未生效。
  Object.assign(rerankSummary, {
    active: 0, applied: 0, notApplied: 0, candidatesTotal: 0, elapsedMsTotal: 0, elapsedMsCount: 0, maxCandidates: 0,
    thresholdBlocked: 0, zeroCandidates: 0, modelCalled: 0,
  })
  for (const row of rows) {
    const d = row.searchDiagnostics?.rerank
    if (d?.active !== true) continue
    rerankSummary.active += 1
    if (d.modelCalled === true) rerankSummary.modelCalled += 1
    if (d.applied === true) {
      rerankSummary.applied += 1
      if (d.candidates === 0) rerankSummary.zeroCandidates += 1
      if (d.reason === 'inject-threshold') rerankSummary.thresholdBlocked += 1
      if (Number.isFinite(d.elapsedMs)) {
        rerankSummary.elapsedMsTotal += d.elapsedMs
        rerankSummary.elapsedMsCount += 1
      }
    } else {
      rerankSummary.notApplied += 1
    }
    if (Number.isFinite(d.candidates)) {
      rerankSummary.candidatesTotal += d.candidates
      if (d.candidates > rerankSummary.maxCandidates) rerankSummary.maxCandidates = d.candidates
    }
  }
  rerankSummary.avgElapsedMsApplied = rerankSummary.elapsedMsCount === 0 ? null : Math.round(rerankSummary.elapsedMsTotal / rerankSummary.elapsedMsCount)
  const kuWithEvidence = kuRows.filter((row) => evidenceSessionsOf(instances.find((item) => item.question_id === row.questionId)).size > 0)
  return {
    schema: 'dsh-memory/longmemeval-memory-read-v1',
    generatedAt: nowIso,
    scope: {
      benchmark: 'LongMemEval-S cleaned (公开子集或全量由 selection 记录)',
      layer: 'memory-read-baseline: 原始回合直索，不运行提炼 LLM，不运行回答 LLM；不是官方 QA 准确率',
      ingestion: '每条历史 user/assistant 回合一条隔离 note 记录(scope=workspace，不用 LLM 提炼)；time 取会话时间；超长原文按评估分块上限切段，多向量取最高余弦',
      searchPath: '插件真实 createSearch.diagnose({purpose:"inject"})；不经过 registerInjection 的查询改写/时间窗/渲染预算/上下文去重',
      rawVectorTopK: '纯余弦 top-K 对照，忽略重排分门槛与时间/证据/工作区系数；仅用于归因',
    },
    settings: {
      k, gate: { enabled: gateEnabled, kind: 'rerank', threshold: gateThreshold },
      injectMaxChars: cfg.injectMaxChars,
      inlineBudgetMs: cfg.inlineBudgetMs,
      rerank: {
        required: true,
        enabled: cfg.rerank?.enabled !== false,
        model: basename(cfg.rerank?.modelPath ?? ''),
        timeoutMs: cfg.rerank?.timeoutMs ?? null,
        contextSize: cfg.rerank?.contextSize ?? null,
        candidateMultiplier: cfg.rerank?.candidateMultiplier ?? null,
        injectMinRelevance: cfg.rerank?.injectMinRelevance ?? null,
        input: cfg.rerank?.input ?? null,
      },
      chunking: { chunkPlainMaxChars: cfg.chunkPlainMaxChars, chunkSize: cfg.chunkSize, chunkOverlap: cfg.chunkOverlap },
      gateNote: '唯一注入门槛是重排分 injectMinRelevance(0=关闭);embedding 只粗召回候选;本脚本不自动调阈值',
    },
    selection: {
      evaluated: instances.length, resumed,
      categories: Object.fromEntries([...new Set(instances.map(categoryOf))].map((type) => [type, instances.filter((item) => categoryOf(item) === type).length])),
    },
    overall,
    byCategory,
    rerank: rerankSummary,
    abstention: {
      count: abstentionCount,
      injectedAny: abstentionFalse,
      cleanAbstentionRate: abstentionCount === 0 ? null : Math.round(((abstentionCount - abstentionFalse) / abstentionCount) * 10000) / 10000,
      note: '不可回答题若插件仍返回任意命中，记为 injectedAny；不代表回答模型一定答错',
    },
    knowledgeUpdate: {
      count: kuWithEvidence.length,
      latestEvidenceInjected: kuWithEvidence.filter((row) => row.latestEvidenceInjected === true).length,
      olderEvidenceOnly: kuWithEvidence.filter((row) => row.olderEvidenceOnly === true).length,
      note: '最新证据=按 haystack 日期最晚的 answer_session_ids；olderEvidenceOnly=只命中旧证据而没命中最新证据(可能被过时信息带偏)',
    },
    rows,
  }
}

function pct(value) {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`
}

function printReport(report) {
  console.log('LongMemEval-S · 插件记忆读侧基线(不是官方 QA 分数)')
  console.log(`样本: ${report.selection.evaluated} 题 ${JSON.stringify(report.selection.categories)} · K=${report.settings.k} · 重排分门槛=${report.settings.gate.enabled ? report.settings.gate.threshold : 'off'}`)
  console.log('类目                      n  会话R@1  会话R@K任一  会话R@K全部  MRR    回合命中  平均注入')
  for (const [type, bucket] of Object.entries(report.byCategory)) {
    console.log(`${type.padEnd(24)} ${String(bucket.count).padStart(2)}  ${pct(bucket.evidenceSessionRecallAt1).padStart(6)}  ${pct(bucket.evidenceSessionRecallAtKAny).padStart(10)}  ${pct(bucket.evidenceSessionRecallAtKAll).padStart(11)}  ${bucket.evidenceSessionMrr === null ? '—' : bucket.evidenceSessionMrr.toFixed(3)}  ${pct(bucket.evidenceTurnHitAtK).padStart(7)}  ${bucket.avgInjected?.toFixed(2) ?? '—'}`)
  }
  const o = report.overall
  console.log(`${'整体(有证据正例)'.padEnd(22)} ${String(o.count).padStart(2)}  ${pct(o.evidenceSessionRecallAt1).padStart(6)}  ${pct(o.evidenceSessionRecallAtKAny).padStart(10)}  ${pct(o.evidenceSessionRecallAtKAll).padStart(11)}  ${o.evidenceSessionMrr === null ? '—' : o.evidenceSessionMrr.toFixed(3)}  ${pct(o.evidenceTurnHitAtK).padStart(7)}  ${o.avgInjected?.toFixed(2) ?? '—'}`)
  console.log(`无闸门纯余弦对照(仅归因) 任一 ${pct(o.rawVectorTopK.evidenceSessionRecallAtKAny)} · 全部 ${pct(o.rawVectorTopK.evidenceSessionRecallAtKAll)} · 平均 ${o.rawVectorTopK.avgHits?.toFixed(2) ?? '—'} 条`)
  if (report.rerank?.configured === true) {
    console.log(`本地重排: 生效 ${report.rerank.applied}/${report.selection.evaluated} 题（active=${report.rerank.active}, 未生效 fail-closed=${report.rerank.notApplied}, 阈值拦截=${report.rerank.thresholdBlocked}, 零候选=${report.rerank.zeroCandidates}, 实际调用=${report.rerank.modelCalled}）；平均重排耗时 ${report.rerank.avgElapsedMsApplied ?? '—'}ms`)
  }
  console.log(`失手归因(未命中证据会话): 重排不可用 ${o.missedEvidenceSessionAttribution.rerankUnavailable} · 低于重排分门槛 ${o.missedEvidenceSessionAttribution.belowInjectThreshold} · 其它排序/截断 ${o.missedEvidenceSessionAttribution.rankedOrCut}`)
  console.log(`知识更新: ${report.knowledgeUpdate.latestEvidenceInjected}/${report.knowledgeUpdate.count} 注入最新证据 · ${report.knowledgeUpdate.olderEvidenceOnly} 题只命中旧证据`)
  console.log(`应拒答: ${report.abstention.cleanAbstentionRate === null ? '—' : pct(report.abstention.cleanAbstentionRate)} 零命中(${report.abstention.count - report.abstention.injectedAny}/${report.abstention.count})`)
}

function argValue(args, name) {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : undefined
}

/** 可选嵌入缓存：键只含模型/分块配置与正文 SHA-256，不存原始正文；每完成一题落一次。 */
export async function createEmbeddingCache(path, prefix, chunkCfg) {
  let entries = {}
  if (existsSync(path)) {
    try {
      entries = JSON.parse(await readFile(path, 'utf8'))
    } catch (error) {
      throw new Error(`embedding 缓存损坏，拒绝静默重算或混用: ${error?.message ?? error}`)
    }
  }
  let dirty = false
  return {
    wrap(base) {
      return {
        model: base.model,
        available: () => base.available(),
        embedQuery: (...args) => base.embedQuery(...args),
        embedChunks: async (text) => {
          const key = `${prefix}${createHash('sha256').update(text).digest('hex')}`
          if (Object.hasOwn(entries, key)) {
            const embeddings = entries[key]
            const pieces = chunkText(text, chunkCfg)
            if (!Array.isArray(embeddings) || embeddings.length !== pieces.length) throw new Error(`embedding 缓存条目损坏: ${key.slice(-16)}`)
            return pieces.map((piece, index) => ({ text: piece, embedding: embeddings[index] }))
          }
          const chunks = await base.embedChunks(text)
          if (Array.isArray(chunks) && chunks.length > 0) {
            entries[key] = chunks.map((chunk) => chunk.embedding)
            dirty = true
          }
          return chunks
        },
        lastFailure: () => base.lastFailure(),
      }
    },
    async flush() {
      if (!dirty) return
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, JSON.stringify(entries), 'utf8')
      dirty = false
    },
  }
}

export const BINARY_CACHE_MAGIC = Buffer.from('DSHEMB01', 'ascii')

/**
 * 紧凑嵌入缓存：只落 key 的 SHA-256 与 Float32 向量，不落正文；追加写、按题 flush。
 * 与 JSON 缓存不互通；适合全量反复消融(每个 1024 维向量约 4 KiB，而非文本数字的几十 KiB)。
 * 尾部残缺记录视为进程中断，截到最后一条完整记录；中间或文件头损坏明确报错。
 */
export async function createBinaryEmbeddingCache(path, prefix, chunkCfg) {
  const entries = new Map()
  const dirty = new Set()
  if (existsSync(path)) {
    const raw = await readFile(path)
    if (raw.length < BINARY_CACHE_MAGIC.length || !raw.subarray(0, BINARY_CACHE_MAGIC.length).equals(BINARY_CACHE_MAGIC)) {
      throw new Error('二进制 embedding 缓存文件头损坏，拒绝静默重算或混用')
    }
    let offset = BINARY_CACHE_MAGIC.length
    let lastGood = offset
    while (offset < raw.length) {
      const recordStart = offset
      if (raw.length - offset < 36) break
      const keyHex = raw.toString('hex', offset, offset + 32)
      const count = raw.readUInt32LE(offset + 32)
      if (count <= 0 || count > 1024) throw new Error(`二进制 embedding 缓存记录损坏(count=${count}, offset=${recordStart})`)
      let cursor = offset + 36
      const vecs = []
      let truncated = false
      for (let i = 0; i < count; i++) {
        if (raw.length - cursor < 4) { truncated = true; break }
        const dim = raw.readUInt32LE(cursor)
        cursor += 4
        if (dim <= 0 || dim > 1_000_000) throw new Error(`二进制 embedding 缓存维度损坏(dim=${dim}, offset=${cursor - 4})`)
        if (raw.length - cursor < dim * 4) { truncated = true; break }
        const absolute = raw.byteOffset + cursor
        let vec
        if (absolute % 4 === 0) vec = new Float32Array(raw.buffer, absolute, dim).slice()
        else {
          vec = new Float32Array(dim)
          for (let d = 0; d < dim; d++) vec[d] = raw.readFloatLE(cursor + d * 4)
        }
        vecs.push(vec)
        cursor += dim * 4
      }
      if (truncated) break
      entries.set(keyHex, { vecs, persisted: true })
      offset = cursor
      lastGood = cursor
    }
    if (lastGood < raw.length) await truncate(path, lastGood)
  } else {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, BINARY_CACHE_MAGIC)
  }
  const cache = {
    wrap(base) {
      return {
        model: base.model,
        available: () => base.available(),
        embedQuery: (...args) => base.embedQuery(...args),
        embedChunks: async (text) => {
          const keyHex = createHash('sha256').update(prefix).update('\0').update(text).digest('hex')
          const hit = entries.get(keyHex)
          const pieces = chunkText(text, chunkCfg)
          if (hit !== undefined) {
            if (!Array.isArray(hit.vecs) || hit.vecs.length !== pieces.length) throw new Error(`二进制 embedding 缓存条目损坏: ${keyHex.slice(0, 16)}`)
            return pieces.map((piece, index) => ({ text: piece, embedding: hit.vecs[index] }))
          }
          const chunks = await base.embedChunks(text)
          if (Array.isArray(chunks) && chunks.length > 0) {
            const vecs = chunks.map((chunk) => Float32Array.from(chunk.embedding))
            entries.set(keyHex, { vecs, persisted: false })
            dirty.add(keyHex)
          }
          return chunks
        },
        lastFailure: () => base.lastFailure(),
      }
    },
    async flush() {
      if (dirty.size === 0) return
      const pending = [...dirty]
      const records = pending.map((keyHex) => {
        const { vecs } = entries.get(keyHex)
        const length = 36 + vecs.reduce((sum, vec) => sum + 4 + vec.length * 4, 0)
        const record = Buffer.allocUnsafe(length)
        Buffer.from(keyHex, 'hex').copy(record, 0)
        record.writeUInt32LE(vecs.length, 32)
        let cursor = 36
        for (const vec of vecs) {
          record.writeUInt32LE(vec.length, cursor)
          cursor += 4
          Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength).copy(record, cursor)
          cursor += vec.length * 4
        }
        return record
      })
      await appendFile(path, Buffer.concat(records))
      for (const keyHex of pending) entries.get(keyHex).persisted = true
      dirty.clear()
    },
    size: () => entries.size,
  }
  return cache
}

/** 逐题断点：一行一个已完成题目的结果行；最后一行残缺(进程在写入中退出)则忽略它并重做该题。 */
export async function loadCheckpointRows(path) {
  if (!existsSync(path)) return []
  const text = await readFile(path, 'utf8')
  const lines = text.split('\n').filter((line) => line.trim() !== '')
  const rows = []
  for (let i = 0; i < lines.length; i++) {
    try {
      rows.push(JSON.parse(lines[i]))
    } catch (error) {
      if (i === lines.length - 1) break
      throw new Error(`断点文件第 ${i + 1} 行损坏，拒绝静默跳过: ${error?.message ?? error}`)
    }
  }
  return rows
}

async function main(args = process.argv.slice(2)) {
  const dataPath = argValue(args, '--data')
  if (dataPath === undefined) {
    console.error('用法: node tools/eval-longmemeval.mjs --data <longmemeval_s_cleaned.json> [--limit 14|0|N] [--ids id1,id2] [--split all|dev|holdout] [--out report.json] [--checkpoint rows.jsonl] [--cache cache.json | --cache-bin cache.bin] [--trace-out candidates.jsonl] [--retrieval-policy JSON] [--candidate-multiplier N] [--runtime-entry path] [--cpu] [--local-model path] [--rerank-model path] [--rerank-timeout ms] [--inline-budget ms] [--rerank-context tokens] [--rerank-input content|hitChunk]')
    process.exitCode = 2
    return
  }
  const limitRaw = argValue(args, '--limit') ?? '14'
  const limit = Number(limitRaw)
  if (!Number.isInteger(limit) || limit < 0) throw new Error(`--limit 需要非负整数: ${limitRaw}`)
  const idsRaw = argValue(args, '--ids')
  const ids = idsRaw === undefined ? null : idsRaw.split(',').map((s) => s.trim()).filter(Boolean)
  const out = argValue(args, '--out')
  const cachePath = argValue(args, '--cache')
  const cacheBinPath = argValue(args, '--cache-bin')
  if (cachePath !== undefined && cacheBinPath !== undefined) throw new Error('--cache 与 --cache-bin 只能选一个')
  const checkpointPath = argValue(args, '--checkpoint')
  const tracePath = argValue(args, '--trace-out')
  const traceTopRaw = argValue(args, '--trace-top') ?? '64'
  const traceTop = Number(traceTopRaw)
  if (!Number.isInteger(traceTop) || traceTop < 1) throw new Error(`--trace-top 需要正整数: ${traceTopRaw}`)
  const splitName = argValue(args, '--split') ?? 'all'
  if (!['all', 'dev', 'holdout'].includes(splitName)) throw new Error(`--split 只接受 all/dev/holdout: ${splitName}`)
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const modelPath = argValue(args, '--local-model') ?? join(home, 'neural-mind-models', 'bge-m3-Q8_0.gguf')
  if (!existsSync(modelPath)) throw new Error(`找不到本地 embedding 模型: ${modelPath}; 用 --local-model 指定真实 GGUF`)
  const runtimeEntry = argValue(args, '--runtime-entry') ?? join(home, 'neural-mind-runtime', 'node_modules', 'node-llama-cpp', 'dist', 'index.js')
  const base = resolveConfig(Config['~standard'].validate(undefined).value)
  const modelId = argValue(args, '--model-id') ?? basename(modelPath)
  const cfg = evaluationConfig(base, { modelPath, modelId, cpu: args.includes('--cpu') })
  const inlineBudgetRaw = argValue(args, '--inline-budget')
  if (inlineBudgetRaw !== undefined) {
    const inlineBudgetMs = Number(inlineBudgetRaw)
    if (!(Number.isFinite(inlineBudgetMs) && inlineBudgetMs > 0)) throw new Error('--inline-budget 需要正数毫秒')
    cfg.inlineBudgetMs = inlineBudgetMs
  }
  const multiplierRaw = argValue(args, '--candidate-multiplier')
  if (multiplierRaw !== undefined) {
    const candidateMultiplier = Number(multiplierRaw)
    if (!(candidateMultiplier > 0)) throw new Error(`--candidate-multiplier 需要正数: ${multiplierRaw}`)
    cfg.rerank = { ...cfg.rerank, candidateMultiplier }
  }
  const retrievalPolicyRaw = argValue(args, '--retrieval-policy')
  let retrievalPolicy = {}
  if (retrievalPolicyRaw !== undefined) {
    retrievalPolicy = JSON.parse(retrievalPolicyRaw)
    if (retrievalPolicy === null || typeof retrievalPolicy !== 'object' || Array.isArray(retrievalPolicy)) throw new Error('--retrieval-policy 需要 JSON 对象')
  }
  const rerankModelPath = argValue(args, '--rerank-model')
  if (rerankModelPath === undefined) throw new Error('记忆检索需要本地重排模型: 请用 --rerank-model 指定真实 GGUF')
  {
    if (!existsSync(rerankModelPath)) throw new Error(`找不到本地重排模型: ${rerankModelPath}; 用 --rerank-model 指定真实 GGUF`)
    const rerankTimeoutRaw = argValue(args, '--rerank-timeout')
    const timeoutMs = Number(rerankTimeoutRaw ?? cfg.rerank.timeoutMs)
    if (!(Number.isFinite(timeoutMs) && timeoutMs > 0)) throw new Error('--rerank-timeout 需要正数毫秒')
    const contextSize = Number(argValue(args, '--rerank-context') ?? '1024')
    if (!Number.isInteger(contextSize) || contextSize < 64) throw new Error('--rerank-context 需要 ≥64 的整数')
    const input = argValue(args, '--rerank-input') ?? 'content'
    if (!['content', 'hitChunk'].includes(input)) throw new Error('--rerank-input 只接受 content 或 hitChunk')
    // 默认沿用产品默认预算（inlineBudgetMs=600、rerank.timeoutMs=1500），
    // 测的是正式在线口径；要复现早期“放宽到 30s 的排名质量”口径可显式传 --rerank-timeout 30000。
    // 为兼容旧命令：只给 --rerank-timeout 而没给 --inline-budget 时，总预算同步放宽到该值；
    // 两者同时给则各按显式值。
    cfg.rerank = { ...cfg.rerank, enabled: true, modelPath: rerankModelPath, contextSize, timeoutMs, input }
    if (rerankTimeoutRaw !== undefined && inlineBudgetRaw === undefined) cfg.inlineBudgetMs = timeoutMs
  }
  const kRaw = argValue(args, '--k')
  const k = kRaw === undefined ? cfg.injectMaxItems : Number(kRaw)
  if (!Number.isInteger(k) || k < 1) throw new Error(`--k 需要正整数: ${kRaw}`)
  const raw = await readFile(dataPath)
  const all = JSON.parse(raw.toString('utf8'))
  if (!Array.isArray(all)) throw new Error('LongMemEval 数据顶层应为数组')
  for (const item of selectInstances(all, { limit: 1 })) validateInstance(item)
  const split = splitName === 'all' ? null : stratifiedSplit(all)
  const selected = selectInstances(all, { ids, limit })
  const instances = split === null ? selected : selected.filter((item) => (splitName === 'dev' ? split.dev : split.holdout).has(item.question_id))
  if (instances.length === 0) throw new Error(`切分 ${splitName} 内没有选中的题目`)
  for (const item of instances) validateInstance(item)
  const baseEmbedder = createLocalEmbedder({
    cfg: cfg.semanticSearch, chunkCfg: cfg,
    logger: { info: (message) => console.error(message) },
    runtimeEntry: () => (existsSync(runtimeEntry) ? runtimeEntry : null),
  })
  const reranker = rerankModelPath === undefined
    ? null
    : createLocalReranker({
      cfg: cfg.rerank,
      logger: { info: (message) => console.error(message) },
      runtimeEntry: () => (existsSync(runtimeEntry) ? runtimeEntry : null),
    })
  const cachePrefix = `${modelId}|${cfg.semanticSearch.contextSize}|${cfg.chunkPlainMaxChars}|${cfg.chunkSize}|${cfg.chunkOverlap}|`
  const cache = cachePath !== undefined
    ? await createEmbeddingCache(cachePath, cachePrefix, cfg)
    : cacheBinPath !== undefined
      ? await createBinaryEmbeddingCache(cacheBinPath, cachePrefix, cfg)
      : null
  const embedder = cache === null ? baseEmbedder : cache.wrap(baseEmbedder)
  if (checkpointPath !== undefined) await mkdir(dirname(checkpointPath), { recursive: true })
  if (tracePath !== undefined) await mkdir(dirname(tracePath), { recursive: true })
  const initialRows = checkpointPath === undefined ? [] : await loadCheckpointRows(checkpointPath)
  try {
    await baseEmbedder.warm()
    if (baseEmbedder.describe().status !== 'ready') throw new Error(`本地 embedding 未就绪: ${baseEmbedder.describe().failure || baseEmbedder.lastFailure() || baseEmbedder.describe().status}`)
    if (reranker !== null) {
      const ready = await reranker.warm()
      if (!ready) throw new Error(`本地重排未就绪: ${reranker.lastFailure() || reranker.describe().status}`)
      console.error(`rerank: ${basename(reranker.describe().modelPath)} · contextSize=${reranker.describe().contextSize} · input=${cfg.rerank.input} · injectMinRelevance=${cfg.rerank.injectMinRelevance} · poolMultiplier=${cfg.rerank.candidateMultiplier} · timeoutMs=${cfg.rerank.timeoutMs} · inlineBudgetMs=${cfg.inlineBudgetMs}`)
    }
    console.error(`embedding: ${baseEmbedder.model} · ${JSON.stringify(baseEmbedder.backend())} · dim=${baseEmbedder.dimension()}; 样本 ${instances.length}/${all.length} · split=${splitName}，逐回合生成向量中(长文按${cfg.chunkPlainMaxChars}字符切段)…`)
    const report = await runLongMemEval({
      instances, embedder, cfg, k, initialRows, traceTop, retrievalPolicy, reranker,
      onRow: async (row) => {
        if (checkpointPath !== undefined) await appendFile(checkpointPath, `${JSON.stringify(row)}\n`, 'utf8')
      },
      onTrace: async (trace) => {
        if (tracePath !== undefined) await appendFile(tracePath, `${JSON.stringify(trace)}\n`, 'utf8')
      },
      onProgress: async ({ index, total, questionId, category, hitCount, resumed }) => {
        console.error(`[${index}/${total}] ${questionId} ${category} ${resumed ? 'resumed-from-checkpoint' : `hits=${hitCount}`}`)
        await cache?.flush()
      },
    })
    report.provenance = {
      datasetFile: basename(dataPath), datasetBytes: raw.length,
      datasetSha256: createHash('sha256').update(raw).digest('hex'),
      datasetTotalQuestions: all.length,
      embeddingModel: baseEmbedder.model, embeddingDimension: baseEmbedder.dimension(), embeddingBackend: baseEmbedder.backend(),
      rerankModel: reranker === null ? null : basename(reranker.describe().modelPath),
      rerankContextSize: reranker === null ? null : reranker.describe().contextSize,
      rerankBackend: reranker === null ? null : reranker.describe().backend,
      split: {
        name: splitName, ratio: split?.ratio ?? 1, salt: split?.salt ?? null,
        populations: split === null ? { all: all.length } : { dev: split.dev.size, holdout: split.holdout.size },
      },
      note: '公开清理版 LongMemEval-S；未上传、未改写官方数据',
    }
    report.retrievalPolicy = { ...DEFAULT_RETRIEVAL_POLICY, ...retrievalPolicy }
    printReport(report)
    if (out !== undefined) {
      await mkdir(dirname(out), { recursive: true })
      await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
      console.log(`报告: ${out}`)
    }
  } finally {
    await cache?.flush()
    await reranker?.dispose?.()
    await baseEmbedder.dispose()
  }
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main()
}
