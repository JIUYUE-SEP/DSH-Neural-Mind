/**
 * 常驻设定文档页(画像 / 身份 / SOUL 共用页内编辑状态机) + 用户画像卡。
 *
 * 三页共用「只读预览 → 页内编辑」:默认展示磁盘内容;点「编辑」进入页内 textarea。
 * 这里的 `useDocEditor` 是文档页共用状态机(干净 / 编辑中 / 保存中 / 保存成功 / 保存失败 /
 * 重读失败),`DocCopyPath` / `DocNotice` 是共用小件。lead 若把它抬进共享模块,只需改 import。
 *
 * 状态纪律(DOC-01..04 / G-04 / G-05):
 *  - 保存只在脏、未超限、未截断且非 busy 时可用;保存中互斥,重复点击只发一次;
 *  - 保存失败保留草稿并在编辑块内就地报错;成功后就地提示已保存;
 *  - 有草稿时页头刷新(refreshKey 变化)不重读、不覆盖草稿,在编辑块内给可见状态提示;
 *    干净时才重读文件;
 *  - 请求序号只接受最后一次重读;重读响应不覆盖请求挂起期间的新输入;
 *  - 上限优先取服务端字段(profile.maxChars / identity.maxChars / soul.maxChars),
 *    缺省回退旧值;服务端 truncated=true 或草稿超上限时禁写。
 */
import { react, api, copyText, cx } from "./runtime.js";
import { Card, Banner, Empty, Skeleton, Badge } from "./components.js";

/** 画像旧实现的字符上限兜底(后端 profile.maxChars 缺失时才用)。 */
const PROFILE_FALLBACK_MAX_CHARS = 20_000;

/** 数值上限校验:非负有限数字才算有效;其余返回 null(不做超限比较)。 */
function limitOrNull(value) {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * 文档页共用状态机。
 * @param {object} options
 * @param {Function} options.tt - 当前语言词典函数
 * @param {string} options.loadAction - 读取动作(profile / identity / soul)
 * @param {string} options.saveAction - 保存动作(profileSave / identitySave / soulSave)
 * @param {string} options.saveNoticeKey - 保存成功的词典 key
 * @param {string} [options.afterSaveErrorKey] - 保存成功但自动重读失败的词典 key(需要 reason 占位)
 * @param {boolean} [options.reloadOnSave] - 保存成功后自动重读
 * @param {boolean} [options.holdEditUntilReload] - 自动重读结束前保持编辑态(身份卡:并发输入保护)
 * @param {(data: object) => (number|null)} [options.limitOf] - 服务端上限读取(返回 null 表示未提供)
 * @param {(data: object, content: string, result: object) => object} [options.applySaved] - 写成功后本地合并响应
 */
export function useDocEditor({
	tt,
	refreshKey,
	loadAction,
	saveAction,
	saveNoticeKey,
	afterSaveErrorKey = "",
	reloadOnSave = false,
	holdEditUntilReload = false,
	limitOf,
	applySaved,
}) {
	const { useState, useEffect, useCallback } = react;
	// 稳定盒:请求序号 / 编辑序号 / 保存互斥,以及给回调读的最新镜像(不依赖闭包快照)。
	const [ctl] = useState(() => ({
		seq: 0, editSeq: 0, saving: false, keySeen: false, lastRefreshKey: undefined,
		refreshSkipped: false, afterSaveFailed: false,
		data: null, content: "", draft: "", editing: false,
	}));
	const [tbox] = useState(() => ({ t: tt }));
	tbox.t = tt;
	const [data, setData] = useState(null);
	const [draft, setDraft] = useState("");
	const [editing, setEditing] = useState(false);
	const [busy, setBusy] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const [errorKind, setErrorKind] = useState("");
	const [editError, setEditError] = useState("");
	const [noticeKey, setNoticeKey] = useState("");
	const [refreshNotice, setRefreshNotice] = useState("");
	const [discardConfirm, setDiscardConfirm] = useState(false);

	const content = data !== null && typeof data.content === "string" ? data.content : "";
	// 渲染期同步镜像:异步回调读到的总是最近一次提交的状态。
	ctl.data = data;
	ctl.content = content;
	ctl.draft = draft;
	ctl.editing = editing;
	const limit = data !== null && typeof limitOf === "function" ? limitOf(data) : null;
	const truncated = data !== null && data.truncated === true;
	const dirty = editing && data !== null && draft !== content;
	const over = limit !== null && draft.length > limit;
	const canSave = editing && data !== null && dirty && !busy && !over && !truncated;

	const reload = useCallback((opts = {}) => {
		const afterSave = opts.afterSave === true;
		const finishEdit = opts.finishEdit === true;
		const mine = ++ctl.seq;
		const editAtStart = typeof opts.editAtStart === "number" ? opts.editAtStart : ctl.editSeq;
		const wasDirtyAtStart = ctl.editing && ctl.data !== null && ctl.draft !== ctl.content;
		return api(loadAction).then((r) => {
			if (mine !== ctl.seq) {
				if (afterSave) { ctl.saving = false; setSaving(false); setBusy(false); }
				return false;
			}
			const result = r !== null && typeof r === "object" ? r : {};
			const nextContent = typeof result.content === "string" ? result.content : "";
			const normalized = { ...result, content: nextContent };
			setData(normalized);
			ctl.data = normalized;
			ctl.content = nextContent;
			if (!wasDirtyAtStart && ctl.editSeq === editAtStart) {
				setDraft(nextContent);
				ctl.draft = nextContent;
			}
			setError("");
			setErrorKind("");
			setEditError("");
			setRefreshNotice("");
			ctl.refreshSkipped = false;
			ctl.afterSaveFailed = false;
			if (afterSave) {
				ctl.saving = false;
				setSaving(false);
				setBusy(false);
				if (ctl.editSeq === editAtStart) {
					setNoticeKey(saveNoticeKey);
					if (finishEdit || holdEditUntilReload) {
						setEditing(false);
						setDiscardConfirm(false);
						ctl.editing = false;
					}
				}
			} else if (finishEdit && !wasDirtyAtStart && ctl.editSeq === editAtStart) {
				setNoticeKey(opts.noticeOnSuccess === true ? saveNoticeKey : "");
				setEditing(false);
				setDiscardConfirm(false);
				ctl.editing = false;
			}
			return true;
		}, (err) => {
			const reason = String(err?.message ?? err);
			if (mine !== ctl.seq) {
				if (afterSave) { ctl.saving = false; setSaving(false); setBusy(false); }
				return false;
			}
			ctl.saving = false;
			setSaving(false);
			setBusy(false);
			setEditError("");
			setNoticeKey("");
			if (afterSave || opts.savedReload === true) {
				ctl.afterSaveFailed = true;
				setErrorKind("afterSave");
				setError(tbox.t(afterSaveErrorKey === "" ? "commonError" : afterSaveErrorKey, { reason }));
			} else if (ctl.data !== null) {
				setErrorKind("stale");
				setError(reason);
			} else {
				setErrorKind("initial");
				setError(reason);
			}
			return false;
		});
	}, [ctl, tbox, loadAction, saveNoticeKey, afterSaveErrorKey, holdEditUntilReload]);

	/** 干净时重读(手动 / 页头刷新 / 重试都用这一条);有草稿时不发请求只提示保留草稿。 */
	const reloadClean = useCallback((opts = {}) => {
		if (ctl.saving) return Promise.resolve(false);
		if (ctl.editing && ctl.data !== null && ctl.draft !== ctl.content) {
			ctl.refreshSkipped = true;
			setRefreshNotice(tbox.t("docRefreshKept"));
			return Promise.resolve(false);
		}
		setRefreshNotice("");
		const recoveringSaved = ctl.afterSaveFailed === true;
		return reload({
			...opts,
			finishEdit: opts.finishEdit === true || recoveringSaved,
			noticeOnSuccess: recoveringSaved,
			savedReload: recoveringSaved,
		});
	}, [ctl, tbox, reload]);

	// 挂载:拉一次文件。之后 refreshKey 变化视为页头「刷新」。
	useEffect(() => {
		if (!ctl.keySeen) {
			ctl.keySeen = true;
			ctl.lastRefreshKey = refreshKey;
			reload({});
			return undefined;
		}
		if (refreshKey === ctl.lastRefreshKey) return undefined;
		ctl.lastRefreshKey = refreshKey;
		if (ctl.saving) return undefined;
		if (ctl.editing && ctl.data !== null && ctl.draft !== ctl.content) {
			ctl.refreshSkipped = true;
			setRefreshNotice(tbox.t("docRefreshKept"));
			return undefined;
		}
		reloadClean({});
		return undefined;
	}, [refreshKey, reload, reloadClean, ctl, tbox]);

	/** 进入页内编辑:草稿从当前已展示内容起步。 */
	const beginEdit = () => {
		if (ctl.data === null || ctl.saving) return;
		ctl.editing = true;
		ctl.draft = ctl.content;
		setEditing(true);
		setDraft(ctl.content);
		setEditError("");
		setNoticeKey("");
		setDiscardConfirm(false);
	};

	/** 输入:只改草稿;编辑序号前进(挂起的重读不可覆盖新输入)。 */
	const changeDraft = (value) => {
		if (!ctl.editing) return;
		ctl.editSeq += 1;
		ctl.draft = value;
		setDraft(value);
		setEditError("");
		setNoticeKey("");
		setDiscardConfirm(false);
	};

	/** 请求放弃/收起编辑区:脏时先摆确认条,不静默丢草稿。 */
	const requestDiscard = () => {
		if (ctl.saving) return;
		if (ctl.editing && ctl.data !== null && ctl.draft !== ctl.content) {
			setDiscardConfirm(true);
			return;
		}
		ctl.editSeq += 1;
		ctl.editing = false;
		setEditing(false);
		setDraft(ctl.content);
		ctl.draft = ctl.content;
		setDiscardConfirm(false);
		setEditError("");
		setNoticeKey("");
		setRefreshNotice("");
	};
	const cancelDiscard = () => setDiscardConfirm(false);
	const confirmDiscard = () => {
		if (ctl.saving) return;
		const wasSkipped = ctl.refreshSkipped === true;
		ctl.editSeq += 1;
		ctl.editing = false;
		ctl.draft = ctl.content;
		ctl.refreshSkipped = false;
		setEditing(false);
		setDraft(ctl.content);
		setDiscardConfirm(false);
		setEditError("");
		setNoticeKey("");
		setRefreshNotice("");
		// 页头刷新曾被草稿挡下:放弃后补读一次磁盘版本。
		if (wasSkipped) reload({});
	};

	/** 保存草稿:只有脏且未超限/未截断才发请求;保存中互斥。 */
	const save = () => {
		if (ctl.saving || !ctl.editing || ctl.data === null) return Promise.resolve(false);
		const currentLimit = typeof limitOf === "function" ? limitOf(ctl.data) : null;
		if (ctl.draft === ctl.content || ctl.data.truncated === true) return Promise.resolve(false);
		if (currentLimit !== null && ctl.draft.length > currentLimit) return Promise.resolve(false);
		const savingContent = ctl.draft;
		const saveEditSeq = ctl.editSeq;
		ctl.saving = true;
		setSaving(true);
		setBusy(true);
		setEditError("");
		setNoticeKey("");
		setDiscardConfirm(false);
		setError("");
		setErrorKind("");
		return api(saveAction, { content: savingContent }).then((r) => {
			const result = r !== null && typeof r === "object" ? r : {};
			const next = (typeof applySaved === "function" ? applySaved(ctl.data, savingContent, result) : null)
				?? { ...ctl.data, content: savingContent, chars: typeof result.chars === "number" ? result.chars : savingContent.length };
			setData(next);
			ctl.data = next;
			ctl.content = savingContent;
			if (ctl.editSeq === saveEditSeq) {
				setDraft(savingContent);
				ctl.draft = savingContent;
			}
			ctl.refreshSkipped = false;
			setRefreshNotice("");
			if (reloadOnSave) {
				// 身份卡保持编辑态直到重读完成(并发输入保护);SOUL 立即回到预览,由重读更新历史。
				if (!holdEditUntilReload) {
					setEditing(false);
					setDiscardConfirm(false);
					ctl.editing = false;
				}
				return reload({ afterSave: true, editAtStart: saveEditSeq, finishEdit: true })
					.then(() => true);
			}
			ctl.saving = false;
			setSaving(false);
			setBusy(false);
			setEditing(false);
			setDiscardConfirm(false);
			ctl.editing = false;
			setNoticeKey(saveNoticeKey);
			return true;
		}, (err) => {
			ctl.saving = false;
			setSaving(false);
			setBusy(false);
			setEditError(String(err?.message ?? err));
			return false;
		});
	};

	/** 手动「重新读取」/ 重试入口:只在干净时重读;错误横幅的重试在有草稿时同样只提示。 */
	const requestReload = () => reloadClean({});
	const retryLoad = () => reloadClean({ finishEdit: true });
	/** 写操作成功后的后台重读:不碰正在编辑的草稿(开头已有脏稿也保留)。 */
	const reloadFromServer = () => {
		if (ctl.saving) return Promise.resolve(false);
		return reload({});
	};

	return {
		data, content, limit, truncated, draft, editing, busy, saving, dirty, over, canSave,
		error, errorKind, editError, noticeKey, refreshNotice, discardConfirm,
		beginEdit, changeDraft, requestDiscard, cancelDiscard, confirmDiscard,
		save, requestReload, retryLoad, reloadFromServer,
	};
}

/** 复制来源路径,就地给成功/失败反馈。 */
export function DocCopyPath({ tt, path }) {
	const { h, useState } = react;
	const [outcome, setOutcome] = useState("");
	const copy = () => {
		copyText(path).then(() => setOutcome("ok"), () => setOutcome("error"));
	};
	return h("span", { className: "doc-copy-wrap" }, [
		h("button", {
			key: "btn",
			type: "button",
			className: "mem-btn mem-btn-sm doc-copy",
			"data-action": "doc-copy-path",
			title: tt("docCopyPath") + ": " + String(path),
			"aria-label": tt("docCopyPath"),
			onClick: copy,
		}, tt("commonCopy")),
		outcome === "" ? null : h("span", {
			key: "msg",
			className: cx("doc-copy-msg", outcome === "ok" ? "mem-msg-ok" : "mem-msg-error"),
			role: "status",
		}, tt(outcome === "ok" ? "commonCopied" : "commonCopyFailed")),
	]);
}

/** 编辑块 / 预览块内的就地状态消息(成功 role=status,失败 role=alert)。 */
export function DocNotice({ kind = "info", children }) {
	const { h } = react;
	if (children === undefined || children === null || children === "") return null;
	return h("div", {
		className: cx("doc-notice", "mem-msg", kind === "error" ? "mem-msg-error" : kind === "ok" ? "mem-msg-ok" : "doc-notice-info"),
		role: kind === "error" ? "alert" : "status",
	}, children);
}

function profileLimit(data) {
	return limitOrNull(data?.maxChars) ?? PROFILE_FALLBACK_MAX_CHARS;
}

function notifyOverview(store, domain) {
	if (store === undefined || store === null) return;
	try {
		if (typeof store.afterMutation === "function") store.afterMutation(domain);
		else if (typeof store.refreshOverview === "function") store.refreshOverview();
	} catch {
		// 总览刷新失败不影响本卡已完成的本地状态。
	}
}

export function ProfileCard({ t, form, onNavigate, refreshKey, store }) {
	const { h } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const doc = useDocEditor({
		tt,
		refreshKey,
		loadAction: "profile",
		saveAction: "profileSave",
		saveNoticeKey: "profileSaved",
		reloadOnSave: false,
		holdEditUntilReload: false,
		limitOf: profileLimit,
		applySaved: (data, content, r) => ({
			...data,
			content,
			chars: typeof r.chars === "number" ? r.chars : content.length,
			exists: true,
			truncated: typeof r.truncated === "boolean" ? r.truncated : false,
			injectionChars: typeof r.injectionChars === "number" ? r.injectionChars : content.length,
			...(typeof r.path === "string" && r.path !== "" ? { path: r.path } : {}),
		}),
	});

	// 只读 form 快照判断「画像文件是否配置」:仅用于把"未配置"空态引到配置页。
	const snapshotValue = form === undefined || form === null ? null : form.getSnapshot()?.value;
	const profileFile = snapshotValue === undefined || snapshotValue === null ? undefined : snapshotValue.profileFile;
	const fileConfigured = profileFile === undefined ? true : String(profileFile) !== "";
	const unconfigured = !fileConfigured && doc.data === null && doc.error !== "";

	const pageSave = () => {
		doc.save().then((ok) => { if (ok === true) notifyOverview(store, "profile"); });
	};

	if (unconfigured) {
		return h(Card, {
			title: tt("profileTitle"),
			sub: tt("profileHint"),
			children: [h(Empty, {
				key: "unconfigured",
				title: tt("perUnconfigured"),
				hint: tt("profileNoFile"),
				action: onNavigate === undefined || onNavigate === null ? null : h("button", {
					key: "go",
					type: "button",
					className: "mem-btn mem-btn-primary",
					"data-action": "profile-go-config",
					onClick: () => onNavigate("config"),
				}, tt("perGoConfig")),
			})],
		});
	}

	const data = doc.data;
	const content = doc.content;
	const limit = doc.limit === null || doc.limit === undefined ? PROFILE_FALLBACK_MAX_CHARS : doc.limit;
	const shownChars = data !== null && typeof data.chars === "number" && Number.isFinite(data.chars) ? data.chars : content.length;
	const active = content.trim() !== "";
	const missing = data !== null && data.exists === false && data.path !== undefined && data.path !== "";
	const reloadTitle = doc.dirty ? tt("profileReloadBlocked") : "";
	const reloadButton = data === null ? null : h("button", {
		key: "reload",
		type: "button",
		className: "mem-btn mem-btn-sm doc-reload",
		"data-action": "profile-reload",
		disabled: doc.dirty || doc.busy || doc.saving,
		title: reloadTitle,
		"aria-label": tt("profileReload"),
		onClick: doc.requestReload,
	}, tt("profileReload"));

	const meta = data === null ? null : h("div", { className: "per-meta doc-meta", key: "meta" }, [
		h(Badge, { key: "status", tone: active ? "ok" : "muted", children: tt(active ? "docStatusActive" : "profileStatusEmpty") }),
		h("span", { className: "doc-source", key: "src" }, [
			h("span", { key: "label", className: "doc-meta-label" }, tt("docSource")),
			h("code", { key: "p", className: "per-meta-path", title: typeof data.path === "string" ? data.path : "" },
				typeof data.path === "string" && data.path !== "" ? data.path : tt("commonUnknown")),
			typeof data.path === "string" && data.path !== "" ? h(DocCopyPath, { key: "copy", tt, path: data.path }) : null,
		]),
		h("span", { key: "c" }, shownChars + " / " + limit + " " + tt("profileChars")),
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
				"data-action": "profile-retry",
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
				"data-action": "profile-retry",
				disabled: doc.busy || doc.saving,
				onClick: doc.retryLoad,
			}, tt("commonRetry")),
		}));
	}
	if (missing) {
		const missingAction = onNavigate === undefined || onNavigate === null ? null : h("button", {
			key: "go",
			type: "button",
			className: "mem-btn mem-btn-sm",
			"data-action": "profile-go-config",
			onClick: () => onNavigate("config"),
		}, tt("perGoConfig"));
		banners.push(h(Banner, {
			key: "missing",
			tone: "warn",
			title: tt("perMissingTitle"),
			children: tt("perMissing", { path: data.path }),
			action: missingAction,
		}));
	}
	if (doc.truncated) {
		banners.push(h(Banner, {
			key: "truncated",
			tone: "warn",
			title: tt("perTruncatedTitle"),
			children: tt("perTruncated", { n: limit }),
		}));
	}

	let body;
	if (doc.editing) {
		const countText = doc.draft.length + " / " + limit + " " + tt("profileChars");
		const footer = [];
		if (doc.over) {
			footer.push(h(DocNotice, { key: "over", kind: "error", children: tt("perOverLimit", { n: limit }) }));
		}
		if (doc.dirty) {
			footer.push(h(DocNotice, { key: "reload-reason", kind: "info", children: tt("profileReloadBlocked") }));
		}
		if (doc.refreshNotice !== "") {
			footer.push(h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }));
		}
		if (doc.editError !== "") {
			footer.push(h(DocNotice, { key: "save-error", kind: "error", children: doc.editError }));
		}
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
					"data-action": "profile-retry",
					disabled: doc.busy || doc.saving,
					onClick: doc.retryLoad,
				}, tt("commonRetry")),
			}));
		}
		if (doc.noticeKey !== "") {
			footer.push(h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }));
		}
		body = h("div", { className: "doc-edit per-editor-wrap", key: "edit" }, [
			h("div", { className: "doc-block-head", key: "head" }, [
				h("h3", { className: "doc-block-title", key: "title" }, tt("profileEditorTitle")),
				doc.dirty ? h("span", { className: "doc-dirty", key: "dirty" }, tt("profileDirty")) : null,
			]),
			h("textarea", {
				key: "ta",
				className: "mem-input mem-profile-text per-editor doc-editor",
				rows: 16,
				spellCheck: false,
				autoFocus: true,
				value: doc.draft,
				disabled: doc.busy || doc.saving,
				"aria-label": tt("profileEditorLabel"),
				"aria-describedby": "profile-count profile-limit",
				placeholder: tt("profileEditorPlaceholder"),
				onChange: (e) => doc.changeDraft(e.target.value),
			}),
			h("div", { className: "doc-count-row per-editor-foot", key: "count-row" }, [
				h("span", {
					key: "count",
					id: "profile-count",
					className: "per-charcount mem-charcount doc-charcount",
					"data-over": String(doc.over),
				}, countText),
				h("span", { key: "limit", id: "profile-limit", className: "mem-hint" }, tt("perLimit", { n: limit })),
				doc.draft.trim() === "" ? h("span", { key: "empty", className: "mem-hint" }, tt("profileEmpty")) : null,
			]),
			h("div", { className: "doc-toolbar per-actions", key: "tools" }, [
				h("button", {
					key: "save",
					type: "button",
					className: "mem-btn mem-btn-primary",
					"data-action": "profile-save",
					disabled: !doc.canSave,
					onClick: pageSave,
				}, tt("profileSave")),
				h("button", {
					key: "undo",
					type: "button",
					className: "mem-btn",
					"data-action": "profile-undo",
					disabled: doc.busy || doc.saving,
					onClick: doc.requestDiscard,
				}, tt("profileUndo")),
			]),
			doc.discardConfirm ? h("div", { className: "doc-confirm", key: "discard" }, [
				h("span", { key: "q" }, tt("docDiscardTitle")),
				h("button", {
					key: "keep",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "profile-discard-keep",
					onClick: doc.cancelDiscard,
				}, tt("docDiscardKeep")),
				h("button", {
					key: "drop",
					type: "button",
					className: "mem-btn mem-btn-danger mem-btn-sm",
					"data-action": "profile-discard-confirm",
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
				title: tt("profileEmptyTitle"),
				hint: tt("profileEmptyHint"),
				action: h("button", {
					key: "create",
					type: "button",
					className: "mem-btn mem-btn-primary",
					"data-action": "profile-edit",
					disabled: doc.busy || doc.saving,
					onClick: doc.beginEdit,
				}, tt("profileCreate")),
			}));
		}
		body = h("div", { className: "doc-view per-view", key: "view" }, [
			h("div", { className: "doc-block-head", key: "head" }, [
				h("h3", { className: "doc-block-title", key: "title" }, tt("docViewTitle")),
				active ? h("button", {
					key: "edit",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "profile-edit",
					disabled: doc.busy || doc.saving,
					onClick: doc.beginEdit,
				}, tt("profileEdit")) : null,
			]),
			...viewChildren,
		]);
	} else if (doc.error === "") {
		body = h(Skeleton, { key: "loading", lines: 5 });
	}

	return h(Card, {
		title: tt("profileTitle"),
		sub: tt("profileHint"),
		children: [
			meta,
			h("div", { className: "doc-body", key: "body" }, [banners, body]),
			h("div", { className: "mem-hint doc-foot per-foot", key: "foot" }, tt("profileFootHint")),
		],
	});
}

export default ProfileCard;
