#!/usr/bin/env node
/**
 * B3 发布门禁:从真实 npm pack 产物安装到隔离 DSH,并跑对话 E2E。
 * - 不读/不写真实 profile;E2E 自己建临时 DSH_HOME。
 * - 普通 E2E 保持 extract/SOUL 关闭;--default-smoke 额外跑一次开启二者的冒烟。
 * - N1:SDK stdio 长驻 profile,默认批次 6,验证后台提炼真的发生。
 * - 升级 smoke 按 §16.14 **清库契约**验收:上一版写在旧域的记录不迁移(旧目录原样保留、新域 0 条),
 *   候选版自己写的新记忆必须落进新域并在下一轮注入;不再断言"旧记忆还在"。
 * - 打包文件名与内容清单、client bundle 新鲜度由 prepack/npm pack 保证。
 * - 校验和默认**只读比对**：`bench-results/artifacts/SHA256SUMS` 是受控文件，矩阵不覆盖它。
 *   同名行哈希不一致或缺失即失败；只有在确认发布物要登记时由人显式传 `--update-sums` 才写。
 *
 * 用法:node tools/release-matrix.mjs [--keep] [--skip-default-smoke] [--update-sums]
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const REPO = resolve(fileURLToPath(new URL('..', import.meta.url)))
const argv = process.argv.slice(2)
const keep = argv.includes('--keep')
const skipDefaultSmoke = argv.includes('--skip-default-smoke')
const updateSums = argv.includes('--update-sums')
const nodeBin = process.execPath
const nodeDir = dirname(nodeBin)
const npmBin = process.env.NPM_BIN ?? (process.platform === 'win32' ? join(nodeDir, 'npm.cmd') : join(nodeDir, 'npm'))
const env = { ...process.env, PATH: `${nodeDir}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}` }
const tmp = mkdtempSync(join(tmpdir(), 'dsh-memory-release-'))

const fail = (message) => {
  console.error(`\nRELEASE-MATRIX FAILED: ${message}`)
  console.error(`临时目录保留供排查: ${tmp}`)
  process.exit(1)
}

if (!existsSync(npmBin)) fail(`找不到 npm: ${npmBin};可用 NPM_BIN 指定`)
console.log(`宿主 Node: ${nodeBin}`)
console.log(`临时目录: ${tmp}`)

console.log('\n▶ npm pack')
const npmCli = join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
const pack = existsSync(npmCli)
  ? spawnSync(nodeBin, [npmCli, 'pack', '--json', '--pack-destination', tmp], { cwd: REPO, env, encoding: 'utf8' })
  : spawnSync(npmBin, ['pack', '--json', '--pack-destination', tmp], {
    cwd: REPO,
    env,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
if (pack.status !== 0) fail(`npm pack 失败: ${String(pack.stderr ?? '').slice(-1000)}`)
const start = pack.stdout.indexOf('[')
const end = pack.stdout.lastIndexOf(']')
if (start < 0 || end <= start) fail(`npm pack 没有 JSON 输出: ${String(pack.stdout ?? '').slice(-1000)}`)
const packed = JSON.parse(pack.stdout.slice(start, end + 1))
const entry = packed.find((item) => item !== null && typeof item.filename === 'string')
if (entry === undefined) fail(`npm pack 未返回 tarball 名: ${JSON.stringify(packed).slice(0, 500)}`)
const tarballPath = join(tmp, entry.filename)
const files = new Set((entry.files ?? []).map((file) => file.path))
for (const required of ['package.json', 'lib/index.js', 'lib/client.js', 'lib/runtime-manifest.json', 'cordis.patch.yml', 'README.md']) {
  if (!files.has(required)) fail(`打包产物缺文件: ${required}`)
}
console.log(`✓ 打包产物 ${entry.filename} (${files.size} 个文件)`)

const runE2E = (label, extraArgs) => {
  console.log(`\n▶ ${label}`)
  const result = spawnSync(nodeBin, [join(REPO, 'tools/e2e-conversation.mjs'), '--plugin', tarballPath, ...extraArgs], {
    stdio: 'inherit',
    env,
    cwd: REPO,
  })
  if (result.status !== 0) fail(`${label} 失败（退出码 ${String(result.status)}）`)
}

runE2E('对话 E2E（从 tarball 安装）', [])

// B3 升级:固定上一版 → 候选包(本次 npm pack 产物)。按 §16.14 清库契约验收:
// 旧域记录不迁移、旧目录原样保留;候选版写入的新记忆落新域并在下一轮注入。
const previous = process.env.PREVIOUS_TARBALL
  ?? join(REPO, 'bench-results', 'artifacts', 'dsh-plugin-memory-0.5.0-pre-f0ec867.tgz')
if (!existsSync(previous)) fail(`找不到上一版 tarball: ${previous}(可设 PREVIOUS_TARBALL 覆盖)`)
console.log('\n▶ 升级 smoke（上一版 → 候选包，§16.14 清库契约）')
const upgrade = spawnSync(
  nodeBin,
  [join(REPO, 'tools/upgrade-smoke.mjs'), '--previous', previous, '--candidate', tarballPath, '--report', join(tmp, 'upgrade-report.json')],
  { stdio: 'inherit', env, cwd: REPO },
)
if (upgrade.status !== 0) fail(`升级 smoke 失败（退出码 ${String(upgrade.status)}）`)

if (!skipDefaultSmoke) runE2E('默认配置冒烟（extract/SOUL 开启，批次=1）', ['--default-smoke'])

// N1:headless 一次性任务看不到后台提炼,改用 SDK stdio 长驻 profile 做确定性验收。
if (!skipDefaultSmoke) {
  console.log('\n▶ 默认提炼长驻验收（N1：SDK stdio，默认批次=6）')
  const n1 = spawnSync(nodeBin, [join(REPO, 'tools/default-extract-smoke.mjs'), '--plugin', tarballPath, '--report', join(tmp, 'n1-report.json')], {
    stdio: 'inherit',
    env,
    cwd: REPO,
  })
  if (n1.status !== 0) fail(`N1 默认提炼长驻验收失败（退出码 ${String(n1.status)}）`)
}

// 产物校验和必须落盘可查:发布物与校验和只写 bench-results/artifacts/SHA256SUMS。
// 该文件是受控的已发布事实：默认只读比对同名行，绝不覆盖既有登记；
// 只有显式 `--update-sums`（登记新发布物或人工确认更新）才写回。
const tarballBytes = readFileSync(tarballPath)
const sha256 = createHash('sha256').update(tarballBytes).digest('hex').toUpperCase()
const sumsRel = 'bench-results/artifacts/SHA256SUMS'
const sumsPath = join(REPO, 'bench-results', 'artifacts', 'SHA256SUMS')
const line = `${sha256}  ${entry.filename}`
const existing = existsSync(sumsPath)
  ? readFileSync(sumsPath, 'utf8').split(/\r?\n/).map((row) => row.trim()).filter((row) => row !== '')
  : []
const sameName = existing.filter((row) => row.endsWith(`  ${entry.filename}`))
if (updateSums) {
  const kept = existing.filter((row) => !row.endsWith(`  ${entry.filename}`))
  writeFileSync(sumsPath, [...kept, line].sort().join('\n') + '\n', 'utf8')
  console.log(`\n✓ 已用 --update-sums 写入 ${sumsRel}: ${line}`)
} else {
  if (sameName.length === 0) {
    fail(`SHA256SUMS 没有登记 ${entry.filename}（默认只读比对，不写受控文件）。` +
      `确认这是要登记的发布物后，显式运行 \`node tools/release-matrix.mjs --update-sums\`（或由人工更新 ${sumsRel}）再重跑默认门禁。`)
  }
  if (sameName.length > 1) {
    fail(`SHA256SUMS 里 ${entry.filename} 有 ${sameName.length} 行登记（重复）：\n  ${sameName.join('\n  ')}`)
  }
  const recorded = /^([0-9A-Fa-f]{64})\s+\*?(.+)$/.exec(sameName[0])?.[1]?.toUpperCase() ?? ''
  if (recorded !== sha256) {
    fail(`tarball SHA256 与 ${sumsRel} 既有登记不一致（默认只读比对，未写文件）：\n` +
      `  实测 ${sha256}\n  登记 ${recorded || '(无法解析)'}  ${entry.filename}\n` +
      '  已发布校验和不可覆盖；若这是新的发布物，请先升版本号并人工确认后显式传 --update-sums。')
  }
  console.log(`\n✓ tarball SHA256 与 ${sumsRel} 既有登记一致（只读比对，未写文件）: ${sha256}`)
}

const report = {
  generatedAt: new Date().toISOString(),
  tarball: entry.filename,
  sha256,
  sumsUpdated: updateSums,
  previous,
  files: [...files].sort(),
  node: process.version,
  platform: process.platform,
  upgrade: true,
  defaultSmoke: !skipDefaultSmoke,
  defaultExtract: !skipDefaultSmoke,
}
writeFileSync(join(tmp, 'release-matrix.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
console.log(`\n${JSON.stringify(report, null, 2)}`)
if (!keep) rmSync(tmp, { recursive: true, force: true })
else console.log(`保留临时目录: ${tmp}`)
console.log('\nRELEASE-MATRIX PASS')
