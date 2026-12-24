/**
 * 模型目录与下载器(§5,0.7.0 P1):把推荐清单里的 GGUF 拉到本地目录。
 *
 * 三条实测逼出来的约束:
 *
 * 1. **TLS 用系统证书链**。这台机器的 HTTPS 被中间人(公司代理 / 杀软)解密,Node 自带的
 *    CA 包验不过去(`UNABLE_TO_VERIFY_LEAF_SIGNATURE`),而 curl 走系统库是通的。
 *    所以下载走 `node:https` 并显式传合并后的 CA(内置 + 系统),而不是 `fetch` —— 后者
 *    没法逐跳指定 CA,在拦截式代理后面直接失败。这部分与运行时安装共用
 *    `lib/download.js`(合并 CA + 跟随重定向),本文件只留模型下载独有的策略。
 * 2. **必须支持续传**。605 MB 在本机实测断连两次,每次都从头下就是不可用。
 *    断点文件是 `<文件名>.part`,续传发 `Range`,校验通过后才改名成正式文件。
 * 3. **校验和来自 HuggingFace 的 LFS 元数据**(`lfs.oid` 就是 sha256),不是我们猜的。
 *    清单里每个模型都钉死了 bytes + sha256,下完逐字节核对,错一个字节就当失败。
 * 4. **bytes 是上限,不只是进度条分母**。响应流一旦超过清单体积就当场断开:镜像或中间人
 *    可以让一个 605 MB 的下载一直灌到磁盘满,而 sha256 校验发生在"下完之后",等不到。
 * 5. **"内容明显不对"是这个源失败,不是整次失败**。镜像回 200 网页时响应是成功的,大小
 *    校验必须发生在源循环**里面**;在外面校验的话第一个源已经把循环 break 掉,兜底镜像
 *    永远轮不到,留下的残卷还会让下一次按网页长度发 Range、拼出更坏的残卷。
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, rename, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { caBundle, openResponse } from './download.js'

/** 官方源。镜像通过替换 origin 实现(见 `urlFor`)。 */
const HF_ORIGIN = 'https://huggingface.co'

/**
 * 推荐清单。`sha256` 取自各仓库的 LFS 元数据(`/api/models/<repo>/tree/main` 的 `lfs.oid`),
 * `bytes` 同理;两者都是**钉死的常量**,下载后必须逐字节对上。
 *
 * `note` 写的是选它的理由与代价,面板会原样展示——用户不该只看到一个文件名。
 */
export const MODEL_CATALOG = [
  {
    id: 'bge-m3-q8',
    label: 'bge-m3（默认推荐）',
    repo: 'smarttasks/bge-m3-GGUF',
    file: 'bge-m3-Q8_0.gguf',
    bytes: 634_553_760,
    sha256: 'aa473d51f451a22f0fcf39ba3330c14bed38a385712b1113440f69df4047a173',
    dim: 1024,
    contextSize: 8192,
    license: 'MIT',
    note: '中文检索最强的小模型；8K 上下文不会截断长记忆。代价：605 MB、参数最多。',
  },
  {
    id: 'bge-large-zh-q8',
    label: 'bge-large-zh-v1.5（省一半空间）',
    repo: 'CompendiumLabs/bge-large-zh-v1.5-gguf',
    file: 'bge-large-zh-v1.5-q8_0.gguf',
    bytes: 347_707_712,
    sha256: 'fa3e2d5215eaf6652c39bb2ff3e0790a12c81d6a7eaf648c79e71c3dc68cd88f',
    dim: 1024,
    contextSize: 512,
    license: 'MIT',
    note: '体积约为 bge-m3 的一半、速度更快、中文专用。代价：上下文只有 512 token，p99 的长记忆会被截断。',
  },
  {
    id: 'bge-small-zh-q8',
    label: 'bge-small-zh-v1.5（极轻）',
    repo: 'CompendiumLabs/bge-small-zh-v1.5-gguf',
    file: 'bge-small-zh-v1.5-q8_0.gguf',
    bytes: 26_472_640,
    sha256: '5a88d266870fbd27c6f329df60de80e2d4cf3bbd5e6f080bd5c1b2e5abb12039',
    dim: 512,
    contextSize: 512,
    license: 'MIT',
    note: '26 MB，秒级加载，低配机器或只想「能用就行」时选它。代价：中文检索质量明显低于前两档。',
  },
  {
    id: 'qwen3-embedding-0.6b-q8',
    label: 'Qwen3-Embedding-0.6B（英文/多语言）',
    repo: 'Qwen/Qwen3-Embedding-0.6B-GGUF',
    file: 'Qwen3-Embedding-0.6B-Q8_0.gguf',
    bytes: 639_150_592,
    sha256: '06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439',
    dim: 1024,
    contextSize: 32768,
    license: 'Apache-2.0',
    note: '多语言/英文强，中文事实句实测不如 bge-m3；默认上下文 32K 会吃掉 4 GB 以上显存，务必把 contextSize 调到 1024 左右。',
  },
  {
    id: 'bge-reranker-v2-m3-q8',
    kind: 'rerank',
    label: 'bge-reranker-v2-m3（本地重排，必需）',
    repo: 'gpustack/bge-reranker-v2-m3-GGUF',
    file: 'bge-reranker-v2-m3-Q8_0.gguf',
    bytes: 635_676_416,
    sha256: 'a43c7c9b11a4c1517e5bf95151960e1621d1b72f7a493364b01e386cf1aaa1d3',
    dim: null,
    contextSize: 1024,
    license: 'Apache-2.0',
    note: '必需的本地交叉编码器：给 embedding 召回的候选逐条重排打分，只用本机推理、不上传正文。需额外约 606 MB 显存/内存和每轮数百毫秒到约 1 秒；未下载、未选用或未就绪时语义召回与自动注入不可用（不退回余弦）。仍需你在此手动下载并选用。',
  },
]

/**
 * 重定向诊断文案。模型下载这一套与运行时安装器不同(那是 registry 那套措辞),
 * 公共层因此只抽流程、把文案留成参数——统一会改用户可见文本。
 * `invalidLocation` 刻意不提供:地址解析不了时保持原样抛错(旧实现就没有包装)。
 */
const REDIRECT_MESSAGES = {
  tooManyRedirects: () => '重定向次数过多',
  missingLocation: (_status, url) => `重定向缺少 Location（${url}）`,
}

/**
 * 内置回退镜像。为什么要有:某些网络里 `huggingface.co` 会被 DNS 污染到不相干的地址
 * (本机实测解析到 31.13.75.5 —— Facebook 的段,必然超时),而镜像站是通的。
 *
 * 用第三方镜像下载**不会**引入内容风险:每个文件的 sha256 是钉死在清单里的,
 * 镜像只能提供完全相同的字节,否则校验失败、一个字节都不会落成正式文件。
 */
const MIRROR_FALLBACKS = ['https://hf-mirror.com']

/** 按镜像配置生成候选地址:镜像只替换 origin,路径不变。返回去重后的有序列表。 */
function sourcesFor(item, mirror) {
  const path = `/${item.repo}/resolve/main/${item.file}`
  const origins = []
  const custom = typeof mirror === 'string' ? mirror.trim() : ''
  if (custom !== '') origins.push(custom)
  else origins.push(HF_ORIGIN)
  if (custom === '') origins.push(...MIRROR_FALLBACKS)
  const urls = []
  for (const origin of origins) {
    try {
      const url = new URL(path, origin).toString()
      if (!urls.includes(url)) urls.push(url)
    } catch {
      // 配错的镜像地址不猜:回退到官方源
      const fallback = `${HF_ORIGIN}${path}`
      if (!urls.includes(fallback)) urls.push(fallback)
    }
  }
  return urls
}

/** 把异常收敛成一个可读原因(日志与 job.error 都用它)。 */
function reasonOf(error) {
  if (error === null || error === undefined) return '未知原因'
  return typeof error.message === 'string' && error.message !== '' ? error.message : String(error)
}

/** 文件的 sha256(流式,不把 605 MB 全读进内存)。 */
export async function sha256Of(file) {
  const hash = createHash('sha256')
  await new Promise((resolve, reject) => {
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', resolve)
      .on('error', reject)
  })
  return hash.digest('hex')
}

/**
 * @param deps { cfg, logger, dir, nowIso? }
 *   - `dir` 是模型目录(由 `lib/index.js` 按 `DSH_HOME` 与配置算好)
 */
export function createModelStore({ cfg, logger, dir }) {
  const catalog = MODEL_CATALOG
  /** 当前下载任务(一次只允许一个;面板据此显示进度)。 */
  let job = null
  let activeRequest = null
  let cancelled = false
  /** 已校验出内容损坏的模型 id(实例内)。`download()` 对它们**不返回 already**,而是删文件重下。 */
  const corrupt = new Set()
  /** 代令牌:dispose() 每 +1。在飞下载在每一步 await 之后核对它,晚到的写入不再落盘。 */
  let generation = 0
  let disposed = false
  /** 当前在飞的下载。dispose 要等它收尾——否则旧实例会继续往同一个 `.part` 写。 */
  let inflight = null

  const byId = (id) => catalog.find((item) => item.id === id)
  const fileOf = (item) => join(dir, item.file)
  const partOf = (item) => `${fileOf(item)}.part`
  /** 这个实例是否已经过时(被释放,或两次 await 之间换了一代)。 */
  const stale = (myGen) => disposed || myGen !== generation
  const releasedError = () => new Error('模型下载器已释放(热重建会建新实例)')

  async function sizeOf(file) {
    try {
      const info = await stat(file)
      return info.isFile() ? info.size : null
    } catch {
      // stat 失败(不存在/无权限)按"没有这个文件"处理,由调用方决定重试还是放弃。
      return null
    }
  }

  /** 已安装判定只看"文件在、大小对"——完整校验在下载结束与手动导入时做,启动时不重算 605 MB。 */
  async function installedOf(item) {
    const size = await sizeOf(fileOf(item))
    return size !== null && size === item.bytes
  }

  async function list() {
    const rows = []
    for (const item of catalog) {
      const installed = await installedOf(item)
      rows.push({
        id: item.id,
        kind: item.kind ?? 'embedding',
        label: item.label,
        file: item.file,
        bytes: item.bytes,
        dim: item.dim,
        contextSize: item.contextSize,
        license: item.license,
        note: item.note,
        installed,
        // 本实例内校验失败过:文件在、大小也对,但内容不是清单里的那一份。
        // 面板可据此把"已安装"降级成"损坏,要重下";拿不到这个字段也不影响其它行为。
        corrupt: corrupt.has(item.id),
        path: fileOf(item),
      })
    }
    return rows
  }

  function status() {
    return job === null ? null : { ...job }
  }

  /**
   * 断点续传:从已有 `.part` 的末尾继续;服务端不支持 Range 时从头来。流式落盘,不在内存里攒 605 MB。
   *
   * 建连与重定向交给 `lib/download.js`:`onHop` 把每一跳的请求记进 `activeRequest`(取消用),
   * 每一跳都重带 `Range`(续传语义必须跨跳保持)。
   *
   * 两条本文件独有的策略(见文件头 4/5):
   *   - 写入量以 `expectedBytes` 为上限,超出的第一个字节就 `res.destroy()` 并删残卷;
   *   - 断连只发 close 不发 error 时也要 reject(否则会挂到 60s 超时)。
   */
  async function fetchTo(url, part, onChunk, expectedBytes, onRestart, isStale) {
    const have = (await sizeOf(part)) ?? 0
    // 每次 await 之后都核对代令牌:期间被 dispose(热重建)的话,这次请求不该再发出去。
    if (isStale?.() === true) throw releasedError()
    // `.part` 比目标大 = 上次的残骸,删掉重来。
    // 残骸删不掉不致命:后面会以写覆盖的方式重建,这里不打断下载。
    const discarding = have > expectedBytes
    if (discarding) await unlink(part).catch((error) => logger?.info?.(`memory: 清理残骸失败(已忽略): ${error?.message ?? error}`))
    const offset = discarding ? 0 : have
    // 残骸丢掉时进度也必须归零:否则面板会按残骸大小显示"已下载 700MB / 634MB"。
    // onRestart 在 200+offset>0 那条路上也会触发,这里只是把"从头开始"这件事补全。
    if (discarding) onRestart?.()
    // `.part` **正好等于**目标大小:没有可续的字节,再发一次 `Range: bytes=<size>-` 只会拿到 416
    // 并永久卡死(校验失败或 rename 前崩溃都会留下这种文件)。直接进校验,让上层决定成败。
    if (offset > 0 && offset === expectedBytes) return { resumed: true, complete: true }
    // 一次下载算一份 CA,同一文件的多跳共用(与运行时安装的"每跳重算"不同,见 download.js)。
    const ca = caBundle()
    const { createWriteStream } = await import('node:fs')
    const headers = offset > 0 ? { Range: `bytes=${offset}-` } : {}
    const res = await openResponse(url, {
      headers,
      ca,
      // 旧实现的顺序:先解析 Location(非法地址抛 TypeError),再在递归入口判跳数。
      redirectLimitBeforeParse: false,
      onHop: (request) => { activeRequest = request },
      messages: REDIRECT_MESSAGES,
    })
    if (isStale?.() === true) { res.destroy(); throw releasedError() }
    // 206 = 续传成功;200 = 服务端忽略了 Range,只能从头写。
    if (res.statusCode !== 200 && res.statusCode !== 206) {
      res.resume()
      // 416 也属于"断点不可用":删掉残骸,下次从 0 开始,而不是让用户永远点不动。
      // 416 = 断点不可用,删掉残骸下次从头来;删不掉也只是多一次从头下载,不报错。
          if (res.statusCode === 416) void unlink(part).catch((error) => logger?.info?.(`memory: 清理断点失败(已忽略): ${error?.message ?? error}`))
      throw new Error(`下载失败:HTTP ${res.statusCode}（${url}）`)
    }
    const append = res.statusCode === 206
    if (!append && offset > 0) {
      logger?.info?.(`memory: 服务端不支持续传,${part} 从头下载`)
      // 从 0 重写时进度也要归零,否则面板会闪出 >100%。
      onRestart?.()
    }
    return await new Promise((resolve, reject) => {
      const out = createWriteStream(part, { flags: append ? 'a' : 'w' })
      // 本次响应写进去的字节数(含 `.part` 里已有的):超过清单体积的第一个字节就断开。
      let written = append ? offset : 0
      let settled = false
      let ended = false
      const fail = (error, { removePart = false } = {}) => {
        if (settled) return
        settled = true
        // 先断源:断得越早,镜像能灌进来的越少。
        res.destroy()
        out.destroy()
        if (!removePart) { reject(error); return }
        // Windows 上文件句柄没关干净就删不掉:等 'close' 再删。
        out.once('close', () => {
          void unlink(part)
            .catch((cleanupError) => logger?.info?.(`memory: 清理超量残卷失败(已忽略): ${cleanupError?.message ?? cleanupError}`))
            .finally(() => reject(error))
        })
      }
      res.on('data', (chunk) => {
        if (settled) return
        if (isStale?.() === true) { fail(releasedError()); return }
        written += chunk.length
        if (written > expectedBytes) {
          // 镜像/中间人可以让下载一直灌:超过清单体积的第一时刻就断开,别等磁盘满。
          fail(new Error(`下载超过期望体积:期望 ${expectedBytes} 字节,已收到 ${written} 字节（${url}）`), { removePart: true })
          return
        }
        onChunk(chunk.length)
      })
      res.on('error', (error) => fail(error))
      // 断连在 Node 里可能只发 close 不发 error(download.js 文件头记过同一个坑):
      // 不接这一手,下载会一直挂到无响应超时,面板停在一个永远不动的进度上。
      res.on('end', () => { ended = true })
      res.on('close', () => { if (!ended) fail(new Error(`下载中断:连接在完整响应前关闭（${url}）`)) })
      out.on('error', (error) => fail(error))
      out.on('finish', () => {
        if (settled) return
        settled = true
        resolve({ resumed: append })
      })
      res.pipe(out)
    })
  }

  /**
   * 下载一个模型。并发调用只允许一个:第二个直接返回 busy(面板禁用其它按钮)。
   * 失败保留 `.part`,下次点下载就是续传——**内容不对的残卷除外**:大小不符、校验和不符
   * 都会当场删除(见源循环与 sha256 分支),否则"尺寸刚好但内容坏"的残卷会让每次下载
   * 都死在同一处,用户无法自救。`verify()` 判过损坏的已装文件也不会再被当成 already。
   */
  async function download(id) {
    // 已释放的实例连"已安装"都不该再报:热重建后旧面板可能还捏着它。
    if (disposed) return { ok: false, error: '模型下载器已释放(热重建会建新实例)' }
    const item = byId(id)
    if (item === undefined) return { ok: false, error: `未知模型:${id}` }
    // store 级占位必须在第一个 await 之前同步落定:直接并发调用(同一 tick 连点两次)也只能
    // 有一个赢家。旧实现等 runDownload 跑到 `job = {...}` 才占位,中间隔着两次 stat/await,
    // 第二个调用看到 job 仍是 null(或上一次的 done/failed)就会一起进下载、同时写 `.part`。
    // `inflight` 同时是 dispose() 等待的在飞句柄:从 runDownload 创建起登记,结束/失败在
    // finally 里释放,所以失败不会把 store 永久锁在 busy。
    if (inflight !== null) return { ok: false, error: '已有下载在进行中' }
    const myGen = generation
    const running = runDownload(item, myGen)
    // 同步登记(创建与赋值之间没有 await):后续调用据此判 busy,dispose() 据此 await 收尾。
    inflight = running
    try {
      return await running
    } finally {
      if (inflight === running) inflight = null
    }
  }

  /** 下载主体。每次 await 之后都核对代令牌:被 dispose 换代后立刻收手,不再写盘。 */
  async function runDownload(item, myGen) {
    const assertLive = () => { if (stale(myGen)) throw releasedError() }
    const part = partOf(item)
    // catch 里还要用它写 failed 任务的 resumedFrom,所以提到 try 外面。
    let started = 0
    try {
      started = (await sizeOf(part)) ?? 0
      assertLive()
      if (await installedOf(item)) {
        if (!corrupt.has(item.id)) return { ok: true, path: fileOf(item), already: true }
        // 校验判过损坏:删成品(与可能残留的断点)再从零下。不删的话 installedOf 恒为真,
        // 用户点多少次下载都只会得到 already,面板的「重新下载」是个永远点不动的按钮。
        await unlink(fileOf(item)).catch((error) => logger?.info?.(`memory: 清理损坏模型失败(已忽略): ${error?.message ?? error}`))
        await unlink(part).catch((error) => logger?.info?.(`memory: 清理残卷失败(已忽略,下一轮会重建): ${error?.message ?? error}`))
        started = 0
      }
      assertLive()
      cancelled = false
      // `.part` 比清单还大 = 残骸(`fetchTo` 会删掉重来):进度也从 0 起,
      // 否则面板在第一帧会显示"已下载 700MB / 634MB"。received 恒不超过 total。
      const starting = started > item.bytes ? 0 : started
      job = { id: item.id, phase: 'downloading', received: starting, total: item.bytes, error: '', resumedFrom: started, source: '' }
      const mirror = cfg.modelMirror ?? ''
      const sources = sourcesFor(item, mirror)
      // mkdir 放在 try 里:目录不可写(或路径撞上同名文件)属于可展示的失败,
      // 不能以 reject 形式冒到 API 层变成 500。
      await mkdir(dir, { recursive: true })
      assertLive()
      // 逐个源试:连不上(超时/拒绝/DNS 被污染)就换下一个;连上了但**内容明显不对**
      // (大小不符,典型是镜像回了一个 200 的网页)也算这个源失败,继续换下一个。
      let lastError = null
      let used = ''
      for (const url of sources) {
        assertLive()
        try {
          await fetchTo(url, part, (n) => {
            job.received += n
            if (cancelled && activeRequest !== null) activeRequest.destroy(new Error('已取消'))
          }, item.bytes, () => { job.received = 0 }, () => stale(myGen))
          assertLive()
          // 大小校验必须在源循环**里面**:200 HTML 也是一次"成功响应",在循环外校验的话
          // 第一个源已经把循环 break 掉,兜底镜像永远轮不到。
          const received = await sizeOf(part)
          assertLive()
          if (received !== item.bytes) {
            job.received = 0
            // 删残卷:留着的话下一次 `fetchTo` 会按网页的长度发 Range,拼出更坏的残卷。
            await unlink(part).catch((error) => logger?.info?.(`memory: 清理大小不符残卷失败(已忽略): ${error?.message ?? error}`))
            throw new Error(`大小不符:期望 ${item.bytes} 字节,实际 ${received ?? '缺失'}（${url};可能是镜像返回了网页而不是模型文件）`)
          }
          used = url
          lastError = null
          break
        } catch (error) {
          lastError = error
          // 取消时底层抛的是 'aborted'(HTTPS 的通用文案),统一成可读的"已取消"。
          if (cancelled) throw new Error('已取消')
          assertLive()
          const next = sources[sources.indexOf(url) + 1]
          if (next !== undefined) {
            logger?.info?.(`memory: 下载源不可用(${reasonOf(error)}),换 ${next}`)
            job.received = (await sizeOf(part)) ?? 0
            assertLive()
          }
        }
      }
      if (lastError !== null) {
        if (cancelled) throw new Error('已取消')
        const tried = sources.map((url) => new URL(url).host).join('、')
        throw new Error(`${reasonOf(lastError)}（已尝试：${tried}）`)
      }
      job.source = used
      if (cancelled) throw new Error('已取消')
      assertLive()
      job.phase = 'verifying'
      // 每个源都已在上面的循环里核对过大小;这里再核一次是防御 `.part` 在两次 await 之间被外部改动。
      const size = await sizeOf(part)
      assertLive()
      if (size !== item.bytes) throw new Error(`大小不符:期望 ${item.bytes},实际 ${size ?? '缺失'}`)
      const digest = await sha256Of(part)
      assertLive()
      if (digest !== item.sha256) {
        // 坏残卷必须当场删掉。留着它的话,下一轮 `fetchTo` 会把"尺寸刚好"当成已下满、
        // 直接进校验,于是每次下载都死在同一处,而面板没有清残卷的入口——用户无法自救。
        // 删除后下一轮从 0 重下(与 416 分支同一处理);删不掉也不阻断报错(Windows 上可能被占用)。
        const cleaned = await unlink(part)
          .then(() => true)
          .catch((error) => {
            logger?.info?.(`memory: 清理坏残卷失败(已忽略): ${error?.message ?? error}`)
            return false
          })
        logger?.info?.(`memory: ${item.file} 校验失败,${cleaned ? '残卷已删除,下一轮从头下载' : '残卷未能删除,下一轮仍会卡在校验'}`)
        throw new Error(`校验和不符:期望 ${item.sha256.slice(0, 12)}…,实际 ${digest.slice(0, 12)}…`)
      }
      // 哈希期间用户可能点了取消:这时不能再把文件摆上去,否则"取消"会变成"取消但装好了"。
      if (cancelled) throw new Error('已取消')
      assertLive()
      await rename(part, fileOf(item))
      // 新下完的文件已经复核过 sha256:实例内的"损坏"标记到此为止。
      corrupt.delete(item.id)
      job = { id: item.id, phase: 'done', received: item.bytes, total: item.bytes, error: '', resumedFrom: started, source: used }
      return { ok: true, path: fileOf(item) }
    } catch (error) {
      const message = error?.message ?? String(error)
      // 释放不是"下载失败":旧实例的状态与进度都不该再被任何面板看到。
      if (stale(myGen)) {
        job = null
        logger?.info?.(`memory: 模型下载随实例释放中止(${item.file})`)
        return { ok: false, error: '模型下载已中止(下载器已释放)' }
      }
      job = { id: item.id, phase: 'failed', received: (await sizeOf(part)) ?? 0, total: item.bytes, error: message, resumedFrom: started, source: (job?.source ?? '') }
      logger?.info?.(`memory: 模型下载失败(${item.file}): ${message}`)
      return { ok: false, error: message, path: part }
    } finally {
      activeRequest = null
    }
  }

  function cancel() {
    // 没有任务、或已经结束的任务:取消是无效操作,如实回 false(面板据此禁用按钮)。
    // 已释放的实例同样回 false:它已经没有任何在飞下载可以被取消。
    if (disposed || job === null || job.phase === 'done') return false
    cancelled = true
    activeRequest?.destroy?.(new Error('已取消'))
    return true
  }

  /**
   * 释放实例。**热重建必须调**(由 `lib/index.js` 的 createCleanup 接线,见交付说明):
   * 否则旧实例的下载会继续往 `.part` 写,新实例再点一次就是两条流追加同一个文件。
   *
   * 三步:置代令牌(此后每个 await 之后都认得"我已过时")→ 断开在飞请求 →
   * await 在飞任务收尾。失败不抛:清理链上任何异常都不该把 store.close() 带偏。
   */
  async function dispose() {
    if (disposed) {
      // 幂等:第二次调用只需确保没人再等一份旧下载。
      inflight = null
      job = null
      return
    }
    disposed = true
    generation += 1
    cancelled = true
    // 先断开:不主动断的话,`fetchTo` 会一直读到下载结束才检查代令牌(605 MB 写满整盘)。
    activeRequest?.destroy?.(new Error('已取消:模型下载器已释放'))
    activeRequest = null
    const running = inflight
    inflight = null
    if (running !== null) {
      try {
        await running
      } catch {
        // 旧实例的下载收尾失败不抛:dispose 的职责是"不再有写盘",不是报告它为什么写失败。
      }
    }
    job = null
  }

  /** 已安装模型的绝对路径(没装返回 null)。 */
  async function resolvePath(id) {
    const item = byId(id)
    if (item === undefined) return null
    return (await installedOf(item)) ? fileOf(item) : null
  }

  /** 手动导入的文件也支持校验(用户自己下载的模型可能想确认完整性)。 */
  async function verify(id) {
    const item = byId(id)
    if (item === undefined) return { ok: false, error: `未知模型:${id}` }
    const file = fileOf(item)
    if ((await sizeOf(file)) === null) return { ok: false, error: '文件不存在' }
    const digest = await sha256Of(file)
    if (digest === item.sha256) {
      corrupt.delete(item.id)
      return { ok: true }
    }
    // 记在实例里:下一次 download() 据此删文件重下,而不是拿"大小对"当已安装。
    corrupt.add(item.id)
    return { ok: false, error: `校验和不符(实际 ${digest.slice(0, 12)}…)` }
  }

  return { dir, catalog, list, status, download, cancel, resolvePath, verify, dispose }
}
