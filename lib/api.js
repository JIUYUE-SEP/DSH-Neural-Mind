/**
 * 记忆页数据路由:主侧栏「记忆」 页的浏览/搜索/暂存确认/审计查看。
 * 浏览器半无直达存储的通道,照搬归档架的自证同源 JSON 路由模式
 * (POST + JSON + 自定义头 = 跨站非简单请求,先撞 CORS 预检;再叠 Origin/Host 同源校验)。
 *
 * 本文件只做路由壳的四件事:同源校验、读 body、`switch (action)` 分发、webServer 晚到补注册。
 * 动作实现按页签拆在 `lib/api/`:
 *   - `shared.js`      共用件(文本归整 / 错误措辞 / 列表行 / 画像路径口径)
 *   - `memories.js`    记忆页签:列表、详情、工作区、召回试验台、搜索、暂存确认/拒绝、管理与审计
 *   - `notes.js`       「关于用户」页签:全局主题笔记列表、归档、恢复、彻底隐藏(委托 ops)
 *   - `persona.js`     人格页签:SOUL 预览/保存/提议采纳与忽略/回滚、L1 画像文件读写、身份卡读写(§17)
 *   - `observe.js`     总览页签:统计、启动健康、整理过程、使用观测(usage/pool)、注入日志与注入标注
 *   - `credentials.js` embedding 凭据:连接测试、状态、保存、清除
 *   - `llm.js`         配置页签的模型组:DSH 已配置 provider/模型的候选清单(只读)
 *   - `models.js`      配置页签的本地模型:清单、后台下载、取消、校验
 *   - `runtime.js`     配置页签的本地推理内核:状态 / 后台安装 / 移除
 */
import { createCredentialsHandlers } from './api/credentials.js'
import { createLlmHandlers } from './api/llm.js'
import { createMemoriesHandlers } from './api/memories.js'
import { createModelsHandlers } from './api/models.js'
import { createNotesHandlers } from './api/notes.js'
import { createObserveHandlers } from './api/observe.js'
import { createPersonaHandlers } from './api/persona.js'
import { createRuntimeHandlers } from './api/runtime.js'
import { asText, reasonOf } from './api/shared.js'
import { bestEffort } from './util.js'

const API_PATH = '/neural-mind/api'
/**
 * 普通请求体上限(字节)。记忆、配置、检索等动作仍是有限上限,防止异常大包拖垮路由。
 * 例外:用户说明、身份卡、SOUL 三层已取消字数上限,页面保存通过 `x-neural-mind-action`
 * 声明三者之一的动作后不设请求体上限(客户端 runtime.api 自动带该头;服务端校验实际 action
 * 与声明一致)。代价是超长保存按用户输入大小占用内存,由用户自行承担。
 */
const MAX_BODY_BYTES = 256 * 1024
const UNBOUNDED_BODY_ACTIONS = new Set(['profileSave', 'identitySave', 'soulSave'])

/**
 * 自证同源:POST + JSON + `x-neural-mind-client` 缺一不可;
 * 浏览器外调用(无 Origin)放行,Origin 非法一律按不同源拒;返回 false 时路由答 403。
 */
function sameOriginJsonRequest(req) {
  if (req.method !== 'POST') return false
  if (req.headers['x-neural-mind-client'] !== '1') return false
  if (!asText(req.headers['content-type']).startsWith('application/json')) return false
  const origin = req.headers.origin
  if (origin === undefined) return true // 非浏览器调用方不在此防线的威胁模型内
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    // Origin 不是合法 URL:按"不同源"拒(非浏览器调用方在上面已放行,不在本防线威胁模型内)
    return false
  }
}

/**
 * 读 body(有界):先按 Content-Length 预检,缺失/非法时按 chunk 累计。
 * 超限**不** destroy 请求(否则 400 会跟着连接一起断掉,调用方只看到网络错);
 * 改为清空已缓存块、停止累计,并在可用时 `resume()` 排空剩余数据——内存有界,响应可达。
 */
const readBody = (req, { unbounded = false } = {}) => new Promise((resolve, reject) => {
  const tooLarge = () => new Error('request body too large')
  const declared = Number(req.headers['content-length'])
  if (!unbounded && Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    try { req.resume?.() } catch {
      // 排空失败不影响 400 响应
    }
    reject(tooLarge())
    return
  }
  const chunks = []
  let size = 0
  let settled = false
  const fail = (error) => {
    if (settled) return
    settled = true
    reject(error)
  }
  req.on('data', (chunk) => {
    if (settled) return
    size += chunk.length
    if (!unbounded && size > MAX_BODY_BYTES) {
      chunks.length = 0
      fail(tooLarge())
      try { req.resume?.() } catch {
        // 排空失败不影响 400 响应
      }
      return
    }
    chunks.push(chunk)
  })
  req.on('end', () => {
    if (settled) return
    settled = true
    resolve(Buffer.concat(chunks).toString('utf8'))
  })
  req.on('error', (error) => fail(error instanceof Error ? error : new Error(String(error))))
})

function answer(res, status, value) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(value))
}

export function registerApi({ ctx, cfg, rankCfg, store, search, audit, logger, soul, identity, profile, embedder, reranker, injectionLog, usage, health, extractor, curation, ops, models, runtime, feedback, logSink }) {
  // 同一批依赖按页签分发给模块;闭包内无可变状态,路由壳只做同源校验与动作分发。
  const deps = { ctx, cfg, rankCfg, store, search, audit, logger, soul, identity, profile, embedder, reranker, injectionLog, usage, health, extractor, curation, ops, models, runtime, feedback, logSink }
  const {
    list, hotList, detail, workspaces, recallPreview, searchAction, confirm, reject,
    archive, restore, hide, expandSource, auditList, curateNow,
  } = createMemoriesHandlers(deps)
  // 「关于用户」页签:全局主题笔记读取与归档/恢复/彻底隐藏(状态变更复用 lib/ops.js)
  const { noteList, noteArchive, noteRestore, noteHide } = createNotesHandlers(deps)
  const {
    soulSnapshot, soulVersion, soulSave, soulAdoptProposal, soulIgnoreProposal, soulRollbackAction,
    ruleAdopt, ruleIgnore, ruleArchive, ruleRestore,
    profileSnapshot, profileSave,
    identitySnapshot, identitySave,
  } = createPersonaHandlers(deps)
  // 总览的工作区聚合复用「记忆」页签的选择器:传入同一实例,不复制一份实现。
  const { stats, overview, injections, flushNow, usageAction, usagePool, annotateInjection, clearInjectionFeedback, logAction } = createObserveHandlers({ ...deps, workspaces })
  const { embedTest, embedKeyStatus, embedKeySave, embedKeyClear } = createCredentialsHandlers(deps)
  // 模型组(2026-12-05):下拉的候选清单;只读,不写配置。
  const { llmModelsAction } = createLlmHandlers(deps)
  // 本地模型(P1):`models` 是轮询入口,下载/取消/校验是三个写动作;下载只回"已开始"。
  const { modelsAction, modelDownload, modelCancel, modelVerify } = createModelsHandlers(deps)
  // 本地推理内核(D19):`runtimeStatus` 是轮询入口,安装/移除是写动作;安装只回"已开始"。
  const { runtimeStatusAction, runtimeInstallAction, runtimeRemoveAction } = createRuntimeHandlers(deps)

  const route = {
    kind: 'exact',
    path: API_PATH,
    handler: async (req, res) => {
      if (!sameOriginJsonRequest(req)) {
        answer(res, 403, { ok: false, error: 'forbidden' })
        return
      }
      let payload
      const claimedAction = asText(req.headers['x-neural-mind-action'])
      const unbounded = UNBOUNDED_BODY_ACTIONS.has(claimedAction)
      try {
        payload = JSON.parse(await readBody(req, { unbounded }))
      } catch (error) {
        answer(res, 400, { ok: false, error: `invalid request body: ${reasonOf(error)}` })
        return
      }
      const action = payload !== null && typeof payload === 'object' ? asText(payload.action) : ''
      if (unbounded && action !== claimedAction) {
        answer(res, 400, { ok: false, error: 'invalid request body: action header mismatch' })
        return
      }
      try {
        switch (action) {
          case 'stats': answer(res, 200, stats()); return
          // R15b:手动整理(可选 sessionId);节流/状态在提炼器,API 只透传
          case 'flushNow': answer(res, 200, await flushNow(payload)); return
          // §16.8.2:手动跑一次整理(带 60 秒节流;两步确认由客户端做,服务端只做节流与状态)
          case 'curateNow': answer(res, 200, await curateNow()); return
          case 'overview': answer(res, 200, await overview()); return
          case 'injections': answer(res, 200, injections(payload)); return
          // P2:注入标注(有用/没用/撤销)与清空;feedback 未接线时动作如实回"未接线",注入日志照常
          case 'annotateInjection': answer(res, 200, await annotateInjection(payload)); return
          case 'clearInjectionFeedback': answer(res, 200, await clearInjectionFeedback()); return
          case 'usage': answer(res, 200, usageAction(payload)); return
          case 'pool': answer(res, 200, usagePool(payload)); return
          // 0.7.0:运行日志落地后的读取入口(路径 + 末尾 N 行;只读,不落正文)
          case 'log': answer(res, 200, logAction(payload)); return
          case 'list': answer(res, 200, list(payload)); return
          // 只读 L0 热缓冲列表(「刚说过的话」);不写表、不触发检索/提炼
          case 'hotList': answer(res, 200, hotList(payload)); return
          case 'detail': answer(res, 200, detail(payload)); return
          case 'search': answer(res, 200, await searchAction(payload)); return
          case 'recallPreview': answer(res, 200, await recallPreview(payload)); return
          // 工作区主题笔记 / L0 热缓冲的管理操作(归档、恢复、彻底隐藏、L0 来源展开)
          case 'archive': answer(res, 200, await archive(payload)); return
          case 'restore': answer(res, 200, await restore(payload)); return
          case 'hide': answer(res, 200, await hide(payload)); return
          case 'expandSource': answer(res, 200, await expandSource(payload)); return
          // 「关于用户」:全局主题笔记(含已归档,不含 hidden);变更走 ops 的同一套归档/恢复/硬遗忘
          case 'noteList': answer(res, 200, noteList(payload)); return
          case 'noteArchive': answer(res, 200, await noteArchive(payload)); return
          case 'noteRestore': answer(res, 200, await noteRestore(payload)); return
          case 'noteHide': answer(res, 200, await noteHide(payload)); return
          case 'audit': answer(res, 200, auditList(payload)); return
          case 'workspaces': answer(res, 200, workspaces()); return
          case 'soul': answer(res, 200, await soulSnapshot()); return
          case 'soulVersion': answer(res, 200, soulVersion(payload)); return
          case 'soulSave': answer(res, 200, await soulSave(payload)); return
          case 'soulAdoptProposal': answer(res, 200, await soulAdoptProposal(payload)); return
          case 'soulIgnoreProposal': answer(res, 200, await soulIgnoreProposal(payload)); return
          case 'soulRollback': answer(res, 200, await soulRollbackAction(payload)); return
          // §16.10.2 行为律法的采纳 / 忽略(记忆页「律法」页签;与记忆 confirm/reject 语义分开)
          case 'ruleAdopt': answer(res, 200, await ruleAdopt(payload)); return
          case 'ruleIgnore': answer(res, 200, await ruleIgnore(payload)); return
          // 已生效律法停用(active→archived) / 已归档律法重新成为候选(archived→staged,不直接生效)
          case 'ruleArchive': answer(res, 200, await ruleArchive(payload)); return
          case 'ruleRestore': answer(res, 200, await ruleRestore(payload)); return
          case 'profile': answer(res, 200, await profileSnapshot()); return
          case 'profileSave': answer(res, 200, await profileSave(payload)); return
          // §17 身份卡:快照(读文件 + 元信息)/ 保存(密钥/注入安全检查 + 原子写都在 lib/identity.js)
          case 'identity': answer(res, 200, await identitySnapshot()); return
          case 'identitySave': answer(res, 200, await identitySave(payload)); return
          case 'embedTest': answer(res, 200, await embedTest()); return
          case 'embedKeyStatus': answer(res, 200, await embedKeyStatus()); return
          case 'embedKeySave': answer(res, 200, await embedKeySave(payload)); return
          case 'embedKeyClear': answer(res, 200, await embedKeyClear()); return
          // 模型组(2026-12-05):提炼/概览下拉的候选清单(DSH 已配置的 provider 与模型)
          case 'llmModels': answer(res, 200, await llmModelsAction()); return
          // P1:本地模型清单 / 后台下载 / 取消 / 校验(下载不 await,进度靠 models 轮询)
          case 'models': answer(res, 200, await modelsAction()); return
          case 'modelDownload': answer(res, 200, modelDownload(payload)); return
          case 'modelCancel': answer(res, 200, modelCancel()); return
          case 'modelVerify': answer(res, 200, await modelVerify(payload)); return
          // D19:本地推理内核 状态 / 后台安装 / 移除(安装不 await,进度靠 runtimeStatus 轮询)
          case 'runtimeStatus': answer(res, 200, runtimeStatusAction()); return
          case 'runtimeInstall': answer(res, 200, runtimeInstallAction()); return
          case 'runtimeRemove': answer(res, 200, await runtimeRemoveAction()); return
          default: answer(res, 400, { ok: false, error: 'unknown action' })
        }
      } catch (error) {
        logger.info(`memory: api ${action} 失败: ${reasonOf(error)}`)
        answer(res, 500, { ok: false, error: reasonOf(error) })
      }
    },
  }

  // 一次性 ctx.get 会静默丢整条路由:宿主各 entry 是并发挂载的,启动期 webserver 可能还没 provide
  // (实测:存储故障那条启动路径更快,探测落空后 /neural-mind/api 整条 405)。晚到时用 ctx.inject 补注册。
  const webServer = ctx.get('webServer')
  if (webServer === undefined) {
    const fiber = ctx.inject(['webServer'], (scope) => { scope.webServer.register(route) })
    if (fiber === undefined) {
      process.stderr.write('[memory] webServer 缺席:/neural-mind/api 未注册(记忆页数据不可用,其余功能照常)\n')
      return () => {}
    }
    return () => { bestEffort(Promise.resolve(fiber?.dispose?.())) }
  }
  return webServer.register(route)
}
