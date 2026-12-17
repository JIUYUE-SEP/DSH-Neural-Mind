import { react, api, useSettingsWriter, pathOf, getPath, fmtShortTime } from "./runtime.js";
import { Card, Banner, Empty, Skeleton, Badge } from "./components.js";
import { useDocEditor, DocCopyPath, DocNotice } from "./profile-card.js";

// ── SOUL(§4.4)──────────────────────────────────────────────────────────
//
// 布局(§5.2 线框):
//   页头:标题 + 两个开关(启用 SOUL / 允许它提议修改) + 元信息(状态、来源、字符/上限、
//         今日提议、版本数、最后一版、重新读取);
//   待处理提议 → 当前版本(只读预览 / 页内编辑)→ 最近 3 版 +「全部历史」独立入口;
//   全屏覆盖层只用于:「提议差异对比」「版本差异」「全部历史」,不再承担编辑。
// 调用序列:挂载 → soul;编辑保存 → soulSave → soul;回滚 → soulRollback → soul;
// 采纳/忽略 → soulAdoptProposal / soulIgnoreProposal → soul;差异 → soulVersion。
// 成功写操作后调用可选 store 通知总览刷新(不依赖它渲染)。

/** SOUL 卡读写的两个设置字段(唯一确定的编辑面;和 volatile 全集对齐,见 check-seams ⑦)。 */
const SOUL_MASTER = "soulEnabled";
const SOUL_SELF_EDIT = "soulSelfEditEnabled";
export const SOUL_FIELDS = [SOUL_MASTER, SOUL_SELF_EDIT];

const SOUL_AUTHOR_LABEL = { agent: "soulAuthorAgent", user: "soulAuthorUser", external: "soulAuthorExternal" };
const SOUL_AUTHOR_CLASS = { agent: "mem-badge-agent", user: "mem-badge-user", external: "mem-badge-ext" };
const authorLabel = (t, author) => t(SOUL_AUTHOR_LABEL[author] ?? "soulAuthorExternal");
const authorClass = (author) => SOUL_AUTHOR_CLASS[author] ?? "mem-badge-ext";

/** diff 的行数上限:超过就不做逐行对比(LCS 是 O(n×m),上万行会卡死主线程)。 */
const DIFF_MAX_LINES = 2000;

/**
 * 逐行 LCS diff(只用于展示;有行数上限,DP 用 Uint32 防环绕)。
 * 超限返回 `{ tooLong: true, before, after }`,由展示层用词典解释——不在数据层拼中文
 * (英文界面会直接露出这段中文)。
 */
function lineDiff(prev, next) {
	const a = prev === "" ? [] : String(prev).split("\n");
	const b = next === "" ? [] : String(next).split("\n");
	if (a.length > DIFF_MAX_LINES || b.length > DIFF_MAX_LINES) {
		return { tooLong: true, before: a.length, after: b.length };
	}
	const n = a.length, m = b.length;
	const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
	for (let i = n - 1; i >= 0; i -= 1) {
		for (let j = m - 1; j >= 0; j -= 1) {
			dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
		}
	}
	const out = [];
	let i = 0, j = 0;
	while (i < n && j < m) {
		if (a[i] === b[j]) { out.push({ t: " ", line: a[i] }); i += 1; j += 1; }
		else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ t: "-", line: a[i] }); i += 1; }
		else { out.push({ t: "+", line: b[j] }); j += 1; }
	}
	while (i < n) { out.push({ t: "-", line: a[i] }); i += 1; }
	while (j < m) { out.push({ t: "+", line: b[j] }); j += 1; }
	return { tooLong: false, rows: out };
}

/** 字符级 diff 的输入上限:两边都 ≤ 这个长度才做 LCS(SOUL 默认上限 2000)。 */
const DIFF_MAX_CHARS = 2000;

/**
 * 字符级 LCS(只用于展示)。返回左右两列字符与改动数(新增 + 删除)。
 * 超过上限返回 tooLong,由渲染层退化为并排全文,避免 O(n×m) 卡死主线程。
 */
function charDiff(prev, next) {
	const a = Array.from(String(prev ?? ""));
	const b = Array.from(String(next ?? ""));
	if (a.length > DIFF_MAX_CHARS || b.length > DIFF_MAX_CHARS) {
		return { tooLong: true, left: [], right: [], changed: 0 };
	}
	const n = a.length, m = b.length;
	const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
	for (let i = n - 1; i >= 0; i -= 1) {
		for (let j = m - 1; j >= 0; j -= 1) {
			dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
		}
	}
	const left = [], right = [];
	let changed = 0;
	let i = 0, j = 0;
	while (i < n && j < m) {
		if (a[i] === b[j]) {
			left.push({ ch: a[i], t: "" });
			right.push({ ch: b[j], t: "" });
			i += 1;
			j += 1;
		} else if (dp[i + 1][j] >= dp[i][j + 1]) {
			left.push({ ch: a[i], t: "del" });
			changed += 1;
			i += 1;
		} else {
			right.push({ ch: b[j], t: "add" });
			changed += 1;
			j += 1;
		}
	}
	while (i < n) { left.push({ ch: a[i], t: "del" }); changed += 1; i += 1; }
	while (j < m) { right.push({ ch: b[j], t: "add" }); changed += 1; j += 1; }
	return { tooLong: false, left, right, changed };
}

/** 「大改」= 改动字符 ≥ 当前长度的一半(空 SOUL 下任何非空新版都算大改)。 */
function isBigChange(prev, next, diff) {
	const currentLen = Array.from(String(prev ?? "")).length;
	const nextLen = Array.from(String(next ?? "")).length;
	if (currentLen === 0) return nextLen > 0;
	if (diff.tooLong) return Math.abs(nextLen - currentLen) >= currentLen / 2;
	return diff.changed >= currentLen / 2;
}

/** 提议被采纳后 SOUL 的最终正文:replace 整篇替换;append 接在当前正文之后(与后端一致)。 */
function proposalNextContent(proposal, current) {
	const next = String(proposal?.content ?? "");
	if (proposal?.mode === "replace") return next;
	const cur = String(current ?? "");
	return cur.trim() === "" ? next : cur.trim() + "\n" + next;
}

/** 相邻同类字符合并成 span,避免两三千个单字符 DOM 节点。 */
function diffSpans(chars, h) {
	const groups = [];
	for (const row of chars) {
		const last = groups[groups.length - 1];
		if (last !== undefined && last.t === row.t) last.text += row.ch;
		else groups.push({ t: row.t, text: row.ch });
	}
	return groups.map((group, index) => h("span", {
		className: group.t === "add" ? "add" : group.t === "del" ? "del" : "",
		key: String(index),
	}, group.text));
}

/** 提议对比:左原版 / 右新版,改动片段高亮;大改在顶部标明。 */
function ProposalDiff({ prev, next, diff, big, t }) {
	const { h } = react;
	// 兜底:调用方漏传 diff 时这里自己算一份(漏传曾经 = 读 undefined.tooLong 炸掉整张卡)。
	const d = diff ?? charDiff(prev, next);
	const bigBar = big
		? h("div", { className: "mem-diff-big", key: "big" }, [
			h("span", { className: "mem-badge mem-badge-warn", key: "b" }, t("soulBigChange")),
			h("span", { className: "mem-hint", key: "h" }, t("soulBigChangeHint")),
		])
		: null;
	if (d.tooLong) {
		return h("div", { className: "mem-overlay-main", key: "main" }, [
			bigBar,
			h("div", { className: "mem-diff-two", key: "two" }, [
				h("div", { className: "mem-diff-col", key: "l" }, [
					h("div", { className: "mem-diff-head", key: "h" }, t("soulProposalPrev")),
					h("pre", { className: "mem-diff-pre", key: "p" }, prev),
				]),
				h("div", { className: "mem-diff-col", key: "r" }, [
					h("div", { className: "mem-diff-head", key: "h" }, t("soulProposalNext")),
					h("pre", { className: "mem-diff-pre", key: "p" }, next),
				]),
			]),
			h("div", { className: "mem-hint", key: "hint" }, t("soulDiffTooLong")),
		]);
	}
	return h("div", { className: "mem-overlay-main", key: "main" }, [
		bigBar,
		h("div", { className: "mem-diff-two", key: "two" }, [
			h("div", { className: "mem-diff-col", key: "l" }, [
				h("div", { className: "mem-diff-head", key: "h" }, t("soulProposalPrev")),
				h("pre", { className: "mem-diff-pre", key: "p" }, diffSpans(d.left, h)),
			]),
			h("div", { className: "mem-diff-col", key: "r" }, [
				h("div", { className: "mem-diff-head", key: "h" }, t("soulProposalNext")),
				h("pre", { className: "mem-diff-pre", key: "p" }, diffSpans(d.right, h)),
			]),
		]),
		h("div", { className: "mem-hint", key: "hint" }, t("soulProposalDiffHint")),
	]);
}

/** 版本历史行:最近 3 版(卡片)与全部历史(弹层)共用;limit 省略 = 全量。 */
function SoulVersionRows({ rows, t, onDiff, onRollback, limit }) {
	const { h } = react;
	const list = limit === undefined ? rows : rows.slice(0, limit);
	return list.map((row) => h("div", { className: "mem-soul-v", key: row.id }, [
		h("span", { className: "when", key: "w" }, fmtShortTime(row.ts)),
		h("span", { className: "mem-badge " + authorClass(row.author), key: "a" }, authorLabel(t, row.author)),
		h("span", { className: "why", key: "y", title: row.reason }, row.reason === "" ? "—" : row.reason),
		h("span", { className: "delta", key: "d" }, row.before + " → " + row.after),
		h("span", { className: "acts", key: "acts" }, [
			h("button", { className: "mem-btn mem-btn-sm", key: "diff", type: "button", onClick: () => onDiff(row.id) }, t("soulDiff")),
			h("button", { className: "mem-btn mem-btn-sm", key: "rb", type: "button", "data-action": "soul-rollback", onClick: () => onRollback(row.id) }, t("soulRollback")),
		]),
	]));
}

/** diff 视图:版本回看与提议预览共用一个渲染器(别让两处样式/结构漂移)。 */
function DiffBlock({ prev, next, hint, t }) {
	const { h } = react;
	const diff = lineDiff(prev, next);
	return h("div", { className: "mem-overlay-main", key: "main" }, [
		diff.tooLong
			? h("div", { className: "mem-diff", key: "d" }, h("div", { className: "mem-hint", key: "too-long" },
				t("soulLineDiffTooLong", { before: diff.before, after: diff.after, max: DIFF_MAX_LINES })))
			: h("div", { className: "mem-diff", key: "d" },
				h("pre", null, diff.rows.map((row, index) =>
					h("span", {
						className: "ln" + (row.t === "+" ? " add" : row.t === "-" ? " del" : ""),
						key: String(index),
					}, row.t + " " + row.line)))),
		h("div", { className: "mem-hint", key: "hint" }, hint),
	]);
}

function soulLimit(data) {
	const n = data?.maxChars;
	return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
}

function notifyOverview(store) {
	if (store === undefined || store === null) return;
	try {
		if (typeof store.afterMutation === "function") store.afterMutation("soul");
		else if (typeof store.refreshOverview === "function") store.refreshOverview();
	} catch {
		// 总览刷新失败不影响本卡已完成的本地状态。
	}
}

/**
 * 跨页定位目标(overview 待决定 → SOUL 提议对比)的一次性令牌。
 * 有 `target.at` 时以它为键(外壳每次 go 都盖新时间戳);缺失时退回 proposalId + 动作组合,
 * 让直接调用不传 at 也只会触发一次。无效目标返回空串,不消费任何状态。
 */
function soulTargetKey(target) {
	if (target === null || target === undefined || typeof target !== "object") return "";
	const proposalId = typeof target.proposalId === "string" ? target.proposalId : "";
	if (proposalId === "") return "";
	const at = target.at;
	if (at !== undefined && at !== null && at !== "") return "at:" + String(at);
	return "proposal:" + proposalId + (target.openDiff === true ? "|diff" : "|plain");
}

export function SoulCard({ form, t, refreshKey, store, target }) {
	const { h, useState, useEffect, useCallback, useSyncExternalStore } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const doc = useDocEditor({
		tt,
		refreshKey,
		loadAction: "soul",
		saveAction: "soulSave",
		saveNoticeKey: "soulSaved",
		afterSaveErrorKey: "soulReloadFailedAfterSave",
		reloadOnSave: true,
		holdEditUntilReload: false,
		limitOf: soulLimit,
		applySaved: (data, content, r) => ({
			...data,
			content,
			chars: typeof r.chars === "number" ? r.chars : content.length,
		}),
	});
	const [overlay, setOverlay] = useState(null); // null | { mode:"proposal", proposal, diff, big? } | { mode:"diff", entry } | { mode:"history" }
	const [confirmId, setConfirmId] = useState("");
	const [ignoreId, setIgnoreId] = useState("");
	const [ignoreReason, setIgnoreReason] = useState("");
	const [conflictId, setConflictId] = useState("");
	const [bigConfirm, setBigConfirm] = useState(false);
	const [busy, setBusy] = useState(false);
	// 动作反馈按触发区域归属:提议区 / 版本区 / 覆盖层内(base.js 无 toast 机制)。
	const [feedback, setFeedback] = useState(null); // { tone:"ok"|"error"|"info", text, scope:"proposals"|"history"|"overlay" }
	const [focusBox] = useState(() => ({ opener: null }));
	const [targetBox] = useState(() => ({ seen: "" }));
	const overlayOpen = overlay !== null;

	// 订阅配置快照(总开关 / 允许提议);表单缺席时按只读空快照兜底,不抛错。
	const subscribe = useCallback((cb) => (form !== null && form !== undefined && typeof form.subscribe === "function"
		? form.subscribe(cb) : () => {}), [form]);
	const getSnapshot = useCallback(() => (form !== null && form !== undefined && typeof form.getSnapshot === "function"
		? form.getSnapshot() : { status: "unavailable", value: {}, user: {}, revision: 0, writable: false }), [form]);
	const snapshot = useSyncExternalStore(subscribe, getSnapshot) ?? { status: "unavailable", value: {} };
	const writer = useSettingsWriter(form, tt);

	const data = doc.data;
	const content = doc.content;
	const history = data !== null && Array.isArray(data.history) ? data.history : [];
	const proposals = data !== null && Array.isArray(data.proposals) ? data.proposals : [];
	const empty = data !== null && content === "";
	const limit = doc.limit;
	const limitText = limit === null || limit === undefined ? "?" : limit;
	const masterRaw = getPath(snapshot.value, pathOf(SOUL_MASTER));
	const selfRaw = getPath(snapshot.value, pathOf(SOUL_SELF_EDIT));
	const masterOn = typeof masterRaw === "boolean" ? masterRaw : data?.enabled === true;
	const selfEditOn = typeof selfRaw === "boolean" ? selfRaw : data?.selfEditEnabled === true;
	const ready = snapshot.status === "ready";

	/** 关闭覆盖层的唯一入口:清覆盖层临时状态并把焦点还给触发者。 */
	const closeOverlay = () => {
		setOverlay(null);
		setConfirmId("");
		setConflictId("");
		setBigConfirm(false);
		setFeedback((prev) => (prev !== null && prev.scope === "overlay" ? null : prev));
		const target = focusBox.opener;
		focusBox.opener = null;
		if (target !== null && target !== undefined && typeof target.focus === "function") target.focus();
	};

	// 打开覆盖层:记下当前焦点并把它移进对话框;关闭时由 closeOverlay 还原触发者。
	useEffect(() => {
		if (!overlayOpen) return undefined;
		const docu = typeof document === "undefined" ? null : document;
		if (docu === null) return undefined;
		const opener = docu.activeElement;
		if (opener !== null && opener !== undefined && typeof opener.focus === "function") focusBox.opener = opener;
		const panel = typeof docu.querySelector === "function" ? docu.querySelector(".mem-overlay-panel") : null;
		if (panel !== null && panel !== undefined && typeof panel.focus === "function") panel.focus();
		return undefined;
	}, [overlayOpen]);

	const onOverlayKeyDown = (event) => {
		if (event?.key !== "Escape") return;
		event.preventDefault?.();
		closeOverlay();
	};

	const notifySoul = () => notifyOverview(store);

	const writeFlag = (key, value) => {
		if (!ready) return;
		Promise.resolve(writer.mutate([{ op: "set", path: pathOf(key), value }]))
			.then((accepted) => { if (accepted === true) notifySoul(); });
	};

	const pageSave = () => {
		doc.save().then((ok) => { if (ok === true) notifySoul(); });
	};

	const openHistory = () => {
		setConfirmId("");
		setConflictId("");
		setBigConfirm(false);
		setFeedback(null);
		setOverlay({ mode: "history" });
	};

	const openDiff = (id, fromOverlay = false) => {
		setConfirmId("");
		setFeedback(null);
		api("soulVersion", { id })
			.then((r) => {
				setBigConfirm(false);
				setOverlay({ mode: "diff", entry: r?.entry ?? {} });
			})
			.catch((e) => {
				setFeedback({
					tone: "error",
					text: String(e?.message ?? e),
					scope: fromOverlay || overlay !== null ? "overlay" : "history",
				});
			});
	};

	const conflictBar = (id, mode) => conflictId !== id ? null : h("div", {
		className: "mem-soul-confirm", key: "conflict-" + id,
	}, [
		h("span", { key: "q" }, tt(mode === "append" ? "soulConflictAppend" : "soulConflictReplace")),
		h("span", { key: "sp", style: { marginLeft: "auto" } }),
		h("button", {
			className: "mem-btn", key: "c", type: "button", "data-action": "soul-conflict-cancel",
			onClick: () => setConflictId(""),
		}, tt("soulConflictCancel")),
		h("button", {
			className: "mem-btn mem-btn-primary", key: "ok", type: "button", disabled: busy,
			"data-action": "soul-conflict-force",
			onClick: () => actProposal(id, "soulAdoptProposal", { force: true }),
		}, tt("soulConflictForce")),
	]);

	const confirmBar = () => h("div", { className: "mem-soul-confirm", key: "cf" }, [
		h("span", { key: "q" }, tt("soulConfirm")),
		h("span", { key: "sp", style: { marginLeft: "auto" } }),
		h("button", { className: "mem-btn", key: "c", type: "button", "data-action": "soul-rollback-cancel", onClick: () => setConfirmId("") }, tt("soulCancel")),
		h("button", {
			className: "mem-btn mem-btn-primary", key: "ok", type: "button", disabled: busy,
			"data-action": "soul-rollback-confirm",
			onClick: () => rollback(confirmId),
		}, tt("soulConfirmOk")),
	]);

	const openProposalOverlay = (p) => {
		const prev = data === null ? "" : content;
		// append 提议的正文只是待追加片段:对比的"新版"应是追加后的完整 SOUL,而不是片段本身,
		// 否则会把当前全文误显示成被整段删除。replace 仍是整篇替换。
		const next = proposalNextContent(p, prev);
		const diff = charDiff(prev, next);
		setBigConfirm(false);
		setConfirmId("");
		setConflictId("");
		setFeedback(null);
		setOverlay({ mode: "proposal", proposal: p, diff, next, big: isBigChange(prev, next, diff) });
	};

	// 跨页一次性定位:等 soul 快照可用后按 proposalId 找提议;openDiff:true 只打开对比覆盖层,
	// 不改草稿、不发送采纳/force 请求。同一 target 令牌(优先 target.at)只消费一次,
	// 关闭后重新渲染不会自动再开;目标不存在时静默忽略,绝不拿别的提议顶替。
	useEffect(() => {
		const key = soulTargetKey(target);
		if (key === "" || targetBox.seen === key) return undefined;
		if (data === null) return undefined;
		targetBox.seen = key;
		if (target.openDiff !== true) return undefined;
		const hit = proposals.find((p) => p !== null && p !== undefined && p.id === target.proposalId);
		if (hit === undefined) return undefined;
		openProposalOverlay(hit);
		return undefined;
	}, [target?.at, target?.proposalId, target?.openDiff, data, targetBox]);

	const askProposal = (p) => {
		if (p.mode === "replace") {
			openProposalOverlay(p);
			return;
		}
		actProposal(p.id, "soulAdoptProposal");
	};

	const rollback = (id) => {
		setBusy(true);
		setFeedback(null);
		api("soulRollback", { id })
			.then((r) => {
				setConfirmId("");
				setFeedback({
					tone: "ok",
					text: tt("soulSaved") + " · " + String(r?.id ?? ""),
					scope: overlay !== null ? "overlay" : "history",
				});
				notifySoul();
				doc.reloadFromServer();
			})
			.catch((e) => {
				setFeedback({
					tone: "error",
					text: String(e?.message ?? e),
					scope: overlay !== null ? "overlay" : "history",
				});
			})
			.finally(() => setBusy(false));
	};

	// 提议通道(§9-17):采纳 = 用户通道写入 SOUL(整篇 replace / 追加 append);忽略 = 归档。
	const actProposal = (id, action, payload) => {
		if (busy) return;
		const scope = overlay !== null ? "overlay" : "proposals";
		setBusy(true);
		setFeedback(null);
		setConflictId("");
		api(action, { id, ...(payload ?? {}) })
			.then(() => {
				closeOverlay();
				setIgnoreId("");
				setIgnoreReason("");
				setConflictId("");
				setFeedback({
					tone: "ok",
					text: tt(action === "soulAdoptProposal" ? "soulAdopted" : "soulIgnored"),
					scope: "proposals",
				});
				notifySoul();
				doc.reloadFromServer();
			})
			.catch((e) => {
				if (e?.code === "soul-conflict") {
					setConflictId(id);
					setFeedback(null);
					return;
				}
				setFeedback({ tone: "error", text: String(e?.message ?? e), scope });
			})
			.finally(() => setBusy(false));
	};
	const startIgnore = (id) => { setIgnoreId(id); setIgnoreReason(""); setConflictId(""); setFeedback(null); };
	const cancelIgnore = () => { setIgnoreId(""); setIgnoreReason(""); };
	const confirmIgnore = (id) => {
		const reason = ignoreReason.trim();
		actProposal(id, "soulIgnoreProposal", reason === "" ? undefined : { reason });
	};

	const feedbackNode = (scope) => feedback === null || feedback.scope !== scope ? null : h(DocNotice, {
		key: "feedback",
		kind: feedback.tone === "error" ? "error" : feedback.tone === "ok" ? "ok" : "info",
		children: feedback.text,
	});

	const reloadButton = data === null ? null : h("button", {
		key: "reload",
		type: "button",
		className: "mem-btn mem-btn-sm doc-reload",
		"data-action": "soul-reload",
		disabled: doc.dirty || doc.busy || doc.saving,
		title: doc.dirty ? tt("soulReloadBlocked") : "",
		"aria-label": tt("soulReload"),
		onClick: doc.requestReload,
	}, tt("soulReload"));

	// ── 页头开关(保留旧 DOM 契约:data-on / data-disabled / aria-label / title)──
	const toggles = h("span", { className: "mem-soul-toggles", key: "sw" }, [
		h("span", {
			className: "mem-switch", key: "master",
			role: "switch", tabIndex: 0,
			"aria-checked": String(masterOn),
			"aria-label": tt("soulMaster"),
			title: tt("soulMasterHint"),
			"data-on": String(masterOn),
			onClick: () => { if (ready) writeFlag(SOUL_MASTER, !masterOn); },
			onKeyDown: (e) => {
				if (e.key !== " " && e.key !== "Enter") return;
				e.preventDefault();
				if (ready) writeFlag(SOUL_MASTER, !masterOn);
			},
		}, [h("i", { className: "dot", key: "d" }), tt("soulMaster")]),
		h("span", {
			className: "mem-switch", key: "self",
			role: "switch",
			tabIndex: masterOn ? 0 : -1,
			"aria-checked": String(selfEditOn),
			"aria-label": tt("soulSelfEdit"),
			"aria-disabled": String(!masterOn),
			"data-on": String(selfEditOn),
			"data-disabled": String(!masterOn),
			title: masterOn ? "" : tt("soulSelfEditDisabled"),
			onClick: () => {
				if (!ready || !masterOn) return;
				writeFlag(SOUL_SELF_EDIT, !selfEditOn);
			},
			onKeyDown: (e) => {
				if (e.key !== " " && e.key !== "Enter") return;
				e.preventDefault();
				if (!ready || !masterOn) return;
				writeFlag(SOUL_SELF_EDIT, !selfEditOn);
			},
		}, [h("i", { className: "dot", key: "d" }), tt("soulSelfEdit")]),
	]);
	const headerActions = h("div", { className: "doc-actions-col soul-head-actions" }, [
		toggles,
		writer.error !== ""
			? h("div", { key: "write-error", className: "mem-msg mem-msg-error soul-toggle-error", role: "alert" },
				tt("commonError") + " · " + writer.error)
			: null,
	]);

	// ── 元信息(className 保持旧契约供客户端时间测试/样式选择)────────────
	const shownChars = data !== null && typeof data.chars === "number" && Number.isFinite(data.chars) ? data.chars : content.length;
	const meta = data === null ? null : h("div", { className: "mem-soul-meta soul-meta", key: "meta" }, [
		h(Badge, { key: "status", tone: masterOn ? "ok" : "muted", children: tt(masterOn ? "docStatusActive" : "soulStatusOff") }),
		h("span", { className: "doc-source", key: "src" }, [
			h("span", { key: "label", className: "doc-meta-label" }, tt("docSource")),
			h("code", { key: "p", title: typeof data.path === "string" ? data.path : "" },
				typeof data.path === "string" && data.path !== "" ? data.path : tt("commonUnknown")),
			typeof data.path === "string" && data.path !== "" ? h(DocCopyPath, { key: "copy", tt, path: data.path }) : null,
		]),
		h("span", { key: "c" }, (empty ? tt("soulNoFile") + " · " : "")
			+ shownChars + " / " + limitText + " " + tt("soulCharsUnit")),
		h("span", { key: "d" }, tt("soulTodayEdit") + " " + (data.dailyUsed ?? "?") + "/" + (data.dailyBudget ?? "?")),
		h("span", { key: "v" }, tt("soulVersionCount") + " " + history.length),
		data.lastVersion === null || data.lastVersion === undefined ? null
			: h("span", { key: "l" },
				tt("soulLastVersion") + " " + fmtShortTime(data.lastVersion.ts) + "(" + authorLabel(tt, data.lastVersion.author) + ")"),
		h("span", { key: "reload", className: "doc-meta-end" }, reloadButton),
	]);

	// ── 写失败/重读失败横幅(首屏失败就地重试,不清空已有内容)────────────
	const retryButton = h("button", {
		key: "retry",
		type: "button",
		className: "mem-btn mem-btn-sm",
		"data-action": "soul-retry",
		disabled: doc.busy || doc.saving,
		onClick: doc.retryLoad,
	}, tt("commonRetry"));
	const docErrorBanner = doc.error === "" || doc.errorKind === "afterSave" && doc.editing ? null
		: h(Banner, {
			key: "doc-error",
			tone: "error",
			title: tt("commonError"),
			children: doc.errorKind === "stale" || doc.errorKind === "afterSave"
				? tt("docReloadStale", { reason: doc.error })
				: doc.error,
			action: retryButton,
		});
	const afterSaveBanner = doc.error === "" || doc.errorKind !== "afterSave" ? null : h(Banner, {
		key: "after-save-error",
		tone: "error",
		title: tt("commonError"),
		children: doc.error,
		action: retryButton,
	});

	// ── 待处理提议 ───────────────────────────────────────────────────
	const proposalNodes = proposals.map((p) => h("div", { className: "soul-proposal", key: p.id }, [
		h("div", { className: "mem-soul-v", key: "row" }, [
			h("span", { className: "mem-badge mem-badge-user", key: "m" },
				p.mode === "replace" ? tt("soulProposalReplace") : tt("soulProposalAppend")),
			h("span", { className: "why", key: "c", title: p.reason === "" ? p.content : p.reason },
				p.mode === "replace" ? (p.reason === "" ? tt("soulProposalView") : p.reason) : p.content),
			p.mode !== "replace" && typeof p.reason === "string" && p.reason !== ""
				? h("span", { className: "prop-reason", key: "reason", title: p.reason }, p.reason)
				: null,
			p.createdAt === undefined || p.createdAt === null || p.createdAt === ""
				? null : h("span", { className: "prop-time", key: "t" }, fmtShortTime(p.createdAt)),
			h("span", { className: "delta", key: "d" }, p.mode === "replace"
				? (data === null ? "?" : content.length) + " → " + p.chars
				: "+" + p.chars),
			h("span", { className: "acts", key: "acts" }, [
				h("button", {
					className: "mem-btn mem-btn-sm", key: "v", type: "button", disabled: busy || doc.saving,
					"data-action": "soul-proposal-view",
					onClick: () => openProposalOverlay(p),
				}, tt("soulProposalView")),
				h("button", {
					className: "mem-btn mem-btn-sm mem-btn-primary", key: "a", type: "button",
					"data-action": "soul-proposal-adopt", disabled: busy || doc.saving,
					onClick: () => askProposal(p),
				}, tt("soulAdopt")),
				h("button", {
					className: "mem-btn mem-btn-sm", key: "i", type: "button",
					"data-action": "soul-proposal-ignore", disabled: busy || doc.saving,
					onClick: () => startIgnore(p.id),
				}, tt("soulIgnore")),
			]),
		]),
		// 忽略前先摆一行确认:理由可留空(留空 = 不带理由),确认后才归档。
		ignoreId === p.id
			? h("div", { className: "mem-soul-confirm", key: "ignore-confirm" }, [
				h("span", { key: "q" }, tt("soulIgnoreTitle")),
				h("input", {
					className: "mem-input", key: "in", type: "text",
					value: ignoreReason,
					placeholder: tt("soulIgnoreHint"),
					"aria-label": tt("soulIgnoreHint"),
					onChange: (e) => setIgnoreReason(e.target.value),
					onKeyDown: (e) => { if (e.key === "Enter") confirmIgnore(p.id); },
				}),
				h("span", { key: "sp", style: { marginLeft: "auto" } }),
				h("button", { className: "mem-btn", key: "c", type: "button", "data-action": "soul-ignore-cancel", onClick: cancelIgnore }, tt("soulIgnoreCancel")),
				h("button", {
					className: "mem-btn mem-btn-primary", key: "ok", type: "button", disabled: busy,
					"data-action": "soul-ignore-confirm",
					onClick: () => confirmIgnore(p.id),
				}, tt("soulIgnoreConfirm")),
			])
			: null,
		// append 提议没有对比覆盖层:冲突确认条直接摆在卡片里(replace 的在覆盖层里)。
		p.mode !== "replace" ? conflictBar(p.id, p.mode) : null,
	]));
	const proposalsBlock = data === null || (proposals.length === 0 && (feedback === null || feedback.scope !== "proposals"))
		? null
		: h("div", { className: "soul-proposals", key: "proposals" }, [
			h("div", { className: "mem-soul-hist-head", key: "head" }, [
				h("span", { key: "n" }, tt("soulProposals") + " (" + proposals.length + ")"),
				h("span", { className: "mem-hint", key: "hint" }, tt("soulProposalHint")),
			]),
			...proposalNodes,
			feedbackNode("proposals"),
		]);

	// ── 当前版本:只读预览 / 页内编辑 / 空态 ─────────────────────────
	const textareaCount = doc.draft.length + " / " + limitText + " " + tt("soulCharsUnit");
	const editFooter = [];
	if (doc.over) editFooter.push(h(DocNotice, { key: "over", kind: "error", children: tt("soulOverLimit", { n: limitText }) }));
	if (doc.dirty) editFooter.push(h(DocNotice, { key: "reload-reason", kind: "info", children: tt("soulReloadBlocked") }));
	if (doc.refreshNotice !== "") editFooter.push(h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }));
	if (doc.editError !== "") editFooter.push(h(DocNotice, { key: "save-error", kind: "error", children: doc.editError }));
	if (doc.errorKind === "afterSave" && doc.error !== "") editFooter.push(afterSaveBanner);
	if (doc.noticeKey !== "") editFooter.push(h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }));

	let currentBlock;
	if (data === null) {
		currentBlock = null;
	} else if (doc.editing) {
		currentBlock = h("div", { className: "soul-current soul-current-edit doc-edit", key: "current" }, [
			h("div", { className: "doc-block-head", key: "head" }, [
				h("div", { key: "titles" }, [
					h("h3", { className: "doc-block-title", key: "title" }, tt("soulEditorTitle")),
					h("div", { className: "mem-hint", key: "sub" }, tt("soulEditorSub")),
				]),
				doc.dirty ? h("span", { className: "doc-dirty", key: "dirty" }, tt("soulDirty")) : null,
			]),
			h("textarea", {
				key: "ta",
				className: "mem-input per-editor doc-editor mem-editor soul-editor",
				rows: 10,
				spellCheck: false,
				autoFocus: true,
				value: doc.draft,
				disabled: doc.busy || doc.saving,
				"aria-label": tt("soulEditorTitle"),
				"aria-describedby": "soul-count soul-limit",
				placeholder: tt("soulEditorPlaceholder"),
				onChange: (e) => doc.changeDraft(e.target.value),
			}),
			h("div", { className: "doc-count-row per-editor-foot", key: "count-row" }, [
				h("span", {
					key: "count", id: "soul-count",
					className: "per-charcount mem-charcount doc-charcount",
					"data-over": String(doc.over),
				}, textareaCount),
				h("span", { key: "limit", id: "soul-limit", className: "mem-hint" }, tt("soulLimit", { n: limitText })),
			]),
			h("div", { className: "doc-toolbar", key: "tools" }, [
				h("button", {
					key: "save", type: "button", className: "mem-btn mem-btn-primary",
					"data-action": "soul-save", disabled: !doc.canSave, onClick: pageSave,
				}, tt("soulSave")),
				h("button", {
					key: "undo", type: "button", className: "mem-btn",
					"data-action": "soul-undo", disabled: doc.busy || doc.saving, onClick: doc.requestDiscard,
				}, tt("soulUndo")),
			]),
			doc.discardConfirm ? h("div", { className: "doc-confirm", key: "discard" }, [
				h("span", { key: "q" }, tt("docDiscardTitle")),
				h("button", {
					key: "keep", type: "button", className: "mem-btn mem-btn-sm",
					"data-action": "soul-discard-keep", onClick: doc.cancelDiscard,
				}, tt("docDiscardKeep")),
				h("button", {
					key: "drop", type: "button", className: "mem-btn mem-btn-danger mem-btn-sm",
					"data-action": "soul-discard-confirm", onClick: doc.confirmDiscard,
				}, tt("docDiscardConfirm")),
			]) : null,
			...editFooter,
		]);
	} else if (empty) {
		currentBlock = h("div", { className: "soul-current soul-current-empty", key: "current" }, [
			afterSaveBanner,
			doc.errorKind === "stale" ? docErrorBanner : null,
			doc.noticeKey !== "" ? h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }) : null,
			doc.refreshNotice !== "" ? h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }) : null,
			h(Empty, {
				key: "empty",
				title: tt("soulEmptyTitle"),
				hint: tt("soulEmptyBody"),
				action: h("button", {
					key: "create", type: "button", className: "mem-btn mem-btn-primary",
					"data-action": "soul-edit", disabled: doc.busy || doc.saving, onClick: doc.beginEdit,
				}, tt("soulCreate")),
			}),
		]);
	} else {
		const previewChildren = [];
		if (afterSaveBanner !== null) previewChildren.push(afterSaveBanner);
		else if (docErrorBanner !== null) previewChildren.push(docErrorBanner);
		if (doc.noticeKey !== "") previewChildren.push(h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }));
		if (doc.refreshNotice !== "") previewChildren.push(h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }));
		currentBlock = h("div", { className: "mem-soul-preview soul-preview doc-preview-card", key: "current" }, [
			h("div", { className: "soul-preview-head", key: "head" }, [
				h("span", { className: "soul-preview-title", key: "t" }, tt("soulPreviewTitle")),
				h("button", {
					className: "mem-btn mem-btn-sm", key: "edit", type: "button",
					"data-action": "soul-edit", disabled: busy || doc.busy || doc.saving, onClick: doc.beginEdit,
				}, tt("soulEdit")),
			]),
			...previewChildren,
			h("pre", { key: "p", className: "soul-preview-text" }, content),
			h("div", { className: "mem-soul-preview-foot", key: "f" }, [
				h("span", { className: "mem-hint", key: "h" }, tt("soulPreviewHint")),
			]),
		]);
	}

	// ── 最近版本 / 全部历史(独立入口,不进入编辑)────────────────────
	const pageConfirm = overlay === null && confirmId !== "" ? confirmBar() : null;
	let historyBlock = null;
	if (data !== null && !empty) {
		if (data.persisted === true) {
			historyBlock = h("div", { className: "soul-history", key: "history" }, [
				h("div", { className: "mem-soul-hist-head", key: "head" }, [
					h("span", { key: "n" }, tt("soulRecentVersions")),
					h("button", {
						className: "mem-btn mem-btn-sm", key: "all", type: "button",
						"data-action": "soul-all-history", onClick: openHistory,
					}, tt("soulAllHistory")),
				]),
				history.length === 0
					? h("div", { className: "mem-hint", key: "none" }, tt("soulNoVersions"))
					: h("div", { className: "mem-soul-hist", key: "rows" },
						h(SoulVersionRows, {
							rows: history, t: tt, limit: 3,
							onDiff: (id) => openDiff(id, false),
							onRollback: (id) => { setFeedback(null); setConfirmId(id); },
						})),
				feedbackNode("history"),
				pageConfirm,
			]);
		} else {
			historyBlock = h("div", { className: "soul-history", key: "history" }, [
				h("div", { className: "mem-hint", key: "np" }, tt("soulUnpersisted")),
				feedbackNode("history"),
				pageConfirm,
			]);
		}
	}

	// 提议区失败/忽略失败等作用域不在历史区的,也给它一个可见位置(页面顶部提示条)。
	const strayFeedback = feedback !== null && feedback.scope !== "overlay"
		&& feedback.scope !== "proposals" && (feedback.scope !== "history" || historyBlock === null)
		? feedbackNode(feedback.scope === "history" ? "history" : feedback.scope) : null;

	const initialError = data === null && doc.error !== "" ? docErrorBanner : null;
	const truncatedBanner = doc.truncated
		? h(Banner, {
			key: "truncated",
			tone: "warn",
			title: tt("soulTruncatedTitle"),
			children: tt("soulTruncated", {
				full: typeof data?.sourceChars === "number" ? data.sourceChars : shownChars,
				shown: content.length,
			}),
		})
		: null;

	const cardChildren = [meta];
	if (truncatedBanner !== null) cardChildren.push(truncatedBanner);
	if (initialError !== null) cardChildren.push(initialError);
	if (data === null && doc.error === "") {
		cardChildren.push(h(Skeleton, { key: "loading", lines: 5 }));
	}
	if (strayFeedback !== null) cardChildren.push(strayFeedback);
	if (proposalsBlock !== null) cardChildren.push(proposalsBlock);
	if (currentBlock !== null) cardChildren.push(currentBlock);
	if (historyBlock !== null) cardChildren.push(historyBlock);
	cardChildren.push(h("div", { className: "mem-hint soul-foot", key: "foot" }, tt("soulFootHint")));

	const card = h(Card, {
		title: tt("soulTitle"),
		sub: tt("soulHint"),
		actions: headerActions,
		className: "soul-card",
		children: cardChildren,
	});

	if (overlay === null) return card;

	const proposalEntry = overlay.mode === "proposal" ? overlay.proposal : null;
	let overlayTitle = tt("soulDiffTitle");
	let overlaySub = "";
	let overlayBody;
	if (overlay.mode === "proposal" && proposalEntry !== null) {
		overlayTitle = tt("soulProposalDiffTitle");
		overlaySub = (proposalEntry.reason === "" ? "" : proposalEntry.reason + " · ")
			+ (data === null ? "?" : content.length) + " → "
			+ (typeof overlay.next === "string" ? overlay.next.length : proposalEntry.chars) + " " + tt("soulCharsUnit");
		overlayBody = h(ProposalDiff, {
			prev: data === null ? "" : content,
			next: typeof overlay.next === "string" ? overlay.next : proposalEntry.content,
			diff: overlay.diff,
			big: overlay.big === true,
			t: tt,
		});
	} else if (overlay.mode === "diff") {
		const entry = overlay.entry ?? {};
		overlayTitle = tt("soulDiffTitle");
		overlaySub = fmtShortTime(entry.ts) + " · " + authorLabel(tt, entry.author)
			+ (entry.reason === undefined || entry.reason === "" ? "" : " · " + entry.reason);
		overlayBody = h(DiffBlock, {
			prev: entry.prevContent ?? "",
			next: entry.nextContent ?? "",
			hint: tt("soulDiffHint"),
			t: tt,
		});
	} else {
		overlayTitle = tt("soulHistoryTitle");
		overlaySub = tt("soulHistorySub");
		overlayBody = h("div", { className: "mem-overlay-main soul-history-panel" }, [
			h("div", { className: "mem-soul-hist-head", key: "head" }, [
				h("span", { key: "n" }, tt("soulVersionCount") + "(" + history.length + ")"),
				h("span", { key: "hint", className: "mem-hint" }, tt("soulHistoryHint")),
			]),
			feedbackNode("overlay"),
			confirmId !== "" ? confirmBar() : null,
			data !== null && data.persisted === true && history.length > 0
				? h("div", { className: "mem-soul-hist soul-history-all", key: "rows" },
					h(SoulVersionRows, {
						rows: history, t: tt,
						onDiff: (id) => openDiff(id, true),
						onRollback: (id) => { setFeedback(null); setConfirmId(id); },
					}))
				: h("div", { className: "mem-hint", key: "empty" }, tt("soulNoVersions")),
		]);
	}

	const overlayAction = overlay.mode === "proposal" && proposalEntry !== null
		? h("button", {
			className: "mem-btn mem-btn-primary", key: "s", type: "button", disabled: busy,
			"data-action": "soul-proposal-adopt-here",
			onClick: () => {
				if (overlay.big === true && bigConfirm !== true) { setBigConfirm(true); return; }
				actProposal(proposalEntry.id, "soulAdoptProposal");
			},
		}, overlay.big === true && bigConfirm !== true ? tt("soulBigChangeConfirm") : tt("soulProposalAdoptHere"))
		: null;

	return h("div", null, [
		card,
		h("div", {
			className: "mem-overlay", key: "ov",
			onClick: closeOverlay,
		}, h("div", {
			className: "mem-overlay-panel",
			role: "dialog",
			"aria-modal": "true",
			"aria-label": overlayTitle,
			tabIndex: -1,
			onClick: (e) => e.stopPropagation(),
			onKeyDown: onOverlayKeyDown,
		}, [
			h("div", { className: "mem-overlay-head", key: "head" }, [
				h("div", { key: "l" }, [
					h("h3", { key: "t" }, overlayTitle),
					overlaySub === "" ? null : h("div", { className: "mem-overlay-sub", key: "s" }, overlaySub),
				]),
				h("div", { key: "r", className: "doc-overlay-actions" }, [
					overlayAction,
					h("button", { className: "mem-btn", key: "c", type: "button", onClick: closeOverlay }, tt("soulClose")),
				]),
			]),
			overlay.mode === "proposal" && proposalEntry !== null ? feedbackNode("overlay") : null,
			overlay.mode === "proposal" && proposalEntry !== null ? conflictBar(proposalEntry.id, proposalEntry.mode) : null,
			h("div", { className: "mem-overlay-body", key: "body" }, overlayBody),
		])),
	]);
}

export default SoulCard;
