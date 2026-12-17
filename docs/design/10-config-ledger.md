---
id: 10
title: "配置项清单(Schemastery schema,可调不许硬编码)"
verified: 2026-12-17
code: [lib/config.js]
---

# §10 配置项清单(Schemastery schema,可调不许硬编码)

**这份文档管什么**：全部可调配置项、默认值、以及哪些是"常用层"。

**说人话**：72 个顶层配置项（其中 `semanticSearch` 一块展开 16 个子项、`llm` 一块展开 2 个）的全量清单。代码里的 schema 和这份表必须一一对上，门禁会机械核对；没接线的项要标 `[未实现]`。

**动代码前必须知道**：加 / 删 / 改配置必须同提交改这份表；常用层是给新用户看的 12 项，别随手往里塞。

**暴露分层（v1.8；v1.9 增 SOUL 两项；固定 global 后删 `scope`）**：schema **顶层 72 项**（2026-11-24 删 `bm25` 整块后由 71 项变 70 项；2026-12-03 §16 删 `lessonResidentItems` / `residentLineChars` / `pastStateDays` / `pastEpisodeDays` / `extractMaxFacts`、新增 `curation` 块后实测 66 项；2026-12-05 增 `llm` 块后实测 67 项；2026-12-06 增身份卡与子代理可见性 4 项后实测 71 项；2026-12-17 增独立数据目录 `dataDir` 后实测 72 项），但给用户看的只分两层。**常用层 12 项**——第一次用时的引导与 README 只讲这些:`disabledWorkspaces`、`autoRecall`、`privateWorkspaces`、`sensitiveNoCross`、`semanticSearch`（开关+模型）、`extractEnabled`、`injectMaxChars`、`toolOutputOverrides`、`openingDigest`、`profileFile`、`soulEnabled`、`soulSelfEditEnabled`（v1.14 增前两项);其余全部标"高级"。只给新用户看这 12 项，是因为它们直接回答"记不记、带不带、放哪、要不要藏"，一句一行就够；一上来摆 72 个开关，人只会挑错那几个。高级层的默认值是按"大多数场景都能直接用"定的起点，不读文档、原样用也不会出事，真要改再查对应那一行。`llm` 两项虽属高级层（不进新用户引导），但它们在记忆页「提炼与概览模型」组里是最显眼的两个下拉——"用哪个模型跑记忆"不该逼人去翻 YAML。

> **v1.10 补：两套划分别混**。「常用 / 高级」是**文档和引导里"讲不讲"**的分层（第一次用时的引导与 README 只讲常用层）；另一套是"哪些能直接在记忆页的设置卡里改"，由 `.volatile` 决定；0.7.0 起沿用这个机制，**2026-12-06 起共 41 项**（配置卡 39 + SOUL 卡 2；2026-11-25 「本地模型」组一次带进 6 项；2026-12-03 增 `curation.ruleBudgetChars`；2026-12-05 「提炼与概览模型」组带进 `llm.extract` / `llm.overview` 两项；2026-12-06 身份卡三项 + `subagentStaticSections` 进配置卡）。两套不重合，双向都有差集：`injectMaxItems` / `excerptChars` / `profilePollSeconds` 等标了 volatile，但属高级层（设置页能改，文档不展开）；`openingDigest` 是**常用层里唯一没标 volatile 的一项**。

`openingDigest` 只能改 profile 的 `cordis.patch.yml`，一改整个插件要重挂载——它没进设置页，是当初排设置页分组时就定下的取舍，不是这一轮适配引入的。要把它收进设置页，得同时补设置页分组、界面文案与 README 表，属功能改动，记在这里待定。机械对账这边：`check-seams` ③ 守"设置页要改的字段宿主认不认"，⑦ 守"宿主认改的字段设置页给不给改"。

**v1.8.1 补录**：L1 用户画像两项随实现补进账本（原文漏了，后补录入）；画像的录入口收成一个文件（§4.1），设置页只渲染 `profileFile` 与 `profilePollSeconds`，原先的 `profileText` 已删（v1.9 收口）。固定 global 之后，当前常用层是 **12 项**。

**`[未实现]` 标注(V1.1 收口,2026-09-18)**:曾经只落了字段、机制尚未接线的 10 项**已全部接线,账本清零**(逐步撕除:V1.1 第 1 步撕 `lessonResidentItems`/`openingDigest`/`openingDigestDays`,第 4 步撕 `scoring.entityBoost`/`scoring.entityWindowTurns`/`coldStartMinLocal`,第 5 步撕 `verifyBeforeInject`/`verifyIntervalDays`/`nonTextExts`,第 6 步撕 `injectPauseThreshold`;**该键已于 2026-11-17 随压力门一起删除**)。**双向机械对账继续生效**(`tools/check-config-ledger.mjs`,已挂进 `npm test`):今后再出现"标了却被 `lib/`(除 config.js 外)消费"或"零消费却没标"都会直接红——空开关不会随迭代悄悄长回来。(注:`sessionInjectMaxChars` 有消费,只是带压缩回冲子特性,不属未实现项;`scoring.remoteFactor` 已全接线,§9 第 24 条。)

```ts
{
  // ── 隐私与作用域(§2)──
  privateWorkspaces: string[]          // 默认 [],隐私目录(含 L0 热缓冲):正文不进入外部 embedding 端点(向量只由内置推理生成;只配外部端点时这些记录没有向量),且不跨工作区召回/注入。不保证不进 LLM:提炼原文、概览事件会发给当前或选定模型(可为云端)。linked worktree 要填该 worktree 自己的路径(realpath 口径),新记录才用 worktree 自己的 workspace id;旧记录不自动迁移。检索范围固定是全局,没有"只搜本项目"的开关
  disabledWorkspaces: string[]         // 默认 []=全部启用(v1.14):停用记忆的工作区(workspace = 你当前打开的项目目录;写 workspaceId 或其前缀,每行一个);
                                       // 命中 = 完全不管这个项目(不记、不提炼、不召回、不注入、不整理律法);停用前的旧记忆也全局不再参与自动召回/注入/工具检索(含按 id 直达),管理页仍可查看与恢复(§2,D5)
  sensitiveNoCross: boolean            // 默认 false(0.6.6 改):打开后,标了敏感的记忆不带到别的 workspace(刚聊完的原始记录与每轮必带的那几条也一样)
  sensitiveKeywords: string[]          // 默认 [](0.6.6 改):L0 热缓冲落盘时先过这张词表,命中就自动标成敏感(只在这一步自动标,提炼出的长期条目不带);空 = 不自动标;预设清单见 lib/text.js DEFAULT_SENSITIVE_KEYWORDS
  injectToSubagents: boolean           // 默认 false:要不要给编码用的子代理也带记忆(它们的上下文最紧,带进去噪声大于收益)
  coldStartMinLocal: number            // 默认 10:本地能用的记忆低于 10 条时,别的项目的记忆要更严才带得进来(及格线 ×2、系数 ×0.625)(§2/§5.4)

  // ── 注入与治理(§4.2)──
  injectMaxItems: number               // 默认 5:每轮最多带几条记忆
  injectMaxChars: number               // 默认 1500:每轮带进来的内容总长上限;一条塞不下就整条不带
  sessionInjectMaxChars: number        // 默认 6000:一次会话总共能带多少字符(开场动态也算);用完后只放行"暂存"和证据很足的新记忆;上下文压缩后额度会补回来
  autoRecall: boolean                  // 默认 true(v1.14):自动带记忆进上下文的总开关;false = 不自动带,
                                       // 但照常写记忆;手动 memory_recall 工具不受影响(画像/身份卡/SOUL 这类每轮必带的固定内容不属"自动带")
  subagentStaticSections: 'rules-only' | 'same-mind' | 'all'  // 高级:默认 'same-mind':子代理继承哪些静态层——
                                       // rules-only=只看行为律法;same-mind=律法+SOUL;all=四个静态层全给(含用户画像与身份卡,属明示的隐私取舍)。
                                       // 按 session.header.origin==='subagent' 过滤;origin 缺失时用 delegationDepth>0 兜底,
                                       // 会话上下文缺失则 fail-open 按主会话放行;只影响新装配段,不是访问控制(§4.6、§17.6)
  inlineBudgetMs: number               // 默认 300:每轮为了找记忆最多多等 300 毫秒,超了这轮就不等了
  openingDigest: boolean               // 默认 false(v1.13 改;旧默认 true):一条有用的都没搜到时,也会把近期动态带进来——这属于不该带的;默认关,想要"主动记挂"再打开
  openingDigestDays: number            // 默认 7:往前看几天;这个项目本地至少 3 条才启用
  excerptChars: number                 // 默认 300:关键词检索命中的长记忆(或没分段的长条目),只带跟问题相关的一小段,这段最多 300 字符
  recallFullMaxChars: number           // 默认 16384:手动翻记忆时,一条原文最多展开多少字符(代码块也算)
  verifyBeforeInject: boolean          // 默认 true:记忆里记着文件出处的,带进上下文前先回去看一眼文件还在不在(每轮都看);内容对不对只在两个条件下真去读文件
  verifyIntervalDays: number           // 默认 14:内容级核验(真读文件比对)的周期档,和"快到期"那个条件并列
  nonTextExts: string[]                // 默认 ['.xlsx','.docx','.pptx','.pdf']:这些是二进制文件,读不了内容,只比修改时间
  verifyContentReserveMs: number       // 默认 50:这轮剩下的时间不到 50 毫秒,就不读文件做内容核验
  digestLineChars: number              // 默认 100:开场动态每行最多 100 字符
  digestBlockChars: number             // 默认 300:开场动态整块最多 300 字符
  soulProposalImportance: number       // 默认 6:SOUL(你自己维护的人设文本,agent 只能提议、不能直接改)的改动建议,存进列表时的重要度
  soulProposalConfidence: number       // 默认 0.7:同上,存进列表时的置信度

  // ── 写入(§3)──
  hotBufferTtlHours: number            // 默认 48:刚聊完、还没后台整理的原始记录最多留 48 小时;只清"没救的"(后台整理重试用完,或单轮太长被整条跳过的),正常没整理的、模型服务临时用不了的都不过期
  hotBufferTurnMaxChars: number        // 默认 32768:单轮聊天全文最多收 32768 字符,防止一次超长输出把缓冲撑爆
  hotBufferMaxEntries: number          // 默认 500:缓冲最多堆 500 条,超了先强制跑一次后台整理
  hotBufferRetainDays: number          // 默认 7:整理完的条目原文再留 7 天(供核对),之后物理删掉
  hotBufferUndigestedTtlHours: number  // 默认 168:你主动关掉后台整理后,没整理过的原始记录最多留 168 小时(0=不删;删前确认会话日志能读回原文,读不回就保留并告警)
  toolOutputStorage: 'summary' | 'head'// 默认 'summary':存摘要;'head' 则成功的调用各存前 500 字符
  toolOutputOverrides: Record<string, 'summary' | 'head'>  // 默认 {}:按工具名分开设(比如搜索/表格工具单独存大一点)
  failedToolOutputChars: number        // 默认 1000:失败的调用,输出只留 1000 字符
  extractBatchTurns: number            // 默认 6:攒够 6 轮就送一次后台整理
  extractIdleMinutes: number           // 默认 5:空闲 5 分钟也触发一次后台整理
  extractEnabled: boolean              // 默认 true:后台整理(把聊天攒成长期记忆)总开关;关掉后聊天照常进热缓冲,但不再整理
  extractIncludeThinking: boolean      // 默认 false:送去后台整理的内容不带模型的思考过程
  extractMaxInputChars: number         // 默认 65536:一次整理最多喂 65536 字符,超了就把那一轮整条舍弃
  extractToolOutputMaxChars: number    // 默认 8000:送去整理时单个工具输出最多 8000 字符(成功留头、失败留头留尾;用户和助手的话不截)
  relationCandidateTopK: number        // 默认 8:提炼时先从本批原文搜出最像的 8 条既有事件,只用于判 topic 归属(关系判断已退役)
  outboxMaxRetries: number             // 默认 5:后台整理失败最多重试 5 次,再失败就进"死信"(不再重试的积压)
  stagingAutoArchiveDays: number       // 默认 30:模型自动记下、又一直没人印证的"暂存"记忆,30 天后自动归档

  // ── 模型路由(§3.2 / §16.8.6;2026-12-05 增)──
  llm: {
    extract: string                    // 默认空:提炼用的模型,写法 `provider/model`(从 DSH 已配置的模型里选;记忆页「提炼与概览模型」组有下拉,该组默认展开)。空 = 跟随当前会话的模型(会话请求头 → agentDefaultModel);**配了但不可用(格式不对 / provider 不在 / 模型名不存在 / 凭据没配等配置类错误)直接失败、不回退**,批次退回 pending 且不涨重试额度
    overview: string                   // 默认空:主题概览用的模型,写法 `provider/model`。空 = 跟随 DSH 默认模型;配了但不可用 → 这批概览跳过、旧概览保留,不回退
  }

  // ── 检索(§5)──
  semanticSearch: {
    enabled: boolean                   // 默认 true:向量路总开关(embedding = 把一段话算成一串数字,意思近的数字也近);还要配 baseUrl + modelId(HTTP 通道)或 localModelPath(内置推理)才生效。关=不自动加载内置模型、不自动调用 embedding 端点、不写向量;唯一例外是记忆页显式「测试连接」探针(只发一条固定短文本)
    baseUrl: string                    // 默认空:HTTP 通道的 OpenAI 兼容 embedding 服务地址(实现在 lib/embed.js);可与 localModelPath 并存(公开工作区外部优先、失败回落内置并双写;隐私工作区只走内置);两者都没配 = 没有向量路,不召回(2026-11-24 裁决,§5.7)
    modelId: string                    // 默认空,但必须能配、不许写死;它是 HTTP 通道的向量"指纹",也是 `vectors` 的分组键:换模型后旧模型的向量保留、不再参与检索(换回去还能用),新模型需要重新嵌入;内置推理用 `localModelId` 当这个键(§5)
    apiKeyEnv: string                  // 默认空:密钥放在哪个环境变量里,凭据服务按这个名字去读,读不到再看 .env 与进程环境(实现在 lib/embed.js)
    apiKeyOptional: boolean            // 默认 false:本地没鉴权的服务(自建/Ollama)可以不开密钥;打开后 apiKeyEnv 留空也行,也不发 Authorization 头(§13-⑤)
    timeoutMs: number                  // 默认 150:每次把问题变成向量最多等 150 毫秒,超时/失败就不召回(这一轮会带"记忆检索暂时不可用";这段等待也算在每轮 300 毫秒预算里;§5.7)
    reembedBatchSize: number           // 默认 64:换模型后给还没有当前模型向量的记忆补嵌入,每批 64 条,一次一件在后台慢慢跑,不抢每轮预算(§5);旧模型的向量保留不删
    autoStartCommand: string           // 默认空=不管;填了本地服务的启动命令,dsh 起就拉起、退出就回收,端口已有人监听就不插手;仅 POSIX(Linux/macOS),Windows 起不来,先记 embed-sidecar-started 再记 embed-sidecar-failed(两条)(§5,§13-⑤)
    autoStartWaitMs: number            // 默认 20000:拉起后最多等 20000 毫秒看端口就绪;超时只记一条 unready,向量路不可用即不召回(§5.7),之后还会再等到 3 倍时间,才记一次"迟到的就绪"
    autoStartWarmup: boolean           // 默认 false:就绪后先预热一次,把模型读进显存,第一条检索不用冷启动;代价是 dsh 一开就占显存(§5,§13-⑤)
    localModelPath: string             // 默认空:内置推理的 GGUF 模型路径(GGUF = llama.cpp 用的单文件模型格式);填了就有进程内推理(实现在 lib/local-embed.js),可与 baseUrl 并存(双后端并存,不是二选一);**模型可在记忆页「本地模型」组里从推荐清单下载**(lib/models.js,也可自己放一份);本项已进记忆页,保存即触发热重建、内置推理重新装配并加载模型
    localModelId: string               // 默认空:内置推理的向量分组键(模型指纹);留空 = 取模型文件名;**换模型必须换它**,否则新旧向量被当成同一模型;在记忆页「本地模型」组可改
    contextSize: number                // 默认 1024(范围 64–131072):内置推理的上下文长度(一次能一起读进去的 token 数);长上下文模型不调小会吃掉几 GB 显存;在记忆页「本地模型」组可改
    localGpu: boolean                  // 默认 true:内置推理优先用 GPU,不可用自动回落 CPU;在记忆页「本地模型」组可改
    modelDir: string                   // 默认空:模型文件目录(GGUF 下到哪);留空 = 插件数据主目录的 `models/`(默认 `~/.dsh-neural-mind/models`;支持 `~/` 展开;只写 `~` 属非法取值,退回默认);在记忆页「本地模型」组的高级选项里可改
    modelMirror: string                // 默认空:HuggingFace 镜像 origin(如 `https://hf-mirror.com`);留空 = 官方源;**只替换域名、仓库路径不变**;写法不是合法 URL 时静默回退官方源
  }
  // providerId 未采用(实现以 baseUrl 直连);上表与 lib/config.js 顶层 72 项机械对账一致
  chunkPlainMaxChars: number           // 默认 8192:短于 8192 字符的记忆整条算一个向量,不再切段
  chunkSize: number                    // 默认 1000:长记忆按 1000 字符一段切开
  chunkOverlap: number                 // 默认 100:相邻两段重叠 100 字符,免得一句话被切在段边界
  relevanceGate: {                     // 相关性门槛(§5 v1.9;v1.13 默认开;2026-11-24 纯向量单路后只剩余弦下限):只卡自动带进上下文;手动 memory_recall 不受影响
    enabled: boolean                   // 默认 true(v1.13 改;旧默认 false → 该拦的也会把 5 个名额塞满):打开后注入要求余弦 ≥ soloCos
    soloCos: number                    // 默认 0.55:注入路径的唯一门槛,余弦至少 0.55(比候选及格线 vectorMinScore 更严)
  }
  vectorMinScore: number               // 默认 0.2:向量路的候选及格线(余弦);冷启动收紧期异地 ×2
  rrfK: number                         // 默认 60:历史 RRF 兼容回放常数(1/(rrfK + 名次));默认单路已保真余弦,不再用它评分
  candidateMultiplier: number          // 默认 2:先捞出"每轮名额×2"条候选,再闸门、排序与按来源递减选前 K

  // ── 排序系数(§5/§5.4)──
  scoring: {
    workspaceBoost: number             // 默认 1.0:当前 workspace 的记忆乘这个系数(1.0 = 不增不减)
    remoteFactor: number               // 默认 0.8:别的 workspace 的记忆一律乘 0.8
                                       // (本地记忆太少时还会压到约 0.5、及格线翻倍;只分"本地/异地"两档,
                                       //  不给同一个仓库再单独开一档——2026-09-17 裁决,§9 第 24 条)
    stagedFactor: number               // 默认 0.7:还没被确认的"暂存"记忆乘 0.7
    entityBoost: number                // 默认 1.1:记忆记的那个对象(一般是项目里的子路径)跟当前项目对得上、或最近几轮提过,就乘 1.1
    entityWindowTurns: number          // 默认 3:往前数 3 轮里提过这个对象,也算重合
  }

  // ── 生命周期(§6)──
  decay: {
    reinforceHalfLifeDays: number      // 默认 30:被反复印证的记忆,分数每 30 天减半
    challengeHalfLifeDays: number      // 默认 180:被质疑过的记忆衰减慢得多,180 天才减半(一次打脸记很久)
    evidenceWeights: { user: 1.0, system: 0.5 }   // 用户明说算 1.0,系统自己推断算 0.5
    evidenceLogisticSlope: number      // 默认 1.0:证据换算成分数的曲线陡不陡(§5.3;先调它再动权重)
    evidenceMaxEntries: number         // 默认 64:一条记忆最多记 64 条证据,超了裁掉旧的
    archiveThreshold: number           // 默认 -2:总分低到 -2 就开始记"连续低分"的天数
    archiveDurationDays: number        // 默认 14:连续 14 天都低于上面那条线,就归档
    timeDecayBands: [number, number][] // 默认 [[7,1.0],[30,0.8],[90,0.5],[3650,0.3]]:每档是[距今多少天以内, 乘几倍];3650 天≈永久(YAML 写不了 Infinity)
  }

  // ── 记忆整理(§16)──
  curation: {
    enabled: boolean                   // 默认 true:整理层总开关;关掉 = 不挂定时器、手动按钮不可用,事件写入与注入不受影响
    intervalHours: number              // 默认 5:多久自动整理一次
    idleDays: number                   // 默认 90:事件/行为律法多久没活动就归档;未决的出口是它的 2 倍
    ruleBudgetChars: number            // 默认 600:行为律法常驻字数上限(不占 injectMaxChars;记忆页可调;超了标"另有 N 条未常驻")
  }

  // ── 注入防御(§3.4)──
  injectionGuard: {
    enabled: boolean                   // 默认 true:检查记忆里有没有夹带"忽略前面那些话"这类指令,命中就不带进上下文
    extraPatterns: string[]            // 默认 []:自己追加的拦截规则(正则表达式),在默认规则之外再拦
  }

  // ── L1 用户画像(§4.1;MVP 只读手编,每轮固定放进系统提示词)──
  profilePollSeconds: number             // 默认 5:多久查一次画像文件有没有被外部手改(按内容逐字比对,不看修改时间);
                                         //   只在启动和每轮开始前读盘,拼每轮内容时不读文件
  profileFile: string                    // 默认 '':画像文件路径(L1 用户画像 = 一份手写的"用户是谁、偏好什么"的文件;**支持 ~/… 展开;光写 ~ 非法,启动时拒绝并留痕**;
                                         //   配置了但文件不存在 → 按空画像处理并留一次 profile-file-missing 审计);
                                         //   只有这一个入口;设置页的路径与轮询间隔就是它(§4.1 v1.9 收口)

  // ── 身份卡(§17;用户手写,agent 只读,每轮固定注入)──
  identityFile: string                   // 高级:默认 '':身份卡文件路径;空 = 插件数据主目录的 IDENTITY.md(默认 ~/.dsh-neural-mind/IDENTITY.md);
                                         //   支持 ~/… 展开;**光写 "~" 非法**(指家目录):启动时拒绝该取值、
                                         //   退回默认并留 stderr + 审计 identity-path-rejected;
                                         //   配了非空路径却找不到文件 → 首次留 stderr + 审计 identity-file-missing(§17)
  identityMaxChars: number               // 高级:默认 2000:身份卡写入与注入上限,范围 1–20000;
                                         //   (写入超限拒绝;注入超长截断并留"(已截断:超过 identityMaxChars=N)"标记;与页面预览上限同一个数;§17)
  identityPollSeconds: number            // 高级:默认 5:多久查一次身份卡文件有没有被外部手改
                                         //   (按归一化内容逐字比对,不看修改时间;§17)

  // ── SOUL 自我设定(§4.4;人格层,agent 只能提议、不能直接落笔)──
  soulEnabled: boolean                   // 常用:默认 true,SOUL 层总开关(每轮必带的 SOUL 文本 + agent 提议通道);
                                         //   关掉=整层停用,soul_propose 不注册
  soulSelfEditEnabled: boolean           // 常用:默认 true;允许 agent 提议改写 SOUL(它不会直接落笔,采纳仍在记忆页);
                                         //   关掉后 soul_propose 拒绝(设置页仍可手改)
  soulFile: string                       // 高级:默认 ''(= 插件数据主目录的 SOUL.md,默认 ~/.dsh-neural-mind/SOUL.md;SOUL 真正的存放处);支持 ~/… 展开;
                                         //   **光写 "~" 非法**(那指家目录,读必然失败):启动时拒绝该取值、
                                         //   退回默认并留 stderr + 审计 soul-path-rejected(§4.4)
  soulMaxChars: number                   // 高级:默认 2000:写入与带进上下文的长度上限
                                         // (写入超限拒绝;带进上下文超长截断并留"(已截断)"标记;刷新时记 soul-oversize 审计)
  soulEditDailyBudget: number            // 高级:默认 5:每天 SOUL **提议**次数上限(采纳不占额度;
                                         //   被拒不计数;按 UTC 零点换日,数当天记下的 SOUL 提议)
  soulProposalIntervalDays: number       // 高级:默认 7:SOUL 提议的**周回顾**最小间隔(天);
                                         //   没到期时,后台整理只存人格信号、不产出提议(§4.4「节奏:信号 → 周回顾」)
  soulSignalRetentionDays: number        // 高级:默认 30:人格信号(用户原话)保留 30 天,过期裁掉
  soulHistoryMaxEntries: number          // 高级:默认 50:版本快照保留 50 条;
                                         //   实际下界 10,当天新增的当天不裁(当天的行是日额度依据)
  dataDir: string                        // 高级:默认 '':插件自有数据主目录(模型、推理内核、日志、SOUL、身份卡、隐藏范围与存储);
//   留空 = ~/.dsh-neural-mind;支持 ~/… 或绝对路径,非法值回退默认并告警;写 legacy 或 ~/.dsh 仅在首次迁移前主动沿用旧布局(迁移后不自动搬回)
  storageOpenTimeoutMs: number           // 高级:默认 5000:打开存储最多等 5000 毫秒,超时就退回纯内存模式继续跑
                                         // (后端异常时,打开动作可能既不成功也不报错 → 启动会静默卡死,所以必须设超时)
  soulPollSeconds: number                // 高级:默认 5:多久查一次 SOUL 文件有没有被外部手改(按内容逐字比对,不看修改时间)

  // ── 使用观测(§14;0.6.7 S12)──
  usageLog: boolean                      // 高级:默认 true:把使用计数写到磁盘(带进上下文/跳过/后台整理/手动查记忆各多少次,另加带进上下文的质量指标;
                                         //   只有数字不含正文);关掉 = 照常计数但不写盘(只留在内存里,重启归零)
  usageRetentionDays: number             // 高级:默认 30:日汇总保留 30 天(0=不清理;明细固定 7 天/2000 条)
}
```

(配置分组同时是 V2 设置页的分组依据;设置页当前已呈现其中 9 组——隐私与作用域 / 向量检索(embedding)/ 本地模型(清单与下载)/ 写入与提炼 / 提炼与概览模型 / 注入 / 记忆整理 / L1 用户画像 / 身份卡,其余组待 V2 卡片化;SOUL 的编辑与提议在「SOUL」页签,不占配置分组。)

---
**两条描述的口径（0.7.0 复审）**：`timeoutMs` 现在同时约束 HTTP 与内置推理两路（内置路另有 `2 × inlineBudgetMs` 的下限，避免 150ms 把 CPU 机器判死）；`reembedBatchSize` 的批间不再固定"让路 1 秒"，改为按上一批耗时自适应让出 0–50ms。
