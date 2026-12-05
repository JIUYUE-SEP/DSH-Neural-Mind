/**
 * 总览面板样式(v1.15)。
 *
 * 只用 `--dsw-alias-*` 主题令牌,类名一律 `.ov-` 前缀(共享原子类由 css/base.js 提供,
 * 这里不重复定义)。响应式:≤900px KPI 退两列、构成双栏退单栏;≤560px KPI 退单列。
 */
export const css = [
	// ── 面板容器 ────────────────────────────────────────────────────
	".ov{display:flex;flex-direction:column;gap:12px;min-width:0}",
	".ov-summary{display:flex;align-items:center;gap:8px;min-width:0}",

	// ── KPI 网格(桌面 3 列,对应 SPEC §7.1)─────────────────────────
	".ov-kpi{min-width:0}",
	".ov-kpi .mem-stat-grid{grid-template-columns:repeat(3,minmax(0,1fr))}",

	// ── 状态自检清单 ────────────────────────────────────────────────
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
	// 启动告警展开列表(0.7.0):黄条本体用共享 .mem-banner,这里只排里面的条目。
	".ov-health-warnings{margin:2px 0 0;padding:0 0 0 18px;display:flex;flex-direction:column;gap:2px;min-width:0}",
	".ov-health-warning{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".ov-flush{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap;min-width:0}",
	".ov-flush-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;min-width:0}",
	".ov-topic-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}",
	".ov-topic-row{border-top:1px solid var(--dsw-alias-border-secondary);padding-top:8px;min-width:0}",
	".ov-topic-row:first-child{border-top:0;padding-top:0}",
	".ov-topic-head{display:flex;align-items:baseline;gap:8px;justify-content:space-between;min-width:0}",
	".ov-topic-name{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}",
	".ov-topic-meta{font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap}",
	".ov-topic-overview{margin:4px 0 0;font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
	".ov-flush-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);max-width:320px;overflow-wrap:anywhere}",
	".ov-flush-feedback{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);min-width:0;overflow-wrap:anywhere}",
	".ov-flush-feedback[data-tone='ok']{color:var(--dsw-alias-state-success-primary)}",
	".ov-flush-feedback[data-tone='warn']{color:var(--dsw-alias-state-warn-primary)}",
	".ov-flush-feedback[data-tone='error']{color:var(--dsw-alias-state-error-primary)}",
	".ov-flush-feedback[data-tone='info']{color:var(--dsw-alias-link)}",

	// ── 最近注入流水(紧凑行 + 展开标注)────────────────────────────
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
	".ov-inj-scope{font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);min-width:0;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".ov-inj-session{font-size:11px;line-height:18px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}",

	// ── 注入明细(展开区)与标注 ─────────────────────────────────────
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

	// ── 记忆构成(两组分布)──────────────────────────────────────────
	".ov-comp-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 28px;min-width:0}",
	".ov-comp{display:flex;flex-direction:column;gap:8px;min-width:0}",
	".ov-comp-title{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-secondary)}",
	".ov-comp-total{font-size:11px;font-weight:400;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}",
	".ov-comp-list{display:flex;flex-direction:column;gap:8px;min-width:0}",
	".ov-comp-row{display:flex;flex-direction:column;gap:4px;min-width:0}",
	".ov-comp-line{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}",
	".ov-comp-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".ov-comp-count{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}",

	// ── 最近审计 ────────────────────────────────────────────────────
	".ov-audit-list{display:flex;flex-direction:column;gap:0;margin:0;padding:0;list-style:none;min-width:0}",
	".ov-audit-row{display:flex;align-items:flex-start;gap:8px;padding:7px 2px;min-width:0}",
	".ov-audit-row+.ov-audit-row{border-top:1px solid var(--dsw-alias-border-l1)}",
	".ov-audit-time{flex:none;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
	".ov-audit-kind{flex:none;font-size:11px;line-height:18px;color:var(--dsw-alias-label-tertiary);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
	".ov-audit-detail{flex:1;min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}",
	".ov-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-top:2px}",
	".ov-foot-hint{justify-content:flex-start}",

	// ── 响应式 ──────────────────────────────────────────────────────
	"@media (max-width:900px){.ov-kpi .mem-stat-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.ov-comp-grid{grid-template-columns:minmax(0,1fr)}}",
	"@media (max-width:560px){.ov-kpi .mem-stat-grid{grid-template-columns:minmax(0,1fr)}.ov-inj-scope{max-width:140px}.ov-inj-item{flex-direction:column;gap:4px}.ov-inj-fb-actions{margin-left:0}}",
].join("");
