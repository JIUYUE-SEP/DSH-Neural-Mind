---
id: 1
title: "记忆模型:热缓冲 + 四层 + 暂存区"
verified: 2026-12-16
code: [lib/schema.js, lib/hotbuffer.js, lib/text.js]
---

# §1 记忆模型:热缓冲 + 四层 + 暂存区

**这份文档管什么**：一条记忆长什么样、分成几层、每层装什么。

**说人话**：一段对话结束，先把原始内容存一份（L0，几秒内就能搜到）。后台再把它整理成"一件件事"（L2：什么时候、做了什么、结果如何；同一件事靠一个名字 `topic` 串起来），还没定的事单独记着，你反复表现出的做事习惯另攒成"行为律法"。另有一份"关于你"的固定档案（L1），还有一层不搬原文、只记"去哪儿读"的归档（L4）。

**动代码前必须知道**：加字段或改语义，要按版本规矩把存储版本号升上去；L0 是"还没整理"的状态，被后台整理过之后就退出可搜范围，但不是删除。存储当前是 **v5**，但这次是"清库上线"（§16.14）：**没有迁移代码**，旧记录 `kind='fact'` 在新枚举下就是非法记录，会被搬进备份并跳过。

```
L0  热缓冲(Hot Buffer)      —— 即时层。回合正文(助手代码块折叠、工具摘要/失败截断,
                                单轮超 32K 字符截断),零 LLM,秒级可被检索
                                带"新鲜未消化"标记;被慢速通道吸收后退出检索池
L1  Profile(用户画像层)     —— 用户偏好、项目约定、长期不变的东西
                                固定注入系统提示词,缓存友好
                                MVP:用户手编(只读);V2:提炼晋升(§3.2)
L2  Events(事件层)          —— 三类产物(§16.4):
                                event   "发生过的一件事"(主体 + 动作 + 结论,≤120 字)
                                pending "还没定的事"(同一 topic 下出现结论事件就归档)
                                rule    "行为律法"(整理层汇总、用户确认后常驻;不进检索)
L3  (已退役)                —— 原"话题摘要层":episode 未独立落地,现由整理层的
                                topic 概览承担叙述功能(§16.8.6),不再有独立存储层
L4  Archive(仓库层)         —— 原始对话不复制存储,自持"引用索引"
                                (sessionId + 事件 seq 区间);读原文走 DSH 会话日志
Staging 暂存区              —— 显式通道落点(§3.3),低信任起步,可转正
```

**非记忆层:规矩 / 角色 / 人格 / 身份卡**——不在这张图里。人格不是记忆:不经过后台整理、不参与搜索结果的排序、也不走衰减和归档那一套规则(SOUL 文件本身如此;后台整理产出的"提议"是另一回事——它以 `kind='soul'`、`entity='soul'`、`status='staged'` 落在 memories 池里,但**不进能被搜到的那批记忆**——检索语料入口直接拒收它(2026-11-19 修:此前它会出现在普通检索结果里),所以既不会被搜到、也不会被每轮自动带进上下文;只有记忆页列表与 SOUL 卡按 `store` 直读看得到,采纳或忽略后由人落笔)。行为律法(`kind='rule'`)同样不进检索语料,但它会被每轮常驻带进系统提示词;身份卡(默认 `~/.dsh-neural-mind/IDENTITY.md`,§17)只放 agent 这一侧的称呼事实(名字 / 外号 / 自称),同样是文件、不进检索、每轮常驻注入。这些层都不参与"能被搜到"的那套机制(律法记录的理由见 §16.4/§16.10,身份卡见 §17)。这五层分别由谁管(DSH 指运行这个插件的宿主程序):

| 层 | 装什么 | 谁写 | 由谁实现 |
|---|---|---|---|
| 规矩 `$DSH_HOME/AGENTS.md` + 项目链 | "你要怎么做"(祈使句、项目命令、代码规范) | 用户 | 由 DSH 自带 `@deepseek-ai/dsh-agent-instructions`(dsh-base 里默认启用,预算是 65536 字节) |
| 角色 preset persona | "你此刻是谁"(编码 / 编排 / 极简) | 开新会话时定好 | 由 DSH 自带;会话内不可改;`complete: true` 的身份会压掉所有插件加的段落 |
| 人格 `~/.dsh-neural-mind/SOUL.md`（旧版 `$DSH_HOME/SOUL.md`） | "我是个什么样的人"(性格、价值观、口吻、信条) | agent 自己 + 用户 | 本插件(§4.4) |
| 身份卡 `~/.dsh-neural-mind/IDENTITY.md`（旧版 `$DSH_HOME/IDENTITY.md`） | "我被怎么称呼"(名字、外号 / 别名、自称) | 用户 | 本插件(§17) |
| 事实 记忆 L0/L2 | 经历(数据,不是指令) | 逐轮写入(L0)/ 后台整理(L2) | 本插件 |

### 每条记忆(L2)的数据模型

```ts
{
  id: string
  content: string
  kind: 'event' | 'pending' | 'rule' | 'soul'
                          // 四类产物(§16.4):event = 发生过的一件事;pending = 还没定的事;
                          // rule = 行为律法(先 staged,用户确认后转 active 才常驻);
                          // soul = SOUL 提议专用(entity='soul',不进检索/注入/整理)。
                          // fact / lesson / episode 已退役,旧记录在新枚举下非法(§16.14 清库)
  source: 'user' | 'assistant' | 'code' | 'tool' | 'quote' | 'unknown'
                          // 来源分类(渲染措辞依据,§4.2)。**从 0.6.6 起不听模型自报**:
                          // user/assistant 由会话原文角色判定(整理)或用户原话核对
                          // (remember.userQuote)决定;code/tool/quote 是内容分类;
                          // unknown = 旧记录且无可复核 provenance("来源查不清",不猜)
  confirmedByUser?: boolean
                          // :用户在界面点过确认(工具之外的可信信号,措辞"你确认过";
                          // 可选字段,不升存储格式版本)
  stagedBy?: 'user' | 'model'
                          // 写入通道的来源(§3.3):confirm=true → 直落 active、stagedBy='user'
                          // (注入特征只挂 suspect,密钥仍拒收;按 §6 正常归档);
                          // confirm=false → 落 staged、stagedBy='model'(严检、30 天未印证归档)。
                          // 整理层产出的行为律法候选恒为 model(§16.10.2)。
                          // 注意:**不存在"user-explicit 先暂存再转正"的流程**——confirm 直接写
                          // active;只有 model-auto 的 staged 被 confirm 时才会转正。
  entity?: string           // 关联主体(项目/模块/人物/资料名;'user' 是用户本人的
                            // 规范字面值,提炼 prompt 负责归一);参与排序(§5.4)
  soulMode?: 'append' | 'replace'
                            // SOUL 提议形态(0.7.0 §4.4):'replace' = agent 提的整篇新文本,
                            // 采纳时整篇替换;缺省 = 'append' = 提炼器提的一句(采纳时追加)。
                            // 只对 entity='soul' 的暂存条有意义;可选字段,不升存储格式版本
  soulReason?: string       // SOUL 提议的理由(agent 通道必填;进提议列表与审计)
  soulNote?: string         // 用户忽略 SOUL 提议时填的理由(周回顾 prompt 用它讲"被拒过、为什么",
                            // 避免重复提);可选字段,不升存储格式版本——同 confirmedByUser 先例
  soulDecision?: 'adopted' | 'ignored'
                            // SOUL 提议的最终处理(0.7.0):adopted = 用户采纳并落笔,
                            // ignored = 用户忽略;只对 entity='soul' 的归档记录有意义。
                            // 可选字段,不升存储格式版本——老记录没有它时按审计
                            // soul-proposal-ignored(detail 以记录 id 开头)兜底判定,不猜
  filePaths?: string[]      // 文件锚(§4.2 注入前核验);**事件所有 points 路径的并集**(§16.6);
                            // 代码/配置的值类 point 必须带(办公产物同样必须带,由提炼 prompt 约束,
                            // 无锚上限 0.7)
  anchorRoot?: string       // filePaths 锚的物理根 = 提炼时所在 **worktree 顶层**(实际文件副本);
                            // 旧记录可能记的是 **git 根**( 前口径)或缺失:缺失才走 legacy 回退
                            // workspaceId;只要锚根存在,当前 worktree 顶层与它不同 → 跨副本,只提示、
                            // 不写证据(§4.2)。旧记录 anchorRoot=git 根从别的 worktree 读也判跨
                            //(安全方向:旧口径无工作树副本语义);当年写在 worktree 里但未记路径的无法还原
  sensitive?: boolean       // 内容级敏感标记(可选,0.6.6  起默认不自动产生):
                            // 健康/情绪/亲密关系/薪酬/人事/合同/未公开经营数据(§2/§3.2);
                            // 打开 sensitiveNoCross 后不跨 workspace 注入(默认关);
                            // L0 关键词初筛默认不启用(sensitiveKeywords 默认空),打开词表后恢复
  hidden?: boolean          // forget --hard 的访问屏蔽(§4.3):对检索、recall 及一切注入通道
                            // (含 openingDigest 与行为律法常驻段)不可见;trajectory 为尽力遮蔽
                            // (无 sourceRange 且正文对不上时仍可能回放);级联对应 L0 副本;审计保留
                            // (L1 晋升候选是 V2 机制,当前无代码)
  importance: 1..10         // 只用于排序与展示；刻意不参与时间衰减，也没有免归档特权（B2/D30）
                            // (§16.3.1 B2:没给 importance 开豁免,防 LLM 自评刷分主导排序),
                            // 以及纯时间/会话 recall 的同时间排序
  confidence: number        // ≤0.5 不落盘;无文件锚的代码/配置值类事件上限 0.7(§16.6,
                            // 解析侧硬压);办公产物无锚上限 0.7 由 prompt 约束;
                            // 生活/知识/偏好类不受此限
  eventTime: string         // 锚点换算(§3.2);未来事件锚到事件发生日
  topic?: string            // 归堆键(§16.3.1):≤12 字动宾短语;事件/未决写路径必填,
                            // 行为律法可空。schema 里 optional 只为读没有它的老记录
  points?: { text: string; filePaths?: string[] }[]
                            // 事件的补充说明(≤3 条,§16.3.3):随事件展示,不单独成条、
                            // 不单独检索、不单独注入;记录的 filePaths 是这些路径的并集
  workspaceId: string       // 籍贯:git 仓库根 canonical 路径 + 相对子路径
                            //(monorepo 二级籍贯,§2);worktree 经 git-common-dir 归并;
                            // 非 git 目录回退 canonical cwd
  sessionId: string
  sourceRange?: { startSeq: number; endSeq: number }  // 原文引用(L4);可选(旧数据/热缓冲条目可能没有)
  evidence: { ts: string; weight: number; kind: 'reinforce' | 'challenge'; targetId?: string }[]
                          // 证据事件明细账(上界裁剪,evidenceMaxEntries 默认 64);
                          // weight:用户显式 1.0 / 系统推断 0.5(§5.3);
                          // 新写入只有 reinforce(§16.7);challenge 与 targetId 只为读旧记录保留
  negativeSince?: string    // E ≤ −2 时记录(已是负值不清零、保持原时间);E 升回 > −2 即清零。
                            // **只有行为律法与 SOUL 提议会写**:事件永不写(§16.9);归档判定见 §6
  status: 'active' | 'staged' | 'archived'
                          // archived:退出一切注入通道,但 recall 可见(渲染"已归档")
  vectors?: Record<string, {
    dim: number           // 这一组向量的维度;重嵌入按它判断与当前端点是否一致,不一致就重算(§5);检索侧按段长度防呆
    at: string            // 这一组写入 / 重算的时刻(ISO 字符串)
    chunks: { text: string; embedding: number[] }[]
  }>
                          // 按**模型**分组(0.7.0):键 = 向量指纹(当不透明字符串用)——
                          // HTTP 通道取 `semanticSearch.modelId` 的原值,内置推理取
                          // `localModelId`(留空 = 模型文件名,§5);一条记录可并存多个模型的向量,
                          // 换模型不清旧向量(换回去还能用),检索只取当前模型那一组;
                          // 缺这一组 = 没有向量,不进候选(§5)。
                          // 组内仍按段存:≤chunkPlainMaxChars(默认 8K 字符,8192;按
                          // text.length 计,不是字节)短记录单段;
                          // 超长记录按 chunkSize/chunkOverlap 切段(§5)
                          // 段是检索粒度,父记忆是本体:籍贯/证据/重要性都在父身上

  // ── 实现字段(v1.9 复核补录:自首版即在 lib/schema.js 的 memoryRecord 里,原文 §1 漏列)──
  createdAt: string         // 落盘时刻:时间衰减基准(与最近 reinforce 取新者,§5.2)、
                            // model-auto 暂存 30 天自动归档的起算点(§3.3)、
                            // 整理层水位的一半(与 id 组成二元组,§16.8.4)
  workspaceLabel?: string   // 渲染用短名(仓库名/子路径);唯一键仍是 workspaceId,label 只给眼睛看(§2)
  batchKey?: string         // 提炼批次幂等键 sha1(sessionId + ':' + 本批 **outbox 条目 id** 升序 join(',')):
                            // 崩溃重提炼防重复落盘;第二轮用同一基键加 `:r2`(§16.5.1)
  suspect?: boolean         // user-explicit(confirm=true)命中**注入特征**时的软标记(§3.3:注入特征不硬拦,渲染"内容可疑,待确认";密钥形态仍拒收)
}
```

**必填与非法记录**:`memoryRecord` 现在有 **12 个 schema 必填字段**,另加 `workspaceLabel` 由写路径必带(13 个)。一个都不能漏:存储后端在写时不校验,插件自己的写入点是唯一把关处;漏一个必填字段本次运行不报错,但**下次 `open` 会把它判成非法记录、搬进备份并跳过**(`invalidRecords: 'backup-and-skip'`),用户看到的现象是"这条记忆凭空消失了"。

**`kind` 四类**:同一张表,靠 `kind` 区分行为(§16.4):

| `kind` | 谁写 | 语义 | 进检索语料 |
|---|---|---|---|
| `event` | 提炼直接产 | 发生过的一件事:主体 + 动作 + 结论(≤120 字),带 `topic` 与可选 `points` | 是 |
| `pending` | 提炼从 `pendings` 产 | 还没定的事;同一 `topic` 下出现结论事件就归档(§16.4.1) | 是(注入时单独成段) |
| `rule` | 整理层从 `ruleHints` 汇总(≥2 次) | 行为律法:先 `staged`,用户确认后 `active` 才常驻(§16.10) | **否**(进语料会被当普通命中,等于没确认就生效) |
| `soul` | SOUL 提议通道 | SOUL 改动提议,靠 `entity='soul'` 区分 | **否** |

**旧字段与 L0**:`chunks` / `embeddingModel` 在 `lib/schema.js` 里仍声明(读侧只加不减,老记录照常打开),但 0.7.0 起**不再写入**;模型信息改在 `vectors` 的键上。L0 热缓冲条目用同一套 `vectors` 结构(热缓冲落盘与 L2 补嵌共用 `lib/schema.js` 的 `setVectors`)。没有 `vectors` 的老记录按"当前模型没有向量"处理:不进检索候选,由后台重嵌入按需补齐(§5;重嵌入只扫 L2 记忆,L0 条目只有写入时那一次补嵌机会)。

> **表与字段以哪为准**:上面只列了 L2 记忆本体。主域 `neural_mind` 里还有五张表:`hotbuffer`(L0,§3.1)、`outbox`(§3.0/§3.2)、`audit`(§8)、`soul_history`(§4.4)和 `soul_signals`(§4.4「节奏:信号 → 周回顾」,里面装 `{ id, ts, sessionId, quote, note?, status: 'open' | 'consumed' }`,是平时的用户原话候选证据,quote 写入时截断到 200 字符)。`soul_signals` 是**纯新增一张表,不升存储版本号**(记录格式没变,升了只会让回滚到旧版本时读不了)。另有三个**独立存储域**,各自带版本、各自失败只降级那半边,都不改主域版本:`neural_mind_extract`(A10 起,`batches` 表存批次答卷)、`neural_mind_usage`(0.6.7 §14 起,`days`/`recent` 两表存使用计数——只有计数和质量元数据,不含记忆正文)、`neural_mind_digest`(§16.8.3,`topics`/`runs` 两表存整理结果与水位;丢了可从事件重算)。逐字段的定义以 `lib/schema.js` 为准,新增字段同样按本节的版本规矩来;四个域 spec 分别是 `domainSpec` / `batchDomainSpec` / `usageDomainSpec` / `digestDomainSpec`。改名前的旧域 spec(`legacyDomainSpec`)与旧域迁移已随 §16.14 退场,不再有"启动时读旧域"这条路。

**(§2/§4.2)新增的可选字段**:`hotbuffer` 和 `outbox` 的记录各多带一个 `worktreeRoot?: string`,记的是写入时所在的 **worktree 顶层**(worktree 就是同一个仓库另开的工作目录,这里指文件实际所在的那份副本)。后台整理时按它写记忆的 `anchorRoot`,所以重启之后补登记、整理都不用再猜一遍。旧记录没有这个字段,就退回用 `resolve(workspaceId)` 算出来的 git 根。**新增可选字段、旧记录照样合法,所以不升存储版本号**(和 `confirmedByUser` 同一个先例);但 `lib/schema.js` 里必须声明,否则 zod 这个校验库在打开存储时会把没声明的键扔掉。

**版本规矩**:改动会破坏旧记录,或者让同一个字段的意思变了,就要把存储版本号 `version` 升上去,并把旧版本号写进 `compatibleVersions`。如果只是新增可选字段、旧记录仍然合法、新旧两版都能读,就可以不升(0.6.6 前半段的 `confirmedByUser` 和 `source:'unknown'` 就是这样,当时版本号还是 2)。纯粹多一张表也不用升:记录格式没变,升了只会让回滚到旧版本时读不了(§4.4)。这条规矩第一版就立下,不往后攒迁移的债。

V2 里 tool-guard 需要的 `precondition` 字段,到时候按同一条规矩处理,现在不预留空字段。

**第一次升版(2026-09-18,V1.1 第 3 步)**:`evidenceEvent` 加了可选的 `targetId`(互相记争议时指向对方那条记忆,§3.2),版本号从 **1 → 2**,`compatibleVersions: [1]`。当时已有的 1183 条记录按新的字段格式校验,0 条失败(这是当时记下的结果,仓库里没法再算一遍)。

**改名那次也升了(2026-11-09)**:域名从 `memory` 改成 `neural_mind`,`globalState` 多了可选的 `migratedDomains`,版本号从 **2 → 3**,`compatibleVersions: [1, 2]`。当时启动时会把旧域里的记录一次性补进新域(只读旧域,旧目录留着,可以回滚)。**这套迁移已经在整理改造里退场**(§16.14.1):v5 起不再读 `memory` / `memory_extract` 旧域,`migratedDomains` 也不再作为运行开关。

**向量按模型存也升了(2026-11-24,0.7.0)**:`chunks` + `embeddingModel` 换成 `vectors[模型指纹]`。旧字段仍声明、仍能读,但模型信息从"一条记录一个指纹"变成"按模型分组、一条记录可并存多套"——同一批字段的**语义变了**(以前换模型就让旧向量作废,现在旧向量保留、只是不参与当前模型的检索),不是纯新增可选字段,所以按上面的规矩升:版本号从 **3 → 4**。

**整理改造升到 5(2026-12-03,§16)**:`kind` 枚举换了一套(`event` / `pending` / `rule` / `soul`),删 `temporal` / `todo` / `expiresAt` / `lastVerifiedAt` / `validUntil` / `supersededBy` / `noExemption`,新增 `topic` / `points`。这是破坏性变更(旧记录的 `kind='fact'` 在新枚举下非法),版本号从 **4 → 5**,`DOMAIN_VERSION = 5`、`compatibleVersions: [1, 2, 3, 4]`。**不写迁移**:按 §16.14 清库上线;`compatibleVersions` 保留旧版本号只是让"没清库的旧域"还能被打开、然后逐条判非法搬进备份,而不是整个域打不开——它**不代表语义兼容**。

---

字面匹配的归一（`lib/text.js` 的 `normalizeForMatch`）只做两件事：`NFKC`（全角字母数字与中文标点降为半角）和 `toLowerCase`。**不分词、不建索引**——它服务的是"这段字符串出现过没有"，分词会把 `spawn EPERM` 拆成词，反而找不准。

L0 落盘后同样补向量,但**按工作区分类**:公开 L0 存两套(内置 + 外部),隐私 L0 只存内置。0.7.0 之前这里对隐私工作区是**整体跳过**,导致隐私 L0 一条向量都没有;现在的口径是"隐私 = 不发外部",不是"不嵌入"。

L0 落盘后的补向量只剩 `embedChunksFor(workspaceId, text)` 一个入口（0.7.0 复审）：公开写两套、隐私只写内置，由路由裁决。此前还留着一个不带工作区的兼容入口，靠"调用方自己先过滤隐私"兜底——那种约定在本轮改动里已经不存在了，留着只会让下一个人以为有人替他把关。

L0 写入后的"落盘向量 + 同步内存语料"两步动作改由 `lib/embed-write.js` 的 `persistVectors` 统一执行(0.7.0 复审):它集中处理"记录已被删除就不该再同步语料"这条 TOCTOU 纪律,热缓冲这边只保留"该写哪几路向量"的判断。三处写入点(提炼写回、L0、重嵌入补缺)此前各写一遍,任何一处漏了 `updated === undefined` 检查都会让内存语料与磁盘分叉。

**`global` 槽的字段必须逐个声明（0.7.0 复审）。** 注入标注落在 `store.global.injectionFeedback`，而 `storageDomain` 打开域时会用 `globalState` 解析这个槽——zod 默认 strip 未声明的键。漏声明的后果不是"字段读不到"，而是每次 open（含每次热重建）把它从内存态剥掉，随后任意一次 global 写（每回合的工作区登记就够）再把剥离后的对象整份写回，盘上那份一起没。已经踩过一次（`seenWorkspaces`），这次是 `injectionFeedback`。新字段一律先加声明再加写入，护栏是 `test/feedback.test.mjs` 里那条走真实 `globalState` 的跨重启用例。
**按字素截断（0.7.0 复审）**：`truncateChars` / `makeExcerpt` 现在按字素（`Intl.Segmenter`，无 ICU 退回码点）切，不再切出孤立代理对或断开 ZWJ 序列——这些片段会落进 L0 与记忆正文，切坏了是数据层面的损坏，不只是显示问题。`text.js` 的注释长期写 NFC、实现是 NFKC，以实现为准（搜索归一即 NFKC + 小写）。

**写路径收口与检测归一（2026-12-16 复审）。** L0 热缓冲的 `markDigested` 不再用 `bestEffort` 静默吞失败：返回 `{ ok, failed }`，调用方只有拿到 `ok` 才能把 outbox 标完成并删批次答卷；失败时批次退回 `markDeferred`（不涨重试、不进死信、保留答卷与 L0），重试时发现答卷已 `done`，只补标 digested。条数保险丝由调用方在 outbox 登记成功后调 `checkFuse(sessionId)`（`writeTurn` 自身不再触发，否则本次回合还没登记、flush 看不到它）。`findByTurnAll` 按 `(sessionId, turn)` 找出全部副本，重复投递留下的旧副本与 digested 标记都以它为准。`lib/text.js` 的 `normalizeForDetection`（只用于密钥 / 注入 / 模型名检测，不改落盘内容）补齐 bidi 隔离符（U+2066–U+2069）、软连字符 U+00AD 等不可见格式字符与 NFKC 归一；搜索用的 `normalizeForMatch` 仍只做 NFKC + 小写。`lib/schema.js` 给 SOUL 提议新增可选字段 `soulBaseHash`（生成时基于的 SOUL 内容哈希，用于 §4.4 冲突确认），可选字段不升存储版本号，旧提议没有它时按"无基线"口径处理。
