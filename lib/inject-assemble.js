/**
 * 注入装配(§4.2/§16.11):累加器、区块拼装与 §14 质量元数据。
 *
 * 只做纯拼装:不碰 store/search、不写会话状态;续期与状态写回留在 inject.js。
 *
 * 旧式事件/未决已退役:动态注入只渲染主题笔记;行为律法走 systemPrompt 静态段。
 */
import { INJECT_WRAPPER_HEADER } from './admission.js'

/**
 * 注入开头的固定图例:只在每次注入出现一行,解释记忆行里的时间与时区怎么读。
 * 不跟在每条后面重复,节省单轮字符预算;计入 createAccumulator 的初始已用字数。
 */
export const TIME_LEGEND_LINE = '时间说明：记忆行括号内是记录时的当地日期、时间和时区；若另附「当前时区」，是同一时刻换算到当前时区，原时区时间保留。'

/**
 * 累加器初始化:单轮预算把包裹头/行首也计入;最终消息实际长度仍以 text.length 记账。
 * `injectedHits` 是 §14 质量元数据的来源(实际注入的主题笔记)。
 */
export function createAccumulator() {
  return {
    lines: [],
    // 包裹头 + 空行 + 图例 + 图例后的换行:第一条命中行之前实际已经占用的字符数。
    used: INJECT_WRAPPER_HEADER.length + 2 + TIME_LEGEND_LINE.length + 1,
    hitIds: [],
    injectedHits: [],
  }
}

/**
 * 区块拼装(§4.2/§16.11):包裹头 + 说明 +（有分支相关命中时）当前分支标注 + 命中行。
 */
export function assembleInjectionText({ lines, currentBranchLine = undefined }) {
  return [
    INJECT_WRAPPER_HEADER,
    '',
    TIME_LEGEND_LINE,
    ...(typeof currentBranchLine === 'string' && currentBranchLine !== '' ? [currentBranchLine] : []),
    ...lines,
  ].join('\n')
}

/**
 * §14 注入质量元数据的逐条分量(只记录,不参与选词/过滤)。
 * 防御性取值:任何字段缺失都给保守默认,观测失败不得影响注入。
 */
function usageItemOf(record, { r = 0, s = 0, e = 0, v } = {}) {
  return {
    id: String(record?.id ?? ''),
    r,
    s,
    c: Number(record?.confidence) || 0,
    e,
    src: typeof record?.source === 'string' ? record.source : 'unknown',
    k: typeof record?.kind === 'string' ? record.kind : 'event',
    ...(v === true || v === false ? { v } : {}),
  }
}

/** 质量元数据列表(§14):主题笔记命中,截前 10 条;只记录不拦截。 */
export function qualityItemsOf({ injectedHits = [] }) {
  return injectedHits.map(({ hit }) => usageItemOf(hit.record, {
    r: Number(hit.relevance) || 0,
    s: Number(hit.score) || 0,
    e: Number(hit.parts?.E) || 0,
  })).slice(0, 10)
}
