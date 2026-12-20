/**
 * 跨工作区访问控制(§5.4 / §4.2 / §2):**隐私合同的唯一实现处**。
 *
 * 一句话:这份文件决定"谁能看到谁"。同域判定、隐私工作区(`privateWorkspaces`)、
 * `sensitive` 不跨域、硬屏蔽(`hidden`)、归档可见范围、时间窗、会话过滤、主人视角
 * (`ownerView`)全在这里判;`search.js`、`inject*.js`、`lib/api/**` 一律问它,不另写一套过滤。
 * 它不做向量、不排序、不读写语料——纯函数,输入是记录 + 调用方语境 + 隐私配置。
 *
 * 边界:这里管的是**可见性**(检索池、工具、渲染、记忆页)。别把下面两处往这儿搬——
 * 它们用同一个 `isPrivateWorkspace` 回答的是别的问题:
 *   - `embed-route.js`:这段正文**能不能发出去**(网络去向,§5.12);
 *   - `api/shared.js`:给页面行标一个 **private 徽标**(展示,不是授权)。
 *
 * **判定顺序就是语义,不许重排**:
 *   1. `hidden` 最先判——全域不可见,主人视图同样排除;
 *   2. `ownerView` 第二——除 hidden 外全池可见(归档 / 隐私 / sensitive 都在);
 *   3. 之后才是按 `ref` / `purpose` 分出的归档、关系候选集、本会话 L0 分支;
 *   4. 同域判定(`sameKnownWorkspace`)先于隐私与 sensitive 拦截;
 *   5. 会话过滤、时间窗最后收口。
 * 每条短路都对应 `docs/design/05-search.md` 里的既有裁决(§4.2 硬屏蔽与压缩联动、§5.4 硬过滤、
 * 记忆页主人视角),顺序错了就是换了一套可见性语义。改这个文件等于改隐私边界:**先读那份文档**,
 * 再跑 `test/search.test.mjs`、`test/api-console.test.mjs`、`test/settings.test.mjs`
 * ——那三个文件里针对隐私与 owner 的用例就是这条合同的护栏。
 *
 * 依赖只有叶子模块:`workspace.js`(路径归一 + `privateWorkspaces` 的唯一定义)。
 * **不许反向 import `search.js`**:那会制造循环依赖,也会把语料状态漏进隐私判定。
 * 运行期状态(本会话 L0 是否已被压缩 shadow)由调用方以 `isShadowed` 谓词传入。
 *
 * `cfg` 是必填参数,**刻意不给默认值**:忘了传就直接抛错(检索整体降级为"不召回"),
 * 而不是悄悄关掉隐私拦截。少传一个参数就静默放行隐私,比崩掉更糟。
 */
import { isPrivateWorkspace, isWorkspaceDisabled, normalizeWorkspacePath } from './workspace.js'

/** 当前 workspace 是否已知且与记录同域;空/`(unknown)` 不得当成通配符。 */
export function sameKnownWorkspace(record, current) {
  const wid = current?.workspaceId ?? ''
  if (wid === '' || wid === '(unknown)') return false
  return normalizeWorkspacePath(record.workspaceId) === normalizeWorkspacePath(wid)
}

/**
 * 排序/冷启动用的同域判断:`(unknown)` 可以与自己相等,但不用于隐私授权。
 * 授权口径永远是 `sameKnownWorkspace`;这条只回答"够不够近"(冷启动本地池、籍贯系数),
 * 别拿它放行隐私记录。
 */
export function sameRankingWorkspace(record, current) {
  const wid = current?.workspaceId ?? ''
  if (wid === '') return false
  return normalizeWorkspacePath(record.workspaceId) === normalizeWorkspacePath(wid)
}

/**
 * 检索池候选资格(硬过滤,§5.4):向量候选、filter-only `list`、字面检索三条路共用同一份。
 *
 * @param item `{ ref: 'mem' | 'hot', record }`
 * @param opts `{ current, purpose, timeWindow, sessionFilter, includeArchived, ownerView,
 *               cfg, isShadowed }`
 *   - `cfg` 只读 `privateWorkspaces` / `sensitiveNoCross`(整份配置传进来,不另抄一份字段);
 *   - `isShadowed(record, sessionId)` 由 `search` 实例传入(本会话 L0/L2 是否已被压缩 shadow),
 *     这里不持有任何语料或 shadow 状态。
 */
export function eligible(item, {
  current, purpose, timeWindow, sessionFilter, includeArchived, ownerView = false, cfg, isShadowed,
}) {
  const { ref, record } = item
  // hidden 是全域不可见(§4.2):owner 管理视图同样排除。以前 ownerView 先返回 true,
  // 于是记忆页列表/语义/字面三条路对"彻底隐藏"的态度不一致(C6)。
  if (record.hidden === true) return false
  // 行为律法不进检索语料(§16.10.2):staged 规则若以普通命中被注入,等于"没确认就生效";
  // active 规则也会重复出现一次、还占 injectMaxChars。它只走 systemPrompt 常驻段(§16.10.3)。
  // 排除放在 ownerView 之前:记忆页的语义/字面搜索与召回工具同样看不到律法,
  // 律法有独立的「律法」页签直接读 store,不靠检索面。
  if (record.kind === 'rule') return false
  if (ownerView) return true // owner 管理视图:除 hidden 外全池可见(归档 / 隐私 / sensitive 都在)
  // 全局“关于用户”笔记:任意未停用工作区可读(含隐私工作区只读);当前工作区停用则整层不可召回。
  // 隐私工作区只读是刻意规则:全局笔记的来源永远是非隐私工作区,不会反向携带隐私正文。
  if (record.kind === 'note' && record.scope === 'global') {
    if (isWorkspaceDisabled(current?.workspaceId, cfg.disabledWorkspaces)) return false
  }
  // 工作区主题笔记只在所属工作区可见:全局笔记的跨工作区只读不适用于它。全池回退、工具直达与手动遗忘都经过这里。
  if (record.kind === 'note' && record.scope !== 'global' && !sameKnownWorkspace(record, current)) return false
  // D5:记录所属工作区被停用时,对一切自动召回/注入/工具检索不可见(即使是在别的工作区里
  // 查它)。放在 ownerView 之后:记忆页的 owner 管理视图仍能看到这些旧记录。
  if (isWorkspaceDisabled(record.workspaceId, cfg.disabledWorkspaces)) return false
  if (ref === 'mem') {
    if (record.status === 'archived' && !includeArchived) return false
    if (purpose === 'relation' && record.status !== 'active' && record.status !== 'staged') return false
  }
  if (ref === 'hot' && record.digested) return false
  if (purpose === 'relation' && ref !== 'mem') return false // 关系候选集只取既有记忆(§3.2)
  // 本会话自己的信息不自动回灌(§4.2):
  // - L0 原话始终排除，除非该轮已被压缩 shadow；
  // - 从本会话提炼出的 L2(有 sourceRange)同样排除，来源被压缩掉才解禁；
  //   手工 memory_remember 写入没有 sourceRange，不在此列(显式要求记住的内容仍可复用)。
  if (purpose === 'inject' && record.sessionId === current.sessionId) {
    const shadowed = typeof isShadowed === 'function' && isShadowed(record, current.sessionId) === true
    if (ref === 'hot' && !shadowed) return false
    if (ref === 'mem' && record.sourceRange !== undefined && !shadowed) return false
  }
  const sameWs = sameKnownWorkspace(record, current)
  if (isPrivateWorkspace(record.workspaceId, cfg.privateWorkspaces) && !sameWs) return false
  if (cfg.sensitiveNoCross && record.sensitive === true && !sameWs) return false
  if (sessionFilter !== undefined && record.sessionId !== sessionFilter) return false
  if (timeWindow !== undefined && timeWindow !== null) {
    const t = Date.parse(record.eventTime ?? record.createdAt)
    if (Number.isNaN(t) || t < timeWindow.from || t > timeWindow.to) return false
  }
  return true
}

/**
 * 工具/渲染用的访问判断:只回答“这条记录在当前域能否被看到”,不参与检索排序。
 * ID 直达、related 枚举和二次引用共用它;digested L0 仍可由 ID recall(存续语义),
 * 因此这里不套用检索池的 digested 排除。
 *
 * 与 `eligible` 的区别只在门槛:不看 `purpose` / 时间窗 / 会话过滤,只守 hidden、归档开关、
 * 隐私工作区与 sensitive 跨域。
 */
export function canAccess(record, ref, {
  current = { workspaceId: '', sessionId: '' }, includeArchived = true, cfg,
} = {}) {
  if (record.hidden === true) return false
  if (record.kind === 'note' && record.scope === 'global' && isWorkspaceDisabled(current?.workspaceId, cfg.disabledWorkspaces)) return false
  if (record.kind === 'note' && record.scope !== 'global' && !sameKnownWorkspace(record, current)) return false
  // D5:停用工作区的记录也不能被工具 ID 直达/枚举读到;管理页 list/details 不经过本函数。
  if (isWorkspaceDisabled(record.workspaceId, cfg.disabledWorkspaces)) return false
  if (ref === 'mem' && record.status === 'archived' && !includeArchived) return false
  const sameWs = sameKnownWorkspace(record, current)
  if (isPrivateWorkspace(record.workspaceId, cfg.privateWorkspaces) && !sameWs) return false
  if (cfg.sensitiveNoCross && record.sensitive === true && !sameWs) return false
  return true
}
