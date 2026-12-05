/**
 * 配置面板的带请求编辑器(自 config-card.js 拆出,行为不变)。
 *
 * 五个自带请求的组件:useConfigApi(轻量 action 状态容器)、FieldRow(单字段控件)、
 * WorkspacePicker(工作区勾选 + 手动路径,停用 / 隐私两套语义共用一个编辑器)、
 * EmbeddingKey(密钥读写)、EmbeddingProbe(连接测试)。
 * 搬出来只是让 config-card.js 回到"面板装配 + 本地视图"的体量;props 协议、DOM 结构、
 * data-* 选择器与文案 key 全部原样保留(停用那套逐字不变;隐私那套用新的 data-* 与 cfgPrivate* 文案)。
 *
 * 为什么 useConfigApi 不用 runtime.js 的 useApi:见下面函数头注释(迷你渲染器的
 * effect 在渲染期执行,同步 setState 会打乱 hooks 槽位)。
 */
import {
	react, api, pathOf, getPath, toText, fromText, DraftInput, cx, fmtDateTime,
} from "./runtime.js";
import { SearchBox } from "./components.js";
import {
	labelKeyOf, descKeyOf, coversWorkspace, workspacePickerOf, isWorkspaceChecked,
} from "./config-fields.js";

/**
 * 读一个 `/neural-mind/api` action 的轻量状态容器(工作区列表 / 密钥状态各一份)。
 *
 * 为什么不用 runtime.js 的 `useApi`:它在 effect 里**同步** setState(loading),
 * 而测试 / 预览的迷你渲染器把 effect 放在渲染过程中执行,同步 setState 会递归重入渲染,
 * 打乱 per-fiber 的 hooks 槽位(实测症状:组件里后一个 useState 读到前一个组件的值)。
 * 这里只在 promise 落地的微任务里 setState,effect 本身没有同步副作用。
 * 真实 React 下两者等价(effect 本来就在渲染之后跑)。
 */
function useConfigApi(action, deps = []) {
	const { useState, useEffect, useCallback } = react;
	const [state, setState] = useState(() => ({ data: null, error: "", loading: true }));
	const [seq] = useState(() => ({ n: 0 }));
	const run = useCallback(() => {
		const mine = ++seq.n;
		api(action)
			.then((data) => {
				if (mine !== seq.n) return;
				setState({ data, error: "", loading: false });
			})
			.catch((error) => {
				if (mine !== seq.n) return;
				setState({ data: null, error: String(error?.message ?? error), loading: false });
			});
	}, [action, ...deps]);
	useEffect(() => { run(); }, [run]);
	return { data: state.data, error: state.error, loading: state.loading, reload: run };
}

/** 单个配置字段行:左侧标签 / 说明 / 键名,右侧控件 + 已覆盖徽章 + 重置。 */
export function FieldRow({ def, snapshot, t, mutate, disabled, refreshKey }) {
	const { h, useState } = react;
	const [invalid, setInvalid] = useState("");
	const path = pathOf(def.key);
	const value = getPath(snapshot.value ?? {}, path);
	const overridden = getPath(snapshot.user ?? {}, path) !== undefined;
	const labelKey = labelKeyOf(def);
	const descKey = descKeyOf(def);
	const descText = t(descKey);
	const hasDesc = typeof descText === "string" && descText !== descKey && descText.trim() !== "";
	const write = (next) => {
		if (disabled === true) return;
		mutate([{ op: "set", path, value: next }]);
	};
	const reset = () => {
		if (disabled === true) return;
		mutate([{ op: "unset", path }]);
	};

	let control;
	if (def.kind === "toggle") {
		control = h("label", { className: "cfg-toggle", key: "ctl" }, [
			h("input", {
				key: "box",
				type: "checkbox",
				"data-toggle": def.key,
				checked: value === true,
				disabled: disabled === true,
				onChange: (e) => write(e.target.checked),
			}),
			h("span", { className: "cfg-toggle-text", key: "text" }, value === true ? t("commonOn") : t("commonOff")),
		]);
	} else if (def.kind === "select") {
		const options = Array.isArray(def.options) ? def.options : [];
		const current = value === undefined || value === null ? options[0] ?? "" : String(value);
		// 候选值是写进配置的语法(`summary` / `head`),不能翻译;显示文案走 optionLabels,
		// 没配映射的候选原样显示(不为将来新增的枚举瞎猜 key)。
		const optionText = (option) => {
			const key = def.optionLabels === undefined ? undefined : def.optionLabels[option];
			return key === undefined ? option : t(key);
		};
		control = h("select", {
			key: "ctl",
			className: "mem-select",
			"data-select": def.key,
			value: current,
			disabled: disabled === true,
			onChange: (e) => write(e.target.value),
		}, options.map((option) => h("option", { key: option, value: option }, optionText(option))));
	} else if (def.kind === "number") {
		control = h(DraftInput, {
			key: "ctl",
			value: toText("text", value),
			type: "number",
			onCommit: (text) => {
				const raw = String(text ?? "").trim();
				if (raw === "") {
					setInvalid(t("cfgNumberRequired"));
					return;
				}
				const next = Number(raw);
				if (!Number.isFinite(next)) {
					setInvalid(t("cfgNumberInvalid"));
					return;
				}
				setInvalid("");
				write(next);
			},
		});
	} else if (def.kind === "workspaces") {
		control = h(WorkspacePicker, {
			key: "ctl",
			value,
			write,
			t,
			disabled,
			refreshKey,
			picker: workspacePickerOf(def),
		});
	} else if (def.kind === "lines" || def.kind === "dict") {
		control = h(DraftInput, {
			key: "ctl",
			value: toText(def.kind, value),
			textarea: true,
			placeholder: t(def.kind === "dict" ? "cfgDictPlaceholder" : "cfgLinesPlaceholder"),
			onCommit: (text) => write(fromText(def.kind, text)),
		});
	} else {
		control = h(DraftInput, {
			key: "ctl",
			value: toText("text", value),
			onCommit: (text) => write(text),
		});
	}

	const ctlChildren = [control];
	if (overridden) {
		ctlChildren.push(h("span", {
			key: "override",
			className: "mem-badge mem-badge-warn",
			"data-override": def.key,
			title: t("cfgOverrideHint"),
		}, t("overridden")));
		ctlChildren.push(h("button", {
			key: "reset",
			type: "button",
			className: "mem-btn mem-btn-sm",
			"data-reset": def.key,
			title: t("cfgResetHint"),
			disabled: disabled === true,
			onClick: reset,
		}, t("reset")));
	}
	if (invalid !== "") {
		ctlChildren.push(h("span", {
			key: "invalid",
			className: "cfg-invalid",
			"data-invalid": def.key,
			role: "alert",
		}, invalid));
	}

	return h("div", {
		className: cx("mem-field", "cfg-field", disabled === true ? "cfg-field-readonly" : null),
		"data-field": def.key,
		"data-kind": def.kind,
	}, [
		h("div", { className: "mem-field-label cfg-field-label", key: "label" }, [
			h("span", { className: "mem-field-name", key: "name" }, t(labelKey)),
			hasDesc ? h("span", { className: "mem-field-desc", key: "desc" }, descText) : null,
			h("code", { className: "cfg-key", key: "key", title: t("cfgKeyHint") }, def.key),
		]),
		h("div", { className: "mem-field-ctl cfg-ctl", key: "ctl" }, ctlChildren),
	]);
}

/**
 * 工作区勾选器(v1.15 升级版;v0.7.0 P4 泛化成两种语义):
 *  - 已知工作区列表 + 搜索过滤 + 全选 / 全清;
 *  - 每行显示记忆条数与最近出现时间;
 *  - 底部「手动添加路径」折叠区(每行一个,支持前缀),与勾选写**同一字段**。
 *
 * 同一个组件服务 `disabledWorkspaces` 与 `privateWorkspaces`,语义由 `picker`
 * (config-fields.js 的 WORKSPACE_PICKERS)给出:
 *  - 停用:`value` 存**被停用**的路径,勾选 = 启用、取消勾选 = 停用;
 *  - 隐私:`value` 存**被隐私**的路径,勾选 = 隐私、取消勾选 = 取消隐私。
 * 两个字段互不派生:同一个工作区可以既停用又隐私,两套勾选各改各的列表。
 *
 * 两个入口基于同一个当前值读写:勾选在 `value` 上增删一条,手动区整段覆盖
 * `toText/fromText("lines")`;`DraftInput` 在外部值变化时回写草稿,不存在两份副本。
 */
function WorkspacePicker({ value, write, t, disabled, refreshKey, picker }) {
	const { h, useState } = react;
	const workspaceState = useConfigApi("workspaces", [refreshKey]);
	const [filter, setFilter] = useState("");
	const [manualOpen, setManualOpen] = useState(false);
	// 「全部取消 / 全部启用」是唯一会整份覆盖名单的按钮:先摆确认条(hint + 确认 + 取消),
	// 再点确认才落盘;确认态可取消,且任何其它写入都会把确认态收回去。
	const [clearConfirm, setClearConfirm] = useState(false);
	const entries = Array.isArray(value) ? value.map((entry) => String(entry)) : [];
	const rows = workspaceState.data !== null && Array.isArray(workspaceState.data.workspaces)
		? workspaceState.data.workspaces
		: [];
	const query = filter.trim().toLowerCase();
	const visible = query === ""
		? rows
		: rows.filter((row) => {
			const id = String(row.id ?? "").toLowerCase();
			const label = String(row.label ?? "").toLowerCase();
			return id.includes(query) || label.includes(query);
		});
	/** 文案 key = 前缀(停用 cfgWs / 隐私 cfgPrivate)+ 同一个后缀。 */
	const phrase = (suffix) => picker.keyPrefix + suffix;
	// 汇总计数 = 「被这个字段收进列表的行数」(停用 = 停用数,隐私 = 隐私数),与勾选框方向无关。
	const memberCount = rows.filter((row) => coversWorkspace(row.id, entries)).length;

	/**
	 * 把 workspaceId 收进 / 移出 value 列表。前缀语义:移除时只删「覆盖这个 id 的那些条目」,
	 * 同列表里不相关的前缀原样保留(例:`['/repo/a','/repo/b']` 去掉 `/repo/a` 不碰 `/repo/b`)。
	 */
	const setMembership = (workspaceId, member) => {
		if (disabled === true) return;
		setClearConfirm(false);
		if (member === true) {
			if (!coversWorkspace(workspaceId, entries)) write(entries.concat(String(workspaceId)));
			return;
		}
		write(entries.filter((entry) => !coversWorkspace(workspaceId, [entry])));
	};
	/** 勾选框方向:停用是「勾选=启用」(反向),隐私是「勾选=隐私」(正向)。 */
	const onCheck = (workspaceId, checked) => {
		setMembership(workspaceId, picker.selected === "private" ? checked === true : checked !== true);
	};
	/**
	 * 批量清空。N 取 `entries.length`(含手动输入的前缀),提示里要写清这一点:
	 * 用户看到「全部取消 3 个」时,手写前缀也是会被一起清掉的,不能只数已知工作区。
	 */
	const clearAll = () => {
		if (disabled === true || entries.length === 0) return;
		if (clearConfirm !== true) { setClearConfirm(true); return; }
		setClearConfirm(false);
		write([]);
	};
	const selectAll = () => {
		if (disabled === true || rows.length === 0) return;
		setClearConfirm(false);
		const next = entries.slice();
		for (const row of rows) {
			const id = String(row.id ?? "");
			if (id !== "" && !coversWorkspace(id, next)) next.push(id);
		}
		write(next);
	};
	const lastSeenOf = (row) => {
		const ms = Number(row.lastSeenMs);
		if (Number.isFinite(ms) && ms > 0) return fmtDateTime(new Date(ms).toISOString());
		const at = typeof row.lastSeenAt === "string" ? row.lastSeenAt : "";
		return at === "" ? t(phrase("NeverSeen")) : fmtDateTime(at);
	};

	const nodes = [];
	if (workspaceState.error !== "") {
		nodes.push(h("div", {
			className: "cfg-ws-error mem-msg mem-msg-error",
			key: "error",
			role: "status",
		}, t(phrase("Error")) + ": " + workspaceState.error));
	}
	nodes.push(h("div", { className: "cfg-ws-tools", key: "tools" }, [
		h(SearchBox, {
			key: "search",
			value: filter,
			onChange: setFilter,
			placeholder: t(phrase("Search")),
			clearLabel: t("commonClear"),
		}),
		h("span", { className: "cfg-ws-summary", key: "summary" },
			t(phrase("Summary"), { total: rows.length, [picker.summaryVar]: memberCount })),
	]));
	// 批量按钮的两态:常态给「全部取消 / 全部启用」+「全部设为隐私 / 全部停用」;
	// 确认态只留本次操作的说明与确认 / 取消,避免两个批量按钮并排时点错。
	const batchActions = clearConfirm === true
		? [
			h("span", {
				key: "confirm-hint",
				className: "cfg-ws-confirm mem-hint",
				"data-ws-confirm": picker.actions.clearAll,
			}, t(phrase("ClearAllConfirm"), { n: entries.length })),
			h("button", {
				key: "clear-confirm",
				type: "button",
				className: "mem-btn mem-btn-sm mem-btn-danger",
				[picker.attrs.action]: picker.actions.clearAll + "-confirm",
				disabled: disabled === true,
				onClick: clearAll,
			}, t(phrase("ClearAllConfirmOk"))),
			h("button", {
				key: "clear-cancel",
				type: "button",
				className: "mem-btn mem-btn-sm",
				[picker.attrs.action]: picker.actions.clearAll + "-cancel",
				onClick: () => setClearConfirm(false),
			}, t("commonCancel")),
		]
		: [
			h("button", {
				key: "clear-all",
				type: "button",
				className: "mem-btn mem-btn-sm",
				[picker.attrs.action]: picker.actions.clearAll,
				disabled: disabled === true || entries.length === 0,
				onClick: clearAll,
			}, t(phrase(picker.labels.clearAll))),
			h("button", {
				key: "select-all",
				type: "button",
				className: "mem-btn mem-btn-sm",
				[picker.attrs.action]: picker.actions.selectAll,
				disabled: disabled === true || rows.length === 0,
				onClick: selectAll,
			}, t(phrase(picker.labels.selectAll))),
			h("span", { className: "cfg-ws-prefix mem-hint", key: "prefix" }, t(phrase("PrefixHint"))),
		];
	nodes.push(h("div", { className: "cfg-ws-actions", key: "actions" }, batchActions));
	if (workspaceState.loading === true && workspaceState.data === null) {
		nodes.push(h("div", { className: "mem-hint", key: "loading" }, t(phrase("Loading"))));
	} else if (rows.length === 0 && workspaceState.error === "") {
		nodes.push(h("div", { className: "mem-hint", key: "empty" }, t(phrase("Empty"))));
	} else if (rows.length > 0 && visible.length === 0) {
		nodes.push(h("div", { className: "mem-hint", key: "no-match" }, t(phrase("NoMatch"))));
	}
	if (visible.length > 0) {
		nodes.push(h("ul", { className: "cfg-ws-list", key: "list" }, visible.map((row) => {
			const id = String(row.id ?? "");
			const rawLabel = row.label === undefined || row.label === null ? "" : String(row.label);
			const label = rawLabel === "" ? id : rawLabel;
			const count = Number(row.count) || 0;
			return h("li", { className: "cfg-ws-row", key: id, [picker.attrs.row]: id }, [
				h("label", { className: "cfg-ws-check", key: "check" }, [
					h("input", {
						key: "box",
						type: "checkbox",
						[picker.attrs.box]: id,
						checked: isWorkspaceChecked(id, entries, picker),
						disabled: disabled === true,
						onChange: (e) => onCheck(id, e.target.checked),
					}),
					h("span", { className: "cfg-ws-label", key: "label", title: id }, label),
				]),
				h("span", { className: "cfg-ws-count mem-num", key: "count" }, t(phrase("Count"), { n: count })),
				h("span", { className: "cfg-ws-time", key: "time" }, t(phrase("LastSeen"), { time: lastSeenOf(row) })),
			]);
		})));
	}
	nodes.push(h("div", { className: "cfg-ws-manual", key: "manual" }, [
		h("button", {
			key: "toggle",
			type: "button",
			className: "mem-btn mem-btn-ghost mem-btn-sm",
			[picker.attrs.manual]: "toggle",
			"aria-expanded": manualOpen === true,
			onClick: () => setManualOpen((prev) => !prev),
		}, t(phrase("Manual"))),
		manualOpen === true ? h("div", { className: "cfg-ws-manual-body", key: "body" }, [
			h("div", { className: "mem-hint", key: "count" }, t(phrase("ManualCount"), { n: entries.length })),
			h("div", { className: "mem-hint", key: "hint" }, t(phrase("ManualHint"))),
			h(DraftInput, {
				key: "input",
				value: toText("lines", value),
				textarea: true,
				placeholder: t(phrase("ManualHint")),
				onCommit: (text) => {
					if (disabled === true) return;
					write(fromText("lines", text));
				},
			}),
		]) : null,
	]));
	// 隐私多一段完整语义说明(只进内置推理 / 永不外发 / 跨工作区不可见 / 旧向量不追回);
	// 停用时 note=null,不渲染额外节点(停用那套 DOM 与文案逐字不变)。
	if (picker.note !== null && picker.note !== undefined) {
		nodes.push(h("div", { className: "cfg-ws-note mem-hint", key: "note" }, t(picker.note)));
	}

	return h("div", { className: "cfg-ws" }, nodes);
}

/** 向量检索的密钥管理(只写不显示):读写 DSH credentials,不碰插件配置。 */
export function EmbeddingKey({ t, revision, refreshKey, disabled }) {
	const { h, useState } = react;
	const status = useConfigApi("embedKeyStatus", [revision, refreshKey]);
	const [key, setKey] = useState("");
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState("");
	const [failure, setFailure] = useState("");
	const data = status.data;
	const name = typeof data?.name === "string" ? data.name : "";
	const credentials = data === null ? true : data.credentials !== false;
	const statusWritable = data === null ? true : data.writable !== false;
	const optional = data?.optional === true;
	const configured = data?.configured === true;
	const source = typeof data?.source === "string" && data.source !== "" ? data.source : "";

	let stateHint = "";
	if (name === "") stateHint = optional ? t("embedKeyOptionalNoName") : t("embedKeyNeedName");
	else if (!credentials) stateHint = t("embedKeyUnavailable");
	else if (configured) stateHint = t("embedKeyConfigured") + (source === "" ? "" : " · " + t("cfgEmbedKeySource", { source }));
	else stateHint = optional ? t("embedKeyOptionalHint") : t("embedKeyMissing");

	const save = () => {
		if (disabled === true || busy || key.trim() === "") return;
		setBusy(true);
		setNote("");
		setFailure("");
		api("embedKeySave", { key: key.trim() })
			.then(() => {
				setKey("");
				setNote(t("embedKeySaved"));
				status.reload();
			})
			.catch((e) => setFailure(String(e?.message ?? e)))
			.finally(() => setBusy(false));
	};
	const clear = () => {
		if (disabled === true || busy) return;
		setBusy(true);
		setNote("");
		setFailure("");
		api("embedKeyClear")
			.then(() => {
				setNote(t("embedKeyCleared"));
				status.reload();
			})
			.catch((e) => setFailure(String(e?.message ?? e)))
			.finally(() => setBusy(false));
	};

	const controls = [];
	if (status.loading === true && data === null) {
		controls.push(h("span", { className: "mem-hint", key: "loading" }, t("commonLoading")));
	} else if (status.error !== "" && data === null) {
		controls.push(h("span", { className: "cfg-invalid", key: "error", role: "alert" },
			t("commonError") + ": " + status.error));
	} else if (credentials === false || name === "") {
		controls.push(h("span", { className: "mem-hint", key: "hint" }, stateHint));
	} else {
		controls.push(h("input", {
			key: "key",
			className: "mem-input",
			type: "password",
			autoComplete: "new-password",
			"data-embed-key": "input",
			value: key,
			disabled: disabled === true || busy === true,
			placeholder: configured ? t("embedKeyPlaceholderUpdate") : "sk-…",
			onChange: (e) => setKey(e.target.value),
		}));
		controls.push(h("button", {
			key: "save",
			type: "button",
			className: "mem-btn mem-btn-primary",
			"data-embed-action": "save",
			disabled: disabled === true || busy === true || key.trim() === "",
			onClick: save,
		}, t("embedKeySave")));
		controls.push(h("button", {
			key: "clear",
			type: "button",
			className: "mem-btn",
			"data-embed-action": "clear",
			disabled: disabled === true || busy === true || configured !== true || statusWritable !== true,
			onClick: clear,
		}, t("embedKeyClear")));
		controls.push(h("span", { className: "mem-hint", key: "state" }, stateHint));
	}
	if (note !== "") controls.push(h("span", { className: "mem-msg mem-msg-ok", key: "note" }, note));
	if (failure !== "") controls.push(h("span", { className: "cfg-invalid", key: "failure", role: "alert" }, failure));

	return h("div", { className: "mem-field cfg-field cfg-field-embed", "data-embed": "key" }, [
		h("div", { className: "mem-field-label cfg-field-label", key: "label" }, [
			h("span", { className: "mem-field-name", key: "name" }, t("embedKeyLabel")),
			h("span", { className: "mem-field-desc", key: "desc" }, t("embedKeyHint")),
		]),
		h("div", { className: "mem-field-ctl cfg-ctl", key: "ctl" }, controls),
	]);
}

/** 连接测试:发一条固定短文本验证 baseUrl / modelId / 凭据,不读写记忆。 */
export function EmbeddingProbe({ t, disabled }) {
	const { h, useState } = react;
	const [busy, setBusy] = useState(false);
	const [result, setResult] = useState(null);
	const run = () => {
		if (disabled === true || busy === true) return;
		setBusy(true);
		setResult(null);
		api("embedTest")
			.then((response) => setResult({ ok: true, ...response }))
			.catch((e) => setResult({ ok: false, error: String(e?.message ?? e) }))
			.finally(() => setBusy(false));
	};
	const controls = [h("button", {
		key: "run",
		type: "button",
		className: "mem-btn",
		"data-embed-action": "test",
		disabled: disabled === true || busy === true,
		onClick: run,
	}, busy === true ? t("embedTesting") : t("embedTest"))];
	if (result !== null && result.ok === true) {
		const meta = [
			String(result.model ?? "—"),
			String(result.dimensions ?? "—") + " " + t("embedTestDims"),
			String(result.latencyMs ?? "—") + "ms",
		].join(" · ");
		controls.push(h("span", { className: "mem-msg mem-msg-ok", key: "ok", "data-embed-result": "ok" }, "✓ " + meta));
	} else if (result !== null) {
		controls.push(h("span", { className: "cfg-invalid", key: "error", role: "alert", "data-embed-result": "error" },
			"✗ " + t("cfgEmbedFailed") + ": " + String(result.error ?? "")));
	}
	return h("div", { className: "mem-field cfg-field cfg-field-embed", "data-embed": "probe" }, [
		h("div", { className: "mem-field-label cfg-field-label", key: "label" }, [
			h("span", { className: "mem-field-name", key: "name" }, t("embedTest")),
			h("span", { className: "mem-field-desc", key: "desc" }, t("embedTestHint")),
		]),
		h("div", { className: "mem-field-ctl cfg-ctl", key: "ctl" }, controls),
	]);
}
