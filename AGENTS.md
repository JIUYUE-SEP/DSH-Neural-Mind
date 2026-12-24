# AGENTS.md

本仓库是 `neural-mind`：给 DeepSeek Harness 的长期记忆插件（纯 JS ESM）。面向使用者的说明在 [README.md](README.md)；本文件只写在这里干活需要知道、看代码又不明显的事。

## 工作方式

- 开发流程遵循 dev-loop 技能：每次改动先定档（L0 / L1 / L2）并告知理由；门禁、验收、收尾与文档维护以技能为准，这里只记本仓库的补充。
- 文档分工：`README.md` 给人看（是什么、怎么装、边界），不写进度；本文件是 agent 唯一入口。跨会话交接、L2 或长期决定按 dev-loop 维护 `docs/STATE.md`、`docs/specs/<slug>.md`，确有现行难逆决定才建 `docs/DECISIONS.md`；现有流程文档见下方「文档地图」。
- 旧版设计书、状态、CHANGELOG 与 `docs/` 旧体系已从工作区移除；git 历史里仍可能存在，里面的规则和命令不代表现状，不要照抄或恢复。

## 常用命令（仓库根目录）

- `npm test`：日常门禁。先校验客户端 bundle 是否最新，再跑宿主接缝对账、源码纪律静态检查与全部单测。
- `npm run build:client`：改了 `lib/client/**` 后必须运行，重建 `lib/client.js`。该文件是宿主直接读取的生成物，不要手改；`pretest` 会用 `--check` 校验它与源码一致。
- `npm run check:policies`：单独跑源码纪律静态检查。它只查源码文本与默认值，**不证明运行时行为**；行为是否成立靠测试或 E2E。
- `npm run check:host`、`npm run check:shapes`：只读 live 宿主的 `app.asar`，核对宿主接缝与 Session V4 形状；升级 DSH 或改宿主接缝后运行。没自动探测到安装位置时用 `DSH_ASAR=<安装目录>/resources/app.asar npm run check:host`（`check:shapes` 同样读 `DSH_ASAR`）。
- `npm run test:e2e`：隔离宿主、零账号、本地 mock LLM 的真实对话端到端；改对话链路、工具调用或注入持久化时跑。没自动探测到宿主时，设 `DSH_E2E_ASAR=<安装目录>/resources/app.asar`。
- 只跑一个测试文件：`node --test test/<name>.test.mjs`。

## 约定与陷阱

- **测试隔离**：插件自有数据默认在用户主目录的 `~/.dsh-neural-mind`（`NEURAL_MIND_HOME` 可覆盖，独立于 `DSH_HOME`）。任何会启动真实 DSH 的测试、冒烟或诊断，必须同时把 `DSH_HOME` 与 `NEURAL_MIND_HOME` 指向自己的临时目录；绝不能拿用户真实记忆库试探。现有 `tools/e2e-conversation.mjs` 已这样做，新脚本照此处理。
- **记忆不物理删除**：记忆与来源纪要只归档、屏蔽或清空正文/向量；旧提炼落盘的 `rollbackMemoryRecord` 例外随旧管线移除，现在存储域不做物理 `delete`。`check:policies` 仍是文本级检查，不代表改生命周期代码可以自行增加删除例外。
- **隐私边界**：`privateWorkspaces` 只保证正文不发给外部 embedding，且不跨工作区召回或注入；提炼与概览仍会把正文发给当前或选定的 LLM（可为云端）。不要把这层写成或改成“内容不出机器”。
- **模型配置失败不静默回退**：`llm.extract` / `llm.overview` 显式配置后不可用时不换回默认模型；现行 notes 纪要采集/主题笔记整理按各自退避与配置类失败语义处理（保留纪要为待重试、不涨重试不进死信），不要并回静默回退。旧事件/未决提炼与整理管线已整体退役，不再产出或读取 `event`/`pending` 记忆。
- **存储版本纪律**：数据模型字段变更要升 `version` 并把旧版本列入 `compatibleVersions`，新增字段一律 optional（见 `lib/schema.js` 头部）。
- **依赖白名单**：新增或更换依赖先问用户，不自行修改 `ALLOWED_DEPS`。当前 `check:policies` 只允许运行时依赖 `@deepseek-ai/schemastery`、`zod` 与开发依赖 `yaml`；清单在 `tools/check-code-policies.mjs` 的 `ALLOWED_DEPS`。
- **改行为要有测试**：改行为要补或改测试，并确认新增或改动的测试能因目标缺陷变红（必要时故意改坏被测行为验证）；单测沿用 `test/helpers.mjs` 的 fake ctx / storage 模式，不碰真实库。
- **DSH 版本门禁与工作区形状**：升级 DSH 后同步 `package.json` / `package-lock.json` 的 `engines.dsh`（以运行版本为下界、保留旧范围；不覆盖时宿主启动会以 `incompatible-version` 拒绝加载插件）。0.4.0-alpha.1 起 `workspaceRegistry.list()` 的实体不再带 `path`，主目录改用 `registry.environments.mainDirectory(workspace.defaultEnvironmentId)`；记忆页工作区选择器仍须兼容旧宿主实体上的 `path`。

## 仓库边界

- **发布与历史**：发布走 git tag + GitHub Release，不发 npm；公开历史保持线性，已发布的提交与 tag 不回写、不 force-push。
- **提交物**：本仓库处理隐私数据，绝不提交真实会话或记忆正文、密钥令牌、本机绝对路径或用户名；`.scratch/` 与本机日志不入库。

## 文档地图

- `README.md`：项目用途、兼容性、安装、数据位置、隐私边界与许可。
- `docs/STATE.md`：需要跨会话恢复时的当前状态快照。
- `docs/ROADMAP.md`：用户认可的长期愿景与暂不实施方向（自我叙事、关系记忆、有连续性但不乱长的人格、主动想起）；只是以后讨论的起点，不当作现行需求或验收。
- `docs/specs/`：活跃/待验收变更 Brief；当前包括[适配 DSH 0.4.0-alpha.1](docs/specs/dsh-0.4-alpha1-adaptation.md)、[复核工具债清理](docs/specs/release-tooling-debt.md)、[记忆来源分支标签与当前分支软优先](docs/specs/branch-source-labels.md)、[接回自动注入的近期上下文重复保护](docs/specs/reconnect-visible-context-dedupe.md)、[压缩 shadow 精确到单条消息](docs/specs/message-level-compaction-shadow.md)、[持久保存待提炼回合的真实工作目录](docs/specs/persist-workspace-path.md)、[修复八条记忆边缘缺陷](docs/specs/fix-memory-edge-bugs.md)、[移除旧式事件与未决记忆通道](docs/specs/remove-legacy-event-pending.md)、[删除近期动态与取消三层字数上限](docs/specs/delete-opening-digest-and-static-caps.md)、[常驻人格与规矩的独立开关](docs/specs/resident-layer-switches.md)，以及本地重排/最小注入阈值等已批准方案。LLM 拒答闸门已放弃，其研究材料不在默认文档路径。
- `docs/reports/`：用户要求留存的诊断结论文档；当前为[小规模真实链路试点最终结论](docs/reports/small-real-chain-conclusion.md)。做提炼优化或继续调整检索/阈值前先读，里面是阶段性证据与局限，不是已批准方案。
