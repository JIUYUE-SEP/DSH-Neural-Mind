/**
 * 审计面板(线框 §6.3 / AUD-01 / AUD-02)。
 *
 * 「审计」一级入口下分两个只读子视图:
 *  - 操作记录:宿主把拦截/降级/死信/归档等动作记在自有存储里(`audit {limit:200}`),
 *    这里按本地日期分组、按类型/关键词收窄;类型下拉仍**从返回数据动态收集**,常见
 *    kind 给人话标签并保留原始码(次要位置、可复制),未知 kind 原样展示;范围说明如实写明
 *    「单次最多读取最近 200 条,不是全量」。
 *  - 运行日志:首次切到才调 `log {limit:200}` 只读取末尾若干行,显示路径/行数/内容,
 *    支持复制与刷新;不写日志、不清日志,刷新失败保留上一次读取的内容。
 *
 * 两个子视图都只读,不提供任何写入动作。筛选/搜索都在客户端完成。
 */
import { react, api, fmtShortTimeSec, copyText } from "./runtime.js";
import { Card, Banner, Empty, Skeleton, SearchBox, Icon } from "./components.js";

/** 操作记录单次读取上限(与宿主 auditList 的 200 上限一致;不是全量历史)。 */
const AUDIT_LIMIT = 200;
/** 运行日志单次读取行数上限(宿主 logAction 允许 1–500)。 */
const LOG_LIMIT = 200;

/**
 * 常见审计 kind → 可读标签。
 * 写成 `(t) => t("auKind…")` 而不是字符串表:每个 key 都是源码里的字面量,词典对账
 * (client-locale / 本文件测试)能抓到漏翻译;未收录的 kind 一律原样显示,不猜含义。
 */
const KIND_LABEL = {
	"staging-confirmed": (t) => t("auKindStagingConfirmed"),
	"staging-rejected": (t) => t("auKindStagingRejected"),
	"memory-archived": (t) => t("auKindMemoryArchived"),
	"memory-restored": (t) => t("auKindMemoryRestored"),
	"memory-sensitive-set": (t) => t("auKindMemorySensitiveSet"),
	"forget": (t) => t("auKindForget"),
	"forget-hard": (t) => t("auKindForgetHard"),
	"forget-hard-redacted": (t) => t("auKindForgetHardRedacted"),
	"auto-archive": (t) => t("auKindAutoArchive"),
	"rule-adopted": (t) => t("auKindRuleAdopted"),
	"rule-ignored": (t) => t("auKindRuleIgnored"),
	"soul-proposal-adopted": (t) => t("auKindSoulAdopted"),
	"soul-proposal-ignored": (t) => t("auKindSoulIgnored"),
	"soul-proposal-staged": (t) => t("auKindSoulStaged"),
	"soul-update": (t) => t("auKindSoulUpdate"),
	"soul-external": (t) => t("auKindSoulExternal"),
	"profile-saved": (t) => t("auKindProfileSaved"),
	"embed-key-saved": (t) => t("auKindEmbedKeySaved"),
	"embed-key-cleared": (t) => t("auKindEmbedKeyCleared"),
	"embed-degraded": (t) => t("auKindEmbedDegraded"),
	"rerank-degraded": (t) => t("auKindRerankDegraded"),
	"extract-failed": (t) => t("auKindExtractFailed"),
	"extract-batch-done": (t) => t("auKindExtractBatchDone"),
	"extract-llm-route-unavailable": (t) => t("auKindExtractRouteUnavailable"),
	"extract-workspace-disabled": (t) => t("auKindExtractWorkspaceDisabled"),
	"extract-blocked-hidden-ranges": (t) => t("auKindExtractBlockedHidden"),
	"injection-rejected": (t) => t("auKindInjectionRejected"),
	"secret-refused": (t) => t("auKindSecretRefused"),
	"outbox-dead-letter": (t) => t("auKindOutboxDeadLetter"),
	"recall-hidden-blocked": (t) => t("auKindRecallHiddenBlocked"),
	"recall-out-of-scope": (t) => t("auKindRecallOutOfScope"),
	"boot-degraded": (t) => t("auKindBootDegraded"),
	"turn-write-failed": (t) => t("auKindTurnWriteFailed"),
	"dedupe-hit": (t) => t("auKindDedupeHit"),
};

const pad2 = (n) => String(n).padStart(2, "0");

/** 本地日期 key:`YYYY-MM-DD`(按进程/浏览器本地时区,不做 UTC 切片);坏值返回空串。 */
export function localDayKey(value) {
	const at = new Date(value);
	if (Number.isNaN(at.getTime())) return "";
	return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`;
}

/** 日期组标题:今天 / 昨天 / 具体本地日期;无法解析的时间归到「日期未知」。 */
export function dayLabelOf(t, key, nowMs = Date.now()) {
	if (key === "") return t("auDayUnknown");
	const now = new Date(nowMs);
	const today = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
	const yesterdayAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
	const yesterday = `${yesterdayAt.getFullYear()}-${pad2(yesterdayAt.getMonth() + 1)}-${pad2(yesterdayAt.getDate())}`;
	if (key === today) return t("auDayToday");
	if (key === yesterday) return t("auDayYesterday");
	return key;
}

/** 把可见行按本地日期分组,保持原有顺序(宿主已按时间倒序)。 */
export function groupAuditRows(rows) {
	const groups = [];
	const index = new Map();
	for (const row of rows) {
		const key = localDayKey(row?.ts);
		let group = index.get(key);
		if (group === undefined) {
			group = { key, rows: [] };
			index.set(key, group);
			groups.push(group);
		}
		group.rows.push(row);
	}
	return groups;
}

export function AuditCard({ t, refreshKey }) {
	const { h, useState, useEffect } = react;
	const tt = typeof t === "function" ? t : (key) => key;

	// ── 子视图:操作记录(默认) / 运行日志 ────────────────────────────
	const [view, setView] = useState("records");

	// ── 操作记录状态 ─────────────────────────────────────────────────
	const [rows, setRows] = useState([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [kind, setKind] = useState("all");
	const [query, setQuery] = useState("");
	// 用稳定对象做请求序号:快速点刷新时只接受最后一次响应。
	const [seq] = useState(() => ({ current: 0 }));

	const load = () => {
		const mine = ++seq.current;
		setLoading(true);
		setError("");
		api("audit", { limit: AUDIT_LIMIT })
			.then((resp) => {
				if (mine !== seq.current) return;
				const next = Array.isArray(resp.rows) ? resp.rows : [];
				setRows(next);
				// 选中的类型在新数据里没了(例如审计被裁剪)→ 自动回到「全部」。
				setKind((prev) => (prev === "all" || next.some((row) => row.kind === prev) ? prev : "all"));
				setLoading(false);
			})
			.catch((err) => {
				if (mine !== seq.current) return;
				// 刷新失败保留旧行,只把错误挂在当前子视图上方。
				setError(String(err?.message ?? err));
				setLoading(false);
			});
	};

	// 首次挂载拉一次;页头「刷新」自增 refreshKey 时再拉(不重建组件、不丢筛选)。
	useEffect(() => {
		load();
		return () => { seq.current += 1; };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [refreshKey]);

	// ── 运行日志状态(首次切到该子视图才加载)────────────────────────
	const [logVisited, setLogVisited] = useState(false);
	const [log, setLog] = useState({ data: null, error: "", loading: false });
	const [logSeq] = useState(() => ({ current: 0 }));
	const [copyState, setCopyState] = useState({ target: "", ok: false });

	const loadLog = () => {
		const mine = ++logSeq.current;
		setLog((prev) => ({ data: prev.data, error: "", loading: true }));
		api("log", { limit: LOG_LIMIT })
			.then((resp) => {
				if (mine !== logSeq.current) return;
				const limitRaw = Number(resp?.limit);
				setLog({
					data: {
						path: typeof resp?.path === "string" ? resp.path : "",
						lines: Array.isArray(resp?.lines) ? resp.lines.map((line) => String(line)) : [],
						limit: Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : LOG_LIMIT,
					},
					error: "",
					loading: false,
				});
			})
			.catch((err) => {
				if (mine !== logSeq.current) return;
				// 刷新失败保留上次读到的路径与行,只显示错误。
				setLog((prev) => ({ data: prev.data, error: String(err?.message ?? err), loading: false }));
			});
	};

	useEffect(() => {
		if (!logVisited) return undefined;
		loadLog();
		return () => { logSeq.current += 1; };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [refreshKey, logVisited]);

	const selectView = (next) => {
		if (next !== "records" && next !== "log") return;
		setView(next);
		if (next === "log") setLogVisited(true);
	};

	const onSubTabKeyDown = (event, current) => {
		const key = event?.key;
		if (key !== "ArrowRight" && key !== "ArrowLeft" && key !== "Home" && key !== "End") return;
		if (typeof event.preventDefault === "function") event.preventDefault();
		const ids = ["records", "log"];
		const at = ids.indexOf(current);
		const next = key === "Home" ? ids[0]
			: key === "End" ? ids[ids.length - 1]
				: ids[(at + (key === "ArrowRight" ? 1 : ids.length - 1)) % ids.length];
		selectView(next);
		if (typeof document !== "undefined" && typeof document.getElementById === "function") {
			const el = document.getElementById("mem-audit-subtab-" + next);
			if (el && typeof el.focus === "function") el.focus();
		}
	};

	const doCopy = (target, text) => {
		const value = String(text ?? "");
		if (value === "") return;
		Promise.resolve()
			.then(() => copyText(value))
			.then(
				() => setCopyState({ target, ok: true }),
				() => setCopyState({ target, ok: false }),
			);
	};

	// ── 操作记录:动态类型、筛选、搜索 ────────────────────────────────
	// 类型选项从当前数据动态收集:次数多的排前面,同次数按名字排。
	const kindCounts = new Map();
	for (const row of rows) {
		const name = String(row.kind ?? "");
		if (name === "") continue;
		kindCounts.set(name, (kindCounts.get(name) ?? 0) + 1);
	}
	const kinds = [...kindCounts.keys()].sort((a, b) => (kindCounts.get(b) - kindCounts.get(a)) || a.localeCompare(b));

	const readableOf = (name) => {
		const label = KIND_LABEL[name];
		return label === undefined ? null : label(tt);
	};

	const term = query.trim().toLowerCase();
	const visible = rows.filter((row) => {
		if (kind !== "all" && row.kind !== kind) return false;
		if (term === "") return true;
		const rawKind = String(row.kind ?? "").toLowerCase();
		if (rawKind.includes(term)) return true;
		if (String(row.detail ?? "").toLowerCase().includes(term)) return true;
		const readable = readableOf(String(row.kind ?? ""));
		return readable !== null && readable.toLowerCase().includes(term);
	});

	const clearFilters = () => {
		setKind("all");
		setQuery("");
	};

	const tabs = [
		{ id: "records", label: tt("auTabRecords") },
		{ id: "log", label: tt("auTabLog") },
	];

	const tabNodes = h("div", { className: "au-tabs", key: "tabs", role: "tablist", "aria-label": tt("auTitle") }, tabs.map((tab) => {
		const active = view === tab.id;
		return h("button", {
			key: tab.id,
			id: "mem-audit-subtab-" + tab.id,
			type: "button",
			role: "tab",
			"aria-selected": active,
			"aria-controls": "mem-audit-subpanel-" + tab.id,
			tabIndex: active ? 0 : -1,
			"data-audit-view-tab": tab.id,
			className: "au-tab" + (active ? " au-tab-active" : ""),
			onClick: () => selectView(tab.id),
			onKeyDown: (event) => onSubTabKeyDown(event, tab.id),
		}, tab.label);
	}));

	// ── 操作记录子视图 ───────────────────────────────────────────────
	const buildRecords = () => {
		const toolbar = h("div", { className: "au-toolbar", key: "toolbar" }, [
			h("select", {
				key: "kind",
				className: "mem-select au-select",
				value: kind,
				"data-audit-kind": true,
				"aria-label": tt("auFilterKind"),
				onChange: (e) => setKind(e.target.value),
			}, [
				h("option", { key: "all", value: "all" }, tt("auFilterAll")),
				...kinds.map((name) => {
					const readable = readableOf(name);
					return h("option", { key: name, value: name, title: name },
						readable === null ? name : readable + " · " + name);
				}),
			]),
			h(SearchBox, {
				key: "search",
				value: query,
				onChange: setQuery,
				onClear: () => setQuery(""),
				placeholder: tt("auSearchPlaceholder"),
				label: tt("auSearchPlaceholder"),
				clearLabel: tt("commonClear"),
			}),
			h("span", { className: "au-count", key: "count", "data-audit-count": true },
				tt("auCount", { shown: visible.length, total: rows.length })),
			h("button", {
				key: "refresh",
				type: "button",
				className: "mem-btn mem-btn-toolbar",
				"data-action": "audit-refresh",
				disabled: loading,
				onClick: load,
			}, [
				h(Icon, { key: "icon", name: "refresh", size: 14 }),
				h("span", { key: "label" }, loading ? tt("commonLoading") : tt("commonRefresh")),
			]),
		]);

		const scope = h("div", { className: "au-scope", key: "scope", "data-audit-scope": true },
			tt("auScope", { loaded: rows.length, shown: visible.length, limit: AUDIT_LIMIT }));

		const body = [];
		if (loading && rows.length === 0) {
			body.push(h(Skeleton, { key: "loading", lines: 5 }));
		} else {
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
						"data-action": "audit-retry",
						onClick: load,
					}, tt("commonRetry")),
				}));
			}
			if (rows.length === 0) {
				// 加载失败时只给错误横幅:这时候还不知道"到底有没有记录",不能顺手报"空"。
				if (error === "") {
					body.push(h(Empty, { key: "empty", title: tt("auEmptyTitle"), hint: tt("auEmptyHint") }));
				}
			} else if (visible.length === 0) {
				body.push(h(Empty, {
					key: "no-match",
					title: tt("auNoMatchTitle"),
					hint: tt("auNoMatchHint"),
					action: h("button", {
						key: "reset",
						type: "button",
						className: "mem-btn",
						"data-action": "audit-reset",
						onClick: clearFilters,
					}, tt("auResetFilters")),
				}));
			} else {
				const renderRow = (row, index) => {
					const rawKind = String(row.kind ?? "");
					const rawText = rawKind === "" ? "—" : rawKind;
					const readable = rawKind === "" ? null : readableOf(rawKind);
					const rowKey = row.id ?? `${rawKind}:${index}`;
					let kindCell;
					if (readable === null) {
						// 未知 kind:原样展示,不猜含义,也不额外翻译。
						kindCell = h("span", { className: "au-kind", key: "kind", title: rawKind || undefined },
							h("span", { className: "au-kind-label", key: "label" }, rawText));
					} else {
						const target = "kind:" + rawKind;
						const copyLabel = copyState.target === target
							? tt(copyState.ok ? "commonCopied" : "commonCopyFailed")
							: tt("auKindCopy");
						kindCell = h("span", { className: "au-kind", key: "kind", title: rawKind }, [
							h("span", { className: "au-kind-label", key: "label" }, readable),
							h("span", { className: "au-kind-line", key: "raw-line" }, [
								h("code", { className: "au-kind-raw", key: "raw", title: rawKind }, rawKind),
								h("button", {
									key: "copy",
									type: "button",
									className: "au-kind-copy",
									"data-audit-copy": rawKind,
									title: tt("auKindCopy"),
									"aria-label": tt("auKindCopy"),
									onClick: () => doCopy(target, rawKind),
								}, copyLabel),
							]),
						]);
					}
					return h("div", {
						className: "au-row",
						key: rowKey,
						"data-audit-row": true,
						"data-kind": rawKind,
					}, [
						h("span", { className: "au-ts", key: "ts", title: row.ts }, fmtShortTimeSec(row.ts)),
						kindCell,
						h("span", { className: "au-detail", key: "detail" },
							row.detail === undefined || row.detail === "" ? tt("commonNone") : row.detail),
					]);
				};
				const groups = groupAuditRows(visible);
				body.push(h("div", { className: "au-list", key: "list" }, groups.map((group) => h("section", {
					className: "au-day",
					key: group.key === "" ? "unknown-date" : group.key,
					"data-audit-day": group.key === "" ? "unknown" : group.key,
				}, [
					h("div", { className: "au-day-head", key: "head", "data-audit-day-head": group.key === "" ? "unknown" : group.key },
						dayLabelOf(tt, group.key)),
					...group.rows.map((row, index) => renderRow(row, index)),
				]))));
			}
		}
		return [toolbar, scope, ...body];
	};

	// ── 运行日志子视图 ───────────────────────────────────────────────
	const buildLog = () => {
		const data = log.data;
		const lines = data !== null ? data.lines : [];
		const path = data !== null ? data.path : "";
		const limit = data !== null ? data.limit : LOG_LIMIT;
		const errorText = log.error === "log-unavailable" ? tt("auLogUnavailable") : log.error;
		const copyLabel = (target, fallback) => (
			copyState.target === target ? tt(copyState.ok ? "commonCopied" : "commonCopyFailed") : fallback
		);

		const bar = h("div", { className: "au-log-bar", key: "bar" }, [
			path === ""
				? h("span", { className: "au-log-path", key: "path", "data-log-path": true }, tt("auLogNoPath"))
				: h("code", { className: "au-log-path", key: "path", "data-log-path": path, title: path }, path),
			h("div", { className: "au-log-actions", key: "actions" }, [
				h("button", {
					key: "copy-path",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "log-copy-path",
					disabled: path === "",
					onClick: () => doCopy("log-path", path),
				}, copyLabel("log-path", tt("auLogCopyPath"))),
				h("button", {
					key: "copy-content",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "log-copy-content",
					disabled: lines.length === 0,
					onClick: () => doCopy("log-content", lines.join("\n")),
				}, copyLabel("log-content", tt("auLogCopyContent"))),
				h("button", {
					key: "refresh",
					type: "button",
					className: "mem-btn mem-btn-toolbar",
					"data-action": "log-refresh",
					disabled: log.loading === true,
					onClick: loadLog,
				}, [
					h(Icon, { key: "icon", name: "refresh", size: 14 }),
					h("span", { key: "label" }, log.loading === true ? tt("commonLoading") : tt("commonRefresh")),
				]),
			]),
		]);

		const nodes = [bar, h("div", { className: "au-log-note", key: "hint" }, tt("auLogHint"))];
		if (data === null && errorText === "") {
			nodes.push(h("div", { className: "mem-hint", key: "loading", role: "status", "data-log-state": "loading" },
				tt("auLogLoading")));
			nodes.push(h(Skeleton, { key: "skeleton", lines: 4 }));
			return nodes;
		}
		if (errorText !== "") {
			const title = data === null ? tt("auLogFailedTitle") : tt("auLogStaleTitle");
			nodes.push(h(Banner, {
				key: "error",
				tone: "error",
				title,
				children: errorText,
				action: h("button", {
					key: "retry",
					type: "button",
					className: "mem-btn",
					"data-action": "log-retry",
					onClick: loadLog,
				}, tt("commonRetry")),
			}));
		}
		if (data !== null) {
			if (lines.length === 0) {
				if (errorText === "") {
					nodes.push(h("div", { className: "mem-hint", key: "empty", "data-log-state": "empty" }, tt("auLogEmpty")));
				}
			} else {
				nodes.push(h("div", { className: "au-log-meta", key: "meta", "data-log-meta": true },
					tt("auLogTail", { n: lines.length, limit })));
				nodes.push(h("pre", { className: "au-log-lines", key: "lines", "data-log-lines": true }, lines.join("\n")));
			}
		}
		return nodes;
	};

	const activeId = view === "log" ? "log" : "records";
	return h(Card, {
		title: tt("auTitle"),
		sub: tt("auSub"),
		children: [
			tabNodes,
			h("div", {
				key: "panel",
				id: "mem-audit-subpanel-" + activeId,
				role: "tabpanel",
				"aria-labelledby": "mem-audit-subtab-" + activeId,
				"data-audit-view-panel": activeId,
			}, view === "log" ? buildLog() : buildRecords()),
		],
	});
}

export default AuditCard;
