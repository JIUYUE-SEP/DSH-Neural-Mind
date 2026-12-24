/**
 * 「配置 → 本地模型」面板:推理内核装卸 / 清单 / 后台下载进度 / 校验 / 一键填入。
 *
 * 四条约束都是实测踩出来的,别按"顺手"改:
 *
 * 1. **下载在宿主半是后台任务**。POST 只回 `{ ok:true, started:true }`,进度全靠这里轮询
 *    `models`。所以只在**真的有下载进行中**时每 1.5 秒拉一次,没有任务就停——常驻定时器
 *    会让整页空转,而 99% 的时间什么都没发生。
 * 2. **`phase:"starting"` 也算进行中**。宿主半的 `download()` 先 `mkdir` 才建内部 job,
 *    这段窗口里 `status()` 还是 null;若这时停掉轮询,605 MB 的下载在界面上就消失了。
 *    宿主半为此补了占位 job(`lib/api/models.js` 的 `jobOf`),这里按下不发地照轮。
 * 3. **`note` 原样展示,不截断**。每个模型的 note 写的是"选它的代价"(512 token 会截断
 *    长记忆 / 32K 上下文吃掉几 GB 显存)。省略会让用户以为那是广告词,而选错模型的代价
 *    是一次几百 MB 的重下。
 * 4. **路径与「使用这个模型」走现有设置写入通道**(`mutate` 的 ops),不在这里另开一条写
 *    配置的路;写完提示热重建(这些键都是 volatile,保存即原地重建,不需要手动重载)。
 *
 * 另外一块是**「推理内核」**(`InferenceKernel`):`node-llama-cpp` 不能当 pnpm 依赖装
 * (安装脚本被 DSH 的 pnpm 拦,批准执行又在 Electron 里跑不起来),所以由插件自己从 npm
 * registry 拉 tarball、校验 sha512、解包到 `DSH_HOME/neural-mind-runtime/`,之后按绝对
 * 路径 import。它和模型下载是两件事:内核是**可选组件**,没有它走端点路照常工作。
 * 清单只覆盖 Windows x64:平台不匹配时宿主半直接拒绝安装,面板只显示原因、不给安装按钮
 * (装了也只会在 `getLlama()` 抛 `NoBinaryFoundError`);目录里若真有一套内核,卸载仍然给。
 */
import { react, api, cx } from "./runtime.js";
import { Bar, Chip } from "./components.js";

/** 有任务在跑时两次轮询的间隔(毫秒);没有任务时**不排下一拍**。 */
const POLL_MS = 1500;

/** "下载还在进行"的相位(与 `lib/api/models.js` 的 LIVE_PHASES 同一口径)。 */
const LIVE_PHASES = ["starting", "downloading", "verifying"];

const isLive = (job) => job !== null && job !== undefined && LIVE_PHASES.indexOf(job.phase) !== -1;

/** 体积显示:按 MiB 取整(与清单 note 里的"605 MB"同一口径,免得同一个模型三个数)。 */
const mbOf = (bytes) => {
	const n = Number(bytes);
	return Number.isFinite(n) && n >= 0 ? String(Math.round(n / 1048576)) : "—";
};

/** 百分比(0–100 的整数);总数为 0 时给 0,不显示 NaN%。 */
const percentOf = (job) => {
	const total = Number(job?.total) || 0;
	const done = Number(job?.received) || 0;
	return total > 0 ? Math.max(0, Math.min(100, Math.floor((done / total) * 100))) : 0;
};

/** 进度文案:三个相位各说一句话(verifying / starting 没有百分比可算)。 */
function progressText(t, job) {
	if (job.phase === "verifying") return t("modelVerifying");
	if (job.phase === "starting") return t("modelPhaseStarting");
	return t("modelProgress", { percent: percentOf(job), done: mbOf(job.received), total: mbOf(job.total) });
}

/** 比较两个路径是不是同一个文件(Windows 分隔符与大小写不敏感)。 */
const normPath = (value) => String(value ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/**
 * 清单 + 当前任务的读取器。
 *
 * 与 runtime.js 的 `useApi` 有两点不同(照 `useConfigApi` 的理由):effect 里**不**同步
 * setState(迷你渲染器把 effect 放在渲染过程中执行,同步 setState 会打乱 hooks 槽位);
 * 并且**自己续拍**——每次落地后若仍在下载,才排下一次定时器,卸载/重载时清掉。
 */
function useModelsFeed(refreshKey) {
	const { useState, useEffect } = react;
	const [state, setState] = useState({ data: null, error: "", loading: true });
	const [tick, setTick] = useState(0);
	const [seq] = useState(() => ({ n: 0 }));
	useEffect(() => {
		let timer = null;
		let alive = true;
		const mine = ++seq.n;
		const load = () => {
			api("models")
				.then((data) => {
					if (!alive || mine !== seq.n) return;
					setState({ data, error: "", loading: false });
					if (isLive(data?.job)) timer = setTimeout(load, POLL_MS);
				})
				.catch((error) => {
					if (!alive || mine !== seq.n) return;
					// 轮询中途失败停在上一份快照上并如实报错:抖一下就把清单清空,用户会以为模型没了。
					// 也刻意**不**续拍——失败就停,别对着一个挂掉的接口每 1.5 秒重试。
					setState((prev) => ({ data: prev.data, error: String(error?.message ?? error), loading: false }));
				});
		};
		load();
		return () => {
			alive = false;
			if (timer !== null) clearTimeout(timer);
		};
	}, [refreshKey, tick]);
	return { ...state, reload: () => setTick((n) => n + 1) };
}

// ── 推理内核(node-llama-cpp):可选组件,由插件自己装卸 ─────────────────────

/**
 * 内核的轮询间隔。包里总共 65 个、下载约 48 MB(实测 tarball 合计 48.1 MB),比模型(几百 MB)快得多;1.5 秒既够密,
 * 又不会把 `runtimeStatus` 打成高频接口(与模型清单同一档)。
 */
/**
 * 内核面板的兜底文案该用哪一条。
 *
 * `unknown action` 是**插件更新了宿主半却没重载**的典型症状:浏览器半走 HMR 会立刻变新,
 * 而宿主的 `lib/api.js` 是启动时 import 进内存的,改磁盘不会让它重新加载。
 * 这种情况下让用户去重启 DSH,比让他对着"接口不可用"猜要有效得多。
 */
/** 状态 → 词典 key;认不出的状态不给文案(不猜)。 */
const embedderStatusKey = (status) => (status === "ready" ? "modelStatusReady"
	: status === "failed" ? "modelStatusFailed"
		: status === "loading" ? "modelStatusLoading" : "");

/**
 * 单路的一段文案。`named` 为 true 时打头写路名(内置 / 外部),内置那一路把 GPU/CPU
 * 跟在路名后面(「内置 CPU」);为 false 时与改动前的单路渲染逐字一致(「CPU · 1024 维 · …」)。
 * 返回 `{ name, text, title }`:text 为空串 = 这一路没有任何可显示字段;title 只放失败原因。
 */
function embedderLaneSegment(t, kind, lane, named) {
	const name = t(kind === "local" ? "modelLaneLocal" : "modelLaneExternal");
	const parts = [];
	const backend = String(lane?.backend ?? "");
	const backendText = backend === "gpu" ? t("modelBackendGpu") : backend === "cpu" ? t("modelBackendCpu") : "";
	if (named) {
		// 路名是事实(这一路配了),不是猜出来的:即便设备/维度都拿不到也照写。
		parts.push(backendText === "" ? name : name + " " + backendText);
	} else if (backendText !== "") {
		parts.push(backendText);
	}
	const dim = Number.isInteger(lane?.dimension) ? String(lane.dimension) : "";
	if (dim !== "") parts.push(dim + " " + t("modelDimUnit"));
	const model = String(lane?.model ?? "");
	if (model !== "") parts.push(model);
	const statusKey = embedderStatusKey(String(lane?.status ?? ""));
	if (statusKey !== "") parts.push(t(statusKey));
	return { name, text: parts.join(" · "), title: String(lane?.failure ?? "") };
}

/** 旧快照(没有 lanes)的渲染:与改动前逐字一致,别顺手改文案。 */
function embedderFlatSegment(t, info) {
	const parts = [];
	const backend = String(info.backend ?? "");
	if (backend === "gpu") parts.push(t("modelBackendGpu"));
	else if (backend === "cpu") parts.push(t("modelBackendCpu"));
	const dim = Number.isInteger(info.dimension) ? String(info.dimension) : "";
	if (dim !== "") parts.push(dim + " " + t("modelDimUnit"));
	const model = String(info.model ?? "");
	if (model !== "") parts.push(model);
	const statusKey = embedderStatusKey(String(info.status ?? ""));
	if (statusKey !== "") parts.push(t(statusKey));
	return { text: parts.join(" · "), title: String(info.failure ?? "") };
}

/**
 * 「当前推理」一行。
 *
 * 真相源是宿主快照的 `lanes`(双后端时顶层字段恒取自公开首选路,通常是没有 GPU/CPU
 * 可言的外部端点,只看顶层会让内置那一路"跑在哪"从面板上消失)。
 *  - 双路:固定按「内置 → 外部」显示两段,用 " | " 隔开,各段自带路名;
 *  - 单路:不带路名,保持改动前的外观;
 *  - 旧快照(没有 lanes):退回顶层扁平字段。
 * 任何字段缺失都只是少显示一段,绝不猜一个值出来——猜错的 GPU 标签比不显示更害人。
 */
function renderEmbedderLine(h, t, info) {
	if (info === null || info === undefined) return null;
	const lanes = info.lanes !== null && typeof info.lanes === "object" ? info.lanes : null;
	const segments = [];
	const titles = [];
	if (lanes !== null) {
		const present = ["local", "external"].filter((kind) => lanes[kind] !== null && lanes[kind] !== undefined);
		const named = present.length > 1;
		for (const kind of present) {
			const segment = embedderLaneSegment(t, kind, lanes[kind], named);
			if (segment.text === "") continue;
			segments.push(segment.text);
			if (segment.title !== "") titles.push(named ? segment.name + ": " + segment.title : segment.title);
		}
	}
	if (segments.length === 0) {
		// 旧快照(没有 lanes)或 lanes 里没有任何可显示字段:退回顶层扁平字段。
		const flat = embedderFlatSegment(t, info);
		if (flat.text === "") return null;
		segments.push(flat.text);
		if (flat.title !== "") titles.push(flat.title);
	}
	const title = titles.join(" | ");
	return h("div", { className: "cfg-model-hint", key: "embedder", "data-embedder-line": "1", title: title === "" ? undefined : title }, [
		h("span", { key: "label" }, t("modelEmbedderLabel") + " · "),
		h("span", { key: "value" }, segments.join(" | ")),
	]);
}

export function kernelErrorKeyOf(message) {
	return /unknown action/i.test(String(message ?? '')) ? "kernelErrorStaleHost" : "kernelErrorHint";
}

const KERNEL_POLL_MS = 1500;

/**
 * "安装还在进行"的判据:**只排除终态**。契约里进行中的相位是 `downloading` /
 * `extracting`,但这里按"没到 `done` / `failed` 就算进行中"判断——宿主半以后加一个
 * 过渡相位(比如建目录那几毫秒的 `starting`),面板不会因为不认识就停掉轮询、
 * 把整次安装从界面上弄丢(模型下载那边踩过同一个坑,见上面的约束 2)。
 */
const isKernelLive = (job) => job !== null && job !== undefined
	&& job.phase !== "done" && job.phase !== "failed";

/** 进度百分比:**按包数**算,与文案里的 `done/total` 同一口径(不拿字节数另算一遍)。 */
const kernelPercentOf = (job) => {
	const total = Number(job?.total) || 0;
	const done = Number(job?.done) || 0;
	return total > 0 ? Math.max(0, Math.min(100, Math.floor((done / total) * 100))) : 0;
};

/** 进度文案:阶段一句话(下载 / 解包)+ 包数与已下载体积。 */
function kernelProgressText(t, job) {
	const phase = job.phase === "extracting" ? t("kernelPhaseExtracting")
		: job.phase === "downloading" ? t("kernelPhaseDownloading")
			: t("kernelInstalling");
	return phase + " · " + t("kernelProgress", {
		done: String(Number(job.done) || 0),
		total: String(Number(job.total) || 0),
		mb: mbOf(job.bytes),
	});
}

/**
 * 内核状态的读取器。姿势与 `useModelsFeed` 完全一致(理由见那里的注释):effect 里
 * **不**同步 setState(effect 在迷你渲染器里是渲染期执行的),自己续拍,卸载即停。
 *
 * 唯一的附加规则:`job.phase === "done"` 但 `installed` 还是 false 时**立刻补读一次**
 * (只补一次,不排定时器)。`installed` 由宿主半 stat 安装目录算出来,与 job 落 `done`
 * 严格同一拍的概率不高,但两边一旦错开,面板就会停在"安装完成 / 未安装"这种自相矛盾
 * 的状态上,而且不再轮询、自己好不了。
 */
function useKernelFeed(refreshKey) {
	const { useState, useEffect } = react;
	const [state, setState] = useState({ data: null, error: "", loading: true });
	const [tick, setTick] = useState(0);
	const [seq] = useState(() => ({ n: 0 }));
	useEffect(() => {
		let timer = null;
		let alive = true;
		let settled = false;
		const mine = ++seq.n;
		const load = () => {
			api("runtimeStatus")
				.then((data) => {
					if (!alive || mine !== seq.n) return;
					setState({ data, error: "", loading: false });
					if (isKernelLive(data?.job)) {
						timer = setTimeout(load, KERNEL_POLL_MS);
						return;
					}
					if (data?.job?.phase === "done" && data.installed !== true && !settled) {
						settled = true;
						load();
					}
				})
				.catch((error) => {
					if (!alive || mine !== seq.n) return;
					// 同模型清单:失败停在上一份快照并如实报错,且**不续拍**——别对着一个
					// 挂掉的接口每 1.5 秒重试。
					setState((prev) => ({ data: prev.data, error: String(error?.message ?? error), loading: false }));
				});
		};
		load();
		return () => {
			alive = false;
			if (timer !== null) clearTimeout(timer);
		};
	}, [refreshKey, tick]);
	return { ...state, reload: () => setTick((n) => n + 1) };
}

/**
 * 「推理内核」块:未装 → 一键安装;安装中 → 包数进度;装好 → 版本 / 目录 / 卸载;
 * 失败 → 原因原文 + 重试。四态都由 `runtimeStatus` 一份快照推导,不带本地真相。
 *
 * **为什么没有「取消」**:契约里内核只有 `runtimeInstall` / `runtimeRemove` /
 * `runtimeStatus` 三个动作,没有中断。放一个点了必然失败的按钮比不放更糟,所以安装中
 * 只给进度,并如实告诉用户"这一步会跑到结束、关掉页面不影响服务端"。
 *
 * **为什么不在按钮回调里 await 安装**:`runtimeInstall` 立刻回 `{ started:true }`,
 * await 到结束会撞网关/浏览器超时,这期间也拿不到任何进度;进度只来自轮询的 `job`。
 */
export function InferenceKernel({ t, refreshKey = 0, disabled }) {
	const { h, useState } = react;
	const feed = useKernelFeed(refreshKey);
	const [busy, setBusy] = useState("");
	const [note, setNote] = useState(null);
	// 卸载内核是危险动作:两步确认在按钮原地展开(后果说明 + 确认/取消),不用原生 confirm。
	const [confirmRemove, setConfirmRemove] = useState(false);

	const data = feed.data;
	const job = data?.job ?? null;
	const installed = data?.installed === true;
	const live = isKernelLive(job);
	const failed = job !== null && job.phase === "failed";
	// 任务收了尾却没装成:当成"停止"态处理,给重试,而不是假装未安装从头再来。
	const stopped = !live && !failed && job !== null && job.phase === "done" && !installed;
	const readonly = disabled === true;
	// 旧快照(没有 supported 字段)按"平台没问题"处理,与改动前逐字一致;只有宿主明确说
	// `false` 时才收起安装按钮——平台不对时装了也只会抛 NoBinaryFoundError。
	const supported = data?.supported !== false;
	const version = typeof data?.version === "string" ? data.version.trim() : "";
	const dir = typeof data?.dir === "string" ? data.dir.trim() : "";
	const entry = typeof data?.entry === "string" ? data.entry.trim() : "";

	const mode = feed.loading === true && data === null ? "loading"
		: data === null ? "error"
			: live ? "installing"
				: failed ? "failed"
					: installed ? "installed"
						: stopped ? "stopped"
							: "missing";

	const say = (tone, text) => setNote({ tone, text });

	/** 起安装:POST 立刻返回,进度交给轮询;已在跑时宿主半回 `ok:false` + 原因,不是"装到一半炸了"。 */
	const install = () => {
		if (busy !== "" || readonly) return;
		setBusy("install");
		setNote(null);
		api("runtimeInstall")
			.then((result) => {
				// 契约里 busy 还可以是 `{ ok:true, started:false, reason:'busy' }`(当前宿主半回的是
				// `ok:false`,走下面的 catch);两种形状都接得住,别让一次重复点击变成红色报错以外的状态。
				if (result?.started === false) say("hint", t("kernelBusy"));
				feed.reload();
			})
			.catch((error) => say("error", t("kernelInstallFailed") + ": " + String(error?.message ?? error)))
			.finally(() => setBusy(""));
	};

	/** 卸载:两步确认的第二步(真正发请求);第一步只把按钮原地换成后果说明 + 确认/取消。 */
	const removeNow = () => {
		if (busy !== "" || readonly) return;
		setConfirmRemove(false);
		setBusy("remove");
		setNote(null);
		api("runtimeRemove")
			.then((result) => {
				say("ok", result?.removed === true ? t("kernelRemoved") : t("kernelRemoveNothing"));
				feed.reload();
			})
			.catch((error) => say("error", t("kernelRemoveFailed") + ": " + String(error?.message ?? error)))
			.finally(() => setBusy(""));
	};

	// ── 头:标题 + 状态徽章 + 该状态唯一能做的那个动作 ───────────────────
	const chips = [];
	if (mode === "installing") chips.push(h(Chip, { key: "chip", tone: "warn", children: t("kernelInstalling") }));
	else if (mode === "installed") chips.push(h(Chip, { key: "chip", tone: "ok", children: t("kernelInstalled") }));
	else if (mode === "failed") chips.push(h(Chip, { key: "chip", tone: "error", children: t("kernelFailed") }));
	else if (mode === "missing" || mode === "stopped" || mode === "error") {
		chips.push(h(Chip, { key: "chip", tone: "muted", children: t("kernelNotInstalled") }));
	}

	const actions = [];
	if (mode === "missing") {
		if (supported) {
			actions.push(h("button", {
				key: "install",
				type: "button",
				className: "mem-btn mem-btn-sm mem-btn-primary",
				"data-kernel-action": "install",
				disabled: busy !== "" || readonly,
				title: readonly ? t("configReadonly") : undefined,
				onClick: install,
			}, busy === "install" ? t("kernelInstalling") : t("kernelInstall")));
		}
	} else if (mode === "failed" || mode === "stopped") {
		// 平台不可用时重试必然还是被拒:不给一个点了必失败的按钮。
		if (supported) {
			actions.push(h("button", {
				key: "retry",
				type: "button",
				className: "mem-btn mem-btn-sm mem-btn-primary",
				"data-kernel-action": "retry",
				disabled: busy !== "" || readonly,
				title: readonly ? t("configReadonly") : undefined,
				onClick: install,
			}, busy === "install" ? t("kernelInstalling") : t("commonRetry")));
		}
	} else if (mode === "installed") {
		// 卸载不看平台:目录里真有一套内核(比如从 Windows 拷过来的 DSH_HOME),仍要能清掉。
		if (confirmRemove === true) {
			actions.push(h("span", {
				key: "confirm-hint",
				className: "cfg-confirm-hint",
				"data-kernel-confirm": "true",
				role: "status",
			}, t("kernelRemoveConfirm")));
			actions.push(h("button", {
				key: "remove-confirm",
				type: "button",
				className: "mem-btn mem-btn-sm mem-btn-danger",
				"data-kernel-action": "remove-confirm",
				disabled: busy !== "" || readonly,
				onClick: removeNow,
			}, busy === "remove" ? t("kernelRemoving") : t("kernelRemoveConfirmOk")));
			actions.push(h("button", {
				key: "remove-cancel",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-kernel-action": "remove-cancel",
				disabled: busy !== "",
				onClick: () => setConfirmRemove(false),
			}, t("commonCancel")));
		} else {
			actions.push(h("button", {
				key: "remove",
				type: "button",
				className: "mem-btn mem-btn-sm mem-btn-danger",
				"data-kernel-action": "remove",
				disabled: busy !== "" || readonly,
				title: readonly ? t("configReadonly") : undefined,
				onClick: () => {
					if (busy !== "" || readonly) return;
					setNote(null);
					setConfirmRemove(true);
				},
			}, busy === "remove" ? t("kernelRemoving") : t("kernelRemove")));
		}
	} else if (mode === "error") {
		actions.push(h("button", {
			key: "refresh",
			type: "button",
			className: "mem-btn mem-btn-sm mem-btn-ghost",
			"data-kernel-action": "refresh",
			onClick: feed.reload,
		}, t("commonRefresh")));
	}

	const body = [];
	// 平台不可用是**这一版根本没有对应内核**,不是"装的时候出错了":说清原因,再让下面的
	// 已安装 / 失败细节照常显示(已安装时卸载按钮仍然在)。
	if (data !== null && !supported) {
		body.push(h("div", { className: "mem-msg mem-msg-error", key: "unsupported", role: "alert", "data-kernel-state": "unsupported" },
			t("kernelUnsupported")));
	}
	if (mode === "loading") {
		body.push(h("div", { className: "mem-hint", key: "loading" }, t("kernelLoading")));
	} else if (mode === "error") {
		body.push(h("div", { className: "mem-msg mem-msg-error", key: "error", role: "alert" },
			t("kernelError") + ": " + feed.error));
		body.push(h("div", { className: "mem-hint", key: "error-hint" }, t(kernelErrorKeyOf(feed.error))));
	} else if (mode === "installing") {
		body.push(h("div", { className: "cfg-model-progress", key: "progress" }, [
			h("div", { className: "cfg-model-progress-line", key: "line" }, kernelProgressText(t, job)),
			h(Bar, { key: "bar", value: kernelPercentOf(job), max: 100 }),
		]));
		// 不装取消按钮的理由要当面说清,否则用户只会以为按钮漏了。
		body.push(h("div", { className: "mem-hint", key: "no-cancel" }, t("kernelNoCancelHint")));
	} else if (mode === "failed") {
		body.push(h("div", { className: "mem-msg mem-msg-error", key: "failed", role: "alert" },
			t("kernelFailed") + ": " + String(job?.error ?? "")));
	} else if (mode === "installed") {
		body.push(h("div", { className: "cfg-model-path", key: "meta", title: entry === "" ? undefined : entry },
			t("kernelVersion", { version: version === "" ? t("commonUnknown") : version })
			+ " · " + t("kernelDirLabel") + " " + (dir === "" ? t("commonUnknown") : dir)));
	} else if (mode === "stopped") {
		body.push(h("div", { className: "mem-hint", key: "stopped" }, t("kernelDoneNoEntry")));
	} else {
		// 未安装:两句话讲清"可选"与"装它要付什么"(体积 / 来源 / 装完换到什么)。
		// 平台不可用时这两句会把用户带到"点安装"的错误方向,所以只在 supported 时给。
		if (supported) {
			body.push(h("div", { className: "cfg-model-hint", key: "optional" }, t("kernelOptionalHint")));
			body.push(h("div", { className: "cfg-model-hint", key: "size" }, t("kernelInstallSizeHint", {
				dir: dir === "" ? "DSH_HOME/neural-mind-runtime" : dir,
			})));
		}
	}

	// 已经有一份快照、这一拍却读失败了:照上一份显示(别把装好的内核刷成"未安装"),
	// 但如实挂一行错误——否则刷新失败会被当成成功静默吞掉。
	if (data !== null && feed.error !== "") {
		body.push(h("div", { className: "mem-hint cfg-model-stale", key: "stale" },
			t("kernelError") + ": " + feed.error));
	}

	if (note !== null) {
		if (note.tone === "hint") {
			body.push(h("div", { className: "mem-hint", key: "note" }, note.text));
		} else {
			body.push(h("div", {
				key: "note",
				className: cx("mem-msg", note.tone === "ok" ? "mem-msg-ok" : "mem-msg-error"),
				role: note.tone === "ok" ? "status" : "alert",
				"data-kernel-note": note.tone,
			}, note.text));
		}
	}

	return h("div", { className: "cfg-kernel", "data-kernel-panel": mode }, [
		// 排布 / 字号沿用模型行那套 `.cfg-model-*`(同一块面板里不另造一套视觉)。
		h("div", { className: "cfg-model-row-head", key: "head" }, [
			h("span", { className: "cfg-model-title", key: "title" }, t("kernelTitle")),
			h("span", { className: "cfg-model-chips", key: "chips" }, chips),
			h("span", { className: "cfg-model-actions", key: "actions" }, actions),
		]),
		...body,
	]);
}

export function LocalModels({ t, mutate, disabled, refreshKey = 0, currentPath = "", rerankPath = "" }) {
	const { h, useState } = react;
	const feed = useModelsFeed(refreshKey);
	const [busyId, setBusyId] = useState("");
	const [note, setNote] = useState(null);
	// 重新下载(校验失败后)会删掉现有文件、从零开始:二次确认同样在原地展开,不用原生 confirm。
	const [confirmRedownloadId, setConfirmRedownloadId] = useState("");
	/**
	 * 本页内校验失败/清除的模型 id(只覆盖服务端本轮快照之前的即时反馈)。
	 *
	 * 校验失败的结论由宿主半记在实例的 corrupt 集合里,并由 `models` 清单逐行透出
	 * (`row.corrupt`);页面刷新后组件内 state 清空,必须优先采信服务端字段,否则同一坏文件
	 * 又会被显示成「已安装」且没有重新下载入口。这里的本地 state 只负责本轮点击后、清单
	 * 刷新前的即时反馈,并兼容不透出该字段的旧宿主。
	 */
	const [corrupt, setCorrupt] = useState(() => ({}));
	const markCorrupt = (id, value) => setCorrupt((prev) => {
		if (value === true) return prev[id] === true ? prev : { ...prev, [id]: true };
		if (prev[id] !== true) return prev;
		const next = { ...prev };
		delete next[id];
		return next;
	});
	const data = feed.data;
	const rows = data !== null && Array.isArray(data.rows) ? data.rows : [];
	const job = data?.job ?? null;
	const dir = typeof data?.dir === "string" ? data.dir : "";
	const mirror = typeof data?.mirror === "string" ? data.mirror : "";
	const readonly = disabled === true;
	const inUsePath = normPath(currentPath);
	const rerankInUsePath = normPath(rerankPath);

	const say = (id, tone, text) => setNote({ id, tone, text });

	/** 起下载:POST 立刻返回,进度由轮询接上。 */
	const download = (id) => {
		if (readonly || busyId !== "") return;
		setConfirmRedownloadId("");
		setBusyId(id);
		setNote(null);
		// 重下会删掉坏文件、从零开始:旧的"校验失败"结论到此不再成立。
		markCorrupt(id, false);
		api("modelDownload", { id })
			.then(() => feed.reload())
			.catch((error) => say(id, "error", String(error?.message ?? error)))
			.finally(() => setBusyId(""));
	};

	/** 取消:只停下载,不动已下载的部分(宿主半保留 .part 供续传)。 */
	const cancel = () => {
		if (busyId !== "") return;
		setBusyId("*");
		setNote(null);
		api("modelCancel")
			.then(() => feed.reload())
			.catch((error) => say("*", "error", String(error?.message ?? error)))
			.finally(() => setBusyId(""));
	};

	/** 校验:逐字节核对 sha256,结果就地显示在那一行。 */
	const verify = (id) => {
		if (busyId !== "") return;
		setConfirmRedownloadId("");
		setBusyId(id);
		setNote(null);
		api("modelVerify", { id })
			.then((result) => {
				if (result?.ok === true) {
					markCorrupt(id, false);
					say(id, "ok", t("modelVerifyOk"));
					return;
				}
				// 校验不通过 = 文件与清单不符:亮出「重新下载」,否则用户只能自己去目录里删文件。
				markCorrupt(id, true);
				say(id, "error", t("modelVerifyFailed") + ": " + String(result?.error ?? ""));
			})
			.catch((error) => {
				// 宿主半校验失败时回 body.ok=false,api() 会走这里;同样要给重下入口。
				markCorrupt(id, true);
				say(id, "error", t("modelVerifyFailed") + ": " + String(error?.message ?? error));
			})
			.finally(() => {
				setBusyId("");
				// 宿主半已更新实例内的 corrupt 结论(通过即清除、失败即记下):拉一次清单让服务端
				// 字段与本页即时反馈对齐——成功校验后旧快照里的 row.corrupt=true 要随之收起。
				feed.reload();
			});
	};

	/** 填入当前模型:路径 + 分组键两个 op 一起写(分组键不跟着换,新旧向量会被当成同一模型)。 */
	const useModel = (row) => {
		if (readonly || busyId !== "") return;
		setConfirmRedownloadId("");
		setBusyId(row.id);
		setNote(null);
		const isRerank = row.kind === "rerank";
		const ops = isRerank
			? [
				{ op: "set", path: ["rerank", "modelPath"], value: row.path },
				{ op: "set", path: ["rerank", "enabled"], value: true },
			]
			: [
				{ op: "set", path: ["semanticSearch", "localModelPath"], value: row.path },
				{ op: "set", path: ["semanticSearch", "localModelId"], value: row.id },
			];
		Promise.resolve(mutate(ops))
			.then((accepted) => {
				// 只有宿主真的接受了写入才说"已填入";长链路里 false / undefined 都不能当成功
				// (mutate 已收敛成布尔,失败原因由 writer.error 横幅统一显示,不在这里重复报)。
				if (accepted === true) say(row.id, "ok", t(isRerank ? "modelUseRerankDone" : "modelUseDone"));
			})
			.catch((error) => say(row.id, "error", String(error?.message ?? error)))
			.finally(() => setBusyId(""));
	};

	// ── 顶部:标题 + 一句话说明 + 目录/镜像的取值口径 ────────────────────
	const head = h("div", { className: "cfg-model-head", key: "head" }, [
		h("div", { className: "cfg-model-head-main", key: "main" }, [
			h("span", { className: "cfg-model-title", key: "title" }, t("modelPanelTitle")),
			h("span", { className: "cfg-model-hint", key: "hint" }, t("modelPanelHint")),
			// 依赖提示与"下载器出错"分开:这条是**常态**说明(可选内核没装),不是故障。
			h("span", { className: "cfg-model-hint", key: "dep" }, t("modelDependencyHint")),
		]),
		h("button", {
			key: "refresh",
			type: "button",
			className: "mem-btn mem-btn-sm mem-btn-ghost",
			"data-model-action": "refresh",
			onClick: feed.reload,
		}, t("commonRefresh")),
	]);

	const where = h("div", { className: "cfg-model-where", key: "where" }, [
		h("span", { key: "dir", title: t("modelDirHint") }, t("modelDirLabel") + " · " + (dir === "" ? t("commonUnknown") : dir)),
		h("span", { key: "mirror" }, t("modelMirrorLabel") + " · " + (mirror === "" ? t("modelMirrorOfficial") : mirror)),
	]);

	// 推理内核排在模型清单前面:没有它,下面的模型文件下下来也不会参与召回,
	// 所以先回答"内置推理能不能跑",再谈买哪个模型。
	const kernel = h(InferenceKernel, { key: "kernel", t, refreshKey, disabled });

	// 「当前推理跑在哪」:没有这一行,用户装了 605 MB 模型却不知道自己在 CPU 上跑,
	// 也不知道 GPU 到底生效没有。数据是只读快照,拿不到就整行不渲染。
	const embedderLine = renderEmbedderLine(h, t, data?.embedder ?? null);
	const nodes = [head, where, ...(embedderLine === null ? [] : [embedderLine]), kernel];

	if (feed.loading === true && data === null) {
		nodes.push(h("div", { className: "mem-hint", key: "loading" }, t("modelLoading")));
		return h("div", { className: "cfg-model", "data-model-panel": "list" }, nodes);
	}
	if (data === null) {
		nodes.push(h("div", { className: "mem-msg mem-msg-error", key: "error", role: "alert" },
			t("modelError") + ": " + feed.error));
		nodes.push(h("div", { className: "mem-hint", key: "error-hint" }, t("modelErrorHint")));
		return h("div", { className: "cfg-model", "data-model-panel": "list" }, nodes);
	}
	if (feed.error !== "") {
		nodes.push(h("div", { className: "mem-hint cfg-model-stale", key: "stale" },
			t("modelError") + ": " + feed.error));
	}
	if (rows.length === 0) {
		nodes.push(h("div", { className: "mem-hint", key: "empty" }, t("modelEmpty")));
	}

	// ── 每行:名称 / 体积·维度·许可 / note 原文 / 路径 / 操作 / 进度 ──────
	const rowNodes = rows.map((row) => {
		const id = String(row.id ?? "");
		const isRerank = row.kind === "rerank";
		const rowJob = job !== null && String(job.id ?? "") === id ? job : null;
		const live = isLive(rowJob);
		// 校验(sha256)阶段没有中断点:宿主半会拒绝取消,这里干脆不给那个按钮,免得点了必失败。
		const cancellable = live && rowJob.phase !== "verifying";
		const notInstalled = row.installed !== true;
		const activePath = isRerank ? rerankInUsePath : inUsePath;
		const inUse = row.installed === true && activePath !== "" && activePath === normPath(row.path);
		const rowBusy = busyId === id;
		// 校验没过:文件在、大小对,但内容与清单不符。只在"已安装"行上有意义。
		// 优先采信服务端透出的 row.corrupt(刷新后仍在),本地 state 补本轮即时反馈/旧宿主。
		const corruptNow = row.installed === true && (row.corrupt === true || corrupt[id] === true);
		const confirmingRedownload = corruptNow && confirmRedownloadId === id;

		const chips = [];
		chips.push(h(Chip, {
			key: "state",
			tone: row.installed === true ? "ok" : "muted",
			children: row.installed === true ? t("modelInstalled") : t("modelNotInstalled"),
		}));
		// 「已安装」和「损坏」可以同时成立:大小对、内容错。不标出来用户会以为它能直接用。
		if (corruptNow) chips.push(h(Chip, { key: "corrupt", tone: "error", children: t("modelVerifyFailed") }));
		if (inUse) chips.push(h(Chip, { key: "use", tone: "info", children: t("modelInUse") }));
		if (live) chips.push(h(Chip, { key: "live", tone: "warn", children: t("modelDownloading") }));

		const actions = [];
		if (confirmingRedownload) {
			actions.push(h("span", {
				key: "redownload-confirm-hint",
				className: "cfg-confirm-hint",
				"data-model-confirm": "redownload",
				"data-model-id": id,
				role: "status",
			}, t("modelRedownloadConfirm")));
			actions.push(h("button", {
				key: "redownload-confirm",
				type: "button",
				className: "mem-btn mem-btn-sm mem-btn-danger",
				"data-model-action": "redownload-confirm",
				"data-model-id": id,
				disabled: readonly || busyId !== "" || isLive(job),
				onClick: () => download(id),
			}, rowBusy ? t("modelDownloading") : t("modelRedownloadConfirmOk")));
			actions.push(h("button", {
				key: "redownload-cancel",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-model-action": "redownload-cancel",
				"data-model-id": id,
				disabled: rowBusy,
				onClick: () => setConfirmRedownloadId(""),
			}, t("commonCancel")));
		} else if (cancellable) {
			actions.push(h("button", {
				key: "cancel",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-model-action": "cancel",
				"data-model-id": id,
				disabled: busyId !== "",
				onClick: cancel,
			}, t("commonCancel")));
		} else if (notInstalled) {
			// 未安装且没有任务在跑 → 给下载;下载中的行只有取消(或校验中的纯进度)。
			actions.push(h("button", {
				key: "download",
				type: "button",
				className: "mem-btn mem-btn-sm mem-btn-primary",
				"data-model-action": "download",
				"data-model-id": id,
				disabled: readonly || busyId !== "" || isLive(job),
				title: readonly ? t("configReadonly") : undefined,
				onClick: () => download(id),
			}, rowBusy ? t("modelDownloading") : t("modelDownload")));
		} else {
			actions.push(h("button", {
				key: "verify",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-model-action": "verify",
				"data-model-id": id,
				disabled: rowBusy,
				onClick: () => verify(id),
			}, rowBusy ? t("modelVerifying") : t("modelVerify")));
			// 校验失败后的唯一自救入口:文件坏了,重下是用户真能做的事。
			if (corruptNow) {
				actions.push(h("button", {
					key: "redownload",
					type: "button",
					className: "mem-btn mem-btn-sm mem-btn-primary",
					"data-model-action": "redownload",
					"data-model-id": id,
					disabled: readonly || busyId !== "" || isLive(job),
					title: readonly ? t("configReadonly") : t("modelRedownloadHint"),
					onClick: () => {
						if (readonly || busyId !== "" || isLive(job)) return;
						setNote(null);
						setConfirmRedownloadId(id);
					},
				}, rowBusy ? t("modelDownloading") : t("modelRedownload")));
			}
			actions.push(h("button", {
				key: "use",
				type: "button",
				className: cx("mem-btn", "mem-btn-sm", inUse ? null : "mem-btn-primary"),
				"data-model-action": "use",
				"data-model-id": id,
				disabled: readonly || busyId !== "" || inUse,
				title: readonly ? t("configReadonly") : t(isRerank ? "modelUseRerankHint" : "modelUseHint"),
				onClick: () => useModel(row),
			}, t("modelUse")));
		}

		const body = [
			h("div", { className: "cfg-model-row-head", key: "head" }, [
				h("span", { className: "cfg-model-name", key: "name" }, row.label === "" ? id : row.label),
				h("span", { className: "cfg-model-chips", key: "chips" }, chips),
				h("span", { className: "cfg-model-actions", key: "actions" }, actions),
			]),
			h("div", { className: "cfg-model-meta", key: "meta" }, [
				t("modelSize", { mb: mbOf(row.bytes) }),
				...(isRerank ? [] : [t("modelDims", { n: row.dim })]),
				t("modelLicense", { license: row.license === "" ? t("commonUnknown") : row.license }),
			].join(" · ")),
			// note 原样输出:这是"选它的代价",不是广告词。
			row.note === "" ? null : h("p", { className: "cfg-model-note", key: "note" }, row.note),
		];

		if (row.installed === true && row.path !== "") {
			body.push(h("div", { className: "cfg-model-path", key: "path", title: row.path },
				t("modelFileLabel") + " · " + row.path));
		}

		if (live) {
			body.push(h("div", { className: "cfg-model-progress", key: "progress" }, [
				h("div", { className: "cfg-model-progress-line", key: "line" }, [
					h("span", { key: "text" }, progressText(t, rowJob)),
				]),
				h(Bar, { key: "bar", value: percentOf(rowJob), max: 100 }),
			]));
		} else if (rowJob !== null && rowJob.phase === "done") {
			body.push(h("div", { className: "mem-msg mem-msg-ok", key: "done", "data-model-state": "done" },
				t("modelPhaseDone")));
		} else if (rowJob !== null && rowJob.phase === "failed") {
			// 取消在宿主半是一次"下载失败"(download() 的 catch 里落 error:'已取消')。
			// 用户主动点的取消不该显示成红色报错,但也不能吞掉——如实说"取消了,可续传"。
			const cancelled = String(rowJob.error ?? "").indexOf("已取消") !== -1;
			body.push(cancelled
				? h("div", { className: "mem-hint", key: "failed", "data-model-state": "cancelled" }, t("modelCancelled"))
				: h("div", { className: "mem-msg mem-msg-error", key: "failed", role: "alert", "data-model-state": "failed" },
					t("modelPhaseFailed") + ": " + String(rowJob.error ?? "")));
		}

		if (note !== null && note.id === id) {
			body.push(h("div", {
				key: "note",
				className: cx("mem-msg", note.tone === "ok" ? "mem-msg-ok" : "mem-msg-error"),
				role: note.tone === "ok" ? "status" : "alert",
				"data-model-note": note.tone,
			}, note.text));
		}

		return h("div", { className: "cfg-model-row", key: id, "data-model-row": id }, body);
	});

	if (rowNodes.length > 0) nodes.push(h("div", { className: "cfg-model-rows", key: "rows" }, rowNodes));

	// 与具体行无关的提示(取消的延后回执、刷新失败等):统一显示在底部一行。
	if (note !== null && note.id === "*") {
		nodes.push(h("div", {
			key: "note-global",
			className: cx("mem-msg", note.tone === "ok" ? "mem-msg-ok" : "mem-msg-error"),
			role: note.tone === "ok" ? "status" : "alert",
			"data-model-note": note.tone,
		}, note.text));
	}

	return h("div", { className: "cfg-model", "data-model-panel": "list" }, nodes);
}

export default LocalModels;
