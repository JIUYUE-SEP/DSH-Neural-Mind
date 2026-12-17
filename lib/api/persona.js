/**
 * 记忆页「人格」页签动作:SOUL 预览 / 取版 / 保存 / 提案采纳与忽略 / 回滚,
 * L1 用户画像文件的读与原子写,以及身份卡(§17)的读与保存。写权与三关(密钥 / 注入特征 / 长度)
 * 都在 `lib/soul.js` 与 `lib/identity.js` 里,这里只做入参校验、响应装配与文件 I/O 的错误口径。
 */
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { detectInjection, detectSecret } from '../text.js'
import { withMemoryWrite } from '../dedupe.js'
import { resolveFileTarget } from '../identity.js'
import { bestEffort, nowIso, sha1, truncateChars, writeFileAtomic } from '../util.js'
import { asText, identityPathInfo, profilePathInfo, rowOf } from './shared.js'

/** L1 画像文件经浏览器编辑时的预览/写入上限(它是每轮注入的常驻文本,不该是长文)。 */
const PROFILE_MAX_CHARS = 20_000
/** 记忆页预览正文的字符上限(防外部手改把巨型文本送进浏览器与 diff)。 */
const SOUL_PREVIEW_MAX_CHARS = 200_000
/**
 * 身份卡经浏览器预览的上限(§17):外部手改可以绕过 `identityMaxChars`,
 * 所以这层还有一道"别把巨型文本塞进浏览器"的保险——截断时回 `truncated:true`,
 * 页面据此**禁用保存**(否则保存会把截断后的版本写回,文件尾部内容永久丢失)。
 */
const IDENTITY_PREVIEW_MAX_CHARS = 20_000

export function createPersonaHandlers({ cfg, store, search, audit, soul, profile, identity }) {

  // ── SOUL(§4.4)──────────────────────────────────────────────────────────────

  /** 预览 + 元信息 + 历史**元数据**(不带正文:列表里的大文本按需另取)。 */
  async function soulSnapshot() {
    if (soul === undefined) return { ok: false, error: 'SOUL 运行时缺席(插件未启用该层)。' }
    await soul.refresh('api') // 顺带把外部手改捞进来(会记一版 external)
    const rows = soul.history(200)
    const full = soul.current()
    // 外部手改不受 soulMaxChars 约束,而这是给浏览器的:超出预览上限就截断(逐行 diff 也有行数上限)
    const truncated = full.length > SOUL_PREVIEW_MAX_CHARS
    const content = truncated
      ? `${full.slice(0, SOUL_PREVIEW_MAX_CHARS)}\n…(预览截断:全文 ${full.length} 字符)`
      : full
    const last = rows[0]
    return {
      ok: true,
      path: soul.path,
      content,
      // chars 仍是"返回给浏览器的 content 的长度"(含截断标记,保持旧契约);
      // sourceChars 才是当前 SOUL 全文长度;truncated=true 时页面不得把预览当全文保存/比较。
      chars: content.length,
      sourceChars: full.length,
      truncated,
      maxChars: cfg.soulMaxChars,
      enabled: cfg.soulEnabled !== false,
      selfEditEnabled: cfg.soulSelfEditEnabled !== false,
      dailyUsed: soul.dailyUsed(),
      dailyBudget: cfg.soulEditDailyBudget,
      persisted: store.persisted === true,
      // SOUL 提议(§9-17):整篇来自 agent 或周回顾(replace),老记录可能是 append;
      // 采纳才写入 SOUL。reason/soulMode 是 0.7.0 新增的可选字段(老提议缺省按 append)。
      proposals: [...store.memories.entries()]
        .filter(([, m]) => m.entity === 'soul' && m.status === 'staged' && m.hidden !== true)
        .map(([id, m]) => ({
          id,
          content: m.content,
          mode: m.soulMode === 'replace' ? 'replace' : 'append',
          reason: m.soulReason ?? '',
          chars: m.content.length,
          createdAt: m.createdAt,
        })),
      lastVersion: last === undefined ? null : { ts: last.ts, author: last.author },
      history: rows.map((row) => ({
        id: row.id,
        ts: row.ts,
        author: row.author,
        reason: row.reason ?? '',
        before: row.prevContent.length,
        after: row.nextContent.length,
      })),
    }
  }

  /** 某一版的前后正文(给 diff 用,按需取)。 */
  function soulVersion(payload) {
    const id = asText(payload.id)
    const row = store.soulHistory.get(id)
    if (row === undefined) return { ok: false, error: `没有找到版本 ${id}` }
    return {
      ok: true,
      entry: {
        id: row.id,
        ts: row.ts,
        author: row.author,
        reason: row.reason ?? '',
        prevContent: row.prevContent,
        nextContent: row.nextContent,
      },
    }
  }

  /**
   * 记忆页保存:**用户通道**——仍过密钥/注入特征/长度三关,但不受"允许自改"开关与日预算限制
   * (关掉自改只挡 agent,不该挡住用户,§4.4)。
   */
  async function soulSave(payload) {
    if (soul === undefined) return { ok: false, error: 'SOUL 运行时缺席(插件未启用该层)。' }
    // 缺字段 / null / 数字 / 对象 不能当成空串:空串是显式的"清空 SOUL",漏传一个字段绝不该落成它。
    if (typeof payload?.content !== 'string') {
      return { ok: false, error: 'content 必须是字符串(SOUL 整篇内容);要清空请显式传空串。' }
    }
    const result = await soul.commit({
      content: payload.content,
      reason: '设置页编辑',
      author: 'user',
    })
    if (result.ok !== true) return { ok: false, error: result.error }
    return { ok: true, id: result.id, chars: result.chars, diff: result.diff }
  }

  /**
   * 采纳 SOUL 提议(§9-17):用户通道写入(检查照过),成功后提议记忆归档。
   * 0.7.0 起两种形态:`replace` = 周回顾/agent 提的整篇(整篇替换),缺省 `append` = 兼容旧记录(追加)。
   * 自我设定不接受自动改写:agent 只能提议,落笔这一步永远在用户手上。
   */
  async function soulAdoptProposal(payload) {
    if (soul === undefined) return { ok: false, error: 'SOUL 运行时缺席(插件未启用该层)。' }
    const id = asText(payload.id)
    const memory = store.memories.get(id)
    if (memory === undefined || memory.entity !== 'soul' || memory.status !== 'staged' || memory.hidden === true) {
      return { ok: false, error: '提议不存在或已被处理' }
    }
    const mode = memory.soulMode === 'replace' ? 'replace' : 'append'
    const force = payload?.force === true
    // 采纳前先刷新到最新磁盘:镜像可能是旧读。手改会被记成一版 external(可回滚)。
    let refreshResult = { changed: false, external: false }
    try {
      refreshResult = (await soul.refresh('adopt')) ?? refreshResult
    } catch (error) {
      // 读盘本身的失败 refresh 内部已吞;这里兜住审计等旁路异常,仍用当前镜像继续判定。
      refreshResult = { changed: false, external: false }
    }
    const current = soul.current()
    // ── 基线冲突(D9)──
    // 新提议带 soulBaseHash:当前内容与生成基线不一致 = 生成之后 SOUL 被改过,必须先让用户
    // 再次确认(force:true)才落笔;append 也走同一判定(它要追加到的最新版已不是用户预览的那版)。
    // 旧提议没有基线:replace 无法证明未变,但为兼容旧记录,只有刷新拾到外部修改、或生成之后
    // 确实产生过 SOUL 版本(用户保存/外部修改/回滚都会留版本)才要求 force;append 不覆盖,
    // 刷新后仍可直接追加。任何无基线情况都不静默覆盖。
    const hasBase = typeof memory.soulBaseHash === 'string' && memory.soulBaseHash !== ''
    let conflict = false
    if (hasBase) {
      conflict = sha1(current) !== memory.soulBaseHash
    } else if (mode === 'replace') {
      // 旧提议没有记录生成时的基线:无法证明当前内容仍是它基于的那一版。整篇替换必须先经
      // 用户再次确认(force:true);不再用"之后有没有版本"之类的旁证去猜——那既会误拦未改的
      // 旧提议,也可能漏掉不进历史的改动。append 不覆盖当前内容,刷新后可直接追加。
      conflict = true
    }
    if (conflict && !force) {
      return {
        ok: false,
        code: 'soul-conflict',
        mode,
        reason: hasBase ? 'baseline-mismatch' : 'no-baseline',
        error: hasBase
          ? (mode === 'replace'
            ? '你在生成这条提议后改过 SOUL。继续采纳会用提议整篇覆盖当前 SOUL(手改内容会进版本历史,可回滚);请再次确认。'
            : '你在生成这条提议后改过 SOUL。继续采纳会把提议追加到当前 SOUL(不会覆盖手改);请再次确认。')
          : '这条旧提议生成时没有记录 SOUL 基线。继续采纳会用提议整篇覆盖当前 SOUL;请再次确认。',
      }
    }
    const next = mode === 'replace'
      ? memory.content.trim()
      : (current.trim() === '' ? memory.content : `${current.trim()}\n${memory.content}`)
    const result = await soul.commit({
      content: next,
      reason: mode === 'replace' ? `采纳整篇提议 ${id}` : `采纳提议 ${id}`,
      author: 'user',
    })
    if (result.ok !== true) return { ok: false, error: result.error }
    const archived = await bestEffort(store.memories.update(id, (cur) => ({ ...cur, status: 'archived', soulDecision: 'adopted' })))
    if (archived !== undefined) search.upsertMemory(archived)
    await audit.write('soul-proposal-adopted', `${id}(${mode}${force ? ' force' : ''}): ${truncateChars(memory.content, 120)}`, memory.sessionId)
    return { ok: true, id: result.id, chars: result.chars, diff: result.diff, mode }
  }

  /**
   * 忽略 SOUL 提议:归档(可审计,不进 SOUL)。
   * 0.7.0 起可选 `reason`(用户填的忽略理由):trim + 截 200 字符,写 `soulNote` 并进审计,
   * 周回顾 prompt 会用它讲"这条被拒过、为什么"。理由命中密钥/注入特征(guard 开启时)时
   * **只丢弃理由、不拒绝整个忽略操作**,并记 `soul-reason-filtered`——用户点的是"忽略",
   * 不该因为一句理由写不进去就连忽略都做不成。
   */
  async function soulIgnoreProposal(payload) {
    const id = asText(payload.id)
    const memory = store.memories.get(id)
    if (memory === undefined || memory.entity !== 'soul' || memory.status !== 'staged' || memory.hidden === true) {
      return { ok: false, error: '提议不存在或已被处理' }
    }
    let reason = asText(payload.reason).trim().slice(0, 200)
    if (reason !== '') {
      const guardHit = cfg.injectionGuard?.enabled ? detectInjection(reason, cfg.injectionGuard.extraPatterns) : null
      const secretHit = detectSecret(reason)
      if (guardHit !== null || secretHit !== null) {
        await audit.write('soul-reason-filtered', `${id}: 忽略理由命中 ${guardHit ?? secretHit},已丢弃(忽略操作照常)`, memory.sessionId)
        reason = ''
      }
    }
    const archived = await bestEffort(store.memories.update(id, (cur) => ({
      ...cur,
      status: 'archived',
      soulDecision: 'ignored',
      ...(reason !== '' ? { soulNote: reason } : {}),
    })))
    if (archived !== undefined) search.upsertMemory(archived)
    await audit.write(
      'soul-proposal-ignored',
      `${id}: ${truncateChars(memory.content, 120)}${reason !== '' ? `(理由:${reason})` : ''}`,
      memory.sessionId,
    )
    return { ok: true }
  }

  // ── 行为律法(§16.10.2):staged 候选 → active(采纳)/ archived(忽略)────────────
  //
  // 记忆页「律法」页签的两个动作。刻意**不复用** `confirm` / `reject`:
  //  - `confirm` 会写"你确认过"档位并补一条用户权重 reinforce(普通记忆的语义);
  //  - 行为律法不进检索语料、不写 evidence(§16.10.2),生命周期只有"采纳 / 忽略 / 删除归档"。
  // 所以这里只改 status,并各写一条可审计的记录(与 SOUL 提议采纳/忽略同一套纪律)。

  /** 采纳:staged → active,下一轮装配进 systemPrompt 常驻段(430 段)。 */
  async function ruleAdopt(payload) {
    const id = asText(payload.id)
    const memory = store.memories.get(id)
    if (memory === undefined || memory.hidden === true) {
      return { ok: false, code: 'rule-not-found', error: '行为律法不存在或已被处理' }
    }
    if (memory.kind !== 'rule') return { ok: false, code: 'not-a-rule', error: '行为律法不存在或已被处理' }
    if (memory.status !== 'staged') return { ok: false, code: 'rule-not-staged', error: '这条行为律法不在待确认状态' }
    const updated = await bestEffort(withMemoryWrite(() => store.memories.update(id, (cur) => ({
      ...cur,
      status: 'active',
      // 采纳是用户动作:"你确认过"这一位对律法同样成立(页面据此不再显示待确认)。
      confirmedByUser: true,
      // §16.9:用户采纳算一次活动,刷新活动时钟(否则按旧 createdAt 算,满 idleDays 会被自动归档)。
      lastActiveAt: new Date().toISOString(),
    }))))
    if (updated === undefined) return { ok: false, code: 'rule-update-failed', error: '更新失败' }
    search.upsertMemory(updated)
    await audit.write('rule-adopted', `${id}: ${truncateChars(memory.content, 120)}`, memory.sessionId)
    return { ok: true, row: rowOf(updated, cfg) }
  }

  /** 忽略:staged → archived(可审计,不物理删除;候选自动归档仍按 stagingAutoArchiveDays 走)。 */
  async function ruleIgnore(payload) {
    const id = asText(payload.id)
    const memory = store.memories.get(id)
    if (memory === undefined || memory.hidden === true) {
      return { ok: false, code: 'rule-not-found', error: '行为律法不存在或已被处理' }
    }
    if (memory.kind !== 'rule') return { ok: false, code: 'not-a-rule', error: '行为律法不存在或已被处理' }
    if (memory.status !== 'staged') return { ok: false, code: 'rule-not-staged', error: '这条行为律法不在待确认状态' }
    const updated = await bestEffort(withMemoryWrite(() => store.memories.update(id, (cur) => ({ ...cur, status: 'archived' }))))
    if (updated === undefined) return { ok: false, code: 'rule-update-failed', error: '更新失败' }
    search.upsertMemory(updated)
    await audit.write('rule-ignored', `${id}: ${truncateChars(memory.content, 120)}`, memory.sessionId)
    return { ok: true, row: rowOf(updated, cfg) }
  }

  /** 停用已生效的律法:active → archived(不物理删除;再次生效必须 ruleRestore → ruleAdopt)。 */
  async function ruleArchive(payload) {
    const id = asText(payload.id)
    const memory = store.memories.get(id)
    if (memory === undefined || memory.hidden === true) {
      return { ok: false, code: 'rule-not-found', error: '行为律法不存在或已被处理' }
    }
    if (memory.kind !== 'rule') return { ok: false, code: 'not-a-rule', error: '行为律法不存在或已被处理' }
    if (memory.status !== 'active') {
      return { ok: false, code: 'rule-not-active', error: '这条行为律法不在已生效状态' }
    }
    const updated = await bestEffort(withMemoryWrite(() => store.memories.update(id, (cur) => ({ ...cur, status: 'archived' }))))
    if (updated === undefined) return { ok: false, code: 'rule-update-failed', error: '更新失败' }
    search.upsertMemory(updated)
    await audit.write('rule-archived', `${id}: ${truncateChars(memory.content, 120)}`, memory.sessionId)
    return { ok: true, row: rowOf(updated, cfg) }
  }

  /**
   * 已归档律法重新作为候选:archived → staged(绝不直接 active)。
   * 清掉上次生命周期的确认与负分计时并回到 model 候选身份;活动时钟重置为这一次重新成为候选的时刻
   * (staged 过期计龄看 lastActiveAt ?? createdAt,否则很老的归档律法一恢复就会在下次整理被立即过期)。
   * 必须再次 ruleAdopt 才生效。
   */
  async function ruleRestore(payload) {
    const id = asText(payload.id)
    const memory = store.memories.get(id)
    if (memory === undefined || memory.hidden === true) {
      return { ok: false, code: 'rule-not-found', error: '行为律法不存在或已被处理' }
    }
    if (memory.kind !== 'rule') return { ok: false, code: 'not-a-rule', error: '行为律法不存在或已被处理' }
    if (memory.status !== 'archived') {
      return { ok: false, code: 'rule-not-archived', error: '这条行为律法不在已归档状态' }
    }
    const updated = await bestEffort(withMemoryWrite(() => store.memories.update(id, (cur) => {
      const next = { ...cur, status: 'staged', stagedBy: 'model', lastActiveAt: nowIso() }
      delete next.confirmedByUser
      delete next.negativeSince
      return next
    })))
    if (updated === undefined) return { ok: false, code: 'rule-update-failed', error: '更新失败' }
    search.upsertMemory(updated)
    await audit.write('rule-restored', `${id}: ${truncateChars(memory.content, 120)}`, memory.sessionId)
    return { ok: true, row: rowOf(updated, cfg) }
  }

  // ── L1 用户画像(§4.1):记忆页直接编辑**文件**(单入口;不再有配置内文本)─────────

  /** 读画像文件:路径为空/非法/读不到都如实返回,不编内容(R26:支持 ~/…,光写 ~ 明确报错)。 */
  async function profileSnapshot() {
    const info = profilePathInfo(cfg)
    if (info.raw === '') return { ok: false, error: '未配置 profileFile:L1 用户画像需要一个文件作为唯一真相源。' }
    if (info.invalid) {
      return { ok: false, error: `profileFile 路径非法:"${info.raw}" 指向家目录,不是文件;请写 ~/… 或绝对路径。` }
    }
    const path = info.path
    let content = ''
    let exists = true
    try {
      content = await readFile(path, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') return { ok: false, error: `画像文件读不到: ${error?.message ?? error}` }
      exists = false // 配了路径但文件不存在:如实标记,页面给"路径可能写错"的提示
    }
    const truncated = content.length > PROFILE_MAX_CHARS
    return {
      ok: true,
      path,
      content: truncated ? content.slice(0, PROFILE_MAX_CHARS) : content,
      chars: content.length,
      truncated,
      maxChars: PROFILE_MAX_CHARS,
      exists,
      injectionChars: profile?.current?.().length ?? 0,
      pollSeconds: cfg.profilePollSeconds,
    }
  }

  /** 写画像文件:原子替换(tmp + rename)+ 0600,写完立刻刷新内存镜像(下一轮生效)。 */
  async function profileSave(payload) {
    const info = profilePathInfo(cfg)
    if (info.raw === '') return { ok: false, error: '未配置 profileFile,无处可写。' }
    if (info.invalid) {
      return { ok: false, error: `profileFile 路径非法:"${info.raw}" 指向家目录,不是文件;请写 ~/… 或绝对路径。` }
    }
    const path = info.path
    if (typeof payload?.content !== 'string') {
      return { ok: false, error: 'content 必须是字符串(画像整篇内容);要清空请显式传空串。' }
    }
    const content = payload.content
    if (content.length > PROFILE_MAX_CHARS) {
      return { ok: false, error: `内容 ${content.length} 字符,超过上限 ${PROFILE_MAX_CHARS};画像每轮注入,请精简。` }
    }
    // R13a:源文件本身超长时 snapshot 只返回前 PROFILE_MAX_CHARS 字符——此时保存会把
    // "截断后的版本"写回,文件尾部内容永久丢失(真正的数据丢失,不是体验问题)。
    // 宁可拒绝保存,让用户先备份/精简源文件(或直接编辑文件);快照里 truncated=true 时
    // 记忆页也会禁用保存按钮。
    let existing = ''
    try {
      existing = await readFile(path, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') return { ok: false, error: `画像文件读不到: ${error?.message ?? error}` }
    }
    if (existing.length > PROFILE_MAX_CHARS) {
      return {
        ok: false,
        error: `源画像文件 ${existing.length} 字符,超过上限 ${PROFILE_MAX_CHARS};为避免把截断后的版本写回丢掉尾部内容,已拒绝保存。请先手动备份 / 精简源文件(或直接编辑文件),再在页面保存。`,
      }
    }
    try {
      if (typeof profile?.save === 'function') {
        // 真实接线:写盘 + 跟随符号链接 + 提交栅栏 + 更新镜像都在 registerProfile 的 save 里。
        await profile.save(content)
      } else {
        // 直接调用方(无运行时):保持旧行为,但也跟随符号链接,别把 dotfiles 链接替换成普通文件。
        await mkdir(dirname(path), { recursive: true })
        const target = await resolveFileTarget(path)
        await writeFileAtomic(target, content)
      }
    } catch (error) {
      return { ok: false, error: `写入失败: ${error?.message ?? error}` }
    }
    // 运行时的 save 已同步镜像;只有无运行时的兜底路径才需要单独刷新。
    if (typeof profile?.save !== 'function') await profile?.refresh?.()
    await audit.write('profile-saved', `${path} ${content.length} 字符(记忆页)`)
    return { ok: true, path, chars: content.length }
  }

  // ── 身份卡(§17:agent 这一侧的称呼/身份事实;用户手写,agent 只读)─────────────
  //
  // 与 L1 画像的区别只在**默认路径**:identityFile 留空 = `$DSH_HOME/IDENTITY.md`(合法常态),
  // 所以"未配置"不是错误;只有"配了但非法(`~`)"才拒绝。写入统一走 `identity.save`
  // (三关 + 原子写 + 镜像/审计都在 `lib/identity.js` 里),这里不重复实现一份写盘。

  /** 读身份卡文件 + 元信息(给页面渲染:路径、字数、上限、轮询间隔、注入字数、脏判定所需)。 */
  async function identitySnapshot() {
    if (identity === undefined) return { ok: false, error: '身份卡运行时缺席(插件未启用该层)。' }
    const info = identityPathInfo(cfg)
    // 留空 = 用默认路径(合法);只有"明确配了却指向家目录"才拒绝。
    if (info.raw !== '' && info.invalid) {
      return { ok: false, error: `identityFile 路径非法:"${info.raw}" 指向家目录,不是文件;请写 ~/… 或绝对路径。` }
    }
    // 先对一次盘:外部手改(编辑器里改完再点开页面)要立刻看到,而不是等 pre-step 轮询。
    await identity.refresh('api')
    const path = identity.path
    let content = ''
    let exists = true
    try {
      content = await readFile(path, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') return { ok: false, error: `身份卡文件读不到: ${error?.message ?? error}` }
      exists = false // 默认路径没文件 = 这一层还没启用(页面给空态与模板);配了路径却不在 = 路径可能写错
    }
    const truncated = content.length > IDENTITY_PREVIEW_MAX_CHARS
    return {
      ok: true,
      path,
      content: truncated ? content.slice(0, IDENTITY_PREVIEW_MAX_CHARS) : content,
      chars: content.length, // 源文件字数(截断时与 content.length 不同:页面据此显示"还有多少没显示")
      // 上限/轮询间隔用**运行时归一化值**(配置 → 对象的唯一口径):直接调用方传了越界值时,
      // 页面显示的数与真正生效的数必须一致,不能让"页面说 100 万、实际上限 2 万"。
      maxChars: identity.maxChars ?? cfg.identityMaxChars,
      pollSeconds: identity.pollSeconds ?? cfg.identityPollSeconds,
      injectionChars: identity.current().length,
      exists,
      configured: info.raw !== '',
      truncated,
    }
  }

  /**
   * 保存身份卡:三关(密钥 / 注入特征 / 长度)+ 原子写在 `identity.save` 里;空内容 = 清空这一层。
   *
   * 除 `identity.save` 自己的三关外,这一层还有三道**页面侧防线**(复核缺陷:它们都曾缺失):
   *  1. `identityFile` 配了非法值(`~`)时拒绝——否则保存会静默写进回退的默认路径,用户不知道该改哪;
   *  2. `content` 不是字符串(缺字段 / null / 数字)时拒绝——`asText(undefined)` 会变成空串,
   *     等于"页面漏传一个字段就把整张卡删了";
   *  3. 源文件超过预览上限时拒绝——页面只拿到前 20k 字符,写回会把尾部内容永久截掉。
   * @param {object} payload - `{ content }`(必须是字符串;空串 = 清空)。
   */
  async function identitySave(payload) {
    if (identity === undefined) return { ok: false, error: '身份卡运行时缺席(插件未启用该层)。' }
    const info = identityPathInfo(cfg)
    if (info.raw !== '' && info.invalid) {
      return { ok: false, error: `identityFile 路径非法:"${info.raw}" 指向家目录,不是文件;请写 ~/… 或绝对路径。` }
    }
    if (typeof payload?.content !== 'string') {
      return { ok: false, error: 'content 必须是字符串(身份卡整篇内容);要清空请显式传空串。' }
    }
    let existing = ''
    try {
      existing = await readFile(identity.path, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') return { ok: false, error: `身份卡文件读不到: ${error?.message ?? error}` }
    }
    if (existing.length > IDENTITY_PREVIEW_MAX_CHARS) {
      return {
        ok: false,
        error: `源身份卡文件 ${existing.length} 字符,超过预览上限 ${IDENTITY_PREVIEW_MAX_CHARS};为避免把截断后的版本写回丢掉尾部内容,已拒绝保存。请先手动精简源文件(或直接编辑文件),再在页面保存。`,
      }
    }
    const result = await identity.save({ content: payload.content, sessionId: undefined })
    if (result.ok !== true) return { ok: false, error: result.error }
    return { ok: true, chars: result.chars }
  }

  /** 回滚:写回旧内容并**产生新版本**,历史不删(§4.4)。 */
  async function soulRollbackAction(payload) {
    if (soul === undefined) return { ok: false, error: 'SOUL 运行时缺席(插件未启用该层)。' }
    const result = await soul.rollback(asText(payload.id))
    if (result.ok !== true) return { ok: false, error: result.error }
    return { ok: true, id: result.id, chars: result.chars }
  }

  return {
    soulSnapshot, soulVersion, soulSave, soulAdoptProposal, soulIgnoreProposal, soulRollbackAction,
    ruleAdopt, ruleIgnore, ruleArchive, ruleRestore,
    profileSnapshot, profileSave,
    identitySnapshot, identitySave,
  }
}
