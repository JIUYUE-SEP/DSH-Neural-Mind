/**
 * 注入素材选择器:最近用户文本。
 *
 * 为什么单独成文件:这个入口跟**查询拼装策略**一起变,跟检索打分和访问控制的变更节奏不同;
 * 混在 `search.js` 里时,改一个拼装口径要在一堆向量代码里翻。只搬选择逻辑,**不搬状态**。
 *
 * §16.11 起常驻 lesson(`residentLessons`)整段取消:长期准则改由行为律法的
 * `systemPrompt` 静态段承载(`lib/sections.js` 的 430 段),不再从检索池里挑"lesson"。
 * “近期动态 / openingDigest”整条旧功能已删除:默认纪要管线不生产它仅认的旧事件，
 * 且它会把与当前问题无关的最近内容塞进上下文。这里只保留查询增强用的最近用户文本。
 */

/**
 * R22(§4.2):注入查询增强的"最近 n 轮用户文本"入口。
 * 回合缓存由调用方传入(原来是 `search` 工厂装配的 `turns`);注入侧不另持一份回合缓存,
 * 避免两个视图漂移。无 turns / 无缓存 / 非注入调用一律返回 [] —— 调用方据此退化为原查询。
 */
export function recentUserTexts(turns, sessionId, n = 1) {
  return typeof turns?.recentUserTexts === 'function' ? turns.recentUserTexts(sessionId, n) : []
}
