/**
 * `memory_remember`(§3.3 / §4.3):显式写入(暂存或 confirm 当场转正)。
 *
 * v1.27 结构重构:从 `lib/tools.js` 拆出(行为不变)。来源判定不采信模型自报——
 * `userQuote` 必须经本会话用户消息核对通过才记 `source:'user'`(R13b)。
 */
import { appendReinforce, applyReinforce, freshReinforceTs } from '../rank.js'
import { findDuplicate, isDuplicate, withMemoryWrite } from '../dedupe.js'
import { embedAfterWrite } from '../embed-write.js'
import { detectInjection, detectSecret, looksImperative, normalizeEntity } from '../text.js'
import { userQuoteMatches } from '../provenance.js'
import { eventsToTurnParts } from '../turns.js'
import { newId, nowIso, truncateChars } from '../util.js'

const DESCRIPTION = '把一条内容写入长期记忆。用户明确说"记一下/记住"时调用,并带 confirm=true(当场转正);'
  + '你自己判断值得记的内容也可调用,但会进暂存区标"待确认"。'
  + 'userQuote:想标成"用户说的"时,从本会话用户消息里原样摘一句能支持这条内容的话;工具会核对它确实存在——'
  + '核对不过就记成"助手记下的"(不带也能记,只是来源保守)。'
  + 'entity:这条内容的主体(项目/人物/模块/资料名);不同主体的相似内容不会合并。'
  + 'kind:event=发生过的一件事(默认);pending=还没定下来的事。'
  + '行为习惯不在这里写:它由提炼从多次出现的 ruleHints 汇总、你在「律法」页签确认后生效。'
  + 'topic:归堆键(≤12 字动宾短语);省略时取内容前 12 字。'
  + '密钥/令牌形态的内容会被拒绝落盘。'

const PARAMETERS = {
  type: 'object',
  properties: {
    content: { type: 'string', description: '要记住的内容(一句话事件:主体+动作+结论;pending 一句话)' },
    confirm: { type: 'boolean', description: '用户明确要求记住时为 true' },
    userQuote: { type: 'string', description: '用户原话引用:从本会话用户消息里原样摘一句;核对通过才把来源标成"用户说的"' },
    entity: { type: 'string', description: '主体(项目/人物/模块/资料名);同内容不同主体不合并' },
    kind: { type: 'string', enum: ['event', 'pending'] },
    topic: { type: 'string', description: '归堆键(≤12 字动宾短语,如"依赖管理");省略时取内容前 12 字' },
  },
  required: ['content'],
}

export function createRememberTool({
  ctx, cfg, rankCfg, search, store, workspace, audit, embedder, logger, isDisabledHere, disabledText,
}) {
  /**
   * R13b(0.6.6):校验模型给的"用户原话引用"是否真的出现在本会话的用户消息里。
   * 规范化(NFKC + 空白折叠)后做子串比对;管道缺席 / 读盘失败 / 引用太短 = 不通过
   * ——不通过一律按"助手说的"记,不猜(模型可以挑一句真实原话,但造不出来)。
   */
  async function verifyUserQuote(quote, sessionId) {
    if (typeof quote !== 'string' || quote.trim() === '') return false
    const sessionQuery = ctx.get('sessionQuery')
    if (sessionQuery === undefined) return false
    try {
      const snapshot = await sessionQuery.readSession(sessionId)
      const userTexts = eventsToTurnParts(snapshot?.events ?? []).userTexts
      return userQuoteMatches(quote, userTexts)
    } catch {
      return false // 读盘失败 = 验证不了:保守记"助手说的"
    }
  }

  async function rememberExecute(args, exec) {
    const content = typeof args?.content === 'string' ? args.content.trim() : ''
    if (content === '') return { text: 'content 不能为空。' }
    const session = exec.agent?.session
    const sessionId = session !== undefined ? String(session.id) : '(unknown)'
    const sessionWs = await workspace.resolve(session?.header?.cwd)
    if (isDisabledHere(sessionWs)) return { text: disabledText }
    const confirm = args?.confirm === true
    // stagedBy 通道字段(§3.3):confirm=true = user-explicit;其余 = model-auto
    const stagedBy = confirm ? 'user' : 'model'
    // R13b:来源不听模型自报——只有 userQuote 经本会话用户消息核对通过才记"用户说的"。
    // 这段核对发生在写库前,且与 confirm 无关(confirm 是模型可填参数,不能当证据)。
    const quoteVerified = await verifyUserQuote(args?.userQuote, sessionId)

    const secretHit = detectSecret(content)
    if (secretHit !== null) {
      await audit.write('secret-refused', `remember 密钥形态(${secretHit})拒绝落盘`, sessionId)
      return { text: '这段内容像密钥/令牌,按隐私纪律不落盘。如需记录,请改写为不含秘密值的描述。' }
    }
    let suspect = false
    if (cfg.injectionGuard.enabled) {
      const hit = detectInjection(content, cfg.injectionGuard.extraPatterns)
      if (hit !== null || looksImperative(content)) {
        if (stagedBy === 'model') {
          // model-auto 严检:拒收 + 审计(§3.3)
          await audit.write('injection-rejected', `remember(model-auto)命中 ${hit ?? 'imperative'}: ${truncateChars(content, 120)}`, sessionId)
          return { text: '该内容命中注入防御特征,未落盘(已记审计,可由用户确认后改用 confirm=true 重试)。' }
        }
        suspect = true // user-explicit 永不硬拦,仅挂软标记(§3.3)
      }
    }

    const ws = await workspace.resolve(session?.header?.cwd)
    const kind = ['event', 'pending'].includes(args?.kind) ? args.kind : 'event'
    const entity = normalizeEntity(args?.entity)
    // §16.3.1:事件/未决写路径必须有归堆键;工具通道省略时取内容前 12 字兜底(不丢记录,只是不精确)。
    const rawTopic = typeof args?.topic === 'string' ? args.topic.trim() : ''
    const topic = truncateChars(rawTopic !== '' ? rawTopic : content, 12)
    const candidate = { content, workspaceId: ws.id, entity, kind, sessionId }

    const outcome = await withMemoryWrite(async () => {
      // hidden 记录全域不可见(§4.2):查重也不得把它当作"已存在"——
      // 既不能在回话里带出它的 id / 屏蔽状态(存在性泄露),也不能让一次 remember 被它挡掉。
      // 跳过 hidden 后仍检查其余(可见)同事实记录,避免 hidden 排在前面就绕过正常去重。
      let existing = findDuplicate(store, candidate)
      if (existing?.hidden === true) {
        existing = undefined
        for (const [, record] of store.memories.entries()) {
          if (record?.hidden === true) continue
          if (isDuplicate(candidate, record)) { existing = record; break }
        }
      }
      if (existing !== undefined) {
        await audit.write('dedupe-hit', `${existing.id}: ${existing.status}`, sessionId)
        if (existing.status === 'archived') {
          return { text: `已存在同一内容,但已归档(${existing.id});未自动恢复。` }
        }
        if (existing.status === 'staged' && confirm) {
          const updated = await store.memories.update(existing.id, (cur) => appendReinforce({
            ...cur,
            status: 'active',
            stagedBy: 'user',
            confidence: Math.max(cur.confidence ?? 0, 0.9),
          }, {
            ts: nowIso(),
            // R13b:用户权重只给"原话核对通过"的确认;confirm 本身是模型可填参数,只能记系统权重。
            weight: quoteVerified ? rankCfg.evidenceWeights.user : rankCfg.evidenceWeights.system,
          }, rankCfg))
          // 事件/未决都要能被召回;律法不走这个工具(§16.10.2),这里不再有例外。
          if (updated !== undefined) search.upsertMemory(updated)
          return { text: `已确认既有暂存记忆(${existing.id}),未重复写入。` }
        }
        if (existing.kind === 'rule') {
          // 旧数据兼容:历史上这个工具能写律法;这类记录只走「律法」页签的状态机。
          return { text: `已存在同一律法(${existing.id});请到「律法」页签处理,这里不再改写。` }
        }
        if (existing.status === 'active') {
          // R14(0.6.6):再次要求记住同一内容 = 一次印证,不再只是"跳过"。记**系统权重**
          // 而非用户权重:这个工具能被模型反复调用;用户权重(1)只给界面确认(R1c)与
          // userQuote 核对通过的 remember(R13b),否则一个爱重复的模型可以自己刷分。
          const reinforced = await store.memories.update(existing.id,
            (cur) => applyReinforce(cur, freshReinforceTs(cur), Date.now(), rankCfg))
          if (reinforced !== undefined) search.upsertMemory(reinforced)
          const count = (reinforced?.evidence ?? existing.evidence ?? []).filter((ev) => ev.kind === 'reinforce').length
          return { text: `已印证(第 ${count} 次,未重复写入;${existing.id})` }
        }
        return { text: `已存在同一记忆(${existing.id}),未重复写入。` }
      }

      const draft = {
        id: newId('m'),
        content,
        kind,
        // R13b:user 只给"用户原话核对通过"的那一次;其余(含 confirm=true)都是助手记下的。
        source: quoteVerified ? 'user' : 'assistant',
        stagedBy,
        ...(entity === '' ? {} : { entity }),
        topic,
        importance: 6,
        confidence: confirm ? 0.9 : 0.7,
        eventTime: nowIso(),
        workspaceId: ws.id,
        workspaceLabel: ws.label,
        sessionId,
        // staged 证据恒从 0 起步(§3.3);confirm 当场转正那一条由下面的 appendReinforce 补。
        evidence: [],
        status: confirm ? 'active' : 'staged', // confirm 当场转正(MVP 最小转正口)
        createdAt: nowIso(),
        ...(suspect ? { suspect: true } : {}),
      }
      // 新建即转正 = 一次印证:与"再次记住/暂存确认"走同一个收口(条数裁剪只在 rank.js 一处)。
      const record = confirm
        ? appendReinforce(draft, {
          ts: nowIso(),
          // 用户显式证据权重只给"原话核对通过"的确认;confirm 是模型可填参数 → 系统权重(§5.3,§3.3)
          weight: quoteVerified ? rankCfg.evidenceWeights.user : rankCfg.evidenceWeights.system,
        }, rankCfg)
        : draft

      await store.memories.put(record.id, record)
      // 事件/未决都进检索语料(律法已不从这个工具产生,§16.10.2)。
      search.upsertMemory(record)
      return { record }
    })

    if (outcome.record !== undefined) {
      // 隐私只由路由的 targets() 决定(写路径把 record.workspaceId 交给 embedChunksFor):
      // 此处不得再判 isPrivate。多传一个 skip 既不生效,又会让后来的人以为这里还有一道过滤。
      // 事件/未决照常补向量;律法不参与检索,也就不需要这条路径(§16.10.2)。
      await embedAfterWrite({ embedder, store, search, logger }, outcome.record, content, 'memory: remember embed')
      return {
        text: confirm
          ? `已记住(${outcome.record.id})${suspect ? ',内容命中注入特征,已挂"可疑待确认"标记' : ''}。`
          : `已写入暂存区(${outcome.record.id}),渲染带"待确认"措辞;印证或确认后转正。`,
      }
    }
    return { text: outcome.text }
  }

  return {
    name: 'memory_remember',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    execute: (args, exec) => rememberExecute(args, exec),
  }
}
