/**
 * 记忆页 API 的共用件:文本归整 / 错误措辞 / 列表行装配 / L1 画像与身份卡路径口径。
 * 页签模块(`lib/api/*.js`)与路由壳(`lib/api.js`)共用同一份实现,避免各写一遍。
 */
import { sourceTier } from '../provenance.js'
import { expandUserPath } from '../util.js'
import { isPrivateWorkspace } from '../workspace.js'

export const asText = (v) => (v === undefined || v === null ? '' : String(v))
export const reasonOf = (e) => (e?.message !== undefined ? String(e.message) : String(e))

/** 列表行:页面上的一记忆条。 */
export function rowOf(record, cfg) {
  return {
    id: record.id,
    content: record.content,
    kind: record.kind,
    source: record.source,
    // R13b:界面确认是工具之外的可信信号,客户端据此渲染"你确认过"档位
    confirmedByUser: record.confirmedByUser === true,
    // R13b:来源档位(user / assistant / confirmed / unknown / code / tool / quote)
    sourceTier: sourceTier(record),
    entity: record.entity,
    status: record.status,
    stagedBy: record.stagedBy,
    importance: record.importance,
    // §16.3.1:归堆键与事件的补充说明(随事件展示,不单独成条/检索)。
    topic: record.topic,
    points: record.points,
    sensitive: record.sensitive === true,
    // 硬屏蔽的条目在浏览里同样是 archived,若不透出这一位,列表上看起来只是普通归档(§4.2/§4.3)
    hidden: record.hidden === true,
    workspaceId: record.workspaceId,
    private: isPrivateWorkspace(record.workspaceId, cfg.privateWorkspaces),
    workspaceLabel: record.workspaceLabel ?? record.workspaceId,
    eventTime: record.eventTime,
    createdAt: record.createdAt,
  }
}

/** R26:profileFile 的展示/读写口径(~/… 展开;光写 ~ 非法)。三处共用,避免各写一份。 */
export function profilePathInfo(cfg) {
  const raw = asText(cfg.profileFile).trim()
  const expanded = expandUserPath(raw)
  return { raw, path: expanded.path, invalid: expanded.invalid }
}

/**
 * §17:identityFile 的展示/读写口径(与 `profilePathInfo` 同姿势:`~/…` 展开;光写 ~ 非法)。
 *
 * 注意 `raw === ''` 是**合法且常见**的:空 = 走默认 `$DSH_HOME/IDENTITY.md`。
 * 所以调用方要区分"未配置"(照常读写默认路径)与"配了但非法"(拒绝并提示改配置),
 * 判据是 `raw !== '' && invalid`,不是只看 `invalid`。
 */
export function identityPathInfo(cfg) {
  const raw = asText(cfg.identityFile).trim()
  const expanded = expandUserPath(raw)
  return { raw, path: expanded.path, invalid: expanded.invalid }
}
