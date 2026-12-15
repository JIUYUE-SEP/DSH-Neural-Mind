# neural-mind 当前状态

> **本文是当前状态的唯一事实来源**（覆写式：发布 / 验证 / 里程碑后重写；历史快照不留在本文件）。
> 最后更新：2026-12-16（复审全修已本地提交到 `main`；尚未 push / 打 tag / 发版）
> 现行文档：[README](README.md) · [DESIGN](DESIGN.md) · [NEXT_STEPS](NEXT_STEPS.md) · [CHANGELOG](CHANGELOG.md) · [决策记录](docs/decisions/) · [历史冻结](docs/legacy/README.md)
> 发布物校验和：`bench-results/artifacts/SHA256SUMS`。

## 版本与发布状态

| 项 | 值 |
|---|---|
| 仓库 | `JIUYUE-SEP/DSH-Neural-Mind`（public，MIT License；2026-11-10 由 `neural-mind` 改名，旧名自动重定向） |
| 最新已发布 | **0.1.2**（2026-12-09，附注 tag `v0.1.2` 指向 `d391ba0`；GitHub Release 未创建、asset 未上传；SHA256SUMS 已登记 `neural-mind-0.1.2.tgz` 的哈希） |
| 工作树 | 以 0.1.2 为基线叠加 **2026-12-16 复审全修（未发布）**；是否发版由用户另行决定 |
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
- 主侧栏「记忆」→ 9 页签记忆控制台（总览 / 记忆 / 召回 / 配置 / 画像 / 身份 / SOUL / 律法 / 审计），总览含主题概览卡；
- 隐私（D3 口径）：`privateWorkspaces` 只保证**正文不进入外部 embedding 端点**且**不跨工作区召回 / 注入**；**不保证内容不进 LLM**——提炼会把对话原文、主题概览会把已整理事件发给当前会话模型或 `llm.extract` / `llm.overview` 选定的模型（可为云端）。敏感标记默认不自动产生（填 `sensitiveKeywords` 可启用初筛），打开 `sensitiveNoCross` 并手动标记后不跨 workspace 注入；密钥形态拒收；
- 停用工作区（D5）：`disabledWorkspaces` 命中后不写、不提炼、不召回、不注入；**已有旧记忆也全局不再参与自动召回 / 注入 / 工具检索（含按 id 直达）**，整理层不再为其生成或刷新律法候选；记忆页管理视图仍可查看与恢复；
- 使用观测：注入 / 跳过 / 提炼 / 召回计数与注入质量元数据按天落盘（独立域 `neural_mind_usage`），只记录、不改变注入结果；
- SOUL 周回顾锚点：`lastReviewTs` 从 `audit` 表最新一条 `soul-review-run` 读取（不写 `global`、不加 schema 字段）；`audit.prune()` 超 2000 条时永久保留最新一条该记录。

## 质量现状

**本轮修复验证：2026-12-16（已本地提交到 `main`，尚未 push / 打 tag / 发布；0.1.2 仍是最近已发布版本）**。以下为本机 Windows / Node v26.13.0 的实测结果；`npm test` 与 `npm run test:unit:files` 两条命令均退出码 0。

| 项目 | 2026-12-16 工作树实测 |
|---|---|
| 单测 | **890 测试 / 885 通过 / 0 失败 / 5 跳过**（73 个测试文件；`npm test` 与逐文件跑结果一致） |
| `check:ledger` | §10 配置账本**键名**顶层 71/71、子项合计 39/39、零差异（7 个展开块；`[未实现]` 标注 0；门禁只比键名，不校验默认值 / 类型 / 语义） |
| `check:seams` | 12 项（volatile 41 双侧闭合 = 配置卡 39 + SOUL 2；bundle 516,970 字节 / 10616 行，`build-client --check` 最新） |
| `check:design` | 11 份设计文档 / 索引 12 行 / 代码归属 71 条；基线 `d391ba0`；`--history --strict` 在复审提交后重跑退出 0（范围 1 个提交，豁免 0，漂移 0） |
| `check:ops` | 0 份定稿计划 / 当前操作 0（上限 1）/ 排队 0 / 完成登记 0 |
| `check:conform` | 39 条静态文本约束 / 0 未满足（字面缺失/取值 17 · 字面存在/顺序 22；只证明源码文本 / 默认值，不证明运行时行为） |
| `check:host` | 本机 live asar：DSH Desktop **0.3.0-rc.2 / build `7196f87a0274`**；③ 接缝断言 51/51 命中、④ 插件声明校验通过；② 源码抽取对照跳过（`.scratch/dsh-ref` 不存在，不影响直接打 live asar 的 ③）。结论：兼容 |
| `check:shapes` | 10/10 通过（本机 asar 的 Session V4 编解码器与插件来源形状） |
| E2E / 冒烟 / 发版矩阵 | 本轮在同一 live 宿主（0.3.0-rc.2）上、隔离临时 `DSH_HOME` 重跑：`e2e-conversation` **26/26 PASS**、`e2e-conversation --default-smoke` **28/28 PASS**、`default-extract-smoke`（N1，用本轮 `npm pack` 临时候选包）**PASS**、`upgrade-smoke`（同候选包，§16.14 清库契约）**PASS**。**未重跑 `release-matrix` / `verify:release`**：工作树版本号仍为 0.1.2，新打包字节与 `SHA256SUMS` 已登记的 0.1.2 不同，默认只读比对会按设计失败并拒绝覆盖；发版前需先升版本再按 AGENTS 显式登记并跑完整矩阵。 |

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
- 本轮 `check:host` / `check:shapes` / `upgrade-smoke` 用 `DSH_ASAR`、`e2e-conversation` / `default-extract-smoke` 用 `DSH_E2E_ASAR` 指向本机 app.asar 直接读取（未设时工具自动探测）；`release-matrix` / `verify:release` 未重跑的原因见下方「已知限制」。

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
6. **认证基线与未复验项**：§8 逐条对照基线仍记 DSH Desktop 0.2.3-alpha.2（build `ffe65ce6c62e`）/ Session 格式 V4；2026-12-16 工作树已在本机 **0.3.0-rc.2（build `7196f87a0274`）** 上重跑 `check:host`（live asar ③ 51/51、④ 声明通过、② 跳过）、`check:shapes`（10/10）、`e2e-conversation`（26/26）、`--default-smoke`（28/28）、N1 `default-extract-smoke`（PASS）与 `upgrade-smoke`（PASS，清库契约），均在隔离临时 `DSH_HOME` 内、不碰真实 profile。**未重跑 `release-matrix` / `verify:release`**：工作树仍为 0.1.2，新候选 tarball 的 SHA256 与已登记的 0.1.2 校验和不同（矩阵默认只读比对会失败，这是设计行为，不得为未发版的工作树改已发布校验和）；发布前必须升版本、按 AGENTS 显式登记新校验和并跑完整发布门禁。另外**未新增真实宿主子代理委派的 E2E**（子代理静态层目前由 `test/subagent-static.test.mjs` 等单测与静态约束覆盖），也未对真实云端 LLM / 真实 embedding 端点做冒烟。
7. **无向量时的行为（D6 口径）**：自动注入仍是纯向量单路，没有可用向量就不召回（每会话提示一次去配置）；`memory_recall` 默认查询与 `memory_forget` 的 query 候选自动退化为字面子串匹配并标注"字面结果，不是语义结果"；显式 `mode:'literal'`、按 id、按时间窗 / 会话、写记忆、提炼主流程、记忆页列表不受影响。接入路有 HTTP 端点（如 Ollama / 自建 ONNX）与内置推理（`localModelPath`），可单配或并存。
8. **纯向量与隐私的代价**：① `privateWorkspaces` 记录只由内置推理生成向量；只配外部端点或内置不可用时这些记录没有向量、按 query 找不到（管理页列表仍可见可管理）；只保证不进入外部 embedding 且不跨工作区可见，不保证不进 LLM；② 思考块（`thinking`）没有向量，`memory_recall` 按 id 仍能展开，按 query 不命中思考正文；③ 注入门槛 `soloCos`（默认 0.55）的等效严格度随 embedding 模型漂移，换模型必须重扫；④ **linked worktree 隐私**：要把该 worktree 自己的路径（realpath 口径）填进 `privateWorkspaces`，之后它的新记录才用 worktree 自己的 workspace id；修复前已记在主仓 id 下的旧记录不会自动迁移或重嵌（不自动改写用户数据）。
9. **离线评估量不了语义**：`tools/eval-frozen.mjs` 的"向量"是词袋哈希替身，只回归管线。frozen-v2 旧实测：检索口径 R@1 0.973 / R@5 1.0，注入口径 R@1 0.486（37 条正例里 19 条没有候选过 `soloCos`）——反映替身余弦刻度与真实模型的差异，**不能当作召回质量**；质量必须用真端点重测。
10. **身份卡没有自动学习**：v1 只在页面手写（或手改文件），对话里说的外号不会自动进卡；也不做版本历史 / 回滚，没有 agent 写入工具。手改文件可绕过密钥 / 注入 / 长度三关（与 SOUL / 画像同一边界）。
11. **一次性历史不进现状**：版本号重置前（原 0.6.x / 0.7.x）的实测与复审记录冻结在 [docs/legacy/status-history-2026-11.md](docs/legacy/status-history-2026-11.md)，其中的数字不得当现状引用。
12. **本轮新增的硬遗忘例外**：提炼落盘临界区发现输入已被 hard forget / 隐藏区间覆盖时，`rollbackMemoryRecord` 只回收**本次刚刚新建**的那条 L2 记录（避免忘掉的正文以隐藏副本留在记忆库），不动已有记录；口径见 DESIGN §9 第 9 条与 [CHANGELOG](CHANGELOG.md) 未发布段。

## 下一个里程碑

**0.1.x**：0.1.2 已打 tag 并 push（GitHub Release 尚未创建）。2026-12-16 用户确认对审查发现「全修」（D8）：隐私 / 遗忘 / 数据安全、写路径与并发、门禁 / 测试 / 文档对齐；界面改版暂缓（D7）。修复完成后的提交、发版另行请示用户。

## 文档体系

| 文档 | 职责 |
|---|---|
| [README.md](README.md) | 用户面：安装、五分钟上手、工具、配置入口、隐私边界、门禁命令 |
| [DESIGN.md](DESIGN.md) | 设计合同总览 + § 索引；正文在 `docs/design/`（front-matter `code:` 声明代码归属，门禁校验双向索引与唯一归属） |
| [STATUS.md](STATUS.md) | 当前状态与当前实测数字的唯一来源（本文件）；版本当时的数字快照在 CHANGELOG |
| [NEXT_STEPS.md](NEXT_STEPS.md) | 当前操作 / 排队操作 / 待设计池（OP 队列，`check:ops` 对账） |
| [CHANGELOG.md](CHANGELOG.md) | 版本级事实（改了什么、为什么）与各版本发布时的数字快照 |
| `docs/design/` | 现行设计合同（11 份）；只写现行机制，历史复盘迁 CHANGELOG / legacy |
| `docs/decisions/` | 决策台账（日期开头；`2026-11-24` 纯向量、`2026-11-28` 记忆整理、`2026-12-06` 身份卡、`2026-12-16` 复审与全修）；只记决定与理由，不占 § 编号、不参与门禁 |
| `docs/ops/` | 定稿前的计划草稿与过程记录（已完成审计报告也是历史过程记录）；不占 § 编号、不进索引、不参与门禁 |
| `docs/legacy/` | 冻结历史 + `ops/` 定稿计划 + `completed.md` 完成登记；除登记性追加外只读 |
| `bench-results/` | 冻结评估数据、发布物与校验和（`artifacts/SHA256SUMS`） |

## 更新触发

发布 / 验证 / 里程碑完成 / 已知限制变化时重写本文，旧快照迁 `CHANGELOG.md` 或 `docs/legacy/`。当前实测数字与状态只写在这里；README 只保留 `check:ledger` 强制核对的声明；各版本当时快照写 `CHANGELOG.md`；发布物 SHA 只写 `bench-results/artifacts/SHA256SUMS`（本文只引用当前发布物的哈希）。
