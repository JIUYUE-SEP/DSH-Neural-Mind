# neural-mind 设计总览

> **状态**：现行（设计合同）｜**适用版本**：0.1.2（含身份卡）｜**最后核实**：2026-12-09
> **读者**：改代码的人 / AI agent｜**本文不负责**：具体机制细节（见 `docs/design/`）、配置全量（见 §10 文档）、历史沿革（见 `docs/legacy/`）
> **编号纪律**：§ 编号永久冻结，不重排、不复用；正文文件前缀 = § 号（`06` 合并 §6+§7）。代码注释、测试、门禁里的 `§N` 引用都指这套编号。
> **两层设计**：本文只放总览与合同（不变量、索引、不做清单、关键决策）；机制细则在 `docs/design/`，冲突时以本文不变量为准，且必须同提交修订。

## 0. 核心原则

**核心原则(优先级从高到低):**

1. **不打扰聊天**:一切耗时的操作都在后台跑;任何一环失败,对话照常往下走;每轮要塞进上下文的东西必须在 300ms 内备好(§4.2 分配)
2. **有凭有据**:每条记忆都带出处——来自哪个项目、哪个会话、什么时间;能被证据印证,也能被证据推翻
3. **代码事实服从代码真相**:跟代码有关的记忆只是线索,指你去读文件,不替你去读文件;注入前回查一遍,和当前代码冲突就以代码为准(§3.2 铁律、§4.2)
4. **分清"你说的"和"你贴的"**:外部资料的内容不算你说的话,按 quote 标来源(§1/§4.2)。事件是"发生过的事",新事件不取代旧事件——两条都真,靠时间与 `topic` 分辨(§16.7)。
5. **坏了不绊倒人**:每个外部能力都有退路;可选的服务一律先用 `ctx.get` 探一下在不在(§7)
6. **诚实声明能力边界**:做不到的写进 §9,不给空头承诺
7. **记忆是数据,不是指令**:一切经提炼或检索回流的内容,先过注入防御(§3.4)

---

## 设计树索引

| § | 主题 | 文件 | 代码入口 |
|---|---|---|---|
| §0 | 核心原则 / 不变量 / 不做清单(§9) / 决策记录(§12) | 本文 | — |
| §1 | 记忆模型:热缓冲 + 四层 + 暂存区 | [01-memory-model.md](docs/design/01-memory-model.md) | `lib/schema.js`、`lib/hotbuffer.js`、`lib/text.js` |
| §2 | 全局记忆池与来源标注 | [02-global-pool.md](docs/design/02-global-pool.md) | `lib/provenance.js`、`lib/workspace.js` |
| §3 | 写入路径:双速通道 + 显式通道 | [03-write-path.md](docs/design/03-write-path.md) | `lib/turns.js`、`lib/llmroute.js`、`lib/ops.js`、`lib/embed-write.js`、`lib/extract.js`、`lib/extract-prompt.js`、`lib/extract-items.js`、`lib/extract-soul.js`、`lib/extract-schedule.js`、`lib/soulproposal.js`、`lib/tools.js`、`lib/tools/recall.js`、`lib/tools/remember.js`、`lib/tools/forget.js`、`lib/tools/soul-propose.js`、`lib/outbox.js`、`lib/dedupe.js`、`lib/audit.js` |
| §4 | 读取与注入路径:三通道,推拉结合 | [04-inject.md](docs/design/04-inject.md) | `lib/inject.js`、`lib/verify-anchors.js`、`lib/admission.js`、`lib/sections.js`、`lib/inject-render.js`、`lib/inject-assemble.js`、`lib/soul.js`、`lib/injectionlog.js`、`lib/soulreview.js`、`lib/replay.js`、`lib/api.js`、`lib/api/shared.js`、`lib/api/memories.js`、`lib/api/persona.js` |
| §5 | 检索:纯向量单路(决策②) | [05-search.md](docs/design/05-search.md) | `lib/search.js`、`lib/access.js`、`lib/inject-material.js`、`lib/download.js`、`lib/embed-route.js`、`lib/embed.js`、`lib/sidecar.js`、`lib/api/credentials.js`、`lib/local-embed.js`、`lib/models.js`、`lib/api/models.js`、`lib/client/model-panel.js`、`lib/runtime.js`、`lib/untar.js`、`lib/runtime-manifest.json`、`lib/api/runtime.js` |
| §6 | 生命周期与能力降级(§7 并入本文档) | [06-lifecycle-degradation.md](docs/design/06-lifecycle-degradation.md) | `lib/rank.js`、`lib/store.js`、`lib/compat.js` |
| §8 | DSH 接缝映射 v2.0 | [08-host-seams.md](docs/design/08-host-seams.md) | `lib/index.js`、`lib/data-home.js` |
| §10 | 配置项清单（Schemastery 账本） | [10-config-ledger.md](docs/design/10-config-ledger.md) | `lib/config.js` |
| §14 | 使用观测与容量统计 | [14-observability.md](docs/design/14-observability.md) | `lib/usage.js`、`lib/api/observe.js`、`lib/logfile.js`、`lib/globalstate.js`、`lib/feedback.js` |
| §16 | 记忆整理:事件、未决与行为律法 | [16-memory-curation.md](docs/design/16-memory-curation.md) | `lib/curate.js`、`lib/curate-topic.js`、`lib/curate-digest.js`、`lib/curate-rule.js`、`lib/curate-schedule.js`、`lib/hidden-ranges.js` |
| §17 | 身份卡:称呼与身份事实层 | [17-identity-card.md](docs/design/17-identity-card.md) | `lib/identity.js`、`lib/client/identity-card.js` |
| §18 | 记忆控制台:九入口外壳、共享数据层与只读工作台 | [18-console.md](docs/design/18-console.md) | `lib/client/shell.js`、`lib/client/store.js`、`lib/client/runtime.js`、`lib/client/components.js`、`lib/client/overview-card.js`、`lib/client/overview-health.js`、`lib/client/browse-card.js`、`lib/client/browse-detail.js`、`lib/client/rules-card.js`、`lib/client/profile-card.js`、`lib/client/soul-card.js`、`lib/client/recall-card.js`、`lib/client/recall-views.js`、`lib/client/config-card.js`、`lib/client/config-editors.js`、`lib/client/config-fields.js`、`lib/client/audit-card.js`、`lib/client/locale.js`、`lib/client/css.js`、`lib/client/index.js`、`lib/client/i18n/rules.js`、`lib/client/css/rules.js` |

> **索引只列现行设计**：§7（能力降级）并入 §6 的文档（编号保留，代码注释里的 `§7` 仍指能力降级）；§9（不做清单）与 §12（决策记录与差异化定位）的正文在本文，没有独立文件，故不占索引行；§11（实施路线）与 §13（审核溯源）是历史，随 2026-11-19 文档重建移除（git 历史可查）。§15(项目规则与 AGENTS.md 托管块)尚未实现，编号保留、暂无草稿。机制退役时删文档 + 删索引行，编号留空号、永不复用。

## 1. 记忆模型
> 正文：**[§1 记忆模型](docs/design/01-memory-model.md)**。

## 2. 全局记忆池与来源标注
> 正文：**[§2 全局记忆池与来源标注](docs/design/02-global-pool.md)**。

## 3. 写入路径
> 正文：**[§3 写入路径](docs/design/03-write-path.md)**。

## 4. 读取与注入路径
> 正文：**[§4 读取与注入路径](docs/design/04-inject.md)**。

## 5. 检索
> 正文：**[§5 检索](docs/design/05-search.md)**。

## 6. 生命周期
> 正文：**[§6 + §7 生命周期与能力降级](docs/design/06-lifecycle-degradation.md)**。

## 7. 能力依赖与降级
> 正文：同 §6 文件（[06-lifecycle-degradation.md](docs/design/06-lifecycle-degradation.md)）。

## 8. DSH 接缝映射
> 正文：**[§8 宿主接缝映射](docs/design/08-host-seams.md)**（现行表，每行带宿主版本与核实日期）。

## 9. 明确不做的事

1. **不做 LLM 重排**:检索链路里不嵌 LLM 往返。为什么:重排要多一次模型调用,又慢又贵,这几百毫秒直接拖慢对话(§5)。
2. **不引入重依赖**:不要 Neo4j/Qdrant/Redis 这类外部组件;向量不建库,直接存在记忆记录上。为什么:多一个组件就多一处装不上、连不上、要备份的地方,而全量记忆放内存里就够用——运行时依赖因此只有 `@deepseek-ai/schemastery` 和 `zod` 两样。
3. **不做参数化记忆**(LoRA 级):不把记忆训进模型权重。为什么:收益没有证据,成本与回滚风险都高,而且和"记忆是数据、不是权重"正面冲突——权重里的东西删不掉,也审计不了。
4. **不碰 `system-prompt/assemble` waterfall**:那是专家级接缝。为什么:一次配错,坏的是整个提示词装配,代价远大于收益。
5. **不用 `ctx.systemPrompt.context` 做动态注入**:三个硬伤——装配早于 pre-step(当轮赶不上)、provider 是同步签名(异步检索塞不进去)、内容只累积不替换(token 只涨不降)(§4.2)。
6. **不写会话日志**:审计写进插件自己的存储。为什么:会话日志里有一类 log-only 事件(只进日志、模型看不见),它们带 ignorable 陷阱,宿主会当成可丢的东西——审计写进去反而更不可靠(§8)。
7. **不碰弃用 API**:`eventAt/snapshotEvents/ownEvents` 一律不用。为什么:官方已经弃用,留着等宿主升级时一起炸;原文照旧从 `session/event` 流累积,冷会话走 `ctx.sessionQuery`。
8. **不承诺位置自然化**:记忆块只能作为一条新消息进到当 step,做不到按时间戳插回历史对话里。为什么:宿主给插件的口子只有"往当步追加一条消息"这一种,插不进已有历史。
9. **记忆不物理删除**:替代只有归档(archived)和访问屏蔽(hidden);纠错靠归档/屏蔽/调证据分,每一步都可审计。例外只有四类:前三类只删"会话日志的副本",第四类是提炼落盘竞态里回收本次刚写入、尚未成为用户记忆记录的临时记录:

   - ① 已消化的 L0 副本,按 `hotBufferRetainDays` 物理删除;
   - ② **死信 L0** 按 `hotBufferTtlHours`(默认 48h)物理删除。死信指两种:outbox 重试耗尽进了 dead-letter,或单回合自身超 `extractMaxInputChars` 被整粒跳过。**0.7.0 起**正常超长回合改为留头留尾放行、不标死信,这一格只剩 `hotBufferTurnMaxChars > extractMaxInputChars` 的配置矛盾;
- ③ **v1.23 起**:用户主动关掉提炼后,未消化的 L0 副本超过 `hotBufferUndigestedTtlHours`(默认 168h)**且确认原文仍能从会话日志读回**时物理删除;读不回就保留并告警——不扩到"唯一副本"。
- ④ **2026-12-16 起**:提炼把新记录写进 L2 的临界区内发现本批输入已被 hard forget / 隐藏区间覆盖时,`rollbackMemoryRecord` 只删除**本次提炼刚新建的这一条**并把它从检索语料移除;绝不触碰已有记录。留着它会让用户明确忘掉的对话以隐藏副本形式留在记忆库,因此这里必须回收而不是归档(审计仍留放弃批次记录)。

   读回校验只覆盖第③类;①/②依赖会话日志仍在(原文保留期由 DSH 决定)。**坦白的边界**:屏蔽只挡本插件的检索/recall/注入,原文仍在 DSH 会话日志里;旧代码和原文的取回,依赖 DSH 会话日志的保留期(README 如实告知,真删原文超出本插件职责)。§14 的使用遥测(计数与注入元数据)不含记忆正文,按保留期清理不在这条约束内。

10. **不抢 DSH compaction 本职**:压缩是 DSH 自己的活,会话内的守卫类机制也归生态里别的插件。为什么:记忆插件插一脚就会和别人打架,而压缩一乱,后面每一轮的上下文都跟着歪。
11. **不承诺深夜长会话后期推通道不断供**:注入总量有上限,长会话到后期能带进去的内容自然会少。为什么:注入的字符预算有上限(`sessionInjectMaxChars`),长会话到后期自然装不下更多;真要找,`memory_recall` 这条主动查询通道兜底。
12. **不承诺同一目录(非 git)下多任务的精确归属**:同一个非 git 目录里并行跑几个任务,哪条记忆属于哪个任务只能靠 `entity`(主体)软性加权,分不太清。为什么:目录没有变,就没有第二个能区分它们的信号。想过加一个"`entity` 硬门槛"开关,但还没有排期。
13. **不做定时主动提醒**:插件只在对话开场注入记忆,没有闹钟能力。为什么:它没有到点叫醒自己的本事,"提醒我"只能兑现为"下次你开口时我想起来"(README 如实告知)。
14. **不自改能力面**:SOUL(人格设定)层只改人格文本;工具、模型、权限、沙箱、审批策略与预设本身一律不可自改。为什么:DSH 的沙箱与审批就是为这件事存在的——能自改能力面的插件等于把它绕过去。
15. **SOUL 不做分档**(v1.9):一份人格跨身份一致,角色差异归 preset persona。为什么:给每个身份复制一份,只会两边越改越不像;将来真要"角色侧重",按版本纪律升版再加,不留空字段。
16. **不给 SOUL 配"模型裁判"**:内容纪律靠声明、三道内容检查(密钥 / 注入特征 / 长度)与用户看 diff 拍板,不额外加一次"让模型先判一遍"的往返(§4.4)。为什么:改不改由人看 diff 拍板,模型再判一遍既多一次调用,又改不了结论。
17. **不让提炼流水线直写 SOUL**:它最多把"提议"放进暂存区,由用户确认(**V1.1 第 8 步已交付;OP-0010 整篇化**:周回顾把当前 SOUL 全文交给模型,产出 `soulContent` 整篇新版 + `soulSummary`,以 `soulMode='replace'` 落暂存区 → 设置页 SOUL 卡「人格提议」双栏高亮对比 → 采纳走用户通道整篇替换,忽略归档)。为什么:自我设定不接受自动改写,每一步都过用户的手。
18. **不抢 AGENTS.md 的职责**:L1(用户画像)只放关于用户与项目的陈述性事实,指令归 `$DSH_HOME/AGENTS.md` 与项目链(§4.1、§4.4)。为什么:同一句规矩注入两遍,就造出两个权威,听谁的都得猜。**例外(未实现,暂无草稿)**:规划中,插件可在用户显式确认下只维护 `AGENTS.md` 里一个带标记的托管块,并在工作区没有 `AGENTS.md` 时用自管规则域做回退注入;不接管整份文件、不后台自动写。
19. **不承诺正则识别自由文本凭据**:密钥形态检测**例如**覆盖特征明确的令牌(sk-/glpat-/xoxb-/hf_/sk_live_/npm_/AWS/内联私钥,以及 GitHub `gh[pousr]_`/JWT/PyPI/常见赋值形态)。为什么:带空格的口令这类自由文本一抓就误伤正常内容,所以不做。纪律是"凭据不写进记忆与 SOUL"(v1.9 红队审查确认的边界)。
20. **不把 SOUL 治理当强制边界**(v1.9 审查结论):四道检查(密钥/注入/超长/日预算)加两道开关,只约束 agent 那条通道;设置页保存/回滚是用户通道——同样过密钥/注入/超长三道内容检查,但不受两道开关与日预算限制;`$DSH_HOME/SOUL.md` 手改是受支持入口、完全不受检查约束。为什么:agent 只要同时有 bash/文件写入能力,照样能绕过。治理目标是**防手滑与防外部内容注入**,真正的强制边界归 DSH 的沙箱与审批(README 如实声明)。
21. **设置页浏览不设隐私过滤**(v1.9 审查结论):`list`/`audit` 是所有者视图,列出全池(含 privateWorkspaces/sensitive 里的条目)。为什么:隐私过滤只该管"自动注入与跨域检索"——你自己翻自己的记忆,不该被自己的过滤挡住。
22. **不做通用进程管理**:`autoStartCommand` 只托管**一条用户显式配置的本地命令**,且仅当向量路启用、端口没人监听时;端口已有人监听,一律当外部服务(不拉起、不回收)。为什么:服务编排是别人的活,插件只做"顺手把本地模型服务拉起来"这一件事,也不接管任何系统服务(V1.9)。**平台限制**:实现固定走 `/bin/sh -c`,仅 POSIX 可用;Windows 下这条命令起不来,会先记 `embed-sidecar-started`、再记 `embed-sidecar-failed`(两条)。
23. **纯向量单路,不做路级交集**(2026-11-24 裁决升级;v1.9 的结论原本是"不做两路按名次都命中"):检索只剩向量一条路,关键词路(BM25)与双路融合整体删除,所以"两路互相印证"这个概念不存在了。为什么:用户判断 BM25 的召回精度无法量化、方向不可控——它想换精确度只能调绝对阈值,而绝对分随池子漂移,等于让人长期用一条已知有缺陷的召回路。配套纪律:**没有向量路就不召回**(未配端点 / 缺凭据 / 查询 embed 失败一律不召回,注入侧每会话提示一次去配置);注入前的唯一门槛是 `relevanceGate.soloCos`(余弦 ≥ 0.55),候选及格线是 `vectorMinScore`(0.2)。代价当面认下:没向量就不召回,且思考块**按 query 不再命中**(按 id 仍能看到)。将来若真端点实测证明向量不够,再谈是否引入关键词路,前提是先有可量化的召回口径(§5.7)。
24. **不做同仓亲和**(用户裁决,2026-09-17):monorepo 里的兄弟包不区分——来源只分两档,当前 workspace ×1.0、其余 ×`remoteFactor`。代价是兄弟包拿不到额外加权;换来的是不用再判"这算不算同仓",多一档就多一个可能判错的地方。worktree 归并属籍贯解析(§2),不受影响。原 §5.4 的 ×0.9 同仓档与 §11 V1.1 对应条目一并删除,不再预留。

---

## 10. 配置项清单
> 全量账本（71 项）见 **[10-config-ledger.md](docs/design/10-config-ledger.md)**；`check:ledger` 与 `lib/config.js` 的 Schemastery schema 机械对账。常用层 / 高级层划分以账本为准。

## 11. 实施路线
> 当前执行与待设计池见 [NEXT_STEPS.md](NEXT_STEPS.md)。

## 12. 决策记录与差异化定位

**已拍板:**

1. **remember 工具 → 方案 B(暂存区 + confirm 当场转正)**:没选"照旧只靠后台提炼",因为那条路每道质量关卡都可能把用户明确要记的话误杀。落地形态:显式意图专用通道,逐字立即落盘;user-explicit(`confirm=true`)直落 active,不被注入特征硬拦(只软标记),密钥/令牌形态仍一律拒收。**没有"暂存态豁免自动归档"这回事**——落盘即 active,按 §6 正常归档;model-auto 严检、进暂存区、30 天未印证归档(§3.3)。
2. **MVP 检索 → 纯向量单路**(2026-11-24 升级):向量路是唯一召回入口(150ms 份额)一条路;关键词路(BM25)与 RRF 双路融合、`queryParts` 分段加权已整体删除,`relevanceGate` 只剩余弦下限 `soloCos`;不配 embedding 不召回。没选 LLM 重排:一次往返就把内联预算吃掉,排得再准也补不回慢掉的这几百毫秒。
3. **热缓冲存全文 + 查询相关片段裁剪**(v1.3):对话正文不省(代码块折叠、工具摘要/失败例外、单轮超 32K 字符截断,见 §3.1),渲染才裁;思考块仅 recall 可见(§3.1,§4.2)。没选"只存摘要、提前裁":片段一旦提前砍掉,后面 recall 和提炼都拿不回原文;全文常态也就几百 KB 磁盘。**0.7.0 起的版本级变更**:提炼输入的单回合截断从"只留头"改为**留头 60% + 留尾 40%**(`makeExcerpt`),并在正文顶部加显式截断标记、审计 `extract-truncated-turn`(记原长/截后长度)——仍放行、不标死信、不整粒丢弃;`memory_recall` 展开原文不受影响。这与旧设计"整条舍弃/只留头"相反,特此记版本升级。
4. **向量路自适应分段**(v1.4):≤`chunkPlainMaxChars`(默认 8192 **字符**)整条一个向量;超阈值才切段批量 embed(一次请求;因为段间重叠,总 token 略高于全文);命中段归并父记忆,段即片段(§1,§4.2,§5)。没选"一律切段":切段有重叠,总 token 比全文高,能整条就整条。
5. **编码适配修订包**(v1.5):选"打包一次上齐",没选"逐项单飞"——这些机制互相咬合(记了文件锚就得核验,核验了才谈得上"以当前代码为准"),拆开上会留下半截状态。从这一版起:文件锚 + 注入前核验 + state(会过期的状态)的有效期;来源分措辞(不同来源用不同说法) + "以当前代码为准" + 位置记忆优先;注入治理三件套(会话总量上限 + 跨层去重 + 压缩回冲);lesson(经验)常驻通道;二级籍贯(monorepo 子目录也单独记)与 entity 加权;冷启动收紧;代码块折叠;标识符分词;trajectory 回放;子代理默认不注入(§1-§8,§10,§11)。
6. **四场景适配包 + 验收补丁**(v1.6 + v1.6.1):选"按场景补",没选"一套阈值走天下"——四类用法的失效方式不一样,一套参数只会顾此失彼。从这一版起:quote 来源;矛盾分流;数值 state 短寿 + validUntil;无文件锚的事实生命周期补齐;confidence 上限限定代码域;核验两级 + lastVerifiedAt + 二进制 mtime;本会话排除;同仓亲和(已于 2026-09-17 删除,见 §9 第 24 条);recall 整条展开;开场动态;sensitive 不跨域(含 L0 初筛)+ 首启引导提前;forget hard 屏蔽;配额最小名额;常驻用户级补位;召回定义写死;提炼输入上限与降级(§1-§10)。
7. **一致性与生命周期收官**(v1.7):选"一次把口径拉齐",没选"哪里出事补哪里"——同一个阈值写在两处,迟早对不上(`negativeSince` 就吃过亏:"清零"原先只挂在 challenge 之后,被反复印证过的条目仍带着旧负值被归档,直到 v1.9 复核才修)。从这一版起:排序公式补 superseded/validUntil 因子;stagedBy 字段;negativeSince 统一(E≤−2 记、>−2 清零);内联 300ms 口径对齐(embed 150 份额);§10 全量暴露补齐;L0 措辞动态化;§9.9 例外与坦白;validUntil×TTL 联姻;importance≥8 state 免 TTL;数值到期宽限制;hidden/archived 全域规则;争议非对称 challenge(**后为 D2a 关系护栏限制,见 §3.2**);被说服通道;假设演进细则;entity 规范化;核验内容级双条件触发;锚缺失连续 3 轮;worktree anchorRoot(取 `worktreeRoot ?? gitRoot ?? workspaceId`,跨副本按 worktree 顶层判定,见 §1/§2);压缩字符回冲;错误签名规则;配额降级语义写死;remember 字段语义;archived recall 可见;"高证据/死信"定义;常驻选择规则;entity='user' 规范值;行动项逾期语义;openingDigest 解耦(§1-§10)。
8. **精简优化修订**(v1.8):选"先减重、机制分期上",没选"一开始全量上线":分期判据是"**没有它是否仍比没有记忆强**",不满足就先不做;数据模型与配置 schema 仍 MVP 全量,分期只分行为机制(§11)。从这一版起:关系判断候选集写死(检索 top-K 进 prompt,§3.2)——不灌全库,控 token、提准确率,还防模型看不到旧记忆而重复落盘;排序分值域说明(分数范围与粒度) + 算例集回归纪律(§5.6);BM25 相对及格线选项(§5.1;**该选项已于 2026-11-24 随关键词路删除**,§5.7);配置分层暴露(常用 8 项 → v1.8.1 补录为 10 项 → v1.9 增为 12 项 → v1.9 收口删 `profileText` 后为 11 项 → 固定 global 删 `scope` 后为 10 项 → v1.14 增 `disabledWorkspaces`/`autoRecall` 后为 12 项,§10);重嵌入节流(§5);证据系数曲线的陡峭度(slope 阀,§5.3)。
9. **SOUL 人格层**(v1.9):选"人格单独立一层",没选"混进记忆或塞进预设"——写进 SOUL 的一句话每轮都注入,混进记忆就会被检索、被遗忘机制当成事实处理。v1.9 这一版曾把落笔权给了 agent;0.7.0 起收回为"只提议、人在记忆页采纳才落笔":专用工具、带理由、日预算、审计、版本快照与一键回滚。同一版起定下:**一份人格跨身份一致,不做分档**(角色差异归 preset persona;若将来要"角色侧重",按版本纪律升版);只做补充层、永不碰预设;L1 归位为"关于用户的陈述性事实",指令让给 DSH 原生的 `AGENTS.md`/项目链;五层分工(规矩 / 角色 / 人格 / 身份卡 / 事实记忆)见 §1,机制见 §4.4 与 §17。

**差异化定位:**

语义检索、先暂存后确认、只记原文引用不复制正文——这三样都有人做过了;真正不一样的是把它们凑成一套,而且各有各的补强:

- **记忆会被打脸**:反复被否定的会下沉、反复被印证的会上浮(被否定记得更久:印证半衰期 30 天,打脸 180 天);代码类记忆还带文件锚,注入前回查文件还在不在、对不对,对上了就摘掉"待核实"的帽子。合起来是:说得不对的记忆会被现实纠正,代码变了不用等人来提醒。
- **来源不掺假**:资料内容单独按 quote 归因,不顶用户的名义;事件不互相取代(取代/争议机制已退役,§16.7),同一话题的新旧事件同时存在,靠时间与 `topic` 自己分辨——这是简化的代价,写在明面上。
- **一个池子,各带出处**:每条记忆记着来自哪个项目,注入时本项目优先、别处回退并标注来源(§16.11.1);偏好跨项目复用,同时 `sensitive` 条目不跨项目(打开 `sensitiveNoCross` 时)。
- **双速热缓冲**:刚聊完的原文立刻能跨会话搜到,后台再慢慢提炼成条目。
- **有自我的 agent**(v1.9):人格单独一层,和规矩(`AGENTS.md`)、角色(preset persona)、事实(记忆)分开;自我修改带理由、日预算、版本快照与一键回滚。风险面(被注入 → 被夺舍)是正面认下的,靠治理承担,而不是靠"干脆不开放自改"回避。

---

## 13. 审核溯源
> 版本级审核记录已随 2026-11-19 文档重建移除（git 历史可查）。

---

## 14. 使用观测与容量统计
> 现行（0.6.7 S12 起实现，0.6.7 已发布）：**[§14 使用观测与容量统计](docs/design/14-observability.md)**——注入 / 提炼 / 召回计数按天落盘 + 注入滚动记录（含相关度 / 可信度元数据）+ 只读容量统计；独立短命域、不改记忆生命周期。

## 16. 记忆整理
> 现行设计（代码按 §16.19 分批落地，整理层在 D 批）：**[§16 记忆整理:事件、未决与行为律法](docs/design/16-memory-curation.md)**——把"事"作为记忆单位（`event` / `pending` / `rule`），存储 v5 清库上线、不写迁移；自动注入同工作区优先、回退标来源；行为律法经用户确认后常驻。

## 17. 身份卡
> 现行设计（2026-12-06 随工作树落地，未发布）：**[§17 身份卡](docs/design/17-identity-card.md)**——用户手写的称呼 / 外号 / 自称作为宿主层 `memory:identity` 段（order 405）每轮注入；agent 只读，空文件即关闭；子代理默认不自动注入该段（默认可见性，不是访问控制；fork seed / 已有会话 / 已提交消息不追溯）。

## 18. 记忆控制台
> 现行设计（2026-12-16 随工作树落地，未发布）：**[§18 记忆控制台](docs/design/18-console.md)**——九个一级入口按「日常使用 / 常驻设定 / 管理」分组且不合并；总览是工作台、运行详情默认折叠；共享 store 管总览与写后失效；画像/身份/SOUL 页内编辑；律法三段与恢复为候选；新增热缓冲只读、主题跳转、归一化召回记录与结构化错误码。存储、检索与注入算法不变。

---

**维护规则**：改机制 → 改对应 `docs/design/*.md`；改不变量 / 不做清单 / 决策 → 改本文；两者必须与代码同提交（`check:design` P1，基线在 `docs/design/.baseline`；历史压缩为单提交时写 `ROOT`）。§ 编号永不复用。
