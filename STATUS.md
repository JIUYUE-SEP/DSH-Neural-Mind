# neural-mind 当前状态

> **本文是当前状态的唯一事实来源**（覆写式：发布 / 验证 / 里程碑后重写；历史快照不留在本文件）。
> 最后更新：2026-12-18（在既有工作树上完成 rc4 兼容核验与正式声明，并修正真实宿主 E2E/烟测驱动的数据目录隔离；本轮收尾时尚未提交 / push / 打 tag / 发版）
> 现行文档：[README](README.md) · [DESIGN](DESIGN.md) · [NEXT_STEPS](NEXT_STEPS.md) · [CHANGELOG](CHANGELOG.md) · [决策记录](docs/decisions/) · [历史冻结](docs/legacy/README.md)
> 发布物校验和：`bench-results/artifacts/SHA256SUMS`。

## 版本与发布状态

| 项 | 值 |
|---|---|
| 仓库 | `JIUYUE-SEP/DSH-Neural-Mind`（public，MIT License；2026-11-10 由 `neural-mind` 改名，旧名自动重定向） |
| 最新已发布 | **0.1.2**（2026-12-09，附注 tag `v0.1.2` 指向 `d391ba0`；GitHub Release 未创建、asset 未上传；SHA256SUMS 已登记 `neural-mind-0.1.2.tgz` 的哈希） |
| 工作树 | 以 0.1.2 为基线叠加 **2026-12-16 复审全修（已提交）+ 控制台重构 §18、独立数据目录与 rc4 适配（本轮收尾待提交、未发布）**；是否发版由用户另行决定 |
| 发布方式 | git tag + GitHub Release，**不发 npm**；asset = 候选 tarball |

## 一句话

给 DSH 加一个**长期记忆池**：自动记住、自动想起、可显式记住 / 回忆 / 忘掉，并带 SOUL 人格层、用户画像与身份卡。产品优先级：①自己长期用的记忆与人格层可靠、省心；②工程与文档方法论的示范。

## 现在能做什么

- 回合结束后原文进 L0 热缓冲（秒级可检索），后台两轮提炼成事件（`event`）/ 未决（`pending`）/ 行为律法候选；普通事件与未决直接 `active` 参与检索注入，**行为律法候选与 SOUL 提议必须用户在「律法」/「SOUL」页确认后才生效**（D4）；细节留在原文、按 `sessionId + sourceRange` 回溯；
- 每轮 step 1 检索并注入相关事件；**自动注入是纯向量单路，没有可用向量就不召回**；手动 `memory_recall`（及 `memory_forget` 的 query 候选）在向量路不可用时自动退化为字面子串匹配并明确标注"字面结果，不是语义结果"（D6）；不配向量仍可记录、管理、按 id / 时间窗 / 字面查；
- 向量后端可单配或并存：HTTP 端点（OpenAI 兼容）或进程内内置推理（`localModelPath`）。**并存时公开工作区外部优先、失败回落内置并写两套向量；隐私工作区只走内置**；`semanticSearch.enabled=false` 时不加载模型、不调用端点、不写向量，仅记忆页显式「测试连接」探针例外；
- 工具 `memory_remember` / `memory_recall` / `memory_forget` / `soul_propose`；
- 身份卡：`$DSH_HOME/IDENTITY.md` 放名字 / 外号 / 自称，每轮固定注入；用户手写、agent 只读；记忆页「身份」页签；
- 子代理静态层可见性 `subagentStaticSections`（默认 `same-mind`：律法 + SOUL；画像与身份卡默认不自动注入子代理的**新装配段**）。这是默认可见性、**不是访问控制**：fork seed / 已有会话 / 已提交的 system/message 不追溯，子代理有文件 / 网络能力时仍可读 `$DSH_HOME/IDENTITY.md`、调本机 API（API 无 `Origin` 也放行）；
- 主侧栏「记忆」→ 9 个一级入口按三组排列且不合并：日常（总览 / 记忆 / 召回）、常驻设定（画像 / 身份 / SOUL / 律法）、管理（配置 / 审计）；总览是工作台（需留意 → 需你决定 → 最近入库 → 最近召回 → 运行详情默认折叠，有告警自动展开），记忆分长期记忆 / 只读热缓冲 / 按主题，常驻三页页内编辑，律法分候选 / 已生效 / 已归档并可恢复为候选，运行日志移到审计；页头只留一枚全局状态摘要，写成功后共享 store 自动刷新摘要与待办徽标；
- 自动注入去重（2026-12-17）：本会话刚提炼出的事件/未决在来源仍可见期间不回灌，来源被压缩 shadow 后可重新注入，换新会话或手动 `memory_recall` 照常；旧会话便签若已完整出现在近期可见的助手回复或用户非提问陈述里也不重复带（提问中的词不算已回答，多出新信息不拦；只看仍保留且未被压缩的已完成回合）。工具显式 `memory_remember` 写入不受同会话 L2 排除影响；阈值、预算、D3 与排序未改；
- 公开记忆评测适配（2026-12-17）：`tools/eval-longmemeval.mjs` 读官方 LongMemEval-S 清理版，在隔离内存池把原始回合直索，用真实 bge-m3 跑插件检索/闸门并分项报告；默认分层 14 题、`--limit 0` 全量、`--checkpoint` 逐题 JSONL 断点、`--cache` 只存向量；这是**读侧基线**，不含提炼/回答模型，不是官方 QA 分数。真实 CPU 四题烟测（报告 `bench-results/longmemeval-s-memory-smoke.json`）：3 正例 top-5 全命中、multi-session 只覆盖 2/3 证据会话、平均注满 5/5 条、拒答零命中 0/1。**GPU Vulkan 复跑**：预装运行时只带 CPU，临时隔离加载官方 Vulkan 包+临时 CUDA 包尝试（CUDA 在首次前向崩溃，弃用）；Vulkan 在 GPU 上复跑同 4 题 56 秒（CPU 12 分 16 秒），命中记录/顺序与汇总指标完全一致，余弦最大差约 0.004，报告 `bench-results/longmemeval-s-memory-gpu-smoke.json`。扩到 7 类各 2 题 GPU 分层 14 题（报告 `longmemeval-s-memory-gpu-stratified14.json`）：12 条正例会话 R@1 58.3%、R@K 任一 66.7%、全部 58.3%、MRR 0.611、证据回合命中 58.3%、平均返回 3.00 条；无闸门纯余弦任一 83.3%/全部75.0%/均5条，4 条失手全因证据最高余弦低于 0.55 闸门（最高仅 0.470–0.522），无过线被排序截断；知识更新 2/2 带最新证据、0 旧证据；应拒答 2/2 都注入了 1 条无关记录（零命中 0%）。原始回合超 1024 上下文按 1000 字符切段，U+200B 等纯占位回包不建库；**全量 500/500 题 GPU 读侧基线已完成**（`bench-results/longmemeval-s-memory-gpu-full.json`，931,541 字节、500 行 question_id 全唯一；同数据 SHA-256 `d6f21ea9…`，后端 `gpu`，断点续跑跳过前 76 题），其中470 有证据正例：会话 R@1 **73.2%**、R@K 任一 **81.7%**、R@K 全部 **49.8%**、MRR **0.770**、证据回合直接命中 **57.2%**、平均返回 **3.09** 条；无闸门纯余弦对照任一 **94.0%**/全部 **67.9%**/MRR **0.893**/均 5.00 条。86 条正例未命中证据会话：71 条证据最高余弦 `<0.55` 过不了闸门（0.418–0.550），15 条过线但被排序/截断；50 条零返回、36 条返回非证据记忆（正例中共 420/470 有返回）。知识更新 72 题：最新证据进结果 58、**仅命中旧证据 10**、新旧皆未命中4；应拒答 30 题：零返回仅 **13（43.3%）**，17 题返回无关记忆（1–5 条，最高余弦 0.553–0.784）。分项见报告；这只量读侧粗召回，不等于最终答案准确率，也尚未据此调阈值；
- 隐私（D3 口径）：`privateWorkspaces` 只保证**正文不进入外部 embedding 端点**且**不跨工作区召回 / 注入**；**不保证内容不进 LLM**——提炼会把对话原文、主题概览会把已整理事件发给当前会话模型或 `llm.extract` / `llm.overview` 选定的模型（可为云端）。敏感标记默认不自动产生（填 `sensitiveKeywords` 可启用初筛），打开 `sensitiveNoCross` 并手动标记后不跨 workspace 注入；密钥形态拒收；
- 停用工作区（D5）：`disabledWorkspaces` 命中后不写、不提炼、不召回、不注入；**已有旧记忆也全局不再参与自动召回 / 注入 / 工具检索（含按 id 直达）**，整理层不再为其生成或刷新律法候选；记忆页管理视图仍可查看与恢复；
- 使用观测：注入 / 跳过 / 提炼 / 召回计数与注入质量元数据按天落盘（独立域 `neural_mind_usage`），只记录、不改变注入结果；
- SOUL 周回顾锚点：`lastReviewTs` 从 `audit` 表最新一条 `soul-review-run` 读取（不写 `global`、不加 schema 字段）；`audit.prune()` 超 2000 条时永久保留最新一条该记录。
- 插件独立数据目录（2026-12-17，未发布工作树）：新增 `lib/data-home.js` 与高级配置 `dataDir`（默认空 = `~/.dsh-neural-mind`；支持 `~/…`/绝对路径；非法值回退并告警；`legacy` 或 `~/.dsh` 仅在首次迁移前主动选旧布局，不是迁移后自动回滚）。模型/推理内核/日志/SOUL/身份卡/隐藏区间原生读新路径，四个 storageDomain 因宿主固定位置以无需管理员权限的目录联接/符号链接落到新目录；程序仍由 DSH 装进 profile。首次启动在 logger 与开存储前准备：同卷临时件复制 + 逐文件 SHA-256 校验 + 原子改名，旧原件进 `.migration-backup/<UTC>/` 并切链接；写前持久保守意图，`.neural-mind-home.json` 保存所有权、活动文件与待备份目录。失败/冲突逐项回退并跨重启持续重试；外链不搬、别名判同、无关非空目录拒绝、旧链接保留、备份失败持续重试。最终状态不可持久化时禁止区间加载 fail-closed（`forceBlockedReason`）；默认单测落进程专属沙箱。新增 `data-home.test.mjs` 23 条（含故障注入、多次改目录、切回旧主目录）及运行时隔离/真实启动分支 41 条。本机桌面热重载已于 13:47:10 实际完成 SOUL/身份卡/旧日志迁入独立目录，日志记录迁移清单，活动 SOUL/IDENTITY SHA-256 与备份一致；最终版本重启后的 UI 验收待用户确认。
- 读侧检索第一批优化（2026-12-17，未发布工作树）：默认排序保真原始余弦进入最终分，`timeMode:'intent'` 只在明确现在/最新/更新等意图时按原阶梯做时间衰减，最终名额按同 `sessionId` 每条已选后乘 `0.9` 递减；不硬禁同会话多条，不改 `soloCos=0.55` 或 `vectorMinScore=0.2`，不新增模型/配置键，`candidateMultiplier` 维持2（开发集试扩20/30/40无净收益）。评估工具增分层 `--split dev|holdout`（350/150）、紧凑二进制 `--cache-bin`（Float32向量不含正文）、精确 `--trace-out` 与 `--retrieval-policy` 消融覆盖，新增 `tools/eval-ablate.mjs`；typed array 可直接进入余弦/维度防呆。真实重跑（bge-m3、隔离 Vulkan GPU）开发集旧→新：任一81.76%→84.50%、全部49.24%→55.02%、MRR0.772→0.812、证据回合57.45%→57.75%、拒答误带12→12；冻结策略后保留集单次实测：任一81.56%→82.27%、全部51.06%→56.74%、MRR0.766→0.794、证据回合56.74%持平、仅旧证据3→1、拒答误带5→5。全量合并500题：任一81.70%→83.83%、全部49.79%→55.53%、MRR0.770→0.807、证据回合57.23%→57.45%，闸门拦下71条不变、排序/截断失手15→5，拒答误带17/30不变；读侧非端到端分数，保留集来自已看过的同一数据集，仍须换独立数据复测。报告见 `bench-results/longmemeval-s-memory-gpu-{dev-baseline-replay,dev-optimized,holdout-optimized,full-optimized}.json` 与 `longmemeval-s-memory-dev-ablation.json`。

## 质量现状

**本轮验证：2026-12-18 工作树（在已提交的复审全修 `c6f16e2` 之上，含前一日数据目录与界面改动、本日 rc4 兼容核验与测试隔离修正；本轮收尾时尚未提交 / push / 打 tag / 发布，0.1.2 仍是最近已发布版本）**。以下为本机 Windows / 工作区内置 Node v24.22.3 的实测结果。

| 项目 | 2026-12-18 工作树实测（rc4 兼容核验） |
|---|---|
| 单测 | **974 测试 / 969 通过 / 0 失败 / 5 跳过**（78 个测试文件；按 `npm test` 同等的默认逐文件隔离方式执行；含新增共享 store 直测、测试自审补强、边界补测、自动注入去重、LongMemEval 评估底座与读侧排序/分散回归、独立数据目录迁移与回退） |
| `check:ledger` | §10 配置账本**键名**顶层 72/72、子项合计 39/39、零差异（7 个展开块；`[未实现]` 标注 0；README 声明的 974 项与 `test/` 中 974 个 `test()` 声明一致；门禁只比键名，不校验默认值 / 类型 / 语义） |
| `check:seams` | 12 项（volatile 41 双侧闭合 = 配置卡 39 + SOUL 2；bundle 654,756 字节 / 13,262 行 / 578,926 字符，`build-client --check` 最新） |
| `check:design` | 12 份设计文档 / 索引 13 行 / 代码归属 94 条，日常 P0 全部通过（新增 §18 合同；`--history --strict` 仅检查已提交历史，工作树改动待提交后再跑） |
| `check:ops` | 0 份定稿计划 / 当前操作 0（上限 1）/ 排队 0 / 完成登记 0 |
| `check:conform` | 39 条静态文本约束 / 0 未满足（字面缺失/取值 17 · 字面存在/顺序 22；只证明源码文本 / 默认值，不证明运行时行为） |
| `check:host` | 2026-12-18 在运行中的 **0.3.0-rc.4 / build `63fc956a03bd`**（内置 Node 24.22.3 / pnpm 11.28.5）live asar 复跑：③ 接缝断言 **51/51**、④ 插件声明校验通过（`dsh.client.inject` 3 个包与 `dsh.bundle.patch` 均存在）；② 源码抽取对照跳过（旧抽取物不在工作目录）。官方升级指南与实时服务/事件契约已人工对照，见 §8 补记；结论：兼容 |
| `check:shapes` | 在 rc4 live 宿主包上复跑 **10/10** 通过（Session 仍写 V4；插件注入消息来源保留 `plugin:neural-mind`；工具读写形状通过） |
| rc4 运行态 | 插件管理器报告 `include:neural-mind` 已启用且 `fiberPhase: active`，bundle 来源为本仓库链接版；桌面实机截图可见主侧栏「记忆」入口。真实宿主工具调用被执行（当前工作区按配置停用，返回停用提示而非报错）；使用观测文件更新并记录 `skip.workspace-disabled` 与 `recall.calls`。这证明入口、注册与调用链已加载，不代替用户逐页点击验收 |
| E2E / 冒烟 / 发版矩阵 | 2026-12-18 在 **rc4** 上修复驱动后复跑 `e2e-conversation`（共享环境隔离到临时 `DSH_HOME` 与 `NEURAL_MIND_HOME`，本地 mock LLM + 字面 embedding 替身）：普通模式走默认独立主目录，**26/26 PASS**，仅 1 条临时记忆；`--default-smoke` 显式 `dataDir=legacy` 在临时 `DSH_HOME` 预置 SOUL，**28/28 PASS**，SOUL 段与写回均生效。两种模式 run1/run2 退出 0、Session V4 无格式错误、插件 stderr 为空。`default-extract-smoke` / `upgrade-smoke` 也补了环境隔离并通过语法检查，但本轮**未运行**；`release-matrix` / `verify:release` 本轮同样未重跑。工作树仍为 0.1.2，发版前需按 AGENTS 流程重跑和登记。以上不替代真实图形宿主逐页 UI 走查。 |
| E2E 隔离事故与修复 | 独立数据目录上线后，旧 E2E 驱动只临时化 `DSH_HOME`，首次 rc4 重跑误把子进程写进真实主目录：41 条既有记忆被补写 `lex-test` 模拟向量，另有 1 条测试记忆、2 条热缓冲、4 条启动审计、1 个临时工作区及日志/观测增量。已逐项撤销测试向量与新增产物，恢复日志、全局状态与观测到运行前快照；真实库回到 **85 条记忆 / 22 条热缓冲 / 102 条审计**，无测试标记残留，41 条既有记录等文件的 mtime 保留本次写入时间。已修 `e2e-conversation`、`default-extract-smoke`、`upgrade-smoke` 三个驱动，E2E 重跑仅写入并清理临时库。 |
| 真实图形宿主走查 | 2026-12-17 在本机已安装（源码链接）插件的 DSH Desktop 真实窗口用 computer use 巡检：1280×1392 半屏窗口 + 宿主「玻璃」主题下，9 个页签逐页截图并扫描可见控件，未见布局重叠、溢出或原始词典 key / `undefined` / `NaN`；画像页的 `profileFile` 是诊断文案里有意展示的配置键名。实际操作验证：总览运行详情收起/展开、最近召回展开（无条目说明与禁用清空）、配置首条诊断「去设置」滚动并白框高亮 `semanticSearch.baseUrl`。真实记录仅含既有审计行与跳过记录，空态/长审计行均正常。**限制**：本机主题由宿主「壁纸引擎」接管，未在真实配置验证浅色主题；未另测更宽/更窄窗口、非空记忆与提议、编辑器/手动维护确认提交。 |

## 验证与复现

```powershell
npm test                              # 账本键名 + 接缝 + 设计 P0 + 操作队列 + 全部单测
npm run test:unit:files               # 逐文件独立子进程跑单测（先只读校验 bundle；失败报告卡在哪个文件）
npm run verify:release                # 全量发布门禁（host / shapes / conform / 设计 P1 strict / E2E / release-matrix）
node tools/check-config-ledger.mjs    # 单独跑某一项（其余换成对应 tools/*.mjs）
node tools/check-design.mjs --history # 漂移检查（不带 --strict 只告警；基线须为 HEAD 祖先）
```

- 常规环境直接 `npm test`；若所在 Windows 沙箱禁止 spawn、报 `spawn EPERM`，再逐文件 `node --test --test-isolation=none test/<file>.test.mjs`（仅该环境需要）。
- `check:host` 自动探测本机 DSH 安装位置；探测不到时用 `$env:DSH_ASAR` 指向 `app.asar`。`check:conform` 只做源码文本 / 默认值的字面约束检查。
- `release-matrix` 默认只读比对 `bench-results/artifacts/SHA256SUMS`：缺行或哈希不一致会失败并提示；只有显式 `--update-sums` 才写该受控文件。
- 5 项 skip 都有判据：建 symlink 需开发者模式（4 项，探测而非猜平台）、sidecar 看门狗依赖 POSIX shell（Windows 1 项，显式 SKIP）。Linux / WSL / macOS 上这些用例照常运行。
- 本轮 rc4 实跑了 `check:host`、`check:shapes`、普通 `e2e-conversation` 与 `e2e-conversation --default-smoke`：前两者把本机 app.asar 作为显式参数传入，E2E 用 `DSH_E2E_ASAR` 定位宿主，两个 E2E 模式都在临时隔离目录内。`default-extract-smoke`、`upgrade-smoke`、`release-matrix`、`verify:release` 本轮未重跑，原因和边界见下方「已知限制」。

## 安装与启用

- 桌面 profile 当前用源码链接：`neural-mind -> link:<本仓库绝对路径>`；重载 DSH 即使用工作树代码。
- 用发布包安装：桌面端在应用内「插件」页添加 tarball；命令行 `dsh plugin ...` 只适用于自建 web / headless profile（桌面 profile 由宿主独占，装不进去）。
- 0.1.2 目前只有 tag，GitHub Release / asset 尚未创建；公开分发前需按 AGENTS 的发布步骤补 Release 与归档 tarball。

## 已知限制

1. **headless 一次性任务**：进程先于后台提炼退出，该回合可能不进记忆；长驻 profile（web / tui / acp）无此问题。
2. **D2b 未做**：关系护栏（D2a）已交付；冻结关系集扩展、决策指标与阈值调优未排期。
3. **owner 设置页 / API 与热重建**：有单元测试，缺隔离 profile 的集成矩阵，排到 0.8+。
4. **C / E 暂缓**：20k 检索 p95 ≈ 35 ms（`bench-results/search-bench.json` 是双路时代的历史实测，纯向量单路未重跑），远低于 300 ms 预算；E2（Windows sidecar）等宿主证据与需求。
5. 记忆池是本机明文存储；`privateWorkspaces` 只拦外部 embedding 与跨工作区召回，**提炼 / 概览仍会把正文发给当前或选定 LLM（可为云端）**；hard forget 不能撤回已经发送到外部 embedding 服务的向量。
6. **认证基线与未复验项**：现行认证基线为 **DSH Desktop 0.3.0-rc.4（build `63fc956a03bd`）/ Session 格式 V4**，§8 已按 rc4 更新。2026-12-18 工作树在 rc4 上实跑 `check:host`（live asar ③ 51/51、④ 声明通过、② 跳过）、`check:shapes`（10/10）、普通 `e2e-conversation`（26/26）与 `--default-smoke`（28/28），均在隔离临时目录内；前者验证默认独立主目录（显式 legacy 冒烟走旧布局），不碰真实库。N1 `default-extract-smoke`、`upgrade-smoke` 本轮未运行，两者的隔离补丁仅做语法与路径核对，不能引用 2026-12-16 在 rc.2 上通过的历史结果为本次背书。首次 rc4 E2E 未隔离误写真实库及撤销情况见上表。**未重跑 `release-matrix` / `verify:release`**：工作树仍为 0.1.2，新候选 tarball 的 SHA256 与已登记的 0.1.2 校验和不同（矩阵默认只读比对会失败，这是设计行为，不得为未发版的工作树改已发布校验和）；发布前必须升版本、按 AGENTS 显式登记新校验和并跑完整发布门禁。另外**未新增真实宿主子代理委派的 E2E**（子代理静态层目前由 `test/subagent-static.test.mjs` 等单测与静态约束覆盖），也未对真实云端 LLM / 真实 embedding 端点做冒烟。
7. **无向量时的行为（D6 口径）**：自动注入仍是纯向量单路，没有可用向量就不召回（每会话提示一次去配置）；`memory_recall` 默认查询与 `memory_forget` 的 query 候选自动退化为字面子串匹配并标注"字面结果，不是语义结果"；显式 `mode:'literal'`、按 id、按时间窗 / 会话、写记忆、提炼主流程、记忆页列表不受影响。接入路有 HTTP 端点（如 Ollama / 自建 ONNX）与内置推理（`localModelPath`），可单配或并存。
8. **纯向量与隐私的代价**：① `privateWorkspaces` 记录只由内置推理生成向量；只配外部端点或内置不可用时这些记录没有向量、按 query 找不到（管理页列表仍可见可管理）；只保证不进入外部 embedding 且不跨工作区可见，不保证不进 LLM；② 思考块（`thinking`）没有向量，`memory_recall` 按 id 仍能展开，按 query 不命中思考正文；③ 注入门槛 `soloCos`（默认 0.55）的等效严格度随 embedding 模型漂移，换模型必须重扫；④ **linked worktree 隐私**：要把该 worktree 自己的路径（realpath 口径）填进 `privateWorkspaces`，之后它的新记录才用 worktree 自己的 workspace id；修复前已记在主仓 id 下的旧记录不会自动迁移或重嵌（不自动改写用户数据）。
9. **离线评估量不了语义**：`tools/eval-frozen.mjs` 的"向量"是词袋哈希替身，只回归管线。frozen-v2 旧实测：检索口径 R@1 0.973 / R@5 1.0，注入口径 R@1 0.486（37 条正例里 19 条没有候选过 `soloCos`）——反映替身余弦刻度与真实模型的差异，**不能当作召回质量**；质量必须用真端点重测。
10. **身份卡没有自动学习**：v1 只在页面手写（或手改文件），对话里说的外号不会自动进卡；也不做版本历史 / 回滚，没有 agent 写入工具。手改文件可绕过密钥 / 注入 / 长度三关（与 SOUL / 画像同一边界）。
11. **一次性历史不进现状**：版本号重置前（原 0.6.x / 0.7.x）的实测与复审记录冻结在 [docs/legacy/status-history-2026-11.md](docs/legacy/status-history-2026-11.md)，其中的数字不得当现状引用。
12. **本轮新增的硬遗忘例外**：提炼落盘临界区发现输入已被 hard forget / 隐藏区间覆盖时，`rollbackMemoryRecord` 只回收**本次刚刚新建**的那条 L2 记录（避免忘掉的正文以隐藏副本留在记忆库），不动已有记录；口径见 DESIGN §9 第 9 条与 [CHANGELOG](CHANGELOG.md) 未发布段。
13. **控制台重构的真实宿主验证边界**：§18 九入口改版、页内编辑、只读热缓冲与审计子视图由客户端行为测试（迷你渲染器）、源码/静态门禁与后端 API 测试验证；真实 live asar 的宿主兼容、形状与后端对话 E2E 已复跑通过。**但本轮仍未在启用 neural-mind 的真实图形桌面 profile 中逐页做视觉/浏览器渲染走查**，亮暗主题、窄屏与真实鼠标键盘焦点细节如需最后确认，应在隔离 profile 启用后人工验收；本轮没有改真实 profile、没有写用户数据。

## 下一个里程碑

**0.1.x**：0.1.2 已打 tag 并 push（GitHub Release 尚未创建）。2026-12-16 用户确认对审查发现「全修」（D8）：隐私 / 遗忘 / 数据安全、写路径与并发、门禁 / 测试 / 文档对齐；随后又确认并完成控制台重构 §18（九入口三组、工作台、记忆三子视图、页内编辑、律法三段、召回/配置/审计改进与 API-01..10）。控制台重构改动仍在工作树待用户审阅/提交，push、打 tag、发版另行请示用户。

## 文档体系

| 文档 | 职责 |
|---|---|
| [README.md](README.md) | 用户面：安装、五分钟上手、工具、配置入口、隐私边界、门禁命令 |
| [DESIGN.md](DESIGN.md) | 设计合同总览 + § 索引；正文在 `docs/design/`（front-matter `code:` 声明代码归属，门禁校验双向索引与唯一归属） |
| [STATUS.md](STATUS.md) | 当前状态与当前实测数字的唯一来源（本文件）；版本当时的数字快照在 CHANGELOG |
| [NEXT_STEPS.md](NEXT_STEPS.md) | 当前操作 / 排队操作 / 待设计池（OP 队列，`check:ops` 对账） |
| [CHANGELOG.md](CHANGELOG.md) | 版本级事实（改了什么、为什么）与各版本发布时的数字快照 |
| `docs/design/` | 现行设计合同（12 份，新增 §18 记忆控制台）；只写现行机制，历史复盘迁 CHANGELOG / legacy |
| `docs/decisions/` | 决策台账（日期开头；`2026-11-24` 纯向量、`2026-11-28` 记忆整理、`2026-12-06` 身份卡、`2026-12-16` 复审与全修）；只记决定与理由，不占 § 编号、不参与门禁 |
| `docs/ops/` | 定稿前的计划草稿与过程记录（已完成审计报告也是历史过程记录）；不占 § 编号、不进索引、不参与门禁 |
| `docs/legacy/` | 冻结历史 + `ops/` 定稿计划 + `completed.md` 完成登记；除登记性追加外只读 |
| `bench-results/` | 冻结评估数据、发布物与校验和（`artifacts/SHA256SUMS`） |

## 更新触发

发布 / 验证 / 里程碑完成 / 已知限制变化时重写本文，旧快照迁 `CHANGELOG.md` 或 `docs/legacy/`。当前实测数字与状态只写在这里；README 只保留 `check:ledger` 强制核对的声明；各版本当时快照写 `CHANGELOG.md`；发布物 SHA 只写 `bench-results/artifacts/SHA256SUMS`（本文只引用当前发布物的哈希）。
