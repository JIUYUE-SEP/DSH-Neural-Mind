/**
 * 籍贯解析(§2):workspaceId = git 仓库根 canonical 路径 + 相对子路径(monorepo 二级籍贯);
 * worktree 经 git-common-dir 归并同仓;非 git 目录回退 canonical cwd。
 * R29(§2/§4.2):同一份解析另返回 `worktreeRoot` = 实际文件所在副本的顶层
 * (git 的 toplevel),供写记忆时记 anchorRoot、注入核验时解析相对锚——
 * 籍贯 id 仍归并到主仓根(同仓归并语义不变),两者是不同用途的两个字段。
 * 不依赖 workspaceRegistry(§7);git 缺席/超时一律回退。
 */
import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { basename, dirname, resolve as resolvePath, relative } from 'node:path'
import { promisify } from 'node:util'
import { createGlobalWriter } from './globalstate.js'
import { BRANCH_NAME_MAX_CHARS, NOTE_BRANCH_NAMES_MAX } from './schema.js'

const execFileP = promisify(execFile)

async function git(args, cwd) {
  const { stdout } = await execFileP('git', ['-C', cwd, ...args], { timeout: 3000 })
  return stdout.trim()
}

/**
 * 归一/校验可保存的 git 分支名。只接受非空、有限长度、无控制字符的字符串（trim 首尾空白）；
 * 不做别名映射或大小写改写：git 引用名本身区分大小写，保留原样才能准确展示来源。
 */
export function normalizeBranchName(value) {
  if (typeof value !== 'string') return undefined
  const name = value.trim()
  if (name === '' || name === 'HEAD' || name.length > BRANCH_NAME_MAX_CHARS) return undefined
  // 拒绝 ASCII 控制字符、Unicode 行/段分隔符与双向文本控制符：避免把单行元数据变成多行或伪装成别的文字。
  if (/[\u0000-\u001f\u007f\u0085\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/.test(name)) return undefined
  return name
}

/** 归一一个来源分支数组：去空/去重/稳定排序并封顶；畸形或非数组输入返回 []。 */
export function normalizeBranchNames(value) {
  if (!Array.isArray(value)) return []
  const names = [...new Set(value.map(normalizeBranchName).filter((name) => name !== undefined))]
  names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return names.slice(0, NOTE_BRANCH_NAMES_MAX)
}

/** 合并多组来源分支（旧笔记旧值、新引用纪要、兜底纪要等），返回有界并集。 */
export function mergeBranchNames(...lists) {
  return normalizeBranchNames(lists.flatMap((list) => (Array.isArray(list) ? list : [list])))
}

/**
 * 路径比较口径(与 search 共用):统一分隔符、去尾斜杠;Windows 大小写不敏感。
 * workspaceId 由 realpath 产生(Windows 上是反斜杠),配置里用户常写正斜杠或尾斜杠。
 */
export function normalizeWorkspacePath(value) {
  let s = String(value ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
  if (process.platform === 'win32') s = s.toLowerCase()
  return s
}

/** privateWorkspaces 的唯一定义点:workspace.js 与 search.js 不得各写一套。 */
export function isPrivateWorkspace(workspaceId, privateWorkspaces = []) {
  const id = normalizeWorkspacePath(workspaceId)
  if (id === '') return false
  return privateWorkspaces.some((entry) => {
    const root = normalizeWorkspacePath(entry)
    return root !== '' && (id === root || id.startsWith(`${root}/`))
  })
}

/**
 * 工作区启用范围(v1.14):`disabledWorkspaces` 的唯一定义点。匹配口径与 privateWorkspaces 一致
 * (workspaceId 或其前缀,分隔符/大小写归一)。
 * 命中 = 记忆插件在该工作区**完全不介入**:不写 L0/outbox(也就不会提炼)、不召回、不注入。
 * 与 privateWorkspaces 的区别:**private 是"能记但不外流",disabled 是"根本不记"**。
 */
export function isWorkspaceDisabled(workspaceId, disabledWorkspaces = []) {
  const id = normalizeWorkspacePath(workspaceId)
  if (id === '') return false
  return disabledWorkspaces.some((entry) => {
    const root = normalizeWorkspacePath(entry)
    return root !== '' && (id === root || id.startsWith(`${root}/`))
  })
}

/**
 * 重复投递补登记 outbox 时，合并本轮新解析的 ws 与既有未消化 L0 的原始证据。
 *
 * L0 先落盘、outbox 失败/崩溃后重投的包可能缺少 cwd 或来自别处；补登记必须沿用 L0 上已经
 * 保存的 workspaceId/worktreeRoot/workspacePath/branchName，否则之后停用该子目录时 outbox 行会失去
 * 证据。新解析的 ws 只在 L0 缺少对应字段时兜底（兼容旧 L0）；主仓 id 不同则也不借用
 * 新 ws 的 gitRoot，避免把别处仓库的根混进来。分支不拿当前检出给旧 L0 补猜，只沿用原始值。
 */
export function workspaceFromStoredL0(ws, stored) {
  const pick = (value) => (typeof value === 'string' && value !== '' ? value : undefined)
  const base = ws !== null && typeof ws === 'object' ? ws : {}
  const storedObj = stored !== null && typeof stored === 'object' ? stored : {}
  const id = pick(storedObj.workspaceId) ?? pick(base.id)
  const sameBase = id !== undefined && pick(base.id) !== undefined
    && normalizeWorkspacePath(id) === normalizeWorkspacePath(base.id)
  const label = pick(storedObj.workspaceLabel) ?? pick(base.label)
  const worktreeRoot = pick(storedObj.worktreeRoot) ?? pick(base.worktreeRoot)
  const workspacePath = pick(storedObj.workspacePath) ?? pick(base.workspacePath)
  const branchName = normalizeBranchName(storedObj.branchName)
  // 当前解析对象的 branchName 绝不能经 spread 混入旧 L0 证据；只保留 stored 原始值。
  const { branchName: _currentBranchIgnored, ...baseWithoutBranch } = base
  return {
    ...(sameBase ? baseWithoutBranch : {}),
    ...(id !== undefined ? { id } : {}),
    ...(label !== undefined ? { label } : {}),
    ...(worktreeRoot !== undefined ? { worktreeRoot } : {}),
    ...(workspacePath !== undefined ? { workspacePath } : {}),
    ...(branchName !== undefined ? { branchName } : {}),
  }
}

const SEEN_WORKSPACE_LIMIT = 30
const SEEN_WORKSPACE_REFRESH_MS = 300_000

/**
 * 记录"见过的工作区"(给配置页的工作区选择器用)。
 * **停用列表里的工作区同样要记录**——否则用户停用后它在 UI 里消失,就再也没法启用回来。
 * 存 `store.global.seenWorkspaces`(限长 30);同一工作区 5 分钟内不重复写,避免每轮写盘。
 *
 * 读改写走 `createGlobalWriter`:每回合都可能与注入标注落盘同时发生,直接 `get → {...} → set`
 * 会整份覆盖掉在途那一笔写的字段(0.7.0 复审)。基值改在轮到自己提交时才读。
 */
export function createSeenWorkspaceRegistry({ store, logger } = {}) {
  const lastWrite = new Map()
  const { updateGlobal } = createGlobalWriter(store)
  return async function noteWorkspace(ws) {
    if (ws === undefined || typeof ws.id !== 'string' || ws.id === '' || ws.id === '(unknown)') return
    const now = Date.now()
    if (now - (lastWrite.get(ws.id) ?? 0) < SEEN_WORKSPACE_REFRESH_MS) return
    lastWrite.set(ws.id, now)
    try {
      await updateGlobal((base) => {
        const list = Array.isArray(base.seenWorkspaces) ? base.seenWorkspaces : []
        const next = [{ id: ws.id, label: ws.label ?? ws.id, lastSeenMs: now }, ...list.filter((item) => item?.id !== ws.id)]
          .slice(0, SEEN_WORKSPACE_LIMIT)
        return { ...base, seenWorkspaces: next }
      })
    } catch (error) {
      // 记录失败不影响主流程(纯 UI 辅助数据),但要留一行可诊断日志
      logger?.info?.(`memory: 记录见过的工作区失败(不影响主流程): ${error?.message ?? error}`)
    }
  }
}

/**
 * @param options { privateWorkspaces: string[], disabledWorkspaces: string[], git?: (args: string[], cwd: string) => Promise<string> }
 *   `git` 可注入(测试用):契约与下面的 git() 相同——收 argv,返回已 trim 的 stdout。
 *   `privateWorkspaces` / `disabledWorkspaces` 在每次 resolve 时按当前数组内容参与缓存签名:
 *   配置原地变更(volatile 引用更新)后同一 cwd 会重新解析,不会沿用旧规则下的结果。
 * resolve(cwd) → { id, label, gitRoot, worktreeRoot, workspacePath, subPath, isPrivate }
 *   id          籍贯字面值(唯一键;worktree 归并到主仓根)
 *   label       渲染用短名(仓库名/子路径)
 *   gitRoot     主仓根(worktree 经 common-dir 归并;非 git 目录为 undefined)
 *   worktreeRoot 实际文件所在副本的顶层(真实路径;非 git 目录为 undefined)。
 *               R29:写 anchorRoot / 核验相对锚都以它为准,不参与 id/label 归并。
 *   workspacePath 实际解析出的规范化目录(真实路径;能区分 worktree 内部子目录,随 L0/outbox 落盘)。
 * branchOf(cwd) → 当前 git 分支短名或 undefined（非 git/detached/失败/异常名）。
 *   分支随用户/工具切换而变化，**故意不放进上面的配置缓存身份对象**，每次调用都实时只读 git。
 */
export function createWorkspaceResolver({ privateWorkspaces = [], disabledWorkspaces = [], git: gitRunner = git } = {}) {
  const cache = new Map()
  const listOf = (value) => (Array.isArray(value) ? value : [])
  const signatureOf = (list) => JSON.stringify(list.map((entry) => normalizeWorkspacePath(entry)))
  const configSnapshot = () => {
    const privateRules = [...listOf(privateWorkspaces)]
    const disabledRules = [...listOf(disabledWorkspaces)]
    return {
      privateRules,
      disabledRules,
      signature: `${signatureOf(privateRules)}\u0000${signatureOf(disabledRules)}`,
    }
  }

  async function resolveWorkspace(cwd) {
    if (typeof cwd !== 'string' || cwd === '') {
      return {
        id: '(unknown)', label: '未知位置', gitRoot: undefined, worktreeRoot: undefined, workspacePath: undefined, subPath: '', isPrivate: false,
      }
    }
    const snapshot = configSnapshot()
    const cached = cache.get(cwd)
    if (cached !== undefined && cached.signature === snapshot.signature) return cached.pending
    const pending = compute(cwd, snapshot)
    cache.set(cwd, { signature: snapshot.signature, pending })
    return pending
  }

  /**
   * 当前目录的 git 分支名。只读 `symbolic-ref --short HEAD`：detached 时命令失败→undefined，
   * 不退回提交 SHA；非 git/命令异常/超时同样静默 undefined（分支只是可选元数据，不阻断写入/召回）。
   */
  async function branchOf(cwd) {
    if (typeof cwd !== 'string' || cwd === '') return undefined
    try {
      const out = await gitRunner(['symbolic-ref', '--quiet', '--short', 'HEAD'], cwd)
      return normalizeBranchName(out)
    } catch {
      return undefined // detached/非 git/命令失败：无可记录分支，不阻断主流程
    }
  }

  async function compute(cwd, { privateRules, disabledRules }) {
    let canonical = cwd
    try {
      canonical = await realpath(cwd)
    } catch {
      // 目录不存在等:用原路径
    }
    let gitRoot
    let worktreeRoot
    try {
      const top = await gitRunner(['rev-parse', '--show-toplevel'], canonical)
      // R29:worktreeRoot 是**实际文件所在副本**的顶层——worktree 里就是该 worktree 的路径,
      // 主仓里与 gitRoot 相同。落盘写 anchorRoot、核验解析相对锚都靠它(§2/§4.2)。
      worktreeRoot = await realpath(top).catch(() => top)
      let root = top
      try {
        const commonDir = await gitRunner(['rev-parse', '--git-common-dir'], canonical)
        // worktree:common-dir 指向主仓 .git 目录,归并到主仓根(§2)
        const absCommon = resolvePath(canonical, commonDir)
        if (basename(absCommon) === '.git') root = dirname(absCommon)
      } catch {
        // common-dir 查询失败:用 toplevel
      }
      gitRoot = await realpath(root).catch(() => root)
    } catch {
      gitRoot = undefined // 非 git 目录
      worktreeRoot = undefined
    }
    // 隐私/停用例外(§5.12 双后端 / v1.14 停用工作区):配置可能写 linked worktree 的顶层,
    // 也可能写它内部的子目录。对 gitRoot !== worktreeRoot 的实际副本,用真实路径 canonical /
    // worktreeRoot 按与 workspaceId 相同的 safety 前缀口径判定;命中则籍贯改挂 worktree 自身顶层,
    // 保留相对 worktreeRoot 的 subPath(worktreeRoot/subPath),而不是归并到主仓根丢失路径——
    // 否则 worktree 子目录的隐私/停用规则匹配不到主仓 id,隐私正文会被发往外部 embedding、
    // 停用工作区也会照常写入/召回。
    // 只对命中的副本/子目录生效:主仓、兄弟目录与其他 worktree 仍按原有规则归并主仓根。
    // schema 不变。
    const isWorktreeCopy = worktreeRoot !== undefined && gitRoot !== undefined && worktreeRoot !== gitRoot
    const worktreeScopedPrivate = isWorktreeCopy && (
      isPrivateWorkspace(worktreeRoot, privateRules)
      || isPrivateWorkspace(canonical, privateRules)
    )
    const worktreeScopedDisabled = isWorktreeCopy && (
      isWorkspaceDisabled(worktreeRoot, disabledRules)
      || isWorkspaceDisabled(canonical, disabledRules)
    )
    const worktreeScoped = worktreeScopedPrivate || worktreeScopedDisabled
    const base = worktreeScoped ? worktreeRoot : (gitRoot ?? canonical)
    let subPath = (gitRoot !== undefined || worktreeScoped) && base !== canonical
      ? relative(base, canonical)
      : ''
    if (subPath.startsWith('..')) subPath = '' // worktree  cwd 不在主仓根下:按仓根算
    const id = subPath === '' ? base : `${base}/${subPath}`
    const label = subPath === '' ? basename(base) || base : `${basename(base)}/${subPath}`
    const isPrivate = worktreeScopedPrivate
      || isPrivateWorkspace(id, privateRules)
      || isPrivateWorkspace(base, privateRules)
    return { id, label, gitRoot, worktreeRoot, workspacePath: canonical, subPath, isPrivate }
  }

  return { resolve: resolveWorkspace, branchOf }
}
