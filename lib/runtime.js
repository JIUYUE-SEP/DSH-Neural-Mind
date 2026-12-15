/**
 * 本地推理内核的安装器(0.7.0 P1,决策 D19):按清单把 `node-llama-cpp` 装进插件自己的目录。
 *
 * 为什么不是 pnpm 依赖(D18 补充实测):`node-llama-cpp` 带 postinstall,DSH 的 pnpm 默认拦
 * (`ERR_PNPM_IGNORED_BUILDS`),批准执行时脚本在 Electron 里又跑不起来;而 `pnpm add` 会连带
 * 拉 481 MB 的平台变体。所以改成**插件自己按清单装**:从 npm registry 拉 tarball、校验、
 * 解包到 `<dir>/node_modules/`,之后用绝对路径 import,全程不经过任何包管理器。
 *
 * 六条实测逼出来的约束:
 *
 * 1. **TLS 用系统证书链**。这台机器的 HTTPS 被中间人(公司代理 / 杀软)解密,Node 内置 CA
 *    验不过去(`UNABLE_TO_VERIFY_LEAF_SIGNATURE`)。所以默认下载走 `node:https` 并显式传
 *    合并后的 CA(内置根 + 系统根),与模型下载共用 `lib/download.js`(合并 CA + 跟随重定向)。
 *    **不**提供"跳过校验"开关:那等于把"装了一个运行时"变成"装了一个别人给的运行时",
 *    而它之后要在进程内执行。
 * 2. **必须能断点续装**。65 个包、上百 MB,一次装完不现实。失败时已解开的包留在磁盘,
 *    重试按"包目录在、`package.json` 版本一致"跳过。
 * 3. **包目录不能半装**。逐个文件往最终路径写,中途失败会留下一个 `package.json` 版本对得上
 *    的**半包**——下次重试据此判"已完成",依赖就永远是缺的。所以先解到 `node_modules/.tmp-*`,
 *    校验完版本再整目录改名。
 * 4. **跳过运行不需要的大文件**。`node-llama-cpp` 里的 `llama/gitRelease.bundle`(35 MB)与
 *    `llama/templates/**` 只给它自己的后处理脚本用,进程内推理不碰——解包时跳过,省 ~36 MB。
 *
 * 5. **平台与完整性都要有判据**。清单的 `platform` 是 `win32-x64`,宿主键取
 *    `${process.platform}-${process.arch}`:不一致时**根本不装**——下 76 个包、写 marker、
 *    面板显示"已安装",直到 `getLlama()` 才抛 `NoBinaryFoundError`(内部类名,用户不知道
 *    是"这个内核只有 Windows 版")。另外父包重装会 `rm -rf` 整个目录,连已落盘的嵌套子包
 *    一起删:所以按嵌套层数分批、父包重装时子包一并重装,写 marker 前再全量回扫。
 *
 * 6. **一次只能有一个安装器写同一份目录**。热重建会换一代安装器,旧代若还在跑,两代就会
 *    同时往 `node_modules` 里改名;两个 DSH 实例共用一个 `DSH_HOME` 时同理。所以安装目录
 *    根上放 `.installing.json`(pid + 心跳 `at`):心跳在 60 秒内视为"有人在装",过期才接管
 *    (崩溃残留锁由此自愈);`dispose()` 作废旧代令牌、立刻放锁,旧代晚到的续写不再落盘。
 *    临时目录名带 `randomUUID`:两个实例按各自计数器从 0 起会撞名,并发解包互相覆盖。
 *
 * 安装是**后台长动作**(65 个包):`install()` 同步返回,进度靠 `status().job` 轮询。
 * 失败不抛异常,只把 `job.phase` 置 `failed` + 可读 `error`(带包名)。
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve as resolvePath, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { caBundle, MAX_REDIRECTS, openResponse } from './download.js'
import { stripPackagePrefix, UNTAR_LIMITS, untar } from './untar.js'

/** 运行时包名。安装目录与入口路径都钉死在这个名字上(`entry()` 是面板与加载方唯一的入口口径)。 */
const RUNTIME_NAME = 'node-llama-cpp'
/** 已安装标记。**只有它存在且版本/平台/包数都对得上**,才认为装完了——见 `entry()`。 */
const MARKER = '.installed.json'
/**
 * 安装锁。放在安装目录根上而不是 `node_modules` 里:父包重装会整目录替换 `node_modules/<pkg>`,
 * 锁放在那里会被连带删掉,等于没有锁。
 */
const LOCK = '.installing.json'
/**
 * 接管/续写安装锁的跨进程原子守卫(目录):`mkdir` 在本地/网络文件系统上都是"不存在才创建"的
 * 原子操作。对已有锁的删除、替换、心跳续写与放锁全部先拿它,两个并发接管者只有一个能进
 * 临界区;拿到后必须重新读锁判活,不能凭进守卫前的旧观察删锁。
 */
const LOCK_GUARD = '.installing.guard'
/** 心跳间隔。必须显著小于 60 秒的过期线,不然一次正常但偏慢的安装会被另一个进程当成残留锁。 */
const LOCK_HEARTBEAT_MS = 15_000
/** 心跳超过这个时间没更新,就认为持锁进程已经死了(崩溃/断电),允许接管。 */
const LOCK_STALE_MS = 60_000
/** 锁被另一个活着的安装进程持有时的用户可见原因。 */
const LOCK_BUSY_ERROR = '另一个安装进程正在进行'
/** `dispose()` 之后所有写入口的统一错误;在飞任务据此在下一个检查点收尾。 */
const DISPOSED_ERROR = '安装器已释放(插件热重建或卸载),本次安装已取消'
/** 同时进行几个包:局域网/registry 都能吃住,又不至于把 65 个 tarball 全攒在内存里。 */
const CONCURRENCY = 2
/**
 * 单个 tarball 的下载上限:清单里最大的包也就几十 MB,超了只可能是错源或恶意响应。
 *
 * 这个值作为 `createRuntimeInstaller({ maxTarballBytes })` 的默认值,单测可以注入一个极小值,
 * 从而在不真发 256 MB 的前提下把"声明体积"与"实际流式字节"两道判据都走到。生产路径不传,
 * 拿到的就是这个 256 MB,**行为与不可注入时逐字一致**。
 */
const MAX_TARBALL_BYTES = 256 * 1024 * 1024
/**
 * 单个 tarball 解压后的体积上限。清单里最大的包解压后约 41 MB,256 MB 留足余量;没有这道
 * 上限时 `gunzipSync(buffer)` 会把一个极小的压缩炸弹扩成任意大的 Buffer(先 OOM,再才轮到
 * 条目校验)。`maxUnpackedBytes` 可注入极小值,单测不生成大文件也能走超限失败路径。
 */
const MAX_UNPACKED_BYTES = 256 * 1024 * 1024
/** 运行不需要、解包时跳过的条目(相对包内路径;只对 `node-llama-cpp` 生效)。 */
const SKIP_FILES = new Set(['llama/gitRelease.bundle', 'llama/templates'])
const SKIP_PREFIXES = ['llama/templates/']

/** npm 包名(可带 scope)。清单是我们自己发的,但这道校验让"清单被改坏"不至于写出目录树外。 */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i

const reasonOf = (error) => (error?.message !== undefined ? String(error.message) : String(error))

/** 宿主平台键的命名口径,与清单 `platform` 同一套(`win32-x64` / `darwin-arm64` / `linux-x64`)。 */
const hostPlatformOf = () => `${process.platform}-${process.arch}`

/** 平台键 → 用户看得懂的写法;认不出的段原样保留,不猜一个更好听的名字。 */
const OS_NAMES = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }
const ARCH_NAMES = { x64: 'x64', arm64: 'ARM64', ia32: 'x86', arm: 'ARM' }

function platformLabel(key) {
  const text = String(key ?? '').trim()
  if (text === '') return '未知平台'
  const [os, arch] = text.split('-')
  if (os === undefined || arch === undefined || arch === '') return text
  return `${OS_NAMES[os] ?? os} ${ARCH_NAMES[arch] ?? arch}`
}

/** 包的落盘相对路径。清单里的 `path` 是权威,缺省回退包名。 */
const relativePathOf = (pkg) => String(pkg.path ?? pkg.name)

/**
 * 嵌套层数 = 路径里 `node_modules` 出现几次。父包恒小于子包,按它升序装就能保证
 * "父包的整目录改名先做完,子包再往里写"。
 */
const nestingDepthOf = (pkg) => relativePathOf(pkg).split('/').filter((part) => part === 'node_modules').length

/**
 * 一个包的所有祖先路径:`a/node_modules/b/node_modules/c` → `['a', 'a/node_modules/b']`。
 * 只用来判"祖先要重装时,这个会被祖先目录整目录覆盖的包也得跟着重装"。
 */
function ancestorPathsOf(pkg) {
  const parts = relativePathOf(pkg).split('/')
  const ancestors = []
  for (let i = 1; i < parts.length; i++) {
    if (parts[i] === 'node_modules') ancestors.push(parts.slice(0, i).join('/'))
  }
  return ancestors
}

/** 平台不匹配时给用户的话:说清"这个版本只有哪一版内核",而不是抛一个内部类名。 */
const platformMismatchError = (specPlatform, host) =>
  `本版本只提供 ${platformLabel(specPlatform)} 推理内核(当前 ${host})`

/**
 * 重定向诊断文案:registry 这一套(带"下载失败:"前缀与 ASCII 括号)与模型下载那套不同,
 * 公共层只抽流程、文案留成参数——统一会改用户可见文本。
 */
const REDIRECT_MESSAGES = {
  tooManyRedirects: (url) => `下载失败:重定向次数过多(${url})`,
  missingLocation: (status, url) => `下载失败:HTTP ${status} 但没有 Location(${url})`,
  invalidLocation: (location) => `下载失败:重定向地址不合法(${location})`,
}

/**
 * 默认下载器:`node:https` + 合并 CA,跟随重定向,流式攒进内存(单个包几十 MB)。
 *
 * 建连/重定向/CA 与模型下载共用 `lib/download.js`;本函数只保留运行时安装独有的策略:
 * 整包进内存、单包体积上限、断连显式收场(见 `close` 分支)。
 *
 * 第二个参数是可选的进度回调(每收到一块就报字节数)。注入的 `fetchTarball` 只收一个 URL
 * 也能用——没报过字节时安装器按返回的 Buffer 长度补记。
 *
 * @param url tarball 地址
 * @param onBytes 可选:收到数据块的字节数
 * @param redirectsLeft 剩余可跟随的重定向跳数
 * @param maxBytes 单包下载上限;默认 256 MB,单测可注入极小值(见 createRuntimeInstaller)
 * @returns {Promise<Buffer>}
 */
async function fetchTarballViaHttps(url, onBytes, redirectsLeft = MAX_REDIRECTS, maxBytes = MAX_TARBALL_BYTES) {
  // 每跳的地址在失败文案里要用(302 到 CDN 后再 404 时报的是 CDN 地址)。
  let hopUrl = url
  const response = await openResponse(url, {
    // 每个请求独立算一份 CA:系统根可能随安装的证书变化,缓存一次就会在证书轮换后失败。
    ca: caBundle,
    redirectsLeft,
    // 旧实现的顺序:先判跳数,再解析 Location(超限优先报"重定向次数过多")。
    redirectLimitBeforeParse: true,
    onHop: (_request, current) => { hopUrl = current },
    messages: REDIRECT_MESSAGES,
  })
  const status = Number(response.statusCode) || 0
  if (status !== 200) {
    response.resume()
    throw new Error(`下载失败:HTTP ${status}(${hopUrl})`)
  }
  const declared = Number(response.headers['content-length'])
  if (Number.isFinite(declared) && declared > maxBytes) {
    response.resume()
    throw new Error(`下载失败:声明的体积 ${declared} 字节超过上限 ${maxBytes}(${hopUrl})`)
  }
  return await new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    response.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        // 不按 Content-Length 可信:恶意/错配的响应可以不给长度然后无限发。
        response.destroy()
        reject(new Error(`下载失败:实际体积超过上限 ${maxBytes} 字节(${hopUrl})`))
        return
      }
      chunks.push(chunk)
      if (typeof onBytes === 'function') onBytes(chunk.length)
    })
    response.on('end', () => resolve(Buffer.concat(chunks)))
    response.on('error', reject)
    // 断连时有些路径只发 close 不发 error:不接住的话这次下载会一直挂到超时,
    // 65 个包里有一个这样,整个安装就永远停在"下载中"。
    response.on('close', () => {
      if (response.complete === false) reject(new Error(`下载中断(${hopUrl})`))
    })
  })
}

/**
 * 读包内 `package.json` 的身份(name + version);读不到/不是 JSON 返回 null。
 *
 * 只读 version 不够:同名目录里可能是另一个包,而"名字被换掉、版本号没动"的半包版本判据
 * 完全看不出来——装上去要到 import 时才发现命名导出对不上。
 */
function packageJsonAt(root) {
  try {
    const parsed = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return null
    return {
      name: typeof parsed.name === 'string' ? parsed.name : null,
      version: typeof parsed.version === 'string' ? parsed.version : null,
    }
  } catch {
    // 读不到/坏 JSON 一律按"没有可读身份"处理,由调用方判"未完成"。
    return null
  }
}

/** 内置清单。JSON 用 readFileSync 读:插件是纯 ESM,不引入 import attributes 的兼容包袱。 */
function loadBundledManifest(logger) {
  try {
    return JSON.parse(readFileSync(new URL('./runtime-manifest.json', import.meta.url), 'utf8'))
  } catch (error) {
    // 清单是我们自己发布的文件;读不到只可能是打包漏了它。别让插件起不来,但也别装作没事。
    logger?.info?.(`memory: 运行时清单读取失败: ${reasonOf(error)}`)
    process.stderr.write(`[memory] 运行时清单 lib/runtime-manifest.json 读取失败: ${reasonOf(error)}\n`)
    return { platform: '', runtime: RUNTIME_NAME, version: '', packages: [] }
  }
}

/** 清单规整:缺字段/非对象一律收敛成"没有可装的包",由 install() 报可读失败。 */
function normalizeManifest(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const packages = Array.isArray(source.packages)
    ? source.packages.filter((pkg) => pkg !== null && typeof pkg === 'object')
    : []
  return {
    platform: typeof source.platform === 'string' ? source.platform : '',
    runtime: typeof source.runtime === 'string' ? source.runtime : RUNTIME_NAME,
    version: typeof source.version === 'string' ? source.version : '',
    packages,
  }
}

/**
 * @param cfg 目前不参与安装(目录与清单都由调用方给)。保留形参是为了与 `createModelStore`
 *   同形参,将来接镜像/超时这类配置时不用改调用点。
 * @param logger 可选 `{ info }`;默认日志级别下不可达,失败还会进 `job.error`。
 * @param dir 安装根目录(调用方按 DSH_HOME 算好);包落在 `<dir>/node_modules/<name>/`
 * @param fetchTarball 可选:`(url, onBytes?) => Promise<Buffer>`;测试注入本地 tarball,不联网
 * @param manifest 可选:清单对象;缺省读内置 `lib/runtime-manifest.json`
 * @param maxTarballBytes 可选:单个 tarball 的下载上限;缺省 256 MB。只有不注入 `fetchTarball`
 *   (即走内置 https 下载器)时生效——单测注入极小值来覆盖两道体积判据,生产不传,行为不变。
 *   注入的下载器返回的压缩包在解压前也会按它再判一次(防止自定义传输层绕过体积上限)。
 * @param maxUnpackedBytes 可选:单个 tarball 解压后的体积上限;缺省 256 MB。超限时解压直接失败,
 *   不会把高压缩比 payload 扩进内存。单测可注入极小值。
 * @param maxTarEntries 可选:单个 tar 的条目数上限;缺省 `UNTAR_LIMITS.maxEntries`。
 * @param lockHeartbeatMs 可选:安装锁心跳间隔;缺省 15 秒。单测注入极小值覆盖心跳代际。
 * @param hooks 可选(仅单测):`{ afterLockRead?, beforeCommit?, beforeMarkerWrite? }` 同步回调,
 *   用来在两条真实并发/代际路径之间插入确定性的交错点;生产不传。
 * @param hostPlatform 可选:宿主平台键,缺省取真实的 `${process.platform}-${process.arch}`。
 *   可注入只为单测:在 Windows 上验证"linux 宿主会被拒绝",不必真换机器。
 */
export function createRuntimeInstaller({
  cfg,
  logger,
  dir,
  fetchTarball = fetchTarballViaHttps,
  manifest = null,
  maxTarballBytes = MAX_TARBALL_BYTES,
  maxUnpackedBytes = MAX_UNPACKED_BYTES,
  maxTarEntries = UNTAR_LIMITS.maxEntries,
  lockHeartbeatMs = LOCK_HEARTBEAT_MS,
  hooks = null,
  hostPlatform = null,
}) {
  void cfg
  // 没注入下载器时用内置实现并带上限;注入的下载器由调用方自己负责体积判据。
  // 判断用 `===` 而不是真值:显式传 null/非函数时仍按旧行为在下载处报错,不静默替换成内置实现。
  const fetch = fetchTarball === fetchTarballViaHttps
    ? (url, onBytes) => fetchTarballViaHttps(url, onBytes, MAX_REDIRECTS, maxTarballBytes)
    : fetchTarball
  // 注入值必须是正数才生效;畸形值退回安全默认,不能让 maxOutputLength 落成 0/NaN(等于不设限)。
  const unpackedLimit = Number.isFinite(maxUnpackedBytes) && maxUnpackedBytes > 0
    ? Math.floor(maxUnpackedBytes)
    : MAX_UNPACKED_BYTES
  const entryLimit = Number.isFinite(maxTarEntries) && maxTarEntries >= 0
    ? Math.floor(maxTarEntries)
    : UNTAR_LIMITS.maxEntries
  const heartbeatIntervalMs = Number.isFinite(lockHeartbeatMs) && lockHeartbeatMs > 0
    ? Math.floor(lockHeartbeatMs)
    : LOCK_HEARTBEAT_MS
  const spec = normalizeManifest(manifest ?? loadBundledManifest(logger))
  const packages = spec.packages
  // 注入空串/非字符串不足以让安装器"没有平台":默认取真实宿主,免得测试里少传一个参数就静默放行。
  const host = String(hostPlatform ?? '').trim() === '' ? hostPlatformOf() : String(hostPlatform).trim()
  /** 当前宿主能不能跑清单里的内核。false 时 install() 直接拒绝,面板也不给安装按钮。 */
  const supported = spec.platform === host
  /** 清单摘要:`path@version` 排序后取 sha256。它让"标记与清单同源"可验证(旧标记没有它)。 */
  const digest = createHash('sha256')
    .update(packages.map((pkg) => `${relativePathOf(pkg)}@${String(pkg.version ?? '')}`).sort().join('\n'))
    .digest('hex')
  const nodeModules = join(dir, 'node_modules')
  /** 当前任务:null / `{ phase, done, total, bytes, error }`。面板轮询它画进度。 */
  let job = null
  /** 后台安装是否在跑。`job.phase === 'done'` 之后它也是 false(允许再点一次做幂等校验)。 */
  let running = false
  /**
   * 代令牌:`dispose()` 一次 +1。后台任务在每个检查点核对它——旧代闭包不能在新代开始之后
   * 继续往同一个目录里写(热重建时两代安装器会互相删掉对方的半包)。
   */
  let generation = 0
  /** dispose 是终态:之后 `install()` 一律拒绝,在飞任务在下一个检查点立刻失败收尾。 */
  let disposed = false
  /** 本实例的标识,写进锁文件。释放锁时据此确认"删的是自己的锁",不误删接手的新实例。 */
  const token = randomUUID()
  /** 锁是不是本实例持有(失败路径也要能放锁)。 */
  let lockOwned = false
  /** 本次安装的开始时间,写进锁文件;心跳只更新 `at`。 */
  let lockStartedAt = ''
  /** 心跳定时器。unref:插件卸载后它不该拖着整个进程不退出。 */
  let heartbeat = null

  const exists = (target) => {
    try {
      return statSync(target).isFile()
    } catch {
      // 判完成标记时宁可当成"不存在":误判成已装会让用户一直用坏目录。
      return false
    }
  }

  /**
   * 临时目录放在 node_modules 下:与最终路径同卷,改名不会退化成跨卷复制。
   *
   * 名字里带 `randomUUID`(与 `lib/util.js` 的临时文件同一写法):两个安装器实例(热重建
   * 的新旧两代)曾经各按自己的序号从 0 起,于是都叫 `.tmp-<pid>-0`,并发解包互相覆盖
   * (实测 20 次里 3 次"标记已写但包缺失")。
   */
  const tempDir = () => join(nodeModules, `.tmp-${process.pid}-${randomUUID()}`)

  /** 已安装标记的内容;读不到返回 null。 */
  function marker() {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, MARKER), 'utf8'))
      return parsed !== null && typeof parsed === 'object' ? parsed : null
    } catch {
      // 清单损坏/读不到按"未安装"处理:重建一次比拿坏清单继续强。
      return null
    }
  }

  /**
   * 安装完成标记是否对得上当前清单。版本或平台变了都算"没装"——旧目录里是别的运行时。
   * 包数也查:清单增删包时版本号可能没变,而缺的那几个包会让 import 直接失败。
   *
   * 摘要(0.7.0 起)是更严的一道:清单里任何一条 `path@version` 变了都算没装。旧 marker
   * 没有摘要字段——按"需要重装"处理,不能拿"入口文件在"冒充完整(重装一次就会补上)。
   *
   * 摘要相同也还要逐条核身份:父包重装会把子包目录整个删掉;用户/清理工具也可能删掉
   * 入口文件或换掉某个包。只 `existsSync` 目录的话,面板会显示"已安装",直到 import 炸。
   */
  function markerMatches() {
    const installedMarker = marker()
    if (installedMarker === null) return false
    if (String(installedMarker.version) !== String(spec.version)) return false
    if (String(installedMarker.platform) !== String(spec.platform)) return false
    if (Number(installedMarker.packages) !== packages.length) return false
    if (typeof installedMarker.digest !== 'string' || installedMarker.digest !== digest) return false
    // 入口文件是"能用"的最小判据:marker 只记录"装过一次",文件被删后 import 必失败。
    if (entryFile() === null) return false
    // 逐条核 name/version,不只看目录在不在:同名目录里可能是别的包,或 name 被改过的半包。
    return packages.every(packageMatches)
  }

  /** 入口文件的绝对路径(不存在返回 null)。`entry()`/`status()` 共用,不各自判一遍。 */
  function entryFile() {
    const target = join(dir, 'node_modules', RUNTIME_NAME, 'dist', 'index.js')
    return exists(target) ? target : null
  }

  /**
   * 已安装的入口绝对路径,没装返回 null。
   *
   * 判定要**同时**看标记与入口文件:只看到入口文件的话,某次安装把 runtime 包解开了、
   * 但别的包失败,面板会显示"已安装",而 import 时缺依赖直接炸。
   */
  function entry() {
    const file = entryFile()
    return file !== null && markerMatches() ? file : null
  }

  /** 面板/调用方看到的状态。job 复制一份,调用方改它不会改坏安装器的状态机。 */
  function status() {
    const installedEntry = entry()
    return {
      platform: spec.platform,
      // 宿主键与 supported 一起给出:面板据此解释"为什么没有安装按钮",而不是只看平台名猜。
      hostPlatform: host,
      supported,
      version: spec.version,
      installed: installedEntry !== null,
      dir,
      entry: installedEntry,
      job: job === null ? null : { ...job },
    }
  }

  // ── 安装锁:同一份安装目录同一时刻只允许一个写者 ───────────────────────────

  const lockPath = () => join(dir, LOCK)
  const guardPath = () => join(dir, LOCK_GUARD)

  /** 读锁文件;读不到/坏 JSON 返回 null(由 `lockFresh` 退回文件时间判断)。 */
  function readLock() {
    try {
      const parsed = JSON.parse(readFileSync(lockPath(), 'utf8'))
      return parsed !== null && typeof parsed === 'object' ? parsed : null
    } catch {
      // 锁内容坏掉就当没锁:换来一次重装,好过让用户对着一个永远 busy 的按钮。
      return null
    }
  }

  /**
   * 锁的心跳还新不新。
   *
   * `at` 解析不了(心跳是覆盖写,可能读到写了一半的文件)时退回文件修改时间:宁可多等
   * 一个心跳周期,也不和正在写的另一个进程并发出两份安装。
   * 允许 ±60 秒的时钟偏差:系统时间被往前调过之后 `at` 会"在未来",不能因此永远锁死。
   */
  function lockFresh(current) {
    const at = Date.parse(current?.at ?? '')
    if (Number.isFinite(at)) return Math.abs(Date.now() - at) < LOCK_STALE_MS
    try {
      return Date.now() - statSync(lockPath()).mtimeMs < LOCK_STALE_MS
    } catch {
      // 锁文件读不到 mtime 就当没有心跳:按"过期"处理,让下一次安装能接管而不是永久卡住。
      return false
    }
  }

  const lockPayload = (at) =>
    `${JSON.stringify({ pid: process.pid, token, startedAt: lockStartedAt, at }, null, 2)}\n`

  /** 同步小睡:只在跨进程守卫竞争时睡几毫秒,避免同步循环把 CPU 打满。 */
  function sleepSync(ms) {
    try {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
    } catch {
      // Atomics.wait 不可用时退化为直接重试(最坏情况多试几次)。
    }
  }

  /**
   * 拿守卫目录。`mkdir` 不带 recursive 时是原子的"不存在才创建":
   *   - 不存在 → 创建成功并写入持有者 token;
   *   - 存在且 mtime 未过期 → 另一个进程正在临界区里,短暂重试后返回 false;
   *   - 存在且 mtime 超过过期线 → 持有者已崩溃;改名成唯一墓碑再删(并发恢复者只有一个能
   *     rename 成功),然后重新 mkdir 竞争守卫。
   */
  function acquireGuard(attempts = 3) {
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        mkdirSync(guardPath())
        try {
          writeFileSync(join(guardPath(), 'owner'), token)
        } catch {
          // 守卫目录不可写:清掉以免挡死后续接管。
          try { rmSync(guardPath(), { recursive: true, force: true }) } catch {
            // 陈旧守卫由过期线自愈
          }
          return false
        }
        return true
      } catch (error) {
        if (error?.code !== 'EEXIST') return false
        let stale = false
        try {
          stale = Date.now() - statSync(guardPath()).mtimeMs > LOCK_STALE_MS
        } catch {
          // 守卫刚好被释放:马上重试。
          continue
        }
        if (!stale) {
          if (attempt + 1 < attempts) sleepSync(2)
          continue
        }
        const tomb = `${guardPath()}.stale-${randomUUID()}`
        try {
          renameSync(guardPath(), tomb)
        } catch {
          // 另一个恢复者先改名成功了;回到循环重新竞争。
          continue
        }
        try { rmSync(tomb, { recursive: true, force: true }) } catch {
          // 清不掉墓碑也不挡新守卫
        }
      }
    }
    return false
  }

  /** 放守卫:只删 owner 仍是本实例 token 的那一个,不误删别代新建的守卫。 */
  function releaseGuard() {
    try {
      const owner = readFileSync(join(guardPath(), 'owner'), 'utf8')
      if (owner !== token) return
      rmSync(guardPath(), { recursive: true, force: true })
    } catch {
      // 守卫已不存在/读不到:没有需要释放的;清不掉就靠 mtime 过期自愈。
    }
  }

  /**
   * 抢锁。`wx` 是原子的"不存在才创建":两个进程同时点安装时只有一个能写进去。
   *
   * 已有锁且心跳还新 → busy(不猜、不发请求);心跳过期 → 视为崩溃残留,在守卫目录内
   * 复核后接管(自愈,不需要用户手删文件):
   *   - 不在守卫外 `rmSync`:A、B 同时读到过期锁时,B 的 rm 可能删掉 A 刚写的新锁;
   *   - 拿到守卫后重新 `readLock`:若已变成别人的新鲜锁立刻 busy(不删);
   *   - 删旧锁与写新锁都在守卫内完成;万一有第三方在 rm 后、write 前写入新锁,我们的 `wx`
   *     会 EEXIST,按 busy 退出且绝不删对方的锁。
   * 自己的残留锁(`token` 相同且本实例没有在跑的任务)同样走守卫接管,不搞特例。
   */
  function acquireLock() {
    try {
      mkdirSync(dir, { recursive: true })
    } catch (error) {
      return { ok: false, error: `无法创建安装目录:${reasonOf(error)}` }
    }
    lockStartedAt = new Date().toISOString()
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        writeFileSync(lockPath(), lockPayload(lockStartedAt), { flag: 'wx' })
        lockOwned = true
        return { ok: true }
      } catch (error) {
        if (error?.code !== 'EEXIST') return { ok: false, error: `无法写安装锁:${reasonOf(error)}` }
      }
      const current = readLock()
      // 单测同步交错点:此时已读到盘上的锁,但还没有做任何删除/接管。
      hooks?.afterLockRead?.(current)
      // 别人的锁只要心跳还新就不能动;自己的残留锁不算"别人"。
      if (lockFresh(current) && current?.token !== token) return { ok: false, busy: true }
      if (acquireGuard() !== true) {
        // 守卫被另一个接管者占着(或刚释放):重读一次。若已被写成新鲜锁就 busy,否则再试。
        const again = readLock()
        if (lockFresh(again) && again?.token !== token) return { ok: false, busy: true }
        continue
      }
      try {
        const fresh = readLock()
        if (lockFresh(fresh) && fresh?.token !== token) return { ok: false, busy: true }
        rmSync(lockPath(), { force: true })
        try {
          writeFileSync(lockPath(), lockPayload(lockStartedAt), { flag: 'wx' })
        } catch (error) {
          if (error?.code === 'EEXIST') return { ok: false, busy: true }
          return { ok: false, error: `无法写安装锁:${reasonOf(error)}` }
        }
        lockOwned = true
        return { ok: true }
      } catch (error) {
        return { ok: false, error: `无法接管安装锁:${reasonOf(error)}` }
      } finally {
        releaseGuard()
      }
    }
    return { ok: false, busy: true }
  }

  /**
   * 心跳续写一次。拿守卫后先复核盘上的锁仍属于本实例 token:本进程曾卡顿超过过期线、锁已被
   * 另一个进程接管时,绝不能用旧 token 覆盖新持有者的锁(否则新持有者的心跳/放锁会跟着乱)。
   * 发现锁已不归自己就停止心跳并放弃 lockOwned。写入用守卫目录里的临时文件 + rename 原子替换,
   * 读方不会看到写了一半的 JSON。
   */
  function heartbeatTick() {
    if (!lockOwned || disposed) return
    if (!acquireGuard(3)) return
    try {
      if (!lockOwned || disposed) return
      const current = readLock()
      if (current === null || current.token !== token) {
        lockOwned = false
        stopHeartbeat()
        return
      }
      const temp = join(guardPath(), 'lock.tmp')
      try {
        writeFileSync(temp, lockPayload(new Date().toISOString()))
        renameSync(temp, lockPath())
      } catch {
        // 写失败不重试:下一跳还会写;真的一直写不了,就让心跳过期由下一个安装进程接管。
      }
    } finally {
      releaseGuard()
    }
  }

  /** 安装期间按注入间隔更新心跳,让另一个进程知道"这个锁还活着"。 */
  function startHeartbeat() {
    stopHeartbeat()
    heartbeat = setInterval(heartbeatTick, heartbeatIntervalMs)
    heartbeat.unref?.()
  }

  function stopHeartbeat() {
    if (heartbeat !== null) {
      clearInterval(heartbeat)
      heartbeat = null
    }
  }

  /**
   * 放锁。成功/失败/卸载/dispose 四条路都走这里。
   *
   * **同步删**:异步 rm 可能在"放锁 → 同一实例立刻重装"之间落地,把新装的锁删掉。
   * 先核对 `token`:本进程卡了超过 60 秒后锁可能已被别人接管,这时不能删别人的锁。
   * 删不掉也不致命——心跳过期后下一个安装进程会接管。
   */
  function releaseLock() {
    stopHeartbeat()
    if (!lockOwned) return
    lockOwned = false
    // 放锁也走守卫:先复核 token 再删,且与并发接管互斥。拿不到守卫就不硬删——心跳已停,
    // 60 秒后会被自动接管,总好过删掉接手者的新锁。
    if (!acquireGuard(3)) return
    try {
      const current = readLock()
      if (current !== null && typeof current.token === 'string' && current.token !== token) return
      rmSync(lockPath(), { force: true })
    } catch (error) {
      logger?.info?.(`memory: 释放安装锁失败(心跳过期后会被接管): ${reasonOf(error)}`)
    } finally {
      releaseGuard()
    }
  }

  /**
   * 磁盘上的包是不是清单里这一条:路径尾段等于包名,且 `package.json` 的 name/version
   * 都对得上。
   *
   * 只比 version 不够:同名目录里可能是另一个包(用户手工换过/清单被改坏),import 时
   * 才发现命名导出错位;而"name 被改成别的、version 没动"的半包版本判据完全看不出来。
   */
  function packageMatches(pkg) {
    const rel = relativePathOf(pkg)
    if (rel.startsWith('/') || /^[a-zA-Z]:/.test(rel) || rel.includes('\\')) return false
    const parts = rel.split('/')
    if (parts.some((part) => part === '' || part === '.' || part === '..')) return false
    // 路径尾段必须正好等于包名:清单里"包名说一套、路径写另一套"时不能据此判"已装"。
    const nameParts = String(pkg.name).split('/')
    if (parts.slice(-nameParts.length).join('/') !== String(pkg.name)) return false
    const meta = packageJsonAt(installPathOf(pkg))
    return meta !== null && meta.name === pkg.name && meta.version === pkg.version
  }

  /**
   * 该包是否已经可以跳过(断点续装与重复安装的跳过判据)。
   *
   * 入口包额外要求**入口文件真的在**:`package.json` 还在、`dist/index.js` 被删时,旧实现
   * 会把这次重试整个跳过、照样写 marker,面板停在「已完成但未安装」的 stopped 态——点重试
   * 永远修不好,只能先卸载。入口文件是"装完"的一部分,不是包目录存在就够。
   */
  function packageAlreadyInstalled(pkg) {
    if (!packageMatches(pkg)) return false
    if (pkg.name === RUNTIME_NAME && entryFile() === null) return false
    return true
  }

  /** 跳过运行不需要的条目(只对 runtime 包生效,别的包不动)。 */
  function shouldSkip(name, path) {
    if (name !== RUNTIME_NAME) return false
    if (SKIP_FILES.has(path)) return true
    return SKIP_PREFIXES.some((prefix) => path.startsWith(prefix))
  }

  /** sha512 校验。`integrity` 是 `sha512-<base64>`(npm 的格式),与 Buffer 的摘要逐字比对。 */
  function verifyIntegrity(pkg, buffer) {
    const match = /^sha512-([A-Za-z0-9+/]+={0,2})$/.exec(String(pkg.integrity ?? '').trim())
    if (match === null) throw new Error('清单里的 integrity 不是 sha512-<base64>')
    const actual = createHash('sha512').update(buffer).digest('base64')
    if (actual !== match[1]) {
      throw new Error(`校验和不符(期望 ${match[1].slice(0, 16)}…,实际 ${actual.slice(0, 16)}…)`)
    }
  }

  /** 下一个包:下载(记字节数)→ 校验 → gunzip → untar。这些步骤失败时不碰磁盘。 */
  async function fetchAndParse(pkg) {
    if (typeof pkg.tarball !== 'string' || pkg.tarball === '') throw new Error('清单里没有 tarball 地址')
    let reported = 0
    const onBytes = (count) => {
      const size = Number(count) || 0
      reported += size
      if (job !== null) job.bytes += size
    }
    const buffer = await fetch(pkg.tarball, onBytes)
    if (!Buffer.isBuffer(buffer)) throw new Error('下载器没有返回 Buffer')
    // 注入的下载器不报进度时,按拿到的字节数补记——面板的"已下载"不能因为换了传输层就归零。
    if (reported === 0 && job !== null) job.bytes += buffer.length
    // 压缩包体积上限:内置下载器在流式接收时已封顶;这里再兜一道,解压前拒绝超大输入
    // (注入的下载器之前不受 maxTarballBytes 约束)。
    if (buffer.length > maxTarballBytes) {
      throw new Error(`压缩包体积 ${buffer.length} 字节超过上限 ${maxTarballBytes} 字节(${pkg.tarball})`)
    }
    verifyIntegrity(pkg, buffer)
    let tarBuffer
    try {
      // 必须带输出上限:不带时一个几十 KB 的 gzip 炸弹就能把进程内存撑爆。
      // Node 的 zlib 在输出触达 maxOutputLength 时抛 ERR_BUFFER_TOO_LARGE,不会继续扩容。
      tarBuffer = gunzipSync(buffer, { maxOutputLength: unpackedLimit })
    } catch (error) {
      if (error?.code === 'ERR_BUFFER_TOO_LARGE') {
        throw new Error(`解压失败:解压后体积超过上限 ${unpackedLimit} 字节(${reasonOf(error)})`)
      }
      throw new Error(`解压失败(${reasonOf(error)})`)
    }
    // 条目表 / 文件数据总量上限:在 gunzip 上限之内再防"很多小条目"的条目表炸弹。
    return untar(tarBuffer, { maxEntries: entryLimit, maxTotalBytes: unpackedLimit })
  }

  /**
   * 包的落地路径。清单里的 `path` 才是权威(它可能是嵌套路径,如 `cross-spawn/node_modules/isexe`):
   * 同一个包名在不同依赖下需要不同版本,扁平铺开会让命名导出对不上(实测 `signal-exit` 3 vs 4)。
   */
  function installPathOf(pkg) {
    return join(nodeModules, String(pkg.path ?? pkg.name))
  }

  /**
   * 清单路径必须是相对、且在 `node_modules` 之内。允许两种形状:
   *   - `name`(或 `@scope/name`)
   *   - `host/node_modules/name`(嵌套依赖:同一个包名在不同依赖下可能需要不同版本)
   * 路径尾段必须**正好等于**包名,防止"包名说一套、路径写另一套"。
   */
  function assertSafePath(pkg) {
    const rel = String(pkg.path ?? pkg.name)
    if (rel.startsWith('/') || /^[a-zA-Z]:/.test(rel) || rel.includes('\\')) throw new Error(`清单里的包路径不合法:${rel}`)
    const parts = rel.split('/')
    // '..' 之类一律按"包名不合法"报:它们既不是包名,也不该出现在合法路径里。
    if (parts.some((part) => part === '' || part === '.' || part === '..')) throw new Error(`清单里的包名不合法:${rel}`)
    if (!PACKAGE_NAME.test(String(pkg.name))) throw new Error(`清单里的包名不合法:${pkg.name}`)
    const nameParts = String(pkg.name).split('/')
    const tail = parts.slice(-nameParts.length).join('/')
    if (tail !== pkg.name) throw new Error(`清单里的包路径与包名不符:${rel}`)
    const prefixParts = parts.slice(0, parts.length - nameParts.length)
    for (let i = 0; i < prefixParts.length; i++) {
      if (prefixParts[i] === 'node_modules') continue
      if (prefixParts[i].startsWith('@')) { i++; continue }
      if (!PACKAGE_NAME.test(prefixParts[i])) throw new Error(`清单里的包名不合法:${prefixParts[i]}`)
    }
  }

  /** 后台任务在检查点核对代令牌:dispose 之后一律抛错,不再续写。 */
  function assertActive(expected) {
    if (disposed === true || generation !== expected) throw new Error(DISPOSED_ERROR)
  }

  /**
   * 把一个包解到临时目录,校验身份后整目录改名到最终位置。
   *
   * `expected` 是本次安装的代令牌:dispose 之后(哪怕解到一半)立刻抛错,连一个文件都
   * 不再往最终位置写。
   */
  async function extractPackage(pkg, entries, expected) {
    assertSafePath(pkg)
    assertActive(expected)
    const target = installPathOf(pkg)
    const temp = tempDir()
    try {
      await mkdir(temp, { recursive: true })
      for (const entry of stripPackagePrefix(entries)) {
        // 每个条目之间也核对:旧代的闭包不能在新代开始之后继续落盘。
        assertActive(expected)
        if (shouldSkip(pkg.name, entry.path)) continue
        const dest = resolvePath(temp, entry.path)
        // untar 已经拒过绝对路径与 `..`;这里再收一道:解包目标必须还在临时目录里。
        if (dest !== temp && !dest.startsWith(temp + sep)) continue
        if (entry.type === 'dir') {
          await mkdir(dest, { recursive: true })
          continue
        }
        await mkdir(dirname(dest), { recursive: true })
        await writeFile(dest, entry.data ?? Buffer.alloc(0), { mode: entry.mode })
      }
      // 身份核对:name/version 任一不符都说明清单与 registry 的内容对不上,装上去只会得到错代码。
      const metaInside = packageJsonAt(temp)
      if (metaInside === null || metaInside.version === null) throw new Error('tarball 里没有可读的 package.json')
      if (metaInside.name !== pkg.name) {
        throw new Error(`tarball 内的包名是 ${metaInside.name ?? '不可读'},与清单的 ${pkg.name} 不一致`)
      }
      if (metaInside.version !== pkg.version) {
        throw new Error(`tarball 内的版本是 ${metaInside.version},与清单的 ${pkg.version} 不一致`)
      }
      // 改名前的最后一道令牌核对:dispose 落在这一刻,宁可这次不落地(临时目录清掉),也不给
      // 新代留一个半包。旧版本目录整个删掉再改名——只删这个包的目录,不做全量清理。
      assertActive(expected)
      await rm(target, { recursive: true, force: true })
      await mkdir(dirname(target), { recursive: true })
      // 上面两个 await 期间也可能被 dispose:rename 是最后一步写盘,必须在它之前再核对一次,
      // 否则旧代会在新代已经开始之后把半成品目录改名落盘。
      hooks?.beforeCommit?.(pkg, target)
      assertActive(expected)
      await rename(temp, target)
    } catch (error) {
      // 临时目录清不掉不致命(下次安装会另起一个),但要留一行,不然磁盘会悄悄涨。
    await rm(temp, { recursive: true, force: true }).catch((error) => logger?.info?.(`memory: 清理临时目录失败(已忽略): ${error?.message ?? error}`))
      throw error
    }
  }

  /** 装一个包。下载与解包之间也核对令牌:下载期间被 dispose 的话,一个目录都不该建。 */
  async function installOne(pkg, expected) {
    assertActive(expected)
    const entries = await fetchAndParse(pkg)
    assertActive(expected)
    await extractPackage(pkg, entries, expected)
  }

  /**
   * 写 marker 前的全量复核:清单里每一条 `path` 都要在,`package.json` 的 name/version
   * 都要对,入口文件也必须真的在。
   *
   * 只靠"每个包自己装成功了"不够:父包的整目录改名会**替换整个目录**,哪怕子包先装好,
   * 也会被这一次重装连带删掉。而"跳过"是启动时的一次性快照,本次安装内不会刷新——
   * 所以收尾必须重新扫一遍,缺一条就不写 marker,让"已安装"与"依赖齐全"永远等价。
   *
   * 入口文件同样必须在:只查包目录的话,入口被删后会写出一个 marker,`installed` 却仍是
   * false——面板停在 stopped 态,点重试又按版本把入口包跳过,永远好不了。
   */
  function verifyInstalledTree() {
    const problems = []
    for (const pkg of packages) {
      const relative = relativePathOf(pkg)
      const meta = packageJsonAt(installPathOf(pkg))
      if (meta === null) {
        problems.push(`${relative} 缺失`)
        continue
      }
      // 版本对、名字不对同样是坏包:import 进来是另一个包,命名导出全错位。
      if (meta.name !== pkg.name) {
        problems.push(`${relative} 的包名是 ${meta.name ?? '不可读'},应为 ${pkg.name}`)
        continue
      }
      if (meta.version !== pkg.version) {
        problems.push(`${relative} 版本是 ${meta.version ?? '不可读'},应为 ${pkg.version}`)
      }
    }
    if (entryFile() === null) problems.push(`入口文件 ${RUNTIME_NAME}/dist/index.js 缺失`)
    if (problems.length === 0) return
    const shown = problems.slice(0, 5).join(';')
    const rest = problems.length > 5 ? `;另有 ${problems.length - 5} 项` : ''
    throw new Error(`安装不完整,未写完成标记:${shown}${rest}`)
  }

  /** 全部装完并通过全量复核后写标记:它才是"装完了"的凭据。 */
  async function writeMarker(expected) {
    assertActive(expected)
    await mkdir(dir, { recursive: true })
    // 单测同步交错点:目录建好后、marker 写盘前。
    hooks?.beforeMarkerWrite?.(expected)
    // 建目录之后、真正写盘之前再核对一次:dispose 落在这两点之间也不能留下新 marker。
    assertActive(expected)
    await writeFile(
      join(dir, MARKER),
      `${JSON.stringify({ version: spec.version, platform: spec.platform, at: new Date().toISOString(), packages: packages.length, digest }, null, 2)}\n`,
    )
  }

  /**
   * 后台主体。任何一包失败 → 停止再发新包,已解开的留在磁盘,重试只补缺的。
   *
   * `expected` 是本次安装的代令牌:跳过判定、每个包之间、写 marker 前都核对,dispose 之后
   * 抛 `DISPOSED_ERROR`,由 worker 的 catch 记成带包名的 `job.error`。
   */
  async function runInstall(expected) {
    assertActive(expected)
    // 跳过判定放在后台做:65 次同步读盘不该卡住调 install() 的请求线程。
    // 按嵌套层数排序后逐层装;同层内仍然并发,层与层之间有栅栏。
    const ordered = packages.slice().sort((a, b) => nestingDepthOf(a) - nestingDepthOf(b))
    const pending = []
    const pendingPaths = new Set()
    let skipped = 0
    for (const pkg of ordered) {
      // 每个包之间核对代令牌:dispose 之后不再发起新的跳过判定/下载。
      assertActive(expected)
      // 父包要重装时,它整目录会被 rm -rf 再 rename;之前"已装"的子包会一起消失。
      // 所以祖先在本次待装集合里,子包就得跟着重装,不能沿用启动时那份跳过快照。
      const ancestorPending = ancestorPathsOf(pkg).some((path) => pendingPaths.has(path))
      if (!ancestorPending && packageAlreadyInstalled(pkg)) {
        skipped += 1
        continue
      }
      pending.push(pkg)
      pendingPaths.add(relativePathOf(pkg))
    }
    job.done = skipped
    if (pending.length === 0) job.phase = 'extracting'

    // 分层的依据同样是嵌套层数:层内互不相交,父包所在的层恒在子包之前。
    const levels = []
    for (const pkg of pending) {
      const depth = nestingDepthOf(pkg)
      const last = levels[levels.length - 1]
      if (last === undefined || last.depth !== depth) levels.push({ depth, items: [pkg] })
      else last.items.push(pkg)
    }

    let fetched = 0
    const installLevel = async (items) => {
      const queue = items.slice()
      const worker = async () => {
        for (;;) {
          // 失败即停:剩下的包下次重试再装(少下一半没用的流量)。
          if (job.phase === 'failed') return
          // 每个包之间核对:dispose 之后不再发起新的下载/解包。
          assertActive(expected)
          const pkg = queue.shift()
          if (pkg === undefined) return
          try {
            await installOne(pkg, expected)
          } catch (error) {
            job.phase = 'failed'
            job.error = `${pkg.name}@${pkg.version}: ${reasonOf(error)}`
            logger?.info?.(`memory: 运行时安装失败 ${job.error}`)
            return
          }
          job.done += 1
          fetched += 1
          // 全部下载完、只剩解包时切相位:面板据此把"下载中"换成"解包中"。
          if (fetched === pending.length) job.phase = 'extracting'
        }
      }
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker))
    }

    try {
      // 层间栅栏:顶层包全部落盘之后才动嵌套包。父包整目录改名会删掉已存在的子包目录,
      // 同批并发是 0.7.0 的确定性 bug(子包先落盘、父包再把它删掉,marker 却照写)。
      for (const level of levels) {
        if (job.phase === 'failed') return
        await installLevel(level.items)
      }
      if (job.phase === 'failed') return
      verifyInstalledTree()
      assertActive(expected)
      await writeMarker(expected)
      // 写盘之后、宣布完成之前再核对一次:dispose 落在这个窗口里时不当成"装完了"。
      assertActive(expected)
      job.phase = 'done'
    } catch (error) {
      // writeMarker/全量复核/改名这类收尾失败:同样收敛成失败态,不往外抛(unhandledRejection 会崩宿主)。
      job.phase = 'failed'
      job.error = reasonOf(error)
      logger?.info?.(`memory: 运行时安装收尾失败: ${job.error}`)
    }
  }

  /**
   * 起一次后台安装,**同步返回**。
   *
   * 锁检查也在这里同步做完:面板点第二次时必须在同一次请求里就拿到 busy,而不是先回
   * "已开始"、再在后台悄悄失败。
   *
   * @returns `{ started: true }` /
   *   `{ started: false, reason: 'busy', error? }`(本实例在跑 / 另一个安装进程持锁)/
   *   `{ started: false, reason: 'disposed', error }`(dispose 之后的旧代实例)/
   *   `{ started: false, reason: 'no-manifest', error }` /
   *   `{ started: false, reason: 'platform-mismatch', error }` /
   *   `{ started: false, reason: 'lock-error', error }`
   */
  function install() {
    // dispose 之后的旧代实例还可能挂在某个闭包里(旧路由/旧 embedder):一律拒绝,不和新代抢目录。
    if (disposed) return { started: false, reason: 'disposed', error: DISPOSED_ERROR }
    if (running) return { started: false, reason: 'busy' }
    if (packages.length === 0) {
      return {
        started: false,
        reason: 'no-manifest',
        error: '运行时清单不可用(lib/runtime-manifest.json 缺失或没有包)',
      }
    }
    // 平台不对时**一个字节都不下**:装了也跑不起来,只会把"安装成功"变成"用的时候抛
    // NoBinaryFoundError"。不写 marker、不建 job——这不是一次失败的安装,是一次被拒绝的安装。
    if (!supported) {
      return { started: false, reason: 'platform-mismatch', error: platformMismatchError(spec.platform, host) }
    }
    // 跨进程 / 跨代互斥:锁存在且心跳在 60 秒内 → 另一个安装进程正在写同一个目录。
    const acquired = acquireLock()
    if (acquired.ok !== true) {
      if (acquired.busy === true) return { started: false, reason: 'busy', error: LOCK_BUSY_ERROR }
      return { started: false, reason: 'lock-error', error: acquired.error }
    }
    running = true
    job = { phase: 'downloading', done: 0, total: packages.length, bytes: 0, error: '' }
    startHeartbeat()
    const expected = generation
    // 刻意不 await:65 个包要跑几分钟。失败已经写成 job.phase/error,不需要调用方处理。
    Promise.resolve()
      .then(() => runInstall(expected))
      .catch((error) => {
        if (job !== null) {
          job.phase = 'failed'
          job.error = reasonOf(error)
        }
        logger?.info?.(`memory: 运行时安装异常: ${reasonOf(error)}`)
      })
      .finally(() => {
        running = false
        // 成功/失败/取消三条路都在这里放锁;删不掉也不致命(心跳过期后会被下一次安装接管)。
        releaseLock()
      })
    return { started: true }
  }

  /**
   * 让这一代安装器退役:作废代令牌、让在飞任务在下一个检查点失败收尾、立刻放锁。
   *
   * **不等待**在飞的下载:一个 tarball 可能还要几十秒,插件卸载/热重建不能因此挂住。
   * 晚到的续写在每个检查点看到代令牌变了就直接抛错——下载器拿到的那点字节只留在内存里,
   * `extractPackage` 不会建任何目录,更不会写 marker。锁在本函数里就放掉(不等后台收尾),
   * 因为晚到的续写已经不可能再碰磁盘;`token` 核对保证不会误删接手新实例的锁。
   *
   * 调用签名:`await runtime.dispose()`;幂等,重复调用无副作用。
   */
  async function dispose() {
    if (disposed) return
    disposed = true
    generation += 1
    // 在飞任务立刻置失败:面板若还拿着这一代的快照,看到的是"已取消"而不是永远"下载中"。
    if (job !== null && (job.phase === 'downloading' || job.phase === 'extracting')) {
      job.phase = 'failed'
      job.error = DISPOSED_ERROR
    }
    releaseLock()
  }

  /**
   * 删掉整个安装目录。
   *
   * 安装进行中时拒绝:后台还在往里写,删掉之后它会把半个目录重新建出来,用户看到的是
   * "删了又回来了"。等它结束(或失败)再删。另一个进程持锁时同样拒绝——删目录会让它
   * 边写边重建,还会跟着写出 marker。
   */
  async function remove() {
    if (running) return { ok: false, removed: false, error: '安装正在进行中,等它结束(或失败)后再移除' }
    if (!existsSync(dir)) {
      job = null
      return { ok: true, removed: false }
    }
    // 接管守卫同样保护移除:先在守卫内复核锁是否已被别人写活,再把目录原子改名成墓碑,
    // 放掉守卫后才递归删墓碑。否则"读到过期锁 → rm 目录"的窗口里另一个进程刚接管、
    // 刚开始写,我们的 rm 会把它的新锁和半成品一起删掉。
    if (acquireGuard() !== true) {
      return { ok: false, removed: false, error: '另一个安装进程正在进行,等它结束后再移除' }
    }
    let tomb = null
    let existed = false
    try {
      if (!lockOwned && lockFresh(readLock())) {
        return { ok: false, removed: false, error: '另一个安装进程正在进行,等它结束后再移除' }
      }
      stopHeartbeat()
      existed = existsSync(dir)
      if (existed) {
        tomb = join(dirname(dir), `.runtime-removing-${process.pid}-${randomUUID()}`)
        renameSync(dir, tomb)
      }
      // 目录移走时锁文件也跟着走了;把持有标记清掉,避免后续 releaseLock 去删别人的锁。
      lockOwned = false
    } catch (error) {
      return { ok: false, removed: false, error: reasonOf(error) }
    } finally {
      // 改名后原路径的守卫已随目录移到墓碑里,这里的 no-op 是预期的;若原路径已被新安装
      // 重建,owner 校验会保证不删新实例的守卫。
      releaseGuard()
    }
    try {
      if (tomb !== null) await rm(tomb, { recursive: true, force: true })
    } catch (error) {
      return { ok: false, removed: false, error: reasonOf(error) }
    }
    job = null
    return { ok: true, removed: existed }
  }

  return { status, install, remove, entry, dispose }
}
