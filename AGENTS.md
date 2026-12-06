# AGENTS.md

> 本文件是本仓库 AI agent 指引的**唯一来源**；新增指引只改这里，不要再建 `CLAUDE.md` / Cursor rules。
> 所有数字（测试数 / 门禁结果 / 版本状态）以 [STATUS.md](STATUS.md) 为准，本文件不复述。

## 项目速览

- DSH（DeepSeek Harness）的**心智插件** `neural-mind`：全局记忆池（L0 热缓冲 → 后台两轮提炼 → 事件池检索注入）+ SOUL 人格自我设定层 + L1 用户画像，外加主侧栏「记忆」控制台。
- 纯 JS ESM + Cordis 插件；Node `^22.19 || >=24`；运行时依赖只有 `@deepseek-ai/schemastery`、`zod`。
- **唯一生成物**：`lib/client.js`（浏览器半 bundle，由 `npm run build:client` 生成，禁止手改）。
- 发布方式：git tag + GitHub Release（**不发 npm**）。公开仓库历史保持**线性**（不产生 merge 提交，发布后不再 squash 重写）；已发布历史禁止重写（不 force-push、不改 tag 指向）。
- 文档语言：中文；结论先行、表格、引用 § 编号。

## 命令

```sh
npm test                 # 配置账本 + 接缝 + 设计 P0 + 操作队列 + 全部单测
npm run verify:release   # 全量发布门禁：单测 + host / shapes / conform / 设计 P1 / ops / E2E / release-matrix
npm run build:client     # 改 lib/client/** 后必须重建 lib/client.js
node tools/check-design.mjs --history --strict   # 设计同提交纪律（基线 docs/design/.baseline = ROOT）
node tools/check-ops.mjs                         # 操作队列：OP 编号 / 定稿计划 / 完成登记一致
```

只跑单个测试文件：`node --test --test-isolation=none test/<name>.test.mjs`（沙箱里不加 `--test-isolation=none` 会 `spawn EPERM`：探针进程起不来）。门禁失败先修根因，不要绕过。

## 代码地图

| 路径 | 职责 |
|---|---|
| `lib/index.js` | 插件入口：接线、boot、热重建、健康状态 |
| `lib/config.js` | 配置 schema（71 项，与 §10 账本双向对账） |
| `lib/store.js` / `lib/schema.js` | storageDomain 装配（主域 + 三个附属域）/ 域 spec 与记录 schema |
| `lib/compat.js` / `lib/workspace.js` | DSH 版本与形状兼容 / 工作区解析、隐私与停用判定 |
| `lib/text.js` / `lib/util.js` / `lib/turns.js` / `lib/provenance.js` | 分词、归一化与检测 / 通用工具 / 回合累积 / 来源判定（叶子层，依赖无环） |
| `lib/llmroute.js` | 模型路由（纯函数）：`llm.extract` / `llm.overview` 配置优先、不回退；`provider/model` 解析（按已注册 provider 最长前缀消歧）；配置类错误码（未知模型 / 缺凭据 / 元数据不可用）判定 |
| `lib/hotbuffer.js` / `lib/outbox.js` / `lib/extract.js` + `lib/extract-*.js` | 写路径：L0 热缓冲、投递与重试（配置类错误走 `markDeferred`，退回 pending、不涨重试）、LLM 提炼（门面 + prompt / 条目清洗 / SOUL 信号 / 调度四刀） |
| `lib/tools.js` + `lib/tools/**` / `lib/ops.js` + `lib/replay.js` / `lib/soulproposal.js` / `lib/dedupe.js` / `lib/audit.js` | 工具注册表与四个工具、记忆操作与会话回放、SOUL 提议通道、内容去重、审计 |
| `lib/curate.js` + `lib/curate-*.js` / `lib/hidden-ranges.js` | 整理层：topic 归并、未决判定、行为律法候选、主题概览、水位；硬遗忘的禁止区间加载（fail-closed） |
| `lib/inject.js` / `lib/verify-anchors.js` / `lib/admission.js` / `lib/sections.js` / `lib/inject-render.js` / `lib/inject-assemble.js` / `lib/injectionlog.js` | 注入路径（编排 + 锚核验 + 准入闸 + 常驻段注册 + 渲染 + 装配）/ 注入日志环形缓冲 |
| `lib/identity.js` / `lib/soul.js` / `lib/soulreview.js` | 身份卡（§17：文件、内存镜像、渲染、三关、轮询与提交栅栏）/ SOUL 文本、版本与写权判定 / 周回顾融合整篇 |
| `lib/search.js` / `lib/rank.js` / `lib/embed.js` / `lib/sidecar.js` | 纯向量检索、排序与衰减、向量与本地 embedding 服务 |
| `lib/api.js` + `lib/api/**` | 记忆页 `/neural-mind/api`：路由壳（同源校验 + `switch` 分发 + webServer 晚到注册）与按页签的动作模块（`shared` / `memories` / `persona` / `observe` / `credentials` / `llm` / `models` / `runtime`） |
| `lib/usage.js` | 使用观测（§14）：计数 / 明细落盘 / 保留裁剪 / `pool` 只读统计 |
| `lib/client/**` + `lib/client.js` | 浏览器半（页面 / 卡片 / i18n / CSS）；`lib/client.js` 是生成物 |
| `test/` / `tools/` | `node:test` 测试（fake ctx / storage 在 `helpers.mjs`）/ 门禁（含 `check-ops.mjs` 操作队列）、E2E、评估脚本 |
| `docs/design/` / `docs/ops/` / `docs/legacy/ops/` / `bench-results/` | 设计合同（front-matter `code:` 声明归属）/ 计划草稿 / 定稿计划（OP，默认冻结；用户明确授权可解冻）/ 冻结评估数据、发布物与校验和 |

## 发布（版本级）

1. `npm version X.Y.Z --no-git-tag-version`（同时更新 `package-lock.json`）；CHANGELOG 增版本段，STATUS 改工作树 / 最新已发布 / 发布验证，README 版本说明同步。
2. `DSH_ASAR=<本机 app.asar> npm run verify:release`；记下输出里 tarball 的 SHA256，并与 `bench-results/artifacts/SHA256SUMS` 核对。
3. 提交 `release: X.Y.Z`，跑 `check:design --history --strict` 确认漂移 0，再打附注 tag `vX.Y.Z`（已发布历史不回写，所以门禁必须在 tag 前跑完）。
4. push `main` 与 tag；`gh release create vX.Y.Z --title … --notes-file <CHANGELOG 版本段> <tarball>`。上传的 tarball 必须与 SHA256SUMS 一致：矩阵的临时目录会被清理，`npm pack` 重打后先核对哈希再上传。

## 约定（改代码前先读）

- **§ 编号永久冻结**：不重排、不复用；新增机制才新增 §。
- **代码与设计同提交**：改了某份 `docs/design/*.md` 里 `code:` 声明的文件，必须同提交改那份文档；确无设计影响时在提交信息独占一行写 `Design: none`。`check:design --history --strict` 只看提交历史，**提交后要再跑一次**（提交前跑只能验证旧提交）。
- **配置项双向对账**：改 `lib/config.js` schema → 同步 `docs/design/10-config-ledger.md`；未接线项在描述里标 `[未实现]`。
- **数字必须实测**：测试数、体积、SHA 只写 `STATUS.md`（README 里有门禁核对的声明），禁止"大概/估计"。
- **正文不许只靠术语**：每份 `docs/design/*.md` 开头保留「这份文档管什么 / 说人话 / 动代码前必须知道」三段；正文用日常中文讲清机制，必需的专名（`L0`、`SOUL`、BM25 等）第一次出现时在括号里用一句话解释，之后直接用。不给读者留对照表。
- **行为变更必须有测试**：沿用 `test/helpers.mjs` 的 fake ctx / storage 模式；测试全绿才算完成。
- **测试要能抓到破坏**：新增或改测试时，把被测行为故意改坏一次（删分支 / 反阈值 / 返回常量 / 渲染空串），确认这条会红；红不了就重写。这三种等于没写：拿被测代码自己的输出当期望（对答案）、断言恒真或场景走不到（只查存在 / 类型 / "某处出现过"）、被测对象已被替身顶掉。
- **存储变更守版本纪律**：破坏性字段/语义变更升 `version` + `compatibleVersions` 并写迁移（§16.14 清库是明确例外：只升版本、不写迁移）；旧域名 / 旧来源形状的读侧只加不减（参考 `lib/schema.js`、`lib/store.js`）。
- **不物理删除用户数据**：只做归档 / 屏蔽；改名 / 换域必须带迁移并保留旧目录。
- **提交信息**：`feat(scope): …` / `fix(scope): …` / `docs(scope): …` / `release: …` / `chore: …`。

## 边界

**✅ 总是做**

- 改行为就加/改测试，并让 `npm test` 全绿
- 改客户端源码后重建并提交 `lib/client.js`
- 数字变了同步 `STATUS.md`；里程碑更新 `CHANGELOG.md` / `NEXT_STEPS.md`
- 提交前扫一遍本机路径、用户名、密钥、真实会话正文

**⚠️ 先问用户**

- `git push`、打 tag、建 GitHub Release、改仓库可见性、删库、npm 发布
- 新增依赖
- 破坏性接口变更：工具名、配置键、存储格式、对外路由
- 改名（包名 / entry id / 设置命名空间）

**🚫 绝不做**

- 提交 `.scratch/`、本机路径、个人身份信息、密钥
- 手改 `lib/client.js`（生成物）、改 `docs/legacy/`（冻结历史；用户明确授权解冻的计划除外）
- 删除用户数据；`force-push`、重写已发布历史
- 在 `CLAUDE.md` / Cursor rules 里另起一份指引

## 完成后自检

1. `npm test` 全绿；涉及发布物再跑 `npm run verify:release`
2. 测试数 / 门禁状态与 `STATUS.md` 一致，版本级事实补进 `CHANGELOG.md`
3. 设计文档与代码同提交（`check:design --history --strict`）
4. 生成的 `lib/client.js` 已更新，提交里没有本机信息

## 项目机制坑（代码决定，不是环境问题）

- `lib/store.js` 的 `storageDomain.open` 必须套超时：卡住会让插件整体静默失效。
- 客户端 `NS` 必须等于宿主 `SETTINGS_NS`，也等于 profile entry id；改 id 是三处联动（`check:seams` 对账）。
- bundle 模块 id 必须等于包名（`pretest` 检查），手改 bundle 必被抓。
- 换 `DSH_HOME` 后旧 `storages/memory*` 不再迁入 `neural_mind`（迁移已随 §16.14 删除）；硬遗忘靠 `$DSH_HOME/neural-mind-hidden.jsonl`（fail-closed，坏文件停提炼）。
- 配了 `llm.extract` / `llm.overview` 后，模型名 / 凭据类错误走 `outbox.markDeferred`：批次退回 pending、不涨重试、不进死信；改失败语义时别把它并回普通重试（死信会连 L0 一起清掉）。
