import type { ReportData } from './report-model.js';
import { displayData } from './report-display.js';
import { reportStyles } from './report-ui/styles.js';
import { reportClientScript } from './report-ui/client.js';

export type {
  ReportData, ReportCase, ReportStep, ReportStepApi, ReportEvent, ReportImage, ReportRun,
  ReportCoverage, ReportUiChecks, ReportFix, ReportBackendInfo, ReportFlow, ReportFlowFrame,
  AcceptanceDocument, AcceptanceSnapshot, AcceptanceCoverage, AcceptanceScenarioCoverage, AcceptanceCheckCoverage,
} from './report-model.js';

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]!));

export function renderReportHtml(data: ReportData): string {
  if (!data.cases.length) throw new Error('report data must have at least one case');
  const projected = displayData(data);
  const json = JSON.stringify(projected).replace(/[<>&\u2028\u2029]/g, character =>
    '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escapeHtml(projected.title)}</title><style>${reportStyles}</style></head><body>
<a class="skip" href="#center">跳到报告正文</a>
<header id="top" class="top"><div class="brand">e2et <span>/</span> 验收报告 <span id="report-time" class="report-time"></span><button id="theme" type="button" class="quiet-button">切换主题</button></div><div class="title-row"><h1>${escapeHtml(projected.title)}</h1><span id="case-count" class="small muted"></span></div><div class="top-meta"><span id="execution" class="row"></span><span id="coverage" class="row"></span><span id="counts"></span><span id="report-links" class="report-links row" hidden></span><span id="boundary" class="boundary"></span></div></header>
<div class="case-shell">
  <aside id="directory" class="directory" aria-label="用例目录"><div class="directory-head"><h2>用例目录</h2><label class="sr-only" for="search">搜索用例</label></div><input id="search" type="search" placeholder="搜索用例" aria-label="搜索用例"><nav id="scenarios" class="scenarios" aria-label="验收场景"></nav><nav id="cases" class="cases" aria-label="选择用例"></nav><label class="mobile-case-picker" for="case-picker">当前用例<select id="case-picker"></select></label></aside>
  <main id="center" class="report" tabindex="-1">
    <section class="overview" aria-label="当前用例"><div class="title-row"><div><span class="eyebrow">当前用例</span><h2 id="case-name" class="case-current-name"></h2></div><div class="header-actions"><span id="environment" class="environment"></span><button id="flow-replay" type="button" class="secondary-button" aria-controls="replay-section" aria-expanded="false">全流程回放</button></div></div><div class="page-url"><span>被测页面</span><a id="page-link" target="_blank" rel="noopener noreferrer"></a></div><div id="case-meta" class="case-overview-meta"></div><div id="context" class="context"></div></section>
<section id="case-conclusion" class="case-conclusion" aria-label="当前用例结论"><span id="case-status" class="badge"></span></section>
    <section id="diagnoses" class="diagnoses" aria-label="失败诊断" hidden></section>
    <div id="check-workspace" class="check-workspace"><section id="checks-section" class="plan-section" aria-label="验收清单"><div class="section-head"><div><h2>验收清单</h2><p>区分 UI 核销与辅助事实；点击一项核对独立截图、请求响应或动作返回。</p></div><span id="check-count" class="small muted"></span></div><div class="check-header" aria-hidden="true"><span>验证点</span><span>怎么验的</span><span>实际结果</span></div><div id="checks" class="checks"></div></section>
      <aside class="evidence" aria-label="选中项证据"><div class="evidence-heading"><h2>证据详情</h2></div><div id="evidence-context" class="evidence-context"></div><div id="evidence-tabs" class="evidence-tabs" role="tablist" aria-label="证据类型" hidden><button id="evidence-tab-compare" type="button" role="tab" aria-controls="evidence-panel" aria-selected="true">字段对照</button><button id="evidence-tab-api" type="button" role="tab" aria-controls="evidence-panel" aria-selected="false" hidden>请求与响应</button><button id="evidence-image" type="button" role="tab" aria-controls="evidence-panel" aria-selected="false">页面截图</button><button id="evidence-tab-raw" type="button" role="tab" aria-controls="evidence-panel" aria-selected="false">原始记录</button></div><div id="evidence-panel" class="evidence-panel" role="tabpanel" aria-labelledby="evidence-tab-compare"></div></aside>
    </div>
    <section id="replay-section" class="replay-section" aria-label="全流程回放" hidden><div class="section-head"><div><h2>全流程回放</h2><p id="replay-case-name"></p></div><button id="close-replay" type="button" class="secondary-button">返回验收清单</button></div><div class="replay-layout"><div id="player-home" class="player-home"></div><nav id="replay-chapters" class="replay-chapters" aria-label="回放步骤"></nav></div><details id="steps-detail" class="process"><summary>执行明细</summary><div class="section-head"><p>按发生顺序保留动作与检查；截图与接口证据收在各步骤内。</p></div><div id="steps" class="steps"></div></details></section>
  </main>
</div>
<dialog id="dialog" aria-labelledby="dialog-title"><div id="preview-surface" class="preview-surface"><div class="dialog-heading"><h2 id="dialog-title"></h2><button id="dialog-close" class="dialog-close" type="button" aria-label="关闭" title="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div><div id="dialog-body" class="dialog-body"></div></div></dialog>
<noscript><p class="alert">此离线报告需要启用 JavaScript 才能核对事件、图片和验收检查。</p></noscript>
<script id="report-data" type="application/json">${json}</script><script>${reportClientScript}</script></body></html>`;
}
