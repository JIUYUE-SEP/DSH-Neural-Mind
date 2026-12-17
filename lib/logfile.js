/**
 * 运行日志落地(0.7.0):把插件**已经写好**的 logger 消息追加到
 * 插件数据主目录的 `logs/neural-mind.log`（默认 `~/.dsh-neural-mind/logs/neural-mind.log`；
 * 旧版在 `${DSH_HOME}/neural-mind.log`）。
 *
 * 为什么需要(§13 可观测性):
 *  - 宿主的 `ctx.logger('memory')` 默认级别下 info/warn 不可达,桌面版也没有 stderr;
 *    用户点「看日志」时没有任何可看的东西。
 *  - 记忆页的文案一直写"详情见插件日志",但插件根本没写过文件。
 *
 * 纪律:
 *  - **只落消息原文**,不做二次格式化 / 脱敏 / 摘要。调用点写什么就落什么;
 *    因此日志里绝不能出现记忆正文或查询原文——这由各调用点保证(现有消息只含计数、
 *    路径、错误原因,不含正文)。
 *  - 单文件上限 2 MB,写满轮转成 `.1`(覆盖旧 `.1`)。轮转/写入失败一律吞掉:
 *    诊断日志丢失是已知降级,不能反过来把插件主流程带崩。
 *  - 同步写:日志量很小(启动 / 降级 / 失败各一行),换来"写完即可读"的确定性;
 *    异步队列会让"读日志"接口和测试都撞上竞态。
 */
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathsForDataHome, resolveDataHome } from './data-home.js'

/** 单文件上限:2 MB。 */
export const LOG_MAX_BYTES = 2 * 1024 * 1024

/** 日志文件路径：跟随插件数据主目录，默认 `~/.dsh-neural-mind/logs/neural-mind.log`。 */
export function logPathOf(env = process.env, dataHome, dataPaths) {
  if (dataPaths?.log !== undefined) return dataPaths.log
  const home = dataHome ?? resolveDataHome('', env).path
  return pathsForDataHome(home, env).log
}

/**
 * 创建日志落地器。
 *
 * @param [options.path] - 覆盖默认路径(测试用);默认 `logPathOf(env)`。
 * @param [options.limitBytes] - 单文件上限;默认 2 MB。
 * @param [options.enabled] - false 时所有写入变成空操作(测试进程默认关闭:
 *   它们会继承开发机的 DSH_HOME,不能把测试噪声写进真实运行日志)。
 * @returns `{ path, rotatedPath, limitBytes, write, read }`
 */
export function createLogSink({ path = logPathOf(), limitBytes = LOG_MAX_BYTES, enabled = true } = {}) {
  const rotatedPath = path + '.1'
  /** -1 = 还没读过磁盘(首次写入时补读);之后是已写入的字节数。 */
  let bytes = -1

  const sizeOf = (file) => {
    try {
      return statSync(file).size
    } catch {
      // 文件不存在/无权限按 0 字节处理:下一次追加会自己建。
      return 0
    }
  }

  /** 满了先轮转:当前文件改名成 `.1`,新文件从 0 开始。失败就继续追加(宁可超限也不丢日志)。 */
  const rotate = () => {
    try {
      mkdirSync(dirname(path), { recursive: true })
      renameSync(path, rotatedPath)
    } catch {
      // 轮转失败(文件被占用 / 权限):继续写当前文件,不抛。
    }
    bytes = sizeOf(path)
  }

  /** 追加一行(消息自带换行时不重复补)。任何文件异常都吞掉。 */
  function write(message) {
    if (enabled !== true) return
    const text = typeof message === 'string' ? message : String(message)
    const line = text.endsWith('\n') ? text : text + '\n'
    try {
      if (bytes < 0) bytes = sizeOf(path)
      const length = Buffer.byteLength(line, 'utf8')
      if (bytes > 0 && bytes + length > limitBytes) rotate()
      mkdirSync(dirname(path), { recursive: true })
      appendFileSync(path, line, 'utf8')
      bytes += length
    } catch {
      // 落盘失败不影响插件:stderr 仍有一行,只是这条诊断留在内存里。
    }
  }

  /**
   * 读末尾 N 行(不含空行),供 `/neural-mind/api` 的 `log` 动作使用。
   * 文件不存在 / 读失败一律回空数组(页面显示"暂无日志",不报错)。
   */
  function read(limit = 80) {
    let text
    try {
      text = readFileSync(path, 'utf8')
    } catch {
      // 日志读不到不是错误:界面上显示空列表,总比整个动作失败好。
      return []
    }
    const lines = text.split(/\r?\n/).filter((line) => line !== '')
    return lines.slice(-Math.max(1, limit))
  }

  return { path, rotatedPath, limitBytes, write, read }
}

/** 需要落盘的级别:debug 太吵,不写;其余按宿主 logger 已产出的消息原样落。 */
const FILE_LEVELS = new Set(['info', 'warn', 'error'])

/**
 * 给宿主 logger 套一层"同时写文件"的代理,不改变任何调用点的 `logger.info(...)` 写法。
 * 其余方法/属性原样透传(按原对象绑定 this,避免宿主 logger 依赖自身状态)。
 */
export function wrapLogger(logger, sink) {
  if (logger === null || typeof logger !== 'object' || sink === null || typeof sink?.write !== 'function') return logger
  return new Proxy(logger, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (FILE_LEVELS.has(prop)) {
        return (message, ...rest) => {
          try {
            sink.write(message)
          } catch {
            // 文件落地失败不能挡住宿主 logger 本身。
          }
          return value.call(target, message, ...rest)
        }
      }
      return value.bind(target)
    },
  })
}
