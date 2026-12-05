/**
 * 记忆页「模型」组的候选清单(§3.2 / §16.8.6):把 DSH 里已注册的 provider 与模型列给下拉用。
 *
 * 数据源是宿主的 `llm` 服务(`ctx.get('llm')`,与本插件调模型走同一个服务):
 *  - `listProviders()`:有适配器的 provider 路由(同步、不联网);
 *  - `listModels(provider)`:该 provider 声称支持的模型(适配器自己决定,可能联网)。
 *
 * 边界纪律:
 *  - 单个 provider 拉清单超时 / 抛错**只废那一条**,不拖垮整张表(面板至少还能显示别的);
 *  - 返回的是**候选**不是承诺:清单外也可能存在可用的模型(适配器不强制),
 *    但这里只列能证实存在的,免得下拉里出现一个选中就失败的选项;
 *  - 只读:不写配置、不探测端点、不动凭据。
 */
import { asText, reasonOf } from './shared.js'

/** 单个 provider 拉模型清单的时限:超过就标 error,不阻塞整张表。 */
const LIST_MODELS_TIMEOUT_MS = 4000

/** `Promise.race` 版超时:宿主签名的 `listModels` 不收 signal,只能在调用方卡表。 */
function withTimeout(promise, ms, message) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
    timer?.unref?.()
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** 模型行:只透出面板要用的字段(id 是写进配置的值,name 是给人看的)。 */
function modelRowOf(model) {
  // 必须 trim:空白 id 写进配置 = 一个选中就失败的选项(测试锁过)。
  const id = asText(model?.id).trim()
  if (id === '') return null
  return { id, name: asText(model?.name).trim() || id }
}

export function createLlmHandlers({ ctx, logger }) {
  /**
   * `llmModels` 动作:配置页「模型」组的下拉数据。
   *
   * 返回 `{ ok, providers: [{ id, name, models, error }] }`:
   *  - `models` 为空且 `error` 为空 = 该 provider 没有声称支持任何模型(适配器没给清单);
   *  - `ok:false` 只在 `llm` 服务整个缺席 / `listProviders` 抛错时出现。
   */
  async function llmModelsAction() {
    const llm = ctx.get('llm')
    if (llm === undefined || llm === null || typeof llm.listProviders !== 'function') {
      return { ok: false, error: '模型服务未就绪(插件未完成启动)', providers: [] }
    }
    let providers
    try {
      providers = llm.listProviders()
    } catch (error) {
      return { ok: false, error: `读取模型 provider 失败: ${reasonOf(error)}`, providers: [] }
    }
    // 并行拉:串行会让"一个 provider 卡住"变成 N×4s;并行后整张表的最坏耗时仍是一个超时窗口。
    // 结果按 `providers` 的原顺序返回(顺序由注册顺序决定,下拉的 optgroup 顺序不能抖)。
    const rows = await Promise.all((Array.isArray(providers) ? providers : []).map(async (info) => {
      const id = asText(info?.id).trim()
      if (id === '') return null
      const row = { id, name: asText(info?.name).trim() || id, models: [], error: '' }
      try {
        const listed = typeof llm.listModels === 'function'
          ? await withTimeout(Promise.resolve(llm.listModels(id)), LIST_MODELS_TIMEOUT_MS, `列模型超时(${LIST_MODELS_TIMEOUT_MS}ms)`)
          : []
        row.models = (Array.isArray(listed) ? listed : []).map(modelRowOf).filter((model) => model !== null)
      } catch (error) {
        row.error = reasonOf(error)
        logger?.info?.(`memory: 列 ${id} 的模型清单失败(下拉里该 provider 留空): ${row.error}`)
      }
      return row
    }))
    return { ok: true, providers: rows.filter((row) => row !== null) }
  }

  return { llmModelsAction }
}
