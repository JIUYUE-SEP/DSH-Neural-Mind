/**
 * 配置面板(v1.15 重设计,SPEC §7.4)。
 *
 * 目标:让 39 个参数「不挡路」——默认只看到默认展开的三组(向量检索 / 写入与提炼 / 模型路由),其余折叠;顶部状态条一眼看清
 * 设置服务状态 / 是否立即保存 / 被覆盖了几项;「需要关注」诊断卡把**能直接看出来的配置问题**
 * 说成人话并给出跳转;搜索可按中文标签、说明、键名过滤;每项都有「已覆盖」徽章和「重置」。
 *
 * 硬约束(别动):
 *  - `GROUPS` 必须继续导出,且**恰好覆盖** SPEC §8 的 39 个配置键
 *    (`tools/check-seams.mjs` 会拿它和宿主 `lib/config.js` 的 volatile 字段双向对账);
 *  - 写入只能走 `form.getSnapshot()/subscribe/mutate`,ops 形状 `[{ op:"set"|"unset", path, value? }]`
 *    (`useSettingsWriter` 的成败判据只认 mutate 的 boolean 结果)。
 *
 * 组件用法提醒:本插件迷你渲染器不展开 JSX 第三参数,组合组件的 children 必须放进
 * `props.children`(数组),见 components.js 文件头。
 */
import { react, useSettingsWriter, cx, api } from "./runtime.js";
import { Card, Chip, Banner, SearchBox, Toolbar, Icon, Skeleton, Empty } from "./components.js";
import {
	GROUPS, CONFIG_FIELDS, ALL_OPEN, ALL_CLOSED, INITIAL_OPEN,
	fieldOverridden, matchesField, diagnoseConfig,
} from "./config-fields.js";
import { FieldRow, EmbeddingKey, EmbeddingProbe } from "./config-editors.js";
// 本地模型面板:「本地模型」分组的第一行(清单 / 下载进度 / 校验 / 一键填入)。
import { LocalModels } from "./model-panel.js";

// 字段清单与纯函数已移到 config-fields.js;这两个是本模块的对外契约(测试与 check-seams 从这里取)。
export { GROUPS, diagnoseConfig };

// ── 带请求的编辑器已移到 config-editors.js(useConfigApi / FieldRow / WorkspacePicker /
//    EmbeddingKey / EmbeddingProbe):它们各自读 /neural-mind/api 或写设置,这里只做装配。──

/** 设置服务缺席时的兜底快照:配置卡据此显示「不可用」而不是假装可编辑。 */
const UNAVAILABLE_SNAPSHOT = Object.freeze({
	status: "unavailable", value: {}, user: {}, revision: 0, writable: false,
});

// ── 局部小组件 ────────────────────────────────────────────────────────────

/** 可折叠分组:标题 + 图标 + 「已改 n 项」计数;内容由调用方放进 children 数组。 */
function CfgGroup({ t, group, open, changed, onToggle, children }) {
	const { h } = react;
	const count = changed > 0 ? t("cfgGroupChanged", { n: changed }) : t("cfgGroupCount", { n: group.fields.length });
	return h("section", {
		className: cx("cfg-group", open === true ? "cfg-group-open" : null),
		"data-group-wrap": group.id,
		"data-group-open": open === true ? "true" : "false",
	}, [
		h("div", { className: "cfg-group-head", key: "head" }, [
			h("button", {
				key: "toggle",
				type: "button",
				className: "cfg-group-toggle",
				"data-group": group.id,
				"aria-expanded": open === true,
				onClick: onToggle,
			}, [
				h("span", { className: "cfg-chev", key: "chev" }, h(Icon, { name: "chevron", size: 11 })),
				h(Icon, { key: "icon", name: group.icon, size: 15 }),
				h("span", { className: "cfg-group-title", key: "title" }, t(group.title)),
			]),
			h("span", {
				key: "count",
				className: cx("cfg-group-count", changed > 0 ? "cfg-group-count-changed" : null),
				"data-changed": changed,
			}, count),
		]),
		open === true ? h("div", { className: "cfg-group-body", key: "body" }, children) : null,
	]);
}

/** 「需要关注」诊断卡:逐条 chip + 一句解释 + 可选「去设置」跳转。 */
function DiagnosticCard({ t, items, onJump }) {
	const { h } = react;
	if (items.length === 0) {
		return h(Card, {
			className: "cfg-diag-card",
			title: t("cfgDiagTitle"),
			sub: t("cfgDiagSub"),
			children: [h(Banner, { key: "ok", tone: "ok", title: t("cfgDiagOk"), children: t("cfgDiagOkHint") })],
		});
	}
	return h(Card, {
		className: "cfg-diag-card",
		title: t("cfgDiagTitle"),
		sub: t("cfgDiagCount", { n: items.length }),
		children: [h("div", { className: "cfg-diag-list", key: "list" }, items.map((item) => h("div", {
			className: "cfg-diag-row",
			key: item.id,
			"data-diag": item.id,
			"data-tone": item.tone,
		}, [
			h(Chip, { key: "title", tone: item.tone, dot: true, children: item.title }),
			h("span", { className: "cfg-diag-hint", key: "hint" }, item.hint),
			item.group === undefined ? null : h("button", {
				key: "jump",
				type: "button",
				className: "mem-btn mem-btn-sm mem-btn-ghost",
				"data-diag-jump": item.group,
				onClick: () => onJump(item.group),
			}, t("cfgDiagGo")),
		])))],
	});
}


// ── 运行日志(0.7.0)───────────────────────────────────────────────────────
/**
 * 插件终于把日志落到 `${DSH_HOME}/neural-mind.log` 了:
 *  - 显示路径 + 「复制路径」——用户要反馈问题时能直接把文件位置发出来;
 *  - 「查看最近日志」按需拉 `/neural-mind/api` 的 `log` 动作(默认只取末尾 40 行),
 *    不打开就不发请求,保持配置页首屏轻量。
 * 日志本身只含启动/降级/失败消息,不含记忆正文与查询原文。
 */
const LOG_TAIL_LINES = 40;

function LogPanel({ t, info }) {
	const { h, useState } = react;
	const [copyState, setCopyState] = useState("idle");
	const [view, setView] = useState({ status: "closed", lines: [], error: "" });
	const path = info !== null && typeof info === "object" && typeof info.path === "string" ? info.path : "";
	if (path === "") return null;

	const copy = () => {
		const clipboard = typeof navigator !== "undefined" ? navigator?.clipboard : undefined;
		const writing = clipboard !== undefined && clipboard !== null && typeof clipboard.writeText === "function"
			? clipboard.writeText(path)
			: Promise.reject(new Error("clipboard unavailable"));
		Promise.resolve(writing)
			.then(() => setCopyState("ok"))
			.catch(() => setCopyState("fail"));
	};

	const toggleView = () => {
		if (view.status !== "closed") {
			setView({ status: "closed", lines: [], error: "" });
			return;
		}
		setView({ status: "loading", lines: [], error: "" });
		api("log", { limit: LOG_TAIL_LINES })
			.then((result) => setView({
				status: "ready",
				lines: Array.isArray(result?.lines) ? result.lines.map((line) => String(line)) : [],
				error: "",
			}))
			.catch((error) => setView({ status: "error", lines: [], error: String(error?.message ?? error) }));
	};

	const copyLabel = copyState === "ok" ? t("commonCopied") : copyState === "fail" ? t("commonCopyFailed") : t("cfgLogCopy");
	const body = view.status === "closed" ? null : h("div", { className: "cfg-log-body", key: "body" }, [
		view.status === "loading" ? h("div", { key: "loading", className: "mem-hint" }, t("cfgLogLoading")) : null,
		view.status === "error"
			? h("div", { key: "error", className: "mem-hint", role: "alert" }, t("cfgLogFailed", { reason: view.error }))
			: null,
		view.status === "ready" && view.lines.length === 0
			? h("div", { key: "empty", className: "mem-hint" }, t("cfgLogEmpty"))
			: null,
		view.status === "ready" && view.lines.length > 0
			? h("pre", { key: "lines", className: "cfg-log-lines mem-mono" }, view.lines.join("\n"))
			: null,
		view.status === "ready" && view.lines.length > 0
			? h("div", { key: "tail", className: "mem-hint" }, t("cfgLogTail", { n: view.lines.length }))
			: null,
	]);

	return h("div", { className: "cfg-log", key: "log" }, [
		h("div", { className: "cfg-log-head", key: "head" }, [
			h(Icon, { key: "icon", name: "copy", size: 13 }),
			h("span", { key: "title", className: "cfg-log-title" }, t("cfgLogTitle")),
			h("code", { key: "path", className: "cfg-log-path mem-mono", title: path }, path),
			h("button", {
				key: "copy",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "copy-log-path",
				onClick: copy,
			}, copyLabel),
			h("button", {
				key: "view",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "view-log",
				"aria-expanded": view.status !== "closed",
				onClick: toggleView,
			}, view.status === "closed" ? t("cfgLogView") : t("cfgLogHide")),
		]),
		h("div", { className: "cfg-log-hint mem-hint", key: "hint" }, t("cfgLogHint")),
		body,
	]);
}

// ── 面板本体 ──────────────────────────────────────────────────────────────

export function ConfigCard({ t, form, overview, refreshKey = 0 }) {
	const { h, useState, useCallback, useSyncExternalStore } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const activeForm = form ?? null;
	/** 运行日志路径来自外壳统一下发的 overview(热重建/初始化期间可能还没有)。 */
	const logInfo = overview !== null && typeof overview === "object"
		&& overview.data !== null && typeof overview.data === "object"
		? (overview.data.log ?? null)
		: null;

	// 读快照:form 缺席时退化为「设置服务不可用」的静态快照,而不是抛错整页白屏。
	const subscribe = useCallback((callback) => (
		typeof activeForm?.subscribe === "function" ? activeForm.subscribe(callback) : () => {}
	), [activeForm]);
	const getSnapshot = useCallback(() => (
		typeof activeForm?.getSnapshot === "function" ? activeForm.getSnapshot() : UNAVAILABLE_SNAPSHOT
	), [activeForm]);
	const snapshot = useSyncExternalStore(subscribe, getSnapshot) ?? UNAVAILABLE_SNAPSHOT;
	const writer = useSettingsWriter(activeForm, tt);

	const [query, setQuery] = useState("");
	const [openGroups, setOpenGroups] = useState(INITIAL_OPEN);
	const [advancedOpen, setAdvancedOpen] = useState(false);

	const setGroupOpen = (id, open) => setOpenGroups((prev) => ({ ...prev, [id]: open === true }));
	const expandAll = () => {
		setOpenGroups(ALL_OPEN);
		setAdvancedOpen(true);
	};
	const collapseAll = () => {
		setOpenGroups(ALL_CLOSED);
		setAdvancedOpen(false);
	};
	const jumpToGroup = (id) => {
		setQuery("");
		setGroupOpen(id, true);
	};

	// ── 三态:加载中 / 设置服务不可用 / 正常可编辑 ─────────────────────────
	if (snapshot.status === "loading") {
		return h(Card, {
			className: "cfg-card",
			title: tt("configTitle"),
			sub: tt("configHint"),
			children: [
				h(Toolbar, {
					key: "chips",
					children: [h(Chip, {
						key: "service",
						tone: "muted",
						children: tt("cfgService") + " · " + tt("cfgServiceLoading"),
					})],
				}),
				h(Skeleton, { key: "skeleton", lines: 5 }),
				logInfo === null ? null : h(LogPanel, { key: "log", t: tt, info: logInfo }),
			],
		});
	}
	if (snapshot.status !== "ready") {
		return h(Card, {
			className: "cfg-card",
			title: tt("configTitle"),
			children: [
				h(Banner, {
					key: "unavailable",
					tone: "warn",
					title: tt("cfgServiceUnavailable"),
					children: [tt("configUnavailable"), " ", tt("configUnavailableHint")],
				}),
				// 设置服务不可用时日志路径照样有用:这正是需要看日志排查的时刻。
				logInfo === null ? null : h(LogPanel, { key: "log", t: tt, info: logInfo }),
			],
		});
	}

	const value = snapshot.value ?? {};
	const user = snapshot.user ?? {};
	const readonly = snapshot.writable === false;
	const overviewData = overview !== null && typeof overview === "object" ? (overview.data ?? null) : null;
	const items = diagnoseConfig(tt, value, overviewData);
	const changedTotal = CONFIG_FIELDS.filter((def) => fieldOverridden(user, def.key)).length;

	const queryNorm = query.trim().toLowerCase();
	const searching = queryNorm !== "";
	const matchesByGroup = new Map();
	let matchCount = 0;
	for (const group of GROUPS) {
		const defs = group.fields.filter((def) => !searching || matchesField(tt, def, queryNorm));
		if (!searching || defs.length > 0) matchesByGroup.set(group.id, defs);
		if (searching) matchCount += defs.length;
	}

	/** 生成一组的字段行;向量组额外插入密钥管理 / 连接测试 / 高级选项,模型组前面插模型清单。 */
	const buildGroupRows = (group, defs) => {
		const core = [];
		const advanced = [];
		// 模型组的第一行是清单本身:选哪个模型、下没下、下到哪 —— 先看清单,再看路径/上下文参数。
		if (group.id === "models") {
			core.push(h(LocalModels, {
				key: "local-models",
				t: tt,
				mutate: writer.mutate,
				disabled: readonly,
				refreshKey,
				currentPath: value.semanticSearch?.localModelPath ?? "",
			}));
		}
		for (const def of defs) {
			const row = h(FieldRow, {
				key: def.key, def, snapshot, t: tt, mutate: writer.mutate, disabled: readonly, refreshKey,
			});
			if (def.advanced === true) {
				advanced.push(row);
				continue;
			}
			core.push(row);
			if (group.id === "embedding" && def.key === "semanticSearch.apiKeyEnv") {
				core.push(h(EmbeddingKey, {
					key: "embed-key", t: tt, revision: snapshot.revision, refreshKey, disabled: readonly,
				}));
			}
			if (group.id === "embedding" && def.key === "semanticSearch.apiKeyOptional") {
				core.push(h(EmbeddingProbe, { key: "embed-probe", t: tt, disabled: readonly }));
			}
		}
		if (advanced.length > 0) {
			const showAdvanced = advancedOpen === true || searching;
			core.push(h("div", { className: "cfg-advanced-toggle", key: "advanced-toggle" }, [
				h("button", {
					key: "toggle",
					type: "button",
					className: "mem-btn mem-btn-ghost mem-btn-sm",
					"data-advanced": group.id,
					"aria-expanded": showAdvanced,
					onClick: () => setAdvancedOpen((prev) => !prev),
				}, tt(showAdvanced ? "hideAdvanced" : "showAdvanced")),
				h("span", { className: "mem-hint", key: "hint" }, tt(group.advancedHint ?? "cfgAdvancedHint")),
			]));
			if (showAdvanced) {
				core.push(h("div", { className: "cfg-advanced", key: "advanced" }, advanced));
			}
		}
		return core;
	};

	const groupNodes = [];
	for (const group of GROUPS) {
		const defs = matchesByGroup.get(group.id);
		if (defs === undefined) continue;
		const changed = group.fields.filter((def) => fieldOverridden(user, def.key)).length;
		groupNodes.push(h(CfgGroup, {
			key: group.id,
			t: tt,
			group,
			open: searching ? true : openGroups[group.id] === true,
			changed,
			onToggle: () => setGroupOpen(group.id, !(searching ? true : openGroups[group.id] === true)),
			children: buildGroupRows(group, defs),
		}));
	}

	const statusChips = [
		h(Chip, {
			key: "service",
			tone: readonly ? "warn" : "ok",
			title: tt("cfgServiceHint"),
			children: tt("cfgService") + " · " + tt(readonly ? "cfgServiceReadonly" : "cfgServiceReady"),
		}),
		h(Chip, {
			key: "autosave",
			tone: "muted",
			dot: false,
			title: tt("cfgAutoSaveHint"),
			children: tt("cfgAutoSave"),
		}),
		h(Chip, {
			key: "overridden",
			tone: changedTotal > 0 ? "warn" : "muted",
			dot: changedTotal > 0,
			title: tt("cfgOverriddenHint"),
			children: tt("cfgOverriddenCount", { n: changedTotal }),
		}),
		h(Chip, {
			key: "fields",
			tone: "muted",
			dot: false,
			children: tt("cfgFieldCount", { n: CONFIG_FIELDS.length }),
		}),
	];

	const statusChildren = [h(Toolbar, { key: "chips", children: statusChips })];
	if (logInfo !== null) statusChildren.push(h(LogPanel, { key: "log", t: tt, info: logInfo }));
	if (readonly) {
		statusChildren.push(h(Banner, {
			key: "readonly",
			tone: "warn",
			title: tt("cfgServiceReadonly"),
			children: tt("configReadonly"),
		}));
	}
	if (writer.error !== "") {
		statusChildren.push(h(Banner, {
			key: "write-error",
			tone: "error",
			title: tt("cfgWriteError"),
			children: writer.error,
		}));
	}

	const searchChildren = [
		h(SearchBox, {
			key: "search",
			value: query,
			onChange: setQuery,
			onClear: () => setQuery(""),
			placeholder: tt("cfgSearchPlaceholder"),
			clearLabel: tt("commonClear"),
		}),
	];
	if (searching) {
		searchChildren.push(h("span", { className: "cfg-match", key: "match" }, tt("cfgSearchMatches", { n: matchCount })));
	}
	searchChildren.push(h("button", {
		key: "expand",
		type: "button",
		className: "mem-btn mem-btn-toolbar",
		"data-action": "expand",
		onClick: expandAll,
	}, tt("cfgExpandAll")));
	searchChildren.push(h("button", {
		key: "collapse",
		type: "button",
		className: "mem-btn mem-btn-toolbar",
		"data-action": "collapse",
		onClick: collapseAll,
	}, tt("cfgCollapseAll")));

	return h("div", { className: "cfg" }, [
		h(Card, {
			key: "status",
			className: "cfg-status-card",
			title: tt("configTitle"),
			sub: tt("configHint"),
			children: statusChildren,
		}),
		h(DiagnosticCard, { key: "diag", t: tt, items, onJump: jumpToGroup }),
		h(Toolbar, { key: "tools", children: searchChildren }),
		searching && matchCount === 0
			? h(Empty, { key: "no-match", title: tt("cfgSearchEmpty") })
			: null,
		...groupNodes,
	]);
}

export default ConfigCard;
