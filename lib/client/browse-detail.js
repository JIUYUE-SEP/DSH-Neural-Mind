/**
 * 记忆管理台的详情视图(自 browse-card.js 拆出,行为不变)。
 *
 * 列表行之外的展示层:状态/隐私徽章、暂存确认按钮、详情页手动操作、事实行、详情主体,
 * 以及列表与详情共用的 KIND_TABS / 来源文案映射。纯展示、不持状态:详情请求、二次确认
 * 与展开状态仍留在 browse-card.js,按原有 11 个 props 传进来(协议不变)。
 */
import { react, fmtShortTime, cx } from "./runtime.js";
import { Badge, Banner, Skeleton } from "./components.js";

/**
 * 记忆类型 / 状态 → 词典 key(只此一份:列表页签、详情、召回命中都从这里取)。
 * 顺序即页签顺序;认不出的枚举值原样显示,不假装成"全部类型"。
 */
// §16.3.1:kind 枚举换成 event / pending / rule / soul（旧 fact/lesson/episode 已退役）。
// `hot` 是 L0 展示层合成值，由列表渲染直接用 memBadgeHot，不参与筛选。
export const KIND_KEYS = Object.freeze({ event: "memKindEvent", pending: "memKindPending", rule: "memKindRule", soul: "memKindSoul" });
export const STATUS_KEYS = Object.freeze({
	active: "memActive",
	staged: "memBadgeStaged",
	archived: "memBadgeArchived",
	hot: "memBadgeHot",
});

export const KIND_TABS = [["", "memKindAll"], ...Object.entries(KIND_KEYS)];

/** 枚举 → 词典文案;未知值原样透出(宿主新增枚举时不吞、不冒充别的值)。 */
export function kindLabel(t, kind) {
	if (kind === undefined || kind === null) return "—";
	return KIND_KEYS[kind] === undefined ? String(kind) : t(KIND_KEYS[kind]);
}
export function statusLabel(t, status) {
	if (status === undefined || status === null) return "—";
	return STATUS_KEYS[status] === undefined ? String(status) : t(STATUS_KEYS[status]);
}

const SOURCE_KEY = { user: "memSourceUser", assistant: "memSourceAssistant", code: "memSourceCode", tool: "memSourceTool", quote: "memSourceQuote", unknown: "memSourceUnknown", confirmed: "memSourceConfirmed" };
/** R13b:来源档位优先(界面确认"你确认过" / 旧数据"来源查不清"),没给档位时回退原始 source。 */
export const sourceTextKey = (row) => SOURCE_KEY[row?.sourceTier ?? row?.source] ?? "memSourceAssistant";

/** 状态/隐私徽章:与旧版同语义,颜色走 base 的 tone 类。 */
export function MemoryBadges({ row, t }) {
	const { h } = react;
	return [
		row.status === "hot" ? h(Badge, { key: "ho", tone: "info", children: t("memBadgeHot") }) : null,
		row.status === "staged" ? h(Badge, { key: "st", tone: "warn", title: t("memBadgeStagedHint"), children: t("memBadgeStaged") }) : null,
		row.status === "archived" ? h(Badge, { key: "ar", tone: "muted", children: t("memBadgeArchived") }) : null,
		row.sensitive === true ? h(Badge, { key: "se", tone: "warn", children: t("memBadgeSensitive") }) : null,
		row.private === true ? h(Badge, { key: "pr", tone: "info", title: t("memBadgePrivateHint"), children: t("memBadgePrivate") }) : null,
		row.hidden === true ? h(Badge, { key: "hi", tone: "error", title: t("memBadgeHiddenHint"), children: t("memBadgeHidden") }) : null,
		row.entity === "soul" ? h(Badge, { key: "so", tone: "info", title: t("memBadgeSoulHint"), children: t("memBadgeSoul") }) : null,
	];
}

/** 暂存行的「确认 / 拒绝」;点击不能冒泡成"打开详情"。 */
export function StagedActions({ row, t, busy, act }) {
	const { h } = react;
	if (row.status !== "staged" || row.entity === "soul") return [];
	return [
		h("button", {
			key: "ok",
			type: "button",
			className: "mem-btn mem-btn-primary mem-btn-sm",
			disabled: busy === true,
			onClick: (event) => { event.stopPropagation(); act("confirm", row); },
		}, t("memConfirm")),
		h("button", {
			key: "no",
			type: "button",
			className: "mem-btn mem-btn-sm",
			disabled: busy === true,
			onClick: (event) => { event.stopPropagation(); act("reject", row); },
		}, t("memReject")),
	];
}

/**
 * R1a:详情页的手动操作——停用/恢复、标敏感/不敏感、彻底隐藏、展开来源轮次。
 *  - 彻底隐藏不可逆,所以要**二次确认**:确认态把后果写在按钮旁边(不可恢复、原文仍在
 *    会话日志里),并给「取消」——与总览「清空标注」同一种三件套(hint + 确认 + 取消);
 *    第一次点击只进入确认态,不发请求;
 *  - `hb_…` 热缓冲条目只读:只给"展开来源轮次";
 *  - 已彻底隐藏的条目不提供任何操作。
 */
function MemoryActions({ data, t, busy, act, hideConfirm, onConfirmHide, onExpand }) {
	const { h } = react;
	const actions = [];
	const readOnly = data.readOnly === true || data.status === "hot";
	if (data.hidden !== true && data.sourceExpandable === true) {
		actions.push(h("button", {
			key: "expand",
			type: "button",
			className: "mem-btn mem-btn-sm",
			"data-action": "memory-expand",
			disabled: busy === true,
			onClick: () => onExpand(data),
		}, t("memExpandSource")));
	}
	if (!readOnly && data.hidden !== true) {
		if (data.status === "archived") {
			actions.push(h("button", {
				key: "restore",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "memory-restore",
				disabled: busy === true,
				onClick: () => act("restore", data),
			}, t("memRestore")));
		} else {
			actions.push(h("button", {
				key: "archive",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "memory-archive",
				disabled: busy === true,
				onClick: () => act("archive", data),
			}, t("memArchive")));
		}
		actions.push(h("button", {
			key: "sensitive",
			type: "button",
			className: "mem-btn mem-btn-sm",
			"data-action": "memory-sensitive",
			disabled: busy === true,
			onClick: () => act("sensitive", data, { sensitive: data.sensitive !== true }),
		}, data.sensitive === true ? t("memUnmarkSensitive") : t("memMarkSensitive")));
		const confirming = hideConfirm === data.id;
		if (confirming) {
			// 后果必须**可见**:旧实现只写在 title 里,触屏 / 键盘用户看不到"不可恢复"。
			actions.push(h("span", {
				key: "hide-hint",
				className: "mem-hint",
				"data-hint": "memory-hide",
			}, t("memHideHint")));
			actions.push(h("button", {
				key: "hide",
				type: "button",
				className: "mem-btn mem-btn-sm mem-btn-danger",
				"data-action": "memory-hide",
				disabled: busy === true,
				onClick: () => act("hide", data),
			}, t("memHideConfirm")));
			actions.push(h("button", {
				key: "hide-cancel",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "memory-hide-cancel",
				disabled: busy === true,
				onClick: () => onConfirmHide(""),
			}, t("commonCancel")));
		} else {
			actions.push(h("button", {
				key: "hide",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "memory-hide",
				disabled: busy === true,
				title: t("memHideHint"),
				onClick: () => onConfirmHide(data.id),
			}, t("memHide")));
		}
	}
	return actions;
}

/** 详情里一行"标签:值"。 */
function Fact({ label, value, mono }) {
	const { h } = react;
	return h("div", { className: "mem-fact" }, [
		h("dt", { key: "l" }, label),
		h("dd", { key: "v", className: cx("mem-fact-value", mono ? "mem-mono" : null) }, value),
	]);
}

export function MemoryDetail({ row, t, busy, act, onBack, detail, onRetry, copied, onCopy, hideConfirm, onConfirmHide, onExpand, expand }) {
	const { h } = react;
	const data = detail.row ?? row;
	const evidence = Array.isArray(detail.data?.row?.evidence) ? detail.data.row.evidence : [];
	const statusValue = statusLabel(t, data.status) + (data.hidden === true ? " · " + t("memBadgeHidden") : "");
	// §16.3.1:补充说明(points)是事件的细节,随事件展示,不是独立记忆——没有就整块不出现。
	const points = Array.isArray(data.points)
		? data.points.filter((point) => point !== null && typeof point === "object" && typeof point.text === "string" && point.text !== "")
		: [];
	const factRows = [
		[h(Fact, { key: "status", label: t("memFieldStatus"), value: statusValue })],
		[h(Fact, { key: "kind", label: t("memFieldKind"), value: kindLabel(t, data.kind) })],
		[h(Fact, { key: "source", label: t("memFieldSource"), value: data.source === undefined ? "—" : t(sourceTextKey(data)) })],
		[h(Fact, { key: "entity", label: t("memFieldEntity"), value: data.entity ?? "—", mono: true })],
		[h(Fact, { key: "workspace", label: t("memFieldWorkspace"), value: data.workspaceLabel ?? data.workspaceId ?? "—" })],
		[h(Fact, { key: "topic", label: t("memFieldTopic"), value: data.topic === undefined || data.topic === "" ? "—" : data.topic })],
		[h(Fact, { key: "importance", label: t("memFieldImportance"), value: data.importance === undefined ? "—" : String(data.importance) })],
		[h(Fact, { key: "created", label: t("memFieldCreated"), value: fmtShortTime(data.createdAt) })],
		[h(Fact, { key: "event", label: t("memFieldEventTime"), value: fmtShortTime(data.eventTime) })],
		[h(Fact, { key: "confidence", label: t("memFieldConfidence"), value: typeof data.confidence === "number" ? data.confidence.toFixed(2) : "—" })],
		[h(Fact, { key: "embed", label: t("memFieldEmbedding"), value: detail.loading ? "…" : (detail.data?.row?.chunkCount === undefined ? "—" : String(detail.data.row.chunkCount) + " " + t("memChunks")) })],
		[h(Fact, { key: "id", label: t("memFieldId"), value: data.id, mono: true })],
	];
	// R1a:来源追溯——会话与原文区间(旧数据没有来源时不摆空行)
	if (typeof data.sessionId === "string" && data.sessionId !== "") {
		factRows.push([h(Fact, { key: "session", label: t("memFieldSession"), value: data.sessionId, mono: true })]);
	}
	if (data.sourceRange !== undefined && data.sourceRange !== null) {
		factRows.push([h(Fact, {
			key: "range",
			label: t("memFieldSourceRange"),
			value: String(data.sourceRange.startSeq) + "–" + String(data.sourceRange.endSeq),
			mono: true,
		})]);
	}
	if (data.turn !== undefined) factRows.push([h(Fact, { key: "turn", label: t("memFieldTurn"), value: String(data.turn) })]);
	if (Array.isArray(detail.data?.row?.filePaths) && detail.data.row.filePaths.length > 0) {
		factRows.push([h(Fact, { key: "files", label: t("memFieldFiles"), value: detail.data.row.filePaths.join("\n"), mono: true })]);
	}

	const evidenceBlock = detail.loading
		? h(Skeleton, { key: "ev-loading", lines: 2 })
		: detail.error !== ""
			? h(Banner, {
				key: "ev-error",
				tone: "error",
				title: t("memDetailError"),
				children: detail.error,
				action: h("button", { type: "button", className: "mem-btn", onClick: onRetry }, t("memRetry")),
			})
			: evidence.length === 0
				? h("div", { className: "mem-hint", key: "ev-empty" }, t("memEvidenceEmpty"))
				: h("ol", { className: "mem-evidence", key: "ev" }, evidence.map((event, index) => h("li", { key: index, className: "mem-evidence-row" }, [
					h("span", { key: "ts", className: "mem-evidence-ts" }, fmtShortTime(event.ts)),
					h("span", {
						key: "kind",
						className: cx("mem-evidence-kind", event.kind === "challenge" ? "mem-evidence-challenge" : null),
					}, event.kind === "challenge" ? t("memEvidenceChallenge") : t("memEvidenceReinforce")),
					h("span", { key: "w", className: "mem-evidence-w" }, t("memEvidenceWeight") + " " + event.weight),
				])));

	return h("div", {
		className: "mem-detail",
		// 确认态是 armed:点详情里别处即解除;真正的隐藏只认确认按钮。
		onClick: hideConfirm === "" ? undefined : () => onConfirmHide(""),
	}, [
		h("div", { className: "mem-detail-head", key: "head" }, [
			h("button", { type: "button", className: "mem-back", key: "back", onClick: onBack }, "← " + t("memBack")),
			h("span", { className: "mem-detail-title", key: "title" }, t("memDetailTitle")),
			h("div", { className: "mem-detail-actions", key: "actions" }, [
				h("button", {
					type: "button",
					className: "mem-btn mem-btn-sm",
					key: "copy-id",
					onClick: () => onCopy(data.id),
				}, copied === data.id ? t("memCopied") : t("memCopyId")),
				h("button", {
					type: "button",
					className: "mem-btn mem-btn-sm",
					key: "copy-content",
					onClick: () => onCopy(data.content, true),
				}, copied === "content" ? t("memCopied") : t("memCopyContent")),
				...StagedActions({ row: data, t, busy, act }),
				...MemoryActions({ data, t, busy, act, hideConfirm, onConfirmHide, onExpand }),
			]),
		]),
		detail.error === "" ? null : h(Banner, {
			key: "detail-error",
			tone: "error",
			title: t("memDetailError"),
			children: detail.error,
			action: h("button", { type: "button", className: "mem-btn", onClick: onRetry }, t("memRetry")),
		}),
		h("div", { className: "mem-detail-card", key: "body" }, [
			h("div", { className: "mem-detail-badges", key: "badges" }, MemoryBadges({ row: data, t })),
			h("div", { className: "mem-detail-content", key: "content" }, data.content),
			data.status === "staged"
				? h("div", { className: "mem-hint", key: "hint" }, data.entity === "soul" ? t("memBadgeSoulHint") : t("memStagedHint"))
				: null,
			data.readOnly === true ? h("div", { className: "mem-hint", key: "readonly" }, t("memReadOnlyHint")) : null,
		]),
		h("div", { className: "mem-detail-card", key: "facts" }, [
			h("div", { className: "mem-detail-section", key: "title" }, t("memFieldFacts")),
			h("dl", { className: "mem-facts", key: "dl" }, factRows.map(([node]) => node)),
		]),
		// §16.3.1:补充说明(points)——随事件展示的细节,没有独立 id、不单独检索/注入。
		points.length > 0
			? h("div", { className: "mem-detail-card", key: "points" }, [
				h("div", { className: "mem-detail-section", key: "title" }, t("memFieldPoints")),
				h("ul", { className: "mem-evidence", key: "list" }, points.map((point, index) => h("li", {
					key: index,
					className: "mem-evidence-row",
				}, [
					h("span", { key: "text" }, point.text),
					Array.isArray(point.filePaths) && point.filePaths.length > 0
						? h("span", { key: "files", className: "mem-mono" }, " · " + point.filePaths.join(", "))
						: null,
				]))),
			])
			: null,
		h("div", { className: "mem-detail-card", key: "evidence" }, [
			h("div", { className: "mem-detail-section", key: "title" }, t("memEvidenceTitle")),
			evidenceBlock,
		]),
		// R1a:展开来源轮次(只读;hard forget 的区间已由宿主过滤)
		expand !== undefined && expand.open === true
			? h("div", { className: "mem-detail-card", key: "expand" }, [
				h("div", { className: "mem-detail-section", key: "title" }, t("memExpandedTitle")),
				h("div", { className: "mem-hint", key: "hint" }, t("memExpandedHint")),
				expand.loading === true
					? h(Skeleton, { key: "loading", lines: 3 })
					: expand.error !== ""
						? h(Banner, { key: "error", tone: "error", title: t("memExpandedError"), children: expand.error })
						: h("pre", { key: "text", className: "mem-expand-body" }, expand.text),
			])
			: null,
	]);
}
