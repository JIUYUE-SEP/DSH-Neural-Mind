# neural-mind

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的心智插件：长期记忆池、SOUL 人格设定、用户画像、身份卡，以及主侧栏的「记忆」控制台。

- 对话进入热缓冲后，后台把值得留下的内容提炼成事件、未决与行为律法候选；之后的回合按向量检索把相关记忆带入上下文。可选的本地重排模型会给候选重新打分，未配置时保持原余弦排序。
- SOUL 由 agent 提议，只有你在记忆页采纳后才落盘；身份卡与画像由你编辑。
- 存储、模型或宿主能力缺席时降级运行，不阻塞正常对话。

## 兼容性

- 支持范围以 [package.json](package.json) 的 `engines` 为准：DSH `^0.2.3-alpha.2 || ^0.3.0-rc.4`，Node `^22.19 || >=24`。
- 当前核验基线：**DSH Desktop 0.3.0-rc.4 / Session 格式 V4**。
- 本地推理内核目前只提供 Windows x64 安装包；外部 embedding 端点与其余功能不受此限制。

## 安装

DSH Desktop：在应用内左侧「插件」页添加本包的本地目录或 Git 地址，然后重载。桌面 profile 由 Electron 独占，不要用命令行安装桌面 profile。

自己建的 `web`、`headless` 等 profile 可以用命令行：

```sh
dsh plugin --profile <profile> add /path/to/neural-mind
```

安装后重载 DSH，主侧栏应出现「记忆」。卸载也走插件页；命令行 profile 用 `dsh plugin --profile <profile> remove neural-mind`。

## 数据放在哪

插件自有数据默认在用户主目录的 `~/.dsh-neural-mind/`（主要项）：

```text
~/.dsh-neural-mind/
├─ models/                   # 模型文件
├─ runtime/                  # 按需安装的本地推理内核
├─ storages/                 # 记忆与辅助存储域
├─ logs/neural-mind.log      # 运行日志
├─ SOUL.md                   # 人格设定
├─ IDENTITY.md               # 身份卡
└─ neural-mind-hidden.jsonl  # 硬遗忘禁止区间（存在时）
```

DSH 的程序与配置仍在它自己的 `DSH_HOME`；记忆存储域由插件映射为指向上述目录的链接。首次升级发现旧位置有数据时，会先复制到新目录、逐文件校验后接管，原件保存在 `~/.dsh-neural-mind/.migration-backup/<时间>/`。目标已有不同内容或链接失败时不会静默覆盖，会保留旧源并告警。

高级配置 `dataDir` 可以改到绝对路径或 `~/…`。`legacy` 只用于尚未迁移前主动沿用旧布局，**不是自动回滚开关**；已迁移后回滚需先停 DSH，再按备份与日志恢复。旧版本用过的 `storages/memory*` 不会被新版读取、迁移或删除。

## 快速上手

1. 安装并重载，打开「记忆 → 总览」，确认健康检查。
2. 正常聊几轮，在「记忆」页查看热缓冲与提炼结果。
3. 直接说“记住：这个仓库提交信息用中文”，或让 agent 调用 `memory_remember`。agent 主动写入的条目先进入暂存区，由你确认后转正。
4. 下一轮问“我们之前约定过什么？”，相关长期记忆会经检索进入上下文。
5. 需要向量召回时，在「配置」里填写 OpenAI 兼容 embedding 端点，或安装本地推理内核并选择 GGUF 模型。
6. 可选：在「配置 → 本地模型」里额外下载 `bge-reranker-v2-m3`（约 606 MB，Apache-2.0）并点「使用这个模型」。它需要已有可用的向量检索和本地推理内核，只在注入路径对候选做本机重排；不配置时不会加载，仍走原余弦闸门与排序。默认每轮内联延迟总预算为 `inlineBudgetMs=600`（毫秒）；重排必须在此预算内完成，GPU 正被其他程序占用、机器较慢或候选较长时仍会按设计回退余弦。想更稳地等重排完成，可按机器调高 `inlineBudgetMs` 与 `rerank.timeoutMs`。

## 工具与控制台

| 工具 | 用途 |
|---|---|
| `memory_recall` | 检索、回放会话、按 id 展开来源；没有可用向量时手动查询退化为字面匹配并明确标注 |
| `memory_remember` | 显式写入；可带用户原话作为来源印证 |
| `memory_forget` | 归档、隐藏或屏蔽；按查询词先展示候选再操作 |
| `soul_propose` | 提交整篇 SOUL 提议，不直接落盘 |

「记忆」控制台有九个页签：总览、记忆、召回、配置、画像、身份、SOUL、律法与审计。大部分配置可在页面直接修改；其余字段以 [lib/config.js](lib/config.js) 的 schema 为准，默认值即起点。

几条优先了解的行为：

- `semanticSearch`：可配置 OpenAI 兼容 `/embeddings` 端点，也可用 `localModelPath` 指向本地 GGUF 模型，两者可单独或同时使用。没有可用向量时不自动召回；手动查询仍可字面匹配。
- `rerank`：可选的本地交叉编码器排序层，用模型面板下载重排模型并点「使用这个模型」后会写入 `rerank.modelPath` 并打开开关。模型就绪时，自动注入会把候选余弦下限放宽到 `rerank.gateSoloCos`（默认 0.46）、候选池扩到 `rerank.candidateMultiplier` 倍（默认 4×，单轮上限 5 时前 20 条），再用重排分参与现有最终打分和来源递减选额；**重排实际生效且本轮有候选时，最终候选的最高重排分严格低于 `rerank.injectMinRelevance`（默认 0.001）则本轮零注入**。这是整题闸门，达到或等于阈值时不会逐条删低分候选；它是经验阈值，不是“可回答概率”。重排未生效而回退余弦或手动查询 `memory_recall` 与管理页搜索时不套用该阈值，设 `0` 可关闭。手动查询不经过重排。模型未配置、加载失败、单次超时、忙或超出 `inlineBudgetMs` 总预算时会完整回退原余弦候选、闸门与排序，不会注入放宽闸门后的弱候选。重排模型只在本机推理，不发送记忆正文，也不改变已存储的向量或记忆格式；关闭开关或清空路径即可回退旧行为。**评估口径提醒：** 评估脚本默认沿用产品的每轮 600ms 内联预算做读侧诊断，热启动、GPU 空闲时重排通常能在预算内完成，GPU 争用或冷启动时可能回退余弦；早期排名质量验证曾显式放宽脚本时限，具体口径与实测数字见 [重排变更记录](docs/specs/local-rerank-ranking.md) 与[最小注入阈值记录](docs/specs/rerank-inject-threshold.md)。任何读侧成绩都不是官方 QA 准确率，也不保证下游回答更准。
- `privateWorkspaces`：这些工作区的正文不进入外部 embedding，且不跨工作区召回或注入。**提炼与概览仍会把正文发给当前或选定的 LLM**，云端模型同样适用；它不保证“内容不出机器”。
- `llm.extract` / `llm.overview`：可指定 `provider/model`，留空跟随会话或 DSH 默认模型。显式配置不可用时不会偷偷换回默认模型，批次留待修配置或跳过概览。
- `disabledWorkspaces`：命中的工作区在对话与工具侧不读取、不写入、不提炼、不召回、不注入；管理页仍可查看和恢复。

## 隐私、遗忘与限制

- 记忆池是本机**明文存储**，按单人使用设计，不提供加密或多用户强隔离。
- 记忆条目只归档或屏蔽，不物理删除；彻底隐藏会级联处理热缓冲副本与审计展示，但 DSH 会话日志里的原文仍需在 DSH 侧处理。本地热缓冲副本可能按 TTL / 保留策略到期清理，删除前要求原文可从会话日志读回。
- 密钥形态的内容会被拒绝写入；不要主动把口令、令牌写进记忆或人格文件。SOUL 与身份卡的工具侧防护不等于操作系统的权限边界。
- linked worktree 要做隐私隔离，需填该 worktree 自己的真实路径；旧记录不会自动迁移或重嵌。
- 一次性 headless 任务可能在后台写入完成前退出，该回合可能不入库；长驻 profile 没有这个问题。
- 不提供定时提醒或 LLM 重排；可选的是本地交叉编码器重排（`bge-reranker-v2-m3`，单独约 606 MB 显存/内存，默认不配置）。重排会让自动注入多等一次本机推理；默认 600ms 内联预算下，较慢或正被争用的 GPU、冷启动以及长候选仍可能回退余弦，需按机器实际情况调整 `inlineBudgetMs` 与 `rerank.timeoutMs`。数万条含向量的大记忆池是当前内存设计边界。

## 开发

开发流程、验证命令与仓库约定见 [AGENTS.md](AGENTS.md)。

## 许可

[MIT License](LICENSE) · Copyright (c) 2026 JIUYUE-SEP。发布物只含本项目代码，不打包第三方二进制或模型；可选安装的本地推理组件（node-llama-cpp、llama.cpp / ggml）与推荐模型各有自己的许可与版权声明，由使用者在安装或下载时确认。
