import { react, api } from "./runtime.js";
import { Card, Banner, Empty, Skeleton, Toolbar } from "./components.js";

// ── 身份卡(§17):agent 这一侧的称呼 / 身份事实,用户手写、agent 只读 ─────────
//
// 与画像(用户那一侧)对称:一个真相源 = 文件($DSH_HOME/IDENTITY.md,可配 identityFile),
// 这里不引入"配置内文本"。空文件 = 这一层关闭(没有独立总开关)。
// 调用序列:挂载 → identity;保存 → identitySave 后 identity;重新加载 → identity;
// 「放弃修改」只改本地草稿(与 ProfileCard 同一姿势)。
// 文件不存在分两种:默认路径没有文件只是"还没填",走空态;identityFile 显式配了却不存在,
// 才提示路径可能写错。

/** 后端 lib/api/persona.js 的预览上限:超出时 truncated=true,页面禁用保存(防截断写回)。 */
const IDENTITY_PREVIEW_MAX_CHARS = 20_000;

export function IdentityCard({ t }) {
	const { h, useState, useEffect, useCallback } = react;
	const [data, setData] = useState(null);
	const [draft, setDraft] = useState("");
	const [error, setError] = useState("");
	const [msg, setMsg] = useState("");
	const [busy, setBusy] = useState(false);
	// 空卡默认收起编辑器:先给 Empty + 引导按钮,别一上来摆一个空文本框。
	const [editing, setEditing] = useState(false);

	const reload = useCallback(() => {
		api("identity")
			.then((r) => {
				if (r.ok !== true) { setError(String(r.error ?? "")); setData(null); return; }
				// content 兜底成空串:数据形状异常时也别把 textarea 的受控值弄成 undefined。
				const content = typeof r.content === "string" ? r.content : "";
				setData({ ...r, content }); setDraft(content); setError("");
			})
			.catch((e) => setError(String(e.message ?? e)));
	}, []);
	useEffect(() => { reload(); }, [reload]);

	const save = () => {
		if (data === null) return;
		setBusy(true); setMsg("");
		api("identitySave", { content: draft })
			.then((r) => {
				if (r.ok !== true) { setError(String(r.error ?? "")); return; }
				setError("");
				setMsg(t("identitySaved"));
				// 保存后以文件为准重新拉一次:镜像 / 计数 / truncated 都由宿主快照说了算。
				reload();
			})
			.catch((e) => setError(String(e.message ?? e)))
			.finally(() => setBusy(false));
	};

	const dirty = data !== null && draft !== data.content;
	const undo = () => {
		if (data === null) return;
		setDraft(data.content);
		setError("");
		setMsg("");
	};

	const content = data === null ? "" : data.content;
	const truncated = data !== null && data.truncated === true;
	const over = data !== null && draft.length > data.maxChars;
	const editorOpen = data !== null && (content !== "" || editing);

	const meta = data === null ? null : h("div", { className: "per-meta", key: "meta" }, [
		h("code", { className: "per-meta-path", key: "p" }, data.path ?? "—"),
		h("span", { key: "c" }, String(data.chars ?? "?") + " / " + String(data.maxChars ?? "?") + " " + t("identityChars")),
		data.pollSeconds === undefined || data.pollSeconds === null ? null
			: h("span", { key: "poll" }, t("perPoll", { n: data.pollSeconds })),
		data.injectionChars === undefined ? null
			: h("span", { key: "inj" }, t("perInjected", { n: data.injectionChars })),
		dirty ? h("span", { className: "mem-badge mem-badge-over", key: "d" }, t("identityDirty")) : null,
	]);

	// 只有"显式配了 identityFile"才怀疑路径写错;默认路径没文件是正常的(空卡)。
	const missing = data !== null && data.exists === false && data.configured === true;
	const missingBanner = missing
		? h(Banner, {
			key: "missing", tone: "warn", title: t("identityMissingTitle"),
			children: t("identityMissing", { path: data.path }),
		})
		: null;

	const truncatedBanner = truncated
		? h(Banner, {
			key: "truncated", tone: "warn", title: t("identityTruncatedTitle"),
			children: t("identityTruncated", { n: IDENTITY_PREVIEW_MAX_CHARS }),
		})
		: null;

	// 首屏失败给「重试」;已有数据时刷新失败只挂一行错误,旧内容照常显示。
	const errorBanner = error === ""
		? null
		: h(Banner, {
			key: "error", tone: "error", title: t("commonError"), children: error,
			action: data === null
				? h("button", {
					key: "retry", type: "button", className: "mem-btn",
					"data-action": "identity-retry", onClick: reload,
				}, t("commonRetry"))
				: null,
		});

	const emptyBlock = data !== null && content === "" && !editing
		? h(Empty, {
			key: "empty",
			title: t("identityEmptyTitle"),
			hint: t("identityEmptyBody"),
			action: h("button", {
				className: "mem-btn mem-btn-primary",
				onClick: () => setEditing(true),
			}, t("identityCreate")),
		})
		: null;

	const toolbar = !editorOpen ? null : h(Toolbar, { key: "tb", children: [
		h("button", {
			className: "mem-btn mem-btn-primary", key: "save",
			disabled: busy || !dirty || truncated, onClick: save,
		}, t("identitySave")),
		dirty ? h("button", { className: "mem-btn", key: "undo", disabled: busy, onClick: undo }, t("identityUndo")) : null,
		h("button", {
			className: "mem-btn", key: "reload",
			disabled: busy || dirty,
			title: dirty ? t("identityReloadBlocked") : "",
			onClick: reload,
		}, t("identityReload")),
		over ? h("span", { className: "per-over", key: "over" }, t("identityOverLimit", { n: data.maxChars })) : null,
		msg !== "" ? h("span", { className: "mem-msg mem-msg-ok", key: "msg" }, msg) : null,
	]});

	const editor = !editorOpen ? null : h("div", { className: "per-editor-wrap", key: "ed" }, [
		h("textarea", {
			className: "mem-input per-editor", key: "ta", spellCheck: false,
			value: draft,
			"aria-label": t("identityTitle"),
			placeholder: t("identityEditorPlaceholder"),
			onChange: (e) => { setDraft(e.target.value); setMsg(""); },
		}),
		h("div", { className: "per-editor-foot", key: "foot" }, [
			h("span", {
				className: "per-charcount", key: "count",
				"data-over": String(over),
			}, draft.length + " / " + (data.maxChars ?? "?") + " " + t("identityChars")),
			h("span", { className: "mem-hint", key: "limit" }, t("identityLimit", { n: data.maxChars ?? "?" })),
		]),
	]);

	return h(Card, {
		title: t("identityTitle"),
		sub: t("identityHint"),
		children: [
			meta,
			missingBanner,
			truncatedBanner,
			errorBanner,
			data === null && error === "" ? h(Skeleton, { key: "loading", lines: 4 }) : null,
			emptyBlock,
			toolbar,
			editor,
			h("div", { className: "mem-hint per-foot", key: "foot" }, t("identityFootHint")),
		],
	});
}

export default IdentityCard;
