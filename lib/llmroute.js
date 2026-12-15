/**
 * 模型路由(§3.2 / §16.8.6):让提炼与主题概览各自使用「DSH 里已配置的模型」。
 *
 * 为什么单独一层:两条调用都要「配置优先、不许静默回退」,口径必须只有一份;
 * 而且这里是纯函数(不碰 ctx / store / 网络),单测直接打。
 *
 * 配置值形态 `provider/model`:空串 = 没配,走改动前的老链路。
 * 模型 id 里可能还有 `/`(如 `deepseek-ai/DeepSeek-V3`),所以不能简单按第一个 `/` 切:
 * 调用方把**已注册的 provider id** 传进来时,按最长前缀消歧(provider id 本身带 `/` 也不会切错);
 * 拿不到清单时退回"第一个 `/`",与旧行为一致。
 *
 * 三条纪律:
 *  1. 配了就用配的:不再看会话请求头,也不看 agentDefaultModel —— 用户明确选了模型,
 *     系统不该偷偷换成别的(2026-12-05 定:不可用时直接失败,不回退)。
 *  2. 没配才走老链路,行为与改动前一致。
 *  3. 非法值(没有 `/`、provider 或 model 为空)返回 `error`,由调用方按失败处理;
 *     **不**降级成"没配"——那等于悄悄回退,正是这一层要防的事。
 */
import { truncateChars } from './util.js'

/** 配置值的书面形态(错误信息与文档共用同一句)。 */
export const LLM_ROUTE_FORM = 'provider/model'

/**
 * 配置类错误码(DSH provider 文档「排错」里的那几种):模型名写错/被删、密钥没配、
 * 目录里列着但无法配置。它们是**配置问题**,不是"这次调用失败"——配了路由时遇到这些码,
 * 批次应退回 pending 等配置修正,而不是烧 outbox 的重试额度(死信会连 L0 一起清掉)。
 * 其它错误码(超时、限流、5xx)仍按普通失败重试。
 */
const ROUTE_CONFIG_ERROR_CODES = new Set([
  'UNKNOWN_MODEL',
  'MISSING_CREDENTIAL',
  'MODEL_METADATA_UNAVAILABLE',
])

/** 这个错误码是不是"配置没配好"这一类?未知/缺失一律 false(交给普通重试)。 */
export function isRouteConfigError(code) {
  return typeof code === 'string' && ROUTE_CONFIG_ERROR_CODES.has(code)
}

/**
 * 已注册 provider 里,`text` 以谁 + `/` 开头?取最长的一个(provider id 可能自带 `/`)。
 * 返回 undefined 表示清单里没有匹配——解析退回第一个 `/`。
 */
function longestProviderMatch(text, providers) {
  if (!Array.isArray(providers)) return undefined
  let matched
  for (const id of providers) {
    if (typeof id !== 'string' || id === '') continue
    if (!text.startsWith(`${id}/`)) continue
    if (matched === undefined || id.length > matched.length) matched = id
  }
  return matched
}

/**
 * 解析一条配置值。
 *
 * @param raw - `llm.extract` / `llm.overview` 的原始值(可能是 undefined)。
 * @param providers - 已注册的 provider id 列表;给了就按最长前缀消歧,没给按第一个 `/` 切。
 * @returns
 *  - `{ configured: false }`:没配;
 *  - `{ configured: true, route: { provider, model } }`:可用;
 *  - `{ configured: true, error }`:配了但格式不对。
 */
export function parseLlmRoute(raw, providers = []) {
  // 规范化:去首尾空白,并去掉 `/` 两侧的排版空白("a/b / model" 与 " a/b/model " 等价)。
  // provider id 自身可能带 `/`,所以必须先规范化再做最长前缀匹配;否则带空白的
  // `provider / model` 会匹配不到带 `/` 的 provider,退回按第一个 `/` 切错路由。
  const text = typeof raw === 'string' ? raw.trim().replace(/\s*\/\s*/g, '/') : ''
  if (text === '') return { configured: false }
  const matched = longestProviderMatch(text, providers)
  if (matched !== undefined) {
    const model = text.slice(matched.length + 1).trim()
    if (model === '') {
      return { configured: true, error: `模型配置「${truncateChars(text, 80)}」缺少 model` }
    }
    return { configured: true, route: { provider: matched, model } }
  }
  // 值恰好等于一个已注册 provider id(如 provider 自身带 `/`:配了 "a/b" 却漏了 `/model`):
  // 不能退回"按第一个 `/` 切"而把 `a` 当 provider、`b` 当 model——那是静默走错路由。
  if (Array.isArray(providers) && providers.some((id) => typeof id === 'string' && id !== '' && id === text)) {
    return {
      configured: true,
      error: `模型配置「${truncateChars(text, 80)}」不是 ${LLM_ROUTE_FORM} 形式:只写了 provider,缺少 model`,
    }
  }
  const at = text.indexOf('/')
  if (at <= 0 || at === text.length - 1) {
    return { configured: true, error: `模型配置「${truncateChars(text, 80)}」不是 ${LLM_ROUTE_FORM} 形式` }
  }
  const provider = text.slice(0, at).trim()
  const model = text.slice(at + 1).trim()
  if (provider === '' || model === '') {
    return { configured: true, error: `模型配置「${truncateChars(text, 80)}」缺少 provider 或 model` }
  }
  return { configured: true, route: { provider, model } }
}

/**
 * 提炼的模型路由。
 *
 * 老链路(§3.2,实测两环):会话请求头 `config` → `agentDefaultModel.currentSelection()`。
 * 配置优先且**独占**:配了就不再问这两环。
 *
 * @param options.configured - `cfg.llm.extract`
 * @param options.sessionRoute - `turns.routeOf(sessionId)`(可能 undefined)
 * @param options.defaultSelection - `agentDefaultModel.currentSelection()`(可能 undefined)
 * @param options.providers - 已注册的 provider id 列表(用于 provider id 带 `/` 时消歧)
 */
export function resolveExtractRoute({ configured, sessionRoute, defaultSelection, providers } = {}) {
  const picked = parseLlmRoute(configured, providers)
  if (picked.configured) return picked
  if (sessionRoute?.provider !== undefined && sessionRoute?.model !== undefined) {
    return { configured: false, route: { provider: sessionRoute.provider, model: sessionRoute.model } }
  }
  if (defaultSelection?.provider !== undefined && defaultSelection?.model !== undefined) {
    return { configured: false, route: { provider: defaultSelection.provider, model: defaultSelection.model } }
  }
  return { configured: false }
}

/**
 * 主题概览的模型路由。
 *
 * 老链路只有一环:`agentDefaultModel.currentSelection()`(§16.8.6,概览不分会话)。
 * 配置优先且独占,同样不回退。
 *
 * @param options.configured - `cfg.llm.overview`
 * @param options.defaultSelection - `agentDefaultModel.currentSelection()`(可能 undefined)
 * @param options.providers - 已注册的 provider id 列表(用于 provider id 带 `/` 时消歧)
 */
export function resolveOverviewRoute({ configured, defaultSelection, providers } = {}) {
  const picked = parseLlmRoute(configured, providers)
  if (picked.configured) return picked
  if (defaultSelection?.provider !== undefined && defaultSelection?.model !== undefined) {
    return { configured: false, route: { provider: defaultSelection.provider, model: defaultSelection.model } }
  }
  return { configured: false }
}
