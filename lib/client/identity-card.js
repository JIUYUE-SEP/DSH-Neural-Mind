import { react, api } from "./runtime.js";
import { Card, Banner, Empty, Skeleton, Toolbar } from "./components.js";

// ── 身份卡(§17):agent 这一侧的称呼 / 身份事实,用户手写、agent 只读 ─────────
//
// 与画像(用户那一侧)对称:一个真相源 = 文件($DSH_HOME/IDENTITY.md,可配 identityFile),
// 这里不引入"配置内文本"。空文件 = 这一层关闭(没有独立总开关)。
// 调用序列:挂载 → identity;保存 → identitySave(先乐观更新 data)后 identity;重新加载 → identity;
// 「放弃修改」只改本地草稿。
// 文件不存在分两种:默认路径没有文件只是"还没填",走空态;identityFile 显式配了却不存在,
// 才提示路径可能写错。
//
// 时序纪律(复核 P1–P3):
//  - reload 带请求序号:只有最后一次 reload 的响应会落地,慢响应的旧快照不会把新内容顶回去;
//  - reload 回填草稿前比对编辑序号:请求挂起期间用户改过的草稿不被覆盖;
//  - save 成功先乐观更新 data(干净状态),再 return reload();busy 覆盖"保存 + 重读"整段,
//    期间保存按钮 / 编辑器都禁用,入口另有互斥守卫,慢盘不会重复写;
//  - reload 失败不清 data / draft:显示的是已保存内容,错误文案说明是"重读失败",并提供重试。

/** 后端 lib/api/persona.js 的预览上限:超出时 truncated=true,页面禁用保存(防截断写回)。 */
const IDENTITY_PREVIEW_MAX_CHARS = 20_000;

/** 每实例一份稳定 id 前缀:aria-describedby 跨渲染稳定,同屏多张卡也不会撞 id。 */
let identityUidSeq = 0;

export function IdentityCard({ t }) {
	const { h, useState, useEffect, useCallback } = react;
	const [data, setData] = useState(null);
	const [draft, setDraft] = useState("");
	const [error, setError] = useState("");
	const [msg, setMsg] = useState("");
	const [busy, setBusy] = useState(false);
	// 空卡默认收起编辑器:先给 Empty + 引导按钮,别一上来摆一个空文本框。
	const [editing, setEditing] = useState(false);
	// 组件级时序状态(不参与渲染):请求序号 / 草稿编辑序号 / 保存互斥 / "刚保存过"标记。
	const [ctl] = useState(() => ({ seq: 0, editSeq: 0, saving: false, saved: false }));
	const [uid] = useState(() => "mem-identity-" + (identityUidSeq += 1));
	// t 会随语言切换换引用,而 reload 是 useCallback 的;用稳定盒取最新 t,错误文案不会停在旧语言。
	const [tbox] = useState(() => ({ t }));
	tbox.t = t;

	const reload = useCallback(() => {
		const mine = ++ctl.seq;
		const editAtStart = ctl.editSeq;
		return api("identity")
			.then((r) => {
				// 过期响应(更新的 reload / 保存已接手)直接丢弃,避免旧快照把新内容顶回去。
				if (mine !== ctl.seq) return undefined;
				// content 兜底成空串:数据形状异常时也别把 textarea 的受控值弄成 undefined。
				const content = typeof r.content === "string" ? r.content : "";
				setData({ ...r, content });
				// 只有"这次 reload 开始后草稿没被改过"才回填,别覆盖挂起期间的新输入。
				if (ctl.editSeq === editAtStart) setDraft(content);
				setError("");
				ctl.saved = false;
				return undefined;
			})
			.catch((e) => {
				if (mine !== ctl.seq) return;
				// 读盘失败不清 data / draft:已保存的内容仍然有效,只是没能从盘上重读。
				// 清掉成功提示:失败横幅的文案已包含"已保存,但重读失败",同屏两条会自相矛盾。
				setMsg("");
				const reason = String(e?.message ?? e);
				setError(ctl.saved ? tbox.t("identityReloadFailedAfterSave", { reason }) : reason);
				ctl.saved = false;
			});
	}, [ctl, tbox]);
	useEffect(() => { reload(); }, [reload]);

	const save = () => {
		// 入口互斥:响应回来之前 / busy 窗口里重复点击(哪怕是旧渲染树上的节点)只发一次写盘。
		if (data === null || ctl.saving) return;
		const savedContent = draft;
		ctl.saving = true;
		ctl.saved = false;
		setBusy(true); setMsg(""); setError("");
		api("identitySave", { content: savedContent })
			.then((r) => {
				// 乐观更新:写盘已经成功,先把"已保存的干净状态"落进 data。
				// 之后 re-read 失败也不会出现"已保存 + 读取失败"的矛盾态(错误文案会说明是重读失败)。
				const chars = typeof r.chars === "number" ? r.chars : savedContent.length;
				setData((cur) => (cur === null ? cur : {
					...cur, content: savedContent, chars, exists: true, truncated: false,
				}));
				setMsg(t("identitySaved"));
				ctl.saved = true;
				// busy 一直盖到重读结束:期间保存按钮 / 编辑器都不可用,避免重复写盘。
				return reload();
			})
			.catch((e) => {
				ctl.saved = false;
				setError(String(e?.message ?? e));
			})
			.finally(() => { ctl.saving = false; setBusy(false); });
	};

	const dirty = data !== null && draft !== data.content;
	const undo = () => {
		if (data === null) return;
		ctl.editSeq += 1;
		setDraft(data.content);
		setError("");
		setMsg("");
	};

	const content = data === null ? "" : data.content;
	const truncated = data !== null && data.truncated === true;
	// 上限只认合法数字:maxChars 缺失 / 非数字时不做超限判断,也不把 undefined / NaN 送上屏。
	const limit = data !== null && typeof data.maxChars === "number" && Number.isFinite(data.maxChars)
		? data.maxChars
		: null;
	const over = limit !== null && draft.length > limit;
	const editorOpen = data !== null && (content !== "" || editing);

	const meta = data === null ? null : h("div", { className: "per-meta", key: "meta" }, [
		h("code", { className: "per-meta-path", key: "p" }, data.path ?? "—"),
		h("span", { key: "c" }, String(data.chars ?? "?") + " / " + String(limit ?? "?") + " " + t("identityChars")),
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

	// 有旧数据时刷新失败也保留重试:data 非 null 只是说明"旧内容还在",不代表不用重读。
	const errorBanner = error === ""
		? null
		: h(Banner, {
			key: "error", tone: "error", title: t("commonError"), children: error,
			action: h("button", {
				key: "retry", type: "button", className: "mem-btn",
				"data-action": "identity-retry", disabled: busy, onClick: reload,
			}, t("commonRetry")),
		});

	const emptyBlock = data !== null && content === "" && !editing
		? h(Empty, {
			key: "empty",
			title: t("identityEmptyTitle"),
			hint: t("identityEmptyBody"),
			action: h("button", {
				className: "mem-btn mem-btn-primary", "data-action": "identity-create",
				onClick: () => setEditing(true),
			}, t("identityCreate")),
		})
		: null;

	const toolbar = !editorOpen ? null : h(Toolbar, { key: "tb", children: [
		h("button", {
			className: "mem-btn mem-btn-primary", key: "save", "data-action": "identity-save",
			disabled: busy || !dirty || truncated, onClick: save,
		}, busy ? t("identitySaving") : t("identitySave")),
		dirty ? h("button", {
			className: "mem-btn", key: "undo", "data-action": "identity-undo",
			disabled: busy, onClick: undo,
		}, t("identityUndo")) : null,
		h("button", {
			className: "mem-btn", key: "reload", "data-action": "identity-reload",
			disabled: busy || dirty,
			title: dirty ? t("identityReloadBlocked") : "",
			onClick: reload,
		}, t("identityReload")),
		over ? h("span", { className: "per-over", key: "over" }, t("identityOverLimit", { n: limit })) : null,
		// 禁用原因不只靠 title:有未保存修改时,把"为什么不能重新加载"明说在按钮旁边。
		dirty ? h("span", {
			className: "mem-hint", key: "reload-why", "data-hint": "reload-blocked",
		}, t("identityReloadBlocked")) : null,
		msg !== "" ? h("span", { className: "mem-msg mem-msg-ok", key: "msg" }, msg) : null,
	]});

	const editor = !editorOpen ? null : h("div", { className: "per-editor-wrap", key: "ed" }, [
		h("textarea", {
			className: "mem-input per-editor", key: "ta", spellCheck: false,
			value: draft,
			disabled: busy,
			// autoFocus 只在"用户点了开始填写"时生效:加载已有内容不会抢焦点。
			autoFocus: editing,
			"aria-label": t("identityEditorLabel"),
			"aria-describedby": uid + "-count " + uid + "-limit",
			placeholder: t("identityEditorPlaceholder"),
			onChange: (e) => { ctl.editSeq += 1; setDraft(e.target.value); setMsg(""); },
		}),
		h("div", { className: "per-editor-foot", key: "foot" }, [
			h("span", {
				className: "per-charcount", key: "count", id: uid + "-count",
				"data-over": String(over),
			}, draft.length + " / " + (limit ?? "?") + " " + t("identityChars")),
			h("span", { className: "mem-hint", key: "limit", id: uid + "-limit" },
				t("identityLimit", { n: limit ?? "?" })),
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
