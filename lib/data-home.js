/**
 * 插件自己的数据主目录（2026-12-17）。
 *
 * 为什么有这一层：模型、运行时、日志、人格文件与记忆都归插件所有，不该长期散落在
 * DSH 的配置目录里；但记忆存储接口只接收域名、位置由宿主固定在 DSH_HOME/storages。
 * 因此新位置由这里统一决定，五个存储域用目录链接把宿主路径接到新位置，数据格式不变。
 *
 * 首次启动只做保守迁移：先复制并校验，再移走原件为备份、最后切换链接；复制或目标校验
 * 不通过就继续用旧位置并返回告警，不覆盖冲突目标。已经指向目标的链接与已在新位置的
 * 文件是幂等的，重复启动不会重复备份。
 */
import {
  constants as fsConstants,
  copyFileSync,
  cpSync,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

/** 新安装默认的独立数据目录名（位于用户主目录下，与 DSH 的 .dsh 同级）。 */
export const DEFAULT_DATA_HOME_NAME = '.dsh-neural-mind'

/** 只有带此标记的目录才被认作插件此前建立的数据主目录，避免把用户自建的外链当旧家目录搬走。 */
export const DATA_HOME_MARKER = '.neural-mind-home.json'

/** 五个由宿主 storageDomain 管理的插件自有域；顺序固定，便于诊断。新版主题笔记域也必须迁到独立数据目录。 */
export const PLUGIN_STORAGE_DOMAINS = Object.freeze([
  'neural_mind',
  'neural_mind_digest',
  'neural_mind_extract',
  'neural_mind_usage',
  'neural_mind_notes',
])

/** DSH 自己的配置根；只读取环境，不改它。 */
export function dshHomeOf(env = process.env) {
  const raw = typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  return raw !== '' ? raw : join(homedir(), '.dsh')
}

/** 默认独立目录；允许测试或受控部署用 NEURAL_MIND_HOME 指定（配置显式值优先）。 */
export function defaultDataHome(env = process.env) {
  const raw = typeof env?.NEURAL_MIND_HOME === 'string' ? env.NEURAL_MIND_HOME.trim() : ''
  if (raw === '') return join(homedir(), DEFAULT_DATA_HOME_NAME)
  const expanded = expandDirectory(raw)
  return expanded.ok ? expanded.path : join(homedir(), DEFAULT_DATA_HOME_NAME)
}

function expandDirectory(raw) {
  const value = String(raw).trim()
  if (value === '' || value === '~' || value === '~/' || value === '~\\') return { ok: false }
  let expanded = value
  if (value.startsWith('~/') || value.startsWith('~\\')) expanded = join(homedir(), value.slice(2))
  if (!isAbsolute(expanded)) return { ok: false }
  return { ok: true, path: resolve(expanded) }
}

/**
 * 解析数据主目录。`dataDir` 留空走默认（环境可指定）；`legacy` 或 DSH_HOME 本身保留旧布局，
 * 供回滚与显式 opt-out。非法值回退默认并带告警，绝不相对当前工作目录拼路径。
 */
export function resolveDataHome(configured = '', env = process.env) {
  const raw = typeof configured === 'string' ? configured.trim() : ''
  const dshHome = dshHomeOf(env)
  if (raw === 'legacy') return { path: dshHome, source: 'legacy', warning: null }
  let value = raw
  let source = 'config'
  if (value === '') {
    const envRaw = typeof env?.NEURAL_MIND_HOME === 'string' ? env.NEURAL_MIND_HOME.trim() : ''
    if (envRaw !== '') {
      value = envRaw
      source = 'env'
    }
  }
  if (value === '') return { path: join(homedir(), DEFAULT_DATA_HOME_NAME), source: 'default', warning: null }
  const expanded = expandDirectory(value)
  if (!expanded.ok) {
    return {
      path: join(homedir(), DEFAULT_DATA_HOME_NAME),
      source: 'default',
      warning: {
        code: 'data-home-rejected',
        message: `dataDir=${JSON.stringify(value)} 无效（需要绝对路径、~/… 或 legacy），已回退默认独立目录`,
      },
    }
  }
  return { path: expanded.path, source, warning: null }
}

function samePath(a, b) {
  const na = resolve(a)
  const nb = resolve(b)
  return process.platform === 'win32' ? na.toLowerCase() === nb.toLowerCase() : na === nb
}

/** 已存在路径按真实文件身份比较：能识破 junction/符号链接别名与硬链接。 */
function sameExistingPath(a, b) {
  if (samePath(a, b)) return true
  try {
    const sa = statSync(a)
    const sb = statSync(b)
    if (sa.dev === sb.dev && sa.ino === sb.ino && sa.ino !== 0) return true
  } catch {
    // 任一路径不存在或不可 stat 时只能退回词法比较，不把缺失误判为同一文件。
  }
  try {
    return samePath(realpathSync.native(a), realpathSync.native(b))
  } catch {
    // 真实路径解析失败不用于证明相同；由后续存在性检查决定安全路径。
    return false
  }
}

/** 给定主目录后所有插件自有文件的落点；主目录等于 DSH_HOME 时保留旧版文件名。 */
export function pathsForDataHome(home, env = process.env) {
  const dshHome = resolve(dshHomeOf(env))
  const root = resolve(home)
  if (samePath(root, dshHome)) {
    return {
      home: dshHome,
      legacyLayout: true,
      models: join(dshHome, 'neural-mind-models'),
      runtime: join(dshHome, 'neural-mind-runtime'),
      logs: dshHome,
      log: join(dshHome, 'neural-mind.log'),
      logRotated: join(dshHome, 'neural-mind.log.1'),
      soul: join(dshHome, 'SOUL.md'),
      identity: join(dshHome, 'IDENTITY.md'),
      hidden: join(dshHome, 'neural-mind-hidden.jsonl'),
      storages: join(dshHome, 'storages'),
      storage: (name) => join(dshHome, 'storages', name),
      backupBase: join(dshHome, '.neural-mind-backup'),
    }
  }
  return {
    home: root,
    legacyLayout: false,
    models: join(root, 'models'),
    runtime: join(root, 'runtime'),
    logs: join(root, 'logs'),
    log: join(root, 'logs', 'neural-mind.log'),
    logRotated: join(root, 'logs', 'neural-mind.log.1'),
    soul: join(root, 'SOUL.md'),
    identity: join(root, 'IDENTITY.md'),
    hidden: join(root, 'neural-mind-hidden.jsonl'),
    storages: join(root, 'storages'),
    storage: (name) => join(root, 'storages', name),
    backupBase: join(root, '.migration-backup'),
  }
}

function kindOf(path) {
  try {
    const s = lstatSync(path)
    if (s.isSymbolicLink()) return 'link'
    if (s.isDirectory()) return 'dir'
    if (s.isFile()) return 'file'
    return 'other'
  } catch (error) {
    if (error?.code === 'ENOENT') return 'missing'
    throw error
  }
}

function linkTargetOf(link) {
  const target = readlinkSync(link)
  const clean = process.platform === 'win32' ? target.replace(/^\\\\\?\\/, '') : target
  return resolve(dirname(link), clean)
}

function makeDirectoryLink(target, at) {
  mkdirSync(dirname(at), { recursive: true })
  symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir')
}

function removeDirectoryLink(at) {
  const s = lstatSync(at)
  if (!s.isSymbolicLink()) throw new Error(`拒绝移除不是链接的路径: ${at}`)
  unlinkSync(at)
}

function readHomeMarker(root) {
  try {
    const marker = JSON.parse(readFileSync(join(root, DATA_HOME_MARKER), 'utf8'))
    return marker?.kind === 'neural-mind-data-home' && marker?.version === 1 ? marker : null
  } catch {
    // 没有标记或标记不可读只表示不能证明归属，不当作已损坏的数据目录。
    return null
  }
}

function markerState(marker) {
  const activeFiles = {}
  for (const [label, value] of Object.entries(marker?.activeFiles ?? {})) {
    if (typeof value === 'string' && value !== '') activeFiles[label] = value
  }
  const pendingBackups = Array.isArray(marker?.pendingBackups)
    ? marker.pendingBackups.filter((job) => typeof job?.source === 'string' && typeof job?.backupPath === 'string')
    : []
  return { activeFiles, pendingBackups }
}

function writeHomeMarker(root, state) {
  const activeFiles = Object.fromEntries(Object.entries(state?.activeFiles ?? {}).sort(([a], [b]) => a.localeCompare(b)))
  const pendingBackups = (state?.pendingBackups ?? []).map((job) => ({ source: job.source, backupPath: job.backupPath }))
  const data = { kind: 'neural-mind-data-home', version: 1, activeFiles, pendingBackups }
  const text = `${JSON.stringify(data)}\n`
  const markerPath = join(root, DATA_HOME_MARKER)
  try {
    if (readFileSync(markerPath, 'utf8') === text) return { written: false }
  } catch {
    // 标记尚不存在或不可读时继续尝试写入；写入结果由返回值报告，不抛给启动流程。
  }
  const temp = `${markerPath}.tmp-${process.pid}`
  try {
    writeFileSync(temp, text, 'utf8')
    renameSync(temp, markerPath)
    return { written: true }
  } catch (error) {
    try {
      rmSync(temp, { force: true })
    } catch {
      // 标记临时件清理失败不影响活动数据；下次启动仍会用目标路径继续尝试。
    }
    return { written: false, error }
  }
}

/** 是否是可证明归插件管理的旧主目录：当前目标、内置默认目录，或带标记的旧独立主目录。 */
function isOwnedHome(candidate, env, desiredHome) {
  if (sameExistingPath(candidate, desiredHome)) return true
  if (samePath(candidate, join(homedir(), DEFAULT_DATA_HOME_NAME))) return true
  return readHomeMarker(candidate) !== null
}

/** 目标根是否空或只含空目录；用它区分“预建空目录”与“已有用户文件的非空目录”。 */
function effectivelyEmptyDirectory(root) {
  if (kindOf(root) === 'missing') return true
  if (kindOf(root) !== 'dir') return false
  for (const name of readdirSync(root)) {
    if (!effectivelyEmptyDirectory(join(root, name))) return false
  }
  return true
}

async function sha256File(path) {
  const hash = createHash('sha256')
  await new Promise((resolvePromise, reject) => {
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', resolvePromise)
    stream.on('error', reject)
  })
  return hash.digest('hex')
}

async function fileDigest(path) {
  return `${statSync(path).size}:${await sha256File(path)}`
}

/**
 * 目录内容摘要：相对路径 + 类型/符号链接目标/文件大小与 SHA-256。
 * 只用于一次性的复制校验和冲突判断，不读取记录语义，也不写任何文件。
 */
export async function digestTree(root) {
  const rows = []
  async function walk(dir, prefix) {
    const names = readdirSync(dir).sort()
    for (const name of names) {
      const full = join(dir, name)
      const rel = prefix === '' ? name : `${prefix}/${name}`
      const s = lstatSync(full)
      if (s.isSymbolicLink()) rows.push(`L ${rel} ${readlinkSync(full)}`)
      else if (s.isDirectory()) {
        rows.push(`D ${rel}`)
        await walk(full, rel)
      } else if (s.isFile()) rows.push(`F ${rel} ${s.size} ${await sha256File(full)}`)
      else rows.push(`O ${rel}`)
    }
  }
  await walk(root, '')
  return rows.join('\n')
}

function copyDirDefault(source, target) {
  mkdirSync(dirname(target), { recursive: true })
  cpSync(source, target, {
    recursive: true,
    force: false,
    errorOnExist: true,
    preserveTimestamps: true,
  })
}

async function verifyTreesDefault(source, target) {
  const [a, b] = await Promise.all([digestTree(source), digestTree(target)])
  return a === b
}

async function moveDirToBackup(staged, backupPath, defaultVerify) {
  mkdirSync(dirname(backupPath), { recursive: true })
  try {
    renameSync(staged, backupPath)
    return backupPath
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error
    // 跨卷无法原子改名：先完整复制并校验，再移除临时原件；备份留在新目录体系外也可读。
    copyDirDefault(staged, backupPath)
    if (!await defaultVerify(staged, backupPath)) {
      rmSync(backupPath, { recursive: true, force: true })
      throw new Error('备份跨卷复制后校验不一致')
    }
    rmSync(staged, { recursive: true, force: true })
    return backupPath
  }
}

function moveFileToBackup(source, backupPath) {
  mkdirSync(dirname(backupPath), { recursive: true })
  try {
    renameSync(source, backupPath)
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error
    copyFileSync(source, backupPath, fsConstants.COPYFILE_EXCL)
    unlinkSync(source)
  }
  return backupPath
}

function warning(code, message) {
  return { code, message }
}

/**
 * 准备独立数据主目录。可在真实宿主启动时调用；所有失败都收入 warnings，不抛出到调用方。
 *
 * @returns {Promise<{dataHome:string,paths:object,warnings:object[],changed:string[],backupRoot:string|null,fallback:boolean}>}
 */
export async function prepareDataHome({
  configured = '',
  env = process.env,
  now = new Date(),
  skipLog = false,
  ops = {},
} = {}) {
  const resolved = resolveDataHome(configured, env)
  const warnings = resolved.warning ? [resolved.warning] : []
  const changed = []
  const dshHome = resolve(dshHomeOf(env))
  if (samePath(resolved.path, dshHome) || configured === 'legacy') {
    return { dataHome: dshHome, paths: pathsForDataHome(dshHome, env), warnings, changed, backupRoot: null, fallback: false, hiddenTrusted: true, hiddenGuardReason: '' }
  }
  const paths = pathsForDataHome(resolved.path, env)
  const copyDir = ops.copyDir ?? copyDirDefault
  const verifyTrees = ops.verifyTrees ?? verifyTreesDefault
  const copyFile = ops.copyFile ?? copyFileSync
  const makeLink = ops.makeLink ?? makeDirectoryLink
  const removeLink = ops.removeLink ?? removeDirectoryLink
  const renamePath = ops.renamePath ?? renameSync
  const moveDir = ops.moveDirToBackup ?? moveDirToBackup

  let existingMarker = readHomeMarker(paths.home)
  const linkedToDesiredHome = () => {
    const fixed = [
      [join(dshHome, 'neural-mind-models'), paths.models],
      [join(dshHome, 'neural-mind-runtime'), paths.runtime],
      ...PLUGIN_STORAGE_DOMAINS.map((name) => [join(dshHome, 'storages', name), paths.storage(name)]),
    ]
    for (const [legacy, desired] of fixed) {
      try {
        if (kindOf(legacy) === 'link') {
          const target = linkTargetOf(legacy)
          if (samePath(target, desired) || sameExistingPath(target, desired)) return true
        }
      } catch {
        // 单条旧链接不可读不用于证明目录归属；继续看其余链接。
      }
    }
    return false
  }
  if (existingMarker === null && !effectivelyEmptyDirectory(paths.home) && !linkedToDesiredHome()) {
    const fallback = pathsForDataHome(dshHome, env)
    warnings.push(warning('data-home-not-empty', `目标数据主目录 ${paths.home} 已有非空内容且没有插件所有权标记；拒绝接管它，继续使用原 DSH 数据位置`))
    return { dataHome: dshHome, paths: fallback, warnings, changed, backupRoot: null, fallback: true, hiddenTrusted: true, hiddenGuardReason: '' }
  }
  try {
    mkdirSync(paths.home, { recursive: true })
    mkdirSync(paths.storages, { recursive: true })
    mkdirSync(paths.logs, { recursive: true })
  } catch (error) {
    const fallback = pathsForDataHome(dshHome, env)
    warnings.push(warning('data-home-unavailable', `无法建立独立数据目录 ${paths.home}（${error?.message ?? error}），继续使用原 DSH 数据位置`))
    return { dataHome: dshHome, paths: fallback, warnings, changed, backupRoot: null, fallback: true, hiddenTrusted: true, hiddenGuardReason: '' }
  }

  const stamp = now.toISOString().replace(/[:.]/g, '-')
  const backupRoot = join(paths.backupBase, stamp)
  const targetState = markerState(existingMarker)
  const effectiveFiles = {}
  let pendingBackups = [...targetState.pendingBackups]
  const queuePendingBackup = (source, backupPath) => {
    if (!pendingBackups.some((job) => samePath(job.source, source) && samePath(job.backupPath, backupPath))) {
      pendingBackups.push({ source, backupPath })
    }
  }
  // 一个目录条目（模型/运行时/存储域）的迁移；失败只影响本条，旧数据保持可读。
  async function migrateDir(label, legacyPath, desired, backupPath) {
    let before
    let source = null
    let wasLink = false
    let oldLinkTarget = null
    try {
      before = kindOf(legacyPath)
    } catch (error) {
      warnings.push(warning('path-unreadable', `无法检查 ${legacyPath}（${error?.message ?? error}），保留原位置`))
      return 'failed'
    }
    if (before === 'link') {
      wasLink = true
      try {
        oldLinkTarget = linkTargetOf(legacyPath)
      } catch (error) {
        warnings.push(warning('link-unreadable', `无法读取目录链接 ${legacyPath}（${error?.message ?? error}），未迁移`))
        return 'failed'
      }
      // 用户清空旧库后,旧位置的 junction 可能还在而目标目录已不在。若它正指向本数据主目录的目标位置,
      // 直接补建空目标即可让链接恢复有效;否则按链接源缺失告警保留原状。避免清理后整个域写入失败。
      if (samePath(resolve(oldLinkTarget), resolve(desired)) && kindOf(oldLinkTarget) === 'missing') {
        try {
          mkdirSync(desired, { recursive: true })
          changed.push(label)
          return 'already'
        } catch (error) {
          warnings.push(warning('data-home-unavailable', `无法恢复空存储目录 ${desired}: ${error?.message ?? error};继续使用原位置 ${legacyPath}`))
          return 'failed'
        }
      }
      if (sameExistingPath(oldLinkTarget, desired)) return 'already'
      if (kindOf(oldLinkTarget) !== 'dir') {
        warnings.push(warning('link-source-missing', `目录链接 ${legacyPath} 指向的原数据目录不可用，未改动它`))
        return 'failed'
      }
      const ownerCandidate = basename(dirname(oldLinkTarget)) === 'storages' ? dirname(dirname(oldLinkTarget)) : dirname(oldLinkTarget)
      if (!isOwnedHome(ownerCandidate, env, paths.home)) {
        warnings.push(warning('external-link-kept', `目录链接 ${legacyPath} 指向用户自有目录 ${oldLinkTarget}，不是插件旧主目录；未搬移、未改链接，原生读写暂继续用该目录`))
        return 'failed'
      }
      source = oldLinkTarget
    } else if (before === 'dir') source = legacyPath
    else if (before !== 'missing') {
      warnings.push(warning('path-not-directory', `${legacyPath} 不是普通目录，未迁移`))
      return 'failed'
    }

    let createdDesired = false
    let stagingPath = null
    try {
      const destKind = kindOf(desired)
      if (destKind !== 'missing' && destKind !== 'dir') {
        warnings.push(warning('destination-conflict', `目标 ${desired} 已被文件占用，保留原位置 ${legacyPath}`))
        return 'failed'
      }
      if (source !== null) {
        if (destKind === 'dir' && sameExistingPath(source, desired)) {
          warnings.push(warning('source-alias', `旧目录 ${legacyPath} 与目标 ${desired} 实际是同一物理目录；保留原状，不改链接、不移动数据`))
          return 'failed'
        }
        let needCopy = destKind === 'missing'
        if (destKind === 'dir') {
          if (readdirSync(desired).length === 0) {
            // 用户预先建好的空目录等同未占用；后面先复制到同级临时目录，校验通过再原子改名进来。
            rmdirSync(desired)
            needCopy = true
          } else if (!await verifyTrees(source, desired)) {
            warnings.push(warning('destination-conflict', `目标 ${desired} 已有不同内容，未覆盖；继续使用原位置 ${legacyPath}`))
            return 'failed'
          }
        }
        if (needCopy) {
          // 半成品只存在于临时目录；复制/校验失败或进程中断都不会把目标占成“非空冲突”。
          stagingPath = `${desired}.neural-mind-copy-${stamp}`
          await copyDir(source, stagingPath)
          if (!await verifyTrees(source, stagingPath)) {
            rmSync(stagingPath, { recursive: true, force: true })
            stagingPath = null
            warnings.push(warning('copy-verification-failed', `复制 ${source} → ${desired} 后校验不一致，已清理副本并保留原位置`))
            return 'failed'
          }
          renamePath(stagingPath, desired)
          stagingPath = null
          createdDesired = true
        }
        if (!wasLink) {
          const staged = `${legacyPath}.neural-mind-old-${stamp}`
          renamePath(legacyPath, staged)
          try {
            await makeLink(desired, legacyPath)
          } catch (error) {
            try {
              renamePath(staged, legacyPath)
            } catch {
              // 回滚改名失败也保留 staged 原件，下面告警会给出它的位置。
            }
            if (createdDesired) rmSync(desired, { recursive: true, force: true })
            warnings.push(warning('link-failed', `无法建立目录链接 ${legacyPath}（${error?.message ?? error}）；原数据保留在 ${staged} 或已回滚`))
            return 'failed'
          }
          changed.push(label)
          try {
            await moveDir(staged, backupPath, verifyTreesDefault)
          } catch (error) {
            queuePendingBackup(staged, backupPath)
            warnings.push(warning('backup-pending', `新位置已可用，但旧目录备份未完成，原件仍在 ${staged}（${error?.message ?? error}）`))
          }
          return 'migrated'
        }
        // 已确认属于插件旧主目录的链接才切换；失败时恢复旧链接，不碰用户自有外链。
        removeLink(legacyPath)
        try {
          await makeLink(desired, legacyPath)
        } catch (error) {
          try {
            await makeLink(oldLinkTarget, legacyPath)
          } catch {
            // 旧链接恢复失败时物理数据仍在 oldLinkTarget，告警会给出位置。
          }
          if (createdDesired) rmSync(desired, { recursive: true, force: true })
          warnings.push(warning('link-failed', `无法改写目录链接 ${legacyPath}（${error?.message ?? error}）；旧数据仍在 ${oldLinkTarget}`))
          return 'failed'
        }
        changed.push(label)
        try {
          await moveDir(oldLinkTarget, backupPath, verifyTrees)
        } catch (error) {
          queuePendingBackup(oldLinkTarget, backupPath)
          warnings.push(warning('old-home-cleanup-pending', `新位置已可用，旧主目录数据仍保留在 ${oldLinkTarget}（${error?.message ?? error}）`))
        }
        return 'migrated'
      }

      // 没有旧数据（全新安装，或目标预置）：建立目标并把宿主固定路径接过去。
      if (destKind === 'missing') {
        mkdirSync(desired, { recursive: true })
        createdDesired = true
      }
      try {
        await makeLink(desired, legacyPath)
      } catch (error) {
        if (createdDesired) rmSync(desired, { recursive: true, force: true })
        warnings.push(warning('link-failed', `无法建立目录链接 ${legacyPath}（${error?.message ?? error}）；将使用原位置`))
        return 'failed'
      }
      changed.push(label)
      return 'migrated'
    } catch (error) {
      for (const cleanup of [stagingPath, createdDesired ? desired : null]) {
        if (cleanup === null) continue
        try {
          rmSync(cleanup, { recursive: true, force: true })
        } catch {
          // 仅清理本次创建的临时副本；清理失败不掩盖原文数据仍完整留在旧目录。
        }
      }
      warnings.push(warning('migration-failed', `${label} 迁移失败：${error?.message ?? error}；原位置未删除`))
      return 'failed'
    }
  }

  const dirs = [
    { label: 'models', legacy: join(dshHome, 'neural-mind-models'), desired: paths.models },
    { label: 'runtime', legacy: join(dshHome, 'neural-mind-runtime'), desired: paths.runtime },
    ...PLUGIN_STORAGE_DOMAINS.map((name) => ({ label: `storages/${name}`, legacy: join(dshHome, 'storages', name), desired: paths.storage(name) })),
  ]

  // 改 dataDir 时，旧链接指向的可能是上一个独立主目录；从中推出来源位置，保留其数据作备份。
  const candidates = []
  let pointsToTarget = false
  for (const d of dirs.slice(0, 2)) {
    try {
      if (kindOf(d.legacy) !== 'link') continue
      const target = linkTargetOf(d.legacy)
      const candidate = dirname(target)
      if (basename(target) === d.label && isOwnedHome(candidate, env, paths.home)) {
        if (sameExistingPath(candidate, paths.home)) pointsToTarget = true
        else candidates.push(candidate)
      }
    } catch {
      // 单条链接解析失败不参与旧主目录推断，由 migrateDir 报具体告警。
    }
  }
  for (const name of PLUGIN_STORAGE_DOMAINS) {
    try {
      const legacy = join(dshHome, 'storages', name)
      if (kindOf(legacy) !== 'link') continue
      const target = linkTargetOf(legacy)
      const candidate = dirname(dirname(target))
      if (basename(target) === name && basename(dirname(target)) === 'storages' && isOwnedHome(candidate, env, paths.home)) {
        if (sameExistingPath(candidate, paths.home)) pointsToTarget = true
        else candidates.push(candidate)
      }
    } catch {
      // 单条存储链接解析失败不参与旧主目录推断，由 migrateDir 报具体告警。
    }
  }
  const oldCandidates = [...new Set(candidates.filter((x) => !sameExistingPath(x, paths.home)).map((x) => resolve(x)))]
  // 正常重启沿用本目录标记里的活动路径；首次改目录优先选最近写入标记的那个旧主目录。
  // 混合链接（部分在 A、部分在 B）不能靠“唯一候选”推断，否则文件会漏迁。
  let previous = null
  if (oldCandidates.length > 0) {
    const hasOwnState = Object.keys(targetState.activeFiles).length > 0 || targetState.pendingBackups.length > 0
    const stateHasLiveFiles = (state) => Object.values(state.activeFiles).some((file) => {
      try {
        return kindOf(file) !== 'missing'
      } catch {
        // 无法确认文件是否存在时按仍在使用处理，避免用新目标压过可能仍活动的旧源。
        return true
      }
    })
    const rated = oldCandidates.map((home) => {
        const marker = readHomeMarker(home)
        let mtime = 0
        if (marker !== null) {
          try {
            mtime = statSync(join(home, DATA_HOME_MARKER)).mtimeMs
          } catch {
            // 标记刚被别的进程移走时按最旧候选处理，其他候选仍可参与排序。
          }
        }
        return { home, state: markerState(marker), hasMarker: marker !== null, mtime }
      }).sort((a, b) => Number(b.hasMarker) - Number(a.hasMarker) || b.mtime - a.mtime || a.home.localeCompare(b.home))
    // 实际链接还指向目标、或旧候选的文件已经迁空而目标文件确实存在，才沿用目标状态；
    // 否则目标里的旧标记可能是“以前用过、后来已迁走”的陈旧状态，不能压过当前链接指向的主目录。
    const targetIsLive = hasOwnState && (pointsToTarget || (!rated.some((item) => stateHasLiveFiles(item.state)) && stateHasLiveFiles(targetState)))
    previous = targetIsLive ? { home: paths.home, state: targetState } : rated[0]
  } else if (existingMarker !== null && (Object.keys(targetState.activeFiles).length > 0 || targetState.pendingBackups.length > 0)) {
    previous = { home: paths.home, state: targetState }
  }
  if (previous !== null && !sameExistingPath(previous.home, paths.home)) {
    for (const job of previous.state.pendingBackups) queuePendingBackup(job.source, job.backupPath)
  }
  const carriedPending = [...pendingBackups]

  // 文件型自有数据：新位置由插件原生读取，不需要链接。先复制校验，再把旧文件移入备份。
  const legacySourcePaths = pathsForDataHome(dshHome, env)
  const legacyFileNames = ['soul', 'identity', 'hidden', 'log', 'logRotated']
  const entryExists = (path) => {
    try {
      return kindOf(path) !== 'missing'
    } catch {
      // 无法检查的旧条目交给 migrateFile 报具体路径错误。
      return true
    }
  }
  const hasLegacyFiles = legacyFileNames.some((name) => entryExists(legacySourcePaths[name]))
  let sourceHome = previous !== null ? previous.home : (hasLegacyFiles ? dshHome : null)
  let sourcePaths = null
  if (sourceHome !== null) {
    const own = samePath(sourceHome, dshHome) ? legacySourcePaths : pathsForDataHome(sourceHome, env)
    sourcePaths = {}
    for (const label of legacyFileNames) {
      const remembered = previous !== null && samePath(previous.home, sourceHome) ? previous.state.activeFiles[label] : undefined
      sourcePaths[label] = remembered ?? own[label]
    }
  }

  // 真正改目录前先落一份保守意图：活动文件仍记旧源，普通旧目录记账到同级暂存路径。
  // 若迁移中途断电/结束状态写失败，下次启动仍能从旧源重试；最终状态写成功后才替换它。
  const plannedActive = {}
  for (const label of legacyFileNames) plannedActive[label] = sourcePaths !== null ? sourcePaths[label] : paths[label]
  const plannedPending = [...pendingBackups]
  for (const d of dirs) {
    try {
      if (kindOf(d.legacy) === 'dir' && !sameExistingPath(d.legacy, d.desired)) {
        const job = { source: `${d.legacy}.neural-mind-old-${stamp}`, backupPath: join(backupRoot, 'legacy', d.label.replace(/\//g, '-')) }
        if (!plannedPending.some((item) => samePath(item.source, job.source) && samePath(item.backupPath, job.backupPath))) plannedPending.push(job)
      }
    } catch {
      // 无法检查的旧路径不预记待备份，迁移步骤会另行告警。
    }
  }
  const baseline = writeHomeMarker(paths.home, { activeFiles: plannedActive, pendingBackups: plannedPending })
  if (baseline.error) {
    const message = `无法在迁移前保存数据目录状态到 ${join(paths.home, DATA_HOME_MARKER)}（${baseline.error?.message ?? baseline.error}）`
    warnings.push(warning('state-persist-failed', message))
    const canStay = pointsToTarget || (existingMarker !== null && previous !== null && samePath(previous.home, paths.home))
    if (!canStay) {
      const fallbackPaths = pathsForDataHome(previous !== null ? previous.home : dshHome, env)
      for (const label of legacyFileNames) {
        const saved = previous !== null && samePath(previous.home, fallbackPaths.home) ? previous.state.activeFiles[label] : undefined
        if (typeof saved === 'string') paths[label] = saved
        else paths[label] = fallbackPaths[label]
      }
      warnings.push(warning('migration-deferred', '迁移前状态无法保存，本次不改链接、不移动任何旧数据'))
      return { dataHome: previous !== null ? previous.home : dshHome, paths, warnings, changed, backupRoot: null, fallback: true, hiddenTrusted: true }
    }
    for (const label of legacyFileNames) {
      if (typeof targetState.activeFiles[label] === 'string') paths[label] = targetState.activeFiles[label]
    }
    const durableHidden = targetState.activeFiles.hidden
    const hiddenTrusted = typeof durableHidden === 'string' && samePath(durableHidden, paths.hidden)
    return { dataHome: paths.home, paths, warnings, changed, backupRoot: null, fallback: false, hiddenTrusted, hiddenGuardReason: hiddenTrusted ? '' : `数据主目录状态无法保存且读不到既有持久状态（${message}），禁止区间保护按不可读处理` }
  }

  for (const d of dirs) {
    const backupPath = join(backupRoot, 'legacy', d.label.replace(/\//g, '-'))
    const status = await migrateDir(d.label, d.legacy, d.desired, backupPath)
    if (status === 'failed' && (d.label === 'models' || d.label === 'runtime')) paths[d.label] = d.legacy
  }

  async function migrateFile(label, source, target, backupPath) {
    if (source === null || samePath(source, target)) return 'already'
    let sk
    try {
      sk = kindOf(source)
    } catch (error) {
      warnings.push(warning('path-unreadable', `无法检查 ${source}（${error?.message ?? error}）`))
      return 'failed'
    }
    if (sk === 'missing') return 'absent'
    if (sk !== 'file') {
      warnings.push(sk === 'link'
        ? warning('source-link-kept', `${source} 是符号链接，保留链接本身作为活动路径（不复制成会失去同步的普通文件）`)
        : warning('path-not-file', `${source} 不是普通文件，未迁移；保留原位置作为活动路径`))
      return 'failed'
    }
    if (sameExistingPath(source, target)) return 'already'
    let tempPath = null
    try {
      const digest = await fileDigest(source)
      const tk = kindOf(target)
      if (tk === 'missing') {
        mkdirSync(dirname(target), { recursive: true })
        // 先写同目录临时件并校验，再原子改名为正式文件；中断只会留下临时件，不会留下半截活动文件。
        tempPath = `${target}.neural-mind-copy-${stamp}-${process.pid}`
        copyFile(source, tempPath, fsConstants.COPYFILE_EXCL)
        if (await fileDigest(tempPath) !== digest) {
          rmSync(tempPath, { force: true })
          tempPath = null
          warnings.push(warning('copy-verification-failed', `${label} 复制后校验不一致，已清理副本并保留原文件`))
          return 'failed'
        }
        renameSync(tempPath, target)
        tempPath = null
      } else if (tk === 'file') {
        if (await fileDigest(target) !== digest) {
          // 目标已有不同内容（例如用户已主动放到新目录）：不覆盖，也不把旧源移走；该文件继续用旧源。
          warnings.push(warning('destination-conflict', `${label} 的目标 ${target} 已有不同内容，未覆盖；该文件继续使用旧路径 ${source}`))
          return 'failed'
        }
      } else {
        warnings.push(warning('destination-conflict', `${label} 的目标 ${target} 不是普通文件，未覆盖旧文件`))
        return 'failed'
      }
      changed.push(label)
      try {
        moveFileToBackup(source, backupPath)
      } catch (error) {
        warnings.push(warning('backup-pending', `${label} 已安全复制到新位置，但旧文件尚未移入备份（${error?.message ?? error}）`))
      }
      return 'migrated'
    } catch (error) {
      if (tempPath !== null) {
        try {
          rmSync(tempPath, { force: true })
        } catch {
          // 清理本次失败临时件失败不影响旧源文件完整；临时件不是活动路径。
        }
      }
      warnings.push(warning('file-migration-failed', `${label} 迁移失败：${error?.message ?? error}；原文件未删除`))
      return 'failed'
    }
  }

  if (sourcePaths !== null) {
    const fromLegacy = samePath(sourceHome, dshHome)
    for (const label of ['soul', 'identity', 'hidden', 'log', 'logRotated']) {
      if (skipLog && (label === 'log' || label === 'logRotated')) continue
      const backupPath = fromLegacy
        ? join(backupRoot, 'legacy', basename(sourcePaths[label]))
        : join(backupRoot, 'previous-home', label === 'log' || label === 'logRotated' ? 'logs' : '', basename(sourcePaths[label]))
      const status = await migrateFile(label, sourcePaths[label], paths[label], backupPath)
      if (status === 'failed') paths[label] = sourcePaths[label]
    }
  }
  for (const label of ['soul', 'identity', 'hidden', 'log', 'logRotated']) effectiveFiles[label] = paths[label]

  // 切链成功但备份失败的旧目录：每次启动重试搬到备份区，直到成功或原件被用户处理。
  for (const job of carriedPending) {
    let sourceKind
    try {
      sourceKind = kindOf(job.source)
    } catch (error) {
      warnings.push(warning('backup-pending', `暂时无法检查待备份旧目录 ${job.source}（${error?.message ?? error}）；保留待处理记录，下次启动重试`))
      continue
    }
    if (sourceKind === 'missing') {
      pendingBackups = pendingBackups.filter((item) => !(samePath(item.source, job.source) && samePath(item.backupPath, job.backupPath)))
      continue
    }
    try {
      await moveDir(job.source, job.backupPath, verifyTreesDefault)
      pendingBackups = pendingBackups.filter((item) => !(samePath(item.source, job.source) && samePath(item.backupPath, job.backupPath)))
    } catch (error) {
      warnings.push(warning('backup-pending', `旧目录备份仍未完成，原件保留在 ${job.source}（${error?.message ?? error}）`))
    }
  }
  const persisted = writeHomeMarker(paths.home, { activeFiles: effectiveFiles, pendingBackups })
  if (persisted.error) {
    warnings.push(warning('state-persist-failed', `无法保存数据主目录迁移状态到 ${join(paths.home, DATA_HOME_MARKER)}（${persisted.error?.message ?? persisted.error}）；本次仍使用已确认的活动路径`))
  }
  // 最终状态没写成时，迁移前已成功落盘的保守意图仍会保护下次启动；只有它记录的隐藏清单与本次活动路径一致（或最终状态已写成）才不加阻断。
  const hiddenTrusted = !persisted.error || (typeof plannedActive.hidden === 'string' && samePath(plannedActive.hidden, paths.hidden))
  const hiddenGuardReason = hiddenTrusted ? '' : `最终迁移状态未能持久化，已落盘的保守状态与当前禁止区间路径不一致（当前 ${paths.hidden}），禁止区间保护按不可确认处理`

  return {
    dataHome: paths.home,
    paths,
    warnings,
    changed,
    backupRoot: existsSync(backupRoot) ? backupRoot : null,
    fallback: false,
    hiddenTrusted,
    hiddenGuardReason,
  }
}
