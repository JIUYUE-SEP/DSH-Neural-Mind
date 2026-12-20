/**
 * DSH 记忆插件(设计:DESIGN.md 总览 + docs/design/ 机制细则;§11 实施路线已归 docs/legacy/)。
 *
 * 接线纪律(§3.0):turn/end 按 reason 过滤;先 outbox 后热缓冲;幂等键查重;
 * 自有定时器全部可 dispose;热替换丢内存态,热缓冲与 outbox 落盘可恢复。
 * 降级纪律(§7):一切外部能力 ctx.get 探测,缺席不崩。
 * 配置纪律(§8 v2.0):entry 的 config 就是记忆页编辑的那一段;标了 volatile 的字段
 * 由 Loader **原地提交**新值(整插件不重挂载),读配置经 resolveConfig 实时解包;
 * 变更经 loader/volatile-update 触发热重建(dispose + 按新配置从存储重建)。
 * 含普通字段的变更不走这条路:Loader 整插件重挂载,apply 重新执行。
 */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAudit } from './audit.js'
import { hasVolatileFields, onVolatileUpdate, resolveConfig } from './compat.js'
import { Config, validateChunkConfig } from './config.js'
import { createCurator } from './curate.js'
import { createCurationScheduler } from './curate-schedule.js'
import { dshHomeOf, pathsForDataHome, prepareDataHome, resolveDataHome } from './data-home.js'
import { createEmbedder, createReembedder } from './embed.js'
import { createEmbedRouter } from './embed-route.js'
import { createLocalEmbedder } from './local-embed.js'
import { createLocalReranker } from './local-rerank.js'
import { createModelStore } from './models.js'
import { createRuntimeInstaller } from './runtime.js'
import { createGlobalWriter } from './globalstate.js'
import { createExtractor } from './extract.js'
import { createNoteCapture } from './notes-capture.js'
import { createNoteCurator } from './notes-curate.js'
import { createFeedback } from './feedback.js'
import { createHotBuffer } from './hotbuffer.js'
import { createIdentity, defaultIdentityPath, isRejectedIdentityFile } from './identity.js'
import { hiddenRangesPath, loadHiddenRanges } from './hidden-ranges.js'
import { createInjectionLog } from './injectionlog.js'
import { registerIdentity, registerInjection, registerProfile, registerRules, registerSoul } from './inject.js'
import { createLogSink, wrapLogger } from './logfile.js'
import { resolveOverviewRoute } from './llmroute.js'
import { createOutbox } from './outbox.js'
import { registerApi } from './api.js'
import { createMemoryOps } from './ops.js'
import { batchRoleOf, rolesOfSessionRange } from './provenance.js'
import { reconcileArchiveState, shouldArchive } from './rank.js'
import { createSearch } from './search.js'
import { createSidecar } from './sidecar.js'
import { createSoul, defaultSoulPath, isRejectedSoulFile } from './soul.js'
import { openStore } from './store.js'
import { createUsage } from './usage.js'
import { TurnTracker } from './turns.js'
import { registerTools } from './tools.js'
import { bestEffort, expandUserPath, fireAndForget, nowIso, truncateChars } from './util.js'
import { createSeenWorkspaceRegistry, createWorkspaceResolver, isWorkspaceDisabled } from './workspace.js'

export { Config }
export const name = 'neural-mind'

/** 记忆页 namespace(浏览器半以此为 join key;等于 profile entry id,见 lib/schema.js 顶部)。 */
export const SETTINGS_NS = 'neural-mind'

const SWEEP_INTERVAL_MS = 30 * 60_000

/**
 * 周期补登记孤儿 L0 时的最小年龄(2 分钟)。
 *
 * 为什么需要:清扫是并发跑的,而 `handleTurn` 写完 L0 到 `outbox.register` 之间有几个 await。
 * 清扫若正好在这个窗口里扫到同一条 L0,就会和正常登记各插一行(同一回合两行 outbox)。
 * 等 2 分钟再补:正常情况下那一行早已登记;真失败的(register 抛错)才是孤儿。
 * 启动路径不受这个闸门限制——那一刻没有并发的写入者,写完 L0 就被杀的回合要立即补。
 */
const ORPHAN_BACKFILL_MIN_AGE_MS = 2 * 60_000

const ONBOARDING = `memory: 首次运行 —— 全局记忆池已启用(热缓冲 + 后台提炼 + 混合检索)。
  隐私项可选:privateWorkspaces(只进不出);sensitiveNoCross / sensitiveKeywords 默认关闭(个人使用不需要),要按敏感内容隔离时再打开;
  研究或跨语言用法强烈建议配置 semanticSearch(embedding);办公用户建议为表格/搜索类工具配 toolOutputOverrides;
  注意:落盘明文(本机单人使用为前提);分开目录才有隔离。
  详见插件 README。配置入口:主侧栏「记忆」;或 profile 的 cordis.patch.yml 给 id: neural-mind 行写 config。`

/**
 * 配置来源(§8 v2.0 接缝):
 *
 * 0.1.6 的分层是「schema 默认 ← cordis entry ← settings.yaml 用户层」,靠
 * `settings.installSection` 的 `setSource` 拿到合并结果。0.2.0 换成了 Loader 自己的
 * 一套:entry 的 config **就是**记忆页编辑的那份(设置写入经 configEditor 落进 profile
 * 的 cordis.patch.yml,再走正常 Loader 路径回来)。
 *
 * 其中标了 `.volatile()` 的字段在解析后是**引用对象**,Loader 原地提交新值——所以
 * `resolveConfig(config)` 永远读到当前值,不需要 setSource 这条通道,也不需要缓存。
 * 这里因此是一个纯函数:每次调用都反映最新配置。
 *
 * 含**普通**字段的变更不在此列:Loader 会整插件重挂载,`apply` 重新拿到新 config。
 */
export async function apply(ctx, config) {
  const startupConfig = resolveConfig(config) ?? {}
  // 数据目录准备要先于第一行 logger：它可能需要把旧日志移入新目录。测试进程默认不碰真实
  // 主目录；只有新功能的受控子进程/显式开关才执行真实迁移（其余单测直接测 data-home）。
  const isTestRunner = process.env.NODE_TEST_CONTEXT !== undefined
    || process.execArgv.some((arg) => arg === '--test' || arg.startsWith('--test-'))
  const requestedHome = resolveDataHome(startupConfig.dataDir, process.env)
  let homeResult
  if (!isTestRunner || process.env.NEURAL_MIND_TEST_DATA_HOME === '1') {
    try {
      homeResult = await prepareDataHome({
        configured: startupConfig.dataDir,
        env: process.env,
        skipLog: process.env.NEURAL_MIND_LOG_PATH !== undefined && process.env.NEURAL_MIND_LOG_PATH !== '',
      })
    } catch (error) {
      const legacy = pathsForDataHome(dshHomeOf(process.env), process.env)
      homeResult = {
        dataHome: legacy.home,
        paths: legacy,
        warnings: [{ code: 'data-home-preparation-failed', message: `数据目录准备异常（${error?.message ?? error}），继续使用原 DSH 数据位置` }],
        changed: [],
        backupRoot: null,
        fallback: true,
        hiddenTrusted: true,
        hiddenGuardReason: '',
      }
    }
  } else {
    // 单测也必须与开发机真实家目录隔离：无显式测试环境变量时落到进程专属临时沙箱，
    // 只做只读空目录解析，不创建、不迁移，避免刷到真实 SOUL/隐藏范围或清理真实孤儿文件。
    const explicitTestHome = typeof process.env.NEURAL_MIND_HOME === 'string' && process.env.NEURAL_MIND_HOME.trim() !== ''
    const sandboxHome = explicitTestHome ? requestedHome.path : join(tmpdir(), `neural-mind-test-sandbox-${process.pid}`)
    homeResult = {
      dataHome: sandboxHome,
      paths: pathsForDataHome(sandboxHome, process.env),
      warnings: requestedHome.warning ? [requestedHome.warning] : [],
      changed: [],
      backupRoot: null,
      fallback: false,
      hiddenTrusted: true,
      hiddenGuardReason: '',
    }
  }
  const dataHome = homeResult.dataHome
  const homeWarnings = homeResult.warnings.map((warning) => warning.message ?? String(warning))
  /**
   * 运行日志落地(0.7.0,§13):宿主的 logger 默认级别下 info/warn 不可达,桌面版也没有
   * stderr —— "详情见插件日志"一直没有可看的东西。这里把**已有的 logger.info/warn/error
 * 调用**原样抄一份到插件数据主目录的 `logs/neural-mind.log`（默认 `~/.dsh-neural-mind/logs/neural-mind.log`）,不改变任何调用点、不二次格式化。
   *
   * 必须先于第一次 logger 调用构造:boot 第一行就失败时,API 还没注册,日志文件是用户
   * 下一次启动唯一能翻到的现场。
   *
   * 测试进程会继承开发机的 DSH_HOME:默认不往真实运行日志里写测试噪声。需要验证日志落地的
   * 用例用 NEURAL_MIND_LOG_PATH 指到临时目录(test/visibility.test.mjs)。
   */
  const logPathOverride = typeof process.env.NEURAL_MIND_LOG_PATH === 'string' && process.env.NEURAL_MIND_LOG_PATH !== ''
    ? process.env.NEURAL_MIND_LOG_PATH
    : undefined
  const logSink = createLogSink({
    path: logPathOverride === undefined ? homeResult.paths.log : logPathOverride,
    enabled: !isTestRunner || logPathOverride !== undefined,
  })
  const logger = wrapLogger(ctx.logger('memory'), logSink)
  if (homeResult.changed.length > 0) {
    logger.info(`memory: 插件数据已准备到 ${dataHome}（本次迁移/切换: ${homeResult.changed.join(', ')}${homeResult.backupRoot === null ? '' : `；旧数据备份: ${homeResult.backupRoot}`}）`)
  }
  for (const message of homeWarnings) {
    logger.warn(`memory: 数据目录: ${message}`)
    process.stderr.write(`[memory] 数据目录: ${message}\n`)
  }

  /** 读当前配置(volatile 引用已解包成纯值)。 */
  const getConfig = () => resolveConfig(config)

  // scope 已按产品决策固定 global;旧 profile 里的字段不丢弃、不报错,只提醒迁移。
  const legacyScope = resolveConfig(config)?.scope
  if (legacyScope !== undefined) {
    process.stderr.write(`[memory] scope 已停用(旧值 ${String(legacyScope)}),检索固定 global;可从 profile 配置中删除该字段\n`)
  }

  // 回合累积与事件监听跨热重建存活:重建期间的合格回合进 pendingPkgs,
  // 新运行时就绪后统一消化,一个都不丢。
  const turns = new TurnTracker()
  const pendingPkgs = []
  /**
   * boot 各代共享的可变句柄(跨热重建存活)。
   * session/event 监听、边车与 reboot 的失败兜底都挂在 apply 作用域上;boot 拆成模块级
   * wire* 之后,这些"必须活过一代"的东西统一从这里读写,每代自己的句柄由 wire 函数返回。
   */
  const shared = {
    /**
     * 本代 boot 打开、但还没成功交回 cleanup 的存储域。
     * boot 在中途抛错时，返回值（cleanup）根本不存在，谁都关不掉它 → 旧 domain 一直开着，
     * 下次 open 撞 already-open 后静默降级纯内存态。交给 reboot 的 catch 兜底关闭。
     */
    bootingStore: null,
    /** 最近一次成功 boot 的 audit(仅供"启动失败"落一条可诊断记录;失败后清空)。 */
    auditRef: null,
    /** 当前这一代的 audit / 预热函数:边车是进程级、跨热重建存活,必须读最新值。 */
    currentAudit: null,
    currentWarm: async () => false,
    /** 当前这一代的回合处理入口(激活前为 null,合格回合先攒进 pendingPkgs)。 */
    handleTurnFn: null,
    /** 回合开始时顺手预热工作区解析的入口。 */
    warmWorkspaceFn: null,
    /** 存储晚到恢复只挂一次(避免反复重建) */
    storageRecoveryArmed: false,
  }
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start') shared.warmWorkspaceFn?.(session.header?.cwd)
    let pkg = null
    try {
      pkg = turns.onEvent(session, event)
    } catch (error) {
      logger.info(`memory: 回合累积失败(已跳过): ${error?.message ?? error}`)
    }
    if (pkg === null) return
    if (shared.handleTurnFn !== null) fireAndForget(shared.handleTurnFn(pkg), logger, 'memory: 回合写入')
    else pendingPkgs.push(pkg)
  })

  let alive = true
  let cleanup = async () => {}
  let rebooting = false
  let rebootAgain = false
  /**
   * 启动健康(§13 可观测性):回合管道到底有没有接上。
   * 之前"页面开着但回合永远不记录"是**静默**的——boot 在 registerApi 之后、
   * `handleTurnFn = handleTurn` 之前抛错,就没留下任何用户可见线索。
   * 现在:状态进 /neural-mind/api 的 stats,记忆页诊断卡能报警;失败也落一条审计(存储可用时)。
   */
  const health = { state: 'booting', error: '', at: '', warnings: [] }
  for (const message of homeWarnings) {
    if (!health.warnings.includes(message)) health.warnings.push(message)
  }

  // 本地 embedding 边车(§5 v1.9):随 dsh 进程生灭,跨热重建存活——
  // 记忆页改一次配置会热重建,边车不能跟着重启(否则每次保存都重拉一遍模型)。
  // 预热必须走"当前这一代"的 embedder:插件先按 cordis 基座配置 boot 一次
  // (那时 baseUrl/modelId 还是空的),设置层附着后才热重建出真正可用的 embedder。
  // 边车是进程级的、不随热重建重启,若抓住第一代的闭包去预热,就会出现
  // "available() 立刻 false → 0ms 预热失败"这种哑火(实测踩过)。
  // 所以 currentAudit / currentWarm 放在 shared:每代 boot 覆盖,边车总读最新一代。
  const sidecar = createSidecar({
    getCfg: () => getConfig()?.semanticSearch,
    logger,
    report: (kind, detail) => fireAndForget(shared.currentAudit?.write(kind, detail), logger, `memory: ${kind}`),
  })

  async function boot(cfg) {
    validateChunkConfig(cfg)
    const rankCfg = { ...cfg.decay, ...cfg.scoring }
    // deps 是"组装台":每个 wire 函数只拿到它之前已建好的句柄,产出自己那一份;
    // boot 只决定顺序、合并句柄,不碰子系统内部(依赖方向严格单向)。
    const deps = {
      ctx,
      logger,
      rankCfg,
      health,
      sidecar,
      turns,
      pendingPkgs,
      reboot,
      isAlive: () => alive,
      shared,
      logSink,
      dataHome,
      dataPaths: homeResult.paths,
      hiddenGuardReason: homeResult.hiddenGuardReason ?? '',
      disposers: [],
    }
    const storage = await wireStorage(cfg, deps)
    if (storage === null) return async () => {}
    Object.assign(deps, storage)
    Object.assign(deps, await wireEmbedding(cfg, deps))
    Object.assign(deps, await wireReadPath(cfg, deps))
    Object.assign(deps, await wireWritePath(cfg, deps))
    Object.assign(deps, wireCuration(cfg, deps))
    Object.assign(deps, await wireSurface(cfg, deps))
    Object.assign(deps, await wireTurnPipe(cfg, deps))
    Object.assign(deps, await wireMaintenance(cfg, deps))
    // 这一代活下来了：存储域的所有权正式交给下面的 cleanup，reboot 的 catch 不再兜底。
    shared.bootingStore = null
    return createCleanup(deps)
  }

  /** 串行热重建;重建期间的新请求合并为最后一次。 */
  async function reboot() {
    if (rebooting) {
      rebootAgain = true
      return
    }
    rebooting = true
    health.state = 'booting'
    try {
      do {
        rebootAgain = false
        try {
          await cleanup()
        } catch (error) {
          // cleanup 里跑的是第三方 disposer 与 store.close():任何异常都不能逃逸成 unhandledRejection
          // (Node 默认 --unhandled-rejections=throw → 整个进程崩)
          logger.info(`memory: 热重建清理失败(继续引导新运行时): ${error?.message ?? error}`)
          process.stderr.write(`[memory] 热重建清理失败(继续): ${error?.message ?? error}\n`)
        }
        if (!alive) return
        try {
          cleanup = await boot(getConfig())
        } catch (error) {
          // 启动失败 = 插件停用但对话照常;logger 默认部署不可达,stderr 留一行
          const message = error?.message ?? String(error)
          health.state = 'failed'
          health.error = message
          health.at = nowIso()
          logger.info(`memory: 启动失败(对话照常,记忆停用): ${message}`)
          process.stderr.write(`[memory] 启动失败,记忆插件未生效: ${message}\n`)
          // 能落盘就落一条:否则用户只能在 stderr 里找(桌面版通常看不到)
          const failedAudit = shared.auditRef
          shared.auditRef = null
          if (failedAudit !== null) await bestEffort(failedAudit.write('boot-failed', message))
          // 失败的那一代已经打开了存储域却没有 cleanup 可交：这里补关，否则旧 domain
          // 一直开着，下次 open 撞 already-open 会静默降级成纯内存态。
          const orphanStore = shared.bootingStore
          shared.bootingStore = null
          if (orphanStore !== null) await bestEffort(orphanStore.close())
          cleanup = async () => {}
        }
      } while (rebootAgain)
    } finally {
      rebooting = false
    }
  }

  // 启动:配置直接来自 entry(volatile 引用由 getConfig 实时解包,§8 v2.0)。
  // **必须 await 第一次 boot**:工具与注入的注册都在 boot 内落地;apply 若提前返回,
  // 宿主可能在注册完成前就解析首轮工具集(DSH 0.2.2-rc.1 实测:冷启动首轮
  // memory_remember 报 unknown tool、注入为 0)。boot 失败由 reboot 内部吞掉并记
  // health/stderr,不会阻断宿主(与"对话照常"的既有纪律一致)。
  await reboot()

  // ── 设置接缝(§8 v2.0)────────────────────────────────────────────────────
  //
  // 0.2.0 的 `settings` 服务**不再**让插件登记自己的 namespace:entry 的 config 就是
  // 那一段,记忆页按 entry id(本插件是 `neural-mind`)寻址。插件这边只剩两件事:
  //
  //  ① `configure({ auto: false }, ctx.fiber)`:声明"这个插件自带页面"。
  //     这是**前向兼容,不是救火**:0.2.0-rc.1 的发行版前端并不按 schema 自动生成配置页
  //     (官方 `dsh-settings/README.zh.md` 自陈"目前没有已发布的客户端用它",实测发行包
  //     `dsh-web-frontend` 里 `autoGenerate` 零命中,记忆页走 `main` 槽 + 侧栏 `sidebar.panellist`)。
  //     登记它的意义是:将来若有客户端按 `autoGenerate` 生成表单,不会和本页撞成两个入口。
  //     策略挂在**插件自己的 fiber** 上,所以要显式传 `ctx.fiber`(不传会记到 settings 服务
  //     自己的 fiber 上,那条策略永远匹配不到任何 entry)。重复登记会抛,故 catch 后只留痕。
  //     `configure()` 返回注销器,官方姿势是登记进插件自己的 effects(策略表按 fiber 强引用,
  //     不撤销就会在每次重挂载后留住一个已销毁的 fiber)。
  //
  //  ② `loader/volatile-update` → 读新值 → 热重建。Loader 在"只有 volatile 字段变了"时
  //     原地提交引用并 emit 这个事件(整插件不重挂载);含普通字段的变更走另一条路
  //     ——整插件重挂载、`apply` 重新执行——两者最终都落到 `reboot()` 同一入口。
  //     一个不显眼的例外:`_commitVolatile` 里新值**解析失败**时(非法取值),Loader 只
  //     `logger.warn` 并保持旧引用、**既不重挂载也不发事件**(raw 已存下,下次激活才生效)。
  //     所以"记忆页保存了却没动静"是这条路径的真实可能,不是本插件的 bug;审计与日志里查不到
  //     它(宿主 warn 在插件 ctx 之外),真机排查时按 stderr 的宿主 warn 找。
  //
  // settings 服务缺席时两条都不挂:配置仍走 profile 的 cordis.patch.yml,改动照样生效。
  ctx.inject(['settings'], (settingsCtx) => settingsCtx.effect(() => {
    try {
      return settingsCtx.settings.configure({ auto: false }, ctx.fiber)
    } catch (error) {
      logger.info(`memory: 自动配置页策略登记失败(自带页面不受影响): ${error?.message ?? error}`)
    }
  }, 'memory: settings presentation'))
  ctx.effect(() => onVolatileUpdate(ctx, (paths) => {
    fireAndForget(
      (async () => {
        const words = paths.map((p) => (Array.isArray(p) ? p.join('.') : String(p))).join(', ')
        logger.info(`memory: 配置已更新(${words || 'volatile'}),热重建中`)
        await reboot()
      })(),
      logger,
      'memory: volatile 重配置',
    )
  }), 'memory: volatile config watch')

  // 可观测性(§13 工程结论):"记忆页看不到配置"是本插件最容易静默失败的一环——
  // 多半是 Config 里一个 volatile 字段都没标,或 Schemastery 太旧没有 `.volatile()`。
  // 不阻塞启动,但必须留一行 stderr,否则用户只会看到"设置里没有记忆的配置项"。
  if (!hasVolatileFields(config)) {
    process.stderr.write(
      '[memory] 未检测到 volatile 配置字段:记忆页不会显示本插件的配置表单'
      + '(旧版 Schemastery 无 .volatile();或 Config 未标记)。其余功能照常。\n',
    )
  }

  ctx.effect(() => async () => {
    alive = false
    shared.handleTurnFn = null
    // 先收边车再拆存储:顺序无关紧要,但放在最前面能让"dsh 关 → 服务关"尽早发生
    // (真正的兜底是边车的 stdin EOF:即便这里没跑到,kill -9 也不会留孤儿)
    sidecar.dispose()
    try {
      await cleanup()
    } catch (error) {
      // 插件卸载路径同样不许把异常抛回宿主(实测:store.close() 抛错会直接让宿主 dispose 失败)
      logger.info(`memory: 卸载清理失败: ${error?.message ?? error}`)
      process.stderr.write(`[memory] 卸载清理失败: ${error?.message ?? error}\n`)
    }
  }, 'memory: lifecycle')
}

// ── boot 子系统接线 ──────────────────────────────────────────────────────────
// boot 只按生命周期顺序调用这些函数,并把返回句柄并进 deps;依赖方向严格单向:
// 每个函数只使用 deps 里已经建好的句柄,自己产出的句柄放回返回值。
// 每个函数头部都写了失败语义——这是读接线代码时最需要先知道的事。

/**
 * 存储与观测接线:打开存储域 → 工作区解析器 → 审计 / 使用观测。
 *
 * 失败时:任何一步抛出都直接逃出 boot,由 reboot 的 catch 记 health/stderr 并落一条
 * boot-failed 审计;已打开但还没交接的存储域由 shared.bootingStore 兜底关闭。
 * 特例:isAlive() 已为 false(插件正在卸载)时自行 close 并返回 null,boot 交空 cleanup。
 */
async function wireStorage(cfg, deps) {
  const { ctx, logger, shared, health } = deps
  const store = await openStore(ctx, logger, { timeoutMs: cfg.storageOpenTimeoutMs })
  if (!deps.isAlive()) {
    await store.close()
    return null
  }
  // 交给 reboot 的 catch:boot 后半段任何一步抛错，都由它关掉这一代已打开的存储域。
  shared.bootingStore = store

  const workspace = createWorkspaceResolver({ privateWorkspaces: cfg.privateWorkspaces })
  // 工作区选择器的数据源:记录"见过的工作区"(停用的也记,否则 UI 里消失后无法再启用)
  const noteSeenWorkspace = createSeenWorkspaceRegistry({ store, logger })
  shared.warmWorkspaceFn = (cwd) => fireAndForget(workspace.resolve(cwd), logger, 'memory: 籍贯预解析')
  // 降级账(§5:降级率供校准)落审计 → 先建 audit 再建 embedder
  const audit = createAudit({ store, logger })
  shared.auditRef = audit
  shared.currentAudit = audit
  // §16.14.2 禁止区间:启动时**先于**提炼激活加载(必须先于 `extractor.flushAll()`,
  // 所以放在 storage 这一段而不是维护段)。它不挂在整理层上、不受 curationEnabled 影响:
  // 整理关了,遗忘保护也得在。失败是 fail-closed:提炼停摆 + 健康告警,不许"记一条审计继续跑"。
const hiddenRanges = await loadHiddenRanges(hiddenRangesPath(process.env, deps.dataHome, deps.dataPaths), { logger, audit, forceBlockedReason: deps.hiddenGuardReason })
  if (hiddenRanges.blocked === true) {
    const message = `禁止区间保护不可用(提炼已停,记忆写入与注入照常):${hiddenRanges.reason}`
    health.warnings.push(message)
    process.stderr.write(`[memory] ${message}\n`)
    logger.info(`memory: ${message}`)
  }
  // §14 使用观测(0.6.7):独立短命域。读回已有遥测 + 起清理定时器;
  // 域不可用或 usageLog=false 时整体退化为"未落盘"(等价 0.6.6 行为),不抛错。
  const usage = createUsage({ store, cfg, audit, logger, health: deps.health })
  await usage.start()
  return { store, workspace, noteSeenWorkspace, audit, usage, hiddenRanges }
}

/**
 * 向量与模型接线:运行时安装器 / 注入反馈 / 模型目录 → 内置+外部 embedder → 分路 router。
 *
 * 失败时:构造抛错会逃出 boot(插件停用、对话照常,由 reboot 记录);
 * `embedder.load()` 故意不 await 也不看返回值——加载失败只让向量路降级,不影响启动。
 */
async function wireEmbedding(cfg, deps) {
  const { ctx, logger, store, audit } = deps
  // 模型目录与下载器(P1):目录留空时跟着插件数据主目录走,不污染系统目录;
  // 已安装判定只看文件大小,完整校验在下载结束/手动校验时做(启动时不重算几百 MB 的哈希)。
  // 本地推理内核(P1):插件默认不带原生二进制,由面板按钮按清单自己装到数据主目录的 runtime/。
  // 装完之后 local-embed 用它的绝对入口路径 import——绕开 pnpm 的安装脚本拦截。
  const runtime = createRuntimeInstaller({ cfg: cfg.semanticSearch, logger, dir: runtimeDirOf(process.env, deps.dataHome, deps.dataPaths) })
  // 注入标注(P2):用户对每条注入的判断,存在 global 槽里(独立于注入日志这类进程内缓冲)。
  // 它只服务面板的准确率统计,不参与注入选择——没有任何自动调参路径读它。
  const feedback = createFeedback({ store, logger })
  const models = createModelStore({
    cfg: cfg.semanticSearch,
    logger,
    dir: modelDirOf(cfg.semanticSearch, process.env, deps.dataHome, deps.dataPaths),
  })
  // 向量后端(§5 P4/D8):内置与外部**可以并存**,交给 router 按工作区类别分路
  // (隐私 → 只用内置;公开 → 外部优先、失败回落内置;写入公开记忆要存两套)。
  // 只配了一个后端时 router 是单路透传,行为与 0.7.0 之前逐字一致——既有的注入/检索
  // 用例就是这份保护。判定口径:
  //  - 内置:localModelPath 非空(模型文件路径就是它的启用开关);
  //  - 外部:baseUrl 与 modelId 都非空(凭据由 createEmbedder 自己解析,拿不到就自然不可用)。
  const semanticCfg = cfg.semanticSearch
  // 总开关关闭(enabled!==true):仍按配置构造 lane,但模块级守门让它们的自动路径全程关闭
  // (不 load、不查询、不写向量、不预热);router 只把 enabled 的 lane 放进自动路由,
  // 所以自动路径零本地模型加载、零外部请求。保留构造是为了「测试连接」这个唯一显式例外:
  // 用户亲手点击 probe 时仍能探到已配置的后端(只跑一条固定短文本)。runtime/models 管理
  // 对象照旧创建(模型下载/管理与向量路是否启用无关)。
  const lanesEnabled = semanticCfg.enabled === true
  const localEmbedder = semanticCfg.localModelPath !== ''
    ? createLocalEmbedder({
      cfg: semanticCfg,
      chunkCfg: cfg,
      logger,
      // 已装好内核时优先用运行时目录里的那一份(不依赖 node_modules 解析)。
      runtimeEntry: () => runtime.entry(),
      // 本地推理的降级也要进同一本降级账(HTTP 通道那边由 embed.js 自己记):
      // 否则"内置推理一直失败"在审计里完全看不见,§5 的降级率校准会漏掉这一档。
      onDegraded: (reason) => fireAndForget(
        audit.write('embed-degraded', `local model=${semanticCfg.localModelId || semanticCfg.localModelPath} ${reason}=1`),
        logger,
        'memory: 降级审计',
      ),
    })
    : null
  const externalEmbedder = semanticCfg.baseUrl !== '' && semanticCfg.modelId !== ''
    ? createEmbedder({ cfg: semanticCfg, chunkCfg: cfg, ctx, logger, audit })
    : null
  const embedder = createEmbedRouter({
    local: localEmbedder,
    external: externalEmbedder,
    privateWorkspaces: cfg.privateWorkspaces,
    logger,
  })
  // 可选本地重排：未填重排模型路径或总开关关闭时根本不构造；配置了也只在向量路启用时
  // 后台加载，加载失败只让重排不可用，检索自动回退原余弦路径。
  const rerankCfg = cfg.rerank ?? {}
  const localReranker = lanesEnabled && rerankCfg.enabled !== false && typeof rerankCfg.modelPath === 'string' && rerankCfg.modelPath.trim() !== ''
    ? createLocalReranker({
      cfg: rerankCfg,
      logger,
      runtimeEntry: () => runtime.entry(),
      onDegraded: (reason) => fireAndForget(
        audit.write('rerank-degraded', `local reranker ${reason}=1`),
        logger,
        'memory: 重排降级审计',
      ),
    })
    : null
  // 内置推理要**在启动时就把模型读进来**:加载 + 预热要几秒,等第一次注入才加载必然超时。
  // 失败不抛(缺依赖/模型不存在都只是让向量路不可用),所以这里吞掉返回值。
  // 总开关关闭时不调用 load:router 的活动 lane 为空,load 不会加载任何东西,available 明确为 false;
  // 显式 probe 是唯一允许触碰 enabled=false 后端的入口。
  if (lanesEnabled) {
    void embedder.load()
    localReranker?.load?.()?.catch?.(() => {})
  }
  return { runtime, feedback, models, embedder, reranker: localReranker }
}

/**
 * 读路径接线:检索器 → 边车预热 → SOUL 镜像 → 身份卡镜像。
 *
 * 失败时:检索器构造、SOUL / 身份卡构造或 refresh 抛错都逃出 boot;边车启动失败只记一行 info
 * (向量路照常降级),不阻断启动。reembedderSlot 是本代的空槽,由 wireMaintenance 填。
 */
async function wireReadPath(cfg, deps) {
  const { logger, store, audit, embedder, shared } = deps
  // 维度防呆的自愈钩子:检索发现库里向量维度与当前端点不符 → 触发一次重嵌入。
  // 先留空槽后赋值:search 建在 reembedder 之前(它只需要一个"该跑了"的信号,不依赖实例)。
  const reembedderSlot = { current: null }
  const search = createSearch({
    cfg,
    rankCfg: deps.rankCfg,
    embedder,
    reranker: deps.reranker ?? null,
    logger,
    turns: deps.turns,
    onVectorMismatch: () => reembedderSlot.current?.kick(),
  })

  // 边车:端口没人听才拉起(幂等;已有外部服务则记一条 external 后不插手);
  // 开了 autoStartWarmup 时,就绪后顺手预热——用真实 embedder,预算宽松(冷加载几十秒)
  shared.currentWarm = () => embedder.warm()
  void deps.sidecar.ensure(() => shared.currentWarm())
    .catch((error) => logger.info(`memory: 边车启动失败(向量路照常降级): ${error?.message ?? error}`))

  // SOUL 自我设定(§4.4):真相源是文件,启动时读一次进内存镜像;
  // 之后由 pre-step 轮询(外部手改)、soul_propose 工具与记忆页刷新
  // 配置卫生:soulFile 只写一个 `~` 指家目录本身(读必失败)——拒绝取值、回退默认,并留痕。
  // 留 stderr 一行是因为默认日志级别下 logger.info 不可达(§13 的启动级失败纪律)。
  if (isRejectedSoulFile(cfg.soulFile)) {
    process.stderr.write('[memory] soulFile 配成 "~"(那是家目录,不是文件):已改按默认路径处理;要家目录请写 "~/SOUL.md"\n')
    await bestEffort(audit.write('soul-path-rejected', `soulFile=${JSON.stringify(cfg.soulFile)} 指向目录,已回退 ${defaultSoulPath(process.env, deps.dataHome, deps.dataPaths)}`))
  }
  const soul = createSoul({ cfg, store, audit, logger, dataHome: deps.dataHome, dataPaths: deps.dataPaths })
  await soul.refresh('boot')

  // 身份卡(§17):真相源同样是文件,启动时读一次进内存镜像;之后由 pre-step 轮询
  // (外部手改)与记忆页快照刷新。路径卫生同 soulFile:光写 `~` 指家目录本身(读必失败),
  // 拒绝取值、回退默认,并留痕(stderr 一行是因为默认日志级别下 logger.info 不可达)。
  if (isRejectedIdentityFile(cfg.identityFile)) {
    process.stderr.write('[memory] identityFile 配成 "~"(那是家目录,不是文件):已改按默认路径处理;要家目录请写 "~/IDENTITY.md"\n')
    await bestEffort(audit.write('identity-path-rejected', `identityFile=${JSON.stringify(cfg.identityFile)} 指向目录,已回退 ${defaultIdentityPath(process.env, deps.dataHome, deps.dataPaths)}`))
  }
  const identity = createIdentity({ cfg, audit, logger, dataHome: deps.dataHome, dataPaths: deps.dataPaths })
  await identity.refresh('boot')
  return { search, soul, identity, reembedderSlot }
}

/**
 * 写路径接线:L0 热缓冲 / outbox → 启动时重建内存语料 → 提炼调度器 → 回合处理函数。
 *
 * 失败时:任何构造或 pruneBatchPayloads 抛错都逃出 boot(这一代停用,由 reboot 记录);
 * handleTurn 只在这里定义、不执行,由 wireTurnPipe 在注册完成后激活。
 */
async function wireWritePath(cfg, deps) {
  const { ctx, logger, store, audit, embedder, search, usage, soul, health } = deps
  let extractorRef = null
  const hotbuffer = createHotBuffer({
    store, search, cfg, embedder, audit, logger,
    onFuse: (sessionId) => extractorRef?.forceSession(sessionId),
    // R16:删"未消化"L0 副本前确认原文仍能从会话日志读回(读不回则保留并告警——
    // 用户关掉提炼后,L0 可能是唯一一份;DESIGN §3.1/§9.9)。服务缺席同样按读不回处理。
    restoreCheck: async (entry) => {
      const sessionQuery = ctx.get('sessionQuery')
      if (sessionQuery === undefined) return false
      try {
        const snapshot = await sessionQuery.readSession(entry.sessionId)
        const events = snapshot?.events ?? []
        return Number.isFinite(entry.startSeq) && Number.isFinite(entry.endSeq)
          && events.some((e) => e.seq >= entry.startSeq && e.seq <= entry.endSeq)
      } catch {
        return false // 读盘失败 = 读不回:保留副本,等下次清扫复查
      }
    },
  })
  const outbox = createOutbox({ store, cfg, audit, logger })

  // 启动即重建内存语料(热替换丢内存态,落盘可恢复,§3.0)
  search.rebuild(
    [...store.memories.entries()].map(([, v]) => v),
    [...store.hotbuffer.entries()].map(([, v]) => v),
    [...(store.notes?.entries?.() ?? [])].map(([, v]) => v),
  )

  const extractor = cfg.memoryPipeline === 'legacy'
    ? createExtractor({
      ctx, store, cfg, rankCfg: deps.rankCfg, search, hotbuffer, outbox, turns: deps.turns, audit, embedder, logger, usage, soul,
      hiddenRanges: deps.hiddenRanges,
    })
    : createNoteCapture({
      ctx, store, cfg, hotbuffer, outbox, turns: deps.turns, audit, logger, usage, soul,
      hiddenRanges: deps.hiddenRanges,
      onCaptured: () => deps.curator?.request?.(),
    })
  extractorRef = extractor
  await extractor.pruneBatchPayloads()

  // 同一回合的重复投递(事件总线重放/重投):进程内先按 (sessionId, turn) 占位,防止两个
  // 并发 handleTurn 都跑到"写 L0 之前"的查重;串行/跨重启的重投由 L0 终态 + register 兜底。
  const turnClaims = new Set()
  let inflightTurns = 0
  const turnQuietWaiters = new Set()
  /** 等本代已开始的回合写入收尾(热重建 cleanup 在关存储前调用,有上限)。 */
  function waitTurnsIdle(timeoutMs = 1500) {
    if (inflightTurns === 0) return Promise.resolve(true)
    return new Promise((resolve) => {
      let settled = false
      const onIdle = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(true)
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        turnQuietWaiters.delete(onIdle)
        resolve(false)
      }, Math.max(0, timeoutMs))
      timer.unref?.()
      turnQuietWaiters.add(onIdle)
    })
  }
  function settleTurn() {
    inflightTurns -= 1
    if (inflightTurns > 0) return
    for (const onIdle of [...turnQuietWaiters]) onIdle()
    turnQuietWaiters.clear()
  }

  const handleTurn = async (pkg) => {
    const claimKey = `${pkg.sessionId}\u0000${pkg.turn}`
    if (turnClaims.has(claimKey)) return
    turnClaims.add(claimKey)
    inflightTurns += 1
    try {
      const ws = await deps.workspace.resolve(pkg.cwd)
      fireAndForget(deps.noteSeenWorkspace(ws), logger, 'memory: 记录见过的工作区')
      // 工作区停用(v1.14):完全不介入——不登记 outbox、不写热缓冲(也就不会产生提炼)
      if (isWorkspaceDisabled(ws.id, cfg.disabledWorkspaces)) return
      // 同一 (sessionId, turn) 已经有 L0 副本 = 重复投递(或重启重放):不再写第二条 L0。
      const existing = typeof hotbuffer.findByTurnAll === 'function'
        ? hotbuffer.findByTurnAll(pkg.sessionId, pkg.turn)
        : [hotbuffer.findByTurn(pkg.sessionId, pkg.turn)].filter((v) => v !== undefined)
      if (existing.length > 0) {
        const terminal = existing.some(({ entry }) => (
          entry.digested === true || entry.hidden === true || entry.deadLettered === true
        ))
        if (terminal) {
          // 已消化/已隐藏(硬遗忘)/已死信:该回合已有结论,不再写 L0、不再登记、不再询问模型。
          // 顺手把同回合残留的未消化副本补标(旧版本的重复投递留下的第二条),避免日后被
          // registerOrphans 当孤儿再提炼;补标失败也不影响幂等——补登记会跳过有终态副本的回合。
          const stale = existing.filter(({ entry }) => entry.digested !== true).map(({ id }) => id)
          if (stale.length > 0) await bestEffort(hotbuffer.markDigested(stale))
          return
        }
        // 还有点未消化的既有副本:复用那条 L0,只尝试补登记(不重写 L0)。已有任何状态的
        // outbox 行时 register 返回 false(重试/放弃语义归 outbox 自己)。
        if (!cfg.extractEnabled) return
        const registered = await outbox.register(pkg, ws)
        if (!registered) return
        hotbuffer.checkFuse?.(pkg.sessionId)
        extractor.notifyTurn(pkg)
        return
      }
      // 顺序纪律(0.7.0 修正):先写热缓冲 L0(§3.1),成功后再登记 outbox(§3.2)。
      // 反过来只剩"有 L0、没 outbox 引用",那是**可恢复**的:registerOrphans 会从 L0
      // 补登记(启动后置步骤 + 周期清扫,见 backfillOrphanL0)。所以顺序必须 L0 在前。
      const entry = await hotbuffer.writeTurn(pkg, ws)
      // 渲染后正文为空 = 没有可提炼的内容(§3.1 的空回合)。此时登记 outbox 只会造出
      // 一行没有 L0 的悬空引用(旧顺序下重启即被标 skipped),直接收尾。
      if (entry === null) return
      if (!cfg.extractEnabled) return
      // 去重归 outbox.register:同回合(sessionId+turn)或同区间的任何状态行都返回 false。
      const registered = await outbox.register(pkg, ws)
      if (!registered) return // 幂等键命中,防重复提炼
      // 保险丝必须在登记成功之后:flush 的 pendingFor 才看得到本回合。
      hotbuffer.checkFuse?.(pkg.sessionId)
      extractor.notifyTurn(pkg)
    } catch (error) {
      // 失败以前只有 fireAndForget 的一行 logger.info(默认日志级别不可达),用户完全看不到
      // 这一轮丢了。这里复用既有的两条通道,不新造一套:health.warnings 进记忆页诊断卡 /
      // `/neural-mind/api` 的 stats,审计留一条可翻案的记录。
      const message = error?.message ?? String(error)
      // 用热缓冲里的实际结果判定,而不是"函数有没有正常返回":写入中途抛错
      // (例如 put 成功、后面的步骤失败)时,按表里的 L0 判断才不会谎报"未落盘"。
      const l0OnDisk = hotbuffer.findByTurn(pkg.sessionId, pkg.turn) !== undefined
      const warning = l0OnDisk
        ? `回合登记失败(L0 已落盘,等下一轮补登记): ${message}`
        : `回合写入失败(L0 未落盘,该回合没进记忆): ${message}`
      // 同一条告警不重复堆(存储坏掉时每回合都会失败);审计仍逐条写,带会话与回合号。
      if (!health.warnings.includes(warning)) health.warnings.push(warning)
      await audit.write('turn-write-failed', `回合 ${pkg.sessionId}#${pkg.turn} ${warning}`, pkg.sessionId)
      throw error // 冒出来:外层 fireAndForget 仍留一行日志,调用方也能看到失败
    } finally {
      turnClaims.delete(claimKey)
      settleTurn()
    }
  }
  return { hotbuffer, outbox, extractor, handleTurn, waitTurnsIdle }
}

/**
 * 整理层接线(§16.8):编排实例 + 定时调度 + 手动入口(`curateNow`)。
 *
 * 失败语义:构造与接线都不抛错——域不可用、模型服务缺席、路由没就绪都是**运行时降级**
 * (整理照跑,概览跳过),不能让整理层把整代插件拖垮。
 * 生命周期:定时器与手动入口都挂 `ctx.effect` 的 disposer,热重建/卸载时解绑不泄漏(§16.8.2)。
 * `curationEnabled` 的判定**只在调度器内部一处**(`lib/curate-schedule.js`):关闭 → 不挂定时器、
 * 手动入口回 `curation-disabled`。所以这里**总是**建调度器,不再自己判开关——两处判定迟早会漂
 * (旧接线在关闭时干脆不建调度器,手动入口于是回"没接线",和设计的"已关闭"不是一回事)。
 */
function wireCuration(cfg, deps) {
  const { ctx, store, search, audit, logger, usage } = deps
  if (cfg.memoryPipeline !== 'legacy') {
    const curator = createNoteCurator({
      ctx, store, cfg, embedder: deps.embedder, search, audit, logger, usage, turns: deps.turns, hiddenRanges: deps.hiddenRanges,
    })
    curator.start()
    ctx.effect(() => () => curator.dispose(), 'memory: 笔记整理定时器')
    // 内部 reboot 只跑 cleanup 不销毁 fiber,ctx.effect 不会触发;把整理器也纳入本代 disposers,热重建先停旧定时器并 abort 在飞模型。
    deps.disposers.push(() => curator.dispose())
    return {
      curator,
      curation: {
        dispose: () => curator.dispose(),
        runNow: async () => {
          const result = await curator.runNow()
          return { ok: result.ok !== false, status: result.status, ...result }
        },
      },
    }
  }
  const curator = createCurator({
    store, cfg, search, audit, logger, usage,
    // 模型服务晚到是常态(宿主各 entry 并发挂载):传**取模型的函数**,不在 boot 时刻锁死。
    llm: () => ctx.get('llm'),
    // 概览优先用配置的 `llm.overview`(§16.8.6);没配才走 agentDefaultModel。
    // 配了但不可用时返回 `{ configured, error }`,编排层照实跳过、不回退。
    // provider id 本身可能带 `/`:配了才去要清单,让解析按最长前缀消歧。
    route: () => {
      const configured = cfg.llm?.overview
      let providers = []
      if (typeof configured === 'string' && configured.trim() !== '') {
        try {
          const list = ctx.get('llm')?.listProviders?.()
          if (Array.isArray(list)) {
            providers = list.map((info) => info?.id).filter((id) => typeof id === 'string' && id !== '')
          }
        } catch {
          // 读不到 provider 清单就按第一个 `/` 切;不能因为"列不出来"让概览整块失败。
        }
      }
      return resolveOverviewRoute({
        configured,
        providers,
        defaultSelection: ctx.get('agentDefaultModel')?.currentSelection?.(),
      })
    },
  })
  const scheduler = (() => {
    try {
      // 开关由调度器自己判(enabled=false → 不挂定时器、runNow 回 curation-disabled)。
      return createCurationScheduler({ cfg, logger, run: (trigger) => curator.run({ trigger }) })
    } catch (error) {
      // 构造失败(纯值配置上的意外) = 没有自动整理、手动入口不可用;事件写入与注入照常(§16.8.2)。
      logger.info(`memory: 整理层调度启动失败(自动/手动整理不可用,其余照常): ${error?.message ?? error}`)
      return null
    }
  })()
  ctx.effect(() => () => scheduler?.dispose(), 'memory: 整理层定时器')
  deps.disposers.push(() => scheduler?.dispose())
  return { curator, curation: scheduler }
}

/**
 * 对外表面接线:L1 画像 / 身份卡 / 注入日志 / 记忆操作 → 注入、工具、API、SOUL 段、身份卡段五个注册器。
 *
 * 失败时:注册是不可回滚的副作用,这里逐个登记,任一抛错先按逆序卸掉已挂的注销器再抛出
 * (存储域仍由 shared.bootingStore 兜底关闭);返回的 disposers 交给 cleanup 逆序执行。
 */
async function wireSurface(cfg, deps) {
  const { ctx, logger, store, search, embedder, audit, usage, soul, identity, hotbuffer } = deps
  // L1 用户画像(§4.1):启动读一次进内存镜像;之后由 agent/pre-step 轮询补上外部手改
  const profile = await registerProfile({ ctx, cfg, logger, audit })
  // 注入日志(v1.15):进程内环形缓冲,给记忆页「总览/召回」解释"这一轮注入了什么/为什么没注入"。
  // 不落盘、不记正文;热重建时重新开一份(它只描述本次运行)。
  const injectionLog = createInjectionLog({ max: 60, onRecord: (row) => usage.recordInjection(row) })

  // R1a(0.6.6):记忆写操作(停用/恢复/改标记/彻底隐藏)与来源展开——控制台与工具共用一套实现
  const ops = createMemoryOps({ ctx, cfg, rankCfg: deps.rankCfg, store, search, hotbuffer, audit, turns: deps.turns, workspace: deps.workspace, logger })

  const disposers = deps.disposers
  // 注册是不可回滚的副作用：任一注册器抛错，之前已经挂上的监听不会因为「数组字面量没构造完」
  // 而消失（实测：tools.register 抛错后 agent/pre-step 监听多留一个）。所以逐个登记、
  // 失败即按逆序卸掉；存储域交给 reboot 的 catch（bootingStore）兜底关闭。
  try {
    disposers.push(registerInjection({ ctx, cfg, rankCfg: deps.rankCfg, search, store, workspace: deps.workspace, audit, logger, soul, identity, profile, injectionLog, embedder: deps.embedder, noteCounters: (patch) => usage.recordCounters(patch) }))
    disposers.push(registerTools({ ctx, cfg, rankCfg: deps.rankCfg, search, store, hotbuffer, workspace: deps.workspace, audit, embedder, logger, soul, turns: deps.turns, usage, ops }))
    disposers.push(registerApi({ ctx, cfg, rankCfg: deps.rankCfg, store, search, audit, logger, soul, identity, profile, embedder, injectionLog, usage, health: deps.health, extractor: deps.extractor, curation: deps.curation, ops, models: deps.models, runtime: deps.runtime, feedback: deps.feedback, logSink: deps.logSink }))
    disposers.push(registerSoul({ ctx, soul, cfg, logger, audit }))
    // §16.10.3:行为律法常驻段(宿主层一段到底,确认后下一轮装配生效)
    const rulesSection = registerRules({ ctx, store, cfg, audit, logger, noteCounters: (patch) => usage.recordCounters(patch) })
    disposers.push(() => rulesSection.dispose())
    // §17:身份卡常驻段(宿主层一段到底;空文件不注入)。
    // **必须包一层函数**:`disposers` 里放的是"调用即卸载"的函数(cleanup 直接 `await dispose()`),
    // 而 registerIdentity 返回 `{ dispose }` 对象——直接 push 会在卸载时抛 "dispose is not a function"
    // (被 cleanup 的 catch 吞掉),段就静默留在宿主上,热重建会漏 fiber(与 registerRules 同姿势)。
    const identitySection = registerIdentity({ ctx, identity, cfg, logger, audit })
    disposers.push(() => identitySection.dispose())
    disposers.push(profile.dispose)
    disposers.push(() => fireAndForget(usage.dispose(), logger, 'memory: 使用观测落盘'))
  } catch (error) {
    for (const dispose of [...disposers].reverse()) {
      try {
        await dispose()
      } catch (rollbackError) {
        logger.info(`memory: 注册失败后的回滚注销器也失败(继续卸载): ${rollbackError?.message ?? rollbackError}`)
      }
    }
    throw error
  }
  return { profile, injectionLog, ops, disposers }
}

/**
 * 回合管道激活:首启引导 → 接上 handleTurn → 消化重建期间积压的回合 → health 置 ready。
 *
 * 失败时:首启引导的存储写已 bestEffort 吞掉;这里没有可降级步骤,抛错会让 boot 失败
 * (这是有意的——激活之后才进入"可降级"的维护阶段)。
 */
async function wireTurnPipe(cfg, deps) {
  const { logger, store, health } = deps
  // ── 回合管道先激活,再跑可降级的启动后置步骤(§13 可观测性纪律)──────────
  // handleTurn 所需的依赖(workspace/outbox/hotbuffer/extractor)在它定义前就齐了。
  // 以前"活动管道"排在 outbox 对账/清扫/重嵌入/首启引导之后:那条链路任一抛错,
  // boot 整体失败 → 页面和 /neural-mind/api 还在(已在上面注册),回合却永远不记录,
  // 且只有一行 stderr。现在的顺序把"能不能记"和"能不能清扫"解耦:
  // 管道先接上,后置步骤失败只进 health/审计,记忆写入照常。
  //
  // 首启引导**必须排在激活之前**:它也是一次 global 读改写(见下),而 noteSeenWorkspace
  // 同样是读改写;管道一旦激活,回合写入与引导写就可能并发,后写覆盖先写会把
  // `onboardedAt` 挤掉(表现为隐私引导重复提示)。激活前写 → 单一写者,无竞态。
  // 串行化写入口:内部按 store.global 槽共享同一条写链,重复创建不会各建一条。
  const { updateGlobal } = createGlobalWriter(store)
  if (store.global.get()?.onboardedAt === undefined) {
    logger.info(ONBOARDING)
    // 走串行化写入口:这一笔即便排在激活前,也要与 noteWorkspace / 标注共用同一条写链,
    // 否则"读一次再整份写回"仍会在别人 set 落盘期间把对方字段挤掉。
    await bestEffort(updateGlobal((base) => ({ ...base, version: 1, onboardedAt: nowIso() })))
  }

  deps.shared.handleTurnFn = deps.handleTurn
  for (const pkg of deps.pendingPkgs.splice(0)) fireAndForget(deps.handleTurn(pkg), logger, 'memory: 回合写入')
  health.state = 'ready'
  health.error = ''
  health.at = nowIso()
  // 0.7.0:ready **不清 warnings**。boot 期产生的告警(迁移失败、使用观测读失败、启动后置
  // 步骤降级)以前在这里被清空,客户端又从来看不到它们——等于白记。error 只描述"这一代
  // 没起来",ready 时清掉;warnings 是"起来了但有毛病",要一直留到进程结束(API 取前 5 条)。
  return {}
}

/**
 * 0.7.0:把"有 L0 副本、却没有 outbox 引用"的未消化回合补登记进待整理队列。
 *
 * 触发点都挂在既有维护步骤上,不新造定时器:
 *  - 启动后置步骤(§3.0/R16b):重新打开提炼后,补做"关掉提炼期间写下"的回合;
 *  - 周期清扫(sweepAll,30 分钟一跳):回合管道改成"先 L0 后 outbox"之后,`outbox.register`
 *    失败(存储抖动,或进程恰好在这两步之间被杀)会留下这种孤儿。它不丢(落盘了、能搜到),
 *    但不补登记就要等到下次重启才进提炼——长会话里用户会觉得"这段没记住"。
 *
 * 停用工作区不补(§2);已有任何状态的引用都不重复登记(pending/extracting/dead/skipped
 * 都算已有,见 outbox.registerOrphans)。失败时抛出:启动路径由 wireMaintenance 的 catch
 * 降级,周期路径由 fireAndForget 记日志,回合照常写入。
 * @returns 补登记条数
 */
async function backfillOrphanL0(cfg, deps, { minAgeMs = 0 } = {}) {
  const { outbox, hotbuffer, workspace } = deps
  if (!cfg.extractEnabled) return 0
  return outbox.registerOrphans(hotbuffer, {
    minAgeMs,
    skip: (entry) => isWorkspaceDisabled(entry.workspaceId, cfg.disabledWorkspaces),
    wsFor: async (entry) => {
      const resolved = await workspace.resolve(entry.workspaceId)
      return {
        id: entry.workspaceId ?? resolved.id,
        label: entry.workspaceLabel ?? resolved.label,
        gitRoot: resolved.gitRoot,
        // R29:优先用写 L0 时记录的 worktree 顶层;旧 L0 记录缺该字段时回退 resolve。
        // 注意旧记录在 worktree 里写下时只记了主仓根,原 worktree 路径当时没落盘,无法还原。
        worktreeRoot: entry.worktreeRoot ?? resolved.worktreeRoot,
      }
    },
  })
}

/**
 * 启动后置维护:存储晚到恢复 / 对账与积压消化 / 旧来源回填 / 周期清扫 / 重嵌入调度。
 *
 * 失败时:**整段可降级**——任何一步抛错都只进 health.warnings、logger.info、stderr 一行
 * 和一条 boot-degraded 审计,回合管道继续工作(boot 不失败)。这也是它单独成段的原因。
 * 返回本代的清扫定时器,由 createCleanup 清掉。
 */
async function wireMaintenance(cfg, deps) {
  const { ctx, logger, store, embedder, audit, health } = deps
  let sweepTimer = null
  /** 正在跑的周期清扫(不重叠;cleanup 会等它收尾,避免旧代在 store.close 后继续写)。 */
  let sweepInFlight = null
  try {
    // storageDomain **缺席**时挂一次性恢复:服务一出现就重建一次。
    // 注意只在"缺席"时挂——若服务存在但 open 失败/超时,present-but-broken 会让恢复路径反复触发,
    // 变成每轮重建的活锁(实测:工具注册后被立刻拆掉,无限循环);那种情况已由 stderr + 降级交代。
    if (store.persisted !== true && ctx.get('storageDomain') === undefined && !deps.shared.storageRecoveryArmed) {
      deps.shared.storageRecoveryArmed = true
      const fiber = ctx.inject(['storageDomain'], () => {
        fireAndForget(deps.reboot(), logger, 'memory: 存储晚到重建')
      })
      deps.disposers.push(() => {
        // 复位:钩子随这一代一起被卸掉,标志不复位的话热重建后再也不会重新挂
        // （存储晚到一次之后,再重启一次即永久失去恢复能力）。
        deps.shared.storageRecoveryArmed = false
        bestEffort(Promise.resolve(fiber?.dispose?.()))
      })
    }

    // 启动对账(§3.0)+ 积压消化 + 周期清扫
    await deps.outbox.reconcile(deps.hotbuffer)
    // R16b(0.6.6,用户 2026-11-09 裁决"选 C")+ 0.7.0 的 register 失败兜底:把"没有
    // outbox 引用"的未消化 L0 补登记,补做一次提炼(不丢那段对话;代价是补提炼的模型调用)。
    // 停用工作区仍完全不介入;积压上限由 R16 的 hotBufferUndigestedTtlHours 兜底。
    await backfillOrphanL0(cfg, deps)
    deps.extractor.flushAll()
    // R13b(0.6.6):旧记录来源回填——一次性。工具/模型写进来的 source 不可信,旧数据里
    // 一律是"用户说的",不能听模型自报:有 sessionId + sourceRange 的按原文角色重算;
    // 没有可复核 provenance 的标 source='unknown'(来源查不清,不猜)。
    // 用 global.sourceRemapVersion 防每次启动重扫;sessionQuery 缺席时不动旧数据,下次再试。
    await backfillLegacySources(deps)
    await sweepAll(cfg, deps)

    // 周期清扫:Node 定时器 + 显式 disposer(读未 inject 的 ctx 属性会抛,不依赖 ctx.interval mixin)
    sweepTimer = setInterval(() => {
      if (sweepInFlight !== null) return
      sweepInFlight = sweepAll(cfg, deps).finally(() => { sweepInFlight = null })
      fireAndForget(sweepInFlight, logger, 'memory: 周期清扫')
    }, SWEEP_INTERVAL_MS)
    sweepTimer.unref?.()

    // 换模型/换后端重嵌入(节流,§5;P4 起按后端逐路补缺):完成前向量路对指纹不符条目
    // 天然降级;维度不符、公开记忆缺的内置那套、隐私记忆缺的向量都在这里补齐。
    deps.reembedderSlot.current = createReembedder({
      store, router: embedder, cfg: cfg.semanticSearch, logger, search: deps.search, audit,
      schedule: (cb, ms) => setTimeout(cb, ms),
      onKick: () => deps.curator?.reembedMissing?.(),
    })
    // 启动时把"缺这一代后端向量"的记录补齐。内置推理的 `available()` 在加载/预热期间恒为
    // false(那是刻意的:未就绪不参与召回),所以这里必须先等 `load()` 完成再判可用——
    // 否则内置后端 boot 时 kick 永远不会发生,切到内置后既有记忆会静默搜不到。
    // 总开关关闭时不 load、不 kick(两路 lane 都没创建,available 恒 false)。
    if (cfg.semanticSearch?.enabled === true) {
      const readyForReembed = embedder.load().then(() => embedder.available())
      fireAndForget(readyForReembed.then((ok) => { if (ok) deps.reembedderSlot.current.kick() }), logger, 'memory: 重嵌入调度')
    }
  } catch (error) {
    const message = error?.message ?? String(error)
    health.warnings.push(`启动后置步骤失败(回合管道已启用): ${message}`)
    logger.info(`memory: 启动后置步骤失败(回合管道照常,降级运行): ${message}`)
    process.stderr.write(`[memory] 启动后置步骤失败(回合管道已启用,记忆照常写入;清扫/重嵌入可能缺席): ${message}\n`)
    await bestEffort(audit.write('boot-degraded', message))
  }
  /** 等正在跑的周期清扫收尾(有上限);没有在飞清扫立即 true。 */
  function waitSweepIdle(timeoutMs = 1500) {
    const running = sweepInFlight
    if (running === null) return Promise.resolve(true)
    return new Promise((resolve) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        resolve(false)
      }, Math.max(0, timeoutMs))
      timer.unref?.()
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(true)
      }
      running.then(finish, finish)
    })
  }
  return { sweepTimer, waitSweepIdle }
}

/**
 * R13b ⑤:旧记录来源回填。只处理 user/assistant 这一轴(code/tool/quote 是内容分类,
 * 描述"从哪类材料看到的",不动);界面确认过的(confirmedByUser)不动。
 * 读不回会话日志 = 不猜 → 'unknown'。
 *
 * 失败时:抛出,由 wireMaintenance 的 catch 统一降级(启动后置步骤失败,回合管道照常)。
 */
async function backfillLegacySources(deps) {
  const { ctx, logger, store, search, audit } = deps
  // 串行化写入口(按 global 槽共享写链):回填收尾也是一次读改写。
  const { updateGlobal } = createGlobalWriter(store)
  if (store.global.get?.()?.sourceRemapVersion === 1) return
  const sessionQuery = ctx.get('sessionQuery')
  if (sessionQuery === undefined) return // 会话管道还没就绪:保留旧数据,下次启动回填
  const sessions = new Map() // sessionId → events | null
  const readEvents = async (sessionId) => {
    if (sessions.has(sessionId)) return sessions.get(sessionId)
    let events = null
    try {
      events = (await sessionQuery.readSession(sessionId))?.events ?? null
    } catch {
      events = null // 读盘失败 = 读不回,按"查不清"处理
    }
    sessions.set(sessionId, events)
    return events
  }
  let remapped = 0
  let unknown = 0
  for (const [id, m] of [...store.memories.entries()]) {
    if (m.source !== 'user' && m.source !== 'assistant') continue
    if (m.confirmedByUser === true) continue
    let next
    if (typeof m.sessionId !== 'string' || m.sessionId === '' || m.sourceRange === undefined) {
      next = 'unknown'
    } else {
      const events = await readEvents(m.sessionId)
      if (events === null) {
        next = 'unknown'
      } else {
        const role = batchRoleOf(rolesOfSessionRange(events, m.sourceRange.startSeq, m.sourceRange.endSeq))
        next = role === 'user' ? 'user' : 'assistant'
      }
    }
    if (next === m.source) continue
    const updated = await bestEffort(store.memories.update(id, (cur) => ({ ...cur, source: next })))
    if (updated === undefined) continue
    search.upsertMemory(updated)
    if (next === 'unknown') unknown += 1
    else remapped += 1
  }
  await bestEffort(updateGlobal((base) => ({ ...base, sourceRemapVersion: 1 })))
  if (remapped + unknown > 0) {
    await audit.write('source-backfilled', `旧记录来源回填:按原文角色重算 ${remapped} 条、标"来源查不清" ${unknown} 条(不猜用户来源)`)
    logger.info(`memory: 旧记录来源回填完成(重算 ${remapped} 条,查不清 ${unknown} 条)`)
  }
}

/**
 * §6 读时对账 + 归档清扫。清零先于归档判定(E 升回 > 阈值的条目不该再被旧 negativeSince 归档)。
 *
 * 失败时:抛出,由 wireMaintenance 的 catch 统一降级(启动后置步骤失败,回合管道照常)。
 */
async function sweepMemories(deps) {
  const { store, search, audit, rankCfg } = deps
  const nowMs = Date.now()
  for (const [id, m] of [...store.memories.entries()]) {
    if (m.status === 'archived') continue
    // §6 读时对账:清零先于归档判定(E 升回 > 阈值的条目不该再被旧 negativeSince 归档)
    const clearPatch = reconcileArchiveState(m, nowMs, rankCfg)
    const live = clearPatch === null ? m : { ...m, ...clearPatch }
    const reason = shouldArchive(live, nowMs, rankCfg)
    if (reason === null) {
      if (clearPatch !== null) {
        const cleared = await bestEffort(store.memories.update(id, (cur) => ({ ...cur, ...clearPatch })))
        if (cleared !== undefined) search.upsertMemory(cleared)
      }
      continue
    }
    const updated = await bestEffort(store.memories.update(id, (cur) => ({ ...cur, status: 'archived' })))
    if (updated !== undefined) search.upsertMemory(updated)
    await audit.write('auto-archive', `${id}(${reason}): ${truncateChars(m.content, 120)}`, m.sessionId)
  }
}

/**
 * 一轮完整清扫:热缓冲过期/未消化 → 记忆读时对账与归档 → 审计裁剪 → 孤儿 L0 补登记。
 *
 * 最后一步是 0.7.0 加的:回合管道"先 L0 后 outbox"之后,register 失败会留下"有 L0、没引用"
 * 的未消化回合。它不丢,但只等下次启动才补登记的话,长会话里这段就一直不提炼。挂在这轮
 * 已有的清扫里(30 分钟一跳),补上就立即排一次提炼。
 *
 * 失败时:抛出,由 wireMaintenance 的 catch(启动时)或 fireAndForget(周期定时器)记录。
 */
async function sweepAll(cfg, deps) {
  await deps.hotbuffer.sweep()
  await sweepMemories(deps)
  await deps.audit.prune()
  const backfilled = await backfillOrphanL0(cfg, deps, { minAgeMs: ORPHAN_BACKFILL_MIN_AGE_MS })
  if (backfilled > 0) deps.extractor.flushAll()
  // 运行期向量缺补:写入时 embedding 失败/后端未就绪留下的缺向量记录,不能只靠启动那次
  // kick 自愈。reembedder.kick() 内部先判向量路可用性、按批让出,不抢内联查询;总开关关闭时
  // 不触发(模块级守门 + lane 未创建)。boot 时 reembedderSlot 还没填,可选链自然跳过。
  if (cfg.semanticSearch?.enabled === true) {
    try {
      deps.reembedderSlot?.current?.kick?.()
    } catch (error) {
      deps.logger?.info?.(`memory: 运行期重嵌入触发失败(已忽略): ${error?.message ?? error}`)
    }
  }
}

/**
 * 组装这一代的卸载器:先断回合管道,再逆序执行注册注销器,最后释放提炼器、向量后端与存储域。
 *
 * 失败语义:注销器与向量后端释放各自 try/catch(一个失败不挡住后面);store.close() 不吞错,
 * 由 reboot 的 cleanup try/catch 或插件卸载路径记录——存储必须尽量关掉,否则下次 open 会撞
 * already-open 静默降级纯内存。
 */
function createCleanup(deps) {
  const { logger, store, extractor, embedder, reranker, audit, models, runtime } = deps
  return async () => {
    deps.shared.handleTurnFn = null
    deps.shared.warmWorkspaceFn = null
    if (deps.sweepTimer !== null) clearInterval(deps.sweepTimer)
    // 逐个 await 且互不牵连:registerSoul 的注销器是 async(要等段卸干净),
    // 而任何一个注销器抛错都不该让后面的注销与 store.close() 被跳过
    // (跳过 close → 旧 domain 未释放 → 下次 open 撞 already-open → 静默降级纯内存)
    for (const dispose of [...deps.disposers].reverse()) {
      try {
        await dispose()
      } catch (error) {
        logger.info(`memory: 注销器失败(继续卸载): ${error?.message ?? error}`)
      }
    }
    // 等待本代已开始的回合写入与在飞提炼收尾(有上限,并发等,最多约 1.5s):旧代在关存储前
    // 把能完成的写完;超时则由 extractor.dispose 的 abort 隔离旧代(迟到答复被丢弃),新一代
    // 不会重复 flush 同一批。周期清扫同样等它收尾,避免旧代在 store.close 之后继续写。
    const drains = [
      Promise.resolve(extractor.dispose()).catch((error) => {
        logger.info(`memory: 等待提炼收尾失败(继续卸载): ${error?.message ?? error}`)
      }),
    ]
    if (typeof deps.waitTurnsIdle === 'function') {
      drains.push(Promise.resolve(deps.waitTurnsIdle(1500)).catch((error) => {
        logger.info(`memory: 等待回合写入收尾失败(继续卸载): ${error?.message ?? error}`)
      }))
    }
    if (typeof deps.waitSweepIdle === 'function') {
      drains.push(Promise.resolve(deps.waitSweepIdle(1500)).catch((error) => {
        logger.info(`memory: 等待周期清扫收尾失败(继续卸载): ${error?.message ?? error}`)
      }))
    }
    await Promise.all(drains)
    // 内置推理常驻几百 MB(可能还有显存):热重建不释放,改一次配置就多留一份模型。
    // 放在 store.close() 之前——它不依赖存储,失败也不该挡住存储释放。
    if (typeof embedder.dispose === 'function') {
      try {
        await embedder.dispose()
      } catch (error) {
        logger.info(`memory: 释放向量后端失败(继续卸载): ${error?.message ?? error}`)
      }
    }
    if (typeof reranker?.dispose === 'function') {
      try {
        await reranker.dispose()
      } catch (error) {
        logger.info(`memory: 释放本地重排失败(继续卸载): ${error?.message ?? error}`)
      }
    }
    // 模型下载器与内核安装器是长动作实例:热重建不销毁,旧实例的流会继续写盘,
    // 而新实例看不到旧任务、再点一次就是两个写者追加同一文件。dispose 只断流收尾,
    // 不等待在飞下载(.part 留给新一代续传)。
    for (const [name, handle] of [['模型下载器', models], ['运行时安装器', runtime]]) {
      if (typeof handle?.dispose !== 'function') continue
      try {
        await handle.dispose()
      } catch (error) {
        logger.info(`memory: 释放${name}失败(继续卸载): ${error?.message ?? error}`)
      }
    }
    await store.close()
    if (deps.shared.auditRef === audit) deps.shared.auditRef = null
  }
}

/**
 * 模型目录:配置给了就用配置(支持 `~/` 展开),否则数据主目录下的 `models/`。
 *
 * 不放进 boot 里:它是纯函数,面板与下载器都要用同一个口径;写成闭包会在热重建时各算一份。
 */
export function modelDirOf(semanticSearchCfg, env = process.env, dataHome, dataPaths) {
  const raw = typeof semanticSearchCfg?.modelDir === 'string' ? semanticSearchCfg.modelDir.trim() : ''
  if (raw !== '') {
    const expanded = expandUserPath(raw)
    // 非法取值(`~` 本身)不猜:退回默认目录,免得把模型写到家目录根上。
    if (expanded.invalid !== true) return expanded.path
  }
  if (dataPaths?.models !== undefined) return dataPaths.models
  const home = dataHome ?? resolveDataHome('', env).path
  return pathsForDataHome(home, env).models
}

/**
 * 本地推理内核的安装目录:数据主目录下的 `runtime/`（默认 `~/.dsh-neural-mind/runtime`）。
 *
 * 与模型目录分开:模型是**数据**(几百 MB、换起来随便),内核是**程序**(由面板按钮装/卸),
 * 混在一起会让"卸载内核"顺手删掉模型。
 */
export function runtimeDirOf(env = process.env, dataHome, dataPaths) {
  if (dataPaths?.runtime !== undefined) return dataPaths.runtime
  const home = dataHome ?? resolveDataHome('', env).path
  return pathsForDataHome(home, env).runtime
}
