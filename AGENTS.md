# AGENTS.md

> 本文件是仓库 AI agent 指引的**唯一来源**；新增指引只改这里，不要再建 `CLAUDE.md` / Cursor rules（个人覆盖层用不提交的 `AGENTS.local.md`）。
> 现状数字（测试数 / 门禁结果 / 版本状态）以 [STATUS.md](STATUS.md) 为准；各版本发布当时的数字快照在 [CHANGELOG.md](CHANGELOG.md)；发布物校验和以 `bench-results/artifacts/SHA256SUMS` 为准。

## 项目速览

- DSH（DeepSeek Harness）的**心智插件** `neural-mind`：全局记忆池（L0 热缓冲 → 后台两轮提炼 → 事件池检索注入）+ SOUL 人格自我设定层 + L1 用户画像 + 身份卡，外加主侧栏「记忆」控制台。
- 纯 JS ESM + Cordis 插件；Node `^22.19 || >=24`；运行时依赖只有 `@deepseek-ai/schemastery`、`zod`（本地推理内核按需下载，不在依赖里）。
- **唯一生成物**：`lib/client.js`（浏览器半 bundle，由 `npm run build:client` 生成，禁止手改；`pretest` 用 `build-client.mjs --check` 校验）。
- 发布方式：git tag + GitHub Release（**不发 npm**）。公开历史保持线性（不产生 merge 提交、发布后不再 squash）；已发布历史禁止重写（不 force-push、不改 tag 指向）。

## 命令

```sh
npm test                                   # 配置账本键名 + 接缝 + 设计 P0 + 操作队列 + 全部单测（pretest 先校验 bundle）
npm run verify:release                     # 发布门禁：单测 + host / shapes / conform / 设计 P1 strict / ops / E2E / release-matrix
npm run build:client                       # 改 lib/client/** 后必须重建 lib/client.js
node tools/check-design.mjs --history --strict   # 设计同提交纪律（检查已提交历史；基线见 docs/design/.baseline）
node tools/check-ops.mjs                   # 操作队列：OP 编号 / 定稿计划 / 完成登记一致
```

单文件测试：`node --test --test-isolation=none test/<name>.test.mjs`（仅当所在沙箱禁止 spawn、`npm test` 报 `spawn EPERM` 时需要；常规环境直接 `npm test`）。门禁失败先修根因，不要绕过。

## 代码地图

| 路径 | 职责 |
|---|---|
| `lib/index.js` | 插件入口：接线、boot、热重建、健康状态 |
| `lib/config.js` | 配置 schema（与 §10 账本键名双向对账） |
| `lib/store.js` / `lib/schema.js` | storageDomain 装配（主域 + 三个附属域）/ 域 spec 与记录 schema |
| `lib/compat.js` / `lib/workspace.js` / `lib/access.js` | DSH 版本与形状兼容 / 工作区解析与停用/隐私判定 / 检索可见性唯一裁决 |
| `lib/text.js` / `lib/util.js` / `lib/turns.js` / `lib/provenance.js` | 分词与文本处理 / 通用工具 / 回合累积 / 来源判定（叶子层，依赖无环） |
| `lib/llmroute.js` | 模型路由（纯函数）：`llm.extract` / `llm.overview` 配置优先、不回退；`provider/model` 最长前缀解析；配置类错误码判定 |
| `lib/hotbuffer.js` / `lib/outbox.js` / `lib/extract.js` + `lib/extract-*.js` | 写路径：L0 热缓冲、投递与重试（配置类错误走 `markDeferred`：退回 pending、不涨重试不进死信）、LLM 提炼（门面 + prompt / 条目清洗 / SOUL 信号 / 调度） |
| `lib/tools.js` + `lib/tools/**` / `lib/ops.js` + `lib/replay.js` / `lib/soulproposal.js` / `lib/dedupe.js` / `lib/audit.js` | 四个工具、记忆操作与会话回放、SOUL 提议通道、内容去重、审计（有界，永久保留最新一条 `soul-review-run`） |
| `lib/curate.js` + `lib/curate-*.js` / `lib/hidden-ranges.js` | 整理层：topic 归并、未决判定、行为律法候选、主题概览、水位；硬遗忘禁止区间加载（fail-closed） |
| `lib/inject.js` / `lib/verify-anchors.js` / `lib/admission.js` / `lib/sections.js` / `lib/inject-render.js` / `lib/inject-assemble.js` / `lib/injectionlog.js` | 注入路径（编排 + 锚核验 + 准入闸 + 常驻段注册 + 渲染 + 装配）/ 注入日志环形缓冲 |
| `lib/identity.js` / `lib/soul.js` / `lib/soulreview.js` | 身份卡（§17）/ SOUL 文本、版本与写权判定 / 周回顾融合整篇（间隔锚点读审计表，不写 global） |
| `lib/search.js` / `lib/rank.js` / `lib/embed.js` / `lib/embed-route.js` / `lib/embed-write.js` / `lib/local-embed.js` / `lib/models.js` / `lib/download.js` / `lib/runtime.js` / `lib/sidecar.js` | 纯向量检索、排序与衰减、向量后端与按工作区分流（隐私只走内置、公开外部优先并双写）、模型清单/下载、本地推理内核、边车 |
| `lib/api.js` + `lib/api/**` | 记忆页 `/neural-mind/api`：同源校验 + switch 分发与按页签动作模块（`shared` / `memories` / `persona` / `observe` / `credentials` / `llm` / `models` / `runtime`） |
| `lib/usage.js` / `lib/logfile.js` / `lib/globalstate.js` / `lib/feedback.js` | 使用观测（§14）/ 日志落盘 / global 读写链 / 注入标注 |
| `lib/client/**` + `lib/client.js` | 浏览器半（页面 / 卡片 / i18n / CSS）；`lib/client.js` 是生成物 |
| `test/` / `tools/` | `node:test` 测试 / 门禁、E2E、评估与发布脚本 |
| `docs/design/` / `docs/decisions/` / `docs/ops/` / `docs/legacy/ops/` / `bench-results/` | 现行设计合同（front-matter `code:` 声明归属）/ 决策记录（日期开头、不占 § 编号）/ 定稿前草稿与过程记录 / 定稿计划 OP（默认冻结，仅在末尾追加实施记录）/ 冻结评估数据、发布物与校验和 |

## 发布（版本级，先问用户再 push/tag/建 Release）

1. `npm version X.Y.Z --no-git-tag-version`（同步 `package-lock.json`）；`CHANGELOG.md` 增版本段，`STATUS.md` 改工作树 / 最新已发布 / 发布验证，`README.md` 版本说明与门禁核对的声明同步。
2. 测发布门禁：`DSH_ASAR=<本机 app.asar> npm run verify:release`。新版 tarball 首次登记校验和要显式运行 `node tools/release-matrix.mjs --update-sums`（矩阵默认**只读比对** `bench-results/artifacts/SHA256SUMS`，缺行或哈希不一致会失败并提示；只有 `--update-sums` 才写该受控文件）。临时 tarball 会被清理，上传前用 `npm pack` 重打并核对同名行哈希一致才上传。
3. 提交 `release: X.Y.Z`，**提交后**再跑 `node tools/check-design.mjs --history --strict` 确认漂移 0，再打附注 tag `vX.Y.Z`（已发布历史不回写，门禁必须在 tag 前跑完）。
4. push `main` 与 tag；`gh release create vX.Y.Z --title … --notes-file <CHANGELOG 版本段> <tarball>`；发布物同时归档到 `bench-results/artifacts/`。

## 约定（改代码前先读）

- **§ 编号永久冻结**：不重排、不复用；新增机制才新增 §。旧版本号（重置前的 `0.x`/`v1.x`）只作历史追溯，不是当前发布号。
- **代码与设计同提交**：改了某份 `docs/design/*.md` 里 `code:` 声明的文件，必须同提交改那份文档；确无设计影响时在提交信息独占一行写 `Design: none`（提交门禁会整提交豁免，别滥用）。`check:design` P0 在提交前跑日常项；`--history --strict` 只看已提交历史，提交后必须再跑。基线在 `docs/design/.baseline`，**必须是当前 HEAD 的祖先（main 可达）**；工具会拒绝非祖先基线（本地备份分支的旧提交不算），需要重置时改基线文件或 `--since <rev>`。
- **配置账本只保证键名**：改 `lib/config.js` schema 的键/子项 → 同步 `docs/design/10-config-ledger.md`（`check:ledger` 机械对账的是**键名**，不校验默认值/类型/语义）。改默认值、类型与语义时人工同步账本描述，并以 `lib/config.js` 与设计正文为准。未接线项在描述里标 `[未实现]`。
- **数字口径**：当前实测数字（测试数 / 体积 / 本轮门禁状态）只写 `STATUS.md`；`CHANGELOG.md` 只记录各版本发布当时的数字快照；`README.md` 仅保留 `check:ledger` 强制核对的声明（“再跑 N 项”测试声明数、常用层 N 项），改动时同步并跑门禁。禁止“大概/估计”。发布物 SHA 只写 `bench-results/artifacts/SHA256SUMS`，`STATUS.md` 只引用当前发布物的哈希，不把历史快照当现状。
- **正文不许只靠术语**：每份 `docs/design/*.md` 开头保留「这份文档管什么 / 说人话 / 动代码前必须知道」三段；正文用日常中文讲清机制，必需的专名（`L0`、`SOUL`、`BM25` 等）第一次出现时在括号里用一句话解释。设计合同只写现行机制；历史复盘、一次性迁移清单进 `CHANGELOG.md` / `docs/legacy/`。
- **行为变更必须有测试**：沿用 `test/helpers.mjs` 的 fake ctx / storage 模式；测试全绿才算完成。
- **测试要能抓到破坏**：新增或改测试时，把被测行为故意改坏一次（删分支 / 反阈值 / 返回常量 / 渲染空串），确认这条会红；红不了就重写。这三种等于没写：拿被测代码自己的输出当期望（对答案）、断言恒真或场景走不到（只查存在 / 类型 / "某处出现过"）、被测对象已被替身顶掉。
- **存储变更守版本纪律**：破坏性字段/语义变更升 `version` + `compatibleVersions` 并写迁移（§16.14 清库是明确例外：只升版本、不写迁移）；旧域名 / 旧来源形状的读侧只加不减（参考 `lib/schema.js`、`lib/store.js`）。
- **不物理删除用户数据**：只做归档 / 屏蔽；改名 / 换域必须带迁移并保留旧目录。例外只有 §9 第 9 条列出的 L0/日志副本清理（且必须确认原文可从会话日志读回），以及提炼落盘竞态里回收本次刚写入、随即发现输入已被 hard forget / 隐藏区间覆盖的新记录（`rollbackMemoryRecord`，只删本次新建的这一条，绝不动已有记录）。
- **提交信息**：`feat(scope): …` / `fix(scope): …` / `docs(scope): …` / `release: …` / `chore: …`。

## 边界

**总是做**：改行为就加/改测试并让 `npm test` 全绿；改客户端源码后重建 `lib/client.js`；数字/状态变了同步 `STATUS.md`（版本级事实进 `CHANGELOG.md`）；提交前扫一遍本机路径、用户名、密钥、真实会话正文。

**先问用户**：`git push`、打 tag、建/改 GitHub Release、改仓库可见性、删用户库、npm 发布；新增依赖；破坏性接口变更（工具名、配置键、存储格式、对外路由）；改名（包名 / entry id / 设置命名空间）。

**绝不做**：提交 `.scratch/`、本机路径、个人身份信息、密钥、真实会话正文；手改 `lib/client.js`（生成物）；删除用户数据、`force-push`、重写已发布历史；在 `CLAUDE.md` / Cursor rules 里另起一份指引。
**`docs/legacy/` 冻结只读**，仅两个登记性例外：`docs/legacy/completed.md` 的完成登记（`check:ops` 对账）、定稿计划末尾追加「实施记录」段；其他修改须用户明确授权重建。

## 项目机制坑（代码决定，不是环境问题）

- `lib/store.js` 的 `storageDomain.open` 必须套超时：卡住会让插件整体静默失效。
- 客户端 `NS` 必须等于宿主 `SETTINGS_NS`，也等于 profile entry id；改 id 是三处联动（`check:seams` 对账）。
- bundle 模块 id 必须等于包名（`pretest` 检查），手改 bundle 必被抓。
- 换 `DSH_HOME` 后旧 `storages/memory*` 不再迁入 `neural_mind`（迁移已随 §16.14 删除）；硬遗忘靠 `$DSH_HOME/neural-mind-hidden.jsonl`（fail-closed，坏文件停提炼）。
- 配了 `llm.extract` / `llm.overview` 后，模型名 / 凭据类错误走 `outbox.markDeferred`：批次退回 pending、不涨重试、不进死信；改失败语义时别把它并回普通重试（死信会连 L0 一起清掉）。
- `privateWorkspaces` 只保证正文不进**外部 embedding**、不跨工作区召回/注入；提炼与概览仍会把正文发给当前/选定 LLM（可能云端）。不要把“隐私”写成“不出机器”。
- 任何会启动真实 DSH 子进程的 E2E/烟测必须同时隔离 `DSH_HOME` 与 `NEURAL_MIND_HOME`：插件数据默认在用户家目录的独立主目录，不再跟着 `DSH_HOME` 走。需要预置 SOUL 等非空插件的临时测试要对脚本自有临时目录显式选 `dataDir: legacy`（或按正常安装流程建目录），不能把无主非空目录当新装，更不能拿真实库试探。
