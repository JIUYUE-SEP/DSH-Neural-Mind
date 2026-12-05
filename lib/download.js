/**
 * 下载公共层:模型 GGUF(`lib/models.js`)与运行时 tarball(`lib/runtime.js`)共用的那一半。
 *
 * 两边原来各抄一份。坏处不是重复本身,而是"合并 CA / 跟随重定向 / 无响应超时"这三条
 * 实测逼出来的约束会各自漂移(例如一边补了"缺 Location 也要有可读失败",另一边没有)。
 *
 * 这里只做**到响应头为止**的事:
 *   - 合并 CA(内置根 + 系统根;合并失败退回 Node 内置那份);
 *   - `node:https` 建连 + 无响应超时;
 *   - 跟随 301/302/303/307/308,每一跳重带原 headers(尤其 `Range`,续传语义必须跨跳保持);
 *   - 重定向诊断文案交给调用方:两处历史文案不同(模型一套、registry 一套),且已被
 *     日志与面板消费,统一会改用户可见文本,所以只抽流程、不抽文案。
 *
 * 刻意**不**统一的部分(两处差异是功能性的,不是历史包袱):
 *   - 响应体怎么收:模型下载是流式写 `.part`(605 MB 不进内存,靠 `Range` 断点续传),
 *     运行时安装是整包进内存(单包上限 256 MB)。断连语义也跟着不同:前者靠流错误,
 *     后者必须显式接 `close`——Node 有些路径断连只发 close 不发 error,不接会挂到超时。
 *   - CA 多久算一次:模型下载一次下载算一份(同一文件的多跳共用),运行时安装每跳重算
 *     (65 个包的安装可能跨证书轮换)。`ca` 因此既接受固定值,也接受返回 CA 的函数。
 */
import https from 'node:https'
import tls from 'node:tls'

/** 单次建连/等待响应的超时。两处原来都写死 60s。 */
const TIMEOUT_MS = 60_000

/** 重定向跳数上限:两处原来都是 5,收成一处常量,避免改一处漏一处。 */
export const MAX_REDIRECTS = 5

/**
 * 合并 CA:内置根 + 系统根。
 *
 * 只加系统根是为了穿过拦截式代理(公司代理 / 杀软解密流量);**不**提供"跳过校验"的
 * 开关——那会把"下载了一个文件"变成"下载了攻击者给的文件",而这些文件之后要在进程内
 * 加载/执行。
 *
 * 合并失败(拿不到系统根)时返回 `undefined`:Node 会退回内置那一份。少一组系统证书
 * 只会让个别站点失败,不该让整个下载/安装不可用。
 */
export function caBundle() {
  try {
    const system = typeof tls.getCACertificates === 'function' ? tls.getCACertificates('system') : []
    return [...new Set([...tls.rootCertificates, ...system])]
  } catch {
    // 合并系统证书失败不该让下载/安装整体失败:退回 Node 内置那一份即可。
    return undefined
  }
}

/** 默认诊断文案:两个调用方都显式覆盖,这里只给未来调用方一个中性兜底。 */
const DEFAULT_MESSAGES = {
  tooManyRedirects: (url) => `重定向次数过多(${url})`,
  missingLocation: (status, url) => `重定向缺少 Location(${url})`,
  // null = 解析失败时把原始 TypeError 原样抛出去(见 openResponse)。
  invalidLocation: null,
}

/**
 * 打开响应并跟随重定向,返回**最终响应**。状态码由调用方判:
 * 模型下载要 200/206(206 = 续传),运行时安装要 200。
 *
 * @param url 目标地址
 * @param options
 *   - `headers`: 每一跳都原样重带;续传语义靠它跨跳保持(`Range`)
 *   - `ca`: 固定 CA(数组 / undefined),或 `() => CA`(每跳重算)
 *   - `timeoutMs`: 无响应超时,默认 60s。超时文案按实际秒数生成,免得改了参数还报 60s
 *   - `redirectsLeft`: 剩余可跟随的跳数,默认 5
 *   - `redirectLimitBeforeParse`: 跳数用尽与 Location 解析失败的**先后顺序**。两处历史顺序
 *     不同:运行时安装先判跳数(超限报"重定向次数过多"),模型下载先解析地址(非法地址抛
 *     TypeError),只在"第 6 跳同时地址非法"这一格能看出差别。这属于错误类型差异、不是流程
 *     差异,用参数保留,不在公共层替调用方选一个。默认 `true`(运行时那套)
 *   - `onHop(request, hopUrl)`: 每拿到一个响应就回调该跳的请求与地址(最后一跳也会回调)。
 *     模型下载用它登记"可取消的句柄",运行时安装用它记最后一跳地址(非 200 失败文案要用)
 *   - `messages`: 重定向诊断文案钩子
 *     `{ tooManyRedirects(url), missingLocation(status, url), invalidLocation(location) }`。
 *     `invalidLocation` 缺省/返回 null 时不包装,原样抛解析错误
 * @returns {Promise<import('node:http').IncomingMessage>}
 */
export async function openResponse(url, options = {}) {
  const {
    headers = {},
    ca,
    timeoutMs = TIMEOUT_MS,
    redirectsLeft = MAX_REDIRECTS,
    redirectLimitBeforeParse = true,
    onHop,
    messages = {},
  } = options
  const describe = { ...DEFAULT_MESSAGES, ...messages }
  const response = await new Promise((resolve, reject) => {
    const request = https.get(url, {
      ca: typeof ca === 'function' ? ca() : ca,
      headers,
      timeout: timeoutMs,
    }, (res) => resolve({ res, request }))
    request.on('timeout', () => request.destroy(new Error(`下载超时(${Math.round(timeoutMs / 1000)}s 无响应)`)))
    request.on('error', reject)
  })
  const { res, request } = response
  if (typeof onHop === 'function') onHop(request, url)
  const status = Number(res.statusCode) || 0
  if (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) {
    const location = res.headers.location
    res.resume()
    // 顺序与原实现一致:先报"缺 Location";之后按调用方的历史顺序处理"跳数用尽 / 地址非法"。
    if (typeof location !== 'string' || location === '') {
      throw new Error(describe.missingLocation(status, url))
    }
    const parseNext = () => {
      try {
        return new URL(location, url).toString()
      } catch (error) {
        // Location 解析不了就是坏响应;包装文案是调用方的选择,不包就原样抛。
        if (typeof describe.invalidLocation === 'function') throw new Error(describe.invalidLocation(location))
        throw error
      }
    }
    if (redirectLimitBeforeParse) {
      if (redirectsLeft <= 0) throw new Error(describe.tooManyRedirects(url))
      return await openResponse(parseNext(), { ...options, redirectsLeft: redirectsLeft - 1 })
    }
    // 模型下载的历史顺序:先解析(非法地址当场抛 TypeError),再判跳数。
    const next = parseNext()
    if (redirectsLeft <= 0) throw new Error(describe.tooManyRedirects(url))
    return await openResponse(next, { ...options, redirectsLeft: redirectsLeft - 1 })
  }
  return res
}
