/**
 * 配置面板(线框 §6.2 / CFG-01..04)。
 *
 * 目标:39 个参数按任务顺序呈现 —— 模型与检索(向量检索 / 本地模型与内核 / 提炼与概览
 * 模型)→ 记忆行为(写入与提炼 / 注入与召回 / 整理)→ 隐私与工作区 → 文件位置(画像 /
 * 身份卡);分组各自折叠、各自记「高级选项」是否展开;搜索命中强制展开且给出匹配数,
 * 清空搜索回到原来的折叠决定;「需要关注」诊断与总览共用同一份健康口径,「去设置」
 * 会展开目标组并请求聚焦/高亮具体字段。
 *
 * 运行日志已移到「审计 → 运行日志」子视图,本页不再拉 `log` 动作、不再渲染日志面板。
 *
 * 硬约束(别动):
 *  - `GROUPS` 必须继续导出,且**恰好覆盖** SPEC §8 的 39 个配置键
 *    (`tools/check-seams.mjs` 会拿它和宿主 `lib/config.js` 的 volatile 字段双向对账);
 *  - 写入只能走 `form.getSnapshot()/subscribe/mutate`,ops 形状 `[{ op:"set"|"unset", path, value? }]`
 *    (`useSettingsWriter` 的成败判据只认 mutate 的 boolean 结果);
 *  - 写入被接受后,如果外壳传了 `store.scheduleOverviewRefresh`,就让它防抖重取总览摘要
 *    (与总览/页头全局状态保持同一份事实);旧调用方不传 store 时行为不变。
 *
 * 组件用法提醒:本插件迷你渲染器不展开 JSX 第三参数,组合组件的 children 必须放进
 * `props.children`(数组),见 components.js 文件头。
 */
import { react, useSettingsWriter, cx } from "./runtime.js";
import { Card, Chip, Banner, SearchBox, Toolbar, Icon, Skeleton, Empty } from "./components.js";
import {
	GROUPS, CONFIG_FIELDS, ALL_OPEN, ALL_CLOSED, INITIAL_OPEN,
	fieldOverridden, matchesField, diagnoseConfig,
} from "./config-fields.js";
import { FieldRow, EmbeddingKey, EmbeddingProbe } from "./config-editors.js";
// 本地模型面板:「本地模型与内核」分组的第一行(内核 / 清单 / 下载进度 / 校验 / 一键填入)。
import { LocalModels } from "./model-panel.js";

// 字段清单与纯函数已移到 config-fields.js;这两个是本模块的对外契约(测试与 check-seams 从这里取)。
export { GROUPS, diagnoseConfig };

// ── 带请求的编辑器已移到 config-editors.js(useConfigApi / FieldRow / WorkspacePicker /
//    EmbeddingKey / EmbeddingProbe):它们各自读 /neural-mind/api 或写设置,这里只做装配。──

/** 设置服务缺席时的兜底快照:配置卡据此显示「不可用」而不是假装可编辑。 */
const UNAVAILABLE_SNAPSHOT = Object.freeze({
	status: "unavailable", value: {}, user: {}, revision: 0, writable: false,
});

/** 「全部展开」时每个组的高级选项都打开;「全部收起」时清空成 {}。 */
const ALL_ADVANCED_OPEN = Object.freeze(Object.fromEntries(
	GROUPS.map((group) => [group.id, group.fields.some((def) => def.advanced === true)]),
));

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

/** 「需要关注」诊断卡:逐条 chip + 一句解释 + 可选「去设置」跳转(目标组 + 目标字段)。 */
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
				"data-diag-target": item.field ?? "",
				onClick: () => onJump(item),
			}, t("cfgDiagGo")),
		])))],
	});
}

/**
 * 聚焦并滚动到目标字段;无 DOM(测试/预览)时安全跳过。返回是否拿到了元素。
 * 两个 DOM 方法都按可选调用处理:测试替身 / 嵌入式 WebView 可能只实现其中一个。
 */
export function focusFieldIn(box, field) {
	if (box === null || box === undefined || typeof box !== "object" || typeof field !== "string" || field === "") return false;
	const els = box.els;
	const el = els !== null && els !== undefined && typeof els.get === "function" ? els.get(field) : undefined;
	if (el === null || el === undefined) return false;
	if (typeof el.focus === "function") {
		try {
			el.focus();
		} catch {
			// 聚焦失败时仍保留高亮标记，不阻断诊断跳转。
		}
	}
	if (typeof el.scrollIntoView === "function") {
		try {
			el.scrollIntoView({ block: "center", behavior: "smooth" });
		} catch {
			// 滚动失败时仍保留高亮标记，不阻断诊断跳转。
		}
	}
	return true;
}

// ── 面板本体 ──────────────────────────────────────────────────────────────

export function ConfigCard({ t, form, overview, refreshKey = 0, store }) {
	const { h, useState, useCallback, useSyncExternalStore, useEffect } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const activeForm = form ?? null;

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
	// 按组独立记「高级选项」是否展开(对象 map,不再一个布尔串所有组)。
	const [advancedOpen, setAdvancedOpen] = useState({});
	// 诊断「去设置」的焦点请求:{ group, field, seq }。无 DOM 时仍有可观察标记(data-focus-request /
	// data-highlighted),真实浏览器里由下面的 effect 在字段挂载后 focus + scrollIntoView。
	const [focusReq, setFocusReq] = useState(null);
	const [fieldBox] = useState(() => ({ els: new Map() }));

	// 写入被宿主接受后:若外壳传了 store,让它防抖重取总览摘要(旧调用方不传 store 时无副作用)。
	const scheduleOverview = () => {
		if (store === null || store === undefined || typeof store.scheduleOverviewRefresh !== "function") return;
		try {
			store.scheduleOverviewRefresh();
		} catch {
			// 总览调度失败不能改变本次写入已成功的反馈。
		}
	};
	const mutate = (ops) => Promise.resolve(writer.mutate(ops)).then((accepted) => {
		if (accepted === true) scheduleOverview();
		return accepted;
	});

	const setGroupOpen = (id, open) => setOpenGroups((prev) => (prev[id] === open ? prev : { ...prev, [id]: open === true }));
	const setAdvanced = (id, open) => setAdvancedOpen((prev) => (prev[id] === open ? prev : { ...prev, [id]: open === true }));
	const expandAll = () => {
		setOpenGroups(ALL_OPEN);
		setAdvancedOpen(ALL_ADVANCED_OPEN);
	};
	const collapseAll = () => {
		setOpenGroups(ALL_CLOSED);
		setAdvancedOpen({});
		setFocusReq(null);
	};
	const jumpToDiagnostic = (item) => {
		const groupId = typeof item === "string" ? item : item?.group;
		if (typeof groupId !== "string" || groupId === "") return;
		const field = item !== null && typeof item === "object" && typeof item.field === "string" ? item.field : "";
		setQuery("");
		setGroupOpen(groupId, true);
		setFocusReq((prev) => ({ group: groupId, field, seq: (prev?.seq ?? 0) + 1 }));
	};

	// effect 只在有真实 DOM 引用时才会产生副作用(测试/预览里 fieldBox.els 为空,安全跳过)。
	useEffect(() => {
		if (focusReq === null || focusReq.field === "") return undefined;
		focusFieldIn(fieldBox, focusReq.field);
		return undefined;
	}, [focusReq, openGroups, query, advancedOpen, fieldBox]);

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
	const toggleGroup = (id) => {
		const isOpen = searching ? true : openGroups[id] === true;
		setGroupOpen(id, !isOpen);
		if (isOpen && focusReq !== null && focusReq.group === id) setFocusReq(null);
	};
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
				mutate,
				disabled: readonly,
				refreshKey,
				currentPath: value.semanticSearch?.localModelPath ?? "",
				rerankPath: value.rerank?.modelPath ?? "",
			}));
		}
		for (const def of defs) {
			const highlighted = focusReq !== null && focusReq.field === def.key;
			const row = h(FieldRow, {
				key: def.key,
				def,
				snapshot,
				t: tt,
				mutate,
				disabled: readonly,
				refreshKey,
				highlighted,
				nodeRef: (el) => {
					if (el === null || el === undefined) fieldBox.els.delete(def.key);
					else fieldBox.els.set(def.key, el);
				},
			});
			if (def.advanced === true) {
				advanced.push(row);
				continue;
			}
			core.push(row);
			if (group.id === "embedding" && def.key === "semanticSearch.apiKeyEnv") {
				core.push(h(EmbeddingKey, {
					key: "embed-key", t: tt, revision: snapshot.revision, refreshKey, disabled: readonly,
					onChanged: scheduleOverview,
				}));
			}
			if (group.id === "embedding" && def.key === "semanticSearch.apiKeyOptional") {
				core.push(h(EmbeddingProbe, { key: "embed-probe", t: tt, disabled: readonly }));
			}
		}
		if (advanced.length > 0) {
			// 搜索命中强制展开该组高级项(否则"搜到了却看不见");清空搜索回到每组自己的折叠决定。
			const showAdvanced = advancedOpen[group.id] === true || searching;
			core.push(h("div", { className: "cfg-advanced-toggle", key: "advanced-toggle" }, [
				h("button", {
					key: "toggle",
					type: "button",
					className: "mem-btn mem-btn-ghost mem-btn-sm",
					"data-advanced": group.id,
					"aria-expanded": showAdvanced,
					onClick: () => setAdvanced(group.id, !(advancedOpen[group.id] === true)),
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
	let lastSection = null;
	for (const group of GROUPS) {
		const defs = matchesByGroup.get(group.id);
		if (defs === undefined) continue;
		if (group.section !== undefined && group.section !== lastSection) {
			lastSection = group.section;
			groupNodes.push(h("div", {
				key: "section:" + group.section,
				className: "cfg-section-head",
				"data-cfg-section": group.section,
				role: "heading",
				"aria-level": 3,
			}, tt(group.sectionTitle)));
		}
		const changed = group.fields.filter((def) => fieldOverridden(user, def.key)).length;
		groupNodes.push(h(CfgGroup, {
			key: group.id,
			t: tt,
			group,
			open: searching ? true : openGroups[group.id] === true,
			changed,
			onToggle: () => toggleGroup(group.id),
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
			onChange: (next) => {
				setQuery(next);
				// 搜索词一变,之前诊断跳转的高亮不再适用;清空搜索只恢复折叠决定,不复活旧高亮。
				if (focusReq !== null) setFocusReq(null);
			},
			onClear: () => {
				setQuery("");
				if (focusReq !== null) setFocusReq(null);
			},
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

	return h("div", {
		className: "cfg",
		"data-focus-request": focusReq !== null && focusReq.field !== "" ? focusReq.field : undefined,
		"data-focus-group": focusReq !== null ? focusReq.group : undefined,
	}, [
		h(Card, {
			key: "status",
			className: "cfg-status-card",
			title: tt("configTitle"),
			sub: tt("configHint"),
			children: statusChildren,
		}),
		h(DiagnosticCard, { key: "diag", t: tt, items, onJump: jumpToDiagnostic }),
		h(Toolbar, { key: "tools", children: searchChildren }),
		searching && matchCount === 0
			? h(Empty, { key: "no-match", title: tt("cfgSearchEmpty") })
			: null,
		...groupNodes,
	]);
}

export default ConfigCard;
