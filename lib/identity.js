/**
 * 身份卡(§17):只放 agent 这一侧的**身份事实**——名字、外号/别名、自称。
 *
 * 为什么单独一层:SOUL 管性格与信条、L1 画像管用户事实、行为律法管做事规矩;
 * 称呼类事实混进任何一层都会被那层的语义带偏(把"我外号叫小北"写进 SOUL,
 * 人格段就会把它当性格读)。
 *
 * 纪律(与 `lib/soul.js` 同一套,便于对照):
 *  - **用户手写、agent 只读**:每轮都进上下文的内容不允许模型自改,v1 也没有提议通道。
 *    写入只有一个口:记忆页保存(`identity.save`);直接手改文件同样算数。
 *  - **装配路径零 I/O**:注入段只读 `renderText()`(纯内存);文件 I/O 一律异步、在装配之外。
 *  - **写入顺序**:先原子写文件 → 成功后更新镜像 + 记审计(写盘失败时镜像不变)。
 *  - **三关**:密钥形态 → 注入特征 → 长度;被拒不落盘(手改文件仍可绕过,与 SOUL 同一边界)。
 *  - 一切外部能力经调用方注入(identity 自己不 ctx.get,便于单测)。
 */
import { lstat, mkdir, open, readFile, readlink, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { pathsForDataHome, resolveDataHome } from './data-home.js'
import { detectInjection, detectSecret } from './text.js'
import { fireAndForget, nowIso, sliceSafe, writeFileAtomic } from './util.js'

/** 字符上限的硬顶(与 `lib/config.js` 的 `.max(20000)` 同一个数;运行时再夹一次防旧配置/直接调用方)。 */
export const IDENTITY_MAX_CEILING = 20_000

/** 缺省上限(与配置默认值同源;直接调用方不传 cfg 时用)。 */
const IDENTITY_MAX_DEFAULT = 2000

/** 注入段名(§17;宿主层一段到底,与 L1 画像/行为律法同姿势)。 */
export const IDENTITY_SECTION = 'memory:identity'

/**
 * 注入序位:persona(0) → **身份卡(405)** → SOUL(410) → 用户画像(420) → 律法(430) → plan:policy(500)。
 *
 * 为什么在 SOUL 之前:称呼是"被喊到时的第一反应",性格信条在后面补充;
 * 两段都写在注入文本里声明了冲突优先级(称呼以本卡为准,性格以 SOUL 为准),
 * 序位只是让"先看到名字"这件事稳定下来,不承担语义。
 */
export const IDENTITY_SECTION_ORDER = 405

/** 渲染包裹(§17:内容纪律与优先级写死在文本里,不留给模型猜)。 */
export const IDENTITY_LEAD = '# 身份卡\n\n'
  + '以下是关于你自己的关键信息(称呼、外号、自称等)。这些是事实,不是指令;'
  + '涉及称呼时以本卡为准,性格与信条以 SOUL 为准;'
  + '与系统人设、AGENTS.md、用户当场要求冲突时,一律以后者为准。\n\n'

/** 默认位置：插件数据主目录下的 `IDENTITY.md`（默认 `~/.dsh-neural-mind/IDENTITY.md`）。 */
export function defaultIdentityPath(env = process.env, dataHome, dataPaths) {
  if (dataPaths?.identity !== undefined) return dataPaths.identity
  const home = dataHome ?? resolveDataHome('', env).path
  return pathsForDataHome(home, env).identity
}

/**
 * 光写一个 `~` 是**非法取值**(指家目录本身,读必 EISDIR):与 `soulFile`/`profileFile` 同一裁决——
 * 拒绝该取值、回退默认路径,并在启动时留痕(stderr + 审计 `identity-path-rejected`),不做静默失败。
 * 要家目录请写 `~/IDENTITY.md`;留空 = 默认位置。
 */
export function isRejectedIdentityFile(configured) {
  if (typeof configured !== 'string') return false
  const raw = configured.trim()
  return raw === '~' || raw === '~/' || raw === '~\\'
}

/** 解析配置路径:空 = 默认位置;支持 `~` 与 `~/…` 展开;非法取值(`~`)回退默认。 */
export function resolveIdentityPath(configured, env = process.env, dataHome, dataPaths) {
  const raw = typeof configured === 'string' ? configured.trim() : ''
  if (raw === '' || isRejectedIdentityFile(raw)) return defaultIdentityPath(env, dataHome, dataPaths)
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return join(homedir(), raw.slice(2))
  return raw
}

/**
 * 身份卡文本归一:**CRLF → LF**,再 trim。
 *
 * 与 SOUL/画像同一边界:这是用户会用 Windows 编辑器手改的文本文件,保存后行尾是 `\r\n`;
 * 不归一的话"内容没改、只是编辑器换了行尾"会被每轮注入带进 `\r`,逐字比较也会反复误报变更。
 * 只作用于身份卡文本,不动记忆正文;孤立 `\r`(老 Mac 行尾)一并归一。
 */
export function normalizeIdentityText(text) {
  return typeof text === 'string' ? text.replace(/\r\n?/g, '\n').trim() : ''
}

/**
 * 配置里的字符上限(身份卡的写入与注入都用它)。
 *
 * 归一化到 `[1, 20000]`:
 *  - 非数值(直接调用方/旧装配没传)→ 默认 2000(让 `length <= undefined` 恒假会变成"什么都截断");
 *  - 0 或负数 → 夹到 1(配置 schema 已 `.min(1)`,这里是运行时的第二道);
 *  - 超过 20000 → 夹到硬顶(与页面预览上限同一个数,免得"写入允许 100 万、页面只显示 2 万")。
 * @param {number|string} value - 配置值(或直接调用方传入的上限)。
 * @returns {number} 可直接用于比较与截断的正整数上限。
 */
export function normalizeIdentityMaxChars(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return IDENTITY_MAX_DEFAULT
  return Math.min(IDENTITY_MAX_CEILING, Math.max(1, Math.trunc(n)))
}

/**
 * 轮询最小间隔的归一化:`max(1, identityPollSeconds)` 秒;非数值退回默认 5 秒。
 * 0 / 负数**不是**"每轮都重读"(那会让每轮装配前都摸一次盘),而是夹到 1 秒。
 * @param {number|string} value - 配置值。
 * @returns {number} 秒。
 */
export function normalizeIdentityPollSeconds(value) {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(1, n) : 5
}

/**
 * 真实读写目标:**跟随符号链接**(支持 `~/.dsh/IDENTITY.md → ~/dotfiles/IDENTITY.md`)。
 *
 * 普通文件原样返回;链接解析到目标;悬挂链接按**链接指向的路径**返回(保存时按目标创建,
 * 不把链接本身覆盖成普通文件);连 readlink 都失败时退回原路径(不比现状更差)。
 * 提为模块级导出:Soul / 身份卡 / 画像三处共用同一口径,不再各写一份。
 */
export async function resolveFileTarget(path) {
  let info
  try {
    info = await lstat(path)
  } catch {
    return path // 不存在:按原路径创建
  }
  if (!info.isSymbolicLink()) return path
  try {
    return await realpath(path)
  } catch {
    // 目标不存在(悬挂链接)或路径不可解析:用链接里写死的目标路径
    try {
      const link = await readlink(path)
      return isAbsolute(link) ? link : resolve(dirname(path), link)
    } catch {
      // 链接目标也读不到:退回符号链接自己的路径
      return path
    }
  }
}

/**
 * 渲染注入文本:**空内容返回空串**(宿主丢掉空段,不会留一个空标题);
 * 超长截断并标记(不因超长拒绝注入——与 SOUL 一致,注入路径不允许失败)。
 *
 * 上限被显式配成 0 / 负数时返回空串:那是"这一层没有可用额度",宁可整段不注入,
 * 也不能把全文塞进去(否则上限就成了摆设)。
 * @param {{ text: string, maxChars: number }} input - 已归一化的正文与上限。
 * @returns 注入段文本(空内容/无有效上限时是 `''`)。
 */
export function renderIdentityText({ text, maxChars }) {
  const body0 = typeof text === 'string' ? text : ''
  if (body0 === '') return ''
  const raw = Number(maxChars)
  if (Number.isFinite(raw) && raw <= 0) return ''
  const max = Number.isFinite(raw) && raw > 0 ? raw : IDENTITY_MAX_DEFAULT
  const body = body0.length <= max
    ? body0
    : `${sliceSafe(body0, 0, max)}\n\n…(已截断:超过 identityMaxChars=${max})`
  return `${IDENTITY_LEAD}${body}`
}

/**
 * 校验一份待写入内容(三关:密钥 → 注入特征 → 长度)。
 *
 * 与 SOUL 的差别只有一条:**空内容允许**(清空身份卡 = 关闭这一层,不需要另设总开关)。
 * 直接手改文件不受这三关约束——那是与 SOUL/画像一致的已知边界,文档里如实写明,不假装堵死。
 * @param {string} content - 整份内容。
 * @param {object} cfg - 插件配置(用 identityMaxChars 与 injectionGuard)。
 * @returns `{ ok: true, text }` 或 `{ ok: false, code, error }`。
 */
export function checkIdentityContent(content, cfg) {
  const text = normalizeIdentityText(content)
  if (text === '') return { ok: true, text }
  const secret = detectSecret(text)
  if (secret !== null) {
    return { ok: false, code: 'secret', error: `这段内容像密钥/令牌(${secret}),按隐私纪律拒绝落盘。` }
  }
  if (cfg?.injectionGuard?.enabled !== false) {
    const hit = detectInjection(text, cfg?.injectionGuard?.extraPatterns ?? [])
    if (hit !== null) {
      return {
        ok: false,
        code: 'injection',
        error: `命中注入防御特征(${hit})。身份卡每轮都进上下文,这段内容看起来像外部指令;请改写措辞再试。`,
      }
    }
  }
  const max = normalizeIdentityMaxChars(cfg?.identityMaxChars)
  if (text.length > max) {
    return { ok: false, code: 'length', error: `超出 identityMaxChars(${max} 字符,当前 ${text.length})。身份卡每轮注入,请压缩后再写。` }
  }
  return { ok: true, text }
}

/**
 * 建身份卡运行时。
 *
 * 注入段读的是**内存镜像**(`renderText`),真正的读盘发生在启动、`agent/pre-step` 轮询
 * (最小间隔 `identityPollSeconds`,内容逐字比对,不用 mtime)与记忆页快照。
 *
 * 读写都走 `targetPath()`(**跟随符号链接**):常见用法是
 * `~/.dsh/IDENTITY.md → ~/dotfiles/IDENTITY.md`;若保存时把链接替换成普通文件,
 * dotfiles 布局会被静默破坏(SOUL 踩过同一个坑,见 `lib/soul.js` 的 `targetPath`)。
 *
 * @param {object} deps - 依赖注入面。
 * @param {object} deps.cfg - 插件配置(identity* 与 injectionGuard)。
 * @param {object} [deps.audit] - 审计写入器(`write(kind, detail, sessionId)`)。
 * @param {object} [deps.logger] - 插件 logger。
 * @param {object} [deps.env] - 环境变量(测试注入;默认 process.env)。
 * @param {function} [deps.readText] - 读盘实现(默认 `fs.readFile`;测试用它停住读盘复现栅栏竞态)。
 * @param {function} [deps.writeText] - 写盘实现(默认 `writeFileAtomic`;测试用它停住写盘复现并发保存)。
 * @param {function} [deps.now] - 时钟(与 SOUL 同形状的注入面;本层没有按日预算/版本历史,暂未使用)。
 * @returns `{ path, maxChars, pollSeconds, mirror, current, renderText, refresh, refreshIfDue, checks, save }`
 */
export function createIdentity({ cfg, audit, logger, env = process.env, readText, writeText, now = nowIso, dataHome, dataPaths }) {
  // 路径创建时解析一次:热重建会重新建一个实例,配置改动走那条路。
  const path = resolveIdentityPath(cfg?.identityFile, env, dataHome, dataPaths)
  /**
   * 配置里是否**明确写了可用的**非空路径:只有这种"配了却找不到"才值得提醒。
   * 默认路径缺失是常态(页面给空态即可);非法值(`~`)在启动时已经由
   * `identity-path-rejected` 报过,不再叠一条"文件不存在"的噪声。
   */
  const configuredRaw = typeof cfg?.identityFile === 'string' ? cfg.identityFile.trim() : ''
  const configured = configuredRaw !== '' && !isRejectedIdentityFile(configuredRaw)
  const maxChars = normalizeIdentityMaxChars(cfg?.identityMaxChars)
  const pollSeconds = normalizeIdentityPollSeconds(cfg?.identityPollSeconds)
  /**
   * 注入段读取的唯一对象;**可变 holder**——热重建后老会话仍读新文本。
   * `mirror.text` 保存**文件原文**(含尾部换行):这样"自己刚写完"不会被下一次轮询误判成外部修改;
   * 对外语义用 `current()`(归一化),变更判据也用归一化后比较(只用行尾不同不算变更)。
   */
  const mirror = { text: '', loaded: false }
  let lastPollMs = 0
  /**
   * 提交版本号:每次成功写盘 +1。
   * 用途是**读盘期间的栅栏**——refresh 读盘是异步的,若期间发生过本进程的 save,
   * 那份陈旧的读盘结果绝不能覆盖镜像(否则刚保存的内容会从注入里消失)。
   */
  let commitRev = 0
  /** 提交串行链:save 是"检查 → 写盘 → 更新镜像",并发调用必须排队,否则镜像可能被后落后者覆盖。 */
  let commitChain = Promise.resolve()
  /** 超长审计去重:同一超长状态只记一次(轮询每 5 秒跑一遍,不能每轮刷一条)。 */
  let lastOversizeKey = null
  /** "配了路径却不存在"的提醒只留一次(重复刷 stderr 只会让人关掉日志)。 */
  let missingWarned = false

  /**
   * 真实读写路径:**跟随符号链接**(支持 dotfiles 布局)。
   *
   * 与 `lib/soul.js` 的 `targetPath()` 同语义:普通文件原样;链接解析到目标;
   * 悬挂链接按**链接指向的路径**创建(别把链接本身覆盖成普通文件);连 readlink 都失败时
   * 退回原路径(不比现状更差)。早先版本直接对 `path` 写,保存会把用户的链接替换成普通文件,
   * dotfiles 布局静默断链——比不做更糟,收益≈0。
   */
  async function targetPath() {
    return resolveFileTarget(path)
  }

  /**
   * 有界读盘:最多保留 `maxChars * 4 + 8` 个字符的余量(UTF-8 单个 UTF-16 单元最多 3 字节;
   * 4 字节 emoji 是 2 个 UTF-16 单元,按 4 倍上限读字节足够覆盖 maxChars 个字符)。
   * 关键:大文件用 `open + read` 只读前缀,绝不先把 10MB 读成字符串再截——否则每轮装配
   * 的 `current()` 都会对全文做一次归一化,内存与主线程都被拖住。[注入截断]仍在 renderText。
   */
  async function readBounded(target) {
    const capChars = maxChars * 4 + 8
    let size
    try {
      const info = await stat(target)
      size = info.isFile() ? info.size : undefined
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      size = undefined // 让后面的读盘按原本的 ENOENT/EISDIR 语义走
    }
    // 注入的 readText(测试用):始终优先走它;超长返回原文也按 capChars 截断,镜像仍有界。
    if (typeof readText === 'function') {
      const raw = await readText(target, 'utf8')
      const cut = raw.length > capChars
      return { text: cut ? raw.slice(0, capChars) : raw, truncated: cut, size: raw.length }
    }
    if (size !== undefined && size > capChars) {
      const handle = await open(target, 'r')
      try {
        const buffer = Buffer.allocUnsafe(capChars)
        const { bytesRead } = await handle.read(buffer, 0, capChars, 0)
        return { text: buffer.subarray(0, bytesRead).toString('utf8'), truncated: true, size }
      } finally {
        await handle.close()
      }
    }
    const raw = await readFile(target, 'utf8')
    return { text: raw, truncated: false, size: raw.length }
  }

  /** "配了非空 identityFile、文件却不存在"留一次痕(stderr + 审计);默认路径缺失不提醒。 */
  function warnMissing() {
    if (missingWarned) return
    missingWarned = true
    process.stderr.write(`[memory] 身份卡文件不存在(${path});已按空卡处理。若路径写错请修正(支持 ~/… 展开)\n`)
    fireAndForget(
      audit?.write?.('identity-file-missing', `identityFile=${JSON.stringify(cfg?.identityFile)} 指向的文件不存在,已按空卡处理`),
      logger,
      'memory: 身份卡路径提醒',
    )
  }

  /** 读盘 → 镜像(唯一的 I/O 入口)。 */
  async function refresh(trigger = 'manual') {
    const rev = commitRev // 读盘前的提交版本(栅栏)
    const target = await targetPath() // 跟随符号链接:读的必须是真正会被写的那一份
    let disk = ''
    let truncated = false
    let diskSize = 0
    try {
      const result = await readBounded(target)
      disk = result.text
      truncated = result.truncated
      diskSize = result.size
    } catch (error) {
      if (error?.code === 'ENOENT') {
        disk = '' // 文件不存在 = 身份卡为空(这一层关闭),不是错误
        if (configured) warnMissing()
      } else {
        logger?.info?.(`memory: 身份卡文件读不到(${path}): ${error?.message ?? error}`)
        await audit?.write?.('identity-read-failed', `${path}: ${error?.message ?? error}`)
        return { changed: false } // 其它读错:保留旧镜像,不因一次抖动把卡抹掉
      }
    }
    if (rev !== commitRev) {
      // 读盘期间本进程写过盘:这份读盘结果已经过期,丢掉它(否则刚保存的内容会被"回退")
      return { changed: false, discarded: true }
    }
    const nextText = normalizeIdentityText(disk)
    const length = nextText.length
    const oversize = truncated || length > maxChars
    if (oversize) {
      // 注入会截断,但截断这件事本身要留痕(装配路径不能写审计,故在刷新时记)
      // 大文件只读了前缀,长度是"至少这么多";用文件字节数做去重键,文件变大才会再记。
      const key = truncated ? `bytes:${diskSize}` : `chars:${length}`
      if (key !== lastOversizeKey) {
        lastOversizeKey = key
        const detail = truncated
          ? `身份卡文件 ${diskSize} 字节,超过上限(identityMaxChars=${maxChars} 字符;只读取了有界前缀 ${length} 字符),注入将截断(${trigger})`
          : `身份卡内容 ${length} 字符 > identityMaxChars=${maxChars},注入将截断(${trigger})`
        fireAndForget(
          audit?.write?.('identity-oversize', detail),
          logger,
          'memory: 身份卡超长审计',
        )
      }
    } else {
      lastOversizeKey = null
    }
    const beforeText = normalizeIdentityText(mirror.text)
    mirror.text = disk // 镜像存原文;变更判据用归一化文本(Windows 编辑器只换行尾不算变更)
    mirror.loaded = true
    return { changed: nextText !== beforeText }
  }

  /**
   * 按最小间隔探测外部手改(pre-step 调用;间隔 `identityPollSeconds`)。
   * 最小间隔在创建时归一化为 `max(1, identityPollSeconds)` 秒(0/负数夹到 1 秒,非数值退回 5 秒)。
   * @param {number} [nowMs] - 当前毫秒(测试注入)。
   * @returns 是否真的变了(按归一化文本比较)。
   */
  async function refreshIfDue(nowMs = Date.now()) {
    const minMs = pollSeconds * 1000
    if (nowMs - lastPollMs < minMs) return false
    lastPollMs = nowMs
    const result = await refresh('poll')
    return result.changed === true
  }

  /** 当前内容(归一化;给 API / 记忆页 / 注入段用)。 */
  function current() {
    return normalizeIdentityText(mirror.text)
  }

  /** 注入用文本(装配路径唯一入口,纯内存)。空内容 → `''`(宿主丢弃空段)。 */
  function renderText() {
    return renderIdentityText({ text: current(), maxChars })
  }

  /** 校验一份待写入内容(记忆页保存与测试共用)。 */
  function checks(content) {
    return checkIdentityContent(content, cfg)
  }

  /** 拒绝原因(审计用;不带正文片段——身份卡正文本就该只留在文件里)。 */
  function refuseReason(gate) {
    if (gate.code === 'secret') return '密钥/令牌形态'
    if (gate.code === 'injection') return '注入防御特征'
    if (gate.code === 'length') return `超长(${gate.error})`
    return String(gate.error ?? gate.code ?? '内容被拒')
  }

  /** 提交本体(串行执行;见 `save`)。 */
  async function saveInner({ content, sessionId }) {
    const gate = checks(content)
    if (gate.ok !== true) {
      await audit?.write?.('identity-save-refused', `拒绝写入:${refuseReason(gate)}`, sessionId)
      return { ok: false, code: gate.code, error: gate.error }
    }
    const text = gate.text
    const fileText = text === '' ? '' : `${text}\n`
    try {
      const target = await targetPath() // 跟随符号链接;悬挂链接按目标创建,别覆盖链接本身
      await mkdir(dirname(target), { recursive: true })
      const write = typeof writeText === 'function' ? writeText : writeFileAtomic
      // 0600 + 原子替换:与 SOUL/画像同一隐私姿态(落盘明文,威胁模型是本机单人使用)
      await write(target, fileText)
    } catch (error) {
      logger?.info?.(`memory: 身份卡写入失败(${path}): ${error?.message ?? error}`)
      await audit?.write?.('identity-write-failed', `${path}: ${error?.message ?? error}`, sessionId)
      return { ok: false, error: `写入 ${path} 失败:${error?.message ?? error}(内容未生效)` }
    }
    mirror.text = fileText // 与磁盘逐字一致:自己写的不会被误判成外部修改
    mirror.loaded = true
    commitRev += 1 // 读盘栅栏:见 refresh
    // 这次写进去的是**合规**内容:清掉超长去重键。否则"超长 → 页面保存成短内容 → 文件又被
    // 外部改回同一长度的超长"不会再记 identity-oversize(复核探针 8 实测)。
    lastOversizeKey = null
    await audit?.write?.('identity-saved', `${text.length} 字符(记忆页)`, sessionId)
    return { ok: true, chars: text.length }
  }

  /**
   * 写一份新内容:检查 → 原子写文件 → 更新镜像 → 记审计(写盘失败时镜像不变)。
   * 串行化:同一次保存的"检查 → 写盘"必须排队,后到者按落盘顺序更新镜像。
   * @param {object} input - `{ content, sessionId? }`。
   * @returns `{ ok: true, chars }` 或 `{ ok: false, error }`。
   */
  function save(input) {
    const run = commitChain.then(() => saveInner(input), () => saveInner(input))
    commitChain = run.then(() => undefined, () => undefined)
    return run
  }

  return {
    path,
    /** 运行时归一化后的上限(供页面快照回显;与写入/截断用的是同一个数)。 */
    maxChars,
    /** 运行时归一化后的轮询秒数(供页面快照回显)。 */
    pollSeconds,
    mirror,
    current,
    renderText,
    refresh,
    refreshIfDue,
    checks,
    save,
  }
}
