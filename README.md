# neural-mind

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的**心智插件**：一个自动记住、自动想起、可显式管理的**长期记忆池**，外加一层可以自我提议、但由你采纳才落笔的 **SOUL 人格设定**、**L1 用户画像**，以及每轮固定注入的**身份卡**（名字 / 外号 / 自称）。（版本号已于 2026-12-05 重置为 0.1.0，当前版本与发布状态以 [STATUS.md](STATUS.md) 为准；正文里出现的 `0.5.0` / `0.6.x` / `0.7.x` 等**旧版本号仅为历史追溯**，已重置为 0.1.x，不再作为发布号。当前存储按 §16.14 清库、不迁移旧域，见下文「隐私与数据边界」。）

- **不打扰聊天**：耗时操作全在后台；任何环节失败，对话照常；每轮内联注入预算 ≤ 300ms。
- **有凭有据**：每条记忆带来源（工作区 / 会话 / 时间），可被印证、可被质疑、可被取代；来源按会话原文角色判定，模型自报不算数（0.6.6）。
- **代码事实服从代码真相**：代码相关记忆是线索不是答案，注入时带"以当前代码为准"。
- **坏了不绊倒人**：存储 / LLM / 会话查询全部按能力探测，缺席自动降级；向量路缺席则不召回（每会话提示一次去配置），聊天照常。

> 文档导航：当前状态（含验证与复现）[STATUS.md](STATUS.md) · 下一步与待设计池 [NEXT_STEPS.md](NEXT_STEPS.md) · 版本历史 [CHANGELOG.md](CHANGELOG.md) · 设计合同 [DESIGN.md](DESIGN.md)（细则在 [docs/design/](docs/design/)）· 决策记录 [docs/decisions/](docs/decisions/) · 历史文档 [docs/legacy](docs/legacy/README.md)

## 适合谁

- **适合**：本机单人使用 DSH Desktop；希望 agent 跨会话记住项目约定、个人偏好与踩过的坑；愿意花 10 分钟配置本地 embedding 的人（不配也能记录和管理，但自动召回与主动检索不工作）。
- **不适合**：多人共享机器且需要强隔离、需要"到点提醒"、想让记忆库化 / 云同步、或使用未认证宿主版本的人。边界见[已知限制](#已知限制)。

## 安装

**DSH Desktop（0.2.x）**：走应用内**侧边栏「插件」页**添加本包（本地路径或 `github:` 地址），重载后生效。**不要用命令行装桌面 profile**——`dsh plugin --profile desktop …` 会被 CLI 直接拒绝（桌面 profile 由 Electron 应用独占）。

自己建的 profile（`web` / `headless` / 一次性 profile）用命令行：

```sh
dsh plugin --profile <profile> add /path/to/neural-mind   # 或 github: 地址
# 重启 dsh 生效
```

本包自带 `cordis.patch.yml`，`dsh plugin add` 会读 `package.json` 的 `dsh.bundle.patch` 把插件层登记进该 profile。卸载：命令行 profile 用 `dsh plugin --profile <profile> remove neural-mind`；桌面端在同一个「插件」页移除。

**启用验证**：重载后主侧栏出现「记忆」（在「自动化任务」下面）；点开总览，健康检查里的存储 / 提炼 / 自动召回应为正常。

### 插件数据放哪（独立目录）

从这一版起，插件自己拥有的数据默认放在用户主目录的 `~/.dsh-neural-mind/`，不再堆进 `~/.dsh`：

```text
~/.dsh-neural-mind/
├─ models/                  # 模型文件（semanticSearch.modelDir 可另指）
├─ runtime/                 # 本地推理内核
├─ storages/                # neural_mind 与三个辅助域
├─ logs/neural-mind.log     # 运行日志（2 MB 轮转 .1）
├─ SOUL.md                  # 人格（soulFile 可另指）
├─ IDENTITY.md              # 身份卡（identityFile 可另指）
└─ neural-mind-hidden.jsonl # 硬遗忘禁止区间（存在时）
```

**DSH 自己的东西仍在 `~/.dsh`**：插件程序由 DSH 装进 profile（本地目录安装时通常只是一个指向源码目录的链接），DSH 的配置、会话、凭据与其他插件不受影响。四个记忆存储域由 DSH 的存储接口固定在 `~/.dsh/storages/`；插件首次启动时自动在那儿建立**目录链接**（Windows 是无需管理员权限的目录联接，macOS / Linux 是目录符号链接），实际文件在新目录。若文件系统不允许建链接，则明确告警并保留/回退原位置，不会把旧记忆当成空库。

**老用户升级**：首次启动发现旧位置有数据时，先复制到新目录的同级临时位置并逐文件做 SHA-256 校验，通过后才改名为正式文件/目录，再把原件移到 `~/.dsh-neural-mind/.migration-backup/<时间>/` 作为备份，最后切换链接或让新位置接管。复制校验失败、目标已有不同内容或链接失败时保留旧位置并告警；文件型数据逐项继续使用旧源，待处理项写入新主目录的 `.neural-mind-home.json` 状态，后续启动会重试并持续告警，不会因链接已切走就静默读另一份。备份暂时失败会每次启动重试搬入备份。成功项与失败项可能暂时并存，直到冲突/故障解除；备份不会自动删除。已经按上述布局迁好的目录、或重复启动，不会重复复制或生成新备份。

**改位置**：高级配置 `dataDir` 可填 `~/…` 或绝对路径（默认留空 = `~/.dsh-neural-mind`）。改到一个**不存在、空目录或只含空子目录**的新位置时，下次重挂载会把当前主目录的数据复制过去、校验并保留旧主目录为备份；已有无关文件的非空目录不会被接管或写入标记，插件明确告警并继续用原布局。目标里若已有不同内容则不覆盖；文件型冲突逐项保留旧源并跨重启持续告警，目录型冲突保留原目录，其余可用项可能已迁到新位置。该字段是普通高级配置（不在记忆页常用卡里），写进 profile 的 `cordis.patch.yml`；改后需重载插件。多跳改目录时以最近一次成功保存的插件状态确定当前活动文件来源。

**`legacy` 与回滚**：`dataDir: legacy`（或 `~/.dsh`）只用于**尚未迁移前主动选择继续旧布局**或全新环境；一旦已迁到独立目录，再改成 `legacy` 不会自动把文件搬回旧版 `.dsh` 根，也不应把它当回滚开关。需要回滚时先停 DSH，依据 `.migration-backup/<时间>/` 的备份与日志恢复原件、移除对应目录链接，再配置 `legacy`；真实升级或调整前仍建议先备份整个数据目录。

## 五分钟上手

1. 安装并重载 DSH，打开主侧栏「记忆」→ **总览**，确认健康检查没有红色项。
2. 正常聊几轮，回到「记忆」→ **记忆**页签，应能看到刚聊的内容（热缓冲与提炼产物）。
3. 让它显式记一件事：直接说"记住：这个仓库提交信息用中文"，或让 agent 调 `memory_remember`；**模型自己调 `memory_remember` 记的条目**先进暂存区，你确认后转正（你自己明确说、带 `confirm` 的可当场转正）。**后台从对话自动提炼出的普通事件 / 未决直接生效并参与检索注入，不逐条等你确认**；需要确认才生效的是**行为律法候选**与 **SOUL 提议**（在「律法」/「SOUL」页确认）。
4. 下一轮问它"我们之前约定过什么？"——它会在开场检索并注入相关记忆。
5. 想调参数：**配置**页签改常用项即时生效；向量检索见[配置](#配置)——**不配可用向量时自动注入不召回**（手动 `memory_recall` 默认自动退化为字面子串匹配并在结果里标注"字面结果，不是语义结果"），按提示配好后自动生效。

## 它会怎么记住你

一句话：回合结束后原文先进 L0 热缓冲（秒级可检索），攒批后由后台 LLM 提炼成**事件**（发生过的事）/ **未决** / 行为律法候选，并整理出主题概览；每轮开场检索相关事件并注入，注入前过相关性闸门；条目走「印证强化 / 质疑衰减」的生命周期，**归档不物理删除**。

**SOUL 自我设定**：插件数据主目录下的 `SOUL.md`（默认 `~/.dsh-neural-mind/SOUL.md`，`soulFile` 可改）是 agent 自己的「人物设定」（性格、信条、口吻），跨会话跨身份一致；agent **只能提议**，你在记忆页采纳后才落笔。五层分工（规矩 `AGENTS.md` / 角色 preset / 人格 SOUL / 事实记忆 / 身份卡）与优先级写死在设计合同里。

**身份卡**：插件数据主目录下的 `IDENTITY.md`（默认 `~/.dsh-neural-mind/IDENTITY.md`，`identityFile` 可改）放 agent 这一侧的称呼事实（名字 / 外号 / 自称），每轮固定注入；用户手写、agent 只读，空文件即关闭。称呼归身份卡，用户事实归画像，性格归 SOUL，规矩归 `AGENTS.md` / 律法。**默认不给子代理的新装配段自动注入画像与身份卡**，由 `subagentStaticSections` 调（默认 `same-mind` = 律法 + SOUL）；这不是访问控制，fork seed / 已有会话 / 已提交消息不追溯，子代理有文件或网络能力时仍可自行读文件、调本机 API（见「隐私与数据边界」）。

机制细则、判据与参数见：[03 写入路径](docs/design/03-write-path.md) · [04 读取与注入](docs/design/04-inject.md) · [05 检索](docs/design/05-search.md) · [06 生命周期](docs/design/06-lifecycle-degradation.md)。

## 记忆工具

| 工具 | 作用 | 要点 |
|---|---|---|
| `memory_recall` | 检索记忆，支持时间窗、session 回放、按 id 整条展开 | `limit` 1–20（默认 10），被截断会标注"还有更多"；默认查询在向量路不可用时自动退化为字面子串匹配并标注"这是字面结果，不是语义结果" |
| `memory_remember` | 显式记忆（进暂存区，`confirm` 可当场转正） | 可带 `userQuote` 用户原话证明来源（旧版标注 0.6.6 起） |
| `memory_forget` | 归档 / hard 屏蔽（级联 L0） | 同 entity 相关记忆最多回显 10 条 + 总数；按 query 查候选时无向量也退化为字面匹配并标注 |
| `soul_propose` | SOUL 提议（不落笔） | 必须带 `reason`；采纳前不生效；受日提议预算与三道内容检查 |

自动带入的长期记忆行带 `[m_…]` 编号，模型可对刚看到的事实直接 forget / 纠错。工具之外你也可以在记忆页手动操作：停用 / 恢复、标为敏感、彻底隐藏（二次确认）、展开来源轮次（0.6.6）。

```text
> 记住：这个项目提交信息用中文，结论先行。
> 你还记得我们约定过什么吗？
```

## 配置

**入口**：主侧栏「记忆」→ 9 页签控制台——**总览**（健康检查 / KPI / 主题概览 / 最近注入了什么、为什么没注入）、**记忆**（搜索 / 筛选 / 排序 / 详情 / 暂存确认 / 管理操作）、**召回**（按"每轮自动带记忆"的同一套流程跑一次：向量检索挑出了什么、谁被门槛筛掉、最后会带进什么）、**配置**（分组折叠 + 搜索 + 「需要关注」诊断 + 工作区选择器）、**画像**、**身份**（名字 / 外号 / 自称，每轮固定注入）、**SOUL**、**律法**（待确认的候选 / 已生效的规则）、**审计**。

**配置层级**（高 → 低）：命令行 overlay ← home patch（`~/.dsh/cordis.patch.yml`）← profile 的 `cordis.patch.yml`（记忆页写入落这一层）← 组合包层 ← schema 默认值。记忆页只写 profile 这一层。其中一部分字段标了 `.volatile`（保存即生效，插件原地热更新）；其余字段保存后插件要整块重挂载一次。

**常用层(12 项,建议首启过目)**:

| 项 | 默认 | 说明 |
|---|---|---|
| `disabledWorkspaces` | `[]` | **停用记忆的工作区**（workspaceId 或其前缀；留空=全部启用）；命中则完全不写、不提炼、不召回、不注入；**停用前已有的记忆也全局不再被自动召回 / 注入 / 工具检索（含按 id 直达）**，但管理页仍可查看与恢复 |
| `autoRecall` | `true` | 自动召回注入总开关；关掉后**照常写记忆**，只是不在对话里自动注入（手动 `memory_recall` 仍可用） |
| `privateWorkspaces` | `[]` | 隐私目录（含 L0 热缓冲）：正文**不进入外部 embedding 端点**（向量只由内置推理生成；只配外部端点时这些记录没有向量），且不跨工作区召回 / 注入。**不保证内容不进 LLM**——提炼 / 概览会把正文发给当前或选定模型（可为云端，见「隐私与数据边界」）。配置页里勾选即可；**分开目录才有隔离**，linked worktree 要填该 worktree 自己的路径（realpath 口径） |
| `sensitiveNoCross` | `false` | 默认**关**：敏感标记默认不自动产生（`sensitiveKeywords` 留空=不自动标；填词表即启用初筛）；打开后，标了 `sensitive` 的条目才不跨 workspace 注入 |
| `semanticSearch` | 空 = 不召回 | 向量检索，**唯一召回入口**；可配 OpenAI 兼容端点、可填 `localModelPath` 走进程内推理，也可以两个都配（隐私工作区只走内置，公开外部优先）；**都没配就不召回**（每会话提示一次去配置），查询失败时这一轮提示"检索不可用" |
| `extractEnabled` | `true` | 慢速通道（LLM 提炼）总开关 |
| `injectMaxChars` | `1500` | 单轮注入总字符上限 |
| `toolOutputOverrides` | `{}` | 工具输出按工具名分流（`{"web_search": "head"}`）；**办公用户建议为表格 / 搜索类工具开大** |
| `openingDigest` | `false` | 无有效命中时注入近期动态摘要；要"主动记挂"再打开（需改 profile 的 `cordis.patch.yml`） |
| `profileFile` | `''` | 画像文件路径（支持 `~/…` 展开；光写 `~` 非法）；**唯一录入口**，手改下一轮自动生效 |
| `soulEnabled` | `true` | SOUL 层总开关（注入 + 提议通道） |
| `soulSelfEditEnabled` | `true` | 关掉后 `soul_propose` 拒绝（记忆页仍可改） |

**高级层**：其余 59 项（注入治理 / 写入 / 检索 / 排序系数 / 生命周期 / 注入防御 / 模型路由 / 身份卡）全在 Config schema（`lib/config.js`），默认值即全场景起点；其中 `semanticSearch` 下的 4 个内置推理参数（`localModelPath` / `localModelId` / `contextSize` / `localGpu`）也属高级层，见下文「接入本地 embedding」。注意这是两回事**：「常用 / 高级」只是文档分层的说法；"能不能在记忆页直接改"由 `.volatile` 决定（共 41 项 = 配置卡 39 + SOUL 卡 2），两者不是一回事。全量清单与默认值见 [docs/design/10-config-ledger.md](docs/design/10-config-ledger.md)（`check:ledger` **只机械对账键名**，不校验默认值 / 类型 / 语义；默认值与类型以 `lib/config.js` 为准，加配置忘写文档键名会红）。

**提炼 / 概览用哪个模型**：默认分别跟随「当前会话的模型」与「DSH 默认模型」。想在记忆页直接指定，去「配置 → 提炼与概览模型」：两个下拉从 **DSH 已配置的 provider / 模型**里选（写进 `llm.extract` / `llm.overview`，值形如 `provider/model`；留空 = 跟随默认）。**提炼时对话原文、概览时已整理的事件会发送给所选模型——即使工作区在 `privateWorkspaces` 里也一样**（该配置只拦外部 embedding 与跨工作区召回，不拦 LLM）。**配了但不可用时不会偷偷换回默认模型**——格式不对、provider 不在、模型名不存在 / 凭据没配这类**配置问题**都算：提炼批次留给你改配置（不标死信、不烧重试额度；走默认 / 会话路由遇到同类配置错误也按同一口径退回待重试），概览这批跳过、保留旧版并记审计。

**L1 用户画像**：唯一入口是文件（上表 `profileFile`），记忆页「画像」直接编辑同一份；手改后下一轮自动生效。这一层只放**关于你和项目的陈述性事实**；"你要怎么做"的规矩请写 `AGENTS.md`（DSH 原生注入），两边放同一句会注入两遍、造出两个权威。

<details>
<summary>接入本地 embedding（要召回就得配，三条路）</summary>

**HTTP 端点**只要求一个 **OpenAI 兼容** `POST {baseUrl}/embeddings`，返回 `{"data":[{"embedding":[...]}]}`，与 `input` 数量一致。

**总开关**：`semanticSearch.enabled=false` 时不加载内置模型、不调用 embedding 端点、也不写向量（`embed-route` 把对应后端置空）。唯一例外是你在记忆页显式点「测试连接」：它只发一条固定短文本探针，探针后自动检索 / 写入路径仍然关闭。

**A. Ollama**（推荐，命令简单）：

```sh
curl -fsSL https://ollama.com/install.sh | sh      # 需要 sudo
ollama pull bge-m3                                  # 中文强，1024 维；小机器可用 nomic-embed-text（768 维）
```

配置页填：`baseUrl=http://127.0.0.1:11434/v1`、`modelId=bge-m3`、`apiKeyOptional=✓`、`timeoutMs=600`。Ollama 默认 5 分钟卸载模型，冷启动会超时（那一轮不召回）：`OLLAMA_KEEP_ALIVE=-1` 让它常驻。

- **Qwen3-Embedding**：`qwen3-embedding:0.6b`（639MB、1024 维，与 bge-m3 同维；热 18–27ms/条）。配套把 `chunkPlainMaxChars` 从 8192 降到 3000（Ollama 给该模型默认上下文 4096 token，长记录会被静默截断）。中文短查询加官方指令前缀反而更差（裸文 0.4853 vs 前缀 0.4233），**不要加**。
- **B. 自建 ONNX 服务**：`~/.venvs/embed` + `onnxruntime`，模型从 HF 镜像取（如 `bge-small-zh-v1.5` 量化版 24MB），暴露 `/v1/embeddings`，`baseUrl=http://127.0.0.1:18080/v1`、`modelId=bge-small-zh-v1.5`、`apiKeyOptional=✓`。
- **C. 内置推理（进程内，不依赖外部服务）**：不用装 Ollama、不用跑自建服务，插件自己在进程里跑 llama.cpp。把自备的 **GGUF** 模型文件（llama.cpp 用的单文件模型格式，权重 / 词表 / 结构参数都在一个文件里）路径填进 `semanticSearch.localModelPath` 即启用。**`localModelPath` 与 `baseUrl` 是双后端并存，不是二选一**：公开工作区外部优先、失败回落内置，并且两套向量都写；隐私工作区只走内置（不会把正文发往外部端点）；只配一个时按单路工作。
  - `localModelId` 留空时取模型文件名，它同时是向量的分组键——**换模型必须换 `localModelId`**，否则新模型算出的向量会被当成旧模型的，表现是"静默变差"而不是报错。
  - `contextSize` 默认 `1024`（一次能一起读进去的 token 数）：长上下文模型不调小会吃掉几 GB 显存。
  - `localGpu` 默认 `true`：优先用 GPU，拿不到就自动回落 CPU。
  - **模型可以直接在记忆页下载**：「配置 → 本地模型」里有 4 个推荐模型（bge-m3 605MB / bge-large-zh 332MB / bge-small-zh 26MB / Qwen3-Embedding 610MB），每个都写明体积、维度、许可和**选它的代价**；点下载会断点续传、下完按 HuggingFace 公布的 sha256 逐字节校验，通过后才算装上。也可以不下载，自己把 GGUF 路径填进 `localModelPath`。
  - **这六项都在记忆页配置卡里**（`localModelPath` / `localModelId` / `contextSize` / `localGpu` / `modelDir` / `modelMirror`），保存即热重建，不需要重挂载。模型目录默认跟随插件数据主目录下的 `models/`（默认 `~/.dsh-neural-mind/models`）；`modelMirror` 可填镜像域名（如 `https://hf-mirror.com`），只换域名、路径不变。**不填也会自动回退**：官方源连不上（DNS 被污染、超时）时自动换 `hf-mirror.com`；镜像给错字节也过不了清单里的 sha256 校验，所以回退不降低安全性。
  - **内置推理要先装一个本地推理内核**（可选，不装就只有端点路）：记忆页「配置 → 本地模型 → 推理内核」里点**「安装本地推理内核」**即可。插件自己从 npm registry 拉 76 个包（约 48 MB）、逐个校验 sha512、解包到插件数据主目录的 `runtime/`（默认 `~/.dsh-neural-mind/runtime/`），全程**不经过 pnpm**——所以不会触发 DSH 对安装脚本的拦截。
    - 为什么不打包进插件：那会让发布物多出几十 MB、需要对每个平台各出一份，并且我们得为再分发的二进制附许可声明。
    - 为什么不能当普通依赖装：`node-llama-cpp` 带 postinstall，DSH 的 pnpm 默认拦（`ERR_PNPM_IGNORED_BUILDS`），批准执行时脚本在 Electron 里又跑不起来。
    - 装完立刻可用，不用重启；卸载按钮会先二次确认。
- **验证顺序**：HTTP 端点先 `curl` 确认维度与数量 → 填配置页 → 点「测试 embedding 连接」看模型 / 维度 / 延迟；内置推理直接点同一个按钮（它会报模型、维度、延迟与后端是 GPU 还是 CPU）。两条路都会在失败时写审计 `embed-degraded`，只是原因不同（HTTP 是 `timeout`/`error`，内置是 `local-missing`/`local-load-failed`/`local-error`/`dim-mismatch`）。
- **凭据**：`apiKeyEnv` 是环境变量名，经 DSH credentials 服务解析（`~/.dsh/.credentials.yaml`），进程环境兜底；记忆页有只写不显示的 API Key 输入框。本地无鉴权端点打开 `apiKeyOptional` 即可留空。
- **用不了会怎样**：语义检索每次最多等 150 毫秒（`timeoutMs` 可调；内置推理查询另有 `max(timeoutMs, 2×inlineBudgetMs)` 下限），超时或报错就这一轮不召回（自动注入是纯向量单路，没有关键词路兜底；手动 `memory_recall`/`memory_forget` 的 query 会退化为字面匹配并标注）。换了模型导致向量维度变化时，记一条 `dim-mismatch`，这一次 embedding 作废、本轮不召回（新旧维度的分数绝不混在一起算），库里旧维度的向量跳过、后台重新算一遍；失败按原因汇总写审计。
- **托管生命周期（`autoStartCommand`）**：dsh 起时端口没人监听就拉起命令，dsh 关时收掉；端口已有人监听则完全不插手；看门狗挂在 stdin 管道上，正常退出 / Ctrl-C / `kill -9` 都能收尸；就绪后可预热（`autoStartWarmup`，默认关）——本地服务懒加载，不预热第一条检索会撞预算失败一次（那一轮不召回）。实测（WSL2 + 独立 GPU）dsh 起到向量路可用约 4.5–6.6 秒，预热后首次检索 ~21ms，预热异步、不拖慢启动。

</details>

## 隐私与数据边界

- **明文存储**，按"本机单人使用"设计（不做加密，也不假设有别的防线）；默认实际存储在 `~/.dsh-neural-mind/storages/neural_mind/`（`$DSH_HOME/storages/neural_mind` 是指向它的目录链接；文件 0600），数据主目录下的 `SOUL.md` 与 `IDENTITY.md` 同样 0600。本机其他进程能读写这些文件，本插件不改变这一点。**旧域不迁移**：版本重置前的数据与旧目录 `~/.dsh/storages/memory*` 原样保留，但新版不读、不搬，新库从空开始（§16.14 清库）；升级不会把旧记忆带回来，需要保留遗忘保护时先用 `tools/export-hidden-ranges.mjs` 导出禁止区间。
- **治理不是强制边界（如实声明）**：SOUL 的**提议额度与两个开关**只约束 `soul_propose` 工具通道（记忆页保存 / 采纳走用户通道，同样过密钥 / 注入特征 / 长度三关，但不受额度与开关限制），且 agent **已没有任何直接写 SOUL 的通道**（0.7.0 起只提议，落笔在记忆页）；手改文件是受支持入口、不受约束；agent 若同时具备 bash / 文件写入能力仍能绕过工具通道。**身份卡同理**：没有 agent 写入工具，页面保存过三关，但手改文件不受约束；本机 API 的同源校验只防浏览器跨站，没有 `Origin` 的非浏览器调用会放行，**不是鉴权**。这层防的是"手滑"与"外部内容注入"，不是"防 agent 越权"的铁门——真正的强制边界在 DSH 的沙箱与审批策略。
- **隐私域（承诺边界）**：`privateWorkspaces` 只保证两件事——**正文不进入外部 embedding 端点**（向量只由内置推理生成）与**不跨工作区召回 / 注入**；它**不保证内容不进 LLM**：提炼会把对话原文、主题概览会把已整理的事件发给当前会话模型或 `llm.extract` / `llm.overview` 选定的模型（可以是云端）。记忆页主人视图仍能看到隐私区的记录。敏感标记默认不自动产生（填 `sensitiveKeywords` 可启用初筛），打开 `sensitiveNoCross` 并手动标记后不跨 workspace 注入；`disabledWorkspaces` 命中的工作区完全停用：不写、不提炼、不召回、不注入，**旧记忆也全局不再被自动召回 / 注入 / 工具检索（含按 id 直达）**，但管理页仍可查看与恢复。**linked worktree** 想设隐私，要把该 worktree 自己的路径（realpath 口径）填进 `privateWorkspaces`，之后它的新记录用 worktree 自己的 workspace id；修复前已经记在主仓 id 下的旧记录不会自动迁移或重嵌（不自动改写用户数据），需要的话手动导出 / 重新整理。子代理的静态层默认不自动注入画像与身份卡，但那是默认可见性，不是访问控制（fork seed / 已有会话不追溯；子代理有文件 / 网络能力时仍可读插件数据主目录下的 `IDENTITY.md` 或旧位置文件、调本机 API）。
- **密钥形态拒绝落盘**（`sk-` / `glpat-` / `xoxb-` / `hf_` / AWS 密钥 / 内联私钥等）；自由文本口令不在覆盖内——任何凭据都不该写进记忆、SOUL 或身份卡。
- **清除**：记忆条目不物理删除，只有归档与访问屏蔽；彻底隐藏会级联热缓冲副本与审计正文打码，但**原文仍在 DSH 会话日志里**。真删会话日志超出本插件职责。会被物理清理的只有会话日志的副本（L0 热缓冲，三处例外见 `DESIGN.md` §9 第 9 条与 FAQ）。

## FAQ

- **会拖慢聊天吗？** 不会。注入有 300ms 内联预算，检索超时就这轮不带记忆；提炼、压缩、重嵌入都在后台，失败不影响对话。
- **会丢数据吗？** 记忆条目不物理删除，只归档 / 屏蔽；升级用固定 tarball 做 smoke 验证 §16.14 清库契约（旧域原样保留但不读、不搬，新版新库从空开始并正常写入召回）。唯一会物理删除的是"会话日志的副本"（L0 热缓冲，共三处：已消化副本超 `hotBufferRetainDays` 物理删除、死信副本超 `hotBufferTtlHours` 删除、关掉提炼时未消化副本超 `hotBufferUndigestedTtlHours` 且确认原文可从会话日志读回后删除），删前必须确认原文读得回。
- **关掉提炼会怎样？** 照常写热缓冲、照常检索注入，只是不生成长期记忆；未消化副本有 168 小时上限（0=不删），重新打开时会补做一次提炼。
- **不配 embedding 能用吗？** 能记录和管理，自动注入**不召回**（每会话提示一次去配置），但手动查不会完全卡死：`memory_recall`（及 `memory_forget` 的 query 模式）默认查询在向量路不可用时**自动退化为字面子串匹配**，并在结果里明确标注"这是字面结果，不是语义结果"；向量可用时仍只走向量（空结果不退化）。自动注入仍是**纯向量单路**，没有关键词路兜底（BM25 已移除）；要语义召回就按[配置](#配置)填 `semanticSearch`：给 OpenAI 兼容 `/embeddings` 端点，或在记忆页「配置 → 本地模型」装内核 + 下模型走内置推理，两者可并存。另一个代价：L0 里记下的思考块**按 id 展开仍能看到，按 query 搜不到**（思考块没有向量）。
- **要联网吗？** 记录、按 id / 字面检索不需要联网；需要联网的是：配置远程 LLM（提炼 / 概览，云端）或远程 embedding 端点、从 npm registry 安装本地推理内核、从 HuggingFace / 镜像下载模型。E2E 与测试门禁默认用本地 mock，零账号零网络。
- **多工作区怎么隔离？** 把需要隔离的目录加进 `privateWorkspaces`：正文不进外部 embedding、不跨工作区召回或注入（提炼 / 概览仍会发给 LLM）；同一目录下的并行任务只能靠 entity 软性区分。
- **支持哪些 DSH 版本？** 见[兼容性](#兼容性)。

## 已知限制

- **一次性 headless 任务**（`dsh --profile <p> "<task>"`）：进程在后台写入与提炼完成前退出，该回合可能不进记忆；`memory_remember` 显式记忆不受影响。长驻 profile（web / tui / acp）无此问题。
- **不物理删除记忆**：只能归档 / 屏蔽 / 调证据分；三处例外只删会话日志副本（L0 热缓冲：已消化副本到期、死信副本到期、关掉提炼且确认原文可读回后的超期未消化副本；见 `DESIGN.md` §9 第 9 条）。
- **没有定时主动提醒**："提醒我"只能兑现为"下次开口时想起"。
- **位置自然化不承诺**：记忆块作为新消息进入当 step，不会按时间戳穿插进历史。
- **深夜长会话后期**推通道可能断供（会话注入总量上限），`memory_recall` 兜底。
- 检索不做 LLM 重排；全局数万条记忆（含向量段）是内存规模的设计上限。
- **本地推理内核只有 Windows x64 版**：清单里只有 `@node-llama-cpp/win-x64` 一个原生包，macOS / Linux 上「安装」会被宿主直接拒绝（面板显示"当前平台不可用"，不下载、不写完成标记），以免装完到用的时候才报内部错误；模型下载与其余功能照常。
- 在 `complete: true` 的人设（如 `minimal`）下 SOUL、身份卡、L1 画像与行为律法不出现——那是身份定义。
- 系统自指的"元记忆"内容容易在语义上命中被反复注入；解法是**池子卫生**（归档这类记录），不是频次治理。项目自身的调参 / 评估过程应写进仓库文档，不进记忆池。

## 兼容性

现行认证基线：**DSH Desktop 0.3.0-rc.4（build 63fc956a03bd）/ Session 格式 V4**。2026-12-18 在本机安装上核对官方升级指南与实时接口，rc4 的 `check:host` 51/51（含插件声明）、`check:shapes` 10/10、隔离真实对话 E2E 26/26 与 `--default-smoke` 28/28 全过；真实桌面宿主中插件行 `active`、记忆侧栏入口可见，工具经宿主注册且真实调用到达插件入口（当前工作区按配置停用，返回停用提示），使用观测落盘。此前 0.2.3-alpha.2 / build ffe65ce6c62e、0.2.3-alpha.4 / build a5c80d0cbd38、0.3.0-rc.2 / build 7196f87a0274 上的核验记录是历史证据，不代替本次 rc4 实测（§8 的补记与对照见 §8.2）。

清单正式声明支持范围：`engines.dsh = ^0.2.3-alpha.2 || ^0.3.0-rc.4`，Node 为 `^22.19 || >=24`。它包含 0.2.3 从 alpha.2 起的预发布与后续 0.2.x 稳定版、0.3.0 从 rc.4 起的预发布及后续 0.3.x 稳定版；不包含更早的 0.2.0–0.2.2、0.3.0-rc.2/rc.3 等低于下界的预发布、其它补丁版本的预发布（如 0.2.4-rc.1、0.3.1-rc.1），也不含 0.1.x（V3 会话格式、旧 settings 通道）。历史上在 rc.2/alpha.4 等的实测不扩大机器声明的范围。宿主升级后先跑 `check:host`：9 条 `ui-*` 断言按发行版的压缩产物核对（对照表见 §8.2），产物排版再变时按同一张表复核。

`npm run check:host` 自动探测本机桌面壳并逐条断言接缝（只读 `app.asar`；装在非标准位置时用 `DSH_ASAR=<app.asar 路径>` 指定）；`npm run check:shapes` 用 live 宿主编解码器验证消息形状；`npm run test:e2e` 用本地 mock LLM 在隔离 DSH 上跑两轮真实对话，断言注入消息被 Session V4 持久化（零账号、零网络，不碰你的 DSH）。

> 0.5.0 修掉过一个"每条注入过记忆的回合直接报错、还会卡住会话日志"的接缝断裂：V4 要求消息来源是生产者归属（`plugin:<包名>`）而非 `plugin`；同时 `tool/result` 改为 tool 角色顶层字段。

## 开发

```sh
npm install
npm run build:client  # **改过 lib/client/ 就必须跑**：把浏览器半打成宿主读的单文件 bundle（lib/client.js）
npm test              # bundle 校验 + §10 配置账本 + DSH 接缝对账（12 项）+ 设计文档门禁 P0 + 操作队列（check:ops）+ 单测
npm run test:unit:files  # 逐个测试文件独立子进程跑（先只读校验 bundle；失败时报告卡在哪个文件）
npm run verify:release  # 全量发布门禁：host / shapes / conform / 设计 P1 strict / E2E / release-matrix
```

改完自己跑一遍：本机 Windows 上**再跑 974 项**（其中 5 项按平台判据跳过；逐次总数与通过数以 [STATUS.md](STATUS.md) 为准）。5 项跳过都带判据：建 symlink 需开发者模式（4 项，探测而非猜平台）、边车看门狗依赖 POSIX shell（Windows 1 项，显式 SKIP），Linux / WSL / macOS 照常跑。

**两条收口纪律**（`npm run check:conform` 做**静态文本约束**检查，只证明源码文本/默认值满足给定字面条件，不证明运行时行为）：① 故意吞掉失败必须走 `bestEffort`（可 grep、可数），要留痕的失败走 `fireAndForget` 或审计；② 未接线的配置项必须在 schema 描述里标 `[未实现]`，由 `check:ledger` 按属性名出现与否做启发式核对。

`lib/client.js` 是**构建产物不是源码**：宿主把它当成品字节塞进 combo 响应、从不编译；源码在 `lib/client/`，由 `tools/build-client.mjs`（零依赖）生成，`pretest` 会核对一致性；`prepack` 同样只做 `--check` 校验，不会在打包时悄悄改写受控 bundle（改了客户端源码请先运行 `npm run build:client`）。

### 门禁与评估工具（`tools/`，只读、不改记忆池）

```sh
node tools/check-config-ledger.mjs   # §10 配置账本 ↔ schema **键名**对账（挂进 npm test；不校验默认值/类型/语义；有差异退出码 1）
node tools/check-seams.mjs           # DSH 接缝对账 12 项：volatile 可编辑面两侧闭合 + entry id 同源 + 浏览器半产物形态（挂进 npm test）
node tools/check-design.mjs          # 设计文档门禁 P0：docs/design/ 的 front-matter + DESIGN 索引双向一致（挂进 npm test）；--history 查"代码改了、对应设计文档没改"的漂移（verify:release 用 --strict；基线须为 HEAD 祖先，拒绝非祖先基线）
node tools/check-ops.mjs             # 操作队列门禁：OP 编号 / 定稿计划 / NEXT_STEPS 队列 / completed 完成登记四者一致（挂进 npm test）
node tools/check-host-compat.mjs     # 宿主升级后跑：直接读实机 app.asar，断言插件消费的 51 条接缝 + 清单声明
node tools/check-session-shapes.mjs  # 宿主升级后跑：把插件产出的会话消息喂给 live 宿主的 Session V4 编解码器
node tools/e2e-conversation.mjs      # 对话链路 E2E：隔离 DSH + 本地 mock LLM，断言注入消息被持久化
node tools/e2e-conversation.mjs --default-smoke  # 默认配置冒烟：extract/SOUL 开启
node tools/default-extract-smoke.mjs # N1：SDK stdio 长驻 profile，默认批次 6，验证后台提炼
node tools/release-matrix.mjs        # 发布门禁：真实 npm pack → 隔离安装 → E2E + 升级 smoke + 默认冒烟 + N1；SHA256SUMS 默认只读比对，仅显式 --update-sums 才写
node tools/upgrade-smoke.mjs         # 升级 smoke（§16.14 清库契约）：装上一版 → 写旧域记忆 → 覆盖装候选 → 断言旧域不迁移且原样保留、新版能写入并召回
node tools/search-bench.mjs          # 确定性检索基准：单路检索的 p50/p95（不读真实池）
node tools/eval-frozen.mjs           # 冻结评估集（frozen-v2：37 正例 / 13 负例，确定性 1024 维词袋替身）；同时报检索口径与注入口径
node tools/eval-frozen.mjs --dataset frozen-v1   # 历史基线对照
node tools/eval-longmemeval.mjs --data <longmemeval_s_cleaned.json> [--limit 14|0|N] [--ids id1,id2] [--split all|dev|holdout] [--out 报告.json] [--checkpoint 断点.jsonl] [--cache 缓存.json | --cache-bin 缓存.bin] [--trace-out 候选题迹线.jsonl] [--retrieval-policy JSON] [--candidate-multiplier N] [--runtime-entry path] [--cpu]  # LongMemEval-S 公开数据上的插件记忆读侧基线（原始回合直索 + 真实向量；不是官方 QA 分数）
node tools/eval-ablate.mjs --trace <候选迹线.jsonl> [--split dev|holdout|all] [--out 消融.json]  # 同一批题迹线上离线比较保真/时效/来源分散策略；纯模拟不替代真实 createSearch 复验
node tools/check-code-vs-docs.mjs    # §9 不做清单 + §4/§5/§7 的静态文本约束 ↔ 源码文本/默认值（check:conform；不证明运行时行为）
node tools/run-unit-tests.mjs        # 逐个测试文件独立子进程跑单测（先只读校验 bundle；也可 npm run test:unit:files）
node tools/export-hidden-ranges.mjs  # 清库第 2 步：直读存储 JSON 导出 hidden 区间（先加 --dry-run 看数）
node tools/probe-api.mjs             # 真机端到端：探 `/neural-mind/api` 端点是否注册 + 同源防线
node tools/inject-eval.mjs           # 真实注入路径：看余弦 → 系数 → topK 之后真正注入什么
node tools/gate-sweep.mjs            # 单路余弦门槛扫描 + 逐条得失诊断
```

`tools/eval-fixtures.mjs` 是共用 ground truth（18 条中文正例 + 2 条跨语言正例 + 4 条负例）与端点配置，带 `assertVectorLane` 自检——**向量路没开就当场中止**，不放"向量路缺席"的假数据进来。

<details>
<summary>手动 e2e、UI 原型与更多开发细节</summary>

手动 e2e（需要可用模型凭据）：

```sh
dsh --profile memory-acp --from-default-profile acp --dump-config   # 建一次性 profile
dsh plugin --profile memory-acp add .
node tools/acp-driver.mjs memory-acp "$PWD" "我们约定：注释用中文。只回复：好" 60000
ls ~/.dsh-neural-mind/storages/neural_mind/   # hotbuffer/memories/outbox/audit 全链路落盘（.dsh 下只是目录链接）
```

UI 原型（记忆页 SOUL 卡的交互与尺寸，浏览器直接打开）：`prototype/soul-ui.html`（单文件、无依赖）。

`npm test` 覆盖：分词 / 余弦检索与名次衰减 / §5.5 算例排序回归 / 证据与生命周期 / 隐私硬过滤 / 管线 / SOUL（镜像、检查、版本、回滚、栅栏）/ 身份卡（镜像、三关、栅栏、轮询）/ 子代理静态层可见性 / 按 agent 装段 / `/neural-mind/api` / 客户端契约与浏览器 bundle / 九页签面板行为与空错误态 / 词典完整性 / 向量路密钥策略与降级账 / 边车（端口探测、收尸、预热、启动时序）/ 原子写入占用类 rename 重试 / volatile 热重建与登记撤销。

排序参数的回归纪律：`test/rank.test.mjs` 锁定 §5.5 算例与两组边界算例；调整任何系数 / 及格线时必须扩充算例并锁定期望排序。

**与设计文档的实现性差异**（均为机制必需，已最小化）：`semanticSearch` 增补 `baseUrl` / `apiKeyEnv`（embedding 无官方接缝，自建 HTTP 通道必需端点与凭据引用）；`decay.timeDecayBands` 末档用 3650 天 ≈ ∞（YAML 无 Infinity）；`toolOutputOverrides` 随 MVP 实现；`memory_recall` 支持 query 传记忆 id 整条展开；域内表名 `soul_history`（存储层不收驼峰）；`soulFile` 默认值运行期解析；记忆页 SOUL 编辑面是整屏模态；`soulEnabled` 是总开关；争议对互记以 `evidenceEvent.targetId` 指对端（域升 v2）。完整版本记录见 [CHANGELOG.md](CHANGELOG.md)，设计细节见 [docs/design/](docs/design/)。

</details>

## 文档与许可

[DESIGN.md](DESIGN.md) 是设计合同（总览 + 索引），机制细则在 [docs/design/](docs/design/)；[STATUS.md](STATUS.md) 是当前状态与验证数字的唯一来源；[NEXT_STEPS.md](NEXT_STEPS.md) 是待办与待设计池；[CHANGELOG.md](CHANGELOG.md) 是版本历史；[docs/legacy/](docs/legacy/README.md) 是冻结的旧文档（带实施状态）。

[MIT License](LICENSE) · Copyright (c) 2026 JIUYUE-SEP。可自由使用、修改、分发（含商用），保留版权声明与许可声明即可；软件按"原样"提供，不附带担保。

### 第三方组件与许可

本仓库的发布物**只包含本项目自己的代码**（`lib/`、`cordis.patch.yml`、`README.md`），不打包第三方源码或原生二进制——依赖由你自己的包管理器从 npm 安装，因此不构成本项目对它们的再分发。

| 组件 | 用途 | 许可 |
|---|---|---|
| [node-llama-cpp](https://github.com/withcatai/node-llama-cpp)（主包） | 进程内运行本地 embedding 模型 | MIT · Copyright (c) 2023 Gilad S. |
| `@node-llama-cpp/*` 平台包（原生二进制） | 上者按平台分发的预编译件 | MIT · Copyright (c) 2024 Gilad S. |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) / ggml | 上者内置的推理后端 | MIT · Copyright (c) 2023-2024 The ggml authors |

**模型文件不进发布物**：可以由你在记忆页点下载（默认下到 `~/.dsh-neural-mind/models/`，断点续传 + sha256 校验），也可以自备 GGUF 把路径填进 `semanticSearch.localModelPath`。各模型有自己的许可：

| 模型 | 许可 |
|---|---|
| bge-m3 / bge-large-zh-v1.5 / bge-small-zh-v1.5（BAAI） | MIT |
| Qwen3-Embedding-0.6B（Qwen） | Apache-2.0 |

如果你把本项目改成**自己打包**这些二进制或模型文件，就变成了再分发者，需要在发布物里附上对应的版权声明与许可全文。
