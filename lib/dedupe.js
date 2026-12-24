/**
 * 进程内串行写队列:查重/状态迁移 + 写入不能与另一条并发写交错。
 * 旧式事件/未决的精确去重与印证逻辑已随旧通道退役;现行记忆写入走这条串行队列。
 */
let writeTail = Promise.resolve()

/**
 * 进程内“检查 + 写入”串行队列。
 * fn 必须是短临界区——只包查重/put/更新,不要把 LLM 或 embedding 放进来。
 */
export function withMemoryWrite(fn) {
  const result = writeTail.then(fn)
  writeTail = result.then(() => {}, () => {})
  return result
}
