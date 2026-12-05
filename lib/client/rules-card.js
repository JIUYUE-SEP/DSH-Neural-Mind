/**
 * 行为律法面板(§16.10.2,记忆页第 8 个页签)。
 *
 * 两块:
 *  - **待确认候选**(`status='staged'`):整理层从 `ruleHints` 汇总出来的候选。
 *    采纳(`ruleAdopt`)→ `status='active'`,下一轮装配进 systemPrompt 常驻段;
 *    忽略(`ruleIgnore`)→ `status='archived'`,不物理删除。
 *  - **已生效**(`status='active'`):删除 = 归档(`archive`),不进检索也不再注入。
 *
 * 刻意不复用记忆暂存的 `confirm` / `reject`:行为律法不写 evidence、不进检索,
 * 生命周期只有"采纳 / 忽略 / 删除归档"(服务端 §16.10.2 的口径)。
 * 列表走 `list` 直读存储,不走检索——`kind='rule'` 已被 `access.eligible` 排除。
 */
import { react, api } from "./runtime.js";
import { Card, Banner, Empty, Skeleton, Badge } from "./components.js";

function RuleRow({ row, t, busy, onAct }) {
	const { h } = react;
	const isBusy = busy === row.id;
	return h("div", { className: "mem-rule-row", "data-rule": row.id }, [
		h("div", { className: "mem-rule-main", key: "main" }, [
			h("div", { className: "mem-rule-text", key: "text" }, row.content),
			h("div", { className: "mem-rule-meta", key: "meta" }, [
				row.workspaceLabel === undefined || row.workspaceLabel === "" ? null
					: h("span", { key: "ws", className: "mem-rule-ws" }, row.workspaceLabel),
				row.confirmedByUser === true
					? h(Badge, { key: "confirmed", tone: "ok", children: t("memSourceConfirmed") })
					: null,
			]),
		]),
		h("div", { className: "mem-rule-actions", key: "actions" }, [
			h("button", {
				key: "adopt",
				type: "button",
				className: "mem-btn mem-btn-primary",
				"data-action": "rule-adopt",
				"data-id": row.id,
				disabled: isBusy,
				onClick: () => onAct("ruleAdopt", row),
			}, isBusy ? t("rulesBusy") : t("rulesAdopt")),
			h("button", {
				key: "ignore",
				type: "button",
				className: "mem-btn",
				"data-action": "rule-ignore",
				"data-id": row.id,
				disabled: isBusy,
				onClick: () => onAct("ruleIgnore", row),
			}, t("rulesIgnore")),
		]),
	]);
}

export function RulesCard({ t, refreshKey }) {
	const { h, useState, useEffect } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [rows, setRows] = useState([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState("");
	const [seq] = useState(() => ({ current: 0 }));

	const load = () => {
		const mine = ++seq.current;
		setLoading(true);
		setError("");
		api("list", { kind: "rule", limit: 200 })
			.then((resp) => {
				if (mine !== seq.current) return;
				setRows(Array.isArray(resp.rows) ? resp.rows.filter((row) => row.kind === "rule") : []);
				setLoading(false);
			})
			.catch((err) => {
				if (mine !== seq.current) return;
				setError(String(err?.message ?? err));
				setLoading(false);
			});
	};

	useEffect(() => {
		load();
		return () => { seq.current += 1; };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [refreshKey]);

	const act = (action, row) => {
		setBusy(row.id);
		setError("");
		api(action, { id: row.id })
			.then((resp) => {
				setBusy("");
				if (resp?.ok === false) {
					setError(String(resp.error ?? tt("commonError")));
					return;
				}
				load();
			})
			.catch((err) => {
				setBusy("");
				setError(String(err?.message ?? err));
			});
	};

	const archive = (row) => {
		setBusy(row.id);
		setError("");
		api("archive", { id: row.id })
			.then((resp) => {
				setBusy("");
				if (resp?.ok === false) {
					setError(String(resp.error ?? tt("commonError")));
					return;
				}
				load();
			})
			.catch((err) => {
				setBusy("");
				setError(String(err?.message ?? err));
			});
	};

	const pending = rows.filter((row) => row.status === "staged");
	const active = rows.filter((row) => row.status === "active");

	const body = [];
	if (error !== "") {
		body.push(h(Banner, {
			key: "error",
			tone: "error",
			title: tt("commonError"),
			children: error,
			action: h("button", {
				key: "retry",
				type: "button",
				className: "mem-btn",
				"data-action": "rules-retry",
				onClick: load,
			}, tt("commonRetry")),
		}));
	}
	if (loading) {
		body.push(h(Skeleton, { key: "loading", lines: 4 }));
	} else if (pending.length === 0 && active.length === 0) {
		body.push(h(Empty, { key: "empty", title: tt("rulesEmpty") }));
	} else {
		body.push(h("div", { key: "pending", className: "mem-rule-section" }, [
			h("div", { className: "mem-card-head", key: "head" }, [
				h("div", { className: "mem-card-heading", key: "heading" }, [
					h("h3", { className: "mem-card-title", key: "title" }, tt("rulesPendingTitle")),
					h("div", { className: "mem-card-sub", key: "sub" }, tt("rulesPendingHint")),
				]),
				h("span", { className: "mem-section-count", key: "count" }, String(pending.length)),
			]),
			pending.length === 0
				? h("div", { className: "mem-hint", key: "none" }, tt("rulesPendingCount", { n: 0 }))
				: pending.map((row) => h(RuleRow, { key: row.id, row, t: tt, busy, onAct: act })),
		]));
		body.push(h("div", { key: "active", className: "mem-rule-section" }, [
			h("div", { className: "mem-card-head", key: "head" }, [
				h("div", { className: "mem-card-heading", key: "heading" }, [
					h("h3", { className: "mem-card-title", key: "title" }, tt("rulesActiveTitle")),
					h("div", { className: "mem-card-sub", key: "sub" }, tt("rulesActiveHint")),
				]),
				h("span", { className: "mem-section-count", key: "count" }, String(active.length)),
			]),
			active.length === 0
				? h("div", { className: "mem-hint", key: "none" }, tt("rulesActiveCount", { n: 0 }))
				: active.map((row) => h("div", { key: row.id, className: "mem-rule-row", "data-rule": row.id }, [
					h("div", { className: "mem-rule-main", key: "main" }, [
						h("div", { className: "mem-rule-text", key: "text" }, row.content),
						h("div", { className: "mem-rule-meta", key: "meta" }, row.workspaceLabel === undefined || row.workspaceLabel === ""
							? null
							: h("span", { key: "ws", className: "mem-rule-ws" }, row.workspaceLabel)),
					]),
					h("div", { className: "mem-rule-actions", key: "actions" }, [
						h("button", {
							key: "archive",
							type: "button",
							className: "mem-btn",
							"data-action": "rule-archive",
							"data-id": row.id,
							disabled: busy === row.id,
							onClick: () => archive(row),
						}, busy === row.id ? tt("rulesBusy") : tt("rulesArchive")),
					]),
				])),
		]));
	}

	return h(Card, { title: tt("rulesTitle"), sub: tt("rulesHint"), className: "mem-rules-card", children: body });
}
