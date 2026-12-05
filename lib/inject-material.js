/**
 * 注入素材选择器(§4.2):开场动态、最近用户文本。
 *
 * 为什么单独成文件:这两段跟**渲染格式与注入策略**一起变(开场要不要给、查询要不要拼上
 * 一轮用户文本),跟检索打分和访问控制的变更节奏不同;混在 `search.js` 里时,
 * 改一个渲染口径要在一堆向量代码里翻。搬过来只搬选择逻辑,**不搬状态**。
 *
 * 两段的共同点:都是"从检索池里挑几条给注入用",都过同一套硬过滤(`access.eligible`),
 * 且只读不写——不更新证据账、不改 status、不碰语料。
 *
 * §16.11 起常驻 lesson(`residentLessons`)整段取消:长期准则改由行为律法的
 * `systemPrompt` 静态段承载(`lib/sections.js` 的 430 段),不再从检索池里挑"lesson"。
 *
 * 依赖全部显式传入,**本文件不持有任何状态**:
 *   - `items`:候选集(`{ ref: 'mem' | 'hot', record }` 的可迭代集合,`search.js` 传 `corpus.values()`);
 *   - `cfg`:只读 `privateWorkspaces` / `sensitiveNoCross`(硬过滤);
 *   - `isShadowed(record, sessionId)`:本会话 L0 是否已被压缩 shadow,由 `search` 实例提供。
 *     选择器只喂 `ref === 'mem'` 的条目,用不到它,但传进去是为了硬过滤口径只有一份;
 *   - `turns`:回合缓存(`recentUserTexts` 的唯一数据源),不传就退化为 `[]`。
 *
 * 返回形状逐字保持原样(记录数组;`recentUserTexts` 返回字符串数组),调用点无需改动。
 */
import { eligible, sameKnownWorkspace } from './access.js'
import { DAY_MS } from './util.js'

/**
 * 开场动态选择器(§4.2 openingDigest):零有效命中时的"主动记挂"。
 *
 * §16.11 起**数据源换成最新事件**(`kind='event'`):不再按 state/episode 分类,也不再有过期
 * 与"过去的事"窗口——旧 `temporal` / `expiresAt` / `validUntil` 语义随 §16.3.1(B4)整体删除。
 * 只选本地条目(与冷启动解耦);近 days 天、eventTime 近者优先、同近比 importance。
 * 本地 active 不足 3 条不启用(池子太薄时"开场动态"没有信息量)。只读。
 */
export function openingDigest({ current, nowMs, days, limit, items, cfg, isShadowed }) {
  const fromMs = nowMs - days * DAY_MS
  let localActive = 0
  const picked = []
  for (const item of items) {
    const { ref, record } = item
    if (ref !== 'mem') continue
    // 本地动态只看已知同域;'(unknown)' 不是可共享的真实域(A1)。
    if (!sameKnownWorkspace(record, current)) continue
    if (!eligible(item, { current, purpose: 'inject', timeWindow: undefined, sessionFilter: undefined, includeArchived: false, cfg, isShadowed })) continue
    if (record.status !== 'active' && record.status !== 'staged') continue
    localActive += 1
    // 数据源 = 事件(§16.11):未决与行为律法不进"近期动态"。
    if (record.kind !== 'event') continue
    const t = Date.parse(record.eventTime ?? record.createdAt)
    if (Number.isNaN(t) || t < fromMs) continue
    picked.push(record)
  }
  if (localActive < 3) return []
  picked.sort((a, b) => Date.parse(b.eventTime ?? b.createdAt) - Date.parse(a.eventTime ?? a.createdAt)
    || b.importance - a.importance)
  return picked.slice(0, limit)
}

/**
 * R22(§4.2):注入查询增强的"最近 n 轮用户文本"入口。
 * 回合缓存由调用方传入(原来是 `search` 工厂装配的 `turns`);注入侧不另持一份回合缓存,
 * 避免两个视图漂移。无 turns / 无缓存 / 非注入调用一律返回 [] —— 调用方据此退化为原查询。
 */
export function recentUserTexts(turns, sessionId, n = 1) {
  return typeof turns?.recentUserTexts === 'function' ? turns.recentUserTexts(sessionId, n) : []
}
