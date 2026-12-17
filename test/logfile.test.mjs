/**
 * 运行日志落地(0.7.0,§13):
 *  - 一行写进文件、读回来是原文(不二次格式化);
 *  - 超过单文件上限轮转成 `.1`,当前文件只留新行;
 *  - `wrapLogger` 只多写 info/warn/error,其余方法与属性原样透传;
 *  - 默认路径 = `${DSH_HOME}/neural-mind.log`,单文件上限 2 MB。
 *
 * 这些用例不 boot 插件,直接测落地器本身;插件级接线(log 动作 / 启动失败留现场)
 * 由 test/visibility.test.mjs 覆盖。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { createLogSink, logPathOf, LOG_MAX_BYTES, wrapLogger } from '../lib/logfile.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'neural-mind-log-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('日志落地:写一行就能从文件读到原文,不做额外格式化', async () => {
  await withTempDir(async (dir) => {
    const path = join(dir, 'neural-mind.log')
    const sink = createLogSink({ path })
    sink.write('memory: 启动失败: legacy locked')
    assert.equal(await readFile(path, 'utf8'), 'memory: 启动失败: legacy locked\n', '文件里就是调用点写好的那一句')
    assert.deepEqual(sink.read(80), ['memory: 启动失败: legacy locked'], 'read() 按行返回原文')

    // 文件不存在时读回空数组(页面显示"暂无日志",不抛)
    const missing = createLogSink({ path: join(dir, 'nope.log') })
    assert.deepEqual(missing.read(80), [])
  })
})

test('日志落地:超过上限轮转成 .1,当前文件只留新行', async () => {
  await withTempDir(async (dir) => {
    const path = join(dir, 'neural-mind.log')
    const sink = createLogSink({ path, limitBytes: 120 })
    const first = 'a'.repeat(60)
    const second = 'b'.repeat(60)
    sink.write(first)
    sink.write(second)

    assert.equal(await readFile(path, 'utf8'), second + '\n', '轮转后当前文件只有新行')
    assert.equal(await readFile(path + '.1', 'utf8'), first + '\n', '旧行进了 .1')
    assert.deepEqual(sink.read(10), [second], 'read() 只读当前文件')

    // 再满一次:.1 被覆盖(只保留最近一代),当前文件继续从新行开始
    const third = 'c'.repeat(60)
    sink.write(third)
    assert.equal(await readFile(path, 'utf8'), third + '\n')
    assert.equal(await readFile(path + '.1', 'utf8'), second + '\n', '.1 只保留上一代')
  })
})

test('日志落地:默认单文件上限 2 MB、默认在独立数据目录，显式 legacy 保留旧路径', () => {
  assert.equal(LOG_MAX_BYTES, 2 * 1024 * 1024, '需求口径:单文件上限 2 MB')
  const sink = createLogSink({ path: join('x', 'neural-mind.log') })
  assert.equal(sink.limitBytes, LOG_MAX_BYTES, '未显式传上限时用 2 MB')
  assert.equal(logPathOf({ DSH_HOME: join('A:', 'dsh-home') }), join(homedir(), '.dsh-neural-mind', 'logs', 'neural-mind.log'), '默认独立目录的 logs 子目录')
  assert.equal(logPathOf({ DSH_HOME: join('A:', 'dsh-home') }, join('A:', 'dsh-home')), join('A:', 'dsh-home', 'neural-mind.log'), 'legacy 数据目录保留旧文件名')
})

test('日志落地:enabled=false 时完全不写(测试进程默认,不污染真实 DSH_HOME)', async () => {
  await withTempDir(async (dir) => {
    const path = join(dir, 'neural-mind.log')
    const sink = createLogSink({ path, enabled: false })
    sink.write('memory: 不应落盘')
    assert.equal(existsSync(path), false, '关闭时连文件都不创建')
    assert.deepEqual(sink.read(80), [])
  })
})

test('wrapLogger:info/warn/error 抄一份原文进文件,debug 不落,其余透传', () => {
  const innerCalls = []
  const sinkWrites = []
  const inner = {
    tag: 'host-logger',
    info: (message) => innerCalls.push(['info', message]),
    warn: (message) => innerCalls.push(['warn', message]),
    error: (message) => innerCalls.push(['error', message]),
    debug: (message) => innerCalls.push(['debug', message]),
    child: () => inner,
  }
  const logger = wrapLogger(inner, { write: (message) => sinkWrites.push(message) })

  logger.info('memory: 一条')
  logger.warn('memory: 两条')
  logger.error('memory: 三条')
  logger.debug('memory: 调试不落盘')

  assert.deepEqual(sinkWrites, ['memory: 一条', 'memory: 两条', 'memory: 三条'], '只落 info/warn/error,且是原文')
  assert.equal(innerCalls.length, 4, '宿主 logger 照常收到全部四级')
  assert.equal(logger.tag, 'host-logger', '非函数属性透传')
  assert.equal(typeof logger.child, 'function', '其余方法仍可调用')
})
