/**
 * 配置面板的字段清单与纯函数(自 config-card.js 拆出,行为不变)。
 *
 * 这里只放**纯数据 + 纯函数**:分组定义(原 45 项去掉已取消的身份卡字数上限后共 44 项)、标签/说明 key、
 * 搜索匹配、工作区比较与「需要关注」诊断。不调用 hook、不发请求,所以
 * `tools/check-seams.mjs` 与测试都能直接拿 `GROUPS` / `diagnoseConfig` 做机械对账。
 *
 * 硬约束(别动):
 *  - `GROUPS` 仍由 `config-card.js` 转出,且**恰好覆盖**全部可编辑配置键
 *    (`check-seams.mjs` 会拿它和宿主 `lib/config.js` 的 volatile 字段双向对账);
 *  - `diagnoseConfig` 只读传入的配置值 / overview,不请求、不写。
 */
import { pathOf, getPath } from "./runtime.js";
// 与总览健康卡共用同一份向量路判定(关闭/就绪/加载中/缺依赖/加载失败/缺凭据/未配全/不可用),
// 避免总览说「开」而配置诊断说「关」这类两套口径。
import { vectorState } from "./overview-health.js";

// ── 字段清单(原 45 项 − 已取消的 identityMaxChars = 共 44 项)──────────────────

/**
 * 记忆页可编辑的配置面。`kind` 必须与宿主 schema 类型对齐
 * (boolean→toggle / number→number / string→text|llmRoute / array→lines|workspaces / dict→dict / union→select),
 * 否则 `check-seams` ⑨ 会当场红——写错 kind 会把字符串写进 boolean 字段。
 *
 * `advanced: true` 的字段默认收在分组内的「高级选项」里(向量检索组),搜索时强制展开,
 * 避免"搜到了却看不见"。
 */
export const GROUPS = [
	// ══ 模型与检索(向量检索 → 本地模型与内核 → 提炼与概览模型)══════════════
	{
		id: "embedding", title: "groupEmbedding", section: "models", sectionTitle: "cfgSectionModels",
		icon: "vector", defaultOpen: true,
		fields: [
			{ key: "semanticSearch.enabled", kind: "toggle" },
			{ key: "semanticSearch.baseUrl", kind: "text" },
			{ key: "semanticSearch.modelId", kind: "text" },
			{ key: "semanticSearch.apiKeyEnv", kind: "text" },
			{ key: "semanticSearch.apiKeyOptional", kind: "toggle" },
			{ key: "semanticSearch.timeoutMs", kind: "number", advanced: true },
			{ key: "semanticSearch.autoStartCommand", kind: "text", advanced: true },
			{ key: "semanticSearch.autoStartWaitMs", kind: "number", advanced: true },
			{ key: "semanticSearch.autoStartWarmup", kind: "toggle", advanced: true },
		],
	},
	{
		id: "models", title: "groupModels", section: "models", sectionTitle: "cfgSectionModels",
		icon: "database", defaultOpen: false,
		// 「高级选项」的说明文字按组给:向量组是超时/托管启动,模型组是目录/镜像,共用一句就成了错话。
		advancedHint: "cfgAdvancedHintModels",
		fields: [
			// 内置推理(0.7.0 P1):这四项是"选中的那个模型"的运行时参数,面板里紧跟在模型清单下面。
			{ key: "semanticSearch.localModelPath", kind: "text" },
			{ key: "semanticSearch.localModelId", kind: "text" },
			{ key: "semanticSearch.contextSize", kind: "number" },
			{ key: "semanticSearch.localGpu", kind: "toggle" },
			// 本地交叉编码器重排(必需组件):模型面板里点「使用这个模型」会写这两项。
			{ key: "rerank.enabled", kind: "toggle", label: "f_rerankEnabled", desc: "f_rerankEnabled_desc" },
			{ key: "rerank.modelPath", kind: "text", label: "f_rerankModelPath", desc: "f_rerankModelPath_desc" },
			// 目录与镜像属于"装到哪 / 从哪下",改一次就基本不动,收进高级选项。
			{ key: "semanticSearch.modelDir", kind: "text", advanced: true },
			{ key: "semanticSearch.modelMirror", kind: "text", advanced: true },
		],
	},
	{
		// 模型路由(§3.2 / §16.8.6):提炼与主题概览各自用哪个模型。
		// 空串 = 跟随默认,所以下拉里「跟随」必须是一项真选项,而不是"未选择"。
		// 本组**默认展开**:选错模型会直接影响写入/概览,不该藏在折叠里;两个下拉共享
		// 一次 llmModels 请求(F7),默认展开不会让首屏多一次拉取。
		// kind="llmRoute" 是 string 的第二种编辑器(host 类型仍是 string,写回 `provider/model`);
		// `follow` 是「跟随」那一项的文案 key,`label` / `desc` 覆盖默认的 f_<末段> 拼接。
		id: "llm", title: "groupLlm", section: "models", sectionTitle: "cfgSectionModels",
		icon: "spark", defaultOpen: true,
		fields: [
			{ key: "llm.extract", kind: "llmRoute", label: "f_llmExtract", desc: "f_llmExtract_desc", follow: "cfgLlmFollowExtract" },
			{ key: "llm.overview", kind: "llmRoute", label: "f_llmOverview", desc: "f_llmOverview_desc", follow: "cfgLlmFollowOverview" },
		],
	},
	// ══ 记忆行为(写入与提炼 → 注入与召回 → 整理)══════════════════════════
	{
		id: "write", title: "groupWrite", section: "memory", sectionTitle: "cfgSectionMemory",
		icon: "spark", defaultOpen: true,
		fields: [
			{ key: "extractEnabled", kind: "toggle" },
			{ key: "extractIdleMinutes", kind: "number" },
			// 下拉的候选值是配置语法(必须与宿主 union 逐字一致,不能翻译);给人看的是
			// 另一层标签,所以 `options` 留原值、`optionLabels` 只映射显示文案。
			{
				key: "toolOutputStorage", kind: "select", options: ["summary", "head"],
				optionLabels: { summary: "cfgToolOutputSummary", head: "cfgToolOutputHead" },
			},
			{ key: "toolOutputOverrides", kind: "dict" },
			{ key: "failedToolOutputChars", kind: "number" },
		],
	},
	{
		id: "inject", title: "groupInject", section: "memory", sectionTitle: "cfgSectionMemory",
		icon: "recall", defaultOpen: false,
		fields: [
			{ key: "autoRecall", kind: "toggle" },
			{ key: "injectMaxItems", kind: "number" },
			{ key: "injectMaxChars", kind: "number" },
			{ key: "sessionInjectMaxChars", kind: "number" },
			{ key: "excerptChars", kind: "number" },
			// 子代理继承哪些静态层(§17 / §4.6):rules-only / same-mind(默认)/ all。
			// 候选值是配置语法(必须与宿主 union 逐字一致,不能翻译),显示文案走 optionLabels。
			{
				key: "subagentStaticSections", kind: "select",
				options: ["rules-only", "same-mind", "all"],
				optionLabels: {
					"rules-only": "cfgSubagentRulesOnly",
					"same-mind": "cfgSubagentSameMind",
					all: "cfgSubagentAll",
				},
			},
		],
	},
	{
		// 四层常驻内容各管各的注入开关:默认全开;关掉只停对应层的注入,不删文件/规则。
		// SOUL 复用 SOUL 页已有的总开关(soulEnabled),会同时停用提议通道;这里给它一个显眼入口。
		id: "resident", title: "groupResident", section: "memory", sectionTitle: "cfgSectionMemory",
		icon: "identity", defaultOpen: true,
		fields: [
			{ key: "soulEnabled", kind: "toggle" },
			{ key: "profileEnabled", kind: "toggle" },
			{ key: "identityEnabled", kind: "toggle" },
			{ key: "rulesEnabled", kind: "toggle" },
		],
	},
	{
		// 记忆整理(§16.12.1):本组只放记忆页真正可调的 `ruleBudgetChars`。
		// 宿主 `curation.enabled` / `intervalHours` 是高级项、没有打 live()，
		// 放进 GROUPS 会被 check-seams ③ 判"宿主不可编辑"——它们在 profile 的 cordis.patch.yml 里改。
		id: "curation", title: "groupCuration", section: "memory", sectionTitle: "cfgSectionMemory",
		icon: "spark", defaultOpen: false,
		fields: [
			{ key: "curation.ruleBudgetChars", kind: "number" },
		],
	},
	// ══ 隐私与工作区 ════════════════════════════════════════════════════
	{
		id: "privacy", title: "groupPrivacy", section: "privacy", sectionTitle: "cfgSectionPrivacy",
		icon: "memories", defaultOpen: false,
		fields: [
			// 两种工作区勾选器共用 kind="workspaces"(同一个控件、两套语义,见 WORKSPACE_PICKERS)。
			// kind 不新造值:check-seams ⑨ 的 array 白名单只有 lines/workspaces,新 kind 会被门禁判红。
			{ key: "privateWorkspaces", kind: "workspaces", picker: "private" },
			{ key: "disabledWorkspaces", kind: "workspaces", picker: "disabled" },
			{ key: "sensitiveNoCross", kind: "toggle" },
			{ key: "sensitiveKeywords", kind: "lines" },
		],
	},
	// ══ 文件位置(画像 / 身份卡路径)════════════════════════════════════
	{
		id: "profile", title: "groupProfile", section: "files", sectionTitle: "cfgSectionFiles",
		icon: "profile", defaultOpen: false,
		fields: [
			{ key: "profileFile", kind: "text" },
			{ key: "profilePollSeconds", kind: "number" },
		],
	},
	{
		// 身份卡(§17):与画像 / SOUL / 律法同属"每轮常驻的静态层"。
		// 日常只填一次,不是天天改的旋钮,所以整组默认收起。
		id: "identity", title: "groupIdentity", section: "files", sectionTitle: "cfgSectionFiles",
		icon: "identity", defaultOpen: false,
		fields: [
			{ key: "identityFile", kind: "text" },
			{ key: "identityPollSeconds", kind: "number" },
		],
	},
];

/** 全部可编辑字段的扁平清单(计数 / 已覆盖统计用)。 */
export const CONFIG_FIELDS = GROUPS.reduce((all, group) => all.concat(group.fields), []);

/** 全部展开 / 全部收起 / 初始折叠态:模块级常量,state 里只做不可变替换。 */
export const ALL_OPEN = Object.freeze(Object.fromEntries(GROUPS.map((group) => [group.id, true])));
export const ALL_CLOSED = Object.freeze(Object.fromEntries(GROUPS.map((group) => [group.id, false])));
export const INITIAL_OPEN = Object.freeze(Object.fromEntries(GROUPS.map((group) => [group.id, group.defaultOpen !== false])));

// ── 字段 / 搜索 / 诊断的纯函数 ─────────────────────────────────────────────

/**
 * 字段标签 key:`label` 显式覆盖优先;否则 `f_` + 路径最后一段
 * (嵌套字段如 semanticSearch.baseUrl → f_baseUrl)。
 * 模型路由两项的末段是 extract / overview,跟提炼开关的 f_extractEnabled 不是一回事,
 * 所以它们用 `label` 指到 f_llmExtract / f_llmOverview。
 */
export const labelKeyOf = (def) => (
	typeof def.label === "string" && def.label !== "" ? def.label : "f_" + def.key.split(".").pop()
);

/** 字段说明 key:`desc` 显式覆盖优先;否则 `label+'_desc'`。 */
export const descKeyOf = (def) => (
	typeof def.desc === "string" && def.desc !== "" ? def.desc : labelKeyOf(def) + "_desc"
);

/** 该字段是否被用户显式覆盖(user 层有值即覆盖)。 */
export function fieldOverridden(user, key) {
	return getPath(user ?? {}, pathOf(key)) !== undefined;
}

/** 搜索命中:中文标签 / 说明 / 完整键名 / 末段键名,大小写不敏感。 */
export function matchesField(t, def, query) {
	const q = String(query ?? "").trim().toLowerCase();
	if (q === "") return true;
	const label = String(t(labelKeyOf(def)) ?? "").toLowerCase();
	const desc = String(t(descKeyOf(def)) ?? "").toLowerCase();
	const key = def.key.toLowerCase();
	const leaf = def.key.split(".").pop().toLowerCase();
	return label.includes(q) || desc.includes(q) || key.includes(q) || leaf.includes(q);
}

/**
 * 工作区 id 比较口径(仅展示 / 勾选用):统一分隔符、去尾斜杠、大小写不敏感。
 * 宿主侧 `disabledWorkspaces` 支持 workspaceId 或其前缀;浏览器半不能 import
 * `lib/workspace.js`(node 内置依赖会进 bundle),所以这里只复刻「比较」这一小块,
 * 写进配置的永远是列表行给出的原值。
 */
const normalizeWorkspace = (workspaceId) =>
	String(workspaceId ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** workspaceId 是否被 entries 里某条「workspaceId 或其前缀」覆盖。 */
export function coversWorkspace(workspaceId, entries) {
	const target = normalizeWorkspace(workspaceId);
	if (target === "") return false;
	return (Array.isArray(entries) ? entries : []).some((entry) => {
		const prefix = normalizeWorkspace(entry);
		return prefix !== "" && (target === prefix || target.startsWith(prefix + "/"));
	});
}

/**
 * 工作区勾选器的两套语义(同一组件,不是两份编辑器)。
 *
 * 停用与隐私的 DOM / 请求 / 交互完全一样,差别只有四处,全部收在这个表里:
 *  - `selected`:value 列表里存的是哪一侧。`disabled` = 勾选为「启用」、列表存被停用的路径;
 *    `private` = 勾选为「隐私」、列表存被隐私的路径。两者是**独立字段**,同一个工作区
 *    可以既被停用又被隐私,谁也不从谁派生。
 *  - `keyPrefix`:文案 key 前缀(`cfgWs*` / `cfgPrivate*`),后缀两份词典同名。
 *  - `attrs`:data-* 选择器。停用那组必须逐字保持 `data-workspace*`(既有客户端测试按它断言);
 *    隐私那组必须换名,否则同一屏上两组复选框会互相污染断言。
 *  - `note`:隐私多一段完整语义说明(只进内置推理 / 永不外发 / 跨工作区不可见 / 旧向量不追回);
 *    停用没有(`null`),保证停用那套文案与 DOM 逐字不变。
 */
export const WORKSPACE_PICKERS = Object.freeze({
	disabled: Object.freeze({
		selected: "disabled",
		keyPrefix: "cfgWs",
		summaryVar: "disabled",
		attrs: Object.freeze({
			box: "data-workspace",
			row: "data-workspace-row",
			action: "data-ws-action",
			manual: "data-ws-manual",
		}),
		labels: Object.freeze({ clearAll: "EnableAll", selectAll: "DisableAll" }),
		actions: Object.freeze({ clearAll: "enable-all", selectAll: "disable-all" }),
		note: null,
	}),
	private: Object.freeze({
		selected: "private",
		keyPrefix: "cfgPrivate",
		summaryVar: "private",
		attrs: Object.freeze({
			box: "data-private-workspace",
			row: "data-private-workspace-row",
			action: "data-private-ws-action",
			manual: "data-private-ws-manual",
		}),
		labels: Object.freeze({ clearAll: "ClearAll", selectAll: "SelectAll" }),
		actions: Object.freeze({ clearAll: "clear-all", selectAll: "select-all" }),
		note: "cfgPrivateNote",
	}),
});

/** 字段定义 → 勾选器语义(缺省 / 写错一律回落到停用那套,避免整行渲染不出来)。 */
export function workspacePickerOf(def) {
	const name = typeof def?.picker === "string" ? def.picker : "";
	return WORKSPACE_PICKERS[name] ?? WORKSPACE_PICKERS.disabled;
}

/**
 * 勾选框是否选中。停用列表存「被停用」、隐私列表存「被隐私」——同一个前缀匹配,
 * 勾选态的方向由 `picker.selected` 决定。
 */
export function isWorkspaceChecked(workspaceId, entries, picker) {
	const covered = coversWorkspace(workspaceId, entries);
	return picker.selected === "private" ? covered : !covered;
}

const DIAG_TONE_RANK = { error: 0, warn: 1, info: 2 };

/**
 * 「需要关注」诊断:完全由**当前配置值**(+ 外壳下发的 overview)本地计算,不发请求。
 *
 * 设计口径:只报「看了就知道怎么办」的问题;warn 排前面,info 排后面;每条带 group 的
 * 可以一键跳到对应分组,避免用户在 26 项里找。
 *
 * 口径约定:overview 带了下发开关/向量路状态时,开关类诊断以 overview 的实时事实为准
 * (与总览健康卡同一份数据),这样不会出现「总览说开、配置说关」;overview 缺席或旧形状时
 * 回退到表单快照里的配置值。「去设置」尽量带上 `field`(配置键),让面板展开分组后
 * 聚焦并高亮具体字段。
 *
 * @returns {{ id: string, tone: "warn"|"info", title: string, hint: string, group?: string, field?: string }[]}
 */
export function diagnoseConfig(t, rawValue, overviewData) {
	const value = rawValue !== null && typeof rawValue === "object" ? rawValue : {};
	const semantic = value.semanticSearch !== null && typeof value.semanticSearch === "object" ? value.semanticSearch : {};
	const enabled = semantic.enabled === true;
	const baseUrl = typeof semantic.baseUrl === "string" ? semantic.baseUrl.trim() : "";
	const modelId = typeof semantic.modelId === "string" ? semantic.modelId.trim() : "";
	const localModelPath = typeof semantic.localModelPath === "string" ? semantic.localModelPath.trim() : "";
	const apiKeyEnv = typeof semantic.apiKeyEnv === "string" ? semantic.apiKeyEnv.trim() : "";
	const keyless = semantic.apiKeyOptional === true;
	const overview = overviewData !== null && typeof overviewData === "object" ? overviewData : null;
	const embeddingOverview = overview !== null && overview.embedding !== null && typeof overview.embedding === "object"
		? overview.embedding
		: null;
	const injectionOverview = overview !== null && overview.injection !== null && typeof overview.injection === "object"
		? overview.injection
		: null;
	const extractOverview = overview !== null && overview.extract !== null && typeof overview.extract === "object"
		? overview.extract
		: null;
	// 开关类以 overview 的实时事实为准(若它下发的是布尔值);否则回退到表单快照。
	const semanticOn = embeddingOverview !== null && typeof embeddingOverview.enabled === "boolean"
		? embeddingOverview.enabled
		: enabled;
	const autoRecallOn = injectionOverview !== null && typeof injectionOverview.autoRecall === "boolean"
		? injectionOverview.autoRecall
		: value.autoRecall;
	const extractOn = extractOverview !== null && typeof extractOverview.enabled === "boolean"
		? extractOverview.enabled
		: value.extractEnabled;
	const items = [];

	if (semanticOn) {
		// 内置与外部双路并存(0.7.0):填了内置模型路径,即便外部端点/凭据没配全,向量路也能靠内置工作——
		// 这时再报"缺端点"是假警告,用户会被指到一张跟他无关的设置上(要用外部那一路仍需配全 baseUrl/modelId)。
		if (localModelPath !== "") {
			// 内置推理已配置:没有必填项可查(显存/上下文长度是建议,不是错误)。
		} else if (baseUrl === "" || modelId === "") {
			const missingParts = [baseUrl === "" ? "baseUrl" : "", modelId === "" ? "modelId" : ""].filter((part) => part !== "");
			const missing = missingParts.join(" / ");
			items.push({
				id: "vector-incomplete", tone: "warn", group: "embedding",
				field: baseUrl === "" ? "semanticSearch.baseUrl" : "semanticSearch.modelId",
				title: t("cfgDiagVectorIncomplete"), hint: t("cfgDiagVectorIncompleteHint", { missing }),
			});
		} else if (!keyless && apiKeyEnv === "") {
			items.push({
				id: "vector-key", tone: "warn", group: "embedding", field: "semanticSearch.apiKeyEnv",
				title: t("cfgDiagVectorKey"), hint: t("cfgDiagVectorKeyHint"),
			});
		}
	} else {
		items.push({
			id: "vector-off", tone: "info", group: "embedding", field: "semanticSearch.enabled",
			title: t("cfgDiagVectorOff"), hint: t("cfgDiagVectorOffHint"),
		});
	}

	// 向量路失败/降级:overview 带实时快照(enabled/available/lanes)时用与总览健康卡相同的
	// vectorState 判定;旧响应(只有 lastFailure)沿用原来的失败文本。拿不到 overview 时静默。
	let vectorFailure = "";
	if (embeddingOverview !== null) {
		const hasLiveState = typeof embeddingOverview.enabled === "boolean"
			|| typeof embeddingOverview.available === "boolean"
			|| (embeddingOverview.lanes !== null && typeof embeddingOverview.lanes === "object");
		if (hasLiveState) {
			const state = vectorState(embeddingOverview);
			if (state.kind === "load-failed" || state.kind === "missing" || state.kind === "no-key" || state.kind === "unavailable") {
				vectorFailure = state.reason !== ""
					? state.reason
					: (state.kind === "no-key" ? t("cfgDiagVectorNoKey") : t("cfgDiagVectorUnavailable"));
			}
		} else if (typeof embeddingOverview.lastFailure === "string") {
			vectorFailure = embeddingOverview.lastFailure.trim();
		}
	}
	if (semanticOn && vectorFailure !== "") {
		items.push({
			id: "vector-failed", tone: "warn", group: "embedding",
			field: localModelPath !== "" ? "semanticSearch.localModelPath" : "semanticSearch.baseUrl",
			title: t("cfgDiagVectorFailed", { error: vectorFailure }), hint: t("cfgDiagVectorFailedHint"),
		});
	}

	if (autoRecallOn === false) {
		items.push({
			id: "recall-off", tone: "warn", group: "inject", field: "autoRecall",
			title: t("cfgDiagRecallOff"), hint: t("cfgDiagRecallOffHint"),
		});
	}
	if (extractOn === false) {
		items.push({
			id: "extract-off", tone: "warn", group: "write", field: "extractEnabled",
			title: t("cfgDiagExtractOff"), hint: t("cfgDiagExtractOffHint"),
		});
	}

	const disabledWorkspaces = (Array.isArray(value.disabledWorkspaces) ? value.disabledWorkspaces : [])
		.filter((entry) => String(entry ?? "").trim() !== "");
	if (disabledWorkspaces.length > 0) {
		items.push({
			id: "disabled-ws", tone: "info", group: "privacy", field: "disabledWorkspaces",
			title: t("cfgDiagDisabledWs", { n: disabledWorkspaces.length }), hint: t("cfgDiagDisabledWsHint"),
		});
	}
	const privateWorkspaces = (Array.isArray(value.privateWorkspaces) ? value.privateWorkspaces : [])
		.filter((entry) => String(entry ?? "").trim() !== "");
	if (privateWorkspaces.length > 0) {
		items.push({
			id: "private-ws", tone: "info", group: "privacy", field: "privateWorkspaces",
			title: t("cfgDiagPrivate", { n: privateWorkspaces.length }), hint: t("cfgDiagPrivateHint"),
		});
	}
	const profileFile = typeof value.profileFile === "string" ? value.profileFile.trim() : "";
	if (profileFile === "" && value.profileEnabled !== false) {
		items.push({
			id: "profile-empty", tone: "info", group: "profile", field: "profileFile",
			title: t("cfgDiagProfileEmpty"), hint: t("cfgDiagProfileEmptyHint"),
		});
	}

	// 下面几条依赖 overview(外壳统一拉的那份);拿不到就不检查,避免误报。
	if (overview !== null) {
		// 回合管道健康(v1.16):boot 失败时页面照样能开、API 照样在,但一回合都不会被记录。
		// 这是最坏的一种静默失效(0 工作区 / 0 记忆),必须显式报出来,别让用户以为"只是没数据"。
		const health = overview.stats !== null && typeof overview.stats === "object"
			? overview.stats.health
			: null;
		if (health !== null && typeof health === "object" && health.state === "failed") {
			const reason = typeof health.error === "string" && health.error !== "" ? health.error : "unknown";
			items.push({
				id: "boot-failed", tone: "warn",
				title: t("cfgDiagBootFailed", { error: reason }), hint: t("cfgDiagBootFailedHint"),
			});
		}
		if (overview.stats !== null && typeof overview.stats === "object" && overview.stats.persisted === false) {
			items.push({
				id: "memory-only", tone: "warn",
				title: t("cfgDiagMemoryOnly"), hint: t("cfgDiagMemoryOnlyHint"),
			});
		}
		if (overview.workspaces !== null && typeof overview.workspaces === "object"
			&& Number(overview.workspaces.total) === 0) {
			items.push({
				id: "no-workspace", tone: "info", group: "privacy",
				title: t("cfgDiagNoWorkspace"), hint: t("cfgDiagNoWorkspaceHint"),
			});
		}
	}

	// Array.prototype.sort 是稳定排序:warn 前 info 后,同档保持声明顺序。
	return items.sort((a, b) => (DIAG_TONE_RANK[a.tone] ?? 9) - (DIAG_TONE_RANK[b.tone] ?? 9));
}
