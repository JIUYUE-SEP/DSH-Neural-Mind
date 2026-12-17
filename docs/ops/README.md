# 计划草稿与过程记录（docs/ops/）

设计定稿**之前**的计划与方案草稿，以及已收尾但仍有对照价值的过程记录放这里。

- 不占 § 编号、不进 [DESIGN.md](../../DESIGN.md) 索引、不参与任何门禁。
- 决定与理由进 [`docs/decisions/`](../decisions/)（现行 4 份）；现行机制进 [`docs/design/`](../design/)；定稿后的执行计划（OP）进 `docs/legacy/ops/`。
- 这里**不是现状**：文件里的“当前/待办/尚未落地”等描述只代表写作当时。

当前文件：

| 文件 | 性质 | 相关决策/现状 |
|---|---|---|
| [pure-vector-embedding.md](pure-vector-embedding.md) | 2026-11-24 纯向量检索执行计划草稿 | 决定见 [2026-11-24-pure-vector-and-workspaces.md](../decisions/2026-11-24-pure-vector-and-workspaces.md)；现状见 `docs/design/05-search.md` |
| [memory-curation-original.md](memory-curation-original.md) | 2026-11-29 §16 整理层设计原稿（明确标注不是现行设计） | 决定见 [2026-11-28-memory-curation.md](../decisions/2026-11-28-memory-curation.md)；现状见 `docs/design/16-memory-curation.md` |
| [memory-curation-delta.md](memory-curation-delta.md) | §16 原稿 → 审查修订版的变更清单 | 同上 |
| [doc-code-gaps.md](doc-code-gaps.md) | 2026-11-19→20 文档 ↔ 源码一致性审计报告（已完成） | 历史过程记录，结论已被后续版本覆盖；现状以 `docs/design/` 与 `STATUS.md` 为准 |
| [console-refactor-wireframes.md](console-refactor-wireframes.md) | 2026-12-16 记忆控制台重构的线框与行为清单（评审稿，尚未定稿） | 方向：九个常用入口分组不合并；允许少量只读 API 与语义修补；定稿后进 `docs/design/` |

定稿后要执行的新计划由用户明确授权后迁到 `docs/legacy/ops/OP-xxxx-<slug>.md`（front-matter 的 `op` / `title` / `date` + 正文固定写「不代表现状」），并在 [NEXT_STEPS.md](../../NEXT_STEPS.md) 排队。
