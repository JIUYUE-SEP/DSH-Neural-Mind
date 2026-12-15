#!/usr/bin/env node
/**
 * run-unit-tests.mjs —— 逐个测试文件跑单测(每个文件一个子进程,`--test-isolation=none`)。
 *
 * 为什么需要它:`npm test` 的 `node --test test/*.test.mjs` 一次拉起全部文件;某个文件里
 * 有挂起的句柄/未完成的 Promise 时,整轮会被拖死且看不出卡在哪个文件。这里逐文件 spawn,
 * 失败立即汇总报告(保留原始退出码),并在开头先校验受控 bundle 是否与源码一致(只读)。
 *
 * 用法:npm run test:unit:files(等价 node tools/run-unit-tests.mjs)
 * 退出码:0 = 全部文件通过;1 = 有文件失败;2 = bundle 校验失败。
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const nodeBin = process.execPath

// 先做只读 bundle 新鲜度检查(与 pretest / prepack 同一道门禁)。
const buildCheck = spawnSync(nodeBin, [join(ROOT, 'tools', 'build-client.mjs'), '--check'], {
  cwd: ROOT, encoding: 'utf8', timeout: 60_000,
})
if (buildCheck.status !== 0) {
  process.stdout.write(buildCheck.stdout ?? '')
  process.stderr.write(buildCheck.stderr ?? '')
  console.error('\n✗ lib/client.js 与 lib/client/** 源码不一致:请先运行 node tools/build-client.mjs(仅改源码时)')
  process.exit(buildCheck.status ?? 2)
}

const testDir = join(ROOT, 'test')
const files = readdirSync(testDir)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()

const totals = { tests: 0, pass: 0, fail: 0, skipped: 0 }
const failures = []
const unreadable = []
const started = Date.now()

for (const name of files) {
  const fileStart = Date.now()
  const result = spawnSync(
    nodeBin,
    ['--test', '--test-isolation=none', '--test-timeout=120000', join(testDir, name)],
    { cwd: ROOT, encoding: 'utf8', timeout: 180_000, maxBuffer: 32 * 1024 * 1024 },
  )
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  const num = (label) => {
    const match = new RegExp(`^ℹ ${label} (\\d+)\\s*$`, 'm').exec(output)
    return match === null ? undefined : Number(match[1])
  }
  // Node 的 TAP 摘要:`ℹ tests N` / `ℹ pass N` / `ℹ fail N` / `ℹ skipped N`。
  const counts = { tests: num('tests'), pass: num('pass'), fail: num('fail'), skipped: num('skipped') }
  if (counts.tests === undefined) {
    // 子进程超时 / 崩溃 / 无摘要:算失败并保留尾巴。
    failures.push({ name, status: result.status, signal: result.signal, tail: output.slice(-1800) })
    unreadable.push(name)
    console.error(`✗ ${name} (${((Date.now() - fileStart) / 1000).toFixed(1)}s) 无测试摘要 status=${String(result.status)} signal=${String(result.signal)}`)
    continue
  }
  totals.tests += counts.tests
  totals.pass += counts.pass ?? 0
  totals.fail += counts.fail ?? 0
  totals.skipped += counts.skipped ?? 0
  const ok = result.status === 0 && (counts.fail ?? 0) === 0
  console.log(`${ok ? '✓' : '✗'} ${name} tests=${counts.tests} pass=${counts.pass} fail=${counts.fail ?? 0} skipped=${counts.skipped ?? 0} (${((Date.now() - fileStart) / 1000).toFixed(1)}s)`)
  if (!ok) failures.push({ name, status: result.status, signal: result.signal, tail: output.slice(-2500) })
}

console.log(`\n文件 ${files.length} 个,用时 ${((Date.now() - started) / 1000).toFixed(1)}s`)
console.log(`汇总(tests 声明):tests=${totals.tests} pass=${totals.pass} fail=${totals.fail} skipped=${totals.skipped}`)
if (failures.length > 0) {
  console.error(`\n✗ ${failures.length} 个文件失败:`)
  for (const failure of failures) {
    console.error(`\n──── ${failure.name} (status=${String(failure.status)} signal=${String(failure.signal)}) ────\n${failure.tail}`)
  }
  process.exit(1)
}
console.log('✓ 全部测试文件通过')
