/**
 * 召回试验台(v1.15,SPEC §7.3 / §6.5)。
 *
 * 一次试验只做三件事:把查询交给宿主侧 `recallPreview`、把候选/余弦命中/闸门/注入预览摊开
 * 给人看、结论保持只读。这里刻意不提供任何"写记忆/改状态"的入口——想改记忆去「记忆」页。
 *
 * 2026-11-24 裁决:检索是**纯向量单路**。候选只有余弦命中这一路,闸门也只有一条余弦下限
 * (`relevanceGate.soloCos`),所以摘要里不再有关键词命中计数、闸门也不再有两枚阈值 chip。
 *
 * 几个容易读错的点(实现时踩过的口径):
 *  - `ok:false`(检索内部失败)与 `hits: []`(检索正常但没命中)是两种状态:前者是错误,
 *    后者是空结果。runtime.api 对 `ok:false` 直接抛错,所以这里用 catch 区分;
 *  - 闸门参数来自响应(`gate`);本试验的 `purpose:'inject'` 口径才套闸门,所以注入预览
 *    近似"下一轮真的会注入什么";
 *  - 预览是按预算拼出来的,理论上不会超预算;超了要标红提示口径不一致(防御性展示)。
 */
import { react, api } from "./runtime.js";
import { Card, Banner, Chip, Empty, Skeleton, Icon } from "./components.js";
import { fmtCoef, SummaryItem, GateChip, HitRow, PreviewCard } from "./recall-views.js";

// ── 展示层(SummaryItem / GateChip / HitRow / PreviewCard / fmtCoef…)──
// 已移到 recall-views.js:纯展示组件与格式化,面板状态与请求留在本文件。


// ── 面板本体 ─────────────────────────────────────────────────────────────

export function RecallCard({ t, overview, refreshKey }) {
	const { h, useState, useEffect } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [query, setQuery] = useState("");
	const [workspaceId, setWorkspaceId] = useState("");
	const [limitText, setLimitText] = useState("8");
	const [workspaces, setWorkspaces] = useState([]);
	const [workspacesError, setWorkspacesError] = useState("");
	const [formError, setFormError] = useState("");
	const [running, setRunning] = useState(false);
	const [error, setError] = useState("");
	const [result, setResult] = useState(null);
	const [expanded, setExpanded] = useState({});
	// 用稳定对象做请求序号(不引入 useRef,保持打包器/测试替身的 Hook 面不变)。
	const [wsSeq] = useState(() => ({ current: 0 }));
	const [runSeq] = useState(() => ({ current: 0 }));

	// 工作区下拉:随页头「刷新」(refreshKey 自增)重新拉取;失败只在控件旁提示,不挡试验。
	useEffect(() => {
		const mine = ++wsSeq.current;
		setWorkspacesError("");
		api("workspaces")
			.then((resp) => {
				if (mine !== wsSeq.current) return;
				setWorkspaces(Array.isArray(resp.workspaces) ? resp.workspaces : []);
			})
			.catch((err) => {
				if (mine !== wsSeq.current) return;
				setWorkspaces([]);
				setWorkspacesError(String(err?.message ?? err));
			});
		return () => { wsSeq.current += 1; };
	}, [refreshKey, wsSeq]);

	const run = () => {
		const text = query.trim();
		const limit = Number(limitText);
		if (text === "") {
			setFormError(tt("rcQueryRequired"));
			return;
		}
		if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
			setFormError(tt("rcLimitInvalid"));
			return;
		}
		setFormError("");
		setError("");
		setRunning(true);
		// 换一次试验就收掉旧展开,避免命中 id 相同/不同的错位展开。
		setExpanded({});
		const mine = ++runSeq.current;
		api("recallPreview", {
			query: text,
			...(workspaceId === "" ? {} : { workspaceId }),
			limit,
		})
			.then((data) => {
				if (mine !== runSeq.current) return;
				setResult(data);
				setRunning(false);
			})
			.catch((err) => {
				if (mine !== runSeq.current) return;
				setResult(null);
				setRunning(false);
				setError(String(err?.message ?? err));
			});
	};

	const clear = () => {
		// 作废还在路上的请求,免得清空后旧响应把结果又填回来。
		runSeq.current += 1;
		setQuery("");
		setWorkspaceId("");
		setLimitText("8");
		setFormError("");
		setError("");
		setResult(null);
		setRunning(false);
		setExpanded({});
	};

	const toggleHit = (id) => setExpanded((prev) => {
		const next = { ...prev };
		if (next[id] === true) delete next[id];
		else next[id] = true;
		return next;
	});

	// 闸门/预算是"注入口径"的参数:优先用本次响应,没跑过就退回总览数据(只读展示)。
	const gate = result?.gate ?? overview?.data?.gate ?? null;
	const budgets = result?.budgets ?? overview?.data?.injection?.budgets ?? null;
	const hits = Array.isArray(result?.hits) ? result.hits : [];
	const lanes = result?.lanes ?? {};
	const vectorRan = result?.vectorRan === true;
	const showResults = running || error !== "" || result !== null;

	const form = h("div", { className: "rc-form", key: "form" }, [
		h("label", { className: "rc-field", key: "query" }, [
			h("span", { className: "rc-label", key: "label" }, tt("rcQueryLabel")),
			h("textarea", {
				key: "input",
				className: "mem-input rc-query",
				rows: 2,
				value: query,
				placeholder: tt("rcQueryPlaceholder"),
				"data-recall-query": true,
				onChange: (e) => {
					setQuery(e.target.value);
					if (formError !== "") setFormError("");
				},
			}),
		]),
		h("div", { className: "rc-form-row", key: "row" }, [
			h("label", { className: "rc-field rc-field-workspace", key: "workspace" }, [
				h("span", { className: "rc-label", key: "label" }, tt("rcWorkspaceLabel")),
				h("select", {
					key: "select",
					className: "mem-select rc-select",
					value: workspaceId,
					"data-recall-workspace": true,
					"aria-label": tt("rcWorkspaceLabel"),
					onChange: (e) => setWorkspaceId(e.target.value),
				}, [
					h("option", { key: "any", value: "" }, tt("rcWorkspaceAny")),
					...workspaces.map((ws) => h("option", {
						key: ws.id,
						value: ws.id,
					}, ws.label ?? ws.id)),
				]),
			]),
			h("label", { className: "rc-field rc-field-limit", key: "limit" }, [
				h("span", { className: "rc-label", key: "label" }, tt("rcLimitLabel")),
				h("input", {
					key: "input",
					className: "mem-input rc-limit",
					type: "number",
					min: 1,
					max: 20,
					step: 1,
					value: limitText,
					"data-recall-limit": true,
					"aria-label": tt("rcLimitLabel"),
					onChange: (e) => {
						setLimitText(e.target.value);
						if (formError !== "") setFormError("");
					},
				}),
			]),
			h("div", { className: "rc-actions", key: "actions" }, [
				h("button", {
					key: "run",
					type: "button",
					className: "mem-btn mem-btn-primary",
					"data-action": "recall-run",
					disabled: running,
					onClick: run,
				}, [
					h(Icon, { key: "icon", name: "spark", size: 14 }),
					tt("rcRun"),
				]),
				h("button", {
					key: "clear",
					type: "button",
					className: "mem-btn",
					"data-action": "recall-clear",
					onClick: clear,
				}, tt("rcClear")),
			]),
		]),
		h("div", { className: "mem-hint", key: "ws-hint" }, tt("rcWorkspaceHint")),
		workspacesError === ""
			? null
			: h("div", { className: "mem-msg mem-msg-error", key: "ws-error" }, tt("rcWorkspacesFailed") + ": " + workspacesError),
		formError === "" ? null : h("div", { className: "mem-msg mem-msg-error", key: "form-error" }, formError),
		showResults ? null : h("div", { className: "mem-hint", key: "idle" }, tt("rcIdleHint")),
	]);

	// 结果主体:加载/错误/空/列表四种状态互斥,别把"检索不可用"渲染成"没有命中"。
	const resultsBody = [];
	if (running) {
		resultsBody.push(h(Skeleton, { key: "loading", lines: 4 }));
	} else if (error !== "") {
		resultsBody.push(h(Banner, {
			key: "error",
			tone: "error",
			title: tt("rcUnavailable"),
			children: error,
			action: h("button", {
				key: "retry",
				type: "button",
				className: "mem-btn",
				"data-action": "recall-retry",
				onClick: run,
			}, tt("commonRetry")),
		}));
	} else if (result !== null) {
		resultsBody.push(h("div", { className: "rc-summary", key: "summary" }, [
			h(SummaryItem, { key: "pool", id: "pool", label: tt("rcSummaryPool"), value: String(lanes.pool ?? 0) }),
			h(SummaryItem, { key: "vector", id: "vector", label: tt("rcSummaryVector"), value: String(lanes.vector ?? 0) }),
			h("span", { className: "rc-summary-item", key: "lane", "data-summary": "lane" }, h(Chip, {
				tone: vectorRan ? "ok" : "muted",
				dot: true,
				title: vectorRan ? tt("rcVectorRanHint") : tt("rcVectorOffHint"),
				children: tt("rcSummaryVectorLane") + " · " + (vectorRan ? tt("rcVectorOn") : tt("rcVectorOff")),
			})),
			result.coldStart === true
				? h("span", { className: "rc-summary-item", key: "cold", "data-summary": "cold" }, h(Chip, {
					tone: "warn",
					dot: true,
					title: tt("rcColdStartHint"),
					children: tt("rcColdStart"),
				}))
				: null,
		]));
		if (gate !== null) {
			const gateOn = gate.enabled === true;
			const gateChips = [
				h(GateChip, {
					key: "gate",
					id: "gate",
					tone: gateOn ? "ok" : "muted",
					dot: true,
					title: gateOn ? tt("rcGateOnHint") : tt("rcGateOffHint"),
					children: tt("rcGate") + " · " + (gateOn ? tt("commonOn") : tt("commonOff")),
				}),
			];
			// 闸门关闭时阈值不参与判定:只留开关 chip,避免展示一条不生效的线。
			// 纯向量单路只剩一条余弦下限:原来的两条阈值已合并成这一枚。
			if (gateOn) {
				gateChips.push(h(GateChip, {
					key: "inject",
					id: "inject",
					tone: "muted",
					dot: false,
					title: tt("rcGateInjectHint"),
					children: tt("rcGateInject") + " · " + tt("rcRuleInject", { cos: fmtCoef(gate.soloCos) }),
				}));
			}
			resultsBody.push(h("div", { className: "rc-gates", key: "gates", "data-gates": true }, gateChips));
		}
		resultsBody.push(hits.length === 0
			? h(Empty, { key: "empty", title: tt("rcEmptyTitle"), hint: tt("rcEmptyHint") })
			: h("div", { className: "rc-hits", key: "hits" }, hits.map((hit, index) => h(HitRow, {
				key: hit.id ?? String(index),
				hit,
				rank: index + 1,
				t: tt,
				open: expanded[hit.id] === true,
				onToggle: () => toggleHit(hit.id),
			}))));
	}

	return h("div", { className: "rc-stack" }, [
		h(Card, {
			key: "experiment",
			title: tt("rcTitle"),
			sub: tt("rcSub"),
			children: [
				h(Banner, { key: "note", tone: "info", title: tt("rcReadOnly"), children: tt("rcNote") }),
				form,
			],
		}),
		showResults
			? h("div", { key: "results", "data-recall-result": true }, h(Card, {
				title: tt("rcResultTitle"),
				sub: tt("rcResultSub"),
				children: resultsBody,
			}))
			: null,
		!running && error === "" && result !== null
			? h(PreviewCard, {
				key: "preview",
				t: tt,
				preview: result.preview ?? { chars: 0, lines: [] },
				budgets,
			})
			: null,
	]);
}

export default RecallCard;
