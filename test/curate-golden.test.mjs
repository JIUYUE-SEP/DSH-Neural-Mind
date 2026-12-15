/**
 * 主题 id 的黄金向量(2026-12-16)。
 *
 * 为什么单钉这一组:`topicIdOf(workspaceId, name)` 生成的是**落盘记录的主键**
 * (`topics` 域记录的 id)。旧测试全部用 `topicIdOf(...)` 现算期望值——哈希输入被改、
 * workspaceId 被丢掉、规范化规则漂移时测试照样全绿,但用户盘上已有的主题归并结果
 * 会全部对不上号(升级后概览被重建、旧记录成孤儿)。所以这里用**字面量**钉死:
 * 固定输入 → `t_<16 位十六进制>`。这些值来自已发布的哈希规则,除带迁移的存储升级外不得改。
 *
 * 若将来有意修改哈希/规范化规则:必须同时提供旧 id → 新 id 的迁移,并同步更新本文件。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { topicIdOf } from '../lib/curate-digest.js'

/** 字面黄金表:期望值**不是**调用被测函数算出来的。 */
const GOLDEN = [
  [['/repo/a', '检索'], 't_a504ac82c87cf37f'],
  [['/repo/a', '归档'], 't_fdfd6b9be1014218'],
  [['/repo/b', '检索'], 't_6d36f699bfb642c7'],
  [['', '检索'], 't_d77262050a402f0a'],
  [['/repo/a', 'ＡＢＣ'], 't_81a5d1c3da01ed58'],
  [['/repo/a', 'abc'], 't_81a5d1c3da01ed58'],
  [['/repo/a', ' 检索 '], 't_a504ac82c87cf37f'],
]

test('topicIdOf 黄金向量:固定输入产出字面 id(改哈希 / 丢 workspaceId / 改规范化都会红)', () => {
  for (const [[workspaceId, name], expected] of GOLDEN) {
    assert.equal(
      topicIdOf(workspaceId, name),
      expected,
      `topicIdOf(${JSON.stringify(workspaceId)}, ${JSON.stringify(name)}) 的字面 id 变了——已落盘的 topic 主键会失联;必须配迁移`,
    )
  }
})

test('topicIdOf:workspaceId 参与哈希(同主题名在不同工作区是两个主题,不得相同)', () => {
  // 反例:哈希里漏掉 workspaceId → 下面两条会相等。字面值同时防止两处一起漂。
  assert.equal(topicIdOf('/repo/a', '检索'), 't_a504ac82c87cf37f')
  assert.equal(topicIdOf('/repo/b', '检索'), 't_6d36f699bfb642c7')
  assert.notEqual(topicIdOf('/repo/a', '检索'), topicIdOf('/repo/b', '检索'))
})

test('topicIdOf:格式 = t_ + 16 位小写十六进制;空 / 缺省 workspaceId 稳定', () => {
  const ids = [
    ...GOLDEN.map(([[workspaceId, name]]) => topicIdOf(workspaceId, name)),
    topicIdOf(undefined, '检索'),
    topicIdOf(null, '检索'),
  ]
  for (const id of ids) {
    assert.match(id, /^t_[0-9a-f]{16}$/, `id 格式变了: ${id}`)
  }
  // 空串 / undefined / null 的 workspaceId 同属「无工作区」,生成同一个字面 id。
  assert.equal(topicIdOf(undefined, '检索'), 't_d77262050a402f0a')
  assert.equal(topicIdOf(null, '检索'), 't_d77262050a402f0a')
  assert.equal(topicIdOf('', '检索'), 't_d77262050a402f0a')
})
