/**
 * 控制台共享数据层(§18)。
 *
 * 只做三件事:保存一份总览、把总览分发给页头/总览/各页面、在写操作成功后推进相关域的 revision。
 * 页面按 revision 重取自己的数据;外壳不再用 props 传裸 overview 快照,也不需要各面板
 * 手工刷新徽标。保留旧数据:刷新失败只标错误,不把已有看板清空。
 *
 * 每个 MemoryPage 实例各建一份 store(不放在模块级),测试/热重建/多面板互不串数据。
 */
import { react, api } from "./runtime.js";

const DOMAINS = ["memories", "notes", "rules", "soul", "profile", "identity", "audit", "recall", "config", "hot", "topics", "overview"];

function emptyRevisions() {
	return Object.fromEntries(DOMAINS.map((name) => [name, 0]));
}

export function createConsoleStore() {
	let state = {
		overview: null,
		overviewError: "",
		overviewLoading: true,
		overviewUpdatedAt: "",
		// 已确认彻底隐藏的记录 id:跨页签共享的本地墓碑。隐藏成功后立即发布,不等重载;
		// memories / about 两页据此先剔除旧行与详情正文,后续重试或失败也不会把它当缓存展示。
		hiddenIds: [],
		hideSeq: 0,
		revisions: emptyRevisions(),
	};
	let seq = 0;
	let timer = null;
	const listeners = new Set();

	const getSnapshot = () => state;
	const subscribe = (listener) => {
		if (typeof listener !== "function") return () => {};
		listeners.add(listener);
		return () => { listeners.delete(listener); };
	};
	const publish = (patch) => {
		state = { ...state, ...patch };
		for (const listener of [...listeners]) {
			try {
				listener();
			} catch {
				// 单个订阅者异常不应中断其他视图的刷新。
			}
		}
	};

	/** 重新读取 overview;保留旧数据直到新响应落地。失败只更新错误标记。 */
	async function refreshOverview() {
		const mine = ++seq;
		const hadData = state.overview !== null;
		publish({ overviewLoading: true, overviewError: hadData ? state.overviewError : "" });
		try {
			const data = await api("overview");
			if (mine !== seq) return state.overview;
			publish({
				overview: data,
				overviewError: "",
				overviewLoading: false,
				overviewUpdatedAt: new Date().toISOString(),
			});
			return data;
		} catch (error) {
			if (mine !== seq) return state.overview;
			publish({
				overviewError: String(error?.message ?? error),
				overviewLoading: false,
			});
			return state.overview;
		}
	}

	/** 配置写入被接受后的防抖重取:一次连续输入/多次写只拉一次总览。 */
	function scheduleOverviewRefresh(delay = 220) {
		if (timer !== null) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = null;
			refreshOverview();
		}, Number.isFinite(Number(delay)) ? Math.max(0, Number(delay)) : 220);
	}

	/** 只推进 revision,不立即拉 overview(由调用方决定是否 refresh)。 */
	function invalidate(...domains) {
		const revisions = { ...state.revisions };
		let changed = false;
		for (const domain of domains) {
			if (domain === "overview") continue;
			if (Object.hasOwn(revisions, domain)) {
				revisions[domain] += 1;
				changed = true;
			}
		}
		if (changed) publish({ revisions });
	}

	/** 写操作成功后:让相关域失效,并重取总览(徽标/摘要/待办计数随之更新)。 */
	function afterMutation(...domains) {
		invalidate(...domains);
		return refreshOverview();
	}

	/**
	 * 彻底隐藏成功后的共享通知:调用方传入响应里的目标 id 与 notesAffected。
	 * 一次发布同时写入墓碑、推进 notes/memories 两个域的 revision(让已挂载的两页重取),
	 * 不等重载完成;调用方随后 refreshOverview 更新总览。
	 */
	function afterHide(ids, ...domains) {
		const incoming = (Array.isArray(ids) ? ids : [ids])
			.filter((id) => typeof id === "string" && id !== "");
		const merged = [...new Set([...state.hiddenIds, ...incoming])];
		const revisions = { ...state.revisions };
		let changed = false;
		for (const domain of new Set(["notes", "memories", ...domains])) {
			if (domain !== "overview" && Object.hasOwn(revisions, domain)) {
				revisions[domain] += 1;
				changed = true;
			}
		}
		if (changed || merged.length !== state.hiddenIds.length) {
			publish({ hiddenIds: merged, hideSeq: state.hideSeq + 1, revisions });
		}
		return refreshOverview();
	}

	function cancelPending() {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
		seq += 1;
	}

	return {
		getSnapshot,
		subscribe,
		refreshOverview,
		scheduleOverviewRefresh,
		invalidate,
		afterMutation,
		afterHide,
		cancelPending,
		/** 仅测试/调试用:清空监听,不暴露给业务组件。 */
		dispose() {
			cancelPending();
			listeners.clear();
		},
	};
}

/** 订阅共享总览快照;替代旧外壳的 useApi("overview")。 */
export function useConsoleStore(store) {
	const { useSyncExternalStore } = react;
	return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
