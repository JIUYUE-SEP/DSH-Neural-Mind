---
id: 6
title: "生命周期与能力降级（§6 + §7）"
verified: 2026-11-25
code: [lib/rank.js, lib/store.js, lib/compat.js]
---

# §6 + §7 生命周期与能力降级

**这份文档管什么**：记忆怎么变旧、什么时候归档；宿主（跑这个插件的程序 DSH）某项能力缺失时插件怎么退。

**说人话**：被反复用到的记忆越来越靠前，没人用的慢慢往下沉，到条件就归档；归档不是删除，还能恢复。归档按 `kind` 分三条路：事件看"这个主题多久没有新事件"，未决看"有没有被结论事件关掉、或多久没有后续事件"，行为律法与 SOUL 提议看"连续多久被质疑"（`negativeSince`）。宿主能力缺一样，插件就退一档，比如向量检索没了就不召回记忆，聊天照常。

**动代码前必须知道**：不真的删用户数据（只归档、屏蔽）；恢复的时候要把状态一起复位，别只改一半。事件/未决/律法的自动归档执行者是整理层（§16.8），`curation.intervalHours` / `curation.idleDays` 两项落地前标着 `[未实现]`——**落地前事件不会被自动归档**，只有用户手动归档；既有的 30 分钟清扫只跑 `shouldArchive`（staged 超期、`negativeSince`）。

- **证据清单**:印证一次就追加一条,都进 `evidence[]`(条数上限是 `evidenceMaxEntries` 默认 64)。**新写入只有 `reinforce`(印证)**:`challenge`(打脸)已随关系机制退役停写(§16.7),旧记录里的 challenge 仍照常读、照常参与算分。用的时候才按 §5.3 现算一遍净分 E(印证减去打脸,越近的权重越大),不提前存
- **"被用到"的定义(写死)**:**每轮自动带进上下文时命中的条目,和主动查(recall)时查到的条目(默认/展开两种模式)都算被用到**;trajectory(按会话回放的那种模式)回放的是会话日志,不算哪条记忆被用到。常用的记忆就一直活着,没人用的才会衰减
- **归档三套(§16.9)**:同一张表按 `kind` 分三条路,判定都写死,不靠"猜":

  | 对象 | 归档条件 | 执行者 |
  |---|---|---|
  | `event` | 所属 `topic` 在 `curation.idleDays`(默认 90)天内没有新事件 | 整理层(§16.8) |
  | `pending` | 已决(同 topic 出现更晚的结论事件且字面有交集,§16.4.1),或 `2×curation.idleDays` 内没有后续事件 | 整理层 |
  | `rule` | `staged` 的候选超过 `stagingAutoArchiveDays`(默认 30)未被确认;`active` 的律法 `curation.idleDays` 天没有 `lastActiveAt` 刷新,或用户删除 | 既有 staged 规则 / 整理层 |

  - **事件只按"无活动"归档**,没有"到期"这回事:时间衰减负责让它沉下去,归档负责别让库无限涨。
  - **`negativeSince` 整条保留**(E ≤ −2 记下,升回 > −2 立刻清零,连续满 `archiveDurationDays` 默认 14 天 → `archived`;清零与算天数仍同处判),但它**只服务行为律法与 SOUL 提议**:事件永不写 `negativeSince`。律法不进检索、不写 `evidence`,所以 E 恒为 0;它的活动时间记在 `lastActiveAt`(首次采纳、或同一准则再次出现在新事件里时刷新,§16.9),退场走 90 天无活动或用户删除;SOUL 提议靠 `soulDecision` 收场。
  - **`state` 的 TTL 退场(B4=b)**:`expiresAt` / `validUntil` / `lastVerifiedAt` / `todo` / `temporal` 全部删除,"到期先降权、宽限期内被用到就续期、`importance≥8` 免死"这套规则随之消失。时间衰减只剩一条:按 `lastTouchMs` 的年龄查阶梯,**没有豁免**(`importance=10` 也不豁免,§16.3.1/B2)。2026-12-17 起纯函数阶梯不变，但检索默认策略只在明确时效意图时采用它，普通历史问题时间系数为 1；证据系数、归档判定仍按原口径，详见 §5 排序策略。
  - **取代 / 争议退场(B5=a)**:`supersededBy` 字段删除,不再产生"争议对",也不再渲染"存在争议 / 已被取代 / 被说服"。旧事件不会被新事件替换,两条都留着,靠时间与 `topic` 分辨(§16.7)。
  - 归档 = 把 `status` 改成 `'archived'`,不删数据;恢复只把 `status` 改回去(清 `negativeSince` 见 §4.3)。
- **主动遗忘**:`memory_forget` 直接置成 archived(§4.3),不走上面那套流程;`hard=true` 时再加 hidden 标记,并把对应的 L0 副本一起屏蔽
- **staged(暂存、等确认)的条目**:不走 `negativeSince` 这条硬规则,它有自己的路径(§3.3):model-auto 的暂存超过 `stagingAutoArchiveDays`(默认 30)天没有印证就归档
- **后台定时任务(V3)**:借 `agent.runMaintenance` 在空闲时扫一遍,取代"用到了才算"的做法。**已经落了一部分(v1.9 复核)**:归档扫描现在由 30 分钟一次的 `setInterval` 跑(`lib/index.js` 的 `SWEEP_INTERVAL_MS`,插件卸载时一起清掉);它调用的是 `rank.shouldArchive`(staged 超期 / `negativeSince`),**事件的无活动归档不在这条路上**——那由整理层的周期任务负责(§16.8.2,`curation.enabled` 总开关)。V3 要换的只是"改在 `runMaintenance` 空闲的时机跑",不是从零接线

---

## §7 能力依赖与降级(inject 必需 vs ctx.get 可选,已核实)

Cordis(插件框架)的规矩:`inject` 声明的是**必需服务**,缺了插件就永远加载不起来;可选的服务必须用 `ctx.get(name)` 自己去探。按这条规矩逐项看:

| 依赖 | 声明方式 | 缺席/失败时 |
|---|---|---|
| storageDomain | `ctx.get` + `ctx.inject` 再挂个子插件接住 | 只存在内存里,重启就忘,功能照常(两条降级的路径各留一行 stderr,§13 v1.9 回流) |
| sessionQuery | `ctx.get` | **在最小安装形态里,整个服务都可能没有**:L4(只记原文在哪的归档层)的引用索引还在(能定位到 seq 区间,也就是事件序号的范围),但**要把原文读回来还得靠 sessionQuery**,读不到时展开只显示"原文已不可考"(记审计,不记 challenge);后台整理的输入退成热缓冲里的副本,并记进审计(§3.2) |
| llm(ctx.llm) | `ctx.get` | 后台整理那条慢路停摆(outbox 就是排队等整理的任务列表,任务只是堆着,不丢;**热缓冲也不会过期**,§3.1),热缓冲和搜索照常——记忆变成"只读模式" |
| semanticSearch(向量路,HTTP 通道) | 自建(没有官方对接接口) | **不召回**:向量路是唯一召回入口(2026-11-24 裁决,§5.7),没配端点 / 缺凭据 / 查询 embed 超时或失败都不召回——纯向量单路,没有关键词路可以兜底。没配端点或缺凭据时,注入侧每会话提示一次去「记忆 → 配置」填 `semanticSearch`(OpenAI 兼容 `/embeddings`);查询失败时这一轮带"记忆检索暂时不可用"。凭据走 `ctx.get('credentials')`,读不到就直接读环境变量 |
| 内置推理(`semanticSearch.localModelPath` 非空) | 动态 `import('node-llama-cpp')` + 启动时 `load()` 加载模型 | **插件照常启动,只是不召回**:缺依赖、缺原生二进制(平台相关的 `.node` 编译产物)、模型文件不存在、预热失败(正式检索前先跑几条假输入,把计算缓冲提前撑开的那一步),都只把状态置成 `failed`(永不抛错),启动、聊天、写记忆照常(§5)。**「加载中」不等于「可用」**:状态只有预热完成才是 `ready`,`idle` / `loading` / `failed` 期间查询返回 `null`、写入返回 `undefined`,本轮不召回;失败原因在 `describe().failure` 与日志里,同时按原因写 `embed-degraded` 审计(`local-missing` / `local-load-failed` / `local-error` / `dim-mismatch`,同一代每种原因只记一次;§5) |
| 向量维度变了(换了端点但 `modelId` 没跟着改) | 返回的维数当场比对(同一批里长短不一 → 按 shape 报错) | 不同批之间的维度变了,就记一条 `dim-mismatch` 并让这一次 embed 作废、本轮不召回(§5.7),**绝不把两种维度混在一起算**;库里旧维度的向量在搜索时跳过并记下来,同时触发后台重新嵌入,自己恢复(v1.13) |
| tokenMeter | **已移除** | **2026-11-17 删掉了压力判定开关**:认证过的宿主版本 0.2.2-rc.1 里,`measure` 没有容量字段,占比永远是 `undefined`,这个开关永远触发不了;收益很小又是个空开关,所以删掉了 `measure(session)` / `pressureRatio` / `injectPauseThreshold`。现在每轮带进上下文只按 `injectMaxChars` + `sessionInjectMaxChars` 的字符预算截,不再依赖这个服务 |
| agentDefaultModel | `ctx.get` | 提炼路由的老第二环、概览路由的老唯一环。**配置的模型优先且独占**（见下一行），没配时才轮到这里：提炼先看请求头里的 provider/model，再退 `agentDefaultModel`；概览只看 `agentDefaultModel`。两者都没有，就记一条"没有可用的模型路由",这批整理留到下一批再做(不会退而调用 `llm.stream` 的默认路由) |
| 配置的模型路由(`llm.extract` / `llm.overview`) | `lib/llmroute.js` 解析（按已注册 provider 最长前缀消歧）+ `llm.listProviders()` 校验 provider 是否还在 + 调用失败时按错误码分类 | 配了但不可用：**直接失败、不回退**。格式不对 / provider 不在提前判；调用时发现 `UNKNOWN_MODEL` / `MISSING_CREDENTIAL` / `MODEL_METADATA_UNAVAILABLE` 这类**配置类**错误，由 `outbox.markDeferred` 把批次退回 pending（只改状态、**不涨 `retries`**，不标死信）。提炼这批留 pending、审计 `extract-llm-route-unavailable`；概览这批不回退默认模型、旧概览保留：格式/provider 问题审计 `curation-overview-skipped`，模型名/凭据问题按批次记 `curation-overview-failed`。配置改好后下一次触发照常（volatile 热重建，无需重启） |
| agents | `ctx.get` | 启动时补装已有会话的那一步做不了(记 stderr 和审计 `soul-inject-unavailable`),**新会话仍会装**(`agent/created` 监听照挂);`soul_propose` 和设置页照常;**这是 SOUL 最典型的"悄悄失败"路径**。另外 `soulEnabled=false` 时,整理器收信号、做周回顾这两条路也一起停(§4.4) |
| workspaceRegistry | **可用可不用** | 判断记忆来自哪个项目不用它(按 git 根 + 子路径 / worktree 归并 / 当前目录算,§2);控制台的工作区选择器会顺便读它来补标题和顺序,服务不在或者报错就静静退回 |
| 原文读取 | 提炼：先查 `turns.cachedTurn` 内存缓存（近期回合），再查 `ctx.get('sessionQuery')`；展开/回放：只走 `ctx.get('sessionQuery')` | 提炼：缓存没命中就去读会话日志,还读不到才退到热缓冲里的副本(两者都没有就留 pending,不丢任务)。**主动查展开 / 控制台展开来源 / trajectory 回放没有热缓冲副本回退**：sessionQuery 缺席或读盘失败,就显示"原文已不可考"(记审计,不记质疑) |
| 检索异常 | — | **显示"记忆检索暂时不可用",不假装成功**(§4.2;搜索抛错时 `search` 返回 `null`)。"没有搜到"是另一回事:结果是空的,这一轮就当"没想起什么",对话照常继续 |
| storageDomain.open 卡住 | 超时(`storageOpenTimeoutMs`) | 按打开失败处理:退回只用内存 + stderr 留一行;其余功能照常注册(实测过:不设超时的时候,插件会整体悄悄失效) |
| 使用统计域 `neural_mind_usage` | `storageDomain.open` + 超时(独立于主域) | 打开失败或超时 → 使用统计只在进程内存着(重启归零,等价于 0.6.6 的行为),主域的读写和带进上下文照常;stderr 留一行(§14) |
| 整理结果域 `neural_mind_digest` | `storageDomain.open` + 超时(独立于主域) | 打开失败或超时 → **只跳概览**:归并/未决/归档/律法照常(只写主域),水位进程内有效;记审计 `digest-domain-unavailable` + `curation-overview-skipped` + stderr 一行;丢了只丢主题概览与水位,可从事件重算(§16.8.3) |
| systemPrompt(SOUL 段) | `agent/created` + `agent.ctx.inject` | 装不上就不把 SOUL 带进上下文(记日志),`soul_propose` 照样能留下提议(采纳之前不写文件);`complete: true` 的人设下本来就没有这一段(§4.4) |
| SOUL 文件 | 直接读盘(异步;启动时 `soul.refresh('boot')` 先读一次,之后按 `soulPollSeconds` 轮询) | 启动第一次读的时候,是 **ENOENT 以外的错误** → 不带上并记 `soul-read-failed`;`ENOENT` 当作"有意清空"(内存里那份也置空);**运行中读错 → 保留旧内容继续带上**(§4.4);写盘失败 → 工具返回一个能照着处理的错误,内存里那份不变 |
| SOUL 整理通道(信号 / 周回顾) | `cfg.soulEnabled` 总开关 | `soulEnabled=false` → 这一层整体停用:不收信号、不做周回顾、不写 `soul-review-run`(已有的 `soul_signals` 记录**不删**);其他记忆的后台整理照常(§4.4) |
| tools(记忆工具,含 SOUL) | `ctx.get('tools')` + `ctx.inject(['tools'])` 再补一层 | **两条路都拿不到**才不注册(打一行 stderr);带进上下文和搜索照常。用 `inject` 补这一层,是为了等那些挂得晚的服务(§13 实现回流) |

---

**旧库迁移失败快照已退场（§16.14.1）。** 迁移逻辑与 `store.migrationFailure` 一起删除:按 §16.14 清库之后,启动不再读 `memory` / `memory_extract` 旧域,也就没有"旧库迁移失败"这种状态。总览响应里**已没有** `migration` 字段(客户端与 i18n 的旧迁移卡已删),没有任何代码会再填它。**空池不再有"旧库还在、只是没迁进来"这种解释**:清库上线的前提就是旧域不要了(§16.14)。

**日志要有落地处。** 宿主的 `logger` 在桌面部署里默认不可达,而界面曾三处让用户"看插件日志"。现在插件把 `logger.info/warn/error` 抄一份到插件数据主目录的 `logs/neural-mind.log`（默认 `~/.dsh-neural-mind/logs/neural-mind.log`，旧版在 `DSH_HOME/neural-mind.log`；2 MB 轮转一次）,`/neural-mind/api` 的 `log` 动作返回路径与末尾行数,配置页提供路径、复制与"查看最近日志"。boot 在第一行就失败(API 尚未注册)时,下一次启动也能从这份文件看到现场。
