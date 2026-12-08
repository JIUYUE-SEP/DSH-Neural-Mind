# Changelog

格式：版本 — 日期 / 主题。只记录版本级事实（改了什么、为什么），当前数字与验证状态以 [STATUS.md](STATUS.md) 为准。

> 版本号于 2026-12-05 重置：先前公开的 0.6.6–0.7.1 已从 GitHub 撤下，版本从 **0.1.0** 重新开始。旧号仅保留在 git 历史与备份里，不再作为发布版本。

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