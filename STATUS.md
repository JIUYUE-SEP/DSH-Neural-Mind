# neural-mind 当前状态

> **本文是当前状态的唯一事实来源**（覆写式：发布 / 验证 / 里程碑后重写）。
> 最后更新：2026-12-09（0.1.2 发布：身份卡层 + 子代理静态层可见性；tag `v0.1.2`，GitHub Release 未创建）
> 现行文档：[README](README.md) · [DESIGN](DESIGN.md) · [NEXT_STEPS](NEXT_STEPS.md) · [CHANGELOG](CHANGELOG.md)
> 历史发布物与校验和：`bench-results/artifacts/SHA256SUMS`；原始门禁日志已随 2026-11-19 文档重建移除（git 历史可查）。

## 版本与发布状态

| 项 | 值 |
|---|---|
| 仓库 | `JIUYUE-SEP/DSH-Neural-Mind`（public，MIT License；2026-11-10 由 `neural-mind` 改名，旧名自动重定向） |
| 工作树版本 | **0.1.2**——身份卡层（§17）+ 子代理静态层可见性（§4.6） |
| 最新已发布 | **0.1.2**（2026-12-09，tag `v0.1.2`；GitHub Release 未创建） |
| 发布方式 | git tag + GitHub Release，**不发 npm**；asset = 候选 tarball |
| 当前主线 | 0.1.2 已打 tag（2026-12-09）；`main` 已 push，GitHub Release 待建 |

## 一句话

给 DSH 加一个**长期记忆池**：自动记住、自动想起、可显式记住 / 回忆 / 忘掉，并带 SOUL 人格层、用户画像与身份卡。

## 现在能做什么

- 回合结束后原文进 L0 热缓冲（秒级可检索），后台两轮提炼成事件（`event` / `pending` / `rule`），细节留在原文、按 `sessionId + sourceRange` 回溯；
- 每轮 step 1 检索并注入相关记忆；**检索是纯向量单路，需要可用的 embedding 端点，没有向量路就不召回**（写记忆、管理、按 id 的 recall 照常）；
- 工具 `memory_remember` / `memory_recall` / `memory_forget` / `soul_propose`；
- 身份卡：`$DSH_HOME/IDENTITY.md` 放名字 / 外号 / 自称，每轮固定注入；用户手写、agent 只读；记忆页「身份」页签；
- 子代理静态层可见性 `subagentStaticSections`（默认 `same-mind`：律法 + SOUL；画像与身份卡默认不自动注入子代理的**新装配段**）。这是默认可见性、**不是访问控制**：fork seed / 已有会话 / 已提交的 system/message 不追溯，子代理有文件 / 网络能力时仍可读 `$DSH_HOME/IDENTITY.md`、调本机 API（API 无 `Origin` 也放行）；
- 主侧栏「记忆」→ 9 页签记忆控制台（总览 / 记忆 / 召回 / 配置 / 画像 / 身份 / SOUL / 律法 / 审计），总览含主题概览卡；
- 隐私：`privateWorkspaces` 只进不出；sensitive 标记默认不自动产生，打开 `sensitiveNoCross` 后才做跨域拦截；密钥形态拒收；
- 使用观测：注入 / 跳过 / 提炼 / 召回计数与注入质量元数据按天落盘（独立域 `neural_mind_usage`），只记录、不改变注入结果。

## 质量现状（全仓数字唯一来源）

2026-12-09 发布验证实测（单测、四道门禁、conform / host / shapes / E2E / 升级 smoke / release-matrix）：

| 项目 | 结果 |
|---|---|
| 单测（逐文件 `node --test --test-isolation=none`，沙箱不能按文件 spawn） | **817 测试 / 813 通过 / 0 失败 / 4 跳过**（64 个测试文件） |
| `check:ledger` | §10 配置账本 **顶层 71/71**，零差异（`semanticSearch` 子项 16、`curation` 子项 4、`llm` 子项 2） |
| `check:seams` | **12 项**（volatile 41 双侧闭合；bundle 514,236 B） |
| `check:design` | **11 份设计文档 / 索引 12 行 / 代码归属 71 条**：front-matter 与索引双向一致；漂移检查（P1）走 `verify:release --strict` |
| `check:ops` | **0 份定稿计划 / 当前操作 0（上限 1）/ 排队 0 / 完成登记 0**（2026-11-19 文档重建后队列清空） |
| `check:conform` | **39 条 / 0 不符**（强 17 · 弱 22） |
| `check:host` | **51/51**（本机 DSH Desktop 0.2.3-alpha.4 / build `a5c80d0cbd38`；§8 的逐条对照基线仍记 alpha.2） |
| `check:shapes` | **10/10**（本机 0.2.3-alpha.4 的 `app.asar.unpacked` 布局，2026-12-09 实测） |
| E2E / 发版矩阵 | **E2E 26/26 + default-smoke 28/28 + N1 长驻提炼 PASS + 升级 smoke PASS（§16.14 清库契约）+ `release-matrix` PASS**（2026-12-09） |

## 验证与复现

```powershell
npm test                              # 配置账本 + 接缝 + 设计 P0 + 操作队列 + 全部单测
npm run verify:release                # 全量发布门禁（host / shapes / conform / 设计 P1 strict / E2E / release-matrix）
node tools/check-config-ledger.mjs    # 单独跑某一项（其余换成对应 tools/*.mjs）
node tools/check-design.mjs --history # 只查"代码改了、对应设计文档没改"的漂移（不带 --strict 只告警）
```

- **沙箱里跑单文件**用 `node --test --test-isolation=none test/<file>.test.mjs`（不加会 `spawn EPERM`）；全量单测在当前 Windows 沙箱里**逐文件**跑（一次性传 `test/*.test.mjs` 会在 spawn 阶段 EPERM；全部塞进 `--test-isolation=none` 又会串味）。
- `check:host` 自动探测本机 DSH 安装位置；探测不到时用 `$env:DSH_ASAR` 指向 `app.asar`。
- 4 项 skip 都有判据：建 symlink 需开发者模式（3 项，探测而非猜平台）、sidecar 看门狗依赖 POSIX shell（Windows 1 项，显式 SKIP）。
- **本机验证边界（2026-12-09 发布验证）**：逐文件单测 64/64、四道门禁、conform / host（51/51）/ shapes（10/10）全绿；E2E、升级 smoke 与 `release-matrix` 同轮重跑通过（见「发布验证」）。`npm test` 在 2026-12-09 的 danger-full-access 会话里也能直接跑通。

## 安装与启用

- 桌面 profile 当前用源码链接：`neural-mind -> link:<本仓库绝对路径>`；重载 DSH 即使用工作树代码。
- 用发布包安装：桌面端在应用内「插件」页添加 tarball；命令行 `dsh plugin ...` 只适用于自建 web / headless profile（桌面 profile 由宿主独占，装不进去）。

## 已知限制

1. **headless 一次性任务**：进程先于后台提炼退出，该回合可能不进记忆；长驻 profile（web / tui / acp）无此问题。
2. **D2b 未做**：关系护栏（D2a）已交付；冻结关系集扩展、决策指标与阈值调优未排期。
3. **owner 设置页 / API 与热重建**：有单元测试，缺隔离 profile 的集成矩阵，排到 0.8+。
4. **C / E 暂缓**：20k 检索 p95 ≈ 35 ms（`bench-results/search-bench.json` 是双路时代的历史实测，纯向量单路未重跑），远低于 300 ms 预算；E2（Windows sidecar）等宿主证据与需求。
5. 记忆池是本机明文存储；hard forget 不能撤回已经发送到外部 embedding 服务的向量。
6. 认证明细：§8 的逐条对照基线仍记 DSH Desktop **0.2.3-alpha.2**（build `ffe65ce6c62e`）/ Session 格式 V4；本机当前宿主已是 **0.2.3-alpha.4**（build `a5c80d0cbd38`），2026-12-09 实测 `check:host` 51/51、`check:shapes` 10/10。
7. **没有 embedding 端点就不召回**（2026-11-24 裁决）：自动注入与 `memory_recall` / `memory_forget` 的检索都不可用，注入侧每会话提示一次；写记忆、提炼主流程、记忆页列表不受影响（提炼时的关系判断候选集会为空）。README 的配置段给出 Ollama / 自建 ONNX 两条接入路。
8. **纯向量单路的三条代价**（2026-11-24）：① `privateWorkspaces` 里的记录**从不嵌入**（`remember` 带 `skip`），纯向量后任何检索入口都找不到它们——包括你自己的记忆页查询，只能靠记忆页列表浏览；② 思考块（`thinking`）没有向量，`memory_recall` 按 id 仍能展开，**按 query 不再命中思考正文**；③ 注入门槛 `soloCos`（默认 0.55）是唯一的准入线，它的等效严格度随 embedding 模型漂移，换模型必须重扫（`tools/gate-sweep.mjs` 扫 `soloCos` × `vectorMinScore`）。
9. **离线评估量不了语义**：`tools/eval-frozen.mjs` 的"向量"是词袋哈希替身，只回归管线。当前实测 frozen-v2：检索口径 R@1 0.973 / R@5 1.0，注入口径 R@1 0.486（37 条正例里 19 条没有任何候选过 `soloCos`）——这组数字反映的是替身余弦刻度与真实模型的差异，**不能当作召回质量**；质量必须用真端点重测。
10. **身份卡没有自动学习**：v1 只在页面手写（或手改文件），对话里说的外号不会自动进卡；也不做版本历史 / 回滚，没有 agent 写入工具。手改文件可绕过密钥 / 注入 / 长度三关（与 SOUL / 画像同一边界）。

## 下一个里程碑

**0.1.x**：0.1.2 已打 tag 并 push（身份卡层 §17 + 子代理静态层可见性 §4.6）；GitHub Release 尚未创建。之后的数据积累是被动等待项。

## 文档体系（2026-11-19 重建）

| 文档 | 职责 |
|---|---|
| [README.md](README.md) | 用户面：安装、五分钟上手、工具、配置入口、门禁命令 |
| [DESIGN.md](DESIGN.md) | 设计合同总览 + § 索引；正文在 `docs/design/`（front-matter `code:` 声明代码归属，门禁双向对账） |
| [STATUS.md](STATUS.md) | 当前状态与全部数字的唯一来源（本文件） |
| [NEXT_STEPS.md](NEXT_STEPS.md) | 当前操作 / 排队操作 / 待设计池（OP 队列，`check:ops` 对账） |
| [CHANGELOG.md](CHANGELOG.md) | 版本级事实（改了什么、为什么） |
| `docs/ops/` | 定稿前的计划草稿：不占 § 编号、不进索引、不参与门禁 |
| `docs/legacy/` | 冻结历史（当前为空）+ `ops/` 定稿计划 + `completed.md` 完成登记 |
| `bench-results/` | 冻结评估集数据与发布物校验和（`artifacts/SHA256SUMS`），不放说明性文档 |

历史文档（旧 REVIEW / IMPLEMENTATION / 评审编号索引 / 发布验证日志 / 计划草稿）已于本次重建移除，需要时从 git 历史取。

## 更新触发

发布 / 验证 / 里程碑完成 / 已知限制变化时重写本文。数字与状态只写在这里，其他文档引用而不复述；发布物与校验和只写 `bench-results/artifacts/SHA256SUMS`。


## 内置推理与检索改造实测（2026-11-26）

全部为本机实测值，口径写明测量方式。

| 项 | 值 | 怎么测的 |
|---|---|---|
| 发布 tarball | **587,403 B**（573.6 KB），解包 1,775,916 B / **102 个文件**；sha256 `E043EB5F…82CCEF` | `npm pack --json` / `SHA256SUMS` |
| 浏览器半 bundle | **492,158 B** | `node tools/build-client.mjs --check` |
| 模型（bge-m3 Q8_0） | **634,553,760 B**（605.2 MB），1024 维，sha256 钉在 `lib/models.js` | 下载文件实际大小 |
| 推理内核 | **76 个包**，下载 48.1 MiB，解包约 75.6 MiB | `lib/runtime-manifest.json` + 安装日志 |
| 内核安装耗时 | **约 151 s**（本机网络，含逐个 sha512 校验） | 端到端安装一次 |
| 全池回填 | **743 条 / 118.9 s**（CPU，bge-m3 Q8） | 743 条向量 `vectors['bge-m3-q8'].at` 的首尾时间差 |
| 查询延迟 | **24–70 ms**（CPU，稳态；首次含预热 94 ms） | 743 条真实池上 10 条查询实测 |
| 检索质量（10 条手写查询） | Top-1 余弦 **0.53–0.69**，9/10 过 `soloCos`(0.55)；唯一没过的那条池里确实没有对应记忆 | 同上 |

**为什么回填要 118.9 s**：CPU 上 bge-m3 Q8 约 136 ms/条，743 条即约 101 s，其余是排队与写盘。GPU 上同模型约 13 ms/条（约 10 s 跑完），但本机未启用 GPU（面板「当前推理」显示 CPU）。

## 发布验证（2026-12-09，0.1.2）

| 步骤 | 结果 | 命令 |
|---|---|---|
| 单测 + 四道门禁 | **817/813/4** 全绿 | `npm test` |
| 宿主接缝 | **51/51**（0.2.3-alpha.4 / build `a5c80d0cbd38`；§8 对照基线仍记 alpha.2） | `check-host-compat.mjs`（`DSH_ASAR=<本机 app.asar 路径>`） |
| 会话形状 | **10/10** | `check-session-shapes.mjs` |
| 代码与文档一致 | **39 条 / 0 不符** | `check-code-vs-docs.mjs` |
| 设计同提交纪律 | **漂移 0**（发布提交后复跑，豁免 0） | `check-design.mjs --history --strict` |
| 对话 E2E（隔离 profile） | **26/26**；默认配置冒烟 **28/28** | `e2e-conversation.mjs`（`DSH_E2E_ASAR=…`） |
| 发布矩阵（tarball → E2E → 升级 smoke → 默认抽取 smoke） | **PASS**（N1 长驻提炼也通过） | `release-matrix.mjs`（`DSH_ASAR` + `DSH_E2E_ASAR`） |
| 发布物 | **neural-mind-0.1.2.tgz** 666,725 B / 111 文件；sha256 `E6C24E926F6B6176CE2FBF771A32F4185BBFAE6FF3ABD5173738A807D6FE4912`（已登记 `SHA256SUMS`；GitHub Release / asset 未上传） | `npm pack` / `SHA256SUMS` |

> 两处环境变量不是可选项：本机 DSH 装在非标准位置，三个工具都探测不到桌面壳，必须显式给 `app.asar` 路径，否则会在探测阶段就失败（不是插件的错）。

## 分支复审与修复（2026-11-26）

五个角度并行复审（解耦与架构 / 正确性与并发 / 测试有效性 / 安全与隐私 / 文档与可维护性），随后按四批修复。**每一条修复都先由 lead 复核再动手**，agent 报告不算证据。

| 批 | 内容 | 结果 |
|---|---|---|
| 一 | 热重建时模型泄漏（dispose 不取消在飞加载）、内核目录无视 DSH_HOME、残卷自锁、进度 >100%、死参数、调试日志进发布物 | 6 条真 bug 修完，测试 571→577 |
| 二 | 主人视角可见性三套口径、查询无对外发、模型键统计错、无工作区参数的写入旁路 | 收敛成每件事一处裁决，测试 577→588 |
| 三 | 重定向跟随、隐私接线、模型动作、诚实标注、体积上限、进度断言六处测试空缺 | 补 10 条，测试 588→598 |
| 四 | `boot()` 370 行 → 30 行；可见性搬进 `lib/access.js`；下载与写盘抽公共层 | 行为逐字不变，测试数字前后完全一致 |

复审方法本身也留下证据：关键修复都做了**变异验证**（把实现改回旧行为，确认对应用例变红，恢复后核对 SHA256）。

## 第三轮:复审发现的全部问题（2026-11-27）

两轮复审共 40 条待修,已按 P0 → P1 → P2 修完并提交:

| 批 | 数量 | 代表问题 | 提交 |
|---|---|---|---|
| P0 | 5 | 注入标注字段未声明被 zod 剥掉(重启即丢)、outbox 先登记后写 L0(丢整回合)、内核不校验平台、嵌套包并发互删、UTC 时间当本地显示 | `4ca6d8b` |
| P1 | 13 | 迁移失败无声、日志无落地处、health.warnings 写了就被清空、下载无字节上限、镜像回 HTML 不换源、热重建双写同一文件、global 读改写竞态、标注失败仍报成功、内核半装仍报已装 | `e460995` |
| P2 | 22 | 体积估算整条 JSON.stringify、内置路无 deadline、重嵌入批间硬睡 1s、隐藏不可恢复只写在 title、UTF-16 截断切坏 emoji、CRLF 污染 SOUL diff、日界 UTC/本地分裂、发布数字与脚本 | `730cde5` |

复审方法本身留下三样东西:①**变异验证**——每条修复都把实现改回旧行为确认对应用例变红,恢复后核对 SHA256;
②**门禁盲区清单**——例如测试替身不跑 schema 时"写了没声明"在全绿下不可见,现已让替身跑 schema 并加字段对账;
③**"不是问题"清单**——10k 条不需要向量索引(实测扫描 10ms)、内存不会爆(全池 96 MB vs 常驻模型 605 MB)等,
避免下一轮重复报告。
