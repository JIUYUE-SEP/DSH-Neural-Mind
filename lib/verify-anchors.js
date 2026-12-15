/**
 * 注入前核验(§4.2):锚路径解析、锚根策略与两级核验(存在性 / 内容级)。
 *
 * 纪律:
 *  - 只依赖调用方显式传入的 cfg / store / search / logger,不读 ctx;
 *  - `missingStreak` 与原先的闭包同生命周期(每次 registerInjection 一份),不跨注册累积;
 *  - §16(B4/B5)起不再写 `lastVerifiedAt`(字段随 `temporal` 删除),也不再写 challenge
 *    (关系机制退役,事件没有"错"的概念):核验只剩**渲染标记**,证据账由写路径负责;
 *  - 核验周期基线改用 `eventTime/createdAt`(§16.15),并用进程内节流避免"满 14 天每轮都触发"。
 */
import { readFile, stat } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve as resolvePath, sep } from 'node:path'
import { bestEffort, DAY_MS } from './util.js'
import { normalizeWorkspacePath } from './workspace.js'

/**
 * 锚路径解析:resolve 后必须仍在锚根内——绝对路径与 `..` 逃逸一律拒绝
 * (防借注入文本里的锚去探测/读取任意路径,§9-5 红队加固 R5)。
 *
 * 判据必须走 `relative()`,**不能写成 `startsWith(root + '/')`**:Windows 上 `resolve()` 产出反斜杠,
 * `root + '/'` 永远匹配不到任何合法子路径,于是**连锚内的文件也被判成逃逸**——注入前核验整条
 * 静默不跑,外在表现只是"这条记忆没标记待核实",毫无告警(实测:本机 3 项核验测试长期红两轮,
 * 都被归因成"mtime 平台差异";改成本判定后转绿)。
 *
 * 逃逸判定认 **`..` 单独或后跟分隔符**(`..` / `..\x` / `../x`),不能裸用 `startsWith('..')`——
 * 那是锚根内 `.cache`、`..data` 这类合法文件名的前缀,会被误杀。跨盘符时 `relative()` 返回绝对路径,
 * 由 `isAbsolute` 兜住。**提为模块级并导出**:这条是安全边界,原先长在闭包里、零直接覆盖,
 * 才能在整个平台上静默失效而无人报警(判定表现由 `test/pipeline.test.mjs` 的判定表锁住)。
 */
export function resolveAnchor(root, fp) {
  const abs = resolvePath(root, fp)
  const rel = relative(resolvePath(root), abs)
  if (rel === '') return abs
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return null
  return abs
}

/**
 * R29(§4.2):一条带文件锚的记忆该用哪个物理根核验、算不算跨副本。
 *
 * 锚根语义:
 *  - **新记录**:`anchorRoot` = 提炼时所在 **worktree 顶层**(实际文件副本)。当前会话的
 *    `ws.worktreeRoot` 与它不同 = 跨 worktree(或跨仓库)→ 另一个副本,只提示不记 challenge。
 *  - **旧记录(legacy)**:只有 `anchorRoot` **缺失**的记录才走 legacy——相对锚回退到
 *    `workspaceId`(R29 之前就是这个口径),不判跨副本。
 *  - **旧记录但 `anchorRoot` 存在**(包括 R29 前记的 git 根):照常参与 worktree 判定。
 *    从**别的 worktree** 读时当前 `worktreeRoot` ≠ 锚根 → crossRoot(只提示、不记 challenge)。
 *    这是安全方向:旧口径本来没有"工作树副本"语义,与其对可能是另一个副本的文件记 challenge,
 *    不如只提示、不动证据分;从主仓读(或锚根 = 当前 worktree 顶层)时仍同根、照常核验。
 *
 * 提为模块级纯函数:跨副本判定是证据账的安全边界(误判会写错 challenge),
 * 由单测按 worktreeRoot/gitRoot 组合逐条锁定,而不是藏在闭包里只靠端到端碰运气。
 *
 * @returns {{ root: string, crossRoot: boolean, legacy: boolean }}
 */
export function anchorRootPolicy(record, ws) {
  const anchorRoot = typeof record?.anchorRoot === 'string' && record.anchorRoot.trim() !== ''
    ? record.anchorRoot
    : undefined
  /** 相对锚的解析根:锚根优先;没有锚根的旧记录回退籍贯 id(与 R29 之前一致)。 */
  const root = anchorRoot ?? record?.workspaceId
  const gitRoot = typeof ws?.gitRoot === 'string' && ws.gitRoot !== '' ? ws.gitRoot : undefined
  const currentRoot = ws?.worktreeRoot ?? gitRoot ?? ws?.id
  const legacy = anchorRoot === undefined
  // 锚根存在就与当前 worktree 顶层比较:不同即跨副本(旧记录 anchorRoot=git 根也会命中,
  // 见上"安全方向")。worktreeRoot 缺席时用 gitRoot/id 兜底(旧 workspace 形状)。
  const crossRoot = anchorRoot !== undefined
    && typeof currentRoot === 'string'
    && currentRoot !== ''
    && normalizeWorkspacePath(currentRoot) !== normalizeWorkspacePath(anchorRoot)
  return { root, crossRoot, legacy }
}

/**
 * 构造一份"注入前核验"实例(与 registerInjection 同生命周期)。
 *
 * §16 起核验只产**渲染标记**:不写证据(challenge 停写)、不写 `lastVerifiedAt`。
 * `store` / `search` 仍保留在签名里(接线不变),但本模块不再对它们写任何东西。
 */
export function createAnchorVerifier({
  cfg, store, search, logger,
  // 文件系统依赖可注入:默认就是 fs.stat / fs.readFile;测试用它复现「stat 成功但读失败」
  // (ACL 拒绝、占用、竞态删除),不必依赖平台权限语义。
  stat: statFile = stat,
  readFile: readText = readFile,
}) {
  // ── 注入前核验(§4.2,两级:存在性每轮亚毫秒 / 内容级双条件)────────────────────
  /** 锚文件连续缺失计数(进程级;重启重新计——瞬态误伤的代价可接受)。 */
  const missingStreak = new Map()
  /**
   * 内容级核验的进程内节流(§16.15):没有 `lastVerifiedAt` 持久基线之后,基线只能是
   * `eventTime/createdAt`——超过 `verifyIntervalDays` 的记录会**恒**满足"到期",
   * 不节流就变成每轮都读文件。这里按记录记"上次真正比对"的时刻,同一个周期内不再重复读。
   * 重启后每条第(再)验一次,代价可接受。
   */
  const contentCheckedAt = new Map()

  /** 内容级触发(双条件,§4.2):基线 = eventTime/createdAt,且本进程一个周期内没验过。 */
  function contentVerifyDue(record, nowMs) {
    const base = Date.parse(record.eventTime ?? record.createdAt)
    if (Number.isNaN(base) || nowMs - base <= cfg.verifyIntervalDays * DAY_MS) return false
    const last = contentCheckedAt.get(record.id) ?? 0
    return nowMs - last > cfg.verifyIntervalDays * DAY_MS
  }

  /** 记一次内容级核验尝试(节流账;只写内存,不落盘)。 */
  function markContentChecked(id, nowMs) {
    if (contentCheckedAt.size > 1000) contentCheckedAt.delete(contentCheckedAt.keys().next().value)
    contentCheckedAt.set(id, nowMs)
  }

  /**
   * 内容级比对(§4.2):拉丁/数字"值 token"全部缺席才算"明确对不上"(保守,防格式化/改名误杀)。
   * 读文件约束:普通文件且 ≤1MB——防巨型日志整读撑爆内存、防 /dev/zero 这类永不 EOF 的设备文件挂死 pre-step。
   * 多锚口径:任一可读文件命中值 token 即 pass;全可读且全缺席才 mismatch;全不可读才 unreadable。
   */
  async function contentVerify(record, root) {
    const sig = [...new Set((record.content.match(/[A-Za-z_][A-Za-z0-9_.-]*|\d+(?:\.\d+)?/g) ?? []).filter((t) => t.length >= 2))]
    if (sig.length === 0) return 'pass' // 纯中文表述没有可核对的值:不按"对不上"处理
    let sawFile = false
    let sawMismatch = false
    for (const fp of record.filePaths) {
      const abs = resolveAnchor(root, fp)
      if (abs === null) { sawMismatch = true; continue } // 逃逸锚:不算"通过",但也不当"文件没了"
      const st = await bestEffort(statFile(abs))
      if (st === undefined || !st.isFile() || st.size > 1024 * 1024) continue
      const text = await bestEffort(readText(abs, 'utf8'))
      if (text === undefined) continue
      // 只有**真的读到**文件才算看过内容;stat 成功而 read 失败(权限/占用/竞态删除)
      // 不能算「内容核验通过」——否则会把没能核验的旧记忆错摘掉"待核实"标记。
      sawFile = true
      if (sig.some((t) => text.toLowerCase().includes(t.toLowerCase()))) return 'pass'
      sawMismatch = true
    }
    if (!sawFile) return 'unreadable'
    return sawMismatch ? 'mismatch' : 'pass'
  }

  /**
   * 核验一个带锚命中:返回 `{ flag, applicable }`。
   * `applicable=false` 表示**没有可核验的普通文件**(目录/设备等非文件锚),
   * 调用方不得把"不适用"写成 `v:false`(那是核验失败,会误伤 R32 准入)。
   */
  async function verifyAnchors(hit, { ws, nowMs, sessionId, startedAt }) {
    const record = hit.record
    if (cfg.verifyBeforeInject !== true || hit.ref !== 'mem' || !Array.isArray(record.filePaths) || record.filePaths.length === 0) {
      return { flag: null, applicable: false }
    }
    // R29:锚根 = 写入时所在 worktree 顶层;相对锚解析到**那个副本**(不是"现在这个")。
    // 跨 worktree/跨仓库照常做存在性与内容级检查,只提示、不写任何证据。
    // 旧记录只有 anchorRoot 缺失时才走 legacy;旧记录 anchorRoot=git 根从别的 worktree
    // 读也会判跨副本(安全方向),口径见 anchorRootPolicy。
    const { root } = anchorRootPolicy(record, ws)
    // §16.15:没有 lastVerifiedAt 之后,比对基线只能是记录自身的 eventTime/createdAt。
    const base = Date.parse(record.eventTime ?? record.createdAt)
    let missing = false
    let stale = false
    let binaryStale = false
    let hasFileAnchor = false
    let hasNonFileAnchor = false
    let escaped = false
    for (const fp of record.filePaths) {
      const abs = resolveAnchor(root, fp)
      if (abs === null) { escaped = true; continue } // 逃逸锚:连存在性也不探测
      const st = await bestEffort(statFile(abs))
      if (st === undefined) { missing = true; continue }
      // 锚只认真实文件:目录 mtime 是"目录项变了"(增删/改名),不是文件内容变化;
      // 拿它跟 eventTime 比会永久误标"待核实",且内容级核验又跳过非文件,永远摘不掉。
      if (!st.isFile()) { hasNonFileAnchor = true; continue }
      hasFileAnchor = true
      if (Number.isNaN(base) || st.mtimeMs <= base) continue
      if (cfg.nonTextExts.includes(extname(fp).toLowerCase())) binaryStale = true
      else stale = true
    }
    if (missing) {
      // 缺失只提示、不写证据(§16.15:challenge 停写;事件没有"错"的概念,只有"旧")。
      // 连续计数仍保留:它是诊断用的连续观察(不是证据账),不影响渲染。
      if (missingStreak.size > 1000) missingStreak.delete(missingStreak.keys().next().value)
      missingStreak.set(record.id, (missingStreak.get(record.id) ?? 0) + 1)
      return { flag: '(锚文件已不存在)', applicable: true }
    }
    missingStreak.delete(record.id)
    // 目录/设备等非文件锚:没有可核验对象,不标 stale、不写 v;
    // 逃逸锚另有内容级核验兜底,不能因为"没有文件"被误判成"核验通过"。
    if (!hasFileAnchor && hasNonFileAnchor && !escaped) return { flag: null, applicable: false }
    let flag = null
    if (binaryStale) flag = '(该文件此后有更新,建议以文件为准)' // 二进制锚只做 mtime 对比,不读内容(§4.2)
    else if (stale) flag = '(待核实)' // mtime 晚于记录时间:当轮标"待核实",不动证据分
    // 内容级(300ms 预算里最先被砍的档;周期触发;二进制锚不做)
    if (flag !== '(该文件此后有更新,建议以文件为准)' && Date.now() - startedAt <= Math.max(0, cfg.inlineBudgetMs - cfg.verifyContentReserveMs) && contentVerifyDue(record, nowMs)) {
      markContentChecked(record.id, nowMs) // 先记账:即便比对本身失败,也不在同一周期里重读
      const outcome = await contentVerify(record, root)
      if (outcome === 'pass') flag = null // 通过摘帽
      else flag = '(待核实)' // 对不上/找不到/格式不符:只标,不写证据(§4.2)
    }
    return { flag, applicable: true }
  }

  // 结算侧函数一并交出:probe/settle 的接入点(sessionId 保留给"按会话诊断"的后续用法)。
  return { missingStreak, contentVerifyDue, contentVerify, verifyAnchors }
}
