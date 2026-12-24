# 压缩 shadow 精确到单条消息

- 阶段：待验收（实现与全量门禁通过，独立复核无阻塞，待用户确认）
- 档位：L2（压缩联动跨回合缓存、检索/注入资格与近期重复保护；涉及记忆是否自动重新注入的行为边界，需独立复核；预计不改持久化格式或配置）
- 日期：2026-12-22
- 用户确认依据：用户 2026-12-22 就“压缩聊天按一整轮处理”的剩余边界询问修法；助手提出将压缩识别与近期重复保护从按轮次细化到按单条消息，提取纪要/整理仍按整轮，整轮原始记录仅在全轮确认被压缩后才重新放开。用户回复“就是从对话的轮次变成准确的消息吗？”确认后明确回复“可以，没问题。”批准该方案。

## 背景与目标

上一批修通了压缩事件早于首次注入仍登记 shadow，但判定粒度是整轮：回合缓存只把一轮里的用户/助手文本按 turn/start、turn/end 的起止 seq 合并；只要区间里有任一 surface 消息 seq 被 shadow，就把整轮消息都当成已压缩（`recentMessages` 过度过滤），同时整轮原始 L0 或带来源区间的派生记忆也因任一重叠就解禁重新参与自动注入（部分折叠时可能过度放开）。

目标：在插件运行期把“哪几条消息被压缩”记准；近期重复保护逐条排除真正被折叠的消息；整轮原文/来源区间记录仍按完整覆盖保守解禁。提取纪要、整理、常驻层、手动召回等不因此改变。

## 范围与验收

1. **AC1 每条可见消息携带自己的 seq**：`TurnTracker` 在接收 live `user/message`、`assistant/message` 时，为每条进入近期对话的用户/助手文本记录自己的 `seq`；同一事件有多个文本块时共享该事件 seq；插件注入消息、思考块和非可见内容不进入近期消息。`recentMessages` 返回的每条消息带自己的 `seq`（仍保留原角色、文本），不再用整轮起止位置代替。`eventsToTurnParts` 对 userTexts/assistantTexts/toolCalls 等既有输出及纪要/整理使用的整轮文本保持原语义。漏 `turn/start` 的隐式缓冲先暂存未绑定回合号，遇本轮首个带 `data.turn` 的助手/工具/结束事件绑定真实 turn（不拿占位 0 拒收整轮后续事件），无任何真实 turn 时 pkg.turn 与缓存键统一回退 0；畸形 user/message 缺 `content` 数组不记位置也不造文本。
2. **AC2 精确跟踪整轮 surface 消息集合**：缓存回合同时记录该回合属于原始对话的 surface 消息 seq 集合，包括有效用户消息（含 content 数组）、助手消息（即使只有工具调用/思考或文本为空）与有效工具结果；不含 turn/start、turn/end、插件注入、插件自身审计、畸形 user 事件等非原始/无效消息。隐式缓冲绑定真实 turn 后助手与工具位置完整保留。该信息只作运行期判断，不新增持久化字段/不改存储版本。
3. **AC3 近期消息过滤接口逐条精确**：`search.recentMessages` 仅排除 `seq` 本身已被 shadow 的条目；同一轮中未被折叠的消息继续返回，整轮全被折叠时返回空，无 `seq` 的普通消息不误伤。**复核重要事实**：全仓生产代码目前没有任何地方调用 `search.recentMessages`（`lib/inject.js` 只余旧注释，自动注入主链不消费它）；它是 search 暴露的接口与测试对象，因此本项只修正该接口语义，不宣称改变当前每轮自动注入的重复提醒。真正仍在生产自动注入生效的是 AC4 的整轮原文/派生记忆解禁。
4. **AC4 整轮原文与派生记录只在完整覆盖后解禁**：对带 `startSeq/endSeq`（L0）或 `sourceRange`（本会话派生记忆）的记录，真实 TurnTracker 只有在区间**恰好等于一个仍缓存的完整回合包**且该包具备完整 surface 消息集合时，才返回该回合全部原始 surface seq；集合非空且每条都被 shadow 才视为完整折叠/允许按原规则解禁。只有部分消息被 shadow、跨多个回合、区间不是完整回合边界、命中被淘汰/被丢弃回合、旧缓存包缺位置信息或范围未知时，一律保守不解禁自动注入（手动回忆/owner 等既有入口不受该判定影响）。完整覆盖单个回合时原有自动注入解禁回归保持。
5. **AC5 兼容与边界**：旧/合成调用方直接提供给 search 的近期消息若无 `seq` 不按整轮区间误删；无法查询回合消息集合的轻量替身沿用既有区间回退（仅供非 TurnTracker 替身兼容）。真实 `TurnTracker` 总是走逐条精确过滤与“单个完整缓存回合全覆盖”保守解禁。不改变压缩事件解析（`data.shadowedSeqs`、`summary.shadowedSeqs` 等）、不新增配置、不改存储 schema/主域版本、不写真实数据。

## 非目标

- 不实现分支来源标签功能；不改真实 DSH 宿主压缩策略。
- 不把 L0 原始正文切块/分段存储；半轮折叠时整轮原文只保守不解禁。
- 不改 `recentUserTexts` 的查询增强用途（它用于拼用户意图/指代，不是“已经说过”的证据），不改变纪要/主题笔记提取时按整轮读取原文。

## 选定方案与理由

- **选定**：TurnTracker 运行期逐消息记录 `{role,text,seq}` 与回合 `surfaceSeqs`；search 将近期消息过滤与整轮记录解禁分开：
  - 近期消息：`seq` 精确命中 shadow 集合即排除；
  - L0/派生记录：通过 TurnTracker 查询范围内已知 surface seq 集合，非空且全部被 shadow 才解禁；范围未知或仅部分命中一律不放开。
- 理由：贴合宿主 compaction 事件列 surface 节点 seq 的实际形状；解决过度过滤和过度放开两端；无需迁移既有存储；风险隔离在运行时检索/注入联动。
- 否决：继续区间任一重叠（问题保留）；把整轮原文按半轮注入（L0 无逐段结构，改动大且风险高）；把非 surface 的 turn 边界也当消息（宿主不会列出，永远无法完整覆盖）。

## 约束、回滚与风险

- 只改 `lib/turns.js`、`lib/search.js`（必要时仅调整 `lib/inject.js` 以传递消息元数据/保持纯函数）及测试、文档；不改 schema/存储版本/配置/客户端。
- 运行期 shadow/回合缓存本来就随进程生命周期，重启后按既有行为从新事件重建；旧缓存数据不需要迁移。
- 失败路径保持原口径：压缩事件早于注入仍先登记；缺消息位置时不解禁整轮原文，不误放开。
- 回滚：代码/测试改动可逐项回退，无数据迁移或真实环境操作。

## 任务

- [x] Brief 落盘（用户已批准方案）。
- [x] TurnTracker / eventsToTurnParts 逐消息 seq 与 surface seq 集合。
- [x] search 精确过滤 recentMessages；整轮记录仅在完整 shadow 后解禁。
- [x] 补精确部分折叠、全折叠解禁、无 seq/替身兼容、已有回冲解禁回归。
- [x] 全量门禁、文档同步、独立只读复核并处理 findings。

## 验证证据

- AC1：`lib/turns.js` 的 `eventsToTurnParts` 保留原 userTexts/assistantTexts/thinkingTexts/toolCalls/truncated 输出，同时新增 `messages: [{role,text,seq}]`；live `TurnTracker.onEvent` 将每个事件解析出的消息（每条自己的事件 seq）并入回合缓存，pkg 的 `messages` 随回合保存。`recentMessages` 优先按 `pkg.messages` 返回每条自己的 `{role,text,seq}`，旧缓存包无逐条位置才回退原整轮 text/startSeq/endSeq 形状。工具调用前后的助手文本、同一事件多文本块均用各自事件 seq；插件注入 source 在 `eventsToTurnParts` 既有过滤处被排除。新增 `test/message-level-compaction-shadow.test.mjs` 的 TurnTracker 用例锁定 pkg.messages 的 seq 为 [1,2,5]，原 userTexts/assistantTexts/toolCalls 仍按整轮输出；另补隐式缓冲回归（无 turn/start，user seq10 无 turn → assistant seq11/tool seq12/assistant seq13/turn/end seq14 均 turn7），断言 pkg.turn=7、不落占位0缓存、助手文本/工具/逐条消息/surfaceSeqs=[10,11,12,13] 完整，避免半途载入被误判整轮折叠；另锁定连 turn/end 都缺回合号时 pkg.turn=0 且 cachedTurn(...,0) 可取回同一包。
- AC2：`TurnTracker` 运行期回合缓存新增 `surfaceSeqs`：eventsToTurnParts 对有效原始用户消息（source.kind=user）、有效 assistant/message（即使只有工具调用/思考/无可见文本）与有效 tool/result 记录各自事件 seq；不含 turn/start、turn/end、插件注入或审计。独立复核发现按“最老/最新边界 + 有重叠”会把中间缺回合/旧包误拼成完整集合，已收紧：`surfaceSeqsInRange(sessionId,start,end)` 仅当区间恰好等于一个仍缓存且带 `surfaceSeqs` 数组的已完成回合包 `startSeq/endSeq` 时返回该回合全部 surface seq；跨回合、非完整边界、淘汰、`dropTurn`、缺字段均返回 undefined。新测试断言含无文本工具结果与工具前后两条助手文本的回合 surfaceSeqs=[1,2,3,5]，排除 turn 边界 0/6 与插件注入 4；同时锁定多回合区间、非边界切片、dropTurn 后与缺字段旧包均 undefined；隐式绑定用例锁定完整 surfaceSeqs=[10,11,12,13]，畸形缺 content/字符串 content 的 user 不记 surface。未改任何持久化 schema/域版本。
- AC3：`lib/search.js` 新增 `isMessageShadowed`，`recentMessages` 逐条只排除 `message.seq` 在 shadow 集合中的条目。新测试喂入带工具调用的一轮，先 shadow [1,2,3]（用户、工具前助手、工具结果），`recentMessages` 仍返回未折叠的最终助手消息（seq 5）；再 shadow [5] 后返回空。无 seq 的普通消息不按区间误删；轻量替身带单 seq 消息仍精确过滤。已有 `test/injection-session-fixes.test.mjs` 的“从未注入即压缩”“summary 嵌套形状”“已有注入状态字符回冲+id 解禁”回归保持通过。**范围更正**：独立复核确认生产自动注入目前不调用 `search.recentMessages`，因此上述过滤只对接口/测试生效，不改变现网每轮提醒；不再重复上一批“已消除近期输出重复”的过强表述。
- AC4：`lib/search.js isRecordShadowed` 对带 `startSeq/endSeq` 或 `sourceRange` 的记录，真实 TurnTracker 走单个完整缓存回合的 surface 全覆盖判定；部分覆盖、空集合、跨回合、非完整边界、淘汰/丢弃/缺位置信息均返回 false（保守不解禁）。新测试用本会话 L0 验证：部分折叠 [1,2,3] 时原文仍不自动注入；补 shadow [5] 完整覆盖该回合后 L0 自动注入命中。带 `sourceRange={startSeq:10,endSeq:16}`（精确对应一个完整回合）的派生记忆部分 shadow [11,12,13] 不解禁，补 [15] 后解禁；跨两回合的 `10..25` 即使两轮全部已知 surface seq 都被 shadow 仍不解禁；空 TurnTracker 覆盖完整数字区间也不解禁。`recentUserTexts` 保持原整轮输出。
- AC5：轻量替身没有 `surfaceSeqsInRange` 时，整轮记录沿用旧区间重叠回退（仅供非 TurnTracker 替身兼容）；真实 TurnTracker 始终走逐条精确过滤与单个完整回合全覆盖的保守解禁。无新增配置/存储字段/迁移；未改客户端 bundle。`lib/inject.js` 未改，压缩事件解析与已有回冲/解禁逻辑不变。
- 全量门禁：`npm test` 退出码 0，**1011 tests / 1006 pass / 0 fail / 5 skipped**（较上批 1006 增加 5 条专属回归：原 4 条 + 隐式缓冲绑定；5 skipped 仍为既有平台条件跳过）；`check:seams` 12 项通过；36 条静态文本约束 0 未满足（仅源码文本/默认值，不代替运行时）；bundle 最新 689477 字节/13717 行；`git diff --check` 通过。
- 未验证与剩余风险：未在真实 DSH 宿主上观察真实 compaction 事件/部分折叠场景；生产自动注入未调用 `search.recentMessages`，本批只修准该接口，不恢复/接入已不在主链的上下文重复保护功能；TurnTracker 回合缓存只保留近期 30 轮，冷会话/重启、多回合来源区间、被淘汰或丢弃/旧包缺位置信息时，整轮原文或派生记忆保持保守不解禁自动注入，需要手动召回；手动召回、纪要/整理仍按整轮读取，未改为逐条；分支标签功能不在本批范围。

## L2 补充

- 不可逆/外部操作：无，仅源码/测试/文档；不触碰真实记忆库、配置或宿主。
- 回滚：回退源码与测试即可，无存储格式/数据变更。
- 独立复核：未参与本批实现的只读 reviewer `message-shadow-reviewer` 完成多轮复核，**无阻塞/High/Medium findings**，修订后 AC1–AC5 均落实。复核发现并已处理的关键项：① 原 `surfaceSeqsInRange` 仅按最老/最新边界与重叠会把中间缺回合/旧包拼成完整集合，现改为只接受恰好一个完整缓存回合并在跨回合/非边界/淘汰/dropTurn/缺字段时保守返回 undefined，补多回合与缺口回归；② 核实生产自动注入无 `search.recentMessages` 调用方，已如实收缩 AC3 为接口契约，不宣称改变每轮提醒；③ 漏 `turn/start` 的 user 开头隐式缓冲曾用占位0拒绝后续 turn7 的助手/工具，现延后绑定真实 turn 并补完整回归；④ 畸形 user 缺 content 不计 surface；⑤ 极旧 `turn/end` 缺回合号时缓存键与 pkg.turn 统一用 0。reviewer 定向回归 `message-level-compaction-shadow + injection-session-fixes + r22-query + session-format` 23/23 通过，并做隔离探针与相邻回归，无新阻塞。非阻塞残余：畸形 assistant/tool 角色组合仍可能被保守计入 surface（真实宿主编码器会拒绝角色混用，只可能延迟解禁不会过度放开）。
