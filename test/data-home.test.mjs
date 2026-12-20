import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import {
  DEFAULT_DATA_HOME_NAME,
  PLUGIN_STORAGE_DOMAINS,
  digestTree,
  pathsForDataHome,
  prepareDataHome,
  resolveDataHome,
} from '../lib/data-home.js'
import { loadHiddenRanges } from '../lib/hidden-ranges.js'

function tempRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'neural-mind-data-home-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function put(path, text) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

/** 模拟一个已归插件管理的主目录（旧版只带基础所有权标记，尚无活动路径状态）。 */
function claimHome(home) {
  put(join(home, '.neural-mind-home.json'), '{"kind":"neural-mind-data-home","version":1}\n')
}

function samePath(a, b) {
  const na = resolve(a)
  const nb = resolve(b)
  return process.platform === 'win32' ? na.toLowerCase() === nb.toLowerCase() : na === nb
}

test('数据主目录：默认独立目录、~/ 展开、非法值回退，legacy 显式保留旧布局', () => {
  const env = { DSH_HOME: join('X:', 'dsh-home'), NEURAL_MIND_HOME: join('X:', 'plugin-data') }
  assert.equal(resolveDataHome('', env).path, resolveDataHome('', env).path)
  assert.equal(resolveDataHome('', env).source, 'env')
  assert.equal(resolveDataHome('', { DSH_HOME: env.DSH_HOME }).path, join(homedir(), DEFAULT_DATA_HOME_NAME))
  assert.equal(resolveDataHome('~/mine', env).path, join(homedir(), 'mine'))
  for (const invalid of ['~', 'relative/path', './x']) {
    const got = resolveDataHome(invalid, env)
    assert.equal(got.path, join(homedir(), DEFAULT_DATA_HOME_NAME), `${invalid} 必须回退默认`)
    assert.equal(got.warning?.code, 'data-home-rejected')
  }
  assert.equal(resolveDataHome('legacy', env).path, env.DSH_HOME)
  const dedicated = pathsForDataHome(join('X:', 'my-home'), env)
  assert.equal(dedicated.models, join('X:', 'my-home', 'models'))
  assert.equal(dedicated.runtime, join('X:', 'my-home', 'runtime'))
  assert.equal(dedicated.log, join('X:', 'my-home', 'logs', 'neural-mind.log'))
  assert.equal(dedicated.soul, join('X:', 'my-home', 'SOUL.md'))
  assert.equal(dedicated.identity, join('X:', 'my-home', 'IDENTITY.md'))
  assert.equal(dedicated.hidden, join('X:', 'my-home', 'neural-mind-hidden.jsonl'))
  assert.equal(dedicated.storage('neural_mind'), join('X:', 'my-home', 'storages', 'neural_mind'))
  const legacy = pathsForDataHome(env.DSH_HOME, env)
  assert.equal(legacy.legacyLayout, true)
  assert.equal(legacy.models, join(env.DSH_HOME, 'neural-mind-models'))
  assert.equal(legacy.runtime, join(env.DSH_HOME, 'neural-mind-runtime'))
  assert.equal(legacy.log, join(env.DSH_HOME, 'neural-mind.log'))
  assert.equal(legacy.soul, join(env.DSH_HOME, 'SOUL.md'))
})

test('新安装：五个存储域（含新版主题笔记域）与模型/运行时在独立目录，DSH_HOME 只留下可写的目录链接', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'my-neural-mind')
  mkdirSync(dsh, { recursive: true })
  const env = { DSH_HOME: dsh }
  const result = await prepareDataHome({ configured: home, env })
  assert.deepEqual(result.warnings, [])
  assert.equal(result.dataHome, home)
  assert.equal(result.backupRoot, null)
  for (const rel of ['models', 'runtime', 'storages', 'logs']) assert.equal(existsSync(join(home, rel)), true, rel)
  for (const name of PLUGIN_STORAGE_DOMAINS) {
    const legacy = join(dsh, 'storages', name)
    assert.equal(lstatSync(legacy).isSymbolicLink(), true, `${name} 应是目录链接`)
    assert.equal(samePath(resolve(dirname(legacy), readlinkSync(legacy)), join(home, 'storages', name)), true)
  }
  for (const pair of [['neural-mind-models', 'models'], ['neural-mind-runtime', 'runtime']]) {
    const legacy = join(dsh, pair[0])
    assert.equal(lstatSync(legacy).isSymbolicLink(), true)
    assert.equal(samePath(resolve(dirname(legacy), readlinkSync(legacy)), join(home, pair[1])), true)
  }
  // 通过宿主固定路径写，实际落到独立目录。
  put(join(dsh, 'storages', 'neural_mind', 'memories', 'm1.json'), '{"id":"m1"}')
  assert.equal(readFileSync(join(home, 'storages', 'neural_mind', 'memories', 'm1.json'), 'utf8'), '{"id":"m1"}')
  put(join(dsh, 'neural-mind-runtime', '.installed.json'), '{"ok":true}')
  assert.equal(readFileSync(join(home, 'runtime', '.installed.json'), 'utf8'), '{"ok":true}')
  const again = await prepareDataHome({ configured: home, env, now: new Date('2026-12-18T01:02:03Z') })
  assert.deepEqual(again.warnings, [])
  assert.deepEqual(again.changed, [])
  assert.equal(again.backupRoot, null)
})

test('独立目录无法建立：返回旧布局与明确告警，不让插件失去可用路径', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  mkdirSync(dsh, { recursive: true })
  put(join(root, 'blocker'), 'not a directory')
  const impossible = join(root, 'blocker', 'child-home')
  const result = await prepareDataHome({ configured: impossible, env: { DSH_HOME: dsh } })
  assert.equal(result.fallback, true)
  assert.equal(result.dataHome, resolve(dsh))
  assert.equal(result.paths.models, join(resolve(dsh), 'neural-mind-models'))
  assert.equal(result.warnings.some((w) => w.code === 'data-home-unavailable'), true)
  assert.equal(result.paths.log.endsWith('neural-mind.log'), true)
})

test('已手工迁好的布局：健康目录链接不改写、不重复备份，只迁移仍在旧 DSH_HOME 的小文件', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'manual-home')
  put(join(home, 'models', 'm.gguf'), 'already-here-model')
  put(join(home, 'runtime', 'index.js'), 'already-here-runtime')
  for (const name of PLUGIN_STORAGE_DOMAINS) {
    put(join(home, 'storages', name, 'data', 'x.json'), `{"at":"new","domain":"${name}"}`)
    mkdirSync(join(dsh, 'storages'), { recursive: true })
    symlinkSync(join(home, 'storages', name), join(dsh, 'storages', name), process.platform === 'win32' ? 'junction' : 'dir')
  }
  for (const [legacyName, desiredName] of [['neural-mind-models', 'models'], ['neural-mind-runtime', 'runtime']]) {
    symlinkSync(join(home, desiredName), join(dsh, legacyName), process.platform === 'win32' ? 'junction' : 'dir')
  }
  put(join(dsh, 'SOUL.md'), 'manual-soul')
  put(join(dsh, 'IDENTITY.md'), 'manual-identity')
  put(join(dsh, 'neural-mind.log'), 'manual-log\n')
  const result = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T07:00:00Z') })
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(result.changed.sort(), ['identity', 'log', 'soul'])
  assert.equal(readFileSync(join(home, 'models', 'm.gguf'), 'utf8'), 'already-here-model')
  assert.equal(readFileSync(join(home, 'storages', 'neural_mind', 'data', 'x.json'), 'utf8'), '{"at":"new","domain":"neural_mind"}')
  assert.equal(readFileSync(join(home, 'SOUL.md'), 'utf8'), 'manual-soul')
  assert.equal(readFileSync(join(home, 'IDENTITY.md'), 'utf8'), 'manual-identity')
  assert.equal(readFileSync(join(home, 'logs', 'neural-mind.log'), 'utf8'), 'manual-log\n')
  assert.equal(existsSync(join(dsh, 'SOUL.md')), false)
  assert.equal(existsSync(join(dsh, 'IDENTITY.md')), false)
  assert.equal(existsSync(join(dsh, 'neural-mind.log')), false)
  assert.equal(existsSync(join(home, '.migration-backup', '2026-12-17T07-00-00-000Z', 'legacy', 'SOUL.md')), true)
  const again = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T08:00:00Z') })
  assert.deepEqual(again.changed, [])
  assert.equal(again.backupRoot, null)
})

test('老用户迁移：复制校验后切链接，原件进备份；重复启动幂等且不产生新备份', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'independent')
  put(join(dsh, 'neural-mind-models', 'bge.gguf'), 'model-bytes')
  put(join(dsh, 'neural-mind-runtime', 'node_modules', 'pkg', 'index.js'), 'export default 1')
  for (const name of PLUGIN_STORAGE_DOMAINS) put(join(dsh, 'storages', name, 'data', 'one.json'), `{"domain":"${name}"}`)
  put(join(dsh, 'SOUL.md'), '# soul\n真实人格')
  put(join(dsh, 'IDENTITY.md'), '称呼：旧身份卡')
  put(join(dsh, 'neural-mind-hidden.jsonl'), '{"sessionId":"s1","startSeq":1,"endSeq":3}\n')
  put(join(dsh, 'neural-mind.log'), 'old log line\n')
  put(join(dsh, 'neural-mind.log.1'), 'rotated line\n')
  const env = { DSH_HOME: dsh }
  const now = new Date('2026-12-17T05:00:00Z')
  const result = await prepareDataHome({ configured: home, env, now })
  assert.deepEqual(result.warnings, [])
  for (const label of ['models', 'runtime', ...PLUGIN_STORAGE_DOMAINS.map((n) => `storages/${n}`), 'soul', 'identity', 'hidden', 'log', 'logRotated']) {
    assert.equal(result.changed.includes(label), true, `本次迁移 ${label}`)
  }
  assert.equal(readFileSync(join(home, 'models', 'bge.gguf'), 'utf8'), 'model-bytes')
  assert.equal(readFileSync(join(home, 'runtime', 'node_modules', 'pkg', 'index.js'), 'utf8'), 'export default 1')
  assert.equal(readFileSync(join(home, 'SOUL.md'), 'utf8'), '# soul\n真实人格')
  assert.equal(readFileSync(join(home, 'IDENTITY.md'), 'utf8'), '称呼：旧身份卡')
  assert.equal(readFileSync(join(home, 'neural-mind-hidden.jsonl'), 'utf8'), '{"sessionId":"s1","startSeq":1,"endSeq":3}\n')
  assert.equal(readFileSync(join(home, 'logs', 'neural-mind.log'), 'utf8'), 'old log line\n')
  assert.equal(readFileSync(join(home, 'logs', 'neural-mind.log.1'), 'utf8'), 'rotated line\n')
  for (const name of ['SOUL.md', 'IDENTITY.md', 'neural-mind-hidden.jsonl', 'neural-mind.log', 'neural-mind.log.1']) {
    assert.equal(existsSync(join(dsh, name)), false, `旧 ${name} 不再是现行文件`)
  }
  assert.equal(lstatSync(join(dsh, 'neural-mind-models')).isSymbolicLink(), true)
  assert.equal(lstatSync(join(dsh, 'storages', 'neural_mind')).isSymbolicLink(), true)
  const backup = join(home, '.migration-backup', '2026-12-17T05-00-00-000Z')
  assert.equal(result.backupRoot, backup)
  assert.equal(readFileSync(join(backup, 'legacy', 'models', 'bge.gguf'), 'utf8'), 'model-bytes')
  assert.equal(readFileSync(join(backup, 'legacy', 'SOUL.md'), 'utf8'), '# soul\n真实人格')
  assert.equal(readFileSync(join(backup, 'legacy', 'neural-mind.log.1'), 'utf8'), 'rotated line\n')
  put(join(home, 'storages', 'neural_mind', 'memories', 'new.json'), '{"fresh":true}')
  const again = await prepareDataHome({ configured: home, env, now: new Date('2026-12-18T00:00:00Z') })
  assert.deepEqual(again.warnings, [])
  assert.deepEqual(again.changed, [])
  assert.equal(again.backupRoot, null)
  assert.deepEqual(existsSync(join(home, '.migration-backup', '2026-12-18T00-00-00-000Z')), false)
  assert.equal(readFileSync(join(home, 'storages', 'neural_mind', 'memories', 'new.json'), 'utf8'), '{"fresh":true}')
})

test('冲突与复制失败：不覆盖目标、不移动旧数据，给出可显示的告警', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'dest')
  put(join(dsh, 'neural-mind-models', 'old.gguf'), 'old-model')
  put(join(home, 'models', 'another.gguf'), 'different-existing-target')
  claimHome(home)
  const conflict = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh } })
  assert.ok(conflict.warnings.some((w) => w.code === 'destination-conflict'))
  assert.equal(lstatSync(join(dsh, 'neural-mind-models')).isDirectory(), true)
  assert.equal(readFileSync(join(dsh, 'neural-mind-models', 'old.gguf'), 'utf8'), 'old-model')
  assert.equal(readFileSync(join(home, 'models', 'another.gguf'), 'utf8'), 'different-existing-target')

  const root2 = tempRoot(t)
  const dsh2 = join(root2, 'dsh')
  const home2 = join(root2, 'dest2')
  put(join(dsh2, 'neural-mind-models', 'keep.gguf'), 'keep-model')
  put(join(dsh2, 'SOUL.md'), 'my-soul')
  const failed = await prepareDataHome({
    configured: home2,
    env: { DSH_HOME: dsh2 },
    ops: { copyDir: () => { throw new Error('disk full') } },
  })
  assert.ok(failed.warnings.some((w) => w.code === 'migration-failed' && w.message.includes('disk full')))
  assert.equal(readFileSync(join(dsh2, 'neural-mind-models', 'keep.gguf'), 'utf8'), 'keep-model')
  assert.equal(lstatSync(join(dsh2, 'neural-mind-models')).isDirectory(), true)
  assert.equal(existsSync(join(home2, 'models')), false, '失败副本不残留')
  // 模型失败不拦其它项目；旧 SOUL 仍已安全复制并备份。
  assert.equal(readFileSync(join(home2, 'SOUL.md'), 'utf8'), 'my-soul')
})

test('校验不一致或链接失败时不丢旧数据；新安装无法建链接也能明确降级', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'dest')
  put(join(dsh, 'neural-mind-runtime', 'x.js'), 'runtime-original')
  put(join(dsh, 'neural-mind-models', 'm.bin'), 'model-original')
  const mismatch = await prepareDataHome({
    configured: home,
    env: { DSH_HOME: dsh },
    ops: { verifyTrees: async () => false },
  })
  assert.ok(mismatch.warnings.some((w) => w.code === 'copy-verification-failed'))
  assert.equal(existsSync(join(home, 'models')), false)
  assert.equal(lstatSync(join(dsh, 'neural-mind-models')).isDirectory(), true)
  assert.equal(readFileSync(join(dsh, 'neural-mind-models', 'm.bin'), 'utf8'), 'model-original')

  const root2 = tempRoot(t)
  const dsh2 = join(root2, 'dsh')
  const home2 = join(root2, 'dest2')
  mkdirSync(dsh2, { recursive: true })
  const failedLinks = await prepareDataHome({
    configured: home2,
    env: { DSH_HOME: dsh2 },
    ops: { makeLink: () => { throw new Error('EPERM link') } },
  })
  assert.equal(failedLinks.warnings.filter((w) => w.code === 'link-failed').length, 2 + PLUGIN_STORAGE_DOMAINS.length)
  for (const name of PLUGIN_STORAGE_DOMAINS) assert.equal(existsSync(join(dsh2, 'storages', name)), false)
  for (const rel of ['models', 'runtime', ...PLUGIN_STORAGE_DOMAINS.map((n) => `storages/${n}`)]) assert.equal(existsSync(join(home2, rel)), false, `失败不残留 ${rel}`)
})

test('清库后旧位置 junction 悬空但目标仍指向本数据目录：重启补建空目录恢复链接，不报链接源缺失', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'dest')
  const first = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh } })
  assert.deepEqual(first.warnings, [])
  const paths = pathsForDataHome(resolve(home), { DSH_HOME: dsh })
  for (const name of PLUGIN_STORAGE_DOMAINS) rmSync(paths.storage(name), { recursive: true, force: true })
  const second = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh } })
  assert.equal(second.warnings.some((w) => w.code === 'link-source-missing'), false)
  for (const name of PLUGIN_STORAGE_DOMAINS) {
    assert.equal(existsSync(paths.storage(name)), true, `空目标目录已补建: ${name}`)
    assert.equal(readdirSync(paths.storage(name)).length, 0)
    assert.equal(lstatSync(join(dsh, 'storages', name)).isSymbolicLink(), true)
  }
  assert.ok(PLUGIN_STORAGE_DOMAINS.includes('neural_mind_notes'))
})

test('修改数据主目录：从旧独立目录复制到新目录并改链接，旧位置数据进备份', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const oldHome = join(root, 'home-a')
  const newHome = join(root, 'home-b')
  const env = { DSH_HOME: dsh }
  put(join(dsh, 'neural-mind-models', 'm.gguf'), 'model-v1')
  put(join(dsh, 'storages', 'neural_mind', 'memories', 'm1.json'), '{"v":1}')
  put(join(dsh, 'SOUL.md'), 'soul-v1')
  put(join(dsh, 'IDENTITY.md'), 'identity-v1')
  put(join(dsh, 'neural-mind.log'), 'log-v1\n')
  const first = await prepareDataHome({ configured: oldHome, env, now: new Date('2026-12-17T01:00:00Z') })
  assert.deepEqual(first.warnings, [])
  put(join(oldHome, 'SOUL.md'), 'soul-v2')
  put(join(oldHome, 'storages', 'neural_mind', 'memories', 'm2.json'), '{"v":2}')
  put(join(oldHome, 'models', 'm.gguf'), 'model-v2')
  // 用户可能提前建好空目录：应视为可用空目标，不是冲突或复制失败。
  mkdirSync(join(newHome, 'models'), { recursive: true })
  mkdirSync(join(newHome, 'storages', 'neural_mind'), { recursive: true })
  const second = await prepareDataHome({ configured: newHome, env, now: new Date('2026-12-17T02:00:00Z') })
  assert.deepEqual(second.warnings, [])
  assert.equal(second.dataHome, newHome)
  assert.equal(readFileSync(join(newHome, 'models', 'm.gguf'), 'utf8'), 'model-v2')
  assert.equal(readFileSync(join(newHome, 'SOUL.md'), 'utf8'), 'soul-v2')
  assert.equal(readFileSync(join(newHome, 'IDENTITY.md'), 'utf8'), 'identity-v1')
  assert.equal(readFileSync(join(newHome, 'logs', 'neural-mind.log'), 'utf8'), 'log-v1\n')
  assert.equal(readFileSync(join(newHome, 'storages', 'neural_mind', 'memories', 'm2.json'), 'utf8'), '{"v":2}')
  assert.equal(samePath(resolve(dirname(join(dsh, 'neural-mind-models')), readlinkSync(join(dsh, 'neural-mind-models'))), join(newHome, 'models')), true)
  assert.equal(samePath(resolve(dirname(join(dsh, 'storages', 'neural_mind')), readlinkSync(join(dsh, 'storages', 'neural_mind'))), join(newHome, 'storages', 'neural_mind')), true)
  const backup = join(newHome, '.migration-backup', '2026-12-17T02-00-00-000Z')
  assert.equal(readFileSync(join(backup, 'legacy', 'models', 'm.gguf'), 'utf8'), 'model-v2')
  assert.equal(readFileSync(join(backup, 'previous-home', 'SOUL.md'), 'utf8'), 'soul-v2')
  assert.equal(existsSync(join(oldHome, 'models')), false, '旧主目录的现行目录已退役到新目录备份')
  const again = await prepareDataHome({ configured: newHome, env, now: new Date('2026-12-17T03:00:00Z') })
  assert.deepEqual(again.warnings, [])
  assert.deepEqual(again.changed, [])
})

test('目录摘要能发现文件内容变化并区分符号链接；仅只读临时夹具', async (t) => {
  const root = tempRoot(t)
  put(join(root, 'a.txt'), 'one')
  const before = await digestTree(root)
  writeFileSync(join(root, 'a.txt'), 'two')
  const after = await digestTree(root)
  assert.notEqual(before, after)
  assert.ok(after.includes('F a.txt 3 '))
  assert.ok(basename(root).startsWith('neural-mind-data-home-'))
})

test('文件迁移失败：半成品与临时件清理、冲突不覆盖，并把失败文件继续指向旧源', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'plugin-home')
  put(join(dsh, 'SOUL.md'), 'old-real-soul')
  put(join(dsh, 'IDENTITY.md'), 'old-real-identity')
  put(join(dsh, 'neural-mind-hidden.jsonl'), '{"sessionId":"must-stay-hidden","startSeq":1,"endSeq":2}\n')
  put(join(dsh, 'neural-mind.log'), 'old-log\n')
  // 三种失败：目标目录占位、目标已有不同内容、复制写了一半就抛错。
  mkdirSync(join(home, 'SOUL.md'), { recursive: true })
  put(join(home, 'IDENTITY.md'), 'user-new-candidate')
  claimHome(home)
  const result = await prepareDataHome({
    configured: home,
    env: { DSH_HOME: dsh },
    ops: {
      copyFile: (_source, target) => {
        if (target.includes('neural-mind-hidden')) {
          writeFileSync(target, '{"sessionId":"half')
          throw new Error('simulated disk full')
        }
        throw new Error('unexpected copy')
      },
    },
  })
  const codes = result.warnings.map((w) => w.code)
  assert.ok(codes.includes('destination-conflict'))
  assert.ok(codes.includes('file-migration-failed'))
  assert.equal(result.paths.soul, join(dsh, 'SOUL.md'), '目标类型冲突：SOUL 活动路径继续用旧源')
  assert.equal(result.paths.identity, join(dsh, 'IDENTITY.md'), '内容冲突：身份卡活动路径继续用旧源')
  assert.equal(result.paths.hidden, join(dsh, 'neural-mind-hidden.jsonl'), '复制失败：隐藏范围必须继续读旧源而非新位置空文件')
  assert.equal(readFileSync(join(dsh, 'SOUL.md'), 'utf8'), 'old-real-soul')
  assert.equal(readFileSync(join(dsh, 'IDENTITY.md'), 'utf8'), 'old-real-identity')
  assert.equal(readFileSync(join(home, 'IDENTITY.md'), 'utf8'), 'user-new-candidate', '预置的新内容不被覆盖')
  assert.equal(readFileSync(join(dsh, 'neural-mind-hidden.jsonl'), 'utf8'), '{"sessionId":"must-stay-hidden","startSeq":1,"endSeq":2}\n')
  assert.equal(existsSync(join(home, 'neural-mind-hidden.jsonl')), false, '半截正式文件必须清理')
  assert.deepEqual(readdirSync(home).filter((name) => name.includes('neural-mind-copy')), [], '临时件不残留')
  assert.equal(result.paths.log, join(dsh, 'neural-mind.log'), '日志复制异常同样回退旧日志路径')
  assert.equal(readFileSync(join(dsh, 'neural-mind.log'), 'utf8'), 'old-log\n')
  for (const label of ['soul', 'identity', 'hidden', 'log', 'logRotated']) {
    assert.equal(result.changed.includes(label), false, `${label} 失败时不能被误记为已迁移`)
  }
})

test('目录复制中断：半成品只在临时区并被清理，不占目标；下一次启动可正常重试', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'independent')
  put(join(dsh, 'neural-mind-models', 'm.gguf'), 'model-data')
  put(join(dsh, 'neural-mind-runtime', 'index.js'), 'runtime-data')
  const failed = await prepareDataHome({
    configured: home,
    env: { DSH_HOME: dsh },
    now: new Date('2026-12-17T09:00:00Z'),
    ops: {
      copyDir: (source, target) => {
        mkdirSync(join(target, 'partial'), { recursive: true })
        writeFileSync(join(target, 'partial', 'half.bin'), 'half')
        throw new Error(`simulated IO error copying ${source}`)
      },
    },
  })
  assert.ok(failed.warnings.some((w) => w.code === 'migration-failed' || w.code === 'backup-pending'))
  assert.equal(lstatSync(join(dsh, 'neural-mind-models')).isDirectory(), true)
  assert.equal(existsSync(join(home, 'models')), false, '不能留下非空半成品占住正式目标')
  assert.deepEqual(readdirSync(home).filter((name) => name.startsWith('models.neural-mind-copy')), [], '临时复制区已清理')
  assert.equal(readFileSync(join(dsh, 'neural-mind-models', 'm.gguf'), 'utf8'), 'model-data')
  const retried = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T09:05:00Z') })
  assert.deepEqual(retried.warnings, [], '失败后下一次启动能重试')
  assert.equal(readFileSync(join(home, 'models', 'm.gguf'), 'utf8'), 'model-data')
  assert.equal(lstatSync(join(dsh, 'neural-mind-models')).isSymbolicLink(), true)
})

test('别名路径：dataDir 是 junction/符号链接别名时识破同一物理目录与文件，不搬走活数据', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const physical = join(root, 'physical-home')
  const alias = join(root, 'alias-home')
  put(join(physical, 'models', 'm.gguf'), 'alive-model')
  put(join(physical, 'SOUL.md'), 'alive-soul')
  mkdirSync(dsh, { recursive: true })
  mkdirSync(join(physical, 'storages'), { recursive: true })
  for (const name of PLUGIN_STORAGE_DOMAINS) {
    put(join(physical, 'storages', name, 'data', 'x.json'), '{"alive":true}')
    mkdirSync(join(dsh, 'storages'), { recursive: true })
    symlinkSync(join(physical, 'storages', name), join(dsh, 'storages', name), process.platform === 'win32' ? 'junction' : 'dir')
  }
  symlinkSync(join(physical, 'models'), join(dsh, 'neural-mind-models'), process.platform === 'win32' ? 'junction' : 'dir')
  symlinkSync(physical, alias, process.platform === 'win32' ? 'junction' : 'dir')
  linkSync(join(physical, 'SOUL.md'), join(dsh, 'SOUL.md'))
  const result = await prepareDataHome({ configured: alias, env: { DSH_HOME: dsh } })
  assert.deepEqual(result.warnings, [])
  assert.equal(readFileSync(join(physical, 'models', 'm.gguf'), 'utf8'), 'alive-model', '物理模型目录仍在原位')
  assert.equal(readFileSync(join(physical, 'SOUL.md'), 'utf8'), 'alive-soul', '同一物理 SOUL 不被移入备份')
  assert.equal(existsSync(join(physical, 'SOUL.md')), true)
  assert.equal(existsSync(join(physical, 'storages', 'neural_mind', 'data', 'x.json')), true)
  assert.equal(result.changed.includes('soul'), false, '别名同一文件按幂等处理，不算迁移')
  assert.equal(result.changed.includes('models'), false)
})

test('用户自有外链：手工把旧路径指向共享目录时只告警，不改链接、不移动也不复制删除其原目录', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'independent')
  const external = join(root, 'shared', 'models')
  put(join(external, 'shared.gguf'), 'user-owned-shared')
  mkdirSync(dsh, { recursive: true })
  symlinkSync(external, join(dsh, 'neural-mind-models'), process.platform === 'win32' ? 'junction' : 'dir')
  const result = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh } })
  assert.ok(result.warnings.some((w) => w.code === 'external-link-kept'))
  assert.equal(readFileSync(join(external, 'shared.gguf'), 'utf8'), 'user-owned-shared')
  assert.equal(lstatSync(join(dsh, 'neural-mind-models')).isSymbolicLink(), true)
  assert.equal(samePath(resolve(dirname(join(dsh, 'neural-mind-models')), readlinkSync(join(dsh, 'neural-mind-models'))), external), true, '链接仍指向用户原目录')
  assert.equal(result.paths.models, join(dsh, 'neural-mind-models'), '原生模型读写也继续用旧链接，不切向空新目录')
  assert.equal(existsSync(join(home, 'models')), false, '不复制外链内容、不创建假新目录')
  assert.equal(existsSync(home), true)
})

test('文件失败回退跨重启持久：冲突的 SOUL/隐藏范围继续使用旧源，下一轮不静默切向新目标', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const oldHome = join(root, 'home-a')
  put(join(dsh, 'SOUL.md'), 'original-soul-a')
  put(join(dsh, 'neural-mind-hidden.jsonl'), '{"sessionId":"must-stay-hidden","startSeq":1,"endSeq":2}\n')
  const first = await prepareDataHome({ configured: oldHome, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T10:00:00Z') })
  assert.deepEqual(first.warnings, [])
  const newHome = join(root, 'home-b')
  const failed = await prepareDataHome({
    configured: newHome,
    env: { DSH_HOME: dsh },
    now: new Date('2026-12-17T10:05:00Z'),
    ops: { copyFile: () => { throw new Error('simulated transient disk failure') } },
  })
  assert.ok(failed.warnings.some((w) => w.code === 'file-migration-failed'))
  assert.equal(failed.paths.soul, join(oldHome, 'SOUL.md'))
  assert.equal(failed.paths.hidden, join(oldHome, 'neural-mind-hidden.jsonl'))
  // 复制暂时失败后，目标位置又出现用户的不同文件；重试时不能覆盖，也不能忘掉旧源还在服务。
  put(join(newHome, 'SOUL.md'), 'conflicting-preexisting-b-soul')
  put(join(newHome, 'neural-mind-hidden.jsonl'), '{"sessionId":"completely-different","startSeq":9,"endSeq":10}\n')
  const switched = await prepareDataHome({ configured: newHome, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T10:07:00Z') })
  assert.ok(switched.warnings.some((w) => w.code === 'destination-conflict'))
  assert.equal(switched.paths.soul, join(oldHome, 'SOUL.md'))
  assert.equal(switched.paths.hidden, join(oldHome, 'neural-mind-hidden.jsonl'))
  assert.equal(readFileSync(switched.paths.hidden, 'utf8').includes('must-stay-hidden'), true)
  assert.equal(readFileSync(switched.paths.soul, 'utf8'), 'original-soul-a')
  assert.equal(readFileSync(join(oldHome, 'SOUL.md'), 'utf8'), 'original-soul-a', '失败原件仍在旧主目录')
  assert.equal(readFileSync(join(newHome, 'SOUL.md'), 'utf8'), 'conflicting-preexisting-b-soul', '预置冲突不覆盖')
  // 再次启动：不能因为目录链接已经指向 B 就忘掉待处理文件；持续告警并继续用 A 原件。
  const again = await prepareDataHome({ configured: newHome, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T10:10:00Z') })
  assert.ok(again.warnings.some((w) => w.code === 'destination-conflict'))
  assert.equal(again.paths.soul, join(oldHome, 'SOUL.md'))
  assert.equal(again.paths.hidden, join(oldHome, 'neural-mind-hidden.jsonl'))
  assert.equal(again.changed.includes('soul'), false)
  assert.equal(again.changed.includes('hidden'), false)
  assert.equal(again.backupRoot, null, '持续失败不制造新备份或伪成功')
})

test('旧主目录是被链接的普通文件时保留链接作活动路径并跨重启持久，不静默丢失隐藏清单', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'home')
  const linkedTarget = join(root, 'linked-target')
  mkdirSync(linkedTarget, { recursive: true })
  mkdirSync(dsh, { recursive: true })
  // 用目录联接近似“旧位置条目是链接而非普通文件”；实现按 lstat 的 link 类型统一保留，不跟随复制。
  symlinkSync(linkedTarget, join(dsh, 'neural-mind-hidden.jsonl'), process.platform === 'win32' ? 'junction' : 'dir')
  const first = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh } })
  assert.ok(first.warnings.some((w) => w.code === 'source-link-kept'))
  assert.equal(first.paths.hidden, join(dsh, 'neural-mind-hidden.jsonl'))
  assert.equal(lstatSync(first.paths.hidden).isSymbolicLink(), true, '旧链接不被替换成普通文件或移走')
  const second = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh } })
  assert.ok(second.warnings.some((w) => w.code === 'source-link-kept'))
  assert.equal(second.paths.hidden, join(dsh, 'neural-mind-hidden.jsonl'), '第二次启动仍回退同一链接路径')
})

test('所有权标记无法更新时不把已迁好的独立目录降级；活动文件路径继续可用', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'home')
  put(join(dsh, 'SOUL.md'), 'soul-stays')
  put(join(dsh, 'neural-mind-hidden.jsonl'), '{"sessionId":"hidden-stays","startSeq":1,"endSeq":2}\n')
  const first = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh } })
  assert.deepEqual(first.warnings, [])
  // 用同名目录占住标记位置，使下一次状态保存失败；真实目录与文件保持原样。
  rmSync(join(home, '.neural-mind-home.json'))
  mkdirSync(join(home, '.neural-mind-home.json'))
  const again = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh } })
  assert.ok(again.warnings.some((w) => w.code === 'state-persist-failed'))
  assert.equal(again.fallback, false)
  assert.equal(again.dataHome, home, '不能因标记写失败回退到旧 DSH 路径')
  assert.equal(again.paths.soul, join(home, 'SOUL.md'))
  assert.equal(again.paths.hidden, join(home, 'neural-mind-hidden.jsonl'))
  assert.equal(readFileSync(again.paths.soul, 'utf8'), 'soul-stays')
  assert.equal(readFileSync(again.paths.hidden, 'utf8').includes('hidden-stays'), true)
})

test('既有无关文件的非空目录不被接管：拒绝写标记或迁入，旧布局原样继续用', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'my-existing-folder')
  put(join(dsh, 'SOUL.md'), 'old-soul')
  put(join(dsh, 'storages', 'neural_mind', 'memories', 'm.json'), '{"memory":true}')
  put(join(home, 'my-important-doc.txt'), 'do-not-take-over')
  const result = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh } })
  assert.ok(result.warnings.some((w) => w.code === 'data-home-not-empty'))
  assert.equal(result.fallback, true)
  assert.equal(result.dataHome, dsh)
  assert.equal(result.paths.soul, join(dsh, 'SOUL.md'))
  assert.deepEqual(result.changed, [])
  assert.equal(existsSync(join(home, '.neural-mind-home.json')), false, '不在验证归属前写所有权标记')
  assert.deepEqual(readdirSync(home), ['my-important-doc.txt'])
  assert.equal(readFileSync(join(home, 'my-important-doc.txt'), 'utf8'), 'do-not-take-over')
  assert.equal(readFileSync(join(dsh, 'SOUL.md'), 'utf8'), 'old-soul')
})

test('切链后备份暂时失败会持久记账，下次启动重试搬入备份，成功后不再重复告警', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'home')
  put(join(dsh, 'neural-mind-models', 'm.gguf'), 'model')
  for (const name of PLUGIN_STORAGE_DOMAINS) put(join(dsh, 'storages', name, 'data.json'), '{"d":true}')
  let locked = true
  const moveDirToBackup = async (source, backupPath) => {
    if (locked) throw new Error('backup volume busy')
    mkdirSync(dirname(backupPath), { recursive: true })
    renameSync(source, backupPath)
    return backupPath
  }
  const first = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T11:00:00Z'), ops: { moveDirToBackup } })
  assert.ok(first.warnings.some((w) => w.code === 'backup-pending'))
  assert.equal(first.backupRoot, null)
  assert.equal(lstatSync(join(dsh, 'neural-mind-models')).isSymbolicLink(), true)
  assert.equal(readFileSync(join(home, 'models', 'm.gguf'), 'utf8'), 'model')
  const staged = readdirSync(dsh).filter((name) => name.startsWith('neural-mind-models.neural-mind-old-'))
  assert.equal(staged.length, 1, '旧目录暂留在同级原件位置等待备份')
  locked = false
  const second = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T11:05:00Z'), ops: { moveDirToBackup } })
  assert.deepEqual(second.warnings, [])
  assert.deepEqual(second.changed, [])
  assert.equal(existsSync(join(dsh, staged[0])), false, '暂存旧目录已搬入备份')
  assert.equal(readFileSync(join(home, '.migration-backup', '2026-12-17T11-00-00-000Z', 'legacy', 'models', 'm.gguf'), 'utf8'), 'model')
  const marker = JSON.parse(readFileSync(join(home, '.neural-mind-home.json'), 'utf8'))
  assert.deepEqual(marker.pendingBackups, [])
  const third = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T11:10:00Z'), ops: { moveDirToBackup } })
  assert.deepEqual(third.warnings, [])
  assert.equal(existsSync(join(home, '.migration-backup', '2026-12-17T11-10-00-000Z')), false)
})

test('A→B 部分链接失败后再改 C：以最近持久状态为准，仍把 B 中的活动人格和隐藏范围带入 C', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const a = join(root, 'home-a')
  const b = join(root, 'home-b')
  const c = join(root, 'home-c')
  put(join(dsh, 'SOUL.md'), '# soul from dsh\nactive-persona')
  put(join(dsh, 'IDENTITY.md'), 'identity-from-dsh')
  put(join(dsh, 'neural-mind-hidden.jsonl'), '{"sessionId":"hidden-from-dsh","startSeq":1,"endSeq":2}\n')
  put(join(dsh, 'neural-mind.log'), 'log-from-dsh\n')
  put(join(dsh, 'neural-mind-models', 'm.gguf'), 'models-data')
  put(join(dsh, 'neural-mind-runtime', 'index.js'), 'runtime-data')
  for (const name of PLUGIN_STORAGE_DOMAINS) put(join(dsh, 'storages', name, 'row.json'), '{"row":1}')
  const normalLink = (target, at) => symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir')
  const first = await prepareDataHome({ configured: a, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T12:00:00Z'), ops: { makeLink: normalLink } })
  assert.deepEqual(first.warnings, [])
  const failBStorageLink = (target, at) => {
    if (samePath(dirname(dirname(target)), b) || (samePath(dirname(target), join(b, 'storages')))) throw new Error('storage link switch failed')
    return normalLink(target, at)
  }
  const partial = await prepareDataHome({ configured: b, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T12:10:00Z'), ops: { makeLink: failBStorageLink } })
  assert.ok(partial.warnings.some((w) => w.code === 'link-failed'))
  assert.equal(readFileSync(join(b, 'SOUL.md'), 'utf8'), '# soul from dsh\nactive-persona')
  assert.equal(lstatSync(join(dsh, 'storages', 'neural_mind')).isSymbolicLink(), true)
  assert.equal(samePath(resolve(dirname(join(dsh, 'storages', 'neural_mind')), readlinkSync(join(dsh, 'storages', 'neural_mind'))), join(a, 'storages', 'neural_mind')), true, '存储链接仍指 A')
  assert.equal(samePath(resolve(dirname(join(dsh, 'neural-mind-models')), readlinkSync(join(dsh, 'neural-mind-models'))), join(b, 'models')), true, '模型链接已指 B')
  const third = await prepareDataHome({ configured: c, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T12:20:00Z') })
  assert.deepEqual(third.warnings, [])
  assert.equal(readFileSync(join(c, 'SOUL.md'), 'utf8'), '# soul from dsh\nactive-persona')
  assert.equal(readFileSync(join(c, 'IDENTITY.md'), 'utf8'), 'identity-from-dsh')
  assert.equal(readFileSync(join(c, 'neural-mind-hidden.jsonl'), 'utf8').includes('hidden-from-dsh'), true)
  assert.equal(readFileSync(join(c, 'logs', 'neural-mind.log'), 'utf8'), 'log-from-dsh\n')
  assert.equal(readFileSync(join(c, 'models', 'm.gguf'), 'utf8'), 'models-data')
  assert.equal(readFileSync(join(c, 'storages', 'neural_mind', 'row.json'), 'utf8'), '{"row":1}')
  for (const p of ['models', 'runtime', ...PLUGIN_STORAGE_DOMAINS.map((n) => join('storages', n))]) {
    assert.equal(samePath(resolve(dirname(join(dsh, p === 'models' ? 'neural-mind-models' : p === 'runtime' ? 'neural-mind-runtime' : p)), readlinkSync(join(dsh, p === 'models' ? 'neural-mind-models' : p === 'runtime' ? 'neural-mind-runtime' : p))), join(c, p)), true, `${p} 最终指向 C`)
  }
})

test('改回以前用过的旧主目录：不被它的陈旧标记骗住，仍把当前活动主目录的新文件迁回去', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const firstHome = join(root, 'home-first')
  const secondHome = join(root, 'home-second')
  put(join(dsh, 'SOUL.md'), 'soul-version-at-first')
  put(join(dsh, 'IDENTITY.md'), 'identity-version-at-first')
  put(join(dsh, 'neural-mind-hidden.jsonl'), '{"sessionId":"hidden-v1","startSeq":1,"endSeq":2}\n')
  put(join(dsh, 'neural-mind.log'), 'log-v1\n')
  put(join(dsh, 'neural-mind-models', 'm.gguf'), 'model-v1')
  for (const name of PLUGIN_STORAGE_DOMAINS) put(join(dsh, 'storages', name, 'row.json'), '{"v":1}')
  const forward = await prepareDataHome({ configured: firstHome, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T13:00:00Z') })
  assert.deepEqual(forward.warnings, [])
  const toSecond = await prepareDataHome({ configured: secondHome, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T13:05:00Z') })
  assert.deepEqual(toSecond.warnings, [])
  // 第二主目录接手后内容继续变化；第一主目录的旧标记仍指旧路径，但那里已经没有活动副本。
  writeFileSync(join(secondHome, 'SOUL.md'), 'soul-version-at-second-newer')
  writeFileSync(join(secondHome, 'IDENTITY.md'), 'identity-version-at-second-newer')
  writeFileSync(join(secondHome, 'neural-mind-hidden.jsonl'), '{"sessionId":"hidden-v2-current","startSeq":3,"endSeq":4}\n')
  writeFileSync(join(secondHome, 'models', 'm.gguf'), 'model-v2-current')
  const back = await prepareDataHome({ configured: firstHome, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T13:10:00Z') })
  assert.deepEqual(back.warnings, [])
  assert.equal(back.dataHome, firstHome)
  assert.equal(back.paths.soul, join(firstHome, 'SOUL.md'))
  assert.equal(readFileSync(join(firstHome, 'SOUL.md'), 'utf8'), 'soul-version-at-second-newer', '切回旧目录不能启用 H1 的陈旧 SOUL')
  assert.equal(readFileSync(join(firstHome, 'IDENTITY.md'), 'utf8'), 'identity-version-at-second-newer')
  assert.equal(readFileSync(join(firstHome, 'neural-mind-hidden.jsonl'), 'utf8').includes('hidden-v2-current'), true, '必须带走当前隐藏清单')
  assert.equal(readFileSync(join(firstHome, 'neural-mind-hidden.jsonl'), 'utf8').includes('hidden-v1'), false)
  assert.equal(readFileSync(join(firstHome, 'models', 'm.gguf'), 'utf8'), 'model-v2-current')
  assert.equal(JSON.parse(readFileSync(join(firstHome, '.neural-mind-home.json'), 'utf8')).activeFiles.hidden, join(firstHome, 'neural-mind-hidden.jsonl'))
})

test('迁移前状态写不下：在改任何链接或旧文件之前中止，旧布局与隐藏范围保持可用', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'home-unavailable-state')
  put(join(dsh, 'SOUL.md'), 'old-soul-stays')
  put(join(dsh, 'neural-mind-hidden.jsonl'), '{"sessionId":"still-protected","startSeq":1,"endSeq":2}\n')
  put(join(dsh, 'neural-mind-models', 'm.gguf'), 'old-model-stays')
  mkdirSync(home, { recursive: true })
  // 空目录名刚好占住写标记临时件的位置，使迁移前的所有权/状态写入失败；预检把只含空目录视为可用目标。
  mkdirSync(join(home, `.neural-mind-home.json.tmp-${process.pid}`))
  const result = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T13:20:00Z') })
  assert.ok(result.warnings.some((w) => w.code === 'state-persist-failed'))
  assert.ok(result.warnings.some((w) => w.code === 'migration-deferred'))
  assert.equal(result.fallback, true)
  assert.equal(result.dataHome, dsh)
  assert.equal(result.paths.hidden, join(dsh, 'neural-mind-hidden.jsonl'))
  assert.equal(result.hiddenTrusted, true)
  assert.deepEqual(result.changed, [])
  assert.equal(lstatSync(join(dsh, 'neural-mind-models')).isDirectory(), true, '还没切链接')
  assert.equal(readFileSync(join(dsh, 'SOUL.md'), 'utf8'), 'old-soul-stays', 'SOUL 原件没有移动')
  assert.equal(existsSync(join(home, 'SOUL.md')), false, '旧文件没有复制进未准备好接管的主目录')
  assert.equal(existsSync(join(home, 'models')), false)
})

test('迁移成功但最终状态写失败：保守意图保留旧隐藏来源，本次拒绝把不可确认状态当无禁止区间', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'home-final-state-fails')
  put(join(dsh, 'neural-mind-hidden.jsonl'), '{"sessionId":"must-stay-forgotten","startSeq":7,"endSeq":9}\n')
  put(join(dsh, 'SOUL.md'), 'soul')
  put(join(dsh, 'neural-mind-models', 'm.gguf'), 'model')
  const blocker = join(home, `.neural-mind-home.json.tmp-${process.pid}`)
  const result = await prepareDataHome({
    configured: home,
    env: { DSH_HOME: dsh },
    now: new Date('2026-12-17T13:30:00Z'),
    ops: {
      copyDir: (source, target) => {
        // 迁移前基线已经写成；复制期间占住临时标记名，模拟结束保存时磁盘/权限故障。
        if (!existsSync(blocker)) mkdirSync(blocker, { recursive: true })
        cpSync(source, target, { recursive: true, force: false, errorOnExist: true })
      },
    },
  })
  assert.ok(result.warnings.some((w) => w.code === 'state-persist-failed'))
  assert.equal(result.paths.hidden, join(home, 'neural-mind-hidden.jsonl'))
  assert.equal(readFileSync(result.paths.hidden, 'utf8').includes('must-stay-forgotten'), true, '数据副本已经校验并可用')
  assert.equal(result.hiddenTrusted, false)
  assert.match(result.hiddenGuardReason, /最终迁移状态未能持久化/)
  const baselineMarker = JSON.parse(readFileSync(join(home, '.neural-mind-home.json'), 'utf8'))
  assert.equal(baselineMarker.activeFiles.hidden, join(dsh, 'neural-mind-hidden.jsonl'), '磁盘上仍有迁移前保守状态可追溯旧源')
  // 即使传入的清单内容合法，保护阻断也必须优先，不能被当作 0 条或普通可读清单继续提炼。
  const guard = await loadHiddenRanges(result.paths.hidden, { forceBlockedReason: result.hiddenGuardReason })
  assert.equal(guard.blocked, true)
  assert.equal(guard.stats().blocked, true, '不可确认时提炼侧必须看到 blocked，不得按未命中继续')
})

test('待备份原件暂时无法检查不抛错、不清账，也不把已生效独立目录降级；恢复后可继续', async (t) => {
  const root = tempRoot(t)
  const dsh = join(root, 'dsh')
  const home = join(root, 'home')
  put(join(dsh, 'neural-mind-models', 'm.gguf'), 'model')
  const moveDirToBackup = async () => { throw new Error('backup unavailable') }
  const first = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T13:38:00Z'), ops: { moveDirToBackup } })
  assert.ok(first.warnings.some((w) => w.code === 'backup-pending'))
  const markerPath = join(home, '.neural-mind-home.json')
  const marker = JSON.parse(readFileSync(markerPath, 'utf8'))
  assert.equal(marker.pendingBackups.length, 1)
  const validJob = marker.pendingBackups[0]
  marker.pendingBackups[0] = { ...validJob, source: `${root}\u0000bad-path` }
  writeFileSync(markerPath, `${JSON.stringify(marker)}\n`)
  const second = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh }, ops: { moveDirToBackup } })
  assert.equal(second.fallback, false)
  assert.equal(second.dataHome, home)
  assert.ok(second.warnings.some((w) => w.code === 'backup-pending' && w.message.includes('暂时无法检查待备份旧目录')))
  const still = JSON.parse(readFileSync(markerPath, 'utf8'))
  assert.equal(still.pendingBackups[0].source.endsWith('bad-path'), true, '检查异常的待备份任务仍保留，不能静默丢弃')
  marker.pendingBackups[0] = validJob
  writeFileSync(markerPath, `${JSON.stringify(marker)}\n`)
  const third = await prepareDataHome({ configured: home, env: { DSH_HOME: dsh }, now: new Date('2026-12-17T13:40:00Z') })
  assert.deepEqual(third.warnings, [])
  assert.equal(JSON.parse(readFileSync(markerPath, 'utf8')).pendingBackups.length, 0)
  assert.equal(readFileSync(join(validJob.backupPath, 'm.gguf'), 'utf8'), 'model')
})
