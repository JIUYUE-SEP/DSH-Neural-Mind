/**
 * 数据模型(§1)与 storageDomain spec。zod 仅用于 open() 时的落盘记录校验
 * (写路径不校验——本插件在 put 前自行 parse,见各写入点)。
 *
 * 版本纪律(§1):任何字段变更升 version 并把旧版本列入 compatibleVersions;
 * 老记录缺的新字段一律 optional。
 */
import { z } from 'zod'

/** 真实目录路径的最大字符数（与 Windows 扩展路径上限同量级；挡异常调用把超长串写进记录）。 */
export const WORKSPACE_PATH_MAX_CHARS = 32768
const workspacePathField = z.string().min(1).max(WORKSPACE_PATH_MAX_CHARS).optional()
/** git 分支名最大字符数（挡异常调用把超长/控制字符写入记录；合法常见分支名远小于此）。 */
export const BRANCH_NAME_MAX_CHARS = 1024
/** 单篇主题笔记汇总的来源分支上限（防病态注入；正常远小于此）。 */
export const NOTE_BRANCH_NAMES_MAX = 64
const branchNameField = z.string().min(1).max(BRANCH_NAME_MAX_CHARS).optional()
const branchNamesField = z.array(z.string().min(1).max(BRANCH_NAME_MAX_CHARS)).max(NOTE_BRANCH_NAMES_MAX).optional()

/**
 * `vectors` 表里一个模型的值(0.7.0,§5「向量按模型存」)。
 *
 * 表的键是 `embedder.model` 这个**不透明的模型指纹**(原样当键用,不解析);值里额外记 `dim`,
 * 是因为检索侧要先回答"这批向量是不是当前端点的维度"——逐段去量 embedding.length 在
 * `chunks` 为空时根本量不到,而维度不符的向量混进来时 cosine() 只会静默返回 0。
 */
export const vectorGroup = z.object({
  dim: z.number().int().nonnegative(),
  at: z.string(),
  chunks: z.array(z.object({
    text: z.string(),
    embedding: z.array(z.number()),
    // 主题笔记的结构化分块元数据(旧记录没有这两个可选字段)。
    blockId: z.string().optional(),
    role: z.string().optional(),
  })),
})

export const evidenceEvent = z.object({
  ts: z.string(),
  weight: z.number(),
  kind: z.enum(['reinforce', 'challenge']),
  /** 争议对标记(v1.1 升版新增):互记 challenge 时指对端记忆 id,渲染"存在争议"与成对不计续期用(§6)。 */
  targetId: z.string().optional(),
})

/**
 * 共享记忆记录(§1 数据模型)。
 * 现行用途:行为律法/ SOUL 提议(rule/soul)的候选、生效与归档控制记录;
 * `event`/`pending` 已退役,枚举与下列可选字段仅用于旧库历史行能安全通过 open() 校验。
 * 运行时所有检索/注入/列表/操作均排除这两类历史行;现行主题笔记在独立的 noteRecord 域。
 */
export const memoryRecord = z.object({
  id: z.string(),
  content: z.string(),
  kind: z.enum(['event', 'pending', 'rule', 'soul']),
  // R13b(0.6.6):来源不再听模型自报。user/assistant 由原文角色判定;code/tool/quote 是内容
  // 分类;`unknown` = 旧记录且没有可复核的 provenance(来源查不清,不猜)。
  source: z.enum(['user', 'assistant', 'code', 'tool', 'quote', 'unknown']),
  /** R13b:用户在界面点过确认(工具之外的可信信号;措辞"你确认过")。可选,不升存储格式版本。 */
  confirmedByUser: z.boolean().optional(),
  stagedBy: z.enum(['user', 'model']).optional(),
  entity: z.string().optional(),
  /**
   * SOUL 提议形态(0.7.0,§4.4):`replace` = agent 提的**整篇新文本**,采纳时整篇替换;
   * 缺省 = `append`(提炼器提的一句,采纳时追加)。可选字段,**不升存储格式版本**
   * (同 `confirmedByUser` 先例:老记录没有它,读侧按缺省处理)。
   */
  soulMode: z.enum(['append', 'replace']).optional(),
  /** SOUL 提议的理由(agent 通道必填;进提议列表与审计,采纳后进版本快照的 reason)。 */
  soulReason: z.string().optional(),
  /**
   * SOUL 提议生成时所基于的当前 SOUL 内容哈希(sha1,归一化后文本)。
   * 采纳前刷新磁盘比对:不一致 → 返回 `soul-conflict`,需用户再次确认(force:true)才落笔。
   * 可选字段,**不升存储格式版本**(旧提议没有它,按"无基线"兼容口径处理)。
   */
  soulBaseHash: z.string().optional(),
  /**
   * 用户忽略 SOUL 提议时填的理由(周回顾 prompt 里用来讲"这条被拒过、为什么")。
   * 可选字段,**不升存储格式版本**(同 `confirmedByUser` 先例:老记录没有它,读侧按缺省处理)。
   */
  soulNote: z.string().optional(),
  /**
   * SOUL 提议的最终处理(0.7.0):`adopted` = 用户采纳并落笔,`ignored` = 用户忽略。
   * 可选字段,**不升存储格式版本**;老记录没有它时,`lib/soulreview.js` 的
   * `ignoredHistory` 按审计 `soul-proposal-ignored` 的 detail 前缀兜底判定。
   */
  soulDecision: z.enum(['adopted', 'ignored']).optional(),
  filePaths: z.array(z.string()).optional(),
  anchorRoot: z.string().optional(),
  sensitive: z.boolean().optional(),
  hidden: z.boolean().optional(),
  importance: z.number().int().min(1).max(10),
  confidence: z.number(),
  eventTime: z.string(),
  /** 历史事件/未决的归堆键(已不再写入);保留可选字段只为读取旧记录。 */
  topic: z.string().optional(),
  /** 历史事件的结构化细节(≤3 条,已不再写入);保留可选字段只为读取旧记录。 */
  points: z.array(z.object({ text: z.string(), filePaths: z.array(z.string()).optional() })).optional(),
  /**
   * 历史事件上的行为习惯候选字段(旧提炼口径);现行候选来自笔记管线的 c_ 纪要 ruleHints,
   * 由 notes-curate 统计后建 rule 记录。保留可选字段只为读取旧记录。
   */
  ruleHints: z.array(z.string()).optional(),
  workspaceId: z.string(),
  sessionId: z.string(),
  sourceRange: z.object({ startSeq: z.number(), endSeq: z.number() }).optional(),
  evidence: z.array(evidenceEvent),
  /**
   * 律法的活动时钟(§16.9):只有 `kind='rule'` 写。用户首次采纳时记一次,
   * 之后同一准则再次出现在新事件里时刷新;律法不进检索、不靠 evidence 计分,活动时间单独存。
   */
  lastActiveAt: z.string().optional(),
  negativeSince: z.string().optional(),
  status: z.enum(['active', 'staged', 'archived']),
  /**
   * 按模型分组的向量(0.7.0,§5)。一条记录可以同时存多个模型的向量,检索只取当前模型那一份
   * (换回旧模型时旧向量还能直接用)。
   *
   * **必须声明**:zod 默认 strip 未声明的键,不声明的话每次 open/热重建都会把 vectors 剥掉
   * (同 globalState.seenWorkspaces 的教训),表现为"刚嵌完,重启全丢"。
   */
  vectors: z.record(z.string(), vectorGroup).optional(),
  /** @deprecated 0.7.0 起不再写入,仅为读旧记录保留(读侧只加不减,§1)。 */
  chunks: z.array(z.object({ text: z.string(), embedding: z.array(z.number()) })).optional(),
  /** @deprecated 0.7.0 起不再写入,仅为读旧记录保留;模型信息改在 `vectors` 的键上。 */
  embeddingModel: z.string().optional(),
  // ── 实现字段 ──
  createdAt: z.string(),
  workspaceLabel: z.string().optional(),
  /** 提炼批次幂等键(sha1(sessionId + 回合键列表)),崩溃重提炼防重复落盘。 */
  batchKey: z.string().optional(),
  /** user-explicit 命中注入特征的软标记(§3.3:永不硬拦,仅挂"内容可疑,待确认")。 */
  suspect: z.boolean().optional(),
  /** 新版自动记忆的可追溯来源:律法候选/SOUL 提议由哪些会话纪要派生(整篇级,遗忘时级联撤销)。 */
  sourceCaptureIds: z.array(z.string()).optional(),
  /** 写入这条记录时所在时区(IANA 名,如 Asia/Shanghai);可选,旧记录缺省时按当前时区显示。 */
  tz: z.string().optional(),
})

/** L0 热缓冲条目(§3.1)。 */
export const hotEntry = z.object({
  id: z.string(),
  sessionId: z.string(),
  workspaceId: z.string(),
  workspaceLabel: z.string().optional(),
  /**
   * R29(§2/§4.2):写 L0 时所在 worktree 的顶层(实际文件副本)。可选字段,旧记录没有;
   * 供重启后补登记/提炼记 `anchorRoot`。必须在此声明——zod 默认 strip 未声明键,
   * 不声明会在每次 open/热重建时被剥掉(同 globalState.seenWorkspaces 的教训)。
   * 可选字段，旧记录没有；本次新增 workspacePath 时按版本纪律统一升主域到 v7。
   */
  worktreeRoot: z.string().optional(),
  /**
   * 写 L0 时实际所在的规范化目录（真实路径，能区分 linked worktree 内部子目录）。
   * 可选字段：旧记录没有；停用规则后来变化时无需依赖会话日志即可重新判定。
   */
  workspacePath: workspacePathField,
  /** 写入该回合时实际所在的 git 分支名（无 git/detached/失败则省略；不从当前检出反推旧记录）。 */
  branchName: branchNameField,
  turn: z.number(),
  startSeq: z.number(),
  endSeq: z.number(),
  /** 可检索正文:用户/助手全文(代码块折叠)+ 工具摘要/失败截断。 */
  content: z.string(),
  /** 思考块:仅 recall 可查,不进自动注入池(§3.1)。 */
  thinking: z.string().optional(),
  sensitive: z.boolean().optional(),
  hidden: z.boolean().optional(),
  /** "未消化"标记;被吸收后退出检索池(§1)。 */
  digested: z.boolean(),
  /** 死信标记:outbox 重试耗尽;TTL 只清死信(§3.1)。 */
  deadLettered: z.boolean().optional(),
  createdAt: z.string(),
  /** 写入这条 L0 时所在时区(IANA 名);可选,旧记录缺省时按当前时区显示。 */
  tz: z.string().optional(),
  /** 按模型分组的向量(0.7.0,§5):L0 也按同一结构存,写入/P0 判定与 L2 共用一套函数。 */
  vectors: z.record(z.string(), vectorGroup).optional(),
  /** @deprecated 0.7.0 起不再写入,仅为读旧记录保留(读侧只加不减,§1)。 */
  chunks: z.array(z.object({ text: z.string(), embedding: z.array(z.number()) })).optional(),
  /** @deprecated 0.7.0 起不再写入,仅为读旧记录保留;模型信息改在 `vectors` 的键上。 */
  embeddingModel: z.string().optional(),
})

// ── 按模型取 / 写向量(0.7.0,§5)──────────────────────────────────────────────
//
// 放在本文件(最底层,只依赖 zod)而不是 `lib/embed.js` 或 `lib/search.js`:
// 「这条记录有没有这个模型的向量」有三处在问(检索、重嵌入、面板统计),各写一份必然漂移;
// 这两个文件互相引用又会成环。

/**
 * 取某条记录里**这个模型**的向量组;没存过(或那一组形状坏掉)返回 `undefined`。
 *
 * 命中返回 `{ dim, chunks, at }`。空 `chunks` 仍算命中——"有没有这一组"和"这一组能不能用"
 * 是两件事(后者由 `hasVectorsFor` 回答);面板要如实报告"有键但 0 段"这种结构事实。
 *
 * @param record - L2 记忆或 L0 热缓冲条目(形状相同)
 * @param model - `embedder.model` 原样传进来;不解码、不归一化
 */
export function vectorsOf(record, model) {
  if (record === null || typeof record !== 'object') return undefined
  const vectors = record.vectors
  if (vectors === null || typeof vectors !== 'object') return undefined
  // 用 hasOwn 而不是 `vectors[model]`:模型名是外部配置,可能叫 `constructor` / `toString`,
  // 走原型链会拿到一个函数并当成"有向量"。
  if (!Object.hasOwn(vectors, model)) return undefined
  const group = vectors[model]
  if (group === null || typeof group !== 'object' || !Array.isArray(group.chunks)) return undefined
  // 旧/坏数据缺 dim 时用首段长度兜底,让维度防呆仍能工作(否则只能整组当没有,白丢一次比对)。
  const dim = Number.isInteger(group.dim) && group.dim > 0
    ? group.dim
    : (Array.isArray(group.chunks[0]?.embedding) ? group.chunks[0].embedding.length : 0)
  return { dim, chunks: group.chunks, at: group.at }
}

/**
 * 这条记录是否有**当前模型**的可用向量(`chunks` 非空)。写入后补嵌/重嵌入的判定都用它。
 *
 * 与 `vectorsOf` 分开:检索侧要的是"这个模型的向量能不能拿来比",空组拿去比只会得到 0 分,
 * 必须当成"没有"(§5 纯向量单路:空组混进候选会把"没有模型向量"说成"搜到了但不像")。
 */
export function hasVectorsFor(record, model) {
  const held = vectorsOf(record, model)
  return held !== undefined && Array.isArray(held.chunks) && held.chunks.length > 0
}

/**
 * 写入某条记录**这个模型**的向量,返回新记录(不改入参)。
 *
 * 合并而不是替换整张 `vectors`:旧模型的向量是这条记录已有的资产,换模型重嵌时不能把它抹掉
 * ——换回去还得再用,而且它不属于那次重嵌入。
 *
 * `at` 由调用方传 `nowIso()`(本函数保持纯,不读时钟)。缺 `at` 时写空串而不是 `undefined`:
 * 落盘 JSON 会丢掉 undefined,下次 open 校验时 z.string() 失败会把整条记录当坏数据跳过。
 *
 * @param chunks - `[{ text, embedding }]`;空数组视为"没有可写的向量",原样返回记录。
 */
export function setVectors(record, model, chunks, at) {
  const base = record !== null && typeof record === 'object' ? record : {}
  if (typeof model !== 'string' || !Array.isArray(chunks) || chunks.length === 0) return base
  const dim = Array.isArray(chunks[0]?.embedding) ? chunks[0].embedding.length : 0
  const previous = base.vectors !== null && typeof base.vectors === 'object' ? base.vectors : {}
  return {
    ...base,
    vectors: {
      ...previous,
      [model]: { dim, at: typeof at === 'string' ? at : '', chunks },
    },
  }
}

/** 慢速通道 outbox 任务(§3.0/§3.2)。 */
export const outboxItem = z.object({
  id: z.string(),
  sessionId: z.string(),
  workspaceId: z.string(),
  workspaceLabel: z.string().optional(),
  gitRoot: z.string().optional(),
  /**
   * R29(§2/§4.2):登记该回合时所在 worktree 的顶层,提炼侧据此写 `anchorRoot`。
   * 可选字段,旧 outbox 记录没有(回退 resolve(workspaceId) 的旧口径);不升 domain 版本。
   */
  worktreeRoot: z.string().optional(),
  /** 登记引用时实际所在的规范化目录；与 L0 同源，用于日后按当前停用规则复核。 */
  workspacePath: workspacePathField,
  /** 该回合写入时的 git 分支名；整理/补登记只能沿用原值，不能按当前检出改写。 */
  branchName: branchNameField,
  turn: z.number(),
  startSeq: z.number(),
  endSeq: z.number(),
  status: z.enum(['pending', 'extracting', 'dead', 'skipped']),
  retries: z.number(),
  createdAt: z.string(),
  lastError: z.string().optional(),
  nextRetryAt: z.string().optional(),
})

/** 审计条目(§8:写自有存储,不碰会话日志)。 */
export const auditEntry = z.object({
  id: z.string(),
  ts: z.string(),
  kind: z.string(),
  detail: z.string(),
  sessionId: z.string().optional(),
})

/**
 * SOUL 版本快照(§4.4):每次内容变化存一版。
 * 回滚 = 把旧内容写回并产生**新版本**,历史不删(与记忆"不物理删除"同一纪律)。
 * author 是变化来源:agent(自改工具)/ user(记忆页或回滚)/ external(检测到文件被手改)。
 * 注:存储层的表名必须匹配 `^[a-z][a-z0-9_]*$`(见 @deepseek-ai/dsh-storage 的 `UNIT_NAME_RE`),
 * 所以域内表名是 `soul_history`(下划线),JS 侧 store 键仍叫 `soulHistory`。
 */
export const soulEntry = z.object({
  id: z.string(),
  ts: z.string(),
  author: z.enum(['agent', 'user', 'external']),
  reason: z.string().optional(),
  sessionId: z.string().optional(),
  /** 回滚专用:被恢复的那一版的 id。 */
  fromVersionId: z.string().optional(),
  prevContent: z.string(),
  nextContent: z.string(),
})

/**
 * SOUL 人格信号(§4.4「节奏:信号 → 周回顾」):平时提炼器只把**用户原话**存进
 * `soul_signals` 作为候选证据,周回顾那一轮才允许归纳成一句正式提议。
 *
 * 纯新增一张表,**不升 domain 版本**(记录格式没变,升版只会给降级上锁——同 §4.4 soul_history 的裁决)。
 * `status` 目前写入恒为 `open`;`consumed` 留给"已被某次周回顾消费"的后续机制(读侧已兼容)。
 */
export const soulSignal = z.object({
  id: z.string(),
  ts: z.string(),
  sessionId: z.string(),
  /** 用户原话(写入侧截断到 200 字符;不是模型转述)。 */
  quote: z.string(),
  /** 为什么算信号(一句话,可无)。 */
  note: z.string().optional(),
  /** 信号出自哪条会话纪要(新版管线);旧记录没有。用于硬遗忘时撤下未消费的候选。 */
  sourceCaptureId: z.string().optional(),
  status: z.enum(['open', 'consumed']),
})

export const globalState = z.object({
  version: z.number(),
  onboardedAt: z.string().optional(),
  /**
   * 工作区选择器的"见过的工作区"(v1.15)。
   *
   * 必须在这里声明:`storageDomain` 打开域时用本 schema 校验 global 记录,zod 默认
   * **strip 未声明的键**——不声明的话,每次 open(含每次热重建)都会把 seenWorkspaces
   * 从内存态里剥掉:重启后配置页的「已知工作区」回到 0,下一次写入也只剩刚记的那一条。
   * 字段本身仍是可选(老 profile 没有它,向后兼容)。
   */
  seenWorkspaces: z.array(z.object({
    id: z.string(),
    label: z.string().optional(),
    lastSeenMs: z.number().optional(),
  })).optional(),
  /**
   * R13b:旧记录来源回填的完成标记(1 = 已回填)。必须在这里声明——同 seenWorkspaces,
   * 不声明会被 zod 在 open 时 strip,导致每次启动重扫一遍旧记录。
   */
  sourceRemapVersion: z.number().optional(),
  /**
   * 注入标注(0.7.0 P2):`ts|recordId` → `'useful' | 'useless'`。
   *
   * **必须在这里声明**,理由同 seenWorkspaces:`storageDomain` 打开域时用本 schema
   * 解析 global,zod 默认 strip 未声明的键。0.7.0 加了这个字段却漏了声明,结果是
   * 每次 open(含每次热重建)标注从内存态消失,而随后任意一次 global 写(每回合的
   * 工作区登记就够)会把剥离后的对象整份写回——盘上那份也被抹掉。用户点了半天的
   * 「有用/没用」等于白点,而且全程没有任何报错。
   *
   * 值用 `z.string()` 而不是 `z.enum(['useful','useless'])`:盘上一旦有脏值,enum 会让
   * 整条 global 记录判非法,插件降级成纯内存态(重启失忆),代价远大于收益。
   * 合法性过滤交给 `feedback.load()` 的 VERDICTS 白名单。
   */
  injectionFeedback: z.record(z.string(), z.string()).optional(),
})

/**
 * A10 方案 A 的短命“批次答卷”:LLM 返回后先落这里,再写事实/关系/SOUL;
 * 重放直接复用,避免第二次 LLM 换措辞造成重复。批次完成即删,启动时清 7 天孤儿。
 *
 * 独立域 `neural_mind_extract`,不改变主域版本——旧插件回滚时只会忽略这个域,
 * 不会因为不认识的版本戳把主域记录当 absent 丢掉。
 */
export const batchRecord = z.object({
  id: z.string(),
  batchKey: z.string(),
  sessionId: z.string(),
  payload: z.string(),
  createdAt: z.string(),
})

export const BATCH_DOMAIN_NAME = 'neural_mind_extract'
export const BATCH_DOMAIN_VERSION = 1

/** 独立域 spec:version 固定 1;后续若改字段/表,单独升这个域的版本,不动主域。 */
export function batchDomainSpec() {
  return {
    name: BATCH_DOMAIN_NAME,
    version: BATCH_DOMAIN_VERSION,
    layout: 'per-record',
    invalidRecords: 'backup-and-skip',
    tables: {
      batches: { valueSchema: batchRecord },
    },
  }
}

/** 改名前的域 spec 已随清库退场(§16.14):不再读 `memory` / `memory_extract` 旧域。 */

/**
 * §14 使用观测(0.6.7,R3):**独立短命域** `neural_mind_usage`,不升主域版本。
 *
 * 记录的是"插件自己干了什么"的遥测(注入/跳过/提炼/召回计数 + 注入质量元数据),
 * 不含记忆正文与用户查询。7 天/2000 条上限的明细 + 按天汇总(默认 30 天)。
 * 与 A10 批次答卷域同一裁决:旧插件回滚时只会忽略这个新域,不会波及主域。
 */
export const usageDayRecord = z.object({
  id: z.string(),
  /** 本地日期 `YYYY-MM-DD`(按用户所在时区,便于看"今天")。 */
  date: z.string(),
  /** 计数键 → 次数/合计,键空间见 docs/design/14-observability.md §14.3。 */
  counters: z.record(z.string(), z.number()),
  updatedAt: z.string(),
})

/** 注入明细里的逐条质量分量(只记录,不参与排序/过滤,§14.3)。 */
export const usageItem = z.object({
  id: z.string(),
  /** relevance:名次衰减后的相关度(单路 RRF;2026-11-24 起只有向量一路)。 */
  r: z.number(),
  /** score:乘过时间衰减 / 证据 / 籍贯 / 状态的最终分。 */
  s: z.number(),
  /** confidence:模型自报可信度(0–1)。 */
  c: z.number(),
  /** E:证据净值。 */
  e: z.number(),
  /** source:user / code / tool / assistant / quote / unknown。 */
  src: z.string(),
  /** kind:event / pending / rule / soul。 */
  k: z.string(),
  /** 代码类记忆的锚核验结果(不适用则省略)。 */
  v: z.boolean().optional(),
})

/** 一次注入的质量聚合(面板展示与日均统计用;阈值只用于分档展示)。 */
export const usageQuality = z.object({
  n: z.number(),
  rAvg: z.number(),
  rMin: z.number(),
  sAvg: z.number(),
  cAvg: z.number(),
  cMin: z.number(),
  eAvg: z.number(),
  lowTrust: z.number(),
  unverified: z.number(),
})

/** 滚动明细:成功注入 + 诊断类跳过(环境类跳过只进日汇总,§14.3)。 */
export const usageRecentRecord = z.object({
  id: z.string(),
  ts: z.string(),
  /** digest 仅为老落盘记录保留读取兼容;2026-12-22 起现行注入只写 inject / resident / skip。 */
  mode: z.enum(['inject', 'resident', 'digest', 'skip']),
  reason: z.string().nullable().optional(),
  records: z.number(),
  chars: z.number(),
  sessionId: z.string(),
  workspaceLabel: z.string().optional(),
  hitIds: z.array(z.string()).optional(),
  items: z.array(usageItem).optional(),
  quality: usageQuality.optional(),
})

export const USAGE_DOMAIN_NAME = 'neural_mind_usage'
export const USAGE_DOMAIN_VERSION = 1

/** 独立域 spec:版本固定 1;后续改表/字段单独升这个域,不动主域。 */
export function usageDomainSpec() {
  return {
    name: USAGE_DOMAIN_NAME,
    version: USAGE_DOMAIN_VERSION,
    layout: 'per-record',
    invalidRecords: 'backup-and-skip',
    tables: {
      days: { valueSchema: usageDayRecord },
      recent: { valueSchema: usageRecentRecord },
    },
  }
}

export const DOMAIN_NAME = 'neural_mind'
/**
 * v2(2026-09-18,V1.1 第 3 步):`evidenceEvent` 新增可选 `targetId`(争议对对端 id)。
 * 老记录缺此字段(optional 向后兼容),v1 列入 compatibleVersions——首个按 §1 版本纪律升版的字段变更。
 * v3(2026-11-09,插件改名 dsh-plugin-memory → neural-mind):域名从 `memory` 改为
 * `neural_mind`,同时 `globalState` 增可选 `migratedDomains`(旧域名迁移标记)。
 * 记录形状不变;v1/v2 都列入 compatibleVersions——旧记录(含旧域名下的记录)照常读。
 * v4(2026-11-24,P0 向量按模型存):向量从「一条记录一个 `chunks` + 一个 `embeddingModel`」
 * 改成 `vectors[模型指纹]` 分组。旧字段仍声明但不再写入;同一批字段的**语义变了**
 * (以前只能存一种模型、且模型信息在记录上;现在一条记录并存多套),按 §1 属于"改语义"而不是
 * "纯新增可选字段",所以升版。没有任何存量向量,迁移逻辑为空:老记录缺 `vectors` 仍合法。
 * v5(2026-12-03,记忆整理改造 §16):`kind` 换成 `event` / `pending` / `rule` / `soul`,
 * 删 `temporal` / `todo` / `expiresAt` / `lastVerifiedAt` / `validUntil` / `supersededBy` /
 * `noExemption`,新增 `topic` / `points`。破坏性变更,但按 §16.14 **不写迁移**:清库上线,
 * 旧版本只列入 compatibleVersions 供回滚读。
 * v6(2026-12-21,记忆时间标注):`memoryRecord` 与 `hotEntry` 新增可选 `tz`(写入时所在的
 * IANA 时区,用于注入时保留原时区时间并在换时区后附当前时区换算);旧 v1–v5 记录缺该字段
 * 仍合法,照常打开读取。
 * v7(2026-12-22):`hotEntry`/`outboxItem` 新增可选有界 `workspacePath`(旧记录缺省仍合法)。
 * v8(2026-12-23,分支来源标签):`hotEntry`/`outboxItem` 新增可选有界 `branchName`;
 * 旧 v1–v7 记录缺该字段仍合法。分支来源只事后记录,不回填历史。
 */
export const DOMAIN_VERSION = 8

/**
 * 手写 spec 字面量:`storageDomain.open` 运行时只读这些字段。
 * 官方 `defineDomain` 会做同样的形状校验并在模块加载期抛错(插件为保持依赖最小没有引入它),
 * 所以**取值必须自己守住规则**:name/表名匹配 `^[a-z][a-z0-9_]*$`、version 非负、
 * compatibleVersions 每项 < version、layout 与 invalidRecords 取值合法、global schema 不得接受 null。
 * (test/schema.test.mjs 就是这条纪律的断言。)
 */
export function domainSpec() {
  return {
    name: DOMAIN_NAME,
    version: DOMAIN_VERSION,
    layout: 'per-record',
    compatibleVersions: [1, 2, 3, 4, 5, 6, 7],
    invalidRecords: 'backup-and-skip',
    global: { schema: globalState, initial: { version: 1 } },
    tables: {
      memories: { valueSchema: memoryRecord },
      hotbuffer: { valueSchema: hotEntry },
      outbox: { valueSchema: outboxItem },
      audit: { valueSchema: auditEntry },
      soul_history: { valueSchema: soulEntry },
      soul_signals: { valueSchema: soulSignal },
    },
  }
}

/**
 * 整理结果域(§16.8.3):独立域 `neural_mind_digest`,不升主域版本——旧插件回滚只会忽略它。
 * 可以从事件重算:丢了只丢概览文本与水位,不影响事件本身。
 */
export const topicRecord = z.object({
  id: z.string(),
  name: z.string(),
  workspaceId: z.string(),
  eventIds: z.array(z.string()),
  latestAt: z.string(),
  overview: z.string(),
  overviewAt: z.string().optional(),
  mergedFrom: z.array(z.string()).optional(),
  updatedAt: z.string(),
})

export const runRecord = z.object({
  id: z.string(),
  at: z.string(),
  finishedAt: z.string(),
  ok: z.boolean(),
  reason: z.string().optional(),
  eventsSeen: z.number(),
  topicsMerged: z.number(),
  pendingsClosed: z.number(),
  pendingsExpired: z.number(),
  rulesStaged: z.number(),
  overviewModelCalls: z.number(),
  watermarkAt: z.string(),
  watermarkId: z.string(),
  durationMs: z.number(),
})

export const DIGEST_DOMAIN_NAME = 'neural_mind_digest'
export const DIGEST_DOMAIN_VERSION = 1

export function digestDomainSpec() {
  return {
    name: DIGEST_DOMAIN_NAME,
    version: DIGEST_DOMAIN_VERSION,
    layout: 'per-record',
    invalidRecords: 'backup-and-skip',
    tables: {
      topics: { valueSchema: topicRecord },
      runs: { valueSchema: runRecord },
    },
  }
}

// ── 新版自动记忆:会话纪要(captures)与主题笔记(notes) ─────────────────────────
/** 主题笔记的正文块。来源只在整篇级记录,块只承担结构、展示与分段检索。 */
export const noteBlock = z.object({
  id: z.string(),
  role: z.enum(['summary', 'detail', 'history', 'open']),
  text: z.string(),
})

/** 主题笔记:可读、可更新、被嵌入和注入的长期记忆单位。 */
export const noteRecord = z.object({
  id: z.string(),
  kind: z.literal('note'),
  scope: z.enum(['workspace', 'global']),
  /** 工作区笔记为规范化工作区 id;全局笔记固定为 '__global__'。 */
  scopeId: z.string(),
  /** 实际来源工作区(用于展示/同域加权);全局笔记为 '__global__'。 */
  workspaceId: z.string(),
  workspaceLabel: z.string().optional(),
  title: z.string(),
  scopeNote: z.string(),
  blocks: z.array(noteBlock),
  /** 由标题、范围与 blocks 统一拼成的可读正文(供嵌入/渲染/快照)。 */
  content: z.string(),
  topic: z.string(),
  /** 整篇级来源:用到的全部 capture id。 */
  sourceCaptureIds: z.array(z.string()),
  revision: z.number().int().positive(),
  status: z.enum(['active', 'archived']),
  hidden: z.boolean().optional(),
  archiveReason: z.string().optional(),
  source: z.enum(['user', 'assistant', 'code', 'tool', 'quote', 'unknown']),
  importance: z.number().int().min(1).max(10),
  confidence: z.number(),
  eventTime: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** 最近一次写入(新建/更新/归档)时所在时区(IANA 名);旧记录缺省时按当前时区显示。 */
  tz: z.string().optional(),
  /** 与其他 memoryRecord 对齐的空数组;笔记不靠印证计分。 */
  evidence: z.array(evidenceEvent),
  sessionId: z.string(),
  vectors: z.record(z.string(), vectorGroup).optional(),
  /** 向量是按哪个 revision 生成的;仅当等于 revision 时才可用于检索。 */
  vectorsRevision: z.number().int().positive().optional(),
  /** 来源纪要出现过的 git 分支名并集（有来源分支才出现；旧记录/无分支来源省略）。 */
  branchNames: branchNamesField,
})

/** 会话纪要:证据层,不嵌入、不自动召回、不注入。 */
export const captureRecord = z.object({
  id: z.string(),
  workspaceId: z.string(),
  workspaceLabel: z.string().optional(),
  sessionId: z.string(),
  partIndex: z.number().int().nonnegative(),
  turnStart: z.number(),
  turnEnd: z.number(),
  startSeq: z.number(),
  endSeq: z.number(),
  /** 上一段末尾原始回合作为衔接背景时记录范围(仅用于理解指代)。 */
  contextStartSeq: z.number().optional(),
  contextEndSeq: z.number().optional(),
  content: z.string(),
  soulSignal: z.string().optional(),
  ruleHints: z.array(z.string()).optional(),
  status: z.enum(['pending', 'processing', 'done', 'dead', 'hidden']),
  hidden: z.boolean().optional(),
  attempts: z.number().int().nonnegative(),
  nextRetryAt: z.string().optional(),
  claimedAt: z.string().optional(),
  error: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** 手动明确记住写入的待整理纪要:整理时必须引用并逐字保留原句;失败时落独立主题兜底。 */
  manual: z.boolean().optional(),
  /** 手动记住时调用方给的主题标题提示(可选);只作整理/兜底标题依据。 */
  manualTopic: z.string().optional(),
  /** 产生该纪要的原始回合所在 git 分支名并集（一批可跨多个回合/分支；不是整理时所在分支）。 */
  branchNames: branchNamesField,
})

/** 整理操作:对一篇笔记的完整新建/更新(合并/拆分都表达为更新+归档特例)。 */
export const noteOp = z.object({
  id: z.string().optional(),
  baseRevision: z.number().int().positive().optional(),
  scope: z.enum(['workspace', 'global']),
  title: z.string(),
  scopeNote: z.string(),
  blocks: z.array(noteBlock),
  sourceCaptureIds: z.array(z.string()),
  importance: z.number().int().min(1).max(10).optional(),
  confidence: z.number().min(0).max(1).optional(),
  /** 整理计划冻结的来源分支并集（应用时只读它，不按当时工作目录重算）。 */
  branchNames: branchNamesField,
  /** 合并/拆分时明确由这篇写出笔记承接的归档旧笔记 id；只向对应 op 传播来源分支。 */
  inheritsFrom: z.array(z.string()).optional(),
})

/** 整理批次:稳定 batchKey + 预生成笔记 id + 基础 revision,用于幂等重放。 */
export const noteBatchRecord = z.object({
  id: z.string(),
  workspaceId: z.string(),
  captureIds: z.array(z.string()),
  notes: z.array(noteOp.extend({ id: z.string(), created: z.boolean() })),
  archiveNoteIds: z.array(z.string()),
  status: z.enum(['prepared', 'applied']),
  /** 可选的旧笔记轮转游标:本批应用后下一次提示词应从哪篇笔记开始轮转(笔记 id);旧批次缺省。 */
  rotationCursor: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export const NOTES_DOMAIN_NAME = 'neural_mind_notes'
/**
 * v2(2026-12-20):`noteBatchRecord` 新增可选 `rotationCursor`(整理提示词旧笔记轮转游标,记录下一轮起点笔记 id);
 * 用户同日决定清空旧 v1 笔记数据、不保留 v1 兼容。
 * v3(2026-12-21):`noteRecord` 新增可选 `tz`(最近一次写入时的 IANA 时区,供注入时标注原时区并换算当前时区)。
 * v4(2026-12-21):`captureRecord` 新增可选 `manual` / `manualTopic`(手动记住标记与主题提示,供整理守卫与兜底);
 * 用户决定不再让机制兼容旧记忆:v1–v3 已退役清空,v4 时期只认当前 v4。
 * v5(2026-12-23,分支来源标签):`captureRecord` 与 `noteRecord` 新增可选有界 `branchNames`。
 * v5 的 compatibleVersions 只保留 v4(现有数据不清理、不要求迁移);v4 记录缺分支字段仍合法,不回填旧分支。
 */
export const NOTES_DOMAIN_VERSION = 5

/** 新版自动记忆独立域:旧插件忽略未知域,回滚不拒开旧主域。 */
export function notesDomainSpec() {
  return {
    name: NOTES_DOMAIN_NAME,
    version: NOTES_DOMAIN_VERSION,
    compatibleVersions: [4],
    layout: 'per-record',
    invalidRecords: 'backup-and-skip',
    tables: {
      notes: { valueSchema: noteRecord },
      captures: { valueSchema: captureRecord },
      batches: { valueSchema: noteBatchRecord },
    },
  }
}
