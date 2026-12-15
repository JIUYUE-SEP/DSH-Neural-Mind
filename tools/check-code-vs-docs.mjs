#!/usr/bin/env node
/**
 * 代码 ↔ 文档 **静态文本约束**核对(§9 不做清单、§4.1/§4.4 常量、§5 闸门、§7 降级姿势)。
 *
 * 本工具只做源码文本/默认值的字面检查（某段代码在不在、某个字面量/默认值对不对），
 * **不证明运行时行为**：存在性/顺序类检查通过只说明“文本里找得到”，缺失性检查只说明
 * “文本里没搜到该写法”。运行时行为需另行用测试与 E2E 验证，不要把这 39 条当行为覆盖证明。
 *
 * 与 check-config-ledger 的分工:那个对 §10 配置账本(结构化,已挂进 npm test);
 * 这个对**静态文本约束**,靠源码文本证据,所以只做独立命令(`npm run check:conform`),不进 npm test。
 *
 * 为什么单独拿出来:今天的核对里 6 条"不符"全是假警报,而最典型的一类是
 * **代码里"提到禁令"的注释被当成违反**(「禁用 eventAt/snapshotEvents」本身就是合规证据)。
 * 所以这里先把注释剥掉再查,并给每条约束写明它查的是什么字面证据。
 *
 * 用法:`node tools/check-code-vs-docs.mjs` — 有不一致即退出码 1。
 */
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { Config } from '../lib/config.js'
import { resolveConfig } from '../lib/compat.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => fs.readFileSync(join(root, p), 'utf8')
/** 剥掉块注释与行注释:注释里"提到禁令"是合规证据,不该算违反。 */
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

// 递归收集(D1 拆分后 lib/client/ 也在纪律网内;键是相对 lib/ 的路径,顶层文件名不变)
const files = fs.readdirSync(join(root, 'lib'), { recursive: true }).filter((f) => f.endsWith('.js'))
const code = Object.fromEntries(files.map((f) => [f, stripComments(read('lib/' + f))]))
const raw = Object.fromEntries(files.map((f) => [f, read('lib/' + f)]))
const all = Object.values(code).join('\n')
// 注:readdirSync({recursive:true}) 在 Windows 上用反斜杠,按文件名取要兼容两种分隔符。
// 记忆页与客户端半按页签拆进子目录后,页签模块的动作断言按 basename 取(取不到 = 空串,正断言即红)。
const fileByBase = (base) => Object.entries(code).find(([key]) => key === base || key.endsWith('\\' + base) || key.endsWith('/' + base))?.[1] ?? ''

/**
 * 自检:下面的断言大量按**文件名**取内容(`raw['soul.js']` 之类)。文件被改名/移走时,
 * `code['search.js']` 是 undefined,而 `/intersect/i.test(undefined)` 会把 undefined 转成
 * 字符串 "undefined" 再匹配——**缺失性检查因此必然通过**(实测:把 lib/search.js 移走,
 * 那条照样打印"一致")。所以先钉住"被引用的文件都在",缺一个就直接退出码 2。
 */
const REFERENCED = ['soul.js', 'inject.js', 'sections.js', 'search.js', 'sidecar.js', 'api.js', 'util.js', 'config.js', 'extract.js', 'embed.js', 'index.js', 'provenance.js', 'ops.js', 'replay.js']
const absent = REFERENCED.filter((f) => raw[f] === undefined)
if (absent.length > 0) {
  process.stderr.write(`检查器自检失败:lib/ 里取不到这些被引用的文件 ${absent.join(', ')}——按文件名做的断言会退化成"必然通过"\n`)
  process.exit(2)
}
/**
 * 同一份自检的第二档(v1.27 工具拆分):按 **basename** 取证据的文件可能在子目录里
 * (`lib/tools/remember.js`),不能进上面的顶层名单——fileByBase 取不到时返回空串,
 * 正断言会红、缺失性断言会"必然通过",所以这里同样先钉住存在性。
 */
const REFERENCED_BASES = ['tools.js', 'remember.js', 'forget.js', 'recall.js', 'replay.js']
const absentBases = REFERENCED_BASES.filter((base) => fileByBase(base) === '')
if (absentBases.length > 0) {
  process.stderr.write(`检查器自检失败:lib/ 里取不到这些被引用的文件(按 basename)${absentBases.join(', ')}\n`)
  process.exit(2)
}
// 必须解包 volatile 引用:设置页可编辑字段在 0.2.0 的解析结果里是引用对象而不是值,
// 不解包则 cfg.<字段> 一律读成 "[object Object]",取值类断言全部假红。
const cfg = resolveConfig(Config['~standard'].validate(undefined).value)
const pkg = JSON.parse(read('package.json'))

const rows = []
/**
 * @param strength 仅作输出分类（内部沿用 '强'/'弱' 两个值，显示为「字面缺失/取值」「字面存在/顺序」）：
 *                 '强' = 缺失性/取值类字面检查；'弱' = 存在性/顺序类字面检查。
 */
/**
 * 字面检查类型自动判定（只是分类，不是证据强度）:
 *  - 「字面缺失/取值」:缺失性检查("代码里不该出现 X",找不到该写法)与取值类(直接读 schema 的默认值)。
 *  - 「字面存在/顺序」:存在性/顺序类——只证明"文本里有那段代码",不证明逻辑正确。
 */
const strengthOf = (claim) => (/不做|不用|不碰|不写|不引入|不物理删除|已无|默认值/.test(claim) ? '强' : '弱')
/**
 * strength 默认按 claim 关键词自动判,但关键词会判错方向:
 *  - `§4.4 SOUL 序位 410/420` 只能证明"源码里有这两个字面量 + 一行 import"(存在性),
 *    原先因为句里有"序位"被自动标成**强**——自评过高，现在显示为「字面存在/顺序」;
 *  - `§4.1 profilePollSeconds 默认 5` 是直接读 schema 取到的真值(取值类),句里写的是
 *    "默认 5"而不是"默认值",被自动标成**弱**——自评过低，现在同样归入「字面缺失/取值」。
 * 所以这里允许逐条显式覆盖,自动判定只兜底。
 */
const check = (claim, evidence, ok, detail = '', strength = null) => rows.push({ claim, evidence, ok, detail, strength: strength ?? strengthOf(claim) })

// ── §9 不做清单(剥注释后查"代码里真的没做")──────────────────────────────
check('§9-4 不碰 system-prompt/assemble waterfall', 'lib/ 里无该事件名', !/system-prompt\/assemble/.test(all))
check('§9-5 不用 ctx.systemPrompt.context()', 'lib/ 里无该调用', !/systemPrompt\.context\(/.test(all))
check('§9-6 不写会话日志', 'lib/ 里无 session.append', !/session\.append\(/.test(all))
check('§9-7 不碰弃用 API', 'eventAt/snapshotEvents/ownEvents 不在可执行代码里', !/\b(eventAt|snapshotEvents|ownEvents)\b/.test(all))
/**
 * 原来看的是 `Object.keys(pkg.dependencies)` 一个映射——把新依赖塞进 **devDependencies**
 * 就不受管(装进 profile 时不会装它,但仓库里从此多了一个安装/审计面,且写测试时容易顺手
 * 变成运行时依赖)。这里两个映射一起核,允许清单显式列明。
 */
const ALLOWED_DEPS = { dependencies: ['@deepseek-ai/schemastery', 'zod'], devDependencies: ['yaml'] }
for (const [field, allow] of Object.entries(ALLOWED_DEPS)) {
  const got = Object.keys(pkg[field] ?? {}).sort()
  check(`§9-2 不引入重依赖(${field})`, `${field} = ${got.join(', ')}`,
    got.join(',') === [...allow].sort().join(','), got.join(','))
}
// 2026-12-16 复审:唯一允许的物理删除是提炼落盘临界区里的 rollbackMemoryRecord ——
// 只回收"本次提炼刚写入、随即发现输入已被 hard forget / 隐藏区间覆盖"的新记录(内容来自
// 用户明确忘掉的对话,留 hidden 存档反而违背硬遗忘);其余任何地方都不许 memories.delete。
const withoutRollback = all.replace(/async function rollbackMemoryRecord\(id\) \{[\s\S]*?\n  \}/, '')
check('§9-9 记忆不物理删除', 'lib/ 里无 memories.delete(仅提炼落盘竞态回滚本次新建的 rollbackMemoryRecord 除外)',
  !/memories\.delete\(/.test(withoutRollback))
check('§9-23 不做路级交集', 'lib/search.js 可执行代码里无交集逻辑', !/intersect/i.test(code['search.js']))

// ── §4.4 SOUL:常量与写盘语义 ─────────────────────────────────────────────
check('§4.4 段名 memory:soul', "soul.js/sections.js 导出常量", /'memory:soul'/.test(raw['soul.js']) || /'memory:soul'/.test(raw['sections.js']))
// 注册器搬到 sections.js 后,序位常量与 import 的取文件名单同步迁移;断言语义不变。
check('§4.4 SOUL 序位 410 / 画像 420', 'soul.js 定义 410;sections.js 定义 420 且 import 410',
  /SOUL_SECTION_ORDER = 410/.test(raw['soul.js']) && /PROFILE_SECTION_ORDER = 420/.test(raw['sections.js']) && /import \{ SOUL_SECTION_ORDER \}/.test(raw['sections.js']), '', '弱')
check('§4.4 落盘 0600', 'soul.js 经 writeFileAtomic 写入(其实现带 mode 0o600)',
  /await writeFileAtomic\(target, fileText\)/.test(raw['soul.js']) && /mode = 0o600/.test(raw['util.js']))
check('§4.4 先写盘后更新镜像', 'writeFileAtomic 在 mirror.text = 之前',
  raw['soul.js'].indexOf('await writeFileAtomic') < raw['soul.js'].indexOf('mirror.text ='))
check('§4.4 手改探测用内容比对(非 mtime)', '变更检测是 `disk === prevRaw`(逐字);唯一的 mtime 用途是清理 .tmp- 孤儿的年龄判断',
  /if \(disk === prevRaw\) /.test(raw['soul.js'])
  && raw['soul.js'].split('\n').filter((l) => /mtimeMs/.test(l)).every((l) => /ORPHAN_MIN_AGE_MS|tooOld/.test(l)))
check('§4.4 日预算按 agent 当日现算', 'soul.js 有 dailyUsed + author === agent', /author === 'agent'/.test(raw['soul.js']))

// ── §5 闸门与边车 ────────────────────────────────────────────────────────
check('§5 闸门只作用于注入', "必须命中完整表达式 `gate.enabled === true && purpose === 'inject'`",
  /gate\.enabled === true && purpose === 'inject'/.test(code['search.js']))
check('§5 闸门:单路余弦下限(2026-11-24 纯向量)',
  'search.js 的闸门只按 soloCos 过滤 vectorHits,不再引用任何 BM25 原始分',
  /if \(gateWanted\) \{/.test(code['search.js'])
  && /gate\.soloCos/.test(code['search.js'])
  && !/bm25RawOf/.test(code['search.js'])
  && !/consensusBm25/.test(code['search.js']))
check('§5 纯向量单路:没有向量路就不召回、BM25 索引已移除(2026-11-24)',
  'search.js 有 vectorAvailable 早返回 + vectorReady 导出;不再 import Bm25Index/引用 tokenize;bm25.js 已删除',
  /if \(!\(await vectorAvailable\(\)\)\) return null/.test(code['search.js'])
  && /vectorReady: vectorAvailable/.test(code['search.js'])
  && !/Bm25Index/.test(code['search.js'])
  && !/\btokenize\b/.test(code['search.js'])
  && code['bm25.js'] === undefined)
check('§5 向量维度防呆:端点维度变化记账 + 检索跳过旧维向量(v1.13)',
  'embed.js 记 dim-mismatch 并暴露 noteDegraded;search.js 按 queryDim 跳过不符向量',
  /note\('dim-mismatch'\)/.test(code['embed.js'])
  && /noteDegraded/.test(code['embed.js'])
  && /queryDim/.test(code['search.js'])
  && /dimMismatch \+= 1/.test(code['search.js']))
check('§10 闸门参数默认值(2026-11-24 纯向量后 2 项)', JSON.stringify(cfg.relevanceGate),
  JSON.stringify(cfg.relevanceGate) === JSON.stringify({ enabled: true, soloCos: 0.55 }))
check('§3.2 长回合整理输入默认值(v1.21 R8a)', 'extractToolOutputMaxChars=8000 / hotBufferTurnMaxChars=32768 / extractMaxInputChars=65536',
  cfg.extractToolOutputMaxChars === 8000 && cfg.hotBufferTurnMaxChars === 32768 && cfg.extractMaxInputChars === 65536,
  `${cfg.extractToolOutputMaxChars}/${cfg.hotBufferTurnMaxChars}/${cfg.extractMaxInputChars}`)
check('§3.1 关掉提炼后的 L0 上限默认值(v1.23 R16)', 'hotBufferUndigestedTtlHours=168(0=关闭) / extractEnabled=true / 死信 TTL=48h',
  cfg.hotBufferUndigestedTtlHours === 168 && cfg.extractEnabled === true && cfg.hotBufferTtlHours === 48,
  `${cfg.hotBufferUndigestedTtlHours}/${cfg.extractEnabled}/${cfg.hotBufferTtlHours}`)
check('§4.2 来源三段判定(v1.24 R13b)', 'schema 有 unknown 来源 + confirmedByUser 可选字段;provenance 有角色/原话判定;tools 有 userQuote;index 有旧记录回填',
  /'unknown'/.test(raw['schema.js'])
  && /confirmedByUser/.test(raw['schema.js'])
  && /userQuoteMatches/.test(raw['provenance.js'])
  && /verifyUserQuote/.test(fileByBase('remember.js'))
  && /sourceRemapVersion/.test(raw['index.js']), '', '强')
check('§10 工作区范围与召回总开关默认值(v1.14)',
  `autoRecall=${cfg.autoRecall} disabledWorkspaces=${JSON.stringify(cfg.disabledWorkspaces)}`,
  cfg.autoRecall === true && Array.isArray(cfg.disabledWorkspaces) && cfg.disabledWorkspaces.length === 0, '', '强')
check('§4.2 openingDigest 默认关(v1.13)', String(cfg.openingDigest), cfg.openingDigest === false, '', '强')
check('§5 边车端口已听则不插手', 'sidecar.js 有 embed-sidecar-external', /embed-sidecar-external/.test(raw['sidecar.js']))
check('§5 边车靠 stdin EOF 收尸', 'watchdog 脚本用 cat 阻塞在 stdin', /cat > \/dev\/null/.test(raw['sidecar.js']))

// ── §4.1 画像单入口 + 轮询 ───────────────────────────────────────────────
check('§4.1 schema 里已无 profileText', 'Config 不暴露该键', !Object.keys(cfg).includes('profileText'))
check('§4.1 profilePollSeconds 默认 5', String(cfg.profilePollSeconds), cfg.profilePollSeconds === 5, '', '强')
check('§4.1 画像段只读内存镜像(装配期零 I/O)', 'sections.js 里 text 是 provider 读 mirror', /text: \((?:context)?\) => \([\s\S]{0,240}mirror\.text/.test(raw['sections.js']))
check('§4.1 写盘走原子替换(tmp + rename)', 'api/persona.js 经 writeFileAtomic(目标可经 resolveFileTarget 跟随符号链接);util.js 里 tmp + rename',
  /await writeFileAtomic\(/.test(fileByBase('persona.js')) && /await renameWithRetry\(tmp, path, retries\)/.test(raw['util.js']))

// ── §7 降级姿势 ─────────────────────────────────────────────────────────
check('§7 必需服务走 ctx.inject', "webServer/tools/systemPrompt/settings 都用 inject 接入",
  ["'webServer'", "'tools'", "'systemPrompt'", "'settings'"].every((n) => all.includes(`inject([${n}]`) || all.includes(`inject([${n},`)))
check('§7 可选服务走 ctx.get', 'credentials/llm/storageDomain 都走 get',
  ['credentials', 'llm', 'storageDomain'].every((n) => new RegExp(`get\\('${n}'\\)`).test(all)))

// ── 静默吞纪律(v1.9 收口)───────────────────────────────────────────────────
// 立这条的起因:32 处 `.catch(() => undefined)` 散在各文件,读代码时分不出"有意吞掉"还是
// "忘了处理"。现在收敛成 util.js 的 bestEffort(有名字、有纪律注释),并用两条机械检查守住。
const swallowFiles = files.filter((f) => f !== 'util.js' && !f.startsWith('client'))
const anonSwallow = swallowFiles.filter((f) => /\.catch\(\(\) => (undefined|\{\})\)/.test(code[f]))
check('静默吞一律走 bestEffort(主机侧无匿名 .catch(() => undefined/{}) )',
  'util.js 是 bestEffort 的实现处(豁免);其它文件出现匿名吞 = 纪律破口',
  anonSwallow.length === 0, anonSwallow.join(', '))

const bareNoReason = []
for (const f of files) {
  const lines = raw[f].split('\n')
  lines.forEach((line, i) => {
    if (!/\bcatch\s*\{/.test(stripComments(line))) return
    if (!lines.slice(i, i + 3).join('\n').includes('//')) bareNoReason.push(`${f}:${i + 1}`)
  })
}
check('裸 catch 就近写清理由(行内或随后两行内有注释)',
  '静默降级必须说明为什么;要留痕的走 fireAndForget(日志)或 audit(审计)',
  bareNoReason.length === 0, bareNoReason.join(', '))

// ── v1.15 记忆控制台(页面重设计)────────────────────────────────────────────
// 注入日志是记忆页"最近注入/为什么没注入"的数据源,纪律是只记元数据:
// 一旦把注入正文或用户查询写进去,页面就从诊断变成会话内容的旁路出口。
// 注:readdirSync({recursive:true}) 在 Windows 上用反斜杠,按文件名取要兼容两种分隔符。
const injectionLogCode = fileByBase('injectionlog.js')
check('§13 v1.15 注入日志不记注入正文/用户查询原文', 'injectionlog.js 只落白名单元数据(无 content/query 字段)',
  injectionLogCode !== '' && !/\bcontent\s*:/.test(injectionLogCode) && !/\bquery\s*:/.test(injectionLogCode), '', '强')
const shellCode = fileByBase('shell.js')
const tabIds = [...shellCode.matchAll(/\bid: "(overview|memories|recall|config|profile|identity|soul|rules|audit)"/g)].map((m) => m[1])
check('§13 v1.15 记忆页 9 页签 + 懒挂载', 'shell.js 的 TABS 恰为 9 项(§16 新增「律法」、§17 新增「身份」),面板由 visited 集合门控',
  new Set(tabIds).size === 9 && /visited\.has\(tab\.id\)/.test(shellCode), `tabs=${tabIds.join(',')}`)

// ── R15a 整理过程可见(v1.25)─────────────────────────────────────────────
// 只验"接线确实存在":stats 带 lastExtract/drops、失败写 extract-failed、总览健康检查真的读它。
// 行为正确性(失败原因/限频/丢弃计数)由 test/extract-visibility.test.mjs 守。
check('§3.2 整理过程可见(v1.25 R15a)', 'extract.js 有 lastExtract/drops/extract-failed;api/observe.js 的 stats 透出;总览健康检查读 lastExtract',
  /lastExtract/.test(code['extract.js'])
  && /extract-failed/.test(code['extract.js'])
  && /drops/.test(code['extract.js'])
  // 总览页签拆分后 stats 在 api/observe.js;按 basename 取,断言语义不变:观测模块确实透出整理状态。
  && /lastExtract/.test(fileByBase('observe.js'))
  // 客户端拆分后,健康检查在 overview-card.js 或 overview-health.js(纯判定模块)里;
  // 两边一起看,断言口径不变:总览确实读 lastExtract 并映射 ovCheckExtractFailed。
  && /lastExtract/.test(fileByBase('overview-card.js') + '\n' + fileByBase('overview-health.js'))
  && /ovCheckExtractFailed/.test(fileByBase('overview-card.js') + '\n' + fileByBase('overview-health.js')), '', '弱')

// ── R1a 记忆管理操作与来源追溯(v1.26)────────────────────────────────────
// 控制台与工具共用 lib/ops.js(同一套状态/级联/审计)与 lib/replay.js(来源展开/回放),
// 详情页真有按钮,"展开来源轮次"真接了接口。
// v1.27 结构重构后 expandOriginal 搬到 replay.js:断言按**取文件名单**跟着走,语义不变
// (状态变更仍在 ops.js、展开仍在唯一实现处;replay.js 已进上面的自检名单)。
const opsCode = raw['ops.js'] ?? fileByBase('ops.js')
const replayCode = raw['replay.js'] ?? fileByBase('replay.js')
check('§4.3 记忆管理操作与来源追溯(v1.26 R1a)', 'ops.js 有 archive/restore/setSensitive/hardForget;replay.js 有 expandOriginal;api.js 有 action 分发;api/memories.js 有来源字段;browse-card 有按钮;tools 复用 ops',
  ['archive', 'restore', 'setSensitive', 'hardForget']
    .every((name) => new RegExp(`function ${name}\\(`).test(opsCode))
  && /function expandOriginal\(/.test(replayCode)
  && /case 'archive'/.test(fileByBase('api.js'))
  && /case 'expandSource'/.test(fileByBase('api.js'))
  // 来源追溯字段(sessionId)随「记忆」页签搬进 api/memories.js(detail / expandSource 真在用);
  // 路由壳仍钉 case 字面量,来源字段钉处理模块——比原来"整文件里出现即可"更严,不放宽。
  && /sessionId/.test(fileByBase('memories.js'))
  // 客户端拆分后,详情页按钮在 browse-card.js(列表)或 browse-detail.js(详情视图)里;
  // 两边一起看,断言口径不变:归档/展开来源的按钮真的存在且接到对应 action。
  && /data-action": "memory-archive"/.test(fileByBase('browse-card.js') + '\n' + fileByBase('browse-detail.js'))
  && /data-action": "memory-expand"/.test(fileByBase('browse-card.js') + '\n' + fileByBase('browse-detail.js'))
  && /ops\.hardForget\(/.test(fileByBase('forget.js')), '', '弱')

// ── README 事实 ─────────────────────────────────────────────────────────
/**
 * 原文这条叫"README 评估工具清单 == tools/ 实际",但它只验了 6 个指定文件名在 tools/ 下存在
 * ——`readme` 那个变量读了 README 却**全文没用过**,所以 README 里少写/多写工具永远不红。
 * 现在做成真的双向对号:tools/ 下每个 .mjs 都要在 README 出现,README 里提到的 tools/*.mjs
 * 也要真存在(拼错的引用同样是文档缺陷)。
 */
const toolsDir = fs.readdirSync(join(root, 'tools'))
const actualTools = toolsDir.filter((f) => f.endsWith('.mjs')).map((f) => f.replace(/\.mjs$/, ''))
const readme = read('README.md')
const mentioned = [...new Set([...readme.matchAll(/tools\/([a-z0-9-]+)\.mjs/g)].map((m) => m[1]))]
const undocumented = actualTools.filter((t) => !mentioned.includes(t))
const phantom = mentioned.filter((t) => !actualTools.includes(t))
check('README 评估工具清单 == tools/ 实际(双向)',
  `tools/ 实际 ${actualTools.length} 个,README 提到 ${mentioned.length} 个`,
  undocumented.length === 0 && phantom.length === 0,
  [undocumented.length ? `README 漏写: ${undocumented.join(', ')}` : '', phantom.length ? `README 引用了不存在的: ${phantom.join(', ')}` : ''].filter(Boolean).join(' / '))

const bad = rows.filter((r) => !r.ok)
// 自检:这个脚本自己也被一次坏编辑在文件尾留下过死代码(22cc1f5),而语法仍合法、照常输出"零不一致"。
// 所以先验证 rows 形状再下结论——门禁自己也要能被检查。
if (rows.length === 0 || !rows.every((r) => r.strength === '强' || r.strength === '弱')) {
  console.error('检查器自检失败:rows 形状异常(应为非空,且每条都带强/弱标注)')
  process.exit(2)
}
const kindOf = (s) => (s === '强' ? '字面缺失/取值' : '字面存在/顺序')
for (const r of rows) console.log(`${r.ok ? '满足' : '**未满足**'} [${kindOf(r.strength)}] ${r.claim}   ← ${r.evidence}${r.detail ? '  [' + r.detail + ']' : ''}`)
const strong = rows.filter((r) => r.strength === '强').length
console.log(`\n静态文本约束:字面缺失/取值 ${strong} 条 · 字面存在/顺序 ${rows.length - strong} 条。两类都只证明源码文本/默认值满足给定字面条件，**不证明运行时行为**；运行时行为需另行用测试/E2E 验证。`)
console.log(`\n共 ${rows.length} 条静态文本约束，未满足 ${bad.length} 条`)
process.exit(bad.length === 0 ? 0 : 1)
