# 修复八条记忆边缘缺陷

- 阶段：已完成（2026-12-22，全量门禁与独立复核通过，待用户验收）
- 档位：L2（涉及隐私/停用工作区作用域边界、hard forget 审计脱敏、数据持久化状态可见性、注入预算与压缩去重联动、已停用工作区原始 L0 的隔离；跨多个子系统，但均为边界缺陷修复，不引入新架构或存储版本）
- 日期：2026-12-22
- 用户确认依据：用户 2026-12-22 16:27 在确认若干边缘 bug 清单后说“那这些边缘Bug修一下？”；修复只改变这八条边界行为，不引入新的产品取舍。

## 目标与边界

逐条修复用户列出的八条边缘缺陷，保持既有 notes/主题笔记、规则、SOUL、热缓冲、检索与 UI 主流程不变：

1. **linked worktree 子目录隐私/停用不生效**：`privateWorkspaces`/`disabledWorkspaces` 里写的是 linked worktree 内的子目录时，workspace 解析不能只归并到主仓顶层而丢掉 worktree 子路径。解析出的籍贯 id 应保留实际 worktree 副本下的路径，使目录级隐私与停用匹配生效；主仓与其他 worktree 不被误伤。
2. **hard forget 用短正文子串误伤审计**：彻底隐藏时只按记录 id 引用（或结构化引用）定位该记录的旧审计并脱敏；不得再用正文前 120 字做任意子串匹配，避免“好的”等短正文误删无关审计。旧审计里确实引用该记录 id 的正文摘要仍要打码。
3. **笔记存储域降级静默**：笔记存储域打开失败退为进程内表时，总览状态_API/健康自检必须有明确警告，说明主题笔记/纪要为仅内存态、重启会丢失；主存储正常时也不能显示全绿。手动记住已有的拒绝写入语义保持。
4. **旧管线热缓冲提前标记**：核实该问题所属旧事件/未决管线已被上一批整条移除；现行 notes 管线只在纪要成功落盘（或明确的空/仅派生纪要结论）后才把对应 L0 标为已消化，模型失败、配置失败或代际取消不提前移出检索池。补/核对等价回归并如实记录。如发现现行 notes 管线仍有同类提前标记，按同一原则修复。
5. **压缩事件早于注入被忽略 / 已压缩内容仍参与重复保护**：无论会话当前是否已有注入状态，收到 `compaction/*` 都要登记 shadow seq；`search.recentMessages` 等“这句已经说过”的判断不得再使用被压缩 shadow 的旧内容。压缩时若已有注入消息，原有字符回冲与 id 解禁保持。
6. **检索故障提示吃掉会话额度**：检索 unavailable / 未就绪提示虽可继续展示给用户，但不计入会话注入字符额度、不占用注入消息回冲登记；长时间故障后恢复，普通低证据主题笔记仍能按正常预算注入。
7. **停用工作区跳过的待提炼回合原始 L0 残留**：停止/跳过因工作区停用而不可处理的待提炼回合时，必须同时把对应未消化 L0 移出检索池（标记为已处理并同步 search；失败则保留待重试，不能假跳过）。包括启动/周期孤儿补登记遇到停用工作区时跳过的原始 L0；重新启用后不得让未清洗原文重新进入召回池。若后续用户重新启用并希望提取该段，只允许从会话日志按正常流程重新产生，不能把原始 L0 当普通可召回记忆。
8. **时间查询空窗仍关闭来源递减**：带时间说法的查询只有在时间窗确实命中、走“窗内优先”时才保留该特殊顺序；时间窗零命中时仍应对相关性结果应用同来源递减。

不做：不改真实存储/配置、不读真实数据、不清理历史库、不提交/推送、不下载模型；不重做旧事件/未决；不新增依赖或存储格式版本；不改真实模型路由与隐私工作区外发边界。

## 验收标准

- [x] AC1（linked worktree 子目录）：在临时夹具里构造 linked worktree 并配置其子目录为隐私/停用：解析结果保留 worktree 下路径，隐私/停用判定命中；同 worktree 的兄弟目录和主仓不误伤；写/采集/检索的现有入口沿用解析结果生效。
- [x] AC2（短记忆审计）：hard forget 一条正文为“好的”的记录后，引用其 id 的旧审计仍打码；不引用该 id、只是恰好含“好的”的无关审计保持原样；不再用正文子串匹配。
- [x] AC3（笔记存储降级）：notes 域打开失败时 API/总览健康明确告警仅内存态、重启丢失；正常持久化时不误报；客户端中英文案/构建及组件回归通过。
- [x] AC4（旧热缓冲提前标记）：确认旧管线已移除且现行 notes capture 仅在成功落纪要后标消化；模型失败/配置错误/取消不 markDigested；有测试证据或补充回归。
- [x] AC5（压缩联动）：会话在任何注入前收到 compaction 事件，shadow seq 仍写入 search 并过滤 `recentMessages`；已有注入状态时回冲/解禁回归不退化。
- [x] AC6（故障提示额度）：连续多轮检索不可用提示后，会话 usedChars 不增加；恢复后普通主题笔记仍能注入并正常计费。
- [x] AC7（停用跳过 L0）：停用工作区待提炼回合被 skip 后 L0 标消化并移出 search；重新启用/重启重建不召回原始 L0；markDigested 失败时不误标 outbox skipped；孤儿补登记路径也不残留可召回原始 L0；启用工作区正常补登记/消化不退化。
- [x] AC8（时间窗空窗）：带时间说法但时间窗零命中时，同来源重复仍递减；时间窗有命中时原有窗内优先/去重/limit 行为不变。
- [x] 全量 `npm test` 通过、静态约束 0 未满足、bundle 最新、`git diff --check` 通过；独立只读复核无阻塞 findings，文档（STATE/Brief/AGENTS 文档地图）同步。

## 约束与暂定假设

- 不新增配置项或数据格式字段；bug 修复用现有状态/表。
- 原用户已确认的镜像回退行为不在本批改动范围。
- 前序批次未提交改动保留，不回退、不混入无关重构。

## 计划与任务

- [x] T1：workspace 路径解析 + index 传参，修 linked worktree 子目录匹配并补回归。
- [x] T2：简化 hardForget 审计脱敏匹配并补短正文误伤回归。
- [x] T3：notes 存储降级状态从 store→API/健康→客户端提示贯通并补回归。
- [x] T4：核验/补强 hot L0 消化时机回归（旧管线问题不再存在）。
- [x] T5：压缩 shadow 早期登记 + 重复保护回归。
- [x] T6：故障提示与未就绪提示不扣会话额度 + 恢复回归。
- [x] T7：停用工作区跳过/孤儿补登记时撤离原始 L0 + 重启/重新启用回归。
- [x] T8：时间窗空窗恢复来源递减 + 回归。
- [x] T9：全量门禁、bundle、文档、独立只读复核并处理 findings。

## 验证证据

- AC1：`lib/workspace.js` 的 `createWorkspaceResolver` 接收 `privateWorkspaces`/`disabledWorkspaces`，对 linked worktree 用实际 `canonical`/`worktreeRoot` 做前缀判定，命中时保留 `worktreeRoot/subPath` 籍贯；缓存随归一化配置签名失效；`lib/index.js` 注入两类配置。`test/workspace.test.mjs` 新增 3 条覆盖 worktree 子目录/更深子目录隐私、顶层与子目录停用、兄弟目录/主仓/其他 worktree 不误伤、配置变化缓存失效。进入采集/检索等现有入口沿用同一 resolver；历史已经按旧规则归并成主仓 id 的行无法反推原 cwd，未做数据迁移。
- AC2：`lib/ops.js` `redactAudit(memoryId, sessionId)` 仅按结构化 `memoryId/targetId/refId` 或 `detail` 含记录 id 定位；移除正文前 120 字子串匹配。`test/r1a-ops.test.mjs` 新增短正文“好的”hard forget：引用该 id 的旧审计仍打码，仅含“好的”的同会话/其他无关审计保持原样，`forget-hard-redacted` 留痕一条；既有笔记/纪要/规则派生/热缓冲硬遗忘审计脱敏用例保持通过。
- AC3：`lib/store.js` 既有 `notesPersisted = notesDomain !== undefined`；`lib/api/observe.js stats()` 新增显式 `notesPersisted`，`overview().curation.persisted` 沿用；`lib/client/overview-health.js` 在主存储已落盘而 notes `notesPersisted=false`（或旧快照缺字段时 `curation.persisted=false`）新增 `notesStorage` 警告项，中英 i18n 写明“主题笔记与纪要仅保存在本次进程内存,重启丢失”；主存储整体内存态时只保留原总存储告警，不重复。`test/store.test.mjs` 用隔离 fake storageDomain 让 notes 域打开抛错，确认 `persisted=true/notesPersisted=false` 且主域写入正常；`test/observe-notes.test.mjs` 验证 API 字段/计数；`test/client-overview.test.mjs` 验证健康项/旧快照兜底/不误报。`npm run build:client` 重建 bundle 689477 字节，`client-overview/client-locale/client-bundle/client-config` 69 项通过。
- AC4：旧事件/未决提炼管线及 `lib/extract.js` 已在上一批整条移除，该“旧管线提前标记”状态机不再存在。现行 `lib/notes-capture.js` 只在纪要成功落盘（或明确空/已存在/仅派生等正常结论）后调用消化标记；模型配置错误走 `capture-deferred`、普通失败走重试、代际隔离丢弃均不标 L0 digested。新增 `test/capture-digest-order.test.mjs` 用隔离 boot 和普通模型失败验证：`capture-failed` 后 L0 仍 `digested=false`、不标 deadLettered，outbox 保持 pending 待退避重试，不产生纪要；既有 `write-path-review-fixes` 配置错误/热重建隔离与 `outbox-retry` 退避回归保持通过。独立复核补强 `markInputsDone`：纪要成功后若 `markDigested` 明确失败/抛错，整批 outbox 不提前删除，而是全部保持 pending 同一退避 60s 并自动调度；全部副本成功后统一 `markDone`。重试/重启对账后 `flushSession` 先用已落盘 `store.captures` 的会话与回合/seq 覆盖范围识别已捕获旧批，只补标记，绝不把旧批与新到的 pending 混成新批次再调模型；同时 activePending 严格 FIFO，更早的未停用待提炼回合仍在退避时不会越过它先处理后续行（后续停用行仍独立扫描撤离），避免捕获范围跨过未处理中间回合。回归为双回合 A/B 部分标记失败 → 新到 C → `outbox.reconcile` 清旧退避 → 重试：`llmCalls=2`（初始 A/B 一次 + C 一次），`captures=2`（原 A/B 纪要覆盖 turn1–2、新纪要仅覆盖 turn3），三条 L0 均消化并移出检索池、outbox 最终清空。残余边界：若整批模型结论为空且未保存任何派生纪要，之后此时标记失败，没有持久捕获范围可作“已捕获”证据，重试可能再次调用模型得到空结论（不会写出重复纪要）；这属于特例。
- AC5：`lib/inject.js` session/event 去掉 `sessionState` 缺失提前返回；`pickShadowedSeqs` 兼容 `data.shadowedSeqs`、`data.summary.shadowedSeqs`、顶层 summary 等形状；`reconcileCompaction` 总是先 `search.markShadowed`，只有已有注入状态才读日志回冲/解禁。`lib/search.js isRecordShadowed` 对回合区间 `startSeq/endSeq` 按区间内任一被 shadow 的实际 surface seq 判折叠（适配宿主 shadowedSeqs 不含 turn 边界）、单 `seq` 直接匹配、无区间普通消息不误伤；`recentMessages` 复用该判定过滤。新增 `test/injection-session-fixes.test.mjs` 7 条覆盖从未注入时最早压缩、summary 嵌套形状、无区间不误伤/单 seq 过滤、已有注入态字符回冲+id 解禁等，全部通过。
- AC6：`lib/inject.js` 未就绪首次提示与每轮检索不可用提示改为只展示：不再增加 `state.usedChars`、不写 `injectedMsgs`/不回冲占额；真正注入的 note/hot 仍计字符并登记回冲。`test/injection-session-fixes.test.mjs` 覆盖故障提示多轮不占额度、恢复后普通低证据主题笔记可注入、真实 note/hot 计费与预算仍生效。
- AC7：`lib/outbox.js` 新增导出 `evacuateTurnL0({store,hotbuffer,sessionId,turn})`，将该回合所有未 hidden L0 副本交 `markDigested`（同步移出 search，幂等，不改正文/hidden）；`registerOrphans` 新可选 `onSkipped`，并允许 async `skip`。`lib/notes-capture.js flushSession` 停用判定前移到路线解析前，先撤离 L0 成功后才 bestEffort 将 outbox 标 skipped；撤离返回失败/抛错保持 pending、写入同一 60s 退避并自动 `scheduleNextRetry`，写不含正文的 `capture-skip-failed` 审计；停用扫描用 `outbox.pendingFor(sessionId,{includeBackoff:true})` 覆盖仍在退避的停用行，非停用行仍仅到期才进入 activePending。独立只读复核发现的“启用期间写入、之后才停用 linked worktree/子目录导致旧主仓 workspaceId 不命中”阻塞已修复：新导出 `isTurnWorkspaceDisabled` 同时看已存 `workspaceId`、`worktreeRoot`，并从回合缓存 cwd / `sessionQuery.readSession` 的 `session.cwd|header.cwd` 按当前配置 `workspace.resolve` 重算（`lib/index.js` 给 capture 传 workspace，backfillOrphanL0 的 async skip 用同一 helper）。拿不到 cwd 且仅配子目录规则时不猜测兄弟目录，停用整个 worktree 仍仅凭 worktreeRoot 命中。`lib/index.js` 注入 disabledWorkspaces，backfillOrphanL0 的 onSkipped 撤离停用孤儿，失败写 `orphan-l0-skip-failed` 留待下轮重试。`test/worktree-retention-fixes.test.mjs` 8 条覆盖 flush 跳过/L0 移出检索池/重新启用与重启重建不召回、退避中停用行也立即撤离、markDigested 失败保持 pending 并自动调度重试、孤儿撤离幂等、启动接线与重新启用不复活、旧 id 子目录停用后按 cwd 重解析撤离且兄弟目录正常采集、worktree 顶层仅凭 worktreeRoot 命中/无 cwd 子目录规则不误伤、启动补登记旧孤儿按 cwd 撤离、双回合部分标记失败整批保留重放不重复调模型；既有及新增相关回归全通过。
- AC8：`lib/search.js` 时间窗分支只有在 `inWindow.length>0` 时标记 `hasWindowHits`；空窗回落到 `selectDiverseHits(ranked, limit, { penalty: policy.diversityPenalty })`，有命中时保留窗内优先合并顺序。新增 `test/timewindow-diversity.test.mjs` 2 条：空窗结果与不传 `timeWindowLane` 一致且另一来源进入前 5；有命中时保持原窗内优先、去重与 limit。
- 全量门禁：本批复验后 `npm test` 退出码 0，**1002 tests / 997 pass / 0 fail / 5 skipped**（较修复前基线 +4 条专属回归都在 `test/worktree-retention-fixes.test.mjs`，其余新文件用例计入总计；5 skipped 仍为既有 Windows symlink/边车平台条件跳过）；`check:seams` 12 项通过；36 条静态文本约束 0 未满足（只证源码文本/默认值，不替代运行时）；bundle 最新 689477 字节/13717 行；`git diff --check` 通过。
- 未验证与剩余风险：linked worktree 子目录的已存旧行若 `workspaceId` 已归并主仓且 `worktreeRoot` 只到 worktree 顶层，之后只停用某子目录时依赖会话日志/回合缓存可读到原 cwd；读不到 cwd 时不猜测兄弟目录（不误伤），该边界旧行可能按未停用处理，停用整个 worktree 仍可凭 worktreeRoot 命中。历史已写数据不迁移、不修改真实库/配置；历史审计脱敏按记录 id 引用，若旧审计行完全没有 id 字段而只携带正文则不会猜测打码（避免再次误伤无关审计），代价是该类非标准旧行需另查；notes 存储域降级只显式告警并保留内存写入/手动记住拒绝语义，不热重建存储；压缩 shadow 判定是回合级：宿主若只 shadow 一个回合内部分 surface 消息，`recentMessages` 保守过滤该整回合且 L0 仅按整个回合区间重叠解禁，仓库没有真实宿主部分回合 shadow 的实证，本批不改消息级结构；旧格式纪要缺少完整回合/seq 区间时不参与覆盖复用，只会走正常采集，不会误跳过；整批模型结论为空且未落任何派生纪要后若恰好标记失败，没有持久捕获范围可作“已捕获”证据，重试可能再次调用模型得到空结论（不会重复写纪要）；真实 DSH 宿主试用留用户验收。

## L2 补充

- 选定方案与理由：沿用现有路径/检索/注入/存储结构做最小边界修复，不新增持久字段。
- 不可逆/外部操作单独确认：无；仅隔离临时夹具。
- 失败路径与回滚：代码改动可逐项回退；存储域降级只暴露警告不删除数据；跳过停用回合只标记 L0 已处理不物理删除、不读真实库。
- 独立复核：未参与本批实现的只读 reviewer `edge-bug-reviewer` 经多轮复核并重新运行相关隔离测试/探针。最终结论：**全部阻塞已关闭，未发现新的阻塞项**。复核过程中发现并已修复的三项失败路径：① 启用期间写入的 linked worktree 旧 `workspaceId` 在之后停用子目录时未命中 → 增加 cwd/worktreeRoot 当前配置重解析并覆盖 flush、孤儿补登记、退避行；② 纪要落盘后 `markDigested` 失败仍删 outbox → 整批保留并自动退避补标；③ 部分标记失败后新增 pending/重启清退避导致批次漂移重复调模型 → 已落盘纪要覆盖范围优先只补标 + activePending 严格 FIFO，回归覆盖 A/B 失败后新到 C 再 reconcile 的完整链条。最终 reviewer 独立复验 `worktree-retention-fixes/capture-digest-order/outbox-retry/outbox-backoff/notes-pipeline` 34 项通过。未解决阻塞 findings：无；剩余边界见上条。
