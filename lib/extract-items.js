/**
 * 提炼产物清洗(§16.6):新形态的产物是"事件"——`{ topic, content, points, pendings, ruleHints }`,
 * 不再是原子事实 / lesson / episode。
 *
 * 从 `lib/extract.js` 拆出(2026-11-19 结构重构,§16 改事件形态):只依赖 `{ cfg, audit }` 与
 * text / provenance 叶子模块,不碰 store / search / 调度。锚路径卫生 `isAnchorSafe` 也在这里,
 * 由 `lib/extract.js` 门面继续转出(`test/pipeline-anchor-soul.test.mjs` 直接 import)。
 *
 * §16 起删掉的清洗逻辑(照设计 §16.6):
 *  - 旧的时间语义 / 有效期 / 配额豁免字段:字段本身已从 schema 删除(B4=b);
 *  - 配额(`importance≥8` / pattern 占比):配额与 pattern 都退役,失去对象;
 *  - 低置信、注入、密钥三道闸保留,作用对象换成事件正文与它的 points / pendings / ruleHints。
 */
import { isAbsolute } from 'node:path'
import { resolveExtractedSource } from './provenance.js'
import { detectInjection, detectSecret, looksImperative } from './text.js'
import { charCount, nowIso, truncatePlain } from './util.js'

/** §16.3.3:一条 `content` 最多 120 字。解析侧常量,**不做配置项**(配置化只会让人把它调大)。 */
export const EVENT_CONTENT_MAX = 120

/**
 * §16.5.1:第一轮最多写 2 条事件。解析侧常量,**不做配置项**——配置化只会让人把它调大,
 * 回到"一批产 N 条"的老毛病。第 3 条及以后由 `lib/extract.js` 触发第二轮补炼。
 */
export const EVENT_MAX_PER_BATCH = 2

/** §16.5.1:第二轮最多写 1 条;两轮合计上限 3。 */
export const EVENT_MAX_PER_ROUND2 = 1
export const EVENT_TOTAL_MAX = EVENT_MAX_PER_BATCH + EVENT_MAX_PER_ROUND2

/** §16.5.1 / §16.6:每条事件的 points 最多 3 条。 */
export const EVENT_POINTS_MAX = 3

/**
 * 锚路径卫生(§4.2 核验只认锚根内的普通文件):只收相对路径,拒绝绝对路径(含 `C:\`)、
 * `..` 逃逸与以分隔符结尾的目录形态——目录 mtime 是"目录项变了",不是文件内容变化,
 * 拿它做核验会永久误标"待核实"。
 */
export const isAnchorSafe = (p) => !isAbsolute(p)
  && !/^[A-Za-z]:[\\/]/.test(p)
  && !p.split(/[\\/]/).includes('..')
  && !/[\\/]$/.test(p)

/** 按"字"截断(字素),结果长度严格 ≤ max;超长截断而不是丢弃(§16.3.3)。 */
function capText(text, max = EVENT_CONTENT_MAX) {
  if (charCount(text) <= max) return text
  // truncatePlain 会补一个省略号,所以正文只留 max-1 个字素,保证总长 ≤ max。
  return truncatePlain(text, max - 1)
}

export function createItemFilter({ cfg, audit }) {
  /**
   * 清洗 points(§16.6):只收 `{ text, filePaths? }`;路径只收相对路径、目录形态拒掉;
   * 最多 3 条。字符串形态的旧输出兼容成 `{ text }`(只为不炸,不写进 prompt 契约)。
   */
  function cleanPoints(rawPoints) {
    if (!Array.isArray(rawPoints)) return []
    const out = []
    for (const raw of rawPoints) {
      const text = typeof raw === 'string'
        ? raw.trim()
        : (typeof raw?.text === 'string' ? raw.text.trim() : '')
      if (text === '') continue
      const filePaths = Array.isArray(raw?.filePaths)
        ? [...new Set(raw.filePaths
          .filter((p) => typeof p === 'string' && p.trim() !== '')
          .map((p) => p.trim())
          .filter((p) => isAnchorSafe(p)))]
        : []
      out.push({
        text,
        ...(filePaths.length > 0 ? { filePaths } : {}),
      })
      if (out.length >= EVENT_POINTS_MAX) break
    }
    return out
  }

  /** pendings / ruleHints:一句话一条,去空、去重、按事件正文同口径截到 120 字。 */
  function cleanTextList(raw, max = EVENT_CONTENT_MAX) {
    if (!Array.isArray(raw)) return []
    const out = []
    for (const value of raw) {
      const text = typeof value === 'string' ? value.trim() : ''
      if (text === '') continue
      const capped = capText(text, max)
      if (!out.includes(capped)) out.push(capped)
    }
    return out
  }

  /**
   * @param rawEvents 模型返回的 `events` 数组(每项是原始 JSON,未清洗)
   * @param sessionId 审计归属
   * @param batchRole R13b:本批原文的说话角色(user/assistant)——来源按它判定,不采信模型自报。
   * @returns `{ kept, rejected: { lowConfidence, injection, secret, noTopic } }`。
   *   confidence≤0.5 整条丢弃;注入特征命中整条拒收并审计;密钥形态整条拒收并审计;
   *   没给 topic 的整条丢弃并计数(§16.5.1:没有归堆键的事件既不能聚合,也不能判未决)。
   */
  async function cleanEvents(rawEvents, sessionId, batchRole) {
    const kept = []
    const rejected = { lowConfidence: 0, injection: 0, secret: 0, noTopic: 0 }
    for (const raw of rawEvents) {
      // 归堆键先查:没 topic 的事件不能聚合、不能判未决,留着也没用(§16.5.1)。
      const topic = typeof raw?.topic === 'string' ? raw.topic.trim() : ''
      if (topic === '') { rejected.noTopic += 1; continue }
      const rawContent = typeof raw?.content === 'string' ? raw.content.trim() : ''
      if (rawContent === '') { rejected.lowConfidence += 1; continue } // 空内容 = 没达到落盘门槛
      const content = capText(rawContent)
      const points = cleanPoints(raw.points)
      const pendings = cleanTextList(raw.pendings)
      const ruleHints = cleanTextList(raw.ruleHints)
      // 记录的 filePaths = 所有 points 路径的并集(§16.6 路径形态),按出现顺序去重。
      const filePaths = [...new Set(points.flatMap((point) => point.filePaths ?? []))]

      let confidence = typeof raw.confidence === 'number' ? Math.min(1, Math.max(0, raw.confidence)) : 0.6
      // R13b:user/assistant 轴由原文角色决定;code/tool/quote 是内容分类,保留模型声明。
      const source = resolveExtractedSource(raw.source, batchRole)
      // 代码/配置值类无锚上限 0.7(§16.6 "代码无锚")。办公产物锚规则只写在 prompt 里:
      // 办公事实的来源仍是 user/assistant/tool,解析侧没有可判定的类别;按扩展名硬判会把
      // "把报告导成了 PDF"这类正常对话一起压分,故不做 enforcement。
      if (source === 'code' && filePaths.length === 0) confidence = Math.min(confidence, 0.7)
      if (confidence <= 0.5) { rejected.lowConfidence += 1; continue } // ≤0.5 不落盘(§1)

      // §16.6:夹带指令 / 密钥形态对 content 与它的 points / pendings / ruleHints 都扫一遍,
      // 命中即整条拒收(挂在这条事件下的东西一起不要,不给"半条横幅"留口子)。
      const scans = [
        ['content', content],
        ...points.map((point) => ['points', point.text]),
        ...pendings.map((text) => ['pendings', text]),
        ...ruleHints.map((text) => ['ruleHints', text]),
      ]
      if (cfg.injectionGuard.enabled) {
        let hitField
        let hit = null
        for (const [field, text] of scans) {
          const found = detectInjection(text, cfg.injectionGuard.extraPatterns)
          // 高置信祈使检测:专治 confidence≥0.95 的指令伪装(§3.4),只对事件正文生效。
          if (found !== null || (field === 'content' && confidence >= 0.95 && looksImperative(text))) {
            hit = found ?? 'imperative-high-confidence'
            hitField = field
            break
          }
        }
        if (hit !== null) {
          rejected.injection += 1
          await audit.write('injection-rejected', `提炼产物(${hitField})命中 ${hit}: ${truncatePlain(content, 120)}`, sessionId)
          continue
        }
      }
      let secretHit = null
      let secretField
      for (const [field, text] of scans) {
        const found = detectSecret(text)
        if (found !== null) { secretHit = found; secretField = field; break }
      }
      if (secretHit !== null) {
        rejected.secret += 1
        await audit.write('secret-refused', `密钥形态(${secretHit})拒绝落盘(${secretField})`, sessionId)
        continue
      }

      const basis = typeof raw.basis === 'string' ? raw.basis.trim() : ''
      kept.push({
        topic,
        content,
        importance: Math.min(10, Math.max(1, Math.round(typeof raw.importance === 'number' ? raw.importance : 5))),
        confidence,
        ...(basis !== '' ? { basis } : {}),
        points,
        pendings,
        ruleHints,
        filePaths,
        source,
        eventTime: typeof raw.eventTime === 'string' && !Number.isNaN(Date.parse(raw.eventTime)) ? raw.eventTime : nowIso(),
        // sensitive 字段保留兼容(旧模型可能仍返回);默认配置下它不参与跨域拦截。
        ...(raw.sensitive === true ? { sensitive: true } : {}),
      })
    }
    return { kept, rejected }
  }

  return { cleanEvents }
}
