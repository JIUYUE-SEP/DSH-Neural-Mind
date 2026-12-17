---
id: 14
title: "使用观测与容量统计"
verified: 2026-12-06
code: [lib/usage.js, lib/api/observe.js, lib/logfile.js, lib/globalstate.js, lib/feedback.js]
---

# §14 使用观测与容量统计

**这份文档管什么**：怎么知道记忆功能到底有没有用——记什么数、落在哪、页面上怎么看。

**说人话**：每轮注入了多少条、跳过了什么、为什么跳过，都记下来落盘（重启不丢）；记忆页「总览」读这些数画趋势。**只记录、不拦截**。

**动代码前必须知道**：不记注入正文、不记用户查询原文；写入走 debounce + 读-合并-写，域打不开时整体退化为进程内。

> 状态：**现行**（0.6.7 S12 起实现并验收；0.6.7 已发布）。`code` 两条即实现落点：`lib/usage.js`（计数 / 落盘 / 裁剪 / `poolStats`）与 `lib/api/observe.js`（记忆页「总览」页签：`usage` / `pool` 动作，以及 `stats` / `overview` 的统计块）。路由壳 `lib/api.js` 只做同源校验与动作分发，不含统计逻辑。
> 覆盖节号：§14.1 目标与边界、§14.2 数据模型、§14.3 计数键（含注入质量元数据）、§14.4 写路径、§14.5 保留与清理、§14.6 读路径、§14.7  统计口径、§14.8 配置与存储影响、§14.9 降级矩阵、§14.10 测试计划。

## 14.1 目标与边界

**问题（实测）**：注入日志（`lib/injectionlog.js`）是**进程内环形缓冲、不落盘**，只留最近若干条；`stats.lastExtract` / `drops` 也是进程内字段；审计里没有“注入 / 跳过”事件。桌面应用一重启，所有“它到底有没有用”的计数归零。积累期结束后，就没法回答质量决策需要的问题（见 [NEXT_STEPS](../../NEXT_STEPS.md) §1.1 的启动门槛）。

**目标**：把使用情况变成**跨重启可读**的数据——按天汇总（`days`）+ 按轮次的滚动记录（`recent`），供记忆页和后续质量评估读取。

**边界（明确不做）**：

- 不存注入正文、用户查询、命中记忆正文；只存元数据（白名单见 §14.3，和 §4.2 注入日志同一纪律）。
- 不在注入热路径做同步 I/O：`record` 只改内存，落盘异步节流，失败不影响注入和对话。
- 不做用户行为分析：只统计插件自己的注入 / 跳过 / 提炼 / 主动查。
- **不改变记忆生命周期**：这个存储位置放的是遥测（只记统计，不含记忆正文），按保留期清理，不属于 DESIGN §9 第 9 条“记忆不物理删除”的约束；也不进入查找、注入、关系判断的任何输入。
- **不做实时拦截**：低相关 / 低可信条目的“检测并拒注”是行为变更（会改变注入结果，需要评估集证明不误杀），不在本设计内。已登记为**待定条目**（原；文档重建后待在 [NEXT_STEPS](../../NEXT_STEPS.md) 的待设计池重新登记）；本文件只记录质量元数据，不参与注入选择。

## 14.2 数据模型（D1：独立短命域，不升主域版本）

| 项 | 决定 |
|---|---|
| 存储位置名 | `neural_mind_usage`，`version: 1`，`layout: 'per-record'`，`invalidRecords: 'backup-and-skip'` |
| 表 `days` | 每天一条：`{ id: 'u_<YYYY-MM-DD>', date, counters, updatedAt }` |
| 表 `recent` | 最近 **7 天**的**成功注入 + 诊断类跳过**（分层与采样见 §14.3；硬上限 `USAGE_RECENT_MAX` = 2000 条防爆）：`{ id: 'r_<epochMs 13 位>_<seq>', ts, mode, reason, records, chars, sessionId, workspaceLabel, hitIds, items, quality }`；`items` / `quality` 定义见 §14.3 末尾 |
| 计数字段 | `counters: z.record(z.string(), z.number())`；键空间见 §14.3。新增键**不升这个存储位置的版本**（值仍是 number，合计类键本来就是小数），删除键也不影响旧记录读取 |
| 迁移 | 无。新存储位置从空开始；旧版本没有这个存储位置 |

**D1 理由**：主存储位置的 `version` 是“旧插件还能不能读”的开关（§1 版本纪律）。写这条裁决时主存储位置是 v3；为了一个诊断用的存储位置把它升到 v4，会让回滚到 0.6.x 时主存储位置的记录被 per-record 后端当成不存在丢掉（0.7.0 已因向量按模型存升到 v4，那次升版与本节无关）。单独一个存储位置 + 打开失败时退回进程内，收益一样，风险更小——和 A10 `neural_mind_extract` 的裁决同一个理由（见 [§1](01-memory-model.md) 表与字段真相源一段）。

`recent` 的键用 13 位毫秒时间戳，保证字典序=时间序，清理时按序删最旧；`seq` 只解决同一毫秒的冲突。

## 14.3 计数键（canonical keys）

这一节列出所有统计项。每一项都写清楚：记的是什么、为什么记。

| 统计项 | 记的是什么、为什么记 | 记在哪一步 |
|---|---|---|
| `inject.inject` / `inject.digest` | 两种自动带入模式各成功了多少次（整段注入 / 只带开场摘要）。用来看自动注入到底发生了没有、哪条通道在用。常驻段（画像 / 身份卡 / SOUL / 行为律法）每轮都在，不单独计入"这次带进去了什么"——行为律法另有 `inject.ruleChars`。 | `createInjectionLog.record` 的 sink |
| `inject.records` / `inject.chars` | 注入的条数和字符数合计。用来看注入量有没有失控。 | 同上 |
| `inject.relevanceSum` / `inject.relevanceCount` | 注入条目的相关度合计 / 条数。两者相除就是日均相关度，用来看注入的东西相不相关。 | 成功注入时按 `items[].r` 累加 |
| `inject.confSum` / `inject.confCount` | 可信度（`confidence`）合计 / 条数。用来看注入内容整体可不可信。 | 同上（按 `items[].c`） |
| `inject.lowTrust` / `inject.unverified` | 低可信条数 / 核验未通过条数。用来看有多少注入内容值得怀疑。 | 同上（判定口径见 §14.3 末尾质量元数据） |
| `skip.<reason>` | 跳过次数。用来看自动注入为什么没发生、哪类原因最多。写入侧**不校验** `reason`，注入日志给什么就记什么；`SKIP_REASONS` 只是面板认得的码表（`workspace-disabled` / `auto-recall-off` / `no-query` / `pressure` / `inline-timeout` / `search-unavailable` / `semantic-required` / `no-hits` / `subagent` / `inject-error`）。其中 `pressure` 是**历史原因**：2026-11-17 删掉压力门后不再产生（§4.2），码表和客户端文案保留，只为读得懂旧记录。`semantic-required` 表示**未配向量路**（2026-11-24 裁决：向量唯一召回，§5.7），不是故障。 | 同上（`mode:'skip'`） |
| `extract.runs` / `extract.ok` / `extract.failed` | 批次提炼次数。用来看后台提炼跑得顺不顺。 | `lib/extract.js` 落定处（成功 / 失败 / 死信） |
| `extract.events` / `extract.pendings` / `extract.ruleHints` / `extract.deduped` | 提炼产物计数（§16.13）：事件 / 未决 / 律法候选各写了多少、去掉了多少重复。旧的 `extract.facts` / `extract.lessons` / `extract.episodes` **停写、码表保留**——只为读得懂旧记录。 | 同上 |
| `extract.overflowRounds` / `extract.dropped` | 触发第二轮补炼的次数、两轮后仍被丢弃的条数。长期为 0 说明单批上限可以再收。 | 同上（溢出处理处） |
| `extract.relationAccepted` / `extract.relationRejected` | **停写**：关系机制整体退役（§16.7），不再产生关系裁决。码表保留，读旧记录时原样透传。 | — |
| `drop.lowConfidence` / `drop.injection` / `drop.secret` / `drop.noTopic` / `drop.oversized` | 过滤丢弃计数：低置信 / 夹带指令 / 密钥形态 / 没给 `topic` 的事件 / 超长回合。 | 现有 `drops` 计数处 |
| `curate.runs` / `curate.ok` / `curate.failed` / `curate.ms` | 整理层运行的次数 / 成功 / 失败 / 累计耗时（§16.13）。**整理层落地前不会产生**（§16.19 D 批）。 | `lib/curate.js` 落定处 |
| `curate.topicsMerged` / `curate.pendingsClosed` / `curate.pendingsExpired` / `curate.rulesStaged` / `curate.overviewCalls` | 整理层的合并次数、未决已决 / 超期归档、新暂存律法候选、概览调模型次数（runs 行同名字段是 `overviewModelCalls`）。 | `lib/curate-*.js` 各自落点 |
| `inject.candidates` / `inject.gateDropped` / `inject.budgetDropped` | 注入漏斗（§16.13）：过相关性闸门之前的候选条数、被闸门拒掉的条数、被预算挤掉的条数。三者一起才能解释"这轮为什么没带东西"。 | 注入侧 |
| `inject.events` / `inject.pendings` / `inject.ruleChars` / `inject.ruleOverflow` | 注入里事件 / 未决各多少条；行为律法常驻段的字符数与被预算挤掉、未常驻的条数（后者长期非 0 说明该调 `ruleBudgetChars`）。 | 注入侧 / 律法渲染处 |
| `inject.workspaceFallback` / `inject.fallbackHits` | 同工作区优先回退全池的次数 / 回退命中的条数（§16.11.1）；健康卡展示最近 7 天回退率。 | 注入侧 |
| `inject.pendingsSuppressed` | 读时抑制的未决条数：结论事件已写入、整理还没跑到的 pending（§16.4.1 第 8 条）。 | 注入侧 |
| `recall.calls` / `recall.expanded` | `memory_recall` 使用次数 / 展开次数。用来看用户多常主动查、查了多深。 | `lib/tools.js` recall 路径 |

纪律：统计项的名字一旦发布，就当成契约（面板和评估脚本按名字读）；新增项要加进本表，读取侧遇到不认识的项要原样透传、不报错。`turn.*` 这类以后才可能加的计数，不进 S12 范围（加项不需要升版本）。

> **`curate.*` 与 `inject.*` 漏斗这批键是 §16.13 定下的契约**：整理层（§16.19 D 批）与注入漏斗改造落地前不会产生，读侧按缺省 0 展示；落地时按本表的名字写，不要另起一套。

**跳过原因分层（决定明细怎么写）**：`recent` 按时间只保留 7 天（硬上限 2000 条）。实测本机真实用户回合约 40–90 次/天（开发日峰值 93），加上子代理回合，注入决策约 50–100 次/天。

如果每个回合都 1:1 记一条、不分层，**停用工作区 / 关掉自动注入 / 子代理**这些“环境类”跳过会迅速占满明细，真正想排查的异常反而被挤掉。所以按原因分两层：

| 层 | 原因 | 日汇总 `days` | 明细 `recent` |
|---|---|---|---|
| 环境类（预期内、信息量低） | `workspace-disabled`、`auto-recall-off`、`subagent` | 只计数（回答“今天有 N 个回合因为这个原因没注入”） | **不写**（避免刷屏；也避免把停用工作区名写进遥测） |
| 诊断类（值得回看单次） | `no-hits`、`pressure`（历史原因，见上）、`inline-timeout`、`search-unavailable`、`semantic-required`、`inject-error` | 计数 | 写；`no-hits` 每天最多 `USAGE_RECENT_NO_HITS_DAILY_MAX`（20）条，超出只计数；其余原因不设额外上限（本来就稀少） |
| 成功注入 | `inject` / `digest` | 计数 | 全部写（这是最有价值的样本） |

推论：停用工作区仍会出现在日汇总的 `skip.workspace-disabled` 里（否则“这个工作区为什么一条注入都没有”无法解释），但**不产生每回合明细**；按工作区看注入量，用 `recent` 里的 `workspaceLabel`（只含启用工作区）。高频但仍需采样的 `no-hits` 也不会把明细挤爆。

**注入质量元数据（2026-11-10 定）**：成功注入的明细额外带逐条质量分量——**只记录、不参与排序和过滤**（实时拦截待定）。字段直接取查找 / 记录里已有的原始量，不另造“可信度公式”：

| 字段 | 含义 | 来源 |
|---|---|---|
| `r` | 相关度（`relevance`）：向量余弦按名次衰减（`1/(rrfK+名次)`）后的相关度——纯向量单路 | `search` 命中行 |
| `s` | 最终分（`score`）：乘过时间衰减 / 证据 / 籍贯 / 状态的分数 | 命中行 `parts` |
| `c` | 可信度（`confidence`）：提炼时模型自报的可信度（0–1） | 记忆记录 |
| `e` | 证据净值（`E`）：印证减质疑，带时效 | `parts.E` |
| `src` | 来源（`source`）：user / code / tool / assistant / quote / unknown | 记忆记录 |
| `k` | 类型（`kind`）：`event` / `pending` / `rule` / `soul`（§16.13；旧记录里的 `fact` / `lesson` / `episode` 原样显示，不改写） | 记忆记录 |
| `v` | 代码类记忆的锚核验结果（通过 = `true` / 未通过 = `false`；不适用就省略这个字段） | 注入前核验 |

汇总到 `quality`：`{ n, rAvg, rMin, sAvg, cAvg, cMin, eAvg, lowTrust, unverified }`。判定口径（写死，供面板分档和统计）：

- **低可信**：`src` ∈ {assistant, unknown, quote}，或 `c < 0.5`，或 `e < 0`；
- 其余不额外分档（原先设想的"高可信 / 中等"两档没有实现，也暂时不补：可信度的实际分布还没测过，现在定阈值等于拍脑袋）。

展示分级只用于面板提示，**不进排序、不进过滤、不改注入结果**；阈值是初值，随评估数据校准（校准时只改展示，不改行为）。不记录门槛余量（gate margin）：那需要把查找切到诊断模式、给热路径多加映射拷贝，留到有需要时再评估。

## 14.4 写路径（失败隔离）

- `recordInjection(row)`（注入日志的一行，注入或跳过）和 `recordCounters(patch)`（提炼 / 召回这类通用计数）：同步更新内存日计数 + 内存环形缓冲，然后**只**设置一个“还没写盘”的标记（dirty）；绝不 await、绝不抛错（整体 `try/catch` + `bestEffort`）。明细是否进 `recent`，按 §14.3 的分层和采样上限判定（环境类只进日汇总）。
- 落盘：攒一小会儿再写（debounce `USAGE_FLUSH_DEBOUNCE_MS`，3 s）合并写入——`days.put` 当天那条、`recent.put` 增量条目；dispose 时再 flush 一次，**没有超时**——不阻塞退出靠调用方的 `fireAndForget`（`lib/index.js`）。
- 写入失败：保留内存计数，下个 flush 重试；进程内首次失败写一行 stderr + `health.warnings` 一条 + 审计 `usage-write-failed`（每天至多一条，防刷）。
- 不落盘（打开失败 / `usageLog=false`）：照常计数与读取，只是不写盘——“能不能读”与“落不落盘”是两件事。`usage` 动作报 `available:true` + **`persisted:false`**，页面照常显示数字，另加一行「未落盘：只记在内存里，重启归零」；`flush` / 落盘清理整条跳过。

## 14.5 保留与清理（D2）

| 数据 | 频率 | 上限 | 清理时机 | 审计 |
|---|---|---|---|---|
| `days` | 每天一条 | `usageRetentionDays`（默认 30 天；`0` = 不清理） | 启动时、每 `USAGE_TRIM_INTERVAL_MS`（6 h）一次，另外每次 flush 后也会顺带裁 | 启动时那一次**不写**；其余实际删除了才写一条 `usage-pruned`（天数 / 条数） |
| `recent` | 每次成功注入 / 诊断类跳过一条（§14.3 分层） | **7 天**（`USAGE_RECENT_DAYS`）+ 硬上限 `USAGE_RECENT_MAX`（2000 条） | 每次 flush 后：先删超龄，再删超量的最旧 | 与 `days` 合并进同一条 `usage-pruned`（启动时那次不写） |
| 审计表（`audit`，`lib/audit.js`） | 每次拦截 / 降级 / 死信 / 质量事件一条 | 2000 条（`AUDIT_MAX_ENTRIES`） | 写入累计 100 条时 `prune()` 裁最旧 | 审计本身不写审计；**永久保留最新一条 `soul-review-run`**——它是 SOUL 周回顾的间隔锚点（`lib/soulreview.js` 的 `lastReviewTs` 只读审计表），被裁掉会让周回顾提前重复触发；钉住后上限最多多 1 条 |

体积不设上限，也没有预算常量，只由保留天数与条数间接决定（`recent` 硬上限 2000 条）。按现有字段粗估：`days` 30 天约几十 KB，`recent` 正常一周 0.3–0.5 MB、顶到 2000 条约 1.5 MB——这些是估算，不是代码里可核对的上限。

**D2 理由**：本设计的价值在“最近一段时间的趋势”，不是无限归档；汇总 30 天 + 明细 7 天，覆盖“积累期 + 回看一周”的判读需求（7 天与启动门槛的跨重启记录窗口对齐），而且清理规则可审计、可解释。

## 14.6 读路径（API / UI）

沿用现有同源 + `x-neural-mind-client` 头校验；不改路由。

| action | 参数 | 返回什么（字段固定） |
|---|---|---|
| `usage` | `{ days?: 1..90 (默认 14), recent?: 1..100 (默认 20) }` | `{ ok, available, persisted, days: [{ date, counters }], totals: { counters, quality }, recent: [{ ts, mode, reason, records, chars, sessionId, workspaceLabel, items, quality }], retention: { days, recentDays, recentMax }, lastFlushAt }`；`quality` 是 `{ rAvg, cAvg, lowTrust, unverified }`，没有任何相关度 / 可信度计数时是 `null` |
| `pool` | `{ refresh?: boolean }` | 只读统计，见 §14.7 |
| `stats` | 不变 | 增加 `usage: { available, persisted, today, lastFlushAt, retention }`；`today` 直接就是当天的计数对象，不再套一层 `counters` |
| `overview` | 不变 | 增加 `usage: { available, persisted, today, lastFlushAt, retention, recent }`（总览卡用；没有 `lastInjectAt`）；`injection.recent` 为统一后的可渲染最近记录（见 §14.6）。§18 工作台另加 `memoryStats`（只算未隐藏的 event/pending）、`decisions`（只列未隐藏 staged 的律法候选与 SOUL 提议）与 `recentLearned`（最近入库摘录） |
| `flushNow` | 新增（0.7.0） | 手动整理；`sessionId` 可选，透传给提炼器；返回 `scheduled` / `throttled` / `empty` / `unavailable`，节流在提炼器（不在 API）；不改统计计数 |

UI（最小改动，全部只读）：

- 「最近注入」不再由客户端拼两个形状：`overview.injection.recent` 与 `injections` 行共用服务端 builder，优先持久化 `usage.recent`（跨重启可读），仅在没有持久化副本时追加进程内 `injectionLog`；每条统一带 `key/ts/mode/reason/records/chars/sessionId/workspaceLabel/resident/digest/detailAvailable/items[{id,score,excerpt,verdict}]`，`items` 为空且 `detailAvailable:false` 时如实表示明细未保留；不因环形缓冲裁剪或重启丢掉持久化历史行；
- 「用量」小组件显示今日注入 / 跳过 / 提炼 / 召回计数、质量均值与保留策略一行；在 §18 总览里放进默认折叠的运行详情，不做图表、不做导出；
- 「最近注入」每条显示质量摘要：`相关 0.72 · 可信 0.81`——相关度用 `rAvg`、可信度用 `cAvg`，低可信的另加一个标记，**只做展示**；
- 记忆 /「召回」页签（用户主动查记忆的试验台）不改语义（只加统计与只读诊断，不加编辑入口）。

**健康卡要能回答「上次整理是什么时候、为什么失败」**（§16.13）：数据来自整理结果域的 `runs` 表（`at` / `ok` / `reason`）与 `curate.*` 计数。这两块要经 `overview` 透出——`lib/api/observe.js` 已在 §16.15 的同批文件清单里，**当前尚未接线**，所以整理层落地前这几项恒为空 / 0；接线之后整理层静默坏掉，在面板上必须看得出来。

隐私口径：`recent` 沿用进程内日志的字段集，**不新增** `workspaceId` / 路径。`sessionId` 落盘时截短为末 8 位（面板本来也只显示短 id）。`hitIds` 是记忆 id，不含正文；`items.excerpt` 只由服务端按 id 回查当前可见正文并截到 160 字符，hidden 恒为空，不把被隐藏记录的正文写进 usage。

`items` 只有 id + 数字 / 枚举（相关度、最终分、可信度、证据净值、来源、类型、核验结果），**不含任何正文或查询文本**。`workspaceLabel`（工作区名）与审计同级。

## 14.7 只读统计口径（`pool`）

| 指标 | 口径 | 成本控制 |
|---|---|---|
| 条数 | `memories` 按 active/staged/archived/hidden，以及 `kind` 四类（`event` / `pending` / `rule` / `soul`）计数；`hotbuffer` 未消化数、`outbox` pending/dead、`audit` 总数与最早时间 | 全表 O(n)，结果缓存 `USAGE_QUERY_CACHE_MS`（60 s） |
| 体积估算 | 每表 Σ 单条估算字节，**跳过 `vectors`**（向量按 float 数组存，只数字节会把 8 KB 的数组展开成 20 KB 文本，实测 743 条 33ms、10k 条 444ms 的同步开销），标注“估算，非磁盘占用” | 同上；`memories` / `hotbuffer` 受 `USAGE_POOL_SCAN_MAX`（50k）限制，超过就停并标 `partial:true`，`outbox` / `audit` / usage 两表不设上限、照常全扫 |
| 重复候选 | 按 `kind + normalized(entity) + content 前 40 字符` 分组，只报组数与最大组条数（**不列正文、不在结果里回溯内容**） | 同上 |
| 队列健康 | `outbox` 最老 pending 的天数、pending / dead 条数、`hotbuffer` 未消化数（dead 的**年龄**没实现，只有条数） | 同上 |

> **「过期候选」这一行已删除**（§16.3.1/B4）：`state` 的 TTL 与 `validUntil` 都没了，没有"过期"可数。归档量看上一行按 `archived` 分类的条数。

**纪律（写死）**：

- 只读：不 `update` / 不 `delete` / 不写审计；缓存只在内存，不落盘。
- 不在注入 / 写入 / 查找路径调用；只有 API 动作和页面打开会触发。
- 清理动作（后半“待整理队列清理 / 彻底失败重放”）不在本设计内：S16 另立设计，显式工具 + 用户确认，并且不自动删记忆。

## 14.8 配置与存储影响

- 新增 **2 项配置**（实现时同提交更新 `lib/config.js` 与 [§10 账本](10-config-ledger.md)）：
  - `usageLog`（boolean，默认 `true`，高级）：使用遥测**落盘**总开关；关掉 = 只记在内存里（计数与明细照常，重启归零），存储位置可以空着不建。
  - `usageRetentionDays`（number，默认 `30`，高级）：汇总保留天数，`0` = 不清理。
  - 常用层不变（README 的“常用层”声明不受影响）。
- 存储：新增独立的存储位置 `neural_mind_usage`（v1），不升主存储位置版本，无迁移。
- 常数组（不进配置）：`USAGE_RECENT_DAYS=7`、`USAGE_RECENT_MAX=2000`、`USAGE_RECENT_NO_HITS_DAILY_MAX=20`、`USAGE_FLUSH_DEBOUNCE_MS=3000`、`USAGE_TRIM_INTERVAL_MS=6h`、`USAGE_QUERY_CACHE_MS=60_000`、`USAGE_POOL_SCAN_MAX=50_000`（§14.7 的体积 / 重复扫描上限）。

## 14.9 降级矩阵

| 故障 | 表现 | 留痕 |
|---|---|---|
| `storageDomain` 服务缺席 | 统计退回纯进程内（与 0.6.6 一致） | 启动 stderr 一行（现有路径） |
| usage 存储位置打开失败 / 超时 | 同上；主存储位置读写照常 | stderr 一行 + 日志（**不进 `health.warnings`**） |
| 写盘失败 | 内存计数继续，下个 flush 重试 | 进程内首次 stderr + `health.warnings` 一条；审计 `usage-write-failed`（每天至多一条） |
| `usageLog=false` | 照常计数，不落盘、存储位置可以空开；页面标「未落盘」 | 启动日志一行 |
| API 动作抛错 | 该动作 500，其余动作不受影响 | 现有 API 错误路径 |

## 14.10 测试计划（实现验收）

- 单测：本地日键跨天边界；计数字段与统计项白名单；debounce 合并（注入假时钟/手动 tick，不 sleep）；`days` 保留天数、`recent` 按 7 天裁剪与 2000 条硬上限；裁剪时审计只写一条；**停用工作区 / 关主动查 / 子代理只进日汇总、不写明细**；**`no-hits` 明细每日采样上限**；**质量元数据：逐条字段齐全（`r/s/c/e/src/k/v`）、`quality` 汇总正确、低可信 / 未核验计数、只记录不影响注入结果（同一批命中在遥测开/关时注入文本一致）**；存储位置打开失败 / 写失败时退回；`usage` 与 `pool` 动作的形状；`partial` 与缓存行为。
- 客户端：`pretest` 检查客户端打包文件是不是最新的 + 总览卡的接口约定测试（数据源怎么切换、失败了怎么退回旧数据源）。
- 检查项：`npm test` 全绿；`check:ledger` **65/65**（`node tools/check-config-ledger.mjs` 实测：顶层 65 项 / §10 65 项）；`check:design` P0 + P1（本文件与代码同提交）；`check:seams` 无变化；`verify:release` 照常。
- 不做：定时器真实等待、无边界压力测试（体积预算按明细天数 + 条数硬上限表达）。

## 14.11 向量后端的可观测性（0.7.0）

两个后端共用同一份观测口径，面板与健康检查不需要知道用户配的是哪一种：

- 总览的 `embedding.configured` 同时认 `localModelPath`（内置）与 `baseUrl + modelId`（端点）；只认后者会让"内置已就绪"显示成"未配置"。
- 新增 `embedding.backend`（`local` | `http`）与 `embedding.model`（取 `embedder.model` 指纹；内置模式下配置里可能为空，所以不能只读配置）。
- 降级审计两边都写 `embed-degraded`，但原因取值不同：HTTP 是 `timeout` / `error` / `dim-mismatch`，内置是 `local-missing` / `local-load-failed` / `local-error` / `dim-mismatch`。内置侧按**代**去重（每次加载只记一次），避免逐条推理失败刷屏。

字面检索（`mode='literal'`）单独计数 `recall.literal`，与默认模式的 `recall.calls` 分开：两者一个不依赖向量、一个依赖，混在一起会让"向量路到底被用了没"看不出来。空 `query` 不计入（那不是一次检索）。

## 14.12 注入标注与准确率（0.7.0，P2）

面板要能回答"**这一轮到底注入了什么、有没有用**"。分两层：

- **摊开**（读）：`injections` 每行按需补 `items: [{ id, score, excerpt, verdict }]`。注入日志本身**只存 id、不存正文**（隐私纪律写在 `lib/injectionlog.js` 文件头），所以摘要必须**按需从 store 取**：先 `memories`，再回落 `hotbuffer`——注入会带 L0 热缓冲条目（`ref === 'hot'`），只查 `memories` 会让这些条全显示"记录已不在"。记录已归档/删除时不报错、不丢行，`excerpt` 给空串由面板显示占位。
- **标注**（写）：`lib/feedback.js` 把用户的「有用 / 没用」存在 `store.global.injectionFeedback`，key 是 `ts|recordId`。**同一 key 重复标注是覆盖**（改主意），`verdict: null` 是撤销；上限 2000 条，超出按 `ts` 最旧丢弃。

两条纪律：

- **准确率来自人的标注**（`useful / (useful + useless)`），与模型自报的相关度是两回事，不许混算。`score` 显示的是相关度 `r`，不是排序总分 `s`。
- **标注不参与注入选择**：没有任何自动调参路径读它。它现在的用途只有一个——让人看见并据此手动决定要不要调 `soloCos`。

写入失败只记一行日志（观测失败绝不能影响注入主流程）；`store.global` 是读改写无锁的单槽，每次写都会重读以保留 `onboardedAt` 等其它字段，但并发写仍有覆盖风险（与仓库既有 `noteSeenWorkspace` 同风险）。

观测路径上的失败一律**收敛成缺省值**并就近写清理由:标注读不到按"未标注"显示、快照取不到给 `null`、清理失败只记一行。观测不是正确性的一部分,它坏掉不该让页面或注入跟着坏——但也不能匿名吞掉,否则下次排查时无从判断"是真的没有,还是悄悄失败了"。

"已向量化条数"按**每条记录自己的工作区**取模型键（`embedder.modelFor(record.workspaceId)`）。用全局首选模型统计会把隐私工作区（只存内置向量）的整批记录算成"没有向量"，而它们实际可检索——面板上的数字因此系统性偏低，且偏得没有规律。
**`injectionFeedback` 必须在 `globalState` 里声明（0.7.0 复审修正）。** 它落的是 `store.global`，而 `storageDomain` 打开域时用 `lib/schema.js` 的 `globalState` 解析该槽——zod 默认 strip 未声明的键。0.7.0 加了这个字段却漏了声明，后果是每次 open（含每次热重建）标注从内存态消失，随后任意一次 global 写（每回合的工作区登记就够）把剥离后的对象整份写回，盘上那份也被抹掉：用户点了半天的「有用/没用」等于白点，全程没有任何报错。字段值用宽松的 `z.string()` 而不是枚举——盘上一旦有脏值，枚举会让整条 global 记录判非法、插件降级成纯内存态（重启失忆），代价远大于收益；合法性交给 `feedback.load()` 的白名单过滤。配套的护栏是 `test/feedback.test.mjs` 那条"跨重启"用例：它走真实 `globalState` 解析，而不是 fake 的直通。

**日志、快照与标注的新增（0.7.0 复审；§18 补结构化标志）。** `log` 动作返回日志路径与末尾行数(默认 80、上限 500);`overview`/`stats` 带 `log`(路径/轮转文件/上限);`embedding.lanes` 直接透传双路快照,便于界面区分"哪一路不可用"。旧库迁移失败的 `migration` 字段已随 §16.14 删除,不再出现在响应里。标注落盘失败不再回 `ok:true`:失败时 `annotate` 返回 `{ok:false, error:'标注未保存(磁盘写入失败,重启后会丢失)', persisted:false}`,内存镜像仍然更新(用户当下还能看到自己点了什么),清空反馈的部分成功同理返回 `persisted:false`;成功落盘返回 `persisted:true`。客户端只按 `persisted` / 错误码判断"内存已改、未落盘"与"服务端真没记下",不再匹配中文后缀;`lib/feedback.js` 直接调用者也返回同一标志。
