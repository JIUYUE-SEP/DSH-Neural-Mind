window.__ModuleLoader__.load({
	id: "neural-mind",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		//#region lib/client/css/base.js
	var mod_css_base_js = (function () {
		var exps = {};
/**
 * v1.15 共享样式:原子组件(components.js)与通用版式。
 * 只允许 DSH 主题令牌(--dsw-alias-*);不写死 hex 色值。
 */
const css = [
	// ── 图标与工具类 ────────────────────────────────────────────────
	".mem-icon{display:inline-block;flex:none;vertical-align:-2px}",
	".mem-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}",
	".mem-num{font-variant-numeric:tabular-nums}",
	".mem-muted{color:var(--dsw-alias-label-secondary)}",
	".mem-row{display:flex;align-items:center;gap:8px;min-width:0}",
	".mem-wrap{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}",
	".mem-col{display:flex;flex-direction:column;gap:8px;min-width:0}",
	".mem-spacer{flex:1}",

	// ── 卡片 ────────────────────────────────────────────────────────
	".mem-card{display:flex;flex-direction:column;gap:12px;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:16px 18px}",
	".mem-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}",
	".mem-card-heading{display:flex;flex-direction:column;gap:2px;min-width:0}",
	".mem-card-title{margin:0;font-size:14px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary)}",
	".mem-card-sub{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}",
	".mem-card-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}",

	// ── 提示条 / 横幅 ───────────────────────────────────────────────
	".mem-hint{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}",
	".mem-msg{border-radius:8px;padding:7px 10px;font-size:12px;line-height:18px;background:var(--dsw-alias-bg-layer-2)}",
	".mem-msg-error{color:var(--dsw-alias-state-error-primary)}",
	".mem-msg-ok{color:var(--dsw-alias-state-success-primary)}",
	".mem-banner{display:flex;align-items:flex-start;gap:8px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:9px 12px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px}",
	".mem-banner>.mem-icon{margin-top:2px}",
	".mem-banner-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}",
	".mem-banner-title{font-weight:600}",
	".mem-banner-text{color:var(--dsw-alias-label-secondary);word-break:break-word}",
	".mem-banner-action{flex:none;display:flex;align-items:center;gap:6px}",
	".mem-banner-ok{border-color:var(--dsw-alias-state-success-primary)}",
	".mem-banner-ok>.mem-icon{color:var(--dsw-alias-state-success-primary)}",
	".mem-banner-warn{border-color:var(--dsw-alias-state-warn-primary)}",
	".mem-banner-warn>.mem-icon{color:var(--dsw-alias-state-warn-primary)}",
	".mem-banner-error{border-color:var(--dsw-alias-state-error-primary)}",
	".mem-banner-error>.mem-icon{color:var(--dsw-alias-state-error-primary)}",
	".mem-banner-info>.mem-icon{color:var(--dsw-alias-link)}",

	// ── 按钮 ────────────────────────────────────────────────────────
	".mem-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:7px;padding:4px 10px;font:inherit;font-size:12px;line-height:18px;cursor:pointer;flex-shrink:0;display:inline-flex;align-items:center;gap:5px;transition:background .15s,border-color .15s}",
	".mem-btn:hover:not(:disabled){border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-interactive-bg-hover)}",
	".mem-btn:disabled{opacity:.45;cursor:default}",
	".mem-btn:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:2px}",
	".mem-btn-primary{background:var(--dsw-alias-button-primary-fill);border-color:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}",
	".mem-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-fill);opacity:.9;border-color:var(--dsw-alias-button-primary-fill)}",
	".mem-btn-ghost{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary)}",
	".mem-btn-ghost:hover:not(:disabled){color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover);border-color:transparent}",
	".mem-btn-sm{padding:2px 8px;font-size:11px;line-height:16px;border-radius:6px}",
	".mem-btn-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}",

	// ── 输入控件 ────────────────────────────────────────────────────
	".mem-input{flex:1;min-width:0;appearance:none;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-radius:7px;padding:5px 9px;font:inherit;font-size:12px;line-height:18px}",
	".mem-input::placeholder{color:var(--dsw-alias-label-tertiary)}",
	".mem-input:focus{outline:none;border-color:var(--dsw-alias-border-l2)}",
	".mem-input:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",
	"textarea.mem-input{min-height:64px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:18px}",
	".mem-select{flex:none;appearance:none;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-radius:7px;padding:4px 26px 4px 9px;font:inherit;font-size:12px;line-height:18px;cursor:pointer;background-image:linear-gradient(45deg,transparent 50%,var(--dsw-alias-label-tertiary) 50%),linear-gradient(135deg,var(--dsw-alias-label-tertiary) 50%,transparent 50%);background-position:calc(100% - 13px) 50%,calc(100% - 9px) 50%;background-size:4px 4px,4px 4px;background-repeat:no-repeat}",
	".mem-select:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",

	// 配置字段行(配置面板复用;其余面板也可用)
	".mem-field{display:flex;align-items:flex-start;gap:12px;min-width:0}",
	".mem-field-label{flex-shrink:0;width:190px;padding-top:5px;font-size:12px;display:flex;flex-direction:column;gap:2px;min-width:0}",
	".mem-field-name{font-weight:500;color:var(--dsw-alias-label-primary)}",
	".mem-field-desc{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:15px}",
	".mem-field-ctl{flex:1;display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}",
	".mem-field-full{flex-basis:100%;min-width:0}",

	// ── 徽章 / 胶囊 ─────────────────────────────────────────────────
	".mem-badge{border:1px solid var(--dsw-alias-border-l2);border-radius:999px;padding:0 6px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);flex-shrink:0;white-space:nowrap;display:inline-flex;align-items:center;gap:4px}",
	".mem-badge-ok{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}",
	".mem-badge-warn{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}",
	".mem-badge-error{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}",
	".mem-badge-info{color:var(--dsw-alias-link);border-color:var(--dsw-alias-link)}",
	".mem-badge-muted{color:var(--dsw-alias-label-secondary)}",
	".mem-chip{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;white-space:nowrap;max-width:100%;min-width:0}",
	".mem-chip-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}",
	".mem-chip-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary);flex:none}",
	".mem-chip-ok .mem-chip-dot{background:var(--dsw-alias-state-success-primary)}",
	".mem-chip-warn .mem-chip-dot{background:var(--dsw-alias-state-warn-primary)}",
	".mem-chip-error .mem-chip-dot{background:var(--dsw-alias-state-error-primary)}",
	".mem-chip-info .mem-chip-dot{background:var(--dsw-alias-link)}",
	".mem-chip-ok{color:var(--dsw-alias-label-primary)}",
	".mem-chip-warn{border-color:var(--dsw-alias-state-warn-primary)}",
	".mem-chip-error{border-color:var(--dsw-alias-state-error-primary)}",
	".mem-chip-accent{border-color:var(--dsw-alias-link);color:var(--dsw-alias-link)}",
	".mem-chip-accent .mem-chip-dot{background:var(--dsw-alias-link)}",

	// ── KPI / 网格 ─────────────────────────────────────────────────
	".mem-stat-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px}",
	".mem-stat{display:flex;flex-direction:column;gap:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:12px 14px;min-width:0}",
	".mem-stat-label{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary);display:flex;align-items:center;gap:5px}",
	".mem-stat-value{font-size:22px;line-height:28px;font-weight:600;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;word-break:break-word}",
	".mem-stat-sub{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".mem-stat-warn .mem-stat-value{color:var(--dsw-alias-state-warn-primary)}",
	".mem-stat-error .mem-stat-value{color:var(--dsw-alias-state-error-primary)}",
	".mem-stat-ok .mem-stat-value{color:var(--dsw-alias-label-primary)}",
	".mem-stat-muted .mem-stat-value{color:var(--dsw-alias-label-secondary);font-size:17px;line-height:24px}",
	".mem-grid{display:grid;gap:12px;min-width:0}",
	".mem-grid-2{grid-template-columns:repeat(2,minmax(0,1fr))}",
	".mem-grid-3{grid-template-columns:repeat(3,minmax(0,1fr))}",
	".mem-grid-side{grid-template-columns:minmax(0,1.45fr) minmax(0,1fr)}",

	// ── 工具条 / 搜索框 ─────────────────────────────────────────────
	".mem-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}",
	".mem-search{flex:1;min-width:180px;height:36px;display:flex;align-items:center;gap:8px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-1);transition:border-color .15s}",
	".mem-search:hover{border-color:var(--dsw-alias-border-l2)}",
	".mem-search:focus-within{border-color:var(--dsw-alias-border-l2)}",
	".mem-search-input{flex:1;min-width:0;border:0;background:0 0;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;outline:none;padding:0}",
	".mem-search-input::placeholder{color:var(--dsw-alias-label-tertiary)}",
	".mem-search-icon{color:var(--dsw-alias-label-tertiary);flex:none;display:block}",
	".mem-search-clear{border:0;background:0 0;color:var(--dsw-alias-label-tertiary);font-size:15px;line-height:1;cursor:pointer;padding:2px 4px;border-radius:4px;flex:none}",
	".mem-search-clear:hover{color:var(--dsw-alias-label-primary)}",
	".mem-btn-toolbar{height:36px;padding:0 12px;border-radius:10px;font-size:13px}",

	// ── 空态 / 骨架 ─────────────────────────────────────────────────
	".mem-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:34px 20px;text-align:center;color:var(--dsw-alias-label-secondary)}",
	".mem-empty-icon{color:var(--dsw-alias-label-tertiary);margin-bottom:2px}",
	".mem-empty-title{font-size:13px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-secondary)}",
	".mem-empty-hint{font-size:12px;line-height:18px;max-width:520px}",
	".mem-empty-action{margin-top:6px;display:flex;gap:6px}",
	".mem-skeleton{display:flex;flex-direction:column;gap:8px;padding:4px 0}",
	".mem-skeleton-line{height:12px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);animation:mem-skeleton-pulse 1.4s ease-in-out infinite}",
	"@keyframes mem-skeleton-pulse{0%,100%{opacity:.55}50%{opacity:1}}",

	// ── 占比条 ──────────────────────────────────────────────────────
	".mem-bar{height:7px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;min-width:0}",
	".mem-bar-fill{height:100%;border-radius:999px;background:var(--dsw-alias-link);transition:width .2s}",
	".mem-bar-warn .mem-bar-fill{background:var(--dsw-alias-state-warn-primary)}",
	".mem-bar-ok .mem-bar-fill{background:var(--dsw-alias-state-success-primary)}",
	".mem-bar-muted .mem-bar-fill{background:var(--dsw-alias-label-tertiary)}",

	// ── 折叠分组(components.js 的 Section;配置/召回/总览共用)──────────
	".mem-section{display:flex;flex-direction:column;border-top:1px solid var(--dsw-alias-border-l1)}",
	".mem-section-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding-top:8px}",
	".mem-section-title{display:inline-flex;align-items:center;gap:5px;font-weight:600;font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);cursor:pointer;user-select:none;border-radius:6px}",
	".mem-section-title:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:2px}",
	".mem-section-chev{color:var(--dsw-alias-label-tertiary);transition:transform .15s}",
	".mem-section-open .mem-section-chev{transform:rotate(90deg)}",
	".mem-section-count{font-size:10px;line-height:15px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border-radius:999px;padding:0 6px}",
	".mem-section-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}",
	".mem-section-actions{margin-left:auto;display:inline-flex;align-items:center;gap:6px}",
	".mem-section-body{display:flex;flex-direction:column;gap:8px;padding:8px 0 2px}",

	// ── 面板开关(SOUL 卡沿用;保持旧类名兼容)────────────────────────
	".mem-switch{display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}",
	".mem-switch .dot{width:22px;height:13px;border-radius:999px;background:var(--dsw-alias-border-l3);position:relative;flex-shrink:0;transition:background .15s}",
	".mem-switch .dot::after{content:'';position:absolute;top:1.5px;left:2px;width:10px;height:10px;border-radius:50%;background:#fff;transition:left .15s}",
	".mem-switch[data-on='true'] .dot{background:var(--dsw-alias-state-success-primary)}",
	".mem-switch[data-on='true'] .dot::after{left:10px}",
	".mem-switch[data-disabled='true']{opacity:.45;cursor:default}",
	".mem-switch:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:2px;border-radius:6px}",

	// ── 响应式 ──────────────────────────────────────────────────────
	"@media (max-width:900px){.mem-grid-2,.mem-grid-3,.mem-grid-side{grid-template-columns:minmax(0,1fr)}.mem-field{flex-direction:column;gap:4px}.mem-field-label{width:auto}}",
	"@media (max-width:640px){.mem-stat-grid{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}.mem-toolbar{gap:6px}}",
].join("");
		exps["css"] = css;
		return exps;
	})();
		//#endregion
		//#region lib/client/css/shell.js
	var mod_css_shell_js = (function () {
		var exps = {};
/**
 * 控制台外壳样式(§18)：页头、一枚全局摘要、三组九个一级入口、面板容器。
 * 只用 DSH 主题令牌；宽屏三组同排，窄屏按组折行，不隐藏入口。
 */
const css = [
	".mem-page{display:flex;flex-direction:column;width:100%;height:100%;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5}",
	".mem-scroll{flex:1;min-height:0;overflow:auto;scrollbar-gutter:stable}",
	".mem-content{max-width:1200px;margin:0 auto;padding:26px clamp(20px,3.5vw,40px) 56px;display:flex;flex-direction:column;gap:16px;box-sizing:border-box}",
	".mem-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px 18px;flex-wrap:wrap}",
	".mem-head-main{display:flex;flex-direction:column;gap:4px;min-width:0}",
	".mem-title{margin:0;font-size:22px;line-height:30px;font-weight:600;letter-spacing:.2px}",
	".mem-intro{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);max-width:760px}",
	".mem-head-actions{display:flex;align-items:center;gap:8px;flex:none;padding-top:2px}",
	".mem-global-status{appearance:none;border:0;background:0 0;padding:0;border-radius:999px;cursor:pointer;display:inline-flex;align-items:center}",
	".mem-global-status:hover{opacity:.86}",
	".mem-global-status:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:2px}",
	".mem-nav{display:flex;flex-wrap:wrap;align-items:center;gap:8px 20px;min-width:0}",
	".mem-nav-group{display:flex;align-items:center;gap:7px;min-width:0;max-width:100%}",
	".mem-nav-sep{display:none}",
	".mem-nav-group-label{font-size:11px;line-height:18px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;letter-spacing:.2px}",
	".mem-tabs-inner{display:flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--dsw-alias-border-l1);border-radius:11px;background:var(--dsw-alias-bg-layer-1);min-width:0;max-width:100%;overflow-x:auto;scrollbar-width:none}",
	".mem-tabs-inner::-webkit-scrollbar{display:none}",
	".mem-tab{appearance:none;border:0;border-radius:8px;height:30px;padding:0 10px;background:0 0;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;transition:background .15s,color .15s;flex:none}",
	".mem-tab:hover{color:var(--dsw-alias-label-primary)}",
	".mem-tab:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",
	".mem-tab-active{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:0 1px 2px rgba(0,0,0,.08)}",
	".mem-tab-count{font-size:10px;line-height:15px;min-width:15px;height:15px;padding:0 4px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);display:inline-flex;align-items:center;justify-content:center;font-variant-numeric:tabular-nums}",
	".mem-tab-active .mem-tab-count{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}",
	".mem-nav-group[data-nav-group='layers'] .mem-tab-count{color:var(--dsw-alias-state-warn-primary);font-weight:600}",
	".mem-global-error{min-width:0}",
	".mem-body{display:flex;flex-direction:column;min-width:0}",
	".mem-panel{display:flex;flex-direction:column;gap:12px;min-width:0}",
	".mem-panel[hidden]{display:none}",
	"@media (max-width:760px){.mem-head-actions{width:100%;justify-content:flex-end}.mem-nav{align-items:flex-start;gap:8px 14px}.mem-title{font-size:20px;line-height:28px}}",
	"@media (max-width:540px){.mem-nav-group{flex-direction:column;align-items:flex-start;gap:3px;width:100%}.mem-tabs-inner{width:100%}}",
].join("");
		exps["css"] = css;
		return exps;
	})();
		//#endregion
		//#region lib/client/css/overview.js
	var mod_css_overview_js = (function () {
		var exps = {};
/**
 * 总览工作台样式(§18)。只使用 DSH 主题令牌；类名沿用 `.ov-` 前缀。
 */
const css = [
	".ov{display:flex;flex-direction:column;gap:12px;min-width:0}",
	".ov-allclear{display:flex;align-items:center;gap:7px;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary);padding:1px 2px;min-width:0}",
	".ov-allclear .mem-icon{color:var(--dsw-alias-state-success-primary)}",
	".ov-empty-line{font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary);padding:1px 0}",

	// ── 需要留意 ────────────────────────────────────────────────────
	".ov-issues{border-color:var(--dsw-alias-state-warn-primary)}",
	".ov-issue-row{display:flex;align-items:flex-start;gap:9px;padding:8px 2px;min-width:0}",
	".ov-issue-row+.ov-issue-row{border-top:1px solid var(--dsw-alias-border-l1)}",
	".ov-issue-main{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}",
	".ov-issue-title{font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary)}",
	".ov-issue-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".ov-issue-row>.mem-btn{flex:none;margin-top:1px}",

	// ── 需要你决定 ──────────────────────────────────────────────────
	".ov-decision-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:10px 2px;min-width:0}",
	".ov-decision-row+.ov-decision-row{border-top:1px solid var(--dsw-alias-border-l1)}",
	".ov-decision-main{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}",
	".ov-decision-title{font-size:13px;line-height:19px;font-weight:600;color:var(--dsw-alias-label-primary)}",
	".ov-decision-preview{font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".ov-decision-more{font-size:11px;line-height:17px;color:var(--dsw-alias-label-tertiary)}",
	".ov-decision-row>.mem-btn{flex:none}",

	// ── 最近入库 ────────────────────────────────────────────────────
	".ov-learned-list{display:flex;flex-direction:column;margin:0;padding:0;list-style:none;min-width:0}",
	".ov-learned-row{display:flex;align-items:center;gap:8px 10px;padding:8px 2px;min-width:0}",
	".ov-learned-row+.ov-learned-row{border-top:1px solid var(--dsw-alias-border-l1)}",
	".ov-learned-time{flex:none;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);white-space:nowrap}",
	".ov-learned-text{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".ov-learned-ws{flex:none;font-size:11px;line-height:18px;color:var(--dsw-alias-label-tertiary);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".ov-learned-row>.mem-btn{flex:none}",

	// ── 最近召回 / 注入流水 ──────────────────────────────────────────
	".ov-inj{display:flex;flex-direction:column;min-width:0}",
	".ov-inj-entry{display:flex;flex-direction:column;min-width:0}",
	".ov-inj-entry+.ov-inj-entry{border-top:1px solid var(--dsw-alias-border-l1)}",
	".ov-inj-row{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;padding:7px 2px;min-width:0;border-radius:6px;cursor:pointer;user-select:none}",
	".ov-inj-row:hover{background:var(--dsw-alias-interactive-bg-hover)}",
	".ov-inj-row:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:-2px}",
	".ov-inj-time{flex:none;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".ov-inj-chev{display:inline-flex;align-items:center;justify-content:center;flex:none;width:12px;height:12px;color:var(--dsw-alias-label-tertiary);transition:transform .15s}",
	".ov-inj-chev-open{transform:rotate(90deg)}",
	".ov-inj-reason{font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-primary);min-width:0;overflow-wrap:anywhere}",
	".ov-inj-meta{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);white-space:nowrap;font-variant-numeric:tabular-nums}",
	".ov-inj-votes{font-size:11px;line-height:18px;color:var(--dsw-alias-link);white-space:nowrap;font-variant-numeric:tabular-nums}",
	".ov-inj-scope{font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);min-width:0;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".ov-inj-session{font-size:11px;line-height:18px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}",
	".ov-inj-detail{display:flex;flex-direction:column;gap:6px;padding:0 2px 10px 18px;min-width:0}",
	".ov-inj-detail-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".ov-inj-items{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none;min-width:0}",
	".ov-inj-item{display:flex;align-items:flex-start;gap:10px;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);min-width:0}",
	".ov-inj-item-main{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}",
	".ov-inj-item-text{font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}",
	".ov-inj-item-gone{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);font-style:italic}",
	".ov-inj-item-meta{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".ov-inj-item-error{font-size:11px;line-height:16px;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}",
	".ov-inj-item-votes{display:flex;align-items:center;gap:4px;flex:none}",
	".ov-inj-vote[aria-pressed='true']{border-color:var(--dsw-alias-link);color:var(--dsw-alias-link)}",
	".ov-inj-feedback{display:flex;align-items:center;gap:6px 16px;flex-wrap:wrap;padding:2px 2px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);min-width:0}",
	".ov-inj-fb-item{display:inline-flex;align-items:baseline;gap:5px;min-width:0}",
	".ov-inj-fb-label{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);white-space:nowrap}",
	".ov-inj-fb-value{font-size:14px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}",
	".ov-inj-fb-sub{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;min-width:0}",
	".ov-inj-fb-note{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);min-width:0;overflow-wrap:anywhere}",
	".ov-inj-fb-note[data-tone='ok']{color:var(--dsw-alias-state-success-primary)}",
	".ov-inj-fb-note[data-tone='error']{color:var(--dsw-alias-state-error-primary)}",
	".ov-inj-fb-actions{margin-left:auto;display:flex;align-items:center;gap:6px;flex-wrap:wrap}",
	".ov-inj-fb-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);max-width:320px;overflow-wrap:anywhere}",
	".ov-recall-card .mem-card-actions .mem-btn{white-space:nowrap}",

	// ── 运行详情 ────────────────────────────────────────────────────
	".ov-run-subtitle{margin:0;font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary)}",
	".ov-run-section{display:flex;flex-direction:column;gap:8px;min-width:0;padding-top:2px}",
	".ov-run-section+.ov-run-section{border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px}",
	".ov-run-note{font-size:11px;line-height:17px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}",
	".ov-kpi .mem-stat-grid{grid-template-columns:repeat(4,minmax(0,1fr))}",
	".ov-pool-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;min-width:0}",
	".ov-pool-body{display:flex;flex-direction:column;gap:6px;min-width:0}",
	".ov-usage-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px 18px;min-width:0}",
	".ov-usage-cell{display:flex;flex-direction:column;gap:1px;min-width:0}",
	".ov-usage-label{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary)}",
	".ov-usage-value{font-size:14px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}",
	".ov-health{display:flex;flex-direction:column;gap:0;margin:0;padding:0;list-style:none;min-width:0}",
	".ov-health-row{display:flex;align-items:flex-start;gap:8px;padding:7px 2px;min-width:0}",
	".ov-health-row+.ov-health-row{border-top:1px solid var(--dsw-alias-border-l1)}",
	".ov-health-dot{width:7px;height:7px;border-radius:50%;flex:none;margin-top:6px;background:var(--dsw-alias-label-tertiary)}",
	".ov-health-dot-ok{background:var(--dsw-alias-state-success-primary)}",
	".ov-health-dot-warn{background:var(--dsw-alias-state-warn-primary)}",
	".ov-health-dot-info{background:var(--dsw-alias-link)}",
	".ov-health-main{display:flex;flex-direction:column;gap:1px;min-width:0}",
	".ov-health-title{font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-primary)}",
	".ov-health-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".ov-health-warnings{margin:2px 0 0;padding:0 0 0 18px;display:flex;flex-direction:column;gap:2px;min-width:0}",
	".ov-health-warning{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".ov-comp-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 28px;min-width:0}",
	".ov-comp{display:flex;flex-direction:column;gap:8px;min-width:0}",
	".ov-comp-title{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-secondary)}",
	".ov-comp-total{font-size:11px;font-weight:400;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}",
	".ov-comp-list{display:flex;flex-direction:column;gap:8px;min-width:0}",
	".ov-comp-row{display:flex;flex-direction:column;gap:4px;min-width:0}",
	".ov-comp-line{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}",
	".ov-comp-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".ov-comp-count{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}",
	".ov-flush{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap;min-width:0}",
	".ov-flush-actions{display:flex;align-items:center;justify-content:flex-start;gap:8px;flex-wrap:wrap;min-width:0}",
	".ov-flush-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);max-width:320px;overflow-wrap:anywhere}",
	".ov-flush-feedback{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);min-width:0;overflow-wrap:anywhere}",
	".ov-flush-feedback[data-tone='ok']{color:var(--dsw-alias-state-success-primary)}",
	".ov-flush-feedback[data-tone='warn']{color:var(--dsw-alias-state-warn-primary)}",
	".ov-flush-feedback[data-tone='error']{color:var(--dsw-alias-state-error-primary)}",
	".ov-flush-feedback[data-tone='info']{color:var(--dsw-alias-link)}",

	// ── 响应式 ──────────────────────────────────────────────────────
	"@media (max-width:900px){.ov-kpi .mem-stat-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.ov-comp-grid{grid-template-columns:minmax(0,1fr)}.ov-usage-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.ov-learned-row{flex-wrap:wrap}.ov-learned-text{flex-basis:100%;order:5;white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}.ov-decision-row{flex-direction:column}.ov-decision-row>.mem-btn{align-self:flex-start}}",
	"@media (max-width:560px){.ov-kpi .mem-stat-grid{grid-template-columns:minmax(0,1fr)}.ov-inj-scope{max-width:140px}.ov-inj-item{flex-direction:column;gap:4px}.ov-inj-fb-actions{margin-left:0}.ov-issue-row{flex-wrap:wrap}}",
].join("");
		exps["css"] = css;
		return exps;
	})();
		//#endregion
		//#region lib/client/css/memories.js
	var mod_css_memories_js = (function () {
		var exps = {};
/**
 * 记忆页样式(§18)：子视图切换、长期记忆主从布局、热缓冲与主题卡片。
 * 只使用 DSH 主题令牌；旧 `.mem-item*` / `.mem-detail*` 类名连续保留。
 */
const css = [
	".mem-console{display:flex;flex-direction:column;gap:12px;min-width:0}",
	".mem-viewbar{display:flex;align-items:center;justify-content:space-between;gap:8px 16px;flex-wrap:wrap;min-width:0}",
	".mem-subnav{display:inline-flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);max-width:100%;overflow-x:auto;scrollbar-width:none}",
	".mem-subnav::-webkit-scrollbar{display:none}",
	".mem-subtab{appearance:none;border:0;border-radius:7px;height:28px;padding:0 11px;background:0 0;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap;transition:background .15s,color .15s}",
	".mem-subtab:hover{color:var(--dsw-alias-label-primary)}",
	".mem-subtab:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",
	".mem-subtab-active{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:500}",
	".mem-view-hint{margin:0;flex:1;min-width:180px;text-align:right;font-size:11px;line-height:17px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}",
	".mem-long,.mem-hot,.mem-topics-view{display:flex;flex-direction:column;gap:10px;min-width:0}",

	// ── 工具栏 / 筛选 ────────────────────────────────────────────────
	".mem-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}",
	".mem-hot-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}",
	".mem-hot-toolbar .mem-search,.mem-toolbar .mem-search{flex:1 1 240px;min-width:180px}",
	".mem-filters{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;min-width:0}",
	".mem-filter-group{display:flex;flex-wrap:wrap;align-items:center;gap:2px;min-width:0}",
	".mem-filter{appearance:none;border:0;border-radius:14px;height:28px;padding:0 11px;background:0 0;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:12px;line-height:20px;cursor:pointer;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;transition:background .15s,color .15s}",
	".mem-filter:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}",
	".mem-filter:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",
	".mem-filter:disabled,.mem-select:disabled{cursor:not-allowed;opacity:.45}",
	".mem-filter:disabled:hover{background:0 0;color:var(--dsw-alias-label-tertiary)}",
	".mem-filter-active{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:500}",
	".mem-filter-count{font-size:10px;line-height:15px;min-width:15px;padding:0 4px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;text-align:center}",
	".mem-filter-active .mem-filter-count{color:var(--dsw-alias-label-primary)}",
	".mem-topic-chip{display:inline-flex;align-items:center;gap:4px;align-self:flex-start;max-width:100%;padding:3px 5px 3px 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);min-width:0}",
	".mem-topic-chip>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".mem-topic-chip-clear{appearance:none;border:0;background:0 0;width:20px;height:20px;border-radius:50%;cursor:pointer;color:var(--dsw-alias-label-secondary);font:inherit;font-size:14px;line-height:20px;flex:none}",
	".mem-topic-chip-clear:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}",
	".mem-topic-chip-clear:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",

	// ── 主从布局 ────────────────────────────────────────────────────
	".mem-split{display:grid;grid-template-columns:minmax(0,0.92fr) minmax(0,1.08fr);gap:16px;align-items:start;min-width:0}",
	".mem-list-pane{min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:2px 6px;box-sizing:border-box}",
	".mem-detail-pane{min-width:0}",
	".mem-detail-placeholder{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:230px;padding:24px 18px;border:1px dashed var(--dsw-alias-border-l2);border-radius:12px;color:var(--dsw-alias-label-tertiary);text-align:center;box-sizing:border-box}",
	".mem-detail-placeholder-title{font-size:13px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-secondary)}",
	".mem-detail-placeholder>.mem-hint{max-width:320px;text-align:center;margin:0}",

	// ── 列表 ────────────────────────────────────────────────────────
	".mem-list{display:flex;flex-direction:column;min-width:0}",
	".mem-list-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;padding:8px 8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".mem-item{display:flex;align-items:flex-start;gap:9px;padding:10px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);border-radius:8px;cursor:pointer;transition:background .12s;min-width:0}",
	".mem-item:last-of-type{border-bottom:0}",
	".mem-item:hover{background:var(--dsw-alias-interactive-bg-hover)}",
	".mem-item:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:-2px}",
	".mem-item-active{background:var(--dsw-alias-bg-layer-2)}",
	".mem-item-active:hover{background:var(--dsw-alias-bg-layer-2)}",
	".mem-item-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:5px}",
	".mem-item-content{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap;word-break:break-word}",
	".mem-item-meta{display:flex;flex-wrap:wrap;align-items:center;gap:3px 8px;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);min-width:0}",
	".mem-item-meta>span{min-width:0}",
	".mem-item-badges{display:inline-flex;flex-wrap:wrap;gap:3px}",
".mem-item-workspace{color:var(--dsw-alias-label-primary);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
".mem-item-branch{color:var(--dsw-alias-label-secondary);max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".mem-item-num,.mem-item-time{font-variant-numeric:tabular-nums;white-space:nowrap}",
	".mem-item-chevron{color:var(--dsw-alias-label-tertiary);flex:none;display:inline-flex;padding-top:3px}",
	".mem-load-more{align-self:center;margin:12px 0 8px}",
	".mem-load-more-error{padding:4px 8px;color:var(--dsw-alias-state-error-primary)}",

	// ── 详情 ────────────────────────────────────────────────────────
	".mem-detail{display:flex;flex-direction:column;gap:10px;min-width:0}",
	".mem-detail-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:28px}",
	".mem-back{appearance:none;border:0;background:0 0;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:20px;cursor:pointer;padding:3px 6px 3px 4px;border-radius:6px;display:inline-flex;align-items:center;gap:2px;flex:none}",
	".mem-back:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}",
	".mem-back:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",
	".mem-back-icon{transform:rotate(180deg)}",
	".mem-detail-title{font-size:14px;line-height:22px;font-weight:600;color:var(--dsw-alias-label-primary)}",
	".mem-detail-copy{display:flex;gap:6px;margin-left:auto;flex-wrap:wrap}",
	".mem-detail-card{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:14px 16px;display:flex;flex-direction:column;gap:10px;min-width:0;box-sizing:border-box}",
	".mem-detail-top{display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap;min-width:0}",
	".mem-detail-badges{display:flex;flex-wrap:wrap;gap:5px;min-width:0}",
	".mem-detail-time{margin-left:auto;font-size:11px;line-height:17px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;font-variant-numeric:tabular-nums}",
	".mem-detail-content{font-size:13px;line-height:22px;color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere}",
	".mem-detail-content:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:4px;border-radius:4px}",
	".mem-detail-section{font-size:12px;line-height:19px;font-weight:600;color:var(--dsw-alias-label-secondary)}",
	".mem-detail-section-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}",
	".mem-detail-subtitle{font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-secondary)}",
	".mem-detail-points{display:flex;flex-direction:column;gap:5px;min-width:0}",
	".mem-points{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:3px;font-size:12px;line-height:19px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}",
	".mem-detail-actions{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:2px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1);min-width:0}",
	".mem-hide-hint{flex-basis:100%;margin:2px 0 0}",
	".mem-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px 22px;margin:0}",
	".mem-fact{display:flex;gap:10px;font-size:12px;line-height:18px;min-width:0;margin:0}",
	".mem-fact dt{flex:none;width:82px;color:var(--dsw-alias-label-secondary)}",
	".mem-fact dd{margin:0;min-width:0;color:var(--dsw-alias-label-primary);word-break:break-word;white-space:pre-wrap}",
	".mem-fact-value{font-variant-numeric:tabular-nums}",
	".mem-expanded{display:flex;flex-direction:column;gap:6px;min-width:0;padding-top:2px}",
	".mem-expand-body{margin:0;font:inherit;font-size:12px;line-height:20px;color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-word;max-height:420px;overflow:auto;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}",
	".mem-disclosure{padding:10px 14px;gap:8px}",
	".mem-disclosure>summary{cursor:pointer;list-style-position:outside;margin-left:14px;outline:none;border-radius:4px}",
	".mem-disclosure>summary:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:3px}",
	".mem-disclosure[open]>summary{margin-bottom:2px}",
	".mem-tech-facts{padding-top:2px}",

	// ── 主题概览 ────────────────────────────────────────────────────
	".mem-topics-head{display:flex;flex-direction:column;gap:3px;min-width:0}",
	".mem-topics{display:flex;flex-direction:column;gap:10px;min-width:0}",
	".mem-topic-item{display:flex;flex-direction:column;gap:6px;padding:14px 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);cursor:pointer;transition:border-color .15s,background .15s;min-width:0}",
	".mem-topic-item:hover{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l2)}",
	".mem-topic-item:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",
	".mem-topic-head{display:flex;align-items:baseline;gap:10px;justify-content:space-between;min-width:0}",
	".mem-topic-name{margin:0;font-size:14px;line-height:21px;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}",
	".mem-topic-meta{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);white-space:nowrap;font-variant-numeric:tabular-nums}",
	".mem-topic-overview{margin:0;font-size:13px;line-height:21px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;white-space:pre-wrap}",
	".mem-topic-foot{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;min-width:0}",
	".mem-topic-meta{overflow:hidden;text-overflow:ellipsis}",
	".mem-topic-open{margin-left:auto;font-size:12px;line-height:18px;color:var(--dsw-alias-link);white-space:nowrap}",
	// ── 主题笔记(工作区长期笔记)──────────────────────────────────────
	".mem-item-note-content{display:flex;flex-direction:column;gap:2px;min-width:0}",
	".mem-item-note-title{font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}",
	".mem-item-note-scope{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".mem-item-note-body{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}",
	".mem-note-detail-head{display:flex;flex-direction:column;gap:4px;margin:8px 0;min-width:0}",
	".mem-note-detail-title{font-size:15px;line-height:22px;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}",
	".mem-note-detail-scope{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",

	// ── 响应式：窄屏主从变单栏，详情可返回 ──────────────────────────
	"@media (max-width:860px){.mem-split{grid-template-columns:minmax(0,1fr)}.mem-split:not(.has-detail) .mem-detail-pane{display:none}.mem-split.has-detail .mem-list-pane{display:none}.mem-view-hint{text-align:left;flex-basis:100%}.mem-detail-placeholder{display:none}}",
	"@media (max-width:720px){.mem-facts{grid-template-columns:minmax(0,1fr)}.mem-detail-actions .mem-btn{flex:none}.mem-topic-foot{align-items:flex-start}.mem-topic-open{margin-left:0;flex-basis:100%}}",
].join("");
		exps["css"] = css;
		return exps;
	})();
		//#endregion
		//#region lib/client/css/recall.js
	var mod_css_recall_js = (function () {
		var exps = {};
/**
 * 「召回」试验台 + 「审计」面板样式(v1.15)。
 *
 * 约定(SPEC §10):只写自己的 `.rc-` / `.au-` 前缀类;共享原子类在 css/base.js、
 * css/shell.js,这里不改不重复;颜色一律用 `--dsw-alias-*` 主题令牌,亮/暗主题同时成立。
 * 动效只做 120–200ms 的透明度/背景/位移过渡,不做布局动画。
 */
const css = [
	// ── 召回:整体与表单 ────────────────────────────────────────────
	".rc-stack{display:flex;flex-direction:column;gap:12px;min-width:0}",
	".rc-form{display:flex;flex-direction:column;gap:10px;min-width:0}",
	".rc-field{display:flex;flex-direction:column;gap:4px;min-width:0}",
	".rc-label{font-size:12px;line-height:17px;font-weight:500;color:var(--dsw-alias-label-secondary)}",
	"textarea.rc-query{min-height:56px;resize:vertical;font-size:12px;line-height:18px}",
	".rc-form-row{display:flex;align-items:flex-end;gap:10px;flex-wrap:wrap;min-width:0}",
	".rc-field-workspace{flex:1 1 240px;min-width:180px}",
	".rc-select{width:100%}",
	".rc-field-limit{flex:none;width:80px}",
	".rc-limit{width:100%;flex:none}",
	".rc-actions{display:flex;align-items:center;gap:8px;margin-left:auto;flex-wrap:wrap}",

	// ── 召回:摘要条 / 闸门 chips ───────────────────────────────────
	".rc-summary{display:flex;align-items:center;flex-wrap:wrap;gap:8px 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);padding:9px 12px;min-width:0}",
	".rc-summary-item{display:inline-flex;align-items:center;gap:6px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);min-width:0}",
	".rc-summary-label{white-space:nowrap}",
	".rc-summary-value{font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}",
	".rc-gates{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}",
	".rc-gate{display:inline-flex;min-width:0;max-width:100%}",

	// ── 召回:结果上下文 / 过期提示 / 诊断与预算 ─────────────────────
	".rc-context{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);padding:8px 12px;min-width:0}",
	".rc-context-title{font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap}",
	".rc-context-item{min-width:0;overflow-wrap:anywhere}",
	".rc-context-query{color:var(--dsw-alias-label-primary);font-weight:500}",
	".rc-context-time{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary)}",
	".rc-stale{display:flex;align-items:center;gap:6px;font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-state-warn-primary);border-radius:8px;padding:6px 10px;min-width:0}",
	".rc-diag{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 12px;min-width:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}",
	".rc-diag-title{font-weight:600;white-space:nowrap}",
	".rc-diag-items{display:flex;align-items:center;flex-wrap:wrap;gap:4px 12px;min-width:0}",
	".rc-diag-item{display:inline-flex;align-items:baseline;gap:4px;min-width:0}",
	".rc-diag-label{color:var(--dsw-alias-label-tertiary);white-space:nowrap}",
	".rc-diag-value{color:var(--dsw-alias-label-primary);font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}",
	".rc-budgets{display:flex;align-items:center;flex-wrap:wrap;gap:4px 12px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);min-width:0}",
	".rc-budgets-title{font-weight:600;white-space:nowrap}",
	".rc-budget{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}",

	// ── 召回:命中列表 ──────────────────────────────────────────────
	".rc-hits{display:flex;flex-direction:column;gap:6px;min-width:0}",
	".rc-hit{display:flex;flex-direction:column;gap:6px;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:8px 10px;cursor:pointer;transition:background .15s,border-color .15s}",
	".rc-hit:hover{background:var(--dsw-alias-interactive-bg-hover)}",
	".rc-hit:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",
	".rc-hit-open{border-color:var(--dsw-alias-border-l2)}",
	".rc-hit-head{display:flex;align-items:flex-start;gap:8px;min-width:0}",
	".rc-rank{flex:none;width:22px;height:22px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:22px;text-align:center;font-variant-numeric:tabular-nums}",
	".rc-hit-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}",
	".rc-hit-content{font-size:13px;line-height:19px;color:var(--dsw-alias-label-primary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}",
	".rc-hit-meta{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);min-width:0}",
	".rc-hit-kind{color:var(--dsw-alias-label-primary)}",
	".rc-hit-time{font-variant-numeric:tabular-nums;white-space:nowrap}",
	".rc-lanes{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap}",
	".rc-lane{display:inline-flex}",
	".rc-hit-metrics{display:flex;align-items:center;flex-wrap:wrap;gap:4px 12px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".rc-metric{display:inline-flex;align-items:baseline;gap:4px;min-width:0}",
	".rc-metric-label{white-space:nowrap}",
	".rc-metric-value{color:var(--dsw-alias-label-primary);font-weight:600}",
	".rc-chevron{flex:none;color:var(--dsw-alias-label-tertiary);transition:transform .15s;display:inline-flex;align-items:center;padding-top:3px}",
	".rc-hit-open .rc-chevron{transform:rotate(90deg)}",
	".rc-hit-body{display:flex;flex-direction:column;gap:8px;border-top:1px dashed var(--dsw-alias-border-l1);padding-top:8px;cursor:default;min-width:0}",
	".rc-parts-wrap{display:flex;flex-direction:column;gap:5px;min-width:0}",
	".rc-parts-title{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}",
	".rc-parts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;min-width:0}",
	".rc-part{display:flex;flex-direction:column;gap:1px;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-layer-2);padding:5px 7px}",
	".rc-part-name{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;line-height:14px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".rc-part-value{font-size:12px;line-height:16px;font-weight:600;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}",
	".rc-chunk{display:flex;flex-direction:column;gap:3px;min-width:0}",
	".rc-chunk-label{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}",
	".rc-chunk-text{margin:0;max-height:160px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-layer-2);padding:7px 9px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:17px;color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-word}",
	".rc-chunk-empty{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}",

	// ── 召回:注入预览 ──────────────────────────────────────────────
	".rc-preview-lines{margin:0;display:flex;flex-direction:column;gap:2px;max-height:280px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);padding:8px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:17px;color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-word}",
	".rc-preview-line{min-height:17px}",
	".rc-preview-header{padding-bottom:4px;margin-bottom:2px;border-bottom:1px dashed var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary)}",
	".rc-preview-foot{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".rc-preview-over .rc-preview-budget{color:var(--dsw-alias-state-error-primary);font-weight:600}",
	".rc-preview-over-tag{color:var(--dsw-alias-state-error-primary);font-weight:600}",
	".rc-preview-empty{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}",

	// ── 审计 ────────────────────────────────────────────────────────
	".au-tabs{display:flex;align-items:center;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l1);padding-bottom:4px;min-width:0}",
	".au-tab{appearance:none;border:0;background:0 0;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;font-weight:500;padding:5px 10px;border-radius:7px;cursor:pointer;transition:background .15s,color .15s}",
	".au-tab:hover{background:var(--dsw-alias-interactive-bg-hover)}",
	".au-tab:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",
	".au-tab-active{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:600}",
	".au-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}",
	".au-select{flex:none}",
	".au-count{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap}",
	".au-scope{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);min-width:0}",
	".au-list{display:flex;flex-direction:column;min-width:0}",
	".au-day{display:flex;flex-direction:column;min-width:0}",
	".au-day-head{display:flex;align-items:center;gap:6px;font-size:11px;line-height:16px;font-weight:600;color:var(--dsw-alias-label-secondary);padding:9px 2px 4px;border-bottom:.5px solid var(--dsw-alias-border-l3);min-width:0}",
	".au-row{display:grid;grid-template-columns:112px minmax(150px,230px) minmax(0,1fr);gap:4px 10px;align-items:start;border-bottom:.5px solid var(--dsw-alias-border-l3);padding:7px 2px;font-size:12px;line-height:18px;min-width:0}",
	".au-ts{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:18px;font-variant-numeric:tabular-nums;white-space:nowrap;padding-top:1px}",
	".au-kind{display:flex;flex-direction:column;gap:1px;align-items:flex-start;min-width:0}",
	".au-kind-label{font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-primary);word-break:break-word}",
	".au-kind-line{display:flex;align-items:center;gap:4px;flex-wrap:wrap;min-width:0;max-width:100%}",
	".au-kind-raw{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;line-height:15px;color:var(--dsw-alias-label-tertiary);word-break:break-all;user-select:all}",
	".au-kind-copy{appearance:none;border:0;background:0 0;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:10px;line-height:15px;padding:0 3px;border-radius:4px;cursor:pointer;white-space:nowrap}",
	".au-kind-copy:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}",
	".au-kind-copy:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",
	".au-detail{min-width:0;color:var(--dsw-alias-label-primary);word-break:break-word;white-space:pre-wrap}",
	".au-row:last-child{border-bottom:0}",
	".au-log{display:flex;flex-direction:column;gap:8px;min-width:0}",
	".au-log-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}",
	".au-log-path{flex:1 1 220px;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".au-log-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-left:auto}",
	".au-log-note{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}",
	".au-log-meta{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".au-log-lines{margin:0;max-height:360px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);padding:8px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:17px;color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-word}",
	".au-copy-note{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}",

	// ── 响应式:≤900 多列退化;≤640 表单/行纵向堆叠 ─────────────────
	"@media (max-width:900px){.rc-parts{grid-template-columns:repeat(2,minmax(0,1fr))}.au-row{grid-template-columns:96px minmax(0,1fr)}.au-detail{grid-column:1 / -1}}",
	"@media (max-width:640px){.rc-form-row{align-items:stretch}.rc-field-workspace{flex-basis:100%}.rc-field-limit{width:100%}.rc-actions{margin-left:0;width:100%}.au-row{grid-template-columns:minmax(0,1fr);gap:2px}.au-detail{grid-column:auto}.au-toolbar{flex-direction:column;align-items:stretch}.au-select,.au-count{width:100%}.au-log-actions{margin-left:0}}",
].join("");
		exps["css"] = css;
		return exps;
	})();
		//#endregion
		//#region lib/client/css/config.js
	var mod_css_config_js = (function () {
		var exps = {};
/**
 * 配置面板样式(v1.15,SPEC §7.4)。前缀 `.cfg-`;共享原子类(`.mem-field` / `.mem-input` /
 * `.mem-btn` / `.mem-chip` / `.mem-badge` …)由 `css/base.js` 提供,这里不重复定义。
 * 只允许 DSH 主题令牌(`--dsw-alias-*`),亮 / 暗主题共用同一套。
 */
const css = [
	// ── 面板容器 ────────────────────────────────────────────────────────
	".cfg{display:flex;flex-direction:column;gap:12px;min-width:0}",
	".cfg-status-card{gap:10px}",

	// ── 任务分区标题(模型与检索 / 记忆行为 / 隐私与工作区 / 文件位置)──────
	".cfg-section-head{font-size:11px;line-height:16px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-tertiary);padding:4px 2px 0;min-width:0}",

	// ── 分组(自己实现折叠,视觉与共享 Section 同族但不是共享类)──────────
	".cfg-group{display:flex;flex-direction:column;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:10px 14px 12px}",
	".cfg-group-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0}",
	".cfg-group-toggle{appearance:none;display:flex;align-items:center;gap:7px;min-width:0;flex:1;border:0;border-radius:8px;background:0 0;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;font-weight:600;padding:4px 6px;margin-left:-4px;cursor:pointer;text-align:left;transition:background .15s}",
	".cfg-group-toggle:hover{background:var(--dsw-alias-interactive-bg-hover)}",
	".cfg-group-toggle:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",
	".cfg-chev{display:inline-flex;align-items:center;color:var(--dsw-alias-label-tertiary);transition:transform .15s;flex:none}",
	".cfg-group[data-group-open='true'] .cfg-chev{transform:rotate(90deg)}",
	".cfg-group-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".cfg-group-count{flex:none;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}",
	".cfg-group-count-changed{color:var(--dsw-alias-state-warn-primary)}",
	".cfg-group-body{display:flex;flex-direction:column;gap:10px;padding:8px 2px 0;border-top:.5px solid var(--dsw-alias-border-l3);margin-top:8px}",
	".cfg-advanced-toggle{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-top:2px}",
	".cfg-advanced{display:flex;flex-direction:column;gap:10px;padding:10px 0 0 12px;border-left:2px solid var(--dsw-alias-border-l1)}",

	// ── 字段行 ──────────────────────────────────────────────────────────
	".cfg-field{padding:2px 0;border-radius:8px;transition:background .2s,box-shadow .2s}",
	".cfg-field-target{background:var(--dsw-alias-bg-layer-2);box-shadow:inset 3px 0 0 var(--dsw-alias-link);padding:6px 8px;margin:0 -8px;outline:1px solid var(--dsw-alias-border-l2);outline-offset:-1px}",
	".cfg-field+.cfg-field{margin-top:2px}",
	".cfg-field-label{width:212px}",
	".cfg-field-readonly .mem-field-label{opacity:.7}",
	".cfg-field-readonly .cfg-ctl>.mem-input,.cfg-field-readonly .cfg-ctl>.mem-select,.cfg-field-readonly .cfg-ws-check input,.cfg-field-readonly .cfg-toggle input{opacity:.55}",
	".cfg-key{display:block;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;line-height:14px;color:var(--dsw-alias-label-tertiary);word-break:break-all}",
	".cfg-ctl{gap:8px}",
	".cfg-ctl>.mem-input,.cfg-ctl>.mem-select{flex:1 1 220px;max-width:420px}",
	".cfg-ctl>textarea.mem-input{flex:1 1 100%;max-width:none}",
	".cfg-invalid{flex-basis:100%;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px}",
	// 危险动作原地两步确认:后果说明 + 确认/取消(内核卸载 / 模型重新下载)
	".cfg-confirm-hint{flex:1 1 100%;max-width:78ch;font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-primary);min-width:0}",

	// 开关:用原生 checkbox,颜色走主题令牌
	".cfg-toggle{display:inline-flex;align-items:center;gap:6px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}",
	".cfg-toggle input{width:15px;height:15px;margin:0;accent-color:var(--dsw-alias-button-primary-fill);cursor:pointer}",
	".cfg-toggle input:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:2px}",
	".cfg-toggle-text{min-width:1.5em}",
	".cfg-field-readonly .cfg-toggle{opacity:.55;cursor:default}",

	// ── 「需要关注」诊断卡 ──────────────────────────────────────────────
	".cfg-diag-list{display:flex;flex-direction:column;gap:6px}",
	".cfg-diag-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}",
	".cfg-diag-hint{flex:1;min-width:180px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);word-break:break-word}",

	// ── 搜索提示 ────────────────────────────────────────────────────────
	".cfg-match{flex:none;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;padding:0 2px}",

	// ── 工作区选择器 ────────────────────────────────────────────────────
	".cfg-ws{display:flex;flex-direction:column;gap:8px;flex:1 1 100%;min-width:0}",
	".cfg-ws-error{flex-basis:100%}",
	".cfg-ws-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}",
	".cfg-ws-tools .mem-search{flex:1 1 220px;height:32px}",
	".cfg-ws-summary{flex:none;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".cfg-ws-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}",
	".cfg-ws-prefix{flex:1 1 200px;min-width:0}",
	// 隐私工作区多一句语义说明(只进内置推理 / 旧向量不追回);停用不渲染这一行,视觉不变。
	".cfg-ws-note{flex:1 1 100%;max-width:78ch}",
	".cfg-ws-list{list-style:none;margin:0;padding:0;max-height:240px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}",
	".cfg-ws-row{display:flex;align-items:center;gap:10px;padding:5px 10px;border-top:.5px solid var(--dsw-alias-border-l3);font-size:12px;line-height:18px;min-width:0;transition:background .12s}",
	".cfg-ws-row:first-child{border-top:0}",
	".cfg-ws-row:hover{background:var(--dsw-alias-interactive-bg-hover)}",
	".cfg-ws-check{display:flex;align-items:center;gap:7px;flex:1;min-width:0;cursor:pointer}",
	".cfg-ws-check input{width:14px;height:14px;margin:0;accent-color:var(--dsw-alias-button-primary-fill);cursor:pointer;flex:none}",
	".cfg-ws-check input:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:2px}",
	".cfg-ws-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary)}",
	".cfg-ws-count{flex:none;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}",
	".cfg-ws-time{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}",
	".cfg-ws-manual{display:flex;flex-direction:column;gap:6px;align-items:flex-start}",
	".cfg-ws-manual-body{display:flex;flex-direction:column;gap:5px;width:100%;min-width:0}",
	".cfg-ws-manual-body textarea.mem-input{width:100%;box-sizing:border-box}",

	// ── 向量检索:密钥 / 测试行 ─────────────────────────────────────────
	".cfg-field-embed .cfg-ctl{row-gap:6px}",
	".cfg-field-embed .cfg-ctl>.mem-input{flex:0 1 260px;max-width:340px}",
	".cfg-field-embed .mem-msg{flex-basis:100%}",

	// ── 本地模型(清单 / 进度 / 校验)──────────────────────────────────
	// 行内不做截断:note 写的是"选它的代价",省略号会把代价变成广告词。
	".cfg-model{display:flex;flex-direction:column;gap:8px;min-width:0;padding:2px 0 10px;border-bottom:.5px solid var(--dsw-alias-border-l3)}",
	".cfg-model-head{display:flex;align-items:flex-start;gap:8px;flex-wrap:wrap;min-width:0}",
	".cfg-model-head-main{flex:1 1 240px;display:flex;flex-direction:column;gap:2px;min-width:0}",
	".cfg-model-title{font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary)}",
	".cfg-model-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);max-width:78ch}",
	".cfg-model-where{display:flex;flex-direction:column;gap:2px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);word-break:break-all}",
	".cfg-model-stale{color:var(--dsw-alias-state-warn-primary)}",
	".cfg-model-rows{display:flex;flex-direction:column;min-width:0}",
	".cfg-model-row{display:flex;flex-direction:column;gap:4px;padding:9px 0;border-top:.5px solid var(--dsw-alias-border-l3);min-width:0}",
	".cfg-model-row:first-child{border-top:0;padding-top:2px}",
	".cfg-model-row-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}",
	".cfg-model-name{flex:1 1 180px;min-width:0;font-size:12.5px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".cfg-model-chips{display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:none}",
	".cfg-model-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:none;margin-left:auto}",
	".cfg-model-meta{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".cfg-model-note{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);max-width:78ch}",
	".cfg-model-path{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-tertiary);word-break:break-all}",
	".cfg-model-progress{display:flex;flex-direction:column;gap:4px;max-width:520px}",
	".cfg-model-progress-line{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",

	// ── 推理内核:只补一个外框,行内排布/字号沿用上面的 .cfg-model-* ──────
	".cfg-kernel{display:flex;flex-direction:column;gap:6px;min-width:0;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l3);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}",

	// ── 响应式 ──────────────────────────────────────────────────────────
	"@media (max-width:900px){.cfg-field-label{width:auto}.cfg-ws-time{display:none}}",
	"@media (max-width:640px){.cfg-group{padding:8px 10px 10px}.cfg-group-head{gap:6px}.cfg-diag-row{align-items:flex-start}.cfg-ws-count{display:none}.cfg-field-embed .cfg-ctl>.mem-input{flex:1 1 100%}.cfg-model-actions{margin-left:0;flex-basis:100%}}",
].join("");
		exps["css"] = css;
		return exps;
	})();
		//#endregion
		//#region lib/client/css/persona.js
	var mod_css_persona_js = (function () {
		var exps = {};
/**
 * 画像 & SOUL 面板样式(v1.15,ui-persona)。
 *
 * 两部分:
 *  1. 新版的局部版式(前缀 `.per-` / `.soul-`),补共享原子组件覆盖不到的信息层级;
 *  2. 从 `css/legacy.js` **迁入**的旧 SOUL/画像类名(覆盖层、diff、编辑器、开关容器、版本行等)。
 *     面板与测试仍按旧类名找元素,迁移时保持类名不变;legacy.js 随后由集成阶段删除。
 *
 * 只使用 `--dsw-alias-*` 主题令牌(以及既有的 rgba 覆盖层/diff 底色写法);
 * `.mem-switch`、`.mem-input`、`.mem-btn` 等共享类由 css/base.js 提供,这里不重复定义。
 */
const css = [
	// ── 画像:头部元信息 / 工具栏 / 等宽编辑区 ──────────────────────
	".per-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;min-width:0;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".per-meta-path{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-secondary);word-break:break-all;min-width:0}",
	".per-editor-wrap{display:flex;flex-direction:column;gap:6px;min-width:0}",
	"textarea.mem-profile-text{width:100%;min-height:46vh;box-sizing:border-box;resize:vertical;font-size:12px;line-height:20px}",
	"textarea.per-editor{width:100%;min-height:46vh;box-sizing:border-box;resize:vertical;font-size:12px;line-height:20px;field-sizing:content}",
	".per-editor:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:2px}",
	".per-editor-foot{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;min-width:0}",
	".per-charcount{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".per-foot{border-top:1px dashed var(--dsw-alias-border-l1);padding-top:10px}",

	// ── SOUL:头部元信息 / 预览 / 提议 / 历史 ───────────────────────
	".soul-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;min-width:0;font-size:11px;line-height:17px;font-variant-numeric:tabular-nums}",
	".soul-preview{display:flex;flex-direction:column;gap:8px}",
	".soul-preview-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}",
	".soul-preview-title{font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary)}",
	".soul-proposals{display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px}",
	".soul-history{display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px}",
	".soul-foot{border-top:1px dashed var(--dsw-alias-border-l1);padding-top:10px}",

	// ── 以下从 legacy.js 迁入:SOUL 覆盖层 / diff / 编辑器 / 版本行 ──
	".mem-soul-toggles{display:flex;gap:8px;align-items:center;flex-wrap:wrap}",
	".mem-soul-meta{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:11px;color:var(--dsw-alias-label-secondary)}",
	".mem-soul-meta code,.mem-soul-preview code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}",
	".mem-soul-preview{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);padding:8px 10px;display:flex;flex-direction:column;gap:6px}",
	".mem-soul-preview pre{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:17px;white-space:pre-wrap;word-break:break-word;max-height:46vh;overflow:auto;color:var(--dsw-alias-label-primary)}",
	".mem-soul-preview-foot{display:flex;justify-content:space-between;align-items:center;gap:10px}",
	".mem-soul-hist-head{display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--dsw-alias-label-secondary)}",
	".mem-soul-hist{display:flex;flex-direction:column;gap:6px;max-height:210px;overflow:auto}",
	".mem-soul-v{display:flex;align-items:center;gap:8px;flex-wrap:wrap;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:6px 8px;font-size:12px}",
	".mem-soul-v .when{color:var(--dsw-alias-label-secondary);flex-shrink:0;min-width:64px}",
	".mem-soul-v .why{flex:1;min-width:90px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".mem-soul-v .delta{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-secondary)}",
	".mem-soul-v .acts{display:flex;gap:6px;margin-left:auto}",
	".mem-badge-agent{color:var(--dsw-alias-link);border-color:var(--dsw-alias-link)}",
	".mem-badge-user{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}",
	".mem-badge-ext{color:var(--dsw-alias-label-tertiary)}",
	".mem-soul-confirm{display:flex;gap:6px;align-items:center;flex-wrap:wrap;border:1px solid var(--dsw-alias-state-warn-primary);border-radius:6px;padding:5px 8px;font-size:12px}",
	".mem-diff{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);padding:6px 0;overflow:auto;flex:1;min-height:0}",
	".mem-diff pre{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:18px}",
	".mem-diff .ln{display:block;padding:0 10px;white-space:pre-wrap;word-break:break-word}",
	".mem-diff .add{background:var(--dsw-alias-state-success-tertiary)}",
	".mem-diff .del{background:rgba(236,19,19,.08);text-decoration:line-through}",
	"body[data-ds-dark-theme] .mem-diff .del{background:rgba(236,19,19,.16)}",
	".mem-diff-two{display:grid;grid-template-columns:1fr 1fr;gap:8px;overflow:auto;flex:1;min-height:0}",
	".mem-diff-col{display:flex;flex-direction:column;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);overflow:auto}",
	".mem-diff-head{padding:6px 10px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);border-bottom:1px solid var(--dsw-alias-border-l1);flex-shrink:0}",
	".mem-diff-pre{margin:0;padding:6px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:18px;white-space:pre-wrap;word-break:break-word}",
	".mem-diff-pre .add{background:var(--dsw-alias-state-success-tertiary)}",
	".mem-diff-pre .del{background:rgba(236,19,19,.08);text-decoration:line-through}",
	"body[data-ds-dark-theme] .mem-diff-pre .del{background:rgba(236,19,19,.16)}",
	".mem-diff-big{display:flex;align-items:center;gap:6px;flex-wrap:wrap}",
	// 覆盖层:整屏模态(设置面板是宿主 DOM 且类名是 CSS Modules 哈希,不做祖先定位)
	".mem-overlay{position:fixed;inset:0;z-index:40;display:flex;align-items:center;justify-content:center;background:var(--dsw-alias-bg-mask-1);padding:32px}",
	".mem-overlay-panel{display:flex;flex-direction:column;width:min(1040px,100%);height:min(760px,100%);border-radius:24px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,.28)}",
	".mem-overlay-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:16px 20px 10px;border-bottom:1px solid var(--dsw-alias-border-l1)}",
	".mem-overlay-head h3{margin:0;font-size:15px}",
	".mem-overlay-sub{font-size:11px;color:var(--dsw-alias-label-secondary);margin-top:2px}",
	".mem-overlay-body{flex:1;min-height:0;display:flex;gap:14px;padding:14px 20px}",
	".mem-overlay-confirm{padding:10px 20px 0}",
	".mem-overlay-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:8px}",
	".mem-overlay-side{flex:none;width:240px;display:flex;flex-direction:column;gap:6px;min-height:0}",
	".mem-overlay-side .mem-soul-hist{max-height:none;flex:1}",
	".mem-overlay-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 20px 16px;border-top:1px solid var(--dsw-alias-border-l1)}",
	".mem-editor{flex:1;width:100%;min-height:0;resize:none;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:19px;padding:10px 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}",
	".mem-editor:focus{outline:none;border-color:var(--dsw-alias-border-l3)}",
	".mem-charcount{font-size:11px;color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace}",

	// ── 常驻设定三页:只读预览 / 页内编辑共用版式(§5.1/§5.2)────────────
	".doc-body{display:flex;flex-direction:column;gap:10px;min-width:0}",
	".doc-actions-col{display:flex;flex-direction:column;align-items:flex-end;gap:6px;min-width:0}",
	".doc-meta,.mem-soul-meta.soul-meta{display:flex;flex-wrap:wrap;align-items:center;gap:5px 12px;min-width:0;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".doc-meta .mem-badge,.mem-soul-meta .mem-badge{flex:none}",
	".doc-meta-label{color:var(--dsw-alias-label-tertiary)}",
	".doc-source{display:inline-flex;align-items:center;gap:5px;min-width:0;flex-wrap:wrap}",
	".doc-source code,.doc-source .per-meta-path{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);word-break:break-all;min-width:0}",
	".doc-meta-end{margin-left:auto;display:inline-flex;align-items:center;gap:6px;flex:none}",
	".doc-meta-secondary{color:var(--dsw-alias-label-tertiary)}",
	".doc-copy-wrap{display:inline-flex;align-items:center;gap:5px;flex:none}",
	".doc-copy{padding:1px 6px;font-size:10px;line-height:15px}",
	".doc-copy-msg{font-size:10px;line-height:15px}",
	".doc-view,.doc-edit{display:flex;flex-direction:column;gap:9px;min-width:0}",
	".doc-block-head{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;min-width:0}",
	".doc-block-title{margin:0;font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary)}",
	".doc-edit .doc-block-head>div{display:flex;flex-direction:column;gap:2px;min-width:0}",
	".doc-dirty{font-size:11px;line-height:16px;color:var(--dsw-alias-state-warn-primary);font-weight:600;white-space:nowrap}",
	".doc-preview{margin:0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:20px;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary);max-height:46vh;overflow:auto}",
	".doc-editor{display:block;box-sizing:border-box;width:100%;min-height:180px;max-height:52vh;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:20px;resize:vertical}",
	".doc-editor:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:1px}",
	".doc-editor:disabled{opacity:.65;cursor:default}",
	".doc-count-row{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;min-width:0}",
	".doc-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}",
	".doc-confirm{display:flex;align-items:center;flex-wrap:wrap;gap:8px;border:1px solid var(--dsw-alias-state-warn-primary);border-radius:8px;padding:8px 10px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px;min-width:0}",
	".doc-notice{border-radius:8px;font-size:12px;line-height:18px;overflow-wrap:anywhere;padding:5px 10px;background:var(--dsw-alias-bg-layer-2)}",
	".doc-notice.doc-notice-info{color:var(--dsw-alias-label-secondary)}",
	".doc-overlay-actions{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap}",
	".soul-toggle-error{font-size:11px;line-height:16px;padding:4px 8px;max-width:360px}",
	".soul-proposal{display:flex;flex-direction:column;gap:6px;min-width:0}",
	".prop-time{flex:none;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".prop-reason{flex:none;max-width:32%;font-size:11px;line-height:17px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".mem-soul-hist-head{flex-wrap:wrap;gap:6px 10px}",
	".soul-history-panel{gap:10px}",
	".soul-history-panel .mem-soul-hist{max-height:none;overflow:visible}",

	// ── 行为律法(§16.10.2)──────────────────────────────────────────
	".mem-rules-card{display:flex;flex-direction:column;gap:14px}",
	".mem-rule-section{display:flex;flex-direction:column;gap:6px;min-width:0}",
	".mem-rule-row{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);min-width:0}",
	".mem-rule-main{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}",
	".mem-rule-text{font-size:12px;line-height:19px;color:var(--dsw-alias-label-primary);word-break:break-word}",
	".mem-rule-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;font-size:11px;color:var(--dsw-alias-label-secondary)}",
	".mem-rule-actions{display:flex;gap:6px;flex:none}",

	// ── 响应式:窄屏编辑区收矮、覆盖层侧栏落到正文下方 ─────────────
	"@media (max-width:900px){.mem-overlay-body{flex-direction:column;overflow:auto}.mem-overlay-side{width:auto}.mem-overlay-side .mem-soul-hist{max-height:240px}}",
	"@media (max-width:640px){.per-editor{min-height:36vh}.mem-overlay{padding:12px}.mem-overlay-panel{height:100%;border-radius:16px}}",
].join("");
		exps["css"] = css;
		return exps;
	})();
		//#endregion
		//#region lib/client/css/rules.js
	var mod_css_rules_js = (function () {
		var exps = {};
/** 行为律法页 §18：三段状态、常驻预算与已归档折叠。只使用主题令牌。 */
const css = [
	".mem-rules-card{display:flex;flex-direction:column;gap:12px;min-width:0}",
	".mem-rule-budget{display:flex;flex-direction:column;gap:6px;padding:11px 13px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);min-width:0}",
	".mem-rule-budget[data-overflow='true']{border-color:var(--dsw-alias-state-warn-primary)}",
	".mem-rule-budget-head{display:flex;align-items:baseline;justify-content:space-between;gap:6px 12px;flex-wrap:wrap;min-width:0}",
	".mem-rule-budget-title{font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary)}",
	".mem-rule-budget-meta{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".mem-rule-budget-track{height:6px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);overflow:hidden}",
	".mem-rule-budget-fill{height:100%;border-radius:999px;background:var(--dsw-alias-link);transition:width .2s}",
	".mem-rule-budget[data-overflow='true'] .mem-rule-budget-fill{background:var(--dsw-alias-state-warn-primary)}",
	".mem-rule-budget-note{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".mem-rule-budget[data-overflow='true'] .mem-rule-budget-note{color:var(--dsw-alias-state-warn-primary)}",
	".mem-rule-notice{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);min-width:0}",
	".mem-rule-notice[data-tone='ok']{border-color:var(--dsw-alias-state-success-primary)}",
	".mem-rule-notice-text{flex:1;min-width:0;overflow-wrap:anywhere}",
	".mem-rule-section{display:flex;flex-direction:column;gap:7px;min-width:0;padding:12px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1)}",
	".mem-rule-section-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;min-width:0}",
	".mem-rule-section-heading{display:flex;flex-direction:column;gap:2px;min-width:0}",
	".mem-rule-section-title{margin:0;font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary)}",
	".mem-rule-section-sub{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".mem-rule-section-count{flex:none;font-size:11px;line-height:18px;padding:0 7px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".mem-rule-row{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:9px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);min-width:0}",
	".mem-rule-row[data-rule-status='staged']{border-color:var(--dsw-alias-border-l2)}",
	".mem-rule-row-archived{background:var(--dsw-alias-bg-layer-2)}",
	".mem-rule-row-archived .mem-rule-text{color:var(--dsw-alias-label-secondary)}",
	".mem-rule-main{display:flex;flex-direction:column;gap:5px;min-width:0;flex:1}",
	".mem-rule-text{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);word-break:break-word;white-space:pre-wrap;overflow-wrap:anywhere}",
	".mem-rule-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);min-width:0}",
	".mem-rule-ws{overflow-wrap:anywhere}",
	".mem-rule-actions{display:flex;flex-direction:column;align-items:flex-end;gap:6px;flex:none;max-width:290px}",
	".mem-rule-buttons{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:6px}",
	".mem-rule-confirm-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);text-align:right;overflow-wrap:anywhere}",
	".mem-rule-row-error{font-size:11px;line-height:16px;color:var(--dsw-alias-state-error-primary);text-align:right;overflow-wrap:anywhere}",
	".mem-rule-empty{font-size:12px;line-height:19px;color:var(--dsw-alias-label-tertiary);padding:1px 0}",
	".mem-rule-archived-toggle{align-self:flex-start}",
	"@media (max-width:680px){.mem-rule-row{flex-direction:column}.mem-rule-actions{align-items:flex-start;max-width:none;width:100%}.mem-rule-buttons{justify-content:flex-start}.mem-rule-confirm-hint,.mem-rule-row-error{text-align:left}}",
].join("");
		exps["css"] = css;
		return exps;
	})();
		//#endregion
		//#region lib/client/css/about.js
	var mod_css_about_js = (function () {
		var exps = {};
/** 【关于用户】页:全局主题笔记列表、正文、来源与操作。只使用主题令牌。 */
const css = [
	".mem-about-card{display:flex;flex-direction:column;gap:12px;min-width:0}",
	".mem-about-list{display:flex;flex-direction:column;gap:10px;min-width:0}",
	".mem-about-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:11px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);min-width:0}",
	".mem-about-row-archived{background:var(--dsw-alias-bg-layer-2)}",
	".mem-about-row-archived .mem-about-content{color:var(--dsw-alias-label-secondary)}",
	".mem-about-main{display:flex;flex-direction:column;gap:6px;min-width:0;flex:1}",
	".mem-about-head{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;min-width:0}",
	".mem-about-title{margin:0;font-size:14px;line-height:21px;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}",
	".mem-about-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);min-width:0;font-variant-numeric:tabular-nums}",
	".mem-about-scope{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".mem-about-label{font-weight:600;color:var(--dsw-alias-label-secondary)}",
	".mem-about-content{margin:0;font-family:inherit;font-size:13px;line-height:21px;color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;min-width:0}",
	".mem-about-sources{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".mem-about-actions{display:flex;flex-direction:column;align-items:flex-end;gap:6px;flex:none;max-width:260px}",
	".mem-about-buttons{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:6px}",
	".mem-about-confirm-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);text-align:right;overflow-wrap:anywhere}",
	".mem-about-row-error{font-size:11px;line-height:16px;color:var(--dsw-alias-state-error-primary);text-align:right;overflow-wrap:anywhere}",
	".mem-about-notice{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);min-width:0}",
	".mem-about-notice[data-tone='ok']{border-color:var(--dsw-alias-state-success-primary)}",
	".mem-about-notice-text{flex:1;min-width:0;overflow-wrap:anywhere}",
	".mem-about-foot{border-top:1px dashed var(--dsw-alias-border-l1);padding-top:10px}",
	"@media (max-width:680px){.mem-about-row{flex-direction:column}.mem-about-actions{align-items:flex-start;max-width:none;width:100%}.mem-about-buttons{justify-content:flex-start}.mem-about-confirm-hint,.mem-about-row-error{text-align:left}}",
].join("");
		exps["css"] = css;
		return exps;
	})();
		//#endregion
		//#region lib/client/css.js
	var mod_css_js = (function () {
		var exps = {};
		var base = mod_css_base_js["css"];
		var shell = mod_css_shell_js["css"];
		var overview = mod_css_overview_js["css"];
		var memories = mod_css_memories_js["css"];
		var recall = mod_css_recall_js["css"];
		var config = mod_css_config_js["css"];
		var persona = mod_css_persona_js["css"];
		var rules = mod_css_rules_js["css"];
		var about = mod_css_about_js["css"];
/**
 * 样式聚合入口:各面板只往自己的 `css/<panel>.js` 里加样式,这里统一拼成一份字符串注入。
 *
 * 顺序 = 层叠优先级(后者覆盖同名的前者):
 *   base(共享原子组件 + 通用版式)→ shell(页面外壳)→ 各面板。
 *
 * 只允许 DSH 主题令牌;`TAG_ID` 的 querySelector 栅栏保证重复调用也只插一份。
 * (v1.15 集成阶段已删除过渡期的 `css/legacy.js`,所有类都由下面这些模块自洽提供。)
 */

const CSS = [base, shell, overview, memories, recall, config, persona, rules, about].join("");

const TAG_ID = "neural-mind/page.css";

/** 样式注入:工厂每次被调都试一次,querySelector 栅栏保证重复登记/调用也只插一份。 */
function injectCss() {
	if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(TAG_ID) + "]") === null) {
		const tag = document.createElement("style");
		tag.dataset.plugin = "neural-mind";
		tag.dataset.pluginCss = TAG_ID;
		tag.textContent = CSS;
		document.head.appendChild(tag);
	}
}
		exps["injectCss"] = injectCss;
		return exps;
	})();
		//#endregion
		//#region lib/client/i18n/base.js
	var mod_i18n_base_js = (function () {
		var exps = {};
/**
 * 共享词典(页面外壳 + 通用组件 + 状态词)。
 * 面板词典在同目录的 `<panel>.js` 里,由 locale.js 合并。
 */
const zh = {
	tab: "记忆",
	pageIntro: "长期记忆池 · 自动记住、自动想起。这里可以看它记得什么、怎么用、为什么没想起。",
	navOverview: "总览",
	navMemories: "记忆",
	navRecall: "召回",
	navConfig: "配置",
	navProfile: "用户说明",
	navAbout: "关于用户",
	navIdentity: "身份",
	navSoul: "SOUL",
	navRules: "律法",
	navAudit: "审计",
	navGroupDaily: "日常使用",
	navGroupLayers: "常驻设定",
	navGroupManage: "管理",
	headerRefresh: "刷新",
	headerRefreshing: "刷新中…",
	headerRefreshHint: "重取总览与当前页的数据(不修改配置;保留未保存草稿)",
	headerStatusOk: "运行正常",
	headerStatusWarn: "{n} 项需注意",
	headerStatusLoading: "读取状态中…",
	headerStatusError: "状态读取失败",
	headerStatusStale: "刷新失败，显示上次数据",
	headerStatusHint: "查看运行状态",
	headerStaleTitle: "总览刷新失败，正在显示上次数据",
	badgeRulesHint: "待确认的律法候选",
	badgeSoulHint: "待处理的 SOUL 提议",
	stStorage: "存储",
	stStoragePersisted: "已落盘",
	stStorageMemory: "内存态",
	stStorageMemoryHint: "存储服务未就绪:本次运行不落盘,重启会丢记忆。其余功能照常。",
	stStorageUnknown: "未知",
	stVector: "向量路",
	stVectorOn: "已开启",
	stVectorOff: "未开启",
	stVectorNoKey: "缺凭据",
	stVectorUnconfigured: "未配全",
	stVectorLoading: "加载中",
	stVectorLoadFailed: "加载失败",
	stVectorMissing: "内核或模型缺失",
	stVectorHint: "向量路关闭时没有召回(自动注入与 memory_recall 都不工作);写记忆、管理照常。",
	stVectorDisabledHint: "语义检索总开关关闭:不配置端点、不发 embedding 请求,也不召回。",
	stVectorUnconfiguredHint: "语义检索开着,但端点 / 模型没填全:没有向量路就不召回。到「配置 → 向量检索」补齐 baseUrl + modelId,或填内置模型路径。",
	stVectorLoadingHint: "内置模型正在加载 / 预热:就绪后自动参与召回,不用操作;一直停在这里就看「配置 → 本地模型」。",
	stVectorLoadFailedHint: "已配置但最近一次加载或调用失败:{reason};这一轮不召回。到「配置 → 向量检索」点「测试连接」看详情,修复后保存会热重建。",
	stVectorMissingHint: "本地内核或模型还没装好:{reason}。到「配置 → 本地模型」安装内核并下载模型,或改用外部 embedding 端点。",
	stVectorNoKeyHint: "端点与模型已配置,但凭据解析不到:没有向量路就不召回。到「配置 → 向量检索」补凭据或勾选「本地端点免密钥」。",
	stVectorOnHint: "检索只有一套机制:embedding 按余弦粗召回候选,本地重排打分排序;最终顺序再叠加时效、工作区与来源分支系数。",
	stRecall: "召回",
	stRecallOn: "开",
	stRecallOff: "仅手动",
	stRecallHint: "自动召回只控制动态记忆的自动检索/注入;人格、身份卡、用户说明、行为律法由各自的常驻开关控制。手动 memory_recall 照常可用。",
	stRecallOffHint: "自动召回记忆已关闭:只停动态记忆的自动检索/注入,记忆照常写入;人格、身份卡、用户说明、行为律法不受影响。需要时让模型调用 memory_recall,或在「配置 → 注入与召回」重新打开自动召回记忆。",
	stScope: "工作区范围",
	stScopeAll: "全部启用",
	stScopeSome: "{n} 个停用",
	stScopeHint: "停用的工作区完全不介入:不写记忆、不提炼、不召回、不注入。",
	statusOk: "正常",
	statusWarn: "注意",
	statusError: "异常",
	statusInfo: "提示",
	statsStaged: "暂存",
	commonLoading: "加载中…",
	commonError: "加载失败",
	commonRetry: "重试",
	commonRefresh: "刷新",
	commonEmpty: "暂无数据",
	commonEmptyHint: "还没有内容。",
	commonSave: "保存",
	commonSaved: "已保存",
	commonCancel: "取消",
	commonClose: "关闭",
	commonReset: "重置",
	commonAll: "全部",
	commonSearch: "搜索",
	commonClear: "清除",
	commonCopy: "复制",
	commonCopied: "已复制",
	commonCopyFailed: "复制失败",
	commonMore: "加载更多",
	commonShowMore: "查看更多",
	commonChars: "字符",
	commonCount: "{n} 条",
	commonItems: "{n} 项",
	commonUnknown: "未知",
	commonEnabled: "已启用",
	commonDisabled: "已停用",
	commonOn: "开",
	commonOff: "关",
	commonBack: "返回",
	commonOpen: "打开",
	commonNoData: "没有数据",
	commonNone: "无",
	commonJustNow: "刚刚",
	commonMinutesAgo: "{n} 分钟前",
	commonHoursAgo: "{n} 小时前",
	commonDaysAgo: "{n} 天前",
	commonUpdatedAt: "更新于 {time}",
	commonVersion: "版本",
	commonNow: "现在",
	commonUnknownTime: "—",
};

const en = {
	tab: "Memory",
	pageIntro: "Long-term memory pool · remembers and recalls on its own. See what it knows, how it's used, and why it stayed quiet.",
	navOverview: "Overview",
	navMemories: "Memories",
	navRecall: "Recall",
	navConfig: "Config",
	navProfile: "User brief",
	navAbout: "About you",
	navIdentity: "Identity",
	navSoul: "SOUL",
	navRules: "Rules",
	navAudit: "Audit",
	navGroupDaily: "Daily",
	navGroupLayers: "Always on",
	navGroupManage: "Manage",
	headerRefresh: "Refresh",
	headerRefreshing: "Refreshing…",
	headerRefreshHint: "Reload overview and the current page (does not change config; keeps drafts)",
	headerStatusOk: "All good",
	headerStatusWarn: "{n} need attention",
	headerStatusLoading: "Checking status…",
	headerStatusError: "Status unavailable",
	headerStatusStale: "Refresh failed — showing previous data",
	headerStatusHint: "View system status",
	headerStaleTitle: "Overview refresh failed — showing previous data",
	badgeRulesHint: "Rule candidates awaiting your decision",
	badgeSoulHint: "SOUL proposals awaiting your decision",
	stStorage: "Storage",
	stStoragePersisted: "Persisted",
	stStorageMemory: "In-memory",
	stStorageMemoryHint: "Storage service is not ready: nothing is persisted this run, a restart forgets everything. Everything else still works.",
	stStorageUnknown: "Unknown",
	stVector: "Vector lane",
	stVectorOn: "Enabled",
	stVectorOff: "Off",
	stVectorNoKey: "No key",
	stVectorUnconfigured: "Incomplete",
	stVectorLoading: "Loading",
	stVectorLoadFailed: "Load failed",
	stVectorMissing: "Runtime/model missing",
	stVectorHint: "With the vector lane off there is no recall (neither auto-injection nor memory_recall); writing and management still work.",
	stVectorDisabledHint: "Semantic search master switch is off: no endpoint, no embedding requests, no recall.",
	stVectorUnconfiguredHint: "Semantic search is on but endpoint/model are incomplete: without the vector lane there is no recall. Fill in baseUrl + modelId (or a local model path) under Config → Vector search.",
	stVectorLoadingHint: "The local model is loading/warming up: it joins recall once ready. If it stays here, check Config → Local models.",
	stVectorLoadFailedHint: "Configured, but the last load/call failed: {reason}. No recall this turn. Re-check with Test connection under Config → Vector search; saving after a fix triggers a hot rebuild.",
	stVectorMissingHint: "The local runtime or model is not installed yet: {reason}. Install the runtime and download a model under Config → Local models, or switch to an external embedding endpoint.",
	stVectorNoKeyHint: "Endpoint and model are configured but no credential resolves: without the vector lane there is no recall. Add a key or enable “keyless local endpoint” under Config → Vector search.",
	stVectorOnHint: "Retrieval has one mechanism: embedding recalls candidates coarsely by cosine, local reranking scores them, then recency, workspace, and source-branch factors apply.",
	stRecall: "Recall",
	stRecallOn: "On",
	stRecallOff: "Manual only",
	stRecallHint: "Auto recall controls only dynamic memory retrieval/injection. Persona, identity card, user brief and behavior rules follow their own always-on switches. The manual memory_recall tool keeps working.",
	stRecallOffHint: "Automatic memory recall is off: only dynamic memory retrieval/injection stops, and memories are still written. Persona, identity card, user brief and behavior rules are unaffected. Ask the model to call memory_recall, or turn automatic memory recall back on under Config → Injection & recall.",
	stScope: "Workspaces",
	stScopeAll: "All enabled",
	stScopeSome: "{n} disabled",
	stScopeHint: "Disabled workspaces are fully opted out: no writes, no extraction, no recall, no injection.",
	statusOk: "OK",
	statusWarn: "Attention",
	statusError: "Error",
	statusInfo: "Info",
	statsStaged: "Staged",
	commonLoading: "Loading…",
	commonError: "Load failed",
	commonRetry: "Retry",
	commonRefresh: "Refresh",
	commonEmpty: "No data",
	commonEmptyHint: "Nothing here yet.",
	commonSave: "Save",
	commonSaved: "Saved",
	commonCancel: "Cancel",
	commonClose: "Close",
	commonReset: "Reset",
	commonAll: "All",
	commonSearch: "Search",
	commonClear: "Clear",
	commonCopy: "Copy",
	commonCopied: "Copied",
	commonCopyFailed: "Copy failed",
	commonMore: "Load more",
	commonShowMore: "Show more",
	commonChars: "chars",
	commonCount: "{n}",
	commonItems: "{n}",
	commonUnknown: "Unknown",
	commonEnabled: "Enabled",
	commonDisabled: "Disabled",
	commonOn: "On",
	commonOff: "Off",
	commonBack: "Back",
	commonOpen: "Open",
	commonNoData: "No data",
	commonNone: "None",
	commonJustNow: "just now",
	commonMinutesAgo: "{n} min ago",
	commonHoursAgo: "{n} h ago",
	commonDaysAgo: "{n} d ago",
	commonUpdatedAt: "Updated {time}",
	commonVersion: "Version",
	commonNow: "now",
	commonUnknownTime: "—",
};
		exps["zh"] = zh;
		exps["en"] = en;
		return exps;
	})();
		//#endregion
		//#region lib/client/i18n/overview.js
	var mod_i18n_overview_js = (function () {
		var exps = {};
/**
 * 总览面板词典(v1.15)。key 前缀 `ov*`;共享词(存储/向量/召回/工作区状态等)见
 * `i18n/base.js`,不在此重复定义。
 *
 * 文案原则:诚实(内存态要明说重启失忆)、不吓人(降级不是错误)、口语化、可行动。
 */
const zh = {
	// ── KPI ────────────────────────────────────────────────────────
	ovKpiTitle: "记忆盘子",
	ovKpiSub: "一眼看完:存了多少、消化到哪、向量覆盖多少。",
	ovKpiLongTerm: "主题笔记",
	ovKpiLongTermSub: "生效 {active} · 归档 {archived}",
	ovKpiHot: "热缓冲",
	ovKpiHotSub: "未消化 {n}",
	ovKpiHotClean: "已全部消化",
	ovKpiOutbox: "提炼队列",
	ovKpiOutboxSub: "待处理 {pending} · 死信 {dead}",
	ovKpiEmbedded: "向量覆盖",
	ovKpiEmbeddedOff: "未启用",
	ovKpiEmbeddedHint: "语义检索关着:没有向量路就不召回(写记忆、管理照常)。",
	ovKpiEmbeddedEmpty: "还没有可向量化的记忆",
	ovKpiInjection: "本次运行注入",
	ovKpiInjectionSub: "{chars} 字符 · 命中 {records} 条",
	ovKpiWorkspaces: "工作区",
	ovKpiWorkspacesSub: "启用 {enabled} · 停用 {disabled}",

	// ── 顶部单行健康摘要 ────────────────────────────────────────────
	ovHealthTopOk: "健康检查:全部正常",
	ovHealthTopWarn: "健康检查:{n} 项需关注",
	ovHealthTopInfo: "健康检查:{n} 项提示",

	// ── 启动告警(0.7.0:ready 不再清空 health.warnings)────────────
	ovHealthWarnings: "启动告警 {n} 条",
	ovHealthWarningsDesc: "启动/降级过程中记下的问题;展开看具体内容。",
	ovHealthWarningsShow: "展开",
	ovHealthWarningsHide: "收起",

	// ── 状态自检 ───────────────────────────────────────────────────
	ovHealthTitle: "状态自检",
	ovHealthSub: "逐项检查,不拦路;有降级会说明后果。",
	ovCheckStorage: "存储落盘",
	ovCheckStorageOk: "记忆已落盘,重启不丢。",
	ovCheckStorageWarn: "当前是内存态:重启会丢记忆,其余功能照常。",
	ovCheckNotesStorage: "笔记存储落盘",
	ovCheckNotesStorageWarn: "主题笔记与纪要仅保存在本次进程内存,重启会丢失。请检查存储目录/权限或查看日志。",
	ovCheckVector: "向量路",
	ovCheckVectorOk: "纯向量检索可用:{model} · {dim} 维。",
	ovCheckVectorOff: "语义检索已关闭:不会召回(自动注入与 memory_recall 都不可用)。",
	ovCheckVectorUnconfigured: "已开启但端点/模型没配全:没有向量路就不召回。",
	ovCheckVectorNoKey: "凭据解析不到:没有向量路就不召回;本地端点可勾选免密钥。",
	ovCheckVectorFailure: "上次调用失败:{reason};那一轮不召回。",
	ovCheckVectorLoading: "内置模型正在加载/预热,就绪后自动参与召回。",
	ovCheckVectorMissing: "本地内核或模型缺失:{reason};到「配置 → 本地模型」安装后再试。",
	ovCheckVectorUnavailable: "已配置但当前不可用:没有向量路就不召回;到「配置 → 向量检索」点「测试连接」看详情。",
	ovCheckRerank: "本地重排（必需）",
	ovCheckRerankOk: "重排模型已就绪:embedding 粗召回后由重排打分,唯一注入门槛看重排分。",
	ovCheckRerankMissing: "还没有下载并选用本地重排模型:语义检索(自动注入与手动召回)不可用,不会退回余弦。请到「配置 → 本地模型」下载并选用重排模型。",
	ovCheckRerankDisabled: "本地重排已关闭:记忆检索不可用,不会改用余弦。请到「配置」打开并选用重排模型。",
	ovCheckRerankLoading: "本地重排模型正在加载:就绪前不会召回或注入,就绪后自动参与,不会改用余弦。",
	ovCheckRerankFailed: "本地重排加载失败:{reason};语义检索不可用,不会退回余弦。请检查模型文件与内核后重新加载。",
	ovCheckExtract: "后台提炼",
	ovCheckExtractOk: "热缓冲消化正常,队列无积压。",
	ovCheckExtractOff: "后台提炼已关闭:热缓冲不会自动沉淀成长期记忆。",
	ovCheckExtractBacklog: "热缓冲有 {n} 条未消化,稍后会自动处理;着急可手动触发。",
	ovCheckExtractDead: "提炼队列有 {n} 条死信;日志路径见「配置」页,可在那里查看最近日志。",
	ovCheckExtractLastOk: "上次整理 {time}:{turns} 回合 / {chars} 字符,成功。",
	ovCheckExtractFailed: "上次整理 {time} 失败:{reason};后台会按退避重试,详情见「审计」页。",
	ovCheckExtractDrops: "整理丢弃",
	ovCheckExtractDropsDesc: "本次运行丢弃 {n} 条:低置信度 {low} · 注入特征 {injection} · 密钥形态 {secret} · 超长 {oversized}。",
	ovCheckRecall: "自动召回记忆",
	ovCheckRecallOk: "开着的:对话开始时会自动检索并注入相关动态记忆;人格、身份卡、用户说明、行为律法另由各自开关控制。",
	ovCheckRecallWarn: "自动召回记忆已关闭:只停动态记忆的自动检索/注入,记忆照常写入;人格、身份卡、用户说明、行为律法不受影响。手动 memory_recall 仍可用。",
	ovCheckWorkspace: "工作区范围",
	ovCheckWorkspaceOk: "所有工作区都参与记忆。",
	ovCheckWorkspaceInfo: "有 {n} 个工作区停用,完全不参与写入/召回/注入。",
	ovCheckProfile: "用户说明",
	ovCheckProfileOk: "用户说明已配置,会随上下文一起注入。",
	ovCheckProfileInfo: "用户说明文件还没配置,注入里会少一层用户偏好。",
	ovCheckProfileDisabled: "用户说明已关闭:当前不注入,文件与内容保留;可在「配置 → 常驻人格与规矩」重新打开。",
	ovCheckSoul: "人格（SOUL）",
	ovCheckSoulOk: "SOUL 开着:当前 {chars} 字符,{versions} 个版本,每轮常驻注入。",
	ovCheckSoulInfo: "SOUL 人格已关闭:不注入,提议与自改也停用;文件保留,可在「配置 → 常驻人格与规矩」重新打开。",
	ovCheckIdentity: "身份卡",
	ovCheckIdentityOff: "身份卡已关闭:当前不注入,文件保留;可在「配置 → 常驻人格与规矩」重新打开。",
	ovCheckRules: "行为律法",
	ovCheckRulesOff: "行为律法常驻注入已关闭:当前不注入任何律法;规则记录、候选/采纳/归档和律法页管理照常。可在「配置 → 常驻人格与规矩」重新打开。",

	// ── 立即整理(R15b)──────────────────────────────────────────────
	ovFlushNow: "立即采集纪要",
	ovFlushNowHint: "把等待采集的对话回合立刻排进纪要提炼(需要确认)",
	ovFlushConfirmHint: "会立即调用纪要模型处理待采集回合,这会消耗一次模型调用;之后仍由主题笔记整理归并。",
	ovFlushConfirm: "确认采集",
	ovFlushBusy: "采集中…",
	ovFlushScheduled: "已排队采集 {n} 个会话;后台执行,结果见下方「状态自检」。",
	ovFlushThrottled: "刚整理过:60 秒内只允许一次,请 {s} 秒后再试。",
	ovFlushEmpty: "没有等待采集的回合——队列是空的。",
	ovFlushUnavailable: "当前不能手动采集:后台纪要提炼已关闭、模型服务不可用,或采集器未就绪。",
	ovFlushFailed: "采集请求失败:{reason}",

	// ── 立即归并(§16.8.2)────────────────────────────────────────────
	ovCurateNow: "立即归并",
	ovCurateNowHint: "把待整理纪要归并成主题笔记，并提取律法候选(需要确认)",
	ovCurateConfirmHint: "会立刻跑一次主题笔记整理，可能调用一次整理模型读取待整理纪要与相关笔记。",
	ovCurateConfirm: "确认归并",
	ovCurateBusy: "归并中…",
	ovCurateScheduled: "已排入整理;后台执行,结果见「状态自检」与审计。",
	ovCurateRunning: "整理正在进行,这次没有重复排。",
	ovCurateThrottled: "刚整理过:60 秒内只允许一次,请 {s} 秒后再试。",
	ovCurateDisabled: "自动主题笔记整理已关闭(curation.enabled=false);对话纪要仍可采集，手动记住与动态注入不受影响。",
	ovCurateUnavailable: "整理层还没接线或正在热重建,稍后再试。",
	ovCurateFailed: "整理请求失败:{reason}",
	ovCurateApplied: "整理完成:处理 {processed} 条待整理纪要,更新 {notes} 篇主题笔记,归档 {archived} 篇。",
	ovCurateNoop: "整理完成:没有可写入的新增内容,主题笔记未改动。",
	ovCurateEmpty: "没有待整理的会话纪要,无需整理,也未调用模型。",
	ovCurateModelUnavailable: "整理模型不可用:{reason};本次未写入任何内容,待整理纪要会保留。",
	ovCurateHiddenRanges: "整理被隐藏区间挡下:{reason};未写入任何内容。",
	ovCurateAbandoned: "整理已中止(插件重载或停用);待整理内容已保留。",
	ovCurateUnfinished: "整理未完成,请稍后重试。",

	// ── 最近注入 ───────────────────────────────────────────────────
	ovInjectTitle: "最近注入",
	ovInjectSub: "只记模式、计数与跳过原因;点开一行可看这一轮的条目摘要与相关度,并标注「有用 / 没用」(不记你的查询)。",
	ovInjectEmpty: "还没有注入记录",
	ovInjectEmptyHint: "正常聊几轮,这里会写清每次注入/跳过和原因。",
	ovInjectChars: "{n} 字符",
	ovInjectRecords: "{n} 条",
	ovInjectExpand: "展开这一轮注入明细",
	ovInjectCollapse: "收起这一轮注入明细",
	ovInjLoading: "正在读取这一轮的条目…",
	ovInjLoadFailed: "条目读取失败:{reason}",
	ovInjNoItems: "这一轮没有注入条目(跳过的轮次不会产生条目)。",
	ovInjItemsMissing: "这一轮的条目记录已不在,无法展开标注。",
	ovInjGone: "正文已不可查看",
	ovInjScore: "相关度 {v}",
	ovInjUseful: "有用",
	ovInjUseless: "没用",
	ovInjVoteHint: "再点一次同一个按钮 = 撤销标注",
	ovInjVoteFailed: "标注失败:{reason}",
	ovInjVotes: "有用 {u} · 没用 {x}",
	ovFbAccuracy: "累计准确率",
	ovFbAccuracyHint: "准确率 = 有用 / (有用 + 没用),来自你的标注,不是模型自报的相关度。",
	ovFbTotal: "标注总数",
	ovFbBreakdown: "有用 {u} · 没用 {x}",
	ovFbEmpty: "还没有标注",
	ovFbClear: "清空标注",
	ovFbClearConfirmHint: "确定清空全部标注?此操作不可撤销。",
	ovFbClearConfirm: "确认清空",
	ovFbClearing: "清空中…",
	ovFbCleared: "已清空 {n} 条标注",
	ovFbClearFailed: "清空失败:{reason}",
	ovModeInject: "注入",
	ovModeResident: "常驻",
	ovModeDigest: "旧版近期动态（历史）",
	ovModeSkip: "跳过",
	ovReasonWorkspaceDisabled: "工作区已停用",
	ovReasonAutoRecallOff: "自动召回已关闭",
	ovReasonNoQuery: "没有可检索的查询",
	ovReasonPressure: "上下文压力高,主动让位",
	ovReasonInlineTimeout: "检索超时,先跳过",
	ovReasonSearchUnavailable: "检索暂不可用",
	ovReasonSemanticRequired: "未配置向量端点,不召回",
	ovReasonNoHits: "没有命中相关记忆",
	ovReasonSubagent: "子代理会话不注入",
	ovReasonInjectError: "注入失败（不影响主流程，详情见审计/日志）",
	ovInjectQuality: "相关 {r} · 可信 {c}",
	ovInjectQualityHint: "注入时的相关度与记忆可信度(只记录,不参与注入选择)",
	ovInjectLowTrust: "低可信 {n}",

	// ── 使用量(0.6.7 §14)───────────────────────────────────────────
	ovUsageTitle: "使用量",
	ovUsageSub: "落盘的注入 / 跳过 / 提炼 / 召回计数(跨重启可读;质量均值只作展示)。",
	ovUsageInject: "今日注入",
	ovUsageSkip: "今日跳过",
	ovUsageExtract: "提炼成功",
	ovUsageRecall: "召回调用",
	ovUsageAvg: "质量均值",
	ovUsageRelevance: "相关 {v}",
	ovUsageConfidence: "可信 {v}",
	ovUsageRetention: "日汇总 {d} 天 / 明细 {detail} 天",
	ovUsageInMemory: "未落盘:只记在内存里,重启归零",
	ovUsageUnavailable: "用量未落盘",
	ovUsageUnavailableHint: "storageDomain 缺席、观测域打开失败或 usageLog 关闭时,只保留进程内计数(重启归零)。",

	// ── 记忆池体检(只读)─────────────────────────────────────────────
	ovPoolTitle: "记忆池体检",
	ovPoolSub: "只读估算:主题笔记与热缓冲条数、估算体积和待处理队列;不含向量,不是磁盘占用。",
	ovPoolNotes: "主题笔记",
	ovPoolHot: "热缓冲",
	ovPoolPending: "待整理",
	ovPoolDead: "死信",
	ovPoolVolume: "估算体积 {size}",
	ovPoolUndigested: "未消化热缓冲 {n}",
	ovPoolOldest: "最久待整理 {days} 天",
	ovPoolDuplicate: "重复候选组 {n}",
	ovPoolUpdated: "统计于 {time}",
	ovPoolPartial: "扫描达到条数上限,以上为部分统计。",
	ovPoolRefresh: "重新估算",
	ovPoolError: "记忆池统计读取失败",

	// ── 记忆构成 ───────────────────────────────────────────────────
	ovCompTitle: "记忆构成",
	ovCompSub: "按类型与状态看分布,占比按各自合计算。",

	// ── 主题概览(§16.8.7)──────────────────────────────────────────
	ovTopicsTitle: "主题概览",
	ovTopicsSub: "整理层按主题写的 2–3 句叙述;点开「记忆」可按内容找细节。",
	ovTopicsEmpty: "还没有主题概览",
	ovTopicsEmptyHint: "整理层每 5 小时跑一次;也可以在上面点「立即归并」。",
	ovTopicMeta: "{n} 条事件 · {ws}",
	ovCompScope: "按范围",
	ovScopeGlobal: "关于用户（全局）",
	ovScopeWorkspace: "工作区",
	ovCompStatus: "按状态",
	ovKindRule: "律法",
	ovKindSoul: "SOUL 提议",
	ovStatusActive: "活跃",
	ovStatusArchived: "归档",

	// ── 最近审计 ───────────────────────────────────────────────────
	ovAuditTitle: "最近审计",
	ovAuditSub: "写入/确认/配置变更都会留痕,完整记录在「审计」页。",
	ovAuditEmpty: "本次运行还没有审计记录",
	ovAuditEmptyHint: "写入纪要/主题笔记、归并整理、修改律法或 SOUL 之后,这里会出现留痕。",
	ovJumpAudit: "查看全部审计",
	ovJumpHint: "切到「审计」页签可以看全部记录。",

	// ── 空池 / 加载 / 错误 ─────────────────────────────────────────
	ovEmptyTitle: "长期记忆还是空的",
	ovEmptyHint: "正常聊几轮后会先进入热缓冲,消化后才沉淀成长期记忆——不用做额外操作。",
	ovEmptyHotHint: "长期池还是空的;热缓冲里已有 {n} 条,消化后会自动进来。",

	// ── §18 总览工作台 / 常驻界面补充 ───────────────────────────────
	ovAllClear: "没有需要你决定的事项，运行一切正常。",
	ovIssuesTitle: "需要留意",
	ovIssueActionConfig: "去配置处理",
	ovIssueActionAudit: "查看审计",
	ovDecisionsTitle: "需要你决定",
	ovDecisionRulesCount: "律法候选 {n} 条",
	ovDecisionSoulCount: "SOUL 提议 {n} 篇",
	ovDecisionMore: "还有 {n} 条，到所属页查看",
	ovDecisionRulesAction: "去律法页处理",
	ovDecisionSoulAction: "查看差异",
	ovRecentLearnedTitle: "最近更新的笔记",
	ovRecentLearnedAll: "全部笔记",
	ovRecentLearnedEmpty: "还没有主题笔记。聊几轮后，整理出的主题笔记会出现在这里。",
	ovRecentLearnedView: "查看",
	ovRecentRecallTitle: "最近召回",
	ovRecentRecallAll: "召回试验",
	ovRunDetails: "运行详情",
	ovRunDetailsSub: "健康检查、今日用量、记忆构成与手动维护",
	ovRunDetailsShow: "展开",
	ovRunDetailsHide: "收起",
	ovRunUpdatedAt: "更新于 {time}",
	ovRunHealth: "健康检查",
	ovRunMaintenance: "手动维护",
	ovInjDetailUnavailable: "这次召回的明细没有保留，无法展开标注。",
	ovInjRefreshFallback: "明细重读失败：{reason}；先显示现有记录。",
	ovInjNotSaved: "标注只在本次运行有效：写入本机失败，重启后会丢。",
	ovFbNotSaved: "已清空内存中的标注，但写入本机失败，重启后会恢复。",
};

const en = {
	// ── KPI ────────────────────────────────────────────────────────
	ovKpiTitle: "Memory at a glance",
	ovKpiSub: "How much is stored, how far digestion got, how well vectors cover it.",
	ovKpiLongTerm: "Topic notes",
	ovKpiLongTermSub: "active {active} · archived {archived}",
	ovKpiHot: "Hot buffer",
	ovKpiHotSub: "{n} not digested yet",
	ovKpiHotClean: "All digested",
	ovKpiOutbox: "Extraction queue",
	ovKpiOutboxSub: "pending {pending} · dead {dead}",
	ovKpiEmbedded: "Vector coverage",
	ovKpiEmbeddedOff: "Off",
	ovKpiEmbeddedHint: "Semantic search is off: no vector lane means no recall (writing and management still work).",
	ovKpiEmbeddedEmpty: "Nothing to embed yet",
	ovKpiInjection: "Injections this run",
	ovKpiInjectionSub: "{chars} chars · {records} memories",
	ovKpiWorkspaces: "Workspaces",
	ovKpiWorkspacesSub: "enabled {enabled} · disabled {disabled}",

	// ── Top single-line health summary ─────────────────────────────
	ovHealthTopOk: "Health check: all good",
	ovHealthTopWarn: "Health check: {n} need attention",
	ovHealthTopInfo: "Health check: {n} notes",

	// ── Startup warnings (0.7.0: ready no longer clears health.warnings) ──
	ovHealthWarnings: "{n} startup warnings",
	ovHealthWarningsDesc: "Problems recorded during startup/degradation; expand for details.",
	ovHealthWarningsShow: "Expand",
	ovHealthWarningsHide: "Collapse",

	// ── Health checks ──────────────────────────────────────────────
	ovHealthTitle: "Self-check",
	ovHealthSub: "Each item stands alone; degradations say what they cost.",
	ovCheckStorage: "Storage",
	ovCheckStorageOk: "Memories are persisted and survive a restart.",
	ovCheckStorageWarn: "In-memory only: a restart forgets memories. Everything else works.",
	ovCheckNotesStorage: "Notes storage",
	ovCheckNotesStorageWarn: "Topic notes and captures are kept only in memory for this process and will be lost on restart. Check the storage path and permissions or review the logs.",
	ovCheckVector: "Vector lane",
	ovCheckVectorOk: "Vector retrieval available: {model} · {dim} dims.",
	ovCheckVectorOff: "Semantic search is off: no recall (neither auto-injection nor memory_recall).",
	ovCheckVectorUnconfigured: "Enabled but endpoint/model incomplete: without the vector lane there is no recall.",
	ovCheckVectorNoKey: "No credential resolves: without the vector lane there is no recall. Keyless local endpoints can opt in.",
	ovCheckVectorFailure: "Last call failed: {reason}; that turn had no recall.",
	ovCheckVectorLoading: "The local model is loading/warming up; it joins recall once ready.",
	ovCheckVectorMissing: "Local runtime or model missing: {reason}; install it under Config → Local models and retry.",
	ovCheckVectorUnavailable: "Configured but currently unavailable: no vector lane, no recall; see Test connection under Config → Vector search.",
	ovCheckRerank: "Local reranking (required)",
	ovCheckRerankOk: "Reranker model is ready: embedding recalls candidates, reranking scores them, and the only injection gate uses the rerank score.",
	ovCheckRerankMissing: "No local reranker model downloaded and selected yet: semantic retrieval (auto-injection and manual recall) is unavailable and does not fall back to cosine. Download and select a reranker under Config → Local models.",
	ovCheckRerankDisabled: "Local reranking is disabled: memory retrieval is unavailable and does not fall back to cosine. Enable it and select a reranker model in Config.",
	ovCheckRerankLoading: "The local reranker model is loading: nothing is recalled or injected until ready; it will join automatically, with no cosine fallback.",
	ovCheckRerankFailed: "Local reranker failed to load: {reason}; semantic retrieval is unavailable and does not fall back to cosine. Check the model file and runtime, then reload.",
	ovCheckExtract: "Background extraction",
	ovCheckExtractOk: "Hot buffer is digesting normally; queue is clear.",
	ovCheckExtractOff: "Background extraction is off: the hot buffer won't settle into long-term memory.",
	ovCheckExtractBacklog: "{n} hot-buffer entries are waiting; handled automatically soon (or trigger manually).",
	ovCheckExtractDead: "{n} dead letters in the extraction queue; the log path is shown on the Config tab, where you can read recent log lines.",
	ovCheckExtractLastOk: "Last extraction at {time}: {turns} turns / {chars} chars, succeeded.",
	ovCheckExtractFailed: "Last extraction failed at {time}: {reason}. Retries continue with backoff; see Audit for details.",
	ovCheckExtractDrops: "Extraction drops",
	ovCheckExtractDropsDesc: "{n} candidates dropped this run: low confidence {low} · injection patterns {injection} · secret patterns {secret} · oversized {oversized}.",
	ovCheckRecall: "Automatic memory recall",
	ovCheckRecallOk: "On: relevant dynamic memories are retrieved and injected automatically when a conversation starts. Persona, identity card, user brief and behavior rules follow their own switches.",
	ovCheckRecallWarn: "Automatic memory recall is off: only dynamic memory retrieval/injection stops, and memories are still written. Persona, identity card, user brief and behavior rules are unaffected. Manual memory_recall still works.",
	ovCheckWorkspace: "Workspace scope",
	ovCheckWorkspaceOk: "Every workspace takes part in memory.",
	ovCheckWorkspaceInfo: "{n} workspaces disabled: fully opted out of writes/recall/injection.",
	ovCheckProfile: "User brief",
	ovCheckProfileOk: "User brief configured and injected with context.",
	ovCheckProfileInfo: "No user brief file yet; injection loses one layer of user preference.",
	ovCheckProfileDisabled: "User brief is off: not injected right now; the file and content are kept. Turn it back on under Config → Always-on persona & rules.",
	ovCheckSoul: "Persona (SOUL)",
	ovCheckSoulOk: "SOUL is on: {chars} chars, {versions} versions, injected every turn.",
	ovCheckSoulInfo: "SOUL persona is off: not injected, proposals and self-edits are disabled too; the file is kept. Turn it back on under Config → Always-on persona & rules.",
	ovCheckIdentity: "Identity card",
	ovCheckIdentityOff: "Identity card is off: not injected right now; the file is kept. Turn it back on under Config → Always-on persona & rules.",
	ovCheckRules: "Behavior rules",
	ovCheckRulesOff: "Always-on behavior rule injection is off: no rules are injected right now; rule records, candidates/adoption/archiving and the Rules page keep working. Turn it back on under Config → Always-on persona & rules.",

	// ── Digest now (R15b)───────────────────────────────────────────
	ovFlushNow: "Capture now",
	ovFlushNowHint: "Queue turns waiting for capture for immediate capture (asks for confirmation)",
	ovFlushConfirmHint: "This immediately calls the capture model once for pending turns; it consumes one model call. Curated topic notes are still merged afterward.",
	ovFlushConfirm: "Capture",
	ovFlushBusy: "Capturing…",
	ovFlushScheduled: "Queued capture for {n} session(s); it runs in the background — see Self-check below for the result.",
	ovFlushThrottled: "Just digested: only once per 60 seconds; try again in {s}s.",
	ovFlushEmpty: "No turns waiting for capture — the queue is empty.",
	ovFlushUnavailable: "Manual capture is unavailable right now: background capture is off, the model service is unavailable, or the capturer is not ready.",
	ovFlushFailed: "Capture request failed: {reason}",

	// ── Curate now (§16.8.2)────────────────────────────────────────
	ovCurateNow: "Curate now",
	ovCurateNowHint: "Merge pending captures into topic notes and stage behavior-rule candidates (asks for confirmation)",
	ovCurateConfirmHint: "This runs one topic-note curation pass now and may call the curation model once to read pending captures and related notes.",
	ovCurateConfirm: "Curate",
	ovCurateBusy: "Curating…",
	ovCurateScheduled: "Curation queued; it runs in the background — see Self-check and audit for the result.",
	ovCurateRunning: "Curation is already running; this request was not queued.",
	ovCurateThrottled: "Just curated: only once per 60 seconds; try again in {s}s.",
	ovCurateDisabled: "Automatic topic-note curation is off (curation.enabled=false); conversation capture, manual remember, and dynamic injection keep working.",
	ovCurateUnavailable: "Curation is not wired yet or is reloading; try again shortly.",
	ovCurateFailed: "Curation request failed: {reason}",
	ovCurateApplied: "Curation finished: processed {processed} pending captures, updated {notes} topic notes, archived {archived}.",
	ovCurateNoop: "Curation finished: nothing new to write; topic notes were left unchanged.",
	ovCurateEmpty: "No pending captures to curate; no model call was made.",
	ovCurateModelUnavailable: "Curation model unavailable: {reason}. Nothing was written; pending captures are kept.",
	ovCurateHiddenRanges: "Curation blocked by hidden ranges: {reason}. Nothing was written.",
	ovCurateAbandoned: "Curation was interrupted (plugin reloaded or stopped); pending items are kept.",
	ovCurateUnfinished: "Curation did not finish. Please try again shortly.",

	// ── Recent injections ──────────────────────────────────────────
	ovInjectTitle: "Recent injections",
	ovInjectSub: "Modes, counts and skip reasons only; open a row to see that round's excerpts and relevance, and mark each useful/not useful (never your query).",
	ovInjectEmpty: "No injection records yet",
	ovInjectEmptyHint: "Chat a few turns and every injection/skip will show up here with its reason.",
	ovInjectChars: "{n} chars",
	ovInjectRecords: "{n} records",
	ovInjectExpand: "Expand this injection round",
	ovInjectCollapse: "Collapse this injection round",
	ovInjLoading: "Loading this round's records…",
	ovInjLoadFailed: "Could not load records: {reason}",
	ovInjNoItems: "No injected records this round (skipped rounds have none).",
	ovInjItemsMissing: "This round's record trail is gone, so it can't be annotated.",
	ovInjGone: "Memory text no longer available",
	ovInjScore: "relevance {v}",
	ovInjUseful: "Useful",
	ovInjUseless: "Not useful",
	ovInjVoteHint: "Click the same button again to undo",
	ovInjVoteFailed: "Annotation failed: {reason}",
	ovInjVotes: "useful {u} · useless {x}",
	ovFbAccuracy: "Accuracy",
	ovFbAccuracyHint: "Accuracy = useful / (useful + not useful), from your own annotations — not the model's self-reported scores.",
	ovFbTotal: "Annotations",
	ovFbBreakdown: "useful {u} · not useful {x}",
	ovFbEmpty: "No annotations yet",
	ovFbClear: "Clear annotations",
	ovFbClearConfirmHint: "Clear every useful/not-useful mark? This cannot be undone.",
	ovFbClearConfirm: "Clear",
	ovFbClearing: "Clearing…",
	ovFbCleared: "Cleared {n} annotations",
	ovFbClearFailed: "Clear failed: {reason}",
	ovModeInject: "Injected",
	ovModeResident: "Resident",
	ovModeDigest: "Legacy recent digest (historical)",
	ovModeSkip: "Skipped",
	ovReasonWorkspaceDisabled: "Workspace disabled",
	ovReasonAutoRecallOff: "Auto recall is off",
	ovReasonNoQuery: "No query to search",
	ovReasonPressure: "Context pressure, gave way",
	ovReasonInlineTimeout: "Retrieval timed out",
	ovReasonSearchUnavailable: "Retrieval unavailable",
	ovReasonSemanticRequired: "No embedding endpoint, no recall",
	ovReasonNoHits: "No relevant hits",
	ovReasonSubagent: "Subagent session, skipped",
	ovReasonInjectError: "Injection failed (main flow unaffected; see audit/log)",
	ovInjectQuality: "rel {r} · trust {c}",
	ovInjectQualityHint: "Relevance and memory confidence at injection time (recorded only, never used for selection)",
	ovInjectLowTrust: "low trust {n}",

	// ── Usage (0.6.7 §14)───────────────────────────────────────────
	ovUsageTitle: "Usage",
	ovUsageSub: "Persisted injection / skip / extraction / recall counts (survive restarts; quality averages are display-only).",
	ovUsageInject: "Injected today",
	ovUsageSkip: "Skipped today",
	ovUsageExtract: "Extractions ok",
	ovUsageRecall: "Recall calls",
	ovUsageAvg: "Quality avg",
	ovUsageRelevance: "rel {v}",
	ovUsageConfidence: "trust {v}",
	ovUsageRetention: "daily {d} d / detail {detail} d",
	ovUsageInMemory: "In memory only: resets on restart",
	ovUsageUnavailable: "Usage not persisted",
	ovUsageUnavailableHint: "When storageDomain is missing, the usage domain fails to open, or usageLog is off, only in-process counts remain (reset on restart).",

	// ── Memory pool check (read-only)────────────────────────────────
	ovPoolTitle: "Memory pool check",
	ovPoolSub: "Read-only estimate of notes, hot-buffer counts, approximate size, and pending queues; vectors are excluded and this is not disk usage.",
	ovPoolNotes: "Topic notes",
	ovPoolHot: "Hot buffer",
	ovPoolPending: "Pending curation",
	ovPoolDead: "Dead letters",
	ovPoolVolume: "Estimated size {size}",
	ovPoolUndigested: "Undigested hot buffer {n}",
	ovPoolOldest: "Oldest pending {days} d",
	ovPoolDuplicate: "Duplicate groups {n}",
	ovPoolUpdated: "Measured {time}",
	ovPoolPartial: "Scan hit the entry limit; these are partial results.",
	ovPoolRefresh: "Re-check",
	ovPoolError: "Could not read memory pool stats",

	// ── Memory composition ─────────────────────────────────────────
	ovCompTitle: "Memory composition",
	ovCompSub: "Distributions by kind and by status; ratios are within each group.",

	// ── Topic overviews (§16.8.7)───────────────────────────────────
	ovTopicsTitle: "Topic overviews",
	ovTopicsSub: "Two or three sentences per topic, written by the curation layer; open Memories to see the details.",
	ovTopicsEmpty: "No topic overviews yet",
	ovTopicsEmptyHint: "Curation runs every 5 hours; you can also press “Curate now” above.",
	ovTopicMeta: "{n} events · {ws}",
	ovCompScope: "By scope",
	ovScopeGlobal: "About user (global)",
	ovScopeWorkspace: "Workspaces",
	ovCompStatus: "By status",
	ovKindRule: "Rule",
	ovKindSoul: "SOUL proposal",
	ovStatusActive: "Active",
	ovStatusArchived: "Archived",

	// ── Recent audit ───────────────────────────────────────────────
	ovAuditTitle: "Recent audit",
	ovAuditSub: "Writes, confirmations and config changes are recorded; full trail under Audit.",
	ovAuditEmpty: "No audit entries this run yet",
	ovAuditEmptyHint: "Save a capture or topic note, curate, or edit rules or SOUL and the trail appears here.",
	ovJumpAudit: "View full audit",
	ovJumpHint: "Switch to the Audit tab to see the full trail.",

	// ── Empty pool / loading / error ───────────────────────────────
	ovEmptyTitle: "Long-term memory is still empty",
	ovEmptyHint: "After a few normal turns memories land in the hot buffer first, then settle into long-term memory — nothing extra to do.",
	ovEmptyHotHint: "Long-term pool is still empty; {n} entries already sit in the hot buffer and will settle in automatically.",

	// ── §18 overview workbench / always-on additions ─────────────────
	ovAllClear: "Nothing needs your decision, and everything is running normally.",
	ovIssuesTitle: "Needs attention",
	ovIssueActionConfig: "Fix in Config",
	ovIssueActionAudit: "View Audit",
	ovDecisionsTitle: "Needs your decision",
	ovDecisionRulesCount: "{n} rule candidate(s)",
	ovDecisionSoulCount: "{n} SOUL proposal(s)",
	ovDecisionMore: "{n} more — open its page to review",
	ovDecisionRulesAction: "Review in Rules",
	ovDecisionSoulAction: "View diff",
	ovRecentLearnedTitle: "Recently updated notes",
	ovRecentLearnedAll: "All notes",
	ovRecentLearnedEmpty: "No topic notes yet. After a few chats, curated notes will appear here.",
	ovRecentLearnedView: "View",
	ovRecentRecallTitle: "Recent recall",
	ovRecentRecallAll: "Recall test",
	ovRunDetails: "Run details",
	ovRunDetailsSub: "Health checks, today's usage, memory mix and manual maintenance",
	ovRunDetailsShow: "Expand",
	ovRunDetailsHide: "Collapse",
	ovRunUpdatedAt: "Updated {time}",
	ovRunHealth: "Health checks",
	ovRunMaintenance: "Manual maintenance",
	ovInjDetailUnavailable: "Details for this recall were not kept, so it cannot be annotated.",
	ovInjRefreshFallback: "Could not reload details: {reason}; showing existing records.",
	ovInjNotSaved: "Annotation applies to this run only: saving to disk failed and it will disappear after restart.",
	ovFbNotSaved: "Cleared annotations in memory, but saving to disk failed; they will return after restart.",
};
		exps["zh"] = zh;
		exps["en"] = en;
		return exps;
	})();
		//#endregion
		//#region lib/client/i18n/memories.js
	var mod_i18n_memories_js = (function () {
		var exps = {};
/** 记忆管理台词典(v1.15);前缀 mem*,与 base / 其它面板不重复。 */
const zh = {
	memTitle: "记忆管理台",
	memHint: "搜索、筛选主题笔记并查看详情;现行长期记忆是主题笔记,归档、恢复或彻底隐藏只在你点下的那一刻生效。",
	memSearchPlaceholder: "搜索内容 / entity / id…",
	// ── 语义搜索开关(浏览页)─────────────────────────────────────
	memSemanticToggle: "语义",
	memSemanticToggleHint: "打开后按意思找(embedding 粗召回 + 必需本地重排);未就绪或失败会明确报错,不自动回退字面或余弦。要查精确串请关掉语义开关用列表的字面筛选。",
	memSemanticHint: "语义搜索按意思找:筛选与排序不生效(已禁用)。",
	memSemanticIdleHint: "搜索框为空:语义搜索需要先输入关键词。输入后再搜,或关掉语义开关浏览全部记录。",
	memSemanticIdleEmptyTitle: "输入关键词开始语义搜索",
	memSemanticIdleEmptyHint: "语义搜索按意思找,需要一段可理解的内容;空搜索框不发请求。",
	memSemanticShownCount: "已显示 {n} 条",
	memSemanticLimit: "最多显示 {max} 条",
	memSemanticHits: "语义命中",
	memNoSemanticSearchHint: "换个说法或关键词试试;也可以关掉语义开关,用字面搜索找路径 / id 这类精确串。",
	memSortLabel: "排序",
	memSortNew: "最新在前",
	memSortOld: "最早在前",
	memSortImportance: "重要度优先",
	memFiltersLabel: "筛选",
	memAll: "全部",
	memActive: "活跃",
	memArchived: "已归档",
	memKindRule: "律法",
	memKindSoul: "SOUL 提议",
	memKindNote: "主题笔记",
	memWorkspaceAll: "全部工作区",
	memWorkspaceLabel: "工作区",
	memPoolEmptyTitle: "记忆池还是空的",
	memPoolEmptyHint: "正常聊几轮后,后台会把对话整理成主题笔记。也可以让模型用 memory_remember 显式记一条待整理纪要。",
	memNoSearchTitle: "没有匹配的记忆",
	memNoSearchHint: "换个关键词试试;搜索只匹配笔记标题 / 范围 / 正文 / 工作区的字面片段。",
	memNoFilterTitle: "当前筛选下没有记忆",
	memNoFilterHint: "放宽状态或工作区筛选再看看。",
	memCount: "共 {n} 条",
	memShown: "已显示 {shown} / {total}",
	memLoadMore: "加载更多",
	memScore: "相关度",
	memFieldFacts: "详细信息",
	memFieldStatus: "状态",
	memFieldKind: "类型",
	memFieldSource: "来源",
	memFieldEntity: "实体",
	memFieldWorkspace: "工作区",
	memFieldBranchNames: "来源分支",
	memFieldTopic: "主题",
	memFieldPoints: "补充说明",
	memFieldImportance: "重要度",
	memFieldCreated: "创建时间",
	memFieldUpdated: "更新时间",
	memFieldEventTime: "事件时间",
	memFieldConfidence: "置信度",
	memFieldEmbedding: "向量段数",
	memFieldFiles: "文件锚",
	memFieldId: "ID",
	memChunks: "段",
	memSourceUser: "用户说的",
	memSourceAssistant: "助手记下的",
	memSourceCode: "代码",
	memSourceTool: "工具",
	memSourceQuote: "转贴",
	memSourceUnknown: "来源查不清",
	memSourceConfirmed: "你确认过",
	memBadgeArchived: "已归档",
	memBadgeSensitive: "敏感",
	memBadgePrivate: "私有目录",
	memBadgePrivateHint: "privateWorkspaces:只在同目录内检索,不跨 workspace 注入",
	memBadgeHidden: "已屏蔽",
	memBadgeHiddenHint: "硬屏蔽(hard):检索、召回、注入全域不可见,只在浏览里留档",
	memBadgeSoul: "人格提议",
	memBadgeSoulHint: "SOUL 提议请到 SOUL 页签采纳或忽略",
	memBack: "返回列表",
	memDetailTitle: "记忆详情",
	memDetailError: "详情加载失败",
	memRetry: "重试",
	memCopyId: "复制 ID",
	memCopyContent: "复制正文",
	memCopied: "已复制",
	memCopyFailed: "复制失败",
	memActionFailed: "操作失败",
	// ── R1a:管理操作与来源追溯 ──────────────────────────────────────
	memArchive: "停用",
	memRestore: "恢复",
	memHide: "彻底隐藏",
	memHideConfirm: "再点一次确认彻底隐藏",
	memHideHint: "彻底隐藏后检索/召回/注入全域不可见,且不能恢复;原文仍在会话日志里。",
	memExpandSource: "展开来源轮次",
	memExpandedTitle: "来源轮次",
	memExpandedHint: "旧内容,以当前为准;已彻底隐藏的区间不会展示。",
	memExpandedError: "来源展开失败",
	memBadgeHot: "热缓冲",
	memReadOnlyHint: "热缓冲条目只读:不可停用/修改,可展开来源轮次。",
	memFieldSession: "来源会话",
	memFieldSourceRange: "原文区间",
	memFieldTurn: "回合",
	memViewsLabel: "记忆子视图",
	memViewLong: "长期记忆",
	memViewHot: "刚说过的话",
	memViewLongHint: "现行工作区主题笔记，可按需召回；不含常驻律法、SOUL 提议和已退役的旧事件/未决。",
	memViewHotHint: "最近对话原文，只读。整理消化后标记为已消化，清理由保留策略处理。",
	memSelectDetail: "选一条记忆查看详情",
	memSelectDetailHint: "这里会显示原文、来源与可执行操作。",
	memDetailLoading: "正在读取详情…",
	memActionScope: "对这条记忆的操作",
	memActionsLabel: "对这条记忆的操作",
	memSourceTitle: "来源与时间",
	memNoteScope: "范围说明",
	memNoteRevision: "版本",
	memNoteSource: "来源纪要",
	memNoteViewHint: "主题笔记由整理层维护;归档、恢复或彻底隐藏会立即生效。",
	memTechDetails: "技术细节",
	memSuspectTitle: "这条记忆带有风险标记",
	memSuspectHint: "它可能不够可靠或与其它信息冲突，已降低权重；请核对原文后再依赖。",
	memRiskSuspect: "可疑",
	memRiskContradicted: "曾被反驳",
	memConfirmedBadge: "你已确认",
	memBackToList: "返回列表",
	memHotDigested: "已消化",
	memHotUndigested: "未消化",
	memHotDetailTitle: "原文详情",
	memHotDetailHint: "只读原文",
	memHotReadOnly: "这里显示最近的对话原文，不能编辑、归档或隐藏；清理由热缓冲保留策略负责。",
	memHotSearchPlaceholder: "在原文里找字词…",
	memHotRangeAll: "全部时间",
	memHotRange1: "近 24 小时",
	memHotRange7: "近 7 天",
	memHotRange30: "近 30 天",
	memHotFilterLabel: "筛选热缓冲",
	memHotCount: "原文 {total} 条，已显示 {shown} 条",
	memHotEmptyTitle: "热缓冲里还没有对话原文",
	memHotEmptyHint: "正常聊几轮后，最近的原文会短暂出现在这里。",
	memHotNoMatchTitle: "没有找到匹配的原文",
	memHotNoMatchHint: "换个字词，或放宽时间和工作区条件。",
	memHotLoadMoreFailed: "加载更多失败：{reason}。已显示的内容不受影响。",
	memListStale: "刷新列表失败：{reason}。先显示上次读取的结果。",
};

const en = {
	memTitle: "Memory console",
	memHint: "Search, filter, and inspect topic notes. Archiving, restoring, or hiding takes effect only when you click.",
	memSearchPlaceholder: "Search content / entity / id…",
	// ── semantic search toggle (browse page) ──────────────────────
	memSemanticToggle: "Semantic",
	memSemanticToggleHint: "Search by meaning (embedding coarse recall + required local reranker); if unavailable or failed it reports an error and never falls back to literal or cosine. Turn semantic off to use literal filtering in the list.",
	memSemanticHint: "Semantic search matches by meaning: filters and sorting do not apply (disabled).",
	memSemanticIdleHint: "The search box is empty: semantic search needs a keyword. Type one to search, or switch semantic search off to browse everything.",
	memSemanticIdleEmptyTitle: "Type a keyword to search by meaning",
	memSemanticIdleEmptyHint: "Semantic search matches meaning, so it needs something to understand; an empty box sends no request.",
	memSemanticShownCount: "showing {n} results",
	memSemanticLimit: "at most {max} results",
	memSemanticHits: "semantic matches",
	memNoSemanticSearchHint: "Try different wording; you can also turn semantic search off to match literal fragments such as paths or ids.",
	memSortLabel: "Sort",
	memSortNew: "Newest first",
	memSortOld: "Oldest first",
	memSortImportance: "Importance first",
	memFiltersLabel: "Filters",
	memAll: "All",
	memActive: "Active",
	memArchived: "Archived",
	memKindRule: "Rule",
	memKindSoul: "SOUL proposal",
	memKindNote: "Topic note",
	memWorkspaceAll: "All workspaces",
	memWorkspaceLabel: "Workspace",
	memPoolEmptyTitle: "The pool is still empty",
	memPoolEmptyHint: "After a few normal turns, the background curation turns conversations into topic notes. The model can also use memory_remember to queue a note capture.",
	memNoSearchTitle: "No matching memories",
	memNoSearchHint: "Try another keyword; search matches literal fragments in content / entity / id.",
	memNoFilterTitle: "Nothing matches these filters",
	memNoFilterHint: "Loosen the status, kind, or workspace filter and look again.",
	memCount: "{n} memories",
	memShown: "Showing {shown} / {total}",
	memLoadMore: "Load more",
	memScore: "Relevance",
	memFieldFacts: "Details",
	memFieldStatus: "Status",
	memFieldKind: "Kind",
	memFieldSource: "Source",
	memFieldEntity: "Entity",
	memFieldWorkspace: "Workspace",
	memFieldBranchNames: "Source branches",
	memFieldTopic: "Topic",
	memFieldPoints: "Notes",
	memFieldImportance: "Importance",
	memFieldCreated: "Created",
	memFieldUpdated: "Updated",
	memFieldEventTime: "Event time",
	memFieldConfidence: "Confidence",
	memFieldEmbedding: "Vector chunks",
	memFieldFiles: "File anchors",
	memFieldId: "ID",
	memChunks: "chunks",
	memSourceUser: "user",
	memSourceAssistant: "assistant",
	memSourceCode: "code",
	memSourceTool: "tool",
	memSourceQuote: "quote",
	memSourceUnknown: "unclear source",
	memSourceConfirmed: "confirmed by you",
	memBadgeArchived: "archived",
	memBadgeSensitive: "sensitive",
	memBadgePrivate: "private",
	memBadgePrivateHint: "privateWorkspaces: only searchable inside the same workspace",
	memBadgeHidden: "blocked",
	memBadgeHiddenHint: "Hard-forgotten: invisible to search, recall and injection; kept here for the record",
	memBadgeSoul: "persona proposal",
	memBadgeSoulHint: "Adopt or ignore SOUL proposals on the SOUL tab",
	memBack: "Back to list",
	memDetailTitle: "Memory detail",
	memDetailError: "Detail failed to load",
	memRetry: "Retry",
	memCopyId: "Copy ID",
	memCopyContent: "Copy content",
	memCopied: "Copied",
	memCopyFailed: "Copy failed",
	memActionFailed: "Action failed",
	// ── R1a: management actions and provenance ─────────────────────
	memArchive: "Disable",
	memRestore: "Restore",
	memHide: "Hide completely",
	memHideConfirm: "Click again to hide completely",
	memHideHint: "After hiding, it is invisible to search, recall and injection and cannot be restored; the original text stays in the session log.",
	memExpandSource: "Show source turns",
	memExpandedTitle: "Source turns",
	memExpandedHint: "Old content, current state wins; hard-forgotten ranges are not shown.",
	memExpandedError: "Failed to expand source",
	memBadgeHot: "hot buffer",
	memReadOnlyHint: "Hot-buffer entries are read-only: no disabling or editing, but source turns can be expanded.",
	memFieldSession: "Source session",
	memFieldSourceRange: "Source range",
	memFieldTurn: "Turn",
	memViewsLabel: "Memory views",
	memViewLong: "Long-term memory",
	memViewHot: "What was just said",
	memViewLongHint: "Current workspace topic notes recalled on demand; always-on rules and SOUL proposals are not included.",
	memViewHotHint: "Recent raw conversation text, read-only. Marked digested after curation; retention rules handle cleanup.",
	memSelectDetail: "Select a memory to see details",
	memSelectDetailHint: "The original text, source and available actions appear here.",
	memDetailLoading: "Loading details…",
	memActionScope: "Actions for this memory",
	memActionsLabel: "Actions for this memory",
	memSourceTitle: "Source and time",
	memNoteScope: "Scope",
	memNoteRevision: "Revision",
	memNoteSource: "Source captures",
	memNoteViewHint: "Topic notes are maintained by the curation layer; archive, restore or hide takes effect immediately.",
	memTechDetails: "Technical details",
	memSuspectTitle: "This memory is flagged as risky",
	memSuspectHint: "It may be unreliable or conflict with other information and carries a reduced weight; check the original text before relying on it.",
	memRiskSuspect: "Suspect",
	memRiskContradicted: "Contradicted",
	memConfirmedBadge: "Confirmed by you",
	memBackToList: "Back to list",
	memHotDigested: "Digested",
	memHotUndigested: "Not digested",
	memHotDetailTitle: "Raw text detail",
	memHotDetailHint: "Read-only original text",
	memHotReadOnly: "This shows recent raw conversation text. It cannot be edited, archived, or hidden here; hot-buffer retention handles cleanup.",
	memHotSearchPlaceholder: "Find words in the raw text…",
	memHotRangeAll: "All time",
	memHotRange1: "Last 24 hours",
	memHotRange7: "Last 7 days",
	memHotRange30: "Last 30 days",
	memHotFilterLabel: "Filter hot buffer",
	memHotCount: "{total} raw entries, showing {shown}",
	memHotEmptyTitle: "No raw conversation text in the hot buffer",
	memHotEmptyHint: "After a few normal turns, recent raw text appears here for a while.",
	memHotNoMatchTitle: "No raw entries match",
	memHotNoMatchHint: "Try another word or loosen the time and workspace filters.",
	memHotLoadMoreFailed: "Could not load more: {reason}. Already shown entries are unaffected.",
	memListStale: "Could not refresh the list: {reason}. Showing the previously loaded results.",
};
		exps["zh"] = zh;
		exps["en"] = en;
		return exps;
	})();
		//#endregion
		//#region lib/client/i18n/recall.js
	var mod_i18n_recall_js = (function () {
		var exps = {};
/**
 * 「召回」试验台 + 「审计」面板词典(v1.15)。
 *
 * key 前缀:`rc*` = 召回,`au*` = 审计;共享词(common、nav 系列)在 i18n/base.js,
 * 这里只放本面板自己的文案。插值统一用 `{name}` 占位。
 *
 * 文案纪律:说人话、说清"为什么会这样"(闸门/降级不是错误),并明示只读。
 */
const zh = {
	// ── 召回:页面与说明 ─────────────────────────────────────────────
	rcTitle: "召回试验",
	rcSub: "跑一次查询,看 embedding 候选、重排分门槛、命中与注入预览;只读,不改任何状态。",
	rcReadOnly: "只读试验",
	rcNote: "本试验不写记忆、不改变任何状态。embedding 粗召回 → 本地重排打分,唯一重排分门槛对自动注入、memory_recall 语义召回与试验台同口径;这里看到的注入预览,就是「下一轮真的会注入什么」的近似。",
	rcIdleHint: "输入查询后点「运行试验」。本试验只读,不会写记忆。",

	// ── 召回:表单 ───────────────────────────────────────────────────
	rcQueryLabel: "查询内容",
	rcQueryPlaceholder: "例如:上次说的部署脚本放哪了?",
	rcWorkspaceLabel: "工作区",
	rcWorkspaceAny: "不指定(全部)",
	rcWorkspaceHint: "不选工作区时按「无本地工作区」口径收紧(异地门槛×2);选你当前所在的工作区,结果更接近下一次真实注入。",
	rcWorkspacesFailed: "工作区列表加载失败",
	rcLimitLabel: "条数",
	rcRun: "运行试验",
	rcClear: "清空",
	rcQueryRequired: "先输入一句查询再运行。",
	rcLimitInvalid: "条数需是 1–20 之间的整数(与宿主单次试验上限一致)。",

	// ── 召回:结果摘要与闸门 ─────────────────────────────────────────
	rcResultTitle: "试验结果",
	rcResultSub: "候选池、重排分门槛、命中与最终排序都在这里;点一行展开排序系数和命中片段。",
	rcSummaryPool: "候选池",
	rcSummaryVector: "向量命中",
	rcSummaryVectorLane: "向量路",
	rcVectorOn: "开",
	rcVectorOff: "关",
	rcVectorRanHint: "这次查询向量路真的跑起来了(embedding 可用且未超时)。",
	rcVectorOffHint: "这次 embedding 没有参与召回(未配置/不可用/超时):语义检索明确不可用,不回退余弦、关键词或字面匹配。",
	rcGate: "闸门",
	rcGateOnHint: "唯一注入门槛:embedding 粗召回候选经本地重排打分后,最高重排分不达线则整题不注入。",
	rcGateOffHint: "重排分注入门槛已关闭(阈值设 0):重排分不再作为整题拦截条件(含 0 或负分也通过门槛),无关查询更容易被注入。",
	rcGateInject: "重排分门槛",
	rcGateInjectHint: "记忆只有一套机制:embedding 召回候选 → 本地重排打分。只有重排分这一条注入门槛,自动注入、memory_recall 与试验台同口径;不再有重排前后的两套余弦门槛。",
	rcRuleInject: "重排分≥{cos}",

	// ── 召回:命中行 ─────────────────────────────────────────────────
	rcMetricScore: "综合分",
	rcMetricRelevance: "相关性",
	rcMetricCos: "余弦(仅粗召回)",
	rcBadgeVector: "向量",
	rcLaneVectorHint: "向量语义路命中(语义相近,不一定有相同词)。",
	rcLaneMissHint: "这条没有向量命中:纯向量单路下不该出现,出现说明响应口径不一致。",
	rcPartsTitle: "排序系数(相乘得到综合分)",
	rcPartRelevance: "名次相关度",
	rcPartTime: "时效衰减",
	rcPartWorkspace: "工作区系数",
	rcPartBranch: "来源分支加分",
	rcPartsEmpty: "这次结果没有排序系数明细。",
	rcChunkTitle: "命中片段",
	rcChunkEmpty: "这条没有命中片段(向量片段不可得)。",

	// ── 召回:注入预览 ───────────────────────────────────────────────
	rcPreviewTitle: "注入预览",
	rcPreviewSub: "按当前注入预算拼出来的文本,近似下一轮自动注入的内容。",
	rcPreviewEmpty: "这条查询不会注入任何内容(没命中,或命中都被闸门/预算挡掉了)。",
	rcPreviewBudget: "{chars} / {max} 字符",
	rcPreviewOver: "超预算 {over} 字符",
	rcPreviewItemBudget: "{n} / {max} 条",
	rcEmptyTitle: "没有命中",
	rcEmptyHint: "检索是正常的,只是这句查询没匹配到记忆。换个说法、选对工作区或调大条数再试。",
	rcUnavailable: "检索不可用",
	rcUnavailableHint: "检索服务此刻不可用;这不等于没有命中。",

	// ── 召回:结果上下文 / 过期提示 / 诊断与预算 ─────────────────────
	rcContextTitle: "本次结果对应",
	rcContextHint: "下面这份结果实际运行时使用的输入与时间;修改输入不会改写这份上下文。",
	rcContextWorkspace: "工作区:{name}",
	rcContextLimit: "前 {n} 条",
	rcStaleHint: "输入已修改,下方仍是上次运行的结果",
	rcDiagTitle: "检索诊断",
	rcDiagModel: "模型",
	rcDiagDimension: "维度",
	rcDiagUnvectored: "未向量化",
	rcDiagDimMismatch: "维度不符",
	rcVectorUnknownHint: "这次响应没有说明向量路是否运行。",
	rcBudgetTitle: "预算",
	rcBudgetTurn: "单轮字符预算",
	rcBudgetSession: "会话字符预算",
	rcBlockedTitle: "隐私策略挡住了语义检索",
	rcBlockedHint: "隐私工作区只走内置推理,查询不会发往外部 embedding 端点。",

	// ── 审计 ────────────────────────────────────────────────────────
	auTitle: "审计",
	auSub: "操作记录与运行日志都在这里:拦截、降级、死信、归档如何留痕,启动与失败如何记录。只读,不会改写记忆或日志。",
	auTabRecords: "操作记录",
	auTabLog: "运行日志",
	auFilterKind: "类型",
	auFilterAll: "全部类型",
	auSearchPlaceholder: "搜索类型 / 详情…",
	auCount: "{shown} / {total} 条",
	auScope: "已读取最近 {loaded} 条,当前显示 {shown} 条;单次最多读取最近 {limit} 条,不是全部记录",
	auEmptyTitle: "还没有审计记录",
	auEmptyHint: "记忆的写入、注入、降级等动作会在这里留痕;现在还是空的。",
	auNoMatchTitle: "没有匹配的记录",
	auNoMatchHint: "换个类型或关键词试试;也可以清除筛选。",
	auResetFilters: "清除筛选",
	auDayToday: "今天",
	auDayYesterday: "昨天",
	auDayUnknown: "日期未知",
	auKindCopy: "复制原始码",

	// ── 审计:常见 kind → 可读标签(未知 kind 原样显示)──────────────
	auKindStagingConfirmed: "暂存确认",
	auKindStagingRejected: "暂存拒绝",
	auKindMemoryArchived: "记忆归档",
	auKindMemoryRestored: "记忆恢复",
	auKindMemorySensitiveSet: "敏感标记",
	auKindForget: "遗忘",
	auKindForgetHard: "彻底隐藏",
	auKindForgetHardRedacted: "彻底隐藏(审计打码)",
	auKindAutoArchive: "自动归档",
	auKindRuleAdopted: "采纳律法",
	auKindRuleIgnored: "忽略律法",
	auKindSoulAdopted: "采纳 SOUL 提议",
	auKindSoulIgnored: "忽略 SOUL 提议",
	auKindSoulStaged: "SOUL 提议待审",
	auKindSoulUpdate: "SOUL 更新",
	auKindSoulExternal: "SOUL 外部变更",
	auKindProfileSaved: "用户说明已保存",
	auKindEmbedKeySaved: "已保存 embedding 密钥",
	auKindEmbedKeyCleared: "已清除 embedding 密钥",
	auKindEmbedDegraded: "语义检索降级",
	auKindRerankDegraded: "本地重排降级",
	auKindExtractFailed: "提炼失败",
	auKindExtractBatchDone: "提炼完成",
	auKindExtractRouteUnavailable: "提炼模型不可用",
	auKindExtractWorkspaceDisabled: "工作区已停用,跳过提炼",
	auKindExtractBlockedHidden: "隐藏区间阻断提炼",
	auKindInjectionRejected: "注入内容被拒绝",
	auKindSecretRefused: "密钥形态内容被拒绝",
	auKindOutboxDeadLetter: "提炼重试耗尽",
	auKindRecallHiddenBlocked: "召回命中已隐藏记录",
	auKindRecallOutOfScope: "召回越出可见范围",
	auKindBootDegraded: "启动降级",
	auKindTurnWriteFailed: "回合写入失败",
	auKindDedupeHit: "去重命中",

	// ── 审计 → 运行日志子视图 ───────────────────────────────────────
	auLogTitle: "运行日志",
	auLogHint: "只读查看插件运行日志(启动、降级、失败信息);不记录记忆正文与查询原文,不会写入或清空日志文件。",
	auLogPathLabel: "日志文件",
	auLogNoPath: "日志路径未知(日志服务可能未接线)",
	auLogCopyPath: "复制路径",
	auLogCopyContent: "复制内容",
	auLogLoading: "读取运行日志…",
	auLogFailedTitle: "运行日志读取失败",
	auLogStaleTitle: "运行日志刷新失败,正在显示上次读取的内容",
	auLogEmpty: "日志还是空的(本次运行还没有启动或降级信息)。",
	auLogTail: "当前显示末尾 {n} 行(单次最多读取 {limit} 行)",
	auLogUnavailable: "运行日志服务不可用",
};

const en = {
	// ── Recall: intro ───────────────────────────────────────────────
	rcTitle: "Recall lab",
	rcSub: "Run one query to inspect embedding candidates, the rerank-score gate, hits and the injection preview. Read-only, no state changes.",
	rcReadOnly: "Read-only experiment",
	rcNote: "This experiment never writes memory or changes any state. Embedding recalls candidates coarsely and local reranking scores them; the single rerank-score gate applies to auto-injection, semantic memory_recall, and this console alike, so the preview approximates what the next turn would actually inject.",
	rcIdleHint: "Type a query, then run the experiment. It is read-only and never writes memory.",

	// ── Recall: form ────────────────────────────────────────────────
	rcQueryLabel: "Query",
	rcQueryPlaceholder: "e.g. where did we put the deploy script?",
	rcWorkspaceLabel: "Workspace",
	rcWorkspaceAny: "Unspecified (all)",
	rcWorkspaceHint: "With no workspace selected the preview uses the “no local workspace” rule (remote thresholds ×2); selecting your current workspace is more accurate.",
	rcWorkspacesFailed: "Failed to load workspaces",
	rcLimitLabel: "Limit",
	rcRun: "Run experiment",
	rcClear: "Clear",
	rcQueryRequired: "Type a query before running.",
	rcLimitInvalid: "Limit must be an integer between 1 and 20 (the host caps one experiment at 20).",

	// ── Recall: summary & gate ──────────────────────────────────────
	rcResultTitle: "Result",
	rcResultSub: "Candidate pool, rerank-score gate, hits and the final ranking; click a row to expand its score factors and matched chunk.",
	rcSummaryPool: "Candidate pool",
	rcSummaryVector: "Vector hits",
	rcSummaryVectorLane: "Vector lane",
	rcVectorOn: "on",
	rcVectorOff: "off",
	rcVectorRanHint: "The vector lane really ran for this query (embedding available and not timed out).",
	rcVectorOffHint: "Embedding did not take part in recall (not configured / unavailable / timed out): semantic retrieval is unavailable and never falls back to cosine, keywords, or literal matching.",
	rcGate: "Gate",
	rcGateOnHint: "The single injection gate: embedding recalls candidates, local reranking scores them, and no hits are injected if the top rerank score is below this line.",
	rcGateOffHint: "The rerank-score injection gate is off (threshold 0): rerank score no longer blocks the turn (zero or negative scores pass too), so off-topic hits slip in more easily.",
	rcGateInject: "Rerank-score gate",
	rcGateInjectHint: "There is only one memory path: embedding recalls candidates and local reranking scores them. This rerank-score gate is the only injection threshold for auto-injection, memory_recall, and the console; there are no separate cosine gates before/after rerank.",
	rcRuleInject: "rerank≥{cos}",

	// ── Recall: hit rows ────────────────────────────────────────────
	rcMetricScore: "score",
	rcMetricRelevance: "relevance",
	rcMetricCos: "cos (recall only)",
	rcBadgeVector: "Vector",
	rcLaneVectorHint: "Matched by the vector semantic lane (similar meaning, not necessarily the same words).",
	rcLaneMissHint: "This row has no vector match; under vector-only retrieval that should not happen, so the response shape disagrees with the UI.",
	rcPartsTitle: "Score factors (multiplied into the final score)",
	rcPartRelevance: "Rank relevance",
	rcPartTime: "Recency decay",
	rcPartWorkspace: "Workspace factor",
	rcPartBranch: "Source branch boost",
	rcPartsEmpty: "No score factors in this result.",
	rcChunkTitle: "Matched chunk",
	rcChunkEmpty: "No matched chunk for this row (the vector chunk is unavailable).",

	// ── Recall: injection preview ───────────────────────────────────
	rcPreviewTitle: "Injection preview",
	rcPreviewSub: "Text assembled with the current injection budgets — approximately what the next automatic injection would contain.",
	rcPreviewEmpty: "This query would inject nothing (no hits, or all blocked by the gate/budget).",
	rcPreviewBudget: "{chars} / {max} chars",
	rcPreviewOver: "over budget by {over} chars",
	rcPreviewItemBudget: "{n} / {max} items",
	rcEmptyTitle: "No hits",
	rcEmptyHint: "Retrieval worked; this query just matched no memories. Try other wording, pick the right workspace, or raise the limit.",
	rcUnavailable: "Recall unavailable",
	rcUnavailableHint: "Retrieval is unavailable right now; this is not the same as no hits.",

	// ── Recall: result context / stale hint / diagnostics & budgets ──
	rcContextTitle: "This result corresponds to",
	rcContextHint: "The inputs and time actually used for the result below; editing the inputs does not rewrite this context.",
	rcContextWorkspace: "Workspace: {name}",
	rcContextLimit: "top {n}",
	rcStaleHint: "Inputs changed — the results below are still from the previous run",
	rcDiagTitle: "Retrieval diagnostics",
	rcDiagModel: "Model",
	rcDiagDimension: "Dimension",
	rcDiagUnvectored: "Unvectorized",
	rcDiagDimMismatch: "Dimension mismatch",
	rcVectorUnknownHint: "This response did not say whether the vector lane ran.",
	rcBudgetTitle: "Budgets",
	rcBudgetTurn: "Per-turn char budget",
	rcBudgetSession: "Session char budget",
	rcBlockedTitle: "Privacy policy blocked semantic retrieval",
	rcBlockedHint: "Private workspaces only use built-in inference; the query is never sent to an external embedding endpoint.",

	// ── Audit ───────────────────────────────────────────────────────
	auTitle: "Audit",
	auSub: "Operation records and runtime logs live here: interceptions, degradations, dead letters, archives and startup or failure messages. Read-only — memories and log files are never modified.",
	auTabRecords: "Records",
	auTabLog: "Runtime log",
	auFilterKind: "Type",
	auFilterAll: "All types",
	auSearchPlaceholder: "Search type / detail…",
	auCount: "{shown} / {total} rows",
	auScope: "Loaded the latest {loaded} rows; showing {shown}; reads at most the latest {limit} entries at a time — not the full history",
	auEmptyTitle: "No audit records yet",
	auEmptyHint: "Writes, injections, degradations and other actions leave a trace here; nothing so far.",
	auNoMatchTitle: "No matching records",
	auNoMatchHint: "Try another type or keyword, or clear the filters.",
	auResetFilters: "Clear filters",
	auDayToday: "Today",
	auDayYesterday: "Yesterday",
	auDayUnknown: "Unknown date",
	auKindCopy: "Copy raw code",

	// ── Audit: common kind → readable label (unknown kinds shown as-is) ──
	auKindStagingConfirmed: "Staged memory confirmed",
	auKindStagingRejected: "Staged memory rejected",
	auKindMemoryArchived: "Memory archived",
	auKindMemoryRestored: "Memory restored",
	auKindMemorySensitiveSet: "Sensitivity updated",
	auKindForget: "Forgotten",
	auKindForgetHard: "Hard forgotten",
	auKindForgetHardRedacted: "Hard forgotten (audit redacted)",
	auKindAutoArchive: "Auto archived",
	auKindRuleAdopted: "Rule adopted",
	auKindRuleIgnored: "Rule ignored",
	auKindSoulAdopted: "SOUL proposal adopted",
	auKindSoulIgnored: "SOUL proposal ignored",
	auKindSoulStaged: "SOUL proposal staged",
	auKindSoulUpdate: "SOUL updated",
	auKindSoulExternal: "SOUL changed externally",
	auKindProfileSaved: "User brief saved",
	auKindEmbedKeySaved: "Embedding key saved",
	auKindEmbedKeyCleared: "Embedding key cleared",
	auKindEmbedDegraded: "Semantic retrieval degraded",
	auKindRerankDegraded: "Local reranking degraded",
	auKindExtractFailed: "Extraction failed",
	auKindExtractBatchDone: "Extraction finished",
	auKindExtractRouteUnavailable: "Extraction model unavailable",
	auKindExtractWorkspaceDisabled: "Workspace disabled; extraction skipped",
	auKindExtractBlockedHidden: "Extraction blocked by hidden range",
	auKindInjectionRejected: "Injected content rejected",
	auKindSecretRefused: "Secret-like content refused",
	auKindOutboxDeadLetter: "Extraction retries exhausted",
	auKindRecallHiddenBlocked: "Recall hit hidden record",
	auKindRecallOutOfScope: "Recall out of visible scope",
	auKindBootDegraded: "Boot degraded",
	auKindTurnWriteFailed: "Turn write failed",
	auKindDedupeHit: "Duplicate detected",

	// ── Audit → runtime log subview ─────────────────────────────────
	auLogTitle: "Runtime log",
	auLogHint: "Read-only view of the plugin runtime log (startup, degradation and failure messages); memory bodies and query text are never recorded, and the log file is never modified or cleared.",
	auLogPathLabel: "Log file",
	auLogNoPath: "Log path unknown (the log sink may not be wired)",
	auLogCopyPath: "Copy path",
	auLogCopyContent: "Copy content",
	auLogLoading: "Reading runtime log…",
	auLogFailedTitle: "Could not read the runtime log",
	auLogStaleTitle: "Runtime log refresh failed — showing the last loaded content",
	auLogEmpty: "The log is still empty (no startup or degradation messages this run).",
	auLogTail: "Showing the last {n} lines (reads at most {limit} lines at a time)",
	auLogUnavailable: "The runtime log service is unavailable",
};
		exps["zh"] = zh;
		exps["en"] = en;
		return exps;
	})();
		//#endregion
		//#region lib/client/i18n/config.js
	var mod_i18n_config_js = (function () {
		var exps = {};
/**
 * 配置面板词典(v1.15 重设计)。
 *
 * 约定:本文件是配置面板**自包含**的词典——面板里出现的每个字面量 key 都在这里给出
 * 中英文(不再依赖 i18n/legacy.js,那只是过渡期的旧文案)。与 i18n/base.js 共享的词
 * (commonLoading / commonOn / commonOff …)不在这里重复定义,`test/client-locale.test.mjs`
 * 会守「片段之间不得无声覆盖」。
 *
 * 动态拼接的 key(字段标签 `f_<键名>` 与说明 `f_<键名>_desc`)不在静态检查范围内,
 * 由 `GROUPS` 的 26 个键与这里的 `f_*` 条目逐一对齐保证。
 */
const zh = {
	// ── 顶部状态条 ──────────────────────────────────────────────────────
	configTitle: "配置",
	configHint: "改动即保存并立即生效(插件热重建);「重置」把这一项恢复为组合层默认值。",
	cfgService: "设置服务",
	cfgServiceReady: "可写",
	cfgServiceReadonly: "只读",
	cfgServiceLoading: "连接中…",
	cfgServiceUnavailable: "不可用",
	cfgServiceHint: "设置服务由 DSH configForms 提供,状态决定这里能不能写。",
	cfgAutoSave: "改动即保存",
	cfgAutoSaveHint: "每次修改都会立刻写入设置服务并生效;写入失败会在下方横幅提示,不会静默丢弃。",
	cfgOverriddenCount: "已覆盖 {n} 项",
	cfgOverriddenHint: "「已覆盖」= 你显式改过、盖住了组合层默认值;点该项的「重置」可恢复。",
	cfgFieldCount: "共 {n} 项可调",
	configUnavailable: "设置服务未挂载或仍在启动;当前以 cordis.patch.yml 配置运行。",
	configUnavailableHint: "重启 dsh 后这里会出现表单;现在字段不渲染,避免改了个假值。",
	configReadonly: "当前页面只读(非本机访问,或设置服务未就绪),字段不可改。",
	configWriteFailed: "这次修改没有生效(宿主拒绝或页面只读)。",
	cfgWriteError: "写入未生效",

	// ── 「需要关注」诊断卡 ──────────────────────────────────────────────
	cfgDiagTitle: "需要关注",
	cfgDiagSub: "根据当前配置值本地计算,不发请求;点「去设置」跳到对应分组。",
	cfgDiagCount: "需要关注 {n} 项",
	cfgDiagOk: "配置检查通过",
	cfgDiagOkHint: "开关、端点与作用域都符合预期;注入与向量路按当前配置工作。",
	cfgDiagGo: "去设置",
	cfgDiagVectorIncomplete: "向量路已开启,但端点 / 模型不全",
	cfgDiagVectorIncompleteHint: "缺 {missing} 时没有向量路,不召回(写好端点后立刻恢复纯向量检索)。",
	cfgDiagVectorKey: "向量路缺凭据变量名,且未允许免密钥",
	cfgDiagVectorKeyHint: "需要鉴权的端点会请求失败;填一个凭据变量名,或勾选「本地端点可免密钥」。",
	cfgDiagVectorOff: "向量路关闭,不召回",
	cfgDiagVectorOffHint: "没有向量路就不召回(写记忆、管理照常);需要召回时打开开关并填端点。",
	cfgDiagVectorFailed: "上次向量请求失败:{error}",
	cfgDiagVectorFailedHint: "那一轮不召回;修好端点后可在「向量检索」里点「测试连接」验证。",
	cfgDiagVectorNoKey: "缺少 embedding 凭据",
	cfgDiagVectorUnavailable: "向量路当前不可用",
	cfgDiagRecallOff: "自动召回记忆已关闭",
	cfgDiagRecallOffHint: "只停动态记忆的自动检索/注入:新记忆照常写入,人格、身份卡、用户说明、行为律法仍由各自开关控制;手动 memory_recall 仍可用。",
	cfgDiagExtractOff: "后台提炼已关闭",
	cfgDiagExtractOffHint: "热缓冲只进不出,长期记忆不会增长;打开「后台提炼」才会消化。",
	cfgDiagDisabledWs: "已停用 {n} 个工作区",
	cfgDiagDisabledWsHint: "停用的工作区完全不介入:不写、不提炼、不召回、不注入。",
	cfgDiagPrivate: "有 {n} 个隐私工作区",
	cfgDiagPrivateHint: "隐私工作区的记忆只进内置推理、永不发往外部 embedding 端点;跨工作区检索时不会被其它工作区看到。",
	cfgDiagProfileEmpty: "用户说明文件未配置",
	cfgDiagProfileEmptyHint: "「用户说明」页会是空的;在下方「用户说明」里填一个 md 文件路径即可。",
	cfgDiagMemoryOnly: "存储未落盘(内存态)",
	cfgDiagMemoryOnlyHint: "本次运行不落盘,重启会丢记忆;其余功能照常,存储服务恢复后自动落盘。",
	cfgDiagNoWorkspace: "还没有工作区记录",
	cfgDiagNoWorkspaceHint: "选择器会读 DSH 工作区注册表;这里为空说明注册表读不到,且插件还没记录过任何回合。",
	cfgDiagBootFailed: "记忆回合管道未启动:{error}",
	cfgDiagBootFailedHint: "页面还能开,但回合不会被记录(工作区/记忆都不会增长)。先看宿主 stderr 的 [memory] 行;重启应用或切一次配置可触发重建。",

	// ── 设置目录 / 搜索 ────────────────────────────────────────────────
	cfgSearchPlaceholder: "搜索设置:名称 / 说明 / 键名…",
	cfgSearchMatches: "匹配 {n} 项",
	cfgSearchEmpty: "没有匹配的设置项,换个关键词试试。",
	cfgExpandAll: "全部展开",
	cfgCollapseAll: "全部收起",
	cfgGroupChanged: "已改 {n} 项",
	cfgGroupCount: "{n} 项",
	cfgAdvancedHint: "不常改:超时、托管启动、预热",
	cfgAdvancedHintModels: "不常改:模型放哪、从哪下",
	showAdvanced: "显示高级选项",
	hideAdvanced: "收起高级选项",
	cfgKeyHint: "配置键名(写入路径)",
	cfgNumberInvalid: "请输入数字;已保留上次有效值",
	cfgNumberRequired: "不能为空;已保留上次有效值",
	cfgLinesPlaceholder: "每行一条",
	cfgDictPlaceholder: "工具名=summary|head,每行一条",
	overridden: "已覆盖",
	cfgOverrideHint: "你显式改过这一项(盖过组合层默认值)",
	reset: "重置",
	cfgResetHint: "恢复为组合层默认值",

	// ── 任务分区标题(模型与检索 → 记忆行为 → 隐私与工作区 → 文件位置)─────
	cfgSectionModels: "模型与检索",
	cfgSectionMemory: "记忆行为",
	cfgSectionPrivacy: "隐私与工作区",
	cfgSectionFiles: "文件位置",

	// ── 分组标题 ───────────────────────────────────────────────────────
	groupPrivacy: "隐私与作用域",
	groupEmbedding: "向量检索",
	groupModels: "本地模型与内核",
	groupWrite: "写入与提炼",
	groupInject: "注入与召回",
	groupResident: "常驻人格与规矩",
	groupProfile: "用户说明",
	groupIdentity: "身份卡",
	groupCuration: "记忆整理",
	groupLlm: "纪要提炼与笔记整理模型",

	// ── 模型路由(提炼 / 主题概览)──────────────────────────────────────
	// 空串 = 跟随默认,所以这一项不是"没选",而是明确的「跟随」;说明里必须讲清代价:
	// 选了但不可用会直接失败,宿主不会偷偷回退到默认模型。
	cfgLlmFollowExtract: "跟随当前会话模型",
	cfgLlmFollowOverview: "跟随 DSH 默认模型",
	cfgLlmLoading: "正在读取 DSH 已配置的模型…",
	cfgLlmListFailed: "读不到模型清单（{reason}），可直接填 provider/model",
	cfgLlmPartialFailed: "有 {n} 个 provider 拉取失败：{names}（下拉只列出成功的）",
	cfgLlmStale: "当前配置：{value}（清单里没有）",
	cfgLlmNoModels: "DSH 里没有已配置的模型",

	// ── 工作区选择器 ───────────────────────────────────────────────────
	cfgWsSearch: "搜索工作区(名称 / 路径)…",
	cfgWsSummary: "{total} 个已知工作区 · 停用 {disabled} 个",
	cfgWsCount: "{n} 条记忆",
	cfgWsLastSeen: "最近 {time}",
	cfgWsNeverSeen: "未记录出现时间",
	cfgWsEnableAll: "全部启用",
	cfgWsDisableAll: "全部停用",
	cfgWsPrefixHint: "勾选 = 启用;取消勾选 = 停用。写入口径是 disabledWorkspaces(支持前缀)。",
	cfgWsManual: "手动添加路径",
	cfgWsManualHint: "每行一个 workspaceId 或前缀;留空 = 全部启用。",
	cfgWsManualCount: "手动条目 {n} 项",
	cfgWsEmpty: "还没有已知工作区;可在下方手动添加",
	cfgWsNoMatch: "没有匹配的工作区",
	cfgWsLoading: "加载工作区…",
	cfgWsError: "工作区列表加载失败",
	cfgWsClearAllConfirm: "一次启用全部 {n} 个(含手写前缀)?已写入的记忆与向量不受影响。",
	cfgWsClearAllConfirmOk: "确认全部启用",

	// ── 隐私工作区选择器(与上面的停用选择器共用控件,语义相反)──────────
	// 勾选 = 该工作区是隐私的;value 存的是被勾选的那些路径(停用存的是被取消勾选的那些)。
	cfgPrivateSearch: "搜索工作区(名称 / 路径)…",
	cfgPrivateSummary: "{total} 个已知工作区 · 隐私 {private} 个",
	cfgPrivateCount: "{n} 条记忆",
	cfgPrivateLastSeen: "最近 {time}",
	cfgPrivateNeverSeen: "未记录出现时间",
	cfgPrivateSelectAll: "全部设为隐私",
	cfgPrivateClearAll: "全部取消隐私",
	// 这句是本页对隐私语义的正式说明:只进内置推理、永不发往外部 embedding 端点;
	// 跨工作区检索时对其它工作区不可见(单向:公开记忆仍可被隐私工作区看到)。
	cfgPrivatePrefixHint: "勾选 = 隐私;取消勾选 = 取消隐私。写入口径是 privateWorkspaces(支持前缀)。",
	cfgPrivateNote: "隐私工作区的记忆只进内置推理,永不发往外部 embedding 端点;跨工作区检索时对其它工作区不可见(其它工作区的公开记忆仍可在这里检索到)。改为隐私不会撤回已发往外部端点的旧向量。",
	cfgPrivateManual: "手动添加路径",
	cfgPrivateManualHint: "每行一个 workspaceId 或前缀;留空 = 没有隐私工作区。",
	cfgPrivateManualCount: "手动条目 {n} 项",
	cfgPrivateEmpty: "还没有已知工作区;可在下方手动添加",
	cfgPrivateNoMatch: "没有匹配的工作区",
	cfgPrivateLoading: "加载工作区…",
	cfgPrivateError: "工作区列表加载失败",
	cfgPrivateClearAllConfirm: "一次取消全部 {n} 个(含手写前缀),旧向量不撤回。",
	cfgPrivateClearAllConfirmOk: "确认全部取消",

	// ── 向量检索:密钥管理 + 连接测试 ──────────────────────────────────
	embedKeyLabel: "API Key(只写不显示)",
	embedKeyHint: "保存到 DSH credentials;不回显、不写入插件配置。",
	embedKeySave: "保存密钥",
	embedKeyClear: "清除已存密钥",
	embedKeySaved: "密钥已保存",
	embedKeyCleared: "已清除存储的密钥",
	embedKeyMissing: "未配置,请填入 Key",
	embedKeyConfigured: "已配置",
	embedKeyNeedName: "先在上方「凭据变量名」填一个名字并保存,例如 SILICONFLOW_API_KEY。",
	embedKeyOptionalNoName: "已勾选本地免密钥;此端点无需填变量名或 Key,需要鉴权时再填变量名。",
	embedKeyPlaceholderUpdate: "已配置;输入新值可覆盖",
	embedKeyOptionalHint: "已勾选「本地端点可免密钥」,此端点可留空",
	embedKeyUnavailable: "DSH credentials 服务缺席;请改用环境变量",
	cfgEmbedKeySource: "来源 {source}",
	embedTest: "测试 embedding 连接",
	embedTesting: "测试中…",
	embedTestHint: "发一条固定短文本,验证 baseUrl / modelId / 凭据是否可用;不读写记忆。",
	embedTestDims: "维",
	cfgEmbedFailed: "连接失败",

	// ── 本地模型(0.7.0 P1):清单 / 下载进度 / 校验 / 填入 ──────────────
	modelPanelTitle: "本地模型文件",
	modelPanelHint: "下到本机后走向进程内推理,不再需要外部端点;每个模型都写明了选它的代价,请按机器的显存和记忆长度挑。",
	modelEmbedderLabel: "当前推理",
	modelBackendCpu: "CPU",
	modelBackendGpu: "GPU",
	// 双后端时每一段打头的路名(单路不显示)
	modelLaneLocal: "内置",
	modelLaneExternal: "外部",
	modelDimUnit: "维",
	modelStatusReady: "已就绪",
	modelStatusLoading: "加载中",
	modelStatusFailed: "不可用",
	modelDependencyHint: "进程内推理还需要一个可选的本地推理内核(node-llama-cpp);没装时模型能下载、但不会参与召回——在下面的「推理内核」里一键安装。",
	modelDirLabel: "模型目录",
	modelDirHint: "留空时跟随插件数据目录;可在下方高级选项里改。",
	modelMirrorLabel: "下载镜像",
	modelMirrorOfficial: "官方 HuggingFace",
	modelInstalled: "已安装",
	modelNotInstalled: "未安装",
	modelInUse: "使用中",
	modelDownload: "下载",
	modelDownloading: "下载中",
	modelVerifying: "校验中…",
	modelVerify: "校验",
	modelVerifyOk: "校验通过:文件与清单逐字节一致",
	modelVerifyFailed: "校验失败",
	modelRedownload: "重新下载",
	modelRedownloadHint: "这份文件与清单不符;重新下载会删掉它,从零开始",
	modelRedownloadConfirm: "重新下载会删除现有文件并从零开始,确定继续?",
	modelRedownloadConfirmOk: "确认重新下载",
	modelUse: "使用这个模型",
	modelUseHint: "把路径与模型 id 写进配置(保存即生效,插件原地热重建)",
	modelUseDone: "已填入,配置已保存,插件正在热重建",
	modelUseRerankHint: "把重排模型路径写进配置并打开本地重排（记忆检索必需；保存即生效,插件原地热重建）",
	modelUseRerankDone: "已设为重排模型并保存,插件正在热重建",
	modelSize: "{mb} MB",
	modelDims: "{n} 维",
	modelLicense: "许可 {license}",
	modelFileLabel: "文件",
	modelProgress: "{percent}% · {done} / {total} MB",
	modelPhaseStarting: "准备中…",
	modelPhaseDone: "下载完成,已通过校验",
	modelPhaseFailed: "下载失败",
	modelCancelled: "已取消;已下载的部分保留,再点下载会续传",
	modelLoading: "读取模型目录…",
	modelEmpty: "清单为空(插件未完成启动?)",
	modelError: "模型接口不可用",
	modelErrorHint: "宿主半的模型下载器未接线或启动失败;已装好的模型仍可正常使用。",

	// ── 推理内核(可选组件):安装 / 进度 / 卸载 ─────────────────────
	kernelTitle: "推理内核",
	kernelOptionalHint: "可选组件:不装就只有端点路可用(baseUrl 的 HTTP embedding);模型文件照样能下,但内置推理不会加载。",
	kernelInstallSizeHint: "从 npm registry 下载约 48 MB(node-llama-cpp 及其原生包)并解包到 {dir};装完即可用内置推理,不用重启插件。",
	kernelInstall: "安装本地推理内核",
	kernelInstalling: "安装中…",
	kernelInstalled: "已安装",
	kernelNotInstalled: "未安装",
	kernelUnsupported: "当前平台不可用(仅 Windows x64)",
	kernelFailed: "安装失败",
	kernelPhaseDownloading: "正在下载",
	kernelPhaseExtracting: "正在解包",
	kernelProgress: "{done}/{total} 个包 · 已下载 {mb} MB",
	kernelNoCancelHint: "这一步没有取消动作:开始后会一直跑到结束;中途关掉页面不影响服务端,回到这里会显示当前阶段。",
	kernelVersion: "版本 {version}",
	kernelDirLabel: "安装目录",
	kernelRemove: "卸载",
	kernelRemoving: "卸载中…",
	kernelRemoveConfirm: "卸载后内置推理立刻不可用,重新安装要再下一次约 48 MB。确定卸载?",
	kernelRemoveConfirmOk: "确认卸载",
	kernelRemoved: "已卸载",
	kernelRemoveNothing: "没有可卸载的内容(内核已不在)",
	kernelDoneNoEntry: "安装任务已结束,但没找到可用的内核入口;点「重试」重新安装。",
	kernelBusy: "已有一份安装任务在进行中,下面是它的进度。",
	kernelInstallFailed: "安装未能开始",
	kernelRemoveFailed: "卸载失败",
	kernelLoading: "读取推理内核状态…",
	kernelError: "推理内核接口不可用",
	kernelErrorHint: "宿主半的内核安装器未接线或启动失败;走端点路照常可以工作,模型文件也能照常下载。",
  kernelErrorStaleHost: "宿主半还不认识内核接口——插件文件更新过,但正在运行的进程没重载宿主代码。重启 DSH 后即可正常使用。",

	// ── 39 个字段:标签 ─────────────────────────────────────────────────
	f_privateWorkspaces: "隐私工作区",
	f_disabledWorkspaces: "停用的工作区(每行一个)",
	f_sensitiveNoCross: "sensitive 不跨域注入(默认关)",
	f_sensitiveKeywords: "敏感词表(默认空=不自动标)",
	f_enabled: "启用向量路",
	f_baseUrl: "端点 baseUrl",
	f_modelId: "模型名",
	f_apiKeyEnv: "凭据变量名",
	f_apiKeyOptional: "本地端点可免密钥",
	f_timeoutMs: "查询超时(ms)",
	f_autoStartCommand: "托管启动命令",
	f_autoStartWaitMs: "就绪等待(ms)",
	f_autoStartWarmup: "就绪即预热",
	f_localModelPath: "内置模型文件",
	f_localModelId: "模型分组键",
	f_contextSize: "上下文长度(token)",
	f_localGpu: "优先用 GPU",
	f_modelDir: "模型目录",
	f_modelMirror: "下载镜像",
	f_rerankEnabled: "本地重排（必需）",
	f_rerankModelPath: "重排模型文件",
	f_extractEnabled: "后台提炼",
	f_extractIdleMinutes: "空闲触发(分钟)",
	f_toolOutputStorage: "工具输出存法",
	f_toolOutputOverrides: "按工具分流(每行 工具名=summary|head)",
	f_failedToolOutputChars: "失败输出截断(字符)",
	// 下拉候选值(summary / head)是写进配置的语法,不能翻译;这两条只负责显示。
	cfgToolOutputSummary: "摘要",
	cfgToolOutputHead: "保留前 500 字符",
	f_llmExtract: "纪要提炼模型",
	f_llmOverview: "主题笔记整理模型",
	f_autoRecall: "自动召回记忆（不含人格/律法/用户说明/身份卡）",
	f_soulEnabled: "人格（SOUL）",
	f_profileEnabled: "用户说明",
	f_identityEnabled: "身份卡",
	f_rulesEnabled: "行为律法",
	f_injectMaxItems: "单轮注入条数",
	f_injectMaxChars: "单轮注入字符",
	f_sessionInjectMaxChars: "会话注入总量",
	f_excerptChars: "片段裁剪(字符)",
	// 子代理静态层的三个档位:候选值是配置语法,不能翻译;这三条只负责显示。
	cfgSubagentRulesOnly: "只看行为律法",
	cfgSubagentSameMind: "律法 + SOUL(同一颗心)",
	cfgSubagentAll: "四层全给(含用户说明与身份卡)",
	f_subagentStaticSections: "子代理继承哪些静态层",
	f_profileFile: "用户说明文件路径",
	f_profilePollSeconds: "手改探测间隔(秒)",
	f_identityFile: "身份卡文件路径",
	f_identityPollSeconds: "手改探测间隔(秒)",
	f_ruleBudgetChars: "行为律法字数上限",

	// ── 39 个字段:说明 ─────────────────────────────────────────────────
	f_privateWorkspaces_desc: "勾选 = 该工作区是隐私的:记忆只进内置推理,永不发往外部 embedding 端点;跨工作区检索时对其它工作区不可见。",
	f_disabledWorkspaces_desc: "workspaceId 或其前缀;留空 = 全部启用。停用后不写记忆、不提炼、不召回、不注入。",
	f_sensitiveNoCross_desc: "默认关:自动敏感标记已停用(个人使用不需要)。打开后,标了 sensitive 的条目才不跨工作区注入。",
	f_sensitiveKeywords_desc: "默认空 = 不自动标记。要启用初筛时自己填词(可参考预设:健康 / 情绪 / 亲密关系 / 薪酬 / 人事 / 合同类)。",
	f_enabled_desc: "语义检索总开关;关掉后不召回(不发 embedding 请求)。",
	f_baseUrl_desc: "OpenAI 兼容端点,如 https://api.openai.com/v1;与模型名都填才启用外部端点;留空 = 不用外部端点(只配了内置模型仍可检索)。",
	f_modelId_desc: "外部 embedding 模型名;换模型后旧向量保留但不再参与检索,新模型会重新嵌入。与 baseUrl 都填才启用外部端点。",
	f_apiKeyEnv_desc: "只填变量名;值放 ~/.dsh/.credentials.yaml 或环境变量。",
	f_apiKeyOptional_desc: "本地无鉴权服务(自建 / Ollama)允许留空变量名与 Key;填了 Key 仍会发送。",
	f_timeoutMs_desc: "单次内联查询的份额;超时那一轮不召回,不阻塞对话。",
	f_autoStartCommand_desc: "留空 = 不接管;填了则 dsh 启动时拉起、退出时回收(端口已被占用则不插手)。",
	f_autoStartWaitMs_desc: "拉起后等待端口就绪的审计窗口;超时只记一条 unready,不影响使用。",
	f_autoStartWarmup_desc: "拉起后立刻把模型拉进显存:第一条检索不再冷启动,代价是 dsh 运行期间占显存。",
	f_localModelPath_desc: "填了就启用进程内推理,可与「端点 baseUrl」+「模型名」并存:公开工作区外部优先并同时写入内置向量,外部不可用时回落内置;隐私工作区只走内置。只想用纯本地请清空 baseUrl 与模型名;点上方「使用这个模型」会自动填入。",
	f_localModelId_desc: "向量按它分组建索引;留空 = 取模型文件名。换模型必须换它,否则新旧向量会被当成同一个模型。",
	f_contextSize_desc: "内置推理的上下文长度;Qwen3 默认 32K 会吃掉几 GB 显存,务必按机器调小(1024 左右即可)。",
	f_localGpu_desc: "优先用 GPU(不可用时自动回落 CPU);关掉强制走 CPU,慢但不占显存。",
	f_modelDir_desc: "模型文件放在哪;留空 = 插件数据目录下的 models(默认 ~/.dsh-neural-mind/models;支持 ~/ 展开)。",
	f_modelMirror_desc: "下载镜像只替换域名,路径不变(如 https://hf-mirror.com);留空 = 官方 huggingface.co(失败时自动回退内置镜像 hf-mirror.com)。填了自定义镜像后只用该镜像,不再自动回退官方或内置镜像(地址无法解析时退回官方源)。",
	f_rerankEnabled_desc: "记忆检索的必需组件:embedding 召回候选后由本地重排打分,只有重排分门槛决定注入。关闭、未选用或模型未就绪时不会召回,也不会改用余弦或字面匹配兜底。",
	f_rerankModelPath_desc: "必需:本地重排 GGUF 的路径;点上方重排模型行的「使用这个模型」会自动填入。留空 = 语义检索不可用。",
	f_extractEnabled_desc: "慢速通道总开关;关掉后热缓冲不消化,长期记忆不再增长。",
	f_extractIdleMinutes_desc: "会话安静这么久后触发提炼。",
	f_toolOutputStorage_desc: "summary = 摘要;head = 保留前 500 字符。",
	f_toolOutputOverrides_desc: "搜索 / 表格类工具建议单独开大;不写的工具走上面的默认存法。",
	f_failedToolOutputChars_desc: "失败调用保留的字符数,便于复盘。",
	f_llmExtract_desc: "留空 = 跟随当前会话模型;下拉候选来自 DSH 已配置的模型。选中的模型不可用时这一轮提炼直接失败,不会回退到默认模型。提炼时对话原文会发送给所选模型。",
	f_llmOverview_desc: "留空 = 跟随 DSH 默认模型;下拉候选来自 DSH 已配置的模型。选中的模型不可用时这一轮主题笔记整理直接失败,不会回退到默认模型。整理时会读取待整理纪要与相关主题笔记并发送给所选模型。",
	f_autoRecall_desc: "只控制动态记忆：开启时每轮自动检索并注入相关记忆；关闭后仍正常写记忆，只是不再自动检索/注入动态记忆，手动 memory_recall 照常可用。人格、身份卡、用户说明、行为律法由下方「常驻人格与规矩」分别控制，不受本项影响。",
	f_soulEnabled_desc: "开启时 SOUL 人格每轮常驻注入。关闭后不注入 SOUL，soul_propose 提议通道也停用；SOUL 文件保留，不影响自动召回记忆、用户说明、身份卡、行为律法。",
	f_profileEnabled_desc: "开启时用户说明每轮常驻注入。关闭后不注入，文件与内容保留；不影响自动召回记忆、人格、身份卡、行为律法。",
	f_identityEnabled_desc: "开启时身份卡每轮常驻注入。关闭后不注入，文件保留；不影响自动召回记忆、人格、用户说明、行为律法。",
	f_rulesEnabled_desc: "开启时已生效的行为律法每轮常驻注入（受律法字数上限约束）。关闭后不注入任何律法；规则记录、候选/采纳/归档与律法页管理照常，不影响自动召回记忆、人格、身份卡、用户说明。",
	f_injectMaxItems_desc: "一轮对话最多注入几条记忆;调大更容易注入过多。",
	f_injectMaxChars_desc: "单轮注入总字符上限;超限直接丢整条,不做截断。",
	f_sessionInjectMaxChars_desc: "整个会话的注入字符预算;用尽后不再注入新记忆（仍受单轮上限约束）。",
	f_excerptChars_desc: "查询相关片段裁剪预算;越小越省 token,但上下文更碎。",
	f_subagentStaticSections_desc: "rules-only = 只给行为律法;same-mind = 律法 + SOUL(默认);all = 四层全给(含用户说明与身份卡)。",
	f_profileFile_desc: "如 ~/.dsh/neural-mind-profile.md;这是用户说明的唯一真相源,手改后下一轮生效。",
	f_profilePollSeconds_desc: "改文件后下轮生效;设为 5 即每 5 秒最多查一次。",
	f_identityFile_desc: "留空 = 插件数据目录下的 IDENTITY.md(默认 ~/.dsh-neural-mind/IDENTITY.md);支持 ~/… 展开,手改后下一轮生效。",
	f_identityPollSeconds_desc: "改文件后下轮生效;设为 5 即每 5 秒最多查一次。",
	f_ruleBudgetChars_desc: "已生效的行为律法每轮常驻注入,不占单轮注入字符;超出时按确认时间从新到旧保留,段末标未常驻条数。",

};

const en = {
	// ── Status strip ───────────────────────────────────────────────────
	configTitle: "Configuration",
	configHint: "Changes save and apply immediately (the plugin hot-rebuilds). Reset restores a field to its composed default.",
	cfgService: "Settings",
	cfgServiceReady: "writable",
	cfgServiceReadonly: "read-only",
	cfgServiceLoading: "connecting…",
	cfgServiceUnavailable: "unavailable",
	cfgServiceHint: "The settings service is provided by DSH configForms; its state decides whether this page can write.",
	cfgAutoSave: "saved on change",
	cfgAutoSaveHint: "Every edit is written to the settings service right away. A failed write is shown in the banner below — never silently dropped.",
	cfgOverriddenCount: "{n} overridden",
	cfgOverriddenHint: "Overridden = you explicitly set it, hiding the composed default. Click Reset on that row to restore.",
	cfgFieldCount: "{n} settings",
	configUnavailable: "The settings service is not mounted yet; the plugin runs on cordis.patch.yml config.",
	configUnavailableHint: "Restart dsh and the form appears here. Fields stay hidden meanwhile so you never edit a phantom value.",
	configReadonly: "This page is read-only (not a loopback session, or the settings service is not ready); fields cannot be changed.",
	configWriteFailed: "The change did not take effect (rejected by the host, or the page is read-only).",
	cfgWriteError: "Write did not apply",

	// ── Diagnostics ────────────────────────────────────────────────────
	cfgDiagTitle: "Needs attention",
	cfgDiagSub: "Computed locally from current values — no requests. “Open” jumps to the matching group.",
	cfgDiagCount: "{n} to review",
	cfgDiagOk: "Config checks passed",
	cfgDiagOkHint: "Switches, endpoints and scope all look right; injection and the vector lane follow this config.",
	cfgDiagGo: "Open",
	cfgDiagVectorIncomplete: "Vector lane is on, but endpoint / model is incomplete",
	cfgDiagVectorIncompleteHint: "Without {missing} there is no vector lane and no recall; filling it in restores vector retrieval.",
	cfgDiagVectorKey: "Vector lane has no credential name and keyless is off",
	cfgDiagVectorKeyHint: "An endpoint that needs auth will fail. Set a credential variable name, or enable “keyless local endpoint”.",
	cfgDiagVectorOff: "Vector lane off — no recall",
	cfgDiagVectorOffHint: "Without the vector lane there is no recall (writing and management still work). Turn it on and set an endpoint to recall.",
	cfgDiagVectorFailed: "Last vector request failed: {error}",
	cfgDiagVectorFailedHint: "That turn had no recall; after fixing the endpoint, use Test connection under Vector search.",
	cfgDiagVectorNoKey: "Missing embedding credentials",
	cfgDiagVectorUnavailable: "The vector lane is currently unavailable",
	cfgDiagRecallOff: "Automatic memory recall is off",
	cfgDiagRecallOffHint: "Only dynamic memory auto-recall/injection stops: new memories are still recorded, while persona, identity card, user brief and behavior rules keep following their own switches. Manual memory_recall still works.",
	cfgDiagExtractOff: "Background extraction is off",
	cfgDiagExtractOffHint: "The hot buffer never digests, so long-term memory stops growing. Turn on Background extraction to digest it.",
	cfgDiagDisabledWs: "{n} workspaces disabled",
	cfgDiagDisabledWsHint: "Disabled workspaces are fully opted out: no writes, no extraction, no recall, no injection.",
	cfgDiagPrivate: "{n} private workspaces",
	cfgDiagPrivateHint: "Memories from private workspaces go only to built-in inference and are never sent to an external embedding endpoint; other workspaces never see them in cross-workspace search.",
	cfgDiagProfileEmpty: "User brief file is not configured",
	cfgDiagProfileEmptyHint: "The User brief tab stays empty. Set an md file path under User brief below.",
	cfgDiagMemoryOnly: "Storage is in-memory",
	cfgDiagMemoryOnlyHint: "Nothing is persisted this run, so a restart forgets everything. Everything else still works; storage persists once available.",
	cfgDiagNoWorkspace: "No workspaces recorded yet",
	cfgDiagNoWorkspaceHint: "The picker reads the DSH workspace registry; empty here means the registry is unavailable and no turn has been recorded yet.",
	cfgDiagBootFailed: "Memory turn pipeline not started: {error}",
	cfgDiagBootFailedHint: "The page still opens, but turns are never recorded (no workspaces or memories grow). Check the host stderr for [memory] lines; restarting the app or saving the config once triggers a rebuild.",

	// ── Directory / search ─────────────────────────────────────────────
	cfgSearchPlaceholder: "Search settings: name / description / key…",
	cfgSearchMatches: "{n} matches",
	cfgSearchEmpty: "No setting matches; try another keyword.",
	cfgExpandAll: "Expand all",
	cfgCollapseAll: "Collapse all",
	cfgGroupChanged: "{n} changed",
	cfgGroupCount: "{n} settings",
	cfgAdvancedHint: "Rarely needed: timeout, managed start, warmup",
	cfgAdvancedHintModels: "Rarely needed: where models live and where they come from",
	showAdvanced: "Show advanced options",
	hideAdvanced: "Hide advanced options",
	cfgKeyHint: "Config key (write path)",
	cfgNumberInvalid: "Enter a number; the previous value is kept",
	cfgNumberRequired: "Cannot be empty; the previous value is kept",
	cfgLinesPlaceholder: "One per line",
	cfgDictPlaceholder: "tool=summary|head, one per line",
	overridden: "overridden",
	cfgOverrideHint: "You set this explicitly (overrides the composed default)",
	reset: "Reset",
	cfgResetHint: "Restore the composed default",

	// ── Task section headings (models & retrieval → memory behaviour → privacy → files) ──
	cfgSectionModels: "Models & retrieval",
	cfgSectionMemory: "Memory behaviour",
	cfgSectionPrivacy: "Privacy & workspaces",
	cfgSectionFiles: "File locations",

	// ── Group titles ───────────────────────────────────────────────────
	groupPrivacy: "Privacy & scope",
	groupEmbedding: "Vector search",
	groupModels: "Local models & kernel",
	groupWrite: "Writing & extraction",
	groupInject: "Injection & recall",
	groupResident: "Always-on persona & rules",
	groupProfile: "User brief",
	groupIdentity: "Identity card",
	groupCuration: "Memory curation",
	groupLlm: "Capture & note curation models",

	// ── Model routing (extraction / topic overview) ────────────────────
	// Empty means "follow the default", so it is an explicit choice, not "unset". The
	// description must spell out the cost: a selected-but-unavailable model fails outright,
	// and the host never quietly falls back to the default model.
	cfgLlmFollowExtract: "Follow the current session model",
	cfgLlmFollowOverview: "Follow the DSH default model",
	cfgLlmLoading: "Reading models configured in DSH…",
	cfgLlmListFailed: "Could not read the model list ({reason}); type provider/model directly",
	cfgLlmPartialFailed: "{n} provider(s) failed to list models: {names} (the dropdown only lists the ones that worked)",
	cfgLlmStale: "Current value: {value} (not in the list)",
	cfgLlmNoModels: "No models are configured in DSH",

	// ── Workspace picker ───────────────────────────────────────────────
	cfgWsSearch: "Search workspaces (name / path)…",
	cfgWsSummary: "{total} known workspaces · {disabled} disabled",
	cfgWsCount: "{n} memories",
	cfgWsLastSeen: "last {time}",
	cfgWsNeverSeen: "no activity recorded",
	cfgWsEnableAll: "Enable all",
	cfgWsDisableAll: "Disable all",
	cfgWsPrefixHint: "Checked = enabled; unchecked = disabled. Writes go to disabledWorkspaces (prefixes supported).",
	cfgWsManual: "Add paths manually",
	cfgWsManualHint: "One workspaceId or prefix per line; empty = all enabled.",
	cfgWsManualCount: "{n} manual entries",
	cfgWsEmpty: "No known workspaces yet; add paths manually below",
	cfgWsNoMatch: "No workspace matches",
	cfgWsLoading: "Loading workspaces…",
	cfgWsError: "Failed to load workspaces",
	cfgWsClearAllConfirm: "Enable all {n} entries (manual prefixes included)? Memories and vectors already written are unaffected.",
	cfgWsClearAllConfirmOk: "Enable all",

	// ── Private workspace picker (same control as the disabled picker, opposite meaning) ──
	// Checked = private; the value array holds the checked paths (the disabled field holds the unchecked ones).
	cfgPrivateSearch: "Search workspaces (name / path)…",
	cfgPrivateSummary: "{total} known workspaces · {private} private",
	cfgPrivateCount: "{n} memories",
	cfgPrivateLastSeen: "last {time}",
	cfgPrivateNeverSeen: "no activity recorded",
	cfgPrivateSelectAll: "Mark all private",
	cfgPrivateClearAll: "Clear all privacy",
	cfgPrivatePrefixHint: "Checked = private; unchecked = not private. Writes go to privateWorkspaces (prefixes supported).",
	cfgPrivateNote: "Memories from a private workspace go only to built-in inference and are never sent to an external embedding endpoint; cross-workspace search never shows them elsewhere (public memories from other workspaces are still visible here). Making a workspace private does not retract vectors already sent to an external endpoint.",
	cfgPrivateManual: "Add paths manually",
	cfgPrivateManualHint: "One workspaceId or prefix per line; empty = no private workspaces.",
	cfgPrivateManualCount: "{n} manual entries",
	cfgPrivateEmpty: "No known workspaces yet; add paths manually below",
	cfgPrivateNoMatch: "No workspace matches",
	cfgPrivateLoading: "Loading workspaces…",
	cfgPrivateError: "Failed to load workspaces",
	cfgPrivateClearAllConfirm: "Remove privacy from all {n} entries (manual prefixes included)? Existing vectors are not withdrawn.",
	cfgPrivateClearAllConfirmOk: "Clear all privacy",

	// ── Vector search: key management + connection test ────────────────
	embedKeyLabel: "API Key (write-only)",
	embedKeyHint: "Stored in DSH credentials; never echoed or written into plugin config.",
	embedKeySave: "Save key",
	embedKeyClear: "Clear stored key",
	embedKeySaved: "Key saved",
	embedKeyCleared: "Stored key cleared",
	embedKeyMissing: "Not configured; enter a key",
	embedKeyConfigured: "Configured",
	embedKeyNeedName: "Set and save a credential variable name above first, e.g. SILICONFLOW_API_KEY.",
	embedKeyOptionalNoName: "Keyless local endpoint is on: no name or key needed. Fill a name only if this endpoint needs auth.",
	embedKeyPlaceholderUpdate: "Configured; enter a new value to replace",
	embedKeyOptionalHint: "“Keyless local endpoint” is on, so this endpoint may leave the key empty",
	embedKeyUnavailable: "DSH credentials service unavailable; use an environment variable instead",
	cfgEmbedKeySource: "source {source}",
	embedTest: "Test embedding connection",
	embedTesting: "Testing…",
	embedTestHint: "Send one fixed short text to verify baseUrl / modelId / credentials; no memory is read or written.",
	embedTestDims: "dims",
	cfgEmbedFailed: "Connection failed",

	// ── Local models (0.7.0 P1): list / download progress / verify / adopt ──
	modelPanelTitle: "Local model files",
	modelPanelHint: "Download once and embed in-process — no external endpoint. Each model states the cost of choosing it; pick by your VRAM and memory lengths.",
	modelEmbedderLabel: "Current inference",
	modelBackendCpu: "CPU",
	modelBackendGpu: "GPU",
	// Lane name prefix in dual-backend mode (single lane keeps the old look)
	modelLaneLocal: "Built-in",
	modelLaneExternal: "External",
	modelDimUnit: "dims",
	modelStatusReady: "ready",
	modelStatusLoading: "loading",
	modelStatusFailed: "unavailable",
	modelDependencyHint: "In-process embedding also needs an optional local inference runtime (node-llama-cpp). Without it, models download fine but never take part in recall — install it in the “Inference kernel” block below.",
	modelDirLabel: "Model directory",
	modelDirHint: "Follows the plugin data directory when empty; editable under the advanced options below.",
	modelMirrorLabel: "Download mirror",
	modelMirrorOfficial: "official HuggingFace",
	modelInstalled: "Installed",
	modelNotInstalled: "Not installed",
	modelInUse: "In use",
	modelDownload: "Download",
	modelDownloading: "Downloading",
	modelVerifying: "Verifying…",
	modelVerify: "Verify",
	modelVerifyOk: "Verified: the file matches the manifest byte for byte",
	modelVerifyFailed: "Verification failed",
	modelRedownload: "Download again",
	modelRedownloadHint: "This file does not match the manifest; downloading again removes it and starts over",
	modelRedownloadConfirm: "Downloading again deletes the existing file and starts over. Continue?",
	modelRedownloadConfirmOk: "Download again",
	modelUse: "Use this model",
	modelUseHint: "Write the path and model id into config (applies immediately; the plugin hot-rebuilds in place)",
	modelUseDone: "Filled in — saved; the plugin is hot-rebuilding",
	modelUseRerankHint: "Set the reranker model path and enable local reranking (required for memory retrieval; applies immediately, plugin hot-rebuilds in place)",
	modelUseRerankDone: "Set as the reranker model and saved; the plugin is hot-rebuilding",
	modelSize: "{mb} MB",
	modelDims: "{n}-dim",
	modelLicense: "License {license}",
	modelFileLabel: "File",
	modelProgress: "{percent}% · {done} / {total} MB",
	modelPhaseStarting: "Preparing…",
	modelPhaseDone: "Download complete and verified",
	modelPhaseFailed: "Download failed",
	modelCancelled: "Cancelled; the partial file is kept and the next download resumes from it",
	modelLoading: "Reading the model directory…",
	modelEmpty: "The catalog is empty (plugin not fully started?)",
	modelError: "Model API unavailable",
	modelErrorHint: "The host-side downloader is not wired or failed to start; already downloaded models still work.",

	// ── Inference kernel (optional component): install / progress / remove ──
	kernelTitle: "Inference kernel",
	kernelOptionalHint: "Optional component: without it only the endpoint lane works (HTTP embedding via baseUrl). Model files still download, but built-in inference never loads.",
	kernelInstallSizeHint: "Downloads about 48 MB from the npm registry (node-llama-cpp plus its native packages) and unpacks into {dir}; built-in inference works as soon as it finishes — no plugin restart.",
	kernelInstall: "Install local inference kernel",
	kernelInstalling: "Installing…",
	kernelInstalled: "Installed",
	kernelNotInstalled: "Not installed",
	kernelUnsupported: "Unavailable on this platform (Windows x64 only)",
	kernelFailed: "Install failed",
	kernelPhaseDownloading: "Downloading",
	kernelPhaseExtracting: "Extracting",
	kernelProgress: "{done}/{total} packages · {mb} MB downloaded",
	kernelNoCancelHint: "There is no cancel action at this step: once started it runs to the end. Closing the page does not stop the host side; come back and this panel shows the current phase.",
	kernelVersion: "Version {version}",
	kernelDirLabel: "Install directory",
	kernelRemove: "Uninstall",
	kernelRemoving: "Uninstalling…",
	kernelRemoveConfirm: "Built-in inference stops working immediately, and reinstalling needs another ~48 MB. Uninstall now?",
	kernelRemoveConfirmOk: "Uninstall now",
	kernelRemoved: "Uninstalled",
	kernelRemoveNothing: "Nothing to remove (the kernel is already gone)",
	kernelDoneNoEntry: "The install job finished but no usable kernel entry was found; retry to install again.",
	kernelBusy: "An install is already running; its progress is shown below.",
	kernelInstallFailed: "Install did not start",
	kernelRemoveFailed: "Uninstall failed",
	kernelLoading: "Reading inference kernel status…",
	kernelError: "Inference kernel API unavailable",
	kernelErrorHint: "The host-side kernel installer is not wired or failed to start; the endpoint lane and model downloads still work.",
  kernelErrorStaleHost: "The host half does not know the kernel API yet — the plugin files were updated but the running process never reloaded the host code. Restart DSH and it will work.",

	// ── Field labels ───────────────────────────────────────────────────
	f_privateWorkspaces: "Private workspaces",
	f_disabledWorkspaces: "Disabled workspaces (one per line)",
	f_sensitiveNoCross: "No sensitive cross-workspace injection (off by default)",
	f_sensitiveKeywords: "Sensitive keywords (empty = no auto-marking)",
	f_enabled: "Enable vector lane",
	f_baseUrl: "Endpoint baseUrl",
	f_modelId: "Model id",
	f_apiKeyEnv: "Credential variable name",
	f_apiKeyOptional: "Keyless local endpoint",
	f_timeoutMs: "Query timeout (ms)",
	f_autoStartCommand: "Managed start command",
	f_autoStartWaitMs: "Readiness window (ms)",
	f_autoStartWarmup: "Warm up when ready",
	f_localModelPath: "In-process model file",
	f_localModelId: "Model group key",
	f_contextSize: "Context length (tokens)",
	f_localGpu: "Prefer GPU",
	f_modelDir: "Model directory",
	f_modelMirror: "Download mirror",
	f_rerankEnabled: "Local reranking (required)",
	f_rerankModelPath: "Reranker model file",
	f_extractEnabled: "Background extraction",
	f_extractIdleMinutes: "Idle trigger (minutes)",
	f_toolOutputStorage: "Tool output storage",
	f_toolOutputOverrides: "Per-tool overrides (tool=summary|head per line)",
	f_failedToolOutputChars: "Failed output chars",
	// Option values (summary / head) are config syntax and stay untranslated; these two
	// keys only label them in the dropdown.
	cfgToolOutputSummary: "Digest",
	cfgToolOutputHead: "Keep first 500 chars",
	f_llmExtract: "Capture model",
	f_llmOverview: "Topic-note curation model",
	f_autoRecall: "Automatic memory recall (not persona, rules, user brief or identity)",
	f_soulEnabled: "Persona (SOUL)",
	f_profileEnabled: "User brief",
	f_identityEnabled: "Identity card",
	f_rulesEnabled: "Behavior rules",
	f_injectMaxItems: "Max items / turn",
	f_injectMaxChars: "Max chars / turn",
	f_sessionInjectMaxChars: "Session inject budget",
	f_excerptChars: "Excerpt chars",
	// The three subagent-static modes are config syntax (rules-only / same-mind / all) and stay
	// untranslated; these three keys only label them in the dropdown.
	cfgSubagentRulesOnly: "Behavior rules only",
	cfgSubagentSameMind: "Rules + SOUL (same mind)",
	cfgSubagentAll: "All four layers (user brief & identity included)",
	f_subagentStaticSections: "Static layers given to subagents",
	f_profileFile: "User brief file path",
	f_profilePollSeconds: "File poll interval (s)",
	f_identityFile: "Identity card file path",
	f_identityPollSeconds: "File poll interval (s)",
	f_ruleBudgetChars: "Rule char budget",

	// ── Field descriptions ─────────────────────────────────────────────
	f_privateWorkspaces_desc: "Checked = private: memories go only to built-in inference and are never sent to an external embedding endpoint; cross-workspace search does not show them elsewhere.",
	f_disabledWorkspaces_desc: "workspaceId or a prefix; empty = all enabled. Disabled workspaces are never written, extracted, recalled or injected.",
	f_sensitiveNoCross_desc: "Off by default: automatic sensitive marking is disabled (personal single-user use). Turn on to keep sensitive-tagged entries from injecting across workspaces.",
	f_sensitiveKeywords_desc: "Empty by default = no auto-marking. Fill in keywords to enable the prescreen (presets: health / emotion / relationships / salary / HR / contracts).",
	f_enabled_desc: "Semantic search master switch; off means no recall, no embedding requests at all.",
	f_baseUrl_desc: "OpenAI-compatible endpoint, e.g. https://api.openai.com/v1; the external lane needs both this and Model id; empty = no external lane (a configured built-in model still retrieves).",
	f_modelId_desc: "External embedding model; switching keeps old vectors but stops using them, and re-embeds with the new one. Both this and baseUrl are required for the external lane.",
	f_apiKeyEnv_desc: "Name only; the value lives in ~/.dsh/.credentials.yaml or the environment.",
	f_apiKeyOptional_desc: "Local servers without auth (self-hosted / Ollama) may leave name and key empty; a configured key is still sent.",
	f_timeoutMs_desc: "Inline share of one query; a timeout means that turn has no recall, without blocking the conversation.",
	f_autoStartCommand_desc: "Empty = hands off; otherwise dsh starts it on boot and reclaims it on exit (never touches an occupied port).",
	f_autoStartWaitMs_desc: "Audit-only window after start; a timeout records one unready line and changes nothing.",
	f_autoStartWarmup_desc: "Load the model into VRAM right after start: the first search never pays the cold start, at the cost of VRAM while dsh runs.",
	f_localModelPath_desc: "Filling this in enables in-process inference; it can coexist with Endpoint baseUrl and Model id: public workspaces prefer the external endpoint and also write built-in vectors, falling back to built-in when the external lane is unavailable; private workspaces use built-in only. For purely local inference, clear baseUrl and modelId. “Use this model” above fills it in for you.",
	f_localModelId_desc: "Vectors are grouped by this key; empty = the model file name. Switching models must change it, or old and new vectors count as one model.",
	f_contextSize_desc: "Context length for in-process inference; Qwen3's default 32K eats several GB of VRAM — scale it down to your machine (~1024 is enough).",
	f_localGpu_desc: "Prefer the GPU (falls back to CPU automatically when unavailable); turn off to force CPU — slower, no VRAM.",
	f_modelDir_desc: "Where model files live; empty = models under the plugin data directory (default ~/.dsh-neural-mind/models; ~/ is expanded).",
	f_modelMirror_desc: "The mirror only replaces the origin, not the path (e.g. https://hf-mirror.com). Empty = official huggingface.co (with a built-in hf-mirror.com fallback on failure). Once a custom mirror is set, only that mirror is used — there is no automatic fallback to the official or built-in mirror (an unparseable address falls back to the official origin).",
	f_rerankEnabled_desc: "Required for memory retrieval: embedding recalls candidates, local reranking scores them, and only the rerank-score gate decides injection. If off or the model is missing/not ready, nothing is recalled—no cosine or literal fallback.",
	f_rerankModelPath_desc: "Required: path to a local reranking GGUF; “Use this model” on the reranker row above fills it. Empty = semantic retrieval unavailable.",
	f_extractEnabled_desc: "Slow-lane master switch; when off the hot buffer never digests and long-term memory stops growing.",
	f_extractIdleMinutes_desc: "Extract after the session has been quiet this long.",
	f_toolOutputStorage_desc: "summary = digest; head = keep the first 500 chars.",
	f_toolOutputOverrides_desc: "Open up search / spreadsheet tools individually; tools not listed use the default above.",
	f_failedToolOutputChars_desc: "Chars kept from failed calls, for later review.",
	f_llmExtract_desc: "Empty = follow the current session model. Options come from models configured in DSH; if the selected model is unavailable, that extraction run fails outright instead of falling back. During extraction the conversation text is sent to the selected model.",
	f_llmOverview_desc: "Empty = follow the DSH default model. Options come from models configured in DSH; if the selected model is unavailable, that topic-note curation run fails outright instead of falling back. Curation reads pending captures and related topic notes and sends them to the selected model.",
	f_autoRecall_desc: "Controls dynamic memories only: when on, relevant memories are retrieved and injected automatically each turn; when off, memories are still recorded but dynamic recall/injection stops, and manual memory_recall still works. Persona, identity card, user brief and behavior rules have their own switches under Always-on persona & rules and are not affected.",
	f_soulEnabled_desc: "When on, SOUL persona is injected every turn. When off, SOUL is not injected and the soul_propose channel is also disabled; the SOUL file is kept. Auto memory recall, user brief, identity card and behavior rules are unaffected.",
	f_profileEnabled_desc: "When on, the user brief is injected every turn. When off, it is not injected; the file and content are kept. Auto memory recall, persona, identity card and behavior rules are unaffected.",
	f_identityEnabled_desc: "When on, the identity card is injected every turn. When off, it is not injected; the file is kept. Auto memory recall, persona, user brief and behavior rules are unaffected.",
	f_rulesEnabled_desc: "When on, active behavior rules are injected every turn as always-on content (subject to the rule char budget). When off, no rules are injected; rule records, candidates/adoption/archiving and the Rules page keep working. Auto memory recall, persona, identity card and user brief are unaffected.",
	f_injectMaxItems_desc: "How many memories may inject per turn; raising it makes over-injection more likely.",
	f_injectMaxChars_desc: "Total chars per turn; overflow drops whole memories instead of truncating.",
	f_sessionInjectMaxChars_desc: "Inject budget for the whole session; once spent, no further memories are injected.",
	f_excerptChars_desc: "Excerpt budget for query-relevant snippets; smaller saves tokens but fragments context.",
	f_subagentStaticSections_desc: "rules-only = behavior rules only; same-mind = rules + SOUL (default); all = all four layers (user brief and identity card included).",
	f_profileFile_desc: "e.g. ~/.dsh/neural-mind-profile.md; this file is the single source of truth for the user brief; hand edits apply next turn.",
	f_profilePollSeconds_desc: "Hand edits apply next turn; 5 means at most one check per 5s.",
	f_identityFile_desc: "Empty = IDENTITY.md in the plugin data directory (default ~/.dsh-neural-mind/IDENTITY.md); ~/… is expanded, hand edits apply next turn.",
	f_identityPollSeconds_desc: "Hand edits apply next turn; 5 means at most one check per 5s.",
	f_ruleBudgetChars_desc: "Active behavior rules are injected every turn and do not count against the per-turn injection budget; when over budget, the oldest confirmations are left out and the section footer reports how many.",

};
		exps["zh"] = zh;
		exps["en"] = en;
		return exps;
	})();
		//#endregion
		//#region lib/client/i18n/persona.js
	var mod_i18n_persona_js = (function () {
		var exps = {};
/**
 * 用户说明(原画像) & SOUL 面板词典(v1.15)。
 * 说明:v1.15 把画像/SOUL 旧词典(原 i18n/legacy.js)中仍被这两个面板引用的键**原样迁入**,
 * 保持 key 名不变(行为与文案承诺不变);新增的 per 前缀 / soul 前缀键补充在下方。legacy 文件已退役。
 */
const zh = {
	perPoll: "轮询间隔 {n}s",
	perInjected: "本轮注入 {n} 字符",
	perInjectionOff: "注入已关闭（内容保留）",
	perMissingTitle: "用户说明文件不存在",
	perMissing: "路径指向的文件不存在({path}),当前按空白的用户说明处理、不会注入任何内容。请检查路径是否写错(支持 ~/… 展开),或保存一次创建该文件。",
	perUnconfigured: "用户说明文件还没配置",
	perGoConfig: "去配置用户说明文件",
	perEditorPlaceholder: "写下关于用户的事实、偏好与边界…",
	soulPreviewTitle: "当前版本",
	soulEmptyTitle: "还没有 SOUL",
	soulNoVersions: "还没有历史版本;保存一次就会留痕。",
	soulEditorPlaceholder: "写下人格设定:性格、信条、口吻…",
	profileTitle: "用户说明",
	profileHint: "你手写的偏好、习惯和长期约定；每轮带入，只有你能修改，自动整理不会改写它。",
	profileSave: "保存修改",
	profileReload: "重新读取",
	profileUndo: "放弃修改",
	profileReloadBlocked: "有未保存修改；先保存或放弃再重新读取",
	profileSaved: "已保存",
	profileDirty: "草稿未保存",
	profileEmpty: "还没有用户说明内容。",
	profileNoFile: "还没配置用户说明文件（先在「配置 → 用户说明」里填文件路径 profileFile）。",
	profileChars: "字符",
	// ── 身份卡(§17):agent 这一侧的称呼 / 身份事实,用户手写、每轮注入 ──────────
	identityTitle: "身份卡",
	identityHint: "只放 AI 助手(你自己)的称呼与身份事实(名字、外号 / 别名、自称),不是用户的名字;每轮注入,默认不进子代理。",
	identityChars: "字符",
	identitySave: "保存修改",
	identityUndo: "放弃修改",
	identityReload: "重新读取",
	identityReloadBlocked: "有未保存修改；先保存或放弃再重新读取",
	identitySaved: "已保存",
	identityDirty: "草稿未保存",
	identityEmptyTitle: "身份卡还是空的",
	identityEmptyBody: "填一次,之后每轮生效:写下 AI 助手(你自己)的名字、外号或自称——用户这样喊你时,你才知道那是在叫你;用户的名字属于「用户说明」。",
	identityCreate: "开始填写",
	identityEditorPlaceholder: "例:我叫 Vector;朋友喊我「小V」;自称时用第一人称。",
	identityEditorLabel: "身份卡内容",
	identitySaving: "保存中…",
	identityReloadFailedAfterSave: "已保存;但重新读取文件失败:{reason}。当前显示的是刚保存的内容,点重试可重新读取。",
	identityMissingTitle: "身份卡文件不存在",
	identityMissing: "identityFile 指向的文件不存在({path})。请检查路径是否写错(支持 ~/… 展开),或保存一次创建该文件。",
	identityFootHint: "每轮固定注入;默认不进子代理(可在配置页调整)。",
	// ── 行为律法(§16.10.2):整理层提议、用户确认后常驻 systemPrompt ──────────
	rulesTitle: "行为律法",
	rulesHint: "整理层从多次出现的习惯里汇总候选,你采纳后才常驻(每轮注入,不占单轮记忆预算);忽略不删除,仍可审计。",
	rulesPendingTitle: "待确认候选",
	rulesPendingHint: "采纳后下一轮对话开始生效;忽略后归档。",
	rulesActiveTitle: "已生效",
	rulesActiveHint: "这些准则每轮常驻注入,不参与检索;删除 = 归档,不进检索也不注入。",
	rulesEmpty: "还没有行为律法。等整理层攒够重复出现的习惯,或直接在对话里说\"记住这个习惯\"。",
	rulesAdopt: "采纳",
	rulesIgnore: "忽略",
	rulesBusy: "处理中…",
	rulesPendingCount: "{n} 条待确认",
	rulesActiveCount: "{n} 条已生效",
	soulTitle: "SOUL(自我设定)",
	soulMaster: "启用 SOUL",
	soulMasterHint: "关掉=整层停用:不注入 SOUL，提议通道一并停用，soul_propose 工具也不再注册；文件保留，不影响自动召回记忆与其它常驻层",
	soulSelfEdit: "允许它提议修改",
	soulSelfEditDisabled: "总开关关闭时,提议一并停用",
	soulNoFile: "文件不存在",
	soulCharsUnit: "字符",
	soulTodayEdit: "今日提议",
	soulLastVersion: "最后一版",
	soulPreviewHint: "全文预览；每轮随系统提示注入",
	soulEdit: "编辑",
	soulRecentVersions: "最近 3 版",
	soulAllHistory: "全部历史",
	soulDiff: "diff",
	soulRollback: "回滚",
	soulEmptyBody: "还没有 SOUL。它是你自己的人格设定(性格、信条、口吻),跨会话、跨身份一致;agent 只能**提议**改写,你采纳才落笔,每个版本都会留痕。你可以现在写第一版,也可以留给它提。",
	soulCreate: "写第一版",
	soulFootHint: "SOUL 是人格设定,不是记忆:不进检索、不受遗忘机制处置。与系统人设、AGENTS.md、你当场的要求冲突时,一律以后者为准。",
	soulEditorTitle: "编辑：SOUL",
	soulEditorSub: "保存后会成为一个新版本（历史不删）。",
	soulCancel: "取消",
	soulSave: "保存修改",
	soulClose: "关闭",
	soulSaved: "已保存",
	soulProposals: "人格提议",
	soulProposalHint: "自我校准的候选：整篇来自 agent 或周回顾，采纳前先看双栏高亮；大改会多一道确认",
	soulProposalReplace: "整篇",
	soulProposalAppend: "追加",
	soulProposalView: "查看差异",
	soulProposalDiffTitle: "提议对比",
	soulProposalDiffHint: "左原版、右新版，高亮为改动；采纳 = 用这份提议整篇替换当前 SOUL（旧内容进版本历史，可回滚）。",
	soulProposalPrev: "原版",
	soulProposalNext: "新版",
	soulProposalAdoptHere: "采纳这份",
	soulBigChange: "大改",
	soulBigChangeHint: "改动字符 ≥ 当前长度的一半；采纳前会再确认一次。",
	soulBigChangeConfirm: "确认大改",
	soulConflictReplace: "你在生成这条提议后改过 SOUL。继续会用提议整篇覆盖手改内容(旧内容进版本历史,可回滚)。",
	soulConflictAppend: "你在生成这条提议后改过 SOUL。继续会把提议追加到当前 SOUL(不会覆盖手改)。",
	soulConflictCancel: "取消",
	soulConflictForce: "仍然采纳",
	soulDiffTooLong: "文本过长，不做字符级高亮，仅并排展示。",
	soulLineDiffTooLong: "版本较长（{before} → {after} 行，超过 {max} 行）：跳过逐行高亮，下方并排展示两版全文。",
	soulDiscardTitle: "有未保存的修改,关闭会丢失。",
	soulDiscardKeep: "继续编辑",
	soulDiscardDrop: "放弃修改并关闭",
	soulAdopt: "采纳",
	soulIgnore: "忽略",
	soulIgnoreTitle: "忽略这条提议",
	soulIgnoreHint: "可不填;填了它下次就知道差在哪",
	soulIgnoreConfirm: "确认忽略",
	soulIgnoreCancel: "取消",
	soulAdopted: "已采纳",
	soulIgnored: "已忽略",
	soulUnsaved: "未保存",
	soulConfirm: "回滚到这一版之前?当前内容会被写回旧版并新增一版,历史不删。",
	soulConfirmOk: "确认回滚",
	soulDiffTitle: "与当前版本对比",
	soulDiffHint: "回滚会写回这一版的旧内容并新增一版;旧版本永远保留,可再回滚回来。",
	soulUnpersisted: "存储未落盘,历史不可用",
	soulVersionCount: "历史版本",
	soulAuthorAgent: "agent",
	soulAuthorUser: "用户",
	soulAuthorExternal: "外部",
	// ── 文档页共用页内编辑模式(§5.1/§5.2)─────────────────────────────
	docStatusActive: "已生效",
	docSource: "来源",
	docCopyPath: "复制路径",
	docViewTitle: "当前内容",
	docRefreshKept: "已保留未保存修改，未重新读取文件（要读取磁盘版本请先保存或放弃）。",
	docReloadStale: "重新读取失败：{reason}。下方显示的是上次成功读取的内容。",
	docDiscardTitle: "有未保存修改，放弃并退出编辑？",
	docDiscardKeep: "继续编辑",
	docDiscardConfirm: "放弃修改",
	profileStatusEmpty: "未填写",
	profileEdit: "编辑",
	profileCreate: "开始填写",
	profileEmptyTitle: "还没有用户说明",
	profileEmptyHint: "手写关于你的偏好、习惯和长期约定；保存后会显示在这里，并从下一轮起每轮带入。自动整理不会写这里；它沉淀的长期笔记见「关于用户」。",
	profileEditorTitle: "编辑：用户说明",
	profileEditorLabel: "用户说明内容",
	profileEditorPlaceholder: "写下关于用户的事实、偏好与边界…",
	profileFootHint: "保存即写回来源文件；不生成版本历史，也不自动学习。",
	identityEdit: "编辑",
	identityEditorTitle: "编辑：身份卡",
	identityStatusEmpty: "未启用",
	identityGoConfig: "去配置身份卡",
	soulHint: "人格设定，不是记忆；每轮作为常驻段带入，只有你采纳的提议才会落笔。",
	soulDirty: "草稿未保存",
	soulReload: "重新读取",
	soulReloadBlocked: "有未保存修改；先保存或放弃再重新读取",
	soulUndo: "放弃修改",
	soulStatusOff: "已停用",
	soulReloadFailedAfterSave: "已保存；但重新读取 SOUL 失败：{reason}。当前显示的是刚保存的内容，点重试可重新读取。",
	soulHistoryTitle: "全部历史",
	soulHistorySub: "每一版都可查看差异或回滚；回滚会新增一版，旧版本不删除。",
	soulHistoryHint: "回滚会写回该版之前的旧内容并新增一版；历史只读留存。",
};

const en = {
	perPoll: "polled every {n}s",
	perInjected: "{n} chars injected this turn",
	perInjectionOff: "Injection off (content kept)",
	perMissingTitle: "User brief file not found",
	perMissing: "The configured file does not exist ({path}), so the user brief is treated as empty and nothing is injected. Check the path (~/… is supported), or save once to create the file.",
	perUnconfigured: "No user brief file configured",
	perGoConfig: "Open user brief file settings",
	perEditorPlaceholder: "Facts, preferences and boundaries about the user…",
	soulPreviewTitle: "Current version",
	soulEmptyTitle: "No SOUL yet",
	soulNoVersions: "No versions yet; the first save starts the history.",
	soulEditorPlaceholder: "Write the character sheet: temperament, convictions, voice…",
	profileTitle: "User brief",
	profileHint: "Your hand-written preferences, habits and standing agreements. Injected every turn; only you can edit it, and automatic curation never rewrites it.",
	profileSave: "Save changes",
	profileReload: "Reload file",
	profileUndo: "Discard changes",
	profileReloadBlocked: "Unsaved changes; save or discard before reloading",
	profileSaved: "Saved",
	profileDirty: "Unsaved draft",
	profileEmpty: "No user brief content yet.",
	profileNoFile: "No user brief file is configured (set profileFile under Config → User brief first).",
	profileChars: "chars",
	// ── Identity card (§17): names / identity facts on the agent side; hand-written, pinned every turn ──
	identityTitle: "Identity card",
	identityHint: "Names and identity facts for the AI assistant itself (name, nicknames, how it refers to itself) — not the user's names; pinned into every turn and not passed to subagents by default.",
	identityChars: "chars",
	identitySave: "Save changes",
	identityUndo: "Discard changes",
	identityReload: "Reload file",
	identityReloadBlocked: "Unsaved changes; save or discard before reloading",
	identitySaved: "Saved",
	identityDirty: "Unsaved draft",
	identityEmptyTitle: "The identity card is empty",
	identityEmptyBody: "Fill it once and it applies every turn: write down the AI assistant's own name, nicknames, or how it refers to itself — so it knows a nickname is meant for it. The user's names belong in the User brief.",
	identityCreate: "Start writing",
	identityEditorPlaceholder: "e.g. My name is Vector; friends call me “V”; I speak in the first person.",
	identityEditorLabel: "Identity card content",
	identitySaving: "Saving…",
	identityReloadFailedAfterSave: "Saved, but re-reading the file failed: {reason}. The content shown is what you just saved; use Retry to re-read it.",
	identityMissingTitle: "Identity card file not found",
	identityMissing: "The file identityFile points to does not exist ({path}). Check the path (~/… is supported), or save once to create the file.",
	identityFootHint: "Pinned into every turn; not passed to subagents by default (adjustable on the Config tab).",
	rulesTitle: "Behavior rules",
	rulesHint: "The curation layer proposes habits that recurred; a rule is injected every turn only after you adopt it (outside the per-turn memory budget). Ignoring archives it and stays auditable.",
	rulesPendingTitle: "Pending candidates",
	rulesPendingHint: "Adopting takes effect from the next turn; ignoring archives it.",
	rulesActiveTitle: "Active",
	rulesActiveHint: "These rules are injected every turn and are not searched; delete = archive, so they are neither searched nor injected.",
	rulesEmpty: "No behavior rules yet. The curation layer will propose one after a habit repeats, or say \"remember this habit\" in a conversation.",
	rulesAdopt: "Adopt",
	rulesIgnore: "Ignore",
	rulesBusy: "Working…",
	rulesPendingCount: "{n} pending",
	rulesActiveCount: "{n} active",
	soulTitle: "SOUL (self-setting)",
	soulMaster: "Enable SOUL",
	soulMasterHint: "Off stops the whole layer: SOUL is not injected, the proposal channel is off, and soul_propose is not registered; the file is kept and auto memory recall / other always-on layers are unaffected",
	soulSelfEdit: "Allow it to propose edits",
	soulSelfEditDisabled: "proposals are off while the master switch is off",
	soulNoFile: "file missing",
	soulCharsUnit: "chars",
	soulTodayEdit: "proposals today",
	soulLastVersion: "last version",
	soulPreviewHint: "Full preview; injected in full into every turn",
	soulEdit: "Edit",
	soulRecentVersions: "Recent 3 versions",
	soulAllHistory: "All history",
	soulDiff: "diff",
	soulRollback: "Roll back",
	soulEmptyBody: "No SOUL yet. It is your own character sheet (temperament, convictions, voice), identical across sessions and roles; the agent can only **propose** a rewrite, and it takes effect when you adopt it — every version is kept. Write the first version now, or let the agent propose one.",
	soulCreate: "Write the first version",
	soulFootHint: "SOUL is a character sheet, not memory: it is never retrieved and never expires. Where it conflicts with the system persona, AGENTS.md, or the user's in-conversation request, those always win.",
	soulEditorTitle: "Edit SOUL",
	soulEditorSub: "Saving creates a new version; history is never deleted.",
	soulCancel: "Cancel",
	soulSave: "Save changes",
	soulClose: "Close",
	soulSaved: "Saved",
	soulProposals: "Persona proposals",
	soulProposalHint: "Candidates for self-correction: full text from the agent or the weekly review; review the two-column highlight first; big changes need a second confirmation",
	soulProposalReplace: "full",
	soulProposalAppend: "append",
	soulProposalView: "View diff",
	soulProposalDiffTitle: "Proposal diff",
	soulProposalDiffHint: "Original on the left, new version on the right; highlights are changes. Adopting replaces the whole SOUL (the old content stays in history and can be rolled back).",
	soulProposalPrev: "Original",
	soulProposalNext: "New",
	soulProposalAdoptHere: "Adopt this",
	soulBigChange: "big change",
	soulBigChangeHint: "Changed characters ≥ half of the current length; you will confirm once more before adopting.",
	soulBigChangeConfirm: "Confirm big change",
	soulConflictReplace: "SOUL changed after this proposal was generated. Continuing replaces your hand edits with the proposal (the old content stays in history and can be rolled back).",
	soulConflictAppend: "SOUL changed after this proposal was generated. Continuing appends the proposal to the current SOUL without overwriting your hand edits.",
	soulConflictCancel: "Cancel",
	soulConflictForce: "Adopt anyway",
	soulDiffTooLong: "Text too long for character-level highlighting; showing both versions side by side.",
	soulLineDiffTooLong: "Version too long ({before} → {after} lines, over the {max}-line diff threshold): line-by-line highlighting is skipped; both full versions are shown side by side below.",
	soulDiscardTitle: "You have unsaved changes; closing will discard them.",
	soulDiscardKeep: "Keep editing",
	soulDiscardDrop: "Discard and close",
	soulAdopt: "Adopt",
	soulIgnore: "Ignore",
	soulIgnoreTitle: "Ignore this proposal",
	soulIgnoreHint: "Optional; tells the agent what was off next time",
	soulIgnoreConfirm: "Confirm ignore",
	soulIgnoreCancel: "Cancel",
	soulAdopted: "Adopted",
	soulIgnored: "Ignored",
	soulUnsaved: "unsaved",
	soulConfirm: "Roll back to before this version? The current content is rewritten to the older one and a new version is added; nothing is deleted.",
	soulConfirmOk: "Confirm rollback",
	soulDiffTitle: "Against the current version",
	soulDiffHint: "A rollback writes the older content back and adds a new version; older versions stay, so you can roll forward again.",
	soulUnpersisted: "Storage is not persisted; history unavailable",
	soulVersionCount: "Versions",
	soulAuthorAgent: "agent",
	soulAuthorUser: "user",
	soulAuthorExternal: "external",
	// ── Shared in-page document editor (wireframes §5.1/§5.2)──────
	docStatusActive: "Active",
	docSource: "Source",
	docCopyPath: "Copy path",
	docViewTitle: "Current content",
	docRefreshKept: "Unsaved changes kept; the file was not re-read (save or discard first to read the disk version).",
	docReloadStale: "Reload failed: {reason}. Below is the last successfully read content.",
	docDiscardTitle: "You have unsaved changes. Discard them and leave editing?",
	docDiscardKeep: "Keep editing",
	docDiscardConfirm: "Discard changes",
	profileStatusEmpty: "Not filled in",
	profileEdit: "Edit",
	profileCreate: "Start writing",
	profileEmptyTitle: "No user brief yet",
	profileEmptyHint: "Write down your preferences, habits and standing agreements by hand. Once saved, they show here and are injected every turn from the next one. Automatic curation never writes here; see About you for the long-term notes it maintains.",
	profileEditorTitle: "Edit: User brief",
	profileEditorLabel: "User brief content",
	profileEditorPlaceholder: "Facts, preferences and boundaries about the user…",
	profileFootHint: "Saving writes back to the source file; no version history is kept and nothing is learned automatically.",
	identityEdit: "Edit",
	identityEditorTitle: "Edit: Identity card",
	identityStatusEmpty: "Not enabled",
	identityGoConfig: "Open identity card settings",
	soulHint: "A character sheet, not memory: injected every turn as a standing section; only proposals you adopt are written.",
	soulDirty: "Unsaved draft",
	soulReload: "Reload file",
	soulReloadBlocked: "Unsaved changes; save or discard before reloading",
	soulUndo: "Discard changes",
	soulStatusOff: "Disabled",
	soulReloadFailedAfterSave: "Saved, but re-reading SOUL failed: {reason}. The content shown is what you just saved; use Retry to re-read it.",
	soulHistoryTitle: "All history",
	soulHistorySub: "View the diff of any version or roll back; a rollback adds a new version and old versions are never deleted.",
	soulHistoryHint: "A rollback restores the content before that version as a new version; history is kept read-only.",
};
		exps["zh"] = zh;
		exps["en"] = en;
		return exps;
	})();
		//#endregion
		//#region lib/client/i18n/rules.js
	var mod_i18n_rules_js = (function () {
		var exps = {};
/** 行为律法页 §18 新增文案（独立片段，避免与 persona 词典冲突）。 */
const zh = {
	rulesBudgetTitle: "常驻预算",
	rulesBudgetMeta: "已用 {used} / {limit} 字 · 常驻 {resident} 条 · 生效 {active} 条",
	rulesBudgetOk: "所有生效律法都在常驻预算内，每轮随系统提示注入。",
	rulesBudgetOverflow: "{n} 条生效律法超出预算，当前不会注入；可归档暂不使用的律法后让其余生效。",
	rulesResident: "每轮常驻",
	rulesNotResident: "生效但未注入（超出预算）",
	rulesInjectionOff: "已生效但注入关闭",
	rulesInjectionOffMeta: "常驻注入已关闭 · 生效 {active} 条",
	rulesBudgetDisabled: "行为律法的常驻注入已在配置里关闭：当前一条也不会注入，规则记录、候选/采纳/归档和本页管理照常。需要时到「配置 → 常驻人格与规矩」重新打开。",
	rulesStatusCandidate: "候选 · 尚未生效",
	rulesStatusActive: "已生效",
	rulesStatusArchived: "已归档",
	rulesPendingEmpty: "没有待确认的候选。",
	rulesActiveEmpty: "还没有生效的律法。",
	rulesActiveSectionHint: "只有采纳过的律法才会每轮全局常驻；它们不参与检索，也不占单轮记忆预算。",
	rulesArchivedTitle: "已归档",
	rulesArchivedHint: "已归档的律法不参与常驻注入。展开后可重新作为候选；再次采纳才会生效。",
	rulesArchivedShow: "展开已归档（{n}）",
	rulesArchivedHide: "收起已归档",
	rulesArchivedEmpty: "没有已归档的律法。",
	rulesRestore: "重新作为候选",
	rulesArchive: "归档",
	rulesArchiveConfirm: "确认归档",
	rulesArchiveConfirmHint: "归档后不再每轮注入；不会删除记录，可在已归档里重新作为候选。",
	rulesAdoptedNotice: "已采纳；下一轮开始每轮常驻注入（受常驻预算约束）。",
	rulesAdoptedDisabledNotice: "已采纳；行为律法常驻注入当前关闭，打开后下一轮开始生效。",
	rulesIgnoredNotice: "已忽略并归档；记录没有删除，可在已归档里重新作为候选。",
	rulesArchivedNotice: "已归档，不再每轮注入；需要时可在已归档里重新作为候选。",
	rulesRestoredNotice: "已恢复为候选，尚未生效；请再次点「采纳」才会注入。",
	rulesPendingSectionHint: "整理层从重复出现的习惯里提出的候选；采纳才生效，忽略只会归档。",
	rulesDismissNotice: "知道了",
};

const en = {
	rulesBudgetTitle: "Always-on budget",
	rulesBudgetMeta: "{used} / {limit} chars used · {resident} resident · {active} active",
	rulesBudgetOk: "Every active rule fits the always-on budget and is injected with the system prompt each turn.",
	rulesBudgetOverflow: "{n} active rule(s) exceed the budget and are not injected right now; archive rules you do not need so the rest can take effect.",
	rulesResident: "Injected every turn",
	rulesNotResident: "Active but not injected (over budget)",
	rulesInjectionOff: "Active but injection off",
	rulesInjectionOffMeta: "Always-on injection off · {active} active",
	rulesBudgetDisabled: "Always-on behavior rule injection is turned off in Config: no rules are injected right now. Rule records, candidates/adoption/archiving and this page keep working. Turn it back on under Config → Always-on persona & rules when needed.",
	rulesStatusCandidate: "Candidate · not active yet",
	rulesStatusActive: "Active",
	rulesStatusArchived: "Archived",
	rulesPendingEmpty: "No candidates await your decision.",
	rulesActiveEmpty: "No active rules yet.",
	rulesActiveSectionHint: "Only adopted rules are injected globally every turn; they are not searched and do not use the per-turn memory budget.",
	rulesArchivedTitle: "Archived",
	rulesArchivedHint: "Archived rules are not injected. Expand to restore one as a candidate; it only takes effect after you adopt it again.",
	rulesArchivedShow: "Show archived ({n})",
	rulesArchivedHide: "Hide archived",
	rulesArchivedEmpty: "No archived rules.",
	rulesRestore: "Restore as candidate",
	rulesArchive: "Archive",
	rulesArchiveConfirm: "Confirm archive",
	rulesArchiveConfirmHint: "Archiving stops the per-turn injection; the record is kept and can be restored as a candidate.",
	rulesAdoptedNotice: "Adopted; it will be injected every turn starting next turn (subject to the always-on budget).",
	rulesAdoptedDisabledNotice: "Adopted; always-on rule injection is currently off. It takes effect from the next turn after you turn injection back on.",
	rulesIgnoredNotice: "Ignored and archived; the record is kept and can be restored as a candidate.",
	rulesArchivedNotice: "Archived and no longer injected; restore it as a candidate when needed.",
	rulesRestoredNotice: "Restored as a candidate, not active yet. Click Adopt again to inject it.",
	rulesPendingSectionHint: "Candidates proposed from recurring habits; only adoption activates one, ignoring only archives it.",
	rulesDismissNotice: "Dismiss",
};
		exps["zh"] = zh;
		exps["en"] = en;
		return exps;
	})();
		//#endregion
		//#region lib/client/i18n/about.js
	var mod_i18n_about_js = (function () {
		var exps = {};
/**
 * 【关于用户】页签词典:自动整理沉淀的全局主题笔记(只读展示 + 归档/恢复/彻底隐藏)。
 * 与手写的「用户说明」(persona 片段)分开:这里展示的是自动维护的长期笔记。
 */
const zh = {
	aboutTitle: "关于用户",
	aboutHint: "整理层从非隐私工作区的对话里自动沉淀的长期笔记:只收关于你本人、不限项目的稳定偏好与事实。手写的「用户说明」在另一页;自动整理不写也不改它。",
	aboutEmpty: "还没有关于你的长期笔记",
	aboutEmptyHint: "在非隐私工作区里聊到关于你自己的稳定偏好或事实后,整理层会在这里沉淀跨项目的长期笔记。",
	aboutStatusActive: "生效中",
	aboutStatusArchived: "已归档",
	aboutScopeGlobal: "全局",
	aboutUntitled: "（无标题）",
	aboutRevision: "第 {n} 版",
	aboutUpdatedAt: "更新于 {time}",
	aboutScopeLabel: "范围",
	aboutSourceWorkspace: "来源工作区：{name}",
	aboutSourceBranches: "来源分支：{names}",
	aboutSourceCaptures: "来源纪要：{ids}",
	aboutArchive: "归档",
	aboutRestore: "恢复",
	aboutHide: "彻底隐藏",
	aboutHideConfirmHint: "彻底隐藏后不会再出现在列表里,也不能恢复;引用同一来源纪要的笔记也会一起隐藏。",
	aboutHideConfirm: "确认隐藏",
	aboutBusy: "处理中…",
	aboutArchivedNotice: "已归档,可在列表里恢复。",
	aboutRestoredNotice: "已恢复。",
	aboutHiddenNotice: "已彻底隐藏。",
	aboutDismissNotice: "知道了",
	aboutActionFailed: "操作失败：{reason}",
	aboutStale: "列表刷新失败:{reason}。下面是上次读到的内容。",
	aboutLoadError: "笔记列表读取失败:{reason}",
	aboutFootHint: "这些笔记由整理层维护,可在本页归档、恢复或彻底隐藏;每条都保留来源纪要与版本号,更新时整篇替换为当前结论。",
};

const en = {
	aboutTitle: "About you",
	aboutHint: "Long-term notes the curation layer maintains from non-private workspace conversations: stable facts and preferences about you that apply across projects. Your hand-written User brief lives on its own tab; automatic curation never writes or edits it.",
	aboutEmpty: "No long-term notes about you yet",
	aboutEmptyHint: "Once you mention stable preferences or facts about yourself in a non-private workspace, the curation layer will keep cross-project long-term notes here.",
	aboutStatusActive: "Active",
	aboutStatusArchived: "Archived",
	aboutScopeGlobal: "Global",
	aboutUntitled: "(Untitled)",
	aboutRevision: "v{n}",
	aboutUpdatedAt: "Updated {time}",
	aboutScopeLabel: "Scope",
	aboutSourceWorkspace: "Source workspace: {name}",
	aboutSourceBranches: "Source branches: {names}",
	aboutSourceCaptures: "Source captures: {ids}",
	aboutArchive: "Archive",
	aboutRestore: "Restore",
	aboutHide: "Hide permanently",
	aboutHideConfirmHint: "Hiding permanently removes this note from the list for good and it cannot be restored; notes that share its source captures are hidden too.",
	aboutHideConfirm: "Confirm hide",
	aboutBusy: "Working…",
	aboutArchivedNotice: "Archived; you can restore it from the list.",
	aboutRestoredNotice: "Restored.",
	aboutHiddenNotice: "Hidden permanently.",
	aboutDismissNotice: "Dismiss",
	aboutActionFailed: "Action failed: {reason}",
	aboutStale: "Refresh failed: {reason}. Showing the previously loaded notes.",
	aboutLoadError: "Failed to load notes: {reason}",
	aboutFootHint: "These notes are maintained by the curation layer; archive, restore or hide them permanently here. Each keeps its source captures and revision, and updates replace the whole note with the current conclusion.",
};
		exps["zh"] = zh;
		exps["en"] = en;
		return exps;
	})();
		//#endregion
		//#region lib/client/locale.js
	var mod_locale_js = (function () {
		var exps = {};
		var zhBase = mod_i18n_base_js["zh"];
		var enBase = mod_i18n_base_js["en"];
		var zhOverview = mod_i18n_overview_js["zh"];
		var enOverview = mod_i18n_overview_js["en"];
		var zhMemories = mod_i18n_memories_js["zh"];
		var enMemories = mod_i18n_memories_js["en"];
		var zhRecall = mod_i18n_recall_js["zh"];
		var enRecall = mod_i18n_recall_js["en"];
		var zhConfig = mod_i18n_config_js["zh"];
		var enConfig = mod_i18n_config_js["en"];
		var zhPersona = mod_i18n_persona_js["zh"];
		var enPersona = mod_i18n_persona_js["en"];
		var zhRules = mod_i18n_rules_js["zh"];
		var enRules = mod_i18n_rules_js["en"];
		var zhAbout = mod_i18n_about_js["zh"];
		var enAbout = mod_i18n_about_js["en"];
/**
 * 词典聚合入口:面板各自维护 `i18n/<panel>.js`,这里合并成宿主 `locale.register` 要的
 * `{ zh, en }`。合并顺序(后者覆盖前者):base(共享词)→ 各面板。
 *
 * 同名 key 由 `test/client-locale.test.mjs` 守着(base 与面板、面板与面板之间不允许无声覆盖)。
 * (v1.15 集成阶段已删除过渡期的 `i18n/legacy.js`:画像/SOUL 仍用的旧键已原样迁入 persona 片段。)
 */

const zh = {
	...zhBase,
	...zhOverview,
	...zhMemories,
	...zhRecall,
	...zhConfig,
	...zhPersona,
	...zhRules,
	...zhAbout,
};

const en = {
	...enBase,
	...enOverview,
	...enMemories,
	...enRecall,
	...enConfig,
	...enPersona,
	...enRules,
	...enAbout,
};
		exps["zh"] = zh;
		exps["en"] = en;
		return exps;
	})();
		//#endregion
		//#region lib/client/runtime.js
	var mod_runtime_js = (function () {
		var exps = {};
/**
 * 共享运行时与共享小组件。React 由模块加载器的 require 注入(浏览器半没有可按 ESM
 * 引的 react)。
 *
 * ## 为什么是 `react` 这一个稳定对象,而不是 `export let h`
 *
 * 曾用过 `export let h` + `initRuntime(React)` 的写法——在 ESM 下靠 live binding 成立,
 * 但本插件的浏览器半要经 `tools/build-client.mjs` 打成单文件 bundle(宿主
 * `dsh-client-modules` 直接 `readFileSync` 那个文件,不做编译),打包器若把导入做成
 * **求值期快照**,`h` 就会是 `undefined`,渲染时炸成 `h is not a function`(实测踩过)。
 *
 * 与其让打包器去复刻跨模块 live binding,不如把可变状态收进**一个对象**:
 * 对象引用是常量,属性读取天然是"当下"的值——打包器只需保证导入绑定是常量即可。
 */
const react = {
	h: undefined,
	useState: undefined,
	useEffect: undefined,
	useCallback: undefined,
	useSyncExternalStore: undefined,
};

function initRuntime(React) {
	react.h = React.createElement;
	react.useState = React.useState;
	react.useEffect = React.useEffect;
	react.useCallback = React.useCallback;
	react.useSyncExternalStore = React.useSyncExternalStore;
}

/**
 * 设置 namespace。0.2.0 里它不再由插件登记,而是**本插件的 profile entry id**
 * ——设置服务按 entry id 寻址(`ctx.configForms.get(entryId)`),`cordis.patch.yml`
 * 里插入的就是 `id: neural-mind`,两边必须是同一个字符串。
 */
const NS = "neural-mind";
const API_PATH = "/neural-mind/api";

// ── 界面语言(数字缩写等"语言级"约定的唯一来源)────────────────────────────

/**
 * 当前界面语言(BCP 47;空串 = 还没同步,按中文处理)。
 *
 * 为什么收在模块级、而不是逐层传 prop:数字缩写(中文 万/亿、英文 K/M)和量级阈值
 * 属于**语言**,不属于某一张卡片的 props;宿主切换语言会让整页重新渲染,页面根
 * (`lib/client/index.js` 的 `MemoryPageRoot`)在每次渲染前把 `locale.getLocale().active`
 * 同步到这里,格式化函数读同一处——不把"判语言"复制到每个面板。
 */
let uiLocale = "";
function setRuntimeLocale(localeId) {
	uiLocale = typeof localeId === "string" ? localeId : "";
}
/** 英文界面判定:en / en-US / en_US 都算(宿主 BCP 47 标签两种分隔符都可能出现)。 */
function isEnglishLocale() {
	return /^en(?:[-_]|$)/i.test(uiLocale);
}

// ── /neural-mind/api ─────────────────────────────────────────────────────────

async function api(action, payload) {
	// 声明动作只用于让服务端识别三层常驻设定的保存请求并放开请求体大小上限;
	// 服务端仍以实际 JSON 里的 action 分发,并校验两者一致。
	const headers = { "content-type": "application/json", "x-neural-mind-client": "1", "x-neural-mind-action": String(action ?? "") };
	const res = await fetch(API_PATH, {
		method: "POST",
		headers,
		body: JSON.stringify({ action, ...(payload ?? {}) }),
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok || body.ok !== true) {
		const error = new Error(body.error || ("HTTP " + res.status));
		// 保留业务失败响应体:例如立即整理失败会以 ok:false + status:'failed'|'model-unavailable' 返回,
		// 页面需要据此展示真实原因,而不是只剩 "HTTP 200"。
		error.body = body;
		// 保留结构化错误码:例如 SOUL 采纳的 soul-conflict 需要页面弹二次确认,而不是只显示一行错误。
		if (typeof body.code === "string" && body.code !== "") error.code = body.code;
		// 部分成功(内存已改、落盘失败)用显式布尔/错误码表达,前端不再匹配中文后缀。
		if (typeof body.persisted === "boolean") error.persisted = body.persisted;
		throw error;
	}
	return body;
}

const pathOf = (key) => key.split(".");
const getPath = (obj, path) => path.reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);

/** 字段当前值 ↔ 编辑文本 的双向换算。 */
function toText(kind, value) {
	if (kind === "lines") return Array.isArray(value) ? value.join("\n") : "";
	if (kind === "dict") {
		return value && typeof value === "object"
			? Object.entries(value).map(([k, v]) => k + "=" + v).join("\n")
			: "";
	}
	return value === undefined || value === null ? "" : String(value);
}
function fromText(kind, text) {
	if (kind === "lines") return text.split("\n").map((s) => s.trim()).filter((s) => s !== "");
	if (kind === "dict") {
		const out = {};
		for (const line of text.split("\n")) {
			const at = line.indexOf("=");
			if (at <= 0) continue;
			const k = line.slice(0, at).trim();
			const v = line.slice(at + 1).trim();
			if (k !== "" && (v === "summary" || v === "head")) out[k] = v;
		}
		return out;
	}
	return text;
}

/** 草稿态输入:本地编辑,失焦/回车提交;外部值变化时回写。 */
function DraftInput({ value, onCommit, textarea, type, placeholder }) {
	const { h, useState, useEffect } = react;
	const [draft, setDraft] = useState(value);
	const [dirty, setDirty] = useState(false);
	useEffect(() => { if (!dirty) setDraft(value); }, [value, dirty]);
	const commit = () => {
		if (draft !== value) onCommit(draft);
		setDirty(false);
	};
	const props = {
		className: "mem-input",
		value: draft,
		placeholder,
		onChange: (e) => { setDraft(e.target.value); setDirty(true); },
		onBlur: commit,
		onKeyDown: (e) => { if (!textarea && e.key === "Enter") commit(); },
	};
	return textarea ? h("textarea", props) : h("input", { ...props, type: type ?? "text" });
}

/**
 * 带反馈的设置写入。
 *
 * 0.1.6 走 `ctx.settingsScope(ns).mutate(ops)`;0.2.0 换成 `ctx.configForms.get(entryId)`,
 * 拿到的是官方 ConfigFormController:`getSnapshot()` / `subscribe()` 读快照,
 * `set/unset/mutate(ops, expectedRevision)` 写。
 *
 * 写入判据**只认 `mutate` 的 boolean**(旧版那条"revision 没动也算失败"的栅栏本轮删掉了):
 *  (1) 官方控制器的 false 已覆盖所有真失败——`!response.ok` 时它自己 `recover()` 后返回 false,
 *      `persistence === "memory"`(非 loopback 页面)与 disposed 时直接 false;
 *  (2) revision 由**内容**决定(宿主 describe 的 `raw = JSON.stringify([fiber.uid, schema.toJSON(),
 *      entry.options.config])`,只有 raw 变了才 +1),所以**幂等写入会被宿主接受而 revision 不动**——
 *      数字框敲 `05`(当前值 5)、lines 域加个空行,旧判据都会假弹"写入失败"而值其实是对的。
 *      文本层那道 `draft !== value` 挡不住:归一化后相等、原文不等。
 *
 * 不传 `expectedRevision`:官方缺省取"队列执行那一刻的快照 revision",我们是失焦即提交
 * (不是暂存式编辑器),取最新才对;传编辑前读到的旧值反而会假冲突。
 *
 * ops 形状不变:仍是 `[{ op: "set" | "unset", path: string[], value? }]`——官方
 * `set(field, value)` 内部就是 `mutate([{ op:'set', path:[field], value }])`,
 * 而本插件的语义检索字段是嵌套路径(`semanticSearch.baseUrl`),所以直接走
 * `mutate` 的通用路径,和官方单个 set 是同一根线。
 */
function useSettingsWriter(form, t) {
	const { useState, useCallback } = react;
	const [error, setError] = useState("");
	const mutate = useCallback((ops) => {
		if (form == null) {
			setError(t("configUnavailable"));
			return Promise.resolve(false);
		}
		return Promise.resolve()
			.then(() => form.mutate(ops))
			.then((accepted) => {
				// 成败判据只认 `mutate` 的 boolean,并且**必须把它交还给调用方**:
				// 旧实现 `.then(accepted => setError(...))` 返回的是 setError 的 undefined,
				// 面板 `accepted !== false` 恒真——宿主拒绝了写入,界面照样提示"已填入"。
				// true = 宿主已接受;false = 拒绝 / 只读 / 内存态;异常 = 写入通道炸了。
				const saved = accepted !== false;
				setError(saved ? "" : t("configWriteFailed"));
				return saved;
			})
			.catch((e) => {
				setError(String(e.message ?? e));
				return false;
			});
	}, [form, t]);
	return { error, mutate };
}

// ── v1.15 记忆控制台的共享小工具 ──────────────────────────────────────────

/** class 名拼接:过滤 falsy。 */
function cx(...names) {
	return names.filter((name) => name !== undefined && name !== null && name !== false && name !== "").join(" ");
}

/** ISO 时间 → "YYYY-MM-DD HH:mm";无效值原样返回。 */
function fmtDateTime(value) {
	const at = parseIso(value);
	return at === null ? (value === undefined || value === null ? "—" : String(value)) : `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())} ${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
}

/** ISO 时间 → "MM-DD HH:mm"(列表行用)。 */
function fmtShortTime(value) {
	const at = parseIso(value);
	return at === null ? "—" : `${pad2(at.getMonth() + 1)}-${pad2(at.getDate())} ${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
}

/**
 * 面向人的本地时间(§18 G-08):当天只给时分;当年给月日+时分;跨年补年份。
 * `nowMs` 只给测试注入固定时钟;无效值仍返回 "—",不猜时间。
 */
function fmtWhen(value, nowMs = Date.now()) {
	const at = parseIso(value);
	if (at === null) return "—";
	const now = new Date(nowMs);
	const hm = `${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
	if (at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate()) return hm;
	const md = `${pad2(at.getMonth() + 1)}-${pad2(at.getDate())} ${hm}`;
	if (at.getFullYear() === now.getFullYear()) return md;
	return `${at.getFullYear()}-${md}`;
}

/** 完整本地时间,用于详情/工具提示(带年份与秒)。 */
function fmtFullTime(value) {
	const at = parseIso(value);
	if (at === null) return "—";
	return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())} ${pad2(at.getHours())}:${pad2(at.getMinutes())}:${pad2(at.getSeconds())}`;
}

/** ISO 时间 → "MM-DD HH:mm:ss"(fmtShortTime 的秒级版;审计行用,完整值仍放 title)。 */
function fmtShortTimeSec(value) {
	const at = parseIso(value);
	if (at === null) return "—";
	return `${pad2(at.getMonth() + 1)}-${pad2(at.getDate())} ${pad2(at.getHours())}:${pad2(at.getMinutes())}:${pad2(at.getSeconds())}`;
}

/** ISO 时间 → "HH:mm:ss"(注入日志用)。 */
function fmtClock(value) {
	const at = parseIso(value);
	return at === null ? "—" : `${pad2(at.getHours())}:${pad2(at.getMinutes())}:${pad2(at.getSeconds())}`;
}

/**
 * 相对时间(措辞与单位**全部走词典**):`t` 由调用方传入,和面板其它文案用同一条词典;
 * `nowMs` 只给测试注入固定时钟。坏值仍返回 "—"(不猜一个时间)。
 */
function fmtAgo(value, t, nowMs = Date.now()) {
	const at = parseIso(value);
	if (at === null) return "—";
	const tr = typeof t === "function" ? t : (key) => key;
	const diff = Math.max(0, nowMs - at.getTime());
	const minutes = Math.floor(diff / 60_000);
	if (minutes < 1) return tr("commonJustNow");
	if (minutes < 60) return tr("commonMinutesAgo", { n: minutes });
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return tr("commonHoursAgo", { n: hours });
	const days = Math.floor(hours / 24);
	if (days < 7) return tr("commonDaysAgo", { n: days });
	return fmtWhen(value, nowMs);
}

/**
 * 计数缩写:中文按 万 / 亿,英文按 K / M。
 *
 * 量级阈值随语言变(中文 10 000 进一位,英文 1 000 进一位),所以"按哪种语言缩写"的
 * 判断只在这里做一次,由 `isEnglishLocale()`(页面根同步的界面语言)决定;
 * 调用方不需要也不应该自己判语言。保留一位小数,末尾 `.0` 去掉(`12K` 而不是 `12.0K`)。
 */
function fmtCount(value) {
	const n = Number(value);
	if (!Number.isFinite(n)) return "—";
	const abs = Math.abs(n);
	const short = (divisor, unit) => `${(n / divisor).toFixed(1).replace(/\.0$/, "")}${unit}`;
	if (isEnglishLocale()) {
		if (abs >= 1_000_000) return short(1_000_000, "M");
		if (abs >= 1_000) return short(1_000, "K");
		return String(n);
	}
	if (abs >= 100_000_000) return short(100_000_000, "亿");
	if (abs >= 10_000) return short(10_000, "万");
	return String(n);
}

function pad2(n) {
	return String(n).padStart(2, "0");
}

function parseIso(value) {
	if (typeof value !== "string" || value === "") return null;
	const at = new Date(value);
	return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * 读一个 `/neural-mind/api` action 的状态容器:`{ data, error, loading, reload }`。
 *
 * 面板的常规姿势(与旧卡片手写 requestSeq 等价,但收敛到一处):
 *   const ov = useApi("overview", null, [refreshKey]);
 * `payload` 用 JSON 序列化参与依赖比较(对象字面量每次渲染都是新引用,不能直接进 deps)。
 * 卸载时自增内部序号,晚到的响应被丢弃(不 setState)。
 */
function useApi(action, payload, deps = []) {
	const { useState, useEffect, useCallback } = react;
	const [state, setState] = useState({ data: null, error: "", loading: true });
	const [seq] = useState(() => ({ n: 0 }));
	const payloadKey = JSON.stringify(payload ?? null);
	const run = useCallback(() => {
		const mine = ++seq.n;
		setState((prev) => ({ data: prev.data, error: "", loading: true }));
		api(action, payload ?? undefined)
			.then((data) => {
				if (mine !== seq.n) return;
				setState({ data, error: "", loading: false });
			})
			.catch((error) => {
				if (mine !== seq.n) return;
				setState({ data: null, error: String(error?.message ?? error), loading: false });
			});
	}, [action, payloadKey, ...deps]);
	useEffect(() => {
		run();
		return () => { seq.n += 1; };
	}, [run]);
	return { data: state.data, error: state.error, loading: state.loading, reload: run };
}

/** 复制到剪贴板;不可用时抛错,由调用方给失败提示。 */
async function copyText(text) {
	const value = String(text ?? "");
	if (typeof navigator === "undefined" || navigator.clipboard?.writeText === undefined) {
		throw new Error("clipboard unavailable");
	}
	await navigator.clipboard.writeText(value);
}
		exps["react"] = react;
		exps["initRuntime"] = initRuntime;
		exps["NS"] = NS;
		exps["API_PATH"] = API_PATH;
		exps["setRuntimeLocale"] = setRuntimeLocale;
		exps["isEnglishLocale"] = isEnglishLocale;
		exps["api"] = api;
		exps["pathOf"] = pathOf;
		exps["getPath"] = getPath;
		exps["toText"] = toText;
		exps["fromText"] = fromText;
		exps["DraftInput"] = DraftInput;
		exps["useSettingsWriter"] = useSettingsWriter;
		exps["cx"] = cx;
		exps["fmtDateTime"] = fmtDateTime;
		exps["fmtShortTime"] = fmtShortTime;
		exps["fmtWhen"] = fmtWhen;
		exps["fmtFullTime"] = fmtFullTime;
		exps["fmtShortTimeSec"] = fmtShortTimeSec;
		exps["fmtClock"] = fmtClock;
		exps["fmtAgo"] = fmtAgo;
		exps["fmtCount"] = fmtCount;
		exps["useApi"] = useApi;
		exps["copyText"] = copyText;
		return exps;
	})();
		//#endregion
		//#region lib/client/components.js
	var mod_components_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var cx = mod_runtime_js["cx"];
/**
 * v1.15 记忆控制台共享原子组件。
 *
 * **用法约定(重要)**:本插件的迷你 hooks 渲染器(测试/预览)不会把 JSX 的"第三参数
 * children"挂到 props 上,所以**组合组件的内容必须显式放进 props**:
 *
 *   h(Card, { title: t("ovTitle"), children: [ ... ] })
 *
 * 而不是 `h(Card, { title }, [ ... ])`。DOM 元素(`div`/`span` 等)仍可正常用第三参数。
 * 所有组件都是纯函数,不调用 hooks(状态由面板自己管)。
 *
 * 图标一律内联 SVG + currentColor:不 require 宿主 `dsh-client-ui-primitives`
 * (官方纪律:插件自带控件,只共享主题令牌),也不引入图标库。
 */

// ── 图标 ─────────────────────────────────────────────────────────────────

const ICON_PATHS = {
	overview: [
		["rect", { x: "2.5", y: "2.5", width: "4.6", height: "4.6", rx: "1.1" }],
		["rect", { x: "8.9", y: "2.5", width: "4.6", height: "4.6", rx: "1.1" }],
		["rect", { x: "2.5", y: "8.9", width: "4.6", height: "4.6", rx: "1.1" }],
		["rect", { x: "8.9", y: "8.9", width: "4.6", height: "4.6", rx: "1.1" }],
	],
	memories: [
		["path", { d: "M2.5 5.4 8 2.6l5.5 2.8L8 8.2 2.5 5.4Z" }],
		["path", { d: "M2.5 8.4 8 11.2l5.5-2.8" }],
		["path", { d: "M2.5 11.2 8 14l5.5-2.8" }],
	],
	recall: [
		["circle", { cx: "7", cy: "7", r: "4.3" }],
		["path", { d: "m10.4 10.4 3.1 3.1" }],
		["path", { d: "M5.1 7.2h3.8M7 5.3v3.8" }],
	],
	config: [
		["path", { d: "M2.5 4.2h11M2.5 8h11M2.5 11.8h11" }],
		["circle", { cx: "6", cy: "4.2", r: "1.4", fill: "currentColor", stroke: "none" }],
		["circle", { cx: "10.4", cy: "8", r: "1.4", fill: "currentColor", stroke: "none" }],
		["circle", { cx: "5.4", cy: "11.8", r: "1.4", fill: "currentColor", stroke: "none" }],
	],
	profile: [
		["circle", { cx: "8", cy: "5.4", r: "2.7" }],
		["path", { d: "M2.8 13.4c.7-2.5 2.8-3.9 5.2-3.9s4.5 1.4 5.2 3.9" }],
	],
	// 关于用户:带人物与条目的卡片(自动整理沉淀的全局长期笔记)。
	about: [
		["rect", { x: "2.4", y: "3", width: "11.2", height: "10", rx: "1.8" }],
		["circle", { cx: "6", cy: "6.9", r: "1.3" }],
		["path", { d: "M4.1 10.4c.4-1.1 1-1.6 1.9-1.6s1.5.5 1.9 1.6" }],
		["path", { d: "M9.6 6.2h2.2M9.6 8.8h2.2" }],
	],
	soul: [
		["path", { d: "M8 13.4 3.3 8.8a2.9 2.9 0 0 1 4.1-4.1L8 5.2l.6-.5a2.9 2.9 0 0 1 4.1 4.1L8 13.4Z" }],
	],
	// 身份卡(§17):证件卡 = 卡框 + 圆形头像 + 右侧两行信息。
	identity: [
		["rect", { x: "2.2", y: "3.2", width: "11.6", height: "9.6", rx: "1.6" }],
		["circle", { cx: "5.9", cy: "7.1", r: "1.5" }],
		["path", { d: "M3.7 11.6c.4-1.3 1.2-2 2.2-2s1.8.7 2.2 2" }],
		["path", { d: "M9.6 6.4h3M9.6 9.1h3" }],
	],
	// 行为律法(§16.10.2):一条条列出来的准则,左侧点表示生效。
	rules: [
		["path", { d: "M5.8 4.2h7M5.8 8h7M5.8 11.8h7" }],
		["path", { d: "M3 4.2h.01M3 8h.01M3 11.8h.01" }],
	],
	audit: [
		["rect", { x: "3.2", y: "2.6", width: "9.6", height: "10.8", rx: "1.4" }],
		["path", { d: "M5.8 5.8h4.4M5.8 8.2h4.4M5.8 10.6h2.8" }],
	],
	refresh: [
		["path", { d: "M13.2 8a5.2 5.2 0 1 1-1.6-3.8" }],
		["path", { d: "M13.4 2.8v3.2h-3.2" }],
	],
	search: [
		["circle", { cx: "7", cy: "7", r: "4.2" }],
		["path", { d: "m10.2 10.2 3.3 3.3" }],
	],
	close: [["path", { d: "m4 4 8 8M12 4l-8 8" }]],
	check: [["path", { d: "m3.2 8.4 3.1 3.1 6.5-7" }]],
	warn: [
		["path", { d: "M8 2.8 14 13H2L8 2.8Z" }],
		["path", { d: "M8 6.4v3.1" }],
		["circle", { cx: "8", cy: "11.5", r: ".7", fill: "currentColor", stroke: "none" }],
	],
	info: [
		["circle", { cx: "8", cy: "8", r: "5.6" }],
		["path", { d: "M8 7.2v4" }],
		["circle", { cx: "8", cy: "4.9", r: ".7", fill: "currentColor", stroke: "none" }],
	],
	chevron: [["path", { d: "m6 3.5 4.5 4.5L6 12.5" }]],
	copy: [
		["rect", { x: "5.2", y: "5.2", width: "8", height: "8", rx: "1.2" }],
		["path", { d: "M10.8 5.2V3.8a1.2 1.2 0 0 0-1.2-1.2H3.8a1.2 1.2 0 0 0-1.2 1.2v5.8a1.2 1.2 0 0 0 1.2 1.2h1.4" }],
	],
	database: [
		["ellipse", { cx: "8", cy: "4.1", rx: "5.2", ry: "1.9" }],
		["path", { d: "M2.8 4.1v7.8c0 1 2.3 1.9 5.2 1.9s5.2-.9 5.2-1.9V4.1" }],
		["path", { d: "M2.8 8c0 1 2.3 1.9 5.2 1.9s5.2-.9 5.2-1.9" }],
	],
	vector: [
		["circle", { cx: "4", cy: "11.6", r: "1.5" }],
		["circle", { cx: "8", cy: "4.4", r: "1.5" }],
		["circle", { cx: "12.4", cy: "10.6", r: "1.5" }],
		["path", { d: "m5.1 10.5 2.3-4.4M9.1 5.1l2.6 4.2M5.4 11.4l5.8-.6" }],
	],
	clock: [
		["circle", { cx: "8", cy: "8", r: "5.6" }],
		["path", { d: "M8 4.8V8l2.3 1.5" }],
	],
	spark: [["path", { d: "M8 2.4 9.3 6l3.6 1.3-3.6 1.3L8 12.2 6.7 8.6 3.1 7.3 6.7 6 8 2.4Z" }]],
	plus: [["path", { d: "M8 3.2v9.6M3.2 8h9.6" }]],
};

function Icon({ name, size = 16, className }) {
	const { h } = react;
	const parts = ICON_PATHS[name] ?? ICON_PATHS.info;
	const px = typeof size === "number" ? size : 16;
	return h("svg", {
		width: px,
		height: px,
		viewBox: "0 0 16 16",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: 1.35,
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true",
		focusable: "false",
		className: cx("mem-icon", className),
	}, parts.map(([tag, attrs], index) => h(tag, { key: index, ...attrs })));
}

// ── 容器与版式 ────────────────────────────────────────────────────────────

function Card({ title, sub, actions, children, className }) {
	const { h } = react;
	const body = Array.isArray(children) ? children : (children === undefined ? [] : [children]);
	const head = title === undefined && actions === undefined
		? null
		: h("div", { className: "mem-card-head", key: "head" }, [
			h("div", { className: "mem-card-heading", key: "heading" }, [
				title === undefined ? null : h("h2", { className: "mem-card-title", key: "title" }, title),
				sub === undefined || sub === null || sub === "" ? null : h("div", { className: "mem-card-sub", key: "sub" }, sub),
			]),
			actions === undefined || actions === null ? null
				: h("div", { className: "mem-card-actions", key: "actions" }, Array.isArray(actions) ? actions : [actions]),
		]);
	return h("section", { className: cx("mem-card", className) }, head === null ? body : [head, ...body]);
}

function StatGrid({ children }) {
	const { h } = react;
	return h("div", { className: "mem-stat-grid" }, Array.isArray(children) ? children : [children]);
}

function Stat({ label, value, sub, tone, hint }) {
	const { h } = react;
	return h("div", { className: cx("mem-stat", tone === undefined ? null : "mem-stat-" + tone), title: hint ?? undefined }, [
		h("div", { className: "mem-stat-label", key: "label" }, label),
		h("div", { className: "mem-stat-value", key: "value" }, value === undefined || value === null ? "—" : value),
		sub === undefined || sub === null || sub === "" ? null : h("div", { className: "mem-stat-sub", key: "sub" }, sub),
	]);
}

function Toolbar({ children }) {
	const { h } = react;
	return h("div", { className: "mem-toolbar" }, Array.isArray(children) ? children : [children]);
}

function Section({ title, hint, count, actions, open = true, onToggle, children }) {
	const { h } = react;
	const body = Array.isArray(children) ? children : (children === undefined ? [] : [children]);
	const toggle = onToggle ?? (() => {});
	const head = h("div", { className: "mem-section-head", key: "head" }, [
		h("span", {
			key: "title",
			role: "button",
			tabIndex: 0,
			"aria-expanded": open,
			className: "mem-section-title",
			onClick: toggle,
			onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } },
		}, [
			h(Icon, { key: "chev", name: "chevron", size: 12, className: "mem-section-chev" }),
			h("span", { key: "text" }, title),
			count === undefined ? null : h("span", { className: "mem-section-count", key: "count" }, count),
		]),
		hint === undefined ? null : h("span", { className: "mem-section-hint", key: "hint" }, hint),
		actions === undefined || actions === null ? null
			: h("span", { className: "mem-section-actions", key: "actions" }, Array.isArray(actions) ? actions : [actions]),
	]);
	return h("div", { className: cx("mem-section", open ? "mem-section-open" : null) }, [
		head,
		open ? h("div", { className: "mem-section-body", key: "body" }, body) : null,
	]);
}

function Bar({ value, max = 1, tone }) {
	const { h } = react;
	const total = Number(max) > 0 ? Number(max) : 1;
	const ratio = Math.max(0, Math.min(1, (Number(value) || 0) / total));
	return h("div", { className: cx("mem-bar", tone === undefined ? null : "mem-bar-" + tone) }, [
		h("div", { className: "mem-bar-fill", key: "fill", style: { width: Math.round(ratio * 1000) / 10 + "%" } }),
	]);
}

// ── 徽章 / 横幅 / 空态 / 骨架 ─────────────────────────────────────────────

function Chip({ tone = "muted", dot = true, children, title }) {
	const { h } = react;
	return h("span", {
		className: cx("mem-chip", "mem-chip-" + tone),
		title: title ?? undefined,
		"data-tone": tone,
	}, [
		dot ? h("span", { className: "mem-chip-dot", key: "dot", "aria-hidden": "true" }) : null,
		children === undefined || children === null ? null : h("span", { className: "mem-chip-text", key: "text" }, children),
	]);
}

function Badge({ tone = "muted", children, title }) {
	const { h } = react;
	return h("span", { className: cx("mem-badge", "mem-badge-" + tone), title: title ?? undefined }, children);
}

function Banner({ tone = "info", title, children, action }) {
	const { h } = react;
	const icon = tone === "ok" ? "check" : tone === "error" ? "warn" : tone === "warn" ? "warn" : "info";
	return h("div", { className: cx("mem-banner", "mem-banner-" + tone), role: tone === "error" ? "alert" : "status" }, [
		h(Icon, { key: "icon", name: icon, size: 15 }),
		h("div", { className: "mem-banner-main", key: "main" }, [
			title === undefined ? null : h("div", { className: "mem-banner-title", key: "title" }, title),
			children === undefined || children === null ? null : h("div", { className: "mem-banner-text", key: "text" }, children),
		]),
		action === undefined || action === null ? null : h("div", { className: "mem-banner-action", key: "action" }, action),
	]);
}

function Empty({ title, hint, action }) {
	const { h } = react;
	return h("div", { className: "mem-empty" }, [
		h(Icon, { key: "icon", name: "memories", size: 28, className: "mem-empty-icon" }),
		h("div", { className: "mem-empty-title", key: "title" }, title),
		hint === undefined || hint === null || hint === "" ? null : h("div", { className: "mem-empty-hint", key: "hint" }, hint),
		action === undefined || action === null ? null : h("div", { className: "mem-empty-action", key: "action" }, action),
	]);
}

function Skeleton({ lines = 3 }) {
	const { h } = react;
	const rows = [];
	for (let i = 0; i < Math.max(1, lines); i += 1) {
		rows.push(h("div", { className: "mem-skeleton-line", key: i, style: { width: 92 - (i % 3) * 16 + "%" } }));
	}
	return h("div", { className: "mem-skeleton", "aria-hidden": "true" }, rows);
}

/**
 * 搜索框。清除按钮的无障碍名称与输入框标签分开传:按钮文案是 ×,读屏需要
 * "清除"这类动词(`commonClear`),而不是输入框的"搜索…"占位文案。
 */
function SearchBox({ value, onChange, onClear, placeholder, label, clearLabel }) {
	const { h } = react;
	return h("div", { className: "mem-search" }, [
		h(Icon, { key: "icon", name: "search", size: 14, className: "mem-search-icon" }),
		h("input", {
			key: "input",
			className: "mem-search-input",
			value,
			placeholder,
			"aria-label": label ?? placeholder,
			onChange: (e) => onChange(e.target.value),
		}),
		value === "" || value === undefined || value === null ? null : h("button", {
			key: "clear",
			type: "button",
			className: "mem-search-clear",
			"aria-label": clearLabel ?? "clear",
			onClick: () => (onClear ?? onChange)(""),
		}, "×"),
	]);
}
		exps["Icon"] = Icon;
		exps["Card"] = Card;
		exps["StatGrid"] = StatGrid;
		exps["Stat"] = Stat;
		exps["Toolbar"] = Toolbar;
		exps["Section"] = Section;
		exps["Bar"] = Bar;
		exps["Chip"] = Chip;
		exps["Badge"] = Badge;
		exps["Banner"] = Banner;
		exps["Empty"] = Empty;
		exps["Skeleton"] = Skeleton;
		exps["SearchBox"] = SearchBox;
		return exps;
	})();
		//#endregion
		//#region lib/client/store.js
	var mod_store_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var api = mod_runtime_js["api"];
/**
 * 控制台共享数据层(§18)。
 *
 * 只做三件事:保存一份总览、把总览分发给页头/总览/各页面、在写操作成功后推进相关域的 revision。
 * 页面按 revision 重取自己的数据;外壳不再用 props 传裸 overview 快照,也不需要各面板
 * 手工刷新徽标。保留旧数据:刷新失败只标错误,不把已有看板清空。
 *
 * 每个 MemoryPage 实例各建一份 store(不放在模块级),测试/热重建/多面板互不串数据。
 */

const DOMAINS = ["memories", "notes", "rules", "soul", "profile", "identity", "audit", "recall", "config", "hot", "topics", "overview"];

function emptyRevisions() {
	return Object.fromEntries(DOMAINS.map((name) => [name, 0]));
}

function createConsoleStore() {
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
function useConsoleStore(store) {
	const { useSyncExternalStore } = react;
	return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
		exps["createConsoleStore"] = createConsoleStore;
		exps["useConsoleStore"] = useConsoleStore;
		return exps;
	})();
		//#endregion
		//#region lib/client/overview-health.js
	var mod_overview_health_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var fmtCount = mod_runtime_js["fmtCount"];
		var fmtShortTime = mod_runtime_js["fmtShortTime"];
		var Banner = mod_components_js["Banner"];
		var Card = mod_components_js["Card"];
		var Chip = mod_components_js["Chip"];
/**
 * 总览面板的共享健康状态与注入原因文案(自 overview-card.js 拆出,行为不变)。
 *
 * 这里放纯判定与纯展示:模式/跳过原因的文案映射、数字与短名格式化、健康自检条目
 * (healthItems)、顶部健康摘要行(HealthSummaryLine)与自检明细卡(HealthCard)。
 * 注入行(InjectionRow,留在 overview-card.js)也共用这里的 `num` / `reasonText` 等。
 *
 * 数据仍由外壳统一下发的 `overview` 提供;本模块不发请求、不读写状态。
 */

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
function vectorState(embedding) {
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
const MODE_META = {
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

function num(value) {
	const n = Number(value);
	return Number.isFinite(n) ? n : 0;
}

/** 会话 id 只留前 10 个字符:同一轮对话够区分,又不撑破一行。 */
function shortId(value) {
	const text = String(value ?? "");
	return text.length > 12 ? text.slice(0, 10) + "…" : text;
}

/** 质量分量展示:两位小数;缺失/脏值显示占位,不编造 0。 */
function fmtScore(value) {
	const n = Number(value);
	return Number.isFinite(n) ? n.toFixed(2) : "—";
}

/** 工作区标签取路径末段(完整路径放 title 悬停)。 */
function shortWorkspace(value) {
	const text = String(value ?? "").trim();
	if (text === "") return "—";
	const parts = text.split(/[\\/]+/).filter((part) => part !== "");
	const base = parts.length > 0 ? parts[parts.length - 1] : text;
	return base.length > 18 ? base.slice(0, 17) + "…" : base;
}

function reasonText(t, reason) {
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
function HealthSummaryLine({ t, items }) {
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
function healthItems({ t, data, form }) {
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
function HealthCard({ t, items, flush }) {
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
		exps["vectorState"] = vectorState;
		exps["MODE_META"] = MODE_META;
		exps["num"] = num;
		exps["shortId"] = shortId;
		exps["fmtScore"] = fmtScore;
		exps["shortWorkspace"] = shortWorkspace;
		exps["reasonText"] = reasonText;
		exps["HealthSummaryLine"] = HealthSummaryLine;
		exps["healthItems"] = healthItems;
		exps["HealthCard"] = HealthCard;
		return exps;
	})();
		//#endregion
		//#region lib/client/overview-card.js
	var mod_overview_card_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var api = mod_runtime_js["api"];
		var fmtCount = mod_runtime_js["fmtCount"];
		var fmtWhen = mod_runtime_js["fmtWhen"];
		var fmtFullTime = mod_runtime_js["fmtFullTime"];
		var Card = mod_components_js["Card"];
		var Stat = mod_components_js["Stat"];
		var StatGrid = mod_components_js["StatGrid"];
		var Badge = mod_components_js["Badge"];
		var Banner = mod_components_js["Banner"];
		var Empty = mod_components_js["Empty"];
		var Skeleton = mod_components_js["Skeleton"];
		var Bar = mod_components_js["Bar"];
		var Icon = mod_components_js["Icon"];
		var MODE_META = mod_overview_health_js["MODE_META"];
		var num = mod_overview_health_js["num"];
		var shortId = mod_overview_health_js["shortId"];
		var fmtScore = mod_overview_health_js["fmtScore"];
		var shortWorkspace = mod_overview_health_js["shortWorkspace"];
		var reasonText = mod_overview_health_js["reasonText"];
		var healthItems = mod_overview_health_js["healthItems"];
		var vectorState = mod_overview_health_js["vectorState"];
		var useConsoleStore = mod_store_js["useConsoleStore"];
/**
 * 总览(§18)：从运维仪表盘改成工作台。
 *
 * 信息顺序：异常 → 需要你决定 → 最近入库 → 最近召回 → 运行详情(默认折叠)。
 * 总览数据来自共享 store；写操作成功后刷新由 store 统一调度。健康判定只复用
 * overview-health.js 一份，不在总览里再造一套阈值。
 */

const RECENT_LIMIT = 5;
const EXCERPT_MAX = 160;

function asList(value) {
	return Array.isArray(value) ? value : [];
}

function truncateExcerpt(text) {
	const value = typeof text === "string" ? text : "";
	return value.length > EXCERPT_MAX ? value.slice(0, EXCERPT_MAX) + "…" : value;
}

/** 记忆池体积是序列化估算(不含向量),用 1024 进制显示,和磁盘占用分开叫。 */
function fmtBytesEstimate(bytes) {
	const value = Number(bytes);
	if (!Number.isFinite(value) || value <= 0) return "0 B";
	if (value < 1024) return Math.round(value) + " B";
	if (value < 1024 * 1024) return (value / 1024).toFixed(value < 10 * 1024 ? 1 : 0) + " KB";
	if (value < 1024 * 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + " MB";
	return (value / (1024 * 1024 * 1024)).toFixed(2) + " GB";
}

// ── 手动维护:立即整理 / 立即归并(两步确认,保持原语义)────────────────────

function FlushNowControl({ t }) {
	const { h, useState } = react;
	const [stage, setStage] = useState("idle");
	const [feedback, setFeedback] = useState(null);

	const run = () => {
		setStage("busy");
		setFeedback(null);
		api("flushNow")
			.then((result) => {
				const status = result?.status;
				if (status === "scheduled") {
					setFeedback({ tone: "ok", text: t("ovFlushScheduled", { n: num(result.sessions) }) });
				} else if (status === "throttled") {
					const ms = num(result.retryInMs);
					const seconds = ms > 0 ? Math.max(1, Math.ceil(ms / 1000)) : 60;
					setFeedback({ tone: "info", text: t("ovFlushThrottled", { s: seconds }) });
				} else if (status === "empty") {
					setFeedback({ tone: "info", text: t("ovFlushEmpty") });
				} else {
					setFeedback({ tone: "warn", text: t("ovFlushUnavailable") });
				}
			})
			.catch((error) => {
				setFeedback({ tone: "error", text: t("ovFlushFailed", { reason: String(error?.message ?? error) }) });
			})
			.finally(() => setStage("idle"));
	};

	if (stage === "confirm") {
		return h("div", { className: "ov-flush", "data-flush-stage": "confirm" }, [
			h("span", { key: "hint", className: "ov-flush-hint" }, t("ovFlushConfirmHint")),
			h("button", {
				key: "ok", type: "button", className: "mem-btn mem-btn-sm mem-btn-primary",
				"data-action": "flush-now-confirm", onClick: run,
			}, t("ovFlushConfirm")),
			h("button", {
				key: "cancel", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "flush-now-cancel", onClick: () => setStage("idle"),
			}, t("commonCancel")),
		]);
	}

	return h("div", { className: "ov-flush", "data-flush-stage": stage }, [
		h("button", {
			key: "trigger", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "flush-now", disabled: stage === "busy",
			title: t("ovFlushNowHint"),
			onClick: () => { setFeedback(null); setStage("confirm"); },
		}, [
			h(Icon, { key: "icon", name: "refresh", size: 13 }),
			h("span", { key: "label" }, stage === "busy" ? t("ovFlushBusy") : t("ovFlushNow")),
		]),
		feedback === null ? null : h("span", {
			key: "feedback", className: "ov-flush-feedback",
			"data-tone": feedback.tone, role: "status",
		}, feedback.text),
	]);
}

function CurateNowControl({ t }) {
	const { h, useState } = react;
	const [stage, setStage] = useState("idle");
	const [feedback, setFeedback] = useState(null);

	const run = () => {
		setStage("busy");
		setFeedback(null);
		api("curateNow")
			.then((result) => {
				const status = result?.status;
				const reason = typeof result?.reason === "string" && result.reason.trim() !== "" ? result.reason : "";
				if (status === "scheduled") {
					setFeedback({ tone: "ok", text: t("ovCurateScheduled") });
				} else if (status === "running") {
					setFeedback({ tone: "info", text: t("ovCurateRunning") });
				} else if (status === "throttled") {
					const ms = num(result.retryInMs);
					const seconds = ms > 0 ? Math.max(1, Math.ceil(ms / 1000)) : 60;
					setFeedback({ tone: "info", text: t("ovCurateThrottled", { s: seconds }) });
				} else if (status === "applied") {
					setFeedback({ tone: "ok", text: t("ovCurateApplied", {
						processed: num(result.processed), notes: num(result.notes), archived: num(result.archived),
					}) });
				} else if (status === "noop") {
					setFeedback({ tone: "info", text: t("ovCurateNoop") });
				} else if (status === "empty") {
					setFeedback({ tone: "info", text: t("ovCurateEmpty") });
				} else if (status === "disabled" || reason === "curation-disabled") {
					setFeedback({ tone: "warn", text: t("ovCurateDisabled") });
				} else if (status === "failed") {
					setFeedback({ tone: "error", text: t("ovCurateFailed", { reason: reason === "" ? t("commonUnknown") : reason }) });
				} else if (status === "model-unavailable") {
					setFeedback({ tone: "error", text: t("ovCurateModelUnavailable", { reason: reason === "" ? t("commonUnknown") : reason }) });
				} else if (status === "hidden-ranges-blocked") {
					setFeedback({ tone: "warn", text: t("ovCurateHiddenRanges", { reason: reason === "" ? t("commonUnknown") : reason }) });
				} else if (status === "abandoned" || status === "disposed") {
					setFeedback({ tone: "info", text: t("ovCurateAbandoned") });
				} else if (status === "unavailable") {
					setFeedback({ tone: "warn", text: t("ovCurateUnavailable") });
				} else if (reason !== "") {
					setFeedback({ tone: "error", text: t("ovCurateFailed", { reason }) });
				} else {
					setFeedback({ tone: "warn", text: t("ovCurateUnavailable") });
				}
			})
			.catch((error) => {
				const body = error?.body !== null && typeof error?.body === "object" ? error.body : {};
				const status = typeof body.status === "string" ? body.status : "";
				const reason = typeof body.reason === "string" && body.reason.trim() !== "" ? body.reason.trim() : "";
				const rawMessage = typeof error?.message === "string" ? error.message.trim() : "";
				const safeMessage = rawMessage !== "" && !/^HTTP\s+\d+$/i.test(rawMessage) ? rawMessage : "";
				const rawBodyError = typeof body.error === "string" ? body.error.trim() : "";
				const bodyError = rawBodyError !== "" && !/^HTTP\s+\d+$/i.test(rawBodyError) ? rawBodyError : "";
				const reasonOr = (fallback) => {
					if (reason !== "" && !/^curation-/.test(reason)) return reason;
					if (bodyError !== "") return bodyError;
					if (safeMessage !== "") return safeMessage;
					return fallback === "unknown" ? t("commonUnknown") : t(fallback);
				};
				if (status === "disabled" || reason === "curation-disabled") {
					setFeedback({ tone: "warn", text: t("ovCurateDisabled") });
				} else if (status === "failed") {
					setFeedback({ tone: "error", text: t("ovCurateFailed", { reason: reasonOr("unknown") }) });
				} else if (status === "model-unavailable") {
					setFeedback({ tone: "error", text: t("ovCurateModelUnavailable", { reason: reasonOr("unknown") }) });
				} else if (status === "hidden-ranges-blocked") {
					setFeedback({ tone: "warn", text: t("ovCurateHiddenRanges", { reason: reasonOr("unknown") }) });
				} else if (status === "abandoned" || status === "disposed") {
					setFeedback({ tone: "info", text: t("ovCurateAbandoned") });
				} else if (status === "unavailable" || status === "") {
					if (reason === "curation-unwired") {
						setFeedback({ tone: "warn", text: t("ovCurateUnavailable") });
					} else if (reason === "curation-error" || bodyError !== "") {
						// 后端内部异常:只展示稳定可读提示,绝不把 "HTTP 200" 或内部细节带到用户面前。
						setFeedback({ tone: "error", text: t("ovCurateUnfinished") });
					} else if (safeMessage !== "") {
						setFeedback({ tone: "error", text: t("ovCurateFailed", { reason: safeMessage }) });
					} else {
						setFeedback({ tone: "warn", text: t("ovCurateUnavailable") });
					}
				} else {
					setFeedback({ tone: "error", text: t("ovCurateFailed", { reason: reasonOr("unknown") }) });
				}
			})
			.finally(() => setStage("idle"));
	};

	if (stage === "confirm") {
		return h("div", { className: "ov-flush", "data-curate-stage": "confirm" }, [
			h("span", { key: "hint", className: "ov-flush-hint" }, t("ovCurateConfirmHint")),
			h("button", {
				key: "ok", type: "button", className: "mem-btn mem-btn-sm mem-btn-primary",
				"data-action": "curate-now-confirm", onClick: run,
			}, t("ovCurateConfirm")),
			h("button", {
				key: "cancel", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "curate-now-cancel", onClick: () => setStage("idle"),
			}, t("commonCancel")),
		]);
	}

	return h("div", { className: "ov-flush", "data-curate-stage": stage }, [
		h("button", {
			key: "trigger", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "curate-now", disabled: stage === "busy",
			title: t("ovCurateNowHint"),
			onClick: () => { setFeedback(null); setStage("confirm"); },
		}, [
			h(Icon, { key: "icon", name: "spark", size: 13 }),
			h("span", { key: "label" }, stage === "busy" ? t("ovCurateBusy") : t("ovCurateNow")),
		]),
		feedback === null ? null : h("span", {
			key: "feedback", className: "ov-flush-feedback",
			"data-tone": feedback.tone, role: "status",
		}, feedback.text),
	]);
}

// ── 最近召回 + 有用/没用标注 ──────────────────────────────────────────────

const NOT_SAVED_SUFFIX = "(磁盘写入失败,重启后会丢失)";
const isNotSavedMessage = (message) => typeof message === "string" && message.includes(NOT_SAVED_SUFFIX);

function isNotPersistedError(error) {
	return error?.persisted === false || error?.code === "feedback-not-persisted" || isNotSavedMessage(String(error?.message ?? ""));
}

function feedbackStats(value) {
	if (value === null || typeof value !== "object") return null;
	const useful = num(value.useful);
	const useless = num(value.useless);
	const totalRaw = Number(value.total);
	const total = Number.isFinite(totalRaw) && totalRaw >= 0 ? totalRaw : useful + useless;
	const accuracyRaw = Number(value.accuracy);
	const accuracy = Number.isFinite(accuracyRaw) ? accuracyRaw : (total > 0 ? useful / total : 0);
	return { useful, useless, total, accuracy };
}

function accuracyText(stats) {
	const total = num(stats?.total);
	const accuracy = Number(stats?.accuracy);
	if (total <= 0 || !Number.isFinite(accuracy)) return "—";
	return Math.round(Math.max(0, Math.min(1, accuracy)) * 100) + "%";
}

function pickVerdict(value) {
	return value === "useful" || value === "useless" ? value : null;
}

function deltaStats(previous, before, after) {
	const base = previous ?? { useful: 0, useless: 0, total: 0, accuracy: 0 };
	const useful = Math.max(0, num(base.useful) + (after === "useful" ? 1 : 0) - (before === "useful" ? 1 : 0));
	const useless = Math.max(0, num(base.useless) + (after === "useless" ? 1 : 0) - (before === "useless" ? 1 : 0));
	const total = useful + useless;
	return { useful, useless, total, accuracy: total > 0 ? useful / total : 0 };
}

function rowKeyOf(entry, index = 0) {
	if (typeof entry?.key === "string" && entry.key !== "") return entry.key;
	const ts = entry?.ts;
	return typeof ts === "string" && ts !== "" ? ts : "row#" + String(index);
}

function voteKeyOf(entry, item) {
	return String(entry?.ts ?? "") + "::" + String(item?.id ?? "");
}

function FeedbackBar({ t, stats, notice, onClear }) {
	const { h, useState } = react;
	const [stage, setStage] = useState("idle");
	const [error, setError] = useState("");
	const total = num(stats?.total);
	const busy = stage === "busy";

	const run = () => {
		setStage("busy");
		setError("");
		Promise.resolve()
			.then(() => onClear())
			.then(() => setStage("idle"))
			.catch((e) => { setError(String(e?.message ?? e)); setStage("idle"); });
	};

	const parts = [
		h("span", { key: "accuracy", className: "ov-inj-fb-item" }, [
			h("span", { key: "label", className: "ov-inj-fb-label" }, t("ovFbAccuracy")),
			h("span", { key: "value", className: "ov-inj-fb-value mem-num", title: t("ovFbAccuracyHint") }, accuracyText(stats)),
		]),
		h("span", { key: "total", className: "ov-inj-fb-item" }, [
			h("span", { key: "label", className: "ov-inj-fb-label" }, t("ovFbTotal")),
			h("span", { key: "value", className: "ov-inj-fb-value mem-num" }, fmtCount(total)),
		]),
		h("span", { key: "breakdown", className: "ov-inj-fb-sub mem-num" }, total > 0
			? t("ovFbBreakdown", { u: num(stats?.useful), x: num(stats?.useless) })
			: t("ovFbEmpty")),
	];
	if (notice !== null && notice !== undefined) {
		parts.push(h("span", { key: "notice", className: "ov-inj-fb-note", "data-tone": notice.tone, role: "status" }, notice.text));
	}
	if (error !== "") {
		parts.push(h("span", { key: "error", className: "ov-inj-fb-note", "data-tone": "error", role: "alert" }, t("ovFbClearFailed", { reason: error })));
	}
	if (stage === "confirm" || busy) {
		parts.push(h("span", { key: "actions", className: "ov-inj-fb-actions" }, [
			h("span", { key: "hint", className: "ov-inj-fb-hint" }, t("ovFbClearConfirmHint")),
			h("button", {
				key: "confirm", type: "button", className: "mem-btn mem-btn-sm mem-btn-danger",
				"data-action": "clear-feedback-confirm", disabled: busy, onClick: run,
			}, busy ? t("ovFbClearing") : t("ovFbClearConfirm")),
			h("button", {
				key: "cancel", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "clear-feedback-cancel", disabled: busy,
				onClick: () => { setError(""); setStage("idle"); },
			}, t("commonCancel")),
		]));
	} else {
		parts.push(h("span", { key: "actions", className: "ov-inj-fb-actions" }, h("button", {
			key: "clear", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "clear-feedback", disabled: total === 0,
			onClick: () => { setError(""); setStage("confirm"); },
		}, t("ovFbClear"))));
	}
	return h("div", { key: "feedback", className: "ov-inj-feedback" }, parts);
}

function InjectionRow({ t, entry, open, onToggle, voteSummary }) {
	const { h } = react;
	const meta = MODE_META[entry.mode];
	const modeLabel = meta === undefined ? String(entry.mode ?? "—") : meta.label(t);
	const toggle = () => { if (typeof onToggle === "function") onToggle(); };
	const parts = [
		h("span", { key: "chev", className: "ov-inj-chev" + (open === true ? " ov-inj-chev-open" : ""), "aria-hidden": "true" }, h(Icon, { name: "chevron", size: 12 })),
		h("span", { key: "time", className: "ov-inj-time mem-num", title: fmtFullTime(entry.ts) }, fmtWhen(entry.ts)),
		h(Badge, { key: "mode", tone: meta === undefined ? "muted" : meta.tone, children: modeLabel }),
	];
	if (entry.reason !== undefined && entry.reason !== null && entry.reason !== "") {
		parts.push(h("span", { key: "reason", className: "ov-inj-reason" }, reasonText(t, entry.reason)));
	}
	parts.push(h("span", { key: "meta", className: "ov-inj-meta mem-num" }, [
		t("ovInjectRecords", { n: fmtCount(num(entry.records)) }), " · ", t("ovInjectChars", { n: fmtCount(num(entry.chars)) }),
	]));
	const quality = entry.quality;
	if (quality !== undefined && quality !== null) {
		parts.push(h("span", { key: "quality", className: "ov-inj-meta mem-num", title: t("ovInjectQualityHint") },
			t("ovInjectQuality", { r: fmtScore(quality.rAvg), c: fmtScore(quality.cAvg) })));
		if (num(quality.lowTrust) > 0) parts.push(h("span", { key: "lowtrust", className: "ov-inj-reason mem-num" }, t("ovInjectLowTrust", { n: num(quality.lowTrust) })));
	}
	if (voteSummary !== null && voteSummary !== undefined && voteSummary !== "") {
		parts.push(h("span", { key: "votes", className: "ov-inj-votes mem-num" }, voteSummary));
	}
	if (entry.workspaceLabel !== undefined && entry.workspaceLabel !== null && entry.workspaceLabel !== "") {
		parts.push(h("span", { key: "workspace", className: "ov-inj-scope", title: String(entry.workspaceLabel) }, shortWorkspace(entry.workspaceLabel)));
	}
	if (entry.sessionId !== undefined && entry.sessionId !== null && entry.sessionId !== "") {
		parts.push(h("span", { key: "session", className: "ov-inj-session mem-mono", title: String(entry.sessionId) }, shortId(entry.sessionId)));
	}
	return h("div", {
		className: "ov-inj-row",
		"data-mode": entry.mode === undefined || entry.mode === null ? "unknown" : String(entry.mode),
		"data-open": open === true ? "true" : "false",
		"data-ts": typeof entry.ts === "string" && entry.ts !== "" ? entry.ts : undefined,
		role: "button", tabIndex: 0, "aria-expanded": open === true,
		title: open === true ? t("ovInjectCollapse") : t("ovInjectExpand"),
		onClick: toggle,
		onKeyDown: (event) => {
			if (event?.key === "Enter" || event?.key === " ") { event.preventDefault?.(); toggle(); }
		},
	}, parts);
}

function InjectionCard({ t, data }) {
	const { h, useState, useEffect } = react;
	const injection = data.injection ?? {};
	const persistedRows = asList(injection.recent).slice(0, RECENT_LIMIT);
	const [detail, setDetail] = useState({ status: "idle", rows: null, feedback: null, error: "" });
	const [openKey, setOpenKey] = useState(null);
	const [overrides, setOverrides] = useState({});
	const [vote, setVote] = useState({ key: "", busy: false, error: "", notSaved: "" });
	const [notice, setNotice] = useState(null);
	const [seq] = useState(() => ({ n: 0 }));
	useEffect(() => () => { seq.n += 1; }, []);

	const load = () => {
		const mine = ++seq.n;
		setDetail((prev) => ({ ...prev, status: "loading", error: "" }));
		api("injections", { limit: RECENT_LIMIT })
			.then((result) => {
				if (mine !== seq.n) return;
				const fresh = asList(result?.rows).slice(0, RECENT_LIMIT);
				setDetail({
					status: "ready",
					rows: fresh.length > 0 ? fresh : null,
					feedback: feedbackStats(result?.feedback),
					error: "",
				});
			})
			.catch((error) => {
				if (mine !== seq.n) return;
				setDetail((prev) => ({ ...prev, status: "error", error: String(error?.message ?? error) }));
			});
	};

	const toggleRow = (key) => {
		const opening = openKey !== key;
		setOpenKey(opening ? key : null);
		if (opening && detail.status === "idle") load();
	};

	const rows = (detail.rows !== null && detail.rows.length > 0 ? detail.rows : persistedRows).slice(0, RECENT_LIMIT);
	const effectiveItems = (entry) => asList(entry.items).map((item) => {
		const key = voteKeyOf(entry, item);
		return Object.hasOwn(overrides, key) ? { ...item, verdict: overrides[key] } : item;
	});
	const derivedFeedback = (() => {
		let useful = 0;
		let useless = 0;
		const seen = new Set();
		for (const entry of [...rows, ...(detail.rows ?? []), ...persistedRows]) {
			for (const item of asList(entry.items)) {
				const key = voteKeyOf(entry, item);
				if (seen.has(key)) continue;
				seen.add(key);
				const verdict = Object.hasOwn(overrides, key) ? overrides[key] : pickVerdict(item.verdict);
				if (verdict === "useful") useful += 1;
				else if (verdict === "useless") useless += 1;
			}
		}
		const total = useful + useless;
		return { useful, useless, total, accuracy: total > 0 ? useful / total : 0 };
	})();
	const currentFeedback = detail.feedback ?? (derivedFeedback.total > 0 ? derivedFeedback : null);

	const annotate = (entry, item, target, key) => {
		const ts = typeof entry.ts === "string" ? entry.ts : "";
		const recordId = item?.id;
		if (ts === "" || recordId === undefined || recordId === null) return;
		const before = pickVerdict(item?.verdict);
		const next = before === target ? null : target;
		setVote({ key, busy: true, error: "", notSaved: "" });
		setNotice(null);
		api("annotateInjection", { ts, recordId, verdict: next })
			.then((result) => {
				const notSaved = result?.persisted === false;
				const stats = feedbackStats(result?.stats) ?? deltaStats(currentFeedback, before, next);
				setOverrides((prev) => ({ ...prev, [voteKeyOf(entry, item)]: next }));
				setDetail((prev) => ({ ...prev, feedback: stats }));
				setVote({ key: notSaved ? key : "", busy: false, error: "", notSaved: notSaved ? (result?.warning || t("ovInjNotSaved")) : "" });
			})
			.catch((error) => {
				const reason = String(error?.message ?? error);
				if (!isNotPersistedError(error)) {
					setVote({ key, busy: false, error: reason, notSaved: "" });
					return;
				}
				setOverrides((prev) => ({ ...prev, [voteKeyOf(entry, item)]: next }));
				setDetail((prev) => ({ ...prev, feedback: deltaStats(currentFeedback, before, next) }));
				setVote({ key, busy: false, error: "", notSaved: reason });
			});
	};

	const applyCleared = (noticeValue) => {
		setVote({ key: "", busy: false, error: "", notSaved: "" });
		// 后端清空后旧行自身仍可能带 verdict；用显式 null 覆盖全部已知键，
		// 让按钮、票数摘要与派生统计同时归零，而不是回退到清空前镜像。
		const cleared = {};
		for (const entry of [...rows, ...(detail.rows ?? []), ...persistedRows]) {
			for (const item of asList(entry.items)) cleared[voteKeyOf(entry, item)] = null;
		}
		setOverrides(cleared);
		setDetail((prev) => ({ ...prev, feedback: { useful: 0, useless: 0, total: 0, accuracy: 0 } }));
		setNotice(noticeValue);
	};

	const clearFeedback = () => {
		setNotice(null);
		return api("clearInjectionFeedback")
			.then((result) => {
				const notSaved = result?.persisted === false;
				applyCleared(notSaved
					? { tone: "error", text: result?.warning || t("ovFbNotSaved") }
					: { tone: "ok", text: t("ovFbCleared", { n: num(result?.removed) }) });
			})
			.catch((error) => {
				const reason = String(error?.message ?? error);
				if (!isNotPersistedError(error)) throw error;
				applyCleared({ tone: "error", text: reason });
			});
	};

	const renderDetail = (entry, rowIndex) => {
		if (entry.detailAvailable === false && asList(entry.items).length === 0) {
			return h("div", { key: "empty", className: "ov-inj-detail-hint" },
				entry.mode === "skip" ? t("ovInjNoItems") : t("ovInjDetailUnavailable"));
		}
		const items = effectiveItems(entry);
		if (items.length === 0) {
			return h("div", { key: "empty", className: "ov-inj-detail-hint" },
				entry.mode === "skip" ? t("ovInjNoItems") : t("ovInjItemsMissing"));
		}
		return h("ul", { key: "items", className: "ov-inj-items" }, items.map((item, itemIndex) => {
			const key = String(rowKeyOf(entry, rowIndex)) + "::" + String(item?.id ?? "item") + "::" + String(itemIndex);
			const verdict = pickVerdict(item?.verdict);
			const ts = typeof entry.ts === "string" ? entry.ts : "";
			const recordId = item?.id;
			const canVote = ts !== "" && recordId !== undefined && recordId !== null;
			const busyItem = vote.busy === true && vote.key === key;
			const itemError = vote.key === key && vote.error !== "" ? vote.error : "";
			const itemNotSaved = vote.key === key && vote.notSaved !== "" ? vote.notSaved : "";
			const score = item?.score === null || item?.score === undefined ? null : Number(item.score);
			const excerpt = truncateExcerpt(item?.excerpt);
			const voteButton = (targetName, label) => h("button", {
				key: targetName, type: "button", className: "mem-btn mem-btn-sm ov-inj-vote",
				"data-action": "vote-" + targetName, "data-verdict": targetName,
				"data-record-id": recordId === undefined || recordId === null ? undefined : String(recordId),
				"aria-pressed": verdict === targetName, title: t("ovInjVoteHint"),
				disabled: busyItem || canVote !== true,
				onClick: () => annotate(entry, item, targetName, key),
			}, label);
			return h("li", {
				key, className: "ov-inj-item",
				"data-record-id": recordId === undefined || recordId === null ? undefined : String(recordId),
			}, [
				h("div", { key: "main", className: "ov-inj-item-main" }, [
					excerpt === ""
						? h("span", { key: "text", className: "ov-inj-item-gone" }, t("ovInjGone"))
						: h("span", { key: "text", className: "ov-inj-item-text" }, excerpt),
					Number.isFinite(score)
						? h("span", { key: "score", className: "ov-inj-item-meta mem-num" }, t("ovInjScore", { v: fmtScore(score) }))
						: null,
					itemNotSaved !== ""
						? h("span", { key: "not-saved", className: "ov-inj-item-error", role: "alert" }, itemNotSaved)
						: itemError === "" ? null
							: h("span", { key: "error", className: "ov-inj-item-error", role: "alert" }, t("ovInjVoteFailed", { reason: itemError })),
				]),
				h("div", { key: "votes", className: "ov-inj-item-votes" }, [voteButton("useful", t("ovInjUseful")), voteButton("useless", t("ovInjUseless"))]),
			]);
		}));
	};

	const actions = [];
	if (rows.length > 0) {
		actions.push(h("button", {
			key: "recall", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "jump-recall",
			onClick: () => data.onNavigateRecall && data.onNavigateRecall(),
		}, t("ovRecentRecallAll")));
	}

	const body = [];
	if (detail.status === "error" && detail.feedback === null) {
		body.push(h("div", { key: "load-warning", className: "ov-inj-detail-hint" }, t("ovInjRefreshFallback", { reason: detail.error })));
	}
	if (currentFeedback !== null && detail.feedback !== null) {
		body.push(h(FeedbackBar, { key: "feedback", t, stats: currentFeedback, notice, onClear: clearFeedback }));
	}
	if (rows.length === 0) {
		body.push(h(Empty, { key: "empty", title: t("ovInjectEmpty"), hint: t("ovInjectEmptyHint") }));
	} else {
		body.push(h("div", { key: "list", className: "ov-inj" }, rows.map((entry, index) => {
			const key = rowKeyOf(entry, index);
			const open = openKey === key;
			const items = effectiveItems(entry);
			let useful = 0;
			let useless = 0;
			for (const item of items) {
				if (pickVerdict(item?.verdict) === "useful") useful += 1;
				else if (pickVerdict(item?.verdict) === "useless") useless += 1;
			}
			return h("div", { key, className: "ov-inj-entry", "data-open": open === true ? "true" : "false" }, [
				h(InjectionRow, {
					key: "row", t, entry, open,
					onToggle: () => toggleRow(key),
					voteSummary: useful + useless > 0 ? t("ovInjVotes", { u: useful, x: useless }) : null,
				}),
				open === true ? h("div", { key: "detail", className: "ov-inj-detail" }, [
					detail.status === "loading" && detail.rows === null
						? h("div", { key: "loading", className: "ov-inj-detail-hint", role: "status" }, t("ovInjLoading"))
						: [detail.status === "error" && detail.rows === null
							? h("div", { key: "warn", className: "ov-inj-detail-hint" }, t("ovInjLoadFailed", { reason: detail.error }))
							: null, renderDetail(entry, index)],
				]) : null,
			]);
		})));
	}

	return h(Card, {
		title: t("ovRecentRecallTitle"),
		sub: t("ovInjectSub"),
		actions: actions,
		className: "ov-recall-card",
		children: body,
	});
}

// ── 运行详情(健康、关键数字、用量、构成、手动维护)─────────────────────────

function Dist({ t, title, rows }) {
	const { h } = react;
	const total = rows.reduce((sum, row) => sum + num(row.value), 0);
	return h("div", { className: "ov-comp" }, [
		h("div", { key: "title", className: "ov-comp-title" }, [
			h("span", { key: "label" }, title),
			h("span", { key: "total", className: "ov-comp-total mem-num" }, t("commonCount", { n: total })),
		]),
		h("div", { key: "rows", className: "ov-comp-list" }, rows.map((row) => h("div", { key: row.key, className: "ov-comp-row" }, [
			h("div", { key: "line", className: "ov-comp-line" }, [
				h("span", { key: "label", className: "ov-comp-label" }, row.label),
				h("span", { key: "count", className: "ov-comp-count mem-num" }, fmtCount(row.value)),
			]),
			h(Bar, { key: "bar", value: num(row.value), max: total > 0 ? total : 1, tone: row.tone }),
		]))),
	]);
}

function RunKpis({ t, data }) {
	const { h } = react;
	const stats = data.stats ?? {};
	const notes = data.notes ?? stats.notes ?? {};
	const embedding = data.embedding ?? {};
	const embedded = data.embedded ?? {};
	const statsRaw = data.stats ?? {};
	const cells = [
		h(Stat, {
			key: "memory", label: t("ovKpiLongTerm"), value: fmtCount(num(notes.total)),
			sub: t("ovKpiLongTermSub", { active: num(notes.active), archived: num(notes.archived) }),
		}),
		h(Stat, {
			key: "hot", label: t("ovKpiHot"), value: fmtCount(statsRaw.hotTotal),
			sub: num(statsRaw.hotUndigested) > 0 ? t("ovKpiHotSub", { n: num(statsRaw.hotUndigested) }) : t("ovKpiHotClean"),
		}),
		h(Stat, {
			key: "outbox", label: t("ovKpiOutbox"), value: fmtCount(statsRaw.outboxPending),
			sub: t("ovKpiOutboxSub", { pending: num(statsRaw.outboxPending), dead: num(statsRaw.outboxDead) }),
			tone: num(statsRaw.outboxDead) > 0 ? "warn" : undefined,
		}),
		h(Stat, {
			key: "vector", label: t("ovKpiEmbedded"),
			value: embedding.enabled !== true ? t("ovKpiEmbeddedOff") : (num(embedded.total) > 0 ? num(embedded.records) + "/" + num(embedded.total) : "—"),
			sub: embedding.enabled !== true ? t("ovKpiEmbeddedHint")
				: (num(embedded.total) > 0 ? [embedded.model, embedded.dimension ? embedded.dimension + "d" : ""].filter(Boolean).join(" · ") : t("ovKpiEmbeddedEmpty")),
			tone: embedding.enabled === true && embedding.available !== true ? "warn" : undefined,
		}),
	];
	return h("div", { className: "ov-kpi" }, h(StatGrid, { children: cells }));
}

function UsageSummary({ t, data }) {
	const { h } = react;
	const usage = data.usage ?? {};
	const available = usage.available === true;
	const counters = usage.today !== null && typeof usage.today === "object" ? usage.today : {};
	const sumPrefix = (prefix) => Object.entries(counters)
		.filter(([key]) => key.startsWith(prefix))
		.reduce((total, [, value]) => total + num(value), 0);
	const inject = sumPrefix("inject.inject") + sumPrefix("inject.digest");
	const skip = sumPrefix("skip.");
	const extractOk = num(counters["extract.ok"]);
	const recall = num(counters["recall.calls"]);
	const inMemoryOnly = available && usage.persisted === false;
	if (available !== true) {
		return h("div", { className: "ov-run-section" }, [
			h("div", { key: "title", className: "ov-run-subtitle" }, t("ovUsageUnavailable")),
			h("div", { key: "body", className: "ov-run-note" }, t("ovUsageUnavailableHint")),
		]);
	}
	const items = [
		[t("ovUsageInject"), fmtCount(inject)],
		[t("ovUsageSkip"), fmtCount(skip)],
		[t("ovUsageExtract"), fmtCount(extractOk)],
		[t("ovUsageRecall"), fmtCount(recall)],
	];
	const relCount = num(counters["inject.relevanceCount"]);
	const confCount = num(counters["inject.confCount"]);
	const rAvg = relCount > 0 ? num(counters["inject.relevanceSum"]) / relCount : null;
	const cAvg = confCount > 0 ? num(counters["inject.confSum"]) / confCount : null;
	const metaBits = [t("ovUsageSub")];
	if (rAvg !== null) metaBits.push(t("ovUsageRelevance", { v: fmtScore(rAvg) }));
	if (cAvg !== null) metaBits.push(t("ovUsageConfidence", { v: fmtScore(cAvg) }));
	const retention = usage.retention ?? {};
	if (retention.days !== undefined || retention.recentDays !== undefined) {
		metaBits.push(t("ovUsageRetention", { d: num(retention.days), detail: num(retention.recentDays) }));
	}
	return h("div", { className: "ov-run-section" }, [
		h("div", { key: "title", className: "ov-run-subtitle" }, t("ovUsageTitle")),
		h("div", { key: "metrics", className: "ov-usage-grid" }, items.map(([label, value]) => h("div", { key: label, className: "ov-usage-cell" }, [
			h("span", { key: "label", className: "ov-usage-label" }, label),
			h("span", { key: "value", className: "ov-usage-value mem-num" }, value),
		]))),
		h("div", { key: "meta", className: "ov-run-note mem-num" }, metaBits.join(" · ")),
		inMemoryOnly ? h("div", { key: "note", className: "ov-run-note" }, t("ovUsageInMemory")) : null,
	]);
}

function PoolSummary({ t, version }) {
	const { h, useState, useEffect } = react;
	const [state, setState] = useState({ data: null, loading: true, refreshing: false, error: "" });
	const [seq] = useState(() => ({ n: 0 }));

	const load = (refresh) => {
		const mine = ++seq.n;
		setState((prev) => ({
			...prev,
			loading: refresh !== true && prev.data === null,
			refreshing: refresh === true,
			error: "",
		}));
		api("pool", refresh === true ? { refresh: true } : undefined)
			.then((body) => {
				if (mine !== seq.n) return;
				setState({ data: body, loading: false, refreshing: false, error: "" });
			})
			.catch((reason) => {
				if (mine !== seq.n) return;
				setState((prev) => ({
					...prev, loading: false, refreshing: false,
					error: String(reason?.message ?? reason),
				}));
			});
	};

	useEffect(() => {
		load(false);
		return () => { seq.n += 1; };
	}, [version]);

	const data = state.data;
	const counts = data?.counts ?? {};
	const volume = data?.volume ?? {};
	const queue = data?.queue ?? {};
	const duplicates = data?.duplicates ?? {};
	const items = [
		[t("ovPoolNotes"), fmtCount(num(counts.note))],
		[t("ovPoolHot"), fmtCount(num(counts.hotTotal))],
		[t("ovPoolPending"), fmtCount(num(counts.outboxPending))],
		[t("ovPoolDead"), fmtCount(num(counts.outboxDead))],
	];
	const metaBits = [];
	if (data !== null) {
		metaBits.push(t("ovPoolVolume", { size: fmtBytesEstimate(num(volume.totalBytes)) }));
		metaBits.push(t("ovPoolUndigested", { n: fmtCount(num(counts.hotUndigested)) }));
		if (num(queue.oldestPendingAgeDays) > 0) metaBits.push(t("ovPoolOldest", { days: num(queue.oldestPendingAgeDays) }));
		if (num(duplicates.groups) > 0) metaBits.push(t("ovPoolDuplicate", { n: num(duplicates.groups) }));
		if (typeof data.generatedAt === "string" && data.generatedAt !== "") metaBits.push(t("ovPoolUpdated", { time: fmtWhen(data.generatedAt) }));
	}

	return h("div", {
		key: "pool", className: "ov-run-section", "data-pool-state": state.loading ? "loading" : (state.error !== "" ? "error" : "ready"),
	}, [
		h("div", { key: "head", className: "ov-pool-head" }, [
			h("div", { key: "title", className: "ov-run-subtitle" }, t("ovPoolTitle")),
			data === null && state.error === "" ? null : h("button", {
				key: "refresh", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "pool-refresh", disabled: state.loading || state.refreshing,
				onClick: () => load(true),
			}, state.refreshing ? t("commonLoading") : t("ovPoolRefresh")),
		]),
		h("div", { key: "sub", className: "ov-run-note" }, t("ovPoolSub")),
		state.error !== "" ? h(Banner, {
			key: "error", tone: "warn", title: t("ovPoolError"), children: state.error,
			action: h("button", {
				key: "retry", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "pool-retry", onClick: () => load(true),
			}, t("commonRetry")),
		}) : null,
		state.loading === true ? h(Skeleton, { key: "loading", lines: 2 }) : null,
		state.loading !== true && data !== null ? h("div", { key: "body", className: "ov-pool-body" }, [
			h("div", { key: "metrics", className: "ov-usage-grid" }, items.map(([label, value]) => h("div", { key: label, className: "ov-usage-cell" }, [
				h("span", { key: "label", className: "ov-usage-label" }, label),
				h("span", { key: "value", className: "ov-usage-value mem-num" }, value),
			]))),
			metaBits.length === 0 ? null : h("div", { key: "meta", className: "ov-run-note mem-num" }, metaBits.join(" · ")),
			data.partial === true ? h("div", { key: "partial", className: "ov-run-note" }, t("ovPoolPartial")) : null,
		]) : null,
	]);
}

function RunDetails({ t, data, form, health, open, onToggle, updatedAt, enablePool }) {
	const { h } = react;
	const stats = data.stats ?? {};
	const notes = data.notes ?? stats.notes ?? {};
	const scopeRows = [
		{ key: "workspace", label: t("ovScopeWorkspace"), value: num(notes.workspace?.total), tone: "info" },
		{ key: "global", label: t("ovScopeGlobal"), value: num(notes.global?.total), tone: "ok" },
	];
	const statusRows = [
		{ key: "active", label: t("ovStatusActive"), value: num(notes.active), tone: "ok" },
		{ key: "archived", label: t("ovStatusArchived"), value: num(notes.archived), tone: "muted" },
	];
	return h(Card, {
		title: t("ovRunDetails"),
		sub: t("ovRunDetailsSub"),
		className: "ov-run",
		actions: h("button", {
			key: "toggle", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "toggle-run-details", "aria-expanded": open === true,
			onClick: onToggle,
		}, open === true ? t("ovRunDetailsHide") : t("ovRunDetailsShow")),
		children: open === true ? [
			updatedAt !== "" ? h("div", { key: "updated", className: "ov-run-note" }, t("ovRunUpdatedAt", { time: fmtWhen(updatedAt) })) : null,
			h("div", { key: "kpi", className: "ov-run-section" }, [h(RunKpis, { key: "kpis", t, data })]),
			h("div", { key: "health", className: "ov-run-section" }, [
				h("div", { key: "title", className: "ov-run-subtitle" }, t("ovRunHealth")),
				h("ul", { key: "list", className: "ov-health" }, health.map((item) => h("li", {
					key: item.key, className: "ov-health-row", "data-tone": item.tone, "data-check": item.key,
				}, [
					h("span", { key: "dot", className: "ov-health-dot ov-health-dot-" + item.tone, "aria-hidden": "true" }),
					h("div", { key: "main", className: "ov-health-main" }, [
						h("span", { key: "title", className: "ov-health-title" }, item.title),
						h("span", { key: "desc", className: "ov-health-desc" }, item.desc),
						Array.isArray(item.warnings) && item.warnings.length > 0
							? h("ul", { key: "warnings", className: "ov-health-warnings" }, item.warnings.map((w, i) => h("li", { key: i, className: "ov-health-warning" }, w)))
							: null,
					]),
				]))),
			]),
			h(UsageSummary, { key: "usage", t, data }),
			enablePool === true ? h(PoolSummary, { key: "pool-summary", t, version: updatedAt }) : null,
			h("div", { key: "comp", className: "ov-run-section" }, [
				h("div", { key: "title", className: "ov-run-subtitle" }, t("ovCompTitle")),
				h("div", { key: "grid", className: "ov-comp-grid" }, [
					h(Dist, { key: "scope", t, title: t("ovCompScope"), rows: scopeRows }),
					h(Dist, { key: "status", t, title: t("ovCompStatus"), rows: statusRows }),
				]),
			]),
			h("div", { key: "maint", className: "ov-run-section" }, [
				h("div", { key: "title", className: "ov-run-subtitle" }, t("ovRunMaintenance")),
				h("div", { key: "actions", className: "ov-flush-actions" }, [h(CurateNowControl, { key: "curate", t }), h(FlushNowControl, { key: "flush", t })]),
			]),
		] : null,
	});
}

function IssueCard({ t, issues, data, onNavigate }) {
	const { h } = react;
	const vectorKind = vectorState(data.embedding ?? {}).kind;
	const actionOf = (item) => {
		if (item.key === "storage" || item.key === "warnings") return null;
		if (item.key === "vector") return { label: t("ovIssueActionConfig"), run: () => onNavigate("config", { group: vectorKind === "missing" ? "models" : "embedding" }) };
		if (item.key === "rerank") return { label: t("ovIssueActionConfig"), run: () => onNavigate("config", { group: "models" }) };
		if (item.key === "extract") return { label: t("ovIssueActionAudit"), run: () => onNavigate("audit") };
		if (item.key === "recall") return { label: t("ovIssueActionConfig"), run: () => onNavigate("config", { group: "inject" }) };
		return null;
	};
	return h(Card, { title: t("ovIssuesTitle"), className: "ov-issues", children: issues.map((item) => {
		const action = actionOf(item);
		return h("div", { key: item.key, className: "ov-issue-row", "data-issue": item.key }, [
			h("span", { key: "dot", className: "ov-health-dot ov-health-dot-" + item.tone, "aria-hidden": "true" }),
			h("div", { key: "main", className: "ov-issue-main" }, [
				h("div", { key: "title", className: "ov-issue-title" }, item.title),
				h("div", { key: "desc", className: "ov-issue-desc" }, item.desc),
			]),
			action === null ? null : h("button", {
				key: "action", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "issue-go-" + item.key, onClick: action.run,
			}, action.label),
		]);
	}) });
}

function DecisionCard({ t, decisions, onNavigate }) {
	const { h } = react;
	const rules = decisions?.rules ?? {};
	const soul = decisions?.soul ?? {};
	const ruleCount = num(rules.count);
	const soulCount = num(soul.count);
	if (ruleCount === 0 && soulCount === 0) return null;
	const ruleItems = asList(rules.items);
	const soulItems = asList(soul.items);
	const rows = [];
	if (ruleCount > 0) {
		const first = ruleItems[0];
		rows.push(h("div", { key: "rules", className: "ov-decision-row", "data-decision": "rules" }, [
			h("div", { key: "main", className: "ov-decision-main" }, [
				h("div", { key: "title", className: "ov-decision-title" }, t("ovDecisionRulesCount", { n: ruleCount })),
				first !== undefined && first.content
					? h("div", { key: "preview", className: "ov-decision-preview" }, truncateExcerpt(first.content))
					: null,
				ruleCount > 1 ? h("div", { key: "more", className: "ov-decision-more" }, t("ovDecisionMore", { n: ruleCount - 1 })) : null,
			]),
			h("button", {
				key: "go", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "decision-rules", onClick: () => onNavigate("rules", { focus: "candidates" }),
			}, t("ovDecisionRulesAction")),
		]));
	}
	if (soulCount > 0) {
		const first = soulItems[0];
		rows.push(h("div", { key: "soul", className: "ov-decision-row", "data-decision": "soul" }, [
			h("div", { key: "main", className: "ov-decision-main" }, [
				h("div", { key: "title", className: "ov-decision-title" }, t("ovDecisionSoulCount", { n: soulCount })),
				first !== undefined
					? h("div", { key: "preview", className: "ov-decision-preview" }, truncateExcerpt(first.reason || first.content || ""))
					: null,
				soulCount > 1 ? h("div", { key: "more", className: "ov-decision-more" }, t("ovDecisionMore", { n: soulCount - 1 })) : null,
			]),
			h("button", {
				key: "go", type: "button", className: "mem-btn mem-btn-sm mem-btn-primary",
				"data-action": "decision-soul",
				onClick: () => onNavigate("soul", first === undefined ? null : { proposalId: first.id, openDiff: true }),
			}, t("ovDecisionSoulAction")),
		]));
	}
	return h(Card, { title: t("ovDecisionsTitle"), className: "ov-decisions", children: rows });
}

function RecentLearned({ t, data, onNavigate }) {
	const { h } = react;
	const rows = asList(data.recentNotes).slice(0, RECENT_LIMIT);
	const body = rows.length === 0
		? h("div", { key: "empty", className: "ov-empty-line" }, t("ovRecentLearnedEmpty"))
		: h("ul", { key: "list", className: "ov-learned-list" }, rows.map((row) => h("li", { key: row.id, className: "ov-learned-row", "data-memory": row.id }, [
			h("span", { key: "time", className: "ov-learned-time mem-num", title: fmtFullTime(row.updatedAt) }, fmtWhen(row.updatedAt)),
			h(Badge, { key: "scope", tone: row.scope === "global" ? "ok" : "info", children: row.scope === "global" ? t("ovScopeGlobal") : t("ovScopeWorkspace") }),
			row.status === "archived" ? h(Badge, { key: "status", tone: "info", children: t("ovStatusArchived") }) : null,
			h("span", { key: "text", className: "ov-learned-text" }, truncateExcerpt(row.title ? row.title + " · " + (row.excerpt ?? "") : (row.excerpt ?? ""))),
			row.workspaceLabel ? h("span", { key: "ws", className: "ov-learned-ws", title: row.workspaceLabel }, shortWorkspace(row.workspaceLabel)) : null,
			h("button", {
				key: "view", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "view-learned", onClick: () => onNavigate("memories", { recordId: row.id }),
			}, t("ovRecentLearnedView")),
		])));
	return h(Card, {
		title: t("ovRecentLearnedTitle"),
		className: "ov-learned",
		actions: h("button", {
			key: "all", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "view-all-memories", onClick: () => onNavigate("memories"),
		}, t("ovRecentLearnedAll")),
		children: [body],
	});
}

function OverviewView({ t, data, error, loading, updatedAt, form, onNavigate, store }) {
	const { h, useState, useEffect } = react;
	const health = data === null ? [] : healthItems({ t, data, form });
	const warnings = health.filter((item) => item.tone === "warn").length;
	const [runOpen, setRunOpen] = useState(false);
	const [autoOpened, setAutoOpened] = useState(false);
	useEffect(() => {
		if (warnings > 0 && autoOpened !== true) {
			setRunOpen(true);
			setAutoOpened(true);
		}
	}, [warnings, autoOpened]);

	const reload = () => (store ? store.refreshOverview() : null);
	if (data === null) {
		if (error !== "") {
			return h("div", { className: "ov" }, [
				h(Banner, {
					key: "error", tone: "error", title: t("commonError"), children: error,
					action: h("button", { key: "retry", type: "button", className: "mem-btn", "data-action": "overview-retry", onClick: reload }, t("commonRetry")),
				}),
			]);
		}
		return h("div", { className: "ov", "data-state": "loading" }, [
			h("div", { key: "a", className: "mem-card" }, h(Skeleton, { lines: 4 })),
			h("div", { key: "b", className: "mem-card" }, h(Skeleton, { lines: 5 })),
		]);
	}
	const decisions = data.decisions ?? {};
	const pendingTotal = num(decisions?.rules?.count) + num(decisions?.soul?.count);
	const issues = health.filter((item) => item.tone === "warn");
	const sections = [];
	if (error !== "") {
		sections.push(h(Banner, {
			key: "stale", tone: "warn", title: t("headerStaleTitle"), children: error,
			action: h("button", { key: "retry", type: "button", className: "mem-btn mem-btn-sm", "data-action": "overview-retry", onClick: reload }, t("commonRetry")),
		}));
	}
	if (issues.length > 0) sections.push(h(IssueCard, { key: "issues", t, issues, data, onNavigate }));
	if (pendingTotal === 0 && issues.length === 0) {
		sections.push(h("div", { key: "clear", className: "ov-allclear", "data-state": "clear" }, [
			h(Icon, { key: "icon", name: "check", size: 14 }),
			h("span", { key: "text" }, t("ovAllClear")),
		]));
	}
	sections.push(h(DecisionCard, { key: "decisions", t, decisions, onNavigate }));
	sections.push(h(RecentLearned, { key: "learned", t, data, onNavigate }));
	// 让召回卡片的空态按钮知道去哪里；不改变共享数据。
	const recallData = { ...data, onNavigateRecall: () => onNavigate("recall") };
	sections.push(h(InjectionCard, { key: "recall", t, data: recallData }));
	sections.push(h(RunDetails, {
		key: "run", t, data, form, health, open: runOpen, updatedAt,
		onToggle: () => setRunOpen((prev) => prev !== true),
		enablePool: store !== undefined && store !== null,
	}));
	return h("div", { className: "ov", "data-state": loading ? "refreshing" : "ready" }, sections);
}

/** 总览入口：有 store 时接共享数据层；无 store 的旧调用仍可用 props.overview 渲染。 */
function OverviewCard(props) {
	const { h } = react;
	if (props.store) return h(OverviewConnected, props);
	const legacy = props.overview ?? {};
	return h(OverviewView, { ...props, data: legacy.data ?? null, error: legacy.error ?? "", loading: legacy.loading === true, updatedAt: legacy.updatedAt ?? "" });
}

function OverviewConnected({ t, form, onNavigate, store }) {
	const { h } = react;
	const state = useConsoleStore(store);
	return h(OverviewView, {
		t, form, onNavigate, store,
		data: state.overview,
		error: state.overviewError,
		loading: state.overviewLoading,
		updatedAt: state.overviewUpdatedAt,
	});
}
		exps.default = OverviewCard;
		exps["OverviewCard"] = OverviewCard;
		return exps;
	})();
		//#endregion
		//#region lib/client/browse-detail.js
	var mod_browse_detail_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var fmtWhen = mod_runtime_js["fmtWhen"];
		var fmtFullTime = mod_runtime_js["fmtFullTime"];
		var Badge = mod_components_js["Badge"];
		var Banner = mod_components_js["Banner"];
		var Icon = mod_components_js["Icon"];
		var Skeleton = mod_components_js["Skeleton"];
/**
 * 记忆展示的共用词表与只读详情面板(§18)。
 *
 * 详情是主从布局的右栏：正文第一，来源第二，技术字段最后且默认折叠。
 * 写操作只针对工作区主题笔记（归档/恢复/彻底隐藏）；热缓冲只读，旧式事件/未决已退役，律法与 SOUL 不走这里。
 */

const KIND_KEYS = {
	rule: "memKindRule",
	soul: "memKindSoul",
	note: "memKindNote",
	hot: "memBadgeHot",
};

const STATUS_KEYS = {
	active: "memActive",
	archived: "memArchived",
};

function kindLabel(t, kind) {
	const key = KIND_KEYS[kind];
	return key === undefined ? String(kind ?? "—") : t(key);
}

function statusLabel(t, status) {
	const key = STATUS_KEYS[status];
	return key === undefined ? String(status ?? "—") : t(key);
}

function sourceTextKey(row) {
	const source = row?.source;
	if (source === "user" || source === "assistant" || source === "code" || source === "tool" || source === "quote") return "memSource" + source[0].toUpperCase() + source.slice(1);
	if (source === "confirmed") return "memSourceConfirmed";
	return "memSourceUnknown";
}

function riskTextOf(t, flag) {
	if (flag === "suspect") return t("memRiskSuspect");
	if (flag === "contradicted") return t("memRiskContradicted");
	return String(flag);
}

/** 状态/风险徽章：详情与热缓冲共用，不改变任何字段。 */
function MemoryBadges({ row, t, hot = false }) {
	const { h } = react;
	const badges = [];
	if (hot) {
		badges.push(h(Badge, { key: "hot", tone: "muted", children: t("memBadgeHot") }));
		badges.push(h(Badge, {
			key: "digested",
			tone: row.digested === true ? "muted" : "info",
			children: row.digested === true ? t("memHotDigested") : t("memHotUndigested"),
		}));
	} else {
		badges.push(h(Badge, {
			key: "status",
			tone: row.status === "staged" ? "warn" : row.status === "archived" ? "muted" : "ok",
			children: statusLabel(t, row.status) + (row.hidden === true ? " · " + t("memBadgeHidden") : ""),
		}));
		badges.push(h(Badge, { key: "kind", tone: "muted", children: kindLabel(t, row.kind) }));
		if (row.confirmedByUser === true) badges.push(h(Badge, { key: "confirmed", tone: "info", children: t("memConfirmedBadge") }));
	}
	if (row.sensitive === true) badges.push(h(Badge, { key: "sensitive", tone: "warn", children: t("memBadgeSensitive") }));
	if (row.private === true) badges.push(h(Badge, { key: "private", tone: "info", title: t("memBadgePrivateHint"), children: t("memBadgePrivate") }));
	if (row.suspect === true) badges.push(h(Badge, { key: "suspect", tone: "warn", children: t("memRiskSuspect") }));
	if (Array.isArray(row.riskFlags)) {
		for (const flag of row.riskFlags) {
			if (flag === "suspect" && row.suspect === true) continue;
			badges.push(h(Badge, { key: "risk-" + String(flag), tone: "warn", children: riskTextOf(t, flag) }));
		}
	}
	return h("span", { className: "mem-detail-badges" }, badges);
}

function Fact({ label, value, mono }) {
	const { h } = react;
	return h("div", { className: "mem-fact" }, [
		h("dt", { key: "label" }, label),
		h("dd", { key: "value", className: "mem-fact-value" + (mono ? " mem-mono" : "") }, value),
	]);
}

/** 详情里的可执行操作：只有工作区主题笔记支持归档/恢复/彻底隐藏；热缓冲只读。 */
function DetailActions({ t, data, busy, hideConfirm, onConfirmHide, act, readOnly }) {
	const { h } = react;
	if (readOnly || data.hidden === true || data.kind !== "note") return [];
	const actions = [];
	if (data.status === "archived") {
		actions.push(h("button", {
			key: "restore", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "memory-restore", disabled: busy,
			onClick: () => act("restore", data),
		}, t("memRestore")));
	} else {
		actions.push(h("button", {
			key: "archive", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "memory-archive", disabled: busy,
			onClick: () => act("archive", data),
		}, t("memArchive")));
	}
	if (hideConfirm === data.id) {
		actions.push(h("span", {
			key: "hide-hint", className: "mem-hint mem-hide-hint", "data-hint": "memory-hide",
		}, t("memHideHint")));
		actions.push(h("button", {
			key: "hide-confirm", type: "button", className: "mem-btn mem-btn-sm mem-btn-danger",
			"data-action": "memory-hide-confirm", disabled: busy,
			onClick: () => act("hide", data),
		}, t("memHideConfirm")));
		actions.push(h("button", {
			key: "hide-cancel", type: "button", className: "mem-btn mem-btn-sm",
			"data-action": "memory-hide-cancel", disabled: busy,
			onClick: () => onConfirmHide(""),
		}, t("commonCancel")));
	} else {
		actions.push(h("button", {
			key: "hide", type: "button", className: "mem-btn mem-btn-sm mem-btn-danger",
			"data-action": "memory-hide", disabled: busy,
			onClick: () => onConfirmHide(data.id),
		}, t("memHide")));
	}
	return actions;
}

/**
 * 只读详情面板。父组件持有数据与动作；这里只渲染并在加载/失败时就地显示。
 */
function MemoryDetailView({
	row, t, busy, actionError, detail, onRetry, onCopy, copied,
	hot = false, hideConfirm, onConfirmHide, act, expand, onExpand,
}) {
	const { h } = react;
	const data = detail?.row ?? row ?? {};
	const loading = detail?.loading === true;
	const detailError = typeof detail?.error === "string" ? detail.error : "";
	const content = typeof data.content === "string" ? data.content : "";
	const points = Array.isArray(data.points)
		? data.points.filter((point) => point !== null && typeof point === "object" && typeof point.text === "string" && point.text !== "")
		: [];
	const readOnly = hot || data.readOnly === true || data.status === "hot";
	const isNote = data.kind === "note";
	const created = data.createdAt ?? data.startAt ?? data.ts;
	const updated = data.updatedAt ?? created;
	const shownTime = isNote ? updated : created;
	const source = data.source === undefined ? "—" : t(sourceTextKey(data));
	const copiedKey = copied === "id" || copied === "content" ? copied : "";
	const actions = DetailActions({ t, data, busy, hideConfirm, onConfirmHide, act, readOnly });

	const sections = [];
	sections.push(h("div", { key: "head", className: "mem-detail-head" }, [
		h("button", {
			key: "back", type: "button", className: "mem-back", "data-action": "memory-back",
			onClick: () => (typeof onBack === "function" ? onBack() : null),
		}, [h(Icon, { key: "icon", name: "chevron", size: 12, className: "mem-back-icon" }), h("span", { key: "label" }, t("memBackToList"))]),
		h("div", { key: "title", className: "mem-detail-title" }, hot ? t("memHotDetailTitle") : t("memDetailTitle")),
		h("div", { key: "copy", className: "mem-detail-copy" }, [
			h("button", {
				key: "id", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "memory-copy-id", disabled: typeof data.id !== "string" || data.id === "",
				onClick: () => onCopy(data.id, "id"),
			}, copiedKey === "id" ? t("commonCopied") : t("memCopyId")),
			content === "" ? null : h("button", {
				key: "content", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "memory-copy-content",
				onClick: () => onCopy(content, "content"),
			}, copiedKey === "content" ? t("commonCopied") : t("memCopyContent")),
		]),
	]));

	if (actionError !== "") {
		sections.push(h(Banner, { key: "action-error", tone: "error", title: t("memActionFailed"), children: actionError }));
	}
  if (hot) {
    sections.push(h(Banner, { key: "hot-readonly", tone: "info", title: t("memHotDetailHint"), children: t("memHotReadOnly") }));
  }
  if (isNote) sections.push(h("div", { key: "note-hint", className: "mem-hint", "data-hint": "note" }, t("memNoteViewHint")));
	if (data.suspect === true) {
		sections.push(h(Banner, { key: "suspect", tone: "warn", title: t("memSuspectTitle"), children: t("memSuspectHint") }));
	}

	sections.push(h("div", { key: "body", className: "mem-detail-card" }, [
		h("div", { key: "badges", className: "mem-detail-top" }, [
			h(MemoryBadges, { key: "badges", row: data, t, hot }),
			h("span", { key: "time", className: "mem-detail-time", title: fmtFullTime(shownTime) }, fmtWhen(shownTime)),
		]),
		isNote ? h("div", { key: "note-head", className: "mem-note-detail-head" }, [
			data.title ? h("div", { key: "title", className: "mem-note-detail-title", "data-note-title": true }, data.title) : null,
			data.scopeNote ? h("div", { key: "scope", className: "mem-note-detail-scope", "data-note-scope": true }, t("memNoteScope") + ": " + data.scopeNote) : null,
		]) : null,
		loading && content === ""
			? h(Skeleton, { key: "content-loading", lines: 4 })
			: content === ""
				? h("div", { key: "content-empty", className: "mem-hint" }, loading ? t("memDetailLoading") : t("commonNoData"))
				: h("div", { key: "content", className: "mem-detail-content", tabIndex: 0 }, content),
		points.length === 0 ? null : h("div", { key: "points", className: "mem-detail-points" }, [
			h("div", { key: "title", className: "mem-detail-section" }, t("memFieldPoints")),
			h("ul", { key: "list", className: "mem-points" }, points.map((point, index) => h("li", { key: index }, point.text))),
		]),
		actions.length === 0 ? null : h("div", { key: "actions", className: "mem-detail-actions", "aria-label": t("memActionsLabel") }, actions),
	]));

	if (detailError !== "") {
		sections.push(h(Banner, {
			key: "detail-error", tone: "error", title: t("memDetailError"), children: detailError,
			action: typeof onRetry === "function" ? h("button", {
				key: "retry", type: "button", className: "mem-btn mem-btn-sm", "data-action": "memory-detail-retry", onClick: onRetry,
			}, t("commonRetry")) : null,
		}));
	} else if (loading && detail?.row === null) {
		sections.push(h("div", { key: "detail-loading", className: "mem-detail-card" }, h(Skeleton, { lines: 3 })));
	}

	// 来源与时间
	const sourceFacts = [];
	if (data.workspaceLabel ?? data.workspaceId) sourceFacts.push(h(Fact, { key: "workspace", label: t("memFieldWorkspace"), value: data.workspaceLabel ?? data.workspaceId }));
	const branchNames = Array.isArray(data.branchNames)
		? data.branchNames.filter((name) => typeof name === "string" && name.trim() !== "")
		: (typeof data.branchName === "string" && data.branchName.trim() !== "" ? [data.branchName] : []);
	if (branchNames.length > 0) sourceFacts.push(h(Fact, { key: "branches", label: t("memFieldBranchNames"), value: branchNames.join("、") }));
	if (data.sessionId) sourceFacts.push(h(Fact, { key: "session", label: t("memFieldSession"), value: data.sessionId, mono: true }));
	if (data.sourceRange !== undefined && data.sourceRange !== null) {
		sourceFacts.push(h(Fact, { key: "range", label: t("memFieldSourceRange"), value: String(data.sourceRange.startSeq) + "–" + String(data.sourceRange.endSeq), mono: true }));
	}
	if (data.turn !== undefined) sourceFacts.push(h(Fact, { key: "turn", label: t("memFieldTurn"), value: String(data.turn) }));
	sourceFacts.push(h(Fact, { key: "source", label: t("memFieldSource"), value: source }));
	if (created) sourceFacts.push(h(Fact, { key: "created", label: t("memFieldCreated"), value: fmtFullTime(created) }));
	if (data.eventTime) sourceFacts.push(h(Fact, { key: "event", label: t("memFieldEventTime"), value: fmtFullTime(data.eventTime) }));
	if (isNote) {
		if (data.updatedAt) sourceFacts.push(h(Fact, { key: "updated", label: t("memFieldUpdated"), value: fmtFullTime(data.updatedAt) }));
		if (Number.isFinite(Number(data.revision))) sourceFacts.push(h(Fact, { key: "revision", label: t("memNoteRevision"), value: String(data.revision) }));
		const captures = Array.isArray(data.sourceCaptureIds) ? data.sourceCaptureIds : [];
		if (captures.length > 0) sourceFacts.push(h(Fact, { key: "captures", label: t("memNoteSource"), value: captures.join(", "), mono: true }));
	}
	// 来源展开只读，热缓冲/只读详情仍可回看原始轮次；只读只限制写操作，不藏掉来源线索。
	const canExpand = data.sourceExpandable === true && data.hidden !== true;
	sections.push(h("div", { key: "source", className: "mem-detail-card" }, [
		h("div", { key: "source-head", className: "mem-detail-section-row" }, [
			h("div", { key: "title", className: "mem-detail-section" }, t("memSourceTitle")),
			canExpand ? h("button", {
				key: "expand", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "memory-expand", disabled: busy || expand?.loading === true,
				"aria-expanded": expand?.open === true,
				onClick: () => onExpand(data),
			}, expand?.loading === true ? t("commonLoading") : t("memExpandSource")) : null,
		]),
		sourceFacts.length === 0 ? h("div", { key: "none", className: "mem-hint" }, t("commonNoData")) : h("dl", { key: "facts", className: "mem-facts" }, sourceFacts),
		expand?.open === true ? h("div", { key: "expanded", className: "mem-expanded" }, [
			h("div", { key: "title", className: "mem-detail-subtitle" }, t("memExpandedTitle")),
			h("div", { key: "hint", className: "mem-hint" }, t("memExpandedHint")),
			expand.error !== ""
				? h(Banner, { key: "error", tone: "error", title: t("memExpandedError"), children: expand.error })
				: expand.loading === true ? h(Skeleton, { key: "loading", lines: 3 })
					: h("pre", { key: "text", className: "mem-expand-body", tabIndex: 0 }, expand.text),
		]) : null,
	]));

	// 技术细节
	const techFacts = [
		h(Fact, { key: "id", label: t("memFieldId"), value: data.id ?? "—", mono: true }),
		h(Fact, { key: "kind", label: t("memFieldKind"), value: kindLabel(t, data.kind) }),
		h(Fact, { key: "status", label: t("memFieldStatus"), value: hot ? t("memBadgeHot") : statusLabel(t, data.status) + (data.hidden === true ? " · " + t("memBadgeHidden") : "") }),
	];
	if (data.entity !== undefined) techFacts.push(h(Fact, { key: "entity", label: t("memFieldEntity"), value: data.entity ?? "—", mono: true }));
	if (data.topic !== undefined) techFacts.push(h(Fact, { key: "topic", label: t("memFieldTopic"), value: data.topic === "" ? "—" : data.topic }));
	if (data.importance !== undefined) techFacts.push(h(Fact, { key: "importance", label: t("memFieldImportance"), value: String(data.importance) }));
	if (typeof data.confidence === "number") techFacts.push(h(Fact, { key: "confidence", label: t("memFieldConfidence"), value: data.confidence.toFixed(2) }));
	if (!hot) techFacts.push(h(Fact, { key: "embed", label: t("memFieldEmbedding"), value: loading ? "…" : (detail?.data?.row?.chunkCount === undefined ? "—" : String(detail.data.row.chunkCount) + " " + t("memChunks")) }));
	if (Array.isArray(data.filePaths) && data.filePaths.length > 0) techFacts.push(h(Fact, { key: "files", label: t("memFieldFiles"), value: data.filePaths.join("\n"), mono: true }));
	sections.push(h("details", { key: "tech", className: "mem-detail-card mem-disclosure" }, [
		h("summary", { key: "summary", className: "mem-detail-section" }, t("memTechDetails")),
		h("dl", { key: "facts", className: "mem-facts mem-tech-facts" }, techFacts),
	]));

	return h("div", { className: "mem-detail", "data-detail-id": data.id ?? undefined }, sections);
}
		exps["KIND_KEYS"] = KIND_KEYS;
		exps["STATUS_KEYS"] = STATUS_KEYS;
		exps["kindLabel"] = kindLabel;
		exps["statusLabel"] = statusLabel;
		exps["sourceTextKey"] = sourceTextKey;
		exps["riskTextOf"] = riskTextOf;
		exps["MemoryBadges"] = MemoryBadges;
		exps["MemoryDetailView"] = MemoryDetailView;
		return exps;
	})();
		//#endregion
		//#region lib/client/browse-card.js
	var mod_browse_card_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var api = mod_runtime_js["api"];
		var copyText = mod_runtime_js["copyText"];
		var fmtWhen = mod_runtime_js["fmtWhen"];
		var fmtCount = mod_runtime_js["fmtCount"];
		var Banner = mod_components_js["Banner"];
		var Empty = mod_components_js["Empty"];
		var Skeleton = mod_components_js["Skeleton"];
		var Icon = mod_components_js["Icon"];
		var Badge = mod_components_js["Badge"];
		var SearchBox = mod_components_js["SearchBox"];
		var MemoryDetailView = mod_browse_detail_js["MemoryDetailView"];
		var MemoryBadges = mod_browse_detail_js["MemoryBadges"];
/**
 * 记忆页(§18)：三个子视图共用一套主从布局。
 *
 *  - 主题笔记：只列现行工作区主题笔记，主从浏览；归档、恢复、彻底隐藏都在详情里；
 *  - 刚说过的话：只读热缓冲原文，按工作区 / 时间 / 字面词筛选。
 * 旧式事件/未决与整理层旧主题概览已随旧记忆通道退役。
 *
 * 列表刷新失败保留上次结果并标明；详情加载/写操作失败在详情栏就地显示，不丢到列表顶部。
 */

const PAGE = 50;
const HOT_PAGE = 20;

const STATUS_TABS = [["all", "memAll"], ["active", "memActive"], ["archived", "memArchived"]];
const SORTS = [["new", "memSortNew"], ["old", "memSortOld"], ["importance", "memSortImportance"]];
const HOT_RANGES = [["all", "memHotRangeAll"], ["1", "memHotRange1"], ["7", "memHotRange7"], ["30", "memHotRange30"]];
const SUBVIEWS = [["long", "memViewLong", "memViewLongHint"], ["hot", "memViewHot", "memViewHotHint"]];

function mergeWorkspaces(previous, incoming) {
	const map = new Map();
	for (const row of Array.isArray(previous) ? previous : []) {
		if (row && typeof row === "object" && row.id !== undefined) map.set(String(row.id), { ...row });
	}
	for (const row of Array.isArray(incoming) ? incoming : []) {
		if (row && typeof row === "object" && row.id !== undefined) {
			const existing = map.get(String(row.id));
			map.set(String(row.id), { ...(existing ?? {}), ...row, count: row.count ?? existing?.count ?? 0 });
		}
	}
	return [...map.values()];
}

function hotRangeSince(range) {
	const days = Number(range);
	if (!Number.isFinite(days) || days <= 0) return undefined;
	return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

// ── 长期记忆 ──────────────────────────────────────────────────────────────

function MemoryRow({ row, t, selected, showScore, onOpen }) {
	const { h } = react;
	const content = typeof row.content === "string" ? row.content : "";
	const isNote = row.kind === "note";
	const noteTitle = typeof row.title === "string" && row.title.trim() !== "" ? row.title : t("memKindNote");
	const noteScope = typeof row.scopeNote === "string" ? row.scopeNote : "";
	const summary = isNote && Array.isArray(row.blocks)
		? row.blocks.find((block) => block?.role === "summary" && typeof block?.text === "string" && block.text !== "")
		: undefined;
	const noteBody = summary?.text ?? content;
	const shownTime = isNote ? (row.updatedAt ?? row.createdAt) : row.createdAt;
	const branchNames = isNote && Array.isArray(row.branchNames)
		? row.branchNames.filter((name) => typeof name === "string" && name.trim() !== "")
		: (typeof row.branchName === "string" && row.branchName.trim() !== "" ? [row.branchName] : []);
	const open = () => onOpen(row);
	return h("div", {
		className: "mem-item" + (selected ? " mem-item-active" : ""),
		role: "button", tabIndex: 0, "aria-pressed": selected === true,
		"data-memory-id": row.id,
		"data-memory": row.id,
		"data-memory-kind": row.kind ?? "",
		onClick: open,
		onKeyDown: (event) => {
			if (event?.key === "Enter" || event?.key === " ") { event.preventDefault?.(); open(); }
		},
	}, [
		h("div", { key: "main", className: "mem-item-main" }, [
			h("div", { key: "content", className: "mem-item-content" + (isNote ? " mem-item-note-content" : ""), "data-note-row": isNote ? "true" : undefined },
				isNote ? [
					h("span", { key: "title", className: "mem-item-note-title", "data-note-title": "true" }, noteTitle),
					noteScope === "" ? null : h("span", { key: "scope", className: "mem-item-note-scope", "data-note-scope": "true" }, t("memNoteScope") + ": " + noteScope),
					noteBody === "" ? null : h("span", { key: "body", className: "mem-item-note-body" }, noteBody),
				] : (content === "" ? t("commonNoData") : content)),
			h("div", { key: "meta", className: "mem-item-meta" }, [
				h("span", { key: "badges", className: "mem-item-badges" }, h(MemoryBadges, { row, t })),
				row.workspaceLabel ? h("span", { key: "ws", className: "mem-item-workspace", title: String(row.workspaceLabel) }, String(row.workspaceLabel)) : null,
				branchNames.length > 0 ? h("span", { key: "branches", className: "mem-item-branch", title: t("memFieldBranchNames") + ": " + branchNames.join("、") }, t("memFieldBranchNames") + ": " + branchNames.join("、")) : null,
				h("span", { key: "time", className: "mem-item-time", title: String(shownTime ?? "") }, fmtWhen(shownTime)),
				showScore && row.score !== undefined && row.score !== null && Number.isFinite(Number(row.score))
					? h("span", { key: "score", className: "mem-item-num" }, t("memScore") + " " + Number(row.score).toFixed(2))
					: null,
			]),
		]),
		h("span", { key: "chev", className: "mem-item-chevron", "aria-hidden": "true" }, h(Icon, { name: "chevron", size: 13 })),
	]);
}

function LongTermView({ t, refreshKey, deepLink, store, overview, workspaces, onWorkspaces, hiddenIds, hideSeq }) {
	const { h, useState, useEffect } = react;
	const [rows, setRows] = useState([]);
	const [total, setTotal] = useState(0);
	const [facets, setFacets] = useState(null);
	const [status, setStatus] = useState("all");
	const [workspaceId, setWorkspaceId] = useState("");
	const [sort, setSort] = useState("new");
	const [query, setQuery] = useState("");
	const [semantic, setSemantic] = useState(false);
	const [searchMeta, setSearchMeta] = useState(null);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [error, setError] = useState("");
	const [loadMoreError, setLoadMoreError] = useState("");
	const [selected, setSelected] = useState(null);
	const [detail, setDetail] = useState({ loading: false, error: "", row: null, data: null });
	const [busyId, setBusyId] = useState("");
	const [actionError, setActionError] = useState("");
	const [copied, setCopied] = useState("");
	const [hideConfirm, setHideConfirm] = useState("");
	const [expand, setExpand] = useState({ open: false, loading: false, error: "", text: "" });
	const [seq] = useState(() => ({ n: 0 }));
	const [detailSeq] = useState(() => ({ n: 0, selectedId: null }));
	const [expandSeq] = useState(() => ({ n: 0 }));
	const [live] = useState(() => ({ busyId: "" }));
	// 已确认彻底隐藏的记录 id:本页立即剔除行/详情正文,并过滤晚到的旧响应;不依赖重载是否成功。
	const [hiddenSet] = useState(() => new Set());

	function reload(offset = 0) {
		const mine = ++seq.n;
		const needle = query.trim();
		if (offset === 0) {
			setLoading(true);
			setError("");
			setLoadMoreError("");
		} else {
			setLoadingMore(true);
			setLoadMoreError("");
		}
		if (semantic && needle === "") {
			setRows([]);
			setTotal(0);
			setFacets(null);
			setSearchMeta(null);
			setLoading(false);
			setLoadingMore(false);
			return;
		}
		if (semantic && needle !== "") {
			api("search", { query: needle, limit: 50, scope: "memory" })
				.then((body) => {
					if (mine !== seq.n) return;
					const hits = (Array.isArray(body.rows) ? body.rows : [])
						.filter((row) => row !== null && typeof row === "object" && !hiddenSet.has(row.id));
					setRows(hits);
					setTotal(hits.length);
					setFacets(null);
					setSearchMeta({
						matchedBy: body.matchedBy === "semantic" ? "semantic" : "literal",
					});
					setError("");
					setLoading(false);
					setLoadingMore(false);
				})
				.catch((reason) => {
					if (mine !== seq.n) return;
					// 语义搜索 fail-closed:失败时清掉旧/空的搜索行,只展示明确错误;不回退字面结果。
					if (semantic) {
						setRows([]);
						setTotal(0);
						setFacets(null);
						setSearchMeta(null);
					}
					setError(String(reason?.message ?? reason));
					setLoading(false);
					setLoadingMore(false);
					if (offset > 0) setLoadMoreError(String(reason?.message ?? reason));
				});
			return;
		}
		setSearchMeta(null);
		api("list", {
			scope: "memory",
			status: status === "all" ? undefined : status,
			workspaceId: workspaceId === "" ? undefined : workspaceId,
			query: needle === "" ? undefined : needle,
			sort,
			offset,
			limit: PAGE,
		})
			.then((body) => {
				if (mine !== seq.n) return;
				const incoming = (Array.isArray(body.rows) ? body.rows : [])
					.filter((row) => row !== null && typeof row === "object" && !hiddenSet.has(row.id));
				setRows((prev) => (offset > 0 ? [...prev, ...incoming] : incoming));
				setTotal(Number.isFinite(Number(body.total)) ? Number(body.total) : incoming.length);
				const nextFacets = body.facets !== null && typeof body.facets === "object" ? body.facets : null;
				setFacets(nextFacets);
				if (nextFacets !== null && Array.isArray(nextFacets.workspaces) && typeof onWorkspaces === "function") {
					onWorkspaces(nextFacets.workspaces);
				}
				setError("");
				setLoading(false);
				setLoadingMore(false);
			})
			.catch((reason) => {
				if (mine !== seq.n) return;
				const message = String(reason?.message ?? reason);
				if (offset > 0) setLoadMoreError(message);
				else setError(message);
				setLoading(false);
				setLoadingMore(false);
			});
	}

	useEffect(() => {
		const incoming = Array.isArray(hiddenIds) ? hiddenIds : [];
		let changed = false;
		for (const id of incoming) {
			if (typeof id === "string" && id !== "" && !hiddenSet.has(id)) {
				hiddenSet.add(id);
				changed = true;
			}
		}
		if (!changed) return;
		// 另一页签隐藏了同源笔记/记忆:不等重载先剔除旧行;详情正展示受影响项则立即关闭并作废在途请求。
		setRows((prev) => prev.filter((row) => !hiddenSet.has(row.id)));
		setHideConfirm((prev) => (prev !== "" && hiddenSet.has(prev) ? "" : prev));
		if ((detailSeq.selectedId !== null && hiddenSet.has(detailSeq.selectedId))
			|| (selected !== null && typeof selected?.id === "string" && hiddenSet.has(selected.id))) {
			back();
		}
	}, [hideSeq, hiddenIds]);

	// 筛选/排序/页头刷新立即生效；文字搜索防抖 250ms。
	useEffect(() => {
		const timer = setTimeout(() => reload(0), query.trim() === "" ? 0 : 250);
		return () => clearTimeout(timer);
	}, [status, workspaceId, sort, semantic, query, refreshKey]);


	useEffect(() => {
		if (!deepLink || typeof deepLink.id !== "string" || deepLink.id === "") return;
		openDetail({ id: deepLink.id });
	}, [deepLink?.at]);

	useEffect(() => {
		if (hideConfirm === "") return undefined;
		if (typeof document === "undefined" || typeof document.addEventListener !== "function") return undefined;
		const onKeyDown = (event) => { if (event.key === "Escape") setHideConfirm(""); };
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [hideConfirm]);

	useEffect(() => () => { seq.n += 1; detailSeq.n += 1; expandSeq.n += 1; }, []);

	const applyDetail = (data, fallbackRow) => {
		const row = data !== null && typeof data === "object" && data.row !== null && typeof data.row === "object"
			? data.row : fallbackRow;
		setSelected(row);
		setDetail({ loading: false, error: "", row, data });
	};

	function openDetail(row) {
		const mine = ++detailSeq.n;
		detailSeq.selectedId = row.id;
		expandSeq.n += 1;
		setSelected(row);
		setHideConfirm("");
		setActionError("");
		setCopied("");
		setExpand({ open: false, loading: false, error: "", text: "" });
		setDetail({ loading: true, error: "", row: null, data: null });
		api("detail", { id: row.id })
			.then((data) => {
				if (mine !== detailSeq.n) return;
				if (data.ok !== true) throw new Error(data.error ?? t("memDetailError"));
				applyDetail(data, row);
			})
			.catch((reason) => {
				if (mine !== detailSeq.n) return;
				setDetail({ loading: false, error: String(reason?.message ?? reason), row: null, data: null });
			});
	}

	const retryDetail = () => { if (selected !== null) openDetail(selected); };

	function back() {
		detailSeq.n += 1;
		detailSeq.selectedId = null;
		expandSeq.n += 1;
		setSelected(null);
		setHideConfirm("");
		setActionError("");
		setCopied("");
		setExpand({ open: false, loading: false, error: "", text: "" });
		setDetail({ loading: false, error: "", row: null, data: null });
	}

	const refreshSelected = (id, fallbackRow) => {
		const mine = ++detailSeq.n;
		expandSeq.n += 1;
		setExpand({ open: false, loading: false, error: "", text: "" });
		setDetail((prev) => ({ ...prev, loading: true, error: "" }));
		api("detail", { id })
			.then((data) => {
				if (mine !== detailSeq.n) return;
				if (data.ok !== true) throw new Error(data.error ?? t("memDetailError"));
				applyDetail(data, fallbackRow);
			})
			.catch((reason) => {
				if (mine !== detailSeq.n) return;
				setDetail((prev) => ({ ...prev, loading: false, error: String(reason?.message ?? reason) }));
			});
	};

	const act = (action, row, extra) => {
		const viewToken = detailSeq.selectedId === row.id ? detailSeq.n : 0;
		live.busyId = row.id;
		setBusyId(row.id);
		setHideConfirm("");
		setActionError("");
		api(action, { id: row.id, ...(extra ?? {}) })
			.then((resp) => {
				if (live.busyId === row.id) {
					live.busyId = "";
					setBusyId("");
				}
				const stillViewing = viewToken !== 0 && detailSeq.selectedId === row.id && detailSeq.n === viewToken;
				const isHide = action === "hide" || resp?.hidden === true;
				if (isHide) {
					// 按响应目标 id + notesAffected 本地剔除受影响行;详情正在展示其中任一项就立即关闭清空。
					const affected = new Set([row.id]);
					if (typeof resp?.id === "string" && resp.id !== "") affected.add(resp.id);
					if (Array.isArray(resp?.notesAffected)) {
						for (const id of resp.notesAffected) {
							if (typeof id === "string" && id !== "") affected.add(id);
						}
					}
					for (const id of affected) hiddenSet.add(id);
					setRows((prev) => prev.filter((item) => !affected.has(item.id)));
					const viewingAffected = detailSeq.selectedId !== null && affected.has(detailSeq.selectedId);
					if (stillViewing || viewingAffected) back();
					if (store && typeof store.afterHide === "function") store.afterHide([...affected], "memories");
					else if (store && typeof store.afterMutation === "function") store.afterMutation("memories");
					reload(0);
					return;
				}
				if (stillViewing) {
					refreshSelected(row.id, row);
				}
				reload(0);
				if (store && typeof store.afterMutation === "function") store.afterMutation("memories");
			})
			.catch((reason) => {
				if (live.busyId === row.id) {
					live.busyId = "";
					setBusyId("");
				}
				if (viewToken !== 0 && detailSeq.selectedId === row.id && detailSeq.n === viewToken) {
					setActionError(String(reason?.message ?? reason));
				}
			});
	};

	const onExpand = (data) => {
		const mine = ++expandSeq.n;
		const viewToken = detailSeq.selectedId === data.id ? detailSeq.n : 0;
		setExpand({ open: true, loading: true, error: "", text: "" });
		api("expandSource", { id: data.id })
			.then((body) => {
				if (mine !== expandSeq.n || viewToken === 0 || detailSeq.n !== viewToken || detailSeq.selectedId !== data.id) return;
				setExpand({ open: true, loading: false, error: "", text: typeof body.text === "string" ? body.text : "" });
			})
			.catch((reason) => {
				if (mine !== expandSeq.n || viewToken === 0 || detailSeq.n !== viewToken || detailSeq.selectedId !== data.id) return;
				setExpand({ open: true, loading: false, error: String(reason?.message ?? reason), text: "" });
			});
	};

	const onCopy = (text, key) => {
		copyText(text)
			.then(() => { setCopied(key); setActionError(""); })
			.catch(() => setActionError(t("commonCopyFailed")));
	};

	const toggleSemantic = () => {
		const next = !semantic;
		seq.n += 1;
		setSemantic(next);
		setRows([]);
		setTotal(0);
		setSearchMeta(null);
		setFacets(null);
		setError("");
		setLoading(next && query.trim() !== "");
	};

	const searching = query.trim() !== "";
	const semanticHits = semantic && searchMeta?.matchedBy === "semantic";
	const canPage = !semantic || !searching;
	const statusCounts = facets?.status ?? { active: 0, archived: 0 };
	const allCount = (Number(statusCounts.active) || 0) + (Number(statusCounts.archived) || 0);
	const counts = { all: allCount, active: statusCounts.active, archived: statusCounts.archived };
	const workspaceRows = Array.isArray(facets?.workspaces) ? facets.workspaces : [];
	const filtersActive = status !== "all" || workspaceId !== "" || searching;
	// 渲染时再按共享墓碑过滤一次:已确认隐藏的行即使还在旧 rows 里(重载慢/失败)也不展示正文。
	const renderHidden = new Set(hiddenSet);
	for (const id of Array.isArray(hiddenIds) ? hiddenIds : []) {
		if (typeof id === "string" && id !== "") renderHidden.add(id);
	}
	const visibleRows = rows.filter((row) => row !== null && typeof row === "object" && !renderHidden.has(row.id));
	const visibleSelected = selected !== null && typeof selected === "object" && !renderHidden.has(selected.id) ? selected : null;
	const countText = searching && semantic ? t("memSemanticShownCount", { n: visibleRows.length }) : t("memCount", { n: total });

	let empty = null;
	if (!loading && visibleRows.length === 0 && error === "") {
		if (semantic && !searching) empty = h(Empty, { key: "empty-semantic-idle", title: t("memSemanticIdleEmptyTitle"), hint: t("memSemanticIdleEmptyHint") });
		else if (searching) empty = h(Empty, {
			key: "empty-search", title: t("memNoSearchTitle"),
			hint: semantic ? t("memNoSemanticSearchHint") : t("memNoSearchHint"),
		});
		else if (filtersActive) empty = h(Empty, { key: "empty-filter", title: t("memNoFilterTitle"), hint: t("memNoFilterHint") });
		else empty = h(Empty, { key: "empty-pool", title: t("memPoolEmptyTitle"), hint: t("memPoolEmptyHint") });
	}

	const listPane = h("div", { key: "list-pane", className: "mem-list-pane" }, [
		loading && visibleRows.length === 0 ? h(Skeleton, { key: "loading", lines: 5 }) : null,
		empty,
		visibleRows.length === 0 ? null : h("div", { key: "list", className: "mem-list", "aria-busy": loading }, [
			h("div", { key: "count", className: "mem-list-head" }, [
				h("span", { key: "total", className: "mem-wrap" }, [
					countText,
					searching && semanticHits ? h(Badge, { key: "chip", tone: "info", children: t("memSemanticHits") }) : null,
				]),
				h("span", { key: "shown", className: "mem-hint" }, searching && semantic
					? t("memSemanticLimit", { max: 50 })
					: t("memShown", { shown: visibleRows.length, total })),
			]),
			...visibleRows.map((row) => h(MemoryRow, {
				key: row.id, row, t, selected: selected?.id === row.id,
				showScore: semanticHits, onOpen: (picked) => openDetail(picked),
			})),
			loadMoreError === "" ? null : h("div", { key: "more-error", className: "mem-hint mem-load-more-error", role: "alert" }, t("memHotLoadMoreFailed", { reason: loadMoreError })),
			visibleRows.length < total && canPage
				? h("button", {
					key: "more", type: "button", className: "mem-btn mem-load-more",
					"data-action": "memories-load-more", disabled: loading || loadingMore,
					onClick: () => reload(visibleRows.length),
				}, loadingMore ? t("commonLoading") : t("memLoadMore") + " (" + visibleRows.length + "/" + total + ")")
				: null,
		]),
	]);

	const detailPane = h("div", { key: "detail-pane", className: "mem-detail-pane" },
		visibleSelected !== null
			? h(MemoryDetailView, {
				row: visibleSelected, t, busy: busyId === visibleSelected.id, actionError, detail, onRetry: retryDetail,
				onBack: back, onCopy, copied, hideConfirm, onConfirmHide: setHideConfirm, act, expand, onExpand,
			})
			: h("div", { key: "placeholder", className: "mem-detail-placeholder" }, [
				h(Icon, { key: "icon", name: "memories", size: 22 }),
				h("div", { key: "title", className: "mem-detail-placeholder-title" }, t("memSelectDetail")),
				h("div", { key: "hint", className: "mem-hint" }, t("memSelectDetailHint")),
			]));

	return h("div", { className: "mem-long", "data-memory-view": "long" }, [
		h("div", { key: "toolbar", className: "mem-toolbar" }, [
			h(SearchBox, {
				key: "search", value: query, onChange: setQuery, onClear: () => setQuery(""),
				placeholder: t("memSearchPlaceholder"), label: t("memSearchPlaceholder"), clearLabel: t("commonClear"),
			}),
			h("button", {
				key: "semantic", type: "button", className: "mem-filter mem-semantic-toggle" + (semantic ? " mem-filter-active" : ""),
				"aria-pressed": semantic, "data-semantic-toggle": "1", title: t("memSemanticToggleHint"),
				onClick: toggleSemantic,
			}, t("memSemanticToggle")),
			h("select", {
				key: "sort", className: "mem-select", value: sort, disabled: semantic,
				"aria-label": t("memSortLabel"), "data-sort": "long",
				onChange: (event) => setSort(event.target.value),
			}, SORTS.map(([value, label]) => h("option", { key: value, value }, t(label)))),
		]),
		semantic ? h("div", { key: "semantic-note", className: "mem-hint", "data-semantic-note": searching ? "active" : "idle" },
			searching ? t("memSemanticHint") : t("memSemanticIdleHint")) : null,
		h("div", { key: "filters", className: "mem-filters", role: "group", "aria-label": t("memFiltersLabel") }, [
			h("div", { key: "status", className: "mem-filter-group" }, STATUS_TABS.map(([value, label]) => h("button", {
				key: value, type: "button", className: "mem-filter" + (status === value ? " mem-filter-active" : ""),
				"aria-pressed": status === value, disabled: semantic, "data-filter-status": value,
				onClick: () => setStatus(value),
			}, [t(label), facets === null ? null : h("span", { key: "n", className: "mem-filter-count" }, String(counts[value] ?? 0))]))),
			h("select", {
				key: "workspace", className: "mem-select", value: workspaceId, disabled: semantic,
				"aria-label": t("memWorkspaceLabel"), "data-filter-workspace": "long-select",
				onChange: (event) => setWorkspaceId(event.target.value),
			}, [
				h("option", { key: "all", value: "" }, t("memWorkspaceAll")),
				...workspaceRows.map((row) => h("option", { key: row.id, value: row.id }, `${row.label ?? row.id} (${row.count ?? 0})`)),
			]),
		]),
		error === "" ? null : h(Banner, {
			key: "error", tone: "error", title: visibleRows.length > 0 ? t("commonError") : t("commonError"),
			children: visibleRows.length > 0 ? t("memListStale", { reason: error }) : error,
			action: h("button", { key: "retry", type: "button", className: "mem-btn mem-btn-sm", "data-action": "memories-retry", onClick: () => reload(0) }, t("commonRetry")),
		}),
		h("div", { key: "split", className: "mem-split" + (selected !== null ? " has-detail" : "") }, [listPane, detailPane]),
	]);
}

// ── 热缓冲(只读)───────────────────────────────────────────────────────────

function HotView({ t, refreshKey, workspaces }) {
	const { h, useState, useEffect } = react;
	const [rows, setRows] = useState([]);
	const [total, setTotal] = useState(0);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [error, setError] = useState("");
	const [loadMoreError, setLoadMoreError] = useState("");
	const [query, setQuery] = useState("");
	const [workspaceId, setWorkspaceId] = useState("");
	const [range, setRange] = useState("all");
	const [selected, setSelected] = useState(null);
	const [detail, setDetail] = useState({ loading: false, error: "", row: null, data: null });
	const [copied, setCopied] = useState("");
	const [actionError, setActionError] = useState("");
	const [expand, setExpand] = useState({ open: false, loading: false, error: "", text: "" });
	const [seq] = useState(() => ({ n: 0 }));
	const [detailSeq] = useState(() => ({ n: 0, selectedId: null }));
	const [expandSeq] = useState(() => ({ n: 0 }));

	function reload(offset = 0) {
		const mine = ++seq.n;
		if (offset === 0) { setLoading(true); setError(""); setLoadMoreError(""); }
		else { setLoadingMore(true); setLoadMoreError(""); }
		const needle = query.trim();
		api("hotList", {
			query: needle === "" ? undefined : needle,
			workspaceId: workspaceId === "" ? undefined : workspaceId,
			since: hotRangeSince(range),
			limit: HOT_PAGE,
			offset,
		})
			.then((body) => {
				if (mine !== seq.n) return;
				const incoming = Array.isArray(body.rows) ? body.rows : [];
				setRows((prev) => (offset > 0 ? [...prev, ...incoming] : incoming));
				setTotal(Number.isFinite(Number(body.total)) ? Number(body.total) : incoming.length);
				setError(""); setLoading(false); setLoadingMore(false);
			})
			.catch((reason) => {
				if (mine !== seq.n) return;
				const message = String(reason?.message ?? reason);
				if (offset > 0) setLoadMoreError(message); else setError(message);
				setLoading(false); setLoadingMore(false);
			});
	}

	useEffect(() => {
		const timer = setTimeout(() => reload(0), query.trim() === "" ? 0 : 200);
		return () => clearTimeout(timer);
	}, [query, workspaceId, range, refreshKey]);

	useEffect(() => () => { seq.n += 1; detailSeq.n += 1; expandSeq.n += 1; }, []);

	const detailOf = (data, fallback) => {
		const row = data !== null && typeof data === "object" && data.row !== null && typeof data.row === "object" ? data.row : fallback;
		setSelected(row);
		setDetail({ loading: false, error: "", row, data });
	};

	const openDetail = (row) => {
		const mine = ++detailSeq.n;
		detailSeq.selectedId = row.id;
		expandSeq.n += 1;
		setSelected(row);
		setDetail({ loading: true, error: "", row: null, data: null });
		setCopied("");
		setActionError("");
		setExpand({ open: false, loading: false, error: "", text: "" });
		api("detail", { id: row.id })
			.then((data) => {
				if (mine !== detailSeq.n) return;
				if (data.ok !== true) throw new Error(data.error ?? t("memDetailError"));
				detailOf(data, row);
			})
			.catch((reason) => {
				if (mine !== detailSeq.n) return;
				setDetail({ loading: false, error: String(reason?.message ?? reason), row: null, data: null });
			});
	};

	const back = () => {
		detailSeq.n += 1;
		detailSeq.selectedId = null;
		expandSeq.n += 1;
		setSelected(null);
		setDetail({ loading: false, error: "", row: null, data: null });
		setCopied("");
		setActionError("");
	};

	const onCopy = (text, key) => {
		copyText(text)
			.then(() => { setCopied(key); setActionError(""); })
			.catch(() => setActionError(t("commonCopyFailed")));
	};
	const onExpand = (data) => {
		const mine = ++expandSeq.n;
		const viewToken = detailSeq.selectedId === data.id ? detailSeq.n : 0;
		setExpand({ open: true, loading: true, error: "", text: "" });
		api("expandSource", { id: data.id })
			.then((body) => {
				if (mine !== expandSeq.n || viewToken === 0 || detailSeq.n !== viewToken || detailSeq.selectedId !== data.id) return;
				setExpand({ open: true, loading: false, error: "", text: typeof body.text === "string" ? body.text : "" });
			})
			.catch((reason) => {
				if (mine !== expandSeq.n || viewToken === 0 || detailSeq.n !== viewToken || detailSeq.selectedId !== data.id) return;
				setExpand({ open: true, loading: false, error: String(reason?.message ?? reason), text: "" });
			});
	};

	const fromFacets = Array.isArray(workspaces) ? workspaces : [];
	const rowWorkspaces = rows.filter((row) => row.workspaceId !== undefined && row.workspaceId !== "").map((row) => ({
		id: row.workspaceId, label: row.workspaceLabel || row.workspaceId, count: 0,
	}));
	const workspaceOptions = mergeWorkspaces(fromFacets, rowWorkspaces);
	const filtered = query.trim() !== "" || workspaceId !== "" || range !== "all";
	const countText = t("memHotCount", { total, shown: rows.length });

	let empty = null;
	if (!loading && rows.length === 0 && error === "") {
		empty = filtered
			? h(Empty, { key: "hot-no-match", title: t("memHotNoMatchTitle"), hint: t("memHotNoMatchHint") })
			: h(Empty, { key: "hot-empty", title: t("memHotEmptyTitle"), hint: t("memHotEmptyHint") });
	}

	const listPane = h("div", { key: "hot-list-pane", className: "mem-list-pane" }, [
		loading && rows.length === 0 ? h(Skeleton, { key: "loading", lines: 5 }) : null,
		empty,
		rows.length === 0 ? null : h("div", { key: "list", className: "mem-list", "aria-busy": loading }, [
			h("div", { key: "count", className: "mem-list-head" }, h("span", { key: "total", className: "mem-wrap" }, countText)),
			...rows.map((row) => h("div", {
				key: row.id, className: "mem-item" + (selected?.id === row.id ? " mem-item-active" : ""),
				role: "button", tabIndex: 0, "aria-pressed": selected?.id === row.id,
				"data-hot-id": row.id,
				onClick: () => openDetail(row),
				onKeyDown: (event) => { if (event?.key === "Enter" || event?.key === " ") { event.preventDefault?.(); openDetail(row); } },
			}, [
				h("div", { key: "main", className: "mem-item-main" }, [
					h("div", { key: "content", className: "mem-item-content" }, typeof row.excerpt === "string" && row.excerpt !== "" ? row.excerpt : t("commonNoData")),
					h("div", { key: "meta", className: "mem-item-meta" }, [
						h("span", { key: "badges", className: "mem-item-badges" }, h(MemoryBadges, { row, t, hot: true })),
						row.workspaceLabel ? h("span", { key: "ws", className: "mem-item-workspace", title: String(row.workspaceLabel) }, String(row.workspaceLabel)) : null,
						h("span", { key: "time", className: "mem-item-time" }, fmtWhen(row.createdAt)),
					]),
				]),
				h("span", { key: "chev", className: "mem-item-chevron", "aria-hidden": "true" }, h(Icon, { name: "chevron", size: 13 })),
			])),
			loadMoreError === "" ? null : h("div", { key: "more-error", className: "mem-hint mem-load-more-error", role: "alert" }, t("memHotLoadMoreFailed", { reason: loadMoreError })),
			rows.length < total ? h("button", {
				key: "more", type: "button", className: "mem-btn mem-load-more",
				"data-action": "hot-load-more", disabled: loading || loadingMore,
				onClick: () => reload(rows.length),
			}, loadingMore ? t("commonLoading") : t("memLoadMore") + " (" + rows.length + "/" + total + ")") : null,
		]),
	]);

	const detailPane = h("div", { key: "hot-detail-pane", className: "mem-detail-pane" },
		selected !== null
			? h(MemoryDetailView, {
				row: selected, t, busy: false, actionError, detail, hot: true,
				onRetry: () => openDetail(selected), onBack: back, onCopy, copied, expand, onExpand,
			})
			: h("div", { key: "placeholder", className: "mem-detail-placeholder" }, [
				h(Icon, { key: "icon", name: "clock", size: 22 }),
				h("div", { key: "title", className: "mem-detail-placeholder-title" }, t("memHotDetailTitle")),
				h("div", { key: "hint", className: "mem-hint" }, t("memHotReadOnly")),
			]));

	return h("div", { className: "mem-hot", "data-memory-view": "hot" }, [
		h("div", { key: "toolbar", className: "mem-hot-toolbar" }, [
			h(SearchBox, {
				key: "search", value: query, onChange: setQuery, onClear: () => setQuery(""),
				placeholder: t("memHotSearchPlaceholder"), label: t("memHotSearchPlaceholder"), clearLabel: t("commonClear"),
			}),
			h("select", {
				key: "range", className: "mem-select", value: range, "aria-label": t("memHotFilterLabel"),
				"data-filter-range": "hot", onChange: (event) => setRange(event.target.value),
			}, HOT_RANGES.map(([value, label]) => h("option", { key: value, value }, t(label)))),
			h("select", {
				key: "workspace", className: "mem-select", value: workspaceId, "aria-label": t("memWorkspaceLabel"),
				"data-filter-workspace": "hot-select", onChange: (event) => setWorkspaceId(event.target.value),
			}, [
				h("option", { key: "all", value: "" }, t("memWorkspaceAll")),
				...workspaceOptions.map((row) => h("option", { key: row.id, value: row.id }, row.label ?? row.id)),
			]),
		]),
		error === "" ? null : h(Banner, {
			key: "error", tone: "error", title: t("commonError"),
			children: rows.length > 0 ? t("memListStale", { reason: error }) : error,
			action: h("button", { key: "retry", type: "button", className: "mem-btn mem-btn-sm", "data-action": "hot-retry", onClick: () => reload(0) }, t("commonRetry")),
		}),
		h("div", { key: "split", className: "mem-split" + (selected !== null ? " has-detail" : "") }, [listPane, detailPane]),
	]);
}

// ── 入口：主题笔记与热缓冲两个子视图 ──────────────────────────────────────

// ── 入口 ─────────────────────────────────────────────── ────────────────────────────────────────────────────────

function BrowseCard({ t, refreshKey, target, overview, store, hiddenIds, hideSeq }) {
	const { h, useState, useEffect } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [view, setView] = useState("long");
	const [deepLink, setDeepLink] = useState(null);
	const [workspaces, setWorkspaces] = useState([]);

	useEffect(() => {
		if (target && typeof target.recordId === "string" && target.recordId !== "") {
			setView("long");
			setDeepLink({ id: target.recordId, at: target.at ?? Date.now() });
		}
	}, [target?.at, target?.recordId]);

	const rememberWorkspaces = (rows) => {
		if (Array.isArray(rows) && rows.length > 0) setWorkspaces((prev) => mergeWorkspaces(prev, rows));
	};

	const goView = (next) => {
		setView(next);
		setDeepLink(null);
	};

	const onTopicKeyDown = (event, id) => {
		const key = event?.key;
		if (key !== "ArrowRight" && key !== "ArrowLeft" && key !== "Home" && key !== "End") return;
		event.preventDefault?.();
		const ids = SUBVIEWS.map(([value]) => value);
		const at = ids.indexOf(id);
		const next = key === "Home" ? ids[0] : key === "End" ? ids[ids.length - 1]
			: ids[(at + (key === "ArrowRight" ? 1 : ids.length - 1)) % ids.length];
		goView(next);
	};

	const activeHint = SUBVIEWS.find(([id]) => id === view)?.[2] ?? "memViewLongHint";
	let body = null;
	if (view === "long") {
		body = h(LongTermView, {
			key: "long", t: tt, refreshKey, deepLink, store, overview,
			workspaces, onWorkspaces: rememberWorkspaces, hiddenIds, hideSeq,
		});
	} else {
		body = h(HotView, { key: "hot", t: tt, refreshKey, workspaces });
	}

	return h("div", { className: "mem-console", "data-memory-active-view": view }, [
		h("div", { key: "viewbar", className: "mem-viewbar" }, [
			h("div", { key: "tabs", className: "mem-subnav", role: "tablist", "aria-label": tt("memViewsLabel") }, SUBVIEWS.map(([id, label]) => h("button", {
				key: id, id: "mem-subtab-" + id, type: "button", role: "tab",
				"aria-selected": view === id, tabIndex: view === id ? 0 : -1,
				className: "mem-subtab" + (view === id ? " mem-subtab-active" : ""),
				"data-mem-view": id,
				onClick: () => goView(id),
				onKeyDown: (event) => onTopicKeyDown(event, id),
			}, tt(label)))),
			h("p", { key: "hint", className: "mem-hint mem-view-hint", "data-mem-view-hint": view }, tt(activeHint)),
		]),
		body,
	]);
}
		exps.default = BrowseCard;
		exps["BrowseCard"] = BrowseCard;
		return exps;
	})();
		//#endregion
		//#region lib/client/recall-views.js
	var mod_recall_views_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var fmtShortTime = mod_runtime_js["fmtShortTime"];
		var Card = mod_components_js["Card"];
		var Chip = mod_components_js["Chip"];
		var Badge = mod_components_js["Badge"];
		var Icon = mod_components_js["Icon"];
		var kindLabel = mod_browse_detail_js["kindLabel"];
		var statusLabel = mod_browse_detail_js["statusLabel"];
/**
 * 召回试验台的展示层(自 recall-card.js 拆出,行为不变)。
 *
 * 只放纯展示组件与格式化:摘要项 / 闸门 chip / 泳道徽章 / 指标 / 七项系数 / 命中行 /
 * 注入预览卡,以及 fmtFixed / fmtCoef 与 PART_KEYS。不调 hook、不发请求;
 * 面板状态与 recallPreview 请求仍留在 recall-card.js。
 *
 * 2026-11-24 裁决:检索是纯向量单路,所以泳道徽章只有「向量」这一枚,指标里也没有
 * 重排以外的原始归因分(只有粗召回 `cos`,不作准入门槛)。
 */
// 类型 / 状态枚举 → 词典只在 browse-detail.js 维护一份:召回命中与记忆列表必须说同一套话,
// 各写一张映射表迟早一处改了一处漏。

// ── 格式化小工具 ─────────────────────────────────────────────────────────

/** 固定小数位;非数值一律 "—"(缺字段时不显示 NaN)。 */
function fmtFixed(value, digits) {
	const n = Number(value);
	return Number.isFinite(n) ? n.toFixed(digits) : "—";
}

/** 排序系数:最多 3 位小数并去掉尾零(1.100 → 1.1)。 */
function fmtCoef(value) {
	const n = Number(value);
	if (!Number.isFinite(n)) return "—";
	return String(Math.round(n * 1000) / 1000);
}

/** 非负数字(含数字串);缺失 / null / 布尔 / NaN 一律 null,绝不编造 0。 */
function numOrNull(value) {
	if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
	if (typeof value === "string" && value.trim() !== "") {
		const n = Number(value);
		return Number.isFinite(n) && n >= 0 ? n : null;
	}
	return null;
}

/** 正数(维度用):0 / 缺失都算未知。 */
function positiveOrNull(value) {
	const n = numOrNull(value);
	return n !== null && n > 0 ? n : null;
}

/** 非空文本;缺失 / 空白一律 null。 */
function textOrNull(value) {
	return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * 把一次 recallPreview 响应里的诊断/摘要事实归一化。
 *
 * 新宿主(API-05)在 `diagnostics` 里给 `{ vectorModel, unvectored, dimMismatch, candidates,
 * vectorHits, vectorRan }`,缺失值为 null;旧宿主没有 `diagnostics` 与 `candidates` 等键,
 * 但一直有 `lanes:{pool,vector}` 与顶层 `vectorRan`。两条形状都接:
 *  - 数值字段缺失 → null(展示成「未知」,绝不当成 0);
 *  - 维度字段目前后端未下发,若将来补齐(dimension/queryDim/vectorDimension)自动显示,
 *    否则仍是「未知」。
 */
function recallDiagnosticsOf(result) {
	const diag = result?.diagnostics !== null && typeof result?.diagnostics === "object" ? result.diagnostics : {};
	const lanes = result?.lanes !== null && typeof result?.lanes === "object" ? result.lanes : {};
	const firstNumber = (...values) => {
		for (const value of values) {
			const n = numOrNull(value);
			if (n !== null) return n;
		}
		return null;
	};
	const firstPositive = (...values) => {
		for (const value of values) {
			const n = positiveOrNull(value);
			if (n !== null) return n;
		}
		return null;
	};
	const firstText = (...values) => {
		for (const value of values) {
			const text = textOrNull(value);
			if (text !== null) return text;
		}
		return null;
	};
	const vectorRan = typeof result?.vectorRan === "boolean"
		? result.vectorRan
		: (typeof diag.vectorRan === "boolean" ? diag.vectorRan : null);
	return {
		model: firstText(diag.vectorModel, diag.model, result?.vectorModel),
		dimension: firstPositive(diag.dimension, diag.queryDim, diag.vectorDimension, result?.dimension),
		unvectored: firstNumber(diag.unvectored, diag.unvectorized),
		dimMismatch: firstNumber(diag.dimMismatch, diag.dimensionMismatch),
		pool: firstNumber(diag.candidates, diag.poolSize, diag.pool, lanes.pool),
		vector: firstNumber(diag.vectorHits, diag.vectorCount, diag.vector, lanes.vector),
		vectorRan,
	};
}

/**
 * 合并「本次响应」与「总览兜底」的预算字段:响应里有值优先,缺的键才看总览。
 * 不把缺省值写成 0 —— 缺失保持 undefined,展示层统一显示「未知」。
 */
function mergeBudgets(resultBudgets, overviewBudgets) {
	const pick = (key) => {
		for (const source of [resultBudgets, overviewBudgets]) {
			if (source === null || source === undefined || typeof source !== "object") continue;
			const value = source[key];
			if (value !== undefined && value !== null) return value;
		}
		return undefined;
	};
	return {
		injectMaxItems: pick("injectMaxItems"),
		injectMaxChars: pick("injectMaxChars"),
		sessionInjectMaxChars: pick("sessionInjectMaxChars"),
		excerptChars: pick("excerptChars"),
	};
}

/** parts 的四项系数:顺序与 lib/rank.js 的 computeFinalScore 一致。 */
const PART_KEYS = [
	["relevance", "rcPartRelevance"],
	["time", "rcPartTime"],
	["workspace", "rcPartWorkspace"],
	["branch", "rcPartBranch"],
];

// ── 局部组件(纯函数、不调 hooks;children 走 props,见 components.js 约定)──

/** 摘要条里的一项:标签 + 值。 */
function SummaryItem({ id, label, value }) {
	const { h } = react;
	return h("span", { className: "rc-summary-item", "data-summary": id }, [
		h("span", { className: "rc-summary-label", key: "label" }, label),
		h("span", { className: "rc-summary-value", key: "value" }, value),
	]);
}

/** 诊断摘要里的一项:标签 + 值。缺失值由调用方传「未知」,这里不补 0。 */
function DiagItem({ id, label, value }) {
	const { h } = react;
	return h("span", { className: "rc-diag-item", "data-recall-diag": id }, [
		h("span", { className: "rc-diag-label", key: "label" }, label),
		h("span", { className: "rc-diag-value", key: "value" }, value),
	]);
}

/**
 * 检索诊断摘要(模型 / 维度 / 未向量化 / 维度不符)。
 * 字段缺省一律显示「未知」;「未向量化 0」「维度不符 0」这类后端明确给出的 0 照常显示。
 */
function RecallDiagnostics({ t, values }) {
	const { h } = react;
	const unknown = t("commonUnknown");
	const show = (value) => (value === null || value === undefined ? unknown : String(value));
	return h("div", {
		className: "rc-diag",
		"data-recall-diagnostics": true,
		role: "group",
		"aria-label": t("rcDiagTitle"),
	}, [
		h("span", { className: "rc-diag-title", key: "title" }, t("rcDiagTitle")),
		h("div", { className: "rc-diag-items", key: "items" }, [
			h(DiagItem, { key: "model", id: "model", label: t("rcDiagModel"), value: show(values?.model) }),
			h(DiagItem, { key: "dimension", id: "dimension", label: t("rcDiagDimension"), value: show(values?.dimension) }),
			h(DiagItem, { key: "unvectored", id: "unvectored", label: t("rcDiagUnvectored"), value: show(values?.unvectored) }),
			h(DiagItem, { key: "dimMismatch", id: "dimMismatch", label: t("rcDiagDimMismatch"), value: show(values?.dimMismatch) }),
		]),
	]);
}

/** 字符预算摘要:单轮与会话同时展示;缺失显示「未知」,不显示成 0。 */
function RecallBudgets({ t, budgets }) {
	const { h } = react;
	const positive = (value) => {
		const n = Number(value);
		return value !== null && value !== undefined && value !== "" && Number.isFinite(n) && n > 0 ? n : null;
	};
	const show = (value) => (value === null ? t("commonUnknown") : String(value) + " " + t("commonChars"));
	return h("div", { className: "rc-budgets", "data-recall-budgets": true }, [
		h("span", { className: "rc-budgets-title", key: "title" }, t("rcBudgetTitle")),
		h("span", { className: "rc-budget", key: "turn", "data-recall-budget": "turn" },
			t("rcBudgetTurn") + " · " + show(positive(budgets?.injectMaxChars))),
		h("span", { className: "rc-budget", key: "session", "data-recall-budget": "session" },
			t("rcBudgetSession") + " · " + show(positive(budgets?.sessionInjectMaxChars))),
	]);
}

/** 闸门参数 chip(外面包一层 span,方便测试/样式定位到具体参数)。 */
function GateChip({ id, tone, dot, title, children }) {
	const { h } = react;
	return h("span", { className: "rc-gate", "data-gate": id },
		h(Chip, { key: "chip", tone, dot, title, children }));
}

/** 泳道徽章:纯向量单路,命中给绿色;没命中留灰色并说明这是响应口径不一致(防御性展示)。 */
function LaneBadge({ t, on }) {
	const { h } = react;
	return h("span", { className: "rc-lane", "data-lane-badge": "vector" },
		h(Badge, {
			key: "badge",
			tone: on ? "ok" : "muted",
			title: on ? t("rcLaneVectorHint") : t("rcLaneMissHint"),
			children: t("rcBadgeVector"),
		}));
}

/** 命中行的一个小指标(综合分/相关性/原始分)。 */
function Metric({ id, label, value }) {
	const { h } = react;
	return h("span", { className: "rc-metric", "data-metric": id }, [
		h("span", { className: "rc-metric-label", key: "label" }, label),
		h("span", { className: "rc-metric-value", key: "value" }, value),
	]);
}

/** 七个排序系数一排(标题 attr 用中文解释,数值按 3 位小数修剪)。 */
function PartsGrid({ t, parts }) {
	const { h } = react;
	return h("div", { className: "rc-parts-wrap" }, [
		h("div", { className: "rc-parts-title", key: "title" }, t("rcPartsTitle")),
		h("div", { className: "rc-parts", key: "grid" }, PART_KEYS.map(([key, labelKey]) => h("div", {
			className: "rc-part",
			key,
			"data-part": key,
			title: t(labelKey),
		}, [
			h("span", { className: "rc-part-name", key: "name" }, key),
			h("span", { className: "rc-part-value", key: "value" }, fmtCoef(parts[key])),
		]))),
	]);
}

/** 一条命中:折叠态显示正文摘要/元数据/指标,展开后显示系数明细与命中 chunk。 */
function HitRow({ hit, rank, t, open, onToggle }) {
	const { h } = react;
	const lanes = hit.lanes ?? {};
	const parts = hit.parts !== null && typeof hit.parts === "object" ? hit.parts : null;
	const chunk = typeof hit.chunk === "string" ? hit.chunk : "";
	return h("div", {
		className: "rc-hit" + (open ? " rc-hit-open" : ""),
		"data-hit-id": hit.id ?? String(rank),
		role: "button",
		tabIndex: 0,
		"aria-expanded": open,
		onClick: onToggle,
		onKeyDown: (e) => {
			// 只处理行本身获得焦点时的键;行内没有可交互子元素,但保持与浏览器页一致的防御。
			if (e.target !== e.currentTarget) return;
			if (e.key !== "Enter" && e.key !== " ") return;
			e.preventDefault();
			onToggle();
		},
	}, [
		h("div", { className: "rc-hit-head", key: "head" }, [
			h("span", { className: "rc-rank", key: "rank" }, String(rank)),
			h("div", { className: "rc-hit-main", key: "main" }, [
				h("div", { className: "rc-hit-content", key: "content" }, hit.content ?? t("commonEmpty")),
				h("div", { className: "rc-hit-meta", key: "meta" }, [
					hit.kind === undefined ? null : h("span", { className: "rc-hit-kind", key: "kind" }, kindLabel(t, hit.kind)),
					hit.status === undefined ? null : h("span", { key: "status" }, statusLabel(t, hit.status)),
					hit.workspaceLabel === undefined ? null : h("span", { key: "ws" }, hit.workspaceLabel),
					h("span", { className: "rc-hit-time", key: "time" }, fmtShortTime(hit.eventTime ?? hit.createdAt)),
					h("span", { className: "rc-lanes", key: "lanes" }, [
						h(LaneBadge, { key: "vector", t, on: lanes.vector === true }),
					]),
				]),
				h("div", { className: "rc-hit-metrics", key: "metrics" }, [
					h(Metric, { key: "score", id: "score", label: t("rcMetricScore"), value: fmtFixed(hit.score, 2) }),
					h(Metric, { key: "relevance", id: "relevance", label: t("rcMetricRelevance"), value: fmtFixed(hit.relevance, 3) }),
					h(Metric, { key: "cos", id: "cos", label: t("rcMetricCos"), value: fmtFixed(hit.cos, 3) }),
				]),
			]),
			h("span", { className: "rc-chevron", key: "chev", "aria-hidden": "true" }, h(Icon, { name: "chevron", size: 12 })),
		]),
		open
			? h("div", { className: "rc-hit-body", key: "body" }, [
				parts === null
					? h("div", { className: "rc-chunk-empty", key: "noparts" }, t("rcPartsEmpty"))
					: h(PartsGrid, { key: "parts", t, parts }),
				h("div", { className: "rc-chunk", key: "chunk" }, [
					h("span", { className: "rc-chunk-label", key: "label" }, t("rcChunkTitle")),
					chunk === ""
						? h("span", { className: "rc-chunk-empty", key: "empty" }, t("rcChunkEmpty"))
						: h("pre", { className: "rc-chunk-text", key: "text" }, chunk),
				]),
			])
			: null,
	]);
}

/**
 * 注入预览卡:等宽显示 `preview.lines`,脚注是字符预算。
 * 超预算时脚注标红(防御性:预览本该按预算裁剪,超了说明口径不一致)。
 */
function PreviewCard({ t, preview, budgets }) {
	const { h } = react;
	// header 是注入正文的固定前缀(宿主拼的"以下是历史记忆"提示),属于预览的一部分。
	const header = typeof preview.header === "string" ? preview.header : "";
	const lines = Array.isArray(preview.lines) ? preview.lines : [];
	const charsRaw = Number(preview.chars);
	const chars = Number.isFinite(charsRaw) ? charsRaw : lines.join("").length;
	const maxChars = Number(budgets?.injectMaxChars);
	const hasMaxChars = Number.isFinite(maxChars) && maxChars > 0;
	const over = hasMaxChars && chars > maxChars;
	const maxItems = Number(budgets?.injectMaxItems);
	const hasMaxItems = Number.isFinite(maxItems) && maxItems > 0;
	return h(Card, {
		title: t("rcPreviewTitle"),
		sub: t("rcPreviewSub"),
		children: [
			header === "" && lines.length === 0
				? h("div", { className: "rc-preview-empty", key: "empty" }, t("rcPreviewEmpty"))
				: h("div", { className: "rc-preview-lines", key: "lines" }, [
					header === "" ? null : h("div", { className: "rc-preview-header", key: "header" }, header),
					...lines.map((line, index) => h("div", {
						className: "rc-preview-line",
						key: index,
						"data-preview-line": String(index),
					}, String(line))),
				]),
			h("div", {
				className: "rc-preview-foot" + (over ? " rc-preview-over" : ""),
				key: "foot",
				"data-preview-foot": true,
			}, [
				h("span", { className: "rc-preview-budget", key: "budget", "data-preview-budget": "chars" }, hasMaxChars
					? t("rcPreviewBudget", { chars, max: maxChars })
					: String(chars) + " " + t("commonChars")),
				over ? h("span", { className: "rc-preview-over-tag", key: "over" }, t("rcPreviewOver", { over: chars - maxChars })) : null,
				hasMaxItems ? h("span", { key: "items" }, t("rcPreviewItemBudget", { n: lines.length, max: maxItems })) : null,
			]),
		],
	});
}
		exps["fmtCoef"] = fmtCoef;
		exps["recallDiagnosticsOf"] = recallDiagnosticsOf;
		exps["mergeBudgets"] = mergeBudgets;
		exps["SummaryItem"] = SummaryItem;
		exps["RecallDiagnostics"] = RecallDiagnostics;
		exps["RecallBudgets"] = RecallBudgets;
		exps["GateChip"] = GateChip;
		exps["HitRow"] = HitRow;
		exps["PreviewCard"] = PreviewCard;
		return exps;
	})();
		//#endregion
		//#region lib/client/recall-card.js
	var mod_recall_card_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var api = mod_runtime_js["api"];
		var fmtWhen = mod_runtime_js["fmtWhen"];
		var Card = mod_components_js["Card"];
		var Banner = mod_components_js["Banner"];
		var Chip = mod_components_js["Chip"];
		var Empty = mod_components_js["Empty"];
		var Skeleton = mod_components_js["Skeleton"];
		var Icon = mod_components_js["Icon"];
		var fmtCoef = mod_recall_views_js["fmtCoef"];
		var SummaryItem = mod_recall_views_js["SummaryItem"];
		var GateChip = mod_recall_views_js["GateChip"];
		var HitRow = mod_recall_views_js["HitRow"];
		var PreviewCard = mod_recall_views_js["PreviewCard"];
		var RecallDiagnostics = mod_recall_views_js["RecallDiagnostics"];
		var RecallBudgets = mod_recall_views_js["RecallBudgets"];
		var recallDiagnosticsOf = mod_recall_views_js["recallDiagnosticsOf"];
		var mergeBudgets = mod_recall_views_js["mergeBudgets"];
/**
 * 召回试验台(v1.15,SPEC §7.3 / §6.5)。
 *
 * 一次试验只做三件事:把查询交给宿主侧 `recallPreview`、把 embedding 候选/重排分门槛/命中/注入预览摊开
 * 给人看、结论保持只读。这里刻意不提供任何"写记忆/改状态"的入口——想改记忆去「记忆」页。
 *
 * 2026-12-21 决定:记忆只有一套机制 embedding 粗召回 → 本地重排打分;唯一门槛是重排分
 * (injectMinRelevance),所以摘要不再有关键词命中计数、闸门也只展示这一枚阈值 chip。
 *
 * 几个容易读错的点(实现时踩过的口径):
 *  - `ok:false`(检索内部失败)与 `hits: []`(检索正常但没命中)是两种状态:前者是错误,
 *    后者是空结果。runtime.api 对 `ok:false` 直接抛错,所以这里用 catch 区分;
 *  - 闸门参数来自响应(`gate`);重排分门槛对自动注入、手动召回与试验台同口径,所以注入预览
 *    近似"下一轮真的会注入什么";
 *  - 预览是按预算拼出来的,理论上不会超预算;超了要标红提示口径不一致(防御性展示)。
 */

// ── 展示层(SummaryItem / GateChip / HitRow / PreviewCard / fmtCoef…)──
// 已移到 recall-views.js:纯展示组件与格式化,面板状态与请求留在本文件。


/** 错误是否属于「隐私策略挡住了语义路」(不是检索坏了,也不是没命中)。 */
function isPrivacyBlockError(error) {
	const code = String(error?.code ?? "");
	const message = String(error?.message ?? error ?? "");
	if (/^semantic[-_]?blocked$|^privacy[-_]?blocked$|^semantic[-_]?privacy[-_]?blocked$/i.test(code)) return true;
	return /隐私.{0,12}(拦截|挡住|阻挡|阻止|策略)|privacy.{0,12}(block|policy)/i.test(message);
}

/** 上下文里的查询摘要:过长只截显示文本,完整原文留在 title。 */
function querySummaryOf(text, max = 64) {
	const value = String(text ?? "");
	return value.length > max ? value.slice(0, max) + "…" : value;
}

// ── 面板本体 ─────────────────────────────────────────────────────────────

function RecallCard({ t, overview, refreshKey }) {
	const { h, useState, useEffect } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [query, setQuery] = useState("");
	const [workspaceId, setWorkspaceId] = useState("");
	const [limitText, setLimitText] = useState("8");
	const [workspaces, setWorkspaces] = useState([]);
	const [workspacesError, setWorkspacesError] = useState("");
	const [formError, setFormError] = useState("");
	const [running, setRunning] = useState(false);
	const [error, setError] = useState("");
	const [errorBlocked, setErrorBlocked] = useState(false);
	// 一次成功试验的「数据 + 它对应的输入快照 + 时间」放同一个状态里原子替换:
	// 输入之后被改了不会清空旧结果,但上下文永远如实对应下面这份数据。
	const [outcome, setOutcome] = useState(null);
	const [expanded, setExpanded] = useState({});
	// 用稳定对象做请求序号(不引入 useRef,保持打包器/测试替身的 Hook 面不变)。
	const [wsSeq] = useState(() => ({ current: 0 }));
	const [runSeq] = useState(() => ({ current: 0 }));
	const result = outcome !== null ? outcome.data : null;

	// 工作区下拉:随页头「刷新」(refreshKey 自增)重新拉取;失败只在控件旁提示,不挡试验。
	useEffect(() => {
		const mine = ++wsSeq.current;
		setWorkspacesError("");
		api("workspaces")
			.then((resp) => {
				if (mine !== wsSeq.current) return;
				setWorkspaces(Array.isArray(resp.workspaces) ? resp.workspaces : []);
			})
			.catch((err) => {
				if (mine !== wsSeq.current) return;
				setWorkspaces([]);
				setWorkspacesError(String(err?.message ?? err));
			});
		return () => { wsSeq.current += 1; };
	}, [refreshKey, wsSeq]);

	const run = () => {
		const text = query.trim();
		const limit = Number(limitText);
		if (text === "") {
			setFormError(tt("rcQueryRequired"));
			return;
		}
		if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
			setFormError(tt("rcLimitInvalid"));
			return;
		}
		setFormError("");
		setError("");
		setErrorBlocked(false);
		setRunning(true);
		// 换一次试验就收掉旧展开,避免命中 id 相同/不同的错位展开。
		setExpanded({});
		const mine = ++runSeq.current;
		const at = new Date().toISOString();
		api("recallPreview", {
			query: text,
			...(workspaceId === "" ? {} : { workspaceId }),
			limit,
		})
			.then((data) => {
				if (mine !== runSeq.current) return;
				setOutcome({ data, query: text, workspaceId, limit, at });
				setRunning(false);
			})
			.catch((err) => {
				if (mine !== runSeq.current) return;
				setOutcome(null);
				setRunning(false);
				setErrorBlocked(isPrivacyBlockError(err));
				setError(String(err?.message ?? err));
			});
	};

	const clear = () => {
		// 作废还在路上的请求,免得清空后旧响应把结果又填回来。
		runSeq.current += 1;
		setQuery("");
		setWorkspaceId("");
		setLimitText("8");
		setFormError("");
		setError("");
		setErrorBlocked(false);
		setOutcome(null);
		setRunning(false);
		setExpanded({});
	};

	const toggleHit = (id) => setExpanded((prev) => {
		const next = { ...prev };
		if (next[id] === true) delete next[id];
		else next[id] = true;
		return next;
	});

	// 闸门/预算是"注入口径"的参数:优先用本次响应,没跑过就退回总览数据(只读展示)。
	const gate = result?.gate ?? overview?.data?.gate ?? null;
	const overviewBudgets = overview?.data?.injection?.budgets ?? null;
	const budgets = outcome !== null ? mergeBudgets(result?.budgets, overviewBudgets) : null;
	const diag = recallDiagnosticsOf(result);
	const hits = Array.isArray(result?.hits) ? result.hits : [];
	const blockedResult = result !== null
		&& (result.semanticBlocked === true || result.blocked === true || result.privacyBlocked === true);
	const unavailableResult = result !== null && !blockedResult
		&& (result.unavailable === true || result.semanticAvailable === false);
	const blockedReason = typeof result?.semanticBlockedReason === "string" ? result.semanticBlockedReason.trim() : "";
	const showResults = running || error !== "" || outcome !== null;
	// 输入(查询 / 工作区 / 条数)在这次成功运行之后被改过 → 旧结果保留但必须标注。
	const dirty = outcome !== null && (
		query.trim() !== outcome.query
		|| workspaceId !== outcome.workspaceId
		|| limitText.trim() === ""
		|| Number(limitText) !== outcome.limit
	);
	const contextQuery = outcome !== null ? outcome.query : "";
	const workspaceLabelOf = (id) => {
		if (id === "") return tt("rcWorkspaceAny");
		const hit = workspaces.find((ws) => ws !== null && typeof ws === "object" && ws.id === id);
		const label = hit !== undefined && typeof hit.label === "string" && hit.label.trim() !== "" ? hit.label : "";
		return label !== "" ? label : id;
	};

	const form = h("div", { className: "rc-form", key: "form" }, [
		h("label", { className: "rc-field", key: "query" }, [
			h("span", { className: "rc-label", key: "label" }, tt("rcQueryLabel")),
			h("textarea", {
				key: "input",
				className: "mem-input rc-query",
				rows: 2,
				value: query,
				placeholder: tt("rcQueryPlaceholder"),
				"data-recall-query": true,
				onChange: (e) => {
					setQuery(e.target.value);
					if (formError !== "") setFormError("");
				},
			}),
		]),
		h("div", { className: "rc-form-row", key: "row" }, [
			h("label", { className: "rc-field rc-field-workspace", key: "workspace" }, [
				h("span", { className: "rc-label", key: "label" }, tt("rcWorkspaceLabel")),
				h("select", {
					key: "select",
					className: "mem-select rc-select",
					value: workspaceId,
					"data-recall-workspace": true,
					"aria-label": tt("rcWorkspaceLabel"),
					onChange: (e) => setWorkspaceId(e.target.value),
				}, [
					h("option", { key: "any", value: "" }, tt("rcWorkspaceAny")),
					...workspaces.map((ws) => h("option", {
						key: ws.id,
						value: ws.id,
					}, ws.label ?? ws.id)),
				]),
			]),
			h("label", { className: "rc-field rc-field-limit", key: "limit" }, [
				h("span", { className: "rc-label", key: "label" }, tt("rcLimitLabel")),
				h("input", {
					key: "input",
					className: "mem-input rc-limit",
					type: "number",
					min: 1,
					max: 20,
					step: 1,
					value: limitText,
					"data-recall-limit": true,
					"aria-label": tt("rcLimitLabel"),
					onChange: (e) => {
						setLimitText(e.target.value);
						if (formError !== "") setFormError("");
					},
				}),
			]),
			h("div", { className: "rc-actions", key: "actions" }, [
				h("button", {
					key: "run",
					type: "button",
					className: "mem-btn mem-btn-primary",
					"data-action": "recall-run",
					disabled: running,
					onClick: run,
				}, [
					h(Icon, { key: "icon", name: "spark", size: 14 }),
					tt("rcRun"),
				]),
				h("button", {
					key: "clear",
					type: "button",
					className: "mem-btn",
					"data-action": "recall-clear",
					onClick: clear,
				}, tt("rcClear")),
			]),
		]),
		h("div", { className: "mem-hint", key: "ws-hint" }, tt("rcWorkspaceHint")),
		workspacesError === ""
			? null
			: h("div", { className: "mem-msg mem-msg-error", key: "ws-error" }, tt("rcWorkspacesFailed") + ": " + workspacesError),
		formError === "" ? null : h("div", { className: "mem-msg mem-msg-error", key: "form-error" }, formError),
		showResults ? null : h("div", { className: "mem-hint", key: "idle" }, tt("rcIdleHint")),
	]);

	// 结果主体:空闲 / 运行中 / 不可用 / 隐私拦截 / 无命中 / 列表各有明确状态,
	// 别把"检索不可用"或"隐私拦截"渲染成"没有命中"。
	const resultsBody = [];
	if (outcome !== null) {
		resultsBody.push(h("div", { className: "rc-context", key: "context", "data-recall-context": true }, [
			h("span", { className: "rc-context-title", key: "title", title: tt("rcContextHint") }, tt("rcContextTitle")),
			h("span", { className: "rc-context-item rc-context-query", key: "query", "data-context": "query", title: contextQuery },
				"“" + querySummaryOf(contextQuery) + "”"),
			h("span", {
				className: "rc-context-item",
				key: "workspace",
				"data-context": "workspace",
				title: outcome.workspaceId === "" ? tt("rcWorkspaceAny") : outcome.workspaceId,
			}, tt("rcContextWorkspace", { name: workspaceLabelOf(outcome.workspaceId) })),
			h("span", { className: "rc-context-item", key: "limit", "data-context": "limit" },
				tt("rcContextLimit", { n: outcome.limit })),
			h("span", { className: "rc-context-item rc-context-time", key: "time", "data-context": "time", title: outcome.at },
				fmtWhen(outcome.at)),
		]));
		if (dirty) {
			resultsBody.push(h("div", {
				className: "rc-stale",
				key: "stale",
				"data-recall-stale": true,
				role: "status",
			}, [
				h(Icon, { key: "icon", name: "warn", size: 14 }),
				h("span", { key: "text" }, tt("rcStaleHint")),
			]));
		}
	}
	if (running) {
		resultsBody.push(h(Skeleton, { key: "loading", lines: outcome === null ? 4 : 2 }));
	}
	if (!running && error !== "") {
		if (errorBlocked) {
			resultsBody.push(h(Banner, {
				key: "blocked-error",
				tone: "warn",
				title: tt("rcBlockedTitle"),
				children: tt("rcBlockedHint") + " " + error,
				action: h("button", {
					key: "retry",
					type: "button",
					className: "mem-btn",
					"data-action": "recall-retry",
					onClick: run,
				}, tt("commonRetry")),
			}));
		} else {
			resultsBody.push(h(Banner, {
				key: "error",
				tone: "error",
				title: tt("rcUnavailable"),
				children: error,
				action: h("button", {
					key: "retry",
					type: "button",
					className: "mem-btn",
					"data-action": "recall-retry",
					onClick: run,
				}, tt("commonRetry")),
			}));
		}
	}
	if (outcome !== null) {
		// 摘要条:候选池 / 向量命中 / 向量路。缺字段显示「未知」,不伪装成 0。
		const unknown = tt("commonUnknown");
		let laneTone = "muted";
		let laneText = unknown;
		let laneHint = tt("rcVectorUnknownHint");
		if (diag.vectorRan === true) {
			laneTone = "ok";
			laneText = tt("rcVectorOn");
			laneHint = tt("rcVectorRanHint");
		} else if (diag.vectorRan === false) {
			laneText = tt("rcVectorOff");
			laneHint = tt("rcVectorOffHint");
		}
		resultsBody.push(h("div", { className: "rc-summary", key: "summary" }, [
			h(SummaryItem, { key: "pool", id: "pool", label: tt("rcSummaryPool"), value: diag.pool === null ? unknown : String(diag.pool) }),
			h(SummaryItem, { key: "vector", id: "vector", label: tt("rcSummaryVector"), value: diag.vector === null ? unknown : String(diag.vector) }),
			h("span", { className: "rc-summary-item", key: "lane", "data-summary": "lane" }, h(Chip, {
				tone: laneTone,
				dot: true,
				title: laneHint,
				children: tt("rcSummaryVectorLane") + " · " + laneText,
			})),
		]));
		resultsBody.push(h(RecallDiagnostics, { key: "diagnostics", t: tt, values: diag }));
		resultsBody.push(h(RecallBudgets, { key: "budgets", t: tt, budgets }));
		if (blockedResult) {
			resultsBody.push(h(Banner, {
				key: "blocked-result",
				tone: "warn",
				title: tt("rcBlockedTitle"),
				children: blockedReason === "" ? tt("rcBlockedHint") : blockedReason + " " + tt("rcBlockedHint"),
			}));
		}
		if (unavailableResult) {
			const reason = typeof result.error === "string" && result.error.trim() !== "" ? result.error.trim() : tt("rcUnavailableHint");
			resultsBody.push(h(Banner, {
				key: "unavailable-result",
				tone: "warn",
				title: tt("rcUnavailable"),
				children: reason,
			}));
		}
		if (gate !== null) {
			const gateOn = gate.enabled === true;
			const gateChips = [
				h(GateChip, {
					key: "gate",
					id: "gate",
					tone: gateOn ? "ok" : "muted",
					dot: true,
					title: gateOn ? tt("rcGateOnHint") : tt("rcGateOffHint"),
					children: tt("rcGate") + " · " + (gateOn ? tt("commonOn") : tt("commonOff")),
				}),
			];
			// 闸门关闭时阈值不参与判定:只留开关 chip,避免展示一条不生效的线。
			// 唯一门槛是重排分 threshold 这一枚。
			if (gateOn) {
				gateChips.push(h(GateChip, {
					key: "inject",
					id: "inject",
					tone: "muted",
					dot: false,
					title: tt("rcGateInjectHint"),
					children: tt("rcGateInject") + " · " + tt("rcRuleInject", { cos: fmtCoef(gate.threshold ?? 0) }),
				}));
			}
			resultsBody.push(h("div", { className: "rc-gates", key: "gates", "data-gates": true }, gateChips));
		}
		if (hits.length > 0) {
			resultsBody.push(h("div", { className: "rc-hits", key: "hits" }, hits.map((hit, index) => h(HitRow, {
				key: hit.id ?? String(index),
				hit,
				rank: index + 1,
				t: tt,
				open: expanded[hit.id] === true,
				onToggle: () => toggleHit(hit.id),
			}))));
		} else if (!blockedResult && !unavailableResult) {
			resultsBody.push(h(Empty, { key: "empty", title: tt("rcEmptyTitle"), hint: tt("rcEmptyHint") }));
		}
	}

	return h("div", { className: "rc-stack" }, [
		h(Card, {
			key: "experiment",
			title: tt("rcTitle"),
			sub: tt("rcSub"),
			children: [
				h(Banner, { key: "note", tone: "info", title: tt("rcReadOnly"), children: tt("rcNote") }),
				form,
			],
		}),
		showResults
			? h("div", { key: "results", "data-recall-result": true }, h(Card, {
				title: tt("rcResultTitle"),
				sub: tt("rcResultSub"),
				children: resultsBody,
			}))
			: null,
		!running && error === "" && outcome !== null && !blockedResult && !unavailableResult
			? h(PreviewCard, {
				key: "preview",
				t: tt,
				preview: result.preview ?? { chars: 0, lines: [] },
				budgets,
			})
			: null,
	]);
}
		exps.default = RecallCard;
		exps["RecallCard"] = RecallCard;
		return exps;
	})();
		//#endregion
		//#region lib/client/config-fields.js
	var mod_config_fields_js = (function () {
		var exps = {};
		var pathOf = mod_runtime_js["pathOf"];
		var getPath = mod_runtime_js["getPath"];
		var vectorState = mod_overview_health_js["vectorState"];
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
// 与总览健康卡共用同一份向量路判定(关闭/就绪/加载中/缺依赖/加载失败/缺凭据/未配全/不可用),
// 避免总览说「开」而配置诊断说「关」这类两套口径。

// ── 字段清单(原 45 项 − 已取消的 identityMaxChars = 共 44 项)──────────────────

/**
 * 记忆页可编辑的配置面。`kind` 必须与宿主 schema 类型对齐
 * (boolean→toggle / number→number / string→text|llmRoute / array→lines|workspaces / dict→dict / union→select),
 * 否则 `check-seams` ⑨ 会当场红——写错 kind 会把字符串写进 boolean 字段。
 *
 * `advanced: true` 的字段默认收在分组内的「高级选项」里(向量检索组),搜索时强制展开,
 * 避免"搜到了却看不见"。
 */
const GROUPS = [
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
const CONFIG_FIELDS = GROUPS.reduce((all, group) => all.concat(group.fields), []);

/** 全部展开 / 全部收起 / 初始折叠态:模块级常量,state 里只做不可变替换。 */
const ALL_OPEN = Object.freeze(Object.fromEntries(GROUPS.map((group) => [group.id, true])));
const ALL_CLOSED = Object.freeze(Object.fromEntries(GROUPS.map((group) => [group.id, false])));
const INITIAL_OPEN = Object.freeze(Object.fromEntries(GROUPS.map((group) => [group.id, group.defaultOpen !== false])));

// ── 字段 / 搜索 / 诊断的纯函数 ─────────────────────────────────────────────

/**
 * 字段标签 key:`label` 显式覆盖优先;否则 `f_` + 路径最后一段
 * (嵌套字段如 semanticSearch.baseUrl → f_baseUrl)。
 * 模型路由两项的末段是 extract / overview,跟提炼开关的 f_extractEnabled 不是一回事,
 * 所以它们用 `label` 指到 f_llmExtract / f_llmOverview。
 */
const labelKeyOf = (def) => (
	typeof def.label === "string" && def.label !== "" ? def.label : "f_" + def.key.split(".").pop()
);

/** 字段说明 key:`desc` 显式覆盖优先;否则 `label+'_desc'`。 */
const descKeyOf = (def) => (
	typeof def.desc === "string" && def.desc !== "" ? def.desc : labelKeyOf(def) + "_desc"
);

/** 该字段是否被用户显式覆盖(user 层有值即覆盖)。 */
function fieldOverridden(user, key) {
	return getPath(user ?? {}, pathOf(key)) !== undefined;
}

/** 搜索命中:中文标签 / 说明 / 完整键名 / 末段键名,大小写不敏感。 */
function matchesField(t, def, query) {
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
function coversWorkspace(workspaceId, entries) {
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
const WORKSPACE_PICKERS = Object.freeze({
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
function workspacePickerOf(def) {
	const name = typeof def?.picker === "string" ? def.picker : "";
	return WORKSPACE_PICKERS[name] ?? WORKSPACE_PICKERS.disabled;
}

/**
 * 勾选框是否选中。停用列表存「被停用」、隐私列表存「被隐私」——同一个前缀匹配,
 * 勾选态的方向由 `picker.selected` 决定。
 */
function isWorkspaceChecked(workspaceId, entries, picker) {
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
function diagnoseConfig(t, rawValue, overviewData) {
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
		exps["GROUPS"] = GROUPS;
		exps["CONFIG_FIELDS"] = CONFIG_FIELDS;
		exps["ALL_OPEN"] = ALL_OPEN;
		exps["ALL_CLOSED"] = ALL_CLOSED;
		exps["INITIAL_OPEN"] = INITIAL_OPEN;
		exps["labelKeyOf"] = labelKeyOf;
		exps["descKeyOf"] = descKeyOf;
		exps["fieldOverridden"] = fieldOverridden;
		exps["matchesField"] = matchesField;
		exps["coversWorkspace"] = coversWorkspace;
		exps["WORKSPACE_PICKERS"] = WORKSPACE_PICKERS;
		exps["workspacePickerOf"] = workspacePickerOf;
		exps["isWorkspaceChecked"] = isWorkspaceChecked;
		exps["diagnoseConfig"] = diagnoseConfig;
		return exps;
	})();
		//#endregion
		//#region lib/client/config-editors.js
	var mod_config_editors_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var api = mod_runtime_js["api"];
		var pathOf = mod_runtime_js["pathOf"];
		var getPath = mod_runtime_js["getPath"];
		var toText = mod_runtime_js["toText"];
		var fromText = mod_runtime_js["fromText"];
		var DraftInput = mod_runtime_js["DraftInput"];
		var cx = mod_runtime_js["cx"];
		var fmtDateTime = mod_runtime_js["fmtDateTime"];
		var SearchBox = mod_components_js["SearchBox"];
		var labelKeyOf = mod_config_fields_js["labelKeyOf"];
		var descKeyOf = mod_config_fields_js["descKeyOf"];
		var coversWorkspace = mod_config_fields_js["coversWorkspace"];
		var workspacePickerOf = mod_config_fields_js["workspacePickerOf"];
		var isWorkspaceChecked = mod_config_fields_js["isWorkspaceChecked"];
/**
 * 配置面板的带请求编辑器(自 config-card.js 拆出,行为不变)。
 *
 * 六个自带请求的组件:useConfigApi(轻量 action 状态容器)、FieldRow(单字段控件)、
 * WorkspacePicker(工作区勾选 + 手动路径,停用 / 隐私两套语义共用一个编辑器)、
 * LlmRouteSelect(从 DSH 已配置模型里选提炼 / 概览模型)、EmbeddingKey(密钥读写)、
 * EmbeddingProbe(连接测试)。
 * 搬出来只是让 config-card.js 回到"面板装配 + 本地视图"的体量;props 协议、DOM 结构、
 * data-* 选择器与文案 key 全部原样保留(停用那套逐字不变;隐私那套用新的 data-* 与 cfgPrivate* 文案)。
 *
 * 为什么 useConfigApi 不用 runtime.js 的 useApi:见下面函数头注释(迷你渲染器的
 * effect 在渲染期执行,同步 setState 会打乱 hooks 槽位)。
 */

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

// ── 模型清单的共享请求(F7)──────────────────────────────────────────────
/**
 * 提炼与主题概览共用同一份 `llmModels` 清单。
 *
 * 为什么不是每个下拉各拉一次:`useConfigApi` 是 per-mount 的,两个字段同时挂载就会发两次
 * 请求(宿主会挨个问 provider 的 listModels,有些适配器还要联网)。这里收成模块级:
 *  - 同一时刻只有一个 in-flight promise,后挂载的实例直接等它;
 *  - 成功结果缓存 60s(关组再开、切页签回来、重新挂载都不重复问);
 *  - **失败不缓存**:一次超时 / 服务没就绪不该把配置页钉死一分钟,下次挂载要能重试。
 *
 * 缓存额外记住"拉取时用的是哪个 fetch":测试(以及宿主热重载)会换掉全局 fetch,
 * 换了就当新环境重拉——否则同一进程里换了一份假路由还拿到上一份清单,用例会互相污染。
 */
const LLM_MODELS_TTL_MS = 60_000;
let llmModelsCache = { data: null, at: 0, fetcher: null };
let llmModelsInFlight = null;

/** 取清单(共享请求)。调用方自己维护 loading / 失败状态,这里只管去重与缓存。 */
function loadLlmModels() {
	const fetcher = typeof fetch === "function" ? fetch : null;
	if (llmModelsCache.data !== null && llmModelsCache.fetcher === fetcher
		&& Date.now() - llmModelsCache.at < LLM_MODELS_TTL_MS) {
		return Promise.resolve(llmModelsCache.data);
	}
	if (llmModelsInFlight !== null && llmModelsInFlight.fetcher === fetcher) return llmModelsInFlight.promise;
	const promise = api("llmModels").then(
		(data) => {
			llmModelsCache = { data, at: Date.now(), fetcher };
			llmModelsInFlight = null;
			return data;
		},
		(error) => {
			// 失败不缓存:让下一次挂载(通常是用户重开分组)真的重试,而不是回放这次失败。
			llmModelsInFlight = null;
			throw error;
		},
	);
	llmModelsInFlight = { fetcher, promise };
	return promise;
}

/**
 * 读共享清单的 hook:只在挂载时 attach 一次,结果落到本实例的 state(不共享 state,只共享请求)。
 * 不用 useConfigApi 是因为它 per-mount 就发一次请求——两个字段就是两次,正是 F7 要修的问题。
 */
function useLlmModels() {
	const { useState, useEffect } = react;
	const [state, setState] = useState(() => ({ data: null, error: "", loading: true }));
	useEffect(() => {
		loadLlmModels().then(
			(data) => setState({ data, error: "", loading: false }),
			(error) => setState({ data: null, error: String(error?.message ?? error), loading: false }),
		);
	}, []);
	return state;
}

/**
 * 模型路由下拉:提炼 / 主题概览分别用 DSH 已配置的哪个模型(值形态 `provider/model`,
 * 空串 = 跟随默认)。
 *
 * 为什么不复用 select 分支:
 *  - 候选是运行时从宿主拉的(`llmModels`),可能加载中 / 拉取失败 / 清单为空;
 *  - 空串是**合法且有含义**的值(跟随默认),必须是显式的一项,而不是"没选";
 *  - 配置可能指向清单里没有的值(手改配置、模型被删)。浏览器对"value 不在 option 里"
 *    的处理是回落到第一项——不补一条同值选项,用户就会看到一个自己没配过的值。
 *
 * 拉不到清单时退化成手填文本框(只读态退化成只读文本):下拉没了,但配置页不卡死。
 * 加载中只渲染一项并 disabled(避免用户对着空下拉点)。
 */
function LlmRouteSelect({ def, value, write, t, disabled }) {
	const { h } = react;
	// 请求在模块级共享(见 loadLlmModels):本组默认展开,两个字段只发一次。
	const list = useLlmModels();
	const current = value === undefined || value === null ? "" : String(value);
	const providers = Array.isArray(list.data?.providers) ? list.data.providers : [];

	// 归一化成「provider → 可选项」:空 id / 空模型 id 直接丢(写进配置就是选中即失败)。
	const groups = [];
	const known = new Set();
	// 部分 provider 拉清单失败:下拉仍可用,但要把"少了谁"说出来,否则用户会以为
	// DSH 里只配了列表里这些模型(F5)。
	const failed = [];
	for (const provider of providers) {
		if (provider === null || typeof provider !== "object") continue;
		const id = String(provider.id ?? "");
		if (id === "") continue;
		const name = String(provider.name ?? "") || id;
		if (String(provider.error ?? "").trim() !== "") failed.push(name);
		const items = [];
		for (const model of Array.isArray(provider.models) ? provider.models : []) {
			const modelId = String(model?.id ?? "");
			if (modelId === "") continue;
			const itemValue = id + "/" + modelId;
			known.add(itemValue);
			items.push({ value: itemValue, text: name + " · " + (String(model?.name ?? "") || modelId) });
		}
		if (items.length > 0) groups.push({ id, name, items });
	}

	if (list.loading === true && list.data === null) {
		return h("select", {
			className: "mem-select",
			"data-select": def.key,
			value: "",
			disabled: true,
		}, [h("option", { key: "loading", value: "" }, t("cfgLlmLoading"))]);
	}

	// 拉取失败、或清单里一个模型都没有:手填仍然可用,不让配置页卡死在这一项。
	if (list.error !== "" || (list.data !== null && known.size === 0)) {
		const reasons = [];
		if (list.error !== "") reasons.push(list.error);
		for (const provider of providers) {
			const reason = String(provider?.error ?? "").trim();
			if (reason !== "") reasons.push(reason);
		}
		// 200 字是上屏上限:错误可能是整段 HTML / 堆栈,原样铺开会把这一行撑爆。
		const reason = (reasons.join("; ") || t("cfgLlmNoModels")).slice(0, 200);
		// data-select 留在同一 key 上:两种形态用同一个选择器定位,自动化与测试不感知形态。
		return h("div", { className: "cfg-llm-manual", "data-select": def.key }, [
			// 只读页给纯文本:渲染一个还能聚焦、能触发 onBlur 的输入框,等于在只读页上
			// 摆一个"看起来能改、改了不生效"的控件(F9)。
			disabled === true
				? h("code", { key: "value", className: "cfg-llm-value mem-mono" }, current === "" ? "—" : current)
				: h(DraftInput, {
					key: "input",
					value: current,
					placeholder: "provider/model",
					onCommit: (text) => write(String(text ?? "").trim()),
				}),
			h("span", { key: "hint", className: "mem-hint" }, t("cfgLlmListFailed", { reason })),
		]);
	}

	const options = [h("option", { key: "follow", value: "" }, t(def.follow))];
	// 当前值不在清单里时补一条同值选项;没有它,浏览器会把 select 显示成第一项(「跟随」)。
	if (current !== "" && !known.has(current)) {
		options.push(h("option", { key: "stale", value: current }, t("cfgLlmStale", { value: current })));
	}
	for (const group of groups) {
		options.push(h("optgroup", { key: "provider:" + group.id, label: group.name },
			group.items.map((item) => h("option", { key: item.value, value: item.value }, item.text))));
	}
	const select = h("select", {
		key: "select",
		className: "mem-select",
		"data-select": def.key,
		value: current,
		disabled: disabled === true,
		onChange: (e) => write(e.target.value),
	}, options);
	// 下拉正常显示,但清单并不完整:把失败的 provider 点名放在下面(不挡操作,只补事实)。
	if (failed.length === 0) return select;
	return h("div", { className: "cfg-llm-route" }, [
		select,
		h("span", {
			key: "partial",
			className: "mem-hint",
			"data-llm-partial": "true",
		}, t("cfgLlmPartialFailed", { n: failed.length, names: failed.join(", ") })),
	]);
}

/**
 * 单个配置字段行:左侧标签 / 说明 / 键名,右侧控件 + 已覆盖徽章 + 重置。
 * `nodeRef` 把根节点交给配置卡的 ref 盒子(诊断「去设置」用来 focus + scrollIntoView);
 * `highlighted` 给诊断跳转的目标字段挂上可观察的高亮标记(无 DOM 的测试也能断言)。
 */
function FieldRow({ def, snapshot, t, mutate, disabled, refreshKey, nodeRef, highlighted }) {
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
	} else if (def.kind === "llmRoute") {
		// 候选来自宿主现拉的清单(见 LlmRouteSelect):写回的值仍是 `provider/model` 字符串。
		control = h(LlmRouteSelect, { key: "ctl", def, value, write, t, disabled });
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
		className: cx(
			"mem-field", "cfg-field",
			disabled === true ? "cfg-field-readonly" : null,
			highlighted === true ? "cfg-field-target" : null,
		),
		"data-field": def.key,
		"data-kind": def.kind,
		"data-highlighted": highlighted === true ? "true" : undefined,
		ref: typeof nodeRef === "function" ? nodeRef : undefined,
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
function EmbeddingKey({ t, revision, refreshKey, disabled, onChanged }) {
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
				if (typeof onChanged === "function") onChanged();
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
				if (typeof onChanged === "function") onChanged();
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
function EmbeddingProbe({ t, disabled }) {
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
		exps["FieldRow"] = FieldRow;
		exps["EmbeddingKey"] = EmbeddingKey;
		exps["EmbeddingProbe"] = EmbeddingProbe;
		return exps;
	})();
		//#endregion
		//#region lib/client/model-panel.js
	var mod_model_panel_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var api = mod_runtime_js["api"];
		var cx = mod_runtime_js["cx"];
		var Bar = mod_components_js["Bar"];
		var Chip = mod_components_js["Chip"];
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

function kernelErrorKeyOf(message) {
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
function InferenceKernel({ t, refreshKey = 0, disabled }) {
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

function LocalModels({ t, mutate, disabled, refreshKey = 0, currentPath = "", rerankPath = "" }) {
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
		exps.default = LocalModels;
		exps["kernelErrorKeyOf"] = kernelErrorKeyOf;
		exps["InferenceKernel"] = InferenceKernel;
		exps["LocalModels"] = LocalModels;
		return exps;
	})();
		//#endregion
		//#region lib/client/config-card.js
	var mod_config_card_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var useSettingsWriter = mod_runtime_js["useSettingsWriter"];
		var cx = mod_runtime_js["cx"];
		var Card = mod_components_js["Card"];
		var Chip = mod_components_js["Chip"];
		var Banner = mod_components_js["Banner"];
		var SearchBox = mod_components_js["SearchBox"];
		var Toolbar = mod_components_js["Toolbar"];
		var Icon = mod_components_js["Icon"];
		var Skeleton = mod_components_js["Skeleton"];
		var Empty = mod_components_js["Empty"];
		var GROUPS = mod_config_fields_js["GROUPS"];
		var CONFIG_FIELDS = mod_config_fields_js["CONFIG_FIELDS"];
		var ALL_OPEN = mod_config_fields_js["ALL_OPEN"];
		var ALL_CLOSED = mod_config_fields_js["ALL_CLOSED"];
		var INITIAL_OPEN = mod_config_fields_js["INITIAL_OPEN"];
		var fieldOverridden = mod_config_fields_js["fieldOverridden"];
		var matchesField = mod_config_fields_js["matchesField"];
		var diagnoseConfig = mod_config_fields_js["diagnoseConfig"];
		var FieldRow = mod_config_editors_js["FieldRow"];
		var EmbeddingKey = mod_config_editors_js["EmbeddingKey"];
		var EmbeddingProbe = mod_config_editors_js["EmbeddingProbe"];
		var LocalModels = mod_model_panel_js["LocalModels"];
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
// 本地模型面板:「本地模型与内核」分组的第一行(内核 / 清单 / 下载进度 / 校验 / 一键填入)。

// 字段清单与纯函数已移到 config-fields.js;这两个是本模块的对外契约(测试与 check-seams 从这里取)。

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
function focusFieldIn(box, field) {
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

function ConfigCard({ t, form, overview, refreshKey = 0, store }) {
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
		exps.default = ConfigCard;
		exps["GROUPS"] = GROUPS;
		exps["diagnoseConfig"] = diagnoseConfig;
		exps["focusFieldIn"] = focusFieldIn;
		exps["ConfigCard"] = ConfigCard;
		return exps;
	})();
		//#endregion
		//#region lib/client/profile-card.js
	var mod_profile_card_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var api = mod_runtime_js["api"];
		var copyText = mod_runtime_js["copyText"];
		var cx = mod_runtime_js["cx"];
		var Card = mod_components_js["Card"];
		var Banner = mod_components_js["Banner"];
		var Empty = mod_components_js["Empty"];
		var Skeleton = mod_components_js["Skeleton"];
		var Badge = mod_components_js["Badge"];
/**
 * 常驻设定文档页(画像 / 身份 / SOUL 共用页内编辑状态机) + 用户画像卡。
 *
 * 三页共用「只读预览 → 页内编辑」:默认展示磁盘内容;点「编辑」进入页内 textarea。
 * 这里的 `useDocEditor` 是文档页共用状态机(干净 / 编辑中 / 保存中 / 保存成功 / 保存失败 /
 * 重读失败),`DocCopyPath` / `DocNotice` 是共用小件。lead 若把它抬进共享模块,只需改 import。
 *
 * 状态纪律(DOC-01..04 / G-04 / G-05):
 *  - 保存只在脏且非 busy 时可用;不限字数、不截断,保存中互斥,重复点击只发一次;
 *  - 保存失败保留草稿并在编辑块内就地报错;成功后就地提示已保存;
 *  - 有草稿时页头刷新(refreshKey 变化)不重读、不覆盖草稿,在编辑块内给可见状态提示;
 *    干净时才重读文件;
 *  - 请求序号只接受最后一次重读;重读响应不覆盖请求挂起期间的新输入;
 *  - 用户说明、身份卡、SOUL 已取消字数上限:状态机不再判断长度或截断,整篇原样读写。
 */

/**
 * 文档页共用状态机。
 * @param {object} options
 * @param {Function} options.tt - 当前语言词典函数
 * @param {string} options.loadAction - 读取动作(profile / identity / soul)
 * @param {string} options.saveAction - 保存动作(profileSave / identitySave / soulSave)
 * @param {string} options.saveNoticeKey - 保存成功的词典 key
 * @param {string} [options.afterSaveErrorKey] - 保存成功但自动重读失败的词典 key(需要 reason 占位)
 * @param {boolean} [options.reloadOnSave] - 保存成功后自动重读
 * @param {boolean} [options.holdEditUntilReload] - 自动重读结束前保持编辑态(身份卡:并发输入保护)
 * @param {(data: object, content: string, result: object) => object} [options.applySaved] - 写成功后本地合并响应
 */
function useDocEditor({
	tt,
	refreshKey,
	loadAction,
	saveAction,
	saveNoticeKey,
	afterSaveErrorKey = "",
	reloadOnSave = false,
	holdEditUntilReload = false,
	applySaved,
}) {
	const { useState, useEffect, useCallback } = react;
	// 稳定盒:请求序号 / 编辑序号 / 保存互斥,以及给回调读的最新镜像(不依赖闭包快照)。
	const [ctl] = useState(() => ({
		seq: 0, editSeq: 0, saving: false, keySeen: false, lastRefreshKey: undefined,
		refreshSkipped: false, afterSaveFailed: false,
		data: null, content: "", draft: "", editing: false,
	}));
	const [tbox] = useState(() => ({ t: tt }));
	tbox.t = tt;
	const [data, setData] = useState(null);
	const [draft, setDraft] = useState("");
	const [editing, setEditing] = useState(false);
	const [busy, setBusy] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const [errorKind, setErrorKind] = useState("");
	const [editError, setEditError] = useState("");
	const [noticeKey, setNoticeKey] = useState("");
	const [refreshNotice, setRefreshNotice] = useState("");
	const [discardConfirm, setDiscardConfirm] = useState(false);

	const content = data !== null && typeof data.content === "string" ? data.content : "";
	// 渲染期同步镜像:异步回调读到的总是最近一次提交的状态。
	ctl.data = data;
	ctl.content = content;
	ctl.draft = draft;
	ctl.editing = editing;
	const dirty = editing && data !== null && draft !== content;
	const canSave = editing && data !== null && dirty && !busy;

	const reload = useCallback((opts = {}) => {
		const afterSave = opts.afterSave === true;
		const finishEdit = opts.finishEdit === true;
		const mine = ++ctl.seq;
		const editAtStart = typeof opts.editAtStart === "number" ? opts.editAtStart : ctl.editSeq;
		const wasDirtyAtStart = ctl.editing && ctl.data !== null && ctl.draft !== ctl.content;
		return api(loadAction).then((r) => {
			if (mine !== ctl.seq) {
				if (afterSave) { ctl.saving = false; setSaving(false); setBusy(false); }
				return false;
			}
			const result = r !== null && typeof r === "object" ? r : {};
			const nextContent = typeof result.content === "string" ? result.content : "";
			const normalized = { ...result, content: nextContent };
			setData(normalized);
			ctl.data = normalized;
			ctl.content = nextContent;
			if (!wasDirtyAtStart && ctl.editSeq === editAtStart) {
				setDraft(nextContent);
				ctl.draft = nextContent;
			}
			setError("");
			setErrorKind("");
			setEditError("");
			setRefreshNotice("");
			ctl.refreshSkipped = false;
			ctl.afterSaveFailed = false;
			if (afterSave) {
				ctl.saving = false;
				setSaving(false);
				setBusy(false);
				if (ctl.editSeq === editAtStart) {
					setNoticeKey(saveNoticeKey);
					if (finishEdit || holdEditUntilReload) {
						setEditing(false);
						setDiscardConfirm(false);
						ctl.editing = false;
					}
				}
			} else if (finishEdit && !wasDirtyAtStart && ctl.editSeq === editAtStart) {
				setNoticeKey(opts.noticeOnSuccess === true ? saveNoticeKey : "");
				setEditing(false);
				setDiscardConfirm(false);
				ctl.editing = false;
			}
			return true;
		}, (err) => {
			const reason = String(err?.message ?? err);
			if (mine !== ctl.seq) {
				if (afterSave) { ctl.saving = false; setSaving(false); setBusy(false); }
				return false;
			}
			ctl.saving = false;
			setSaving(false);
			setBusy(false);
			setEditError("");
			setNoticeKey("");
			if (afterSave || opts.savedReload === true) {
				ctl.afterSaveFailed = true;
				setErrorKind("afterSave");
				setError(tbox.t(afterSaveErrorKey === "" ? "commonError" : afterSaveErrorKey, { reason }));
			} else if (ctl.data !== null) {
				setErrorKind("stale");
				setError(reason);
			} else {
				setErrorKind("initial");
				setError(reason);
			}
			return false;
		});
	}, [ctl, tbox, loadAction, saveNoticeKey, afterSaveErrorKey, holdEditUntilReload]);

	/** 干净时重读(手动 / 页头刷新 / 重试都用这一条);有草稿时不发请求只提示保留草稿。 */
	const reloadClean = useCallback((opts = {}) => {
		if (ctl.saving) return Promise.resolve(false);
		if (ctl.editing && ctl.data !== null && ctl.draft !== ctl.content) {
			ctl.refreshSkipped = true;
			setRefreshNotice(tbox.t("docRefreshKept"));
			return Promise.resolve(false);
		}
		setRefreshNotice("");
		const recoveringSaved = ctl.afterSaveFailed === true;
		return reload({
			...opts,
			finishEdit: opts.finishEdit === true || recoveringSaved,
			noticeOnSuccess: recoveringSaved,
			savedReload: recoveringSaved,
		});
	}, [ctl, tbox, reload]);

	// 挂载:拉一次文件。之后 refreshKey 变化视为页头「刷新」。
	useEffect(() => {
		if (!ctl.keySeen) {
			ctl.keySeen = true;
			ctl.lastRefreshKey = refreshKey;
			reload({});
			return undefined;
		}
		if (refreshKey === ctl.lastRefreshKey) return undefined;
		ctl.lastRefreshKey = refreshKey;
		if (ctl.saving) return undefined;
		if (ctl.editing && ctl.data !== null && ctl.draft !== ctl.content) {
			ctl.refreshSkipped = true;
			setRefreshNotice(tbox.t("docRefreshKept"));
			return undefined;
		}
		reloadClean({});
		return undefined;
	}, [refreshKey, reload, reloadClean, ctl, tbox]);

	/** 进入页内编辑:草稿从当前已展示内容起步。 */
	const beginEdit = () => {
		if (ctl.data === null || ctl.saving) return;
		ctl.editing = true;
		ctl.draft = ctl.content;
		setEditing(true);
		setDraft(ctl.content);
		setEditError("");
		setNoticeKey("");
		setDiscardConfirm(false);
	};

	/** 输入:只改草稿;编辑序号前进(挂起的重读不可覆盖新输入)。 */
	const changeDraft = (value) => {
		if (!ctl.editing) return;
		ctl.editSeq += 1;
		ctl.draft = value;
		setDraft(value);
		setEditError("");
		setNoticeKey("");
		setDiscardConfirm(false);
	};

	/** 请求放弃/收起编辑区:脏时先摆确认条,不静默丢草稿。 */
	const requestDiscard = () => {
		if (ctl.saving) return;
		if (ctl.editing && ctl.data !== null && ctl.draft !== ctl.content) {
			setDiscardConfirm(true);
			return;
		}
		ctl.editSeq += 1;
		ctl.editing = false;
		setEditing(false);
		setDraft(ctl.content);
		ctl.draft = ctl.content;
		setDiscardConfirm(false);
		setEditError("");
		setNoticeKey("");
		setRefreshNotice("");
	};
	const cancelDiscard = () => setDiscardConfirm(false);
	const confirmDiscard = () => {
		if (ctl.saving) return;
		const wasSkipped = ctl.refreshSkipped === true;
		ctl.editSeq += 1;
		ctl.editing = false;
		ctl.draft = ctl.content;
		ctl.refreshSkipped = false;
		setEditing(false);
		setDraft(ctl.content);
		setDiscardConfirm(false);
		setEditError("");
		setNoticeKey("");
		setRefreshNotice("");
		// 页头刷新曾被草稿挡下:放弃后补读一次磁盘版本。
		if (wasSkipped) reload({});
	};

	/** 保存草稿:只有脏才发请求;不限字数、不截断;保存中互斥。 */
	const save = () => {
		if (ctl.saving || !ctl.editing || ctl.data === null) return Promise.resolve(false);
		if (ctl.draft === ctl.content) return Promise.resolve(false);
		const savingContent = ctl.draft;
		const saveEditSeq = ctl.editSeq;
		ctl.saving = true;
		setSaving(true);
		setBusy(true);
		setEditError("");
		setNoticeKey("");
		setDiscardConfirm(false);
		setError("");
		setErrorKind("");
		return api(saveAction, { content: savingContent }).then((r) => {
			const result = r !== null && typeof r === "object" ? r : {};
			const next = (typeof applySaved === "function" ? applySaved(ctl.data, savingContent, result) : null)
				?? { ...ctl.data, content: savingContent, chars: typeof result.chars === "number" ? result.chars : savingContent.length };
			setData(next);
			ctl.data = next;
			ctl.content = savingContent;
			if (ctl.editSeq === saveEditSeq) {
				setDraft(savingContent);
				ctl.draft = savingContent;
			}
			ctl.refreshSkipped = false;
			setRefreshNotice("");
			if (reloadOnSave) {
				// 身份卡保持编辑态直到重读完成(并发输入保护);SOUL 立即回到预览,由重读更新历史。
				if (!holdEditUntilReload) {
					setEditing(false);
					setDiscardConfirm(false);
					ctl.editing = false;
				}
				return reload({ afterSave: true, editAtStart: saveEditSeq, finishEdit: true })
					.then(() => true);
			}
			ctl.saving = false;
			setSaving(false);
			setBusy(false);
			setEditing(false);
			setDiscardConfirm(false);
			ctl.editing = false;
			setNoticeKey(saveNoticeKey);
			return true;
		}, (err) => {
			ctl.saving = false;
			setSaving(false);
			setBusy(false);
			setEditError(String(err?.message ?? err));
			return false;
		});
	};

	/** 手动「重新读取」/ 重试入口:只在干净时重读;错误横幅的重试在有草稿时同样只提示。 */
	const requestReload = () => reloadClean({});
	const retryLoad = () => reloadClean({ finishEdit: true });
	/** 写操作成功后的后台重读:不碰正在编辑的草稿(开头已有脏稿也保留)。 */
	const reloadFromServer = () => {
		if (ctl.saving) return Promise.resolve(false);
		return reload({});
	};

	return {
		data, content, draft, editing, busy, saving, dirty, canSave,
		error, errorKind, editError, noticeKey, refreshNotice, discardConfirm,
		beginEdit, changeDraft, requestDiscard, cancelDiscard, confirmDiscard,
		save, requestReload, retryLoad, reloadFromServer,
	};
}

/** 复制来源路径,就地给成功/失败反馈。 */
function DocCopyPath({ tt, path }) {
	const { h, useState } = react;
	const [outcome, setOutcome] = useState("");
	const copy = () => {
		copyText(path).then(() => setOutcome("ok"), () => setOutcome("error"));
	};
	return h("span", { className: "doc-copy-wrap" }, [
		h("button", {
			key: "btn",
			type: "button",
			className: "mem-btn mem-btn-sm doc-copy",
			"data-action": "doc-copy-path",
			title: tt("docCopyPath") + ": " + String(path),
			"aria-label": tt("docCopyPath"),
			onClick: copy,
		}, tt("commonCopy")),
		outcome === "" ? null : h("span", {
			key: "msg",
			className: cx("doc-copy-msg", outcome === "ok" ? "mem-msg-ok" : "mem-msg-error"),
			role: "status",
		}, tt(outcome === "ok" ? "commonCopied" : "commonCopyFailed")),
	]);
}

/** 编辑块 / 预览块内的就地状态消息(成功 role=status,失败 role=alert)。 */
function DocNotice({ kind = "info", children }) {
	const { h } = react;
	if (children === undefined || children === null || children === "") return null;
	return h("div", {
		className: cx("doc-notice", "mem-msg", kind === "error" ? "mem-msg-error" : kind === "ok" ? "mem-msg-ok" : "doc-notice-info"),
		role: kind === "error" ? "alert" : "status",
	}, children);
}

function notifyOverview(store, domain) {
	if (store === undefined || store === null) return;
	try {
		if (typeof store.afterMutation === "function") store.afterMutation(domain);
		else if (typeof store.refreshOverview === "function") store.refreshOverview();
	} catch {
		// 总览刷新失败不影响本卡已完成的本地状态。
	}
}

function ProfileCard({ t, form, onNavigate, refreshKey, store }) {
	const { h } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const doc = useDocEditor({
		tt,
		refreshKey,
		loadAction: "profile",
		saveAction: "profileSave",
		saveNoticeKey: "profileSaved",
		reloadOnSave: false,
		holdEditUntilReload: false,
		applySaved: (data, content, r) => ({
			...data,
			content,
			chars: typeof r.chars === "number" ? r.chars : content.length,
			exists: true,
			injectionChars: typeof r.injectionChars === "number" ? r.injectionChars : content.length,
			...(typeof r.path === "string" && r.path !== "" ? { path: r.path } : {}),
		}),
	});

	// 只读 form 快照判断「画像文件是否配置」:仅用于把"未配置"空态引到配置页。
	const snapshotValue = form === undefined || form === null ? null : form.getSnapshot()?.value;
	const profileFile = snapshotValue === undefined || snapshotValue === null ? undefined : snapshotValue.profileFile;
	const fileConfigured = profileFile === undefined ? true : String(profileFile) !== "";
	const unconfigured = !fileConfigured && doc.data === null && doc.error !== "";

	const pageSave = () => {
		doc.save().then((ok) => { if (ok === true) notifyOverview(store, "profile"); });
	};

	if (unconfigured) {
		return h(Card, {
			title: tt("profileTitle"),
			sub: tt("profileHint"),
			children: [h(Empty, {
				key: "unconfigured",
				title: tt("perUnconfigured"),
				hint: tt("profileNoFile"),
				action: onNavigate === undefined || onNavigate === null ? null : h("button", {
					key: "go",
					type: "button",
					className: "mem-btn mem-btn-primary",
					"data-action": "profile-go-config",
					onClick: () => onNavigate("config"),
				}, tt("perGoConfig")),
			})],
		});
	}

	const data = doc.data;
	const content = doc.content;
	const shownChars = data !== null && typeof data.chars === "number" && Number.isFinite(data.chars) ? data.chars : content.length;
	const active = content.trim() !== "";
	const injectionOff = data !== null && data.enabled === false;
	const missing = data !== null && data.exists === false && data.path !== undefined && data.path !== "";
	const reloadTitle = doc.dirty ? tt("profileReloadBlocked") : "";
	const reloadButton = data === null ? null : h("button", {
		key: "reload",
		type: "button",
		className: "mem-btn mem-btn-sm doc-reload",
		"data-action": "profile-reload",
		disabled: doc.dirty || doc.busy || doc.saving,
		title: reloadTitle,
		"aria-label": tt("profileReload"),
		onClick: doc.requestReload,
	}, tt("profileReload"));

	const meta = data === null ? null : h("div", { className: "per-meta doc-meta", key: "meta" }, [
		h(Badge, { key: "status", tone: active && !injectionOff ? "ok" : "muted", children: tt(injectionOff ? "perInjectionOff" : active ? "docStatusActive" : "profileStatusEmpty") }),
		h("span", { className: "doc-source", key: "src" }, [
			h("span", { key: "label", className: "doc-meta-label" }, tt("docSource")),
			h("code", { key: "p", className: "per-meta-path", title: typeof data.path === "string" ? data.path : "" },
				typeof data.path === "string" && data.path !== "" ? data.path : tt("commonUnknown")),
			typeof data.path === "string" && data.path !== "" ? h(DocCopyPath, { key: "copy", tt, path: data.path }) : null,
		]),
		h("span", { key: "c" }, shownChars + " " + tt("profileChars")),
		injectionOff
			? h("span", { key: "inj", className: "doc-meta-secondary" }, tt("perInjectionOff"))
			: data.injectionChars === undefined || data.injectionChars === null
			? null : h("span", { key: "inj" }, tt("perInjected", { n: data.injectionChars })),
		data.pollSeconds === undefined || data.pollSeconds === null
			? null : h("span", { key: "poll", className: "doc-meta-secondary" }, tt("perPoll", { n: data.pollSeconds })),
		h("span", { key: "reload", className: "doc-meta-end" }, reloadButton),
	]);

	const banners = [];
	if (doc.errorKind === "stale") {
		banners.push(h(Banner, {
			key: "error-stale",
			tone: "error",
			title: tt("commonError"),
			children: tt("docReloadStale", { reason: doc.error }),
			action: h("button", {
				key: "retry",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "profile-retry",
				disabled: doc.busy || doc.saving,
				onClick: doc.retryLoad,
			}, tt("commonRetry")),
		}));
	} else if (doc.error !== "" && doc.errorKind !== "afterSave") {
		banners.push(h(Banner, {
			key: "error",
			tone: "error",
			title: tt("commonError"),
			children: doc.error,
			action: h("button", {
				key: "retry",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "profile-retry",
				disabled: doc.busy || doc.saving,
				onClick: doc.retryLoad,
			}, tt("commonRetry")),
		}));
	}
	if (missing) {
		const missingAction = onNavigate === undefined || onNavigate === null ? null : h("button", {
			key: "go",
			type: "button",
			className: "mem-btn mem-btn-sm",
			"data-action": "profile-go-config",
			onClick: () => onNavigate("config"),
		}, tt("perGoConfig"));
		banners.push(h(Banner, {
			key: "missing",
			tone: "warn",
			title: tt("perMissingTitle"),
			children: tt("perMissing", { path: data.path }),
			action: missingAction,
		}));
	}
	let body;
	if (doc.editing) {
		const countText = doc.draft.length + " " + tt("profileChars");
		const footer = [];
		if (doc.dirty) {
			footer.push(h(DocNotice, { key: "reload-reason", kind: "info", children: tt("profileReloadBlocked") }));
		}
		if (doc.refreshNotice !== "") {
			footer.push(h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }));
		}
		if (doc.editError !== "") {
			footer.push(h(DocNotice, { key: "save-error", kind: "error", children: doc.editError }));
		}
		if (doc.errorKind === "afterSave" && doc.error !== "") {
			footer.push(h(Banner, {
				key: "after-save-error",
				tone: "error",
				title: tt("commonError"),
				children: doc.error,
				action: h("button", {
					key: "retry",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "profile-retry",
					disabled: doc.busy || doc.saving,
					onClick: doc.retryLoad,
				}, tt("commonRetry")),
			}));
		}
		if (doc.noticeKey !== "") {
			footer.push(h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }));
		}
		body = h("div", { className: "doc-edit per-editor-wrap", key: "edit" }, [
			h("div", { className: "doc-block-head", key: "head" }, [
				h("h3", { className: "doc-block-title", key: "title" }, tt("profileEditorTitle")),
				doc.dirty ? h("span", { className: "doc-dirty", key: "dirty" }, tt("profileDirty")) : null,
			]),
			h("textarea", {
				key: "ta",
				className: "mem-input mem-profile-text per-editor doc-editor",
				rows: 16,
				spellCheck: false,
				autoFocus: true,
				value: doc.draft,
				disabled: doc.busy || doc.saving,
				"aria-label": tt("profileEditorLabel"),
				"aria-describedby": "profile-count",
				placeholder: tt("profileEditorPlaceholder"),
				onChange: (e) => doc.changeDraft(e.target.value),
			}),
			h("div", { className: "doc-count-row per-editor-foot", key: "count-row" }, [
				h("span", {
					key: "count",
					id: "profile-count",
					className: "per-charcount mem-charcount doc-charcount",
				}, countText),
				doc.draft.trim() === "" ? h("span", { key: "empty", className: "mem-hint" }, tt("profileEmpty")) : null,
			]),
			h("div", { className: "doc-toolbar per-actions", key: "tools" }, [
				h("button", {
					key: "save",
					type: "button",
					className: "mem-btn mem-btn-primary",
					"data-action": "profile-save",
					disabled: !doc.canSave,
					onClick: pageSave,
				}, tt("profileSave")),
				h("button", {
					key: "undo",
					type: "button",
					className: "mem-btn",
					"data-action": "profile-undo",
					disabled: doc.busy || doc.saving,
					onClick: doc.requestDiscard,
				}, tt("profileUndo")),
			]),
			doc.discardConfirm ? h("div", { className: "doc-confirm", key: "discard" }, [
				h("span", { key: "q" }, tt("docDiscardTitle")),
				h("button", {
					key: "keep",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "profile-discard-keep",
					onClick: doc.cancelDiscard,
				}, tt("docDiscardKeep")),
				h("button", {
					key: "drop",
					type: "button",
					className: "mem-btn mem-btn-danger mem-btn-sm",
					"data-action": "profile-discard-confirm",
					onClick: doc.confirmDiscard,
				}, tt("docDiscardConfirm")),
			]) : null,
			footer,
		]);
	} else if (data !== null) {
		const viewChildren = [];
		if (doc.noticeKey !== "") viewChildren.push(h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }));
		if (doc.refreshNotice !== "") viewChildren.push(h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }));
		if (active) {
			viewChildren.push(h("pre", { key: "preview", className: "doc-preview per-preview" }, content));
		} else {
			viewChildren.push(h(Empty, {
				key: "empty",
				title: tt("profileEmptyTitle"),
				hint: tt("profileEmptyHint"),
				action: h("button", {
					key: "create",
					type: "button",
					className: "mem-btn mem-btn-primary",
					"data-action": "profile-edit",
					disabled: doc.busy || doc.saving,
					onClick: doc.beginEdit,
				}, tt("profileCreate")),
			}));
		}
		body = h("div", { className: "doc-view per-view", key: "view" }, [
			h("div", { className: "doc-block-head", key: "head" }, [
				h("h3", { className: "doc-block-title", key: "title" }, tt("docViewTitle")),
				active ? h("button", {
					key: "edit",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "profile-edit",
					disabled: doc.busy || doc.saving,
					onClick: doc.beginEdit,
				}, tt("profileEdit")) : null,
			]),
			...viewChildren,
		]);
	} else if (doc.error === "") {
		body = h(Skeleton, { key: "loading", lines: 5 });
	}

	return h(Card, {
		title: tt("profileTitle"),
		sub: tt("profileHint"),
		children: [
			meta,
			h("div", { className: "doc-body", key: "body" }, [banners, body]),
			h("div", { className: "mem-hint doc-foot per-foot", key: "foot" }, tt("profileFootHint")),
		],
	});
}
		exps.default = ProfileCard;
		exps["useDocEditor"] = useDocEditor;
		exps["DocCopyPath"] = DocCopyPath;
		exps["DocNotice"] = DocNotice;
		exps["ProfileCard"] = ProfileCard;
		return exps;
	})();
		//#endregion
		//#region lib/client/about-card.js
	var mod_about_card_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var api = mod_runtime_js["api"];
		var fmtDateTime = mod_runtime_js["fmtDateTime"];
		var Card = mod_components_js["Card"];
		var Banner = mod_components_js["Banner"];
		var Empty = mod_components_js["Empty"];
		var Skeleton = mod_components_js["Skeleton"];
		var Badge = mod_components_js["Badge"];
/**
 * 【关于用户】页(全局主题笔记):展示整理层自动维护的全局笔记正文、范围说明、更新时间、
 * 来源纪要与来源工作区、版本号;支持归档 / 恢复 / 彻底隐藏。
 *
 * 与手写的「用户说明」(ProfileCard)彻底分开:本页只读自动整理产物,写操作只走
 * noteArchive / noteRestore / noteHide(后端委托 lib/ops.js 的 archive / restore / hardForget,
 * 与 memory_forget 共用同一套状态与遗忘级联),不提供编辑入口。
 */

function AboutRow({ note, t, busy, confirmHide, onAct, onAskHide, onCancelHide, actionError }) {
	const { h } = react;
	const isBusy = busy === note.id;
	const archived = note.status === "archived";
	const title = typeof note.title === "string" && note.title.trim() !== "" ? note.title : t("aboutUntitled");
	const updated = fmtDateTime(note.updatedAt);
	const revision = Number(note.revision);
	const meta = [
		h(Badge, { key: "status", tone: archived ? "muted" : "ok", children: t(archived ? "aboutStatusArchived" : "aboutStatusActive") }),
		h(Badge, { key: "scope", tone: "info", children: t("aboutScopeGlobal") }),
		Number.isFinite(revision) && revision > 0
			? h("span", { key: "revision", className: "mem-about-revision", "data-about-revision": String(revision) }, t("aboutRevision", { n: revision }))
			: null,
		h("span", {
			key: "updated", className: "mem-about-updated", "data-about-updated": "true", title: note.updatedAt ?? "",
		}, t("aboutUpdatedAt", { time: updated })),
	];

	const sourceBits = [];
	const branchNames = Array.isArray(note.branchNames)
		? note.branchNames.filter((name) => typeof name === "string" && name.trim() !== "")
		: [];
	if (branchNames.length > 0) sourceBits.push(t("aboutSourceBranches", { names: branchNames.join("、") }));
	const workspaces = Array.isArray(note.sourceWorkspaces) ? note.sourceWorkspaces : [];
	for (const workspace of workspaces) {
		if (workspace === null || typeof workspace !== "object") continue;
		const name = String(workspace.label ?? "").trim() || String(workspace.id ?? "").trim();
		if (name !== "") sourceBits.push(t("aboutSourceWorkspace", { name }));
	}
	const captureIds = Array.isArray(note.sourceCaptureIds)
		? note.sourceCaptureIds.filter((id) => typeof id === "string" && id !== "")
		: [];
	if (captureIds.length > 0) sourceBits.push(t("aboutSourceCaptures", { ids: captureIds.join(", ") }));

	let actions;
	if (confirmHide === note.id) {
		actions = [
			h("span", { key: "hint", className: "mem-about-confirm-hint" }, t("aboutHideConfirmHint")),
			h("div", { key: "buttons", className: "mem-about-buttons" }, [
				h("button", {
					key: "confirm", type: "button", className: "mem-btn mem-btn-danger",
					"data-action": "note-hide-confirm", "data-id": note.id,
					disabled: isBusy, onClick: () => onAct("noteHide", note),
				}, isBusy ? t("aboutBusy") : t("aboutHideConfirm")),
				h("button", {
					key: "cancel", type: "button", className: "mem-btn",
					"data-action": "note-hide-cancel", "data-id": note.id,
					disabled: isBusy, onClick: onCancelHide,
				}, t("commonCancel")),
			]),
		];
	} else {
		const primary = archived
			? h("button", {
				key: "restore", type: "button", className: "mem-btn mem-btn-primary",
				"data-action": "note-restore", "data-id": note.id,
				disabled: isBusy, onClick: () => onAct("noteRestore", note),
			}, isBusy ? t("aboutBusy") : t("aboutRestore"))
			: h("button", {
				key: "archive", type: "button", className: "mem-btn",
				"data-action": "note-archive", "data-id": note.id,
				disabled: isBusy, onClick: () => onAct("noteArchive", note),
			}, isBusy ? t("aboutBusy") : t("aboutArchive"));
		actions = [h("div", { key: "buttons", className: "mem-about-buttons" }, [
			primary,
			h("button", {
				key: "hide", type: "button", className: "mem-btn mem-btn-danger mem-btn-sm",
				"data-action": "note-hide", "data-id": note.id,
				disabled: isBusy, onClick: () => onAskHide(note.id),
			}, isBusy ? t("aboutBusy") : t("aboutHide")),
		])];
	}

	return h("article", {
		className: "mem-about-row" + (archived ? " mem-about-row-archived" : ""),
		"data-about-note": note.id,
		"data-about-status": archived ? "archived" : "active",
	}, [
		h("div", { key: "main", className: "mem-about-main" }, [
			h("div", { key: "head", className: "mem-about-head" }, [
				h("h3", { key: "title", className: "mem-about-title", "data-about-title": "true" }, title),
				h("div", { key: "meta", className: "mem-about-meta" }, meta),
			]),
			typeof note.scopeNote === "string" && note.scopeNote !== ""
				? h("div", { key: "scope", className: "mem-about-scope", "data-about-scope": "true" }, [
					h("span", { key: "label", className: "mem-about-label" }, t("aboutScopeLabel")),
					h("span", { key: "text", className: "mem-about-scope-text" }, " " + note.scopeNote),
				])
				: null,
			h("pre", { key: "content", className: "mem-about-content", "data-about-content": "true" }, typeof note.content === "string" ? note.content : ""),
			sourceBits.length > 0
				? h("div", { key: "sources", className: "mem-about-sources", "data-about-sources": "true" }, sourceBits.join(" · "))
				: null,
		]),
		h("div", { key: "actions", className: "mem-about-actions" }, [
			...actions,
			actionError !== ""
				? h("div", { key: "error", className: "mem-about-row-error", role: "alert" }, t("aboutActionFailed", { reason: actionError }))
				: null,
		]),
	]);
}

function AboutCard({ t, refreshKey, store, hiddenIds, hideSeq }) {
	const { h, useState, useEffect } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [rows, setRows] = useState([]);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState("");
	const [busy, setBusy] = useState("");
	const [confirmHide, setConfirmHide] = useState("");
	const [feedback, setFeedback] = useState({ id: "", tone: "", text: "" });
	const [seq] = useState(() => ({ current: 0 }));
	// 本页已确认彻底隐藏的笔记 id(含跨页签共享墓碑):不依赖重载即可剔除旧行,晚到的旧响应也不能复活。
	const [hiddenSet] = useState(() => new Set());

	const load = () => {
		const mine = ++seq.current;
		setLoading(true);
		setLoadError("");
		api("noteList")
			.then((resp) => {
				if (mine !== seq.current) return;
				const list = Array.isArray(resp?.rows) ? resp.rows : [];
				const next = [];
				for (const row of list) {
					if (row === null || typeof row !== "object" || typeof row.id !== "string") continue;
					if (row.hidden === true) {
						hiddenSet.add(row.id);
						continue;
					}
					if (!hiddenSet.has(row.id)) next.push(row);
				}
				setRows(next);
				setLoading(false);
			})
			.catch((err) => {
				if (mine !== seq.current) return;
				setLoadError(String(err?.message ?? err));
				setLoading(false);
			});
	};

	useEffect(() => {
		const incoming = Array.isArray(hiddenIds) ? hiddenIds : [];
		let changed = false;
		for (const id of incoming) {
			if (typeof id === "string" && id !== "" && !hiddenSet.has(id)) {
				hiddenSet.add(id);
				changed = true;
			}
		}
		if (!changed) return;
		// 另一页签隐藏了同源笔记:立即剔除本页旧行并收起确认态,不等重载(重载失败也不残留正文)。
		setRows((prev) => prev.filter((row) => !hiddenSet.has(row.id)));
		setConfirmHide((prev) => (prev !== "" && hiddenSet.has(prev) ? "" : prev));
		setFeedback((prev) => (prev?.id && hiddenSet.has(prev.id) ? { id: "", tone: "", text: "" } : prev));
	}, [hideSeq, hiddenIds]);

	useEffect(() => {
		load();
		return () => { seq.current += 1; };
	}, [refreshKey]);

	const notices = {
		noteArchive: "aboutArchivedNotice",
		noteRestore: "aboutRestoredNotice",
		noteHide: "aboutHiddenNotice",
	};

	const act = (action, row) => {
		setBusy(row.id);
		setConfirmHide("");
		setFeedback({ id: "", tone: "", text: "" });
		api(action, { id: row.id })
			.then((resp) => {
				setBusy("");
				if (resp?.ok === false) {
					setFeedback({ id: row.id, tone: "error", text: String(resp.error ?? tt("commonError")) });
					return;
				}
				const isHide = action === "noteHide" || resp?.hidden === true;
				const affected = new Set();
				if (isHide) {
					affected.add(row.id);
					if (typeof resp?.id === "string" && resp.id !== "") affected.add(resp.id);
					if (Array.isArray(resp?.notesAffected)) {
						for (const id of resp.notesAffected) {
							if (typeof id === "string" && id !== "") affected.add(id);
						}
					}
					// 先用响应里的目标 id + notesAffected 本地剔除受影响行;隐藏正文不再留在 DOM 里等刷新。
					for (const id of affected) hiddenSet.add(id);
					setRows((prev) => prev.filter((item) => !affected.has(item.id)));
					setConfirmHide("");
				}
				const noticeKey = notices[action];
				setFeedback({ id: row.id, tone: "ok", text: tt(noticeKey ?? "commonSaved") });
				load();
				if (isHide && store && typeof store.afterHide === "function") store.afterHide([...affected], "notes");
				else if (store && typeof store.afterMutation === "function") store.afterMutation("notes");
			})
			.catch((err) => {
				setBusy("");
				setFeedback({ id: row.id, tone: "error", text: String(err?.message ?? err) });
			});
	};

	const success = feedback.tone === "ok" ? feedback : null;
	const body = [];
	if (loadError !== "") {
		body.push(h(Banner, {
			key: "load-error",
			tone: "error",
			title: tt("commonError"),
			children: rows.length > 0 ? tt("aboutStale", { reason: loadError }) : tt("aboutLoadError", { reason: loadError }),
			action: h("button", {
				key: "retry", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "about-retry", onClick: load,
			}, tt("commonRetry")),
		}));
	}
	if (success !== null) {
		body.push(h("div", { key: "notice", className: "mem-about-notice", "data-tone": "ok", role: "status" }, [
			h("span", { key: "text", className: "mem-about-notice-text" }, success.text),
			h("button", {
				key: "dismiss", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "about-notice-dismiss", onClick: () => setFeedback({ id: "", tone: "", text: "" }),
			}, tt("aboutDismissNotice")),
		]));
	}

	if (loading && rows.length === 0) {
		body.push(h(Skeleton, { key: "loading", lines: 4 }));
	} else if (rows.length === 0) {
		if (loadError === "") {
			body.push(h(Empty, { key: "empty", title: tt("aboutEmpty"), hint: tt("aboutEmptyHint") }));
		}
	} else {
		const rowErrorOf = (row) => (feedback.id === row.id && feedback.tone === "error" ? feedback.text : "");
		body.push(h("div", { key: "list", className: "mem-about-list", "data-about-list": "true" }, rows.map((row) => h(AboutRow, {
			key: row.id,
			note: row,
			t: tt,
			busy,
			confirmHide,
			onAct: act,
			onAskHide: (id) => { setConfirmHide(id); setFeedback({ id: "", tone: "", text: "" }); },
			onCancelHide: () => setConfirmHide(""),
			actionError: rowErrorOf(row),
		}))));
	}
	body.push(h("div", { key: "foot", className: "mem-hint mem-about-foot" }, tt("aboutFootHint")));

	return h(Card, { title: tt("aboutTitle"), sub: tt("aboutHint"), className: "mem-about-card", children: body });
}
		exps.default = AboutCard;
		exps["AboutCard"] = AboutCard;
		return exps;
	})();
		//#endregion
		//#region lib/client/identity-card.js
	var mod_identity_card_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var Card = mod_components_js["Card"];
		var Banner = mod_components_js["Banner"];
		var Empty = mod_components_js["Empty"];
		var Skeleton = mod_components_js["Skeleton"];
		var Badge = mod_components_js["Badge"];
		var useDocEditor = mod_profile_card_js["useDocEditor"];
		var DocCopyPath = mod_profile_card_js["DocCopyPath"];
		var DocNotice = mod_profile_card_js["DocNotice"];
/**
 * 身份卡(§17):agent 这一侧的称呼 / 身份事实,用户手写、agent 只读。
 *
 * 与画像共用 `useDocEditor`(来自 profile-card.js)的「只读预览 → 页内编辑」状态机:
 *  - 挂载读 identity;空卡给引导空态,点「开始填写」才打开页内编辑器并聚焦;
 *  - 保存只在脏且非 busy 时可用;保存中互斥(busy 覆盖保存 + 自动重读);不限字数、不截断;
 *  - 保存成功后乐观更新已保存内容,再自动重读文件;重读挂起期间的新输入不被回填覆盖,
 *    重读失败保留干净状态、错误就地可见并可重试;
 */

/** 每实例一份稳定 id 前缀:aria-describedby 跨渲染稳定,同屏多张卡也不会撞 id。 */
let identityUidSeq = 0;

function notifyOverview(store) {
	if (store === undefined || store === null) return;
	try {
		if (typeof store.afterMutation === "function") store.afterMutation("identity");
		else if (typeof store.refreshOverview === "function") store.refreshOverview();
	} catch {
		// 总览刷新失败不影响本卡已完成的本地状态。
	}
}

function IdentityCard({ t, onNavigate, refreshKey, store }) {
	const { h, useState } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [uid] = useState(() => "mem-identity-" + (identityUidSeq += 1));
	const doc = useDocEditor({
		tt,
		refreshKey,
		loadAction: "identity",
		saveAction: "identitySave",
		saveNoticeKey: "identitySaved",
		afterSaveErrorKey: "identityReloadFailedAfterSave",
		reloadOnSave: true,
		holdEditUntilReload: true,
		applySaved: (data, content, r) => ({
			...data,
			content,
			chars: typeof r.chars === "number" ? r.chars : content.length,
			injectionChars: typeof r.injectionChars === "number" ? r.injectionChars : content.length,
			exists: true,
		}),
	});

	const pageSave = () => {
		doc.save().then((ok) => { if (ok === true) notifyOverview(store); });
	};

	const data = doc.data;
	const content = doc.content;
	const shownChars = data !== null && typeof data.chars === "number" && Number.isFinite(data.chars) ? data.chars : content.length;
	const active = content.trim() !== "";
	const injectionOff = data !== null && data.enabled === false;
	const missing = data !== null && data.exists === false && data.configured === true;

	const reloadButton = data === null ? null : h("button", {
		key: "reload",
		type: "button",
		className: "mem-btn mem-btn-sm doc-reload",
		"data-action": "identity-reload",
		disabled: doc.dirty || doc.busy || doc.saving,
		title: doc.dirty ? tt("identityReloadBlocked") : "",
		"aria-label": tt("identityReload"),
		onClick: doc.requestReload,
	}, tt("identityReload"));

	const meta = data === null ? null : h("div", { className: "per-meta doc-meta", key: "meta" }, [
		h(Badge, { key: "status", tone: active && !injectionOff ? "ok" : "muted", children: tt(injectionOff ? "perInjectionOff" : active ? "docStatusActive" : "identityStatusEmpty") }),
		h("span", { className: "doc-source", key: "src" }, [
			h("span", { key: "label", className: "doc-meta-label" }, tt("docSource")),
			h("code", { key: "p", className: "per-meta-path", title: typeof data.path === "string" ? data.path : "" },
				typeof data.path === "string" && data.path !== "" ? data.path : tt("commonUnknown")),
			typeof data.path === "string" && data.path !== "" ? h(DocCopyPath, { key: "copy", tt, path: data.path }) : null,
		]),
		h("span", { key: "c" }, shownChars + " " + tt("identityChars")),
		injectionOff
			? h("span", { key: "inj", className: "doc-meta-secondary" }, tt("perInjectionOff"))
			: data.injectionChars === undefined || data.injectionChars === null
			? null : h("span", { key: "inj" }, tt("perInjected", { n: data.injectionChars })),
		data.pollSeconds === undefined || data.pollSeconds === null
			? null : h("span", { key: "poll", className: "doc-meta-secondary" }, tt("perPoll", { n: data.pollSeconds })),
		h("span", { key: "reload", className: "doc-meta-end" }, reloadButton),
	]);

	const banners = [];
	if (doc.errorKind === "stale") {
		banners.push(h(Banner, {
			key: "error-stale",
			tone: "error",
			title: tt("commonError"),
			children: tt("docReloadStale", { reason: doc.error }),
			action: h("button", {
				key: "retry",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "identity-retry",
				disabled: doc.busy || doc.saving,
				onClick: doc.retryLoad,
			}, tt("commonRetry")),
		}));
	} else if (doc.error !== "" && doc.errorKind !== "afterSave") {
		banners.push(h(Banner, {
			key: "error",
			tone: "error",
			title: tt("commonError"),
			children: doc.error,
			action: h("button", {
				key: "retry",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "identity-retry",
				disabled: doc.busy || doc.saving,
				onClick: doc.retryLoad,
			}, tt("commonRetry")),
		}));
	}
	if (missing) {
		banners.push(h(Banner, {
			key: "missing",
			tone: "warn",
			title: tt("identityMissingTitle"),
			children: tt("identityMissing", { path: data.path }),
			action: onNavigate === undefined || onNavigate === null ? null : h("button", {
				key: "go",
				type: "button",
				className: "mem-btn mem-btn-sm",
				"data-action": "identity-go-config",
				onClick: () => onNavigate("config"),
			}, tt("identityGoConfig")),
		}));
	}

	let body;
	if (doc.editing) {
		const footer = [];
		if (doc.dirty) footer.push(h(DocNotice, { key: "reload-reason", kind: "info", children: tt("identityReloadBlocked") }));
		if (doc.refreshNotice !== "") footer.push(h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }));
		if (doc.editError !== "") footer.push(h(DocNotice, { key: "save-error", kind: "error", children: doc.editError }));
		if (doc.errorKind === "afterSave" && doc.error !== "") {
			footer.push(h(Banner, {
				key: "after-save-error",
				tone: "error",
				title: tt("commonError"),
				children: doc.error,
				action: h("button", {
					key: "retry",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "identity-retry",
					disabled: doc.busy || doc.saving,
					onClick: doc.retryLoad,
				}, tt("commonRetry")),
			}));
		}
		if (doc.noticeKey !== "") footer.push(h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }));
		body = h("div", { className: "doc-edit per-editor-wrap", key: "edit" }, [
			h("div", { className: "doc-block-head", key: "head" }, [
				h("h3", { className: "doc-block-title", key: "title" }, tt("identityEditorTitle")),
				doc.dirty ? h("span", { className: "doc-dirty", key: "dirty" }, tt("identityDirty")) : null,
			]),
			h("textarea", {
				key: "ta",
				className: "mem-input per-editor doc-editor identity-editor",
				rows: 8,
				spellCheck: false,
				autoFocus: true,
				value: doc.draft,
				disabled: doc.busy || doc.saving,
				"aria-label": tt("identityEditorLabel"),
				"aria-describedby": uid + "-count",
				placeholder: tt("identityEditorPlaceholder"),
				onChange: (e) => doc.changeDraft(e.target.value),
			}),
			h("div", { className: "doc-count-row per-editor-foot", key: "count-row" }, [
				h("span", {
					key: "count",
					id: uid + "-count",
					className: "per-charcount mem-charcount doc-charcount",
				}, doc.draft.length + " " + tt("identityChars")),
			]),
			h("div", { className: "doc-toolbar per-actions", key: "tools" }, [
				h("button", {
					key: "save",
					type: "button",
					className: "mem-btn mem-btn-primary",
					"data-action": "identity-save",
					disabled: !doc.canSave,
					onClick: pageSave,
				}, doc.saving ? tt("identitySaving") : tt("identitySave")),
				h("button", {
					key: "undo",
					type: "button",
					className: "mem-btn",
					"data-action": "identity-undo",
					disabled: doc.busy || doc.saving,
					onClick: doc.requestDiscard,
				}, tt("identityUndo")),
			]),
			doc.discardConfirm ? h("div", { className: "doc-confirm", key: "discard" }, [
				h("span", { key: "q" }, tt("docDiscardTitle")),
				h("button", {
					key: "keep",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "identity-discard-keep",
					onClick: doc.cancelDiscard,
				}, tt("docDiscardKeep")),
				h("button", {
					key: "drop",
					type: "button",
					className: "mem-btn mem-btn-danger mem-btn-sm",
					"data-action": "identity-discard-confirm",
					onClick: doc.confirmDiscard,
				}, tt("docDiscardConfirm")),
			]) : null,
			footer,
		]);
	} else if (data !== null) {
		const viewChildren = [];
		if (doc.noticeKey !== "") viewChildren.push(h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }));
		if (doc.refreshNotice !== "") viewChildren.push(h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }));
		if (active) {
			viewChildren.push(h("pre", { key: "preview", className: "doc-preview per-preview" }, content));
		} else {
			viewChildren.push(h(Empty, {
				key: "empty",
				title: tt("identityEmptyTitle"),
				hint: tt("identityEmptyBody"),
				action: h("button", {
					key: "create",
					type: "button",
					className: "mem-btn mem-btn-primary",
					"data-action": "identity-edit",
					disabled: doc.busy || doc.saving,
					onClick: doc.beginEdit,
				}, tt("identityCreate")),
			}));
		}
		body = h("div", { className: "doc-view per-view", key: "view" }, [
			h("div", { className: "doc-block-head", key: "head" }, [
				h("h3", { className: "doc-block-title", key: "title" }, tt("docViewTitle")),
				active ? h("button", {
					key: "edit",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "identity-edit",
					disabled: doc.busy || doc.saving,
					onClick: doc.beginEdit,
				}, tt("identityEdit")) : null,
			]),
			...viewChildren,
		]);
	} else if (doc.error === "") {
		body = h(Skeleton, { key: "loading", lines: 4 });
	}

	return h(Card, {
		title: tt("identityTitle"),
		sub: tt("identityHint"),
		children: [
			meta,
			h("div", { className: "doc-body", key: "body" }, [banners, body]),
			h("div", { className: "mem-hint doc-foot per-foot", key: "foot" }, tt("identityFootHint")),
		],
	});
}
		exps.default = IdentityCard;
		exps["IdentityCard"] = IdentityCard;
		return exps;
	})();
		//#endregion
		//#region lib/client/soul-card.js
	var mod_soul_card_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var api = mod_runtime_js["api"];
		var useSettingsWriter = mod_runtime_js["useSettingsWriter"];
		var pathOf = mod_runtime_js["pathOf"];
		var getPath = mod_runtime_js["getPath"];
		var fmtShortTime = mod_runtime_js["fmtShortTime"];
		var Card = mod_components_js["Card"];
		var Banner = mod_components_js["Banner"];
		var Empty = mod_components_js["Empty"];
		var Skeleton = mod_components_js["Skeleton"];
		var Badge = mod_components_js["Badge"];
		var useDocEditor = mod_profile_card_js["useDocEditor"];
		var DocCopyPath = mod_profile_card_js["DocCopyPath"];
		var DocNotice = mod_profile_card_js["DocNotice"];

// ── SOUL(§4.4)──────────────────────────────────────────────────────────
//
// 布局(§5.2 线框):
//   页头:标题 + 两个开关(启用 SOUL / 允许它提议修改) + 元信息(状态、来源、字符数、
//         今日提议、版本数、最后一版、重新读取);
//   待处理提议 → 当前版本(只读预览 / 页内编辑)→ 最近 3 版 +「全部历史」独立入口;
//   全屏覆盖层只用于:「提议差异对比」「版本差异」「全部历史」,不再承担编辑。
// 调用序列:挂载 → soul;编辑保存 → soulSave → soul;回滚 → soulRollback → soul;
// 采纳/忽略 → soulAdoptProposal / soulIgnoreProposal → soul;差异 → soulVersion。
// 成功写操作后调用可选 store 通知总览刷新(不依赖它渲染)。

/** SOUL 卡读写的两个设置字段(唯一确定的编辑面;和 volatile 全集对齐,见 check-seams ⑦)。 */
const SOUL_MASTER = "soulEnabled";
const SOUL_SELF_EDIT = "soulSelfEditEnabled";
const SOUL_FIELDS = [SOUL_MASTER, SOUL_SELF_EDIT];

const SOUL_AUTHOR_LABEL = { agent: "soulAuthorAgent", user: "soulAuthorUser", external: "soulAuthorExternal" };
const SOUL_AUTHOR_CLASS = { agent: "mem-badge-agent", user: "mem-badge-user", external: "mem-badge-ext" };
const authorLabel = (t, author) => t(SOUL_AUTHOR_LABEL[author] ?? "soulAuthorExternal");
const authorClass = (author) => SOUL_AUTHOR_CLASS[author] ?? "mem-badge-ext";

/** diff 的行数上限:超过就不做逐行对比(LCS 是 O(n×m),上万行会卡死主线程)。 */
const DIFF_MAX_LINES = 2000;

/**
 * 逐行 LCS diff(只用于展示;有行数上限,DP 用 Uint32 防环绕)。
 * 超限返回 `{ tooLong: true, before, after }`,由展示层用词典解释——不在数据层拼中文
 * (英文界面会直接露出这段中文)。
 */
function lineDiff(prev, next) {
	const a = prev === "" ? [] : String(prev).split("\n");
	const b = next === "" ? [] : String(next).split("\n");
	if (a.length > DIFF_MAX_LINES || b.length > DIFF_MAX_LINES) {
		return { tooLong: true, before: a.length, after: b.length };
	}
	const n = a.length, m = b.length;
	const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
	for (let i = n - 1; i >= 0; i -= 1) {
		for (let j = m - 1; j >= 0; j -= 1) {
			dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
		}
	}
	const out = [];
	let i = 0, j = 0;
	while (i < n && j < m) {
		if (a[i] === b[j]) { out.push({ t: " ", line: a[i] }); i += 1; j += 1; }
		else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ t: "-", line: a[i] }); i += 1; }
		else { out.push({ t: "+", line: b[j] }); j += 1; }
	}
	while (i < n) { out.push({ t: "-", line: a[i] }); i += 1; }
	while (j < m) { out.push({ t: "+", line: b[j] }); j += 1; }
	return { tooLong: false, rows: out };
}

/** 字符级 diff 的输入上限:两边都 ≤ 这个长度才做 LCS(SOUL 默认上限 2000)。 */
const DIFF_MAX_CHARS = 2000;

/**
 * 字符级 LCS(只用于展示)。返回左右两列字符与改动数(新增 + 删除)。
 * 超过上限返回 tooLong,由渲染层退化为并排全文,避免 O(n×m) 卡死主线程。
 */
function charDiff(prev, next) {
	const a = Array.from(String(prev ?? ""));
	const b = Array.from(String(next ?? ""));
	if (a.length > DIFF_MAX_CHARS || b.length > DIFF_MAX_CHARS) {
		return { tooLong: true, left: [], right: [], changed: 0 };
	}
	const n = a.length, m = b.length;
	const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
	for (let i = n - 1; i >= 0; i -= 1) {
		for (let j = m - 1; j >= 0; j -= 1) {
			dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
		}
	}
	const left = [], right = [];
	let changed = 0;
	let i = 0, j = 0;
	while (i < n && j < m) {
		if (a[i] === b[j]) {
			left.push({ ch: a[i], t: "" });
			right.push({ ch: b[j], t: "" });
			i += 1;
			j += 1;
		} else if (dp[i + 1][j] >= dp[i][j + 1]) {
			left.push({ ch: a[i], t: "del" });
			changed += 1;
			i += 1;
		} else {
			right.push({ ch: b[j], t: "add" });
			changed += 1;
			j += 1;
		}
	}
	while (i < n) { left.push({ ch: a[i], t: "del" }); changed += 1; i += 1; }
	while (j < m) { right.push({ ch: b[j], t: "add" }); changed += 1; j += 1; }
	return { tooLong: false, left, right, changed };
}

/** 「大改」= 改动字符 ≥ 当前长度的一半(空 SOUL 下任何非空新版都算大改)。 */
function isBigChange(prev, next, diff) {
	const currentLen = Array.from(String(prev ?? "")).length;
	const nextLen = Array.from(String(next ?? "")).length;
	if (currentLen === 0) return nextLen > 0;
	// 超长文本跳过的只是细粒度 diff,不能因此把整篇重写误判成小改;
	// 超长且内容有变化就按大改处理,多一次确认,宁可多问不可少问。
	if (diff.tooLong) return String(prev ?? "") !== String(next ?? "");
	return diff.changed >= currentLen / 2;
}

/** 提议被采纳后 SOUL 的最终正文:replace 整篇替换;append 接在当前正文之后(与后端一致)。 */
function proposalNextContent(proposal, current) {
	const next = String(proposal?.content ?? "");
	if (proposal?.mode === "replace") return next;
	const cur = String(current ?? "");
	return cur.trim() === "" ? next : cur.trim() + "\n" + next;
}

/** 相邻同类字符合并成 span,避免两三千个单字符 DOM 节点。 */
function diffSpans(chars, h) {
	const groups = [];
	for (const row of chars) {
		const last = groups[groups.length - 1];
		if (last !== undefined && last.t === row.t) last.text += row.ch;
		else groups.push({ t: row.t, text: row.ch });
	}
	return groups.map((group, index) => h("span", {
		className: group.t === "add" ? "add" : group.t === "del" ? "del" : "",
		key: String(index),
	}, group.text));
}

/** 提议对比:左原版 / 右新版,改动片段高亮;大改在顶部标明。 */
function ProposalDiff({ prev, next, diff, big, t }) {
	const { h } = react;
	// 兜底:调用方漏传 diff 时这里自己算一份(漏传曾经 = 读 undefined.tooLong 炸掉整张卡)。
	const d = diff ?? charDiff(prev, next);
	const bigBar = big
		? h("div", { className: "mem-diff-big", key: "big" }, [
			h("span", { className: "mem-badge mem-badge-warn", key: "b" }, t("soulBigChange")),
			h("span", { className: "mem-hint", key: "h" }, t("soulBigChangeHint")),
		])
		: null;
	if (d.tooLong) {
		return h("div", { className: "mem-overlay-main", key: "main" }, [
			bigBar,
			h("div", { className: "mem-diff-two", key: "two" }, [
				h("div", { className: "mem-diff-col", key: "l" }, [
					h("div", { className: "mem-diff-head", key: "h" }, t("soulProposalPrev")),
					h("pre", { className: "mem-diff-pre", key: "p" }, prev),
				]),
				h("div", { className: "mem-diff-col", key: "r" }, [
					h("div", { className: "mem-diff-head", key: "h" }, t("soulProposalNext")),
					h("pre", { className: "mem-diff-pre", key: "p" }, next),
				]),
			]),
			h("div", { className: "mem-hint", key: "hint" }, t("soulDiffTooLong")),
		]);
	}
	return h("div", { className: "mem-overlay-main", key: "main" }, [
		bigBar,
		h("div", { className: "mem-diff-two", key: "two" }, [
			h("div", { className: "mem-diff-col", key: "l" }, [
				h("div", { className: "mem-diff-head", key: "h" }, t("soulProposalPrev")),
				h("pre", { className: "mem-diff-pre", key: "p" }, diffSpans(d.left, h)),
			]),
			h("div", { className: "mem-diff-col", key: "r" }, [
				h("div", { className: "mem-diff-head", key: "h" }, t("soulProposalNext")),
				h("pre", { className: "mem-diff-pre", key: "p" }, diffSpans(d.right, h)),
			]),
		]),
		h("div", { className: "mem-hint", key: "hint" }, t("soulProposalDiffHint")),
	]);
}

/** 版本历史行:最近 3 版(卡片)与全部历史(弹层)共用;limit 省略 = 全量。 */
function SoulVersionRows({ rows, t, onDiff, onRollback, limit }) {
	const { h } = react;
	const list = limit === undefined ? rows : rows.slice(0, limit);
	return list.map((row) => h("div", { className: "mem-soul-v", key: row.id }, [
		h("span", { className: "when", key: "w" }, fmtShortTime(row.ts)),
		h("span", { className: "mem-badge " + authorClass(row.author), key: "a" }, authorLabel(t, row.author)),
		h("span", { className: "why", key: "y", title: row.reason }, row.reason === "" ? "—" : row.reason),
		h("span", { className: "delta", key: "d" }, row.before + " → " + row.after),
		h("span", { className: "acts", key: "acts" }, [
			h("button", { className: "mem-btn mem-btn-sm", key: "diff", type: "button", onClick: () => onDiff(row.id) }, t("soulDiff")),
			h("button", { className: "mem-btn mem-btn-sm", key: "rb", type: "button", "data-action": "soul-rollback", onClick: () => onRollback(row.id) }, t("soulRollback")),
		]),
	]));
}

/** diff 视图:版本回看与提议预览共用一个渲染器(别让两处样式/结构漂移)。 */
function DiffBlock({ prev, next, hint, t }) {
	const { h } = react;
	const diff = lineDiff(prev, next);
	const tooLongHint = diff.tooLong
		? t("soulLineDiffTooLong", { before: diff.before, after: diff.after, max: DIFF_MAX_LINES })
		: "";
	return h("div", { className: "mem-overlay-main", key: "main" }, [
		diff.tooLong
			? h("div", { className: "mem-diff-two", key: "two" }, [
				h("div", { className: "mem-diff-col", key: "l" }, [
					h("div", { className: "mem-diff-head", key: "h" }, t("soulProposalPrev")),
					h("pre", { className: "mem-diff-pre", key: "p" }, prev),
				]),
				h("div", { className: "mem-diff-col", key: "r" }, [
					h("div", { className: "mem-diff-head", key: "h" }, t("soulProposalNext")),
					h("pre", { className: "mem-diff-pre", key: "p" }, next),
				]),
			])
			: h("div", { className: "mem-diff", key: "d" },
				h("pre", null, diff.rows.map((row, index) =>
					h("span", {
						className: "ln" + (row.t === "+" ? " add" : row.t === "-" ? " del" : ""),
						key: String(index),
					}, row.t + " " + row.line)))),
		h("div", { className: "mem-hint", key: "hint" }, tooLongHint === "" ? hint : `${tooLongHint} ${hint}`),
	]);
}

function notifyOverview(store) {
	if (store === undefined || store === null) return;
	try {
		if (typeof store.afterMutation === "function") store.afterMutation("soul");
		else if (typeof store.refreshOverview === "function") store.refreshOverview();
	} catch {
		// 总览刷新失败不影响本卡已完成的本地状态。
	}
}

/**
 * 跨页定位目标(overview 待决定 → SOUL 提议对比)的一次性令牌。
 * 有 `target.at` 时以它为键(外壳每次 go 都盖新时间戳);缺失时退回 proposalId + 动作组合,
 * 让直接调用不传 at 也只会触发一次。无效目标返回空串,不消费任何状态。
 */
function soulTargetKey(target) {
	if (target === null || target === undefined || typeof target !== "object") return "";
	const proposalId = typeof target.proposalId === "string" ? target.proposalId : "";
	if (proposalId === "") return "";
	const at = target.at;
	if (at !== undefined && at !== null && at !== "") return "at:" + String(at);
	return "proposal:" + proposalId + (target.openDiff === true ? "|diff" : "|plain");
}

function SoulCard({ form, t, refreshKey, store, target }) {
	const { h, useState, useEffect, useCallback, useSyncExternalStore } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const doc = useDocEditor({
		tt,
		refreshKey,
		loadAction: "soul",
		saveAction: "soulSave",
		saveNoticeKey: "soulSaved",
		afterSaveErrorKey: "soulReloadFailedAfterSave",
		reloadOnSave: true,
		holdEditUntilReload: false,
		applySaved: (data, content, r) => ({
			...data,
			content,
			chars: typeof r.chars === "number" ? r.chars : content.length,
		}),
	});
	const [overlay, setOverlay] = useState(null); // null | { mode:"proposal", proposal, diff, big? } | { mode:"diff", entry } | { mode:"history" }
	const [confirmId, setConfirmId] = useState("");
	const [ignoreId, setIgnoreId] = useState("");
	const [ignoreReason, setIgnoreReason] = useState("");
	const [conflictId, setConflictId] = useState("");
	const [bigConfirm, setBigConfirm] = useState(false);
	const [busy, setBusy] = useState(false);
	// 动作反馈按触发区域归属:提议区 / 版本区 / 覆盖层内(base.js 无 toast 机制)。
	const [feedback, setFeedback] = useState(null); // { tone:"ok"|"error"|"info", text, scope:"proposals"|"history"|"overlay" }
	const [focusBox] = useState(() => ({ opener: null }));
	const [targetBox] = useState(() => ({ seen: "" }));
	const overlayOpen = overlay !== null;

	// 订阅配置快照(总开关 / 允许提议);表单缺席时按只读空快照兜底,不抛错。
	const subscribe = useCallback((cb) => (form !== null && form !== undefined && typeof form.subscribe === "function"
		? form.subscribe(cb) : () => {}), [form]);
	const getSnapshot = useCallback(() => (form !== null && form !== undefined && typeof form.getSnapshot === "function"
		? form.getSnapshot() : { status: "unavailable", value: {}, user: {}, revision: 0, writable: false }), [form]);
	const snapshot = useSyncExternalStore(subscribe, getSnapshot) ?? { status: "unavailable", value: {} };
	const writer = useSettingsWriter(form, tt);

	const data = doc.data;
	const content = doc.content;
	const history = data !== null && Array.isArray(data.history) ? data.history : [];
	const proposals = data !== null && Array.isArray(data.proposals) ? data.proposals : [];
	const empty = data !== null && content === "";
	const masterRaw = getPath(snapshot.value, pathOf(SOUL_MASTER));
	const selfRaw = getPath(snapshot.value, pathOf(SOUL_SELF_EDIT));
	const masterOn = typeof masterRaw === "boolean" ? masterRaw : data?.enabled === true;
	const selfEditOn = typeof selfRaw === "boolean" ? selfRaw : data?.selfEditEnabled === true;
	const ready = snapshot.status === "ready";

	/** 关闭覆盖层的唯一入口:清覆盖层临时状态并把焦点还给触发者。 */
	const closeOverlay = () => {
		setOverlay(null);
		setConfirmId("");
		setConflictId("");
		setBigConfirm(false);
		setFeedback((prev) => (prev !== null && prev.scope === "overlay" ? null : prev));
		const target = focusBox.opener;
		focusBox.opener = null;
		if (target !== null && target !== undefined && typeof target.focus === "function") target.focus();
	};

	// 打开覆盖层:记下当前焦点并把它移进对话框;关闭时由 closeOverlay 还原触发者。
	useEffect(() => {
		if (!overlayOpen) return undefined;
		const docu = typeof document === "undefined" ? null : document;
		if (docu === null) return undefined;
		const opener = docu.activeElement;
		if (opener !== null && opener !== undefined && typeof opener.focus === "function") focusBox.opener = opener;
		const panel = typeof docu.querySelector === "function" ? docu.querySelector(".mem-overlay-panel") : null;
		if (panel !== null && panel !== undefined && typeof panel.focus === "function") panel.focus();
		return undefined;
	}, [overlayOpen]);

	const onOverlayKeyDown = (event) => {
		if (event?.key !== "Escape") return;
		event.preventDefault?.();
		closeOverlay();
	};

	const notifySoul = () => notifyOverview(store);

	const writeFlag = (key, value) => {
		if (!ready) return;
		Promise.resolve(writer.mutate([{ op: "set", path: pathOf(key), value }]))
			.then((accepted) => { if (accepted === true) notifySoul(); });
	};

	const pageSave = () => {
		doc.save().then((ok) => { if (ok === true) notifySoul(); });
	};

	const openHistory = () => {
		setConfirmId("");
		setConflictId("");
		setBigConfirm(false);
		setFeedback(null);
		setOverlay({ mode: "history" });
	};

	const openDiff = (id, fromOverlay = false) => {
		setConfirmId("");
		setFeedback(null);
		api("soulVersion", { id })
			.then((r) => {
				setBigConfirm(false);
				setOverlay({ mode: "diff", entry: r?.entry ?? {} });
			})
			.catch((e) => {
				setFeedback({
					tone: "error",
					text: String(e?.message ?? e),
					scope: fromOverlay || overlay !== null ? "overlay" : "history",
				});
			});
	};

	const conflictBar = (id, mode) => conflictId !== id ? null : h("div", {
		className: "mem-soul-confirm", key: "conflict-" + id,
	}, [
		h("span", { key: "q" }, tt(mode === "append" ? "soulConflictAppend" : "soulConflictReplace")),
		h("span", { key: "sp", style: { marginLeft: "auto" } }),
		h("button", {
			className: "mem-btn", key: "c", type: "button", "data-action": "soul-conflict-cancel",
			onClick: () => setConflictId(""),
		}, tt("soulConflictCancel")),
		h("button", {
			className: "mem-btn mem-btn-primary", key: "ok", type: "button", disabled: busy,
			"data-action": "soul-conflict-force",
			onClick: () => actProposal(id, "soulAdoptProposal", { force: true }),
		}, tt("soulConflictForce")),
	]);

	const confirmBar = () => h("div", { className: "mem-soul-confirm", key: "cf" }, [
		h("span", { key: "q" }, tt("soulConfirm")),
		h("span", { key: "sp", style: { marginLeft: "auto" } }),
		h("button", { className: "mem-btn", key: "c", type: "button", "data-action": "soul-rollback-cancel", onClick: () => setConfirmId("") }, tt("soulCancel")),
		h("button", {
			className: "mem-btn mem-btn-primary", key: "ok", type: "button", disabled: busy,
			"data-action": "soul-rollback-confirm",
			onClick: () => rollback(confirmId),
		}, tt("soulConfirmOk")),
	]);

	const openProposalOverlay = (p) => {
		const prev = data === null ? "" : content;
		// append 提议的正文只是待追加片段:对比的"新版"应是追加后的完整 SOUL,而不是片段本身,
		// 否则会把当前全文误显示成被整段删除。replace 仍是整篇替换。
		const next = proposalNextContent(p, prev);
		const diff = charDiff(prev, next);
		setBigConfirm(false);
		setConfirmId("");
		setConflictId("");
		setFeedback(null);
		setOverlay({ mode: "proposal", proposal: p, diff, next, big: isBigChange(prev, next, diff) });
	};

	// 跨页一次性定位:等 soul 快照可用后按 proposalId 找提议;openDiff:true 只打开对比覆盖层,
	// 不改草稿、不发送采纳/force 请求。同一 target 令牌(优先 target.at)只消费一次,
	// 关闭后重新渲染不会自动再开;目标不存在时静默忽略,绝不拿别的提议顶替。
	useEffect(() => {
		const key = soulTargetKey(target);
		if (key === "" || targetBox.seen === key) return undefined;
		if (data === null) return undefined;
		targetBox.seen = key;
		if (target.openDiff !== true) return undefined;
		const hit = proposals.find((p) => p !== null && p !== undefined && p.id === target.proposalId);
		if (hit === undefined) return undefined;
		openProposalOverlay(hit);
		return undefined;
	}, [target?.at, target?.proposalId, target?.openDiff, data, targetBox]);

	const askProposal = (p) => {
		if (p.mode === "replace") {
			openProposalOverlay(p);
			return;
		}
		actProposal(p.id, "soulAdoptProposal");
	};

	const rollback = (id) => {
		setBusy(true);
		setFeedback(null);
		api("soulRollback", { id })
			.then((r) => {
				setConfirmId("");
				setFeedback({
					tone: "ok",
					text: tt("soulSaved") + " · " + String(r?.id ?? ""),
					scope: overlay !== null ? "overlay" : "history",
				});
				notifySoul();
				doc.reloadFromServer();
			})
			.catch((e) => {
				setFeedback({
					tone: "error",
					text: String(e?.message ?? e),
					scope: overlay !== null ? "overlay" : "history",
				});
			})
			.finally(() => setBusy(false));
	};

	// 提议通道(§9-17):采纳 = 用户通道写入 SOUL(整篇 replace / 追加 append);忽略 = 归档。
	const actProposal = (id, action, payload) => {
		if (busy) return;
		const scope = overlay !== null ? "overlay" : "proposals";
		setBusy(true);
		setFeedback(null);
		setConflictId("");
		api(action, { id, ...(payload ?? {}) })
			.then(() => {
				closeOverlay();
				setIgnoreId("");
				setIgnoreReason("");
				setConflictId("");
				setFeedback({
					tone: "ok",
					text: tt(action === "soulAdoptProposal" ? "soulAdopted" : "soulIgnored"),
					scope: "proposals",
				});
				notifySoul();
				doc.reloadFromServer();
			})
			.catch((e) => {
				if (e?.code === "soul-conflict") {
					setConflictId(id);
					setFeedback(null);
					return;
				}
				setFeedback({ tone: "error", text: String(e?.message ?? e), scope });
			})
			.finally(() => setBusy(false));
	};
	const startIgnore = (id) => { setIgnoreId(id); setIgnoreReason(""); setConflictId(""); setFeedback(null); };
	const cancelIgnore = () => { setIgnoreId(""); setIgnoreReason(""); };
	const confirmIgnore = (id) => {
		const reason = ignoreReason.trim();
		actProposal(id, "soulIgnoreProposal", reason === "" ? undefined : { reason });
	};

	const feedbackNode = (scope) => feedback === null || feedback.scope !== scope ? null : h(DocNotice, {
		key: "feedback",
		kind: feedback.tone === "error" ? "error" : feedback.tone === "ok" ? "ok" : "info",
		children: feedback.text,
	});

	const reloadButton = data === null ? null : h("button", {
		key: "reload",
		type: "button",
		className: "mem-btn mem-btn-sm doc-reload",
		"data-action": "soul-reload",
		disabled: doc.dirty || doc.busy || doc.saving,
		title: doc.dirty ? tt("soulReloadBlocked") : "",
		"aria-label": tt("soulReload"),
		onClick: doc.requestReload,
	}, tt("soulReload"));

	// ── 页头开关(保留旧 DOM 契约:data-on / data-disabled / aria-label / title)──
	const toggles = h("span", { className: "mem-soul-toggles", key: "sw" }, [
		h("span", {
			className: "mem-switch", key: "master",
			role: "switch", tabIndex: 0,
			"aria-checked": String(masterOn),
			"aria-label": tt("soulMaster"),
			title: tt("soulMasterHint"),
			"data-on": String(masterOn),
			onClick: () => { if (ready) writeFlag(SOUL_MASTER, !masterOn); },
			onKeyDown: (e) => {
				if (e.key !== " " && e.key !== "Enter") return;
				e.preventDefault();
				if (ready) writeFlag(SOUL_MASTER, !masterOn);
			},
		}, [h("i", { className: "dot", key: "d" }), tt("soulMaster")]),
		h("span", {
			className: "mem-switch", key: "self",
			role: "switch",
			tabIndex: masterOn ? 0 : -1,
			"aria-checked": String(selfEditOn),
			"aria-label": tt("soulSelfEdit"),
			"aria-disabled": String(!masterOn),
			"data-on": String(selfEditOn),
			"data-disabled": String(!masterOn),
			title: masterOn ? "" : tt("soulSelfEditDisabled"),
			onClick: () => {
				if (!ready || !masterOn) return;
				writeFlag(SOUL_SELF_EDIT, !selfEditOn);
			},
			onKeyDown: (e) => {
				if (e.key !== " " && e.key !== "Enter") return;
				e.preventDefault();
				if (!ready || !masterOn) return;
				writeFlag(SOUL_SELF_EDIT, !selfEditOn);
			},
		}, [h("i", { className: "dot", key: "d" }), tt("soulSelfEdit")]),
	]);
	const headerActions = h("div", { className: "doc-actions-col soul-head-actions" }, [
		toggles,
		writer.error !== ""
			? h("div", { key: "write-error", className: "mem-msg mem-msg-error soul-toggle-error", role: "alert" },
				tt("commonError") + " · " + writer.error)
			: null,
	]);

	// ── 元信息(className 保持旧契约供客户端时间测试/样式选择)────────────
	const shownChars = data !== null && typeof data.chars === "number" && Number.isFinite(data.chars) ? data.chars : content.length;
	const meta = data === null ? null : h("div", { className: "mem-soul-meta soul-meta", key: "meta" }, [
		h(Badge, { key: "status", tone: masterOn ? "ok" : "muted", children: tt(masterOn ? "docStatusActive" : "soulStatusOff") }),
		h("span", { className: "doc-source", key: "src" }, [
			h("span", { key: "label", className: "doc-meta-label" }, tt("docSource")),
			h("code", { key: "p", title: typeof data.path === "string" ? data.path : "" },
				typeof data.path === "string" && data.path !== "" ? data.path : tt("commonUnknown")),
			typeof data.path === "string" && data.path !== "" ? h(DocCopyPath, { key: "copy", tt, path: data.path }) : null,
		]),
		h("span", { key: "c" }, (empty ? tt("soulNoFile") + " · " : "")
			+ shownChars + " " + tt("soulCharsUnit")),
		h("span", { key: "d" }, tt("soulTodayEdit") + " " + (data.dailyUsed ?? "?") + "/" + (data.dailyBudget ?? "?")),
		h("span", { key: "v" }, tt("soulVersionCount") + " " + history.length),
		data.lastVersion === null || data.lastVersion === undefined ? null
			: h("span", { key: "l" },
				tt("soulLastVersion") + " " + fmtShortTime(data.lastVersion.ts) + "(" + authorLabel(tt, data.lastVersion.author) + ")"),
		h("span", { key: "reload", className: "doc-meta-end" }, reloadButton),
	]);

	// ── 写失败/重读失败横幅(首屏失败就地重试,不清空已有内容)────────────
	const retryButton = h("button", {
		key: "retry",
		type: "button",
		className: "mem-btn mem-btn-sm",
		"data-action": "soul-retry",
		disabled: doc.busy || doc.saving,
		onClick: doc.retryLoad,
	}, tt("commonRetry"));
	const docErrorBanner = doc.error === "" || doc.errorKind === "afterSave" && doc.editing ? null
		: h(Banner, {
			key: "doc-error",
			tone: "error",
			title: tt("commonError"),
			children: doc.errorKind === "stale" || doc.errorKind === "afterSave"
				? tt("docReloadStale", { reason: doc.error })
				: doc.error,
			action: retryButton,
		});
	const afterSaveBanner = doc.error === "" || doc.errorKind !== "afterSave" ? null : h(Banner, {
		key: "after-save-error",
		tone: "error",
		title: tt("commonError"),
		children: doc.error,
		action: retryButton,
	});

	// ── 待处理提议 ───────────────────────────────────────────────────
	const proposalNodes = proposals.map((p) => h("div", { className: "soul-proposal", key: p.id }, [
		h("div", { className: "mem-soul-v", key: "row" }, [
			h("span", { className: "mem-badge mem-badge-user", key: "m" },
				p.mode === "replace" ? tt("soulProposalReplace") : tt("soulProposalAppend")),
			h("span", { className: "why", key: "c", title: p.reason === "" ? p.content : p.reason },
				p.mode === "replace" ? (p.reason === "" ? tt("soulProposalView") : p.reason) : p.content),
			p.mode !== "replace" && typeof p.reason === "string" && p.reason !== ""
				? h("span", { className: "prop-reason", key: "reason", title: p.reason }, p.reason)
				: null,
			p.createdAt === undefined || p.createdAt === null || p.createdAt === ""
				? null : h("span", { className: "prop-time", key: "t" }, fmtShortTime(p.createdAt)),
			h("span", { className: "delta", key: "d" }, p.mode === "replace"
				? (data === null ? "?" : content.length) + " → " + p.chars
				: "+" + p.chars),
			h("span", { className: "acts", key: "acts" }, [
				h("button", {
					className: "mem-btn mem-btn-sm", key: "v", type: "button", disabled: busy || doc.saving,
					"data-action": "soul-proposal-view",
					onClick: () => openProposalOverlay(p),
				}, tt("soulProposalView")),
				h("button", {
					className: "mem-btn mem-btn-sm mem-btn-primary", key: "a", type: "button",
					"data-action": "soul-proposal-adopt", disabled: busy || doc.saving,
					onClick: () => askProposal(p),
				}, tt("soulAdopt")),
				h("button", {
					className: "mem-btn mem-btn-sm", key: "i", type: "button",
					"data-action": "soul-proposal-ignore", disabled: busy || doc.saving,
					onClick: () => startIgnore(p.id),
				}, tt("soulIgnore")),
			]),
		]),
		// 忽略前先摆一行确认:理由可留空(留空 = 不带理由),确认后才归档。
		ignoreId === p.id
			? h("div", { className: "mem-soul-confirm", key: "ignore-confirm" }, [
				h("span", { key: "q" }, tt("soulIgnoreTitle")),
				h("input", {
					className: "mem-input", key: "in", type: "text",
					value: ignoreReason,
					placeholder: tt("soulIgnoreHint"),
					"aria-label": tt("soulIgnoreHint"),
					onChange: (e) => setIgnoreReason(e.target.value),
					onKeyDown: (e) => { if (e.key === "Enter") confirmIgnore(p.id); },
				}),
				h("span", { key: "sp", style: { marginLeft: "auto" } }),
				h("button", { className: "mem-btn", key: "c", type: "button", "data-action": "soul-ignore-cancel", onClick: cancelIgnore }, tt("soulIgnoreCancel")),
				h("button", {
					className: "mem-btn mem-btn-primary", key: "ok", type: "button", disabled: busy,
					"data-action": "soul-ignore-confirm",
					onClick: () => confirmIgnore(p.id),
				}, tt("soulIgnoreConfirm")),
			])
			: null,
		// append 提议没有对比覆盖层:冲突确认条直接摆在卡片里(replace 的在覆盖层里)。
		p.mode !== "replace" ? conflictBar(p.id, p.mode) : null,
	]));
	const proposalsBlock = data === null || (proposals.length === 0 && (feedback === null || feedback.scope !== "proposals"))
		? null
		: h("div", { className: "soul-proposals", key: "proposals" }, [
			h("div", { className: "mem-soul-hist-head", key: "head" }, [
				h("span", { key: "n" }, tt("soulProposals") + " (" + proposals.length + ")"),
				h("span", { className: "mem-hint", key: "hint" }, tt("soulProposalHint")),
			]),
			...proposalNodes,
			feedbackNode("proposals"),
		]);

	// ── 当前版本:只读预览 / 页内编辑 / 空态 ─────────────────────────
	const textareaCount = doc.draft.length + " " + tt("soulCharsUnit");
	const editFooter = [];
	if (doc.dirty) editFooter.push(h(DocNotice, { key: "reload-reason", kind: "info", children: tt("soulReloadBlocked") }));
	if (doc.refreshNotice !== "") editFooter.push(h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }));
	if (doc.editError !== "") editFooter.push(h(DocNotice, { key: "save-error", kind: "error", children: doc.editError }));
	if (doc.errorKind === "afterSave" && doc.error !== "") editFooter.push(afterSaveBanner);
	if (doc.noticeKey !== "") editFooter.push(h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }));

	let currentBlock;
	if (data === null) {
		currentBlock = null;
	} else if (doc.editing) {
		currentBlock = h("div", { className: "soul-current soul-current-edit doc-edit", key: "current" }, [
			h("div", { className: "doc-block-head", key: "head" }, [
				h("div", { key: "titles" }, [
					h("h3", { className: "doc-block-title", key: "title" }, tt("soulEditorTitle")),
					h("div", { className: "mem-hint", key: "sub" }, tt("soulEditorSub")),
				]),
				doc.dirty ? h("span", { className: "doc-dirty", key: "dirty" }, tt("soulDirty")) : null,
			]),
			h("textarea", {
				key: "ta",
				className: "mem-input per-editor doc-editor mem-editor soul-editor",
				rows: 10,
				spellCheck: false,
				autoFocus: true,
				value: doc.draft,
				disabled: doc.busy || doc.saving,
				"aria-label": tt("soulEditorTitle"),
				"aria-describedby": "soul-count",
				placeholder: tt("soulEditorPlaceholder"),
				onChange: (e) => doc.changeDraft(e.target.value),
			}),
			h("div", { className: "doc-count-row per-editor-foot", key: "count-row" }, [
				h("span", {
					key: "count", id: "soul-count",
					className: "per-charcount mem-charcount doc-charcount",
				}, textareaCount),
			]),
			h("div", { className: "doc-toolbar", key: "tools" }, [
				h("button", {
					key: "save", type: "button", className: "mem-btn mem-btn-primary",
					"data-action": "soul-save", disabled: !doc.canSave, onClick: pageSave,
				}, tt("soulSave")),
				h("button", {
					key: "undo", type: "button", className: "mem-btn",
					"data-action": "soul-undo", disabled: doc.busy || doc.saving, onClick: doc.requestDiscard,
				}, tt("soulUndo")),
			]),
			doc.discardConfirm ? h("div", { className: "doc-confirm", key: "discard" }, [
				h("span", { key: "q" }, tt("docDiscardTitle")),
				h("button", {
					key: "keep", type: "button", className: "mem-btn mem-btn-sm",
					"data-action": "soul-discard-keep", onClick: doc.cancelDiscard,
				}, tt("docDiscardKeep")),
				h("button", {
					key: "drop", type: "button", className: "mem-btn mem-btn-danger mem-btn-sm",
					"data-action": "soul-discard-confirm", onClick: doc.confirmDiscard,
				}, tt("docDiscardConfirm")),
			]) : null,
			...editFooter,
		]);
	} else if (empty) {
		currentBlock = h("div", { className: "soul-current soul-current-empty", key: "current" }, [
			afterSaveBanner,
			doc.errorKind === "stale" ? docErrorBanner : null,
			doc.noticeKey !== "" ? h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }) : null,
			doc.refreshNotice !== "" ? h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }) : null,
			h(Empty, {
				key: "empty",
				title: tt("soulEmptyTitle"),
				hint: tt("soulEmptyBody"),
				action: h("button", {
					key: "create", type: "button", className: "mem-btn mem-btn-primary",
					"data-action": "soul-edit", disabled: doc.busy || doc.saving, onClick: doc.beginEdit,
				}, tt("soulCreate")),
			}),
		]);
	} else {
		const previewChildren = [];
		if (afterSaveBanner !== null) previewChildren.push(afterSaveBanner);
		else if (docErrorBanner !== null) previewChildren.push(docErrorBanner);
		if (doc.noticeKey !== "") previewChildren.push(h(DocNotice, { key: "saved", kind: "ok", children: tt(doc.noticeKey) }));
		if (doc.refreshNotice !== "") previewChildren.push(h(DocNotice, { key: "refresh", kind: "info", children: doc.refreshNotice }));
		currentBlock = h("div", { className: "mem-soul-preview soul-preview doc-preview-card", key: "current" }, [
			h("div", { className: "soul-preview-head", key: "head" }, [
				h("span", { className: "soul-preview-title", key: "t" }, tt("soulPreviewTitle")),
				h("button", {
					className: "mem-btn mem-btn-sm", key: "edit", type: "button",
					"data-action": "soul-edit", disabled: busy || doc.busy || doc.saving, onClick: doc.beginEdit,
				}, tt("soulEdit")),
			]),
			...previewChildren,
			h("pre", { key: "p", className: "soul-preview-text" }, content),
			h("div", { className: "mem-soul-preview-foot", key: "f" }, [
				h("span", { className: "mem-hint", key: "h" }, tt("soulPreviewHint")),
			]),
		]);
	}

	// ── 最近版本 / 全部历史(独立入口,不进入编辑)────────────────────
	const pageConfirm = overlay === null && confirmId !== "" ? confirmBar() : null;
	let historyBlock = null;
	if (data !== null && !empty) {
		if (data.persisted === true) {
			historyBlock = h("div", { className: "soul-history", key: "history" }, [
				h("div", { className: "mem-soul-hist-head", key: "head" }, [
					h("span", { key: "n" }, tt("soulRecentVersions")),
					h("button", {
						className: "mem-btn mem-btn-sm", key: "all", type: "button",
						"data-action": "soul-all-history", onClick: openHistory,
					}, tt("soulAllHistory")),
				]),
				history.length === 0
					? h("div", { className: "mem-hint", key: "none" }, tt("soulNoVersions"))
					: h("div", { className: "mem-soul-hist", key: "rows" },
						h(SoulVersionRows, {
							rows: history, t: tt, limit: 3,
							onDiff: (id) => openDiff(id, false),
							onRollback: (id) => { setFeedback(null); setConfirmId(id); },
						})),
				feedbackNode("history"),
				pageConfirm,
			]);
		} else {
			historyBlock = h("div", { className: "soul-history", key: "history" }, [
				h("div", { className: "mem-hint", key: "np" }, tt("soulUnpersisted")),
				feedbackNode("history"),
				pageConfirm,
			]);
		}
	}

	// 提议区失败/忽略失败等作用域不在历史区的,也给它一个可见位置(页面顶部提示条)。
	const strayFeedback = feedback !== null && feedback.scope !== "overlay"
		&& feedback.scope !== "proposals" && (feedback.scope !== "history" || historyBlock === null)
		? feedbackNode(feedback.scope === "history" ? "history" : feedback.scope) : null;

	const initialError = data === null && doc.error !== "" ? docErrorBanner : null;
	const cardChildren = [meta];
	if (initialError !== null) cardChildren.push(initialError);
	if (data === null && doc.error === "") {
		cardChildren.push(h(Skeleton, { key: "loading", lines: 5 }));
	}
	if (strayFeedback !== null) cardChildren.push(strayFeedback);
	if (proposalsBlock !== null) cardChildren.push(proposalsBlock);
	if (currentBlock !== null) cardChildren.push(currentBlock);
	if (historyBlock !== null) cardChildren.push(historyBlock);
	cardChildren.push(h("div", { className: "mem-hint soul-foot", key: "foot" }, tt("soulFootHint")));

	const card = h(Card, {
		title: tt("soulTitle"),
		sub: tt("soulHint"),
		actions: headerActions,
		className: "soul-card",
		children: cardChildren,
	});

	if (overlay === null) return card;

	const proposalEntry = overlay.mode === "proposal" ? overlay.proposal : null;
	let overlayTitle = tt("soulDiffTitle");
	let overlaySub = "";
	let overlayBody;
	if (overlay.mode === "proposal" && proposalEntry !== null) {
		overlayTitle = tt("soulProposalDiffTitle");
		overlaySub = (proposalEntry.reason === "" ? "" : proposalEntry.reason + " · ")
			+ (data === null ? "?" : content.length) + " → "
			+ (typeof overlay.next === "string" ? overlay.next.length : proposalEntry.chars) + " " + tt("soulCharsUnit");
		overlayBody = h(ProposalDiff, {
			prev: data === null ? "" : content,
			next: typeof overlay.next === "string" ? overlay.next : proposalEntry.content,
			diff: overlay.diff,
			big: overlay.big === true,
			t: tt,
		});
	} else if (overlay.mode === "diff") {
		const entry = overlay.entry ?? {};
		overlayTitle = tt("soulDiffTitle");
		overlaySub = fmtShortTime(entry.ts) + " · " + authorLabel(tt, entry.author)
			+ (entry.reason === undefined || entry.reason === "" ? "" : " · " + entry.reason);
		overlayBody = h(DiffBlock, {
			prev: entry.prevContent ?? "",
			next: entry.nextContent ?? "",
			hint: tt("soulDiffHint"),
			t: tt,
		});
	} else {
		overlayTitle = tt("soulHistoryTitle");
		overlaySub = tt("soulHistorySub");
		overlayBody = h("div", { className: "mem-overlay-main soul-history-panel" }, [
			h("div", { className: "mem-soul-hist-head", key: "head" }, [
				h("span", { key: "n" }, tt("soulVersionCount") + "(" + history.length + ")"),
				h("span", { key: "hint", className: "mem-hint" }, tt("soulHistoryHint")),
			]),
			feedbackNode("overlay"),
			confirmId !== "" ? confirmBar() : null,
			data !== null && data.persisted === true && history.length > 0
				? h("div", { className: "mem-soul-hist soul-history-all", key: "rows" },
					h(SoulVersionRows, {
						rows: history, t: tt,
						onDiff: (id) => openDiff(id, true),
						onRollback: (id) => { setFeedback(null); setConfirmId(id); },
					}))
				: h("div", { className: "mem-hint", key: "empty" }, tt("soulNoVersions")),
		]);
	}

	const overlayAction = overlay.mode === "proposal" && proposalEntry !== null
		? h("button", {
			className: "mem-btn mem-btn-primary", key: "s", type: "button", disabled: busy,
			"data-action": "soul-proposal-adopt-here",
			onClick: () => {
				if (overlay.big === true && bigConfirm !== true) { setBigConfirm(true); return; }
				actProposal(proposalEntry.id, "soulAdoptProposal");
			},
		}, overlay.big === true && bigConfirm !== true ? tt("soulBigChangeConfirm") : tt("soulProposalAdoptHere"))
		: null;

	return h("div", null, [
		card,
		h("div", {
			className: "mem-overlay", key: "ov",
			onClick: closeOverlay,
		}, h("div", {
			className: "mem-overlay-panel",
			role: "dialog",
			"aria-modal": "true",
			"aria-label": overlayTitle,
			tabIndex: -1,
			onClick: (e) => e.stopPropagation(),
			onKeyDown: onOverlayKeyDown,
		}, [
			h("div", { className: "mem-overlay-head", key: "head" }, [
				h("div", { key: "l" }, [
					h("h3", { key: "t" }, overlayTitle),
					overlaySub === "" ? null : h("div", { className: "mem-overlay-sub", key: "s" }, overlaySub),
				]),
				h("div", { key: "r", className: "doc-overlay-actions" }, [
					overlayAction,
					h("button", { className: "mem-btn", key: "c", type: "button", onClick: closeOverlay }, tt("soulClose")),
				]),
			]),
			overlay.mode === "proposal" && proposalEntry !== null ? feedbackNode("overlay") : null,
			overlay.mode === "proposal" && proposalEntry !== null ? conflictBar(proposalEntry.id, proposalEntry.mode) : null,
			h("div", { className: "mem-overlay-body", key: "body" }, overlayBody),
		])),
	]);
}
		exps.default = SoulCard;
		exps["SOUL_FIELDS"] = SOUL_FIELDS;
		exps["SoulCard"] = SoulCard;
		return exps;
	})();
		//#endregion
		//#region lib/client/rules-card.js
	var mod_rules_card_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var api = mod_runtime_js["api"];
		var Card = mod_components_js["Card"];
		var Banner = mod_components_js["Banner"];
		var Empty = mod_components_js["Empty"];
		var Skeleton = mod_components_js["Skeleton"];
		var Badge = mod_components_js["Badge"];
/**
 * 行为律法页(§18)：候选 → 已生效 → 已归档 三段；归档只能先“重新作为候选”，再次采纳才生效。
 *
 * 与普通记忆彻底分开：这里只发规则专用动作(ruleAdopt / ruleIgnore / ruleArchive / ruleRestore)，
 * 不提供通用 archive/restore/confirm/reject，也不进检索。常驻预算与是否实际注入以后端
 * list(kind=rule) 返回的 ruleBudget / row.resident 为准，前端不自行推断顺序。
 */

const RULE_LIMIT = 200;

function RuleRow({ row, t, busy, mode, resident, injectionEnabled, confirmArchive, onAct, onAskArchive, onCancelArchive, actionError }) {
	const { h } = react;
	const isBusy = busy === row.id;
	const meta = [];
	if (row.workspaceLabel !== undefined && row.workspaceLabel !== null && row.workspaceLabel !== "") {
		meta.push(h("span", { key: "ws", className: "mem-rule-ws" }, row.workspaceLabel));
	}
	if (mode === "staged") meta.push(h(Badge, { key: "status", tone: "warn", children: t("rulesStatusCandidate") }));
	if (mode === "active") {
		meta.push(h(Badge, { key: "status", tone: "ok", children: t("rulesStatusActive") }));
		if (injectionEnabled === false) {
			meta.push(h(Badge, { key: "resident", tone: "muted", children: t("rulesInjectionOff") }));
		} else {
			meta.push(h(Badge, {
				key: "resident", tone: resident === true ? "info" : "warn",
				children: resident === true ? t("rulesResident") : t("rulesNotResident"),
			}));
		}
	}
	if (mode === "archived") meta.push(h(Badge, { key: "status", tone: "muted", children: t("rulesStatusArchived") }));
	if (row.confirmedByUser === true && mode !== "staged") {
		meta.push(h(Badge, { key: "confirmed", tone: "muted", children: t("memSourceConfirmed") }));
	}

	let actionNodes;
	if (mode === "staged") {
		actionNodes = h("div", { key: "buttons", className: "mem-rule-buttons" }, [
			h("button", {
				key: "adopt", type: "button", className: "mem-btn mem-btn-primary",
				"data-action": "rule-adopt", "data-id": row.id,
				disabled: isBusy, onClick: () => onAct("ruleAdopt", row),
			}, isBusy ? t("rulesBusy") : t("rulesAdopt")),
			h("button", {
				key: "ignore", type: "button", className: "mem-btn",
				"data-action": "rule-ignore", "data-id": row.id,
				disabled: isBusy, onClick: () => onAct("ruleIgnore", row),
			}, isBusy ? t("rulesBusy") : t("rulesIgnore")),
		]);
	} else if (mode === "active") {
		actionNodes = confirmArchive === row.id
			? [
				h("span", { key: "hint", className: "mem-rule-confirm-hint" }, t("rulesArchiveConfirmHint")),
				h("div", { key: "buttons", className: "mem-rule-buttons" }, [
					h("button", {
						key: "confirm", type: "button", className: "mem-btn mem-btn-danger",
						"data-action": "rule-archive-confirm", "data-id": row.id,
						disabled: isBusy, onClick: () => onAct("ruleArchive", row),
					}, isBusy ? t("rulesBusy") : t("rulesArchiveConfirm")),
					h("button", {
						key: "cancel", type: "button", className: "mem-btn",
						"data-action": "rule-archive-cancel", "data-id": row.id,
						disabled: isBusy, onClick: onCancelArchive,
					}, t("commonCancel")),
				]),
			]
			: h("div", { key: "buttons", className: "mem-rule-buttons" }, h("button", {
				key: "archive", type: "button", className: "mem-btn",
				"data-action": "rule-archive", "data-id": row.id,
				disabled: isBusy, onClick: () => onAskArchive(row.id),
			}, isBusy ? t("rulesBusy") : t("rulesArchive")));
	} else {
		actionNodes = h("div", { key: "buttons", className: "mem-rule-buttons" }, h("button", {
			key: "restore", type: "button", className: "mem-btn",
			"data-action": "rule-restore", "data-id": row.id,
			disabled: isBusy, onClick: () => onAct("ruleRestore", row),
		}, isBusy ? t("rulesBusy") : t("rulesRestore")));
	}

	return h("div", {
		className: "mem-rule-row" + (mode === "archived" ? " mem-rule-row-archived" : ""),
		"data-rule": row.id, "data-rule-status": mode,
	}, [
		h("div", { key: "main", className: "mem-rule-main" }, [
			h("div", { key: "text", className: "mem-rule-text" }, row.content ?? ""),
			meta.length === 0 ? null : h("div", { key: "meta", className: "mem-rule-meta" }, meta),
		]),
		h("div", { key: "actions", className: "mem-rule-actions" }, [
			Array.isArray(actionNodes) ? actionNodes : [actionNodes],
			actionError !== "" ? h("div", { key: "error", className: "mem-rule-row-error", role: "alert" }, t("memActionFailed") + "：" + actionError) : null,
		]),
	]);
}

function Budget({ t, budget }) {
	const { h } = react;
	if (budget === null || typeof budget !== "object") return null;
	const limit = Math.max(0, Number(budget.limit) || 0);
	const used = Math.max(0, Number(budget.used) || 0);
	const overflow = Math.max(0, Number(budget.overflowCount) || 0);
	if (budget.enabled === false) {
		return h("div", { className: "mem-rule-budget", "data-overflow": "false", "data-enabled": "false" }, [
			h("div", { key: "head", className: "mem-rule-budget-head" }, [
				h("span", { key: "title", className: "mem-rule-budget-title" }, t("rulesBudgetTitle")),
				h("span", { key: "meta", className: "mem-rule-budget-meta" }, t("rulesInjectionOffMeta", { active: Math.max(0, Number(budget.totalActive) || 0) })),
			]),
			h("div", { key: "note", className: "mem-rule-budget-note" }, t("rulesBudgetDisabled")),
		]);
	}
	const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : (used > 0 ? 100 : 0);
	return h("div", { className: "mem-rule-budget", "data-overflow": overflow > 0 ? "true" : "false" }, [
		h("div", { key: "head", className: "mem-rule-budget-head" }, [
			h("span", { key: "title", className: "mem-rule-budget-title" }, t("rulesBudgetTitle")),
			h("span", { key: "meta", className: "mem-rule-budget-meta" }, t("rulesBudgetMeta", {
				used, limit,
				resident: Number(budget.residentCount) || 0,
				active: Number(budget.totalActive) || 0,
			})),
		]),
		h("div", {
			key: "track", className: "mem-rule-budget-track", role: "progressbar",
			"aria-label": t("rulesBudgetTitle"), "aria-valuemin": 0, "aria-valuemax": limit, "aria-valuenow": used,
		}, h("div", { className: "mem-rule-budget-fill", style: { width: pct + "%" } })),
		h("div", { key: "note", className: "mem-rule-budget-note" }, overflow > 0
			? t("rulesBudgetOverflow", { n: overflow })
			: t("rulesBudgetOk")),
	]);
}

function RulesCard({ t, refreshKey, store, target }) {
	const { h, useState, useEffect } = react;
	const tt = typeof t === "function" ? t : (key) => key;
	const [rows, setRows] = useState([]);
	const [budget, setBudget] = useState(null);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState("");
	const [busy, setBusy] = useState("");
	const [confirmArchive, setConfirmArchive] = useState("");
	const [archivedOpen, setArchivedOpen] = useState(false);
	const [feedback, setFeedback] = useState({ id: "", tone: "", text: "" });
	const [focusToken, setFocusToken] = useState(null);
	const [focusBox] = useState(() => ({ el: null }));
	const [seq] = useState(() => ({ current: 0 }));

	const load = () => {
		const mine = ++seq.current;
		setLoading(true);
		setLoadError("");
		api("list", { kind: "rule", limit: RULE_LIMIT })
			.then((resp) => {
				if (mine !== seq.current) return;
				setRows(Array.isArray(resp.rows) ? resp.rows.filter((row) => row && row.kind === "rule") : []);
				setBudget(resp.ruleBudget !== null && typeof resp.ruleBudget === "object" ? resp.ruleBudget : null);
				setLoading(false);
			})
			.catch((err) => {
				if (mine !== seq.current) return;
				setLoadError(String(err?.message ?? err));
				setLoading(false);
			});
	};

	useEffect(() => {
		load();
		return () => { seq.current += 1; };
	}, [refreshKey]);

	// 总览「去律法页处理」的一次性目标：到达后把候选区滚到视野并聚焦，不改数据。
	useEffect(() => {
		if (target?.focus === "candidates") setFocusToken(target.at ?? "candidates");
		else setFocusToken(null);
	}, [target?.focus, target?.at]);

	useEffect(() => {
		if (focusToken === null || loading) return;
		const el = focusBox.el;
		if (el === null || el === undefined) return;
		if (typeof el.focus === "function") {
			try {
				el.focus();
			} catch {
				// 测试替身或受限 WebView 不支持聚焦时仍保留高亮标记。
			}
		}
		if (typeof el.scrollIntoView === "function") {
			try {
				el.scrollIntoView({ block: "start", behavior: "smooth" });
			} catch {
				// 滚动失败不影响候选区高亮与后续操作。
			}
		}
	}, [focusToken, loading]);

	const notices = {
		ruleAdopt: "rulesAdoptedNotice",
		ruleIgnore: "rulesIgnoredNotice",
		ruleArchive: "rulesArchivedNotice",
		ruleRestore: "rulesRestoredNotice",
	};

	const act = (action, row) => {
		setBusy(row.id);
		setConfirmArchive("");
		setFocusToken(null);
		setFeedback({ id: "", tone: "", text: "" });
		api(action, { id: row.id })
			.then((resp) => {
				setBusy("");
				if (resp?.ok === false) {
					setFeedback({ id: row.id, tone: "error", text: String(resp.error ?? tt("commonError")) });
					return;
				}
				const noticeKey = action === "ruleAdopt" && budget?.enabled === false ? "rulesAdoptedDisabledNotice" : (notices[action] ?? "commonSaved");
				setFeedback({ id: row.id, tone: "ok", text: tt(noticeKey) });
				load();
				if (store && typeof store.afterMutation === "function") store.afterMutation("rules");
			})
			.catch((err) => {
				setBusy("");
				setFeedback({ id: row.id, tone: "error", text: String(err?.message ?? err) });
			});
	};

	const pending = rows.filter((row) => row.status === "staged" && row.hidden !== true);
	const active = rows.filter((row) => row.status === "active" && row.hidden !== true);
	const archived = rows.filter((row) => row.status === "archived");
	const success = feedback.tone === "ok" ? feedback : null;

	const body = [];
	if (loadError !== "") {
		body.push(h(Banner, {
			key: "load-error", tone: "error", title: tt("commonError"), children: rows.length > 0 ? tt("memListStale", { reason: loadError }) : loadError,
			action: h("button", { key: "retry", type: "button", className: "mem-btn mem-btn-sm", "data-action": "rules-retry", onClick: load }, tt("commonRetry")),
		}));
	}
	body.push(h(Budget, { key: "budget", t: tt, budget }));
	if (success !== null) {
		body.push(h("div", { key: "notice", className: "mem-rule-notice", "data-tone": "ok", role: "status" }, [
			h("span", { key: "text", className: "mem-rule-notice-text" }, success.text),
			h("button", {
				key: "dismiss", type: "button", className: "mem-btn mem-btn-sm",
				"data-action": "rule-notice-dismiss", onClick: () => setFeedback({ id: "", tone: "", text: "" }),
			}, tt("rulesDismissNotice")),
		]));
	}

	if (loading && rows.length === 0) {
		body.push(h(Skeleton, { key: "loading", lines: 4 }));
	} else if (!loading && rows.length === 0 && loadError === "") {
		body.push(h(Empty, { key: "empty", title: tt("rulesEmpty") }));
	} else if (rows.length > 0) {
		const rowErrorOf = (row) => (feedback.id === row.id && feedback.tone === "error" ? feedback.text : "");
		body.push(h("div", {
			key: "pending",
			className: "mem-rule-section" + (focusToken !== null ? " mem-rule-section-target" : ""),
			"data-rule-section": "staged",
			"data-highlighted": focusToken !== null ? "true" : undefined,
			tabIndex: focusToken !== null ? -1 : undefined,
			ref: (el) => { focusBox.el = el ?? null; },
		}, [
			h("div", { key: "head", className: "mem-rule-section-head" }, [
				h("div", { key: "heading", className: "mem-rule-section-heading" }, [
					h("h3", { key: "title", className: "mem-rule-section-title" }, tt("rulesPendingTitle")),
					h("div", { key: "sub", className: "mem-rule-section-sub" }, tt("rulesPendingSectionHint")),
				]),
				h("span", { key: "count", className: "mem-rule-section-count" }, String(pending.length)),
			]),
			pending.length === 0
				? h("div", { key: "none", className: "mem-rule-empty" }, tt("rulesPendingEmpty"))
				: pending.map((row) => h(RuleRow, {
					key: row.id, row, t: tt, busy, mode: "staged", resident: row.resident === true,
					confirmArchive, onAct: act, onAskArchive: setConfirmArchive, onCancelArchive: () => setConfirmArchive(""),
					actionError: rowErrorOf(row),
				})),
		]));
		body.push(h("div", { key: "active", className: "mem-rule-section", "data-rule-section": "active" }, [
			h("div", { key: "head", className: "mem-rule-section-head" }, [
				h("div", { key: "heading", className: "mem-rule-section-heading" }, [
					h("h3", { key: "title", className: "mem-rule-section-title" }, tt("rulesActiveTitle")),
					h("div", { key: "sub", className: "mem-rule-section-sub" }, tt("rulesActiveSectionHint")),
				]),
				h("span", { key: "count", className: "mem-rule-section-count" }, String(active.length)),
			]),
			active.length === 0
				? h("div", { key: "none", className: "mem-rule-empty" }, tt("rulesActiveEmpty"))
				: active.map((row) => h(RuleRow, {
					key: row.id, row, t: tt, busy, mode: "active", resident: row.resident === true,
					injectionEnabled: budget === null || budget.enabled !== false,
					confirmArchive, onAct: act, onAskArchive: setConfirmArchive, onCancelArchive: () => setConfirmArchive(""),
					actionError: rowErrorOf(row),
				})),
		]));
		body.push(h("div", { key: "archived", className: "mem-rule-section", "data-rule-section": "archived" }, [
			h("div", { key: "head", className: "mem-rule-section-head" }, [
				h("div", { key: "heading", className: "mem-rule-section-heading" }, [
					h("h3", { key: "title", className: "mem-rule-section-title" }, tt("rulesArchivedTitle")),
					h("div", { key: "sub", className: "mem-rule-section-sub" }, tt("rulesArchivedHint")),
				]),
				h("span", { key: "count", className: "mem-rule-section-count" }, String(archived.length)),
			]),
			h("button", {
				key: "toggle", type: "button", className: "mem-btn mem-btn-sm mem-rule-archived-toggle",
				"data-action": "toggle-archived-rules", "aria-expanded": archivedOpen,
				"aria-controls": "mem-rule-archived-list",
				onClick: () => setArchivedOpen((prev) => prev !== true),
			}, archivedOpen ? tt("rulesArchivedHide") : tt("rulesArchivedShow", { n: archived.length })),
			archivedOpen
				? h("div", { key: "list", id: "mem-rule-archived-list", className: "mem-rule-section-list" },
					archived.length === 0
						? h("div", { key: "none", className: "mem-rule-empty" }, tt("rulesArchivedEmpty"))
						: archived.map((row) => h(RuleRow, {
							key: row.id, row, t: tt, busy, mode: "archived", resident: false,
							confirmArchive, onAct: act, onAskArchive: setConfirmArchive, onCancelArchive: () => setConfirmArchive(""),
							actionError: rowErrorOf(row),
						})))
				: null,
		]));
	}

	return h(Card, { title: tt("rulesTitle"), sub: tt("rulesHint"), className: "mem-rules-card", children: body });
}
		exps.default = RulesCard;
		exps["RulesCard"] = RulesCard;
		return exps;
	})();
		//#endregion
		//#region lib/client/audit-card.js
	var mod_audit_card_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var api = mod_runtime_js["api"];
		var fmtShortTimeSec = mod_runtime_js["fmtShortTimeSec"];
		var copyText = mod_runtime_js["copyText"];
		var Card = mod_components_js["Card"];
		var Banner = mod_components_js["Banner"];
		var Empty = mod_components_js["Empty"];
		var Skeleton = mod_components_js["Skeleton"];
		var SearchBox = mod_components_js["SearchBox"];
		var Icon = mod_components_js["Icon"];
/**
 * 审计面板(线框 §6.3 / AUD-01 / AUD-02)。
 *
 * 「审计」一级入口下分两个只读子视图:
 *  - 操作记录:宿主把拦截/降级/死信/归档等动作记在自有存储里(`audit {limit:200}`),
 *    这里按本地日期分组、按类型/关键词收窄;类型下拉仍**从返回数据动态收集**,常见
 *    kind 给人话标签并保留原始码(次要位置、可复制),未知 kind 原样展示;范围说明如实写明
 *    「单次最多读取最近 200 条,不是全量」。
 *  - 运行日志:首次切到才调 `log {limit:200}` 只读取末尾若干行,显示路径/行数/内容,
 *    支持复制与刷新;不写日志、不清日志,刷新失败保留上一次读取的内容。
 *
 * 两个子视图都只读,不提供任何写入动作。筛选/搜索都在客户端完成。
 */

/** 操作记录单次读取上限(与宿主 auditList 的 200 上限一致;不是全量历史)。 */
const AUDIT_LIMIT = 200;
/** 运行日志单次读取行数上限(宿主 logAction 允许 1–500)。 */
const LOG_LIMIT = 200;

/**
 * 常见审计 kind → 可读标签。
 * 写成 `(t) => t("auKind…")` 而不是字符串表:每个 key 都是源码里的字面量,词典对账
 * (client-locale / 本文件测试)能抓到漏翻译;未收录的 kind 一律原样显示,不猜含义。
 */
const KIND_LABEL = {
	"staging-confirmed": (t) => t("auKindStagingConfirmed"),
	"staging-rejected": (t) => t("auKindStagingRejected"),
	"memory-archived": (t) => t("auKindMemoryArchived"),
	"memory-restored": (t) => t("auKindMemoryRestored"),
	"memory-sensitive-set": (t) => t("auKindMemorySensitiveSet"),
	"forget": (t) => t("auKindForget"),
	"forget-hard": (t) => t("auKindForgetHard"),
	"forget-hard-redacted": (t) => t("auKindForgetHardRedacted"),
	"auto-archive": (t) => t("auKindAutoArchive"),
	"rule-adopted": (t) => t("auKindRuleAdopted"),
	"rule-ignored": (t) => t("auKindRuleIgnored"),
	"soul-proposal-adopted": (t) => t("auKindSoulAdopted"),
	"soul-proposal-ignored": (t) => t("auKindSoulIgnored"),
	"soul-proposal-staged": (t) => t("auKindSoulStaged"),
	"soul-update": (t) => t("auKindSoulUpdate"),
	"soul-external": (t) => t("auKindSoulExternal"),
	"profile-saved": (t) => t("auKindProfileSaved"),
	"embed-key-saved": (t) => t("auKindEmbedKeySaved"),
	"embed-key-cleared": (t) => t("auKindEmbedKeyCleared"),
	"embed-degraded": (t) => t("auKindEmbedDegraded"),
	"rerank-degraded": (t) => t("auKindRerankDegraded"),
	"extract-failed": (t) => t("auKindExtractFailed"),
	"extract-batch-done": (t) => t("auKindExtractBatchDone"),
	"extract-llm-route-unavailable": (t) => t("auKindExtractRouteUnavailable"),
	"extract-workspace-disabled": (t) => t("auKindExtractWorkspaceDisabled"),
	"extract-blocked-hidden-ranges": (t) => t("auKindExtractBlockedHidden"),
	"injection-rejected": (t) => t("auKindInjectionRejected"),
	"secret-refused": (t) => t("auKindSecretRefused"),
	"outbox-dead-letter": (t) => t("auKindOutboxDeadLetter"),
	"recall-hidden-blocked": (t) => t("auKindRecallHiddenBlocked"),
	"recall-out-of-scope": (t) => t("auKindRecallOutOfScope"),
	"boot-degraded": (t) => t("auKindBootDegraded"),
	"turn-write-failed": (t) => t("auKindTurnWriteFailed"),
	"dedupe-hit": (t) => t("auKindDedupeHit"),
};

const pad2 = (n) => String(n).padStart(2, "0");

/** 本地日期 key:`YYYY-MM-DD`(按进程/浏览器本地时区,不做 UTC 切片);坏值返回空串。 */
function localDayKey(value) {
	const at = new Date(value);
	if (Number.isNaN(at.getTime())) return "";
	return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`;
}

/** 日期组标题:今天 / 昨天 / 具体本地日期;无法解析的时间归到「日期未知」。 */
function dayLabelOf(t, key, nowMs = Date.now()) {
	if (key === "") return t("auDayUnknown");
	const now = new Date(nowMs);
	const today = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
	const yesterdayAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
	const yesterday = `${yesterdayAt.getFullYear()}-${pad2(yesterdayAt.getMonth() + 1)}-${pad2(yesterdayAt.getDate())}`;
	if (key === today) return t("auDayToday");
	if (key === yesterday) return t("auDayYesterday");
	return key;
}

/** 把可见行按本地日期分组,保持原有顺序(宿主已按时间倒序)。 */
function groupAuditRows(rows) {
	const groups = [];
	const index = new Map();
	for (const row of rows) {
		const key = localDayKey(row?.ts);
		let group = index.get(key);
		if (group === undefined) {
			group = { key, rows: [] };
			index.set(key, group);
			groups.push(group);
		}
		group.rows.push(row);
	}
	return groups;
}

function AuditCard({ t, refreshKey }) {
	const { h, useState, useEffect } = react;
	const tt = typeof t === "function" ? t : (key) => key;

	// ── 子视图:操作记录(默认) / 运行日志 ────────────────────────────
	const [view, setView] = useState("records");

	// ── 操作记录状态 ─────────────────────────────────────────────────
	const [rows, setRows] = useState([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [kind, setKind] = useState("all");
	const [query, setQuery] = useState("");
	// 用稳定对象做请求序号:快速点刷新时只接受最后一次响应。
	const [seq] = useState(() => ({ current: 0 }));

	const load = () => {
		const mine = ++seq.current;
		setLoading(true);
		setError("");
		api("audit", { limit: AUDIT_LIMIT })
			.then((resp) => {
				if (mine !== seq.current) return;
				const next = Array.isArray(resp.rows) ? resp.rows : [];
				setRows(next);
				// 选中的类型在新数据里没了(例如审计被裁剪)→ 自动回到「全部」。
				setKind((prev) => (prev === "all" || next.some((row) => row.kind === prev) ? prev : "all"));
				setLoading(false);
			})
			.catch((err) => {
				if (mine !== seq.current) return;
				// 刷新失败保留旧行,只把错误挂在当前子视图上方。
				setError(String(err?.message ?? err));
				setLoading(false);
			});
	};

	// 首次挂载拉一次;页头「刷新」自增 refreshKey 时再拉(不重建组件、不丢筛选)。
	useEffect(() => {
		load();
		return () => { seq.current += 1; };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [refreshKey]);

	// ── 运行日志状态(首次切到该子视图才加载)────────────────────────
	const [logVisited, setLogVisited] = useState(false);
	const [log, setLog] = useState({ data: null, error: "", loading: false });
	const [logSeq] = useState(() => ({ current: 0 }));
	const [copyState, setCopyState] = useState({ target: "", ok: false });

	const loadLog = () => {
		const mine = ++logSeq.current;
		setLog((prev) => ({ data: prev.data, error: "", loading: true }));
		api("log", { limit: LOG_LIMIT })
			.then((resp) => {
				if (mine !== logSeq.current) return;
				const limitRaw = Number(resp?.limit);
				setLog({
					data: {
						path: typeof resp?.path === "string" ? resp.path : "",
						lines: Array.isArray(resp?.lines) ? resp.lines.map((line) => String(line)) : [],
						limit: Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : LOG_LIMIT,
					},
					error: "",
					loading: false,
				});
			})
			.catch((err) => {
				if (mine !== logSeq.current) return;
				// 刷新失败保留上次读到的路径与行,只显示错误。
				setLog((prev) => ({ data: prev.data, error: String(err?.message ?? err), loading: false }));
			});
	};

	useEffect(() => {
		if (!logVisited) return undefined;
		loadLog();
		return () => { logSeq.current += 1; };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [refreshKey, logVisited]);

	const selectView = (next) => {
		if (next !== "records" && next !== "log") return;
		setView(next);
		if (next === "log") setLogVisited(true);
	};

	const onSubTabKeyDown = (event, current) => {
		const key = event?.key;
		if (key !== "ArrowRight" && key !== "ArrowLeft" && key !== "Home" && key !== "End") return;
		if (typeof event.preventDefault === "function") event.preventDefault();
		const ids = ["records", "log"];
		const at = ids.indexOf(current);
		const next = key === "Home" ? ids[0]
			: key === "End" ? ids[ids.length - 1]
				: ids[(at + (key === "ArrowRight" ? 1 : ids.length - 1)) % ids.length];
		selectView(next);
		if (typeof document !== "undefined" && typeof document.getElementById === "function") {
			const el = document.getElementById("mem-audit-subtab-" + next);
			if (el && typeof el.focus === "function") el.focus();
		}
	};

	const doCopy = (target, text) => {
		const value = String(text ?? "");
		if (value === "") return;
		Promise.resolve()
			.then(() => copyText(value))
			.then(
				() => setCopyState({ target, ok: true }),
				() => setCopyState({ target, ok: false }),
			);
	};

	// ── 操作记录:动态类型、筛选、搜索 ────────────────────────────────
	// 类型选项从当前数据动态收集:次数多的排前面,同次数按名字排。
	const kindCounts = new Map();
	for (const row of rows) {
		const name = String(row.kind ?? "");
		if (name === "") continue;
		kindCounts.set(name, (kindCounts.get(name) ?? 0) + 1);
	}
	const kinds = [...kindCounts.keys()].sort((a, b) => (kindCounts.get(b) - kindCounts.get(a)) || a.localeCompare(b));

	const readableOf = (name) => {
		const label = KIND_LABEL[name];
		return label === undefined ? null : label(tt);
	};

	const term = query.trim().toLowerCase();
	const visible = rows.filter((row) => {
		if (kind !== "all" && row.kind !== kind) return false;
		if (term === "") return true;
		const rawKind = String(row.kind ?? "").toLowerCase();
		if (rawKind.includes(term)) return true;
		if (String(row.detail ?? "").toLowerCase().includes(term)) return true;
		const readable = readableOf(String(row.kind ?? ""));
		return readable !== null && readable.toLowerCase().includes(term);
	});

	const clearFilters = () => {
		setKind("all");
		setQuery("");
	};

	const tabs = [
		{ id: "records", label: tt("auTabRecords") },
		{ id: "log", label: tt("auTabLog") },
	];

	const tabNodes = h("div", { className: "au-tabs", key: "tabs", role: "tablist", "aria-label": tt("auTitle") }, tabs.map((tab) => {
		const active = view === tab.id;
		return h("button", {
			key: tab.id,
			id: "mem-audit-subtab-" + tab.id,
			type: "button",
			role: "tab",
			"aria-selected": active,
			"aria-controls": "mem-audit-subpanel-" + tab.id,
			tabIndex: active ? 0 : -1,
			"data-audit-view-tab": tab.id,
			className: "au-tab" + (active ? " au-tab-active" : ""),
			onClick: () => selectView(tab.id),
			onKeyDown: (event) => onSubTabKeyDown(event, tab.id),
		}, tab.label);
	}));

	// ── 操作记录子视图 ───────────────────────────────────────────────
	const buildRecords = () => {
		const toolbar = h("div", { className: "au-toolbar", key: "toolbar" }, [
			h("select", {
				key: "kind",
				className: "mem-select au-select",
				value: kind,
				"data-audit-kind": true,
				"aria-label": tt("auFilterKind"),
				onChange: (e) => setKind(e.target.value),
			}, [
				h("option", { key: "all", value: "all" }, tt("auFilterAll")),
				...kinds.map((name) => {
					const readable = readableOf(name);
					return h("option", { key: name, value: name, title: name },
						readable === null ? name : readable + " · " + name);
				}),
			]),
			h(SearchBox, {
				key: "search",
				value: query,
				onChange: setQuery,
				onClear: () => setQuery(""),
				placeholder: tt("auSearchPlaceholder"),
				label: tt("auSearchPlaceholder"),
				clearLabel: tt("commonClear"),
			}),
			h("span", { className: "au-count", key: "count", "data-audit-count": true },
				tt("auCount", { shown: visible.length, total: rows.length })),
			h("button", {
				key: "refresh",
				type: "button",
				className: "mem-btn mem-btn-toolbar",
				"data-action": "audit-refresh",
				disabled: loading,
				onClick: load,
			}, [
				h(Icon, { key: "icon", name: "refresh", size: 14 }),
				h("span", { key: "label" }, loading ? tt("commonLoading") : tt("commonRefresh")),
			]),
		]);

		const scope = h("div", { className: "au-scope", key: "scope", "data-audit-scope": true },
			tt("auScope", { loaded: rows.length, shown: visible.length, limit: AUDIT_LIMIT }));

		const body = [];
		if (loading && rows.length === 0) {
			body.push(h(Skeleton, { key: "loading", lines: 5 }));
		} else {
			if (error !== "") {
				body.push(h(Banner, {
					key: "error",
					tone: "error",
					title: tt("commonError"),
					children: error,
					action: h("button", {
						key: "retry",
						type: "button",
						className: "mem-btn",
						"data-action": "audit-retry",
						onClick: load,
					}, tt("commonRetry")),
				}));
			}
			if (rows.length === 0) {
				// 加载失败时只给错误横幅:这时候还不知道"到底有没有记录",不能顺手报"空"。
				if (error === "") {
					body.push(h(Empty, { key: "empty", title: tt("auEmptyTitle"), hint: tt("auEmptyHint") }));
				}
			} else if (visible.length === 0) {
				body.push(h(Empty, {
					key: "no-match",
					title: tt("auNoMatchTitle"),
					hint: tt("auNoMatchHint"),
					action: h("button", {
						key: "reset",
						type: "button",
						className: "mem-btn",
						"data-action": "audit-reset",
						onClick: clearFilters,
					}, tt("auResetFilters")),
				}));
			} else {
				const renderRow = (row, index) => {
					const rawKind = String(row.kind ?? "");
					const rawText = rawKind === "" ? "—" : rawKind;
					const readable = rawKind === "" ? null : readableOf(rawKind);
					const rowKey = row.id ?? `${rawKind}:${index}`;
					let kindCell;
					if (readable === null) {
						// 未知 kind:原样展示,不猜含义,也不额外翻译。
						kindCell = h("span", { className: "au-kind", key: "kind", title: rawKind || undefined },
							h("span", { className: "au-kind-label", key: "label" }, rawText));
					} else {
						const target = "kind:" + rawKind;
						const copyLabel = copyState.target === target
							? tt(copyState.ok ? "commonCopied" : "commonCopyFailed")
							: tt("auKindCopy");
						kindCell = h("span", { className: "au-kind", key: "kind", title: rawKind }, [
							h("span", { className: "au-kind-label", key: "label" }, readable),
							h("span", { className: "au-kind-line", key: "raw-line" }, [
								h("code", { className: "au-kind-raw", key: "raw", title: rawKind }, rawKind),
								h("button", {
									key: "copy",
									type: "button",
									className: "au-kind-copy",
									"data-audit-copy": rawKind,
									title: tt("auKindCopy"),
									"aria-label": tt("auKindCopy"),
									onClick: () => doCopy(target, rawKind),
								}, copyLabel),
							]),
						]);
					}
					return h("div", {
						className: "au-row",
						key: rowKey,
						"data-audit-row": true,
						"data-kind": rawKind,
					}, [
						h("span", { className: "au-ts", key: "ts", title: row.ts }, fmtShortTimeSec(row.ts)),
						kindCell,
						h("span", { className: "au-detail", key: "detail" },
							row.detail === undefined || row.detail === "" ? tt("commonNone") : row.detail),
					]);
				};
				const groups = groupAuditRows(visible);
				body.push(h("div", { className: "au-list", key: "list" }, groups.map((group) => h("section", {
					className: "au-day",
					key: group.key === "" ? "unknown-date" : group.key,
					"data-audit-day": group.key === "" ? "unknown" : group.key,
				}, [
					h("div", { className: "au-day-head", key: "head", "data-audit-day-head": group.key === "" ? "unknown" : group.key },
						dayLabelOf(tt, group.key)),
					...group.rows.map((row, index) => renderRow(row, index)),
				]))));
			}
		}
		return [toolbar, scope, ...body];
	};

	// ── 运行日志子视图 ───────────────────────────────────────────────
	const buildLog = () => {
		const data = log.data;
		const lines = data !== null ? data.lines : [];
		const path = data !== null ? data.path : "";
		const limit = data !== null ? data.limit : LOG_LIMIT;
		const errorText = log.error === "log-unavailable" ? tt("auLogUnavailable") : log.error;
		const copyLabel = (target, fallback) => (
			copyState.target === target ? tt(copyState.ok ? "commonCopied" : "commonCopyFailed") : fallback
		);

		const bar = h("div", { className: "au-log-bar", key: "bar" }, [
			path === ""
				? h("span", { className: "au-log-path", key: "path", "data-log-path": true }, tt("auLogNoPath"))
				: h("code", { className: "au-log-path", key: "path", "data-log-path": path, title: path }, path),
			h("div", { className: "au-log-actions", key: "actions" }, [
				h("button", {
					key: "copy-path",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "log-copy-path",
					disabled: path === "",
					onClick: () => doCopy("log-path", path),
				}, copyLabel("log-path", tt("auLogCopyPath"))),
				h("button", {
					key: "copy-content",
					type: "button",
					className: "mem-btn mem-btn-sm",
					"data-action": "log-copy-content",
					disabled: lines.length === 0,
					onClick: () => doCopy("log-content", lines.join("\n")),
				}, copyLabel("log-content", tt("auLogCopyContent"))),
				h("button", {
					key: "refresh",
					type: "button",
					className: "mem-btn mem-btn-toolbar",
					"data-action": "log-refresh",
					disabled: log.loading === true,
					onClick: loadLog,
				}, [
					h(Icon, { key: "icon", name: "refresh", size: 14 }),
					h("span", { key: "label" }, log.loading === true ? tt("commonLoading") : tt("commonRefresh")),
				]),
			]),
		]);

		const nodes = [bar, h("div", { className: "au-log-note", key: "hint" }, tt("auLogHint"))];
		if (data === null && errorText === "") {
			nodes.push(h("div", { className: "mem-hint", key: "loading", role: "status", "data-log-state": "loading" },
				tt("auLogLoading")));
			nodes.push(h(Skeleton, { key: "skeleton", lines: 4 }));
			return nodes;
		}
		if (errorText !== "") {
			const title = data === null ? tt("auLogFailedTitle") : tt("auLogStaleTitle");
			nodes.push(h(Banner, {
				key: "error",
				tone: "error",
				title,
				children: errorText,
				action: h("button", {
					key: "retry",
					type: "button",
					className: "mem-btn",
					"data-action": "log-retry",
					onClick: loadLog,
				}, tt("commonRetry")),
			}));
		}
		if (data !== null) {
			if (lines.length === 0) {
				if (errorText === "") {
					nodes.push(h("div", { className: "mem-hint", key: "empty", "data-log-state": "empty" }, tt("auLogEmpty")));
				}
			} else {
				nodes.push(h("div", { className: "au-log-meta", key: "meta", "data-log-meta": true },
					tt("auLogTail", { n: lines.length, limit })));
				nodes.push(h("pre", { className: "au-log-lines", key: "lines", "data-log-lines": true }, lines.join("\n")));
			}
		}
		return nodes;
	};

	const activeId = view === "log" ? "log" : "records";
	return h(Card, {
		title: tt("auTitle"),
		sub: tt("auSub"),
		children: [
			tabNodes,
			h("div", {
				key: "panel",
				id: "mem-audit-subpanel-" + activeId,
				role: "tabpanel",
				"aria-labelledby": "mem-audit-subtab-" + activeId,
				"data-audit-view-panel": activeId,
			}, view === "log" ? buildLog() : buildRecords()),
		],
	});
}
		exps.default = AuditCard;
		exps["localDayKey"] = localDayKey;
		exps["dayLabelOf"] = dayLabelOf;
		exps["groupAuditRows"] = groupAuditRows;
		exps["AuditCard"] = AuditCard;
		return exps;
	})();
		//#endregion
		//#region lib/client/shell.js
	var mod_shell_js = (function () {
		var exps = {};
		var react = mod_runtime_js["react"];
		var Icon = mod_components_js["Icon"];
		var Chip = mod_components_js["Chip"];
		var createConsoleStore = mod_store_js["createConsoleStore"];
		var useConsoleStore = mod_store_js["useConsoleStore"];
		var healthItems = mod_overview_health_js["healthItems"];
		var OverviewCard = mod_overview_card_js["OverviewCard"];
		var BrowseCard = mod_browse_card_js["BrowseCard"];
		var RecallCard = mod_recall_card_js["RecallCard"];
		var ConfigCard = mod_config_card_js["ConfigCard"];
		var ProfileCard = mod_profile_card_js["ProfileCard"];
		var AboutCard = mod_about_card_js["AboutCard"];
		var IdentityCard = mod_identity_card_js["IdentityCard"];
		var SoulCard = mod_soul_card_js["SoulCard"];
		var RulesCard = mod_rules_card_js["RulesCard"];
		var AuditCard = mod_audit_card_js["AuditCard"];
/**
 * 记忆控制台外壳(§18)：分组导航不合并、页头只留一枚全局摘要、共享 store 管总览与失效。
 *
 * 原有九个页面全部保留为一级入口，另新增「关于用户」（全局主题笔记），按「日常使用 / 常驻设定 / 管理」分组；页签首次进入才挂载，
 * 之后保持挂载以保留筛选与草稿。跨页动作通过 onNavigate(id, target) 带一次性定位目标，
 * 例如总览的“查看”跳到记忆页并选中某条、SOUL 提议跳到对比层。
 */

/** 十个一级入口：原有九个全部保留，新增「关于用户」紧挨「用户说明」；组只是视觉与空间分组，不隐藏任何入口。 */
const TABS = [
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

const NAV_GROUPS = [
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
function globalStatusOf(t, state) {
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

function MemoryPage({ form, t }) {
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
		exps.default = MemoryPage;
		exps["TABS"] = TABS;
		exps["NAV_GROUPS"] = NAV_GROUPS;
		exps["globalStatusOf"] = globalStatusOf;
		exps["MemoryPage"] = MemoryPage;
		return exps;
	})();
		//#endregion
		//#region lib/client/index.js
	var mod_index_js = (function () {
		var exps = {};
		var injectCss = mod_css_js["injectCss"];
		var zh = mod_locale_js["zh"];
		var en = mod_locale_js["en"];
		var initRuntime = mod_runtime_js["initRuntime"];
		var react = mod_runtime_js["react"];
		var NS = mod_runtime_js["NS"];
		var setRuntimeLocale = mod_runtime_js["setRuntimeLocale"];
		var MemoryPage = mod_shell_js["MemoryPage"];
/**
 * 记忆插件浏览器半入口:主侧栏「记忆」入口 + 右侧主区域「记忆控制台」(v1.15)。
 *
 * 切片:loader.js 登记入口 / css.js 样式聚合 / locale.js 词典聚合 / runtime.js 共享运行时 /
 * components.js 共享原子组件 / shell.js 页面外壳与页签;一卡一文件
 * (overview/browse/recall/config/profile/soul/audit)。本文件只做装配:模块定义 + 槽位注册。
 *
 * 两个槽位成对注册(宿主 0.2.1 的"全局面板"契约,与「插件」「自动化任务」同一姿势):
 *  - `main`(keyed):key = 面板 id,内容渲染在右侧主区域;
 *  - `sidebar.panellist`(list):id 与 main 的 key 同源,点击走 `layout.selectPanel(id)`。
 * 两者分开登记是因为侧栏行只渲染图标(`{ size, active }`),页面体由 main 槽按当前
 * `activePanelId` 选择。id 必须是宿主 `layout.selectPanel` 能查到的 main 注册项,
 * 否则点侧栏会抛 `main panel "…" is not registered`。
 *
 * 配置仍走 `ctx.configForms.get('neural-mind')`(0.2.0 官方设置传输;namespace 就是本插件
 * 的 profile entry id,由宿主半的 volatile 字段决定它是否被服务);
 * 记忆数据走宿主半的 /neural-mind/api 同源 JSON 路由。
 */

const inject = ["slots", "locale", "configForms"];

/**
 * 侧栏入口 id 与 main 槽的 key 必须同源:侧栏点击把它交给 `layout.selectPanel(id)`,
 * 宿主再用同一个 id 去 main 槽挑页面。这里直接复用 NS(`neural-mind` = 插件的 profile
 * entry id),不另起一个字符串——两处各写一份就迟早对不上。
 */
const PANEL_ID = NS;

/**
 * 侧栏图标。宿主把 `sidebar.panellist` 的内容渲染成侧栏行的图标单元格
 * (`.panelGlyph`),传进来的 props 是 `{ size, active }`;这里只认 `size`。
 * 用内联 SVG 而不是宿主 `@deepseek-ai/dsh-client-ui-primitives`:客户端插件
 * 不该 require 其它 Client 包(引用会随宿主版本漂移,抛错时整格面板会消失),
 * 官方的做法是自带一份同样用 `currentColor` / `--dsw-alias-*` 的图标。
 */
function MemoryPanelIcon({ size }) {
	const { h } = react;
	const px = typeof size === "number" ? size : 18;
	return h("svg", {
		width: px,
		height: px,
		viewBox: "0 0 20 20",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: 1.4,
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true",
		focusable: "false",
	}, [
		h("rect", { key: "chip", x: "4.6", y: "4.6", width: "10.8", height: "10.8", rx: "2.6" }),
		h("circle", { key: "core", cx: "10", cy: "10", r: "2.2" }),
		h("path", { key: "pins", d: "M10 4.6V2.6M10 15.4v2M4.6 10H2.6M15.4 10h2" }),
	]);
}

/**
 * Cordis 客户端插件装配点。**必须是模块级具名导出**:打包器
 * (`tools/build-client.mjs`)按具名导出给宿主组装 `module.exports`,
 * 与官方包 `exports.apply = apply` 是同一个落点。
 *
 * 注意 `require("react")` 与 `initRuntime`/`injectCss` 必须在 apply **之前**执行完,
 * 因为各组件的渲染期读的是 runtime.js 的 live binding。
 */
function apply(ctx) {
	ctx.effect(() => ctx.locale.register(NS, { zh, en }), "memory: dictionaries");
	const t = ctx.locale.bind(NS);
	// 官方设置传输:`get(entryId)` 返回本 entry 所有编辑器共享的已接受值与写入队列。
	// 命名空间未被服务时(例如宿主半一个 volatile 字段都没标),快照是
	// `status: 'unavailable'`,配置卡如实显示"不可用"而不是假装可编辑。
	const form = ctx.configForms.get(NS);

	/**
	 * 当前界面语言(BCP 47)。`getLocale()` 是客户端 locale 服务的快照入口;
	 * 拿不到(测试替身 / 旧宿主 / 服务还没挂)时返回空串 = 按中文处理。
	 */
	function activeLocaleId() {
		try {
			const snapshot = typeof ctx.locale?.getLocale === "function" ? ctx.locale.getLocale() : null;
			return typeof snapshot?.active === "string" ? snapshot.active : "";
		} catch {
			// locale 服务是可选接缝:拿不到就按中文处理,不能让整页渲染失败。
			return "";
		}
	}

	function MemoryPageRoot(props = {}) {
		const { h } = react;
		// 语言是整页属性(数字缩写 / 相对时间按它选词):页面根在每次渲染前同步一次。
		// 宿主切换语言时会给槽位换一个新的 `t` 引用并重渲染,这里自然读到新值。
		setRuntimeLocale(activeLocaleId());
		// `t` 优先用槽位渲染器按 `locale: NS` 递进来的那一个(切换语言时它随 revision
		// 换新引用);闭包 t 只作为直接调用时的兜底(测试/宿主异常路径)。
		return h(MemoryPage, { ...props, form, t: props.t ?? t });
	}

	// 右侧主区域页:keyed 槽按 `activePanelId` 选人,所以 key 就是面板 id。
	ctx.slots.inject("main", () => ctx.slots.register({
		name: "main",
		key: PANEL_ID,
		locale: NS,
		inject: () => ({ form }),
	}, MemoryPageRoot));

	// 主侧栏行:order 20 = 排在「自动化任务」(10)之后;label 走词典,
	// 侧栏折叠态下由宿主的 tooltip / aria-label 显示。
	ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
		name: "sidebar.panellist",
		id: PANEL_ID,
		order: 20,
		locale: NS,
		label: () => t("tab"),
	}, MemoryPanelIcon));
}

const definition = {
	id: "neural-mind",
	/**
	 * 运行时初始化钩子,**由打包器调用**(见 `tools/build-client.mjs`):它把
	 * `require("react")` 注入进来、装上样式,然后把**本模块的具名导出**
	 * (`apply` / `inject`)组装成宿主读的 `module.exports`。
	 *
	 * 所以这里只做初始化,不要把 `apply`/`inject` 塞进返回值——返回的东西会被
	 * 打包器丢掉,而且 `definition` 自己的属性会被污染(实测踩过)。
	 */
	factory: (require) => {
		initRuntime(require("react"));
		injectCss();
	},
};
		exps.default = definition;
		exps["inject"] = inject;
		exps["apply"] = apply;
		exps["definition"] = definition;
		return exps;
	})();
		//#endregion
		var __definition = mod_index_js.default;
		if (__definition === undefined || typeof __definition.factory !== "function") {
			throw new Error("neural-mind: 入口 definition.factory 缺失(重新跑 npm run build:client)")
		}
		__definition.factory(require);
		var __entry = {};
		for (const __name of ["apply", "inject", "definition"]) {
			if (mod_index_js[__name] !== undefined) __entry[__name] = mod_index_js[__name];
		}
		__entry.id = __definition.id;
		return __entry;
	},
});
