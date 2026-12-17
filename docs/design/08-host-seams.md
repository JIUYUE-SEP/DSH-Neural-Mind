---
id: 8
title: "DSH 接缝映射 v2.0(已对照宿主发行版源码逐条核实;v2.0 基线 0.2.0-rc.1,现行认证基线 0.3.0-rc.4 / build 63fc956a03bd)"
verified: 2026-12-18
code: [lib/index.js, lib/data-home.js]
---

# §8 DSH 接缝映射 v2.0(已对照宿主发行版源码逐条核实;v2.0 基线 0.2.0-rc.1,现行认证基线 0.3.0-rc.4 / build 63fc956a03bd)

**这份文档管什么**：插件用了宿主的哪些服务 / 事件 / 消息形状，逐条记着"哪个版本核实过"。

**说人话**：插件不能凭空存在——工具注册、注入点、会话日志、设置页，都是宿主的接口。这份表就是"我们到底依赖了什么"，宿主升级时照它逐条复查。

**动代码前必须知道**：宿主升级后先跑 `check:host` 与 `check:shapes`；改 entry id / 设置命名空间是三处联动。

### 8.1 宿主服务与事件接缝

这里的 DSH，就是跑这个插件的宿主应用（DeepSeek Harness）。下面这张表，每行先说“用它能干什么”，再说“用的是哪个接口”。

“接口”是插件和 DSH 打交道的入口：可能是一个服务、一个事件，也可能是一种消息格式。`slot` 是宿主页面上留出来的插槽，插件把页面或侧栏内容挂进去；`fiber` 是插件自己的生命周期单元，插件卸载时，挂在它上面的东西一起收掉。

| 用来干什么 | 用的接口 | 核实证据 |
|---|---|---|
| 把用户画像固定放进系统提示词 | `ctx.systemPrompt.section` | docs/subsystems/system-prompt.md:111 |
| 把身份卡固定放进系统提示词 | `ctx.systemPrompt.section`（**宿主层一段到底**,不按 agent 装）:段名 `memory:identity`、order **405**、`interpolate:false` | docs/subsystems/system-prompt.md:111;§17 |
| 每轮自动把相关记忆塞进对话 | **`agent/pre-step` 这道按顺序传递的处理链(`waterfall`)**:先 `await next`,再把消息追加进 `decision.messages`;**必须调 next,永远不 reject** | core.md:314,337,1082;packages/core/agent-loop/src/agent.ts:244-254(assembly 先于 pre-step);session.md:657(注入消息进持久日志) |
| 一轮里只找一次记忆 | 还是上面这道链,用 `step === 1` 判定 | packages/core/agent-loop/src/agent.ts:288,348 |
| 发现画像 / SOUL / 身份卡文件被外部手改 | 同一处 `agent/pre-step`:异步刷新、按各自最小间隔与内容逐字比对(身份卡 `identityPollSeconds`,默认 5 秒);装配先于 pre-step,手改下一轮生效 | packages/core/agent-loop/src/agent.ts:244-254;§4.1/§4.4/§17 |
| 量上下文压力(已移除) | **2026-11-17 删掉压力控制**:不再用 `ctx.tokenMeter.measure(session)`;这个 API 在认证宿主上没有容量字段、占比恒为 `undefined`,收益有限。注入只保留 `injectMaxChars` + `sessionInjectMaxChars` 字符预算 | token-meter.md:5,92;compaction.md:69,86 |
| 知道一个回合什么时候结束 | `ctx.on('session/event')` 观察 `turn/end`,**再按 reason 过滤** | session.md:43,629-651 |
| 会话被压缩时(V1.1 已接线),把被折叠的注入消息收回来、放开 id | `session/event` 观察 `compaction/*`:被折叠的注入消息字符回冲(占用的字符额度退回来)+ id 解禁(经 `sessionQuery` 比对插件来源消息,重新允许这些 id 再注入);被折叠消息的序号(`shadowedSeqs`)记进查找侧的集合,本会话 L0(刚进池子、还没提炼的原文)解禁(§4.2) | compaction.md;session-query.md:461 |
| 取回会话原文 | `session/event` 流自己累积 / `ctx.get('sessionQuery')`;**别用** `eventAt/snapshotEvents/ownEvents`(已弃用) | session.md:476-502 |
| 让模型提炼记忆 | `ctx.get('llm').stream`;找模型的链:**配置的 `llm.extract` / `llm.overview` 优先且独占**(`lib/llmroute.js` 解析,配了就不看下面两环),没配才走老的实测两环:`requestHeader` → `agentDefaultModel`(文档早先写的 `agent.options` 一环不存在);`purpose` 保持 `unset`。候选清单用 `llm.listProviders()` + `listModels(provider)`(`/neural-mind/api` 的 `llmModels` 动作只读透出;**并行**拉、单个 4s 超时,失败只废那一条) | llm-streaming.md:295,574-613;session.md:561;core.md:65,431 |
| 把记忆落盘 | `ctx.get('storageDomain')` + `storageDomain.open(domainSpec)`——**spec 是手写的字面量,没用官方 `defineDomain`**(为了依赖最少;形状规则靠 `test/schema.test.mjs` 自己守);**高频写选“一条记录一个文件”的布局(per-record layout)**;版本纪律靠 `version`/`compatibleVersions` | storage.md:47,61-65,95,126 |
| 注册工具 | `ctx.tools.register({ name, parameters, output, execute })`——**用原始 JSON Schema 注册,没走 `defineTool`**(入参自己校验,`output.schema` 仍强制校验);没有审批(approval)服务时,ask(询问用户)会变成 denial(直接拒绝) | tools.md:149,504,654 |
| 留审计标记 | **写进插件自己的 `storageDomain` 审计表**——不写会话日志(会踩 ignorable 陷阱:日志事件可能被当成可忽略的) | session.md:257-264;packages/core/session/src/known-event-types.ts:7-20 |
| 压缩后收下摘要(V3) | `compaction/summary` 自带 `shadowedSeqs`,被标记为已折叠的事件仍然可读 | compaction.md:16;session-query.md:461 |
| 后台空闲维护(V3,插件未接线) | 宿主有 `agent.runMaintenance` 空闲维护时机;插件现在用 30 分钟一次的定时清扫代替(§6),V3 才接这条 | core.md:92-101 |
| 打开设置页(**v2.0 重写**:整套模型换了) | 插件侧入口是 `settings.configure`,表单读写由 `describe/write` 驱动(`installSection` **已移除**;宿主服务另有 `schema/mutate/update/replace/...`,插件不依赖)。**配置条目(entry)的 config 就是设置页编辑的那一段**,按 entry id(`neural-mind`;0.6.6 前为 `memory`)找。哪些字段能编辑,由 Schemastery 的 `meta.volatile`(可实时改的标记)决定;一个都没标,这个 entry 就不会出现在 `describe` 返回的配置清单里,页面直接没有表单,也不报错。自带页面要 `settings.configure({ auto:false }, ctx.fiber)`(第二个参数必须是插件自己的 `fiber`;返回注销函数,官方推荐的做法是登记进 effects)。客户端原先登记 **`settings.section`**(0.2.1 仍在,不是 `settings.plugin.item`);**0.6.5 起入口改为 `main` + `sidebar.panellist` 两个 `slot`**,设置通道仍是 `ctx.configForms.get(entryId)`(0.1.6 的 `settingsScope` 已移除) | `@deepseek-ai/dsh-settings` README.zh.md + `lib/index.js:370`(`configure`/抛重复登记)、`:418`(`volatileForm(schema) === void 0 → 不入镜像`)、`:436`(`projectForm(form, plainConfig(entry.fiber.effectiveConfig))`);`dsh-client-ui-settings` README.zh.md「配置表单」节 |
| 给记忆算向量 | **没有官方接口,自己建 HTTP 通道**;凭据走 `packages/credentials` | (llm-streaming.md 通读无 embedding API) |
| 看官方给的实现建议 | "Memory \| section provider + tool" | cookbook/extension-cookbook.md:126 |
| 给每个 agent 装人格段 | `agent/created` → `agent.ctx.inject(['systemPrompt'], scope => scope.systemPrompt.section({ text: () => soul.renderText() }))`;`agent/disposed` 卸段 | packages/context/file-reference-local/src/index.ts:69-95;packages/core/system-prompt/src/index.ts:53-76(`text` 可以是一个每次现算的函数(provider));packages/core/scope/src/scoped-events.generated.ts:12 |
| 会话销毁时收尾 | 提炼器订阅 `ctx.on('agent/disposed')` → 该会话有 pending 时 `scheduleFlush`;注销器随 `extractor.dispose` 解绑,和 `inject`/SOUL 的同一个事件监听并存 | 同上(scoped-events);`lib/extract.js` 的调度与 `lib/index.js` 的 boot/cleanup 接线 |
| 让完整人设压掉插件段 | persona `complete: true` 让该段成为唯一的提示词段 | packages/preset/persona/src/index.ts:42-43,63-68;packages/preset/agent-presets/presets/minimal/agent.cordis.yml:9-15 |
| 守规矩层(AGENTS.md;不重复造) | `@deepseek-ai/dsh-agent-instructions`:`$DSH_HOME/AGENTS.md` + 项目链,首轮发一条基准消息(baseline) | packages/context/agent-instructions/README.md;packages/bundle/base/cordis.patch.yml:268-271 |
| 认身份标识(将来用) | `session.header.agentPreset`(创建时的事实)与最后一条 `agent-preset/selected`(当前值) | packages/core/session/src/types.ts:123-127;packages/preset/agent-presets/tests/mount.spec.ts:579 |

> **版本沿革**:v1 的基线是 DSH 0.1.5-rc.2(commit `c291e796`,GitHub 仓库源码)。v1.9 在 0.1.6-alpha.1 上补了四行。
>
> **v2.0 是 0.1.6 → 0.2.0-rc.1 的跨版本适配**(commit `62962ee4`,Electron 44)。证据来源从 GitHub 仓库源码,换成**发行版 `app.asar` 里的官方包 `lib/` + `README.zh.md`**,因为仓库源码的路径已经对不上了。
>
> 这一跨里有三处接口**换了机制,不是换名字**:设置服务、配置变更通知、客户端设置传输。差异**集中在三处**:`lib/compat.js`(volatile 配置引用 / `loader/volatile-update` / Session V4 来源)、`lib/index.js`(`settings.configure` 登记)、`lib/client/*`(`configForms` 客户端通道);其中设置页 / entry id / 客户端 bundle 这 12 项由 `tools/check-seams.mjs` 自动核对,表中其余行仍靠人工复验。
>
> **v1.11(0.2.1-rc.3)补记**:Session 格式 V4(消息来源生产者归属、tool/result 提升为 tool 角色消息)是唯一真正会破坏兼容的接口;全表其余条目这一轮逐条复验,没有变化。
>
> **2026-12-05(0.2.3-alpha.2,build `ffe65ce6c62e`)补记**:浏览器半改成压缩产物(字符串值多用反引号、逗号/冒号后不留空格),9 条 `ui-*` 断言按新写法重写;这 9 条涉及的服务与槽位都还在,`check:host` 从 42/51 回到 51/51。逐条对照见 §8.2。
>
> **2026-12-06 补记**:§8.1 表补身份卡的静态段(`memory:identity`、order 405、宿主层一段到底)与「画像 / SOUL / 身份卡外部手改轮询」两行。复用既有 `ctx.systemPrompt.section` 与 `agent/pre-step` 接缝,没有新增宿主接口;机制见 §17。
>
> **2026-12-18(0.3.0-rc.4,build `63fc956a03bd`)补记**:逐项核对安装内 `docs/upgrade-guide` 从 0.2.3-alpha.2 到 rc.4 的相邻条目,并对照 rc4 实时服务契约。工具仍以 `tools.register(definition)` 注册,宿主目录列出四个记忆工具,真实调用到达插件入口(当前工作区按配置停用,返回停用提示,不代表四个工具的业务路径都经实测);`agents` 只用于 `list()` 和事件,不创建 Agent;`agent/pre-step` 仍返回 `PreStepDecision`;客户端只经宿主模块表 `require("react")` 使用 `createElement` 与常用 hooks,不打包 React,不触碰被移除 API。新版时间上下文提醒按 `source.kind` 区分、不靠正文前缀读取;插件只消费 `source.kind === 'user'` 的用户正文,不依赖提醒正文字面。包清单补正式 `engines.dsh` 声明(`^0.2.3-alpha.2 || ^0.3.0-rc.4`),不改运行时协议、存储或界面。rc4 上 `check:host` 51/51、声明校验通过、`check:shapes` 10/10;桌面宿主中插件行 `active`,记忆侧栏入口可见,使用观测落盘。

> **路径口径(v1.9 复核;v2.0 换源)**:v1 表的路径一律相对 **GitHub 仓库根**(基线 commit `c291e796` = 0.1.5-rc.2);`docs/*.md` 是 `docs/subsystems/*.md` 的简写。复核时把 `core/…`/`preset/…` 补全为 `packages/core/…`(原文漏了前缀,按原路径在那个 commit 上查不到文件);补全后行号逐条对齐。**v2.0 起基线换成发行版**:`@deepseek-ai/*` 包的 `lib/index.js`(压缩成单文件)与 `README.zh.md`(官方包级的权威来源,**复核宿主接口约定优先读它**)。`app.asar` 不是目录,普通 `fs.readdir` 会报 `ENOTDIR`;抽取可用 `tools/lib/host-asar.mjs` 的 `extractHostPackages`。

### 8.2 客户端 UI 接缝与插件声明(rc4 复验通过;原始对照 0.2.3-alpha.2)

**插件声明**(`check:host` 第 ④ 段逐项核对):`package.json` 的 `dsh.client.inject` 只列 `@deepseek-ai/dsh-client-locale`、`@deepseek-ai/dsh-client-ui-settings`、`@deepseek-ai/dsh-client-ui-renderer` 三个包,三者在 live 宿主里都存在;`dsh.client.platform` 必须是 `"web"`,`exports["./client"]` 必须指向预构建的 `lib/client.js`(宿主**不编译**浏览器半,直接按字节取走),`dsh.bundle.patch` 必须指向 `cordis.patch.yml`。宿主 0.2.1 起还有 `engines.dsh` / DSH peer 依赖的版本门禁:本插件从 2026-12-18 起在 `package.json` 的 `engines.dsh` 正式声明 `^0.2.3-alpha.2 || ^0.3.0-rc.4`,运行中的 rc4 在范围内,宿主接受后插件行保持 `active`。不兼容时宿主可以对具体版本显式豁免(用户承担风险);真实接口不匹配应修代码或声明,不能用豁免冒充兼容。

**2026-12-05 的 9 条 UI 断言:只改写法,不改语义**。0.2.3-alpha.2 的浏览器半是压缩产物:字符串值从双引号改反引号(带点的对象键仍用双引号)、逗号/冒号后不留空格;`settings.section`、`sidebar.panellist` 的声明仍由 `slots.registerFactory` 的 `children` 携带,只是键值之间的空格没了。9 条断言因此从"逐字符匹配 0.2.2-rc.1 的排版"改成"匹配同一标识符 / 调用形状 / 槽位名 / `kind`,放宽引号与空白"。逐条对照:

| 断言意图(不变) | 旧写法(0.2.2-rc.1) | 0.2.3-alpha.2 的写法 | 宿主证据 |
|---|---|---|---|
| `configForms` 服务仍由 ui-settings 提供 | `super(ctx, "configForms")` | ``super(ctx,`configForms`)`` | `dsh-client-ui-settings/lib/client.js`:`ConfigForms extends …Service` 的构造器 |
| 表单控制器有 `mutate(ops, expectedRevision)`(写入排队 + 乐观并发的入口) | `mutate(ops, expectedRevision)` | `mutate(ops,expectedRevision)` | 同上 |
| 表单快照带 `writable` 且可为 false(插件据此把配置卡切成只读) | `writable: false`(旧断言:非 host 持久化时只读) | `writable:false`(初始快照);之后由 `mirrored.view.writable` 覆盖 | 同上;`dsh-api-settings-controller/lib/index.js` 的 `describe()` 返回 `writable: settings.writable` |
| 设置页读取 `settings.section` 槽位条目来列分区 | `entries("settings.section")` | ``ctx.slots.entries(`settings.section`)`` | `dsh-client-ui-settings-general/lib/client.js` 的 sections 快照 |
| `settings.section` 槽位声明位(分区列表,`kind=list`) | `"settings.section": {` | ``children:{"settings.section":{kind:`list`,scope:`root`}}``(挂在 `settings.section.view` 的 `registerFactory` 上) | 同上 |
| `sidebar.panellist` 槽位声明位(侧栏行,`kind=list`) | `"sidebar.panellist": {` | ``children:{"sidebar.panellist":{kind:`list`,scope:`root`}}``(挂在 `sidebar.panel.icon` 的 `registerFactory` 上) | `dsh-client-ui-sidebar/lib/client.js` |
| 侧栏行内容按 `{ size, active }` 渲染 | `renderSlot("sidebar.panellist", { size: … })` | ``renderSlot(`sidebar.panellist`,{size,active},{only:id})`` | 同上(`PanelIcon`) |
| 主区域是 keyed 槽,按 `activePanelId` 选面板 | `renderSlot("main", {}, { entryKey: … })` | ``renderSlot(`main`,{},{entryKey:panelId??`conversation`})`` | `dsh-client-ui-layout/lib/client.js` |
| `slots` 服务仍由 ui-renderer 提供 | `super(ctx, "slots")` | ``super(ctx,`slots`)``(类 `SlotRegistry`) | `dsh-client-ui-renderer/lib/client.js` |

判定:**没有一条是宿主删除接缝**——9 条都能在新产物里找到同义片段,所以只改正则、不删断言。其中 `settings.section` 两条只守宿主设置页的分区契约,插件运行时并不消费它(0.6.5 起记忆入口是 `main` + `sidebar.panellist` 两个槽);`configForms` / `sidebar.panellist` / `main` 才是插件运行时真吃的接缝,改写时必须保持服务名、槽位名与 keyed 形状不变。

**`slots` 的实现模块在哪**:`ui-renderer` 的 bundle 直接 `require("@deepseek-ai/dsh-client-ui-slots")` 与 `@deepseek-ai/dsh-client-store`,但这两个包**不在** `@deepseek-ai/` 包目录里;它们由 `dsh-web-frontend/dist/assets/index-*.js` 的浏览器模块种子提供(种子里带 `__$dsh_client_module_manifest`,`SlotCore` / `SlotOwnershipError` / `resolveSlotLabel` 都从那里导出)。所以 `dsh.client.inject` 只列 `ui-renderer`(以及本插件真正调用的 `locale` / `ui-settings`),不要按包名去找 `dsh-client-ui-slots`。

> **本轮口径**:2026-12-05 在 0.2.3-alpha.2 上机械复测 `check:host` 51/51,并重写上述 9 条正则;表中其余人工核实行本轮没有逐条复验——机械复核只覆盖 51 条断言(其中 9 条是这轮改写的)。`check:design` 通过。

### 8.6 内置推理与宿主接缝（0.7.0）

内置推理只增加**宿主可见的配置项**，不新增接缝：

- `semanticSearch` 下 6 个模型相关键全部标 `volatile`，因此保存即走 `loader/volatile-update` → 原地热重建，不需要整插件重挂载。
- 热重建时必须显式 `dispose()` 模型与上下文：内置推理常驻几百 MB（可能还有显存），不释放等于每保存一次配置就多留一份模型在内存里。
- 原生依赖缺失（没批准安装脚本 / 平台包没拉下来）不影响接缝闭合：插件照常注册、记忆页照常打开，只是向量路不可用。**接缝的可用性不依赖任何外部二进制。**

模型下载任务是**进程内**状态：任务进度只在内存里（`status()`），不进存储域；进程退出后 `.part` 留在磁盘上，下次点下载自动从断点续传。因此"下载到一半关掉 DSH"不会丢进度，也不会让存储域里留下半个状态。

内核安装器在每次 boot 时构造一次，安装任务**只存在内存里**：热重建或重启进程会丢掉进度（面板回到"未安装"），但已经解开的包仍然在磁盘上、重试会按 `package.json` 版本跳过——所以"装到一半重启"的代价是重新下载没下完的那部分，而不是从头再来。这也是"安装中不允许卸载"的原因：两个方向同时改同一个目录会互相踩。

注入标注（0.7.0，P2）只加**一个页面动作组**，不改接缝形状：`lib/feedback.js` 在 boot 时构造一次，通过 `registerApi` 的依赖对象注入，两个写动作（`annotateInjection` / `clearInjectionFeedback`）与其它动作走同一条同源校验与 `switch` 分发。标注落 `store.global`，**不新增存储域、不升主域版本**——旧插件回滚时读到的只是 global 里多出来的一个未知字段，忽略即可。

`models` 动作新增的 `embedder` 快照是**只读派生值**：它由 `embedder.describe()` 现算现给，不进存储、不跨进程；内置推理未就绪时给 `null`，面板据此整行不渲染。

双后端(0.7.0,P4)改变的是接缝里的**依赖形状**而不是宿主接口:内置与外部两个 embedder 各自独立构造,再交给 `lib/embed-route.js` 合成一个对象向下游暴露(`available` / `embedQuery` / `embedChunksFor` / `describe` / `dispose`)。搜索、重嵌入、热缓冲、面板快照全部只认这个合成对象。单后端配置下它是**透明透传**,下游行为与 0.6.x 逐字相同——既有测试就是这条的保险。

**2026-12-05 在 0.2.3-alpha.2(build ffe65ce6c62e)上复测**:`check:host` **51/51**;`check:design` 通过。2026-11-26 首次在同一 build 上跑时是 **42/51**:9 条失败全在 `ui-*`(configForms / ConfigFormController.mutate / settings.section slot / sidebar.panellist / main keyed 槽 / renderer slots),原因是断言按 0.2.2-rc.1 的非压缩排版写成,读不到压缩产物里的同义片段——**不是插件侧行为变化**;现已按 §8.2 的对照表逐条改写。宿主运行时也在变化:Schemastery 宿主内置 3.20.0-alpha.1,插件锁 ^3.18.4 并用自己那份;红线仍是"必须支持 `.volatile()`"。发布前若换到新的宿主小版本,先跑 `check:host`、对照 §8.2,别把产物排版差异当成插件坏了。

**插件独立数据主目录（2026-12-17）。** 所有插件自有路径由 `lib/data-home.js` 统一决定：默认主目录 `~/.dsh-neural-mind`（配置 `dataDir` 可改绝对路径/`~/…`；空走默认，非法值回退默认并告警），模型在 `models/`、内核在 `runtime/`、日志在 `logs/neural-mind.log`、SOUL/身份卡/隐藏范围在主目录根、四个存储域在 `storages/<域名>`。`runtimeDirOf` / `modelDirOf` / `logPathOf` / `resolveSoulPath` / `resolveIdentityPath` / `hiddenRangesPath` 都接同一主目录，不再各自拼 `DSH_HOME`；文件路径支持 `dataPaths` 逐项覆盖以承接失败回退。显式 `dataDir: legacy` 或 `~/.dsh` 仅在首次迁移前主动沿用旧版 `DSH_HOME/neural-mind-*` 与根文件布局或全新环境有效，**不是已迁移后的自动回滚开关**。

**宿主存储位置不动，物理数据迁出。** DSH 的 `storageDomain.open(spec)` 只接收域名，无法给四个域另指根目录，因此宿主仍从 `DSH_HOME/storages/neural_mind*` 读写；`prepareDataHome` 在首次启动、第一行 logger 之前把插件自己的这些路径变成指向主目录的目录联接/符号链接（模型与内核也如此，但下载器/加载器本身已原生读新路径）。新装的空目录直接建链接；旧数据先复制到同卷临时件并逐文件 SHA-256 校验，再原子改名，最后把原件移入主目录下 `.migration-backup/<UTC 时间>/` 并切链接。中断/校验失败只清理本次临时副本；复制异常、冲突或链接失败保留旧位置并写入健康告警，不把旧记忆误判为空库。已经指向目标的链接与重复启动幂等，不重复备份。

**所有权、持久降级与备份收口。** 独立主目录的 `.neural-mind-home.json` 标明归插件管理，并持久记录各文件当前活动来源与切链后尚未完成的备份。复制失败或目标冲突的文件继续使用旧源、每次启动重试并告警，隐藏区间不会因链接已切走而静默读空；旧文件本身是符号链接时保留链接作活动路径。指向用户自有共享目录的外链只告警，不复制、不改链、不搬原目录。无关文件的非空目标整体拒绝接管且不写标记；仅空目录/只含空目录或已证明归插件的目录可作为目标。标记保存失败只告警不回退已可用布局；物理别名路径按真实文件身份判同，不把活数据搬进备份。备份失败记账后每次启动重试直到成功，备份不自动删除。真正动旧目录/文件前先把保守意图写入 `activeFiles`/`pendingBackups`；若基线写不下则本次不迁移，若最终状态写失败且基线无法证明当前禁止区间来源，启动把原因传给 `loadHiddenRanges` 的 `forceBlockedReason`，快照 `blocked:true` 停提炼，绝不把不可确认当 0 条。改回曾用过的旧主目录时，只有实际链接仍指向目标、或旧候选文件已迁空而目标活动文件确实存在，才沿用目标标记；否则以当前链接指向的主目录为准。程序文件仍由 DSH 安装到 profile，不归本机制搬移；未显式指定测试目录的测试进程落到进程专属临时沙箱，只由隔离夹具显式打开真实启动分支。

**接线拆成按子系统的 wire 函数（0.7.0 复审）。** `boot()` 曾经是 370 行的单一函数,串行构造 17 个句柄并混合降级、清扫、重嵌入与清理。现在拆成 `wireStorage` / `wireEmbedding` / `wireReadPath` / `wireWritePath` / `wireSurface` / `wireTurnPipe` / `wireMaintenance` + `createCleanup`,`boot()` 只剩 30 行决定顺序。

切分原则不是按行数,而是按**失败语义**:前六段失败就让 boot 失败(插件不可用比半残更诚实),`wireMaintenance` 整段吞错(清扫与补登记缺席不该让插件起不来),`createCleanup` 是返回值而不是启动步骤。跨代句柄集中在一个 `shared` 对象里,每代自己的句柄由各 wire 返回。任何"更合理"的初始化顺序调整都会改变错误边界,所以这轮一行没动。

**回合管道的写序与跨代句柄（0.7.0 复审）。** `handleTurn` 现在先写 L0、成功后再登记 outbox，并在任一步失败时把原因同时写进 `health.warnings` 与审计（此前只有一行 info）。孤儿补登记从"仅启动时"扩展到周期清扫，靠一个 2 分钟年龄闸门避开"刚写完 L0、还没登记"的正常窗口。另：安装器的宿主平台判据（`${process.platform}-${process.arch}` 对清单 `platform`）在下载之前生效，不匹配时不建 job、不写标记——**装完才发现不能用**是最糟的一种失败。

**接线的三处变化（0.7.0 复审）。** ① `logger` 在 apply 首行被 `lib/logfile.js` 包装(抄一份落地文件),所有既有 `logger.info` 调用点零改动;② `createCleanup` 在 `embedder.dispose()` 之后依次释放模型下载器与运行时安装器(长动作实例不随代销毁会导致旧流继续写盘),再 `store.close()`;③ 首启引导与来源回填两处 `global` 写改走 `createGlobalWriter(store).updateGlobal`,与工作区登记、注入标注共用同一条写链。

### 8.7 整理层与禁止区间的接线（§16）

**存储域从一个变四个。** `lib/store.js` 的 `openStore` 先打开主域 `neural_mind`,再依次打开三个附加域:批次答卷 `neural_mind_extract`、使用观测 `neural_mind_usage`、整理结果 `neural_mind_digest`(§16.8.3)。每个附加域各自套 `storageOpenTimeoutMs`(默认 5000)超时,**失败只降级那半边**:整理结果域打不开 → 本地归并/未决/归档/律法照常、主题概览跳过(水位进程内有效),事件写入与检索照常,记审计 `digest-domain-unavailable` + stderr 一行。`close()` 按打开顺序逐个关附加域,再关主域。

**整理层的定时器与监听必须挂在 `ctx.effect` 的 disposer 上**（§16.8.2）：`lib/curate-schedule.js` 暴露 `dispose()`,热重建 / 卸载时解绑;写回记忆、行为律法、归档与"用户确认律法"共用 `withMemoryWrite` 那条串行链;失败只记审计 `curation-failed`,不影响写入与注入。**当前状态**:整理层（`lib/curate*.js`）已落地,`curation.enabled=false` 时不挂定时器且手动入口返回不可用;事件写入与注入不依赖它。停用工作区（`disabledWorkspaces`）不参与整理,也不生成 / 刷新 / 自动归档其律法。

**禁止区间（hard forget 的会话区间，§16.14.2）是启动路径上的独立一步**：`lib/hidden-ranges.js` 默认读插件数据主目录下的 `neural-mind-hidden.jsonl`（旧版在 `$DSH_HOME` 根下；不在 `storages/` 下,清库带不走）,必须在 `extractor.flushAll()` **之前**加载完、且不受 `curation.enabled` 影响;文件存在但整份不可解析或超过 1000 条 → **fail-closed**（停提炼 + 健康告警）,不许"记一条审计继续跑"。**当前状态**:文件与加载器已落地;这个顺序不能变——晚于提炼生效,补提炼就会把用户明确忘掉的对话重新写成事件。整份坏文件停提炼;单行损坏只跳过该行并审计。导出工具 `tools/export-hidden-ranges.mjs` 合并旧目标并保留 `.bak` 备份。

**旧库迁移失败快照与健康卡文案退场（§16.14.1）。** `store.migrationFailure`、`legacy-domain-migrate-failed` 审计、健康卡的"旧库迁移失败,数据仍在 <旧目录>"一起删除:清库之后启动不再读 `memory` / `memory_extract` 旧域,没有这种状态可报。总览响应里**已没有** `migration` 字段(客户端与 i18n 的旧迁移卡已删),也没有"读永远为 null 的死分支"残留。
