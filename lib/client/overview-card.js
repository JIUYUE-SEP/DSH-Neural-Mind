/**
 * 总览(§18)：从运维仪表盘改成工作台。
 *
 * 信息顺序：异常 → 需要你决定 → 最近入库 → 最近召回 → 运行详情(默认折叠)。
 * 总览数据来自共享 store；写操作成功后刷新由 store 统一调度。健康判定只复用
 * overview-health.js 一份，不在总览里再造一套阈值。
 */
import { react, api, fmtCount, fmtWhen, fmtFullTime } from "./runtime.js";
import { Card, Stat, StatGrid, Badge, Banner, Empty, Skeleton, Bar, Icon } from "./components.js";
import { MODE_META, num, shortId, fmtScore, shortWorkspace, reasonText, healthItems, vectorState } from "./overview-health.js";
import { useConsoleStore } from "./store.js";

const RECENT_LIMIT = 5;
const EXCERPT_MAX = 160;

function asList(value) {
	return Array.isArray(value) ? value : [];
}

function truncateExcerpt(text) {
	const value = typeof text === "string" ? text : "";
	return value.length > EXCERPT_MAX ? value.slice(0, EXCERPT_MAX) + "…" : value;
}

/** 记忆池体积是序列化估算(不含向量),用 1024 进制显示,和磁盘占用分开叫。 */
function fmtBytesEstimate(bytes) {
	const value = Number(bytes);
	if (!Number.isFinite(value) || value <= 0) return "0 B";
	if (value < 1024) return Math.round(value) + " B";
	if (value < 1024 * 1024) return (value / 1024).toFixed(value < 10 * 1024 ? 1 : 0) + " KB";
	if (value < 1024 * 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + " MB";
	return (value / (1024 * 1024 * 1024)).toFixed(2) + " GB";
}

// ── 手动维护:立即整理 / 立即归并(两步确认,保持原语义)────────────────────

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
				key: "ok", type: "button", className: "mem-btn mem-btn-sm mem-btn-primary",
				"data-action": "flush-now-confirm", onClick: run,
			}, t("ovFlushConfirm")),
			h("button", {
				key: "cancel", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "flush-now-cancel", onClick: () => setStage("idle"),
			}, t("commonCancel")),
		]);
	}

	return h("div", { className: "ov-flush", "data-flush-stage": stage }, [
		h("button", {
			key: "trigger", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "flush-now", disabled: stage === "busy",
			title: t("ovFlushNowHint"),
			onClick: () => { setFeedback(null); setStage("confirm"); },
		}, [
			h(Icon, { key: "icon", name: "refresh", size: 13 }),
			h("span", { key: "label" }, stage === "busy" ? t("ovFlushBusy") : t("ovFlushNow")),
		]),
		feedback === null ? null : h("span", {
			key: "feedback", className: "ov-flush-feedback",
			"data-tone": feedback.tone, role: "status",
		}, feedback.text),
	]);
}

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
				const reason = typeof result?.reason === "string" && result.reason.trim() !== "" ? result.reason : "";
				if (status === "scheduled") {
					setFeedback({ tone: "ok", text: t("ovCurateScheduled") });
				} else if (status === "running") {
					setFeedback({ tone: "info", text: t("ovCurateRunning") });
				} else if (status === "throttled") {
					const ms = num(result.retryInMs);
					const seconds = ms > 0 ? Math.max(1, Math.ceil(ms / 1000)) : 60;
					setFeedback({ tone: "info", text: t("ovCurateThrottled", { s: seconds }) });
				} else if (status === "applied") {
					setFeedback({ tone: "ok", text: t("ovCurateApplied", {
						processed: num(result.processed), notes: num(result.notes), archived: num(result.archived),
					}) });
				} else if (status === "noop") {
					setFeedback({ tone: "info", text: t("ovCurateNoop") });
				} else if (status === "empty") {
					setFeedback({ tone: "info", text: t("ovCurateEmpty") });
				} else if (status === "disabled" || reason === "curation-disabled") {
					setFeedback({ tone: "warn", text: t("ovCurateDisabled") });
				} else if (status === "failed") {
					setFeedback({ tone: "error", text: t("ovCurateFailed", { reason: reason === "" ? t("commonUnknown") : reason }) });
				} else if (status === "model-unavailable") {
					setFeedback({ tone: "error", text: t("ovCurateModelUnavailable", { reason: reason === "" ? t("commonUnknown") : reason }) });
				} else if (status === "hidden-ranges-blocked") {
					setFeedback({ tone: "warn", text: t("ovCurateHiddenRanges", { reason: reason === "" ? t("commonUnknown") : reason }) });
				} else if (status === "abandoned" || status === "disposed") {
					setFeedback({ tone: "info", text: t("ovCurateAbandoned") });
				} else if (status === "unavailable") {
					setFeedback({ tone: "warn", text: t("ovCurateUnavailable") });
				} else if (reason !== "") {
					setFeedback({ tone: "error", text: t("ovCurateFailed", { reason }) });
				} else {
					setFeedback({ tone: "warn", text: t("ovCurateUnavailable") });
				}
			})
			.catch((error) => {
				const body = error?.body !== null && typeof error?.body === "object" ? error.body : {};
				const status = typeof body.status === "string" ? body.status : "";
				const reason = typeof body.reason === "string" && body.reason.trim() !== "" ? body.reason.trim() : "";
				const rawMessage = typeof error?.message === "string" ? error.message.trim() : "";
				const safeMessage = rawMessage !== "" && !/^HTTP\s+\d+$/i.test(rawMessage) ? rawMessage : "";
				const rawBodyError = typeof body.error === "string" ? body.error.trim() : "";
				const bodyError = rawBodyError !== "" && !/^HTTP\s+\d+$/i.test(rawBodyError) ? rawBodyError : "";
				const reasonOr = (fallback) => {
					if (reason !== "" && !/^curation-/.test(reason)) return reason;
					if (bodyError !== "") return bodyError;
					if (safeMessage !== "") return safeMessage;
					return fallback === "unknown" ? t("commonUnknown") : t(fallback);
				};
				if (status === "disabled" || reason === "curation-disabled") {
					setFeedback({ tone: "warn", text: t("ovCurateDisabled") });
				} else if (status === "failed") {
					setFeedback({ tone: "error", text: t("ovCurateFailed", { reason: reasonOr("unknown") }) });
				} else if (status === "model-unavailable") {
					setFeedback({ tone: "error", text: t("ovCurateModelUnavailable", { reason: reasonOr("unknown") }) });
				} else if (status === "hidden-ranges-blocked") {
					setFeedback({ tone: "warn", text: t("ovCurateHiddenRanges", { reason: reasonOr("unknown") }) });
				} else if (status === "abandoned" || status === "disposed") {
					setFeedback({ tone: "info", text: t("ovCurateAbandoned") });
				} else if (status === "unavailable" || status === "") {
					if (reason === "curation-unwired") {
						setFeedback({ tone: "warn", text: t("ovCurateUnavailable") });
					} else if (reason === "curation-error" || bodyError !== "") {
						// 后端内部异常:只展示稳定可读提示,绝不把 "HTTP 200" 或内部细节带到用户面前。
						setFeedback({ tone: "error", text: t("ovCurateUnfinished") });
					} else if (safeMessage !== "") {
						setFeedback({ tone: "error", text: t("ovCurateFailed", { reason: safeMessage }) });
					} else {
						setFeedback({ tone: "warn", text: t("ovCurateUnavailable") });
					}
				} else {
					setFeedback({ tone: "error", text: t("ovCurateFailed", { reason: reasonOr("unknown") }) });
				}
			})
			.finally(() => setStage("idle"));
	};

	if (stage === "confirm") {
		return h("div", { className: "ov-flush", "data-curate-stage": "confirm" }, [
			h("span", { key: "hint", className: "ov-flush-hint" }, t("ovCurateConfirmHint")),
			h("button", {
				key: "ok", type: "button", className: "mem-btn mem-btn-sm mem-btn-primary",
				"data-action": "curate-now-confirm", onClick: run,
			}, t("ovCurateConfirm")),
			h("button", {
				key: "cancel", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "curate-now-cancel", onClick: () => setStage("idle"),
			}, t("commonCancel")),
		]);
	}

	return h("div", { className: "ov-flush", "data-curate-stage": stage }, [
		h("button", {
			key: "trigger", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "curate-now", disabled: stage === "busy",
			title: t("ovCurateNowHint"),
			onClick: () => { setFeedback(null); setStage("confirm"); },
		}, [
			h(Icon, { key: "icon", name: "spark", size: 13 }),
			h("span", { key: "label" }, stage === "busy" ? t("ovCurateBusy") : t("ovCurateNow")),
		]),
		feedback === null ? null : h("span", {
			key: "feedback", className: "ov-flush-feedback",
			"data-tone": feedback.tone, role: "status",
		}, feedback.text),
	]);
}

// ── 最近召回 + 有用/没用标注 ──────────────────────────────────────────────

const NOT_SAVED_SUFFIX = "(磁盘写入失败,重启后会丢失)";
const isNotSavedMessage = (message) => typeof message === "string" && message.includes(NOT_SAVED_SUFFIX);

function isNotPersistedError(error) {
	return error?.persisted === false || error?.code === "feedback-not-persisted" || isNotSavedMessage(String(error?.message ?? ""));
}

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

function accuracyText(stats) {
	const total = num(stats?.total);
	const accuracy = Number(stats?.accuracy);
	if (total <= 0 || !Number.isFinite(accuracy)) return "—";
	return Math.round(Math.max(0, Math.min(1, accuracy)) * 100) + "%";
}

function pickVerdict(value) {
	return value === "useful" || value === "useless" ? value : null;
}

function deltaStats(previous, before, after) {
	const base = previous ?? { useful: 0, useless: 0, total: 0, accuracy: 0 };
	const useful = Math.max(0, num(base.useful) + (after === "useful" ? 1 : 0) - (before === "useful" ? 1 : 0));
	const useless = Math.max(0, num(base.useless) + (after === "useless" ? 1 : 0) - (before === "useless" ? 1 : 0));
	const total = useful + useless;
	return { useful, useless, total, accuracy: total > 0 ? useful / total : 0 };
}

function rowKeyOf(entry, index = 0) {
	if (typeof entry?.key === "string" && entry.key !== "") return entry.key;
	const ts = entry?.ts;
	return typeof ts === "string" && ts !== "" ? ts : "row#" + String(index);
}

function voteKeyOf(entry, item) {
	return String(entry?.ts ?? "") + "::" + String(item?.id ?? "");
}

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
			.catch((e) => { setError(String(e?.message ?? e)); setStage("idle"); });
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
		parts.push(h("span", { key: "notice", className: "ov-inj-fb-note", "data-tone": notice.tone, role: "status" }, notice.text));
	}
	if (error !== "") {
		parts.push(h("span", { key: "error", className: "ov-inj-fb-note", "data-tone": "error", role: "alert" }, t("ovFbClearFailed", { reason: error })));
	}
	if (stage === "confirm" || busy) {
		parts.push(h("span", { key: "actions", className: "ov-inj-fb-actions" }, [
			h("span", { key: "hint", className: "ov-inj-fb-hint" }, t("ovFbClearConfirmHint")),
			h("button", {
				key: "confirm", type: "button", className: "mem-btn mem-btn-sm mem-btn-danger",
				"data-action": "clear-feedback-confirm", disabled: busy, onClick: run,
			}, busy ? t("ovFbClearing") : t("ovFbClearConfirm")),
			h("button", {
				key: "cancel", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "clear-feedback-cancel", disabled: busy,
				onClick: () => { setError(""); setStage("idle"); },
			}, t("commonCancel")),
		]));
	} else {
		parts.push(h("span", { key: "actions", className: "ov-inj-fb-actions" }, h("button", {
			key: "clear", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "clear-feedback", disabled: total === 0,
			onClick: () => { setError(""); setStage("confirm"); },
		}, t("ovFbClear"))));
	}
	return h("div", { key: "feedback", className: "ov-inj-feedback" }, parts);
}

function InjectionRow({ t, entry, open, onToggle, voteSummary }) {
	const { h } = react;
	const meta = MODE_META[entry.mode];
	const modeLabel = meta === undefined ? String(entry.mode ?? "—") : meta.label(t);
	const toggle = () => { if (typeof onToggle === "function") onToggle(); };
	const parts = [
		h("span", { key: "chev", className: "ov-inj-chev" + (open === true ? " ov-inj-chev-open" : ""), "aria-hidden": "true" }, h(Icon, { name: "chevron", size: 12 })),
		h("span", { key: "time", className: "ov-inj-time mem-num", title: fmtFullTime(entry.ts) }, fmtWhen(entry.ts)),
		h(Badge, { key: "mode", tone: meta === undefined ? "muted" : meta.tone, children: modeLabel }),
	];
	if (entry.reason !== undefined && entry.reason !== null && entry.reason !== "") {
		parts.push(h("span", { key: "reason", className: "ov-inj-reason" }, reasonText(t, entry.reason)));
	}
	parts.push(h("span", { key: "meta", className: "ov-inj-meta mem-num" }, [
		t("ovInjectRecords", { n: fmtCount(num(entry.records)) }), " · ", t("ovInjectChars", { n: fmtCount(num(entry.chars)) }),
	]));
	const quality = entry.quality;
	if (quality !== undefined && quality !== null) {
		parts.push(h("span", { key: "quality", className: "ov-inj-meta mem-num", title: t("ovInjectQualityHint") },
			t("ovInjectQuality", { r: fmtScore(quality.rAvg), c: fmtScore(quality.cAvg) })));
		if (num(quality.lowTrust) > 0) parts.push(h("span", { key: "lowtrust", className: "ov-inj-reason mem-num" }, t("ovInjectLowTrust", { n: num(quality.lowTrust) })));
	}
	if (voteSummary !== null && voteSummary !== undefined && voteSummary !== "") {
		parts.push(h("span", { key: "votes", className: "ov-inj-votes mem-num" }, voteSummary));
	}
	if (entry.workspaceLabel !== undefined && entry.workspaceLabel !== null && entry.workspaceLabel !== "") {
		parts.push(h("span", { key: "workspace", className: "ov-inj-scope", title: String(entry.workspaceLabel) }, shortWorkspace(entry.workspaceLabel)));
	}
	if (entry.sessionId !== undefined && entry.sessionId !== null && entry.sessionId !== "") {
		parts.push(h("span", { key: "session", className: "ov-inj-session mem-mono", title: String(entry.sessionId) }, shortId(entry.sessionId)));
	}
	return h("div", {
		className: "ov-inj-row",
		"data-mode": entry.mode === undefined || entry.mode === null ? "unknown" : String(entry.mode),
		"data-open": open === true ? "true" : "false",
		"data-ts": typeof entry.ts === "string" && entry.ts !== "" ? entry.ts : undefined,
		role: "button", tabIndex: 0, "aria-expanded": open === true,
		title: open === true ? t("ovInjectCollapse") : t("ovInjectExpand"),
		onClick: toggle,
		onKeyDown: (event) => {
			if (event?.key === "Enter" || event?.key === " ") { event.preventDefault?.(); toggle(); }
		},
	}, parts);
}

function InjectionCard({ t, data }) {
	const { h, useState, useEffect } = react;
	const injection = data.injection ?? {};
	const persistedRows = asList(injection.recent).slice(0, RECENT_LIMIT);
	const [detail, setDetail] = useState({ status: "idle", rows: null, feedback: null, error: "" });
	const [openKey, setOpenKey] = useState(null);
	const [overrides, setOverrides] = useState({});
	const [vote, setVote] = useState({ key: "", busy: false, error: "", notSaved: "" });
	const [notice, setNotice] = useState(null);
	const [seq] = useState(() => ({ n: 0 }));
	useEffect(() => () => { seq.n += 1; }, []);

	const load = () => {
		const mine = ++seq.n;
		setDetail((prev) => ({ ...prev, status: "loading", error: "" }));
		api("injections", { limit: RECENT_LIMIT })
			.then((result) => {
				if (mine !== seq.n) return;
				const fresh = asList(result?.rows).slice(0, RECENT_LIMIT);
				setDetail({
					status: "ready",
					rows: fresh.length > 0 ? fresh : null,
					feedback: feedbackStats(result?.feedback),
					error: "",
				});
			})
			.catch((error) => {
				if (mine !== seq.n) return;
				setDetail((prev) => ({ ...prev, status: "error", error: String(error?.message ?? error) }));
			});
	};

	const toggleRow = (key) => {
		const opening = openKey !== key;
		setOpenKey(opening ? key : null);
		if (opening && detail.status === "idle") load();
	};

	const rows = (detail.rows !== null && detail.rows.length > 0 ? detail.rows : persistedRows).slice(0, RECENT_LIMIT);
	const effectiveItems = (entry) => asList(entry.items).map((item) => {
		const key = voteKeyOf(entry, item);
		return Object.hasOwn(overrides, key) ? { ...item, verdict: overrides[key] } : item;
	});
	const derivedFeedback = (() => {
		let useful = 0;
		let useless = 0;
		const seen = new Set();
		for (const entry of [...rows, ...(detail.rows ?? []), ...persistedRows]) {
			for (const item of asList(entry.items)) {
				const key = voteKeyOf(entry, item);
				if (seen.has(key)) continue;
				seen.add(key);
				const verdict = Object.hasOwn(overrides, key) ? overrides[key] : pickVerdict(item.verdict);
				if (verdict === "useful") useful += 1;
				else if (verdict === "useless") useless += 1;
			}
		}
		const total = useful + useless;
		return { useful, useless, total, accuracy: total > 0 ? useful / total : 0 };
	})();
	const currentFeedback = detail.feedback ?? (derivedFeedback.total > 0 ? derivedFeedback : null);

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
				const notSaved = result?.persisted === false;
				const stats = feedbackStats(result?.stats) ?? deltaStats(currentFeedback, before, next);
				setOverrides((prev) => ({ ...prev, [voteKeyOf(entry, item)]: next }));
				setDetail((prev) => ({ ...prev, feedback: stats }));
				setVote({ key: notSaved ? key : "", busy: false, error: "", notSaved: notSaved ? (result?.warning || t("ovInjNotSaved")) : "" });
			})
			.catch((error) => {
				const reason = String(error?.message ?? error);
				if (!isNotPersistedError(error)) {
					setVote({ key, busy: false, error: reason, notSaved: "" });
					return;
				}
				setOverrides((prev) => ({ ...prev, [voteKeyOf(entry, item)]: next }));
				setDetail((prev) => ({ ...prev, feedback: deltaStats(currentFeedback, before, next) }));
				setVote({ key, busy: false, error: "", notSaved: reason });
			});
	};

	const applyCleared = (noticeValue) => {
		setVote({ key: "", busy: false, error: "", notSaved: "" });
		// 后端清空后旧行自身仍可能带 verdict；用显式 null 覆盖全部已知键，
		// 让按钮、票数摘要与派生统计同时归零，而不是回退到清空前镜像。
		const cleared = {};
		for (const entry of [...rows, ...(detail.rows ?? []), ...persistedRows]) {
			for (const item of asList(entry.items)) cleared[voteKeyOf(entry, item)] = null;
		}
		setOverrides(cleared);
		setDetail((prev) => ({ ...prev, feedback: { useful: 0, useless: 0, total: 0, accuracy: 0 } }));
		setNotice(noticeValue);
	};

	const clearFeedback = () => {
		setNotice(null);
		return api("clearInjectionFeedback")
			.then((result) => {
				const notSaved = result?.persisted === false;
				applyCleared(notSaved
					? { tone: "error", text: result?.warning || t("ovFbNotSaved") }
					: { tone: "ok", text: t("ovFbCleared", { n: num(result?.removed) }) });
			})
			.catch((error) => {
				const reason = String(error?.message ?? error);
				if (!isNotPersistedError(error)) throw error;
				applyCleared({ tone: "error", text: reason });
			});
	};

	const renderDetail = (entry, rowIndex) => {
		if (entry.detailAvailable === false && asList(entry.items).length === 0) {
			return h("div", { key: "empty", className: "ov-inj-detail-hint" },
				entry.mode === "skip" ? t("ovInjNoItems") : t("ovInjDetailUnavailable"));
		}
		const items = effectiveItems(entry);
		if (items.length === 0) {
			return h("div", { key: "empty", className: "ov-inj-detail-hint" },
				entry.mode === "skip" ? t("ovInjNoItems") : t("ovInjItemsMissing"));
		}
		return h("ul", { key: "items", className: "ov-inj-items" }, items.map((item, itemIndex) => {
			const key = String(rowKeyOf(entry, rowIndex)) + "::" + String(item?.id ?? "item") + "::" + String(itemIndex);
			const verdict = pickVerdict(item?.verdict);
			const ts = typeof entry.ts === "string" ? entry.ts : "";
			const recordId = item?.id;
			const canVote = ts !== "" && recordId !== undefined && recordId !== null;
			const busyItem = vote.busy === true && vote.key === key;
			const itemError = vote.key === key && vote.error !== "" ? vote.error : "";
			const itemNotSaved = vote.key === key && vote.notSaved !== "" ? vote.notSaved : "";
			const score = item?.score === null || item?.score === undefined ? null : Number(item.score);
			const excerpt = truncateExcerpt(item?.excerpt);
			const voteButton = (targetName, label) => h("button", {
				key: targetName, type: "button", className: "mem-btn mem-btn-sm ov-inj-vote",
				"data-action": "vote-" + targetName, "data-verdict": targetName,
				"data-record-id": recordId === undefined || recordId === null ? undefined : String(recordId),
				"aria-pressed": verdict === targetName, title: t("ovInjVoteHint"),
				disabled: busyItem || canVote !== true,
				onClick: () => annotate(entry, item, targetName, key),
			}, label);
			return h("li", {
				key, className: "ov-inj-item",
				"data-record-id": recordId === undefined || recordId === null ? undefined : String(recordId),
			}, [
				h("div", { key: "main", className: "ov-inj-item-main" }, [
					excerpt === ""
						? h("span", { key: "text", className: "ov-inj-item-gone" }, t("ovInjGone"))
						: h("span", { key: "text", className: "ov-inj-item-text" }, excerpt),
					Number.isFinite(score)
						? h("span", { key: "score", className: "ov-inj-item-meta mem-num" }, t("ovInjScore", { v: fmtScore(score) }))
						: null,
					itemNotSaved !== ""
						? h("span", { key: "not-saved", className: "ov-inj-item-error", role: "alert" }, itemNotSaved)
						: itemError === "" ? null
							: h("span", { key: "error", className: "ov-inj-item-error", role: "alert" }, t("ovInjVoteFailed", { reason: itemError })),
				]),
				h("div", { key: "votes", className: "ov-inj-item-votes" }, [voteButton("useful", t("ovInjUseful")), voteButton("useless", t("ovInjUseless"))]),
			]);
		}));
	};

	const actions = [];
	if (rows.length > 0) {
		actions.push(h("button", {
			key: "recall", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "jump-recall",
			onClick: () => data.onNavigateRecall && data.onNavigateRecall(),
		}, t("ovRecentRecallAll")));
	}

	const body = [];
	if (detail.status === "error" && detail.feedback === null) {
		body.push(h("div", { key: "load-warning", className: "ov-inj-detail-hint" }, t("ovInjRefreshFallback", { reason: detail.error })));
	}
	if (currentFeedback !== null && detail.feedback !== null) {
		body.push(h(FeedbackBar, { key: "feedback", t, stats: currentFeedback, notice, onClear: clearFeedback }));
	}
	if (rows.length === 0) {
		body.push(h(Empty, { key: "empty", title: t("ovInjectEmpty"), hint: t("ovInjectEmptyHint") }));
	} else {
		body.push(h("div", { key: "list", className: "ov-inj" }, rows.map((entry, index) => {
			const key = rowKeyOf(entry, index);
			const open = openKey === key;
			const items = effectiveItems(entry);
			let useful = 0;
			let useless = 0;
			for (const item of items) {
				if (pickVerdict(item?.verdict) === "useful") useful += 1;
				else if (pickVerdict(item?.verdict) === "useless") useless += 1;
			}
			return h("div", { key, className: "ov-inj-entry", "data-open": open === true ? "true" : "false" }, [
				h(InjectionRow, {
					key: "row", t, entry, open,
					onToggle: () => toggleRow(key),
					voteSummary: useful + useless > 0 ? t("ovInjVotes", { u: useful, x: useless }) : null,
				}),
				open === true ? h("div", { key: "detail", className: "ov-inj-detail" }, [
					detail.status === "loading" && detail.rows === null
						? h("div", { key: "loading", className: "ov-inj-detail-hint", role: "status" }, t("ovInjLoading"))
						: [detail.status === "error" && detail.rows === null
							? h("div", { key: "warn", className: "ov-inj-detail-hint" }, t("ovInjLoadFailed", { reason: detail.error }))
							: null, renderDetail(entry, index)],
				]) : null,
			]);
		})));
	}

	return h(Card, {
		title: t("ovRecentRecallTitle"),
		sub: t("ovInjectSub"),
		actions: actions,
		className: "ov-recall-card",
		children: body,
	});
}

// ── 运行详情(健康、关键数字、用量、构成、手动维护)─────────────────────────

function Dist({ t, title, rows }) {
	const { h } = react;
	const total = rows.reduce((sum, row) => sum + num(row.value), 0);
	return h("div", { className: "ov-comp" }, [
		h("div", { key: "title", className: "ov-comp-title" }, [
			h("span", { key: "label" }, title),
			h("span", { key: "total", className: "ov-comp-total mem-num" }, t("commonCount", { n: total })),
		]),
		h("div", { key: "rows", className: "ov-comp-list" }, rows.map((row) => h("div", { key: row.key, className: "ov-comp-row" }, [
			h("div", { key: "line", className: "ov-comp-line" }, [
				h("span", { key: "label", className: "ov-comp-label" }, row.label),
				h("span", { key: "count", className: "ov-comp-count mem-num" }, fmtCount(row.value)),
			]),
			h(Bar, { key: "bar", value: num(row.value), max: total > 0 ? total : 1, tone: row.tone }),
		]))),
	]);
}

function RunKpis({ t, data }) {
	const { h } = react;
	const stats = data.stats ?? {};
	const notes = data.notes ?? stats.notes ?? {};
	const embedding = data.embedding ?? {};
	const embedded = data.embedded ?? {};
	const statsRaw = data.stats ?? {};
	const cells = [
		h(Stat, {
			key: "memory", label: t("ovKpiLongTerm"), value: fmtCount(num(notes.total)),
			sub: t("ovKpiLongTermSub", { active: num(notes.active), archived: num(notes.archived) }),
		}),
		h(Stat, {
			key: "hot", label: t("ovKpiHot"), value: fmtCount(statsRaw.hotTotal),
			sub: num(statsRaw.hotUndigested) > 0 ? t("ovKpiHotSub", { n: num(statsRaw.hotUndigested) }) : t("ovKpiHotClean"),
		}),
		h(Stat, {
			key: "outbox", label: t("ovKpiOutbox"), value: fmtCount(statsRaw.outboxPending),
			sub: t("ovKpiOutboxSub", { pending: num(statsRaw.outboxPending), dead: num(statsRaw.outboxDead) }),
			tone: num(statsRaw.outboxDead) > 0 ? "warn" : undefined,
		}),
		h(Stat, {
			key: "vector", label: t("ovKpiEmbedded"),
			value: embedding.enabled !== true ? t("ovKpiEmbeddedOff") : (num(embedded.total) > 0 ? num(embedded.records) + "/" + num(embedded.total) : "—"),
			sub: embedding.enabled !== true ? t("ovKpiEmbeddedHint")
				: (num(embedded.total) > 0 ? [embedded.model, embedded.dimension ? embedded.dimension + "d" : ""].filter(Boolean).join(" · ") : t("ovKpiEmbeddedEmpty")),
			tone: embedding.enabled === true && embedding.available !== true ? "warn" : undefined,
		}),
	];
	return h("div", { className: "ov-kpi" }, h(StatGrid, { children: cells }));
}

function UsageSummary({ t, data }) {
	const { h } = react;
	const usage = data.usage ?? {};
	const available = usage.available === true;
	const counters = usage.today !== null && typeof usage.today === "object" ? usage.today : {};
	const sumPrefix = (prefix) => Object.entries(counters)
		.filter(([key]) => key.startsWith(prefix))
		.reduce((total, [, value]) => total + num(value), 0);
	const inject = sumPrefix("inject.inject") + sumPrefix("inject.digest");
	const skip = sumPrefix("skip.");
	const extractOk = num(counters["extract.ok"]);
	const recall = num(counters["recall.calls"]);
	const inMemoryOnly = available && usage.persisted === false;
	if (available !== true) {
		return h("div", { className: "ov-run-section" }, [
			h("div", { key: "title", className: "ov-run-subtitle" }, t("ovUsageUnavailable")),
			h("div", { key: "body", className: "ov-run-note" }, t("ovUsageUnavailableHint")),
		]);
	}
	const items = [
		[t("ovUsageInject"), fmtCount(inject)],
		[t("ovUsageSkip"), fmtCount(skip)],
		[t("ovUsageExtract"), fmtCount(extractOk)],
		[t("ovUsageRecall"), fmtCount(recall)],
	];
	const relCount = num(counters["inject.relevanceCount"]);
	const confCount = num(counters["inject.confCount"]);
	const rAvg = relCount > 0 ? num(counters["inject.relevanceSum"]) / relCount : null;
	const cAvg = confCount > 0 ? num(counters["inject.confSum"]) / confCount : null;
	const metaBits = [t("ovUsageSub")];
	if (rAvg !== null) metaBits.push(t("ovUsageRelevance", { v: fmtScore(rAvg) }));
	if (cAvg !== null) metaBits.push(t("ovUsageConfidence", { v: fmtScore(cAvg) }));
	const retention = usage.retention ?? {};
	if (retention.days !== undefined || retention.recentDays !== undefined) {
		metaBits.push(t("ovUsageRetention", { d: num(retention.days), detail: num(retention.recentDays) }));
	}
	return h("div", { className: "ov-run-section" }, [
		h("div", { key: "title", className: "ov-run-subtitle" }, t("ovUsageTitle")),
		h("div", { key: "metrics", className: "ov-usage-grid" }, items.map(([label, value]) => h("div", { key: label, className: "ov-usage-cell" }, [
			h("span", { key: "label", className: "ov-usage-label" }, label),
			h("span", { key: "value", className: "ov-usage-value mem-num" }, value),
		]))),
		h("div", { key: "meta", className: "ov-run-note mem-num" }, metaBits.join(" · ")),
		inMemoryOnly ? h("div", { key: "note", className: "ov-run-note" }, t("ovUsageInMemory")) : null,
	]);
}

function PoolSummary({ t, version }) {
	const { h, useState, useEffect } = react;
	const [state, setState] = useState({ data: null, loading: true, refreshing: false, error: "" });
	const [seq] = useState(() => ({ n: 0 }));

	const load = (refresh) => {
		const mine = ++seq.n;
		setState((prev) => ({
			...prev,
			loading: refresh !== true && prev.data === null,
			refreshing: refresh === true,
			error: "",
		}));
		api("pool", refresh === true ? { refresh: true } : undefined)
			.then((body) => {
				if (mine !== seq.n) return;
				setState({ data: body, loading: false, refreshing: false, error: "" });
			})
			.catch((reason) => {
				if (mine !== seq.n) return;
				setState((prev) => ({
					...prev, loading: false, refreshing: false,
					error: String(reason?.message ?? reason),
				}));
			});
	};

	useEffect(() => {
		load(false);
		return () => { seq.n += 1; };
	}, [version]);

	const data = state.data;
	const counts = data?.counts ?? {};
	const volume = data?.volume ?? {};
	const queue = data?.queue ?? {};
	const duplicates = data?.duplicates ?? {};
	const items = [
		[t("ovPoolNotes"), fmtCount(num(counts.note))],
		[t("ovPoolHot"), fmtCount(num(counts.hotTotal))],
		[t("ovPoolPending"), fmtCount(num(counts.outboxPending))],
		[t("ovPoolDead"), fmtCount(num(counts.outboxDead))],
	];
	const metaBits = [];
	if (data !== null) {
		metaBits.push(t("ovPoolVolume", { size: fmtBytesEstimate(num(volume.totalBytes)) }));
		metaBits.push(t("ovPoolUndigested", { n: fmtCount(num(counts.hotUndigested)) }));
		if (num(queue.oldestPendingAgeDays) > 0) metaBits.push(t("ovPoolOldest", { days: num(queue.oldestPendingAgeDays) }));
		if (num(duplicates.groups) > 0) metaBits.push(t("ovPoolDuplicate", { n: num(duplicates.groups) }));
		if (typeof data.generatedAt === "string" && data.generatedAt !== "") metaBits.push(t("ovPoolUpdated", { time: fmtWhen(data.generatedAt) }));
	}

	return h("div", {
		key: "pool", className: "ov-run-section", "data-pool-state": state.loading ? "loading" : (state.error !== "" ? "error" : "ready"),
	}, [
		h("div", { key: "head", className: "ov-pool-head" }, [
			h("div", { key: "title", className: "ov-run-subtitle" }, t("ovPoolTitle")),
			data === null && state.error === "" ? null : h("button", {
				key: "refresh", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "pool-refresh", disabled: state.loading || state.refreshing,
				onClick: () => load(true),
			}, state.refreshing ? t("commonLoading") : t("ovPoolRefresh")),
		]),
		h("div", { key: "sub", className: "ov-run-note" }, t("ovPoolSub")),
		state.error !== "" ? h(Banner, {
			key: "error", tone: "warn", title: t("ovPoolError"), children: state.error,
			action: h("button", {
				key: "retry", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "pool-retry", onClick: () => load(true),
			}, t("commonRetry")),
		}) : null,
		state.loading === true ? h(Skeleton, { key: "loading", lines: 2 }) : null,
		state.loading !== true && data !== null ? h("div", { key: "body", className: "ov-pool-body" }, [
			h("div", { key: "metrics", className: "ov-usage-grid" }, items.map(([label, value]) => h("div", { key: label, className: "ov-usage-cell" }, [
				h("span", { key: "label", className: "ov-usage-label" }, label),
				h("span", { key: "value", className: "ov-usage-value mem-num" }, value),
			]))),
			metaBits.length === 0 ? null : h("div", { key: "meta", className: "ov-run-note mem-num" }, metaBits.join(" · ")),
			data.partial === true ? h("div", { key: "partial", className: "ov-run-note" }, t("ovPoolPartial")) : null,
		]) : null,
	]);
}

function RunDetails({ t, data, form, health, open, onToggle, updatedAt, enablePool }) {
	const { h } = react;
	const stats = data.stats ?? {};
	const notes = data.notes ?? stats.notes ?? {};
	const scopeRows = [
		{ key: "workspace", label: t("ovScopeWorkspace"), value: num(notes.workspace?.total), tone: "info" },
		{ key: "global", label: t("ovScopeGlobal"), value: num(notes.global?.total), tone: "ok" },
	];
	const statusRows = [
		{ key: "active", label: t("ovStatusActive"), value: num(notes.active), tone: "ok" },
		{ key: "archived", label: t("ovStatusArchived"), value: num(notes.archived), tone: "muted" },
	];
	return h(Card, {
		title: t("ovRunDetails"),
		sub: t("ovRunDetailsSub"),
		className: "ov-run",
		actions: h("button", {
			key: "toggle", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "toggle-run-details", "aria-expanded": open === true,
			onClick: onToggle,
		}, open === true ? t("ovRunDetailsHide") : t("ovRunDetailsShow")),
		children: open === true ? [
			updatedAt !== "" ? h("div", { key: "updated", className: "ov-run-note" }, t("ovRunUpdatedAt", { time: fmtWhen(updatedAt) })) : null,
			h("div", { key: "kpi", className: "ov-run-section" }, [h(RunKpis, { key: "kpis", t, data })]),
			h("div", { key: "health", className: "ov-run-section" }, [
				h("div", { key: "title", className: "ov-run-subtitle" }, t("ovRunHealth")),
				h("ul", { key: "list", className: "ov-health" }, health.map((item) => h("li", {
					key: item.key, className: "ov-health-row", "data-tone": item.tone, "data-check": item.key,
				}, [
					h("span", { key: "dot", className: "ov-health-dot ov-health-dot-" + item.tone, "aria-hidden": "true" }),
					h("div", { key: "main", className: "ov-health-main" }, [
						h("span", { key: "title", className: "ov-health-title" }, item.title),
						h("span", { key: "desc", className: "ov-health-desc" }, item.desc),
						Array.isArray(item.warnings) && item.warnings.length > 0
							? h("ul", { key: "warnings", className: "ov-health-warnings" }, item.warnings.map((w, i) => h("li", { key: i, className: "ov-health-warning" }, w)))
							: null,
					]),
				]))),
			]),
			h(UsageSummary, { key: "usage", t, data }),
			enablePool === true ? h(PoolSummary, { key: "pool-summary", t, version: updatedAt }) : null,
			h("div", { key: "comp", className: "ov-run-section" }, [
				h("div", { key: "title", className: "ov-run-subtitle" }, t("ovCompTitle")),
				h("div", { key: "grid", className: "ov-comp-grid" }, [
					h(Dist, { key: "scope", t, title: t("ovCompScope"), rows: scopeRows }),
					h(Dist, { key: "status", t, title: t("ovCompStatus"), rows: statusRows }),
				]),
			]),
			h("div", { key: "maint", className: "ov-run-section" }, [
				h("div", { key: "title", className: "ov-run-subtitle" }, t("ovRunMaintenance")),
				h("div", { key: "actions", className: "ov-flush-actions" }, [h(CurateNowControl, { key: "curate", t }), h(FlushNowControl, { key: "flush", t })]),
			]),
		] : null,
	});
}

function IssueCard({ t, issues, data, onNavigate }) {
	const { h } = react;
	const vectorKind = vectorState(data.embedding ?? {}).kind;
	const actionOf = (item) => {
		if (item.key === "storage" || item.key === "warnings") return null;
		if (item.key === "vector") return { label: t("ovIssueActionConfig"), run: () => onNavigate("config", { group: vectorKind === "missing" ? "models" : "embedding" }) };
		if (item.key === "rerank") return { label: t("ovIssueActionConfig"), run: () => onNavigate("config", { group: "models" }) };
		if (item.key === "extract") return { label: t("ovIssueActionAudit"), run: () => onNavigate("audit") };
		if (item.key === "recall") return { label: t("ovIssueActionConfig"), run: () => onNavigate("config", { group: "inject" }) };
		return null;
	};
	return h(Card, { title: t("ovIssuesTitle"), className: "ov-issues", children: issues.map((item) => {
		const action = actionOf(item);
		return h("div", { key: item.key, className: "ov-issue-row", "data-issue": item.key }, [
			h("span", { key: "dot", className: "ov-health-dot ov-health-dot-" + item.tone, "aria-hidden": "true" }),
			h("div", { key: "main", className: "ov-issue-main" }, [
				h("div", { key: "title", className: "ov-issue-title" }, item.title),
				h("div", { key: "desc", className: "ov-issue-desc" }, item.desc),
			]),
			action === null ? null : h("button", {
				key: "action", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "issue-go-" + item.key, onClick: action.run,
			}, action.label),
		]);
	}) });
}

function DecisionCard({ t, decisions, onNavigate }) {
	const { h } = react;
	const rules = decisions?.rules ?? {};
	const soul = decisions?.soul ?? {};
	const ruleCount = num(rules.count);
	const soulCount = num(soul.count);
	if (ruleCount === 0 && soulCount === 0) return null;
	const ruleItems = asList(rules.items);
	const soulItems = asList(soul.items);
	const rows = [];
	if (ruleCount > 0) {
		const first = ruleItems[0];
		rows.push(h("div", { key: "rules", className: "ov-decision-row", "data-decision": "rules" }, [
			h("div", { key: "main", className: "ov-decision-main" }, [
				h("div", { key: "title", className: "ov-decision-title" }, t("ovDecisionRulesCount", { n: ruleCount })),
				first !== undefined && first.content
					? h("div", { key: "preview", className: "ov-decision-preview" }, truncateExcerpt(first.content))
					: null,
				ruleCount > 1 ? h("div", { key: "more", className: "ov-decision-more" }, t("ovDecisionMore", { n: ruleCount - 1 })) : null,
			]),
			h("button", {
				key: "go", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "decision-rules", onClick: () => onNavigate("rules", { focus: "candidates" }),
			}, t("ovDecisionRulesAction")),
		]));
	}
	if (soulCount > 0) {
		const first = soulItems[0];
		rows.push(h("div", { key: "soul", className: "ov-decision-row", "data-decision": "soul" }, [
			h("div", { key: "main", className: "ov-decision-main" }, [
				h("div", { key: "title", className: "ov-decision-title" }, t("ovDecisionSoulCount", { n: soulCount })),
				first !== undefined
					? h("div", { key: "preview", className: "ov-decision-preview" }, truncateExcerpt(first.reason || first.content || ""))
					: null,
				soulCount > 1 ? h("div", { key: "more", className: "ov-decision-more" }, t("ovDecisionMore", { n: soulCount - 1 })) : null,
			]),
			h("button", {
				key: "go", type: "button", className: "mem-btn mem-btn-sm mem-btn-primary",
				"data-action": "decision-soul",
				onClick: () => onNavigate("soul", first === undefined ? null : { proposalId: first.id, openDiff: true }),
			}, t("ovDecisionSoulAction")),
		]));
	}
	return h(Card, { title: t("ovDecisionsTitle"), className: "ov-decisions", children: rows });
}

function RecentLearned({ t, data, onNavigate }) {
	const { h } = react;
	const rows = asList(data.recentNotes).slice(0, RECENT_LIMIT);
	const body = rows.length === 0
		? h("div", { key: "empty", className: "ov-empty-line" }, t("ovRecentLearnedEmpty"))
		: h("ul", { key: "list", className: "ov-learned-list" }, rows.map((row) => h("li", { key: row.id, className: "ov-learned-row", "data-memory": row.id }, [
			h("span", { key: "time", className: "ov-learned-time mem-num", title: fmtFullTime(row.updatedAt) }, fmtWhen(row.updatedAt)),
			h(Badge, { key: "scope", tone: row.scope === "global" ? "ok" : "info", children: row.scope === "global" ? t("ovScopeGlobal") : t("ovScopeWorkspace") }),
			row.status === "archived" ? h(Badge, { key: "status", tone: "info", children: t("ovStatusArchived") }) : null,
			h("span", { key: "text", className: "ov-learned-text" }, truncateExcerpt(row.title ? row.title + " · " + (row.excerpt ?? "") : (row.excerpt ?? ""))),
			row.workspaceLabel ? h("span", { key: "ws", className: "ov-learned-ws", title: row.workspaceLabel }, shortWorkspace(row.workspaceLabel)) : null,
			h("button", {
				key: "view", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "view-learned", onClick: () => onNavigate("memories", { recordId: row.id }),
			}, t("ovRecentLearnedView")),
		])));
	return h(Card, {
		title: t("ovRecentLearnedTitle"),
		className: "ov-learned",
		actions: h("button", {
			key: "all", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "view-all-memories", onClick: () => onNavigate("memories"),
		}, t("ovRecentLearnedAll")),
		children: [body],
	});
}

function OverviewView({ t, data, error, loading, updatedAt, form, onNavigate, store }) {
	const { h, useState, useEffect } = react;
	const health = data === null ? [] : healthItems({ t, data, form });
	const warnings = health.filter((item) => item.tone === "warn").length;
	const [runOpen, setRunOpen] = useState(false);
	const [autoOpened, setAutoOpened] = useState(false);
	useEffect(() => {
		if (warnings > 0 && autoOpened !== true) {
			setRunOpen(true);
			setAutoOpened(true);
		}
	}, [warnings, autoOpened]);

	const reload = () => (store ? store.refreshOverview() : null);
	if (data === null) {
		if (error !== "") {
			return h("div", { className: "ov" }, [
				h(Banner, {
					key: "error", tone: "error", title: t("commonError"), children: error,
					action: h("button", { key: "retry", type: "button", className: "mem-btn", "data-action": "overview-retry", onClick: reload }, t("commonRetry")),
				}),
			]);
		}
		return h("div", { className: "ov", "data-state": "loading" }, [
			h("div", { key: "a", className: "mem-card" }, h(Skeleton, { lines: 4 })),
			h("div", { key: "b", className: "mem-card" }, h(Skeleton, { lines: 5 })),
		]);
	}
	const decisions = data.decisions ?? {};
	const pendingTotal = num(decisions?.rules?.count) + num(decisions?.soul?.count);
	const issues = health.filter((item) => item.tone === "warn");
	const sections = [];
	if (error !== "") {
		sections.push(h(Banner, {
			key: "stale", tone: "warn", title: t("headerStaleTitle"), children: error,
			action: h("button", { key: "retry", type: "button", className: "mem-btn mem-btn-sm", "data-action": "overview-retry", onClick: reload }, t("commonRetry")),
		}));
	}
	if (issues.length > 0) sections.push(h(IssueCard, { key: "issues", t, issues, data, onNavigate }));
	if (pendingTotal === 0 && issues.length === 0) {
		sections.push(h("div", { key: "clear", className: "ov-allclear", "data-state": "clear" }, [
			h(Icon, { key: "icon", name: "check", size: 14 }),
			h("span", { key: "text" }, t("ovAllClear")),
		]));
	}
	sections.push(h(DecisionCard, { key: "decisions", t, decisions, onNavigate }));
	sections.push(h(RecentLearned, { key: "learned", t, data, onNavigate }));
	// 让召回卡片的空态按钮知道去哪里；不改变共享数据。
	const recallData = { ...data, onNavigateRecall: () => onNavigate("recall") };
	sections.push(h(InjectionCard, { key: "recall", t, data: recallData }));
	sections.push(h(RunDetails, {
		key: "run", t, data, form, health, open: runOpen, updatedAt,
		onToggle: () => setRunOpen((prev) => prev !== true),
		enablePool: store !== undefined && store !== null,
	}));
	return h("div", { className: "ov", "data-state": loading ? "refreshing" : "ready" }, sections);
}

/** 总览入口：有 store 时接共享数据层；无 store 的旧调用仍可用 props.overview 渲染。 */
export function OverviewCard(props) {
	const { h } = react;
	if (props.store) return h(OverviewConnected, props);
	const legacy = props.overview ?? {};
	return h(OverviewView, { ...props, data: legacy.data ?? null, error: legacy.error ?? "", loading: legacy.loading === true, updatedAt: legacy.updatedAt ?? "" });
}

function OverviewConnected({ t, form, onNavigate, store }) {
	const { h } = react;
	const state = useConsoleStore(store);
	return h(OverviewView, {
		t, form, onNavigate, store,
		data: state.overview,
		error: state.overviewError,
		loading: state.overviewLoading,
		updatedAt: state.overviewUpdatedAt,
	});
}

export default OverviewCard;
