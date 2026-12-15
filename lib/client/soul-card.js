import {
	react,
	api, pathOf, getPath, useSettingsWriter, fmtShortTime,
} from "./runtime.js";
import { Card, Banner, Empty, Skeleton } from "./components.js";

// ── SOUL(§4.4)──────────────────────────────────────────────────────────
//
// v1.15 重排视觉与信息层级(**行为与 API 调用序列不变**):
//   头部:总开关 + 允许自改;元信息行:路径 / 字符数上限 / 今日自改预算 / 版本数 / 最后一版;
//   正文:当前版本预览 → 人格提议 → 版本历史(最近 3 版 + 「全部历史」覆盖层);
//   覆盖层:编辑器 / diff / 覆盖层内回滚确认条(类名保持旧值,测试与旧样式依赖它们)。
// 调用序列照旧:挂载 → soul;保存 → soulSave 后 soul;回滚 → soulRollback 后 soul;
// diff → soulVersion;提议 → soulAdoptProposal / soulIgnoreProposal 后 soul。

/** SOUL 卡读写的两个设置字段。本页是它们唯一确定的编辑面,清单要和 volatile 全集对齐(见 check-seams ⑦)。 */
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
 * @returns {{ tooLong: boolean, before?: number, after?: number, rows?: {t: string, line: string}[] }}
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

/** 版本历史行:最近 3 版(卡片)与全部历史(覆盖层侧栏)共用;limit 省略 = 全量。 */
function SoulVersionRows({ rows, t, onDiff, onRollback, limit }) {
	const { h } = react;
	const list = limit === undefined ? rows : rows.slice(0, limit);
	return list.map((row) => h("div", { className: "mem-soul-v", key: row.id }, [
		h("span", { className: "when", key: "w" }, fmtShortTime(row.ts)),
		h("span", { className: "mem-badge " + authorClass(row.author), key: "a" }, authorLabel(t, row.author)),
		h("span", { className: "why", key: "y", title: row.reason }, row.reason === "" ? "—" : row.reason),
		h("span", { className: "delta", key: "d" }, row.before + " → " + row.after),
		h("span", { className: "acts", key: "acts" }, [
			h("button", { className: "mem-btn", key: "diff", onClick: () => onDiff(row.id) }, t("soulDiff")),
			h("button", { className: "mem-btn", key: "rb", onClick: () => onRollback(row.id) }, t("soulRollback")),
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

export function SoulCard({ form, t }) {
	const { h, useState, useEffect, useCallback, useSyncExternalStore } = react;
	const snapshot = useSyncExternalStore((cb) => form.subscribe(cb), () => form.getSnapshot());
	const [data, setData] = useState(null);
	const [error, setError] = useState("");
	const [msg, setMsg] = useState("");
	const [busy, setBusy] = useState(false);
	const [overlay, setOverlay] = useState(null); // null | { mode: "edit" | "diff" | "proposal", draft?, entry?, proposal?, diff?, big? }
	const [confirmId, setConfirmId] = useState("");
	// 忽略提议(0.7.0):先展开一行内联确认 + 可选理由,不再一键直接归档。
	const [ignoreId, setIgnoreId] = useState("");
	const [ignoreReason, setIgnoreReason] = useState("");
	// SOUL 冲突确认(D9):采纳请求返回 soul-conflict 后摆出确认条,再次确认才带 force:true 重发。
	const [conflictId, setConflictId] = useState("");
	// 大改二次确认:第一次点采纳只 arm,第二次才落笔。
	const [bigConfirm, setBigConfirm] = useState(false);
	// 编辑态有未保存修改时,遮罩 / Esc 先要一次"放弃修改?"确认(不静默丢草稿)。
	const [discardConfirm, setDiscardConfirm] = useState(false);
	// 覆盖层的焦点管理:打开时聚焦面板、关闭后还原到触发者。运行时不暴露 useRef,
	// 用 useState 的稳定盒子存元素引用(与 `seq` 同一姿势)。
	const [focusBox] = useState(() => ({ opener: null }));
	const overlayOpen = overlay !== null;

	/** 关闭覆盖层的唯一入口:三种模式共用一套状态清理,并把焦点还给触发者。 */
	const closeOverlay = () => {
		setOverlay(null);
		setDiscardConfirm(false);
		setBigConfirm(false);
		setConflictId("");
		const target = focusBox.opener;
		focusBox.opener = null;
		if (target !== null && target !== undefined && typeof target.focus === "function") target.focus();
	};
	/** 编辑态脏判定:草稿与当前 SOUL 不同才算"会丢东西"。 */
	const isDirtyEdit = () => overlay !== null && overlay.mode === "edit"
		&& overlay.draft !== (data === null ? "" : data.content);
	/**
	 * 请求关闭(遮罩点击 / Esc):编辑态脏时第一次只把"放弃修改"确认条摆出来,
	 * 第二次才真的关(显式按钮同一条路径)。非编辑态直接关。
	 */
	const requestClose = () => {
		if (overlay === null) return;
		if (discardConfirm === true) { closeOverlay(); return; }
		if (isDirtyEdit()) { setDiscardConfirm(true); return; }
		closeOverlay();
	};
	const onOverlayKeyDown = (event) => {
		if (event?.key !== "Escape") return;
		event.preventDefault?.();
		requestClose();
	};

	// 打开覆盖层:记下当前焦点并把它移进对话框;关闭时由 closeOverlay 还原触发者,
	// 键盘与读屏用户不会掉回页面顶部。测试环境没有 document 时整段跳过。
	useEffect(() => {
		if (!overlayOpen) return undefined;
		const doc = typeof document === "undefined" ? null : document;
		if (doc === null) return undefined;
		const opener = doc.activeElement;
		if (opener !== null && opener !== undefined && typeof opener.focus === "function") focusBox.opener = opener;
		const panel = typeof doc.querySelector === "function" ? doc.querySelector(".mem-overlay-panel") : null;
		if (panel !== null && panel !== undefined && typeof panel.focus === "function") panel.focus();
		return undefined;
	}, [overlayOpen]);

	const reload = useCallback(() => {
		api("soul")
			.then((r) => {
				// content/history 兜底:形状异常时别让预览与历史区把整页渲染炸掉(不改调用序列)。
				const content = typeof r.content === "string" ? r.content : "";
				const history = Array.isArray(r.history) ? r.history : [];
				setData({ ...r, content, history }); setError("");
			})
			.catch((e) => setError(String(e.message ?? e)));
	}, []);
	useEffect(() => { reload(); }, [reload]);

	const ready = snapshot.status === "ready";
	const writer = useSettingsWriter(form, t);
	const flag = (key) => getPath(snapshot.value, pathOf(key)) === true;
	const writeFlag = (key, v) => writer.mutate([{ op: "set", path: pathOf(key), value: v }]);

	const openEdit = () => setOverlay({ mode: "edit", draft: data === null ? "" : data.content });
	const openDiff = (id) => {
		api("soulVersion", { id })
			.then((r) => setOverlay({ mode: "diff", entry: r.entry }))
			.catch((e) => setError(String(e.message ?? e)));
	};
	const save = () => {
		if (overlay === null || overlay.mode !== "edit") return;
		setBusy(true);
		setMsg("");
		setError("");
		api("soulSave", { content: overlay.draft })
			.then((r) => { closeOverlay(); setMsg(t("soulSaved") + " · " + r.id); reload(); })
			.catch((e) => setError(String(e.message ?? e)))
			.finally(() => setBusy(false));
	};
	const rollback = (id) => {
		setBusy(true);
		setMsg("");
		setError("");
		api("soulRollback", { id })
			.then((r) => { setConfirmId(""); setMsg(t("soulSaved") + " · " + r.id); reload(); })
			.catch((e) => setError(String(e.message ?? e)))
			.finally(() => setBusy(false));
	};
	// 提议通道(§9-17):采纳 = 用户通道写入 SOUL(整篇 replace / 追加 append);忽略 = 归档。
	// 0.7.0 起 agent 只能提"整篇",采纳前必须先看 diff —— 所以 replace 的"采纳"先开对比覆盖层。
	const actProposal = (id, action, payload) => {
		setBusy(true);
		setMsg("");
		setError("");
		setConflictId("");
		api(action, { id, ...(payload ?? {}) })
			.then(() => {
				closeOverlay();
				setIgnoreId("");
				setIgnoreReason("");
				setConflictId("");
				setMsg(t(action === "soulAdoptProposal" ? "soulAdopted" : "soulIgnored"));
				reload();
			})
			.catch((e) => {
				// 生成提议之后 SOUL 被改过:不直接当错误吞掉,也不自动重发——
				// 摆出确认条,用户再点一次「仍然采纳」才带 force:true(取消不发送)。
				if (e?.code === "soul-conflict") { setConflictId(id); return; }
				setError(String(e.message ?? e));
			})
			.finally(() => setBusy(false));
	};
	// 忽略入口:展开内联确认(理由可留空);确认后才调后端。留空 = 不带 reason 字段。
	const startIgnore = (id) => { setIgnoreId(id); setIgnoreReason(""); setConflictId(""); };
	const cancelIgnore = () => { setIgnoreId(""); setIgnoreReason(""); };
	const confirmIgnore = (id) => {
		const reason = ignoreReason.trim();
		actProposal(id, "soulIgnoreProposal", reason === "" ? undefined : { reason });
	};
	/** 冲突确认条:卡片内(append)与提议对比覆盖层内(replace)共用;取消只清状态、不发送请求。 */
	const conflictBar = (id, mode) => conflictId !== id ? null : h("div", {
		className: "mem-soul-confirm", key: "conflict-" + id,
	}, [
		h("span", { key: "q" }, t(mode === "append" ? "soulConflictAppend" : "soulConflictReplace")),
		h("span", { key: "sp", style: { marginLeft: "auto" } }),
		h("button", {
			className: "mem-btn", key: "c", "data-action": "soul-conflict-cancel",
			onClick: () => setConflictId(""),
		}, t("soulConflictCancel")),
		h("button", {
			className: "mem-btn mem-btn-primary", key: "ok", disabled: busy,
			"data-action": "soul-conflict-force",
			onClick: () => actProposal(id, "soulAdoptProposal", { force: true }),
		}, t("soulConflictForce")),
	]);
	// 提议覆盖层的单一入口:「采纳」与「查看」都必须走这里(0.7.0 回归:原先「查看」直接
	// setOverlay 漏了 diff → 渲染侧读 overlay.diff.tooLong 抛 TypeError,整张卡中断)。
	// 双栏字符级对比一次性算好,随覆盖层一起存;后续点击/重渲染不重复跑 LCS。
	const openProposalOverlay = (p) => {
		const prev = data === null ? "" : data.content;
		const diff = charDiff(prev, p.content);
		setBigConfirm(false);
		setOverlay({ mode: "proposal", proposal: p, diff, big: isBigChange(prev, p.content, diff) });
	};
	const askProposal = (p) => {
		if (p.mode === "replace") {
			openProposalOverlay(p);
			return;
		}
		actProposal(p.id, "soulAdoptProposal");
	};

	// 确认条既出现在卡片内,也出现在覆盖层顶部;否则在覆盖层里点"回滚"会看不到确认入口。
	const confirmBar = () => h("div", { className: "mem-soul-confirm", key: "cf" }, [
		h("span", { key: "q" }, t("soulConfirm")),
		h("span", { key: "sp", style: { marginLeft: "auto" } }),
		h("button", { className: "mem-btn", key: "c", onClick: () => setConfirmId("") }, t("soulCancel")),
		h("button", {
			className: "mem-btn mem-btn-primary", key: "ok", disabled: busy,
			onClick: () => rollback(confirmId),
		}, t("soulConfirmOk")),
	]);

	const masterOn = flag(SOUL_MASTER);
	const selfEditOn = flag(SOUL_SELF_EDIT);
	const history = data === null ? [] : data.history;
	const empty = data !== null && data.content === "";
	const proposals = data === null || !Array.isArray(data.proposals) ? [] : data.proposals;

	// ── 头部开关:总开关关掉时自改一并停用(§4.4):置灰 + 点击无效,不留"它还在偷偷改"的半开状态 ──
	const toggles = h("span", { className: "mem-soul-toggles", key: "sw" }, [
		h("span", {
			className: "mem-switch", key: "master",
			role: "switch", tabIndex: 0,
			"aria-checked": String(masterOn),
			"aria-label": t("soulMaster"),
			title: t("soulMasterHint"),
			"data-on": String(masterOn),
			onClick: () => { if (ready) writeFlag(SOUL_MASTER, !masterOn); },
			onKeyDown: (e) => {
				if (e.key !== " " && e.key !== "Enter") return;
				e.preventDefault();
				if (ready) writeFlag(SOUL_MASTER, !masterOn);
			},
		}, [h("i", { className: "dot", key: "d" }), t("soulMaster")]),
		h("span", {
			className: "mem-switch", key: "self",
			role: "switch",
			tabIndex: masterOn ? 0 : -1,
			"aria-checked": String(selfEditOn),
			"aria-disabled": String(!masterOn),
			"data-on": String(selfEditOn),
			"data-disabled": String(!masterOn),
			title: masterOn ? "" : t("soulSelfEditDisabled"),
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
		}, [h("i", { className: "dot", key: "d" }), t("soulSelfEdit")]),
	]);

	const meta = data === null ? null : h("div", { className: "mem-soul-meta soul-meta", key: "meta" }, [
		h("code", { key: "p" }, data.path),
		h("span", { key: "c" }, empty
			? t("soulNoFile")
			: (data.chars ?? "?") + " / " + (data.maxChars ?? "?") + " " + t("soulCharsUnit")),
		h("span", { key: "d" }, t("soulTodayEdit") + " " + (data.dailyUsed ?? "?") + "/" + (data.dailyBudget ?? "?")),
		h("span", { key: "v" }, t("soulVersionCount") + " " + history.length),
		data.lastVersion === null || data.lastVersion === undefined ? null
			: h("span", { key: "l" },
				t("soulLastVersion") + " " + fmtShortTime(data.lastVersion.ts) + "(" + authorLabel(t, data.lastVersion.author) + ")"),
	]);

	const preview = data === null || empty ? null : h("div", { className: "mem-soul-preview soul-preview", key: "pv" }, [
		h("div", { className: "soul-preview-head", key: "head" }, [
			h("span", { className: "soul-preview-title", key: "t" }, t("soulPreviewTitle")),
			h("button", { className: "mem-btn", key: "edit", onClick: openEdit }, t("soulEdit")),
		]),
		h("pre", { key: "p" }, data.content),
		h("div", { className: "mem-soul-preview-foot", key: "f" }, [
			h("span", { className: "mem-hint", key: "h" }, t("soulPreviewHint")),
		]),
	]);

	const proposalList = proposals.length === 0 ? null : h("div", { className: "soul-proposals", key: "pr" }, [
		h("div", { className: "mem-soul-hist-head", key: "h" }, [
			h("span", { key: "n" }, t("soulProposals")),
			h("span", { className: "mem-hint", key: "hint" }, t("soulProposalHint")),
		]),
		proposals.map((p) => [
			h("div", { className: "mem-soul-v", key: p.id }, [
				h("span", { className: "mem-badge mem-badge-user", key: "m" },
					p.mode === "replace" ? t("soulProposalReplace") : t("soulProposalAppend")),
				h("span", { className: "why", key: "c", title: p.reason === "" ? p.content : p.reason },
					p.mode === "replace" ? (p.reason === "" ? t("soulProposalView") : p.reason) : p.content),
				h("span", { className: "delta", key: "d" }, p.mode === "replace"
					? (data === null ? "?" : data.content.length) + " → " + p.chars
					: "+" + p.chars),
				h("span", { className: "acts", key: "acts" }, [
					p.mode !== "replace" ? null
						: h("button", {
							className: "mem-btn", key: "v",
							onClick: () => openProposalOverlay(p),
						}, t("soulProposalView")),
					h("button", { className: "mem-btn mem-btn-primary", key: "a", disabled: busy, onClick: () => askProposal(p) }, t("soulAdopt")),
					h("button", { className: "mem-btn", key: "i", disabled: busy, onClick: () => startIgnore(p.id) }, t("soulIgnore")),
				]),
			]),
			// 忽略前先摆一行确认:理由可留空(留空 = 不带理由),确认后才归档。
			ignoreId === p.id
				? h("div", { className: "mem-soul-confirm", key: p.id + "-confirm" }, [
					h("span", { key: "q" }, t("soulIgnoreTitle")),
					h("input", {
						className: "mem-input", key: "in", type: "text",
						value: ignoreReason,
						placeholder: t("soulIgnoreHint"),
						"aria-label": t("soulIgnoreHint"),
						onChange: (e) => setIgnoreReason(e.target.value),
						onKeyDown: (e) => { if (e.key === "Enter") confirmIgnore(p.id); },
					}),
					h("span", { key: "sp", style: { marginLeft: "auto" } }),
					h("button", { className: "mem-btn", key: "c", onClick: cancelIgnore }, t("soulIgnoreCancel")),
					h("button", {
						className: "mem-btn mem-btn-primary", key: "ok", disabled: busy,
						onClick: () => confirmIgnore(p.id),
					}, t("soulIgnoreConfirm")),
				])
				: null,
			// append 提议没有对比覆盖层:冲突确认条直接摆在卡片里(replace 的在覆盖层里)。
			p.mode !== "replace" ? conflictBar(p.id, p.mode) : null,
		]),
	]);

	const historyBlock = data === null || empty ? null : h("div", { className: "soul-history", key: "hist" }, [
		h("div", { className: "mem-soul-hist-head", key: "hh" }, [
			h("span", { key: "n" }, data.persisted ? t("soulRecentVersions") : t("soulUnpersisted")),
			h("button", { className: "mem-btn", key: "all", onClick: openEdit }, t("soulAllHistory")),
		]),
		data.persisted && history.length === 0
			? h("div", { className: "mem-hint", key: "nv" }, t("soulNoVersions"))
			: null,
		h("div", { className: "mem-soul-hist", key: "rows" },
			h(SoulVersionRows, { rows: history, t, onDiff: openDiff, onRollback: (id) => setConfirmId(id), limit: 3 })),
	]);

	const card = h(Card, {
		title: t("soulTitle"),
		actions: toggles,
		children: [
			meta,
			// 首屏失败:给错误 + 重试,不摆骨架屏(骨架屏会让人以为还在加载、不知道要不要等)。
			data === null && error !== ""
				? h(Banner, {
					key: "error",
					tone: "error",
					title: t("commonError"),
					children: error,
					action: h("button", {
						key: "retry",
						type: "button",
						className: "mem-btn",
						"data-action": "soul-retry",
						onClick: reload,
					}, t("commonRetry")),
				})
				: null,
			// 已有数据时刷新失败:保留旧数据照常显示,只挂一行错误(与审计 / 召回同一姿势)。
			data !== null && error !== ""
				? h(Banner, { key: "error-stale", tone: "error", title: t("commonError"), children: error })
				: null,
			writer.error !== ""
				? h(Banner, { key: "write-error", tone: "error", title: t("commonError"), children: writer.error })
				: null,
			msg !== "" ? h("div", { className: "mem-msg mem-msg-ok", key: "ok" }, msg) : null,
			data === null && error === "" ? h(Skeleton, { key: "loading", lines: 5 }) : null,
			data === null || empty ? null : preview,
			data !== null && empty
				? h(Empty, {
					key: "empty",
					title: t("soulEmptyTitle"),
					hint: t("soulEmptyBody"),
					action: h("button", { className: "mem-btn mem-btn-primary", onClick: openEdit }, t("soulCreate")),
				})
				: null,
			proposalList,
			historyBlock,
			confirmId === "" ? null : confirmBar(),
			h("div", { className: "mem-hint soul-foot", key: "foot" }, t("soulFootHint")),
		],
	});

	if (overlay === null) return card;

	const proposalEntry = overlay.mode === "proposal" ? overlay.proposal : null;
	const proposalDiff = proposalEntry === null ? null : overlay.diff;
	const proposalBig = proposalEntry !== null && overlay.big === true;
	const chars = overlay.mode === "edit" ? overlay.draft.length : 0;
	const over = data !== null && chars > data.maxChars;
	const overlayTitle = overlay.mode === "edit"
		? t("soulEditorTitle")
		: (proposalEntry === null ? t("soulDiffTitle") : t("soulProposalDiffTitle"));
	const overlaySub = overlay.mode === "edit"
		? t("soulEditorSub")
		: proposalEntry !== null
			? (proposalEntry.reason === "" ? "" : proposalEntry.reason + " · ")
				+ (data === null ? "?" : data.content.length) + " → " + proposalEntry.chars + " " + t("soulCharsUnit")
			: fmtShortTime(overlay.entry.ts) + " · " + authorLabel(t, overlay.entry.author)
				+ (overlay.entry.reason === "" ? "" : " · " + overlay.entry.reason);
	const body = overlay.mode === "edit"
		? h("div", { className: "mem-overlay-main", key: "main" }, [
			h("textarea", {
				className: "mem-editor", key: "ed", value: overlay.draft, spellCheck: false,
				"aria-label": t("soulEditorTitle"),
				placeholder: t("soulEditorPlaceholder"),
				onChange: (e) => setOverlay({ mode: "edit", draft: e.target.value }),
			}),
			over
				? h("div", { className: "mem-hint soul-over-hint", key: "over" }, t("soulOverLimit", { n: data.maxChars }))
				: null,
		])
		: proposalEntry !== null
			? h(ProposalDiff, {
				prev: data === null ? "" : data.content, next: proposalEntry.content,
				diff: proposalDiff, big: proposalBig, t,
			})
			: h(DiffBlock, {
				prev: overlay.entry.prevContent, next: overlay.entry.nextContent,
				hint: t("soulDiffHint"), t,
			});

	return h("div", null, [
		card,
		// 遮罩与面板是同一个对话框:遮罩点击 / Esc 都走 requestClose(编辑态脏时先确认)。
		h("div", {
			className: "mem-overlay", key: "ov",
			onClick: requestClose,
		}, h("div", {
			className: "mem-overlay-panel",
			// 对话框语义:焦点在面板内,Esc 由面板的 onKeyDown 接住(焦点会被上面的 effect
			// 移进来);aria-label 用标题,读屏会先读"SOUL 编辑 / 提议对比"。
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
					h("div", { className: "mem-overlay-sub", key: "s" }, overlaySub),
				]),
				h("div", { key: "r", style: { display: "flex", gap: "6px" } }, [
					h("button", { className: "mem-btn", key: "c", onClick: requestClose },
						overlay.mode === "edit" ? t("soulCancel") : t("soulClose")),
					overlay.mode === "edit"
						? h("button", { className: "mem-btn mem-btn-primary", key: "s", disabled: busy || over, onClick: save }, t("soulSave"))
						: proposalEntry !== null
							? h("button", {
								className: "mem-btn mem-btn-primary", key: "s", disabled: busy,
								onClick: () => {
									if (proposalBig && !bigConfirm) { setBigConfirm(true); return; }
									actProposal(proposalEntry.id, "soulAdoptProposal");
								},
							}, proposalBig && !bigConfirm ? t("soulBigChangeConfirm") : t("soulProposalAdoptHere"))
							: null,
				]),
			]),
			// 脏编辑下的「放弃修改?」:继续编辑 / 放弃并关闭;Esc 第二次等于放弃。
			discardConfirm === true
				? h("div", { className: "mem-overlay-confirm", key: "discard" }, [
					h("span", { key: "q" }, t("soulDiscardTitle")),
					h("span", { key: "sp", style: { marginLeft: "auto" } }),
					h("button", { className: "mem-btn", key: "keep", onClick: () => setDiscardConfirm(false) },
						t("soulDiscardKeep")),
					h("button", { className: "mem-btn mem-btn-danger", key: "drop", onClick: closeOverlay },
						t("soulDiscardDrop")),
				])
				: null,
			proposalEntry !== null ? conflictBar(proposalEntry.id, proposalEntry.mode) : null,
			confirmId === "" ? null : h("div", { className: "mem-overlay-confirm", key: "cfw" }, [confirmBar()]),
			h("div", { className: "mem-overlay-body", key: "body" }, [
				body,
				h("div", { className: "mem-overlay-side", key: "side" }, [
					h("div", { className: "mem-soul-hist-head", key: "sh" }, [
						h("span", { key: "n" }, t("soulVersionCount") + "(" + history.length + ")"),
						h("button", { className: "mem-btn", key: "r", onClick: reload }, t("commonRefresh")),
					]),
					data !== null && data.persisted
						? h("div", { className: "mem-soul-hist", key: "list" },
							h(SoulVersionRows, { rows: history, t, onDiff: openDiff, onRollback: (id) => setConfirmId(id) }))
						: h("div", { className: "mem-hint", key: "np" }, t("soulUnpersisted")),
				]),
			]),
			h("div", { className: "mem-overlay-foot", key: "foot" }, [
				overlay.mode === "edit"
					? h("span", { className: "mem-charcount", key: "c", "data-over": String(over) },
						chars + " / " + (data === null ? "?" : data.maxChars) + " " + t("soulCharsUnit"))
					: h("span", { key: "c" }),
				h("span", { className: "mem-hint", key: "h" },
					overlay.mode === "edit" ? t("soulUnsaved") : ""),
			]),
		])),
	]);
}
