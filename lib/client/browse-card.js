/**
 * 记忆页(§18)：三个子视图共用一套主从布局。
 *
 *  - 长期记忆：只列普通记忆(event / pending)，主从浏览，写操作只在详情里发生；
 *  - 刚说过的话：只读热缓冲原文，按工作区 / 时间 / 字面词筛选；
 *  - 按主题：整理层的主题概览，点一个主题带精确 topic + workspaceId 跳回长期记忆。
 *
 * 列表刷新失败保留上次结果并标明；详情加载/写操作失败在详情栏就地显示，不丢到列表顶部。
 */
import { react, api, copyText, fmtWhen, fmtCount } from "./runtime.js";
import { Banner, Empty, Skeleton, Icon, Badge, SearchBox } from "./components.js";
import { MemoryDetailView, MemoryBadges } from "./browse-detail.js";

const PAGE = 50;
const HOT_PAGE = 20;

const STATUS_TABS = [["all", "memAll"], ["active", "memActive"], ["staged", "memStaged"], ["archived", "memArchived"]];
const KIND_TABS = [["", "memKindAll"], ["event", "memKindEvent"], ["pending", "memKindPending"], ["note", "memKindNote"]];
const SORTS = [["new", "memSortNew"], ["old", "memSortOld"], ["importance", "memSortImportance"]];
const HOT_RANGES = [["all", "memHotRangeAll"], ["1", "memHotRange1"], ["7", "memHotRange7"], ["30", "memHotRange30"]];
const SUBVIEWS = [["long", "memViewLong", "memViewLongHint"], ["hot", "memViewHot", "memViewHotHint"], ["topics", "memViewTopics", "memViewTopicsHint"]];

function mergeWorkspaces(previous, incoming) {
	const map = new Map();
	for (const row of Array.isArray(previous) ? previous : []) {
		if (row && typeof row === "object" && row.id !== undefined) map.set(String(row.id), { ...row });
	}
	for (const row of Array.isArray(incoming) ? incoming : []) {
		if (row && typeof row === "object" && row.id !== undefined) {
			const existing = map.get(String(row.id));
			map.set(String(row.id), { ...(existing ?? {}), ...row, count: row.count ?? existing?.count ?? 0 });
		}
	}
	return [...map.values()];
}

function hotRangeSince(range) {
	const days = Number(range);
	if (!Number.isFinite(days) || days <= 0) return undefined;
	return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

// ── 长期记忆 ──────────────────────────────────────────────────────────────

function MemoryRow({ row, t, selected, showScore, onOpen }) {
	const { h } = react;
	const content = typeof row.content === "string" ? row.content : "";
	const isNote = row.kind === "note";
	const noteTitle = typeof row.title === "string" && row.title.trim() !== "" ? row.title : t("memKindNote");
	const noteScope = typeof row.scopeNote === "string" ? row.scopeNote : "";
	const summary = isNote && Array.isArray(row.blocks)
		? row.blocks.find((block) => block?.role === "summary" && typeof block?.text === "string" && block.text !== "")
		: undefined;
	const noteBody = summary?.text ?? content;
	const shownTime = isNote ? (row.updatedAt ?? row.createdAt) : row.createdAt;
	const open = () => onOpen(row);
	return h("div", {
		className: "mem-item" + (selected ? " mem-item-active" : ""),
		role: "button", tabIndex: 0, "aria-pressed": selected === true,
		"data-memory-id": row.id,
		"data-memory": row.id,
		"data-memory-kind": row.kind ?? "",
		onClick: open,
		onKeyDown: (event) => {
			if (event?.key === "Enter" || event?.key === " ") { event.preventDefault?.(); open(); }
		},
	}, [
		h("div", { key: "main", className: "mem-item-main" }, [
			h("div", { key: "content", className: "mem-item-content" + (isNote ? " mem-item-note-content" : ""), "data-note-row": isNote ? "true" : undefined },
				isNote ? [
					h("span", { key: "title", className: "mem-item-note-title", "data-note-title": "true" }, noteTitle),
					noteScope === "" ? null : h("span", { key: "scope", className: "mem-item-note-scope", "data-note-scope": "true" }, t("memNoteScope") + ": " + noteScope),
					noteBody === "" ? null : h("span", { key: "body", className: "mem-item-note-body" }, noteBody),
				] : (content === "" ? t("commonNoData") : content)),
			h("div", { key: "meta", className: "mem-item-meta" }, [
				h("span", { key: "badges", className: "mem-item-badges" }, h(MemoryBadges, { row, t })),
				row.workspaceLabel ? h("span", { key: "ws", className: "mem-item-workspace", title: String(row.workspaceLabel) }, String(row.workspaceLabel)) : null,
				h("span", { key: "time", className: "mem-item-time", title: String(shownTime ?? "") }, fmtWhen(shownTime)),
				showScore && row.score !== undefined && row.score !== null && Number.isFinite(Number(row.score))
					? h("span", { key: "score", className: "mem-item-num" }, t("memScore") + " " + Number(row.score).toFixed(2))
					: null,
			]),
		]),
		h("span", { key: "chev", className: "mem-item-chevron", "aria-hidden": "true" }, h(Icon, { name: "chevron", size: 13 })),
	]);
}

function TopicChip({ t, topicFilter, onClear }) {
	const { h } = react;
	if (!topicFilter) return null;
	return h("div", { key: "topic-chip", className: "mem-topic-chip", "data-topic-filter": topicFilter.topic }, [
		h("span", { key: "label" }, t("memTopicFilter", { topic: topicFilter.label ?? topicFilter.topic })),
		h("button", {
			key: "clear", type: "button", className: "mem-topic-chip-clear",
			"aria-label": t("memTopicFilterClear"), title: t("memTopicFilterClear"),
			onClick: onClear,
		}, "×"),
	]);
}

function LongTermView({ t, refreshKey, deepLink, topicIntent, store, overview, workspaces, onWorkspaces, hiddenIds, hideSeq }) {
	const { h, useState, useEffect } = react;
	const [rows, setRows] = useState([]);
	const [total, setTotal] = useState(0);
	const [facets, setFacets] = useState(null);
	const [status, setStatus] = useState("all");
	const [kind, setKind] = useState("");
	const [workspaceId, setWorkspaceId] = useState("");
	const [sort, setSort] = useState("new");
	const [query, setQuery] = useState("");
	const [topicFilter, setTopicFilter] = useState(null);
	const [semantic, setSemantic] = useState(false);
	const [searchMeta, setSearchMeta] = useState(null);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [error, setError] = useState("");
	const [loadMoreError, setLoadMoreError] = useState("");
	const [selected, setSelected] = useState(null);
	const [detail, setDetail] = useState({ loading: false, error: "", row: null, data: null });
	const [busyId, setBusyId] = useState("");
	const [actionError, setActionError] = useState("");
	const [copied, setCopied] = useState("");
	const [hideConfirm, setHideConfirm] = useState("");
	const [expand, setExpand] = useState({ open: false, loading: false, error: "", text: "" });
	const [seq] = useState(() => ({ n: 0 }));
	const [detailSeq] = useState(() => ({ n: 0, selectedId: null }));
	const [expandSeq] = useState(() => ({ n: 0 }));
	const [live] = useState(() => ({ busyId: "" }));
	// 已确认彻底隐藏的记录 id:本页立即剔除行/详情正文,并过滤晚到的旧响应;不依赖重载是否成功。
	const [hiddenSet] = useState(() => new Set());

	function reload(offset = 0) {
		const mine = ++seq.n;
		const needle = query.trim();
		if (offset === 0) {
			setLoading(true);
			setError("");
			setLoadMoreError("");
		} else {
			setLoadingMore(true);
			setLoadMoreError("");
		}
		if (semantic && needle === "") {
			setRows([]);
			setTotal(0);
			setFacets(null);
			setSearchMeta(null);
			setLoading(false);
			setLoadingMore(false);
			return;
		}
		if (semantic && needle !== "") {
			api("search", { query: needle, limit: 50, scope: "memory" })
				.then((body) => {
					if (mine !== seq.n) return;
					const hits = (Array.isArray(body.rows) ? body.rows : [])
						.filter((row) => row !== null && typeof row === "object" && !hiddenSet.has(row.id));
					setRows(hits);
					setTotal(hits.length);
					setFacets(null);
					setSearchMeta({
						matchedBy: body.matchedBy === "semantic" ? "semantic" : "literal",
						semanticAvailable: body.semanticAvailable !== false,
						semanticReason: typeof body.semanticBlockedReason === "string" ? body.semanticBlockedReason : "",
					});
					setError("");
					setLoading(false);
					setLoadingMore(false);
				})
				.catch((reason) => {
					if (mine !== seq.n) return;
					setError(String(reason?.message ?? reason));
					setLoading(false);
					setLoadingMore(false);
					if (offset > 0) setLoadMoreError(String(reason?.message ?? reason));
				});
			return;
		}
		setSearchMeta(null);
		api("list", {
			scope: "memory",
			status: status === "all" ? undefined : status,
			kind: kind === "" ? undefined : kind,
			workspaceId: workspaceId === "" ? undefined : workspaceId,
			topic: topicFilter?.topic ?? undefined,
			query: needle === "" ? undefined : needle,
			sort,
			offset,
			limit: PAGE,
		})
			.then((body) => {
				if (mine !== seq.n) return;
				const incoming = (Array.isArray(body.rows) ? body.rows : [])
					.filter((row) => row !== null && typeof row === "object" && !hiddenSet.has(row.id));
				setRows((prev) => (offset > 0 ? [...prev, ...incoming] : incoming));
				setTotal(Number.isFinite(Number(body.total)) ? Number(body.total) : incoming.length);
				const nextFacets = body.facets !== null && typeof body.facets === "object" ? body.facets : null;
				setFacets(nextFacets);
				if (nextFacets !== null && Array.isArray(nextFacets.workspaces) && typeof onWorkspaces === "function") {
					onWorkspaces(nextFacets.workspaces);
				}
				setError("");
				setLoading(false);
				setLoadingMore(false);
			})
			.catch((reason) => {
				if (mine !== seq.n) return;
				const message = String(reason?.message ?? reason);
				if (offset > 0) setLoadMoreError(message);
				else setError(message);
				setLoading(false);
				setLoadingMore(false);
			});
	}

	useEffect(() => {
		const incoming = Array.isArray(hiddenIds) ? hiddenIds : [];
		let changed = false;
		for (const id of incoming) {
			if (typeof id === "string" && id !== "" && !hiddenSet.has(id)) {
				hiddenSet.add(id);
				changed = true;
			}
		}
		if (!changed) return;
		// 另一页签隐藏了同源笔记/记忆:不等重载先剔除旧行;详情正展示受影响项则立即关闭并作废在途请求。
		setRows((prev) => prev.filter((row) => !hiddenSet.has(row.id)));
		setHideConfirm((prev) => (prev !== "" && hiddenSet.has(prev) ? "" : prev));
		if ((detailSeq.selectedId !== null && hiddenSet.has(detailSeq.selectedId))
			|| (selected !== null && typeof selected?.id === "string" && hiddenSet.has(selected.id))) {
			back();
		}
	}, [hideSeq, hiddenIds]);

	// 筛选/排序/页头刷新立即生效；文字搜索防抖 250ms。
	useEffect(() => {
		const timer = setTimeout(() => reload(0), query.trim() === "" ? 0 : 250);
		return () => clearTimeout(timer);
	}, [status, kind, workspaceId, sort, semantic, topicFilter?.topic, query, refreshKey]);

	useEffect(() => {
		if (!topicIntent || typeof topicIntent.topic !== "string") return;
		setStatus("all");
		setKind("");
		setSort("new");
		setQuery("");
		setSemantic(false);
		setWorkspaceId(topicIntent.workspaceId ?? "");
		setTopicFilter({ topic: topicIntent.topic, label: topicIntent.label ?? topicIntent.topic });
		setSelected(null);
		// 依赖 at 作为一次性动作序号；同一主题再次从主题页点入也重新应用。
	}, [topicIntent?.at]);

	useEffect(() => {
		if (!deepLink || typeof deepLink.id !== "string" || deepLink.id === "") return;
		openDetail({ id: deepLink.id });
	}, [deepLink?.at]);

	useEffect(() => {
		if (hideConfirm === "") return undefined;
		if (typeof document === "undefined" || typeof document.addEventListener !== "function") return undefined;
		const onKeyDown = (event) => { if (event.key === "Escape") setHideConfirm(""); };
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [hideConfirm]);

	useEffect(() => () => { seq.n += 1; detailSeq.n += 1; expandSeq.n += 1; }, []);

	const applyDetail = (data, fallbackRow) => {
		const row = data !== null && typeof data === "object" && data.row !== null && typeof data.row === "object"
			? data.row : fallbackRow;
		setSelected(row);
		setDetail({ loading: false, error: "", row, data });
	};

	function openDetail(row) {
		const mine = ++detailSeq.n;
		detailSeq.selectedId = row.id;
		expandSeq.n += 1;
		setSelected(row);
		setHideConfirm("");
		setActionError("");
		setCopied("");
		setExpand({ open: false, loading: false, error: "", text: "" });
		setDetail({ loading: true, error: "", row: null, data: null });
		api("detail", { id: row.id })
			.then((data) => {
				if (mine !== detailSeq.n) return;
				if (data.ok !== true) throw new Error(data.error ?? t("memDetailError"));
				applyDetail(data, row);
			})
			.catch((reason) => {
				if (mine !== detailSeq.n) return;
				setDetail({ loading: false, error: String(reason?.message ?? reason), row: null, data: null });
			});
	}

	const retryDetail = () => { if (selected !== null) openDetail(selected); };

	function back() {
		detailSeq.n += 1;
		detailSeq.selectedId = null;
		expandSeq.n += 1;
		setSelected(null);
		setHideConfirm("");
		setActionError("");
		setCopied("");
		setExpand({ open: false, loading: false, error: "", text: "" });
		setDetail({ loading: false, error: "", row: null, data: null });
	}

	const refreshSelected = (id, fallbackRow) => {
		const mine = ++detailSeq.n;
		expandSeq.n += 1;
		setExpand({ open: false, loading: false, error: "", text: "" });
		setDetail((prev) => ({ ...prev, loading: true, error: "" }));
		api("detail", { id })
			.then((data) => {
				if (mine !== detailSeq.n) return;
				if (data.ok !== true) throw new Error(data.error ?? t("memDetailError"));
				applyDetail(data, fallbackRow);
			})
			.catch((reason) => {
				if (mine !== detailSeq.n) return;
				setDetail((prev) => ({ ...prev, loading: false, error: String(reason?.message ?? reason) }));
			});
	};

	const act = (action, row, extra) => {
		const viewToken = detailSeq.selectedId === row.id ? detailSeq.n : 0;
		live.busyId = row.id;
		setBusyId(row.id);
		setHideConfirm("");
		setActionError("");
		api(action, { id: row.id, ...(extra ?? {}) })
			.then((resp) => {
				if (live.busyId === row.id) {
					live.busyId = "";
					setBusyId("");
				}
				const stillViewing = viewToken !== 0 && detailSeq.selectedId === row.id && detailSeq.n === viewToken;
				const isHide = action === "hide" || resp?.hidden === true;
				if (isHide) {
					// 按响应目标 id + notesAffected 本地剔除受影响行;详情正在展示其中任一项就立即关闭清空。
					const affected = new Set([row.id]);
					if (typeof resp?.id === "string" && resp.id !== "") affected.add(resp.id);
					if (Array.isArray(resp?.notesAffected)) {
						for (const id of resp.notesAffected) {
							if (typeof id === "string" && id !== "") affected.add(id);
						}
					}
					for (const id of affected) hiddenSet.add(id);
					setRows((prev) => prev.filter((item) => !affected.has(item.id)));
					const viewingAffected = detailSeq.selectedId !== null && affected.has(detailSeq.selectedId);
					if (stillViewing || viewingAffected) back();
					if (store && typeof store.afterHide === "function") store.afterHide([...affected], "memories");
					else if (store && typeof store.afterMutation === "function") store.afterMutation("memories");
					reload(0);
					return;
				}
				if (stillViewing) {
					refreshSelected(row.id, row);
				}
				reload(0);
				if (store && typeof store.afterMutation === "function") store.afterMutation("memories");
			})
			.catch((reason) => {
				if (live.busyId === row.id) {
					live.busyId = "";
					setBusyId("");
				}
				if (viewToken !== 0 && detailSeq.selectedId === row.id && detailSeq.n === viewToken) {
					setActionError(String(reason?.message ?? reason));
				}
			});
	};

	const onExpand = (data) => {
		const mine = ++expandSeq.n;
		const viewToken = detailSeq.selectedId === data.id ? detailSeq.n : 0;
		setExpand({ open: true, loading: true, error: "", text: "" });
		api("expandSource", { id: data.id })
			.then((body) => {
				if (mine !== expandSeq.n || viewToken === 0 || detailSeq.n !== viewToken || detailSeq.selectedId !== data.id) return;
				setExpand({ open: true, loading: false, error: "", text: typeof body.text === "string" ? body.text : "" });
			})
			.catch((reason) => {
				if (mine !== expandSeq.n || viewToken === 0 || detailSeq.n !== viewToken || detailSeq.selectedId !== data.id) return;
				setExpand({ open: true, loading: false, error: String(reason?.message ?? reason), text: "" });
			});
	};

	const onCopy = (text, key) => {
		copyText(text)
			.then(() => { setCopied(key); setActionError(""); })
			.catch(() => setActionError(t("commonCopyFailed")));
	};

	const toggleSemantic = () => {
		const next = !semantic;
		seq.n += 1;
		setSemantic(next);
		setRows([]);
		setTotal(0);
		setSearchMeta(null);
		setFacets(null);
		setError("");
		setTopicFilter(null);
		setLoading(next && query.trim() !== "");
	};

	const searching = query.trim() !== "";
	const semanticHits = semantic && searchMeta?.matchedBy === "semantic";
	const showSemanticFallback = semantic && !loading && searchMeta?.matchedBy === "literal";
	const canPage = !semantic || !searching;
	const statusCounts = facets?.status ?? { active: 0, staged: 0, archived: 0 };
	const allCount = (Number(statusCounts.active) || 0) + (Number(statusCounts.staged) || 0) + (Number(statusCounts.archived) || 0);
	const counts = { all: allCount, active: statusCounts.active, staged: statusCounts.staged, archived: statusCounts.archived };
	const kindCounts = facets?.kinds ?? {};
	const workspaceRows = Array.isArray(facets?.workspaces) ? facets.workspaces : [];
	const filtersActive = status !== "all" || kind !== "" || workspaceId !== "" || searching || topicFilter !== null;
	// 渲染时再按共享墓碑过滤一次:已确认隐藏的行即使还在旧 rows 里(重载慢/失败)也不展示正文。
	const renderHidden = new Set(hiddenSet);
	for (const id of Array.isArray(hiddenIds) ? hiddenIds : []) {
		if (typeof id === "string" && id !== "") renderHidden.add(id);
	}
	const visibleRows = rows.filter((row) => row !== null && typeof row === "object" && !renderHidden.has(row.id));
	const visibleSelected = selected !== null && typeof selected === "object" && !renderHidden.has(selected.id) ? selected : null;
	const countText = searching && semantic ? t("memSemanticShownCount", { n: visibleRows.length }) : t("memCount", { n: total });

	let empty = null;
	if (!loading && visibleRows.length === 0 && error === "") {
		if (semantic && !searching) empty = h(Empty, { key: "empty-semantic-idle", title: t("memSemanticIdleEmptyTitle"), hint: t("memSemanticIdleEmptyHint") });
		else if (searching) empty = h(Empty, {
			key: "empty-search", title: t("memNoSearchTitle"),
			hint: semantic ? t("memNoSemanticSearchHint") : t("memNoSearchHint"),
		});
		else if (filtersActive) empty = h(Empty, { key: "empty-filter", title: t("memNoFilterTitle"), hint: t("memNoFilterHint") });
		else empty = h(Empty, { key: "empty-pool", title: t("memPoolEmptyTitle"), hint: t("memPoolEmptyHint") });
	}

	const listPane = h("div", { key: "list-pane", className: "mem-list-pane" }, [
		loading && visibleRows.length === 0 ? h(Skeleton, { key: "loading", lines: 5 }) : null,
		empty,
		visibleRows.length === 0 ? null : h("div", { key: "list", className: "mem-list", "aria-busy": loading }, [
			h("div", { key: "count", className: "mem-list-head" }, [
				h("span", { key: "total", className: "mem-wrap" }, [
					countText,
					searching && semanticHits ? h(Badge, { key: "chip", tone: "info", children: t("memSemanticHits") }) : null,
				]),
				h("span", { key: "shown", className: "mem-hint" }, searching && semantic
					? t("memSemanticLimit", { max: 50 })
					: t("memShown", { shown: visibleRows.length, total })),
			]),
			...visibleRows.map((row) => h(MemoryRow, {
				key: row.id, row, t, selected: selected?.id === row.id,
				showScore: semanticHits, onOpen: (picked) => openDetail(picked),
			})),
			loadMoreError === "" ? null : h("div", { key: "more-error", className: "mem-hint mem-load-more-error", role: "alert" }, t("memHotLoadMoreFailed", { reason: loadMoreError })),
			visibleRows.length < total && canPage
				? h("button", {
					key: "more", type: "button", className: "mem-btn mem-load-more",
					"data-action": "memories-load-more", disabled: loading || loadingMore,
					onClick: () => reload(visibleRows.length),
				}, loadingMore ? t("commonLoading") : t("memLoadMore") + " (" + visibleRows.length + "/" + total + ")")
				: null,
		]),
	]);

	const detailPane = h("div", { key: "detail-pane", className: "mem-detail-pane" },
		visibleSelected !== null
			? h(MemoryDetailView, {
				row: visibleSelected, t, busy: busyId === visibleSelected.id, actionError, detail, onRetry: retryDetail,
				onBack: back, onCopy, copied, hideConfirm, onConfirmHide: setHideConfirm, act, expand, onExpand,
			})
			: h("div", { key: "placeholder", className: "mem-detail-placeholder" }, [
				h(Icon, { key: "icon", name: "memories", size: 22 }),
				h("div", { key: "title", className: "mem-detail-placeholder-title" }, t("memSelectDetail")),
				h("div", { key: "hint", className: "mem-hint" }, t("memSelectDetailHint")),
			]));

	return h("div", { className: "mem-long", "data-memory-view": "long" }, [
		h("div", { key: "toolbar", className: "mem-toolbar" }, [
			h(SearchBox, {
				key: "search", value: query, onChange: setQuery, onClear: () => setQuery(""),
				placeholder: t("memSearchPlaceholder"), label: t("memSearchPlaceholder"), clearLabel: t("commonClear"),
			}),
			h("button", {
				key: "semantic", type: "button", className: "mem-filter mem-semantic-toggle" + (semantic ? " mem-filter-active" : ""),
				"aria-pressed": semantic, "data-semantic-toggle": "1", title: t("memSemanticToggleHint"),
				onClick: toggleSemantic,
			}, t("memSemanticToggle")),
			h("select", {
				key: "sort", className: "mem-select", value: sort, disabled: semantic,
				"aria-label": t("memSortLabel"), "data-sort": "long",
				onChange: (event) => setSort(event.target.value),
			}, SORTS.map(([value, label]) => h("option", { key: value, value }, t(label)))),
		]),
		semantic ? h("div", { key: "semantic-note", className: "mem-hint", "data-semantic-note": searching ? "active" : "idle" },
			searching ? t("memSemanticHint") : t("memSemanticIdleHint")) : null,
		h("div", { key: "filters", className: "mem-filters", role: "group", "aria-label": t("memFiltersLabel") }, [
			h("div", { key: "status", className: "mem-filter-group" }, STATUS_TABS.map(([value, label]) => h("button", {
				key: value, type: "button", className: "mem-filter" + (status === value ? " mem-filter-active" : ""),
				"aria-pressed": status === value, disabled: semantic, "data-filter-status": value,
				onClick: () => setStatus(value),
			}, [t(label), facets === null ? null : h("span", { key: "n", className: "mem-filter-count" }, String(counts[value] ?? 0))]))),
			h("div", { key: "kind", className: "mem-filter-group" }, KIND_TABS.map(([value, label]) => h("button", {
				key: value === "" ? "any" : value, type: "button", className: "mem-filter" + (kind === value ? " mem-filter-active" : ""),
				"aria-pressed": kind === value, disabled: semantic, "data-filter-kind": value === "" ? "all" : value,
				onClick: () => setKind(value),
			}, [t(label), value === "" || facets === null ? null : h("span", { key: "n", className: "mem-filter-count" }, String(kindCounts[value] ?? 0))]))),
			h("select", {
				key: "workspace", className: "mem-select", value: workspaceId, disabled: semantic,
				"aria-label": t("memWorkspaceLabel"), "data-filter-workspace": "long-select",
				onChange: (event) => { setWorkspaceId(event.target.value); setTopicFilter(null); },
			}, [
				h("option", { key: "all", value: "" }, t("memWorkspaceAll")),
				...workspaceRows.map((row) => h("option", { key: row.id, value: row.id }, `${row.label ?? row.id} (${row.count ?? 0})`)),
			]),
		]),
		h(TopicChip, { key: "topic-chip", t, topicFilter, onClear: () => setTopicFilter(null) }),
		error === "" ? null : h(Banner, {
			key: "error", tone: "error", title: visibleRows.length > 0 ? t("commonError") : t("commonError"),
			children: visibleRows.length > 0 ? t("memListStale", { reason: error }) : error,
			action: h("button", { key: "retry", type: "button", className: "mem-btn mem-btn-sm", "data-action": "memories-retry", onClick: () => reload(0) }, t("commonRetry")),
		}),
		showSemanticFallback ? h(Banner, {
			key: "semantic-fallback", tone: "warn",
			children: searchMeta.semanticAvailable
				? t("memSemanticFallback")
				: t("memSemanticUnavailable", { reason: searchMeta.semanticReason !== "" ? searchMeta.semanticReason : t("memSemanticUnavailableReason") }),
		}) : null,
		h("div", { key: "split", className: "mem-split" + (selected !== null ? " has-detail" : "") }, [listPane, detailPane]),
	]);
}

// ── 热缓冲(只读)───────────────────────────────────────────────────────────

function HotView({ t, refreshKey, workspaces }) {
	const { h, useState, useEffect } = react;
	const [rows, setRows] = useState([]);
	const [total, setTotal] = useState(0);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [error, setError] = useState("");
	const [loadMoreError, setLoadMoreError] = useState("");
	const [query, setQuery] = useState("");
	const [workspaceId, setWorkspaceId] = useState("");
	const [range, setRange] = useState("all");
	const [selected, setSelected] = useState(null);
	const [detail, setDetail] = useState({ loading: false, error: "", row: null, data: null });
	const [copied, setCopied] = useState("");
	const [actionError, setActionError] = useState("");
	const [expand, setExpand] = useState({ open: false, loading: false, error: "", text: "" });
	const [seq] = useState(() => ({ n: 0 }));
	const [detailSeq] = useState(() => ({ n: 0, selectedId: null }));
	const [expandSeq] = useState(() => ({ n: 0 }));

	function reload(offset = 0) {
		const mine = ++seq.n;
		if (offset === 0) { setLoading(true); setError(""); setLoadMoreError(""); }
		else { setLoadingMore(true); setLoadMoreError(""); }
		const needle = query.trim();
		api("hotList", {
			query: needle === "" ? undefined : needle,
			workspaceId: workspaceId === "" ? undefined : workspaceId,
			since: hotRangeSince(range),
			limit: HOT_PAGE,
			offset,
		})
			.then((body) => {
				if (mine !== seq.n) return;
				const incoming = Array.isArray(body.rows) ? body.rows : [];
				setRows((prev) => (offset > 0 ? [...prev, ...incoming] : incoming));
				setTotal(Number.isFinite(Number(body.total)) ? Number(body.total) : incoming.length);
				setError(""); setLoading(false); setLoadingMore(false);
			})
			.catch((reason) => {
				if (mine !== seq.n) return;
				const message = String(reason?.message ?? reason);
				if (offset > 0) setLoadMoreError(message); else setError(message);
				setLoading(false); setLoadingMore(false);
			});
	}

	useEffect(() => {
		const timer = setTimeout(() => reload(0), query.trim() === "" ? 0 : 200);
		return () => clearTimeout(timer);
	}, [query, workspaceId, range, refreshKey]);

	useEffect(() => () => { seq.n += 1; detailSeq.n += 1; expandSeq.n += 1; }, []);

	const detailOf = (data, fallback) => {
		const row = data !== null && typeof data === "object" && data.row !== null && typeof data.row === "object" ? data.row : fallback;
		setSelected(row);
		setDetail({ loading: false, error: "", row, data });
	};

	const openDetail = (row) => {
		const mine = ++detailSeq.n;
		detailSeq.selectedId = row.id;
		expandSeq.n += 1;
		setSelected(row);
		setDetail({ loading: true, error: "", row: null, data: null });
		setCopied("");
		setActionError("");
		setExpand({ open: false, loading: false, error: "", text: "" });
		api("detail", { id: row.id })
			.then((data) => {
				if (mine !== detailSeq.n) return;
				if (data.ok !== true) throw new Error(data.error ?? t("memDetailError"));
				detailOf(data, row);
			})
			.catch((reason) => {
				if (mine !== detailSeq.n) return;
				setDetail({ loading: false, error: String(reason?.message ?? reason), row: null, data: null });
			});
	};

	const back = () => {
		detailSeq.n += 1;
		detailSeq.selectedId = null;
		expandSeq.n += 1;
		setSelected(null);
		setDetail({ loading: false, error: "", row: null, data: null });
		setCopied("");
		setActionError("");
	};

	const onCopy = (text, key) => {
		copyText(text)
			.then(() => { setCopied(key); setActionError(""); })
			.catch(() => setActionError(t("commonCopyFailed")));
	};
	const onExpand = (data) => {
		const mine = ++expandSeq.n;
		const viewToken = detailSeq.selectedId === data.id ? detailSeq.n : 0;
		setExpand({ open: true, loading: true, error: "", text: "" });
		api("expandSource", { id: data.id })
			.then((body) => {
				if (mine !== expandSeq.n || viewToken === 0 || detailSeq.n !== viewToken || detailSeq.selectedId !== data.id) return;
				setExpand({ open: true, loading: false, error: "", text: typeof body.text === "string" ? body.text : "" });
			})
			.catch((reason) => {
				if (mine !== expandSeq.n || viewToken === 0 || detailSeq.n !== viewToken || detailSeq.selectedId !== data.id) return;
				setExpand({ open: true, loading: false, error: String(reason?.message ?? reason), text: "" });
			});
	};

	const fromFacets = Array.isArray(workspaces) ? workspaces : [];
	const rowWorkspaces = rows.filter((row) => row.workspaceId !== undefined && row.workspaceId !== "").map((row) => ({
		id: row.workspaceId, label: row.workspaceLabel || row.workspaceId, count: 0,
	}));
	const workspaceOptions = mergeWorkspaces(fromFacets, rowWorkspaces);
	const filtered = query.trim() !== "" || workspaceId !== "" || range !== "all";
	const countText = t("memHotCount", { total, shown: rows.length });

	let empty = null;
	if (!loading && rows.length === 0 && error === "") {
		empty = filtered
			? h(Empty, { key: "hot-no-match", title: t("memHotNoMatchTitle"), hint: t("memHotNoMatchHint") })
			: h(Empty, { key: "hot-empty", title: t("memHotEmptyTitle"), hint: t("memHotEmptyHint") });
	}

	const listPane = h("div", { key: "hot-list-pane", className: "mem-list-pane" }, [
		loading && rows.length === 0 ? h(Skeleton, { key: "loading", lines: 5 }) : null,
		empty,
		rows.length === 0 ? null : h("div", { key: "list", className: "mem-list", "aria-busy": loading }, [
			h("div", { key: "count", className: "mem-list-head" }, h("span", { key: "total", className: "mem-wrap" }, countText)),
			...rows.map((row) => h("div", {
				key: row.id, className: "mem-item" + (selected?.id === row.id ? " mem-item-active" : ""),
				role: "button", tabIndex: 0, "aria-pressed": selected?.id === row.id,
				"data-hot-id": row.id,
				onClick: () => openDetail(row),
				onKeyDown: (event) => { if (event?.key === "Enter" || event?.key === " ") { event.preventDefault?.(); openDetail(row); } },
			}, [
				h("div", { key: "main", className: "mem-item-main" }, [
					h("div", { key: "content", className: "mem-item-content" }, typeof row.excerpt === "string" && row.excerpt !== "" ? row.excerpt : t("commonNoData")),
					h("div", { key: "meta", className: "mem-item-meta" }, [
						h("span", { key: "badges", className: "mem-item-badges" }, h(MemoryBadges, { row, t, hot: true })),
						row.workspaceLabel ? h("span", { key: "ws", className: "mem-item-workspace", title: String(row.workspaceLabel) }, String(row.workspaceLabel)) : null,
						h("span", { key: "time", className: "mem-item-time" }, fmtWhen(row.createdAt)),
					]),
				]),
				h("span", { key: "chev", className: "mem-item-chevron", "aria-hidden": "true" }, h(Icon, { name: "chevron", size: 13 })),
			])),
			loadMoreError === "" ? null : h("div", { key: "more-error", className: "mem-hint mem-load-more-error", role: "alert" }, t("memHotLoadMoreFailed", { reason: loadMoreError })),
			rows.length < total ? h("button", {
				key: "more", type: "button", className: "mem-btn mem-load-more",
				"data-action": "hot-load-more", disabled: loading || loadingMore,
				onClick: () => reload(rows.length),
			}, loadingMore ? t("commonLoading") : t("memLoadMore") + " (" + rows.length + "/" + total + ")") : null,
		]),
	]);

	const detailPane = h("div", { key: "hot-detail-pane", className: "mem-detail-pane" },
		selected !== null
			? h(MemoryDetailView, {
				row: selected, t, busy: false, actionError, detail, hot: true,
				onRetry: () => openDetail(selected), onBack: back, onCopy, copied, expand, onExpand,
			})
			: h("div", { key: "placeholder", className: "mem-detail-placeholder" }, [
				h(Icon, { key: "icon", name: "clock", size: 22 }),
				h("div", { key: "title", className: "mem-detail-placeholder-title" }, t("memHotDetailTitle")),
				h("div", { key: "hint", className: "mem-hint" }, t("memHotReadOnly")),
			]));

	return h("div", { className: "mem-hot", "data-memory-view": "hot" }, [
		h("div", { key: "toolbar", className: "mem-hot-toolbar" }, [
			h(SearchBox, {
				key: "search", value: query, onChange: setQuery, onClear: () => setQuery(""),
				placeholder: t("memHotSearchPlaceholder"), label: t("memHotSearchPlaceholder"), clearLabel: t("commonClear"),
			}),
			h("select", {
				key: "range", className: "mem-select", value: range, "aria-label": t("memHotFilterLabel"),
				"data-filter-range": "hot", onChange: (event) => setRange(event.target.value),
			}, HOT_RANGES.map(([value, label]) => h("option", { key: value, value }, t(label)))),
			h("select", {
				key: "workspace", className: "mem-select", value: workspaceId, "aria-label": t("memWorkspaceLabel"),
				"data-filter-workspace": "hot-select", onChange: (event) => setWorkspaceId(event.target.value),
			}, [
				h("option", { key: "all", value: "" }, t("memWorkspaceAll")),
				...workspaceOptions.map((row) => h("option", { key: row.id, value: row.id }, row.label ?? row.id)),
			]),
		]),
		error === "" ? null : h(Banner, {
			key: "error", tone: "error", title: t("commonError"),
			children: rows.length > 0 ? t("memListStale", { reason: error }) : error,
			action: h("button", { key: "retry", type: "button", className: "mem-btn mem-btn-sm", "data-action": "hot-retry", onClick: () => reload(0) }, t("commonRetry")),
		}),
		h("div", { key: "split", className: "mem-split" + (selected !== null ? " has-detail" : "") }, [listPane, detailPane]),
	]);
}

// ── 按主题 ────────────────────────────────────────────────────────────────

function TopicsView({ t, overview, onOpenTopic }) {
	const { h } = react;
	const data = overview?.data ?? null;
	const topics = data?.topics ?? {};
	const rows = Array.isArray(topics.rows) ? topics.rows : [];
	const loading = overview?.loading === true && data === null;
	const error = overview?.error ?? "";
	const reload = () => (typeof overview?.reload === "function" ? overview.reload() : null);
	const parts = [];
	if (error !== "" && data !== null) {
		parts.push(h(Banner, {
			key: "stale", tone: "warn", title: t("headerStaleTitle"), children: error,
			action: h("button", { key: "retry", type: "button", className: "mem-btn mem-btn-sm", onClick: reload }, t("commonRetry")),
		}));
	}
	if (loading || (data === null && error === "")) {
		parts.push(h("div", { key: "loading", className: "mem-card" }, h(Skeleton, { lines: 5 })));
	} else if (data === null && error !== "") {
		parts.push(h(Banner, {
			key: "error", tone: "error", title: t("commonError"), children: error,
			action: h("button", { key: "retry", type: "button", className: "mem-btn mem-btn-sm", onClick: reload }, t("commonRetry")),
		}));
	} else if (rows.length === 0) {
		parts.push(h(Empty, { key: "empty", title: t("memTopicEmptyTitle"), hint: t("memTopicEmptyHint") }));
	} else {
		parts.push(h("div", { key: "topics", className: "mem-topics-head" }, [
			h("div", { key: "title", className: "mem-detail-title" }, t("memTopicTitle")),
			h("div", { key: "hint", className: "mem-hint" }, t("memTopicHint")),
		]));
		parts.push(h("div", { key: "list", className: "mem-topics" }, rows.map((row) => {
			const open = () => onOpenTopic(row);
			return h("div", {
				key: row.id || `${row.workspaceId ?? ""}:${row.name}`, className: "mem-topic-item",
				role: "button", tabIndex: 0, "data-topic": row.name, "data-topic-workspace": row.workspaceId ?? "",
				onClick: open,
				onKeyDown: (event) => { if (event?.key === "Enter" || event?.key === " ") { event.preventDefault?.(); open(); } },
			}, [
				h("div", { key: "head", className: "mem-topic-head" }, [
					h("h3", { key: "name", className: "mem-topic-name" }, row.name),
					h("span", { key: "count", className: "mem-topic-meta" }, t("memTopicCount", { n: Number(row.eventCount) || 0 })),
				]),
				row.overview ? h("p", { key: "overview", className: "mem-topic-overview" }, row.overview) : null,
				h("div", { key: "foot", className: "mem-topic-foot" }, [
					row.workspaceLabel ? h("span", { key: "ws", className: "mem-topic-meta" }, row.workspaceLabel) : null,
					row.latestAt ? h("span", { key: "time", className: "mem-topic-meta" }, t("memTopicUpdated", { time: fmtWhen(row.latestAt) })) : null,
					h("span", { key: "go", className: "mem-topic-open" }, t("memTopicOpen") + " →"),
				]),
			]);
		})));
	}
	return h("div", { className: "mem-topics-view", "data-memory-view": "topics" }, parts);
}

// ── 入口：三个子视图 ────────────────────────────────────────────────────────

export function BrowseCard({ t, refreshKey, target, overview, store, hiddenIds, hideSeq }) {
	const { h, useState, useEffect } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [view, setView] = useState("long");
	const [deepLink, setDeepLink] = useState(null);
	const [topicIntent, setTopicIntent] = useState(null);
	const [workspaces, setWorkspaces] = useState([]);

	useEffect(() => {
		if (target && typeof target.recordId === "string" && target.recordId !== "") {
			setView("long");
			setTopicIntent(null);
			setDeepLink({ id: target.recordId, at: target.at ?? Date.now() });
		}
	}, [target?.at, target?.recordId]);

	const rememberWorkspaces = (rows) => {
		if (Array.isArray(rows) && rows.length > 0) setWorkspaces((prev) => mergeWorkspaces(prev, rows));
	};

	const goView = (next) => {
		setView(next);
		setDeepLink(null);
		if (next === "long") setTopicIntent(null);
	};

	const onTopicKeyDown = (event, id) => {
		const key = event?.key;
		if (key !== "ArrowRight" && key !== "ArrowLeft" && key !== "Home" && key !== "End") return;
		event.preventDefault?.();
		const ids = SUBVIEWS.map(([value]) => value);
		const at = ids.indexOf(id);
		const next = key === "Home" ? ids[0] : key === "End" ? ids[ids.length - 1]
			: ids[(at + (key === "ArrowRight" ? 1 : ids.length - 1)) % ids.length];
		goView(next);
	};

	const activeHint = SUBVIEWS.find(([id]) => id === view)?.[2] ?? "memViewLongHint";
	let body = null;
	if (view === "long") {
		body = h(LongTermView, {
			key: "long", t: tt, refreshKey, deepLink, topicIntent, store, overview,
			workspaces, onWorkspaces: rememberWorkspaces, hiddenIds, hideSeq,
		});
	} else if (view === "hot") {
		body = h(HotView, { key: "hot", t: tt, refreshKey, workspaces });
	} else {
		body = h(TopicsView, {
			key: "topics", t: tt, overview,
			onOpenTopic: (row) => {
				setDeepLink(null);
				setTopicIntent({ topic: row.name, workspaceId: row.workspaceId ?? "", label: row.name, at: Date.now() });
				setView("long");
			},
		});
	}

	return h("div", { className: "mem-console", "data-memory-active-view": view }, [
		h("div", { key: "viewbar", className: "mem-viewbar" }, [
			h("div", { key: "tabs", className: "mem-subnav", role: "tablist", "aria-label": tt("memViewsLabel") }, SUBVIEWS.map(([id, label]) => h("button", {
				key: id, id: "mem-subtab-" + id, type: "button", role: "tab",
				"aria-selected": view === id, tabIndex: view === id ? 0 : -1,
				className: "mem-subtab" + (view === id ? " mem-subtab-active" : ""),
				"data-mem-view": id,
				onClick: () => goView(id),
				onKeyDown: (event) => onTopicKeyDown(event, id),
			}, tt(label)))),
			h("p", { key: "hint", className: "mem-hint mem-view-hint", "data-mem-view-hint": view }, tt(activeHint)),
		]),
		body,
	]);
}

export default BrowseCard;
