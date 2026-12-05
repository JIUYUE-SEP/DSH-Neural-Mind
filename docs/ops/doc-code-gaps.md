# 文档 ↔ 源码 一致性审计（2026-11-19 → 11-20）

> 方法：7 个子任务按文档分工，逐条把文档里**可判定的断言**落到源码常量与分支上；机器侧另扫了一遍标识符 / 行号 / 配置键。**只读核对**，改与不改逐条判定。
> 覆盖：13 份文档（`docs/design/` 9 份 + `DESIGN.md`、`README.md`、`STATUS.md`、`AGENTS.md`）× 其 `code:` 声明的源码。

## 总览

| 文档 | 核对条数 | 当时不一致 | 现在 |
|---|---:|---:|---|
| 01 + 02 | 169 | 6 | 已修 |
| 03 | 121 | 8 | 已修 |
| 04 | 151 | 11 | 已修 |
| 05 | 112 | 8 | 已修 |
| 06 + 08 | 62 | 9 | 已修 |
| 10 + 14 | 152 | 29 | 已修（2 项改为“未实现”如实标注） |
| DESIGN / README / STATUS | 182 | 15 | 已修 |
| **合计** | **949** | **86** | **全部闭合（26 条无法判定见下）** |

机器扫描：0 处指向不存在的文件或越界行号；23 个“源码里找不到的标识符”经人工判定全是文档明写“已删除 / 没引入”的历史说明或工具名。

## 已修：代码侧（13 项）

| 项 | 位置 | 修法 |
|---|---|---|
| 1 | `lib/extract-schedule.js` | `clearRetryGate()` 用 `bestEffort` 漏 import → 带退避行的 `flushNow` 抛 `ReferenceError`、接口 500。补 import + 回归用例（反向验证过） |
| 2 | `lib/usage.js` | `usageLog` 关掉后连内存都不记，与四处文案相反。拆开“记”与“写盘”：`available` 恒可读，新增 `persisted` 控制 flush |
| 3 | `lib/extract.js` | `drop.*` 四项落盘计数没有写入点。统一走 `noteDrop()`（内存 + `recordCounters` 同源） |
| 4 | `lib/extract.js` | 停用工作区只拦新回合，排队中的旧回合仍会被提炼。`flushSession` 开头按工作区过滤，标 skipped + 审计 `extract-workspace-disabled` |
| 5 | `lib/usage.js` | `sessionId` 落盘存完整 id。改为末 8 位（内存同口径） |
| 6 | `lib/extract.js` | “原文与副本都拿不到”误走“超长回合”分支（审计与原因全错）。拆出 `extract-input-unavailable`，留 pending 等下次 |
| 7 | `lib/inject-render.js` | “你后来更新了看法”少判旧记录来源。补 `record.source === 'user'` |
| 8 | `lib/soul.js` | SOUL 通道拒收密钥形态不留审计。补 `secret-refused`（不记正文） |
| 9 | `lib/usage.js` | 写盘失败只有 stderr / health，无审计。补 `usage-write-failed`，按天限频 |
| 10 | `lib/config.js` | `highQuotaRatio` 描述说“只降数值”，实际还会取消长期豁免。改正 |
| 11 | `lib/index.js`、`lib/client/index.js` | 注释仍写 entry id `memory` 与旧 slot。更新 |
| 12 | 文档归属 | `lib/ops.js` 无任何文档认领（门禁盲区）。归到 §3，归属 48 → 49 条 |
| 13 | `lib/client/**` | 删掉 `resident` 注入徽章与 `inject.resident` 计数（代码从没写过）；可信度不再写“高中低三档” |

## 已修：文档侧（53 处）

`04` 7 处（`inject-error` 的去向、门槛用原始分的范围、指代词排除、展开提示的位置、SOUL 提议的恢复例外、`soulSelfEditEnabled` 的边界、写入位置）；`05` 6 处（raw 与加权、OR 写成 AND、实测缺日期、行号移到 `tools/recall.js`、Windows 两条审计、`corpus.size` 口径、压力跳过已删）；`06` 5 处（降权例外、惰性 + 30 分钟清扫、新会话仍装段、原文回退链分通道、启动读 SOUL）；`08` 4 处（`§8.2/§8.3` 悬空、`runMaintenance` 未接线、坏片段、`check-seams` 覆盖面）；`10` 7 处；`14` 21 处；`DESIGN` 6 处（压力门作废的原因、`entity` 硬门槛指向空节、两条/四道、Windows 限制、worktree 口径、落笔权）；`README` 4 处。

另：`01` 的“SOUL 提议能被搜到”、`02` 的两处悬空引用、`STATUS` 的 `check:ops` 数字 / 里程碑 / 宿主版本、`DESIGN` 的“密读整粒截断”残词与“术语”残留，均已修。

## 仍未闭合：26 条“无法判定”

全部缺**宿主侧证据**或**已重写的历史**，不是本仓库能自证的东西：

- **DSH 宿主行为**：`systemPrompt.context` 的三项硬伤、`SECTION_ORDERS` 里 0 / 500 的位置、`complete: true` 压段的语义、`AGENTS.md` 的 65536 预算、设置层级顺序、桌面 profile 的安装命令、`PTC / 结构化输出` 的官方警告（无出处，已从 DESIGN 删掉断言）；
- **已清空的历史**：v1 基线 commit、0.2.1 / 0.6.5 的时间线、`1183 条迁移 0 失败`、旧评估数字（校准前）。

要闭合只能去 DSH 仓库源码或旧历史里查；`STATUS.md` 已注明宿主机版本与 `check:host` 的实际通过数（51/51）。

## 维护纪律（避免再漂）

1. 改 `lib/` 里被某份文档 `code:` 声明的文件，同提交改那份文档（`check:design --history` 是基线门禁）。
2. `lib/` 顶层新增文件必须挂到某份文档的 `code:` 上——否则改它不会触发任何门禁（`ops.js` 就是这样漂了两版）。
3. 文档里写“实现了 X”之前，先在 `lib/` 里搜到写入点/分支；写“未实现”的，标注清楚，别写成现状。
