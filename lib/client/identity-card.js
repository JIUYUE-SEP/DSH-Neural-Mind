/**
 * 身份卡(§17):agent 这一侧的称呼 / 身份事实,用户手写、agent 只读。
 *
 * 与画像共用 `useDocEditor`(来自 profile-card.js)的「只读预览 → 页内编辑」状态机:
 *  - 挂载读 identity;空卡给引导空态,点「开始填写」才打开页内编辑器并聚焦;
 *  - 保存只在脏、未超限、未截断且非 busy 时可用;保存中互斥(busy 覆盖保存 + 自动重读);
 *  - 保存成功后乐观更新已保存内容,再自动重读文件;重读挂起期间的新输入不被回填覆盖,
 *    重读失败保留干净状态、错误就地可见并可重试;
 *  - 服务端标记 truncated 时禁写;上限取服务端 maxChars(缺失或 0 时不崩、不猜)。
 */
import { react } from "./runtime.js";
import { Card, Banner, Empty, Skeleton, Badge } from "./components.js";
import { useDocEditor, DocCopyPath, DocNotice } from "./profile-card.js";

/** 后端 identitySnapshot 的预览截断上限(文案说明用;内容截断本身由服务端标记)。 */
const IDENTITY_PREVIEW_MAX_CHARS = 20_000;

/** 每实例一份稳定 id 前缀:aria-describedby 跨渲染稳定,同屏多张卡也不会撞 id。 */
let identityUidSeq = 0;

function identityLimit(data) {
	const n = data?.maxChars;
	return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
}

function notifyOverview(store) {
	if (store === undefined || store === null) return;
	try {
		if (typeof store.afterMutation === "function") store.afterMutation("identity");
		else if (typeof store.refreshOverview === "function") store.refreshOverview();
	} catch {
		// 总览刷新失败不影响本卡已完成的本地状态。
	}
}

export function IdentityCard({ t, onNavigate, refreshKey, store }) {
	const { h, useState } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [uid] = useState(() => "mem-identity-" + (identityUidSeq += 1));
	const doc = useDocEditor({
		tt,
		refreshKey,
		loadAction: "identity",
		saveAction: "identitySave",
		saveNoticeKey: "identitySaved",
		afterSaveErrorKey: "identityReloadFailedAfterSave",
		reloadOnSave: true,
		holdEditUntilReload: true,
		limitOf: identityLimit,
		applySaved: (data, content, r) => ({
			...data,
			content,
			chars: typeof r.chars === "number" ? r.chars : content.length,
			injectionChars: typeof r.injectionChars === "number" ? r.injectionChars : content.length,
			exists: true,
			truncated: false,
		}),
	});

	const pageSave = () => {
		doc.save().then((ok) => { if (ok === true) notifyOverview(store); });
	};

	const data = doc.data;
	const content = doc.content;
	const limit = doc.limit;
	const limitText = limit === null || limit === undefined ? "?" : limit;
	const shownChars = data !== null && typeof data.chars === "number" && Number.isFinite(data.chars) ? data.chars : content.length;
	const active = content.trim() !== "";
	const missing = data !== null && data.exists === false && data.configured === true;

	const reloadButton = data === null ? null : h("button", {
		key: "reload",
		type: "button",
		className: "mem-btn mem-btn-sm doc-reload",
		"data-action": "identity-reload",
		disabled: doc.dirty || doc.busy || doc.saving,
		title: doc.dirty ? tt("identityReloadBlocked") : "",
		"aria-label": tt("identityReload"),
		onClick: doc.requestReload,
	}, tt("identityReload"));

	const meta = data === null ? null : h("div", { className: "per-meta doc-meta", key: "meta" }, [
		h(Badge, { key: "status", tone: active ? "ok" : "muted", children: tt(active ? "docStatusActive" : "identityStatusEmpty") }),
		h("span", { className: "doc-source", key: "src" }, [
			h("span", { key: "label", className: "doc-meta-label" }, tt("docSource")),
			h("code", { key: "p", className: "per-meta-path", title: typeof data.path === "string" ? data.path : "" },
				typeof data.path === "string" && data.path !== "" ? data.path : tt("commonUnknown")),
			typeof data.path === "string" && data.path !== "" ? h(DocCopyPath, { key: "copy", tt, path: data.path }) : null,
		]),
		h("span", { key: "c" }, shownChars + " / " + limitText + " " + tt("identityChars")),
		data.injectionChars === undefined || data.injectionChars === null
			? null : h("span", { key: "inj" }, tt("perInjected", { n: data.injectionChars })),
		data.pollSeconds === undefined || data.pollSeconds === null
			? null : h("span", { key: "poll", className: "doc-meta-secondary" }, tt("perPoll", { n: data.pollSeconds })),
		h("span", { key: "reload", className: "doc-meta-end" }, reloadButton),
	]);

	const banners = [];
	if (doc.errorKind === "stale") {
		banners.push(h(Banner, {
			key: "error-stale",
			tone: "error",
			title: tt("commonError"),
			children: tt("docReloadStale", { reason: doc.error }),
			action: h("button", {
				key: "retry",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "identity-retry",
				disabled: doc.busy || doc.saving,
				onClick: doc.retryLoad,
			}, tt("commonRetry")),
		}));
	} else if (doc.error !== "" && doc.errorKind !== "afterSave") {
		banners.push(h(Banner, {
			key: "error",
			tone: "error",
			title: tt("commonError"),
			children: doc.error,
			action: h("button", {
				key: "retry",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "identity-retry",
				disabled: doc.busy || doc.saving,
				onClick: doc.retryLoad,
			}, tt("commonRetry")),
		}));
	}
	if (missing) {
		banners.push(h(Banner, {
			key: "missing",
			tone: "warn",
			title: tt("identityMissingTitle"),
			children: tt("identityMissing", { path: data.path }),
			action: onNavigate === undefined || onNavigate === null ? null : h("button", {
				key: "go",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "identity-go-config",
				onClick: () => onNavigate("config"),
			}, tt("identityGoConfig")),
		}));
	}
	if (doc.truncated) {
		banners.push(h(Banner, {
			key: "truncated",
			tone: "warn",
			title: tt("identityTruncatedTitle"),
			children: tt("identityTruncated", { n: IDENTITY_PREVIEW_MAX_CHARS }),
		}));
	}

	let body;
	if (doc.editing) {
		const footer = [];
		if (doc.over) footer.push(h(DocNotice, { key: "over", kind: "error", children: tt("identityOverLimit", { n: limitText }) }));
		if (doc.dirty) footer.push(h(DocNotice, { key: "reload-reason", kind: "info", children: tt("identityReloadBlocked") }));
		if (doc.refreshNotice !== "") footer.push(h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }));
		if (doc.editError !== "") footer.push(h(DocNotice, { key: "save-error", kind: "error", children: doc.editError }));
		if (doc.errorKind === "afterSave" && doc.error !== "") {
			footer.push(h(Banner, {
				key: "after-save-error",
				tone: "error",
				title: tt("commonError"),
				children: doc.error,
				action: h("button", {
					key: "retry",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "identity-retry",
					disabled: doc.busy || doc.saving,
					onClick: doc.retryLoad,
				}, tt("commonRetry")),
			}));
		}
		if (doc.noticeKey !== "") footer.push(h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }));
		body = h("div", { className: "doc-edit per-editor-wrap", key: "edit" }, [
			h("div", { className: "doc-block-head", key: "head" }, [
				h("h3", { className: "doc-block-title", key: "title" }, tt("identityEditorTitle")),
				doc.dirty ? h("span", { className: "doc-dirty", key: "dirty" }, tt("identityDirty")) : null,
			]),
			h("textarea", {
				key: "ta",
				className: "mem-input per-editor doc-editor identity-editor",
				rows: 8,
				spellCheck: false,
				autoFocus: true,
				value: doc.draft,
				disabled: doc.busy || doc.saving,
				"aria-label": tt("identityEditorLabel"),
				"aria-describedby": uid + "-count " + uid + "-limit",
				placeholder: tt("identityEditorPlaceholder"),
				onChange: (e) => doc.changeDraft(e.target.value),
			}),
			h("div", { className: "doc-count-row per-editor-foot", key: "count-row" }, [
				h("span", {
					key: "count",
					id: uid + "-count",
					className: "per-charcount mem-charcount doc-charcount",
					"data-over": String(doc.over),
				}, doc.draft.length + " / " + limitText + " " + tt("identityChars")),
				h("span", { key: "limit", id: uid + "-limit", className: "mem-hint" }, tt("identityLimit", { n: limitText })),
			]),
			h("div", { className: "doc-toolbar per-actions", key: "tools" }, [
				h("button", {
					key: "save",
					type: "button",
					className: "mem-btn mem-btn-primary",
					"data-action": "identity-save",
					disabled: !doc.canSave,
					onClick: pageSave,
				}, doc.saving ? tt("identitySaving") : tt("identitySave")),
				h("button", {
					key: "undo",
					type: "button",
					className: "mem-btn",
					"data-action": "identity-undo",
					disabled: doc.busy || doc.saving,
					onClick: doc.requestDiscard,
				}, tt("identityUndo")),
			]),
			doc.discardConfirm ? h("div", { className: "doc-confirm", key: "discard" }, [
				h("span", { key: "q" }, tt("docDiscardTitle")),
				h("button", {
					key: "keep",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "identity-discard-keep",
					onClick: doc.cancelDiscard,
				}, tt("docDiscardKeep")),
				h("button", {
					key: "drop",
					type: "button",
					className: "mem-btn mem-btn-danger mem-btn-sm",
					"data-action": "identity-discard-confirm",
					onClick: doc.confirmDiscard,
				}, tt("docDiscardConfirm")),
			]) : null,
			footer,
		]);
	} else if (data !== null) {
		const viewChildren = [];
		if (doc.noticeKey !== "") viewChildren.push(h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }));
		if (doc.refreshNotice !== "") viewChildren.push(h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }));
		if (active) {
			viewChildren.push(h("pre", { key: "preview", className: "doc-preview per-preview" }, content));
		} else {
			viewChildren.push(h(Empty, {
				key: "empty",
				title: tt("identityEmptyTitle"),
				hint: tt("identityEmptyBody"),
				action: h("button", {
					key: "create",
					type: "button",
					className: "mem-btn mem-btn-primary",
					"data-action": "identity-edit",
					disabled: doc.busy || doc.saving,
					onClick: doc.beginEdit,
				}, tt("identityCreate")),
			}));
		}
		body = h("div", { className: "doc-view per-view", key: "view" }, [
			h("div", { className: "doc-block-head", key: "head" }, [
				h("h3", { className: "doc-block-title", key: "title" }, tt("docViewTitle")),
				active ? h("button", {
					key: "edit",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "identity-edit",
					disabled: doc.busy || doc.saving,
					onClick: doc.beginEdit,
				}, tt("identityEdit")) : null,
			]),
			...viewChildren,
		]);
	} else if (doc.error === "") {
		body = h(Skeleton, { key: "loading", lines: 4 });
	}

	return h(Card, {
		title: tt("identityTitle"),
		sub: tt("identityHint"),
		children: [
			meta,
			h("div", { className: "doc-body", key: "body" }, [banners, body]),
			h("div", { className: "mem-hint doc-foot per-foot", key: "foot" }, tt("identityFootHint")),
		],
	});
}

export default IdentityCard;
