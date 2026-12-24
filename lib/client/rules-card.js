/**
 * 行为律法页(§18)：候选 → 已生效 → 已归档 三段；归档只能先“重新作为候选”，再次采纳才生效。
 *
 * 与普通记忆彻底分开：这里只发规则专用动作(ruleAdopt / ruleIgnore / ruleArchive / ruleRestore)，
 * 不提供通用 archive/restore/confirm/reject，也不进检索。常驻预算与是否实际注入以后端
 * list(kind=rule) 返回的 ruleBudget / row.resident 为准，前端不自行推断顺序。
 */
import { react, api } from "./runtime.js";
import { Card, Banner, Empty, Skeleton, Badge } from "./components.js";

const RULE_LIMIT = 200;

function RuleRow({ row, t, busy, mode, resident, injectionEnabled, confirmArchive, onAct, onAskArchive, onCancelArchive, actionError }) {
	const { h } = react;
	const isBusy = busy === row.id;
	const meta = [];
	if (row.workspaceLabel !== undefined && row.workspaceLabel !== null && row.workspaceLabel !== "") {
		meta.push(h("span", { key: "ws", className: "mem-rule-ws" }, row.workspaceLabel));
	}
	if (mode === "staged") meta.push(h(Badge, { key: "status", tone: "warn", children: t("rulesStatusCandidate") }));
	if (mode === "active") {
		meta.push(h(Badge, { key: "status", tone: "ok", children: t("rulesStatusActive") }));
		if (injectionEnabled === false) {
			meta.push(h(Badge, { key: "resident", tone: "muted", children: t("rulesInjectionOff") }));
		} else {
			meta.push(h(Badge, {
				key: "resident", tone: resident === true ? "info" : "warn",
				children: resident === true ? t("rulesResident") : t("rulesNotResident"),
			}));
		}
	}
	if (mode === "archived") meta.push(h(Badge, { key: "status", tone: "muted", children: t("rulesStatusArchived") }));
	if (row.confirmedByUser === true && mode !== "staged") {
		meta.push(h(Badge, { key: "confirmed", tone: "muted", children: t("memSourceConfirmed") }));
	}

	let actionNodes;
	if (mode === "staged") {
		actionNodes = h("div", { key: "buttons", className: "mem-rule-buttons" }, [
			h("button", {
				key: "adopt", type: "button", className: "mem-btn mem-btn-primary",
				"data-action": "rule-adopt", "data-id": row.id,
				disabled: isBusy, onClick: () => onAct("ruleAdopt", row),
			}, isBusy ? t("rulesBusy") : t("rulesAdopt")),
			h("button", {
				key: "ignore", type: "button", className: "mem-btn",
				"data-action": "rule-ignore", "data-id": row.id,
				disabled: isBusy, onClick: () => onAct("ruleIgnore", row),
			}, isBusy ? t("rulesBusy") : t("rulesIgnore")),
		]);
	} else if (mode === "active") {
		actionNodes = confirmArchive === row.id
			? [
				h("span", { key: "hint", className: "mem-rule-confirm-hint" }, t("rulesArchiveConfirmHint")),
				h("div", { key: "buttons", className: "mem-rule-buttons" }, [
					h("button", {
						key: "confirm", type: "button", className: "mem-btn mem-btn-danger",
						"data-action": "rule-archive-confirm", "data-id": row.id,
						disabled: isBusy, onClick: () => onAct("ruleArchive", row),
					}, isBusy ? t("rulesBusy") : t("rulesArchiveConfirm")),
					h("button", {
						key: "cancel", type: "button", className: "mem-btn",
						"data-action": "rule-archive-cancel", "data-id": row.id,
						disabled: isBusy, onClick: onCancelArchive,
					}, t("commonCancel")),
				]),
			]
			: h("div", { key: "buttons", className: "mem-rule-buttons" }, h("button", {
				key: "archive", type: "button", className: "mem-btn",
				"data-action": "rule-archive", "data-id": row.id,
				disabled: isBusy, onClick: () => onAskArchive(row.id),
			}, isBusy ? t("rulesBusy") : t("rulesArchive")));
	} else {
		actionNodes = h("div", { key: "buttons", className: "mem-rule-buttons" }, h("button", {
			key: "restore", type: "button", className: "mem-btn",
			"data-action": "rule-restore", "data-id": row.id,
			disabled: isBusy, onClick: () => onAct("ruleRestore", row),
		}, isBusy ? t("rulesBusy") : t("rulesRestore")));
	}

	return h("div", {
		className: "mem-rule-row" + (mode === "archived" ? " mem-rule-row-archived" : ""),
		"data-rule": row.id, "data-rule-status": mode,
	}, [
		h("div", { key: "main", className: "mem-rule-main" }, [
			h("div", { key: "text", className: "mem-rule-text" }, row.content ?? ""),
			meta.length === 0 ? null : h("div", { key: "meta", className: "mem-rule-meta" }, meta),
		]),
		h("div", { key: "actions", className: "mem-rule-actions" }, [
			Array.isArray(actionNodes) ? actionNodes : [actionNodes],
			actionError !== "" ? h("div", { key: "error", className: "mem-rule-row-error", role: "alert" }, t("memActionFailed") + "：" + actionError) : null,
		]),
	]);
}

function Budget({ t, budget }) {
	const { h } = react;
	if (budget === null || typeof budget !== "object") return null;
	const limit = Math.max(0, Number(budget.limit) || 0);
	const used = Math.max(0, Number(budget.used) || 0);
	const overflow = Math.max(0, Number(budget.overflowCount) || 0);
	if (budget.enabled === false) {
		return h("div", { className: "mem-rule-budget", "data-overflow": "false", "data-enabled": "false" }, [
			h("div", { key: "head", className: "mem-rule-budget-head" }, [
				h("span", { key: "title", className: "mem-rule-budget-title" }, t("rulesBudgetTitle")),
				h("span", { key: "meta", className: "mem-rule-budget-meta" }, t("rulesInjectionOffMeta", { active: Math.max(0, Number(budget.totalActive) || 0) })),
			]),
			h("div", { key: "note", className: "mem-rule-budget-note" }, t("rulesBudgetDisabled")),
		]);
	}
	const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : (used > 0 ? 100 : 0);
	return h("div", { className: "mem-rule-budget", "data-overflow": overflow > 0 ? "true" : "false" }, [
		h("div", { key: "head", className: "mem-rule-budget-head" }, [
			h("span", { key: "title", className: "mem-rule-budget-title" }, t("rulesBudgetTitle")),
			h("span", { key: "meta", className: "mem-rule-budget-meta" }, t("rulesBudgetMeta", {
				used, limit,
				resident: Number(budget.residentCount) || 0,
				active: Number(budget.totalActive) || 0,
			})),
		]),
		h("div", {
			key: "track", className: "mem-rule-budget-track", role: "progressbar",
			"aria-label": t("rulesBudgetTitle"), "aria-valuemin": 0, "aria-valuemax": limit, "aria-valuenow": used,
		}, h("div", { className: "mem-rule-budget-fill", style: { width: pct + "%" } })),
		h("div", { key: "note", className: "mem-rule-budget-note" }, overflow > 0
			? t("rulesBudgetOverflow", { n: overflow })
			: t("rulesBudgetOk")),
	]);
}

export function RulesCard({ t, refreshKey, store, target }) {
	const { h, useState, useEffect } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [rows, setRows] = useState([]);
	const [budget, setBudget] = useState(null);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState("");
	const [busy, setBusy] = useState("");
	const [confirmArchive, setConfirmArchive] = useState("");
	const [archivedOpen, setArchivedOpen] = useState(false);
	const [feedback, setFeedback] = useState({ id: "", tone: "", text: "" });
	const [focusToken, setFocusToken] = useState(null);
	const [focusBox] = useState(() => ({ el: null }));
	const [seq] = useState(() => ({ current: 0 }));

	const load = () => {
		const mine = ++seq.current;
		setLoading(true);
		setLoadError("");
		api("list", { kind: "rule", limit: RULE_LIMIT })
			.then((resp) => {
				if (mine !== seq.current) return;
				setRows(Array.isArray(resp.rows) ? resp.rows.filter((row) => row && row.kind === "rule") : []);
				setBudget(resp.ruleBudget !== null && typeof resp.ruleBudget === "object" ? resp.ruleBudget : null);
				setLoading(false);
			})
			.catch((err) => {
				if (mine !== seq.current) return;
				setLoadError(String(err?.message ?? err));
				setLoading(false);
			});
	};

	useEffect(() => {
		load();
		return () => { seq.current += 1; };
	}, [refreshKey]);

	// 总览「去律法页处理」的一次性目标：到达后把候选区滚到视野并聚焦，不改数据。
	useEffect(() => {
		if (target?.focus === "candidates") setFocusToken(target.at ?? "candidates");
		else setFocusToken(null);
	}, [target?.focus, target?.at]);

	useEffect(() => {
		if (focusToken === null || loading) return;
		const el = focusBox.el;
		if (el === null || el === undefined) return;
		if (typeof el.focus === "function") {
			try {
				el.focus();
			} catch {
				// 测试替身或受限 WebView 不支持聚焦时仍保留高亮标记。
			}
		}
		if (typeof el.scrollIntoView === "function") {
			try {
				el.scrollIntoView({ block: "start", behavior: "smooth" });
			} catch {
				// 滚动失败不影响候选区高亮与后续操作。
			}
		}
	}, [focusToken, loading]);

	const notices = {
		ruleAdopt: "rulesAdoptedNotice",
		ruleIgnore: "rulesIgnoredNotice",
		ruleArchive: "rulesArchivedNotice",
		ruleRestore: "rulesRestoredNotice",
	};

	const act = (action, row) => {
		setBusy(row.id);
		setConfirmArchive("");
		setFocusToken(null);
		setFeedback({ id: "", tone: "", text: "" });
		api(action, { id: row.id })
			.then((resp) => {
				setBusy("");
				if (resp?.ok === false) {
					setFeedback({ id: row.id, tone: "error", text: String(resp.error ?? tt("commonError")) });
					return;
				}
				const noticeKey = action === "ruleAdopt" && budget?.enabled === false ? "rulesAdoptedDisabledNotice" : (notices[action] ?? "commonSaved");
				setFeedback({ id: row.id, tone: "ok", text: tt(noticeKey) });
				load();
				if (store && typeof store.afterMutation === "function") store.afterMutation("rules");
			})
			.catch((err) => {
				setBusy("");
				setFeedback({ id: row.id, tone: "error", text: String(err?.message ?? err) });
			});
	};

	const pending = rows.filter((row) => row.status === "staged" && row.hidden !== true);
	const active = rows.filter((row) => row.status === "active" && row.hidden !== true);
	const archived = rows.filter((row) => row.status === "archived");
	const success = feedback.tone === "ok" ? feedback : null;

	const body = [];
	if (loadError !== "") {
		body.push(h(Banner, {
			key: "load-error", tone: "error", title: tt("commonError"), children: rows.length > 0 ? tt("memListStale", { reason: loadError }) : loadError,
			action: h("button", { key: "retry", type: "button", className: "mem-btn mem-btn-sm", "data-action": "rules-retry", onClick: load }, tt("commonRetry")),
		}));
	}
	body.push(h(Budget, { key: "budget", t: tt, budget }));
	if (success !== null) {
		body.push(h("div", { key: "notice", className: "mem-rule-notice", "data-tone": "ok", role: "status" }, [
			h("span", { key: "text", className: "mem-rule-notice-text" }, success.text),
			h("button", {
				key: "dismiss", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "rule-notice-dismiss", onClick: () => setFeedback({ id: "", tone: "", text: "" }),
			}, tt("rulesDismissNotice")),
		]));
	}

	if (loading && rows.length === 0) {
		body.push(h(Skeleton, { key: "loading", lines: 4 }));
	} else if (!loading && rows.length === 0 && loadError === "") {
		body.push(h(Empty, { key: "empty", title: tt("rulesEmpty") }));
	} else if (rows.length > 0) {
		const rowErrorOf = (row) => (feedback.id === row.id && feedback.tone === "error" ? feedback.text : "");
		body.push(h("div", {
			key: "pending",
			className: "mem-rule-section" + (focusToken !== null ? " mem-rule-section-target" : ""),
			"data-rule-section": "staged",
			"data-highlighted": focusToken !== null ? "true" : undefined,
			tabIndex: focusToken !== null ? -1 : undefined,
			ref: (el) => { focusBox.el = el ?? null; },
		}, [
			h("div", { key: "head", className: "mem-rule-section-head" }, [
				h("div", { key: "heading", className: "mem-rule-section-heading" }, [
					h("h3", { key: "title", className: "mem-rule-section-title" }, tt("rulesPendingTitle")),
					h("div", { key: "sub", className: "mem-rule-section-sub" }, tt("rulesPendingSectionHint")),
				]),
				h("span", { key: "count", className: "mem-rule-section-count" }, String(pending.length)),
			]),
			pending.length === 0
				? h("div", { key: "none", className: "mem-rule-empty" }, tt("rulesPendingEmpty"))
				: pending.map((row) => h(RuleRow, {
					key: row.id, row, t: tt, busy, mode: "staged", resident: row.resident === true,
					confirmArchive, onAct: act, onAskArchive: setConfirmArchive, onCancelArchive: () => setConfirmArchive(""),
					actionError: rowErrorOf(row),
				})),
		]));
		body.push(h("div", { key: "active", className: "mem-rule-section", "data-rule-section": "active" }, [
			h("div", { key: "head", className: "mem-rule-section-head" }, [
				h("div", { key: "heading", className: "mem-rule-section-heading" }, [
					h("h3", { key: "title", className: "mem-rule-section-title" }, tt("rulesActiveTitle")),
					h("div", { key: "sub", className: "mem-rule-section-sub" }, tt("rulesActiveSectionHint")),
				]),
				h("span", { key: "count", className: "mem-rule-section-count" }, String(active.length)),
			]),
			active.length === 0
				? h("div", { key: "none", className: "mem-rule-empty" }, tt("rulesActiveEmpty"))
				: active.map((row) => h(RuleRow, {
					key: row.id, row, t: tt, busy, mode: "active", resident: row.resident === true,
					injectionEnabled: budget === null || budget.enabled !== false,
					confirmArchive, onAct: act, onAskArchive: setConfirmArchive, onCancelArchive: () => setConfirmArchive(""),
					actionError: rowErrorOf(row),
				})),
		]));
		body.push(h("div", { key: "archived", className: "mem-rule-section", "data-rule-section": "archived" }, [
			h("div", { key: "head", className: "mem-rule-section-head" }, [
				h("div", { key: "heading", className: "mem-rule-section-heading" }, [
					h("h3", { key: "title", className: "mem-rule-section-title" }, tt("rulesArchivedTitle")),
					h("div", { key: "sub", className: "mem-rule-section-sub" }, tt("rulesArchivedHint")),
				]),
				h("span", { key: "count", className: "mem-rule-section-count" }, String(archived.length)),
			]),
			h("button", {
				key: "toggle", type: "button", className: "mem-btn mem-btn-sm mem-rule-archived-toggle",
				"data-action": "toggle-archived-rules", "aria-expanded": archivedOpen,
				"aria-controls": "mem-rule-archived-list",
				onClick: () => setArchivedOpen((prev) => prev !== true),
			}, archivedOpen ? tt("rulesArchivedHide") : tt("rulesArchivedShow", { n: archived.length })),
			archivedOpen
				? h("div", { key: "list", id: "mem-rule-archived-list", className: "mem-rule-section-list" },
					archived.length === 0
						? h("div", { key: "none", className: "mem-rule-empty" }, tt("rulesArchivedEmpty"))
						: archived.map((row) => h(RuleRow, {
							key: row.id, row, t: tt, busy, mode: "archived", resident: false,
							confirmArchive, onAct: act, onAskArchive: setConfirmArchive, onCancelArchive: () => setConfirmArchive(""),
							actionError: rowErrorOf(row),
						})))
				: null,
		]));
	}

	return h(Card, { title: tt("rulesTitle"), sub: tt("rulesHint"), className: "mem-rules-card", children: body });
}

export default RulesCard;
