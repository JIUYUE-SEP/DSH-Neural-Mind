/**
 * 记忆页「配置 → 本地模型」动作:清单 / 下载 / 取消 / 校验。
 *
 * `models` 是 `lib/index.js` 装配好的 `createModelStore` 实例
 * (`list / status / download / cancel / resolvePath / verify / dir / catalog`)。
 * 这里**不另建一个 store**:两个实例各持一份 job,面板轮询的那份永远看不到下载进度,
 * 而且目录口径会分叉。模型目录由宿主半的 `modelDirOf()` 唯一决定,`models.dir` 就是它。
 *
 * 下载是**长动作**(605 MB 可能几分钟)。路由里 `await` 到结束会撞上网关/浏览器超时,
 * 而且这期间面板拿不到任何进度——所以这里起后台任务、立刻返回 `{ ok:true, started:true }`,
 * 进度靠面板轮询 `models` 的 `job`。
 */
import { asText, reasonOf } from './shared.js'

/** 认为"下载还在进行"的相位(含启动窗口)。面板据此决定要不要续上下一拍轮询。 */
const LIVE_PHASES = new Set(['starting', 'downloading', 'verifying'])

export function createModelsHandlers({ cfg, logger, models, embedder }) {
  /**
   * 启动窗口的占位任务:`download()` 的第一件事是 `await mkdir(...)`,在它把内部 job
   * 建起来之前 `status()` 还是 `null`。这段窗口通常只有几毫秒,但面板恰好在这一拍轮询,
   * 就会判定"没有任务"并停掉轮询——整个 605 MB 的下载从此在界面上不存在。
   * 所以 API 层自己补一个 `phase:'starting'` 的占位,由 `jobOf()` 兜住这段空窗。
   */
  let pending = null
  /** 启动窗口里用户点了取消:`cancel()` 这时落空,补一次延后取消(见 `modelCancel`)。 */
  let pendingCancel = false

  /**
   * 单路快照:把 `describe().lanes` 的一项收敛成面板**直接可读**的形状。
   *
   * 路由的 `lanes.local.backend` 是内置后端原样透出的 `{ kind, devices }`(外部端点没有
   * 设备概念,该字段缺席)。面板只认 `gpu` / `cpu` 两个标签,所以这里在 API 边界就把形状
   * 收窄成字符串——客户端不必再猜 `backend.kind` 还是 `backend` 本体。
   * 拿不到的字段一律留空(null / 空串),不编一个值出来:猜错的 GPU 标签比不显示更害人。
   */
  function laneSnapshot(lane) {
    if (lane === null || lane === undefined || typeof lane !== 'object') return null
    const rawBackend = lane.backend
    return {
      model: asText(lane.model),
      // 兼容两种形状:路由当前给 `{ kind, devices }`;若以后直接给字符串也认。
      backend: typeof rawBackend === 'string' ? rawBackend : asText(rawBackend?.kind),
      devices: Array.isArray(rawBackend?.devices) ? rawBackend.devices.map((x) => asText(x)).filter((x) => x !== '') : [],
      dimension: Number.isInteger(lane.dimension) ? lane.dimension : null,
      status: asText(lane.status),
      failure: asText(lane.lastFailure ?? lane.failure),
    }
  }

  /**
   * 面板上"当前推理跑在哪"的真相源。
   *
   * 内置后端有 `describe()`(状态/后端/设备/维度/模型指纹);HTTP 通道没有,只能给最小形状。
   * 双后端时 `describe()` 的**顶层字段恒取自公开首选路**(通常是外部端点,它没有 GPU/CPU
   * 可言),只看顶层会让面板在双路下退化成一行模型名——所以 `lanes` 才是展示的真相源,
   * 顶层字段只为旧调用点保留(语义不变:单路时等于那一路,双路时等于首选路)。
   * 这段是**只读快照**,任何异常都收敛成 `null`——面板少显示一行,不该让模型清单一起挂掉。
   */
  function embedderSnapshot() {
    try {
      if (typeof embedder?.describe === 'function') {
        const d = embedder.describe()
        const lanes = {
          local: laneSnapshot(d?.lanes?.local),
          external: laneSnapshot(d?.lanes?.external),
        }
        // 已配置的那几路(同步可见的部分):面板据此决定要不要分段显示,不猜可用性。
        const active = []
        for (const kind of ['local', 'external']) {
          const lane = lanes[kind]
          if (lane === null) continue
          active.push({ kind, backend: lane.backend, dimension: lane.dimension, model: lane.model })
        }
        return {
          // 旧字段(兼容):语义与改动前逐字一致,单路时面板仍可只读这几个字段。
          kind: 'local',
          status: asText(d?.status),
          backend: asText(d?.backend?.kind),
          devices: Array.isArray(d?.backend?.devices) ? d.backend.devices.map((x) => asText(x)).filter((x) => x !== '') : [],
          dimension: Number.isInteger(d?.dimension) ? d.dimension : null,
          model: asText(d?.model ?? embedder?.model),
          failure: asText(d?.failure),
          // 新字段:双后端全貌。面板按 lanes 渲染,不再从顶层猜另一路跑在哪。
          lanes,
          active,
        }
      }
      if (embedder !== undefined && embedder !== null) {
        return { kind: 'http', status: 'unknown', backend: '', devices: [], dimension: Number.isInteger(embedder.dimension?.()) ? embedder.dimension() : null, model: asText(embedder.model), failure: '' }
      }
      return null
    } catch {
      // 快照构造失败就返回 null:面板少显示一行,不让模型清单一起挂掉。
      return null
    }
  }

  const catalog = Array.isArray(models?.catalog) ? models.catalog : []
  const findItem = (id) => catalog.find((entry) => asText(entry?.id) === id)

  /** 当前任务:`status()` 优先;它还是 null 而下载已排队时,给占位。 */
  function jobOf() {
    const live = models?.status?.() ?? null
    if (live !== null) return live
    return pending
  }

  /** 清单行:只透出面板要用的字段(不透出 repo / sha256,页面不该拿校验和当展示项)。 */
  const rowOf = (row) => ({
    id: asText(row?.id),
    kind: asText(row?.kind) || 'embedding',
    label: asText(row?.label),
    file: asText(row?.file),
    bytes: Number(row?.bytes) || 0,
    dim: Number(row?.dim) || 0,
    contextSize: Number(row?.contextSize) || 0,
    license: asText(row?.license),
    // 选它的理由与代价,面板**原样**展示:选错模型的代价是一次几百 MB 的重下。
    note: asText(row?.note),
    installed: row?.installed === true,
    // 实例内校验失败的结论随清单透出:页面刷新后客户端只能靠它继续显示「校验失败」,
    // 并保留「重新下载」入口(剥掉就会退回成「已安装/可使用」)。
    corrupt: row?.corrupt === true,
    path: asText(row?.path),
  })

  /** `models` 动作:目录 / 镜像 / 全部模型 + 当前任务(没有任务时 job 为 null)。 */
  async function modelsAction() {
    if (models === undefined || models === null) {
      return { ok: false, error: '模型服务未就绪(插件未完成启动)', dir: '', mirror: '', rows: [], job: null }
    }
    // **先取 job 再列文件**:面板在 job 不是"进行中"时会停掉轮询,所以"这一拍的 job 已结束"
    // 必须蕴含"这一拍 for rows 已经能看到成品的文件"(反过来的顺序会在改名那一瞬间
    // 给出 job:'done' + installed:false,面板于是停在"下载完成但未安装").
    const job = jobOf()
    const rows = await models.list()
    return {
      ok: true,
      // 目录与镜像是**宿主半算好的口径**(modelDirOf / semanticSearch.modelMirror),
      // 面板只负责显示,不自己拼路径。
      dir: asText(models.dir),
      mirror: asText(cfg.semanticSearch?.modelMirror).trim(),
      rows: (Array.isArray(rows) ? rows : []).map(rowOf),
      job,
      // 「当前推理」一行(内置=GPU/CPU+维度;HTTP=维度/模型名)。见 embedderSnapshot。
      embedder: embedderSnapshot(),
    }
  }

  /**
   * 起一次后台下载。同步返回:成功只代表"已开始",结果(含失败原因)通过
   * `models` 轮询 `job.phase` / `job.error` 拿到。
   */
  function modelDownload(payload) {
    if (models === undefined || models === null) return { ok: false, error: '模型服务未就绪(插件未完成启动)' }
    const id = asText(payload?.id).trim()
    if (id === '') return { ok: false, error: '缺少模型 id' }
    const item = findItem(id)
    if (item === undefined) return { ok: false, error: `未知模型:${id}` }
    const current = models.status()
    if (current !== null && LIVE_PHASES.has(current.phase)) return { ok: false, error: '已有下载在进行中' }
    if (pending !== null) return { ok: false, error: '已有下载在进行中' }

    pendingCancel = false
    pending = { id, phase: 'starting', received: 0, total: Number(item.bytes) || 0, error: '', resumedFrom: 0 }
    // 刻意不 await:`download()` 要跑几分钟,还会把几百 MB 写盘。
    // 失败不吞——它已经写成 job.phase='failed' + job.error,面板照实显示。
    Promise.resolve()
      .then(() => models.download(id))
      .then((result) => {
        if (result?.ok !== true) logger?.info?.(`memory: 模型下载未成功(${id}): ${asText(result?.error)}`)
      })
      .catch((error) => {
        logger?.info?.(`memory: 模型下载异常(${id}): ${reasonOf(error)}`)
      })
      .finally(() => {
        pending = null
        pendingCancel = false
      })
    return { ok: true, started: true, id }
  }

  /**
   * 取消。校验(sha256)阶段没有中断点,如实说"不能取消"而不是回一个假的 ok:true。
   * 启动窗口里 `activeRequest` 还没挂上,`cancel()` 会落空——记下意图,一秒后补一次
   * (那时 `download()` 一定已经进到请求阶段)。
   */
  function modelCancel() {
    if (models === undefined || models === null) return { ok: false, error: '模型服务未就绪(插件未完成启动)' }
    const current = models.status()
    if (current !== null && current.phase === 'verifying') return { ok: false, error: '正在校验文件,这一步不能中断' }
    if (current !== null && current.phase === 'downloading') {
      // 只有真的在下载才算"取消了"。`cancel()` 对 done / failed 的残留任务也会回 true,
      // 而那会把"什么都没发生"报成 ok——面板据此提示"已取消",用户却什么都没停掉。
      return models.cancel() === true ? { ok: true } : { ok: false, error: '取消没有落到实处(下载可能已经结束)' }
    }
    if (pending !== null) {
      pendingCancel = true
      const timer = setTimeout(() => {
        if (pendingCancel && models.status() !== null) models.cancel()
      }, 1000)
      timer?.unref?.()
      return { ok: true, deferred: true }
    }
    return { ok: false, error: '没有正在进行的下载' }
  }

  /** 逐字节核对已装文件(用户自己放进目录的模型也能校验)。 */
  async function modelVerify(payload) {
    if (models === undefined || models === null) return { ok: false, error: '模型服务未就绪(插件未完成启动)' }
    const id = asText(payload?.id).trim()
    if (id === '') return { ok: false, error: '缺少模型 id' }
    if (findItem(id) === undefined) return { ok: false, error: `未知模型:${id}` }
    const current = models.status()
    // 下载/校验进行中时同一个文件正在被写,这时算出来的哈希必然对不上——先拒,别让用户
    // 拿到一条"校验失败"的假结论。
    if (current !== null && current.id === id && LIVE_PHASES.has(current.phase)) {
      return { ok: false, error: '这个模型正在下载,等它完成后再校验' }
    }
    try {
      const result = await models.verify(id)
      return { ok: result?.ok === true, ...(result?.ok === true ? {} : { error: asText(result?.error) || '校验未通过' }) }
    } catch (error) {
      return { ok: false, error: `校验失败: ${reasonOf(error)}` }
    }
  }

  return { modelsAction, modelDownload, modelCancel, modelVerify }
}
