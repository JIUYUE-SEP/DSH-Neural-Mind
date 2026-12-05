/**
 * 记忆页「本地模型 → 本地推理内核」动作:状态 / 安装 / 移除。
 *
 * `runtime` 是 `lib/index.js` 装配好的 `createRuntimeInstaller` 实例
 * (`status / install / remove / entry`)。这里**不另建一个安装器**:两个实例各持一份 job,
 * 面板轮询的那份永远看不到进度,目录口径也会分叉。
 *
 * 安装是**长动作**(65 个包、上百 MB):路由里 await 到结束会撞上网关/浏览器超时,而且这期间
 * 面板拿不到任何进度——所以这里只回"已开始",进度靠面板轮询 `runtimeStatus` 的 `job`。
 * 失败原因(带包名)也由那条轮询读回来(`job.error`)。
 */
import { asText, reasonOf } from './shared.js'

/** 安装器缺席时的统一措辞(与 models/credentials 同口径:如实说未就绪,不假装正在装)。 */
const UNAVAILABLE = '运行时安装器未就绪(插件未完成启动)'

/**
 * 空状态:安装器缺席时面板仍能渲染(字段齐全,只是没有可装的东西)。
 *
 * `supported` 给 `true` 是刻意的:安装器没接线时真正的原因在 `error` 里,面板该走"接口
 * 未就绪"那条路;若这里给 false,会被画成"当前平台不可用",把问题指到错误的方向。
 */
const EMPTY_STATUS = {
  platform: '',
  hostPlatform: '',
  supported: true,
  version: '',
  installed: false,
  dir: '',
  entry: null,
  job: null,
}

export function createRuntimeHandlers({ runtime, logger }) {
  const ready = runtime !== undefined && runtime !== null

  /** `runtimeStatus`:状态 + 安装进度。轮询入口,必须轻(实现里只 stat 文件与读小标记)。 */
  function runtimeStatusAction() {
    if (!ready) return { ok: false, error: UNAVAILABLE, ...EMPTY_STATUS }
    try {
      return { ok: true, ...runtime.status() }
    } catch (error) {
      return { ok: false, error: `读取运行时状态失败: ${reasonOf(error)}`, ...EMPTY_STATUS }
    }
  }

  /**
   * `runtimeInstall`:起一次后台安装。
   *
   * **不 await 到结束**:实现同步返回,这里只把"已开始"翻译成面板认识的 `{ ok, started }`。
   * 忙碌时如实报错(而不是回一个假的 ok:true 让面板以为重新开始装了):本实例正在装、
   * 或另一个安装进程持着安装锁,安装器都会回 `reason: 'busy'` 并带可读的 `error`,
   * 这里原文透传(锁的那条是"另一个安装进程正在进行",比笼统的"已有安装在进行"更能解释
   * 为什么第二个 DSH 实例点不动)。dispose 之后的旧代安装器回 `reason: 'disposed'`。
   */
  function runtimeInstallAction() {
    if (!ready) return { ok: false, error: UNAVAILABLE }
    try {
      const result = runtime.install()
      if (result?.started === true) return { ok: true, started: true }
      const reason = result?.reason
      const error = asText(result?.error) !== ''
        ? asText(result.error)
        : reason === 'busy'
          ? '已有安装正在进行中'
          : reason === 'disposed'
            ? '运行时安装器已释放(插件正在热重建),请稍后再试'
            : '安装未能开始'
      logger?.info?.(`memory: 运行时安装未能开始: ${error}`)
      return { ok: false, error }
    } catch (error) {
      return { ok: false, error: `启动安装失败: ${reasonOf(error)}` }
    }
  }

  /** `runtimeRemove`:删掉整个运行时目录(安装进行中时实现会拒绝,这里如实透传)。 */
  async function runtimeRemoveAction() {
    if (!ready) return { ok: false, removed: false, error: UNAVAILABLE }
    try {
      const result = await runtime.remove()
      if (result?.ok === true) return { ok: true, removed: result.removed === true }
      return { ok: false, removed: false, error: asText(result?.error) || '移除运行时失败' }
    } catch (error) {
      return { ok: false, removed: false, error: `移除运行时失败: ${reasonOf(error)}` }
    }
  }

  return { runtimeStatusAction, runtimeInstallAction, runtimeRemoveAction }
}
