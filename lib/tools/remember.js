/**
 * `memory_remember`:当前唯一实现是把模型请求的记住写入“手动明确记住”的待整理纪要,
 * 由整理层并入相关主题笔记,整理失败/不可用时兜底成独立主题笔记。
 *
 * 旧式事件/未决、暂存确认转正、`confirm`/`kind`/`entity` 等参数与分支已整条退役;
 * 模型请求不能直接造一条生效的旧事件记录。安全检查(密钥/注入特征)仍在落盘前执行。
 */
import { withMemoryWrite } from '../dedupe.js'
import { detectInjection, detectSecret, looksImperative } from '../text.js'
import { nowIso, sha1, truncateChars } from '../util.js'
import { mergeBranchNames, normalizeBranchName, normalizeBranchNames } from '../workspace.js'

const DESCRIPTION = '把用户明确要求记住的内容交给长期记忆整理:正式写入一条“待整理纪要”,由笔记整理模型并入相关主题笔记,不会直接写成生效记忆。'
  + '内容要自足、尽量保持用户原意;不要包含密钥、令牌或整段日志。'
  + '整理模型暂时不可用、或模型结果漏掉/改写了原句时,系统会落成一篇独立主题笔记兜底,不会丢。'
  + 'topic 可选:作为主题标题/归类提示(例如“发布流程”)。'

const PARAMETERS = {
  type: 'object',
  properties: {
    content: { type: 'string', description: '用户明确要求记住的完整事实/决定/偏好,尽量保留原句与关键原词' },
    topic: { type: 'string', description: '可选的主题提示(短标题/归类方向);不给时由整理模型根据内容判断' },
  },
  required: ['content'],
}

export function createRememberTool({ cfg, store, workspace, audit, logger, curator, isDisabledHere, disabledText }) {
  /** 手动记住写入带标记的待整理纪要,交给笔记整理器并入主题或兜底独立成篇。 */
  async function rememberManual({ content, sessionId, ws, rawTopic }) {
    if (store.notesPersisted === false) {
      return { text: '主题笔记存储不可用,本条未写入;请稍后重试或检查存储连接。' }
    }
    const branchNames = mergeBranchNames(ws.branchName)
    const now = nowIso()
    const captureId = `c_${sha1(`manual:${ws.id}:${sessionId}:${now}:${content}`).slice(0, 20)}`
    const capture = {
      id: captureId,
      workspaceId: ws.id,
      ...(ws.label !== undefined ? { workspaceLabel: ws.label } : {}),
      sessionId,
      partIndex: 0,
      turnStart: 0,
      turnEnd: 0,
      // 合成纪要不对应真实回合号:用负序号避免被历史禁止区间误伤;硬遗忘仍按来源纪要 id 级联。
      startSeq: -1,
      endSeq: -1,
      content,
      status: 'pending',
      attempts: 0,
      manual: true,
      ...(branchNames.length > 0 ? { branchNames } : {}),
      ...(rawTopic !== '' ? { manualTopic: truncateChars(rawTopic, 120) } : {}),
      createdAt: now,
      updatedAt: now,
    }
    let existingDuplicate = false
    await withMemoryWrite(async () => {
      // 查重、并入新分支、首次写入必须在同一把写锁内原子完成：两个会话并发记住相同内容时只能建一条纪要。
      const duplicate = [...(store.captures?.entries?.() ?? [])]
        .map(([, cap]) => cap)
        .find((cap) => cap?.manual === true && cap.status === 'pending' && cap.workspaceId === ws.id && cap.content === content)
      if (duplicate !== undefined) {
        existingDuplicate = true
        // 相同内容又在另一个分支上被明确记住：把这次真实来源并入仍在等待整理的纪要。
        const already = normalizeBranchNames(duplicate.branchNames)
        if (branchNames.some((name) => !already.includes(name))) {
          await store.captures.update(duplicate.id, (cur) => {
            if (cur?.manual !== true || cur.status !== 'pending' || cur.workspaceId !== ws.id || cur.content !== content) return cur
            const merged = mergeBranchNames(cur.branchNames, branchNames)
            if (merged.length === normalizeBranchNames(cur.branchNames).length) return cur
            return { ...cur, branchNames: merged, updatedAt: nowIso() }
          })
        }
        return
      }
      await store.captures.put(capture.id, capture)
    })
    if (existingDuplicate) return { text: '已有一条相同内容在等待并入主题笔记,未重复写入。' }
    await audit.write('manual-remember-queued', `手动记住已写入待整理纪要 ${captureId},等待并入主题笔记`, sessionId)
    let accepted = null
    try {
      if (typeof curator?.acceptManual === 'function') accepted = await curator.acceptManual(capture.id)
      else curator?.request?.(0)
    } catch (error) {
      // 整理器缺席/已停用不阻挡纪要落盘,周期整理或下次启动会接着处理。
      logger?.info?.(`memory: 手动记住立即整理失败(纪要已保留): ${error?.message ?? error}`)
    }
    if (accepted === 'fallback') {
      return { text: '已记下,并存成一篇独立主题笔记(自动整理已关闭,原句逐字保留)。' }
    }
    return { text: '已记下,正在并入主题笔记(整理完成后可从主题笔记里查到);整理模型暂时不可用时会自动落成独立主题笔记。' }
  }

  async function rememberExecute(args, exec) {
    const content = typeof args?.content === 'string' ? args.content.trim() : ''
    if (content === '') return { text: 'content 不能为空。' }
    const session = exec.agent?.session
    const sessionId = session !== undefined ? String(session.id) : '(unknown)'
    const sessionWs = await workspace.resolve(session?.header?.cwd)
    if (isDisabledHere(sessionWs)) return { text: disabledText }

    const secretHit = detectSecret(content)
    if (secretHit !== null) {
      await audit.write('secret-refused', `remember 密钥形态(${secretHit})拒绝落盘`, sessionId)
      return { text: '这段内容像密钥/令牌,按隐私纪律不落盘。如需记录,请改写为不含秘密值的描述。' }
    }
    if (cfg.injectionGuard?.enabled !== false) {
      const hit = detectInjection(content, cfg.injectionGuard?.extraPatterns)
      if (hit !== null || looksImperative(content)) {
        await audit.write('injection-rejected', `remember 命中 ${hit ?? 'imperative'}: ${truncateChars(content, 120)}`, sessionId)
        return { text: '该内容命中注入防御特征,未写入待整理纪要;请改写成客观的事实/偏好描述再试。' }
      }
    }

    const resolvedWs = await workspace.resolve(session?.header?.cwd)
    // 手动记住同样来自“现在这个回合所在的目录”：实时读一次分支，只存进新纪要，不新增工具参数。
    let branchName
    try {
      branchName = typeof workspace.branchOf === 'function' ? normalizeBranchName(await workspace.branchOf(session?.header?.cwd)) : undefined
    } catch {
      // 可选当前分支元数据：读取失败不阻断手动记住，照常写纪要但不伪造分支。
      branchName = undefined
    }
    const ws = { ...resolvedWs, ...(branchName !== undefined ? { branchName } : {}) }
    const rawTopic = typeof args?.topic === 'string' ? args.topic.trim() : ''
    return rememberManual({ content, sessionId, ws, rawTopic })
  }

  return {
    name: 'memory_remember',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    execute: (args, exec) => rememberExecute(args, exec),
  }
}
