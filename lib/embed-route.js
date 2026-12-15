/**
 * 双模型向量路由(§5,P4/D4/D8):内置推理与 OpenAI 兼容端点**并存**,按工作区类别分路。
 *
 * 为什么要有这一层:`lib/embed.js` 的 HTTP 通道与 `lib/local-embed.js` 的内置推理接口一致
 * (`model` / `available` / `dimension` / `embedQuery` / `embedChunks` / `warm`),但三件事
 * 单路做不到:
 *
 *  1. **隐私工作区的正文任何时候都不得发往外部端点**(D6 的安全合同)。隐私工作区里的
 *     写入、查询、重嵌入都必须只碰内置那一路——外部那一路连"试一下"都不许。
 *  2. **公开记忆要写两套向量**(外部一套 + 内置一套,D8)。余弦只能在同一模型的坐标系里
 *     比较:隐私工作区用内置模型查询,而公开记忆只有外部模型的向量时,它在隐私工作区里
 *     会静默不可见(不是"不太像",是根本没法比)。
 *  3. **外部端点不可用时公开工作区还能用内置兜住**,不整条向量路熄火;但回落要留痕,
 *     不能悄悄换路让人以为外部模型在工作。
 *
 * 路由规则(唯一实现点):
 *   隐私工作区 → 只用内置;
 *   公开工作区 → 外部优先,外部失败回落内置;
 *   只配了一个后端 → 单路透传,行为与直接持有那一个后端逐字一致。
 *
 * 这一层**不碰存储**:它只回答"这个工作区该用哪个模型的查询向量 / 该往哪几个后端写",
 * 落盘由 `lib/embed.js` 的 `createReembedder` 与写入路径各自完成。
 */
import { isPrivateWorkspace } from './workspace.js'

/**
 * 主人视角(记忆页)的查询范围令牌。它**不是**工作区 id。
 *
 * 为什么要有这个令牌:本文件里空字符串的既有语义是"公开工作区"(`embedQuery` 的默认
 * `scope`、`preferredBackend('')` 都这么用),它走"外部优先"那一套。记忆页要的是
 * **整个记忆池**——隐私工作区与 sensitive 记录也在视野里,拿空串冒充"所有工作区"会让
 * 这些正文的查询悄悄走到外部去(C5)。所以主人视角显式传这个令牌,而不是漏传/传空串。
 */
export const OWNER_SCOPE = Object.freeze({ ownerScope: true })

/** 后端可读名(日志用):内置 / 外部。 */
const laneLabel = (kind) => (kind === 'local' ? '内置' : '外部')

/** 后端的模型指纹(`vectors[模型]` 的键);拿不到就空串。 */
const modelOf = (backend) => (backend !== null && typeof backend.model === 'string' ? backend.model : '')

/**
 * @param options.local 内置推理后端(可为 null)
 * @param options.external OpenAI 兼容端点后端(可为 null)
 * @param options.privateWorkspaces 隐私工作区列表(`lib/workspace.js` 的唯一定义点)
 * @param options.logger 可选的 `{ info }`;回落/降级要留一行日志,但不许因日志失败影响路由
 */
/** 探针内的顺带重试:失败只记一行,不影响探针本身的结论。 */
async function bestEffortProbe(fn) {
  try {
    await fn()
  } catch (error) {
    // 重试失败不改变探针结论:下面还会照常探一次当前路,真实原因由它给出。
    void error
  }
}

export function createEmbedRouter({ local = null, external = null, privateWorkspaces = [], logger } = {}) {
  const rawLocal = local ?? null
  const rawExternal = external ?? null
  /**
   * 已明确关闭(`semanticSearch.enabled=false`)的后端不得进入任何路由决策:
   * 不能当 primary、不能作为回落目标、不算 available、不写向量。真实后端用 `enabled`
   * 布尔暴露;没有该字段的替身/旧实现按"启用"处理,保持既有单测形状兼容。
   * `raw*` 只留给显式 `probe()`(用户点「测试连接」)使用。
   */
  const laneOff = (lane) => lane !== null
    && (lane.enabled === false || (typeof lane.isEnabled === 'function' && lane.isEnabled() === false))
  const localLane = laneOff(rawLocal) ? null : rawLocal
  const externalLane = laneOff(rawExternal) ? null : rawExternal
  const privateList = Array.isArray(privateWorkspaces) ? privateWorkspaces : []
  const privateOf = (workspaceId) => isPrivateWorkspace(workspaceId, privateList)

  const log = (message) => {
    try {
      logger?.info?.(message)
    } catch {
      // 日志失败不许影响路由:它只是可观测性,不是正确性的一部分。
    }
  }

  /** 这一路现在能不能用。异常一律当"不可用"并留一行日志(缺依赖/缺凭据都走这里)。 */
  async function usable(backend) {
    if (backend === null) return false
    try {
      return (await backend.available()) === true
    } catch (error) {
      log(`memory: 向量后端(${modelOf(backend) || '未命名'})可用性判定失败: ${error?.message ?? error}`)
      return false
    }
  }

  /** 任一路可用即可(内置未预热完那几秒不算可用——冷路径参与召回必然超时)。 */
  async function available() {
    const usableFlags = await Promise.all([usable(externalLane), usable(localLane)])
    return usableFlags.some(Boolean)
  }

  /**
   * 主人视角(记忆页)语义查询的隐私闸门。**同步、只看配置**,不看当前可用性。
   *
   * 返回 null = 可以查;否则 `{ reason, error }` 说明为什么不行:
   *  - 配了内置 → 可以查(查询向量只由内置生成,外部那条路不参与);
   *  - 只有外部、且 `privateWorkspaces` 为空 → 可以查(池子里没有"只该留给内置"的正文);
   *  - 只有外部、且 `privateWorkspaces` 非空 → **不许查**。主人视角的语料含隐私工作区
   *    的正文,语义查询会把查询文本发往外部端点;宁可不给语义,也不外发。
   *
   * 两路都没配时也返回 null:那是"向量路未配置"的通用不可用,不是隐私策略拦截。
   * API 层据这两者的区别给不同文案,别把"后端挂了"说成"策略不许"。
   */
  function ownerQueryBlocked() {
    if (localLane !== null) return null
    if (externalLane === null) return null
    if (privateList.length === 0) return null
    return {
      reason: 'private-workspace-external-only',
      error: '配了隐私工作区时,记忆页语义搜索不外发;请配内置推理,或到具体工作区的召回页使用',
    }
  }

  /**
   * 主人视角(记忆页)的查询向量:`{ vector, model, preferredModel, fellBack }` 或 null。
   *
   * 与 `embedQuery(query, workspaceId)` 的区别是**范围**,不是"哪个工作区":主人视角
   * 一次看全池,没有"当前工作区"可言。规则:
   *   配了内置 → 一律内置(哪怕外部更健康);
   *   只有外部且没配隐私工作区 → 允许外部;
   *   只有外部且配了隐私工作区 → 被 `ownerQueryBlocked()` 挡住,返回 null(绝不试外部)。
   *
   * 内置配了但当前不可用(模型还没加载完/加载失败)也是 null:主人视角**不回落外部**,
   * 因为隐私工作区的正文不允许因此被带到外部坐标系里比较。
   */
  async function embedQueryForOwner(query) {
    if (ownerQueryBlocked() !== null) {
      log('memory: 主人视角语义查询已被隐私策略挡住(只有外部后端,且配了隐私工作区)')
      return null
    }
    const backend = localLane ?? externalLane
    if (backend === null) return null
    const vector = await queryOn(backend, query)
    if (vector === null) return null
    return { vector, model: modelOf(backend), preferredModel: modelOf(backend), fellBack: false }
  }

  /**
   * 这个工作区的**首选**后端(同步):隐私 → 内置;公开 → 外部优先。
   *
   * 只看配置,不看当前可用性——可用性是异步的,而 `modelFor()` 的调用方(面板、诊断)
   * 要的是一个同步答案。真正"用哪一路"的判定在 `embedQuery()` / `targets()` 里。
   */
  function preferredBackend(workspaceId) {
    if (privateOf(workspaceId)) return localLane
    return externalLane ?? localLane
  }

  /** 这个工作区该用哪个模型键(隐私=内置;公开=外部优先,没配外部就内置)。 */
  function modelFor(workspaceId) {
    return modelOf(preferredBackend(workspaceId))
  }

  /**
   * 这个工作区要存向量的后端(按写入优先级排序,只含当前可用的):
   *   隐私 → [内置]
   *   公开 → [外部, 内置]
   * 两路配成同一个模型指纹时只留首选那一路——否则同一段正文会嵌两遍、写进同一个键。
   */
  async function targets(workspaceId) {
    const candidates = privateOf(workspaceId) ? [localLane] : [externalLane, localLane]
    const out = []
    const seen = new Set()
    for (const backend of candidates) {
      if (backend === null) continue
      const model = modelOf(backend)
      if (seen.has(model)) continue
      if (!(await usable(backend))) continue
      seen.add(model)
      out.push(backend)
    }
    return out
  }

  /** 最近一次失败原因(日志/面板用);拿不到就空串。 */
  function failureHint(backend) {
    try {
      const reason = typeof backend?.lastFailure === 'function' ? backend.lastFailure() : ''
      return typeof reason === 'string' && reason !== '' ? reason : '调用失败'
    } catch {
      // 调用期异常收敛成文案:这一处只服务诊断展示,不该把异常抛给面板。
      return '调用失败'
    }
  }

  /** 单路查询:成功返回非空 number[],失败(抛错/空向量)返回 null,绝不抛。 */
  async function queryOn(backend, query) {
    try {
      const vector = await backend.embedQuery(query)
      return Array.isArray(vector) && vector.length > 0 ? vector : null
    } catch (error) {
      log(`memory: 向量查询失败(${modelOf(backend) || '未命名'}): ${error?.message ?? error}`)
      return null
    }
  }

  /** 单路写入:返回 `[{ text, embedding }]`,失败返回 undefined。 */
  async function chunksOn(backend, text) {
    try {
      const chunks = await backend.embedChunks(text)
      return Array.isArray(chunks) && chunks.length > 0 ? chunks : undefined
    } catch (error) {
      log(`memory: 向量写入失败(${modelOf(backend) || '未命名'}): ${error?.message ?? error}`)
      return undefined
    }
  }

  /**
   * 查询向量:`{ vector, model, preferredModel, fellBack }` 或 null。
   *
   * `model` 必须与 `vector` 来自同一个后端——检索侧拿它去取 `vectors[model]` 那一组,
   * 拿错模型键只会得到一堆静默的 0 分。
   * `fellBack` 供检索侧记日志/诊断:"外部失败改用内置"不能是看不见的暗箱操作。
   *
   * @param scope 工作区 id(默认 `''` = **公开工作区**,沿用本文件既有语义:外部优先、
   *   失败可回落内置),或 `OWNER_SCOPE`(记忆页主人视角,走 `embedQueryForOwner`)。
   *   注意 `''` 不是"所有工作区"——主人视角必须显式传 `OWNER_SCOPE`。
   *
   * 隐私工作区**只有内置这一路**:内置失败就是 null,绝不拿外部后端补。
   */
  async function embedQuery(query, scope = '') {
    if (scope === OWNER_SCOPE) return await embedQueryForOwner(query)
    const workspaceId = scope
    const privateWs = privateOf(workspaceId)
    const primary = privateWs ? localLane : (externalLane ?? localLane)
    if (primary === null) return null

    const vector = await queryOn(primary, query)
    if (vector !== null) {
      return { vector, model: modelOf(primary), preferredModel: modelOf(primary), fellBack: false }
    }
    if (privateWs) return null

    const fallback = localLane !== null && localLane !== primary ? localLane : null
    if (fallback === null) return null
    const fallbackVector = await queryOn(fallback, query)
    if (fallbackVector === null) return null
    log(`memory: 外部向量后端不可用(${failureHint(primary)}),本次查询回落到内置模型(${modelOf(fallback)})`)
    return { vector: fallbackVector, model: modelOf(fallback), preferredModel: modelOf(primary), fellBack: true }
  }

  /**
   * 写入路的**唯一**入口:返回 `[{ model, chunks }]`,公开工作区通常两套,隐私工作区恒一套。
   *
   * 为什么必须带工作区:正文要不要发往外部端点,只由工作区类别决定(隐私 → 内置)。
   * 旧的 `embedChunks(text)` 没有工作区参数,靠"调用方都已按 ws.isPrivate 过滤"这句
   * 承诺兜底——C2 审查时那些过滤已被删光,承诺失效后它就成了隐私外发通道。删掉它,
   * 漏传工作区就无法调用(而不是悄悄走外部)。
   *
   * 落盘由调用方负责(`setVectors(record, model, chunks, at)`)——路由层不碰存储,
   * 这样重嵌入与写入路径可以共用同一份"该写哪几路"的判定。
   */
  async function embedChunksFor(workspaceId, text) {
    const out = []
    for (const backend of await targets(workspaceId)) {
      const chunks = await chunksOn(backend, text)
      if (chunks === undefined) continue
      out.push({ model: modelOf(backend), chunks })
    }
    return out
  }

  /** 面板/诊断用的单路快照(不动异步状态)。 */
  function snapshotOf(backend) {
    if (backend === null) return null
    const info = { model: modelOf(backend) }
    try {
      if (typeof backend.dimension === 'function') info.dimension = backend.dimension() ?? null
    } catch {
      // 维度要等模型加载完才有,拿不到就先给 null(面板据此不显示维度)。
      info.dimension = null
    }
    try {
      if (typeof backend.backend === 'function') info.backend = backend.backend()
    } catch {
      // 可选字段:拿不到就少显示一段,不猜
    }
    try {
      if (typeof backend.lastFailure === 'function') info.lastFailure = backend.lastFailure() ?? ''
    } catch {
      // 失败原因只是诊断信息,取不到就留空串。
      info.lastFailure = ''
    }
    if (typeof backend.describe === 'function') {
      try {
        const internal = backend.describe() ?? {}
        if (typeof internal.status === 'string') info.status = internal.status
        if (typeof internal.modelPath === 'string') info.modelPath = internal.modelPath
        if (typeof internal.contextSize === 'number') info.contextSize = internal.contextSize
      } catch {
        // 同上:内置快照坏掉不该让面板整块消失
      }
    } else {
      // HTTP 通道没有加载状态:如实报"未知",不假装就绪。
      info.status = 'unknown'
    }
    return info
  }

  /**
   * `{ lanes: { local, external }, activeLanes }` —— 面板要能说"两个后端都在"。
   *
   * 顶层 `model/status/dimension/backend/failure` 是为旧面板保留的单路兼容字段
   * (`lib/api/models.js` 按"单路快照"读它们):单路时逐字等于那一路,双路时等于
   * 公开工作区的首选路(外部),两路全貌看 `lanes`。
   */
  function describe() {
    const localInfo = snapshotOf(localLane)
    const externalInfo = snapshotOf(externalLane)
    const primary = snapshotOf(preferredBackend(''))
    return {
      lanes: {
        local: localInfo === null ? null : { kind: 'local', ...localInfo },
        external: externalInfo === null ? null : { kind: 'external', ...externalInfo },
      },
      activeLanes: (localLane === null ? 0 : 1) + (externalLane === null ? 0 : 1),
      model: primary?.model ?? '',
      status: primary?.status ?? 'unknown',
      failure: primary?.lastFailure ?? '',
      dimension: primary?.dimension ?? null,
      backend: primary?.backend ?? { kind: '', devices: [] },
    }
  }

  /** 已观测维度(首选那一路;未观测到返回 null)。 */
  function dimension() {
    const backend = preferredBackend('')
    try {
      return typeof backend?.dimension === 'function' ? backend.dimension() ?? null : null
    } catch {
      // 探测失败按"不可用"返回:这一路的失败留给上次记录的 lastFailure 说明。
      return null
    }
  }

  /** 最近一次失败原因(首选那一路)。 */
  function lastFailure() {
    const backend = preferredBackend('')
    try {
      return typeof backend?.lastFailure === 'function' ? backend.lastFailure() ?? '' : ''
    } catch {
      // 模型指纹取不到就留空:它只用于去重与展示,不能因此让路由构造失败。
      return ''
    }
  }

  /** 后端种类与设备(只有内置那一路有;面板显示 GPU/CPU)。 */
  function backendInfo() {
    try {
      return typeof localLane?.backend === 'function' ? localLane.backend() : { kind: '', devices: [] }
    } catch {
      // 后端信息拿不到就给空形状:面板少显示一段,不猜一个 GPU/CPU 标签出来。
      return { kind: '', devices: [] }
    }
  }

  /**
   * 降级记账:按模型键路由到对应后端(检索侧报 dim-mismatch 时要记在该模型的账上)。
   * 不传模型就记在首选那一路。
   */
  function noteDegraded(reason, model) {
    let backend = null
    if (typeof model === 'string' && model !== '') {
      backend = [externalLane, localLane].find((lane) => lane !== null && modelOf(lane) === model) ?? null
    }
    backend ??= preferredBackend('')
    try {
      backend?.noteDegraded?.(reason)
    } catch {
      // 记账失败不影响检索
    }
  }

  /**
   * 启动加载:内置推理要先把模型读进内存(boot 与重嵌入调度都要等它)。
   * 幂等(内置后端自己只加载一次);失败不抛,只是 `available()` 仍为 false。
   */
  async function load() {
    if (typeof localLane?.load === 'function') {
      try {
        await localLane.load()
      } catch (error) {
        log(`memory: 内置向量后端加载失败(继续降级): ${error?.message ?? error}`)
      }
    }
    return await available()
  }

  /** 预热:两路都试(内置加载 + 外部端点拉模型);任一路成功即 true。 */
  async function warm(timeoutMs = 60_000) {
    const results = []
    for (const backend of [externalLane, localLane]) {
      if (backend === null || typeof backend.warm !== 'function') continue
      try {
        results.push((await backend.warm(timeoutMs)) === true)
      } catch (error) {
        log(`memory: 向量后端预热失败(${modelOf(backend) || '未命名'}): ${error?.message ?? error}`)
        results.push(false)
      }
    }
    return results.some(Boolean)
  }

  /**
   * 记忆页「测试连接」:双路时探**外部端点**(那才是用户正在配的东西),没配外部才探内置。
   * 两路都没有就诚实报未配置。
   */
  async function probe(timeoutMs = 10_000) {
    // 双路时探针打外部路(用户此刻在配的是它),但**内置路失败过的话也顺手重试一次**:
    // 上一轮修过"failed 是终态"——若只探外部,内置那一半永远没有人工重试的入口。
    if (localLane !== null && typeof localLane.describe === 'function') {
      const localState = localLane.describe?.() ?? {}
      if (localState.status === 'failed' && typeof localLane.retry === 'function') {
        await bestEffortProbe(() => localLane.retry())
      }
    }
    // 显式探针允许触碰 enabled=false 的后端(用户亲手点的连通性测试,只发固定短文本);
    // 自动路由仍只用上面的 active lane。
    const backend = rawExternal ?? rawLocal
    if (backend === null) return { ok: false, error: '向量路未配置:内置与外部后端都没有' }
    if (typeof backend.probe !== 'function') return { ok: false, error: `该后端不支持测试连接(${modelOf(backend) || '未命名'})` }
    try {
      return await backend.probe(timeoutMs) ?? { ok: false, error: '探针没有返回结果' }
    } catch (error) {
      return { ok: false, error: error?.message ?? String(error) }
    }
  }

  /** 释放两路资源(内置推理常驻几百 MB,热重建必须调)。失败不抛。 */
  async function dispose() {
    for (const [kind, backend] of [['external', externalLane], ['local', localLane]]) {
      if (backend === null || typeof backend.dispose !== 'function') continue
      try {
        await backend.dispose()
      } catch (error) {
        log(`memory: 释放${laneLabel(kind)}向量后端失败(继续卸载): ${error?.message ?? error}`)
      }
    }
  }

  return {
    /** 兼容旧调用点:首选那一路的模型指纹(单路时逐字等于那一路)。 */
    get model() {
      return modelFor('')
    },
    modelFor,
    available,
    targets,
    embedQuery,
    /** 记忆页主人视角的查询入口(显式,不靠空串冒充全池;隐私策略见 `ownerQueryBlocked`)。 */
    embedQueryForOwner,
    /** 主人视角语义查询被隐私策略挡住时返回 `{ reason, error }`;可以查返回 null。 */
    ownerQueryBlocked,
    embedChunksFor,
    load,
    warm,
    probe,
    describe,
    dimension,
    lastFailure,
    backend: backendInfo,
    noteDegraded,
    dispose,
  }
}
