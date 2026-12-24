/**
 * 【关于用户】页(全局主题笔记):展示整理层自动维护的全局笔记正文、范围说明、更新时间、
 * 来源纪要与来源工作区、版本号;支持归档 / 恢复 / 彻底隐藏。
 *
 * 与手写的「用户说明」(ProfileCard)彻底分开:本页只读自动整理产物,写操作只走
 * noteArchive / noteRestore / noteHide(后端委托 lib/ops.js 的 archive / restore / hardForget,
 * 与 memory_forget 共用同一套状态与遗忘级联),不提供编辑入口。
 */
import { react, api, fmtDateTime } from "./runtime.js";
import { Card, Banner, Empty, Skeleton, Badge } from "./components.js";

function AboutRow({ note, t, busy, confirmHide, onAct, onAskHide, onCancelHide, actionError }) {
	const { h } = react;
	const isBusy = busy === note.id;
	const archived = note.status === "archived";
	const title = typeof note.title === "string" && note.title.trim() !== "" ? note.title : t("aboutUntitled");
	const updated = fmtDateTime(note.updatedAt);
	const revision = Number(note.revision);
	const meta = [
		h(Badge, { key: "status", tone: archived ? "muted" : "ok", children: t(archived ? "aboutStatusArchived" : "aboutStatusActive") }),
		h(Badge, { key: "scope", tone: "info", children: t("aboutScopeGlobal") }),
		Number.isFinite(revision) && revision > 0
			? h("span", { key: "revision", className: "mem-about-revision", "data-about-revision": String(revision) }, t("aboutRevision", { n: revision }))
			: null,
		h("span", {
			key: "updated", className: "mem-about-updated", "data-about-updated": "true", title: note.updatedAt ?? "",
		}, t("aboutUpdatedAt", { time: updated })),
	];

	const sourceBits = [];
	const branchNames = Array.isArray(note.branchNames)
		? note.branchNames.filter((name) => typeof name === "string" && name.trim() !== "")
		: [];
	if (branchNames.length > 0) sourceBits.push(t("aboutSourceBranches", { names: branchNames.join("、") }));
	const workspaces = Array.isArray(note.sourceWorkspaces) ? note.sourceWorkspaces : [];
	for (const workspace of workspaces) {
		if (workspace === null || typeof workspace !== "object") continue;
		const name = String(workspace.label ?? "").trim() || String(workspace.id ?? "").trim();
		if (name !== "") sourceBits.push(t("aboutSourceWorkspace", { name }));
	}
	const captureIds = Array.isArray(note.sourceCaptureIds)
		? note.sourceCaptureIds.filter((id) => typeof id === "string" && id !== "")
		: [];
	if (captureIds.length > 0) sourceBits.push(t("aboutSourceCaptures", { ids: captureIds.join(", ") }));

	let actions;
	if (confirmHide === note.id) {
		actions = [
			h("span", { key: "hint", className: "mem-about-confirm-hint" }, t("aboutHideConfirmHint")),
			h("div", { key: "buttons", className: "mem-about-buttons" }, [
				h("button", {
					key: "confirm", type: "button", className: "mem-btn mem-btn-danger",
					"data-action": "note-hide-confirm", "data-id": note.id,
					disabled: isBusy, onClick: () => onAct("noteHide", note),
				}, isBusy ? t("aboutBusy") : t("aboutHideConfirm")),
				h("button", {
					key: "cancel", type: "button", className: "mem-btn",
					"data-action": "note-hide-cancel", "data-id": note.id,
					disabled: isBusy, onClick: onCancelHide,
				}, t("commonCancel")),
			]),
		];
	} else {
		const primary = archived
			? h("button", {
				key: "restore", type: "button", className: "mem-btn mem-btn-primary",
				"data-action": "note-restore", "data-id": note.id,
				disabled: isBusy, onClick: () => onAct("noteRestore", note),
			}, isBusy ? t("aboutBusy") : t("aboutRestore"))
			: h("button", {
				key: "archive", type: "button", className: "mem-btn",
				"data-action": "note-archive", "data-id": note.id,
				disabled: isBusy, onClick: () => onAct("noteArchive", note),
			}, isBusy ? t("aboutBusy") : t("aboutArchive"));
		actions = [h("div", { key: "buttons", className: "mem-about-buttons" }, [
			primary,
			h("button", {
				key: "hide", type: "button", className: "mem-btn mem-btn-danger mem-btn-sm",
				"data-action": "note-hide", "data-id": note.id,
				disabled: isBusy, onClick: () => onAskHide(note.id),
			}, isBusy ? t("aboutBusy") : t("aboutHide")),
		])];
	}

	return h("article", {
		className: "mem-about-row" + (archived ? " mem-about-row-archived" : ""),
		"data-about-note": note.id,
		"data-about-status": archived ? "archived" : "active",
	}, [
		h("div", { key: "main", className: "mem-about-main" }, [
			h("div", { key: "head", className: "mem-about-head" }, [
				h("h3", { key: "title", className: "mem-about-title", "data-about-title": "true" }, title),
				h("div", { key: "meta", className: "mem-about-meta" }, meta),
			]),
			typeof note.scopeNote === "string" && note.scopeNote !== ""
				? h("div", { key: "scope", className: "mem-about-scope", "data-about-scope": "true" }, [
					h("span", { key: "label", className: "mem-about-label" }, t("aboutScopeLabel")),
					h("span", { key: "text", className: "mem-about-scope-text" }, " " + note.scopeNote),
				])
				: null,
			h("pre", { key: "content", className: "mem-about-content", "data-about-content": "true" }, typeof note.content === "string" ? note.content : ""),
			sourceBits.length > 0
				? h("div", { key: "sources", className: "mem-about-sources", "data-about-sources": "true" }, sourceBits.join(" · "))
				: null,
		]),
		h("div", { key: "actions", className: "mem-about-actions" }, [
			...actions,
			actionError !== ""
				? h("div", { key: "error", className: "mem-about-row-error", role: "alert" }, t("aboutActionFailed", { reason: actionError }))
				: null,
		]),
	]);
}

export function AboutCard({ t, refreshKey, store, hiddenIds, hideSeq }) {
	const { h, useState, useEffect } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [rows, setRows] = useState([]);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState("");
	const [busy, setBusy] = useState("");
	const [confirmHide, setConfirmHide] = useState("");
	const [feedback, setFeedback] = useState({ id: "", tone: "", text: "" });
	const [seq] = useState(() => ({ current: 0 }));
	// 本页已确认彻底隐藏的笔记 id(含跨页签共享墓碑):不依赖重载即可剔除旧行,晚到的旧响应也不能复活。
	const [hiddenSet] = useState(() => new Set());

	const load = () => {
		const mine = ++seq.current;
		setLoading(true);
		setLoadError("");
		api("noteList")
			.then((resp) => {
				if (mine !== seq.current) return;
				const list = Array.isArray(resp?.rows) ? resp.rows : [];
				const next = [];
				for (const row of list) {
					if (row === null || typeof row !== "object" || typeof row.id !== "string") continue;
					if (row.hidden === true) {
						hiddenSet.add(row.id);
						continue;
					}
					if (!hiddenSet.has(row.id)) next.push(row);
				}
				setRows(next);
				setLoading(false);
			})
			.catch((err) => {
				if (mine !== seq.current) return;
				setLoadError(String(err?.message ?? err));
				setLoading(false);
			});
	};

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
		// 另一页签隐藏了同源笔记:立即剔除本页旧行并收起确认态,不等重载(重载失败也不残留正文)。
		setRows((prev) => prev.filter((row) => !hiddenSet.has(row.id)));
		setConfirmHide((prev) => (prev !== "" && hiddenSet.has(prev) ? "" : prev));
		setFeedback((prev) => (prev?.id && hiddenSet.has(prev.id) ? { id: "", tone: "", text: "" } : prev));
	}, [hideSeq, hiddenIds]);

	useEffect(() => {
		load();
		return () => { seq.current += 1; };
	}, [refreshKey]);

	const notices = {
		noteArchive: "aboutArchivedNotice",
		noteRestore: "aboutRestoredNotice",
		noteHide: "aboutHiddenNotice",
	};

	const act = (action, row) => {
		setBusy(row.id);
		setConfirmHide("");
		setFeedback({ id: "", tone: "", text: "" });
		api(action, { id: row.id })
			.then((resp) => {
				setBusy("");
				if (resp?.ok === false) {
					setFeedback({ id: row.id, tone: "error", text: String(resp.error ?? tt("commonError")) });
					return;
				}
				const isHide = action === "noteHide" || resp?.hidden === true;
				const affected = new Set();
				if (isHide) {
					affected.add(row.id);
					if (typeof resp?.id === "string" && resp.id !== "") affected.add(resp.id);
					if (Array.isArray(resp?.notesAffected)) {
						for (const id of resp.notesAffected) {
							if (typeof id === "string" && id !== "") affected.add(id);
						}
					}
					// 先用响应里的目标 id + notesAffected 本地剔除受影响行;隐藏正文不再留在 DOM 里等刷新。
					for (const id of affected) hiddenSet.add(id);
					setRows((prev) => prev.filter((item) => !affected.has(item.id)));
					setConfirmHide("");
				}
				const noticeKey = notices[action];
				setFeedback({ id: row.id, tone: "ok", text: tt(noticeKey ?? "commonSaved") });
				load();
				if (isHide && store && typeof store.afterHide === "function") store.afterHide([...affected], "notes");
				else if (store && typeof store.afterMutation === "function") store.afterMutation("notes");
			})
			.catch((err) => {
				setBusy("");
				setFeedback({ id: row.id, tone: "error", text: String(err?.message ?? err) });
			});
	};

	const success = feedback.tone === "ok" ? feedback : null;
	const body = [];
	if (loadError !== "") {
		body.push(h(Banner, {
			key: "load-error",
			tone: "error",
			title: tt("commonError"),
			children: rows.length > 0 ? tt("aboutStale", { reason: loadError }) : tt("aboutLoadError", { reason: loadError }),
			action: h("button", {
				key: "retry", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "about-retry", onClick: load,
			}, tt("commonRetry")),
		}));
	}
	if (success !== null) {
		body.push(h("div", { key: "notice", className: "mem-about-notice", "data-tone": "ok", role: "status" }, [
			h("span", { key: "text", className: "mem-about-notice-text" }, success.text),
			h("button", {
				key: "dismiss", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "about-notice-dismiss", onClick: () => setFeedback({ id: "", tone: "", text: "" }),
			}, tt("aboutDismissNotice")),
		]));
	}

	if (loading && rows.length === 0) {
		body.push(h(Skeleton, { key: "loading", lines: 4 }));
	} else if (rows.length === 0) {
		if (loadError === "") {
			body.push(h(Empty, { key: "empty", title: tt("aboutEmpty"), hint: tt("aboutEmptyHint") }));
		}
	} else {
		const rowErrorOf = (row) => (feedback.id === row.id && feedback.tone === "error" ? feedback.text : "");
		body.push(h("div", { key: "list", className: "mem-about-list", "data-about-list": "true" }, rows.map((row) => h(AboutRow, {
			key: row.id,
			note: row,
			t: tt,
			busy,
			confirmHide,
			onAct: act,
			onAskHide: (id) => { setConfirmHide(id); setFeedback({ id: "", tone: "", text: "" }); },
			onCancelHide: () => setConfirmHide(""),
			actionError: rowErrorOf(row),
		}))));
	}
	body.push(h("div", { key: "foot", className: "mem-hint mem-about-foot" }, tt("aboutFootHint")));

	return h(Card, { title: tt("aboutTitle"), sub: tt("aboutHint"), className: "mem-about-card", children: body });
}

export default AboutCard;
