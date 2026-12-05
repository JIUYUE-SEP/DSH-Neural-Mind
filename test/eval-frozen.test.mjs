import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runFrozenEval } from '../tools/eval-frozen.mjs'

test('frozen 评估集:v2 检索口径 + 注入口径分开报,v1 历史基线冻结,准入挡闲聊、隐私零泄漏', async () => {
  // ── 主口径:frozen-v2(215 记忆 + 20 L0,37 正例 / 13 负例)────────────────
  //
  // 2026-11-24 起检索是**纯向量单路**,`runFrozenEval` 把两件事分开报:
  //   - `retrieval` = purpose:'recall'(不过注入闸门)→ 向量路找不找得到;
  //   - `metrics`   = purpose:'inject'(含闸门 soloCos)→ 真正会进上下文的东西。
  // 两套指标必须都能断言:只压注入口径会把"闸门参数"当成"检索质量"来考。
  //
  // 注意本夹具的"向量"是离线词袋哈希替身(`vectorOf`,tokenize 落桶),**量不了语义**。
  // 所以这里的门槛只证明"管线没坏",不是召回质量;质量必须用真 embedder 端点重测。
  const first = await runFrozenEval()
  // 评估集自带固定基准时间:把系统时钟往后拨一年再跑一次,逐条结果必须不变。
  // 旧写法是"同一时钟连跑两次",只能发现同进程内的随机性,发现不了结果随运行日期漂移。
  const realNow = Date.now
  const shiftedEval = async (options) => {
    try {
      Date.now = () => realNow() + 365 * 86_400_000
      return await runFrozenEval(options)
    } finally {
      Date.now = realNow
    }
  }
  const second = await shiftedEval()
  assert.equal(first.dataset, 'frozen-v2')
  // 评估口径对齐真实模型维度:确定性假向量 ≥1024 维(bge-m3 / qwen3-embedding 都是 1024);
  // 注意:插件本身不限定维度,真实端点返回多少维就存多少,这里只约束离线评估的假向量。
  assert.equal(first.vector.dim >= 1024, true, `评估向量维度过低: ${first.vector.dim}`)
  assert.ok(first.pool.memories >= 200, `池子太小: ${first.pool.memories}`)
  assert.ok(first.pool.hot >= 10, `L0 太少: ${first.pool.hot}`)
  // 替身身份必须写在报告里,否则读数字的人会把它当成语义向量。
  assert.match(String(first.vector.note ?? ''), /词袋|替身/, '`vector.note` 必须说明这是离线词袋替身')

  // ── 检索口径:向量路本身的召回(不受注入闸门影响)────────────────────────
  assert.ok(first.retrieval.recallAt5 >= 0.95, `检索 R@5 过低: ${first.retrieval.recallAt5}`)
  assert.ok(first.retrieval.recallAt1 >= 0.8, `检索 R@1 过低: ${first.retrieval.recallAt1}`)
  assert.ok(first.retrieval.relationCandidateRecall >= 0.2, `关系候选召回过低: ${first.retrieval.relationCandidateRecall}`)

  // ── 注入口径:闸门真的在拦(2026-11-07 用户反馈"注入过多 + 错误注入")──────
  // 闲聊类负例必须零注入;困难负例(池里没有目标、但词面沾边)允许少量。
  assert.equal(first.metrics.chitChatNegativeInjected, 0, `闲聊负例被注入: ${first.metrics.chitChatNegativeInjected}`)
  assert.ok(first.metrics.hardNegativeInjected <= 2, `困难负例注入过多: ${first.metrics.hardNegativeInjected}`)
  assert.equal(first.metrics.negativeInjected, 0, `负例仍被注入: ${first.metrics.negativeInjected}`)
  // 注入口径必须比检索口径更窄——完全相同说明闸门没生效(或两套口径跑成了同一条路径)。
  assert.notDeepEqual(first.metrics, first.retrieval, '注入口径与检索口径不该一模一样(否则闸门没生效)')
  assert.ok(first.metrics.avgItemsPositive < first.retrieval.avgItemsPositive,
    `注入条数(${first.metrics.avgItemsPositive})应少于检索条数(${first.retrieval.avgItemsPositive})`)

  // 评估集自带固定基准时间:结果不得随运行日期漂移(换时钟后逐条一致,含时间衰减)
  assert.deepEqual(first.queries, second.queries, '结果不该随运行日期漂移')
  assert.deepEqual(first.relations, second.relations, '关系候选也不该随运行日期漂移')
  // 隐私:private/sensitive/hidden 记录不得从任何口径里出现(注入与检索都查)
  for (const id of first.queries.flatMap((row) => [...row.ids, ...row.candidateIds])) {
    assert.equal(/^m_(private|sensitive|hidden)_/.test(id), false, `隐私记录不得出现: ${id}`)
  }

  // ── 2026-11-24 裁决:纯向量单路,旧的 lane 分组不得复活 ────────────────────
  assert.equal(first.lanes, undefined, '不应再输出 lane 分组')
  assert.equal(first.lane, undefined, '不应再有 lane 字段')
  await assert.rejects(() => runFrozenEval({ lane: 'bm25' }), /不接收 lane|未知/, '旧 lane 参数不得再被静默接受')

  // ── 历史基线:frozen-v1 保留冻结,不随本次默认值改动重写(数字是 2026-10-26 快照口径)──
  const legacy = await runFrozenEval({ dataset: 'frozen-v1' })
  assert.equal(legacy.dataset, 'frozen-v1')
  assert.equal(legacy.pool.memories, 15)
  // v1 是 2026-10-26 的 15 条历史快照。2026-12-03 §16.3.1(B2)删掉 `importance` 的衰减豁免后,
  // 有一条高重要度记录不再白拿时间分,其中一个查询掉出 top-5:R@5 由 0.80 降到 **0.75**(实测)。
  // 这是设计变更带来的口径变化,不是回退;阈值随之下调到 0.70,数字与原因记在这里。
  assert.ok(legacy.retrieval.recallAt5 >= 0.7, `v1 检索 R@5 过低: ${legacy.retrieval.recallAt5}`)
  assert.ok(legacy.metrics.negativeInjected <= 1, `v1 负例注入过多: ${legacy.metrics.negativeInjected}`)
  assert.ok(legacy.retrieval.relationCandidateRecall >= 0.5, `v1 关系候选召回过低: ${legacy.retrieval.relationCandidateRecall}`)
})
