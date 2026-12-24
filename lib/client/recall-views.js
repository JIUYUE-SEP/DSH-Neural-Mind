/**
 * 召回试验台的展示层(自 recall-card.js 拆出,行为不变)。
 *
 * 只放纯展示组件与格式化:摘要项 / 闸门 chip / 泳道徽章 / 指标 / 七项系数 / 命中行 /
 * 注入预览卡,以及 fmtFixed / fmtCoef 与 PART_KEYS。不调 hook、不发请求;
 * 面板状态与 recallPreview 请求仍留在 recall-card.js。
 *
 * 2026-11-24 裁决:检索是纯向量单路,所以泳道徽章只有「向量」这一枚,指标里也没有
 * 重排以外的原始归因分(只有粗召回 `cos`,不作准入门槛)。
 */
import { react, fmtShortTime } from "./runtime.js";
import { Card, Chip, Badge, Icon } from "./components.js";
// 类型 / 状态枚举 → 词典只在 browse-detail.js 维护一份:召回命中与记忆列表必须说同一套话,
// 各写一张映射表迟早一处改了一处漏。
import { kindLabel, statusLabel } from "./browse-detail.js";

// ── 格式化小工具 ─────────────────────────────────────────────────────────

/** 固定小数位;非数值一律 "—"(缺字段时不显示 NaN)。 */
function fmtFixed(value, digits) {
	const n = Number(value);
	return Number.isFinite(n) ? n.toFixed(digits) : "—";
}

/** 排序系数:最多 3 位小数并去掉尾零(1.100 → 1.1)。 */
export function fmtCoef(value) {
	const n = Number(value);
	if (!Number.isFinite(n)) return "—";
	return String(Math.round(n * 1000) / 1000);
}

/** 非负数字(含数字串);缺失 / null / 布尔 / NaN 一律 null,绝不编造 0。 */
function numOrNull(value) {
	if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
	if (typeof value === "string" && value.trim() !== "") {
		const n = Number(value);
		return Number.isFinite(n) && n >= 0 ? n : null;
	}
	return null;
}

/** 正数(维度用):0 / 缺失都算未知。 */
function positiveOrNull(value) {
	const n = numOrNull(value);
	return n !== null && n > 0 ? n : null;
}

/** 非空文本;缺失 / 空白一律 null。 */
function textOrNull(value) {
	return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * 把一次 recallPreview 响应里的诊断/摘要事实归一化。
 *
 * 新宿主(API-05)在 `diagnostics` 里给 `{ vectorModel, unvectored, dimMismatch, candidates,
 * vectorHits, vectorRan }`,缺失值为 null;旧宿主没有 `diagnostics` 与 `candidates` 等键,
 * 但一直有 `lanes:{pool,vector}` 与顶层 `vectorRan`。两条形状都接:
 *  - 数值字段缺失 → null(展示成「未知」,绝不当成 0);
 *  - 维度字段目前后端未下发,若将来补齐(dimension/queryDim/vectorDimension)自动显示,
 *    否则仍是「未知」。
 */
export function recallDiagnosticsOf(result) {
	const diag = result?.diagnostics !== null && typeof result?.diagnostics === "object" ? result.diagnostics : {};
	const lanes = result?.lanes !== null && typeof result?.lanes === "object" ? result.lanes : {};
	const firstNumber = (...values) => {
		for (const value of values) {
			const n = numOrNull(value);
			if (n !== null) return n;
		}
		return null;
	};
	const firstPositive = (...values) => {
		for (const value of values) {
			const n = positiveOrNull(value);
			if (n !== null) return n;
		}
		return null;
	};
	const firstText = (...values) => {
		for (const value of values) {
			const text = textOrNull(value);
			if (text !== null) return text;
		}
		return null;
	};
	const vectorRan = typeof result?.vectorRan === "boolean"
		? result.vectorRan
		: (typeof diag.vectorRan === "boolean" ? diag.vectorRan : null);
	return {
		model: firstText(diag.vectorModel, diag.model, result?.vectorModel),
		dimension: firstPositive(diag.dimension, diag.queryDim, diag.vectorDimension, result?.dimension),
		unvectored: firstNumber(diag.unvectored, diag.unvectorized),
		dimMismatch: firstNumber(diag.dimMismatch, diag.dimensionMismatch),
		pool: firstNumber(diag.candidates, diag.poolSize, diag.pool, lanes.pool),
		vector: firstNumber(diag.vectorHits, diag.vectorCount, diag.vector, lanes.vector),
		vectorRan,
	};
}

/**
 * 合并「本次响应」与「总览兜底」的预算字段:响应里有值优先,缺的键才看总览。
 * 不把缺省值写成 0 —— 缺失保持 undefined,展示层统一显示「未知」。
 */
export function mergeBudgets(resultBudgets, overviewBudgets) {
	const pick = (key) => {
		for (const source of [resultBudgets, overviewBudgets]) {
			if (source === null || source === undefined || typeof source !== "object") continue;
			const value = source[key];
			if (value !== undefined && value !== null) return value;
		}
		return undefined;
	};
	return {
		injectMaxItems: pick("injectMaxItems"),
		injectMaxChars: pick("injectMaxChars"),
		sessionInjectMaxChars: pick("sessionInjectMaxChars"),
		excerptChars: pick("excerptChars"),
	};
}

/** parts 的七项系数:顺序与 lib/rank.js 的 computeFinalScore 一致。 */
const PART_KEYS = [
	["relevance", "rcPartRelevance"],
	["time", "rcPartTime"],
	["evidence", "rcPartEvidence"],
	["workspace", "rcPartWorkspace"],
	["entity", "rcPartEntity"],
	["status", "rcPartStatus"],
	["E", "rcPartE"],
];

// ── 局部组件(纯函数、不调 hooks;children 走 props,见 components.js 约定)──

/** 摘要条里的一项:标签 + 值。 */
export function SummaryItem({ id, label, value }) {
	const { h } = react;
	return h("span", { className: "rc-summary-item", "data-summary": id }, [
		h("span", { className: "rc-summary-label", key: "label" }, label),
		h("span", { className: "rc-summary-value", key: "value" }, value),
	]);
}

/** 诊断摘要里的一项:标签 + 值。缺失值由调用方传「未知」,这里不补 0。 */
function DiagItem({ id, label, value }) {
	const { h } = react;
	return h("span", { className: "rc-diag-item", "data-recall-diag": id }, [
		h("span", { className: "rc-diag-label", key: "label" }, label),
		h("span", { className: "rc-diag-value", key: "value" }, value),
	]);
}

/**
 * 检索诊断摘要(模型 / 维度 / 未向量化 / 维度不符)。
 * 字段缺省一律显示「未知」;「未向量化 0」「维度不符 0」这类后端明确给出的 0 照常显示。
 */
export function RecallDiagnostics({ t, values }) {
	const { h } = react;
	const unknown = t("commonUnknown");
	const show = (value) => (value === null || value === undefined ? unknown : String(value));
	return h("div", {
		className: "rc-diag",
		"data-recall-diagnostics": true,
		role: "group",
		"aria-label": t("rcDiagTitle"),
	}, [
		h("span", { className: "rc-diag-title", key: "title" }, t("rcDiagTitle")),
		h("div", { className: "rc-diag-items", key: "items" }, [
			h(DiagItem, { key: "model", id: "model", label: t("rcDiagModel"), value: show(values?.model) }),
			h(DiagItem, { key: "dimension", id: "dimension", label: t("rcDiagDimension"), value: show(values?.dimension) }),
			h(DiagItem, { key: "unvectored", id: "unvectored", label: t("rcDiagUnvectored"), value: show(values?.unvectored) }),
			h(DiagItem, { key: "dimMismatch", id: "dimMismatch", label: t("rcDiagDimMismatch"), value: show(values?.dimMismatch) }),
		]),
	]);
}

/** 字符预算摘要:单轮与会话同时展示;缺失显示「未知」,不显示成 0。 */
export function RecallBudgets({ t, budgets }) {
	const { h } = react;
	const positive = (value) => {
		const n = Number(value);
		return value !== null && value !== undefined && value !== "" && Number.isFinite(n) && n > 0 ? n : null;
	};
	const show = (value) => (value === null ? t("commonUnknown") : String(value) + " " + t("commonChars"));
	return h("div", { className: "rc-budgets", "data-recall-budgets": true }, [
		h("span", { className: "rc-budgets-title", key: "title" }, t("rcBudgetTitle")),
		h("span", { className: "rc-budget", key: "turn", "data-recall-budget": "turn" },
			t("rcBudgetTurn") + " · " + show(positive(budgets?.injectMaxChars))),
		h("span", { className: "rc-budget", key: "session", "data-recall-budget": "session" },
			t("rcBudgetSession") + " · " + show(positive(budgets?.sessionInjectMaxChars))),
	]);
}

/** 闸门参数 chip(外面包一层 span,方便测试/样式定位到具体参数)。 */
export function GateChip({ id, tone, dot, title, children }) {
	const { h } = react;
	return h("span", { className: "rc-gate", "data-gate": id },
		h(Chip, { key: "chip", tone, dot, title, children }));
}

/** 泳道徽章:纯向量单路,命中给绿色;没命中留灰色并说明这是响应口径不一致(防御性展示)。 */
function LaneBadge({ t, on }) {
	const { h } = react;
	return h("span", { className: "rc-lane", "data-lane-badge": "vector" },
		h(Badge, {
			key: "badge",
			tone: on ? "ok" : "muted",
			title: on ? t("rcLaneVectorHint") : t("rcLaneMissHint"),
			children: t("rcBadgeVector"),
		}));
}

/** 命中行的一个小指标(综合分/相关性/原始分)。 */
function Metric({ id, label, value }) {
	const { h } = react;
	return h("span", { className: "rc-metric", "data-metric": id }, [
		h("span", { className: "rc-metric-label", key: "label" }, label),
		h("span", { className: "rc-metric-value", key: "value" }, value),
	]);
}

/** 七个排序系数一排(标题 attr 用中文解释,数值按 3 位小数修剪)。 */
function PartsGrid({ t, parts }) {
	const { h } = react;
	return h("div", { className: "rc-parts-wrap" }, [
		h("div", { className: "rc-parts-title", key: "title" }, t("rcPartsTitle")),
		h("div", { className: "rc-parts", key: "grid" }, PART_KEYS.map(([key, labelKey]) => h("div", {
			className: "rc-part",
			key,
			"data-part": key,
			title: t(labelKey),
		}, [
			h("span", { className: "rc-part-name", key: "name" }, key),
			h("span", { className: "rc-part-value", key: "value" }, fmtCoef(parts[key])),
		]))),
	]);
}

/** 一条命中:折叠态显示正文摘要/元数据/指标,展开后显示系数明细与命中 chunk。 */
export function HitRow({ hit, rank, t, open, onToggle }) {
	const { h } = react;
	const lanes = hit.lanes ?? {};
	const parts = hit.parts !== null && typeof hit.parts === "object" ? hit.parts : null;
	const chunk = typeof hit.chunk === "string" ? hit.chunk : "";
	return h("div", {
		className: "rc-hit" + (open ? " rc-hit-open" : ""),
		"data-hit-id": hit.id ?? String(rank),
		role: "button",
		tabIndex: 0,
		"aria-expanded": open,
		onClick: onToggle,
		onKeyDown: (e) => {
			// 只处理行本身获得焦点时的键;行内没有可交互子元素,但保持与浏览器页一致的防御。
			if (e.target !== e.currentTarget) return;
			if (e.key !== "Enter" && e.key !== " ") return;
			e.preventDefault();
			onToggle();
		},
	}, [
		h("div", { className: "rc-hit-head", key: "head" }, [
			h("span", { className: "rc-rank", key: "rank" }, String(rank)),
			h("div", { className: "rc-hit-main", key: "main" }, [
				h("div", { className: "rc-hit-content", key: "content" }, hit.content ?? t("commonEmpty")),
				h("div", { className: "rc-hit-meta", key: "meta" }, [
					hit.kind === undefined ? null : h("span", { className: "rc-hit-kind", key: "kind" }, kindLabel(t, hit.kind)),
					hit.status === undefined ? null : h("span", { key: "status" }, statusLabel(t, hit.status)),
					hit.workspaceLabel === undefined ? null : h("span", { key: "ws" }, hit.workspaceLabel),
					h("span", { className: "rc-hit-time", key: "time" }, fmtShortTime(hit.eventTime ?? hit.createdAt)),
					h("span", { className: "rc-lanes", key: "lanes" }, [
						h(LaneBadge, { key: "vector", t, on: lanes.vector === true }),
					]),
				]),
				h("div", { className: "rc-hit-metrics", key: "metrics" }, [
					h(Metric, { key: "score", id: "score", label: t("rcMetricScore"), value: fmtFixed(hit.score, 2) }),
					h(Metric, { key: "relevance", id: "relevance", label: t("rcMetricRelevance"), value: fmtFixed(hit.relevance, 3) }),
					h(Metric, { key: "cos", id: "cos", label: t("rcMetricCos"), value: fmtFixed(hit.cos, 3) }),
				]),
			]),
			h("span", { className: "rc-chevron", key: "chev", "aria-hidden": "true" }, h(Icon, { name: "chevron", size: 12 })),
		]),
		open
			? h("div", { className: "rc-hit-body", key: "body" }, [
				parts === null
					? h("div", { className: "rc-chunk-empty", key: "noparts" }, t("rcPartsEmpty"))
					: h(PartsGrid, { key: "parts", t, parts }),
				h("div", { className: "rc-chunk", key: "chunk" }, [
					h("span", { className: "rc-chunk-label", key: "label" }, t("rcChunkTitle")),
					chunk === ""
						? h("span", { className: "rc-chunk-empty", key: "empty" }, t("rcChunkEmpty"))
						: h("pre", { className: "rc-chunk-text", key: "text" }, chunk),
				]),
			])
			: null,
	]);
}

/**
 * 注入预览卡:等宽显示 `preview.lines`,脚注是字符预算。
 * 超预算时脚注标红(防御性:预览本该按预算裁剪,超了说明口径不一致)。
 */
export function PreviewCard({ t, preview, budgets }) {
	const { h } = react;
	// header 是注入正文的固定前缀(宿主拼的"以下是历史记忆"提示),属于预览的一部分。
	const header = typeof preview.header === "string" ? preview.header : "";
	const lines = Array.isArray(preview.lines) ? preview.lines : [];
	const charsRaw = Number(preview.chars);
	const chars = Number.isFinite(charsRaw) ? charsRaw : lines.join("").length;
	const maxChars = Number(budgets?.injectMaxChars);
	const hasMaxChars = Number.isFinite(maxChars) && maxChars > 0;
	const over = hasMaxChars && chars > maxChars;
	const maxItems = Number(budgets?.injectMaxItems);
	const hasMaxItems = Number.isFinite(maxItems) && maxItems > 0;
	return h(Card, {
		title: t("rcPreviewTitle"),
		sub: t("rcPreviewSub"),
		children: [
			header === "" && lines.length === 0
				? h("div", { className: "rc-preview-empty", key: "empty" }, t("rcPreviewEmpty"))
				: h("div", { className: "rc-preview-lines", key: "lines" }, [
					header === "" ? null : h("div", { className: "rc-preview-header", key: "header" }, header),
					...lines.map((line, index) => h("div", {
						className: "rc-preview-line",
						key: index,
						"data-preview-line": String(index),
					}, String(line))),
				]),
			h("div", {
				className: "rc-preview-foot" + (over ? " rc-preview-over" : ""),
				key: "foot",
				"data-preview-foot": true,
			}, [
				h("span", { className: "rc-preview-budget", key: "budget", "data-preview-budget": "chars" }, hasMaxChars
					? t("rcPreviewBudget", { chars, max: maxChars })
					: String(chars) + " " + t("commonChars")),
				over ? h("span", { className: "rc-preview-over-tag", key: "over" }, t("rcPreviewOver", { over: chars - maxChars })) : null,
				hasMaxItems ? h("span", { key: "items" }, t("rcPreviewItemBudget", { n: lines.length, max: maxItems })) : null,
			]),
		],
	});
}
