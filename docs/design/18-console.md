---
id: 18
title: "记忆控制台:九入口外壳、共享数据层与只读工作台(§18)"
verified: 2026-12-16
code: [lib/client/shell.js, lib/client/store.js, lib/client/runtime.js, lib/client/components.js, lib/client/overview-card.js, lib/client/overview-health.js, lib/client/browse-card.js, lib/client/browse-detail.js, lib/client/rules-card.js, lib/client/profile-card.js, lib/client/soul-card.js, lib/client/recall-card.js, lib/client/recall-views.js, lib/client/config-card.js, lib/client/config-editors.js, lib/client/config-fields.js, lib/client/audit-card.js, lib/client/locale.js, lib/client/css.js, lib/client/index.js, lib/client/i18n/rules.js, lib/client/css/rules.js]
---

# §18 记忆控制台：九入口外壳、共享数据层与只读工作台

**这份文档管什么**：浏览器半「记忆」控制台长什么样、九个一级入口怎么排、页面之间怎么共享和刷新数据、每页的状态与操作边界，以及为这些行为新增的只读接口和语义保护。它不管记忆怎么提炼、怎么检索、怎么注入、怎么落盘；那些分别归 §1–§5、§14、§16。

**说人话**：以前控制台把运维指标和常用操作挤在同一屏，记忆、律法、SOUL 提议也混着展示。现在九个入口都留在明面上，按「日常使用 / 常驻设定 / 管理」分组；总览先回答“有没有问题、要你决定什么、最近学到什么”，想调参、看日志、改配置再点进去。页面各管各的数据，但共享同一份总览：你在任意页写入成功后，页头摘要和待办徽标会跟着更新。

**动代码前必须知道**：① 浏览器半由宿主注入 React，只用 `runtime.js` 的 `react.h()` 与既有 hooks，手写 `h()`，没有 JSX、没有新增依赖；`lib/client/**` 改动后必须运行 `node tools/build-client.mjs` 重建 `lib/client.js`，生成物禁止手改。② `shell.js` 的 `TABS` / `NAV_GROUPS` 是九入口与分组的唯一来源；槽位、`NS` 与 `order=20` 仍由 `index.js` 和 §8 管。③ 共享 store 在每个 `MemoryPage` 实例内创建，不放模块级；任何写成功都要让受影响域失效并重取总览，文档编辑器的未保存草稿永远优先于外部刷新。④ 通用记忆接口只处理 `event` / `pending`；律法与 SOUL 只能走各自专用通道，通用归档/恢复/隐藏对它们必须拒绝并返回稳定错误码。⑤ 本次没有改存储版本、记录结构、检索/排序/注入算法，也没有新增配置键或运行时依赖。⑥ `model-panel.js` 的下载/校验机制仍归 §5，`identity-card.js` 的身份层规则仍归 §17；本文件管它们在控制台里的落位、分组与交互约束。

## 18.1 导航与外壳

九个页面全部是一级入口，顺序固定为：

| 分组 | 入口（按显示顺序） |
|---|---|
| 日常使用 | 总览 `overview` → 记忆 `memories` → 召回 `recall` |
| 常驻设定 | 画像 `profile` → 身份 `identity` → SOUL `soul` → 律法 `rules` |
| 管理 | 配置 `config` → 审计 `audit` |

分组只负责视觉与排布，不折叠、不合并入口。页签支持左右方向键、Home、End 在九个入口间移动，`aria-selected` 只标记当前页；首次进入的页签才挂载，之后保持挂载以保留筛选和草稿。页签容器仍是一个 `tablist`，三组是其中的展示分组。

页头只保留一枚全局状态摘要和刷新按钮。摘要从与总览相同的 `healthItems()` 判定读取共享总览：正常显示「运行正常」，有告警显示「N 项需注意」，总览从未读到显示读取失败；刷新失败但已有旧数据时明确说“显示上次数据”，不清空旧看板。点击摘要回总览。

待办徽标只属于「律法」与「SOUL」：数字来自 `overview.decisions.rules.count` 与 `overview.decisions.soul.count`，只统计待处理的候选/提议，不含普通记忆的暂存数。其他入口不显示待办气泡。

页头「刷新」同时重取总览并推进 `refreshKey`，让当前页按自己的规则重读；它不写配置。有未保存草稿的页面只给“已保留草稿、未覆盖”的提示，不拿远端内容覆盖；干净页面才重读。

## 18.2 共享 store 与刷新纪律

`lib/client/store.js` 的 `createConsoleStore()` 保存 `{ overview, overviewError, overviewLoading, overviewUpdatedAt, revisions }`，并用 `useSyncExternalStore` 分发给订阅者。`overview` 的加载、失败与重取由 store 统一管理：重取期间保留旧数据，成功后替换；失败只记录错误，不清空旧数据；用请求序号丢弃过期响应。`scheduleOverviewRefresh(delay)` 用于连续写配置后的防抖重取。

`invalidate(...domains)` 只推进域计数器（`memories`、`rules`、`soul`、`profile`、`identity`、`audit`、`recall`、`config`、`hot`、`topics`），`afterMutation(...domains)` 先失效再重取总览。页面在写成功后调用它，因此页头摘要、待办数字、总览待决定/最近入库无需等用户点刷新。页面自己的列表或详情仍由各页在写成功后立即重取；共享总览的刷新不替代页面请求。

所有日期时间面向用户时用本地时区：当天只显示时分，当年显示月日与时分，跨年补年份；悬停或详情里保留带秒完整时间。无效时间显示占位符，不猜成当前时间。

错误就地反馈：

- 列表首次加载失败显示错误和重试；已有结果时刷新失败保留旧结果并标明“显示的是上次读取结果”，不把旧内容伪装成新结果。
- 内存详情内的写操作、复制、来源展开失败只在该详情/操作处提示，不再写到列表顶部；加载详情的失败也在详情栏显示并给重试。
- 轻量写操作成功给短反馈或即时状态变化；失败保留操作前的可见状态与输入，按钮解除忙碌。不可逆操作（彻底隐藏、清空反馈标注、配置卸载内核/重下模型、归档律法）统一原地两步确认，不调用浏览器原生确认框。

## 18.3 总览：工作台，不是指标墙

总览数据仍由 `overview` 一次读取。新增只读字段与旧字段并存：`memoryStats` 只统计未隐藏的 `event`/`pending`（`active/staged/archived`）；`decisions.rules` 与 `decisions.soul` 各含 `{ count, items }`，只含 `staged` 且未隐藏的候选项（`items` 各最多三条，`count` 是全量）；`recentLearned` 是最近入库的普通长期记忆摘录（最多五条）。律法常驻预算由律法页读取 `list` 返回的 `ruleBudget`，不塞回总览首屏。旧 `stats`、`kinds`、`usage`、`embedding` 等字段保留给现有调用方。

页面从上到下：

1. **需要留意**：`healthItems()` 中 `warn` 项排在最前，显示原因与可执行去处（配置对应分组、审计等）；没有告警不渲染空卡片。
2. **需要你决定**：只有 `decisions` 计数大于零才出现。律法候选给数量、首条内容预览与“去律法页处理”，到达后候选区获得一次性焦点高亮；SOUL 提议给数量与理由/内容预览、“查看差异”直达对应提议的对比，按提议 id 真正打开差异覆盖层而不仅是切页，关闭后重渲染不自动再开，也不自动采纳。
3. **最近入库**：最多五条普通长期记忆，显示时间、类型/暂存标记、摘录、工作区与“查看”；查看会跳到记忆页并打开该条详情。空时给一句新用户可理解的说明而不是占位指标。
4. **最近召回**：展示最近五条注入/跳过记录（时间、模式、原因、条数/字符、质量、投票摘要），按需展开条目或标注。未展开不额外请求；首次展开才拉 `injections` 明细与累计反馈统计。标注成功只局部更新该条并同步统计，不重拉整页。服务端明确返回 `persisted:false` 或部分成功错误码时保留内存状态但就地说明“重启后会丢”；其他失败回退本次乐观更新。清空标注需原地二次确认。服务端标记 `detailAvailable:false` 且无条目时显示不可展开标注，不伪装成“记录已不在”。
5. **运行详情**：默认折叠，有告警时自动展开一次。折叠时不请求也不渲染重内容；展开后才看到关键数字（真实长期记忆、热缓冲、提炼队列、向量覆盖）、健康自检清单、今日用量、记忆类型/状态构成与手动维护（立即归并/立即整理，两者均两步确认）。主题概览不再放总览，改在记忆页「按主题」查看。

总览的“最近注入”统一使用服务端归一化后的记录形状（§18.8）；重启后仍能显示持久化的最近记录，旧记录缺少正文时只对那一条显示“正文已不可查看”。

## 18.4 记忆页：长期记忆 / 刚说过的话 / 按主题

记忆页有三个子视图，共用子页签切换：

### 长期记忆

这里的列表与搜索都显式带 `scope:"memory"`：只返回普通长期记忆 `event` / `pending`，分面计数和总数也只算它们；律法由律法页读取，SOUL 提议/版本由 SOUL 快照读取，热缓冲由单独子视图读取。支持既有状态/类型/工作区/排序/字面搜索与语义搜索（限定范围；语义命中过滤后为空时在该范围内字面回退，隐私拦截语义保持），并新增精确 `topic` 筛选，与工作区同时生效。

桌面是主从布局：左侧列表、右侧详情；窄屏只显示其一，选中后进入详情，详情顶部“返回列表”回到列表。列表行只负责选中，不在行内嵌确认/拒绝按钮；写操作全部在详情里，针对普通记忆的状态/敏感/归档/恢复/彻底隐藏与暂存确认/拒绝。彻底隐藏必须在详情内两步确认并写清不可恢复后果。风险标记（如 `suspect:true`）在详情中有可见徽章与解释性提示，不只存在字段里。

详情正文优先，其次是来源与时间；来源轮次可显式展开（失败如实就地显示），证据时间线和技术细节默认折叠。查看详情或写后重读都用序号防竞态；轮换选中的迟到响应不得覆盖当前详情。

支持从总览或其它页带 `{recordId}` 跳入并选中该记录；即使它不在当前第一页列表里，也通过 `detail` 读取后展示。列表的“最近入库”点击走同一路径。

### 刚说过的话（热缓冲只读）

新增只读动作 `hotList`，分页倒序列出 `store.hotbuffer` 原始条目，支持工作区、`since` 时间下界与字面关键词过滤，排除 `hidden`；不读长期记忆表，不包含律法/SOUL。列表行给摘录、工作区、时间、是否已消化、敏感标记；点开调用既有 `detail` 读取正文（`hb_…`）。整个子视图没有任何编辑、归档、确认、标敏感或删除按钮；保留策略/TTL、提炼与向量路径不变。返回的 `excerpt` 已受隐藏/隐私规则约束，详情仍按既有所有者视图读原文；来源可展开（只读 `expandSource`，失败就地说明），只读不等于丢掉证据来源。

### 按主题

读取总览里整理层生成的主题概览（`topics.rows`），每个主题显示名称、概述、活跃事件数、工作区与最近活动时间。点开主题回到「长期记忆」并带入精确 `topic` 与 `workspaceId`；筛选条显示可清除的主题标签。主题条目本身只读，不新增、不改写；没有主题时说明由整理层生成。

## 18.5 常驻设定：画像 / 身份 / SOUL

三页共用“只读预览 + 页内编辑”的文档交互：默认显示排版后的正文和页头元信息（路径/来源、上限、字符统计等），点「编辑」进入页内文本区；保存、放弃、重新读取共用同一套状态机。

- 保存按钮只在内容确有改动（`draft !== loaded`）且未超上限时可用；未改动禁用，SOUL 不会再因为点保存而生成空版本。保存中互斥，重复点击不发第二个写请求。
- 保存/重读失败在编辑块内就地可见并用 `role=alert` 播报；成功给短状态；失败保留草稿。
- 有未保存草稿时，页头刷新/外部 `refreshKey` 不覆盖草稿，并就地提示已保留；干净时才重读。切走页签再回来草稿仍在。
- 文本被服务端截断（如 SOUL 快照 `truncated:true`）时显示截断提示且禁止用预览写回；上限优先读服务端字段（画像 `maxChars`、身份 `maxChars`），缺省才用旧默认值，不在别处另写一套限额。
- 身份卡仍无版本历史；画像与身份直接写文件，不新增版本层。

SOUL 额外规则：

- 页内编辑只负责当前 SOUL 正文；全屏覆盖层仅用于「差异对比」与「全部历史」抽屉/查看，不再承载常驻编辑。全屏层必须能键盘关闭（Esc）并把焦点还原到触发点。
- “编辑”与“全部历史”是两个独立入口；打开历史只读查看，不进入编辑。
- 采纳提议仍走专用 `soulAdoptProposal`：冲突返回 `soul-conflict` 时在覆盖层内强确认并显式带 `force:true`；忽略走 `soulIgnoreProposal` 并保留理由。保存失败、采纳/忽略失败、回滚失败都在触发处可见，不能只写在背后卡片上。
- 回滚、日预算/提议开关、大改提示、版本差异、历史只读等既有安全语义保留；成功后通知共享 store 刷新总览徽标/摘要。

## 18.6 律法：候选 / 已生效 / 已归档

页面只通过 `list {kind:"rule"}` 读取律法记录，不使用普通记忆列表；统一称呼为「候选」「已生效」「已归档」，不再显示“删除”或“确认/拒绝”。

- **候选（staged）**：展示内容、来源、待决定状态；动作只有「采纳」`ruleAdopt` 与「忽略」`ruleIgnore`。采纳后受常驻预算约束每轮随系统提示注入（不进检索、不占单轮记忆预算）；忽略只是归档，不删除。
- **已生效（active）**：展示是否实际常驻（`resident`）。「归档」先原地二次确认，调用 `ruleArchive`，只把状态改为归档；不再用通用 `archive`。
- **已归档（archived）**：默认折叠在“已归档”段，展开可见；唯一操作「重新作为候选」调用 `ruleRestore`，把状态恢复为 `staged` 并清掉会把候选误当生效的状态；它不会直接生效，用户必须再次采纳。
- 页面读取 `ruleBudget` 并显示常驻预算：上限、已用字符、实际常驻条数、已生效总数、超出预算数。某条 active 是否常驻以后端 `resident` 为准，口径与 `lib/sections.js` 的 `registerRules` 一致，前端不另算顺序。超出预算时解释“生效但不会注入”的原因。
- 因预算/历史被归档的候选回到 staged 后，必须再次通过 `ruleAdopt` 才生效；任何情况下普通记忆通道都不能复活律法。

## 18.7 召回、配置、审计

### 召回试验（只读）

运行后结果区明确标注本次结果对应的查询、工作区、条数与时间。输入在运行后被修改时不清空旧结果，但显示“输入已修改，下方仍是上次运行的结果”；重新运行原子替换结果，清空复位并作废在途请求。区分无命中、语义不可用、隐私拦截和未运行。

`recallPreview` 响应透传已有检索诊断到 `diagnostics`（如向量模型、维度、未向量化或维度不符事实、候选池/命中计数等），并在 `budgets` 带单轮与会话上限（含 `sessionInjectMaxChars`）。前端对缺失字段显示“未知/不显示”，不把缺省当零；不改变检索、打分、注入计算，也不增加写动作。

### 配置（按任务分组）

配置页仍是唯一改插件配置的入口，配置键与 schema 不变；`GROUPS` 仍导出全部 volatile 字段，`SOUL_FIELDS` 的二个字段仍在 SOUL 页。页面按任务顺序分组：模型与检索（向量检索、本地模型与内核、提炼与概览模型）→ 记忆行为（写入与提炼、注入与召回、整理）→ 隐私与工作区 → 文件位置（画像/身份路径）。高级折叠状态按组各自维护，搜索命中强制展开对应组、清空后恢复；诊断跳转定位到目标组并展开、滚动/聚焦目标字段并给出可见焦点。内核卸载、模型重下等危险动作统一原地两步确认。

运行日志面板移出配置页，配置页只保留配置、健康诊断和模型/内核安装；配置写入被接受后通过共享 store 防抖重取总览，使页头与总览读到新值。

### 审计

审计页一级入口不变，内部拆成「操作记录」与「运行日志」两个子视图：

- 操作记录仍读 `audit {limit:200}`，保留按类型筛选、搜索、刷新与错误保留旧记录；显示“已显示 X / 总共 N 条”的范围说明；按本地日期分组（今天/昨天/具体日期），常见审计 `kind` 显示中英文可读标签，同时保留原始 `kind` 供核对，未知类型原样显示。
- 运行日志按需调用 `log` 动作，展示日志路径、可复制内容、行数/范围与刷新；首次切到才加载，不写任何数据。加载失败/空内容有明确状态。

## 18.8 只读接口与语义保护（API-01..10）

以下均为既有动作的兼容扩展或新增只读动作；不改存储版本/记录 schema/落盘格式，不物理删除数据，不改变检索、注入、排序、提炼算法。

| 编号 | 动作 / 字段 | 合同 |
|---|---|---|
| API-01 | `overview` 新增字段 | `memoryStats:{active,staged,archived}` 只算 `event/pending`；`decisions:{rules:{count,items},soul:{count,items}}` 只算未隐藏 `staged`；`recentLearned` 是普通长期记忆的最近入库摘录；旧字段继续返回。 |
| API-02 | `list` / `search` 的 `scope:"memory"` | 只返回 `event/pending`；`list` 的总数、状态/类型/工作区分面也只统计它们。`search` 在过滤后无命中时在记忆范围内字面回退；隐私拦截语义不变。不传 `scope` 的既有调用保持旧行为。 |
| API-03 | 新增只读 `hotList` | 入参 `{query?,workspaceId?,since?,limit?,offset?}`；返回 `{ok,total,rows}`，按 `createdAt` 倒序，只读热缓冲，排除 `hidden`；`query` 为字面匹配，`since` 为 ISO 下界；行含 `id/excerpt/workspaceId/workspaceLabel/sessionId/turn/createdAt/digested/sensitive`。详情走既有 `detail`。 |
| API-04 | `list.topic` | 精确主题筛选，与 `workspaceId`、状态、类型、查询、排序和分页可组合。 |
| API-05 | `recallPreview` | 新增 `diagnostics:{vectorModel,unvectored,dimMismatch,candidates,vectorHits,vectorRan}` 透传既有检索诊断事实，缺失为 `null`；`budgets` 返回单轮与会话预算（含 `sessionInjectMaxChars`）；不改计算。 |
| API-06 | 注入记录统一 | `overview.injection.recent`（以及 `injections` 行）统一为可直接渲染的形状：含 `key/ts/mode/reason/records/chars/sessionId/workspaceLabel/resident/digest/detailAvailable/items[{id,score,excerpt,verdict}]`；优先使用可跨重启的持久化最近记录并合并/回退进程内日志，新进程记录不会把较旧持久化历史行挤掉；正文缺失时单条降级不泄漏被隐藏内容。 |
| API-07 | 只读元信息 | `profile` 快照含 `maxChars`；`list {kind:"rule"}`（或 `scope:"rule"`）响应含 `ruleBudget:{limit,used,residentCount,totalActive,overflowCount}` 且每个律法行含 `resident:boolean`（与真实 `registerRules` 同口径，`used` 只算实际保留的常驻行字符）；`detail` 保留/暴露既有的 `suspect` 等风险标记；SOUL 预览截断时带 `truncated:true` 与 `sourceChars`（全文真实长度），`chars` 仍是返回预览长度，不用截断文本写回。 |
| API-08 | 结构化错误与部分成功 | 上述业务拒绝返回稳定 `code` 并保留 `error` 文案；反馈标注/清空在内存已改而落盘失败时明确返回 `persisted:false`（必要时附可展示说明），成功落盘返回 `persisted:true`；客户端优先按字段/错误码判断，仅对旧响应保留原中文错误后缀兜底。 |
| API-09 | 专用通道隔离 | 通用 `archive` / `restore` / `hide` / `sensitive` 面对 `kind:"rule"` 或 SOUL 记录（含 SOUL 提议）必须拒绝且不改记录，附稳定错误码（如 `use-rule-channel` / `use-soul-channel`）；通用 `confirm` / `reject` 对律法/SOUL 同样拒绝并附码。普通 `restore` 仅允许 `event/pending`。律法只能经 `ruleAdopt` `ruleIgnore` `ruleArchive` `ruleRestore` 改状态。内部工具沿用的 `lib/ops.js` 旧语义不能被破坏，拦截放在 API 边界。 |
| API-10 | 反馈标注持久化标志 | `annotateInjection` 与清空反馈的响应/部分成功错误都显式表示是否落盘；前端据此决定是保留本地状态并提示“重启后会丢”，还是完全回退。 |

新增写动作仅两个且都是专用语义通道：`ruleArchive {id}`（仅 `active` 律法 → `archived`，写审计 `rule-archived`）与 `ruleRestore {id}`（仅 `archived` 律法 → `staged`，刷新 `lastActiveAt` 作为候选的活动时钟，清理 `confirmedByUser` / `negativeSince` 等生效痕迹，写审计 `rule-restored`；`staged` 过期计龄优先读 `lastActiveAt`、没有才退回 `createdAt`，所以老归档律法恢复后不会立刻被过期归档）。错误状态、错误类型都返回稳定 `code`（如 `rule-not-staged` / `rule-not-active` / `rule-not-archived` / `rule-not-found` / `not-a-rule`），保留 `error` 文案兼容旧断言。

## 18.9 代码边界与验收锚点

- `shell.js` 只管页头、九入口、懒挂载与跨页定位；`store.js` 只管总览共享和失效；`runtime.js` 只管请求、复制、时间/数字格式等基础；`components.js` 只放无业务状态的小组件。
- `overview-card.js` 是工作台；`overview-health.js` 保留健康判定唯一来源。`browse-card.js` 管记忆三子视图与列表/热缓冲/主题交互，`browse-detail.js` 管共用标签、徽章与只读详情。`rules-card.js` 只发律法专用动作。画像/身份/SOUL 页面仍分别归 `profile-card.js`、`identity-card.js`、`soul-card.js`。`recall-card.js` / `recall-views.js`、`config-card.js` / `config-editors.js` / `config-fields.js` / `model-panel.js`、`audit-card.js` 分别承担对应页。
- 样式在 `lib/client/css/*.js`，文案在 `lib/client/i18n/*.js`；新增字面 `t("key")` 必须中英文齐全，同一 key 不允许在多个词典片段重复定义。样式只用 `--dsw-alias-*` 主题令牌，亮暗主题都要成立。
- 可访问性基线：页签用 `role="tablist"` / `role="tab"` / `aria-selected` / `aria-controls`，面板有对应 `role="tabpanel"` 与标签；折叠按钮暴露 `aria-expanded`；进度条暴露 `role="progressbar"`；错误用 `role="alert"`，成功/状态用 `role="status"`；可点击行支持键盘 Enter/Space 与可见焦点，交互行内不嵌套按钮。全屏层有对话框语义、Esc 关闭与焦点还原。
- 机械门禁：`check-seams` 校验 `GROUPS ∪ SOUL_FIELDS` 与配置 schema 闭合；`check-design` 校验本文件与 §5/§17 的 `code:` 归属唯一；`check-ops`、`check-config-ledger` 照常通过。改完客户端必须重建 `lib/client.js` 并让全量 `npm test` 全绿。

不变量：九个入口一个都不能少；分组不合并；没有告警时总览首屏仍以工作台为主，不恢复指标墙；没有写入前不产生空版本/空草稿；普通记忆、热缓冲、律法、SOUL 四条数据通道在控制台里各自说真话，不用一个页面的数据假装另一个页面的事实。
