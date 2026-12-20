/**
 * SOUL 通道(§4.4):人格信号入池 → 周回顾提议。
 *
 * 从 `lib/extract.js` 拆出(2026-11-19 结构重构,行为不变):store / search / audit / cfg / soul
 * 创建时注入。**提炼永不直写 SOUL**:常态只把用户原话收进 `soul_signals` 作候选证据;
 * 周回顾那一轮才允许把信号归纳成整篇提议(仍进暂存区,等用户采纳)。
 *
 * 丢弃计数不再直接改 `visibleStats.drops`,由 `handleSoulChannel` 返回本批新增的
 * `{ drops, staged, rejected }`,`flushSession` 负责累加——计数语义(按注入/密钥分开)不变。
 */
import { collectSignals, isReviewDue, lastReviewTs, signalSpanDays } from './soulreview.js'
import { stageProposal } from './soulproposal.js'
import { detectInjection, detectSecret } from './text.js'
import { bestEffort, DAY_MS, newId, nowIso, truncateChars } from './util.js'
import { withMemoryWrite } from './dedupe.js'

/** §4.4:人格信号写入侧的引文上限(用户原话截断到 200 字符)。 */
const SOUL_SIGNAL_QUOTE_MAX_CHARS = 200

export function createSoulChannel({ store, cfg, search, audit, soul }) {
  /**
   * 过去的 SOUL 提议及结局(新 → 旧,最多 5 条,给周回顾 prompt 用)。
   * 结局按记录状态讲:待采纳 / 已采纳 / 已归档;用户忽略时若填了 `soulNote`,把理由带上
   * (这样周回顾能知道"这条被拒过、为什么",而不是重复提一遍)。
   */
  function proposalHistory() {
    const statusOf = (m) => {
      if (m.status === 'staged') return '待采纳'
      if (m.status === 'active') return '已采纳'
      return m.soulNote ? `已忽略(${String(m.soulNote).slice(0, 40)})` : '已归档'
    }
    return [...store.memories.entries()]
      .filter(([, m]) => m.entity === 'soul' && m.hidden !== true)
      .map(([, m]) => ({
        ts: m.createdAt ?? m.eventTime ?? '',
        status: statusOf(m),
        content: m.content,
        summary: typeof m.soulReason === 'string' ? m.soulReason : '',
      }))
      .sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
      .slice(0, 5)
  }

  /**
   * 周回顾判定(§4.4):三个条件同时成立才算——距上次回顾满 `soulProposalIntervalDays`、
   * 保留期内人格信号 ≥2 条、信号跨 ≥2 个 UTC 日。
   *
   * **必须在构建 prompt 之前算好**:同一份判定同时决定 prompt 形态与调用返回后的落盘行为,
   * 两边各算一次就会漂移(比如 prompt 说"周回顾"、落盘却按常态把提议丢掉)。
   */
  function reviewContext(nowMs = Date.now()) {
    // 总开关关闭 = 整层停用(§4.4):提炼器不再收信号、不再做周回顾——这一层在
    // handleSoulChannel 与 prompt 两侧同时让位,而不是只停"提议落盘"。
    if (cfg.soulEnabled === false) {
      return { weekly: false, signals: [], spanDays: 0, history: [], soulText: '', disabled: true }
    }
    const signals = collectSignals(store, { nowMs, retentionDays: cfg.soulSignalRetentionDays })
    const spanDays = signalSpanDays(signals)
    const due = isReviewDue({
      lastRunTs: lastReviewTs(store),
      nowMs,
      intervalDays: cfg.soulProposalIntervalDays,
    })
    return {
      due,
      weekly: due && signals.length >= 2 && spanDays >= 2,
      signals,
      spanDays,
      history: proposalHistory(),
      soulText: typeof soul?.current === 'function' ? soul.current() : '',
    }
  }

  /** 信号过期裁剪:只删超过 `soulSignalRetentionDays` 的记录(0/负数 = 不按时间裁剪)。 */
  async function pruneSoulSignals(sessionId, nowMs = Date.now()) {
    const days = cfg.soulSignalRetentionDays
    if (!Number.isFinite(days) || days <= 0) return 0
    const cutoff = nowMs - days * DAY_MS
    let removed = 0
    for (const [id, row] of [...store.soulSignals.entries()]) {
      const ts = Date.parse(row?.ts ?? '')
      if (Number.isNaN(ts) || ts >= cutoff) continue
      await bestEffort(store.soulSignals.delete(id))
      removed += 1
    }
    if (removed > 0) {
      await audit.write('soul-signal-pruned', `人格信号过期裁剪 ${removed} 条(保留 ${days} 天)`, sessionId)
    }
    return removed
  }

  /**
   * 写入一条人格信号(§4.4):quote 截断到 200 字符;同一句原话在保留期内不重复写;
   * 写完顺带裁剪过期信号。返回是否真的写入了(去重/空值都返回 false)。
   */
  async function recordSoulSignal(quote, sessionId, nowMs = Date.now(), sourceCaptureId = '') {
    const text = quote.slice(0, SOUL_SIGNAL_QUOTE_MAX_CHARS)
    if (text.trim() === '') return false
    const existing = collectSignals(store, { nowMs, retentionDays: cfg.soulSignalRetentionDays })
    if (existing.some((row) => row.quote === text)) return false
    const record = {
      id: newId('ss'),
      ts: nowIso(),
      sessionId,
      quote: text,
      ...(typeof sourceCaptureId === 'string' && sourceCaptureId !== '' ? { sourceCaptureId } : {}),
      status: 'open',
    }
    const stored = await withMemoryWrite(async () => {
      // 来源纪要在等待期间被硬遗忘:不再创建带该来源的新信号(与硬遗忘共用写锁,序列化竞态)。
      if (sourceCaptureId !== '' && store.captures?.get(sourceCaptureId)?.hidden === true) return false
      await store.soulSignals.put(record.id, record)
      return true
    })
    if (!stored) return false
    await pruneSoulSignals(sessionId, nowMs)
    await audit.write('soul-signal-collected', `人格信号入池: ${truncateChars(text, 120)}`, sessionId)
    return true
  }

  /**
   * SOUL 通道落盘(§4.4「节奏:信号 → 周回顾」):
   *  - **周回顾态**:允许把信号归纳成一句提议(仍进暂存区等用户采纳,不直写 SOUL);
   *    无论有没有提议都记一条 `soul-review-run`,让下一次间隔从这里起算。
   *  - **常态**:`soulProposal` 一律忽略(prompt 也要求恒为 null),只收 `soulSignal`。
   * 信号两种状态都收:周回顾那一轮的对话同样是证据。
   *
   * @returns `{ drops, staged, rejected }`:本批新增的丢弃计数(按原因)、是否产出暂存提议、
   *   未产出时的可读原因。`drops` 由 `flushSession` 累加进 `visibleStats`。
   */
  async function handleSoulChannel(parsed, review, ws, sessionId, batchKey, sourceCaptureId = '') {
    const drops = { injection: 0, secret: 0 }
    // 整层停用(§4.4):不收信号、不落提议、不写 soul-review-run。
    // 已有 soul_signals 记录**不删除**——停收不等于清空。
    if (review?.disabled === true) return { drops, staged: false, rejected: '' }
    const content = typeof parsed.soulContent === 'string' ? parsed.soulContent.trim() : ''
    const summary = typeof parsed.soulSummary === 'string' ? parsed.soulSummary.trim() : ''
    const legacyProposal = typeof parsed.soulProposal === 'string' ? parsed.soulProposal.trim() : ''
    const signalQuote = typeof parsed.soulSignal === 'string' ? parsed.soulSignal.trim() : ''
    let staged = false
    let rejected = ''

    if (review.weekly) {
      if (content !== '') {
        const guardHit = cfg.injectionGuard.enabled ? detectInjection(content, cfg.injectionGuard.extraPatterns) : null
        const secretHit = detectSecret(content)
        if (guardHit !== null || secretHit !== null) {
          drops[guardHit !== null ? 'injection' : 'secret'] += 1
          rejected = guardHit !== null ? '命中注入特征' : '命中密钥形态'
          await audit.write('injection-rejected', `SOUL 新版命中 ${guardHit ?? secretHit}: ${truncateChars(content, 120)}`, sessionId)
        } else if (content.length > cfg.soulMaxChars) {
          rejected = `超长 ${content.length}>${cfg.soulMaxChars}`
          await audit.write('soul-proposal-rejected', `SOUL 新版 ${content.length} 字符 > soulMaxChars=${cfg.soulMaxChars}`, sessionId)
        } else {
          // 落盘口径与 soul_propose 工具共用(§4.4):与当前相同 / 非 active 同内容去重 /
          // withMemoryWrite 串行 / 字段并集(soulMode/soulReason/batchKey)/ 不进检索语料。
          // 本通道只负责自己的前置检查(注入/密钥/超长)与周回顾审计。
          const outcome = await stageProposal({
            store, search, audit, cfg, soul, content, reason: summary, sessionId, ws, batchKey, sourceCaptureId,
          })
          if (outcome.ok === true) {
            staged = true
          } else if (outcome.reason === 'duplicate') {
            rejected = '同内容已在暂存/归档'
            await audit.write('soul-proposal-skipped', `同内容 SOUL 新版已在暂存/归档: ${truncateChars(content, 120)}`, sessionId)
          } else if (outcome.reason === 'hidden-source') {
            rejected = '来源纪要已被遗忘'
          } else {
            rejected = '与当前相同'
            await audit.write('soul-proposal-skipped', 'SOUL 新版与当前相同,不落暂存', sessionId)
          }
        }
      } else if (legacyProposal !== '') {
        // append 退役:提炼器通道不再收一句提议;老模型仍产出时只留可诊断审计,不落盘。
        rejected = 'append 已退役'
        await audit.write('soul-proposal-skipped', `append 已退役,忽略 soulProposal: ${truncateChars(legacyProposal, 120)}`, sessionId)
      }
      // 没提议也要记:间隔从这里推进,否则"这周没东西可提"会让下一批对话又立刻进入周回顾态
      await audit.write(
        'soul-review-run',
        `周回顾:保留期内信号 ${review.signals.length} 条(跨 ${review.spanDays} 天);`
          + (staged ? '已产出整篇新版' : `无新提议${rejected === '' ? '' : `(${rejected})`}`),
        sessionId,
      )
    } else if (content !== '' || legacyProposal !== '') {
      // 常态:字段按 prompt 契约恒为 null;模型仍产出就忽略,只留审计
      const what = content !== '' ? `soulContent(${content.length} 字符)` : 'soulProposal'
      await audit.write('soul-proposal-skipped', `非周回顾轮次忽略 ${what}: ${truncateChars(content !== '' ? content : legacyProposal, 120)}`, sessionId)
    }

    if (signalQuote !== '') {
      const guardHit = cfg.injectionGuard.enabled ? detectInjection(signalQuote, cfg.injectionGuard.extraPatterns) : null
      const secretHit = detectSecret(signalQuote)
      if (guardHit !== null || secretHit !== null) {
        drops[guardHit !== null ? 'injection' : 'secret'] += 1
        await audit.write('injection-rejected', `人格信号命中 ${guardHit ?? secretHit}: ${truncateChars(signalQuote, 120)}`, sessionId)
      } else {
        await recordSoulSignal(signalQuote, sessionId, Date.now(), sourceCaptureId)
      }
    }
    return { drops, staged, rejected }
  }

  return { reviewContext, handleSoulChannel }
}
