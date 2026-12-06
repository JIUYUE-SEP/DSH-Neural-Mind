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
import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { detectInjection, detectSecret } from './text.js'
import { fireAndForget, nowIso, sliceSafe, writeFileAtomic } from './util.js'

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

/** 默认位置:`$DSH_HOME/IDENTITY.md`(DSH_HOME 缺席时 `~/.dsh`,与 SOUL 同口径)。 */
export function defaultIdentityPath(env = process.env) {
  const home = typeof env?.DSH_HOME === 'string' && env.DSH_HOME.trim() !== ''
    ? env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
  return join(home, 'IDENTITY.md')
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
export function resolveIdentityPath(configured, env = process.env) {
  const raw = typeof configured === 'string' ? configured.trim() : ''
  if (raw === '' || isRejectedIdentityFile(raw)) return defaultIdentityPath(env)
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
 * 兜底到 2000 是给**直接调用方**的:测试与旧装配可能传不带 identityMaxChars 的 cfg,
 * 让 `length <= undefined` 恒假会变成"什么都截断",比缺省值更糟。
 */
function identityMaxOf(cfg) {
  const value = Number(cfg?.identityMaxChars)
  return Number.isFinite(value) && value >= 0 ? value : 2000
}

/**
 * 渲染注入文本:**空内容返回空串**(宿主丢掉空段,不会留一个空标题);
 * 超长截断并标记(不因超长拒绝注入——与 SOUL 一致,注入路径不允许失败)。
 * @param {{ text: string, maxChars: number }} input - 已归一化的正文与上限。
 * @returns 注入段文本(空内容时是 `''`)。
 */
export function renderIdentityText({ text, maxChars }) {
  const body0 = typeof text === 'string' ? text : ''
  if (body0 === '') return ''
  const max = Number.isFinite(Number(maxChars)) && Number(maxChars) >= 0 ? Number(maxChars) : 2000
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
  const max = identityMaxOf(cfg)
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
 * @param {object} deps - 依赖注入面。
 * @param {object} deps.cfg - 插件配置(identity* 与 injectionGuard)。
 * @param {object} [deps.audit] - 审计写入器(`write(kind, detail, sessionId)`)。
 * @param {object} [deps.logger] - 插件 logger。
 * @param {object} [deps.env] - 环境变量(测试注入;默认 process.env)。
 * @param {function} [deps.readText] - 读盘实现(默认 `fs.readFile`;测试用它停住读盘复现栅栏竞态)。
 * @param {function} [deps.now] - 时钟(与 SOUL 同形状的注入面;本层没有按日预算/版本历史,暂未使用)。
 * @returns `{ path, mirror, current, renderText, refresh, refreshIfDue, checks, save }`
 */
export function createIdentity({ cfg, audit, logger, env = process.env, readText, now = nowIso }) {
  // 路径创建时解析一次:热重建会重新建一个实例,配置改动走那条路。
  const path = resolveIdentityPath(cfg.identityFile, env)
  /**
   * 注入段读取的唯一对象;**可变 holder**——热重建后老会话仍读新文本。
   * `mirror.text` 保存**文件原文**(含尾部换行):变更检测按原文逐字比对,
   * 这样"自己刚写完"不会被下一次轮询误判成外部修改;对外语义用 `current()`(归一化)。
   */
  const mirror = { text: '', loaded: false }
  const maxChars = identityMaxOf(cfg)
  let lastPollMs = 0
  /**
   * 提交版本号:每次成功写盘 +1。
   * 用途是**读盘期间的栅栏**——refresh 读盘是异步的,若期间发生过本进程的 save,
   * 那份陈旧的读盘结果绝不能覆盖镜像(否则刚保存的内容会从注入里消失)。
   */
  let commitRev = 0
  /** 提交串行链:save 是"检查 → 写盘 → 更新镜像",并发调用必须排队,否则镜像可能被后落后者覆盖。 */
  let commitChain = Promise.resolve()
  /** 超长审计去重:同一超长长度只记一次(轮询每 5 秒跑一遍,不能每轮刷一条)。 */
  let lastOversizeLength = -1

  /** 读盘 → 镜像(唯一的 I/O 入口)。 */
  async function refresh(trigger = 'manual') {
    const rev = commitRev // 读盘前的提交版本(栅栏)
    const read = typeof readText === 'function' ? readText : readFile
    let disk
    try {
      disk = await read(path, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') {
        disk = '' // 文件不存在 = 身份卡为空(这一层关闭),不是错误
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
    const length = normalizeIdentityText(disk).length
    if (length > maxChars) {
      // 注入会截断,但截断这件事本身要留痕(装配路径不能写审计,故在刷新时记)
      if (length !== lastOversizeLength) {
        lastOversizeLength = length
        fireAndForget(
          audit?.write?.('identity-oversize', `身份卡内容 ${length} 字符 > identityMaxChars=${maxChars},注入将截断(${trigger})`),
          logger,
          'memory: 身份卡超长审计',
        )
      }
    } else {
      lastOversizeLength = -1
    }
    const before = mirror.text
    mirror.text = disk
    mirror.loaded = true
    return { changed: disk !== before }
  }

  /**
   * 按最小间隔探测外部手改(pre-step 调用;间隔 `identityPollSeconds`)。
   * 最小间隔按 `max(1, identityPollSeconds)` 秒算:0 或负数不是"每轮都重读"(那会让每轮装配
   * 前都摸一次盘),而是夹到 1 秒;非数值才退回默认 5 秒。
   * @param {number} [nowMs] - 当前毫秒(测试注入)。
   * @returns 是否真的变了。
   */
  async function refreshIfDue(nowMs = Date.now()) {
    const raw = Number(cfg.identityPollSeconds)
    const minMs = Math.max(1, Number.isFinite(raw) ? raw : 5) * 1000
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
      await mkdir(dirname(path), { recursive: true })
      // 0600 + 原子替换:与 SOUL/画像同一隐私姿态(落盘明文,威胁模型是本机单人使用)
      await writeFileAtomic(path, fileText)
    } catch (error) {
      logger?.info?.(`memory: 身份卡写入失败(${path}): ${error?.message ?? error}`)
      await audit?.write?.('identity-write-failed', `${path}: ${error?.message ?? error}`, sessionId)
      return { ok: false, error: `写入 ${path} 失败:${error?.message ?? error}(内容未生效)` }
    }
    mirror.text = fileText // 与磁盘逐字一致:自己写的不会被误判成外部修改
    mirror.loaded = true
    commitRev += 1 // 读盘栅栏:见 refresh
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
    mirror,
    current,
    renderText,
    refresh,
    refreshIfDue,
    checks,
    save,
  }
}
