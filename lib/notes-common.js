/**
 * 新版自动记忆的共享纯函数与小工具:纪要/笔记的文本构造、分块、嵌入、模型调用。
 * 本模块不持有调度状态;存储读写由 notes-capture / notes-curate 负责。
 */
import { pluginSource } from './compat.js'
import { resolveExtractRoute, resolveOverviewRoute } from './llmroute.js'
import { newId } from './util.js'

export const GLOBAL_SCOPE_ID = '__global__'
export const NOTE_BLOCK_ROLES = ['summary', 'detail', 'history', 'open']

export function normalizeBlocks(blocks) {
  const out = []
  for (const [index, raw] of (Array.isArray(blocks) ? blocks : []).entries()) {
    const text = typeof raw?.text === 'string' ? raw.text.trim() : ''
    if (text === '') continue
    const role = NOTE_BLOCK_ROLES.includes(raw?.role) ? raw.role : 'detail'
    out.push({ id: typeof raw?.id === 'string' && raw.id.trim() !== '' ? raw.id.trim() : `b${index + 1}`, role, text })
  }
  return out
}

/** 标题、范围、块统一拼成可读正文;存储与检索都只认这一份构造。 */
export function composeNoteContent({ title, scopeNote, blocks }) {
  const head = `【${String(title ?? '').trim()}】`
  const scope = String(scopeNote ?? '').trim()
  const body = (Array.isArray(blocks) ? blocks : []).map((b) => b.text).filter((t) => typeof t === 'string' && t.trim() !== '').join('\n')
  return [head, scope === '' ? '' : `范围：${scope}`, body].filter((s) => s !== '').join('\n')
}

/** 结构化分块:当前结论块带范围说明,其余块带标题上下文;元数据随向量保存。 */
export function noteChunks(note) {
  const title = String(note?.title ?? '').trim()
  const scopeNote = String(note?.scopeNote ?? '').trim()
  const blocks = Array.isArray(note?.blocks) && note.blocks.length > 0
    ? note.blocks
    : [{ id: 'b1', role: 'detail', text: String(note?.content ?? '') }]
  const chunks = []
  for (const block of blocks) {
    const text = typeof block?.text === 'string' ? block.text.trim() : ''
    if (text === '') continue
    const prefix = block.role === 'summary'
      ? `【${title}】${scopeNote === '' ? '' : `\n范围：${scopeNote}`}`
      : `【${title}】`
    chunks.push({ blockId: block.id, role: block.role, text: `${prefix}\n${text}` })
  }
  return chunks
}

export function noteVectorsUsable(record) {
  if (record?.kind !== 'note') return true
  if (record.hidden === true || record.status !== 'active') return false
  if (typeof record.vectorsRevision !== 'number' || record.vectorsRevision !== record.revision) return false
  if (record.vectors === undefined || record.vectors === null) return false
  return Object.values(record.vectors).some((group) => chunkGroupCovers(group, record))
}

/** 一个模型组的向量是否覆盖当前笔记所有非空块(按 blockId 计数):部分块失败不能冒充完整版本。 */
export function chunkGroupCovers(group, note) {
  const expected = noteChunks(note)
  if (expected.length === 0 || !Array.isArray(group?.chunks) || group.chunks.length === 0) return false
  const actual = new Map()
  for (const c of group.chunks) {
    if (typeof c?.blockId !== 'string') continue
    actual.set(c.blockId, (actual.get(c.blockId) ?? 0) + 1)
  }
  const need = new Map()
  for (const c of expected) need.set(c.blockId, (need.get(c.blockId) ?? 0) + 1)
  for (const [id, count] of need) {
    if ((actual.get(id) ?? 0) < count) return false
  }
  return true
}

/**
 * 用按块构造的文本调 embedder;返回 {vectors, revision}。失败/未配置返回空向量,调用方不得沿用旧向量。
 * 全局笔记按公开域路由(来源已保证非隐私),工作区笔记按自身工作区路由。
 */
export async function embedNoteChunks(embedder, note) {
  const vectors = {}
  if (embedder === undefined || embedder === null || note?.hidden === true || note?.status !== 'active') return vectors
  try {
    if (typeof embedder.available === 'function' && !(await embedder.available())) return vectors
    const routeId = note.scope === 'global' ? GLOBAL_SCOPE_ID : note.scopeId
    for (const chunk of noteChunks(note)) {
      const targets = await embedder.embedChunksFor(routeId, chunk.text)
      for (const target of Array.isArray(targets) ? targets : []) {
        if (typeof target?.model !== 'string' || target.model === '' || !Array.isArray(target.chunks)) continue
        const group = vectors[target.model] ?? { dim: 0, at: new Date().toISOString(), chunks: [] }
        for (const c of target.chunks) {
          if (!Array.isArray(c?.embedding) || typeof c?.text !== 'string') continue
          if (!group.dim) group.dim = c.embedding.length
          group.chunks.push({ text: c.text, embedding: c.embedding, blockId: chunk.blockId, role: chunk.role })
        }
        if (group.chunks.length > 0) vectors[target.model] = group
      }
    }
  } catch {
    // 嵌入失败按未生成向量处理;调用方会清空旧向量,由重嵌入兜底
    return {}
  }
  const out = {}
  for (const [model, group] of Object.entries(vectors)) {
    if (chunkGroupCovers(group, note)) out[model] = { ...group, at: new Date().toISOString() }
  }
  return out
}

function registeredProviders(ctx) {
  try {
    const list = ctx?.get?.('llm')?.listProviders?.()
    if (!Array.isArray(list)) return []
    return list.map((info) => info?.id).filter((id) => typeof id === 'string' && id !== '')
  } catch {
    // 读不到 provider 清单时按未注册处理,让路由解析走正常报错路径
    return []
  }
}

export function resolveNotesRoute({ ctx, cfg, kind, sessionId, turns }) {
  const configured = kind === 'curate' ? cfg?.llm?.overview : cfg?.llm?.extract
  const providers = typeof configured === 'string' && configured.trim() !== '' ? registeredProviders(ctx) : []
  if (kind === 'curate') {
    return resolveOverviewRoute({
      configured,
      providers,
      defaultSelection: ctx?.get?.('agentDefaultModel')?.currentSelection?.(),
    })
  }
  return resolveExtractRoute({
    configured,
    providers,
    sessionRoute: turns?.routeOf?.(sessionId),
    defaultSelection: ctx?.get?.('agentDefaultModel')?.currentSelection?.(),
  })
}

export class NotesModelError extends Error {
  constructor(message, { config = false, code = '' } = {}) {
    super(message)
    this.name = 'NotesModelError'
    this.configError = config
    if (code !== '') this.code = code
  }
}

export async function callNotesModel({ ctx, route, system, userPrompt, sessionId, signal, timeoutMs = 120_000 }) {
  if (route?.route === undefined) throw new NotesModelError('model-route-unavailable', { config: true })
  const llm = ctx?.get?.('llm')
  if (llm === undefined || llm === null || typeof llm.stream !== 'function') {
    throw new NotesModelError('model-unavailable', { config: true })
  }
  try {
    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    const combined = signal !== undefined && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([timeoutSignal, signal])
      : timeoutSignal
    const stream = llm.stream({
      provider: route.route.provider,
      model: route.route.model,
      system,
      messages: [{
        id: newId('msg'),
        role: 'user',
        content: [{ type: 'text', text: userPrompt }],
        source: pluginSource(),
      }],
      sessionId,
      signal: combined,
    })
    let text = ''
    let finish
    for await (const chunk of stream) {
      if (chunk?.type === 'text-delta') text += chunk.text
      else if (chunk?.type === 'finish') finish = chunk.reason
    }
    if (finish !== undefined && finish.kind !== 'stop') {
      const failure = finish.failure
      throw new NotesModelError(failure?.message ?? `llm finish: ${finish.kind}`, { code: failure?.code ?? '' })
    }
    if (text.trim() === '') throw new NotesModelError('llm-empty-output')
    return text
  } catch (error) {
    if (error instanceof NotesModelError) throw error
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new NotesModelError('llm-timeout')
    throw new NotesModelError(error?.message ?? String(error), { code: error?.code ?? '' })
  }
}

/** 谨慎解析模型 JSON;去掉可能的 Markdown 围栏,解析失败返回 null。 */
export function parseJsonObject(text) {
  if (typeof text !== 'string') return null
  let cleaned = text.trim()
  const fence = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fence !== null) cleaned = fence[1].trim()
  try {
    const value = JSON.parse(cleaned)
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    // 模型输出不是合法 JSON 属预期失败,由调用方按非法输出重试
    return null
  }
}

/** 文本清洗:纪要/笔记正文的注入/密钥闸沿用现有检测器。 */
export function noteGuardTexts(note) {
  return [note.title, note.scopeNote, ...note.blocks.map((b) => b.text)]
}
