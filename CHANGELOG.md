# Changelog

格式：版本 — 日期 / 主题。只记录版本级事实（改了什么、为什么），当前数字与验证状态以 [STATUS.md](STATUS.md) 为准。

> 版本号于 2026-12-05 重置：先前公开的 0.6.6–0.7.1 已从 GitHub 撤下，版本从 **0.1.0** 重新开始。旧号仅保留在 git 历史与备份里，不再作为发布版本。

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