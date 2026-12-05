/**
 * 记忆管理台(v1.15):工具栏 → 状态/类型/工作区筛选 → 可扫读列表 → 独立详情。
 *
 * 与旧版(五卡页签时期)的区别:
 *  - 筛选维度从"只有状态"扩到 **状态 / 类型 / 工作区**;计数来自宿主 `list` 的 `facets`
 *    (关键词收窄之后、自身筛选之前统计,所以点进"暂存"不会把其它状态计数清零);
 *  - 排序(最新/最早/重要度)由宿主做,前端只管参数;
 *  - 详情按需 `api("detail",{id})` 拉全(证据时间线/文件锚/向量段数),列表行不再携带大字段;
 *  - 空态区分"池空 / 搜索无结果 / 筛选无记忆";暂存确认/拒绝在列表与详情都可操作;
 *  - 搜索框旁的「语义」开关(默认关):关着走 `list` 字面匹配(快、确定);打开走 `search`
 *    向量语义(按意思找)。语义没命中时后端自动回退字面并标 `matchedBy:"literal"`,面板
 *    据此如实说明"以下是字面匹配",不能让用户以为语义找到了。`search` 不接受筛选/排序/分页,
 *    所以语义模式下这些控件禁用并说明原因(静默忽略是欺骗)。
 *
 * 纯展示 + 一个请求序号(切筛选/搜索时丢弃过期响应),不使用共享 `useApi`:本页要自己
 * 控制"追加加载"与防抖,手写 effect 更直白。
 */
import { react, api, copyText, fmtShortTime, cx } from "./runtime.js";
import { Card, Banner, Empty, Skeleton, Icon, Badge, Toolbar, SearchBox } from "./components.js";
import { KIND_TABS, sourceTextKey, MemoryBadges, StagedActions, MemoryDetail } from "./browse-detail.js";

const PAGE = 50;
/** 语义搜索一次取多少条:`search` 没有 offset/total,面板不做分页,给个明确上限。 */
const SEMANTIC_LIMIT = 50;
const STATUS_TABS = [
	["all", "memAll"],
	["active", "memActive"],
	["staged", "memStaged"],
	["archived", "memArchived"],
];
const SORTS = [
	["new", "memSortNew"],
	["old", "memSortOld"],
	["importance", "memSortImportance"],
];

// ── 详情视图(MemoryBadges / StagedActions / MemoryActions / Fact / MemoryDetail)──
// 已移到 browse-detail.js:KIND_TABS 与来源文案映射随详情一起(R13b),面板只保留列表与请求。


/** 语义相关度(0..1)保留两位小数;后端给 4 位收敛值,直接打印会被行宽截断。 */
function fmtScore(value) {
	const n = Number(value);
	return Number.isFinite(n) ? n.toFixed(2) : String(value);
}

function MemoryRow({ row, t, busy, act, onOpen, showScore }) {
	const { h } = react;
	const open = () => onOpen(row);
	return h("div", {
		className: "mem-item",
		role: "button",
		tabIndex: 0,
		"data-memory": row.id,
		onClick: open,
		onKeyDown: (event) => {
			// 行内按钮的 Enter 不能顺带打开详情:只认行本身获得焦点时的键
			if (event.target !== event.currentTarget) return;
			if (event.key !== "Enter" && event.key !== " ") return;
			event.preventDefault();
			open();
		},
	}, [
		h("div", { className: "mem-item-main", key: "main" }, [
			h("div", { className: "mem-item-content", key: "content" }, row.content),
			h("div", { className: "mem-item-meta", key: "meta" }, [
				h("span", { className: "mem-item-badges", key: "badges" }, MemoryBadges({ row, t })),
				h("span", { key: "domain", className: "mem-item-workspace" }, row.workspaceLabel ?? row.workspaceId ?? "—"),
				h("span", { key: "kind" }, t(KIND_TABS.find((pair) => pair[0] === row.kind)?.[1] ?? "memKindAll")),
				row.source === undefined ? null : h("span", { key: "source" }, t(sourceTextKey(row))),
				row.importance === undefined ? null : h("span", { key: "imp", className: "mem-item-num" }, "★" + row.importance),
				h("span", { key: "time", className: "mem-item-time" }, fmtShortTime(row.eventTime ?? row.createdAt)),
				// 相关度只给语义命中:字面兜底那条路的 score 恒为 1(没有相关度可言),展示出来会被误读。
				showScore === true && row.score !== undefined
					? h("span", { key: "score", className: "mem-item-num" }, t("memScore") + " " + fmtScore(row.score))
					: null,
			]),
		]),
		h("div", { className: "mem-item-end", key: "end" }, [
			h("div", { className: "mem-item-actions", key: "actions" }, StagedActions({ row, t, busy, act })),
			h(Icon, { key: "chev", name: "chevron", size: 14, className: "mem-item-chevron" }),
		]),
	]);
}


export function BrowseCard({ t, refreshKey }) {
	const { h, useState, useEffect, useCallback } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [rows, setRows] = useState([]);
	const [total, setTotal] = useState(0);
	const [facets, setFacets] = useState(null);
	const [status, setStatus] = useState("all");
	const [kind, setKind] = useState("");
	const [workspaceId, setWorkspaceId] = useState("");
	const [sort, setSort] = useState("new");
	const [query, setQuery] = useState("");
	// 语义开关(默认关 = 字面)。`searchMeta` 只由 `search` 响应写入:
	// `{ matchedBy, semanticAvailable }`;切模式/请求失败时清空,免得把上一种模式的结果说成这一种。
	const [semantic, setSemantic] = useState(false);
	const [searchMeta, setSearchMeta] = useState(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [selected, setSelected] = useState(null);
	const [detail, setDetail] = useState({ loading: false, error: "", row: null, data: null });
	const [busyId, setBusyId] = useState("");
	const [copied, setCopied] = useState("");
	// R1a:彻底隐藏的二次确认(只对当前这条详情生效)与"展开来源轮次"的展开态
	const [hideConfirm, setHideConfirm] = useState("");
	const [expand, setExpand] = useState({ open: false, loading: false, error: "", text: "" });
	const [seq] = useState(() => ({ n: 0 }));

	const reload = useCallback((offset = 0) => {
		const mine = ++seq.n;
		const needle = query.trim();
		setLoading(true);
		setError("");
		// ── 语义模式 ──────────────────────────────────────────────────────
		// 服务端 `search` 没有 status/kind/workspaceId/sort/offset:结果按相关度排,最多
		// SEMANTIC_LIMIT 条。空查询不调它(`search` 会回 ok:false),落到下面的 list 分支,
		// 与既有空查询行为一致。
		// 语义模式 + 空查询:一个请求都不发。
		// 走字面列表会有两个别扭之处:筛选按钮明明灰着、却仍按已选值生效;而且拉回来的
		// 是字面结果,容易被读成"语义搜到的"。空词就是没得搜,只显示一句提示。
		if (semantic && needle === "") {
			setRows([]);
			setTotal(0);
			setFacets(null);
			setSearchMeta(null);
			setLoading(false);
			return;
		}
		if (semantic && needle !== "") {
			setSearchMeta(null);
			api("search", { query: needle, limit: SEMANTIC_LIMIT })
				.then((body) => {
					if (mine !== seq.n) return;
					const hits = Array.isArray(body.rows) ? body.rows : [];
					setRows(hits);
					setTotal(hits.length);
					// 分面计数是字面筛选的产物,语义结果没有;收起计数,别让禁用按钮上挂着假数字。
					setFacets(null);
					// 只有显式的 `matchedBy:"semantic"` 才算语义命中;其余一律按回退处理
					// (宁可说"这是字面匹配",也不能把字面兜底吹成语义)。
					setSearchMeta({
						matchedBy: body.matchedBy === "semantic" ? "semantic" : "literal",
						// `semanticAvailable === false`:语义整条路不可用;契约里它是可选的,缺省视为可用。
						semanticAvailable: body.semanticAvailable !== false,
						// 服务端能说清"为什么不可用"时优先用它的原文(例如"配了隐私工作区时记忆页不外发"),
						// 比界面上的通用兜底更有用;字段缺失时退回通用文案。
						semanticReason: typeof body.semanticBlockedReason === "string" ? body.semanticBlockedReason : "",
					});
					setLoading(false);
				})
				.catch((reason) => {
					if (mine !== seq.n) return;
					// 接口失败必须清空行:上一次的结果留在屏幕上会被当成这一次的(语义模式尤其误导)。
					setRows([]);
					setTotal(0);
					setFacets(null);
					setSearchMeta(null);
					setError(String(reason?.message ?? reason));
					setLoading(false);
				});
			return;
		}
		// ── 字面模式(默认)────────────────────────────────────────────────
		// 参数与行为保持原样;语义模式下搜索框为空时也走这里(空查询的既有行为)。
		setSearchMeta(null);
		api("list", {
			status: status === "all" ? undefined : status,
			kind: kind === "" ? undefined : kind,
			workspaceId: workspaceId === "" ? undefined : workspaceId,
			query: needle === "" ? undefined : needle,
			sort,
			offset,
			limit: PAGE,
		})
			.then((body) => {
				if (mine !== seq.n) return;
				setRows((prev) => (offset === 0 ? body.rows : prev.concat(body.rows)));
				setTotal(body.total);
				if (body.facets !== undefined) setFacets(body.facets);
				setLoading(false);
			})
			.catch((reason) => {
				if (mine !== seq.n) return;
				// 接口失败必须清空行 / 总数 / 分面:上一次的结果留在屏幕上会被当成这一次的
				// (与语义分支同一口径;加载更多失败也一样,宁可空列表也别留误导性的旧数据)。
				setRows([]);
				setTotal(0);
				setFacets(null);
				setError(String(reason?.message ?? reason));
				setLoading(false);
			});
	}, [status, kind, workspaceId, sort, query, semantic, seq]);

	// 搜索防抖 250ms;筛选/排序/页头刷新立即拉取。
	useEffect(() => {
		if (query.trim() === "") {
			reload(0);
			return undefined;
		}
		const timer = setTimeout(() => reload(0), 250);
		return () => clearTimeout(timer);
	}, [reload, refreshKey]);

	// 「彻底隐藏」的确认态是 armed:点详情里别处(由 MemoryDetail 根节点处理)或按 Esc 解除。
	// Esc 挂在 document 上而不是给某个按钮加 tabIndex:焦点可能停在页面任何位置。
	useEffect(() => {
		if (hideConfirm === "") return undefined;
		if (typeof document === "undefined" || typeof document.addEventListener !== "function") return undefined;
		const onKeyDown = (event) => { if (event.key === "Escape") setHideConfirm(""); };
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [hideConfirm]);

	/**
	 * 切语义开关:先让序号自增作废在途请求(切回语义/字面前,旧模式的响应不能落进新模式),
	 * 再清掉属于旧模式的结果与提示;新请求由上面的 effect 触发(reload 的依赖含 semantic)。
	 */
	const toggleSemantic = () => {
		const next = !semantic;
		seq.n += 1;
		setSemantic(next);
		setRows([]);
		setTotal(0);
		setSearchMeta(null);
		// 分面计数来自字面 list,语义模式没有;切回字面时由 list 响应补回。
		setFacets(null);
		setError("");
		// 切到语义且搜索框为空时不会发任何请求:这时挂"加载中"就再也下不来。
		setLoading(next && query.trim() !== "");
	};

	const applyDetail = (data) => {
		// 旧响应/异常响应没有 row 时保留当前行,不能把 selected 打成 undefined(否则详情页头部崩)
		const row = data !== null && typeof data === "object" && data.row !== null && typeof data.row === "object"
			? data.row
			: selected;
		setSelected(row);
		setDetail({ loading: false, error: "", row, data });
	};
	const openDetail = (row) => {
		setSelected(row);
		setHideConfirm("");
		setExpand({ open: false, loading: false, error: "", text: "" });
		setDetail({ loading: true, error: "", row, data: null });
		api("detail", { id: row.id })
			.then((data) => {
				if (data.ok !== true) throw new Error(data.error ?? tt("memDetailError"));
				applyDetail(data);
			})
			.catch((reason) => setDetail({ loading: false, error: String(reason?.message ?? reason), row, data: null }));
	};
	const retryDetail = () => {
		if (selected !== null) openDetail(selected);
	};
	const back = () => {
		setSelected(null);
		setHideConfirm("");
		setExpand({ open: false, loading: false, error: "", text: "" });
		setDetail({ loading: false, error: "", row: null, data: null });
	};

	/** 操作成功后重拉详情(状态/标记变了,按钮和徽章要跟着变,别退回列表)。 */
	const refreshSelected = (id) => {
		api("detail", { id })
			.then((data) => {
				if (data.ok !== true) throw new Error(data.error ?? tt("memDetailError"));
				applyDetail(data);
			})
			.catch((reason) => setDetail({ loading: false, error: String(reason?.message ?? reason), row: selected, data: null }));
	};

	const act = (action, row, extra) => {
		setBusyId(row.id);
		setHideConfirm("");
		api(action, { id: row.id, ...(extra ?? {}) })
			.then(() => {
				setBusyId("");
				// 暂存确认/拒绝沿用旧行为(关闭详情);停用/恢复/改标记/隐藏留在详情里刷新
				if (selected !== null && selected.id === row.id) {
					if (action === "confirm" || action === "reject") back();
					else refreshSelected(row.id);
				}
				reload(0);
			})
			.catch((reason) => {
				setBusyId("");
				setError(tt("memActionFailed") + ": " + String(reason?.message ?? reason));
			});
	};

	/** 展开来源轮次:用户显式查看才发请求;失败如实提示(不假装没有来源)。 */
	const onExpand = (data) => {
		setExpand({ open: true, loading: true, error: "", text: "" });
		api("expandSource", { id: data.id })
			.then((body) => setExpand({ open: true, loading: false, error: "", text: body.text ?? "" }))
			.catch((reason) => setExpand({ open: true, loading: false, error: String(reason?.message ?? reason), text: "" }));
	};

	const onCopy = (text, asContent) => {
		copyText(text)
			.then(() => setCopied(asContent === true ? "content" : text))
			.catch(() => setError(tt("memCopyFailed")));
	};

	if (selected !== null) {
		return h(MemoryDetail, {
			row: selected,
			t: tt,
			busy: busyId === selected.id,
			act,
			onBack: back,
			detail,
			onRetry: retryDetail,
			copied,
			onCopy,
			hideConfirm,
			onConfirmHide: setHideConfirm,
			onExpand,
			expand,
		});
	}

	const searching = query.trim() !== "";
	const filtersActive = status !== "all" || kind !== "" || workspaceId !== "" || searching;
	// 语义命中(才显示相关度)与"语义回退字面"(要如实说明)是两种不同的结果,别混在一起。
	const semanticHits = semantic && searchMeta?.matchedBy === "semantic";
	const showSemanticFallback = semantic && !loading && searchMeta?.matchedBy === "literal";
	// 语义搜索结果没有 offset/total(服务端不分页);语义模式下搜索框为空时走的是字面 list,分页照旧。
	const canPage = !semantic || !searching;
	const countText = searching && semantic
		? tt("memSemanticShownCount", { n: rows.length })
		: tt("memCount", { n: total });

	const statusCounts = facets?.status ?? { active: 0, staged: 0, archived: 0 };
	const allCount = (Number(statusCounts.active) || 0) + (Number(statusCounts.staged) || 0) + (Number(statusCounts.archived) || 0);
	const counts = { all: allCount, active: statusCounts.active, staged: statusCounts.staged, archived: statusCounts.archived };
	const kindCounts = facets?.kinds ?? {};
	const workspaceRows = Array.isArray(facets?.workspaces) ? facets.workspaces : [];

	const semanticNote = semantic
		? h("div", {
			className: "mem-hint",
			key: "semantic-note",
			"data-semantic-note": searching ? "active" : "idle",
		}, searching ? tt("memSemanticHint") : tt("memSemanticIdleHint"))
		: null;

	let empty = null;
	if (!loading && rows.length === 0) {
		// 语义模式 + 空词:一个请求都没发,不能显示"没有匹配"(那会被读成搜过了没结果)。
		if (semantic && !searching) empty = h(Empty, { key: "empty-semantic-idle", title: tt("memSemanticIdleEmptyTitle"), hint: tt("memSemanticIdleEmptyHint") });
		else if (searching) empty = h(Empty, {
			key: "empty-search",
			title: tt("memNoSearchTitle"),
			// 语义模式下"没搜到"含意不同(语义与字面兜底都没命中),提示换说法 / 关掉开关。
			hint: semantic ? tt("memNoSemanticSearchHint") : tt("memNoSearchHint"),
		});
		else if (filtersActive) empty = h(Empty, { key: "empty-filter", title: tt("memNoFilterTitle"), hint: tt("memNoFilterHint") });
		else empty = h(Empty, { key: "empty-pool", title: tt("memPoolEmptyTitle"), hint: tt("memPoolEmptyHint") });
	}

	return h(Card, {
		title: tt("memTitle"),
		sub: tt("memHint"),
		actions: h("button", {
			key: "refresh",
			type: "button",
			className: "mem-btn",
			disabled: loading,
			onClick: () => reload(0),
		}, loading ? tt("commonLoading") : tt("commonRefresh")),
		children: [
			h(Toolbar, {
				key: "toolbar",
				children: [
					h(SearchBox, {
						key: "search",
						value: query,
						onChange: setQuery,
						onClear: () => setQuery(""),
						placeholder: tt("memSearchPlaceholder"),
						clearLabel: tt("commonClear"),
					}),
					h("button", {
						key: "semantic",
						type: "button",
						// 原生 button:键盘可达;aria-pressed 表达开关态(与状态/类型筛选同一套视觉)。
						className: cx("mem-filter", "mem-semantic-toggle", semantic ? "mem-filter-active" : null),
						"aria-pressed": semantic,
						"data-semantic-toggle": "1",
						title: tt("memSemanticToggleHint"),
						onClick: toggleSemantic,
					}, tt("memSemanticToggle")),
					h("select", {
						key: "sort",
						className: "mem-select",
						value: sort,
						disabled: semantic,
						"aria-label": tt("memSortLabel"),
						onChange: (event) => setSort(event.target.value),
					}, SORTS.map(([value, label]) => h("option", { key: value, value }, tt(label)))),
				],
			}),
			// 语义模式不接受筛选/排序:控件禁用,并在紧上方说明原因(静默忽略筛选是欺骗)。
			semanticNote,
			h("div", { className: "mem-filters", key: "filters", role: "group", "aria-label": tt("memFiltersLabel") }, [
				h("div", { className: "mem-filter-group", key: "status" }, STATUS_TABS.map(([value, label]) => h("button", {
					key: value,
					type: "button",
					className: cx("mem-filter", status === value ? "mem-filter-active" : null),
					"aria-pressed": status === value,
					disabled: semantic,
					"data-filter-status": value,
					onClick: () => setStatus(value),
				}, [tt(label), facets === null ? null : h("span", { key: "n", className: "mem-filter-count" }, String(counts[value] ?? 0))]))),
				h("div", { className: "mem-filter-group", key: "kind" }, KIND_TABS.map(([value, label]) => h("button", {
					key: value === "" ? "any" : value,
					type: "button",
					className: cx("mem-filter", kind === value ? "mem-filter-active" : null),
					"aria-pressed": kind === value,
					disabled: semantic,
					"data-filter-kind": value === "" ? "all" : value,
					onClick: () => setKind(value),
				}, [tt(label), value === "" || facets === null ? null : h("span", { key: "n", className: "mem-filter-count" }, String(kindCounts[value] ?? 0))]))),
				h("select", {
					key: "workspace",
					className: "mem-select",
					value: workspaceId,
					disabled: semantic,
					"aria-label": tt("memWorkspaceLabel"),
					"data-filter-workspace": "select",
					onChange: (event) => setWorkspaceId(event.target.value),
				}, [
					h("option", { key: "all", value: "" }, tt("memWorkspaceAll")),
					...workspaceRows.map((row) => h("option", { key: row.id, value: row.id }, `${row.label ?? row.id} (${row.count})`)),
				]),
			]),
			error === "" ? null : h(Banner, {
				key: "error",
				tone: "error",
				title: tt("commonError"),
				children: error,
				action: h("button", { type: "button", className: "mem-btn", onClick: () => reload(0) }, tt("commonRetry")),
			}),
			showSemanticFallback
				? h(Banner, {
					key: "semantic-fallback",
					tone: "warn",
					// 语义没命中 → 后端自动回退字面:必须说清"以下是字面匹配";整条路不可用时换成"不可用"。
					children: searchMeta.semanticAvailable
						? tt("memSemanticFallback")
						: tt("memSemanticUnavailable", {
							reason: searchMeta.semanticReason !== "" ? searchMeta.semanticReason : tt("memSemanticUnavailableReason"),
						}),
				})
				: null,
			loading && rows.length === 0 ? h(Skeleton, { key: "loading", lines: 5 }) : null,
			empty,
			rows.length === 0 ? null : h("div", { className: "mem-list", key: "list" }, [
				h("div", { className: "mem-list-head", key: "count" }, [
					h("span", { key: "total", className: "mem-wrap" }, [
						countText,
						semanticHits ? h(Badge, { key: "chip", tone: "info", children: tt("memSemanticHits") }) : null,
					]),
					h("span", { key: "shown", className: "mem-hint" }, searching && semantic
						? tt("memSemanticLimit", { max: SEMANTIC_LIMIT })
						: tt("memShown", { shown: rows.length, total })),
				]),
				...rows.map((row) => h(MemoryRow, {
					key: row.id,
					row,
					t: tt,
					busy: busyId === row.id,
					act,
					onOpen: openDetail,
					showScore: semanticHits,
				})),
				// 语义结果不分页(服务端没有 offset);回退字面时同样不追加,避免把兜底说成"还有更多语义"。
				rows.length < total && canPage
					? h("button", {
						key: "more",
						type: "button",
						className: "mem-btn mem-load-more",
						disabled: loading,
						onClick: () => reload(rows.length),
					}, tt("memLoadMore") + " (" + rows.length + "/" + total + ")")
					: null,
			]),
		],
	});
}

export default BrowseCard;
