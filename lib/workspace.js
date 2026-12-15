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

const execFileP = promisify(execFile)

async function git(args, cwd) {
  const { stdout } = await execFileP('git', ['-C', cwd, ...args], { timeout: 3000 })
  return stdout.trim()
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
 * @param options { privateWorkspaces: string[], git?: (args: string[], cwd: string) => Promise<string> }
 *   `git` 可注入(测试用):契约与下面的 git() 相同——收 argv,返回已 trim 的 stdout。
 * resolve(cwd) → { id, label, gitRoot, worktreeRoot, subPath, isPrivate }
 *   id          籍贯字面值(唯一键;worktree 归并到主仓根)
 *   label       渲染用短名(仓库名/子路径)
 *   gitRoot     主仓根(worktree 经 common-dir 归并;非 git 目录为 undefined)
 *   worktreeRoot 实际文件所在副本的顶层(真实路径;非 git 目录为 undefined)。
 *               R29:写 anchorRoot / 核验相对锚都以它为准,不参与 id/label 归并。
 */
export function createWorkspaceResolver({ privateWorkspaces = [], git: gitRunner = git } = {}) {
  const cache = new Map()

  async function resolveWorkspace(cwd) {
    if (typeof cwd !== 'string' || cwd === '') {
      return {
        id: '(unknown)', label: '未知位置', gitRoot: undefined, worktreeRoot: undefined, subPath: '', isPrivate: false,
      }
    }
    if (cache.has(cwd)) return cache.get(cwd)
    const pending = compute(cwd)
    cache.set(cwd, pending)
    return pending
  }

  async function compute(cwd) {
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
    // 隐私例外(§5.12 双后端):worktree 的顶层被显式列进 privateWorkspaces 时,籍贯 id
    // 改用它自己的顶层,而不是归并后的主仓根。否则 worktree 里产生的记录会落成公共的主仓 id,
    // 写入/重嵌入会按"公开工作区"把正文发往外部 embedding——隐私承诺静默失效。
    // 只对这个 worktree 生效:主仓与其他 worktree 仍归并主仓根,不会被误伤;schema 不变。
    const worktreePrivate = worktreeRoot !== undefined && gitRoot !== undefined
      && worktreeRoot !== gitRoot && isPrivateWorkspace(worktreeRoot, privateWorkspaces)
    const base = worktreePrivate ? worktreeRoot : (gitRoot ?? canonical)
    let subPath = (gitRoot !== undefined || worktreePrivate) && base !== canonical
      ? relative(base, canonical)
      : ''
    if (subPath.startsWith('..')) subPath = '' // worktree  cwd 不在主仓根下:按仓根算
    const id = subPath === '' ? base : `${base}/${subPath}`
    const label = subPath === '' ? basename(base) || base : `${basename(base)}/${subPath}`
    const isPrivate = worktreePrivate
      || isPrivateWorkspace(id, privateWorkspaces)
      || isPrivateWorkspace(base, privateWorkspaces)
    return { id, label, gitRoot, worktreeRoot, subPath, isPrivate }
  }

  return { resolve: resolveWorkspace }
}
