import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withMemoryWrite } from '../lib/dedupe.js'
import { normalizeContent } from '../lib/text.js'

/**
 * lib/dedupe.js 现在只保留进程内串行写队列 `withMemoryWrite`。
 * 旧式事件/未决的精确查重与印证已随旧通道退役;这里顺带保留仍导出的文本规范化回归。
 */
test('normalizeContent:只折叠 Unicode/空白,不删否定词、不改大小写', () => {
  assert.equal(normalizeContent('  项目\tA  '), '项目 A')
  assert.equal(normalizeContent('不要用 pnpm'), '不要用 pnpm')
  assert.notEqual(normalizeContent('Use pnpm'), normalizeContent('use pnpm'))
})

test('withMemoryWrite 写队列串行:两个查重+写入不会并发进入临界区', async () => {
  const order = []
  const first = withMemoryWrite(async () => {
    order.push('a-start')
    await new Promise((resolve) => setTimeout(resolve, 20))
    order.push('a-end')
  })
  const second = withMemoryWrite(async () => {
    order.push('b-start')
    order.push('b-end')
  })
  await Promise.all([first, second])
  assert.deepEqual(order, ['a-start', 'a-end', 'b-start', 'b-end'])

  // 前一个临界区抛错也必须释放队列,不能把后续写入永久卡死。
  await assert.rejects(withMemoryWrite(async () => { throw new Error('boom') }), /boom/)
  const after = await withMemoryWrite(async () => {
    order.push('c')
    return 'ok'
  })
  assert.equal(after, 'ok')
  assert.equal(order.at(-1), 'c', '失败后的下一次写入照常执行')
})
