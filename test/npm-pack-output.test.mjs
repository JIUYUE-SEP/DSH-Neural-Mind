import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseNpmPackJson } from '../tools/lib/npm-pack.mjs'

function entry(filename) {
  return {
    id: 'neural-mind@0.1.3',
    name: 'neural-mind',
    version: '0.1.3',
    filename,
    files: [{ path: 'lib/index.js' }],
  }
}

test('parseNpmPackJson: npm 12 对象输出并跳过 prepack 日志', () => {
  const out = '客户端 bundle 是最新的(690892 字节)\n'
    + JSON.stringify({ 'neural-mind': entry('neural-mind-0.1.3.tgz') }, null, 2)
    + '\npostpack done\n'
  const entries = parseNpmPackJson(out)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].filename, 'neural-mind-0.1.3.tgz')
})

test('parseNpmPackJson: npm 10 数组输出与日志中的方括号不干扰', () => {
  const out = '[prepack] bundle ok\n'
    + JSON.stringify([{ ...entry('neural-mind-0.1.3.tgz'), files: [{ path: 'a[b].js' }] }])
  const entries = parseNpmPackJson(out)
  assert.equal(entries[0].filename, 'neural-mind-0.1.3.tgz')
})

test('parseNpmPackJson: 紧贴无换行日志与冒充的日志 JSON 不误判', () => {
  const out = 'prepack log ok'
    + '{"log":{"filename":"decoy.tgz"}}\n'
    + JSON.stringify([entry('real.tgz')])
  const entries = parseNpmPackJson(out)
  assert.deepEqual(entries.map((item) => item.filename), ['real.tgz'])
})

test('parseNpmPackJson: 没有合法打包 JSON 时明确报错', () => {
  assert.throws(() => parseNpmPackJson('npm notice run prepack\n[not-json]\n'), /npm pack --json 没有返回合法 JSON/)
  assert.throws(() => parseNpmPackJson('{"other":{"filename":42}}'), /npm pack --json 没有返回合法 JSON/)
  assert.throws(() => parseNpmPackJson('{"log":{"filename":"decoy.tgz"}}'), /npm pack --json 没有返回合法 JSON/)
})
