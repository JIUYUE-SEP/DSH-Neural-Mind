# Changelog

格式：版本 — 日期 / 主题。只记录版本级事实（改了什么、为什么），当前数字与验证状态以 [STATUS.md](STATUS.md) 为准。

> 版本号于 2026-12-05 重置：先前公开的 0.6.6–0.7.1 已从 GitHub 撤下，版本从 **0.1.0** 重新开始。旧号仅保留在 git 历史与备份里，不再作为发布版本。

## 未发布（2026-12-16 工作树，复审全修）

> 这一版已本地提交到 `main`（尚未 push、未打 tag、未改版本号，仍为 0.1.2）。决策口径见 [docs/decisions/2026-12-16-review-and-repair-decisions.md](docs/decisions/2026-12-16-review-and-repair-decisions.md)（D1–D10）；当前验证数字见 [STATUS.md](STATUS.md)。界面改版（D7）不在本次范围。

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
- `identity` 大文件有界读取（注入的 `readText` 始终生效）；`text` 注入 / 密钥 / 模型检测归一化（含 bidi、软连字符、NFKC 类混淆），`verify-anchors` 读到原文才放行；动态子代理判据统一；身份卡空态文案改为「AI 助手自己的名字」；`soulproposal` 隐藏提议不参与去重；`soulreview` 永久保留最新一条 `soul-review-run` 的审计口径同步。`lib/client.js` 已重建（516,970 字节）。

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
