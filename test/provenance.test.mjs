/** 来源档位(历史兼容):只保留通用 source / confirmedByUser 的只读展示判定。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sourceTier } from '../lib/provenance.js'

test('R13b:来源档位——界面确认优先,旧数据 unknown 单独一档', () => {
  assert.equal(sourceTier({ source: 'user' }), 'user')
  assert.equal(sourceTier({ source: 'assistant' }), 'assistant')
  assert.equal(sourceTier({ source: 'unknown' }), 'unknown')
  assert.equal(sourceTier({ source: 'user', confirmedByUser: true }), 'confirmed', '界面确认优先于 source')
  assert.equal(sourceTier({ source: 'code' }), 'code')
  assert.equal(sourceTier({}), 'assistant')
  assert.equal(sourceTier({ source: '' }), 'assistant', '空来源按默认档位显示')
  assert.equal(sourceTier(undefined), 'assistant', '缺记录不抛错')
})
