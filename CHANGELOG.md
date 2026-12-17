# Changelog

格式：版本 — 日期 / 主题。只记录版本级事实（改了什么、为什么），当前数字与验证状态以 [STATUS.md](STATUS.md) 为准。

> 版本号于 2026-12-05 重置：先前公开的 0.6.6–0.7.1 已从 GitHub 撤下，版本从 **0.1.0** 重新开始。旧号仅保留在 git 历史与备份里，不再作为发布版本。

## 未发布（2026-12-16 工作树，复审全修）

> 复审全修已本地提交到 `main`；随后用户确认控制台重构并作为 §18 追加在同一未发布工作树，其后又完成插件独立数据目录、rc4 适配与测试隔离修正。版本号仍为 0.1.2，尚未打 tag 或发布；本地提交与 push 由用户在本轮收尾后执行。决策口径见 [docs/decisions/2026-12-16-review-and-repair-decisions.md](docs/decisions/2026-12-16-review-and-repair-decisions.md)（D1–D10），控制台交互评审稿见 [docs/ops/console-refactor-wireframes.md](docs/ops/console-refactor-wireframes.md)，现行合同见 [docs/design/18-console.md](docs/design/18-console.md)；当前验证数字见 [STATUS.md](STATUS.md)。

### DSH 0.3.0-rc.4 适配核验（2026-12-18，同一未发布工作树）

- **核对结论：未发现需要改写运行代码的接口断裂。** 从仓库认证基线 0.2.3-alpha.2 逐项阅读到运行版 0.3.0-rc.4 的官方升级指南，并对照真实宿主服务/事件契约。工具仍是 `ctx.tools.register(definition)`，宿主工具目录实际列出已注册的四个记忆工具，真实调用到达插件执行入口并写入使用观测；当前工作区按配置停用，返回的是停用提示，不把这次调用说成四个工具的业务执行都已通过。`agents` 仍只用于读取与生命周期事件，不创建 Agent；注入仍在 `agent/pre-step` 返回或修改 `PreStepDecision`；常驻段注册、会话事件、设置表单、存储域和 HTTP 路由继续工作。客户端继续通过宿主共享表取 React，只用 `createElement`、常用 hooks 与自有样式，不捆绑 React，也不用被移除的渲染 API；新版时间上下文提醒按来源类型区分，插件只读真实用户来源，不依赖提醒的正文字面。
- **正式兼容声明**：`package.json` 的 `engines.dsh` 声明 `^0.2.3-alpha.2 || ^0.3.0-rc.4`，Node 仍为 `^22.19 || >=24`；包描述与锁文件根元数据同步，版本号仍为 0.1.2。README、接缝设计和本轮的运行态证据同步到 rc4；不改数据格式、配置键、工具定义、生成物或存储迁移。
- **验证**：rc4 安装上的 `check:host` 51/51、声明校验通过，`check:shapes` 10/10（Session V4 写入与工具两侧形状），隔离真实对话 E2E 26/26、默认冒烟 28/28（含 SOUL 段实际进入 system 消息）；运行中的插件行状态为 active，真实桌面窗口可见「记忆」侧栏入口，宿主工具调用到达插件入口并写入当日使用观测。
- **E2E 与烟测驱动补隔离**：独立数据目录上线后，只临时化 `DSH_HOME` 的旧驱动仍会让子进程按真实用户家目录找 `~/.dsh-neural-mind`。三个会启动真实宿主子进程的驱动现在都显式把 `NEURAL_MIND_HOME` 指到临时区内，并让落盘断言读取该物理目录；N1 与升级 smoke 的新域检查不再借用宿主路径。普通 E2E 覆盖默认独立主目录；`--default-smoke` 需要预置非空 SOUL，不能把无主目录误当新装，因此仅该模式显式使用 `dataDir=legacy`，预置和落盘都在脚本自有的临时 `DSH_HOME` 旧布局。rc4 重跑普通 E2E 26/26（仅一条临时记忆）与 `--default-smoke` 28/28，确认两条隔离路径都生效。首次未隔离的 rc4 E2E 曾误写真实库；已只撤销那次的模拟向量与新增测试产物、恢复运行状态文件，业务数据核对复原，相关文件 mtime 保留写入痕迹。N1 与升级 smoke 只做过语法与路径核对，本轮未执行。

### 插件独立数据目录（2026-12-17，同一未发布工作树）

- **默认放自己的文件夹**：插件新增统一数据主目录，默认 `~/.dsh-neural-mind`；模型、本地推理内核、运行日志、SOUL、身份卡、隐藏区间以及主域/整理/批次/使用观测四个存储域的物理数据都放这里。DSH 仍把程序装进它自己的 profile，DSH 的配置、会话、凭据和其他插件不动；四个 storageDomain 的宿主路径仅作目录联接/符号链接（Windows 无需管理员权限），模型与运行时由插件原生读新路径。若链接不被文件系统允许，则明确告警并保留/回退旧位置，不把旧记忆当空库。
- **安全迁移与备份**：首次启动发现旧 `DSH_HOME` 自有数据时，先复制到同卷临时件、逐文件 SHA-256 校验，再原子改名成正式目标；旧原件移入数据主目录下 `.migration-backup/<UTC 时间>/` 并切链接或由新路径接管。中断/复制校验失败不留半成品占住正式目标，下次可重试；目标已有不同内容不覆盖；目录切链后备份暂时失败会持久记账，每次启动重试搬入备份并告警直到成功。备份不自动删除。重复启动/已经手工迁好的布局不重复复制或备份。`SOUL.md`/`IDENTITY.md`/日志/隐藏区间由原生新路径读写，旧普通文件迁移后不再留在 `.dsh` 根；旧文件是符号链接时保留原链接作活动路径并持续告警，不静默丢失隐藏区间。
- **逐项降级跨重启有效**：新主目录的 `.neural-mind-home.json` 记录插件所有权、活动文件来源与待备份目录。真正动链接/旧文件之前先写保守意图；结束状态写不下时保留基线。复制失败、冲突或旧链接目标无法迁移时，该文件继续读旧源并持久记录，后续启动重试且持续告警；隐藏区间不会因为目录链接已切走而静默变空。迁移前状态完全写不下则本次不迁；最终状态未能持久化且基线不能证明当前隐藏来源时，隐藏范围加载带 `forceBlockedReason` 直接停提炼（fail-closed）。待备份原件暂时无法检查也只保留记录告警，不抛错把整套独立目录降级。手工指向用户自有共享目录的外链只告警，不复制、不改链、不移动其原目录。无关文件的非空目标目录整体拒绝接管、不写标记；物理同一路径（junction/符号链接/硬链接别名）按幂等处理，不把活数据搬进备份。改回以前用过的旧主目录时以实际链接/存活活动文件为准，不被其中陈旧标记压过当前数据。
- **可配置与回滚边界**：高级配置 `dataDir` 默认空（解析为 `~/.dsh-neural-mind`），支持 `~/…` 与绝对路径；非法值回退默认并告警。改到不存在、空目录或只含空子目录的新位置时从当前主目录迁入、校验并保留旧位置为备份；文件型冲突持续回退旧源，目录型冲突保留原目录，故升级可能逐项完成。多跳改目录按最近保存的活动状态继续迁移全部文件。`dataDir: legacy` 或 `~/.dsh` 只用于迁移前主动选择旧布局或全新环境，**不是已迁移后的自动回滚开关**；回滚须停 DSH 后按备份/日志手工恢复并移除链接。`modelDir`/`soulFile`/`identityFile` 显式值仍优先。清库导出工具 `tools/export-hidden-ranges.mjs` 默认输出跟随主目录，也支持 `--data-home` 显式指定。
- **验证**：新增 `lib/data-home.js` 集中路径/准备/迁移，启动在第一行 logger 与开存储之前执行；新增 `test/data-home.test.mjs` 23 条覆盖默认/非法/legacy 路径、新装可写链接、旧数据迁移备份与幂等、手工迁移布局识别、目标冲突/复制失败/校验失败/链接失败、原子临时区中断清理、跨重启文件回退、非空目录拒绝、标记写失败不降级、外链不搬移、别名路径、备份重试与 A→B 混合后再改 C、切回曾用旧主目录、迁移前/后状态写失败、不可确认时禁止区间阻断、待备份原件检查异常。`runtime.test.mjs` 41 条含真实启动分支接线与默认测试沙箱隔离；单测不再落到开发机真实家目录。全套 974 测试 / 969 通过 / 5 平台跳过；客户端提示与生成 bundle 同步，设计 §1/§4/§5/§6/§8/§10/§16/§17、配置账本与 README 同步。两轮独立复核发现的迁移边界问题均已修复并补回归；本机桌面热重载已实际完成 `SOUL.md`/`IDENTITY.md`/日志迁入新目录，活动副本与备份 SHA-256 一致，最终版本重启后的 UI 验收仍由用户确认。

### 控制台重构（§18，追加在未发布工作树）

- **九入口三组、不再合并**：日常使用（总览 / 记忆 / 召回）、常驻设定（画像 / 身份 / SOUL / 律法）、管理（配置 / 审计）。页签支持方向键与 Home/End，首次进入才挂载、之后保持状态；页头从四枚常驻状态 Chip 收成**一枚全局摘要** + 刷新按钮，只有律法候选与 SOUL 提议带待办徽标。
- **共享数据层**：新增 `lib/client/store.js`，统一读取/分发 `overview`，刷新失败保留旧数据并标明；写成功后失效相关域并重取总览。配置写入被接受后防抖刷新摘要；有未保存草稿的画像/身份/SOUL 不被页头刷新覆盖。
- **总览改为工作台**：顺序为需留意 → 需你决定 → 最近入库 → 最近召回 → 运行详情；KPI、健康明细、用量、构成、手动维护收进默认折叠的运行详情，有告警时自动展开。最近召回统一显示 `records/chars` 等原始计数并局部标注；落盘失败优先读取显式 `persisted:false`（旧响应保留中文后缀兜底）。主题概览移到记忆页。
- **记忆三子视图 + 主从详情**：长期记忆列表/搜索显式 `scope:"memory"` 只返回 `event/pending`，分面同口径；新增精确 `topic` 筛选、窄屏可返回的主从详情、详情内就地错误/复制/来源展开，风险标记可见。新增只读 `hotList`「刚说过的话」子视图（工作区/时间/字面词过滤、分页倒序、排除 hidden、无任何写按钮）；「按主题」读总览主题并带精确主题+工作区跳回长期记忆。
- **常驻设定页内编辑**：画像/身份/SOUL 默认只读预览，点编辑进页内文本区，共用保存/放弃/重读状态机；未改动禁用保存，失败在编辑块内可见，截断禁回写，上限优先后端字段。SOUL 全屏层只保留差异对比与全部历史；历史与编辑入口分离，冲突强确认、回滚和提议操作保留，失败不再只显示在背后卡片。
- **律法三段与预算**：候选（采纳/忽略）、已生效（归档前原地二次确认）、已归档（默认折叠，唯一操作“重新作为候选”，再次采纳才生效）。显示 `ruleBudget`（上限/已用/常驻/生效/超出）及每条 active 是否实际常驻；`ruleRestore` 刷新 `lastActiveAt`，`staged` 过期计龄优先读它，恢复的老候选不会立刻被过期归档。
- **召回/配置/审计**：召回结果标明对应查询/工作区/条数/时间，输入变更保留旧结果并提示过期，显示投递诊断与单轮/会话预算；配置按任务分组，高级折叠按组独立，搜索命中强制展开并可定位聚焦，内核/模型危险操作原地两步确认，运行日志迁出；审计拆操作记录与运行日志，操作记录显示范围说明、按本地日期分组、常见 kind 中文化并保留原始码。
- **后端只读扩展与语义保护（API-01..10）**：`overview` 增加 `memoryStats`（仅未隐藏 event/pending）、`decisions`、`recentLearned`，`injection.recent` 与 `injections` 共用跨重启归一化 builder；`list/search` 支持 `scope`、`list.topic`、`hotList`、`recallPreview.diagnostics/budgets.sessionInjectMaxChars`；`profile.maxChars`、`soul.truncated/sourceChars`；反馈标注/清空显式 `persisted`。新增 `ruleArchive`/`ruleRestore`，律法四动作与通用通道拒绝带稳定 `code`；通用 `archive/restore/hide/sensitive/confirm/reject` 对律法/SOUL 只回 `use-rule-channel`/`use-soul-channel` 且不改记录（工具共用的 `ops.js` 语义不变）。不改 schema/存储版本/检索排序注入算法，不删数据、不加依赖。
- **设计合同与测试**：新增 §18（12 份设计文档），同步 DESIGN 索引与 §5/§14/§16/§17 的相关口径；重写/新增客户端行为测试覆盖九入口三组、共享失效、工作台折叠、记忆主从/热缓冲/主题、SOUL 页内编辑与冲突、律法恢复、召回/配置/审计，并由后端新增 API-01..10 回归测试。`lib/client.js` 已由 `build-client.mjs` 重建。

### 自动注入去重（2026-12-17，同一未发布工作树）

- **当前会话刚提炼出的记忆不再回灌**：`eligible()` 在自动注入路径中，除本会话 L0 外，也排除带 `sourceRange` 的本会话 L2（自动提炼的事件/未决）。来源仍可见期间不注入；`search` 的压缩 shadow 判定同时覆盖 L0 起止 seq 与 L2 `sourceRange` 两端，原对话被压缩后自动解禁，换新会话照常召回。手动 `memory_recall`、`owner` 管理视图和显式 `memory_remember` 工具写入不受影响。
- **已经写在近期对话里的旧便签不再重复带**：注入前仅用当前会话内存中保留的已完成回合（剔除已被压缩 shadow 的回合），对候选 L2 做保守规范化包含检查：助手回复或用户非提问陈述已完整包含的候选不注入；用户提问里的词不算答案已给出，候选多出新信息、少于 8 个字符或只是同主题时不拦。这类跳过不写入 `injectedIds`，不消耗会话预算，不删记录；D3 跨层折叠、预算、打分排序、配置键与存储 schema 均未改。
- **回归**：新增同会话 L0/L2 区分、新会话恢复、压缩解禁、旧便签去重、用户提问与新增信息不误拦等 3 条注入测试；原 R22 查询增强夹具改为记忆比上一轮原话多一条信息，避免依赖“复述当前会话”。设计 §3/§4/§5 同步；无客户端源码变化，不需要重建 bundle。

### 公开记忆评测适配（2026-12-17，同一未发布工作树）

- **新增 `tools/eval-longmemeval.mjs`**：读取官方清理版 LongMemEval-S，在内存里为每题建独立隔离池；把历史回合直接转成插件 `event` 记录（不运行提炼 LLM，不把 `has_answer` 写进记录），用真实本机 bge-m3 生成向量并调用插件实际 `createSearch.diagnose({purpose:'inject'})`。原始回合超过 1024 上下文时在读侧按 1000 字符切段、100 字符重叠，多段取最高余弦（报告明示，不等同线上提炼长度）；可选缓存只存向量与内容哈希，不存原文。可显式选题或按 7 类分层抽样（默认 14 题；`--limit 0` 全量），报告会话级召回/R@K 任一与全部/MRR、证据回合命中、无闸门纯余弦对照、三层失手归因、知识更新最新/旧证据、不可回答题注入；输出带数据哈希、模型/维度和 CPU/GPU 后端。**这是读侧基线，不是官方 QA 准确率**；不经过查询增强、时间窗、上下文去重、渲染和提炼压缩，不读写 DSH 用户库。
- **验证**：新增 `test/eval-longmemeval.test.mjs`（初版 6 条，后随评估底座扩为 9 条），用确定性假向量验证检索闸门、知识更新新旧证据、拒答、抽样、分块配置、缓存只存向量、断点续跑/残缺末行与缺向量报错；故意去掉闸门归因、改为取首条证据（非按日期最新）以及禁掉断点跳过已完成题均确认测试变红。真实本机 bge-m3 CPU 四题跨类别烟测（4/500；**只证明管线并暴露样例行为，不能代表总体准确率**）见 `bench-results/longmemeval-s-memory-smoke.json`：3 条有证据正例的会话与证据回合 top-5 均命中，但 multi-session 只覆盖 2/3 个证据会话、3 条正例皆注满 5 条；应拒答 `0862e8bf_abs` 仍返回 1 条无关记录。无产品代码、配置键、存储 schema 或客户端 bundle 变化；README 工具清单与 §5 评估口径同步。
- **GPU 实测与分层扩展（同一工具）**：预装运行时不带 GPU，评估用临时隔离的官方 Vulkan 后端（CUDA 13 包在首次前向崩溃，弃用；未改正式运行时）。同 4 题 GPU 56 秒、CPU 12 分 16 秒，命中记录与顺序一致、余弦最大差约 0.004。默认 7 类各 2 题的 GPU 分层 14 题（12 正例 + 2 拒答）显示：会话 R@1 58.3%、R@K 任一 66.7%、全部 58.3%、MRR 0.611、证据回合命中 58.3%、平均返回 3.00 条；4 条失手全部是证据最高余弦 0.470–0.522 被默认 0.55 闸门拦下；知识更新最新证据 2/2；两题应拒答却各注入 1 条无关记录。此样本只作方向性实测，不是全量准确率。另跳过公开数据中纯零宽 U+200B 占位 assistant 回包（无可索引内容，Vulkan 对其不返回向量），新增测试反证会红。报告 `bench-results/longmemeval-s-memory-gpu-smoke.json` 与 `longmemeval-s-memory-gpu-stratified14.json`。
- **全量 500 题读侧基线（同一工具、GPU Vulkan）**：`--checkpoint` 逐题落行；首次运行保存前 76 题后中断，续跑跳过已完成题并完成 500/500，报告 `bench-results/longmemeval-s-memory-gpu-full.json`（500 行全唯一）。470 有证据正例：会话 R@1 73.2% / R@K 任一 81.7% / 全部 49.8% / MRR 0.770 / 证据回合直接命中 57.2% / 平均返回 3.09 条；无闸门余弦任一 94.0% / 全部 67.9% / MRR 0.893。86 条证据会话未命中中 71 条低于 0.55 闸门、15 条排序截断；50 条正例零返回、36 条只返回非证据。知识更新 58/72 带最新证据、10 题仅旧证据、4 题皆无；30 题应拒答仅 13 题零返回，17 题误返 1–5 条。结论是读侧粗召回对单会话较强、多证据/time约束偏弱，同时闸门对正例偏紧、对拒答不够紧；这是召回基线，不是最终答案准确率，尚不据此调阈值。

### 读侧检索第一批优化（2026-12-17，同一未发布工作树）

- **保真余弦（默认）**：纯向量单路保留原始余弦强弱进入最终分，不再默认压成 `1/(rrfK+名次)`；`relevance:'rrf'` 与 `rrfFuse` 只作显式兼容回放。`rrfK` 键仍在但默认不参与评分；没有新增配置键。
- **时效只在明确意图时衰减**：`timeMode:'intent'` 下普通历史问题时间系数为 1，只有查询明确说“现在/目前/当前/最新/最近/还在/仍然/不再/更新/current/latest/now/still/changed…”等才按原年龄阶梯打折；证据/籍贯/entity/staged 系数仍生效。注入侧把未拼接近期文本的当轮问句作为 `intentQuery`，查询 embed 仍是原拼接文本，避免旧轮“现在”污染意图；`full`/`none` 仅显式回放或消融使用。
- **来源递减选名额**：最终前 K 条按 `diversityPenalty=0.9` 依来源选择，同一 `sessionId` 每已选中一条下一条分数乘 0.9；不是硬性每会话一条，高相关同会话多条仍可入选。缺失 `sessionId` 各自独立。默认候选池仍为 `candidateMultiplier=2`（前 10 条）：开发集试扩到 20/30/40 没有净收益，正式不改默认；时间窗请求仍保持原有优先顺序。闸门与 `soloCos=0.55` 未改，不新增模型或 LLM 重排。
- **评估底座与防刷分**：`eval-longmemeval.mjs` 增确定性分层 `--split`（500 题开发 350 / 保留 150，保留集冻结策略后只验一次）、追加式二进制 `--cache-bin`（key 哈希 + Float32 向量，不存正文）、精确候选 `--trace-out`（前 64 条 + `cosExact`）与仅评估进程的 `--retrieval-policy/--candidate-multiplier`；新增 `tools/eval-ablate.mjs` 复用真实排序纯函数离线比较，不能替代真实 `createSearch`。`cosine` 与维度防呆接受数值 typed array，直接支持缓存解出的 `Float32Array`，与普通数组同口径。
- **实测（真实 bge-m3，同数据/同闸门/无新模型）**：开发集 350 题（329 正例/21 拒答）真实重放旧→新：R@1 73.56%→78.72%、会话任一 81.76%→84.50%、全部 49.24%→55.02%、MRR 0.772→0.812、证据回合 57.45%→57.75%、平均注入 3.100 不变；知识更新最新 42→43、拒答误带 12→12。冻结策略后的保留集 150 题（141/9）：任一 81.56%→82.27%、全部 51.06%→56.74%、R@1 72.34%→77.30%、MRR 0.766→0.794、证据回合持平 56.74%；最新 16→18、仅旧 3→1；拒答误带 5→5。全量合并 500 题（470/30）：任一 81.70%→83.83%、全部 49.79%→55.53%、R@1 73.19%→78.30%、MRR 0.770→0.807、证据回合 57.23%→57.45%、平均注入 3.092 不变；最新 58→61、仅旧 10→8；拒答误带 17→17；过线后排序/截断失手 15→5，闸门拦下的 71 条不变。报告归档 `bench-results/longmemeval-s-memory-gpu-dev-baseline-replay.json`、`longmemeval-s-memory-gpu-dev-optimized.json`、`longmemeval-s-memory-gpu-holdout-optimized.json`、`longmemeval-s-memory-gpu-full-optimized.json`、`longmemeval-s-memory-dev-ablation.json`。旧的问题归因阈值仍未修（本轮刻意不调），读侧增益不等于端到端答题准确率；下一步换其他公开数据集/多轮来源独立复测，保持各自口径，不把分数相加。
- **验证与范围**：`eval-longmemeval` 原 6 条测试扩为 9 条（切分、二进制缓存含截断/损坏/正文不落盘/typed array、候选题迹线不落正文），另增 `test/eval-ablation.test.mjs` 1 条（离线基线逐项复现真实评估）；`rank.test.mjs`、`search.test.mjs` 增保真时效、来源递减、typed array 与 legacy 回放回归。故意破坏时效意图分支、来源递减、切分盐值与 typed 余弦均确认测试变红。无客户端源码/生成 bundle 变化；设计 §4/§5/§6/§10 同步。

### 隐私、遗忘与检索边界（D3 / D5 / D6）

- **`semanticSearch.enabled=false` 真正零自动调用**：接线层不调用 `load()`、活动路由为空、L0 与提炼都不写向量；HTTP / 内置 / 路由模块层同样在自动入口检查 `enabled`（第二道防线）。记忆页「测试连接」是唯一显式例外：按配置保留 lane 供 `probe()` 只发一条固定短文本，用户不点就零调用、零网络。
- **`disabledWorkspaces` 管住旧记忆**：`lib/access.js` 的 `eligible()`（owner 视图放行之后）与 `canAccess()` 都用 `isWorkspaceDisabled` 排除停用区旧记录，自动召回、注入、工具检索（含按 id 直达）全部不再命中；管理页仍可查看、恢复。整理层跳过停用区的律法候选 / 刷新 / 自动归档；律法去重按 `workspaceId` 分桶。
- **linked worktree 隐私路由**：`lib/workspace.js` 在 linked worktree 的 `worktreeRoot` 命中 `privateWorkspaces` 时用 `worktreeRoot` 作 workspace id，新写入的 L0 与提炼记录走隐私路由（只由内置推理出向量）；旧记录不自动迁移、不重写、不重嵌（不自动改写用户数据）。
- **`memory_recall` 默认退化（D6）**：自动注入保持纯向量；手动 `memory_recall` 在向量不可用时默认退化为字面子串检索并标注「字面结果，不是语义结果」；`memory_forget({query})` 候选同样退化并标注。
- 隐私口径写清（D3）：`privateWorkspaces` 只承诺正文不进外部 embedding、不跨工作区召回 / 注入；提炼原文与概览事件仍会发给当前或选定的 LLM（可为云端）。

### 写路径数据安全与并发

- **重复投递幂等**：`handleTurn` 按 `sessionId + turn` 在飞占位；已有 L0 终态（`digested` / `hidden` / `deadLettered`）直接跳过，不重写 L0、不重登记、不再问模型；未消化副本复用既有 L0 只补登记。L0 先落盘、outbox 登记成功后才 `hotbuffer.checkFuse`（`writeTurn` 不再自行触发）。
- **`markDigested` 失败不静默**：`hotbuffer.markDigested` 返回 `{ ok, failed[] }`；失败时批次退回 `markDeferred`（不涨重试、不进死信、不删批次答卷与 L0、记审计 `extract-digest-mark-failed`），重试走 `batchAlreadyDone` 只补标与收尾、不重复询问模型。
- **热重建代际隔离**：提炼加代际栅栏（`fenceGeneration` / `isFenced()`）；`extractor.dispose()` 变 async，最多等 1.5 秒让在飞批次安静，超时 `abort()` 并置栅栏；旧一代在调用 LLM、落盘、写审计前后复查，迟到答复丢弃不改新代状态。`createCleanup` 等提取器、在飞回合与周期清扫都退出后再关存储；cleanup 的 sweep / maintenance 在运行期触发重嵌入器 `kick()` 自补缺向量。
- **与 hard forget 竞态回滚**：落盘临界区（`withMemoryWrite`）内复查 outbox / L0 hidden / 隐藏区间，本批已被覆盖时回滚**本次刚新建**的记录并放弃批次（`rollbackMemoryRecord` / `abortForgottenBatch`）；死信联动由 `reconcile` 给缺标的 L0 回填 `deadLettered`。
- **配置类错误口径统一**：`UNKNOWN_MODEL` / `MISSING_CREDENTIAL` / `MODEL_METADATA_UNAVAILABLE` 不论来自配置路由、会话路由还是默认路由，都走 `markDeferred`（不烧重试、不进死信、L0 不标 deadLettered）；`parseLlmRoute` 规范化 `/` 两侧空白、按最长前缀消歧、缺 model 报错。

### 人格 / SOUL / 画像 / 身份卡

- **SOUL 冲突确认（D9）**：SOUL 提议带 `soulBaseHash` 基线；采纳前刷新并比对当前 SOUL，不一致返回 `{ ok:false, code:'soul-conflict', mode, reason, error }`；旧提议没有基线时 `replace` 一律先拦（`reason:'no-baseline'`），`append` 可刷新后直接追回。必须用户再次确认（`force:true`）才覆盖；客户端显示冲突确认条，取消不发送、确认后带 `force:true`。
- `soulSave` / `profileSave` 拒绝非字符串 `content`；画像保存经 `resolveFileTarget` 跟随符号链接并带 `commitRev` 栅栏，避免跨保存覆盖新内容。
- `identity` 大文件有界读取（注入的 `readText` 始终生效）；`text` 注入 / 密钥 / 模型检测归一化（含 bidi、软连字符、NFKC 类混淆），`verify-anchors` 读到原文才放行；动态子代理判据统一；身份卡空态文案改为「AI 助手自己的名字」；`soulproposal` 隐藏提议不参与去重；`soulreview` 永久保留最新一条 `soul-review-run` 的审计口径同步。客户端 bundle 已随 §18 控制台重构重建，最新实测字节见 [STATUS.md](STATUS.md)。

### API、工具与防护

- `/neural-mind/api` 请求体上限 64KiB → 256KiB：先按 `Content-Length` 预检，分块累计超限同样拒；超限不清空后继续读、不 `destroy` 连接，改为丢弃缓冲并 `resume()` 排空后返回 400（内存有界、客户端能收到 400）。`profileSave` 2 万汉字（约 60KB）合法载荷可完整保存。
- 隐藏记忆 / 隐藏 L0 不泄露：`detail` 对 hidden 返回「记忆不存在」，`observe` 摘要对 hidden 为空，`memory_remember` 查重不再泄露隐藏项的存在与 id；`reject` 拒绝 `entity:'soul'` 与 `kind:'rule'`。
- `memory_forget` / `soul_propose` 输出补注入包裹头（防外部内容伪装工具结果）；`memory_recall` 退化标注只出现在字面回退结果中。

### 导出、整理与运行时加固

- `tools/export-hidden-ranges.mjs`：合并旧目标清单、坏旧行拒绝覆盖、无新增不重写；旧文件原子备份 `.bak`，临时文件 + 读回校验后 rename；`hiddenRangeOf` 兼容 `memories.sourceRange` 与 hotbuffer 顶层 `startSeq` / `endSeq`。
- 整理：主题概览「近期事件」按 `eventTime` 排序后取最近 N 条（不再依赖存储迭代顺序）；停用工作区跳过；律法去重按工作区隔离。
- 运行时 / 下载：解包 tar 限制条目数与总字节（默认 50,000 条 / 256MB），路径拒绝 `.. `、尾随点 / 空格、盘符 / UNC / 混合分隔符；gzip 解压带输出上限；内核安装锁改为原子目录锁 `.installing.guard` + 心跳 + 过期接管；模型下载 store 级 `inflight` 在首个 await 前占位，防同进程并发下载。

### 文档与门禁

- 决策记录统一迁入 `docs/decisions/`（日期开头，不占 § 编号），旧 `docs/decisions-*.md` 删除；`docs/decisions/2026-12-16-review-and-repair-decisions.md` 记录 D1–D10。
- `AGENTS.md` 重写为更短、可核对的指引；`README.md`、`STATUS.md`、设计合同（§3 写路径 / §4 注入 / §5 检索 / §8 宿主接缝 / §10 配置账本 / §14 可观测性 / §16 整理）同步本次行为；旧 STATUS 快照迁 `docs/legacy/status-history-2026-11.md`。
- `check-design`：基线改为 main 可达的已发布提交 `d391ba0`，拒绝非祖先基线；`--history --strict` 在干净克隆 / 当前 HEAD 退出 0。`check-config-ledger` 增配置描述人工同步说明与测试声明数核对；`check-code-vs-docs` 适配画像原子写跟随符号链接与静态文本新约束。
- `release-matrix` 默认**只读比对** `bench-results/artifacts/SHA256SUMS`（缺行 / 哈希不一致失败），仅显式 `--update-sums` 才写；`check-host-compat` 适配当前宿主实机路径与声明。
- `package.json` 的 `prepack` 改为 `node tools/build-client.mjs --check`（打包不再改写受控 bundle，源码过期就失败）；新增 `tools/run-unit-tests.mjs` 与 `npm run test:unit:files`（逐个测试文件独立子进程跑，先只读校验 bundle，失败报告卡在哪个文件）。
- `tools/e2e-conversation.mjs` 两处恒真 `record(..., true, ...)` 改为读回 profile patch / dump-config 的真实断言（`profile-patch-written`、`default-smoke-batch-override`）。
- 新增回归测试：`test/write-path-review-fixes.test.mjs`（6 条：默认路由配置错误 deferred、热重建在飞隔离、markDigested 失败重试不重复问模型、重复回合幂等、enabled=false 显式探针例外、enabled=false 写入零向量）、`test/api-security.test.mjs`（4 条：Origin/Host 同源、方法 / 头检查、有界请求体、2 万汉字合法保存）、`test/overview-llm-route.test.mjs`（3 条：llm.overview boot 级路由 / 配错 / provider 缺席）、`test/client-soul-conflict.test.mjs`（2 条：replace / append 冲突确认与 force）、`test/persona-review-fixes.test.mjs`、`test/api-review-fixes.test.mjs`、`test/tools-review-fixes.test.mjs`、`test/client-cleanup.test.mjs`、`test/curate-golden.test.mjs` 等。

### 明确未做 / 未复验

- 界面改版（D7）暂缓，只做了 D9 冲突确认所需的最小客户端改动。
- **未新增真实宿主子代理委派 E2E**：`delegationDepth` / 子代理静态层可见性目前由 `test/subagent-static.test.mjs` 等单测与静态约束覆盖，未在本轮驱动真实宿主委派子代理做端到端断言。
- 本轮已在本机 live 宿主 **DSH Desktop 0.3.0-rc.2（build `7196f87a0274`，隔离临时 `DSH_HOME`）** 重跑：`tools/e2e-conversation.mjs` **26/26 PASS**、`--default-smoke` **28/28 PASS**、`tools/default-extract-smoke.mjs`（N1，本轮 `npm pack` 临时候选包）**PASS**、`tools/upgrade-smoke.mjs`（同候选包，§16.14 清库契约）**PASS**；`check-host-compat`（live asar ③ 51/51、④ 声明通过、② 源码抽取对照跳过）与 `check-session-shapes`（10/10）也通过。**未重跑** `tools/release-matrix.mjs` 与 `npm run verify:release`：版本号仍为 0.1.2，新打包字节与 `SHA256SUMS` 已登记的 0.1.2 不同，矩阵默认只读比对会按设计失败且不得覆盖已发布校验和；发版前需先升版本并按 AGENTS 显式登记、跑完整矩阵。真实宿主下的热重建 / 真端点（云端 LLM 或真实 embedding）冒烟仍未验证。
- 符号链接相关测试在本机因未开开发者模式而跳过（4 项），sidecar POSIX 看门狗 1 项跳过；共 5 项 skip 不是失败。
- 已本地提交到 `main`；未 push、未打 tag、未创建 GitHub Release；版本号与已发布校验和未改。

## 0.1.2（2026-12-09）/ 身份卡与子代理可见性

- 新增「身份卡」层（§17）：`$DSH_HOME/IDENTITY.md`（`identityFile` 可改）放 agent 这一侧的称呼事实（名字 / 外号 / 自称），作为宿主层 `memory:identity` 段（order 405，SOUL 之前）每轮固定注入。用户手写、agent 只读；空文件即关闭；不做版本历史，也没有写入工具。
- 保存过密钥 / 注入特征 / 长度三关，原子写 + 内存镜像 + 提交栅栏（读盘跨保存不覆盖新内容）；超长注入截断并标记；直接手改文件是受支持入口、绕过三关（与 SOUL / 画像同一边界）。新增配置 `identityFile` / `identityMaxChars`（默认 2000）/ `identityPollSeconds`（默认 5）。
- 新增子代理静态层可见性（§4.6）：`subagentStaticSections` 三选一 `rules-only` / `same-mind`（默认）/ `all`，按会话来源过滤四个静态层段。**行为变更**：默认 `same-mind` 下，子代理的**新装配段**只含行为律法与 SOUL，画像与身份卡不自动注入。**边界**：这是默认可见性、不是访问控制；fork seed / 已有会话 / 已提交的 `system` / `message` 不追溯（fork seed 是 DSH 上游问题），子代理有文件 / 网络能力时仍可自行读 `$DSH_HOME/IDENTITY.md`、调本机 API（无 `Origin` 的非浏览器调用放行）。`all` 会把画像与身份卡也给子代理，是明示的隐私取舍；`complete: true` 人设照旧压掉所有插件段（含行为律法）。
- 复核收口（2026-12-07）：身份卡读写跟随符号链接（不把链接替换成普通文件）；外部手改的变更判定按归一化文本（只换行尾不算变更）；`identitySave` 拒绝非法 `identityFile`、非字符串 `content` 与源文件超过 20,000 字符；`identityMaxChars` 限定 1–20000；配置了非空路径却缺文件时留 `identity-file-missing`；子代理判据在 `origin` 缺失时补 `delegationDepth > 0`，判断不了时 fail-open。
- 记忆页新增「身份」页签（画像与 SOUL 之间）；配置页新增 identity 组与注入组的子代理可见性下拉；`lib/client.js` 重建（514,236 字节）。
- 文档与门禁：新增 §17 并更新 §4.6 / §10（顶层 71 项、volatile 41 项）/ §8 / DESIGN 索引；`check-code-vs-docs` 的页签检查补到 9 项、§4.1 画像 provider 正则适配带 `context` 的函数；README / AGENTS / STATUS 同步。
- 发布：tag `v0.1.2`；tarball `neural-mind-0.1.2.tgz` 666,725 B / 111 文件，sha256 `E6C24E926F6B6176CE2FBF771A32F4185BBFAE6FF3ABD5173738A807D6FE4912`（登记在 `bench-results/artifacts/SHA256SUMS`；GitHub Release / asset 未创建）。

## 0.1.1（2026-12-06）/ 模型可配与失败语义收口

- 新增 `llm.extract` / `llm.overview` 两项配置（值形如 `provider/model`），在记忆页「配置 → 提炼与概览模型」组里用下拉选，候选来自 DSH 已注册的 provider 与模型（新接口 `llm.listProviders()` + `listModels()`，经 `/neural-mind/api` 的 `llmModels` 只读动作透出）。留空 = 维持原行为：提炼跟随当前会话的模型，概览跟随 DSH 默认模型。
- **配置优先且独占**：配了就不再走会话请求头 / `agentDefaultModel`。配了但不可用时**直接失败、不回退**——格式不对、provider 不在，以及调用时发现的模型名不存在 / 凭据没配等配置类错误都算：提炼批次留在 pending（不标死信、不烧重试额度，审计 `extract-llm-route-unavailable`），主题概览这批跳过并保留旧版（审计 `curation-overview-skipped` 写明原因）。
- 解析与判定收在 `lib/llmroute.js`（纯函数）；两轮提炼复用批次开始时解析出的同一路由，第二轮不重新解析。
- 门禁同步：`check-seams ⑨` 允许宿主 string 字段使用新的 `llmRoute` 编辑器（写回值仍是 `provider/model` 字符串），并进一步要求它只出现在 `llm.*`；§10 账本 66 → 67 项、volatile 35 → 37 项。

### 收口（review 后）

- **配置类错误不再烧重试**：`llm.stream` 的 `finish.failure.code` 保留到抛出的错误上；`UNKNOWN_MODEL` / `MISSING_CREDENTIAL` / `MODEL_METADATA_UNAVAILABLE` 由 `outbox.markDeferred` 把批次退回 pending——只改状态、不涨 `retries`、不打死亡证明（死信会连 L0 一起清掉）。超时 / 限流 / 5xx 才走重试额度。
- **解析不切错 provider**：`parseLlmRoute` 接已注册 provider 列表、按最长前缀消歧，provider id 自带 `/` 也能解析；拿不到清单时退回第一个 `/`。
- **清单与下拉**：`llmModels` 并行拉取多个 provider（单个 4s 超时，失败只废那一条）；下拉对“部分 provider 拉取失败”点名提示；提炼 / 概览两个下拉共享一次请求（in-flight 去重 + 成功缓存 60s，失败不缓存）；`llm` 组默认展开；只读态的回退区只渲染文本，不再摆一个改了不生效的输入框。
- **隐私披露**：字段说明写明“提炼时对话原文会发送给所选模型”“概览会读取已整理的事件”，与 `privateWorkspaces` 只管 embedding 的边界区分开。
- 文档口径：README 的“不标死信”限定为配置类问题；§16.8.6 的“下次重试”改成实际语义（失败的那批 topic 不自动补做，除再有新事件）；§3.2 / §6 补 `markDeferred` 与错误码分类。

## 0.1.0（2026-12-05）/ 首个公开版本：事件模型与整理层（§16）

这一版把“记忆怎么存、怎么整理、怎么呈现”整个换了一层。**最需要先知道：升级会清库，旧记忆不迁移。**

### 升级前必读

- **存储域升 v5，按 §16.14 清库**：`storages/memory` / `memory_extract` 原样保留但不读、不搬；新库从空开始（`global.onboardedAt` 重新记）。旧记录留在旧目录，想留证据可先跑 `tools/export-hidden-ranges.mjs`。
- 旧域不迁移后，界面语言与工作区列表会重新认识一遍，这是预期行为，不是丢数据。
- embedding（外部端点 / 内置模型）配好即用，不用重配；没有向量仍然不召回。

### 事件模型

- 事件成为唯一检索单元：写入侧只落 `kind:'event'`（带 `topic` / `points` / `ruleHints` / `sourceRange`）与 `kind:'pending'`；`facts` / `lessons` / `episode` / `relations` / `temporal` 全部退场，记忆页与注入行按事件渲染（正文 + topic + 时间）。
- 未决单独成段：渲染不带 id / 时间；读时抑制已被结论事件关掉、但整理还没跑到的未决（只影响这次渲染，不写库）；staged 未决不冒充用户的开放问题。
- 行为律法独立成第 8 个「律法」页签：候选需用户确认才生效；生效后作为常驻段（段序 430，预算 `curation.ruleBudgetChars` 默认 600 字）每轮注入；活动时间记 `lastActiveAt`，不再为律法写 evidence，也不进检索语料。

### 整理层

- 新增 `lib/curate*.js`，按水位后台整理事件——topic 归并（改名可回退）、未决判定（同工作区 + 同 topic + 更晚 + 结论词 + 字面交集；2×`idleDays` 超期归档）、行为律法候选（同一 hint 出现 ≥2 次）、主题概览（模型写，缓存在 `neural_mind_digest`；域不可用只跳概览，本地步骤照常）。
- 总览卡显示主题概览（topic / 概览 / 活跃事件数，最多 8 个）；注入仍是事件级，不做 topic 聚合。
- 注入漏斗计数补齐：`inject.candidates` / `gateDropped` / `budgetDropped` / `events` / `pendings` 与律法段 `ruleChars` / `ruleOverflow`；计数键 `curate.overviewCalls` 与文档对齐。

### 收口

- 跨工作区未决判定带 `workspaceId`；`memory_remember` 只认 `event/pending`（`rule` 兜底成事件）；整理层单条写与用户确认共用 `withMemoryWrite`；两轮提炼崩溃按已保存答卷补齐第 3 件。
- topic 键收成一份（整理层 / 未决判定 / digest 共用）；证据追加收成 `rank.appendReinforce`；整理开关只判一处（关掉时「立即归并」如实回 `curation-disabled`）；删写路径死分支与客户端死迁移卡。
- **宿主基线 DSH Desktop 0.2.3-alpha.2**（build `ffe65ce6c62e`）：`check:host` 51/51（9 条 `ui-*` 按压缩产物重写，§8.2）、`check:shapes` 10/10、E2E 26/26、`upgrade-smoke` 与 `release-matrix` PASS。
- `upgrade-smoke` 按清库契约：旧域不迁移且整树保留、新版能写入并召回；候选默认改为 `npm pack` 当前仓库。
- 单测 727 / 通过 724 / 跳过 3；配置账本、接缝、设计、ops、conform 全绿；设计历史门禁漂移 0。
