/**
 * 总览面板(v1.15 记忆控制台首屏)。
 *
 * 一屏回答四个问题:记忆在工作吗(状态条 + 状态自检)、存了多少(KPI)、
 * 最近注入了什么 / 为什么没注入(最近注入 + 原因人话映射)、留下过什么痕迹
 * (记忆构成 + 最近审计)。
 *
 * 数据全部来自外壳统一下发的 `overview`({ data, error, loading, reload });
 * 页头「刷新」由外壳自增 refreshKey 并重新拉取,新数据经 props 进来后自然重渲染。
 * 例外只有 R15b 的「立即整理」:它是一次用户显式确认的写操作,由 `FlushNowControl`
 * 自己持有确认/反馈状态并 POST `flushNow`——不把动作混进 overview 的只读数据流。
 *
 * 文案原则:诚实(内存态要明说重启失忆)、不吓人(降级不是错误)、口语化。
 */
import { react, api, fmtCount, fmtClock, fmtShortTime } from "./runtime.js";
import { Card, Stat, StatGrid, Badge, Banner, Empty, Skeleton, Bar, Icon } from "./components.js";
import {
	MODE_META, num, shortId, fmtScore, shortWorkspace, reasonText, healthItems, HealthSummaryLine, HealthCard,
} from "./overview-health.js";

// ── 健康状态 / 注入原因(HealthSummaryLine、HealthCard、healthItems、num、reasonText…)──
// 已移到 overview-health.js:总览卡与注入/用量卡共用的纯判定与纯展示。


const INJECT_LIMIT = 8;
const AUDIT_LIMIT = 6;
/** 展开后每条摘要的展示上限(服务端已按 160 截;客户端再兜一次,防旧响应/脏数据)。 */
const EXCERPT_MAX = 160;



/** KPI 网格:长期记忆 / 热缓冲 / 提炼队列 / 向量覆盖 / 本次运行注入 / 工作区。 */
function Kpis({ t, data }) {
	const { h } = react;
	const stats = data.stats ?? {};
	const embedded = data.embedded ?? {};
	const embedding = data.embedding ?? {};
	const injection = data.injection ?? {};
	const counts = injection.counts ?? {};
	const workspaces = data.workspaces ?? {};

	const memoryTotal = num(stats.active) + num(stats.staged) + num(stats.archived);
	const hotUndigested = num(stats.hotUndigested);
	const dead = num(stats.outboxDead);

	// 向量覆盖:关掉时显示「未启用」而不是 0/0,避免看起来像故障。
	let embeddedValue;
	let embeddedSub;
	let embeddedTone;
	if (embedding.enabled !== true) {
		embeddedValue = t("ovKpiEmbeddedOff");
		embeddedSub = t("ovKpiEmbeddedHint");
		embeddedTone = "muted";
	} else {
		const records = num(embedded.records);
		const total = num(embedded.total);
		embeddedValue = total > 0 ? records + "/" + total : "—";
		embeddedSub = total > 0
			? [embedded.model, embedded.dimension ? embedded.dimension + "d" : ""]
				.filter((value) => value !== undefined && value !== null && value !== "").join(" · ")
			: t("ovKpiEmbeddedEmpty");
		embeddedTone = embedding.available === true ? undefined : "warn";
	}

	const cells = [
		h(Stat, {
			key: "memory",
			label: t("ovKpiLongTerm"),
			value: fmtCount(memoryTotal),
			sub: t("ovKpiLongTermSub", { active: num(stats.active), staged: num(stats.staged), archived: num(stats.archived) }),
		}),
		h(Stat, {
			key: "hot",
			label: t("ovKpiHot"),
			value: fmtCount(stats.hotTotal),
			sub: hotUndigested > 0 ? t("ovKpiHotSub", { n: hotUndigested }) : t("ovKpiHotClean"),
		}),
		h(Stat, {
			key: "outbox",
			label: t("ovKpiOutbox"),
			value: fmtCount(stats.outboxPending),
			sub: t("ovKpiOutboxSub", { pending: num(stats.outboxPending), dead: num(stats.outboxDead) }),
			tone: dead > 0 ? "warn" : undefined,
		}),
		h(Stat, {
			key: "vector",
			label: t("ovKpiEmbedded"),
			value: embeddedValue,
			sub: embeddedSub,
			tone: embeddedTone,
		}),
		h(Stat, {
			key: "injection",
			label: t("ovKpiInjection"),
			value: fmtCount(counts.inject),
			sub: t("ovKpiInjectionSub", { chars: fmtCount(counts.chars), records: fmtCount(counts.records) }),
		}),
		h(Stat, {
			key: "workspaces",
			label: t("ovKpiWorkspaces"),
			value: fmtCount(workspaces.total),
			sub: t("ovKpiWorkspacesSub", { enabled: num(workspaces.enabled), disabled: num(workspaces.disabled) }),
		}),
	];

	return h("div", { className: "ov-kpi" }, h(StatGrid, { children: cells }));
}


/**
 * R15b:立即整理。两步确认——第一次点击只把按钮换成确认/取消,发请求前必须再点一次;
 * 提示明确写"会消耗一次模型调用"。结果四种由宿主返回(scheduled / throttled / empty /
 * unavailable),前端只做文案映射,不再自己判断节流。
 */
function FlushNowControl({ t }) {
	const { h, useState } = react;
	const [stage, setStage] = useState("idle");
	const [feedback, setFeedback] = useState(null);

	const run = () => {
		setStage("busy");
		setFeedback(null);
		api("flushNow")
			.then((result) => {
				const status = result?.status;
				if (status === "scheduled") {
					setFeedback({ tone: "ok", text: t("ovFlushScheduled", { n: num(result.sessions) }) });
				} else if (status === "throttled") {
					const ms = num(result.retryInMs);
					const seconds = ms > 0 ? Math.max(1, Math.ceil(ms / 1000)) : 60;
					setFeedback({ tone: "info", text: t("ovFlushThrottled", { s: seconds }) });
				} else if (status === "empty") {
					setFeedback({ tone: "info", text: t("ovFlushEmpty") });
				} else {
					setFeedback({ tone: "warn", text: t("ovFlushUnavailable") });
				}
			})
			.catch((error) => {
				setFeedback({ tone: "error", text: t("ovFlushFailed", { reason: String(error?.message ?? error) }) });
			})
			.finally(() => setStage("idle"));
	};

	if (stage === "confirm") {
		return h("div", { className: "ov-flush", "data-flush-stage": "confirm" }, [
			h("span", { key: "hint", className: "ov-flush-hint" }, t("ovFlushConfirmHint")),
			h("button", {
				key: "ok",
				type: "button",
				className: "mem-btn mem-btn-sm mem-btn-primary",
				"data-action": "flush-now-confirm",
				onClick: run,
			}, t("ovFlushConfirm")),
			h("button", {
				key: "cancel",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "flush-now-cancel",
				onClick: () => setStage("idle"),
			}, t("commonCancel")),
		]);
	}

	return h("div", { className: "ov-flush", "data-flush-stage": stage }, [
		h("button", {
			key: "trigger",
			type: "button",
			className: "mem-btn mem-btn-sm",
			"data-action": "flush-now",
			disabled: stage === "busy",
			title: t("ovFlushNowHint"),
			onClick: () => {
				setFeedback(null);
				setStage("confirm");
			},
		}, [
			h(Icon, { key: "icon", name: "refresh", size: 13 }),
			h("span", { key: "label" }, stage === "busy" ? t("ovFlushBusy") : t("ovFlushNow")),
		]),
		feedback === null ? null : h("span", {
			key: "feedback",
			className: "ov-flush-feedback",
			"data-tone": feedback.tone,
			role: "status",
		}, feedback.text),
	]);
}


/**
 * §16.8.2:立即归并。与「立即整理」同一套两步确认;动作名 `curateNow`。
 * 状态映射: scheduled / running / throttled / unavailable(reason=curation-disabled|curation-unwired|disposed)。
 */
function CurateNowControl({ t }) {
	const { h, useState } = react;
	const [stage, setStage] = useState("idle");
	const [feedback, setFeedback] = useState(null);

	const run = () => {
		setStage("busy");
		setFeedback(null);
		api("curateNow")
			.then((result) => {
				const status = result?.status;
				const reason = result?.reason;
				if (status === "scheduled") {
					setFeedback({ tone: "ok", text: t("ovCurateScheduled") });
				} else if (status === "running") {
					setFeedback({ tone: "info", text: t("ovCurateRunning") });
				} else if (status === "throttled") {
					const ms = num(result.retryInMs);
					const seconds = ms > 0 ? Math.max(1, Math.ceil(ms / 1000)) : 60;
					setFeedback({ tone: "info", text: t("ovCurateThrottled", { s: seconds }) });
				} else if (reason === "curation-disabled") {
					setFeedback({ tone: "warn", text: t("ovCurateDisabled") });
				} else {
					setFeedback({ tone: "warn", text: t("ovCurateUnavailable") });
				}
			})
			.catch((error) => {
				setFeedback({ tone: "error", text: t("ovCurateFailed", { reason: String(error?.message ?? error) }) });
			})
			.finally(() => setStage("idle"));
	};

	if (stage === "confirm") {
		return h("div", { className: "ov-flush", "data-curate-stage": "confirm" }, [
			h("span", { key: "hint", className: "ov-flush-hint" }, t("ovCurateConfirmHint")),
			h("button", {
				key: "ok",
				type: "button",
				className: "mem-btn mem-btn-sm mem-btn-primary",
				"data-action": "curate-now-confirm",
				onClick: run,
			}, t("ovCurateConfirm")),
			h("button", {
				key: "cancel",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "curate-now-cancel",
				onClick: () => setStage("idle"),
			}, t("commonCancel")),
		]);
	}

	return h("div", { className: "ov-flush", "data-curate-stage": stage }, [
		h("button", {
			key: "trigger",
			type: "button",
			className: "mem-btn mem-btn-sm",
			"data-action": "curate-now",
			disabled: stage === "busy",
			title: t("ovCurateNowHint"),
			onClick: () => {
				setFeedback(null);
				setStage("confirm");
			},
		}, [
			h(Icon, { key: "icon", name: "spark", size: 13 }),
			h("span", { key: "label" }, stage === "busy" ? t("ovCurateBusy") : t("ovCurateNow")),
		]),
		feedback === null ? null : h("span", {
			key: "feedback",
			className: "ov-flush-feedback",
			"data-tone": feedback.tone,
			role: "status",
		}, feedback.text),
	]);
}

/** 两个手动动作并排:归并(整理层)与整理(提炼),都走两步确认。 */
function ManualActions({ t }) {
	const { h } = react;
	return h("div", { className: "ov-flush-actions" }, [
		h(CurateNowControl, { key: "curate", t }),
		h(FlushNowControl, { key: "flush", t }),
	]);
}


//
// 设计取舍:
//  - 打开页面**不发** `injections` 请求:首屏仍用 overview 下发的 recent(模式/计数/原因),
//    保持一屏轻量;第一次点开任意一行时才拉一次(≤INJECT_LIMIT 行),之后缓存复用。
//  - 行身份用 `ts`(服务端契约里同一条注入记录的时间戳),标注按 `{ ts, recordId, verdict }`
//    回传;再点同一个按钮 = 撤销,`verdict` 发 null。
//  - 标注成功只局部替换那一行 items 的 verdict + 顶部统计,不重拉 overview(不整页闪)。
//    落盘失败(服务端内存镜像已改)同样保留本地态,只多一行红色小字说明"重启后会丢"——
//    只有服务端真没记下这一票(网络 / 参数 / 未接线)才回退,两条路按错误原文区分,见 isNotSavedMessage。
//  - `excerpt === ''` 是"记录已不在"(归档/删除后的正常形态),给占位而不是空白,
//    同轮其它条目照常渲染。

// ── 最近注入:紧凑行 + 按需展开标注(P2)──────────────────────────────
//
// 设计取舍:
//  - 打开页面**不发** `injections` 请求:首屏仍用 overview 下发的 recent(模式/计数/原因),
//    保持一屏轻量;第一次点开任意一行时才拉一次(≤INJECT_LIMIT 行),之后缓存复用。
//  - 行身份用 `ts`(服务端契约里同一条注入记录的时间戳),标注按 `{ ts, recordId, verdict }`
//    回传;再点同一个按钮 = 撤销,`verdict` 发 null。
//  - 标注成功只局部替换那一行 items 的 verdict + 顶部统计,不重拉 overview(不整页闪)。
//    落盘失败(服务端内存镜像已改)同样保留本地态,只多一行红色小字说明"重启后会丢"——
//    只有服务端真没记下这一票(网络 / 参数 / 未接线)才回退,两条路按错误原文区分,见 isNotSavedMessage。
//  - `excerpt === ''` 是"记录已不在"(归档/删除后的正常形态),给占位而不是空白,
//    同轮其它条目照常渲染。

/** 服务端统计 → 内部形状;缺 total/accuracy 时按有用/没用两项兜底,脏值不显示成数字。 */
function feedbackStats(value) {
	if (value === null || typeof value !== "object") return null;
	const useful = num(value.useful);
	const useless = num(value.useless);
	const totalRaw = Number(value.total);
	const total = Number.isFinite(totalRaw) && totalRaw >= 0 ? totalRaw : useful + useless;
	const accuracyRaw = Number(value.accuracy);
	const accuracy = Number.isFinite(accuracyRaw) ? accuracyRaw : (total > 0 ? useful / total : 0);
	return { useful, useless, total, accuracy };
}

/** 准确率只在有标注时显示;0..1 小数 → 整数百分比。 */
function accuracyText(stats) {
	const total = num(stats?.total);
	const accuracy = Number(stats?.accuracy);
	if (total <= 0 || !Number.isFinite(accuracy)) return "—";
	return Math.round(Math.max(0, Math.min(1, accuracy)) * 100) + "%";
}

/** 只认两种标注值;其它(含 null / 脏数据)按未标注处理。 */
function pickVerdict(value) {
	return value === "useful" || value === "useless" ? value : null;
}

/**
 * 行身份 = 注入记录的时间戳(`injections` 的 `ts`;首屏 `overview.recent` 也是同一个值,
 * 标注回传同样用它)。
 *
 * 为什么不再拼数组下标:首屏用 `overview.recent`,第一次展开后换成 `injections.rows`
 * ——两个来源的行数 / 新旧可能不同,下标一变 `openKey` 就指到别的行或落空,表现是
 * "第一次展开后点了没反应"。ts 在两个来源里指向同一条记录,换源后展开态仍在原行。
 * 没有 ts 的脏数据才退回下标(只用于 React key,不参与标注回传)。
 */
function rowKeyOf(entry, index = 0) {
	const ts = entry?.ts;
	return typeof ts === "string" && ts !== "" ? ts : "row#" + String(index);
}

/** 条目 key:同一行内 recordId 理论唯一;带上下标兜底,避免脏数据撞 key。 */
function itemKeyOf(entry, item, rowIndex, itemIndex) {
	return rowKeyOf(entry, rowIndex) + "::" + String(item?.id ?? "item") + "::" + String(itemIndex);
}

/** 摘要最多 160 字(服务端已截;这里再兜一次,中文按字符计)。 */
function excerptOf(item) {
	const text = typeof item?.excerpt === "string" ? item.excerpt : "";
	return text.length > EXCERPT_MAX ? text.slice(0, EXCERPT_MAX) + "…" : text;
}

/** 服务端没回统计时,本地按撤销/改标的前后值推一份,保证顶部数字不倒退。 */
function deltaStats(previous, before, after) {
	const useful = Math.max(0, num(previous?.useful) + (after === "useful" ? 1 : 0) - (before === "useful" ? 1 : 0));
	const useless = Math.max(0, num(previous?.useless) + (after === "useless" ? 1 : 0) - (before === "useless" ? 1 : 0));
	const total = useful + useless;
	return { useful, useless, total, accuracy: total > 0 ? useful / total : 0 };
}

/**
 * 「内存已改、落盘失败」的标注错误。
 *
 * `runtime.api()` 把任何 `ok:false` 变成 throw,所以这里只能按错误原文识别——它是反馈契约的一部分:
 * `lib/feedback.js` 在 `set` 失败时回 `{ ok:false, error:'标注未保存(磁盘写入失败,重启后会丢失)' }`
 * (清空同理),`test/feedback.test.mjs` 逐字断言这两条消息。
 *
 * 为什么要单独认出来:这种失败下**服务端内存镜像已经改了**,用户这一眼看到的标注是真实的,
 * 界面要保留本地态、只用红色小字说明"重启后会丢"。其它失败(网络 / 参数 / 未接线)不能保留,
 * 否则界面上会显示一个服务端根本没记下的标注。
 */
const NOT_SAVED_SUFFIX = "(磁盘写入失败,重启后会丢失)";

function isNotSavedMessage(message) {
	return typeof message === "string" && message.includes(NOT_SAVED_SUFFIX);
}

/** 顶栏:累计准确率 + 标注总数 + 清空标注(二次确认,失败就地显示原因)。 */
function FeedbackBar({ t, stats, notice, onClear }) {
	const { h, useState } = react;
	const [stage, setStage] = useState("idle");
	const [error, setError] = useState("");
	const total = num(stats?.total);
	const busy = stage === "busy";

	const run = () => {
		setStage("busy");
		setError("");
		Promise.resolve()
			.then(() => onClear())
			.then(() => setStage("idle"))
			.catch((e) => {
				setError(String(e?.message ?? e));
				setStage("idle");
			});
	};

	const parts = [
		h("span", { key: "accuracy", className: "ov-inj-fb-item" }, [
			h("span", { key: "label", className: "ov-inj-fb-label" }, t("ovFbAccuracy")),
			h("span", { key: "value", className: "ov-inj-fb-value mem-num", title: t("ovFbAccuracyHint") }, accuracyText(stats)),
		]),
		h("span", { key: "total", className: "ov-inj-fb-item" }, [
			h("span", { key: "label", className: "ov-inj-fb-label" }, t("ovFbTotal")),
			h("span", { key: "value", className: "ov-inj-fb-value mem-num" }, fmtCount(total)),
		]),
		h("span", { key: "breakdown", className: "ov-inj-fb-sub mem-num" }, total > 0
			? t("ovFbBreakdown", { u: num(stats?.useful), x: num(stats?.useless) })
			: t("ovFbEmpty")),
	];
	if (notice !== null && notice !== undefined) {
		parts.push(h("span", {
			key: "notice",
			className: "ov-inj-fb-note",
			"data-tone": notice.tone,
			role: "status",
		}, notice.text));
	}
	if (error !== "") {
		parts.push(h("span", {
			key: "error",
			className: "ov-inj-fb-note",
			"data-tone": "error",
			role: "alert",
		}, t("ovFbClearFailed", { reason: error })));
	}

	// 清空是写操作,和「立即整理」同一姿势:先换成确认/取消,再点才发请求。
	if (stage === "confirm" || busy) {
		parts.push(h("span", { key: "actions", className: "ov-inj-fb-actions" }, [
			h("span", { key: "hint", className: "ov-inj-fb-hint" }, t("ovFbClearConfirmHint")),
			h("button", {
				key: "confirm",
				type: "button",
				className: "mem-btn mem-btn-sm mem-btn-danger",
				"data-action": "clear-feedback-confirm",
				disabled: busy,
				onClick: run,
			}, busy ? t("ovFbClearing") : t("ovFbClearConfirm")),
			h("button", {
				key: "cancel",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "clear-feedback-cancel",
				disabled: busy,
				onClick: () => { setError(""); setStage("idle"); },
			}, t("commonCancel")),
		]));
	} else {
		parts.push(h("span", { key: "actions", className: "ov-inj-fb-actions" }, h("button", {
			key: "clear",
			type: "button",
			className: "mem-btn mem-btn-sm",
			"data-action": "clear-feedback",
			disabled: total === 0,
			onClick: () => { setError(""); setStage("confirm"); },
		}, t("ovFbClear"))));
	}

	return h("div", { key: "feedback", className: "ov-inj-feedback" }, parts);
}

/**
 * 一条注入记录:展开箭头 + 时间 + 模式徽章 + (跳过原因) + 条数/字符 + 工作区 + 会话短 id。
 * 整行是 `role=button`:可点击、可 Tab 聚焦、Enter/Space 展开,`aria-expanded` 表达开合。
 */
function InjectionRow({ t, entry, open, onToggle, voteSummary }) {
	const { h } = react;
	const meta = MODE_META[entry.mode];
	const modeLabel = meta === undefined ? String(entry.mode ?? "—") : meta.label(t);
	const toggle = () => { if (typeof onToggle === "function") onToggle(); };
	const parts = [
		h("span", {
			key: "chev",
			className: "ov-inj-chev" + (open === true ? " ov-inj-chev-open" : ""),
			"aria-hidden": "true",
		}, h(Icon, { name: "chevron", size: 12 })),
		h("span", { key: "time", className: "ov-inj-time mem-mono" }, fmtClock(entry.ts)),
		h(Badge, { key: "mode", tone: meta === undefined ? "muted" : meta.tone, children: modeLabel }),
	];

	// reason 只在有值时展示(契约上仅 skip 有;这里防御性地兼容脏数据)。
	if (entry.reason !== undefined && entry.reason !== null && entry.reason !== "") {
		parts.push(h("span", {
			key: "reason",
			className: "ov-inj-reason",
		}, reasonText(t, entry.reason)));
	}

	parts.push(h("span", { key: "meta", className: "ov-inj-meta mem-num" }, [
		t("ovInjectRecords", { n: num(entry.records) }),
		" · ",
		t("ovInjectChars", { n: num(entry.chars) }),
	]));

	// §14 注入质量元数据(只记录):有则展示聚合相关度/可信度,没有不硬造。
	const quality = entry.quality;
	if (quality !== undefined && quality !== null) {
		parts.push(h("span", {
			key: "quality",
			className: "ov-inj-meta mem-num",
			title: t("ovInjectQualityHint"),
		}, t("ovInjectQuality", { r: fmtScore(quality.rAvg), c: fmtScore(quality.cAvg) })));
		if (num(quality.lowTrust) > 0) {
			parts.push(h("span", { key: "lowtrust", className: "ov-inj-reason mem-num" }, t("ovInjectLowTrust", { n: num(quality.lowTrust) })));
		}
	}

	// 收起状态下也能看到这一轮已经标注了多少条,不必每次展开确认。
	if (voteSummary !== null && voteSummary !== undefined && voteSummary !== "") {
		parts.push(h("span", { key: "votes", className: "ov-inj-votes mem-num" }, voteSummary));
	}

	if (entry.workspaceLabel !== undefined && entry.workspaceLabel !== null && entry.workspaceLabel !== "") {
		parts.push(h("span", {
			key: "workspace",
			className: "ov-inj-scope",
			title: String(entry.workspaceLabel),
		}, shortWorkspace(entry.workspaceLabel)));
	}
	if (entry.sessionId !== undefined && entry.sessionId !== null && entry.sessionId !== "") {
		parts.push(h("span", {
			key: "session",
			className: "ov-inj-session mem-mono",
			title: String(entry.sessionId),
		}, shortId(entry.sessionId)));
	}

	return h("div", {
		className: "ov-inj-row",
		"data-mode": entry.mode === undefined || entry.mode === null ? "unknown" : String(entry.mode),
		"data-open": open === true ? "true" : "false",
		"data-ts": typeof entry.ts === "string" && entry.ts !== "" ? entry.ts : undefined,
		role: "button",
		tabIndex: 0,
		"aria-expanded": open === true,
		title: open === true ? t("ovInjectCollapse") : t("ovInjectExpand"),
		onClick: toggle,
		onKeyDown: (event) => {
			if (event?.key === "Enter" || event?.key === " ") {
				event.preventDefault?.();
				toggle();
			}
		},
	}, parts);
}

/** 一行 + (展开时的)详情。行本身保持 `.ov-inj-row` 类名,紧凑外观不变。 */
function InjectionEntry({ t, entry, open, onToggle, voteSummary, content }) {
	const { h } = react;
	return h("div", { className: "ov-inj-entry", "data-open": open === true ? "true" : "false" }, [
		h(InjectionRow, { key: "row", t, entry, open, onToggle, voteSummary }),
		open === true ? h("div", { key: "detail", className: "ov-inj-detail" }, content) : null,
	]);
}

function InjectionCard({ t, data }) {
	const { h, useState } = react;
	const injection = data.injection ?? {};
	const usage = data.usage ?? {};
	// §14:优先用落盘明细(跨重启可读);不可用/为空时退回进程内注入日志(本次运行)。
	const persisted = Array.isArray(usage.recent) && usage.available === true ? usage.recent : [];
	const sourceRows = persisted.length > 0 ? persisted : (Array.isArray(injection.recent) ? injection.recent : []);

	// 明细按需拉取:首次展开前 rows/feedback 都是 null,页面不额外发请求。
	const [detail, setDetail] = useState({ status: "idle", rows: null, feedback: null, error: "" });
	const [openKey, setOpenKey] = useState(null);
	// notSaved:服务端「内存已改、落盘失败」——本地照常显示这一票,红色小字提示重启会丢。
	const [vote, setVote] = useState({ key: "", busy: false, error: "", notSaved: "" });
	const [notice, setNotice] = useState(null);
	const [seq] = useState(() => ({ n: 0 }));

	const load = () => {
		const mine = ++seq.n;
		setDetail((prev) => ({ status: "loading", rows: prev.rows, feedback: prev.feedback, error: "" }));
		api("injections", { limit: INJECT_LIMIT })
			.then((result) => {
				if (mine !== seq.n) return;
				setDetail({
					status: "ready",
					rows: Array.isArray(result?.rows) ? result.rows : [],
					feedback: feedbackStats(result?.feedback),
					error: "",
				});
			})
			.catch((error) => {
				if (mine !== seq.n) return;
				setDetail((prev) => ({
					status: "error",
					rows: prev.rows,
					feedback: prev.feedback,
					error: String(error?.message ?? error),
				}));
			});
	};

	const toggleRow = (key) => {
		const opening = openKey !== key;
		setOpenKey(opening ? key : null);
		// 第一次展开(或上次失败后重开)才拉;成功过就一直用缓存,不轮询。
		if (opening && detail.rows === null && detail.status !== "loading") load();
	};

	/**
	 * 本地记这一票:成功与「内存已改、落盘失败」两种情况界面看到的是同一件事,
	 * 差别只在顶部统计是否采信服务端返回值、以及要不要挂红色小字。
	 * `stats` 为空(落盘失败时 `api()` 会 throw,拿不到 stats)由 deltaStats 本地推一份。
	 */
	const applyVote = (ts, recordId, next, before, stats) => {
		setDetail((prev) => {
			if (prev === null || prev.rows === null) return prev;
			return {
				...prev,
				rows: prev.rows.map((row) => {
					if (row.ts !== ts) return row;
					const items = Array.isArray(row.items) ? row.items : [];
					return {
						...row,
						items: items.map((it) => (it.id === recordId ? { ...it, verdict: next } : it)),
					};
				}),
				feedback: feedbackStats(stats) ?? deltaStats(prev.feedback, before, next),
			};
		});
	};

	const annotate = (entry, item, target, key) => {
		const ts = typeof entry.ts === "string" ? entry.ts : "";
		const recordId = item?.id;
		if (ts === "" || recordId === undefined || recordId === null) return;
		const before = pickVerdict(item?.verdict);
		const next = before === target ? null : target;
		setVote({ key, busy: true, error: "", notSaved: "" });
		setNotice(null);
		api("annotateInjection", { ts, recordId, verdict: next })
			.then((result) => {
				setVote({ key: "", busy: false, error: "", notSaved: "" });
				applyVote(ts, recordId, next, before, result?.stats);
			})
			.catch((error) => {
				const reason = String(error?.message ?? error);
				if (!isNotSavedMessage(reason)) {
					// 服务端没记下这一票(网络 / 参数 / 未接线):保持原样 + 红色小字报错
					setVote({ key, busy: false, error: reason, notSaved: "" });
					return;
				}
				// 落盘失败但内存镜像已改:保留本地态,红字只提醒"重启后会丢"
				setVote({ key, busy: false, error: "", notSaved: reason });
				applyVote(ts, recordId, next, before, undefined);
			});
	};

	/** 本地清空:标注列表归零 + 顶部统计归零(服务端内存已清时也要走到这里)。 */
	const applyCleared = (noticeValue) => {
		setVote({ key: "", busy: false, error: "", notSaved: "" });
		setDetail((prev) => {
			if (prev === null) return prev;
			return {
				...prev,
				rows: (prev.rows ?? []).map((row) => ({
					...row,
					items: (Array.isArray(row.items) ? row.items : []).map((item) => ({ ...item, verdict: null })),
				})),
				feedback: { useful: 0, useless: 0, total: 0, accuracy: 0 },
			};
		});
		setNotice(noticeValue);
	};

	const clearFeedback = () => {
		setNotice(null);
		return api("clearInjectionFeedback")
			.then((result) => {
				applyCleared({ tone: "ok", text: t("ovFbCleared", { n: num(result?.removed) }) });
			})
			.catch((error) => {
				const reason = String(error?.message ?? error);
				if (!isNotSavedMessage(reason)) throw error;
				// 服务端内存已清空,只是没落盘:本地照样归零,红字说明重启后会回来
				applyCleared({ tone: "error", text: reason });
			});
	};

	const renderDetail = (entry, rowIndex) => {
		// 首次展开、数据还在路上:只在这一行说"读取中",其余行照常可点。
		if (detail.rows === null && detail.status === "loading") {
			return h("div", { key: "loading", className: "ov-inj-detail-hint", role: "status" }, t("ovInjLoading"));
		}
		// 接口失败:原因 + 重试;不整页报错,其它行仍可交互。
		if (detail.rows === null && detail.status === "error") {
			return h(Banner, {
				key: "error",
				tone: "error",
				title: t("commonError"),
				children: t("ovInjLoadFailed", { reason: detail.error }),
				action: h("button", {
					key: "retry",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "injections-retry",
					onClick: load,
				}, t("commonRetry")),
			});
		}

		const items = Array.isArray(entry.items) ? entry.items : [];
		if (items.length === 0) {
			// 跳过轮次本来就没有条目;注入轮次取不到条目说明记录已不在(归档/裁剪)。
			return h("div", { key: "empty", className: "ov-inj-detail-hint" },
				entry.mode === "skip" ? t("ovInjNoItems") : t("ovInjItemsMissing"));
		}

		return h("ul", { key: "items", className: "ov-inj-items" }, items.map((item, itemIndex) => {
			const key = itemKeyOf(entry, item, rowIndex, itemIndex);
			const verdict = pickVerdict(item?.verdict);
			const ts = typeof entry.ts === "string" ? entry.ts : "";
			const recordId = item?.id;
			const canVote = ts !== "" && recordId !== undefined && recordId !== null;
			const busyItem = vote.busy === true && vote.key === key;
			const itemError = vote.key === key && vote.error !== "" ? vote.error : "";
			// 落盘失败:文案由服务端给(它才是知道"内存已改、盘上没写"的那一侧),
			// 原样显示成红色小字,不回退本地这一票。
			const itemNotSaved = vote.key === key && vote.notSaved !== "" ? vote.notSaved : "";
			const score = item?.score === null || item?.score === undefined ? null : Number(item.score);
			const excerpt = excerptOf(item);

			const voteButton = (target, label) => h("button", {
				key: target,
				type: "button",
				className: "mem-btn mem-btn-sm ov-inj-vote",
				"data-action": "vote-" + target,
				"data-verdict": target,
				"data-record-id": recordId === undefined || recordId === null ? undefined : String(recordId),
				"aria-pressed": verdict === target,
				title: t("ovInjVoteHint"),
				disabled: busyItem || canVote !== true,
				onClick: () => annotate(entry, item, target, key),
			}, label);

			return h("li", {
				key,
				className: "ov-inj-item",
				"data-record-id": recordId === undefined || recordId === null ? undefined : String(recordId),
			}, [
				h("div", { key: "main", className: "ov-inj-item-main" }, [
					// excerpt === "" 不是空行:明确告诉用户记录已不在,不影响同轮其它条目。
					excerpt === ""
						? h("span", { key: "text", className: "ov-inj-item-gone" }, t("ovInjGone"))
						: h("span", { key: "text", className: "ov-inj-item-text" }, excerpt),
					// score 为 null 时不显示分数,也不显示 "null"。
					Number.isFinite(score)
						? h("span", { key: "score", className: "ov-inj-item-meta mem-num" }, t("ovInjScore", { v: fmtScore(score) }))
						: null,
					itemNotSaved !== ""
						? h("span", { key: "not-saved", className: "ov-inj-item-error", role: "alert" }, itemNotSaved)
						: itemError === ""
							? null
							: h("span", { key: "error", className: "ov-inj-item-error", role: "alert" }, t("ovInjVoteFailed", { reason: itemError })),
				]),
				h("div", { key: "votes", className: "ov-inj-item-votes" }, [
					voteButton("useful", t("ovInjUseful")),
					voteButton("useless", t("ovInjUseless")),
				]),
			]);
		}));
	};

	const rows = (detail.rows !== null && detail.rows.length > 0 ? detail.rows : sourceRows).slice(0, INJECT_LIMIT);
	const counts = injection.counts ?? {};
	const injectCount = num(counts.inject);
	const skipCount = num(counts.skip);
	// 常驻段不走注入通道,代码里从没写过 resident 计数——不再显示一个恒为 0 的徽章。
	const total = injectCount + skipCount;

	const actions = total === 0 ? undefined : [
		h(Badge, { key: "inject", tone: "info", children: t("ovModeInject") + " " + fmtCount(injectCount) }),
		h(Badge, { key: "skip", tone: "warn", children: t("ovModeSkip") + " " + fmtCount(skipCount) }),
		h(Badge, { key: "chars", tone: "muted", children: t("ovInjectChars", { n: fmtCount(counts.chars) }) }),
	];

	const body = rows.length === 0
		? h(Empty, { key: "empty", title: t("ovInjectEmpty"), hint: t("ovInjectEmptyHint") })
		: h("div", { key: "list", className: "ov-inj" }, rows.map((entry, index) => {
			const key = rowKeyOf(entry, index);
			const open = openKey === key;
			const items = Array.isArray(entry.items) ? entry.items : [];
			let useful = 0;
			let useless = 0;
			for (const item of items) {
				if (pickVerdict(item?.verdict) === "useful") useful += 1;
				else if (pickVerdict(item?.verdict) === "useless") useless += 1;
			}
			return h(InjectionEntry, {
				key,
				t,
				entry,
				open,
				onToggle: () => toggleRow(key),
				voteSummary: useful + useless > 0 ? t("ovInjVotes", { u: useful, x: useless }) : null,
				content: open ? renderDetail(entry, index) : null,
			});
		}));

	const feedback = detail.feedback === null
		? null
		: h(FeedbackBar, { key: "feedback", t, stats: detail.feedback, notice, onClear: clearFeedback });

	return h(Card, {
		title: t("ovInjectTitle"),
		sub: t("ovInjectSub"),
		actions,
		children: feedback === null ? [body] : [feedback, body],
	});
}

/**
 * §14 用量卡:今日计数 + 质量均值 + 保留策略。只读、纯展示;
 * 观测不可用时如实说明"未落盘",不伪造趋势。
 */
function UsageCard({ t, data }) {
	const { h } = react;
	const usage = data.usage ?? {};
	const available = usage.available === true;
	// 有计数但没落盘(usageLog 关掉 / 观测域打不开):数字照显,底部说明重启会归零。
	const inMemoryOnly = available && usage.persisted === false;
	const counters = usage.today !== null && typeof usage.today === "object" ? usage.today : {};
	const sumPrefix = (prefix) => Object.entries(counters)
		.filter(([key]) => key.startsWith(prefix))
		.reduce((total, [, value]) => total + num(value), 0);
	const inject = sumPrefix("inject.inject") + sumPrefix("inject.digest");
	const skip = sumPrefix("skip.");
	const extractOk = num(counters["extract.ok"]);
	const recall = num(counters["recall.calls"]);
	const rN = num(counters["inject.relevanceCount"]);
	const cN = num(counters["inject.confCount"]);
	const rAvg = rN > 0 ? num(counters["inject.relevanceSum"]) / rN : null;
	const cAvg = cN > 0 ? num(counters["inject.confSum"]) / cN : null;
	const retention = usage.retention ?? {};
	const meta = [
		inMemoryOnly ? t("ovUsageInMemory") : "",
		rAvg === null ? "" : t("ovUsageRelevance", { v: fmtScore(rAvg) }),
		cAvg === null ? "" : t("ovUsageConfidence", { v: fmtScore(cAvg) }),
		t("ovUsageRetention", { d: num(retention.days) || 30, detail: num(retention.recentDays) || 7 }),
	].filter((part) => part !== "").join(" · ");
	const row = (key, label, value) => h("li", { key, className: "ov-audit-row" }, [
		h("span", { key: "label", className: "ov-audit-kind" }, label),
		h("span", { key: "value", className: "ov-audit-detail mem-num" }, fmtCount(value)),
	]);
	const body = available === false
		? h(Empty, { key: "empty", title: t("ovUsageUnavailable"), hint: t("ovUsageUnavailableHint") })
		: h("ul", { key: "list", className: "ov-audit-list" }, [
			row("inject", t("ovUsageInject"), inject),
			row("skip", t("ovUsageSkip"), skip),
			row("extract", t("ovUsageExtract"), extractOk),
			row("recall", t("ovUsageRecall"), recall),
			h("li", { key: "meta", className: "ov-audit-row" }, [
				h("span", { key: "label", className: "ov-audit-kind" }, t("ovUsageAvg")),
				h("span", { key: "value", className: "ov-audit-detail mem-num" }, meta),
			]),
		]);
	return h(Card, {
		title: t("ovUsageTitle"),
		sub: t("ovUsageSub"),
		children: [body],
	});
}

/** 一组「标签 + 计数 + 占比条」的横向分布。 */
function Dist({ t, title, rows }) {
	const { h } = react;
	const total = rows.reduce((sum, row) => sum + num(row.value), 0);
	return h("div", { className: "ov-comp" }, [
		h("div", { key: "title", className: "ov-comp-title" }, [
			h("span", { key: "label" }, title),
			h("span", { key: "total", className: "ov-comp-total mem-num" }, t("commonCount", { n: total })),
		]),
		h("div", { key: "rows", className: "ov-comp-list" }, rows.map((row) => h("div", {
			key: row.key,
			className: "ov-comp-row",
		}, [
			h("div", { key: "line", className: "ov-comp-line" }, [
				h("span", { key: "label", className: "ov-comp-label" }, row.label),
				h("span", { key: "count", className: "ov-comp-count mem-num" }, fmtCount(row.value)),
			]),
			h(Bar, { key: "bar", value: num(row.value), max: total > 0 ? total : 1, tone: row.tone }),
		]))),
	]);
}

/** 记忆构成:按 kind 与按 status 两个分布。 */
/**
 * §16.8.7 主题概览(只读)：整理层按 topic 写的 2–3 句叙述。
 * 只展示"有内容"的前 8 条；没有话题或整理域不可用时给引导，不报错。
 */
function TopicsCard({ t, data }) {
	const { h } = react;
	const topics = data.topics ?? {};
	const rows = Array.isArray(topics.rows) ? topics.rows.slice(0, 8) : [];

	const body = rows.length === 0
		? h(Empty, { key: "empty", title: t("ovTopicsEmpty"), hint: t("ovTopicsEmptyHint") })
		: h("ul", { key: "list", className: "ov-topic-list" }, rows.map((row) => h("li", {
			key: row.id,
			className: "ov-topic-row",
		}, [
			h("div", { key: "head", className: "ov-topic-head" }, [
				h("span", { key: "name", className: "ov-topic-name" }, row.name),
				h("span", { key: "meta", className: "ov-topic-meta" }, t("ovTopicMeta", {
					n: num(row.eventCount),
					ws: row.workspaceLabel !== "" ? row.workspaceLabel : row.workspaceId,
				})),
			]),
			row.overview === "" ? null : h("p", { key: "overview", className: "ov-topic-overview" }, row.overview),
		])));

	return h(Card, {
		title: t("ovTopicsTitle"),
		sub: t("ovTopicsSub"),
		children: [body],
	});
}

function CompositionCard({ t, data }) {
	const { h } = react;
	const kinds = data.kinds ?? {};
	const stats = data.stats ?? {};
	const kindRows = [
		{ key: "event", label: t("ovKindEvent"), value: num(kinds.event), tone: undefined },
		{ key: "pending", label: t("ovKindPending"), value: num(kinds.pending), tone: "warn" },
		{ key: "rule", label: t("ovKindRule"), value: num(kinds.rule), tone: undefined },
		{ key: "soul", label: t("ovKindSoul"), value: num(kinds.soul), tone: "muted" },
	];
	const statusRows = [
		{ key: "active", label: t("ovStatusActive"), value: num(stats.active), tone: undefined },
		{ key: "staged", label: t("ovStatusStaged"), value: num(stats.staged), tone: "warn" },
		{ key: "archived", label: t("ovStatusArchived"), value: num(stats.archived), tone: "muted" },
	];

	return h(Card, {
		title: t("ovCompTitle"),
		sub: t("ovCompSub"),
		children: [
			h("div", { key: "grid", className: "ov-comp-grid" }, [
				h(Dist, { key: "kinds", t, title: t("ovCompKinds"), rows: kindRows }),
				h(Dist, { key: "status", t, title: t("ovCompStatus"), rows: statusRows }),
			]),
		],
	});
}

/** 最近审计:前 6 条;有 onNavigate 时底部按钮跳「审计」页签,否则给静态提示。 */
function AuditCard({ t, data, onNavigate }) {
	const { h } = react;
	const audit = data.audit ?? {};
	const recent = Array.isArray(audit.recent) ? audit.recent.slice(0, AUDIT_LIMIT) : [];

	const body = recent.length === 0
		? h(Empty, { key: "empty", title: t("ovAuditEmpty"), hint: t("ovAuditEmptyHint") })
		: h("ul", { key: "list", className: "ov-audit-list" }, recent.map((row, index) => h("li", {
			key: row.id ?? index,
			className: "ov-audit-row",
		}, [
			h("span", { key: "time", className: "ov-audit-time mem-mono" }, fmtShortTime(row.ts)),
			h("span", {
				key: "kind",
				className: "ov-audit-kind mem-mono",
				title: row.kind === undefined ? "" : String(row.kind),
			}, row.kind === undefined || row.kind === null ? "—" : String(row.kind)),
			h("span", { key: "detail", className: "ov-audit-detail" }, row.detail === undefined || row.detail === null ? "" : String(row.detail)),
		])));

	const footer = typeof onNavigate === "function"
		? h("div", { key: "foot", className: "ov-foot" }, h("button", {
			key: "jump",
			type: "button",
			className: "mem-btn",
			"data-action": "jump-audit",
			onClick: () => onNavigate("audit"),
		}, [
			h(Icon, { key: "icon", name: "audit", size: 14 }),
			h("span", { key: "label" }, t("ovJumpAudit")),
		]))
		: h("div", { key: "foot", className: "ov-foot ov-foot-hint mem-hint" }, t("ovJumpHint"));

	return h(Card, {
		title: t("ovAuditTitle"),
		sub: t("ovAuditSub"),
		children: [body, footer],
	});
}

/**
 * 总览卡入口。props 冻结(SPEC §3):`{ t, form, overview, refreshKey, onNavigate }`。
 * `refreshKey` 由外壳持有:刷新时外壳自增它并重新拉 overview,新 data 经 props 进来后
 * 自然重渲染——所以本组件不需要自己发请求,也不需要用 refreshKey 做副作用。
 * `form` 只作为旧响应的兼容兜底:提炼开关优先读 `overview.data.extract.enabled`(数据面),
 * 宿主还没下发该字段时才退回配置快照。
 */
export function OverviewCard({ t, form, overview, refreshKey, onNavigate }) {
	const { h } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const state = overview ?? {};
	const data = state.data === undefined ? null : state.data;
	const error = typeof state.error === "string" ? state.error : "";

	// ① 错误:错误横幅 + 重试(重试调 overview.reload,不自己发请求)。
	if (error !== "") {
		const retry = typeof state.reload === "function"
			? h("button", {
				key: "retry",
				type: "button",
				className: "mem-btn",
				"data-action": "retry",
				onClick: () => state.reload(),
			}, tt("commonRetry"))
			: null;
		return h("div", { className: "ov" }, [
			h(Card, {
				key: "error",
				title: tt("navOverview"),
				children: [h(Banner, {
					key: "banner",
					tone: "error",
					title: tt("commonError"),
					children: error,
					action: retry,
				})],
			}),
		]);
	}

	// ② 数据未到(首屏/刷新中):骨架屏,不假装"一切正常"。
	if (data === null) {
		return h("div", { className: "ov" }, [
			h(Card, {
				key: "loading",
				title: tt("navOverview"),
				sub: tt("commonLoading"),
				children: [h(Skeleton, { key: "skeleton", lines: 6 })],
			}),
		]);
	}

	const stats = data.stats ?? {};
	const memoryTotal = num(stats.active) + num(stats.staged) + num(stats.archived);
	const hotTotal = num(stats.hotTotal);
	// 自检条目只算一次:顶部单行摘要与下方明细卡共用同一份判定。
	const health = healthItems({ t: tt, data, form });

	// ③ 长期池为空:不摆一堆 0,给一条"聊几轮就会进来"的引导(健康摘要仍然在)。
	//    0.7.0:空态也要带「状态自检」——迁移失败/启动告警恰恰是在"0 条记忆"时最需要被看见,
	//    只显示一句"池子还是空的"会把"数据还在旧目录"这条线索彻底藏掉。
	if (memoryTotal === 0) {
		const hint = hotTotal > 0 ? tt("ovEmptyHotHint", { n: hotTotal }) : tt("ovEmptyHint");
		return h("div", { className: "ov" }, [
			h(HealthSummaryLine, { key: "summary", t: tt, items: health }),
			h(HealthCard, {
				key: "health",
				t: tt,
				items: health,
			}),
			h(Card, {
				key: "empty",
				title: tt("navOverview"),
				actions: h(ManualActions, { key: "actions", t: tt }),
				children: [h(Empty, { key: "empty", title: tt("ovEmptyTitle"), hint })],
			}),
		]);
	}

	// ④ 正常看板:健康摘要 → KPI → 自检 → 最近注入 → 记忆构成 → 最近审计。
	return h("div", { className: "ov" }, [
		h(HealthSummaryLine, { key: "summary", t: tt, items: health }),
		h(Card, {
			key: "kpi",
			title: tt("ovKpiTitle"),
			sub: tt("ovKpiSub"),
			children: [h(Kpis, { key: "grid", t: tt, data })],
		}),
		h(HealthCard, {
			key: "health",
			t: tt,
			items: health,
			flush: h(ManualActions, { key: "actions", t: tt }),
		}),
		h(InjectionCard, { key: "injection", t: tt, data }),
		h(UsageCard, { key: "usage", t: tt, data }),
		h(TopicsCard, { key: "topics", t: tt, data }),
		h(CompositionCard, { key: "composition", t: tt, data }),
		h(AuditCard, { key: "audit", t: tt, data, onNavigate }),
	]);
}

export default OverviewCard;
