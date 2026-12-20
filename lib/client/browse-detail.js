/**
 * 记忆展示的共用词表与只读详情面板(§18)。
 *
 * 详情是主从布局的右栏：正文第一，来源与证据第二，技术字段最后且默认折叠。
 * 所有写操作只针对普通长期记忆（event / pending）；热缓冲只读，律法与 SOUL 不走这里。
 */
import { react, fmtWhen, fmtFullTime, fmtCount } from "./runtime.js";
import { Badge, Banner, Icon, Skeleton } from "./components.js";

export const KIND_KEYS = {
	event: "memKindEvent",
	pending: "memKindPending",
	rule: "memKindRule",
	soul: "memKindSoul",
	note: "memKindNote",
	hot: "memBadgeHot",
};

export const STATUS_KEYS = {
	active: "memActive",
	staged: "memStaged",
	archived: "memArchived",
};

export function kindLabel(t, kind) {
	const key = KIND_KEYS[kind];
	return key === undefined ? String(kind ?? "—") : t(key);
}

export function statusLabel(t, status) {
	const key = STATUS_KEYS[status];
	return key === undefined ? String(status ?? "—") : t(key);
}

export function sourceTextKey(row) {
	const source = row?.source;
	if (source === "user" || source === "assistant" || source === "code" || source === "tool" || source === "quote") return "memSource" + source[0].toUpperCase() + source.slice(1);
	if (source === "confirmed") return "memSourceConfirmed";
	return "memSourceUnknown";
}

export function riskTextOf(t, flag) {
	if (flag === "suspect") return t("memRiskSuspect");
	if (flag === "contradicted") return t("memRiskContradicted");
	return String(flag);
}

/** 状态/风险徽章：详情与热缓冲共用，不改变任何字段。 */
export function MemoryBadges({ row, t, hot = false }) {
	const { h } = react;
	const badges = [];
	if (hot) {
		badges.push(h(Badge, { key: "hot", tone: "muted", children: t("memBadgeHot") }));
		badges.push(h(Badge, {
			key: "digested",
			tone: row.digested === true ? "muted" : "info",
			children: row.digested === true ? t("memHotDigested") : t("memHotUndigested"),
		}));
	} else {
		badges.push(h(Badge, {
			key: "status",
			tone: row.status === "staged" ? "warn" : row.status === "archived" ? "muted" : "ok",
			children: statusLabel(t, row.status) + (row.hidden === true ? " · " + t("memBadgeHidden") : ""),
		}));
		badges.push(h(Badge, { key: "kind", tone: "muted", children: kindLabel(t, row.kind) }));
		if (row.confirmedByUser === true) badges.push(h(Badge, { key: "confirmed", tone: "info", children: t("memConfirmedBadge") }));
	}
	if (row.sensitive === true) badges.push(h(Badge, { key: "sensitive", tone: "warn", children: t("memBadgeSensitive") }));
	if (row.private === true) badges.push(h(Badge, { key: "private", tone: "info", title: t("memBadgePrivateHint"), children: t("memBadgePrivate") }));
	if (row.suspect === true) badges.push(h(Badge, { key: "suspect", tone: "warn", children: t("memRiskSuspect") }));
	if (Array.isArray(row.riskFlags)) {
		for (const flag of row.riskFlags) {
			if (flag === "suspect" && row.suspect === true) continue;
			badges.push(h(Badge, { key: "risk-" + String(flag), tone: "warn", children: riskTextOf(t, flag) }));
		}
	}
	return h("span", { className: "mem-detail-badges" }, badges);
}

function Fact({ label, value, mono }) {
	const { h } = react;
	return h("div", { className: "mem-fact" }, [
		h("dt", { key: "label" }, label),
		h("dd", { key: "value", className: "mem-fact-value" + (mono ? " mem-mono" : "") }, value),
	]);
}

/** 详情里的可执行操作；普通记忆支持确认/拒绝/敏感标记，工作区主题笔记只支持归档/恢复/彻底隐藏。 */
function DetailActions({ t, data, busy, hideConfirm, onConfirmHide, act, readOnly }) {
	const { h } = react;
	if (readOnly || data.hidden === true) return [];
	const actions = [];
	const isNote = data.kind === "note";
	if (!isNote && data.kind !== "event" && data.kind !== "pending") return [];
	if (!isNote && data.status === "staged") {
		actions.push(h("button", {
			key: "confirm", type: "button", className: "mem-btn mem-btn-sm mem-btn-primary",
			"data-action": "memory-confirm", disabled: busy,
			onClick: () => act("confirm", data),
		}, t("memConfirm")));
		actions.push(h("button", {
			key: "reject", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "memory-reject", disabled: busy,
			onClick: () => act("reject", data),
		}, t("memReject")));
	}
	if (data.status === "archived") {
		actions.push(h("button", {
			key: "restore", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "memory-restore", disabled: busy,
			onClick: () => act("restore", data),
		}, t("memRestore")));
	} else {
		actions.push(h("button", {
			key: "archive", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "memory-archive", disabled: busy,
			onClick: () => act("archive", data),
		}, t("memArchive")));
	}
	if (!isNote) {
		actions.push(h("button", {
			key: "sensitive", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "memory-sensitive", disabled: busy,
			onClick: () => act("sensitive", data, { sensitive: data.sensitive !== true }),
		}, data.sensitive === true ? t("memUnmarkSensitive") : t("memMarkSensitive")));
	}
	if (hideConfirm === data.id) {
		actions.push(h("span", {
			key: "hide-hint", className: "mem-hint mem-hide-hint", "data-hint": "memory-hide",
		}, t("memHideHint")));
		actions.push(h("button", {
			key: "hide-confirm", type: "button", className: "mem-btn mem-btn-sm mem-btn-danger",
			"data-action": "memory-hide-confirm", disabled: busy,
			onClick: () => act("hide", data),
		}, t("memHideConfirm")));
		actions.push(h("button", {
			key: "hide-cancel", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "memory-hide-cancel", disabled: busy,
			onClick: () => onConfirmHide(""),
		}, t("commonCancel")));
	} else {
		actions.push(h("button", {
			key: "hide", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "memory-hide", disabled: busy,
			onClick: () => onConfirmHide(data.id),
		}, t("memHide")));
	}
	return actions;
}

function EvidenceBlock({ t, evidence, loading }) {
	const { h } = react;
	if (loading) return h(Skeleton, { key: "loading", lines: 2 });
	if (evidence.length === 0) return h("div", { key: "empty", className: "mem-hint" }, t("memEvidenceEmpty"));
	return h("ul", { key: "list", className: "mem-evidence" }, evidence.map((item, index) => {
		const rawKind = typeof item?.kind === "string" && item.kind !== "" ? item.kind : item?.type;
		const reinforces = rawKind === "reinforce" || ((rawKind === undefined || rawKind === "") && item?.weight > 0);
		const kindText = rawKind === "reinforce" || (rawKind === undefined && reinforces) ? t("memEvidenceReinforce")
			: rawKind === "challenge" || rawKind === undefined ? t("memEvidenceChallenge")
				: typeof rawKind === "string" && rawKind !== "" ? rawKind
					: t("memEvidenceChallenge");
		return h("li", { key: index, className: "mem-evidence-row" }, [
			h("span", { key: "time", className: "mem-evidence-ts", title: fmtFullTime(item?.at ?? item?.ts ?? item?.createdAt) }, fmtWhen(item?.at ?? item?.ts ?? item?.createdAt)),
			h("span", { key: "kind", className: "mem-evidence-kind" + (reinforces ? "" : " mem-evidence-challenge") }, kindText),
			h("span", { key: "weight", className: "mem-evidence-w" }, t("memEvidenceWeight") + " " + String(item?.weight ?? item?.delta ?? "—")),
		]);
	}));
}

/**
 * 只读详情面板。父组件持有数据与动作；这里只渲染并在加载/失败时就地显示。
 */
export function MemoryDetailView({
	row, t, busy, actionError, detail, onRetry, onCopy, copied,
	hot = false, hideConfirm, onConfirmHide, act, expand, onExpand,
}) {
	const { h } = react;
	const data = detail?.row ?? row ?? {};
	const loading = detail?.loading === true;
	const detailError = typeof detail?.error === "string" ? detail.error : "";
	const evidence = Array.isArray(detail?.data?.row?.evidence) ? detail.data.row.evidence
		: Array.isArray(detail?.data?.evidence) ? detail.data.evidence : [];
	const content = typeof data.content === "string" ? data.content : "";
	const points = Array.isArray(data.points)
		? data.points.filter((point) => point !== null && typeof point === "object" && typeof point.text === "string" && point.text !== "")
		: [];
	const readOnly = hot || data.readOnly === true || data.status === "hot";
	const isNote = data.kind === "note";
	const created = data.createdAt ?? data.startAt ?? data.ts;
	const updated = data.updatedAt ?? created;
	const shownTime = isNote ? updated : created;
	const source = data.source === undefined ? "—" : t(sourceTextKey(data));
	const copiedKey = copied === "id" || copied === "content" ? copied : "";
	const actions = DetailActions({ t, data, busy, hideConfirm, onConfirmHide, act, readOnly });

	const sections = [];
	sections.push(h("div", { key: "head", className: "mem-detail-head" }, [
		h("button", {
			key: "back", type: "button", className: "mem-back", "data-action": "memory-back",
			onClick: () => (typeof onBack === "function" ? onBack() : null),
		}, [h(Icon, { key: "icon", name: "chevron", size: 12, className: "mem-back-icon" }), h("span", { key: "label" }, t("memBackToList"))]),
		h("div", { key: "title", className: "mem-detail-title" }, hot ? t("memHotDetailTitle") : t("memDetailTitle")),
		h("div", { key: "copy", className: "mem-detail-copy" }, [
			h("button", {
				key: "id", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "memory-copy-id", disabled: typeof data.id !== "string" || data.id === "",
				onClick: () => onCopy(data.id, "id"),
			}, copiedKey === "id" ? t("commonCopied") : t("memCopyId")),
			content === "" ? null : h("button", {
				key: "content", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "memory-copy-content",
				onClick: () => onCopy(content, "content"),
			}, copiedKey === "content" ? t("commonCopied") : t("memCopyContent")),
		]),
	]));

	if (actionError !== "") {
		sections.push(h(Banner, { key: "action-error", tone: "error", title: t("memActionFailed"), children: actionError }));
	}
	if (hot) {
		sections.push(h(Banner, { key: "hot-readonly", tone: "info", title: t("memHotDetailHint"), children: t("memHotReadOnly") }));
	} else if (data.kind === "event" || data.kind === "pending" || data.kind === undefined) {
		if (data.hidden === true) {
			sections.push(h("div", { key: "hidden-hint", className: "mem-hint" }, t("memBadgeHiddenHint")));
		} else if (data.status === "staged") {
			sections.push(h("div", { key: "staged-hint", className: "mem-hint", "data-hint": "staged" }, t("memStagedHint")));
		}
	}
	if (isNote) sections.push(h("div", { key: "note-hint", className: "mem-hint", "data-hint": "note" }, t("memNoteViewHint")));
	if (data.suspect === true) {
		sections.push(h(Banner, { key: "suspect", tone: "warn", title: t("memSuspectTitle"), children: t("memSuspectHint") }));
	}

	sections.push(h("div", { key: "body", className: "mem-detail-card" }, [
		h("div", { key: "badges", className: "mem-detail-top" }, [
			h(MemoryBadges, { key: "badges", row: data, t, hot }),
			h("span", { key: "time", className: "mem-detail-time", title: fmtFullTime(shownTime) }, fmtWhen(shownTime)),
		]),
		isNote ? h("div", { key: "note-head", className: "mem-note-detail-head" }, [
			data.title ? h("div", { key: "title", className: "mem-note-detail-title", "data-note-title": true }, data.title) : null,
			data.scopeNote ? h("div", { key: "scope", className: "mem-note-detail-scope", "data-note-scope": true }, t("memNoteScope") + ": " + data.scopeNote) : null,
		]) : null,
		loading && content === ""
			? h(Skeleton, { key: "content-loading", lines: 4 })
			: content === ""
				? h("div", { key: "content-empty", className: "mem-hint" }, loading ? t("memDetailLoading") : t("commonNoData"))
				: h("div", { key: "content", className: "mem-detail-content", tabIndex: 0 }, content),
		points.length === 0 ? null : h("div", { key: "points", className: "mem-detail-points" }, [
			h("div", { key: "title", className: "mem-detail-section" }, t("memFieldPoints")),
			h("ul", { key: "list", className: "mem-points" }, points.map((point, index) => h("li", { key: index }, point.text))),
		]),
		actions.length === 0 ? null : h("div", { key: "actions", className: "mem-detail-actions", "aria-label": t("memActionsLabel") }, actions),
	]));

	if (detailError !== "") {
		sections.push(h(Banner, {
			key: "detail-error", tone: "error", title: t("memDetailError"), children: detailError,
			action: typeof onRetry === "function" ? h("button", {
				key: "retry", type: "button", className: "mem-btn mem-btn-sm", "data-action": "memory-detail-retry", onClick: onRetry,
			}, t("commonRetry")) : null,
		}));
	} else if (loading && detail?.row === null) {
		sections.push(h("div", { key: "detail-loading", className: "mem-detail-card" }, h(Skeleton, { lines: 3 })));
	}

	// 来源与时间
	const sourceFacts = [];
	if (data.workspaceLabel ?? data.workspaceId) sourceFacts.push(h(Fact, { key: "workspace", label: t("memFieldWorkspace"), value: data.workspaceLabel ?? data.workspaceId }));
	if (data.sessionId) sourceFacts.push(h(Fact, { key: "session", label: t("memFieldSession"), value: data.sessionId, mono: true }));
	if (data.sourceRange !== undefined && data.sourceRange !== null) {
		sourceFacts.push(h(Fact, { key: "range", label: t("memFieldSourceRange"), value: String(data.sourceRange.startSeq) + "–" + String(data.sourceRange.endSeq), mono: true }));
	}
	if (data.turn !== undefined) sourceFacts.push(h(Fact, { key: "turn", label: t("memFieldTurn"), value: String(data.turn) }));
	sourceFacts.push(h(Fact, { key: "source", label: t("memFieldSource"), value: source }));
	if (created) sourceFacts.push(h(Fact, { key: "created", label: t("memFieldCreated"), value: fmtFullTime(created) }));
	if (data.eventTime) sourceFacts.push(h(Fact, { key: "event", label: t("memFieldEventTime"), value: fmtFullTime(data.eventTime) }));
	if (isNote) {
		if (data.updatedAt) sourceFacts.push(h(Fact, { key: "updated", label: t("memFieldUpdated"), value: fmtFullTime(data.updatedAt) }));
		if (Number.isFinite(Number(data.revision))) sourceFacts.push(h(Fact, { key: "revision", label: t("memNoteRevision"), value: String(data.revision) }));
		const captures = Array.isArray(data.sourceCaptureIds) ? data.sourceCaptureIds : [];
		if (captures.length > 0) sourceFacts.push(h(Fact, { key: "captures", label: t("memNoteSource"), value: captures.join(", "), mono: true }));
	}
	// 来源展开只读，热缓冲/只读详情仍可回看原始轮次；只读只限制写操作，不藏掉证据来源。
	const canExpand = data.sourceExpandable === true && data.hidden !== true;
	sections.push(h("div", { key: "source", className: "mem-detail-card" }, [
		h("div", { key: "source-head", className: "mem-detail-section-row" }, [
			h("div", { key: "title", className: "mem-detail-section" }, t("memSourceTitle")),
			canExpand ? h("button", {
				key: "expand", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "memory-expand", disabled: busy || expand?.loading === true,
				"aria-expanded": expand?.open === true,
				onClick: () => onExpand(data),
			}, expand?.loading === true ? t("commonLoading") : t("memExpandSource")) : null,
		]),
		sourceFacts.length === 0 ? h("div", { key: "none", className: "mem-hint" }, t("commonNoData")) : h("dl", { key: "facts", className: "mem-facts" }, sourceFacts),
		expand?.open === true ? h("div", { key: "expanded", className: "mem-expanded" }, [
			h("div", { key: "title", className: "mem-detail-subtitle" }, t("memExpandedTitle")),
			h("div", { key: "hint", className: "mem-hint" }, t("memExpandedHint")),
			expand.error !== ""
				? h(Banner, { key: "error", tone: "error", title: t("memExpandedError"), children: expand.error })
				: expand.loading === true ? h(Skeleton, { key: "loading", lines: 3 })
					: h("pre", { key: "text", className: "mem-expand-body", tabIndex: 0 }, expand.text),
		]) : null,
	]));

	// 证据时间线（默认折叠，空也不占大块版面）
	sections.push(h("details", { key: "evidence", className: "mem-detail-card mem-disclosure" }, [
		h("summary", { key: "summary", className: "mem-detail-section" }, t("memEvidenceTitle") + (evidence.length > 0 ? " (" + fmtCount(evidence.length) + ")" : "")),
		evidence.length === 0 && !loading ? h("div", { key: "empty", className: "mem-hint" }, t("memEvidenceEmpty")) : h(EvidenceBlock, { key: "body", t, evidence, loading }),
	]));

	// 技术细节
	const techFacts = [
		h(Fact, { key: "id", label: t("memFieldId"), value: data.id ?? "—", mono: true }),
		h(Fact, { key: "kind", label: t("memFieldKind"), value: kindLabel(t, data.kind) }),
		h(Fact, { key: "status", label: t("memFieldStatus"), value: hot ? t("memBadgeHot") : statusLabel(t, data.status) + (data.hidden === true ? " · " + t("memBadgeHidden") : "") }),
	];
	if (data.entity !== undefined) techFacts.push(h(Fact, { key: "entity", label: t("memFieldEntity"), value: data.entity ?? "—", mono: true }));
	if (data.topic !== undefined) techFacts.push(h(Fact, { key: "topic", label: t("memFieldTopic"), value: data.topic === "" ? "—" : data.topic }));
	if (data.importance !== undefined) techFacts.push(h(Fact, { key: "importance", label: t("memFieldImportance"), value: String(data.importance) }));
	if (typeof data.confidence === "number") techFacts.push(h(Fact, { key: "confidence", label: t("memFieldConfidence"), value: data.confidence.toFixed(2) }));
	if (!hot) techFacts.push(h(Fact, { key: "embed", label: t("memFieldEmbedding"), value: loading ? "…" : (detail?.data?.row?.chunkCount === undefined ? "—" : String(detail.data.row.chunkCount) + " " + t("memChunks")) }));
	if (Array.isArray(data.filePaths) && data.filePaths.length > 0) techFacts.push(h(Fact, { key: "files", label: t("memFieldFiles"), value: data.filePaths.join("\n"), mono: true }));
	sections.push(h("details", { key: "tech", className: "mem-detail-card mem-disclosure" }, [
		h("summary", { key: "summary", className: "mem-detail-section" }, t("memTechDetails")),
		h("dl", { key: "facts", className: "mem-facts mem-tech-facts" }, techFacts),
	]));

	return h("div", { className: "mem-detail", "data-detail-id": data.id ?? undefined }, sections);
}
