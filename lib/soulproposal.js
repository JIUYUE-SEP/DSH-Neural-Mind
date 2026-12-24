/**
 * SOUL 提议落盘的**唯一实现**(§4.4):agent 工具通道(`soul_propose`)与提炼器周回顾通道
 * 共用同一套落盘口径。
 *
 * 为什么合一(v1.27):两条通道过去各写一份记录拼装与去重,字段集合已经漂移
 * (工具通道有 `soulReason`、提炼通道有 `batchKey`,去重条件也不同:staged vs 非 active),
 * 于是"同一条提议从哪条路来"会决定它会不会被去重、回执机制能不能看见。现在:
 *  - 与当前 SOUL 相同 → 不落盘;
 *  - **非 active 同内容**(暂存待处理 / 已归档待回执)→ 不落盘(与忽略回执同一口径);
 *  - `withMemoryWrite` 串行(查重 + 写入不能再被两个并发通道同时通过);
 *  - 记录字段取两条通道的并集(`soulMode` / `soulReason` / `batchKey`);
 *  - 落盘后**不 upsert 检索语料**:SOUL 提议不是记忆(§4.4 / §5)。
 *
 * 纪律:检查(密钥 / 注入特征 / 开关注入)与回执/预算判定留在各自通道(SOUL 已无字数上限)——
 * 那些是通道级策略,不是落盘口径;本模块只回答"按同一口径写进去,或者为什么不写"。
 */
import { withMemoryWrite } from './dedupe.js'
import { newId, nowIso, sha1, truncateChars } from './util.js'
import { isSoulProposalRecord } from './retired.js'

/**
 * 暂存一条 SOUL 整篇提议。
 *
 * @param {object} deps
 * @param {object} deps.store 记忆表(`memories`)
 * @param {object} deps.search 检索器(保留在签名里;SOUL 提议不进语料,见下方注释)
 * @param {object} deps.audit 审计写入
 * @param {object} deps.cfg 配置(`soulProposalImportance` / `soulProposalConfidence`)
 * @param {object} deps.soul SOUL 运行时(取当前文本做"与当前相同"判定)
 * @param {string} deps.content 整篇新文本
 * @param {string} [deps.reason] 一句话理由/摘要(截 200 字符写 `soulReason`)
 * @param {string} deps.sessionId 来源会话
 * @param {object} deps.ws 工作区(`{ id, label }`)
 * @param {string} [deps.batchKey] 提炼批次键(工具通道没有)
 * @returns {Promise<{ok:true, record:object} | {ok:false, reason:'same'|'duplicate', record?:object}>}
 */
export async function stageProposal({
  store, search: _search, audit, cfg, soul, content, reason, sessionId, ws, batchKey, sourceCaptureId = '',
}) {
  const current = typeof soul?.current === 'function' ? soul.current().trim() : ''
  if (current === content) return { ok: false, reason: 'same' }

  /**
   * 同内容去重:非 active(暂存待处理 / 已归档待回执)都算重复;active 不是提议的形态。
   * **hidden 记录不参与**:彻底隐藏是"当它不存在"的终态,不能再作为"已有相同待采纳提议"
   * 把新提议挡回去,否则调用方会拿到/回显一条 hidden 记录的 id 与存在性。
   */
  const findDuplicate = () => [...store.memories.entries()]
    .find(([, m]) => isSoulProposalRecord(m) && m.hidden !== true && m.status !== 'active' && m.content === content)

  const existing = findDuplicate()
  if (existing !== undefined) return { ok: false, reason: 'duplicate', record: existing[1] }

  const summary = truncateChars(typeof reason === 'string' ? reason : '', 200)
  const record = {
    id: newId('m'),
    content,
    // §16.3.1:SOUL 提议单独一类(`soul`),不再借用 lesson/pattern——它不进检索、不参与整理,
    // `entity:'soul'` 仍是通道标记(读侧按它排除语料与统计)。
    kind: 'soul',
    source: 'assistant',
    entity: 'soul',
    stagedBy: 'model',
    soulMode: 'replace',
    // 生成基线:提议基于哪一版 SOUL 写出。采纳前先刷新磁盘并比对当前内容哈希;
    // 不一致说明生成之后 SOUL 被人改过,必须用户再次确认(force)才能落笔。可选字段,旧记录没有。
    soulBaseHash: sha1(current),
    ...(summary !== '' ? { soulReason: summary } : {}),
    importance: cfg.soulProposalImportance,
    confidence: cfg.soulProposalConfidence,
    eventTime: nowIso(),
    workspaceId: ws.id,
    workspaceLabel: ws.label,
    sessionId,
    evidence: [],
    status: 'staged',
    createdAt: nowIso(),
      ...(batchKey === undefined ? {} : { batchKey }),
      ...(typeof sourceCaptureId === 'string' && sourceCaptureId !== '' ? { sourceCaptureIds: [sourceCaptureId] } : {}),
  }

    const outcome = await withMemoryWrite(async () => {
      // 串行链内复查:两个通道并发提交同内容时,只有一个能落盘。
      const again = findDuplicate()
      if (again !== undefined) return { duplicate: again[1] }
      // 来源纪要已被硬遗忘(或与遗忘并发):锁内复查后拒绝派生提议,不能留下无主动来源的 SOUL 正文。
      if (Array.isArray(record.sourceCaptureIds)
        && record.sourceCaptureIds.some((id) => store.captures?.get(id)?.hidden === true)) {
        return { hiddenSource: true }
      }
      await store.memories.put(record.id, record)
    // 缺陷 A:SOUL 提议不进 §5 检索语料,所以这里**不** upsert。
    // `search.upsertMemory` 对 entity='soul' 也是 no-op(其它归档/恢复路径的兜底)。
    await audit.write(
      'soul-proposal-staged',
      `${record.id}: ${truncateChars(summary !== '' ? summary : content, 120)}`,
      sessionId,
    )
    return { record }
  })
  if (outcome.duplicate !== undefined) return { ok: false, reason: 'duplicate', record: outcome.duplicate }
  if (outcome.hiddenSource === true) return { ok: false, reason: 'hidden-source' }
  return { ok: true, record: outcome.record }
}
