# 复核工具债清理：E2E、升级冒烟、lockfile 与旧研究脚本

- 阶段：待验收（已本地提交、未推送）
- 档位：L1（只改验证/发布辅助脚本、测试夹具、文档与 lockfile，不改插件运行行为、数据格式或依赖清单）
- 日期：2026-12-24
- 触发：来源分支功能提交后复核发现的非核心门禁工具债；用户确认“可以，旧的直接退役吧”，按 E2E → 升级冒烟 → lockfile → 旧研究脚本处置推进。

## 不做什么

- 不改插件运行逻辑、排序阈值、重排必需语义、存储格式或配置项。
- 不碰真实 DSH profile、真实记忆库或真实模型/配置；所有宿主运行继续使用临时 `DSH_HOME` 与 `NEURAL_MIND_HOME`。
- 不发版、不推送、不更新受控的 `bench-results/artifacts/SHA256SUMS`。
- 不新增运行时依赖；`package-lock.json` 只校正与 `package.json` 的漂移。

## 验收标准

1. **真实对话 E2E**：`node tools/e2e-conversation.mjs` 在隔离宿主下不再引用已删除的 `relevanceGate/soloCos`；提供确定性重排测试替身，使用现行 notes 纪要/主题笔记存储断言，并完成两轮真实对话后全部断言通过。
2. **升级冒烟**：`node tools/upgrade-smoke.mjs` 能正确解析当前与旧版 npm 的 `npm pack --json` 输出，在隔离宿主下跑完旧域保留、候选版新 notes 域写入与下一轮召回注入，退出 0；`release-matrix` 的同类 pack 解析同步修正。
3. **旧研究脚本退役**：删除仍按已撤余弦/RRF 门槛工作的 `tools/inject-eval.mjs`、`tools/gate-sweep.mjs`、`tools/eval-ablate.mjs`、`tools/eval-fixtures.mjs` 及其专属过期测试/引用；不留下指向它们的现行文档或脚本入口。
4. **lockfile 对齐**：`package-lock.json` 根依赖与 `package.json` 一致，无 `node-llama-cpp` 残留；在临时干净目录用 `npm ci --ignore-scripts` 安装成功。
5. **回归与复核**：`npm test` 全量通过；受影响的宿主/冒烟检查实际运行并记录结果；更新 Brief/STATE/入口文档；独立只读 reviewer 对照本 Brief 复核，无未解决阻塞问题。

## 任务

- [x] E2E 夹具与脚本适配现行重排和 notes 域，隔离实跑通过
- [x] 升级冒烟与 `release-matrix` 适配 pack 输出与现行 notes 域，隔离实跑通过
- [x] 退役旧研究脚本并清理引用/过期测试
- [x] 重建 lockfile 并验证临时干净安装
- [x] 全量测试、文档收尾与独立复核

## 验证记录

1. **真实对话 E2E**：新增 `test/fixtures/mock-reranker-bundle`，通过插件既有测试接缝 `neuralMindTestReranker` 提供确定性词面重排；`mock-llm-bundle` 删除旧事件提炼回复、改为解析当前整理提示词并输出合法 notes 整理计划。`tools/e2e-conversation.mjs` 去掉已删的 `relevanceGate/soloCos`、配置现行 `rerank`、按 `storages/neural_mind_notes/notes/n_*.json` 断言持久化，并把 mock 的“看到注入”收紧为识别真正的历史记忆包裹且排除未就绪提示。隔离宿主（按 `DSH_E2E_ASAR=<安装目录>/resources/app.asar` 指定）连续实跑两次：**29/29 断言通过，exit 0**；其中一次未 `--keep`，临时 home 已清理。
2. **升级冒烟与发布脚本**：新增 `tools/lib/npm-pack.mjs` 统一解析 npm 10 数组、npm 12 对象及 prepack 输出前的日志行；`tools/upgrade-smoke.mjs` 与 `tools/release-matrix.mjs` 共用。升级冒烟改用现行 `rerank` 配置与模拟重排，断言候选版写入落到 `storages/neural_mind_notes/notes`（1 篇，含 `BLUE-FALCON-42`）、旧式新 memories 表不写入、旧域 `storages/memory`/`memory_extract` 原样保留、候选下一轮实际注入。隔离宿主连续实跑两次均 **UPGRADE SMOKE PASS, exit 0**；同时支持 `DSH_E2E_ASAR` 便于非标准安装。旧 0.5.0 仍走脚本原有“old 冷启动未写入则按旧格式种一条旧域记录”的既有回退路径（日志有 warn），候选写入/召回路径未跳过。
3. **旧研究脚本退役**：删除 `tools/inject-eval.mjs`、`tools/gate-sweep.mjs`、`tools/eval-ablate.mjs`、`tools/eval-fixtures.mjs` 及其专属 `test/eval-ablation.test.mjs`；清理 `tools/eval-frozen.mjs` 指向旧脚本的说明与 `lib/config.js` 的 `rrfK` 过期描述（字段保留仅为历史配置兼容）。全仓检索旧脚本名只剩本 Brief 与 `docs/STATE.md` 的退役记录，无现行脚本入口或用法链接。
4. **lockfile**：`npm install --package-lock-only --ignore-scripts --no-audit --no-fund` 重建，`package-lock.json` 删除 1790 行旧依赖闭包，`node-llama-cpp` 出现 0 次。临时目录 `npm ci --ignore-scripts --no-audit --no-fund` exit 0（新增 5 个包：schemastery/cosmokit/spec/zod/yaml）；另在临时副本执行干净 `npm ci` 后 `npm test` exit 0，确认核心测试不依赖残留的 extraneous `node-llama-cpp`。
5. **常规门禁**：全量 `npm test` exit 0：**1044 tests / 1039 pass / 0 fail / 5 skipped**；`check-seams` 12 项通过、静态文本约束 36 条未满足 0、`git diff --check` exit 0。新增 `test/npm-pack-output.test.mjs` 4 条覆盖两种 npm 输出、无换行日志、冒充 JSON 干扰及非法输入。
6. **独立只读复核**：`tooling-debt-reviewer` 首轮结论“可进入用户验收”，无 Critical/High/Medium，仅报 4 项 Low：共享 pack 解析器边界（无换行日志紧贴 JSON、冒充日志 JSON 误认）、升级冒烟两处证明力可加强、Brief/STATE 引用措辞过满、既有测试夹具旧口径残留。前 3 项已修复并补测（解析器 4/4、升级冒烟再次实跑 exit 0），第 4 项在剩余风险披露不扩围；增量复核确认 Low-1/2/3 关闭、无未解决阻塞，可进入用户验收。

## 未验证与剩余风险

- 未执行完整 `node tools/release-matrix.mjs`/`npm run verify:release`：受控的 `bench-results/artifacts/SHA256SUMS` 没有未发布 `neural-mind-0.1.3.tgz` 的登记，按纪律未写入该文件；`release-matrix` 的 pack 解析与本 Brief 所做修改由共享解析单测及升级冒烟实跑覆盖，其 E2E/升级步骤分别已验证。
- 未推送、未发布、未更新校验和登记；未在真实个人 profile、真实记忆库或真实重排模型上运行（E2E/升级均用隔离临时 home、mock LLM/重排替身与本地词袋 embedding 端点）。
- 旧 0.5.0 在隔离宿主本次未自行完成首轮写入，沿用脚本既有 seed 回退验证“旧域原样保留”；这与本次修复前行为相同，不是候选版升级失败证据，但该旧 tarball 的冷启动行为本身仍未修（非本批范围）。
- 既有测试夹具/注释中仍残留个别 `relevanceGate`/`soloCos` 字样（如 `test/helpers-console-fixtures.mjs` 健康 overview 夹具的旧 `gate` 形状、若干注释与测试里被 schema 忽略的旧键）；核心测试不受影响，属后续小清理，不在本批扩围。
