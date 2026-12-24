import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runFrozenEval } from '../tools/eval-frozen.mjs'

test('frozen 评估集:唯一重排门槛下检索/注入同口径,v1 夹具仍可回归,闲聊负例零注入、隐私零泄漏', async () => {
  // ── 主口径:frozen-v2(215 记忆 + 20 L0,37 正例 / 13 负例)────────────────
  //
  // 2026-12-21 单一语义路径:embedding 粗召回 → 重排 → 重排分唯一门槛 0.001。
  // 报告仍输出 retrieval(recall)与 metrics(inject)两份,但不存在第二套余弦门槛;
  // 离线词面替身只证明管线能跑通,重排模型替身给"仅词面撞车"的候选零分。
  // 旧事件退役后,冻结夹具里的历史 fact/lesson 行在 loadFrozen() 统一映射为现行 note 形状
  // (正文/时间/工作区/隐私标记不变,旧 staged 映射为 active 保留正例目标);夹具文件本身不改写。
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

  // ── 重排唯一门槛:闲聊负例零注入;词面困难负例允许少量 ─────────────────
  assert.equal(first.metrics.chitChatNegativeInjected, 0, `闲聊负例被注入: ${first.metrics.chitChatNegativeInjected}`)
  assert.ok(first.metrics.hardNegativeInjected <= 2, `困难负例注入过多: ${first.metrics.hardNegativeInjected}`)
  assert.equal(first.metrics.negativeInjected, first.metrics.hardNegativeInjected, '全部负例注入只来自困难负例')
  // 单一门槛下 recall 与 inject 的同一批命中度量必须一致(不再有"注入比检索更窄"的第二套门槛)。
  for (const key of ['positiveQueries', 'recallAt1', 'recallAt5', 'mrr', 'negativeInjected', 'avgItemsPositive', 'relationCandidateRecall']) {
    assert.deepEqual(first.metrics[key], first.retrieval[key], `单一门槛下 retrieval 与 metrics 的 ${key} 必须一致`)
  }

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

  // ── 历史基线:frozen-v1 夹具保留冻结,不随本次默认值改动重写 ───────────────────
  const legacy = await runFrozenEval({ dataset: 'frozen-v1' })
  assert.equal(legacy.dataset, 'frozen-v1')
  assert.equal(legacy.pool.memories, 15)
  // v1 是 2026-10-26 的 15 条历史快照,现按 note 形状加载(旧事件/未决/暂存生命周期已退役)。
  // 现行实测:R@1 0.75 / R@5 0.875 / MRR 0.813 / relationCandidateRecall 1.0;
  // 阈值 >=0.70 只作历史回归护栏(不再把旧事件/暂存加权口径当成现行期望)。
  assert.ok(legacy.retrieval.recallAt5 >= 0.7, `v1 检索 R@5 过低: ${legacy.retrieval.recallAt5}`)
  // 旧余弦门槛撤掉后,v1 的词面替身负例不再被第二套线挡住;这只是离线夹具数字,不是线上准入结论。
  assert.equal(legacy.metrics.negativeInjected, 5)
  assert.deepEqual(legacy.metrics.negativeQueries, legacy.retrieval.negativeQueries)
  assert.ok(legacy.retrieval.relationCandidateRecall >= 0.5, `v1 关系候选召回过低: ${legacy.retrieval.relationCandidateRecall}`)
})
