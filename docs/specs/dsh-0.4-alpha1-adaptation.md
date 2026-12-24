# 适配 DSH 0.4.0-alpha.1

- 阶段：待验收
- 档位：L1（只改版本兼容声明、一个只读管理接口及其回归/门禁；不改存储格式、配置键、权限或外部副作用）
- 日期：2026-12-24
- 用户确认依据：用户 2026-12-24 提出“DSH 更新后需要为插件适配当前版本”，按最小、可逆默认推进（保留旧兼容范围并追加新版本）；同日要求“更新到 0.1.4 并 push”，据此升版并推送（不创建 tag / Release）。

## 目标与边界

- 做：让插件在 DSH Desktop 0.4.0-alpha.1 上重新通过版本门禁并可加载，保持现行记忆/注入链路；记忆页工作区列表改接 0.4 的工作区主目录接口，同时保留旧宿主兼容；补齐回归与 live 宿主接缝断言。
- 不做：不改依赖白名单、存储格式、配置键或权限边界；不碰真实 profile、真实记忆库、模型或外部服务；本次不创建 tag / GitHub Release、不发 npm。
- 验收标准（客观，由实现者实测）：
  - A1：运行版本门禁接受声明，且既有旧范围不丢。
  - A2：记忆页工作区列表在 0.4 注册表（实体无 `path`）下按主目录路径给出正确 id、标题、顺序、停用标记和记忆计数；旧宿主 `path` 形状不回归；单个工作区主目录读取失败只跳过该行，其它来源照常。
  - A3：全量测试、live 宿主接缝/形状检查、隔离真实对话 E2E 与升级烟测通过。
  - A4：新增回归在旧行为下会变红，恢复后全绿。
- 主观 / 真实桌面验收（用户）：重启或重载桌面 DSH 后，确认「记忆」入口与页面可用、工作区选择器能列出宿主工作区、现有配置和真实记忆照常；是否接受由用户判断。

## 取舍与实现选择

- 兼容声明保留 `^0.2.3-alpha.2 || ^0.3.0-rc.4` 并追加 `^0.4.0-alpha.1`，不丢弃旧范围，也不使用风险豁免绕过。
- 工作区主目录优先走 0.4 的 `environments.mainDirectory(defaultEnvironmentId)`，读取不到或抛错时仅跳过该行；实体没有 `defaultEnvironmentId` 或环境接口不存在时回退旧实体上的 `path`。

## 任务与结果

- [x] T1：更新 `package.json` / `package-lock.json` 的 `engines.dsh` 与描述基线。
- [x] T2：`lib/api/memories.js` 适配 0.4 工作区主目录读取并保留旧形状兼容。
- [x] T3：新增 2 条 0.4 形状回归；`tools/check-host-compat.mjs` 增加两条工作区接缝并更新基线说明。
- [x] T4：实跑全量门禁、live 宿主检查、隔离真实对话 E2E 与升级烟测。
- [x] T5：同步 README / AGENTS / STATE 与本 Brief。
- [x] T6：按用户要求将插件版本由 0.1.3 升至 0.1.4（`package.json` / `package-lock.json`），随本次提交推送 `origin/main`。

## 验证证据

- 修复前事实：live `Runtime.getVersion` 返回 `0.4.0-alpha.1`；桌面 profile 的插件管理日志记录 `Plugin neural-mind@0.1.3 is incompatible with dsh 0.4.0-alpha.1`（`requirements {"engines.dsh":"^0.2.3-alpha.2 || ^0.3.0-rc.4"}`）；live `dsh-workspace` 的 Workspace 实体已无 `path`。
- `node tools/check-host-compat.mjs`（`DSH_ASAR=<安装目录>/resources/app.asar`）：exit 0，**53 条接缝全部命中**（含新增 2 条工作区断言），`dsh.client.inject` 3 个包存在、bundle patch 与清单有效。
- `node tools/check-session-shapes.mjs`：exit 0，10 项形状断言通过（宿主 V4 仍接受插件注入消息与 tool/result 形状）。
- `npm test`（`DSH_ASAR` 同上）：exit 0，**1046 tests / 1041 pass / 0 fail / 5 skipped**；`check:seams` 12 项通过、`check:policies` 36 条静态约束未满足 0、客户端 bundle `--check` 最新（690892 字节）。
- 聚焦回归 `node --test --test-isolation=none test/api-console.test.mjs`：35/35 通过；临时把工作区目录解析退回只读旧 `path` 后 33 pass / 2 fail（两条新回归均变红）；恢复后 35/35、`git diff --check` exit 0。
- 隔离真实对话 E2E `node tools/e2e-conversation.mjs`（`DSH_E2E_ASAR=<安装目录>/resources/app.asar`，脚本自建临时 `DSH_HOME` 与 `NEURAL_MIND_HOME`）：**29/29 断言通过、exit 0**；插件在 0.4.0-alpha.1 成功入链，`memory_remember` 写纪要并整理为主题笔记，第二轮真实 Session V4 日志含 `plugin:neural-mind` 注入且 mock 请求看到注入。
- 升级烟测 `node tools/upgrade-smoke.mjs --report .scratch/upgrade-smoke-0.4.0-alpha.1.json`：exit 0；候选包由 `npm pack` 生成并安装到隔离 0.4 宿主，旧域保留不迁、候选写入 notes 域 1 篇并在下一轮注入（`UPGRADE SMOKE PASS`）。
- 跨版本配置表单探针（一次性，不入库）：用 live 宿主 `schemastery 3.20.2-alpha.3` 读取插件 `Config.toJSON()` 可重建并投影出 44 个可编辑叶子。
- 版本与推送：`package.json` / `package-lock.json` 版本由 0.1.3 升至 0.1.4；升版后重跑 `npm test`、隔离真实对话 E2E 与升级烟测均通过；提交已推送 `origin/main`，未创建 tag / GitHub Release、未发 npm。

## 未验证项与剩余风险

- 未在用户真实桌面 profile 上重启或重载后手点「记忆」侧栏/页面（不操作用户运行中的应用与真实配置）；真实页面渲染、选择器实际显示与现有模型/数据观感留用户试用。
- 未跑完整 `release-matrix`：本次只按用户要求升版本并推送源码，未创建 tag / GitHub Release，受控 `SHA256SUMS` 没有 0.1.4 新包的登记；其 E2E 与升级步骤已分别实跑通过。
- 旧版 DSH 二进制未实机回测：旧实体 `path` 形状由既有回归和兼容分支覆盖，未在旧桌面壳再跑一遍。
- `check-host-compat` 只证明接缝存在与清单对得上，不单独判断 `engines.dsh` 是否匹配当前版本；本次由隔离 E2E 的真实宿主版本门禁验证加载成功，后续 DSH 升级仍须按 AGENTS 同步 `engines.dsh`。
