/**
 * 记忆控制台外壳(§18)：分组导航不合并、页头只留一枚全局摘要、共享 store 管总览与失效。
 *
 * 原有九个页面全部保留为一级入口，另新增「关于用户」（全局主题笔记），按「日常使用 / 常驻设定 / 管理」分组；页签首次进入才挂载，
 * 之后保持挂载以保留筛选与草稿。跨页动作通过 onNavigate(id, target) 带一次性定位目标，
 * 例如总览的“查看”跳到记忆页并选中某条、SOUL 提议跳到对比层。
 */
import { react } from "./runtime.js";
import { Icon, Chip } from "./components.js";
import { createConsoleStore, useConsoleStore } from "./store.js";
import { healthItems } from "./overview-health.js";
import { OverviewCard } from "./overview-card.js";
import { BrowseCard } from "./browse-card.js";
import { RecallCard } from "./recall-card.js";
import { ConfigCard } from "./config-card.js";
import { ProfileCard } from "./profile-card.js";
import { AboutCard } from "./about-card.js";
import { IdentityCard } from "./identity-card.js";
import { SoulCard } from "./soul-card.js";
import { RulesCard } from "./rules-card.js";
import { AuditCard } from "./audit-card.js";

/** 十个一级入口：原有九个全部保留，新增「关于用户」紧挨「用户说明」；组只是视觉与空间分组，不隐藏任何入口。 */
export const TABS = [
	{ id: "overview", label: "navOverview", icon: "overview", group: "daily", Card: OverviewCard },
	{ id: "memories", label: "navMemories", icon: "memories", group: "daily", Card: BrowseCard },
	{ id: "recall", label: "navRecall", icon: "recall", group: "daily", Card: RecallCard },
	{ id: "profile", label: "navProfile", icon: "profile", group: "layers", Card: ProfileCard },
	{ id: "about", label: "navAbout", icon: "about", group: "layers", Card: AboutCard },
	{ id: "identity", label: "navIdentity", icon: "identity", group: "layers", Card: IdentityCard },
	{ id: "soul", label: "navSoul", icon: "soul", group: "layers", Card: SoulCard },
	{ id: "rules", label: "navRules", icon: "rules", group: "layers", Card: RulesCard },
	{ id: "config", label: "navConfig", icon: "config", group: "manage", Card: ConfigCard },
	{ id: "audit", label: "navAudit", icon: "audit", group: "manage", Card: AuditCard },
];

export const NAV_GROUPS = [
	{ id: "daily", label: "navGroupDaily" },
	{ id: "layers", label: "navGroupLayers" },
	{ id: "manage", label: "navGroupManage" },
];

const TAB_IDS = TABS.map((tab) => tab.id);

function pendingCountOf(overview, id) {
	const decisions = overview?.decisions;
	const count = id === "rules" ? decisions?.rules?.count : id === "soul" ? decisions?.soul?.count : 0;
	const n = Number(count);
	return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * 页头全局摘要：读取共享总览 + 同一份 healthItems 判定。
 * 不用四枚常驻绿 Chip；正常时给一枚「运行正常」，需注意/异常才变文案。
 */
export function globalStatusOf(t, state) {
	const data = state.overview;
	if (data === null || data === undefined) {
		if (state.overviewError !== "") return { tone: "error", text: t("headerStatusError"), kind: "error" };
		return { tone: "muted", text: t("headerStatusLoading"), kind: "loading" };
	}
	if (state.overviewError !== "") return { tone: "warn", text: t("headerStatusStale"), kind: "stale" };
	const items = healthItems({ t, data });
	const warns = items.filter((item) => item.tone === "warn").length;
	if (warns > 0) return { tone: "warn", text: t("headerStatusWarn", { n: warns }), kind: "warn", warnings: warns };
	return { tone: "ok", text: t("headerStatusOk"), kind: "ok" };
}

export function MemoryPage({ form, t }) {
	const { h, useState, useEffect, useCallback } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [store] = useState(() => createConsoleStore());
	const state = useConsoleStore(store);
	const [view, setView] = useState("overview");
	const [visited, setVisited] = useState(() => new Set(["overview"]));
	const [refreshKey, setRefreshKey] = useState(0);
	const [target, setTarget] = useState(null);

	useEffect(() => {
		store.refreshOverview();
		return () => { store.cancelPending(); };
	}, [store]);

	const go = useCallback((id, nextTarget = null) => {
		if (!TAB_IDS.includes(id)) return;
		setView(id);
		setTarget(nextTarget === null || nextTarget === undefined ? null : { ...nextTarget, at: Date.now() });
		setVisited((prev) => {
			if (prev.has(id)) return prev;
			const next = new Set(prev);
			next.add(id);
			return next;
		});
	}, []);

	const refresh = () => {
		setRefreshKey((n) => n + 1);
		store.refreshOverview();
	};

	const onTabKeyDown = (event, id) => {
		const key = event?.key;
		if (key !== "ArrowRight" && key !== "ArrowLeft" && key !== "Home" && key !== "End") return;
		if (typeof event.preventDefault === "function") event.preventDefault();
		const at = TAB_IDS.indexOf(id);
		const next = key === "Home" ? TAB_IDS[0]
			: key === "End" ? TAB_IDS[TAB_IDS.length - 1]
				: TAB_IDS[(at + (key === "ArrowRight" ? 1 : TAB_IDS.length - 1)) % TAB_IDS.length];
		go(next);
		if (typeof document !== "undefined" && typeof document.getElementById === "function") {
			const el = document.getElementById("mem-tab-" + next);
			if (el && typeof el.focus === "function") el.focus();
		}
	};

	const status = globalStatusOf(tt, state);
	const overview = state.overview;
	const loading = state.overviewLoading;
	const showGlobalError = state.overviewError !== "" && view !== "overview";
	// 兼容旧组件 prop：overview = {data,error,loading,reload}。新组件直接读 store。
	const overviewProp = {
		data: overview,
		error: state.overviewError,
		loading,
		reload: () => store.refreshOverview(),
		updatedAt: state.overviewUpdatedAt,
	};
	// 记忆页与【关于用户】共享笔记/记忆域的失效信号:任一页签的笔记或记忆发生写入(含级联隐藏),
	// 两个已挂载的卡片都会收到新的 refreshKey 重取;隐藏墓碑另由 hiddenIds/hideSeq 立即下发。
	const sharedRefreshKey = `${refreshKey}:${Number(state.revisions?.memories) || 0}:${Number(state.revisions?.notes) || 0}`;
	const navGroups = NAV_GROUPS.map((group, groupIndex) => {
		const tabNodes = TABS.filter((tab) => tab.group === group.id).map((tab) => {
			const active = view === tab.id;
			const pending = pendingCountOf(overview, tab.id);
			return h("button", {
				key: tab.id,
				id: "mem-tab-" + tab.id,
				type: "button",
				role: "tab",
				"aria-selected": active,
				"aria-controls": "mem-panel-" + tab.id,
				tabIndex: active ? 0 : -1,
				"data-tab": tab.id,
				className: "mem-tab" + (active ? " mem-tab-active" : ""),
				onClick: () => go(tab.id),
				onKeyDown: (event) => onTabKeyDown(event, tab.id),
			}, [
				h(Icon, { key: "icon", name: tab.icon, size: 15 }),
				h("span", { key: "label" }, tt(tab.label)),
				pending > 0
					? h("span", {
						key: "count",
						className: "mem-tab-count",
						title: tab.id === "rules" ? tt("badgeRulesHint") : tt("badgeSoulHint"),
						"data-badge": tab.id,
					}, String(pending))
					: null,
			]);
		});
		return h("div", {
			key: group.id,
			className: "mem-nav-group",
			"data-nav-group": group.id,
			role: "presentation",
		}, [
			groupIndex > 0 ? h("span", { key: "sep", className: "mem-nav-sep", "aria-hidden": "true" }) : null,
			h("span", { key: "label", className: "mem-nav-group-label" }, tt(group.label)),
			h("div", { key: "tabs", className: "mem-tabs-inner" }, tabNodes),
		]);
	});

	return h("section", { className: "mem-page", "aria-label": tt("tab") }, [
		h("div", { className: "mem-scroll", key: "scroll" }, [
			h("div", { className: "mem-content", key: "content" }, [
				h("header", { className: "mem-head", key: "head" }, [
					h("div", { className: "mem-head-main", key: "main" }, [
						h("h1", { className: "mem-title", key: "title" }, tt("tab")),
						h("p", { className: "mem-intro", key: "intro" }, tt("pageIntro")),
					]),
					h("div", { className: "mem-head-actions", key: "actions" }, [
						h("button", {
							key: "status",
							type: "button",
							className: "mem-global-status",
							"data-global-status": status.kind,
							"data-tone": status.tone,
							title: tt("headerStatusHint"),
							onClick: () => go("overview"),
						}, h(Chip, { key: "chip", tone: status.tone, dot: true, children: status.text })),
						h("button", {
							key: "refresh",
							type: "button",
							className: "mem-btn",
							title: tt("headerRefreshHint"),
							disabled: loading,
							"data-action": "header-refresh",
							onClick: refresh,
						}, [
							h(Icon, { key: "icon", name: "refresh", size: 14 }),
							h("span", { key: "label" }, loading ? tt("headerRefreshing") : tt("headerRefresh")),
						]),
					]),
				]),
				h("nav", {
					key: "tabs",
					className: "mem-nav",
					role: "tablist",
					"aria-label": tt("tab"),
				}, navGroups),
				showGlobalError
					? h(BannerFromGlobal, { key: "error", t: tt, state, onRetry: refresh })
					: null,
				h("div", { className: "mem-body", key: "body" }, TABS.map((tab) => h("div", {
					key: tab.id,
					id: "mem-panel-" + tab.id,
					role: "tabpanel",
					"aria-labelledby": "mem-tab-" + tab.id,
					className: "mem-panel",
					"data-panel": tab.id,
					hidden: view !== tab.id,
				}, visited.has(tab.id)
					? [h(tab.Card, {
						key: "card",
						t: tt,
						form,
						overview: overviewProp,
						refreshKey: tab.id === "memories" || tab.id === "about" ? sharedRefreshKey : refreshKey,
						hiddenIds: state.hiddenIds,
						hideSeq: state.hideSeq,
						onNavigate: go,
						target: view === tab.id ? target : null,
						store,
					})]
					: null))),
			]),
		]),
	]);
}

function BannerFromGlobal({ t, state, onRetry }) {
	const { h } = react;
	return h("div", { className: "mem-global-error" }, h("div", {
		className: "mem-banner mem-banner-error",
		role: "alert",
	}, [
		h(Icon, { key: "icon", name: "warn", size: 15 }),
		h("div", { key: "main", className: "mem-banner-main" }, [
			h("div", { key: "title", className: "mem-banner-title" }, state.overview !== null ? t("headerStaleTitle") : t("commonError")),
			h("div", { key: "text", className: "mem-banner-text" }, state.overviewError),
		]),
		h("div", { key: "action", className: "mem-banner-action" }, h("button", {
			type: "button",
			className: "mem-btn",
			onClick: onRetry,
		}, t("commonRetry"))),
	]));
}

export default MemoryPage;
