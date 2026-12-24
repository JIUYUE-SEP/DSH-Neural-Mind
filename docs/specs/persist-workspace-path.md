# 持久保存待提炼回合的真实工作目录

- 阶段：待验收（实现与全量门禁通过，独立复核全部关闭，待用户确认）
- 档位：L2（主存储域新增可选持久字段并按纪律升版；涉及停用工作区/隐私作用域判定与失败路径；需旧数据兼容及独立复核）
- 日期：2026-12-22
- 用户确认依据：用户询问额外 Git 工作副本子目录停用的剩余边界如何彻底解决；助手提出“写入待整理内容时保存实际目录（或相对 worktree 的子路径），之后按当前停用规则直接判断；新增可选字段并升存储版本，旧记录仍可读”。用户 2026-12-22 回复“好像没问题？可以？”明确同意该方案。

## 背景与目标

上一批修完 linked worktree 子目录停用后，仍有窄边界：启用期间从额外工作副本子目录写入的旧 L0/outbox 只保存归并后的主仓 `workspaceId` 与实际 `worktreeRoot`，没有保存具体子目录；之后只停用某子目录时，必须依赖会话缓存 cwd 或会话日志的 `session.cwd/header.cwd` 重新解析。日志不可读/服务缺席时，旧数据无法区分同一 worktree 的兄弟目录，只能不猜测。

本次从写入源头补齐证据：解析工作区时返回真实规范化目录 `workspacePath`，随 L0 和 outbox 持久化；停用判定优先使用该真实目录对照当前 `disabledWorkspaces`，不再依赖会话日志仍在。整条特性不改变分支语义、不新增配置项，也不把路径作为新的召回作用域。

## 范围与验收

1. **AC1 写入保存真实目录**：`createWorkspaceResolver.resolve(cwd)` 继续返回既有字段，并额外返回规范化后的真实目录路径 `workspacePath`（存在目录为 realpath 结果；不存在等无法 realpath 时沿用现有 canonical 回退）。写入热缓冲 L0 与 outbox 时，若调用方提供了非空 `workspacePath` 就一并落盘；旧调用方未提供时不凭空写该字段。
2. **AC2 停用判定不再依赖日志**：`isTurnWorkspaceDisabled` 同时检查已保存的 `workspacePath`。新写入的 linked worktree 子目录 L0/outbox，之后只停用该子目录时，即使会话日志清空/`sessionQuery` 缺席、回合缓存也没有 cwd，`flushSession` 仍能直接识别并撤离 L0、标 outbox skipped、不调用模型；同 worktree 兄弟目录与主仓不被误伤。
3. **AC3 孤儿补登记保留目录证据**：`registerOrphans` 在没有 `wsFor` 时把 L0 上的 `workspacePath` 带入新 outbox；`backfillOrphanL0` 的 `wsFor` 优先保留 L0 原始 `workspacePath`。启动/周期补登记遇到仅停用子目录的旧孤儿（有该字段）时，无日志也撤离且不送模型。
4. **AC4 旧数据与版本兼容**：主存储域 `DOMAIN_VERSION` 从 6 升到 7，`compatibleVersions` 为 `[1,2,3,4,5,6]`；`hotEntry` 与 `outboxItem` 声明可选 `workspacePath`，schema 边界为 `z.string().min(1).max(32768).optional()`，写入侧同步省略空串、非字符串或超过 32768 字符的值；旧记录缺字段仍可解析读写且不被写入 undefined 占位。没有 `workspacePath` 的历史行继续走既有 `workspaceId`/`worktreeRoot`/会话 cwd 回退，不猜测兄弟目录、不迁移或改写真实存量数据。
5. **AC5 边界保持**：`workspacePath` 仅用于按当前规则重新判断停用/身份，不用于跨路径召回，不改变 `workspaceId` 归并、隐私标志、分支或 embedding 路由；停用整个 worktree 仍可仅凭 `worktreeRoot` 命中；不存在目录时不抛错。没有真实数据迁移、没有新配置。

## 非目标

- 不实现分支来源标签/当前分支优先（另一项尚待单独落 Brief 与实现的新功能，不属于本次批准的边界修复）。
- 不修改真实配置/真实记忆库、不下载模型、不提交/推送。
- 不回头猜测既无路径字段、又无 worktreeRoot 顶层匹配、又无会话 cwd 的历史旧行属于哪个子目录。

## 选定方案与理由

- **方案 A（选定）**：在 `hotEntry`/`outboxItem` 增加可选 `workspacePath`，resolver 返回真实规范路径，写入 L0/outbox 时保存；resolver 的稳定 id/label 归并规则不变。理由：直接补齐丢失的目录事实，路径判定复用现有大小写/分隔符归一与同前缀停用语义，兼容旧记录，隔离在写入与停用判定处，风险最小、可回退。
- 否决：把 linked worktree 一律当独立工作区 id（改变记忆归并边界，影响面大）；禁止停用子目录（砍功能）；仅靠日志（原边界仍在）。

## 约束、回滚与风险

- 只改模型读取/保存可选字段与停用判定；旧代码读到新记录时因 zod 默认 strip 会忽略未知字段，旧记录在新代码下缺字段走回退。
- 无需数据迁移；失败路径保持原有语义（markDigested 失败保留 pending，不误标跳过）。
- 无法用临时/真实用户库验证真实宿主，仅隔离夹具；不接触真实配置/数据。

## 任务

- [x] 写 Brief 并确认方案（用户已确认）。
- [x] schema：可选字段、DOMAIN_VERSION 7 + 兼容列表 6、schema 回归。
- [x] workspace resolver 返回真实路径；L0/outbox 写入与孤儿补登记传递该字段。
- [x] 停用判定优先使用保存的真实路径并补无日志/无缓存回归。
- [x] 全量门禁、文档同步、独立只读复核并处理 findings。

## 验证证据

- AC1：`lib/workspace.js` 的 resolve 结果新增 `workspacePath: canonical`（真实路径解析失败时沿用原 canonical 回退），既有 id/label/gitRoot/worktreeRoot/subPath/isPrivate 不变。`lib/hotbuffer.js writeTurn` 与 `lib/outbox.js register` 仅在调用方提供非空且不超过 `WORKSPACE_PATH_MAX_CHARS`（32768）的字符串 `workspacePath` 时落盘，不写 undefined 占位或异常超长串。独立复核 Low-1 后新增 `workspaceFromStoredL0(ws, stored)`：重复投递进入“已有未消化 L0、只补登记 outbox”时优先沿用既有 L0 的 `workspaceId/workspaceLabel/worktreeRoot/workspacePath`，新解析 ws 仅在旧 L0 缺字段时兜底，且不同主仓不借用新 ws 的 `gitRoot`，避免重投包缺 cwd/来自别处覆盖原始目录证据。`test/workspace.test.mjs` 扩展 R29 用例：worktree 顶层/内部子目录、普通仓子目录、非 git 目录均返回规范化真实路径；L0/outbox 新记录带该字段，旧调用方/异常输入记录无该键；`registerOrphans` 无 `wsFor` 时把 L0 的 `workspacePath` 带入 outbox；merge 用例覆盖无 cwd、异地重投、同仓不同子目录和旧 L0 兜底。
- AC2：`lib/notes-capture.js isTurnWorkspaceDisabled` 在规则命中检查中增加 `workspacePath`，同时保留 `workspaceId`、`worktreeRoot` 与 cwd/日志回退；`lib/index.js` 给 capture 传 workspace 保持上一批接线。`test/worktree-retention-fixes.test.mjs` 新增端到端隔离用例：临时目录+注入 git runner 解析 linked worktree，启用期间真实 `hotbuffer.writeTurn`/`outbox.register` 写入 `packages/off` 与兄弟 `packages/on`；之后仅停用 `off`，全程无 `sessionQuery`、`turns.cachedTurn` 始终 undefined。forceSession 后 `off` 旧 id 仍归并主仓但凭落盘 `workspacePath` 立即撤离 L0、标 outbox skipped、不调用模型、不误标 hidden；兄弟 `on` 正常调用模型一次生成纪要，审计不含停用原文。
- AC3：`lib/outbox.js registerOrphans` 默认 ws 透传 L0 `workspacePath`；`lib/index.js backfillOrphanL0` 的 `wsFor` 仅在新 L0 确有该字段时沿用（旧记录缺字段不拿主仓归并路径冒充原目录）。扩展启动补登记回归：同时放一条只能靠会话 cwd 的旧孤儿和一条自带 `workspacePath` 的新孤儿（后者 session 无 cwd），启动后两者都直接标消化并留在检索池外、不登记 outbox、不送模型、不生成纪要。独立复核 Low-4 后新增“启用孤儿经 index.wsFor 补登记”用例：在无可用模型、批次保留 pending 的隔离启动里，新 L0 的原始 `workspacePath` 被完整写入新 outbox，缺字段旧 L0 的新 outbox 不含该键、不被归并主仓的 resolved 路径冒充。
- AC4：`lib/schema.js` 主域 `DOMAIN_VERSION` 6→7、`compatibleVersions` `[1,2,3,4,5,6]`；`hotEntry` 与 `outboxItem` 均声明可选 `workspacePath`，边界为 `z.string().min(1).max(WORKSPACE_PATH_MAX_CHARS).optional()`（32768 字符），更新版本注释与 `test/schema.test.mjs` 断言。`test/workspace.test.mjs` 的 zod parse 用例确认两表的新字段不被 strip、旧记录缺字段仍合法解析为 undefined，空串/超长被拒绝；写入用例确认超长/空串/非字符串/ null 在 L0/outbox 写入时省略且不使正常记录失败，长度恰为上限仍可保存。未新增迁移或写真实数据。
- AC5：路径只作为停用复核证据保存与读取；归并 id、worktreeRoot、隐私标志、检索过滤与 embedding 路由均未改。既有兄弟目录、worktree 顶层停用、索引/capture/outbox/notes 全套回归保持通过。
- 全量门禁：处理完全部独立复核低危建议后 `npm test` 退出码 0，**1006 tests / 1001 pass / 0 fail / 5 skipped**（在已含新端到端目录回归的 1003 项基础上 +3：新增 2 条 workspace 长度边界/旧 L0 证据合并测试、1 条启用孤儿 wsFor 透传回归；旧孤儿用例在同一条内扩展；5 skipped 仍为既有平台条件跳过）；`check:seams` 12 项通过；36 条静态文本约束 0 未满足（仅源码文本/默认值，不代替运行时）；客户端 bundle 仍为最新 689477 字节；未改客户端，无需重建。`git diff --check` 通过。
- 未验证与剩余风险：未在真实 DSH 宿主或真实旧库上实测（不碰真实数据/配置），v6 域记录经真实 `@deepseek-ai/dsh-storage` 升到 v7 打开的兼容性仅由 schema/spec 与单测锁定，回滚到只认旧版主域（v6 兼容表不含 v7）的旧插件可能拒开新域，属升版固有回滚限制；新字段只随本次之后新写入的 L0/outbox 生效，历史已缺真实路径且无 cwd 的旧行仍无法反推，保持不猜兄弟目录的既有边界；手写非 canonical（symlink/8.3/相对）停用路径的匹配限制与既有 `workspaceId` 同源；分支来源标签/当前分支优先不在本次范围。

## L2 补充

- 不可逆/外部操作：无，源码/测试/文档改动，未触碰真实数据。
- 回滚：回退源码及测试；旧域 v6 数据保持兼容可读，无需回滚数据。
- 独立复核：未参与本批实现的只读 reviewer `workspace-path-reviewer` 对照原始 Brief/AC 与风险清单完成两轮复核。首轮无 High/Medium 阻塞，报 4 项 Low 并已全部处理关闭：① 重复投递补登记沿用既有 L0 真实路径证据（`workspaceFromStoredL0` + 回归/探针）；② `workspacePath` 32768 长度上限、schema 与写入过滤（边界实测）；③ 旧 Brief 主域版本硬编码同步；④ `backfillOrphanL0.wsFor` 的路径透传/旧字段省略两分支补启动回归。最终结论：**全部阻塞关闭；四项 Low 全部关闭；无新阻塞**。reviewer 独立复跑 `schema/workspace/worktree-retention-fixes` 36 项通过并运行隔离探针验证 schemaBounds/writerBounds/helperMerge/disableSemantics。未解决 findings：无。
