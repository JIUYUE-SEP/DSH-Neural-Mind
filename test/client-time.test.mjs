/**
 * 时间显示必须走**本地时区**回归(P0)。
 *
 * 历史缺陷:`nowIso()` 产的是 UTC 串,审计行与 SOUL 版本历史却直接按字符串切片
 * (`slice(5, …)` / `replace("T", " ")`)当本地时间显示。UTC+8 下本地
 * 11-27 00:30 被显示成 11-26 16:30——非 UTC 用户 100% 看到错一天的时间。
 *
 * 断言口径(不拿被测代码自己的输出当期望):
 *  1. 把测试进程时区钉成 UTC+8(`Asia/Shanghai`),并断言 `getTimezoneOffset() === -480`
 *     ——机器不吃 TZ 时用例当场红,而不是退化成"在零时区恒绿";
 *  2. 期望值用 `new Date(ts)` 的本地字段拼出来;
 *  3. 显式断言"结果 ≠ UTC 切片"——夹具时间必须跨日,否则这条用例证明不了什么。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHarness, makeFetchRouter, collectText, collectByProp } from './helpers-client.mjs'
import {
	initRuntime, fmtDateTime, fmtShortTime, fmtShortTimeSec, fmtAgo, fmtCount, setRuntimeLocale,
} from '../lib/client/runtime.js'
import { AuditCard } from '../lib/client/audit-card.js'
import { SoulCard } from '../lib/client/soul-card.js'
import { zh as baseZh, en as baseEn } from '../lib/client/i18n/base.js'

/** UTC 11-26 16:30:45 = 本地(UTC+8)11-27 00:30:45:跨日,UTC 切片必错。 */
const CROSS_DAY = '2026-11-26T16:30:45.000Z'
/** 旧实现(直接切片)在 UTC+8 下会显示成的值。 */
const UTC_SLICE_SHORT = '11-26 16:30'
const UTC_SLICE_SEC = '11-26 16:30:45'

const pad2 = (n) => String(n).padStart(2, '0')

/** 用 `new Date(iso)` 的本地字段拼期望值,不复用被测函数。 */
function localStamp(iso, { seconds = false, withYear = false } = {}) {
	const at = new Date(iso)
	const head = withYear
		? `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`
		: `${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`
	const tail = `${pad2(at.getHours())}:${pad2(at.getMinutes())}`
	return `${head} ${seconds ? `${tail}:${pad2(at.getSeconds())}` : tail}`
}

/** 在固定时区下跑 fn,结束后还原(用例内的 Date 才按 UTC+8 解释)。 */
async function withTz(tz, fn) {
	const previous = process.env.TZ
	process.env.TZ = tz
	try {
		return await fn()
	} finally {
		if (previous === undefined) delete process.env.TZ
		else process.env.TZ = previous
	}
}

test('时间格式化:本地字段,不是 UTC 切片(UTC+8 跨日)', () => withTz('Asia/Shanghai', () => {
	assert.equal(new Date(CROSS_DAY).getTimezoneOffset(), -480, '本用例要求进程按 UTC+8 解析时间')
	assert.notEqual(localStamp(CROSS_DAY), UTC_SLICE_SHORT, '夹具必须跨日,否则下面两条"≠ UTC 切片"证明不了什么')

	assert.equal(fmtShortTime(CROSS_DAY), localStamp(CROSS_DAY), 'MM-DD HH:mm 用本地字段')
	assert.equal(fmtShortTimeSec(CROSS_DAY), localStamp(CROSS_DAY, { seconds: true }), '审计秒级格式用本地字段')
	assert.equal(fmtDateTime(CROSS_DAY), localStamp(CROSS_DAY, { withYear: true }), '完整格式用本地字段')

	assert.notEqual(fmtShortTime(CROSS_DAY), UTC_SLICE_SHORT, '不得是 UTC 日历日')
	assert.notEqual(fmtShortTimeSec(CROSS_DAY), UTC_SLICE_SEC, '不得是 UTC 日历日')
	assert.notEqual(fmtDateTime(CROSS_DAY), '2026-11-26 16:30', '不得是 UTC 日历日')
}))

test('时间格式化:坏值不猜(短格式给 —;完整格式保留原值)', () => {
	assert.equal(fmtShortTime(''), '—')
	assert.equal(fmtShortTime(undefined), '—')
	assert.equal(fmtShortTime('not-a-date'), '—')
	assert.equal(fmtShortTimeSec('not-a-date'), '—')
	assert.equal(fmtDateTime(null), '—')
	assert.equal(fmtDateTime('not-a-date'), 'not-a-date', '完整格式对坏值原样透出,不编造时间')
})

/** 用某份词典做 t(带 {name} 插值),断言的是"渲染出来的话"而不是 key。 */
function translate(dict) {
	return (key, vars) => {
		let text = dict[key] ?? key
		for (const [name, value] of Object.entries(vars ?? {})) text = text.replaceAll(`{${name}}`, String(value))
		return text
	}
}

test('相对时间:措辞走词典,英文界面不出现中文单位', () => {
	const now = Date.parse('2026-11-27T12:00:00.000Z')
	const at = (ms) => new Date(now - ms).toISOString()
	assert.equal(fmtAgo(at(2_000), translate(baseZh), now), '刚刚')
	assert.equal(fmtAgo(at(2_000), translate(baseEn), now), 'just now')
	assert.equal(fmtAgo(at(5 * 60_000), translate(baseZh), now), '5 分钟前')
	assert.equal(fmtAgo(at(5 * 60_000), translate(baseEn), now), '5 min ago')
	assert.equal(fmtAgo(at(3 * 3_600_000), translate(baseEn), now), '3 h ago')
	assert.equal(fmtAgo(at(2 * 86_400_000), translate(baseEn), now), '2 d ago')
	assert.equal(fmtAgo('not-a-date', translate(baseEn), now), '—', '坏值不猜')
})

test('计数缩写:中文 万/亿、英文 K/M,量级阈值也随语言变', () => {
	try {
		setRuntimeLocale('zh-CN')
		assert.equal(fmtCount(9_999), '9999', '不足一万不缩写')
		assert.equal(fmtCount(12_000), '1.2万')
		assert.equal(fmtCount(120_000_000), '1.2亿')
		setRuntimeLocale('en-US')
		// 旧实现不判语言:英文界面这里会是 1.2万 / 12000.0万。
		assert.equal(fmtCount(999), '999', '不足一千不缩写')
		assert.equal(fmtCount(12_000), '12K', '英文按 1 000 进位')
		assert.equal(fmtCount(1_500_000), '1.5M')
		assert.equal(fmtCount(120_000_000), '120M')
		setRuntimeLocale('')
		assert.equal(fmtCount(12_000), '1.2万', '语言未知时按中文处理')
	} finally {
		setRuntimeLocale('')
	}
})

test('审计行:按本地时间显示到秒,不是 UTC 切片', () => withTz('Asia/Shanghai', async () => {
	const harness = createHarness()
	initRuntime(harness.react)
	const router = makeFetchRouter({
		audit: { ok: true, rows: [{ id: 'a-local', ts: CROSS_DAY, kind: 'staging-confirmed', detail: '跨日时间' }] },
	})
	const previousFetch = globalThis.fetch
	globalThis.fetch = router.fetch
	try {
		harness.mount(() => harness.react.createElement(AuditCard, { t: (key) => key, refreshKey: 0 }))
		const tree = await harness.settle()
		const cells = collectByProp(tree, 'className').filter((node) => node.props.className === 'au-ts')
		assert.equal(cells.length, 1, '一条审计记录一个时间格')
		const shown = collectText(cells[0]).join('')
		assert.equal(shown, localStamp(CROSS_DAY, { seconds: true }), '时间格 = 本地 月-日 时:分:秒')
		assert.notEqual(shown, UTC_SLICE_SEC, '不得把 UTC 串切片当本地时间')
		assert.equal(cells[0].props.title, CROSS_DAY, '完整 ISO 仍留在 title')
	} finally {
		globalThis.fetch = previousFetch
	}
}))

test('SOUL 版本历史:按本地时间显示,不是 UTC 切片', () => withTz('Asia/Shanghai', async () => {
	const harness = createHarness()
	initRuntime(harness.react)
	const form = {
		subscribe: () => () => {},
		getSnapshot: () => ({ status: 'ready', value: {}, user: {}, revision: 1, writable: true }),
		mutate: () => Promise.resolve(true),
	}
	const soul = {
		ok: true,
		path: 'C:/Users/x/SOUL.md',
		content: '示例人格\n',
		chars: 5,
		maxChars: 2000,
		enabled: true,
		selfEditEnabled: true,
		dailyUsed: 0,
		dailyBudget: 5,
		persisted: true,
		lastVersion: { ts: CROSS_DAY, author: 'agent' },
		history: [{ id: 'soul_v1', ts: CROSS_DAY, author: 'agent', reason: '跨日', before: 0, after: 5 }],
		proposals: [],
	}
	const router = makeFetchRouter({ soul })
	const previousFetch = globalThis.fetch
	globalThis.fetch = router.fetch
	try {
		harness.mount(() => harness.react.createElement(SoulCard, { form, t: (key) => key }))
		const tree = await harness.settle()
		const when = collectByProp(tree, 'className').filter((node) => node.props.className === 'when')
		assert.equal(when.length, 1, '版本历史行有时间标签')
		const shown = collectText(when[0]).join('')
		assert.equal(shown, localStamp(CROSS_DAY), '版本时间 = 本地 月-日 时:分')
		assert.notEqual(shown, UTC_SLICE_SHORT, '不得把 UTC 串切片当本地时间')

		// 元信息行「最后一版」走同一个格式化函数,同样不能漏
		const meta = collectByProp(tree, 'className').find((node) => node.props.className === 'mem-soul-meta soul-meta')
		assert.ok(meta !== undefined, '有元信息行')
		const metaText = collectText(meta).join(' ')
		assert.ok(metaText.includes(localStamp(CROSS_DAY)), `最后一版时间应为本地时间:${metaText}`)
		assert.ok(!metaText.includes(UTC_SLICE_SHORT), `不得出现 UTC 切片:${metaText}`)
	} finally {
		globalThis.fetch = previousFetch
	}
}))
