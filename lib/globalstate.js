/**
 * `store.global` 的串行读改写(0.7.0 复审)。
 *
 * 宿主的 `store.global` 是「读已提交内存值 / 写排队落盘」的语义:
 *  - `get()` 只返回**已提交**的值——`set()` 还在写链上排队(落盘 + fsync + rename,实测中位 5.45ms)时,
 *    读到的仍是上一份;
 *  - `set()` 自己按调用顺序串行落盘,成功后才改内存。
 *
 * 于是 `get() → {...state, 字段} → set()` 这种写法有个隐蔽的竞态:两处同时读改写时,
 * 第二处读到的 base 里没有第一处刚写的字段,它的 `set` 又排在第一笔之后整份提交——
 * 后写把先写**整份覆盖**。丢的是注入标注、工作区登记、sourceRemapVersion(后者重启后重扫,幂等,
 * 前两者是真丢数据),而且全程没有报错。
 *
 * 这里把「读 + 改 + 写」整体放进同一条 Promise 链:前一笔记提交(它的 set 已 resolve)后,
 * 后一笔才 `get()`。两笔交错时,后一笔读到的是包含前一笔结果的新值。
 *
 * **关键一**:`get()` 必须在链槽内执行。在链外先读再排队等 set,读到的是排队前那一刻的快照,
 * 中间别人写进来的字段照样会被这份旧快照覆盖——那就等于没修。
 *
 * **关键二**:链必须**按 global 槽共享**(下面的 WeakMap),不能每个调用方各建一条。
 * 标注(`lib/feedback.js`)与工作区登记(`lib/workspace.js`)是两个模块、各自建 writer;
 * 各拿一条链的话,它们之间照样交错——那正是这个 bug 的主要现场。
 *
 * 用法:
 * ```js
 * const { updateGlobal } = createGlobalWriter(store)
 * await updateGlobal((base) => ({ ...base, seenWorkspaces: next }))
 * ```
 * `mutate` 收到的是**已被提交**的完整 global 值(盘上没有记录时为 `{}`),要返回下一份完整值;
 * 也可以返回 Promise。`updateGlobal` 返回本笔的 Promise:set 成功即 resolve,失败即 reject
 * ——失败怎么报由调用方决定(标注/工作区记录都是"不影响主流程",各自记一行日志)。
 */

/** 每个 global 槽(`store.global`)一份写链:同一份持久化状态的所有写者共用一条链。 */
const writers = new WeakMap()

/**
 * 取(或建)某个 store 的 global 写者。
 * 同一个 `store.global` 拿到的是同一个 writer,于是 feedback / workspace / 调用方共享同一条链。
 * @param store - 插件 store(至少含 `global`)
 */
export function createGlobalWriter(store) {
  const unit = store?.global
  // global 缺席(纯内存态 / 未接线的调用方):没有可共享的资源,各自一条链即可——
  // 反正 get/set 会抛,由调用方按"不影响主流程"降级。
  if (unit === null || typeof unit !== 'object') return makeWriter(unit)
  const cached = writers.get(unit)
  if (cached !== undefined) return cached
  const writer = makeWriter(unit)
  writers.set(unit, writer)
  return writer
}

/**
 * @param unit - global 槽本身(可能 undefined:调用方只给了 store 或什么都没给)
 */
function makeWriter(unit) {
  /** 链尾:只用来排下一笔,本身的成败不外传(否则一笔失败会连累后面每一笔)。 */
  let chain = Promise.resolve()

  /**
   * 排队执行一次「读 → 改 → 写」。
   * @param mutate - (base) => 下一份完整 global 值(或它的 Promise)
   * @returns 本笔的 Promise;`get` / `mutate` / `set` 任一失败都会 reject
   */
  function updateGlobal(mutate) {
    const run = async () => {
      // 必须在这里读:链上等待期间,前一笔的 set 已经落盘并提交,这里才看得到它写的字段。
      const base = unit.get() ?? {}
      await unit.set(await mutate(base))
    }
    // then(run, run):前一笔记失败也照常执行本笔(它该读到的是盘上已提交的状态,而不是被卡住)。
    const p = chain.then(run, run)
    // 链尾吞掉结果:本笔失败只 reject 本笔的 p,不能污染后续每一笔的等待链。
    chain = p.then(() => {}, () => {})
    return p
  }

  return { updateGlobal }
}
