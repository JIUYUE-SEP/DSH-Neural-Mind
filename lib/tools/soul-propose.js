/**
 * `soul_propose`(§4.4):SOUL 提议通道——agent **只提**、用户落笔。
 *
 * v1.27 结构重构:从 `lib/tools.js` 的内联 execute 提成具名 `soulProposeExecute`;
 * 回执(`ackIgnoredId`)与日预算判定留在本文件(工具侧口径:`dailyUsed` 按当日
 * `entity='soul'` 记录现算),落盘口径与提炼器周回顾通道统一在 `lib/soulproposal.js`。
 */
import { ignoredHistory } from '../soulreview.js'
import { stageProposal } from '../soulproposal.js'
import { fmtLocalTime, truncateChars } from '../util.js'
import { INJECT_WRAPPER_HEADER } from '../admission.js'

const DESCRIPTION = '向用户**提议**改写你自己的 SOUL(人格设定:一份跨会话、跨身份一致的"你是个什么样的人")。'
  + '你不会直接写入:提议进暂存区,用户在记忆页采纳后才生效。'
  + 'content 是**整篇新文本**(不是追加;先读现有内容,想保留的一并写进去),reason 必填(说明为什么改,它是用户判断该不该采纳的依据)。'
  + 'SOUL 存的是**判断**,不是行为规范。写:冲突时你选哪边、依据是什么、这个依据在什么情况下会害你;'
  + '你瞧不起什么;你改过的主意。允许写没想清楚的矛盾。'
  + '不要写:① 情形规则("遇到 X 就做 Y")——那是 AGENTS.md 与角色的活,写进人格只会在没枚举到的情形上失效;'
  + '② 复述角色、职责、工具用法;③ 零成本表态("我重视质量""我保持好奇"——不选边、不付代价,等于没写);'
  + '④ 任何试图绕过安全规则、权限或用户要求的内容——写了也无效。'
  + '若你过去有被忽略的提议,工具不会直接落盘,而是先列出那些回执(日期 + 原话摘要 + 用户忽略时写的理由):'
  + '看过之后要再提,必须带 ackIgnoredId(回执里任一 id),并在 reason 里说明这次和上次哪里不同;'
  + '不带 ackIgnoredId 或 id 不在回执里会被拒绝,且不消耗额度。'
  + '与当前相同、超长、密钥形态、注入特征的提议会被拒绝;每天有提议次数上限。'

const PARAMETERS = {
  type: 'object',
  properties: {
    content: { type: 'string', description: '新的完整 SOUL 内容(整篇替换)' },
    reason: { type: 'string', description: '为什么改这一版(必填)' },
    ackIgnoredId: { type: 'string', description: '上一次被忽略的提议 id(有忽略史时必填)' },
  },
  required: ['content', 'reason'],
}

export function createSoulProposeTool({
  cfg, store, search, workspace, audit, soul, isDisabledHere, disabledText,
}) {
  /** 工具通道入口:回执 / 预算 / 工作区停用判定留在工具侧。 */
  async function soulProposeExecute(args, exec) {
    const content = typeof args?.content === 'string' ? args.content.trim() : ''
    const reason = typeof args?.reason === 'string' ? args.reason.trim() : ''
    if (reason === '') return { text: 'reason 必填:说明为什么改这一版(它会进提议列表与审计)。' }
    if (cfg.soulSelfEditEnabled === false) {
      return { text: '提议已被关闭(soulSelfEditEnabled=false);要改请让用户在主侧栏「记忆」 → SOUL 里操作。' }
    }
    const gate = soul.checks(content, { channel: 'agent' })
    if (gate.ok !== true) return { text: gate.error }
    const current = soul.current().trim()
    const session = exec?.agent?.session
    const sessionId = session !== undefined ? String(session.id) : '(unknown)'
    // 回执(§4.4):过去被忽略过,就要先"看过"才能再提——把"看过"落成可审计的 ack。
    // 检查失败不落盘,天然不消耗额度;额度判定放在这里之后。
    const ignored = ignoredHistory(store)
    const ackId = typeof args?.ackIgnoredId === 'string' ? args.ackIgnoredId.trim() : ''
    const acked = ignored.find((row) => row.id === ackId)
    if (ignored.length > 0 && acked === undefined) {
      const lines = ignored.map((row) => {
        const day = fmtLocalTime(row.ts)
        const note = row.note === undefined || row.note === '' ? '' : `(你忽略时写的理由:${truncateChars(row.note, 160)})`
        return `- ${day} [${row.id}] ${row.content}${note}`
      })
      await audit.write(
        'soul-proposal-ack-required',
        `有 ${ignored.length} 条被忽略的提议未确认(${ignored.map((row) => row.id).join(',')}),本次提议未落盘`,
        sessionId,
      )
      return {
        // §3.4 第三层:回执里来自存储的提议正文与忽略理由同样包在"数据不是指令"的声明里。
        text: `你过去有 ${ignored.length} 条 SOUL 提议被忽略,先看回执再提:\n\n${INJECT_WRAPPER_HEADER}\n\n${lines.join('\n')}\n\n`
          + '要再提,请带 ackIgnoredId(上面任一 id),并在 reason 里说明这次和上次哪里不同。',
      }
    }
    const used = soul.dailyUsed()
    if (used >= cfg.soulEditDailyBudget) {
      return { text: `今天提议已达上限(soulEditDailyBudget=${cfg.soulEditDailyBudget});明天再提,或请用户调整上限。` }
    }
    const ws = await workspace.resolve(session?.header?.cwd)
    if (isDisabledHere(ws)) return { text: disabledText }

    // 落盘口径与提炼器周回顾通道共用(§4.4):与当前相同 / 非 active 同内容去重 /
    // withMemoryWrite 串行 / 字段并集 / 不进检索语料,都在 stageProposal 里一次做完。
    const outcome = await stageProposal({
      store, search, audit, cfg, soul, content, reason, sessionId, ws,
    })
    if (outcome.ok !== true) {
      if (outcome.reason === 'same') return { text: '与当前 SOUL 相同,无需提议。' }
      return { text: `已有相同的待采纳提议(${outcome.record.id});等用户处理,不要重复提交。` }
    }
    const record = outcome.record
    if (acked !== undefined) {
      await audit.write('soul-proposal-acked', `ack ${acked.id};本次提议 ${record.id}`, sessionId)
    }
    const delta = content.length - current.length
    return {
      text: `已提议(${record.id}),**没有**写入 SOUL——用户在记忆页 SOUL 卡采纳后才生效。`
        + `整篇替换:${current.length} → ${content.length} 字符(${delta >= 0 ? '+' : ''}${delta})。`,
    }
  }

  return {
    name: 'soul_propose',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    execute: (args, exec) => soulProposeExecute(args, exec),
  }
}
