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
<div id="report-view" class="report-view">
<a class="skip" href="#center">跳到报告正文</a>
<header id="top" class="top"><span class="brand">e2et <span>/</span> <span id="report-time" class="report-time"></span></span><h1>${escapeHtml(projected.title)}</h1><span id="verdict" class="verdict"></span><span id="case-count" class="small muted"></span><button id="flow-replay" type="button" class="quiet-button" aria-controls="replay-section" aria-expanded="false">全流程回放</button><button id="theme" type="button" class="quiet-button">切换主题</button><div class="top-meta"><span id="execution"></span><span id="coverage"></span><span id="counts"></span><span id="report-links" class="report-links" hidden></span><span id="boundary" class="boundary"></span></div></header>
<div id="stats-bar" class="stats-bar"></div>
<div class="progress-wrap"><div id="progress-bar" class="progress-bar"></div></div>
<main id="center" class="report" tabindex="-1">
<section id="overview-compact" class="overview-compact" aria-label="当前用例"><div><span class="eyebrow">当前用例</span><h2 id="case-name" class="case-current-name"></h2></div><div class="header-actions"><span id="environment" class="environment"></span><span id="case-meta"></span></div><div id="case-conclusion" class="case-conclusion" aria-label="验收结论"><span id="case-status" class="badge"></span></div><div class="page-url"><span>被测页面</span><a id="page-link" target="_blank" rel="noopener noreferrer"></a></div><details id="overview-details" class="overview-details" hidden><summary>说明与覆盖缺口</summary><div id="context" class="context"></div></details></section>
<div class="case-shell">
  <aside id="nav-strip" class="nav-strip" aria-label="用例与场景导航"><div id="directory" class="directory"><span class="nav-label">用例</span><nav id="cases" class="cases" aria-label="选择用例"></nav></div><span class="nav-label">场景</span><nav id="scenarios" class="scenarios" aria-label="选择场景"></nav></aside>
  <nav class="workspace-tabs" role="tablist" aria-label="清单与证据"><button id="workspace-tab-checks" type="button" role="tab" aria-controls="check-list-col" aria-selected="true">清单</button><button id="workspace-tab-evidence" type="button" role="tab" aria-controls="evidence-context" aria-selected="false">证据</button></nav>
  <div id="check-workspace" class="check-workspace">
    <section id="check-list-col" class="check-list-col" aria-labelledby="check-heading"><div class="checks-header" aria-live="polite"><h2 id="check-heading">全部场景 · 验收清单</h2><span id="check-count" class="small"></span></div><label class="sr-only" for="search">搜索检查</label><input id="search" type="search" placeholder="搜索检查、实测值" aria-label="搜索检查"><div id="checks" class="checks"></div></section>
    <aside class="evidence" aria-label="证据面板">
      <div id="evidence-tabs" class="evidence-tabs" role="tablist" aria-label="证据类型" hidden><button id="evidence-tab-compare" type="button" role="tab" aria-controls="evidence-panel" aria-selected="true">详情</button><button id="evidence-tab-api" type="button" role="tab" aria-controls="evidence-panel" aria-selected="false" hidden>API</button><button id="evidence-image" type="button" role="tab" aria-controls="evidence-panel" aria-selected="false">截图</button><button id="evidence-tab-raw" type="button" role="tab" aria-controls="evidence-panel" aria-selected="false">原始记录</button></div>
      <div id="evidence-context" class="evidence-context"></div>
      <div class="evidence-scroll"><section id="diagnoses" class="diagnoses" aria-label="失败诊断" hidden></section><div id="evidence-panel" class="evidence-panel" role="tabpanel" aria-labelledby="evidence-tab-compare"></div></div>
    </aside>
  </div>
</div>
</main>
</div>
<main id="replay-section" class="replay-section" aria-labelledby="replay-title" hidden>
  <header class="replay-header">
    <button id="close-replay" type="button" class="secondary-button"><span aria-hidden="true">←</span> 返回报告</button>
    <div class="replay-heading"><h1 id="replay-title" tabindex="-1">全流程回放</h1><p id="replay-case-name" class="muted"></p></div>
  </header>
  <div class="replay-content">
    <div class="replay-layout">
      <div id="player-home" class="player-home"></div>
      <section id="replay-chapter-panel" class="replay-chapter-panel" aria-labelledby="replay-chapter-title">
        <h2 id="replay-chapter-title">运行步骤</h2>
        <nav id="replay-chapters" class="replay-chapters" aria-labelledby="replay-chapter-title"></nav>
      </section>
    </div>
    <details id="steps-detail" class="process"><summary>执行明细</summary><div id="steps" class="steps"></div></details>
  </div>
</main>
<dialog id="dialog" aria-labelledby="dialog-title"><div id="preview-surface" class="preview-surface"><div class="dialog-heading"><h2 id="dialog-title"></h2><button id="dialog-close" class="dialog-close" type="button" aria-label="关闭" title="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div><div id="dialog-body" class="dialog-body"></div></div></dialog>
<noscript><p class="alert">此离线报告需要启用 JavaScript 才能核对事件、图片和验收检查。</p></noscript>
<script id="report-data" type="application/json">${json}</script><script>${reportClientScript}</script></body></html>`;
}
