/**
 * 总览面板的共享健康状态与注入原因文案(自 overview-card.js 拆出,行为不变)。
 *
 * 这里放纯判定与纯展示:模式/跳过原因的文案映射、数字与短名格式化、健康自检条目
 * (healthItems)、顶部健康摘要行(HealthSummaryLine)与自检明细卡(HealthCard)。
 * 注入行(InjectionRow,留在 overview-card.js)也共用这里的 `num` / `reasonText` 等。
 *
 * 数据仍由外壳统一下发的 `overview` 提供;本模块不发请求、不读写状态。
 */
import { react, fmtCount, fmtShortTime } from "./runtime.js";
import { Banner, Card, Chip } from "./components.js";

/** 文案字段一律按字符串读:快照可能来自旧宿主,别让一个 null 把整行打崩。 */
const asText = (value) => (typeof value === "string" ? value.trim() : "");

/** "缺凭据"类的失败原因(HTTP 通道 embed.js 的固定措辞 + 可能的英文环境)。 */
const CREDENTIAL_HINTS = ["缺少 embedding 凭据", "凭据解析不到", "apiKeyEnv", "missing embedding credential", "no credential"];
/** "内核或模型缺失"类(内置推理的固定措辞 + 原生模块 / 文件不存在)。 */
const MISSING_HINTS = ["缺依赖", "原生二进制", "node-llama-cpp", "未配置本地模型路径", "no such file", "ENOENT", "Cannot find module", "模型文件", "找不到模型"];

const includesAny = (text, hints) => hints.some((hint) => text.toLowerCase().includes(hint.toLowerCase()));

/**
 * 向量路状态判定(0.7.0):把 `available / configured / lastFailure / lanes` 归成八档,
 * 供页头状态条与状态自检共用。
 *
 * 之前外壳只分 `configured === false` 与"其它",于是"配置了但本地模型加载失败""内核没装"
 * "真的缺凭据"全显示成同一个「缺凭据」——用户按错误提示去补密钥,问题当然还在。
 * `lanes` 来自路由的 `describe()`:local.status 是加载机(read idle→loading→ready/failed),
 * 比顶层 lastFailure 更能说明"是加载失败还是根本没装"。
 *
 * @returns {{ kind: "disabled"|"ready"|"loading"|"missing"|"load-failed"|"no-key"|"unconfigured"|"unavailable", reason: string }}
 */
export function vectorState(embedding) {
	const emb = embedding !== null && typeof embedding === "object" ? embedding : {};
	if (emb.enabled !== true) return { kind: "disabled", reason: "" };
	if (emb.available === true) return { kind: "ready", reason: "" };
	const lanes = emb.lanes !== null && typeof emb.lanes === "object" ? emb.lanes : null;
	const local = lanes?.local !== null && typeof lanes?.local === "object" ? lanes.local : null;
	const external = lanes?.external !== null && typeof lanes?.external === "object" ? lanes.external : null;
	const localStatus = asText(local?.status);
	// 内置模型加载/预热期间 status=idle 或 loading:这不是故障,别吓用户。
	if (local !== null && (localStatus === "idle" || localStatus === "loading")) {
		return { kind: "loading", reason: asText(local.failure) };
	}
	if (local !== null && localStatus === "failed") {
		const reason = asText(local.failure) || asText(emb.lastFailure);
		if (includesAny(reason, MISSING_HINTS)) return { kind: "missing", reason };
		if (includesAny(reason, CREDENTIAL_HINTS)) return { kind: "no-key", reason };
		return { kind: "load-failed", reason };
	}
	if (external !== null && asText(external.lastFailure) !== "") {
		const reason = asText(external.lastFailure);
		if (includesAny(reason, CREDENTIAL_HINTS)) return { kind: "no-key", reason };
		return { kind: "load-failed", reason };
	}
	if (emb.configured !== true) return { kind: "unconfigured", reason: "" };
	const lastFailure = asText(emb.lastFailure);
	if (includesAny(lastFailure, CREDENTIAL_HINTS)) return { kind: "no-key", reason: lastFailure };
	if (lastFailure !== "") return { kind: "load-failed", reason: lastFailure };
	// 配置齐了、available=false、却没有任何失败原因:如实说"不可用",不猜成缺凭据。
	return { kind: "unavailable", reason: "" };
}

// SPEC §6.1:mode ∈ inject|resident|skip;reason 仅 skip 有值。
// digest 仅用于展示历史注入日志里的已删除“近期动态”模式,现行代码不再产生。
//
// label 写成 `(t) => t("ovMode…")` 而不是 "ovMode…" 字符串:模式徽章过去走
// `t(meta.key)` 的动态查表,`ovModeResident` 漏了词典也不会有人发现(页面直接显示
// 原始 key)。写成函数后每个 key 都是源码里的字面量,词表对账(测试按字面量扫描)
// 能抓到缺失的翻译。
export const MODE_META = {
	inject: { label: (t) => t("ovModeInject"), tone: "info" },
	resident: { label: (t) => t("ovModeResident"), tone: "muted" },
	digest: { label: (t) => t("ovModeDigest"), tone: "info" },
	skip: { label: (t) => t("ovModeSkip"), tone: "warn" },
};

// SPEC §6.2 的 8 种 skip 原因 → 人话。未知原因原样显示,不猜测。
const REASON_KEY = {
	"workspace-disabled": "ovReasonWorkspaceDisabled",
	"auto-recall-off": "ovReasonAutoRecallOff",
	"no-query": "ovReasonNoQuery",
	pressure: "ovReasonPressure",
	"inline-timeout": "ovReasonInlineTimeout",
	"search-unavailable": "ovReasonSearchUnavailable",
	"semantic-required": "ovReasonSemanticRequired",
	"no-hits": "ovReasonNoHits",
	subagent: "ovReasonSubagent",
	"inject-error": "ovReasonInjectError",
};

export function num(value) {
	const n = Number(value);
	return Number.isFinite(n) ? n : 0;
}

/** 会话 id 只留前 10 个字符:同一轮对话够区分,又不撑破一行。 */
export function shortId(value) {
	const text = String(value ?? "");
	return text.length > 12 ? text.slice(0, 10) + "…" : text;
}

/** 质量分量展示:两位小数;缺失/脏值显示占位,不编造 0。 */
export function fmtScore(value) {
	const n = Number(value);
	return Number.isFinite(n) ? n.toFixed(2) : "—";
}

/** 工作区标签取路径末段(完整路径放 title 悬停)。 */
export function shortWorkspace(value) {
	const text = String(value ?? "").trim();
	if (text === "") return "—";
	const parts = text.split(/[\\/]+/).filter((part) => part !== "");
	const base = parts.length > 0 ? parts[parts.length - 1] : text;
	return base.length > 18 ? base.slice(0, 17) + "…" : base;
}

export function reasonText(t, reason) {
	const key = REASON_KEY[reason];
	return key === undefined ? String(reason) : t(key);
}

/**
 * 提炼开关兼容读法:overview 响应已带 `extract.enabled`(v1.15 数据面契约),正常走数据;
 * 这里只在旧响应/宿主未接线时退回配置表单快照。读不到就返回 undefined,不显示结论。
 */
function extractEnabledOf(form) {
	try {
		const snapshot = form?.getSnapshot?.();
		const value = snapshot?.value;
		return typeof value?.extractEnabled === "boolean" ? value.extractEnabled : undefined;
	} catch {
		// 表单服务不可用时按"未知"处理:总览只做提示,不能因为读配置失败让整张卡崩掉。
		return undefined;
	}
}

/**
 * 顶部单行健康摘要:shell 页头已有全局状态条(存储/向量路/自动召回/工作区),
 * 总览这里不再重复罗列,只回答"打开看板第一眼有没有要注意的"。
 */
export function HealthSummaryLine({ t, items }) {
	const { h } = react;
	const warnings = items.filter((item) => item.tone === "warn").length;
	const infos = items.filter((item) => item.tone === "info").length;
	const tone = warnings > 0 ? "warn" : infos > 0 ? "info" : "ok";
	const text = warnings > 0
		? t("ovHealthTopWarn", { n: warnings })
		: infos > 0 ? t("ovHealthTopInfo", { n: infos }) : t("ovHealthTopOk");
	return h("div", { className: "ov-summary" }, h(Chip, { key: "chip", tone, dot: true, children: text }));
}

/** 状态自检清单:每项一行「状态点 + 标题 + 一句话说明」。 */
export function healthItems({ t, data, form }) {
	const stats = data.stats ?? {};
	const embedding = data.embedding ?? {};
	const injection = data.injection ?? {};
	const workspaces = data.workspaces ?? {};
	const profile = data.profile ?? {};
	const soul = data.soul ?? {};
	const items = [];

	// 1) 存储是否落盘——内存态不是错误,但要明说重启会失忆。
	const persisted = stats.persisted === true;
	items.push({
		key: "storage",
		tone: persisted ? "ok" : "warn",
		title: t("ovCheckStorage"),
		desc: persisted ? t("ovCheckStorageOk") : t("ovCheckStorageWarn"),
	});
	// 主存储已落盘、但笔记独立域打开失败时,不能因为 stats.persisted=true 就显示全绿:
	// 纪要/主题笔记其实只在内存里,重启即丢。旧宿主缺失 notesPersisted 时再看 curation.persisted。
	const notesPersisted = stats.notesPersisted === false
		|| (stats.notesPersisted === undefined && data.curation?.persisted === false);
	if (persisted && notesPersisted) {
		items.push({
			key: "notesStorage",
			tone: "warn",
			title: t("ovCheckNotesStorage"),
			desc: t("ovCheckNotesStorageWarn"),
		});
	}

	// 2) 向量路:关闭 → 提示(降级不是错误);开着但不可用 → 按 lanes 区分
	//    「加载失败 / 内核或模型缺失 / 缺凭据 / 未配全」,不把加载失败说成缺凭据。
	const vector = vectorState(embedding);
	if (vector.kind === "disabled") {
		items.push({
			key: "vector",
			tone: "info",
			title: t("ovCheckVector"),
			desc: t("ovCheckVectorOff"),
		});
	} else if (vector.kind === "ready") {
		items.push({
			key: "vector",
			tone: "ok",
			title: t("ovCheckVector"),
			desc: t("ovCheckVectorOk", { model: embedding.model ?? "—", dim: embedding.dimension ?? "—" }),
		});
	} else if (vector.kind === "loading") {
		items.push({
			key: "vector",
			tone: "info",
			title: t("ovCheckVector"),
			desc: t("ovCheckVectorLoading"),
		});
	} else if (vector.kind === "missing") {
		items.push({
			key: "vector",
			tone: "warn",
			title: t("ovCheckVector"),
			desc: t("ovCheckVectorMissing", { reason: vector.reason || "—" }),
		});
	} else if (vector.kind === "load-failed") {
		items.push({
			key: "vector",
			tone: "warn",
			title: t("ovCheckVector"),
			desc: t("ovCheckVectorFailure", { reason: vector.reason || "—" }),
		});
	} else if (vector.kind === "no-key") {
		items.push({
			key: "vector",
			tone: "warn",
			title: t("ovCheckVector"),
			desc: t("ovCheckVectorNoKey"),
		});
	} else if (vector.kind === "unconfigured") {
		items.push({
			key: "vector",
			tone: "warn",
			title: t("ovCheckVector"),
			desc: t("ovCheckVectorUnconfigured"),
		});
	} else {
		items.push({
			key: "vector",
			tone: "warn",
			title: t("ovCheckVector"),
			desc: t("ovCheckVectorUnavailable"),
		});
	}
	// 2b) 本地重排是必需组件:未配置/加载中/失败都不召回,不会退回余弦。
	const rerank = data.rerank !== null && typeof data.rerank === "object" ? data.rerank : null;
	if (rerank !== null) {
		const status = asText(rerank.status);
		if (rerank.ready === true) {
			items.push({ key: "rerank", tone: "ok", title: t("ovCheckRerank"), desc: t("ovCheckRerankOk") });
		} else if (status === "loading" || status === "idle") {
			items.push({ key: "rerank", tone: "info", title: t("ovCheckRerank"), desc: t("ovCheckRerankLoading") });
		} else if (status === "disabled") {
			items.push({ key: "rerank", tone: "warn", title: t("ovCheckRerank"), desc: t("ovCheckRerankDisabled") });
		} else if (status === "failed" || status === "error") {
			items.push({ key: "rerank", tone: "warn", title: t("ovCheckRerank"), desc: t("ovCheckRerankFailed", { reason: asText(rerank.failure) || "—" }) });
		} else {
			items.push({ key: "rerank", tone: "warn", title: t("ovCheckRerank"), desc: t("ovCheckRerankMissing") });
		}
	}

	// 3) 提炼:优先读 overview.extract.enabled(数据面),旧响应才退回配置快照兼容。
	const extract = data.extract ?? {};
	const extractEnabled = typeof extract.enabled === "boolean" ? extract.enabled : extractEnabledOf(form);
	const hotUndigested = num(stats.hotUndigested);
	const dead = num(stats.outboxDead);
	// R15a:上次整理的结果(什么时候/成功没/为什么失败)与本次运行的丢弃计数——
	// "没记住"从此是一个能解释的状态,而不是只能翻日志的玄学。
	const lastExtract = stats.lastExtract !== null && typeof stats.lastExtract === "object" ? stats.lastExtract : null;
	const lastFailed = lastExtract !== null && lastExtract.ok === false;
	if (extractEnabled === false) {
		items.push({
			key: "extract",
			tone: "warn",
			title: t("ovCheckExtract"),
			desc: t("ovCheckExtractOff"),
		});
	} else if (lastFailed) {
		items.push({
			key: "extract",
			tone: "warn",
			title: t("ovCheckExtract"),
			desc: t("ovCheckExtractFailed", {
				time: fmtShortTime(lastExtract.at),
				reason: typeof lastExtract.reason === "string" && lastExtract.reason !== "" ? lastExtract.reason : "—",
			}),
		});
	} else if (hotUndigested > 0) {
		items.push({
			key: "extract",
			tone: "warn",
			title: t("ovCheckExtract"),
			desc: t("ovCheckExtractBacklog", { n: hotUndigested }),
		});
	} else if (dead > 0) {
		items.push({
			key: "extract",
			tone: "warn",
			title: t("ovCheckExtract"),
			desc: t("ovCheckExtractDead", { n: dead }),
		});
	} else if (lastExtract !== null && lastExtract.ok === true) {
		items.push({
			key: "extract",
			tone: "ok",
			title: t("ovCheckExtract"),
			desc: t("ovCheckExtractLastOk", {
				time: fmtShortTime(lastExtract.at),
				turns: num(lastExtract.batchTurns),
				chars: fmtCount(lastExtract.chars),
			}),
		});
	} else {
		items.push({
			key: "extract",
			tone: "ok",
			title: t("ovCheckExtract"),
			desc: t("ovCheckExtractOk"),
		});
	}

	// 3b) 丢弃计数只在非零时多一行:是提示,不是故障;按原因分开说,不打包成"出错了"。
	const drops = stats.drops !== null && typeof stats.drops === "object" ? stats.drops : {};
	const dropTotal = num(drops.lowConfidence) + num(drops.injection) + num(drops.secret) + num(drops.oversized);
	if (dropTotal > 0) {
		items.push({
			key: "extractDrops",
			tone: "info",
			title: t("ovCheckExtractDrops"),
			desc: t("ovCheckExtractDropsDesc", {
				n: dropTotal,
				low: num(drops.lowConfidence),
				injection: num(drops.injection),
				secret: num(drops.secret),
				oversized: num(drops.oversized),
			}),
		});
	}

	// 4) 自动召回只停动态记忆;四层常驻内容各自有独立开关,关闭一项不影响其它项。
	const autoRecall = injection.autoRecall === true;
	items.push({
		key: "recall",
		tone: autoRecall ? "ok" : "warn",
		title: t("ovCheckRecall"),
		desc: autoRecall ? t("ovCheckRecallOk") : t("ovCheckRecallWarn"),
	});

	// 5) 停用工作区 → 只是提示(这是用户自己的选择)。
	const disabled = num(workspaces.disabled);
	items.push({
		key: "workspace",
		tone: disabled > 0 ? "info" : "ok",
		title: t("ovCheckWorkspace"),
		desc: disabled > 0 ? t("ovCheckWorkspaceInfo", { n: disabled }) : t("ovCheckWorkspaceOk"),
	});

	// 6) 画像关闭是用户选择(信息提示);开着但未配置才提示少一层用户偏好。
	const profileEnabled = profile.enabled !== false;
	const profileConfigured = profile.configured === true;
	items.push({
		key: "profile",
		tone: profileEnabled && !profileConfigured ? "info" : profileEnabled ? "ok" : "info",
		title: t("ovCheckProfile"),
		desc: !profileEnabled ? t("ovCheckProfileDisabled") : profileConfigured ? t("ovCheckProfileOk") : t("ovCheckProfileInfo"),
	});

	// 7) 人格(SOUL)关闭 → 提示(不注入,提议与自改一并停用,不影响主流程)。
	const soulEnabled = soul.enabled === true;
	items.push({
		key: "soul",
		tone: soulEnabled ? "ok" : "info",
		title: t("ovCheckSoul"),
		desc: soulEnabled
			? t("ovCheckSoulOk", { chars: num(soul.chars), versions: num(soul.versions) })
			: t("ovCheckSoulInfo"),
	});
	// 7b) 身份卡与行为律法默认开;只有用户主动关闭时常驻注入才停,页面仍保留内容/记录。
	const identity = data.identity !== null && typeof data.identity === "object" ? data.identity : {};
	if (identity.enabled === false) {
		items.push({ key: "identity", tone: "info", title: t("ovCheckIdentity"), desc: t("ovCheckIdentityOff") });
	}
	const rules = data.rules !== null && typeof data.rules === "object" ? data.rules : {};
	if (rules.enabled === false) {
		items.push({ key: "rules", tone: "info", title: t("ovCheckRules"), desc: t("ovCheckRulesOff") });
	}

	// 8) 启动期告警(0.7.0):ready 不再清空 health.warnings,这里要把它们显示出来。
	//    以前 warnings 既被清空、客户端又从来看——两条通道同时断,等于白记。
	const health = stats.health !== null && typeof stats.health === "object" ? stats.health : null;
	const warnings = Array.isArray(health?.warnings)
		? health.warnings.map((warning) => String(warning ?? "")).filter((warning) => warning.trim() !== "")
		: [];
	if (warnings.length > 0) {
		items.push({
			key: "warnings",
			tone: "warn",
			title: t("ovHealthWarnings", { n: warnings.length }),
			desc: t("ovHealthWarningsDesc"),
			warnings,
		});
	}

	return items;
}

/** 自检明细卡:条目由顶部摘要统一算好传进来,避免同一份判定算两遍、说两遍。 */
export function HealthCard({ t, items, flush }) {
	const { h, useState } = react;
	// 启动告警单独渲染成黄条(带条数 + 展开):它是"起来了但有毛病",与逐项自检不是一回事。
	// 从明细列表里摘掉,避免同一条告警在页面上出现两次。
	const warningItem = items.find((item) => item.key === "warnings");
	const rows = items.filter((item) => item.key !== "warnings");
	const [warningsOpen, setWarningsOpen] = useState(false);
	// 两个标签都写成字面量 t("…"):词典对账测试按字面量扫描,动态拼 key 会被判成孤儿词。
	const warningsToggleLabel = warningsOpen === true ? t("ovHealthWarningsHide") : t("ovHealthWarningsShow");
	const warningBanner = warningItem === undefined
		? null
		: h(Banner, {
			key: "warnings",
			tone: "warn",
			title: warningItem.title,
			children: warningsOpen === true
				? h("ul", { key: "list", className: "ov-health-warnings" }, warningItem.warnings.map((warning, index) => h(
					"li",
					{ key: index, className: "ov-health-warning" },
					warning,
				)))
				: warningItem.desc,
			action: h("button", {
				key: "toggle",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "toggle-warnings",
				"aria-expanded": warningsOpen === true,
				onClick: () => setWarningsOpen((prev) => prev !== true),
			}, warningsToggleLabel),
		});
	return h(Card, {
		title: t("ovHealthTitle"),
		sub: t("ovHealthSub"),
		actions: flush,
		children: [
			warningBanner,
			h("ul", { key: "list", className: "ov-health" }, rows.map((item) => h("li", {
				key: item.key,
				className: "ov-health-row",
				"data-tone": item.tone,
			}, [
				h("span", {
					key: "dot",
					className: "ov-health-dot ov-health-dot-" + item.tone,
					"aria-hidden": "true",
				}),
				h("div", { key: "main", className: "ov-health-main" }, [
					h("span", { key: "title", className: "ov-health-title" }, item.title),
					h("span", { key: "desc", className: "ov-health-desc" }, item.desc),
				]),
			]))),
		],
	});
}
