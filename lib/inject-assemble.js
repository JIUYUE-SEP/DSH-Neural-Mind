/**
 * 注入装配(§4.2/§16.11):累加器、区块拼装与 §14 质量元数据。
 *
 * 只做纯拼装:不碰 store/search、不写会话状态;续期与状态写回留在 inject.js。
 *
 * §16 起常驻 lesson 区块取消(长期准则改走行为律法的 systemPrompt 静态段,§16.10.3),
 * "过去的事"分区随 `temporal` 删除(B4=b),未决改由末尾「还没定」段呈现(B8=a)。
 */
import { INJECT_WRAPPER_HEADER } from './admission.js'
import { stateFlagsFor, timeAgo } from './inject-render.js'
import { truncateChars } from './util.js'

/**
 * 累加器初始化:单轮预算把包裹头/行首也计入;最终消息实际长度仍以 text.length 记账。
 * `injectedHits` 是 §14 质量元数据的来源(实际进了讲台的命中,含核验结果);
 * `pendingRecords` 是「待定」段实际渲染出来的未决记录(同样进质量元数据)。
 */
export function createAccumulator() {
  return {
    lines: [],
    pendingLines: [],
    pendingRecords: [],
    used: INJECT_WRAPPER_HEADER.length + 2,
    hitIds: [],
    injectedHits: [],
  }
}

/** 开场动态行(§4.2):事件日志式一行,另带"多久以前";状态标记与命中行同一口径。 */
export function digestLineOf(record, { nowMs, cfg }) {
  return `- [${record.workspaceLabel ?? record.workspaceId} · ${timeAgo(record.eventTime ?? record.createdAt, nowMs)}] ${truncateChars(record.content, cfg.digestLineChars)}${stateFlagsFor(record, nowMs)}`
}

/**
 * 区块拼装(§4.2/§16.11):包裹头 + 命中行 + 近期动态 + 待定。
 *
 * 「还没定」段固定措辞、放在**末尾**(B8=a):未决与事件的语义相反——一个是"已发生/已定",
 * 一个是"还没定",混在事件行里会被读成既定事实。没有未决命中时这段整个不出现,不占预算。
 */
export function assembleInjectionText({ lines, pendingLines = [], digestLines = [] }) {
  const blocks = [INJECT_WRAPPER_HEADER, '', ...lines]
  if (digestLines.length > 0) blocks.push('近期动态:', ...digestLines)
  if (pendingLines.length > 0) {
    // 前面已经有内容时才补空行;否则包裹块末尾的空行已经够分隔(避免连续两个空行)。
    if (lines.length > 0 || digestLines.length > 0) blocks.push('')
    blocks.push('还没定：', ...pendingLines)
  }
  return blocks.join('\n')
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

/** 质量元数据列表(§14):命中 / 待定 / 开场动态,截前 10 条;只记录不拦截。 */
export function qualityItemsOf({ injectedHits = [], pendingRecords = [], digestRecords = [] }) {
  return [
    ...injectedHits.map(({ hit, verifyFlag, verifyApplicable }) => usageItemOf(hit.record, {
      r: Number(hit.relevance) || 0,
      s: Number(hit.score) || 0,
      e: Number(hit.parts?.E) || 0,
      ...(verifyApplicable ? { v: verifyFlag === null } : {}),
    })),
    ...pendingRecords.map((r) => usageItemOf(r)),
    ...digestRecords.map((r) => usageItemOf(r)),
  ].slice(0, 10)
}
