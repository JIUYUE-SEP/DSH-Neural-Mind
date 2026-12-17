---
id: 16
title: "记忆整理:事件、未决与行为律法"
verified: 2026-12-06
code: [lib/curate.js, lib/curate-topic.js, lib/curate-digest.js, lib/curate-rule.js, lib/curate-schedule.js, lib/hidden-ranges.js]
---

# §16 记忆整理:事件、未决与行为律法

**这份文档管什么**:一条对话被记成什么、谁来把它聚成"事"、人怎么读懂它。它替换当前"一批对话产 1 条摘要 + 最多 5 条原子事实"的形态。

**说人话**:现在的记忆库记的是"原子事实",像把一本书剪成一行行纸条,每行都对,但拼不回一章。改完之后每条记忆是"一件事":什么时候、做了什么、结果如何;同一件事的多条靠一个名字串起来;还没定的事单独记着,定了就自动沉下去;你反复表现出的做事习惯,单独攒成一份"行为律法",一直放在我眼前。细节不进库,需要的时候顺着原文锚回去看。

**动代码前必须知道**:① `kind` 的取值变了(`event` / `pending` / `rule` 三类产物,另加 `soul` 给 SOUL 提议通道;退役 `fact` / `lesson` / `episode`),存储版本升到 **5**,但按 §16.14 的"清库上线"走,**不写迁移**;② 业务状态(进行中/已完成)一律不落字段,全部现推;③ 行为律法常驻注入**不占** `injectMaxChars`,但有自己的字数上限;④ 删除是用户明确授权的运行数据操作,仓库里不允许出现"自动删用户数据"的代码;⑤ 9 项边界问题（B1–B9）**已全部裁决**，结论汇总在 §16.18；正文对应机制处都写了落点。

> **为什么是 §16 而不是 §15**:`DESIGN.md:37` 已经把 §15 留给"项目规则与 AGENTS.md 托管块",而且 § 编号永久冻结、不复用。本设计原草案占用了 §15,属于编号冲突,定稿改号 §16,文件名同步为 `16-memory-curation.md`;仓库里不再存在 §15 的设计文件。
>
> **front-matter 的 `code:` 只声明本设计新增的 5 个文件**。既有文件(如 `lib/schema.js`、`lib/inject.js`)各有归属文档,在这里再列一次会被门禁判"同一路径被多份文档声称";本批要改的既有文件见 §16.15,它们按各自归属文档同提交修订。这 5 个文件在实现落地时创建,所以**实现之前 `node tools/check-design.mjs` 会因"code 路径不存在"(以及 `DESIGN.md` 的设计树索引里还没有 §16 这一行)保持红**——这是同提交纪律的预期状态,不允许为此去造空文件或改 `DESIGN.md` 骗过门禁;索引行随实现同批补。

## 16.1 结论先行

| 面 | 现在 | 改后 |
|---|---|---|
| 记忆单位 | 一批对话 → 1 条摘要 + ≤5 条原子事实 | 一批对话 → **≤3 个事件**（单次调用 ≤2，溢出时同批补炼 1 条），每个带 `topic` 与拆分依据 `basis` |
| 跨批结构 | 只做逐字去重 | `topic` 归堆 + 整理层定时合并(只做归堆,不做关系链) |
| 未决 | 没有这个形态 | `kind='pending'`,有判定规则与退出上限 |
| 行为律法 | 只有 §1 的 L1 手写画像文件(只读) | `kind='rule'`:整理层提议 → 用户确认 → 常驻(与 L1 的关系 **B1 已定:独立成层**,见 §16.10.1) |
| 关系 | `supersededBy` + 争议对 | **全退役**（B5=a）：两个文件删除，`supersededBy` 字段删除，只保留 `reinforce` 证据 |
| 注入 | 原子事实清单 + 常驻 lesson | 事件日志式 + 行为律法常驻;常驻 lesson 取消 |
| 存储 | v4,`neural_mind` + 两个附属域 | **v5** + 新域 `neural_mind_digest`;清库上线,不迁移 |
| 观测 | 按旧 `kind` 计数 | 补整理层与注入漏斗计数(§16.13) |

## 16.2 现状的四个病灶

| 病灶 | 外在表现 | 根因 |
|---|---|---|
| 记的是纸条,不是事 | 库里有 748 条,拼不出"做过什么" | 一批对话产 5 条互不相干的原子事实,没有"事"这个单位 |
| 同一件事多段各存一条 | 同一主题十几条,说法不一 | 跨批只做逐字去重;模型每批只看到 8 条候选,不知道上一段存在 |
| 教训类断言会过期 | 三个月前的调参结论还在被当成事实 | 断言没有"成立条件",过期无法判断;`pattern` 免衰减把它变成了永真 |
| 人读不懂 | 列表里全是细节,翻不出主线 | 没有主题/事件分组,没有"这件事到哪了"的现成答案 |

四条指向同一个改法:**把"事"作为记忆的单位,把状态变成推导,把细节留在原文**。教训不再记(它过期没法判断),要回看就顺着原文锚回去。

## 16.3 一条记忆长什么样

### 16.3.1 记录形状

`lib/schema.js` 的 `memoryRecord` 现在有 13 个必填字段（其中 `workspaceLabel` 在 schema 里是 optional、写路径必带）；**B4 已裁决删除 `temporal`，改完之后是 12 个 schema 必填 + `workspaceLabel` 写路径必带**——一个都不能少：存储后端在写的时候不校验，插件自己的写入点是唯一的把关处。漏一个必填字段，本次运行不报错，但**下次 `open` 会把它判成非法记录、搬进备份并跳过**（`invalidRecords: 'backup-and-skip'`），用户看到的现象是“这条记忆凭空消失了”。

| 字段 | 必填 | 取值 | 本设计下的语义 |
|---|---|---|---|
| `id` | ✔ | `m_…` | 不变 |
| `kind` | ✔ | `event` / `pending` / `rule` / `soul` | 前三个是三类产物;`soul` 只给 SOUL 提议通道(`entity:'soul'`,不参与检索/注入/整理),退役 `fact` / `lesson` / `episode` |
| `content` | ✔ | 一句话，≤120 字 | 事件：主体 + 动作 + 结论（§16.3.3）；未决：还没定的事；行为律法：一条可执行的习惯 |
| `source` | ✔ | `user` / `assistant` / `code` / `tool` / `quote` / `unknown` | 仍由写路径判定,模型不自报 |
| `importance` | ✔ | 整数 1–10 | 只用于排序与展示;不参与时间衰减,也没有任何免归档特权(B2/D30) |
| `confidence` | ✔ | 0–1 | 模型自报(缺省 0.6),清洗闸按它拦 |
| `eventTime` | ✔ | ISO 时间 | 不变 |
| `workspaceId` | ✔ | 归一后的工作区 | 不变;topic 合并只在同一个 `workspaceId` 内 |
| `sessionId` | ✔ | 会话 id | 回原文的一号锚 |
| `evidence` | ✔ | 数组(可空) | 只写 `reinforce`(重复出现/再次写入时加权);`challenge` 停写(B5=a)。律法**不写 evidence**——它不进检索、不参与打分 |
| `lastActiveAt` | 可选 | ISO 时间 | **只有行为律法写**:用户首次采纳算一次,之后同一准则再次出现在新事件里算一次;控制台把已归档律法恢复为候选(`ruleRestore`)时刷新为当下;§16.9 的 active 90 天无活动归档与 staged 过期计龄都优先看它,没有该字段的旧记录退回 `createdAt` |
| `status` | ✔ | `active` / `staged` / `archived` | 系统生命周期,不是业务状态 |
| `createdAt` | ✔ | ISO 时间 | 整理层水位依据,**必须单调递增** |
| `workspaceLabel` | ✔* | 显示名 | schema 里是 optional,但写路径必带;本文按必填对待(缺了页面显示成 ID,不崩) |
| `sourceRange` | 可选 | `{ startSeq, endSeq }` | 事件的原文锚;**缺了就等于"读不回原文"**,只能看 `content` |
| `topic` | 可选 | ≤12 字动宾短语 | 归堆键;事件/未决**写路径必填**,行为律法可为空。schema 里 optional(老记录没有) |
| `points` | 可选 | 0–3 条 `{ text, filePaths? }` | 事件的补充说明,随事件展示、不单独成条、不单独检索 |
| `ruleHints` | 可选 | 字符串数组 | 写路径只把它挂在事件上,**不直接建 `rule` 记录**;整理层统计同一 hint 出现 ≥2 次才生成候选(§16.10.2) |
| `filePaths` | 可选 | 相对路径数组 | 该事件所有 `points` 路径的并集;核验基准是 `anchorRoot` |
| `anchorRoot` | 可选 | 绝对目录 | 文件锚基准目录(§3.1 既有语义) |
| `batchKey` | 可选 | sha1 | 提炼批次幂等键 |
| `hidden` / `sensitive` | 可选 | 布尔 | 硬遗忘/隐私标记;`hidden` 的区间在清库时会被导成禁止区间(§16.14) |
| `entity` | 可选 | 字符串 | 候选集按 `entity='user'` 放宽跨工作区时用 |
| `confirmedByUser` / `stagedBy` | 可选 | 布尔 / `user` 或 `model` | 行为律法"采纳"与暂存来源 |
| `negativeSince` | 可选 | ISO 时间 | **只有行为律法与 SOUL 提议会写**;事件永不写(§16.9) |
| `supersededBy` | **删除**（B5=a） | — | 事件不取代事件；旧事件靠时间衰减沉下去 |
| `suspect` | 可选 | 布尔 | 命中注入特征的软标记,保留 |
| `vectors` | 可选 | `vectors[模型指纹]` | 检索依赖它;没有当前模型向量的记录搜不到,写路径要补 |
| `chunks` / `embeddingModel` | 可选(废弃) | — | 0.7.0 起只读旧记录 |
| `soulMode` / `soulReason` / `soulNote` / `soulDecision` | 可选 | — | SOUL 提议专用,`kind='soul'` 时存在 |

> **B4 已裁决 b：删除 `temporal` 字段（2026-12-02）。** 连带删除全部挂在它上面的语义：state 的 TTL（`expiresAt` / `validUntil` / `todo` / `lastVerifiedAt`）、注入侧的“过去的事”分区（`pastStateDays` / `pastEpisodeDays`）、`rank.js:43` 的 pattern 衰减豁免，以及 `noExemption` 字段本身（它只为绕开该豁免而存在）。B2=a 与 B4=b 合起来，`timeDecayFactor` 只剩一件事：按 `lastTouchMs` 的年龄查阶梯；没有例外、没有豁免。旧记录本来就要清库，读侧不需要为它保留兼容分支。

### 16.3.2 存储版本

- `DOMAIN_VERSION` 改 **5**(v4 已被"向量按模型存"占用,不能复用),`compatibleVersions: [1, 2, 3, 4]`。
- **不写迁移**。清库策略下没有存量要迁(§16.14)。`compatibleVersions` 保留旧版本号,只是为了让"没清库的旧域"能被打开、然后逐条判非法搬进备份,而不是整个域打不开;它**不代表语义兼容**——旧记录 `kind='fact'` 在新枚举下就是非法记录,这正是"清库上线"的前提。
- 升版的真正原因是语义变更:`kind` 枚举换了一套、新增 `topic`/`points`、旧域读侧删除。

### 16.3.3 四条硬规则

1. **`content` 必须自足**：**主体 + 动作 + 结论**，缺一不可。主体是项目名、模块名或对象名至少一个。判据：三个月后单独读这一句，不点开原文也知道发生了什么。“改完了”“修好了”“决定了”这种没有主体的句子直接退回重写。这条只管**形态**；“池子要不要装工程过程”按 B3 已定的口径处理——**不设内容排除规则**，误伤由“同工作区优先检索 + 注入标来源”解决（§16.11.1）。
2. **不带过程，且有长度上限**：行号、命令、代码片段、中间推理、耗时一律不进正文；要回看就顺着 `sourceRange` 回原文。一条 `content` 最多 **120 字**（`EVENT_CONTENT_MAX = 120`，解析侧常量）；超了说明它其实是两件事，或者塞了细节。
3. **业务状态不落字段**。"进行中 / 已完成 / 已放弃"一律不存;要回答"到哪了",取该 `topic` 下最新事件 + 它的时间。
4. **`points` 不是原子事实**。它是这条事件的补充说明,没有独立 id、不单独检索、不单独注入;拆分出来的"值类事实"作为 point 存在,并带 `filePaths` 以便核验。

## 16.4 三类语义角色

同一张表,`kind` 区分,行为不同:

| kind | 怎么产生 | 怎么用 | 怎么退场 |
|---|---|---|---|
| `event` | 提炼直接产 | 检索命中时注入;按 `topic` 聚合回答"到哪了" | 无活动归档(§16.9) |
| `pending` | 提炼从 `pendings` 产 | 回答"还有什么没定" | 已决归档,或超期归档 |
| `rule` | 整理层从 `ruleHints` 汇总(≥2 次) | 用户确认后常驻注入 | 用户删除,或无活动归档 |

### 16.4.1 `pending` 不存"是否已决"字段

判定现推,规则写死:

1. 只看**同一个 `topic`** 下、**晚于它**的 `event`。
2. 结论词判定**只读判定事件的 `content`**,不读别的字段。词表("定了 / 改成 / 改用 / 不用了 / 放弃 / 取消"等)集中成一个常量表,不散写在各处。
3. **必须与 pending 有字面交集**:同一个 topic 下,判定事件与 pending 的分词至少共享一个长度 ≥2 的实词。防"一条'改完了'关掉整个 topic 的未决"。
4. 判定成功 → `status:'archived'` + 审计 `pending-closed`(detail 记判定事件的 id 与命中的结论词,可翻案)。
5. **出口二(不能永远留着)**:同 topic 下已经 `curationIdleDays × 2`(默认 180 天)没有任何晚于它的 `event` → `status:'archived'` + 审计 `pending-archived`(reason=`idle`)。
6. 判不出来且没超期 → 留着,注入时显示"提出于 X 天前"。
7. **只渲染 `status='active'` 的未决**：`staged`（工具通道写入、未经确认）要么不进「待定」段，要么带「(待确认)」；不能把模型自报的东西渲染成用户的开放问题。
8. **读时抑制**：注入前按上面同一套规则（同 topic + 更晚 + 结论词 + 字面交集）过滤一遍，刚被结论事件关掉、但整理还没跑到的 pending 不显示——不写库，只影响这次渲染；计数 `inject.pendingsSuppressed`。

**B8 已裁决 a：未决单独渲染成「待定」区块。** `pending` 照常写入、照常参与检索候选；命中后**不混进事件行**，而是收进注入块末尾单独一段，措辞固定为“还没定：…”（多条并列，不带 id、不带时间）。没有未决命中时这段不出现，不占预算。理由：未决和事件的语义相反——一个是“已发生/已定”，一个是“还没定”，混在一起会被读成既定事实。

### 16.4.2 行为律法必须经过确认才生效

整理层产出的 `rule` 落 `status='staged'`,记忆页「律法」页签里可采纳/忽略;采纳后 `status='active'`,进入常驻。**自动采纳不存在**。

> 草案写的「人格」页签在记忆页里不存在——本设计定稿时的 7 个页签是 总览 / 记忆 / 召回 / 配置 / 画像 / SOUL / 审计（2026-12-06 起 §17 又在「画像」与「SOUL」之间加了「身份」，共 9 个）。本设计在 **「SOUL」之后、「审计」之前新增第 8 个页签「律法」**(tab id `rules`,i18n 键 `navRules`)。§18 控制台重构后，页面由 §18 管：分为候选 / 已生效 / 已归档三段；候选可采纳或忽略，已生效只能归档，已归档只能先恢复为候选、再次采纳才生效。本设计仍管律法记录的数据语义与整理层生成/过期规则；「画像」页签仍是 L1 手写画像的入口，与行为律法不共用页面(B1 已定,见 §16.10.1)。

## 16.5 提炼怎么改

### 16.5.1 输出结构

一次调用允许产出**至多两个事件**:

```json
{
  "events": [
    {
      "topic": "记忆整理改造",
      "content": "把 neural-mind 的整流改成事件模型：写入侧与注入侧同步改完",
      "importance": 6,
      "confidence": 0.8,
      "basis": "前 3 轮在改代码,后 3 轮在问加载机制",
      "points": [{ "text": "单批事件上限定在解析侧常量,不进配置", "filePaths": ["lib/extract-items.js"] }],
      "pendings": ["待定:行为律法层的条数上限"],
      "ruleHints": ["动手前先给方案确认"]
    }
  ]
}
```

规则:

- **每批最多 3 个事件，分两轮**。第一轮最多 2 条（`EVENT_MAX_PER_BATCH = 2`，解析侧常量，**不做配置项**——配置化只会让人把它调大，回到“一批产 N 条”的老毛病）。模型若报回第 3 件及以后，**同一批再提炼一次**：第二轮带“已记录：A、B”清单，`batchKey` 加 `:r2` 后缀，**最多写 1 条**；没有新事就返回空数组（正常结果，不算失败）。两轮合计超过 3 条的**丢弃并审计**（`extract-event-overflow`）并计数，**不塞进 `points`**——塞进去的内容既不会被检索也不会被注入，等于永久不可见。第二轮失败**不回滚**第一轮已写的两条，只记审计，也不重跑整批（重跑会重复写入）。
- **必须给依据**。`events.length > 1` 时 `basis` 必填;`basis` 缺失或为空 → 拆分无效:合并成一条(取第一个 `content`,其余 `content` 进 `points`)并审计 `extract-split-invalid`。
- `confidence` 由模型自报(0–1),缺省 0.6;写进记录的 `confidence`。模型**不自报** `source`(仍由写路径判定)。
- `pendings` / `ruleHints` 挂在事件下,整理层据此追溯"是哪次对话提的"。`pendings` 另写成独立记录(要能检索、要能判"定了没");`ruleHints` **不落独立记录**,只留在事件上等整理层计数。
- `topic` 优先复用候选里的既有 topic;形状是"做什么"(动宾短语),≤12 字,不含日期与序号;没给 `topic` 的事件丢弃并计数(`drop.noTopic`;没有归堆键的事件既不能聚合,也不能判未决)。
- `points` ≤3 条;`filePaths` 只收相对路径,目录形态拒掉。
- 老字段 `facts` / `lessons` / `episode` / `relations` 全部移除;**不做兼容分支**(§16.14 清库)。
- **SOUL 通道保留在原位**：第一轮输出仍带顶层 `soulSignal` / `soulContent` / `soulSummary`（现有 `extract-soul.js` 依赖它们），第二轮**只含 `events`**；`handleSoulChannel` 只对第一轮调一次，避免周回顾跑两遍。
- **两轮的崩溃重放**：每轮先把 `{ round, recordedIds, done }` 写进批次 payload 再写记录；记录上的 `batchKey` 仍加 `:r2`（幂等键），但**轮次判定要用 payload 里的结构化 `round`**，不能靠 `detail` 子串匹配（`:r2` 与基键会互相误判）。重启后按 round 跳过已完成轮，未完成的记 `extract-round-abandoned` 并保留第一轮结果，不静默丢第 3 件。
- **第二轮先与第一轮去重再取第一条**：同 topic 且内容相似 → 视为重述，记 `duplicate-r2`，**不 reinforce**；同批去重 guard 用去掉 r2 标记的基键，避免一次观察被算两次。

**B9 已裁决：删除 `keywords` 字段，暂不加字面检索通道。** 本机 bge-m3 实测：查询 `EPERM` 对含 `EPERM` 的正文余弦 **0.485**、对无关正文 **0.349**；`helpers.mjs` 对含文件名的正文 **0.531**、无关 **0.396**；语义查询对匹配正文 **0.733**、无关 **0.471**；及格线 `vectorMinScore = 0.2`。结论：字面命中能进候选，但余量只有语义命中一半，不值得为此多存一份重复数据。**改为观察项**：若实际出现“字面查询没命中”，再补约 80 行的字面通道（直接扫正文，不需要新字段）。

**B3 已裁决：池子不设内容排除规则。** 原 §3.0 的“自指内容不提炼”不再作为提炼侧的分支；误伤改由读侧解决——**同工作区优先检索，注入标出来源**（§16.11.1）。理由：事实型细节在新形态里已不能独立存在（`fact` 退役、`points` 不单独检索），剩下的只有事件级内容，靠工作区范围就能挡住跨项目误伤，不需要在提炼时猜“这条算不算自指”。

### 16.5.2 拆分的保守约束

1. 判据写进 prompt:两段是否共享同一个对象/目标/文件;是否其中一段以"好了/下一个/另外问一下"开头;是否后段完全不引用前段。
2. **分不清就不拆**。prompt 明确写"不确定时只给一个"。
3. 模型拆分行为必须留痕:`basis` 缺失、事件溢出、第二轮结果都写审计(见上),否则"模型到底拆对没拆对"没有任何记录可查。

### 16.5.3 候选集

保留现有机制:拿本批原文做检索(`purpose:'relation'`,top `relationCandidateTopK` 默认 8,限同 workspace 或 `entity='user'`),但候选里**显式带上 `topic` 与时间**,让模型有机会判断"这是既有事件的继续"。与旧机制的唯一区别是 prompt 的用法:旧的是"判断关系",新的是"判断归属 + 是否继续";底层检索与过滤不变。

## 16.6 清洗关卡

沿用 §3.2 的关卡,按新形态调整:

| 关卡 | 作用对象 | 动作 | 落点/计数 |
|---|---|---|---|
| 低置信 | `events[*]` | `confidence ≤0.5` 整条丢弃 | `drop.lowConfidence` |
| 夹带指令 | `content` / `points[*].text` / `pendings[*]` / `ruleHints[*]` | 命中即整条拒收并审计 | `injection-rejected` / `drop.injection` |
| 密钥形态 | 同上 | 整条拒收,**不受通道分级影响** | `secret-refused` / `drop.secret` |
| 代码无锚 | 事件整体 | 含"代码/配置值类 point"且 `filePaths` 为空 → `confidence = min(自报, 0.7)` | — |
| 办公产物无锚 | 同上 | **保留**:prompt 继续写"从文档/表格/演示/PDF(`.docx/.xlsx/.pptx/.pdf`,口径同 `nonTextExts`)整理出的值类事实必须带 `filePaths`,否则 confidence 上限 0.7";解析侧仍**不**按扩展名硬判(沿用 §3.2:硬判会误伤普通对话) | — |
| 路径形态 | `points[*].filePaths` | 只收相对路径;以 `/` 或 `\` 结尾的目录形态拒掉;记录的 `filePaths` = 所有 points 路径的并集 | — |
| 配额(importance≥8 / pattern 占比) | — | **删除**。它原本服务“防模型刷高分”和“防 pattern 永生”；配额退役、`temporal` 删除（B4=b）后两者都失去对象 | — |
| 行为律法候选 | 汇总出来的行为律法文本 | **写入前过同一道闸**(`detectInjection` + `detectSecret`),命中丢弃该候选并审计 `rule-candidate-rejected` | — |

## 16.7 关系机制已退役（B5=a）

**B5 已裁决 a：全退役。**

- 删除 `lib/extract-relations.js`（164 行）与 `lib/relation.js`（72 行），合计 **236 行**
- 提炼输出不再有 `relations` 段；**`supersededBy` 字段删除**——事件不取代事件，历史都留下，旧的自然沉下去
- 不再产生“争议对”；`challenge` 证据**停写**
- **保留 `reinforce` 证据**：同一件事被再次提到时刷新新鲜度（`lastTouchMs`），排序继续用它

**为什么全退役**：事件是“发生过的事”，两条都真。旧事件靠时间衰减沉下去，不靠“被取代”；争议判定失去对象——事件不是断言，没有真假。

**代价写在明面上**：同一话题的新旧结论会同时被注入，靠时间与 topic 自己分辨。这是简化的代价，不是没代价。

## 16.8 整理层

### 16.8.1 干什么

它是唯一一个"跨批"的组件,负责把散事件聚成可读的结构:

1. **topic 归并**:名字不同但实为同一件事的 topic 合并(改名,不建别名表)。
2. **未决判定**:§16.4.1 的规则,把已决的、超期的 `pending` 归档。
3. **行为律法候选**:把多次出现的 `ruleHints` 汇总成一条 `rule` 候选(出现 ≥2 次才提;用户当场说"记住这个习惯"视为 2 次)。**停用工作区完全跳过**(不汇总候选、不刷新已有律法的 `lastActiveAt`、不自动归档,见 §2 / §16.9);候选去重与"重提刷新"**按工作区隔离**——一个项目里的同文或已忽略规则不挡另一个项目,也不互相刷新活动时钟。
4. **主题概览**:每个 topic 生成一段 2–3 句的叙述,给人和注入用(由模型写,见 §16.8.6)。**"近期事件"按 `eventTime` 优先、缺失时 `createdAt` 兜底、再按 id 稳定排序后取最近 N 条**——`store.memories` 的迭代序是存储/插入序(记录 id 是随机 UUID),直接 `slice(-N)` 拿到的不是最近发生的事。
5. **推进水位**:记下这次整理到哪了,下次只处理更新的记录。

### 16.8.2 触发与接线

- **每 `curationIntervalHours`(默认 5)小时一次** + 记忆页手动按钮(与现有「立即整理」同一套两步确认 + 60 秒节流,动作名 `curateNow`)。
- 开关只判**一处**:`lib/index.js` **总是**创建调度器,由 `lib/curate-schedule.js` 按 `curation.enabled` 自己决定挂不挂定时器;`lib/api/memories.js` 不再重复判,只把 `runNow()` 的结果如实透出。
- `curationEnabled=false` → 不挂定时器、手动按钮返回「已关闭」(`status='unavailable'` + `reason='curation-disabled'`);事件写入与注入不受影响。只有调度器**构造失败**这类接线降级才没有实例,此时手动按钮回「未接线」(`reason='curation-unwired'`)——那是故障,不是开关语义。
- 定时器与事件监听**全部挂 `ctx.effect` 的 disposer**;写回记忆/行为律法/归档与"用户确认行为律法"共用 `withMemoryWrite` 那条串行链(否则整理归档和用户采纳可以并发写出两个状态,`negativeSince` 那种"清零和算天数必须同处判"的坑会再来一次);`lib/curate-schedule.js` 暴露 `dispose()`,热重建/卸载时解绑,不泄漏监听(同 §3.2 提炼调度的 R15b 纪律)。
- 失败只记审计 `curation-failed`,不影响写入与注入;成功也写一条 `curation-run`(detail 记本次水位与各计数),否则"整理到底跑没跑"只能靠猜。整理是后台动作,任何一环失败都不能让对话降速。
- 本层审计类型(实现值):`curation-run` / `curation-failed` / `curation-rules` / `curation-events-archived` / `topic-merged` / `pending-closed` / `pending-archived` / `rule-candidate-staged` / `rule-candidate-rejected` / `curation-overview-failed` / `curation-overview-unknown-topic` / `curation-overview-skipped`;禁止区间相关:`hidden-ranges-loaded` / `hidden-ranges-blocked` / `hidden-range-invalid` / `hidden-range-suppressed` / `extract-blocked-hidden-ranges`。

### 16.8.3 存储:新域 `neural_mind_digest`

| 项 | 值 |
|---|---|
| 域名 | `neural_mind_digest` |
| `version` | `1`(独立域先 1;改表/字段单独升这个域,不动主域) |
| `layout` | `per-record` |
| `invalidRecords` | `backup-and-skip` |
| 打开方式 | `storageDomain.open(digestDomainSpec())`,套 `storageOpenTimeoutMs`(默认 5000)超时 |
| 打开失败/超时 | 退化为"缓存不可用":归并 / 未决 / 归档 / 律法**照常**(只写主域),**主题概览跳过**(没有持久化水位,重启会全量重算,不为坏缓存反复调模型);水位进程内有效;记审计 `digest-domain-unavailable` + `curation-overview-skipped` + stderr 一行,`run.reason='digest-unavailable'` |

| 表 | 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|---|
| `topics` | `id` | string `t_…` | ✔ | 主题键;改名不换 id |
| | `name` | string | ✔ | 当前规范名(≤12 字动宾短语;代码字段名是 `name`,不是 `topic`) |
| | `mergedFrom` | string[] | ✔ | 合并过的**来源名**;只记名字,不记 id、不建别名表 |
| | `eventIds` | string[] | ✔ | 当前归属该 topic 的事件 id(可从事件重建) |
| | `latestAt` | string | ✔ | 该 topic 下最新事件的 `eventTime`(活动判定用) |
| | `overview` | string | 空串 | 2–3 句叙述，由模型写；失败保留上一版 |
| | `overviewAt` | string | 可选 | 概览生成时间 |
| | `updatedAt` | string | ✔ | 最后写入时间 |
| `runs` | `id` | string `r_<at>` | ✔ | 一次整理一行 |
| | `at` / `finishedAt` | string | ✔ | 开始 / 结束 |
| | `ok` | boolean | ✔ | 是否成功 |
| | `reason` | string | 可选 | 失败/跳过原因(`no-events` / `model-unavailable` / `digest-unavailable` 等) |
| | `eventsSeen` | number | ✔ | 本次处理的事件数 |
| | `topicsMerged` | number | ✔ | 合并/改名次数 |
| | `pendingsClosed` / `pendingsExpired` | number | ✔ | 已决归档 / 超期归档 |
| | `rulesStaged` | number | ✔ | 新暂存行为律法候选数 |
| | `overviewModelCalls` | number | ✔ | 概览调模型次数 |
| | `watermarkAt` / `watermarkId` | string | ✔ | 本次处理到的最大 `(createdAt, id)`；下次从这里之后开始（单字段 `watermark` 已废弃） |
| | `durationMs` | number | ✔ | 耗时 |

这个域**可以从事件重算**:丢了只丢"概览"这段文本和整理水位,不影响事件、行为律法、检索的正确性;首次运行(域空)处理全量。

### 16.8.4 水位与幂等

- **水位是 `(createdAt, id)` 二元组**，不是单个时间：只处理严格大于它的记录，同一毫秒按 id 推进。`runs` 里存两个字段（`watermarkAt` / `watermarkId`）。
- **只处理严格晚于水位的记录**；水位取“本次实际处理到的最大 `(createdAt, id)`”，**不是** `runs.at`（开始时间）：按开始时间算不会丢事件，但每次重扫上一次的窗口；按 `finishedAt`（结束时间）算才会**永久漏掉**整理期间写入的事件。只有 `ok:true` 的那行才推进水位。
- **时钟回拨不算“漏处理”**：新事件 `createdAt` 小于水位时记审计 `clock-rollback`，按 `(createdAt, id)` 继续处理——不能因为系统时间往回跳就永久跳过新记录。写入点目前是裸 `nowIso()`，没有单调保证，所以这条必须显式实现。
- **水位只约束“事件 → topic 的增量处理”**。归档（90 天无活动）与未决超期**每次整理全表扫** `topics.latestAt` 与 pending 表，不受水位限制——否则这两条规则永远不执行，池子只增不减。
- **临界区要短**：每条记录一次短写，“合并/归档/概览”整段**不**包进 `withMemoryWrite`；LLM 调用与文件读取都在锁外（`dedupe.js` 的注释明确要求不要把 LLM/embedding 放进来）。
- **整理不等提炼**：只处理当前已存在的事件；提炼退避/重试期间照常整理，滞后写进已知代价，不阻塞。
- 产物按 `(eventId, 文本哈希)` 幂等:重跑不产生第二份概览/行为律法候选。
- 域丢失 → 全量重跑,靠幂等兜底,不给用户留"整理到一半"的状态。

### 16.8.5 topic 归并

- 归一化(空白、全半角、标点)+ 相似度,**只在同一个 `workspaceId` 内合并**;相似度阈值是模块参数(测试注入用),不做配置项。
- 合并 = 把事件记录的 `topic` 改成目标名(**改名**),不建别名表;`topics.mergedFrom` 只记来源名。**改名后必须重新 `search.upsertMemory(record)`**（现有唯一重索引入口，`extract.js:569`、`ops.js:175` 都这么做）；不重灌的话内存语料里还是旧 topic，注入聚合会读错。
- 审计 `topic-merged` 记 `from → to`、事件数、样本 id,作为回退依据。诚实声明:审计 detail 有 500 字上限,合并事件很多时只留样本与计数,回退靠人工判断。
- 不做"一条事件同时属于多个 topic";合并后事件整批改 topic,不复制。

### 16.8.6 主题概览

**B7 已裁决 b：概览由模型写。** 每次整理只覆盖“有新事件的 topic”（没变化的不重写），产出各自的 2–3 句叙述；`runs.overviewModelCalls` 记调用次数（按 topic 分批，每批一次调用）。约束：

- **按 topic 分批**（每批 ≤20 个），单次调用复用提炼的超时常量；一批失败只影响该批，其他批照常写。
- **按 topic id 校验返回**：未知 topic 丢弃并审计，缺失 topic 保留旧版；空概览**不覆盖**非空概览。
- **新 topic 没有旧版**：概览可空，记忆页显示“尚未生成”，不影响事件本身。
- **近期事件怎么排**：每个 topic 的事件先按 `eventTime` 排序（没有 `eventTime` 用 `createdAt`，同值按 id 稳定收尾），取尾部最近 N 条进入概览素材；不按存储迭代序截取。
- 概览在**水位落定之后**算，失败不回滚水位，只记 `curation-overview-failed`。失败的那批 topic **不会自动补做**：下一轮只覆盖“有新事件”的 topic，所以模型修好后也要等这些 topic 再产生新事件才会重写；旧概览一直保留。
- 概览只用于“读得懂”，**不参与检索**——检索用的是事件，所以概览写坏了不影响记忆本身。

**用哪个模型**（2026-12-05 增）：优先 `llm.overview`——记忆页「提炼与概览模型」组里从 DSH 已配置的模型选，值形态 `provider/model`；没配才走 `agentDefaultModel`（概览不分会话，没有"会话请求头"这一环）。配了但不可用时**不回退默认模型**：格式不对 / provider 不在会提前跳过这批概览并审计 `curation-overview-skipped`（写明"配置的概览模型不可用"）；模型名不存在 / 凭据没配这类问题要到调用时才发现，按批次记 `curation-overview-failed`。两种情况下旧概览都保留，整理其余步骤照常。解析与判定与提炼共用 `lib/llmroute.js`。

### 16.8.7 topic 的查询面

topic 不是新的检索源。**本版落地的消费面**：

- **记忆页「总览」的主题概览卡**：只读读 `neural_mind_digest.topics`，显示 name / overview / 活跃事件数，按 `latestAt` 倒序最多 12 条；整理域不可用时给空表并给引导，不报错。
- **注入侧仍按事件命中**：同一 topic 多条命中就是多行，不做 topic 聚合（§16.11）。
- 「记忆」页签的按主题分组、注入侧内存聚合列为后续；D6「人能读懂」的验收先由概览卡承担。
- `topics` 表只做概览缓存与合并记录，**不作为检索源**，避免出现第三套检索口径。

## 16.9 归档两套规则(事件一套,行为律法一套)

| 对象 | 归档条件 | 驱动 |
|---|---|---|
| `event` | 所属 topic 在 `curationIdleDays`(默认 90)天内没有新事件 | 活动时间 |
| `pending` | 已决(§16.4.1),或 `2×curationIdleDays` 内没有后续事件 | 判定 + 活动时间 |
| `rule` | `curationIdleDays`(默认 90)天没有 `lastActiveAt` 刷新(首次采纳算一次;之后同一准则再次出现在新事件里算一次),或用户归档(`ruleArchive`) | 活动时间 / 用户 |
| `rule` 候选(`staged`) | 超过 `stagingAutoArchiveDays`(默认 30)未被确认；计龄优先看 `lastActiveAt`，缺失才退回 `createdAt`（新候选两者同为创建时刻，`ruleRestore` 会刷新 `lastActiveAt`，所以恢复为候选后重新获得完整窗口） | 既有 staged 规则 |
| 旧规则(`E ≤ archiveThreshold` 连续 `archiveDurationDays` 天) | **代码路径保留,实际很少触发**:事件不再走它;行为律法不参与检索、不写 `evidence`(所以 E 恒为 0),SOUL 提议靠 `soulDecision` 收场 | `negativeSince` |

- **事件不再写 `negativeSince`**,也不由它归档:事件本身没有"错"的概念,只有"旧";`rank.js` 里那条判定对事件短路。
- `negativeSince` 机制**整条保留**(清零与算天数仍同处判),只是撤离事件。行为律法不进检索、不写 `evidence`(所以 E 恒为 0),它的活动时间记在 `lastActiveAt`(首次采纳算一次;之后同一准则再次出现在新事件里算一次),退场走 90 天无活动或用户归档;SOUL 提议靠 `soulDecision` 收场——代码路径都在,不删。
- **停用工作区不参与整理**:`disabledWorkspaces` 命中的工作区不生成律法候选、不刷新既有律法的活动时间、也不被自动归档;其已有记忆不再被其他工作区召回、注入或经工具检索,但管理页仍能查看与恢复(§2,D5 口径)。
- 归档 = `status:'archived'`,不删数据。律法的恢复不是直接改回 `active`：专用动作 `ruleRestore` 只把 `archived` 改回 `staged`，刷新 `lastActiveAt`、清除 `confirmedByUser` / `negativeSince`，并记审计 `rule-restored`；必须再走一次 `ruleAdopt` 才会生效。通用记忆的 `restore` 只接受 `event/pending`，不处理律法或 SOUL。
- **同批必须改 §6**:§6 现在写的是"按连续时间算、各处统一"的 14 天规则,与本节冲突;不改的话,下一个读代码的人会照旧规则实现。

## 16.10 行为律法层

### 16.10.1 边界

| 层 | 装什么 | 判据 |
|---|---|---|
| SOUL(§4.4) | 判断、取舍、价值观、代价 | 两个好东西冲突时选哪个;换一类任务仍成立;说得出代价 |
| 行为律法(本节) | 行为准则、偏好、约定 | "动手前先给方案确认"这类可执行的习惯 |
| L1 手写画像(§4.1) | 用户自己写的关于自己的陈述 | 手写、只读,入口 `profileFile` |
| 记忆(§16.3) | 发生过的事 | 有时间、有对象、有结果 |

**行为律法不写进 SOUL,SOUL 不写进行为准则。** 这条是用户明确裁决,写死。

**B1 已裁决:行为律法独立成层;L1 用户画像保留、不动,仍是手写文件。** 两者不是一回事、也不共用入口:L1 是用户自己写的关于自己的陈述(`profileFile`,按 `profilePollSeconds` 轮询,模型不改写);行为律法是整理层从 `ruleHints` 汇总、用户逐条确认后才生效的准则,只活在 `memories` 表里(`kind='rule'`)。所以 `profileFile` / `profilePollSeconds` **不删、不改语义**,行为律法也**不写进**那份手写文件。

### 16.10.2 生命周期

```
整理层汇总 ruleHints(≥2 次) → status='staged' → 律法页采纳/忽略
  → status='active' → 受常驻预算约束注入
  → 用户归档 / 无活动 → 已归档 → ruleRestore → 重新作为候选(staged) → 再次采纳才生效
```

- 同一工作区里同一内容重复出现:去重,不新建；**去重与 `lastActiveAt` 刷新按工作区隔离**（跨工作区的同文规则各自独立，A 项目的规则/忽略记录不挡 B 项目候选，也不被 B 的事件刷新）；**不计数、不排序**——用户确认过的都该常驻。- **确认过的全部常驻**：不按条数截断，只受 `ruleBudgetChars`（默认 600 字，记忆页可调）约束；超出预算时按 `createdAt` 从新到旧保留，被挤掉的在注入段末标「另有 N 条未常驻」，律法页同样显示常驻条数与“生效但未注入”的条目。**不做静默截断。**
- **不进检索语料**：`kind='rule'` 在 `search.upsertMemory` 与 `eligible` 两处都要排除（现有代码只排除 `entity='soul'`）。否则 staged 规则会以“你之前说过…”的普通命中被注入，与“未确认不生效”冲突；active 规则也会重复出现一次、还占 `injectMaxChars`。
- 候选写入前过 §16.6 同一道闸。

### 16.10.3 注入位置与预算

**B6 已裁决 b：走 `systemPrompt` 常驻段。** 与 SOUL / L1 画像同机制（`lib/sections.js` 注册静态段）：段 provider 每轮装配时执行、**只读内存镜像**，装配期零文件 I/O；规则变更在**下一轮装配**生效（不是立即），这是该通道的固有时序，不是缺陷。段序占 0–500 的空档：L1 画像 420，行为律法取 **430**（`RULE_SECTION_ORDER`），在画像之后、官方 `plan:policy` 500 之前。

两种位置下都成立的两条:

- 预算:`ruleBudgetChars`(默认 600 字,**记忆页可调**)**不占** `injectMaxChars`;超出时按条截断最旧的,并在段末标「另有 N 条未常驻」,不整段丢弃。
- **注册方式**：宿主层 `ctx.inject(['systemPrompt'], …)`（不是按 agent 装），provider 每轮读内存镜像；`interpolate: false`（规则文本里的 `{{…}}` 会抛错或被替换）；没有 active 规则时返回 `''`，宿主会丢掉空段——**不留空标题**。
- **渲染时再检一次**：`detectInjection` / `detectSecret` 命中则不渲染该条并审计。规则以 systemPrompt 指令身份每轮生效，写坏一条就是长期影响行为，写入时的闸不能当唯一防线。
- 渲染:`# 行为律法` 标题 + `- 规则正文` 一行一条,不带 id、不带时间(行为律法是长期准则,时间无意义),段末可带「另有 N 条未常驻」;`staged` 的行为律法**不注入**(与"staged 记忆可注入"的既有规则冲突,以本节为准:没确认的准则不该影响行为)。

## 16.11 注入怎么改

| 项 | 现在 | 改后 |
|---|---|---|
| 常驻 lesson | `lessonResidentItems`(2 条) | **取消**,由行为律法取代 |
| 检索命中 | 逐条截 `excerptChars`(300 字) | 事件正文 + `topic` + 时间;`points` 不展开 |
| 预算 | `injectMaxChars`(1500 字/轮) | 不变;行为律法的 600 字在其外(B6 只定位置,不改预算口径) |
| 二级展开 | 记忆页详情与 recall 已有「看原文」 | 保留；**注入行不塞 `sourceRange`**——模型没有可直接执行的"按区间展开"参数，塞区间只占 token；展开走 recall / 记忆页详情 |
| 跨层去重 | D3 折叠 L0 | 机制保留,但**会失效**:事件正文是改写句、不再是原文子串,同一段对话可能 L0 与事件各出现一次。修法属决策记录 C4(本设计之外),本轮只标注、不擅自改 |
| 开场动态 | `openingDigest` 选近期条目(不区分 `kind`) | 数据源改成最新事件;开关与窗口键保留 |
| 未决 | 混在命中里 | **已定 a**：单独「待定」区块，不混进事件行（§16.4.1） |
| 检索范围 | 全池检索，`workspace` 只影响排序（异地 ×0.8） | **同工作区优先**：先只取 `workspaceId` 相同的记录，可注入集合为空才回退全池（§16.11.1） |

事件级渲染的目标是让注入内容像"日志"而不是"事实清单":

```
[m_xxx] [neural-mind · 11-28] 把 neural-mind 的整流改成事件模型：写入侧与注入侧同步改完
```

### 16.11.1 同工作区优先与来源提示

**两遍检索**（改 `lib/search.js` 的“检索固定 global”）：

1. **第一遍**只用 `workspaceId` 相同的记录；`entity='user'` 的偏好**不受此限**（关于你本人的东西到哪都一样，本来就该跨项目）。
2. **回退条件**是第一遍“**可注入集合为空**”，不是“候选集合为空”：同工作区有候选但全部低于注入阈值，等于没有可用记忆，照样回退。
3. **第二遍**才全池检索；回退结果仍乘 `remoteFactor`（0.8），并且渲染时标出来源。

**实现约束（避免两次检索变成两次调用）**：

- 查询向量**只算一次**，两遍复用；候选扫描在同一份语料上做两次过滤，不是两次全量 embed。
- 回退判定放在**准入与预算之后**（先跑第一遍的命中 + 准入，渲染集合为空才跑第二遍）；`search()` 返回 `null`（检索不可用）**不触发回退**，只有“确实没有可用命中”才回退。
- 回退结果**沿用** `computeFinalScore` 已有的籍贯系数，**不额外再乘一次** `remoteFactor`。
- **时间窗查询跳过同工作区优先**（“昨天/上周做了什么”天然跨项目），两遍取并集并逐行标来源。
- 冷启动期（本地 active 少）回退通道**不套用**冷启动收紧，否则“本地越空越不回退”。
- 新增计数 `inject.workspaceFallback` / `inject.fallbackHits`，健康卡展示最近 7 天回退率。

**来源提示**（改 `lib/inject-render.js` 的 label 口径）：按 `record.workspaceId !== current.workspaceId` 判断，**不按第几遍检索**——第一遍里的 `entity='user'` 异地偏好也要标来源。

| 来源 | 渲染 |
|---|---|
| 当前工作区 | `[工作区名 · 时间]`（现状不变） |
| 其他工作区 | `[来自「工作区名」 · 时间]` |

**不动的**：手动 `memory_recall` 与「召回」页签仍是全池显式搜索——用户主动查的时候，跨项目是优点不是噪声；工作区优先只约束**自动注入**。

**已知代价**：某件事只在别的项目里记过时，第一次注入不会带出来，要等本工作区没有可用记忆才会回退。这个代价是刻意的：宁可少带，也别把别的项目的事说成这个项目的。

## 16.12 配置与账本

### 16.12.1 新增键(全部进「高级」层)

| 键 | 默认 | 说明 |
|---|---|---|
| `curationEnabled` | true | 整理层总开关;关掉 = 不挂定时器、手动按钮不可用,事件写入与注入不受影响 |
| `curationIntervalHours` | 5 | 自动整理间隔 |
| `curationIdleDays` | 90 | 事件/行为律法无活动归档天数;未决的出口是它的 2 倍 |
| `ruleBudgetChars` | 600 | 行为律法常驻字数上限(不占 `injectMaxChars`);**记忆页可调**;超出时在段末标未常驻条数 |

- **新增 4 项**，全部进「高级」层；常用层 12 项不变。要把 `curationEnabled` 提进常用层，必须同批改 §10 的常用层清单（12 → 13 项）与 README。
- **`ruleBudgetChars` 要进 volatile 账**：`lib/config.js` 的纪律是 `live()` 只包记忆页 GROUPS 里真出现的字段，否则 `check:seams` 对不上；它既然“记忆页可调”，就必须同时进 GROUPS 与 §10 第 18 行的 volatile 计数（34 → 35）。
- **写死、不做配置**:`EVENT_MAX_PER_BATCH = 2`(理由见 §16.5.1)。

### 16.12.2 移除的键：从 schema 删、从 §10 围栏删、在散文里留一行

`tools/check-config-ledger.mjs` 只解析 §10 的 yaml 围栏、只认 `[未实现]` 标记：围栏里有而 schema 没有 → 红；schema 里有但零消费、描述里又没有 `[未实现]` → 红。所以“行保留在围栏里”是做不到绿的。正确做法：

1. 从 `lib/config.js` 删键；
2. 从 §10 的 yaml 围栏里删行；
3. 在 §10 围栏**外**补一行「已移除：`键名`（§16.12，原因）」，供人查；
4. 同批跑 `check:config-ledger` 确认绿。

下面是本批要移除的键：

| 键 | 处置 |
|---|---|
| `extractMaxFacts` | “一批 N 条”退役 → 按上面 4 步移除 |
| `decay.highQuotaRatio` | 随配额退役 → 同上 |
| `lessonResidentItems` | 常驻 lesson 取消 → 同上 |
| `residentLineChars` | 只服务常驻 lesson 行的截断，零消费 → 同上 |
| `eventKeywordsMax` | 从未落地过（只在草案里）；B9 删 `keywords` → 不需要在 §10 登记 |
| `decay.highImportanceMin` | B2 删 `rank.js:44`、B4 删 state TTL 后**已无任何消费点** → 同上 |
| `scoring.supersededFactor` | B5 删 `supersededBy` 后 `rank.js:93-95` 整段消失，零消费 → 同上 |

`tools/check-config-ledger.mjs` 的双向对账会在“零消费却没标”时直接红，所以这批改动必须与 §10 同提交；顶层项数与常用层说明也一并更新（最终项数以同批 `lib/config.js` 为准，不在本文写死数字）。

### 16.12.3 零消费核对清单

| 键 | 现在谁消费 | 本设计之后 | 处置 |
|---|---|---|---|
| `decay.stateTtlDays` / `stateTtlNumericDays` | `rank.js` 的 state TTL | **已移除**（B4=b） | state TTL 随 `temporal` 删除，同批标已移除 |
| `pastStateDays` / `pastEpisodeDays` | 注入“过去的事”分区 | **已移除**（B4=b） | 没有 `temporal` 就没有分区，注入只按衰减排序 |
| `scoring.validUntilFactor` | 过期降权 | **已移除**（B4=b） | `validUntil` 随 `temporal` 删除 |
| `decay.archiveThreshold` / `archiveDurationDays` | 事件/行为律法归档 | 事件不再消费;行为律法与 SOUL 提议仍消费(§16.9) | 保留,同批改 §10 描述与 §6 |
| `openingDigest` / `openingDigestDays` | 开场动态 | 仍消费(源换成最新事件) | 保留,改描述 |
| `lessonResidentItems` / `residentLineChars` | 常驻 lesson | 零消费 | 标已移除 |
| `extractMaxFacts` / `decay.highQuotaRatio` | 配额与单批上限 | 零消费 | 标已移除 |

## 16.13 观测

新增计数项(名字是契约,§14.3 的纪律适用于新键):

| 键 | 记什么 | 落点 |
|---|---|---|
| `curate.runs` / `curate.ok` / `curate.failed` | 整理次数 / 成功 / 失败 | `lib/curate.js` 落定处 |
| `curate.ms` | 整理累计耗时 | 同上 |
| `curate.topicsMerged` | 合并/改名次数 | `lib/curate-topic.js` |
| `curate.pendingsClosed` / `curate.pendingsExpired` | 未决已决 / 超期归档 | `lib/curate.js` |
| `curate.rulesStaged` | 新暂存行为律法候选 | `lib/curate-rule.js` |
| `curate.overviewCalls` | 概览调模型次数（runs 行里的字段名仍是 `overviewModelCalls`） | 概览生成处 |
| `inject.candidates` | 过相关性闸门之前的候选条数 | 注入侧 |
| `inject.gateDropped` | 被相关性闸门拒掉的条数 | 同上 |
| `inject.budgetDropped` | 被预算挤掉的条数 | 同上 |
| `inject.events` / `inject.pendings` | 注入里事件/未决各多少条 | 同上 |
| `inject.ruleChars` | 行为律法常驻段字符数(不占 `injectMaxChars`,不单看就看不见) | 行为律法渲染处 |
| `inject.ruleOverflow` | 因预算被挤掉、未常驻的律法条数;长期非 0 说明该调 `ruleBudgetChars` | 行为律法渲染处 |
| `extract.events` / `extract.pendings` / `extract.ruleHints` | 新产物计数;旧的 `extract.facts` / `extract.lessons` / `extract.episodes` **停写、码表保留**(读得懂旧记录) | 提炼落定处 |
| `extract.overflowRounds` / `extract.dropped` | 触发第二轮补炼的次数、两轮后仍被丢弃的条数;长期为 0 说明上限可以再收 | 溢出处理处 |
| `drop.lowConfidence` / `drop.injection` / `drop.secret` / `drop.noTopic` | 沿用前三项,作用对象换成事件正文;`drop.noTopic` 记"没给 topic 被丢弃的事件" | 清洗闸 / 解析落定处 |

另:注入明细里 `usageItem.k` 的口径从 `fact/lesson/episode` 改成 `event/pending/rule/soul`(旧记录原样显示);健康卡要能看出"上次整理是什么时候、为什么失败"(否则整理层静默坏掉等于不存在)。**这些计数项与 §14 同提交**改(`lib/usage.js`、`§14.3` 表、客户端码表),否则面板会按旧键名读空。

## 16.14 上线与清库

顺序写死,不可颠倒:

0. 用户明确授权这次清库。本文不清任何数据;仓库里不允许出现"自动检测旧库并删除"的代码。
1. **停 dsh**(内存里仍是旧记录,删文件不重启无效)。
2. **导出 hidden 区间——必须用“还没部署新代码”的当前版本跑**。此刻插件仍是 v4 schema,能正常读出 `fact/lesson/episode`;换成 v5 再去读旧域,旧记录会全部被判非法、搬进备份并跳过,**导出结果是 0 行**。
   - 先干跑看数:`node tools/export-hidden-ranges.mjs --dry-run`(只统计,不写文件);
   - 再正式导出:`node tools/export-hidden-ranges.mjs`(默认写到插件数据主目录的 `neural-mind-hidden.jsonl`,即 `~/.dsh-neural-mind/neural-mind-hidden.jsonl`;旧版/legacy 写到 `$DSH_HOME/neural-mind-hidden.jsonl`;一行一条 `{sessionId,startSeq,endSeq}`,不含正文;旧文件自动备份为 `.bak`);
   - 脚本直读 `storages/neural_mind/{memories,hotbuffer}` 的 JSON,不经过插件 schema,所以老数据也能读;有 `hidden` 却导出 0 条区间时**直接失败退出**,停在这里排查,不许进下一步。
3. 改代码 + 测试全绿(`npm test`)。
4. **删域**(清单见下)。
5. **部署新代码并启动**。
6. 启动时**先加载禁止区间、再激活提炼**:加载不挂在 `curate.js` 里、不受 `curationEnabled` 影响(整理关了,遗忘保护也得在),且必须在 `extractor.flushAll()` 之前完成;审计 `hidden-ranges-loaded` 记条数,与第 2 步的行数核对。文件存在但解析失败/超上限 → **fail-closed**:不跑提炼 + 健康告警,不许记一条审计就继续。
7. 验证:健康检查无告警、记忆页为空、首次整理不报错(审计 `curation-run` 可查)、禁止区间条数对得上。
8. 在**非停用**的工作区里正常对话,观察首批事件与行为律法候选。

### 16.14.1 删除清单

路径按插件数据主目录解析（默认 `~/.dsh-neural-mind`，旧版/`dataDir: legacy` 按 `DSH_HOME`）。下表是宿主固定域名及其旧位置；新装或迁移后 `$DSH_HOME/storages/neural_mind*` 是指向数据主目录 `storages/` 的目录链接，真实文件在链接目标处：

| 目录 | 说明 |
|---|---|
| `$DSH_HOME/storages/neural_mind` | 主域(记忆 / 热缓冲 / outbox / 审计 / SOUL 历史与信号) |
| `$DSH_HOME/storages/neural_mind_extract` | 批次答卷域 |
| `$DSH_HOME/storages/neural_mind_usage` | 使用观测域 |
| `$DSH_HOME/storages/neural_mind_digest` | 整理结果域(可能还不存在;存在也删,避免旧版本残留) |
| `$DSH_HOME/storages/memory` | 旧域(改名前的 `memory`) |

**旧域迁移逻辑同批删除**:`lib/store.js` 的 `migrateLegacyDomain` / `legacyDomainSpec` / `LEGACY_DOMAIN_NAME` 读取、`globalState.migratedDomains` 标记、`store.migrationFailure` 与健康卡文案一起退场(§1 / §6 / §8 同批修订)。不删的话,清库后首次启动还会去读一个不存在的旧域,把"迁移失败"写进健康状态。

### 16.14.2 禁止区间(硬遗忘不复活)

`hidden` 标记原本跟着被删的域一起消失,而会话日志还在——补提炼会把用户明确忘掉的对话重新写成事件。禁止区间就是补这个洞:

- 存储:默认 `~/.dsh-neural-mind/neural-mind-hidden.jsonl`（旧版 `$DSH_HOME/neural-mind-hidden.jsonl`；迁移时先复制校验，旧文件进备份）,**不在 `storages/` 下**,所以清库不会带走它;再次清库也能重放。独立目录迁移若最终状态未能持久记录、无法确认当前清单来源，`loadHiddenRanges` 接收 `forceBlockedReason` 后直接返回 `blocked:true`，与文件不可读同一 fail-closed 级别；复制/冲突失败的文件由迁移状态持续指回旧源并告警。导出写入规则(2026-12-16 加固):目标文件已存在时**先读回旧清单并与本次导出合并去重**(旧清单里更早的会话区间不丢);旧清单有无法解析的行→**拒绝覆盖**;旧文件先经临时文件 + rename **原子备份为 `.bak`**;本次无新增区间时**保留原文件不重写**(不因当前库 0 条就写空覆盖);有新增时写同目录临时文件、**读回校验条数/格式**后 rename 原子替换。
- 生效点:提炼输入裁剪。回合包与区间相交(同 `sessionId`,`startSeq..endSeq` 有重叠)→ 该回合不进提炼,计数,首次审计 `hidden-range-suppressed`(按会话汇总,不刷屏);完全在区间外的照常。
- **加载位置与顺序**:独立模块(不挂 `curate.js`、不受 `curationEnabled` 影响),在启动路径里**先于** `extractor.flushAll()`;整理层与提炼都只读它的内存快照(避免 `extract → curate` 反向依赖成环)。
- **fail-closed**:文件存在但整份不可解析、或超过 1000 条(常量)→ **停提炼**并进健康告警,不许"记一条审计然后继续跑"——那等于没有保护。逐行解析,单行损坏只跳过该行并审计,不整份放弃。
- **范围字段两代都认**:`memories` 记录读 `sourceRange: {startSeq,endSeq}`;`hotbuffer`(L0)记录读顶层 `startSeq` / `endSeq`。只有两处都没有可用区间时才退化为**整会话禁止**(比"漏掉"安全),并审计 `hidden-no-range`;导出格式用 `{sessionId,startSeq:null,endSeq:null}` 表示整会话禁止。
- 边界(诚实声明):它只防"补提炼把已忘掉的对话写回来",**不防用户自己再讲一遍**;也不影响 L0 写入与手动 recall 读原文(原文仍在会话日志里,这是"忘掉"与"删日志"的区别)。

## 16.15 同批要动的文件

本文件 `code:` 只声明新增文件;下表里的既有文件按**各自归属文档**同提交修订,不在本文件 `code:` 里声称。

| 文件 | 归属 | 改什么 |
|---|---|---|
| `lib/curate.js` | §16 | 新:整理编排、清洗适配、规则常量 |
| `lib/hidden-ranges.js` | §16 | 新:禁止区间的加载/校验/裁剪查询;独立于整理层,启动时先于 `flushAll()` 加载;fail-closed |
| `lib/curate-topic.js` | §16 | 新:topic 归一与合并(含审计与回退依据) |
| `lib/curate-digest.js` | §16 | 新:`neural_mind_digest` 域 spec 与读写、水位与幂等 |
| `lib/curate-rule.js` | §16 | 新:行为律法候选汇总、生命周期、过闸 |
| `lib/curate-schedule.js` | §16 | 新:5 小时定时 + 手动入口 + `dispose` |
| `lib/schema.js` | §1 | `kind` 枚举(含 `soul`)、`topic`/`points`、`DOMAIN_VERSION=5` + `compatibleVersions`、digest 域 spec、删旧域迁移 spec |
| `lib/store.js` | §1 / §6 | 打开 digest 域(带超时)、删旧域迁移与 `migrationFailure` |
| `lib/verify-anchors.js` | §4 | 删 `lastVerifiedAt` 基线（B4）与 `challenge` 写入（B5）；核验周期改用 `eventTime/createdAt`，并避免"满 14 天每轮都触发" |
| `lib/dedupe.js` | §3 | 去重键去掉 `temporal` / `validUntil`（B4） |
| `lib/ops.js` / `lib/api/shared.js` / `lib/tools/recall.js` | §3 / §4 | 清理 `expiresAt`/`temporal`/`supersededBy` 的死读与续期（B4/B5） |
| `lib/inject.js` | §4 | 删召回续期两段、同工作区回退编排（§16.11.1） |
| `lib/extract.js` / `extract-prompt.js` / `extract-items.js` | §3 | 新输出结构、`EVENT_MAX_PER_BATCH` 与第二轮补炼（`:r2` batchKey、已记录清单）、`basis` 校验与审计、清洗闸、行为律法候选闸、不再写 `episode` 摘要 |
| `lib/extract-relations.js` / `lib/relation.js` | §3 | **整段删除**（B5=a，约 258 行）；提炼输出去掉 `relations` 段，渲染去掉取代/争议 |
| `lib/extract-schedule.js` | §3 | 与整理层的触发协调(先提炼后整理,不抢 `withMemoryWrite`) |
| `lib/tools/remember.js` | §3 | `kind` enum 与描述改成 `event`/`pending` 默认 `event`；删除 `temporal` 参数（B4=b） |
| `lib/soulproposal.js` | §3 / §4.4 | `kind:'lesson'` 改 `'soul'`(提议记录靠 `entity:'soul'` 区分,本来就不进检索) |
| `lib/api/memories.js` | §4 | 「按主题」分组视图;筛选面 `kinds` 的键从 `fact/lesson/episode` 换成 `event/pending/rule`;L0 详情里合成的显示值 `kind:'episode'` 换成 `'hot'`(只影响展示,不写库) |
| `lib/api/persona.js` | §4 | 新增 `ruleAdopt` / `ruleIgnore` 两个动作（不经 `confirm`/`reject`，避免与记忆确认语义混淆），并在 `lib/api.js` 的 `switch` 注册；页面入口是「律法」页签 |
| `lib/api.js` | §4 | 路由 `switch` 注册 `ruleAdopt` / `ruleIgnore` 两个新动作 |
| `lib/inject.js` / `inject-render.js` / `inject-assemble.js` / `inject-material.js` / `sections.js` | §4 | 事件渲染、删“过去的事”分区（B4=b）、常驻 lesson 取消（含 `inject-material.js` 的 `residentLessons`）、行为律法新增静态段 `RULE_SECTION_ORDER = 430`（B6=b）、`staged` 的行为律法不注入 |
| `lib/rank.js` | §6 | 删 `timeDecayFactor` 的 pattern 与 importance 两个豁免（B2/B4）、删 state TTL；事件不驱动 `negativeSince` |
| `lib/api/observe.js` | §14 | `curateNow` 动作 + 整理层健康信息 + `topics` 快照（§16.8.7 只读消费面） |
| `lib/usage.js` | §14 | 新计数键、注入明细 `k` 口径 |
| `lib/config.js` | §10 | 新增 5 项、移除项、`highImportanceMin` 处置 |
| `lib/client/**` + `lib/client.js` | §4 | 记忆页 kind 筛选/统计码表、新增第 8 个页签「律法」及其采纳/忽略、总览「主题概览」卡（§16.8.7）、注入漏斗面板;改完必须 `npm run build:client`(生成物,禁止手改)。**三个注册点都要改**：`client/shell.js` 的 `TABS` 表、`client/components.js` 的图标表、`client/i18n/base.js` 的 `navRules`；漏一个页签就不显示 |
| `lib/search.js` | §5 | 两遍检索：同工作区优先，可注入集合为空才回退全池（§16.11.1）；**`kind='rule'` 排除出检索语料**（否则 staged 规则会以普通命中的形式被注入）；手动 recall 仍全池 |
| `lib/index.js` | §8 | 接线、`ctx.effect` 挂载、`dispose` |
| `DESIGN.md` | 设计总览(索引) | 设计树索引补 §16 一行(实现批一起改,门禁转绿靠它) |
| `README.md` / `STATUS.md` | 仓库根 | `check-config-ledger` 硬校验 README 的“再跑 N 项”= `test/*.test.mjs` 里的测试声明数；删 `relation.test.mjs`、新增 curate 测试必然改数，不同步就红。数字只写 `STATUS.md`，README 引用它。 |
| `tools/export-hidden-ranges.mjs` | 清库工具 | 直读存储目录 JSON 导出 hidden 区间（§16.14 第 2 步）：两代范围字段（`memories.sourceRange` / hotbuffer 顶层 `startSeq`、`endSeq`）都认；合并既有目标清单、旧清单有坏行拒绝覆盖、无新增不重写、旧文件原子备份 `.bak`、临时文件 + 读回校验后原子替换；带 `--dry-run`、坏文件计数、有 hidden 却 0 条区间拒绝继续 |

同批要改的文档(冲突点):

| 文档 | 冲突点 |
|---|---|
| `01-memory-model.md` | `kind` 枚举、v5、新字段、旧域迁移退场 |
| `02-global-pool.md` | “搜索范围固定 global”改成同工作区优先 + 回退；回退结果标来源 |
| `05-search.md` | 同上；`lib/search.js` / `lib/access.js` / `lib/inject-material.js` 的归属文档，候选集门与 rule 排除都要写；归档与 relation 状态门改成候选集门 |
| `03-write-path.md` | 提炼输出与清洗、`remember` 枚举、`soulproposal` 写点、关系停调用（并把两个已删文件从 front-matter `code:` 移除）、§3.0 自指排除改为工作区优先 |
| `04-inject.md` | 常驻 lesson 取消、事件渲染、行为律法位置与预算、`staged` 的行为律法不注入 |
| `06-lifecycle-degradation.md` | 归档两套、`negativeSince` 只服务行为律法/提议 |
| `08-host-seams.md` | 迁移失败快照与健康卡文案退场、新接线 |
| `10-config-ledger.md` | 新增/移除键、常用层数量、`[已移除]` 标注 |
| `14-observability.md` | 新计数键、`usageItem.k` 口径、健康信息 |

## 16.16 测试

| 面 | 测什么 | 破坏点 |
|---|---|---|
| 提炼解析 | 两元素 / 单元素 / `basis` 缺失时合并成一条 | 把合并分支删掉,测试必须红 |
| 溢出 | 第一轮 2 条；第二轮补 1 条；第 4 条丢弃并有审计；第二轮不重写前两条 | 第二轮重复写前两条、或第 4 条进库，测试必须红 |
| 两轮崩溃 | r1 写完后杀进程再启动：不重复写、不静默丢第 3 条，记 `extract-round-abandoned` | 重放变成两份事件、或第 3 条无声消失，测试必须红 |
| 规则不进语料 | `kind='rule'`（含 staged）不出现在检索命中与注入文本；active 只出现在 430 段 | 删掉 kind 过滤，测试必须红 |
| 回退 | 本会话已注入本地唯一命中后，本轮仍能触发全池回退并标来源 | 回退判定留在 search 层，测试必须红 |
| 未决抑制 | 结论事件已写入、整理未跑：注入里不再出现同一件事的「还没定」 | 只靠整理归档，测试必须红 |
| 禁止区间 fail-closed | 文件损坏/超限 → 提炼停摆 + 健康告警；单行损坏只跳过该行 | 记一条审计继续跑，测试必须红 |
| 时钟回拨 | 新事件 `createdAt` 小于水位仍被整理 | 跳过该记录，测试必须红 |
| 概览部分失败 | 一批坏 JSON 不清空其他 topic 的旧概览 | 一个坏条目清空全部，测试必须红 |
| 字段退役 | `temporal` / `supersededBy` / `expiresAt` / `validUntil` / `lastVerifiedAt` 被 schema 拒收；`dedupe` 不再比 `temporal`；`ops`/`recall`/`verify-anchors` 不再续期 | 任一字段还能写进去，测试必须红 |
| 关系退役 | `challenge` 停写；删两个文件后无残留 import；`supersededFactor` 不再参与打分 | 任一残留，测试必须红 |
| 关键词退役 | prompt 不再要 `keywords`；解析侧忽略该字段 | 字段长回来，测试必须红 |
| 律法与 SOUL/L1 隔离 | 采纳一条律法不改 SOUL 文件、不改 L1 画像文件 | 写进任一处，测试必须红 |
| 自指不排除 | 插件自身开发的事件仍被提炼（锁住 B3 的“不设内容排除”） | 又被排除，测试必须红 |
| 二级展开 | recall 与记忆页详情可回原文；读不回时显示“原文已不可考” | 静默失败，测试必须红 |

**必须同步改的测试文件**（`test/` 下实测）：`relation.test.mjs` 整文件删；`pipeline-governance` 的 15+ 条关系用例删/重写；大改 `rank`、`search`、`pipeline-inject`、`pipeline-extract`、`pipeline-write`、`pipeline-anchor-soul`；局部改 `schema`、`dedupe`、`store`、`usage`、`tools`、`tools-recall-literal`、`r1a-ops`、`r22-query`、`settings`、`config-defaults`、`api-console`、`forget-race`、`embed`、`embed-route`、`vector-model`、`soul-wiring`、`soulreview`、`client-memories`、`client-overview`、`client-persona`、`client-recall`、`client-config`、`client-shell`、`client-bundle`、`client-privacy`；夹具 `helpers.mjs` 去掉 `temporal`。
| 关键词 | — | 已删（B9），无此面 | — |
| 清洗 | 代码值类无锚压 0.7;办公产物 prompt 文案仍在 | 去掉压缩,测试必须红 |
| 未决 | `content` 命中结论词 **且**与 pending 有字面交集 → 归档并记 event id | 只凭 topic 相同就归档,测试必须红 |
| 未决出口 | `2×curationIdleDays` 无后续事件 → 归档 | 永远不归档,测试必须红 |
| topic 合并 | 同 workspace 才合并;跨 workspace 不合并;`mergedFrom` 记来源名 + 审计 | 恒不合并、或跨 workspace 合并,都必须红 |
| 行为律法 | ≥2 次才提;`staged` 不注入、`active` 注入;常驻不占 `injectMaxChars` | 把预算算进总量,测试必须红 |
| 归档 | 事件 90 天无活动归档;`negativeSince` 不再归档事件 | 恒归档 / 仍由 E 驱动,都必须红 |
| 衰减 | 老事件按阶梯打折（7/30/90 天），`importance=10` 也不豁免 | 恢复任一豁免，测试必须红 |
| digest 域 | 打不开 → 归并/未决/归档/律法照常、概览跳过且零模型调用、`run.reason='digest-unavailable'`;超时降级 | 域坏掉就整层停摆,或照常调模型,测试必须红 |
| 水位 | `createdAt` 相同不重复处理;重跑不产第二份概览 | 恒重跑,测试必须红 |
| 禁止区间 | 区间相交的回合不进提炼;区间外照常 | 去掉裁剪,测试必须红 |
| 调度 | `dispose` 后不再排任务;热重建不泄漏监听 | 去掉解绑,测试必须红 |
| 配置 | 零消费键标已移除后 `check-config-ledger` 绿 | 漏标,门禁必须红 |
| 清库 | 读侧没有旧域分支、域缺失不崩 | 冒出一个旧域分支,测试必须红 |

## 16.17 明确不做

- 不做业务状态字段(进行中/已完成),不做状态编辑 UI。
- 不做“取代/争议”关系（B5 全退役，两个文件删除）。
- 不做"进展关系链"(事件指向上一段),topic 够用后再议。
- 不做跨批语义合并(把两条相似事件合成一条),只做 topic 归堆。
- 不做 trace 表、procedure 类型、ttl 字段(外部讨论提到的那套,本轮不引入)。
- 不做旧数据迁移;不做"自动检测旧库并删除"。
- 不做 topic 别名表(改名 + 审计)。
- 不做一条事件同时属于多个 topic。
- 不新增检索表/索引(topic 的查询面靠内存聚合,§16.8.7)。

## 16.18 边界问题裁决汇总

> **9 项边界问题已全部裁决**（B1–B9，落点见 §16.10.1 / §16.3.1 / §16.11.1 / §16.10.3 / §16.8.6 / §16.4.1 / §16.5.1 / §16.7）。下表保留每项的结论，不再有待裁决项。

| 编号 | 问题 | 位置 | 选项 | 不裁决的后果 |
|---|---|---|---|---|
| B1 | 行为律法与 §1 的 L1 手写画像文件的关系 | §16.10.1 | **已定**：行为律法独立成层，L1 用户画像保留、不动，仍是手写文件 | — |
| B2 | `importance` 是否参与时间衰减（现状 ≥8 恒不衰减） | §16.3.1 / §16.12.2 | **已定 a**：不参与衰减；`rank.js:44` 删除；`highImportanceMin` 已无消费点，同批移除 | — |
| B3 | 池子装不装“工程过程” | §16.5.1 / §16.11.1 | **已定**：不设内容排除规则；误伤改由“同工作区优先检索 + 注入标来源”解决 | — |
| B4 | `temporal` 字段去留 | §16.3.1 / §16.12.3 | **已定 b**：删除字段，连带删 state TTL、“过去的事”分区、pattern 豁免与 `noExemption` | — |
| B5 | relations 退役范围 | §16.7 | **已定 a**：全退役；删两个文件（约 258 行）、`supersededBy` 字段、争议对；保留 `reinforce` | — |
| B6 | 行为律法注入位置 | §16.10.3 | **已定 b**：走 `systemPrompt` 常驻段（`RULE_SECTION_ORDER = 430`，与 SOUL 同机制），下一轮装配生效 | — |
| B7 | 整理层的主题概览要不要调模型 | §16.8.6 | **已定 b**：模型写；每次整理一次调用，只覆盖有新事件的 topic；失败保留上一版 | — |
| B8 | 未决是否进普通检索注入 | §16.4.1 | **已定 a**：单独「待定」区块；参与检索候选，但渲染不混进事件行 | — |
| B9 | 关键词如何被检索到 | §16.5.1 | **已定**：删 `keywords`；暂不加字面通道（实测余弦 0.485 vs 0.349，能进候选但余量只有语义命中一半），列为观察项 | — |

## 16.19 实施批次

A 与 B **必须原子提交**：`kind` 枚举一换，`pipeline-*` 立刻全红，中间态没有可独立验证的验收；设计又明确不做兼容分支。

| 批 | 内容 | 验收 | 停 dsh |
|---|---|---|---|
| **A 地基** | `schema`（v5 / kind / topic / points / 删 temporal·supersededBy）、`store` + digest 域、`config` + §10 + README/STATUS、`rank`、`dedupe`、`ops`、`verify-anchors`、`tools/recall`、`api/shared` | `schema` / `store` / `rank` / `dedupe` / `config-defaults` 绿；`check:config-ledger` 绿 | 否 |
| **B 写路径** | `extract` 三件、删 `extract-relations` + `relation`、`soulproposal`、`tools/remember`、重写 pipeline-write/extract/governance、删 relation 测试 | `npm test` 绿 | 否 |
| **C 读路径 / UI** | `search` 两遍、`inject*` + `sections`、`api/memories` + `observe` + `api.js`、`usage`、client 全套 + `npm run build:client` | `pipeline-inject` / `search` / `usage` / `client-*` 绿；bundle 已重建 | 否（GUI 需刷新） |
| **D 整理层 + 上线** | `curate` 六文件、`hidden-ranges` 接线（先于 `flushAll()`）、`index.js`、新增 curate 测试、`verify:release` | 新测试绿 + 手工清库验证 | **是**（§16.14 第 2–6 步） |

规模量级（审查估算）：新增约 **1100–1400 行**（curate 六件套 + `hidden-ranges`）；删除约 **236 行**（两个 relation 文件）+ 各退役分支 **450–550 行**；改写生产代码 **1200–1600 行**、测试 **1500–2500 行**。最大三块：客户端半（600–900 源码行 + 9k 生成物）＞ 整理层（1100–1400）＞ 提炼写路径（400–500）。
