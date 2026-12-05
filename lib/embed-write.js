/**
 * 向量回写(写路径的最后一步):把某个模型那一组向量写进记录,并在落盘成功后同步内存语料。
 *
 * 这套动作原来在三个地方各写一遍:
 *   - `lib/util.js` 的 `embedAfterWrite`(写入后补嵌,记忆 / 热缓冲共用)
 *   - `lib/hotbuffer.js` 的 `writeTurn`(L0 落盘后补嵌)
 *   - `lib/embed.js` 的 `createReembedder`(换模型重嵌入的写回)
 *
 * 漏改一处的后果都一样:记忆落盘了却没有向量,而检索是**纯向量单路**(§5),等于永远搜不到。
 * 抽到这里之后,"更新哪张表、按模型写哪一组、记录已删除时不 upsert"只有一份实现。
 *
 * 失败口径与三处原写法逐字一致:`update` 走 `bestEffort`(记录可能已被并发删除,或存储正在
 * 关闭),失败即静默、由重嵌入兜底。不要在这里改成抛错或新增日志——那会把"尽力而为"变成
 * 用户可见故障。
 */
import { setVectors } from './schema.js'
import { bestEffort, fireAndForget, nowIso } from './util.js'

/**
 * 写一个模型的那一组向量;默认落盘成功后立刻同步语料。
 *
 * `table` 与 `ref` 都是调用方已经持有的东西(不在这里按 id 猜表):
 *   - `ref === 'hot'` 同步走 `search.upsertHot`,其余走 `search.upsertMemory`;
 *   - `table` 缺省时按 `ref` 从 `store` 取(`store.memories` / `store.hotbuffer`)。
 *
 * `sync: false` 只写盘、不同步语料:重嵌入要等一条记录的**所有**后端都写完再同步一次
 * (多后端逐路写,中间态不该进语料);此时由调用方在收尾处调 `syncCorpus()`。
 *
 * @param deps { store, search, table, ref, id, model, chunks, logger?, sync? }
 * @returns 更新后的记录;记录已删除 / 更新失败返回 undefined(此时**不**同步语料)
 */
export async function persistVectors({ store, search, table, ref, id, model, chunks, logger, sync = true }) {
  // 三处原实现都不在 update 失败时留日志(见 util.js 的 bestEffort 纪律)。保留形参只为
  // 调用形状统一,这里刻意不产生任何新日志。
  void logger
  const target = table ?? (ref === 'hot' ? store.hotbuffer : store.memories)
  const updated = await bestEffort(target.update(id, (cur) => setVectors(cur, model, chunks, nowIso())))
  if (updated === undefined) return undefined
  if (sync) syncCorpus({ search, ref, record: updated })
  return updated
}

/**
 * 落盘成功后同步内存语料:hot → `upsertHot`(它自己会处理 digested/hidden),其余 → `upsertMemory`。
 *
 * 单独导出是因为重嵌入要"一条记录的所有后端写完再同步一次";口径与 `persistVectors`
 * 内部调用的是同一份,别在调用方另写一遍 if/else。
 */
export function syncCorpus({ search, ref, record }) {
  if (ref === 'hot') search.upsertHot(record)
  else search.upsertMemory(record)
}

/**
 * 写入后补 embedding(§5):available() 探测 → embedChunksFor → 回填 `vectors[当前模型]` 并同步内存语料。
 * 失败口径与原内联写法一致:embed 失败静默(重嵌入兜底),update 走 bestEffort(记录可能已并发删除)。
 * 抽取自 extract/tools 两处逐字重复(D2)——漏改一处会让该路径写入的记忆不带向量、
 * 在纯向量单路下**永远搜不到**(2026-11-24 起没有关键词路兜底)。
 *
 * 写的是按模型分组的向量(0.7.0):只覆盖当前模型那一组,别的模型已有的向量原样保留
 * ——换模型重嵌不该把旧模型的向量抹掉,换回去还要用。
 *
 * 为什么要按工作区分类:隐私工作区的正文**不得发往外部端点**,而公开工作区在双后端
 * 配置下要**两套都存**(内置 + 外部),否则隐私工作区查不到这些记录的本地向量。
 * 所以这里不再自己判断"跳过隐私",而是把工作区交给路由,由 `embedChunksFor` 决定
 * 该嵌哪几路——判断只有一处,漏过滤的机会就少一处。
 */
export async function embedAfterWrite({ embedder, store, search, logger }, record, content, label) {
  if (record.hidden === true || record.status === 'archived') return
  fireAndForget(
    (async () => {
      if (!(await embedder.available())) return
      // 写入必须带工作区:隐私工作区的正文只该进内置那一路。路由的 `embedChunksFor()`
      // 是唯一入口——旧的单路 `embedChunks(text)` 已删除,漏传工作区无法调用(C2)。
      const targets = await embedder.embedChunksFor(record.workspaceId, content)
      for (const target of targets) {
        if (target?.chunks === undefined || typeof target.model !== 'string' || target.model === '') continue
        await persistVectors({
          store,
          search,
          table: store.memories,
          ref: 'mem',
          id: record.id,
          model: target.model,
          chunks: target.chunks,
          logger,
        })
      }
    })(),
    logger,
    label,
  )
}
