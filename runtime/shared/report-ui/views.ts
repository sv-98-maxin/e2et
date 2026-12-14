import { reportApiRelations, reportCheckContextProjection, reportEntriesProjection, reportImageRelations, reportLayoutProjection } from './checks.js';
import { reportStepEventProjection } from './projection.js';

/** 清单与概览视图片段不能单独执行；依赖 core，按 core → views → steps → details → diagnoses → evidence → actions 拼接。 */
export const reportClientViews = String.raw`
  async function copy(text, control, original) {
    try { await navigator.clipboard.writeText(text); control.textContent = '已复制'; }
    catch (_) {
      original.textContent = text; original.hidden = false;
      const selection = window.getSelection(), range = document.createRange();
      range.selectNodeContents(original); selection.removeAllRanges(); selection.addRange(range); control.textContent = '已选中，请复制';
    }
  }
  function valueNode(value, present, empty, raw) {
    if (!present) return node('span', 'value muted', empty || '未记录');
    const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    const pretty = JSON.stringify(value, null, 2), full = typeof value === 'string' ? value : pretty;
    const compact = typeof value === 'string' && raw ? value : JSON.stringify(value) ?? String(value), container = node('div', 'value');
    const typeLabel = node('span', 'value-type', type);
    if (compact.length <= 110) { container.append(typeLabel, node('code', '', compact)); return container; }
    const details = node('details'), summary = node('summary');
    const size = Array.isArray(value) ? ' · ' + value.length + ' 项' : record(value) ? ' · ' + Object.keys(value).length + ' 字段' : '';
    summary.append(typeLabel, node('span', 'muted', size + ' · 展开完整值'));
    const original = node('pre', '', full), tools = node('div', 'value-tools');
    tools.append(button('复制完整安全值', event => copy(full, event.currentTarget, original)));
    details.append(summary, tools, original); container.append(details); return container;
  }
  function fact(list, label, value, present, empty, raw) { list.append(node('dt', '', label)); const cell = node('dd'); cell.append(valueNode(value, present, empty, raw)); list.append(cell); }
` + reportApiRelations.slice(1) + String.raw`  function apiEvidence(api) {
    const list = node('dl', 'facts');
    fact(list, '接口', (api.method || '') + ' ' + (api.url || api.path || '未记录'), true);
    fact(list, '状态', api.status, has(api, 'status'));
    fact(list, '来源', api.mocked === true ? 'Mock 拦截响应 · 不能作为真实 API 起点' : api.mockTracked === true ? '真实请求 · 逐请求跟踪' : '来源未证实', true);
    fact(list, '请求标识', api.reqId, has(api, 'reqId'), '未记录请求标识');
    fact(list, 'traceId', api.traceId, has(api, 'traceId'), '未采集 traceId');
    fact(list, '请求参数', api.reqBody, has(api, 'reqBody'), '未记录请求体', true);
    fact(list, '响应头', api.respHeaders, has(api, 'respHeaders'), '未记录响应头', true);
    fact(list, '响应原文', api.respBody, has(api, 'respBody'), '响应体未采集或已脱敏', true);
    return list;
  }
  function apiLabel(api) { return [api.method, api.path || api.url].filter(Boolean).join(' ') || '接口'; }
` + reportImageRelations.slice(1) + reportStepEventProjection.slice(1) + reportCheckContextProjection.slice(1) + reportEntriesProjection.slice(1) + reportLayoutProjection.slice(1) + String.raw`
  let checkRows = [], selectedEvidence;
  function renderCases() {
    const root = get('cases'); root.replaceChildren();
    let passed = 0, failed = 0, blocked = 0;
    data.cases.forEach((testCase, caseIndex) => {
      const state = testCase.result === 'PASS' ? 'pass' : testCase.result === 'FAIL' ? 'fail' : 'blocked';
      if (state === 'pass') passed++; else if (state === 'fail') failed++; else blocked++;
      const row = button('', () => selectCase(caseIndex), 'nav-item case-row'); row.dataset.case = String(caseIndex);
      row.setAttribute('aria-current', String(caseIndex === currentCase));
      row.setAttribute('aria-label', caseName(testCase) + ' · ' + states[state]); row.title = caseCode(testCase) + ' · ' + caseName(testCase) + ' · ' + states[state];
      const dot = node('span', 'nav-dot ' + state), main = node('span', 'sr-only case-main');
      main.append(node('span', 'case-name', caseName(testCase)), node('span', 'case-code', caseCode(testCase)), node('span', 'case-checks', testCase.result));
      row.append(node('span', '', String(caseIndex + 1).padStart(2, '0')), dot, main); root.append(row);
    });
    get('case-count').textContent = data.cases.length + ' 个用例 · ' + passed + ' 通过' + (failed ? ' · ' + failed + ' 失败' : '') + (blocked ? ' · ' + blocked + ' 阻断' : '');
    get('directory').hidden = data.cases.length <= 1;
  }
  function renderDirectory() {
    const root = get('scenarios'); root.replaceChildren();
    scopes.forEach((scope, index) => {
      if (scope.caseIndex !== currentCase) return;
      const state = scopeState(scope), entry = button('', () => selectScope(index), 'nav-item scenario');
      entry.dataset.index = String(index); entry.title = scope.name + ' · ' + states[state]; entry.setAttribute('aria-label', entry.title);
      const content = node('span', 'sr-only'); content.append(node('span', 'scenario-name', scope.name), badge(state));
      entry.append(node('span', '', String(root.children.length + 1).padStart(2, '0')), node('span', 'nav-dot ' + state), content); root.append(entry);
    });
  }
  function renderStats(entries) {
    const root = get('stats-bar'), counts = { fail: 0, pass: 0, warn: 0, all: entries.length };
    entries.forEach(entry => counts[checkBucket(entry)]++);
    root.replaceChildren(); root.setAttribute('aria-label', '当前用例验收项统计');
    [['fail', '失败'], ['pass', '通过'], ['warn', '未核销'], ['all', '全部']].forEach(([filter, label]) => {
      const item = button('', () => { statFilter = filter; renderChecksForScope(currentScope); get('stats-bar').querySelector('[data-filter="' + filter + '"]').focus(); }, 'stat-item');
      item.dataset.filter = filter; item.classList.toggle('sel', statFilter === filter); item.setAttribute('aria-pressed', String(statFilter === filter));
      item.title = '当前用例 · ' + label + ' ' + counts[filter] + ' 项';
      const body = node('span'); body.append(node('span', 'stat-number', counts[filter]), node('span', 'stat-label', label));
      item.append(node('span', 'stat-icon ' + filter), body); root.append(item);
    });
    const progress = get('progress-bar'); progress.replaceChildren();
    ['pass', 'fail', 'warn'].forEach(state => {
      const fill = node('div', 'progress-fill ' + state); fill.style.width = (entries.length ? counts[state] / entries.length * 100 : 0) + '%'; progress.append(fill);
    });
    progress.setAttribute('aria-label', counts.pass + ' 通过，' + counts.fail + ' 失败，' + counts.warn + ' 未核销，共 ' + entries.length + ' 项');
  }
  function renderContext(scope) {
    const testCase = data.cases[scope.caseIndex], result = executionResult(testCase), verification = testCase.verification;
    get('case-name').textContent = caseName(testCase);
    get('case-status').className = 'badge ' + result.toLowerCase(); get('case-status').textContent = '原始执行结果 ' + result;
    const assertions = allEvents[scope.caseIndex].filter(event => event.type === 'assert');
    const passed = assertions.filter(event => status(event) === 'pass').length, failed = assertions.filter(event => ['fail', 'error'].includes(status(event))).length;
    const unrun = assertions.filter(event => status(event) === 'not_run').length, state = verificationState(testCase);
    get('case-conclusion').querySelectorAll('.case-verification').forEach(item => item.remove());
    const verified = node('span', 'case-verification row');
    const verdictText = assertions.length ? passed + ' 项断言通过' + (failed ? ' · ' + failed + ' 项失败' : '') + (unrun ? ' · ' + unrun + ' 项未执行' : '') : testCase.summary || '本用例没有断言，不能证明需求已覆盖';
    const gaps = [testCase.acceptance ? '' : '未冻结验收要求', verification ? '' : 'UI证据未核销'].filter(Boolean).join(' · ');
    verified.append(badge(state, '验收结论 ' + (state === 'unverified' ? '未核销' : state.toUpperCase())), node('span', 'verdict-line', verdictText + (gaps ? ' · ' + gaps : '')));
    get('case-conclusion').append(verified); get('case-meta').textContent = '会话总时长 ' + caseStats(scope.caseIndex).duration;
    const environment = testCase.env || data.env, environmentNode = get('environment');
    environmentNode.textContent = environment && environment !== 'default' ? '环境 · ' + environment : ''; environmentNode.hidden = !environmentNode.textContent;
    const url = has(testCase, 'url') ? testCase.url : data.url, link = get('page-link');
    link.textContent = url || '被测页面地址未记录'; link.removeAttribute('href');
    if (url) { link.setAttribute('href', url); link.title = '打开被测页面（新窗口）'; }
    get('replay-case-name').textContent = caseName(testCase);
    const root = get('context'); root.replaceChildren();
    if (testCase.testNotes && testCase.testNotes.trim()) {
      const notes = node('section', 'test-summary'); notes.append(node('h3', '', '测试说明（测试方补充）'), node('p', '', testCase.testNotes)); root.append(notes);
    }
    const coverage = testCase.coverage || data.coverage;
    const missing = [...new Set([...(coverage && coverage.missing || []), ...(verification && verification.missing || [])])], unplanned = coverage && coverage.unplanned || [];
    if (missing.length || unplanned.length) {
      const boundary = node('section', 'coverage-boundary'); boundary.append(node('h3', '', '覆盖缺口'));
      if (missing.length) { const box = node('div', 'coverage-missing'); box.append(node('strong', '', '未覆盖项'), node('p', '', missing.join('；'))); boundary.append(box); }
      if (unplanned.length) { const box = node('div', 'coverage-missing'); box.append(node('strong', '', '计划外项'), node('p', '', unplanned.join('；'))); boundary.append(box); }
      root.append(boundary);
    }
    if (testCase.backendInfo) {
      const info = testCase.backendInfo, details = node('details', 'tech-evidence backend-diagnostics'), list = node('dl', 'facts');
      details.append(node('summary', '', '后端失败诊断'));
      fact(list, '接口', info.api, true); fact(list, 'traceId', info.traceId, has(info, 'traceId'), '未采集 traceId');
      fact(list, '时间', info.time, has(info, 'time'), '时间未记录'); fact(list, '失败', info.failure, has(info, 'failure'));
      fact(list, '响应', info.response, has(info, 'response')); fact(list, '参数', info.params, has(info, 'params'));
      details.append(list); root.append(details);
    }
    if (scopeState(scope) === 'blocked') {
      const steps = scope.group === undefined && !scope.scenario ? testCase.steps : testCase.steps.filter(step => step.group === scope.group);
      const notices = steps.filter(step => step.status === 'blocked' || step.sourceStatus === 'blocked').map(step => step.screenshotNotice || step.observation).filter(Boolean);
      root.append(node('p', 'alert', '场景阻断 · ' + (notices.join('；') || testCase.summary || '本次执行报告标记 BLOCKED')));
    }
    get('overview-details').hidden = !root.children.length;
  }
  function humanValue(value, present, empty, note, exact) {
    if (!present) return node('span', 'value muted', empty || '未记录');
    const container = node('div', 'value'), text = typeof value === 'string' ? (exact ? JSON.stringify(value) : value) : JSON.stringify(value);
    if (text.length > 200) { const details = node('details', 'value-long'); details.append(node('summary', '', '长值 · ' + text.length + ' 字符 · 展开'), node('pre', '', text)); container.append(details); }
    else container.append(node('code', 'mono human-value', text));
    if (note) container.append(node('span', 'small muted', ' · ' + note)); return container;
  }
  function humanFact(list, label, value, present, empty, note, exact) { list.append(node('dt', '', label)); const cell = node('dd'); cell.append(humanValue(value, present, empty, note, exact)); list.append(cell); }
  function actualFact(list, label, event) { const actual = assertionActual(event), summary = actual.present ? actualSummary(event) : undefined; humanFact(list, label, summary ?? actual.value, actual.present, actual.empty, undefined, summary === undefined); }
  function checkRow(entry) {
    const { scope, plan, event, events } = entry, state = entryState(entry), bucket = checkBucket(entry), role = entryRole(entry);
    const row = node('article', 'check'); row.dataset.state = state; row.dataset.role = role || 'undeclared'; row.dataset.key = entryKey(entry);
    row.dataset.scope = String(scopes.indexOf(scope)); row.dataset.eventIds = events.map(item => item.id).join(',');
    if (entry.coverage) row.dataset.coverageStatus = entry.coverage.status;
    if (plan) row.dataset.planId = plan.id;
    if (event) { row.dataset.eventId = event.id; if (event.actionId) row.dataset.actionId = event.actionId; }
    row.addEventListener('click', click => { if (!click.target.closest('details,button')) selectEvidence(entry); });
    const title = plan ? plan.title || plan.expectation : assertionTitle(event), body = node('div', 'check-body'), head = node('div', 'check-head check-text');
    const control = button(title, () => selectEvidence(entry), 'check-open check-name check-title'); control.setAttribute('aria-pressed', 'false'); control.title = title;
    head.append(control, node('div', 'check-subtitle', checkContext(scope, event, plan)));
    if (entry.coverage && entry.coverage.missing) entry.coverage.missing.forEach(missing => { const hint = node('p', 'check-missing', missing); hint.title = missing; head.append(hint); });
    const circle = node('span', 'status-circle ' + bucket, bucket === 'pass' ? '✓' : bucket === 'fail' ? '✗' : '!'); circle.setAttribute('aria-label', states[state]);
    body.append(circle, head);
    const right = node('div', 'check-right');
    if (event) {
      const actual = assertionActual(event);
      if (actual.present) { const full = String(actualSummary(event) ?? comparisonText(actual.value)), chip = node('span', 'check-chip ' + bucket, full); chip.title = full; right.append(chip); }
    }
    right.append(node('span', 'check-chip ' + (role || 'warn'), role === 'ui' ? 'UI' : role === 'support' ? '辅助' : '未声明'));
    if (bucket === 'warn') right.append(node('span', 'check-chip warn', states[state] || '未验证'));
    if (event && Number.isFinite(event.startedAt) && Number.isFinite(event.endedAt)) right.append(node('span', 'check-duration', duration(event)));
    const result = node('details', 'check-results'); result.append(node('summary', '', events.length + ' 条绑定断言'));
    events.forEach(assertion => {
      const observation = node('div', 'check-observation'), actual = assertionActual(assertion), summary = actual.present ? actualSummary(assertion) : undefined;
      observation.dataset.eventId = assertion.id; observation.dataset.state = status(assertion);
      observation.append(node('span', 'check-subject', checkSubject(assertion)), valueNode(summary ?? actual.value, actual.present, actual.empty, summary !== undefined), badge(status(assertion)));
      if (assertion.redacted || assertion.truncated) observation.append(node('small', 'small muted', [assertion.redacted && '已脱敏', assertion.truncated && '已截断'].filter(Boolean).join(' · ')));
      result.append(observation);
    });
    if (!events.length) result.append(node('span', 'small muted', '无实测值'));
    row.append(node('span', 'check-bar ' + bucket), body, right, result); return row;
  }
  function renderChecks(scope) { currentScope = scope; renderChecksForScope(scope); }
  function renderChecksForScope(scope) {
    const root = get('checks'), entries = caseEntries(scope.caseIndex), filtered = entries.filter(entryMatches);
    const selected = filtered.find(entry => entryKey(entry) === selectedCheck);
    const target = selected || filtered.find(entry => checkBucket(entry) === 'fail') || filtered.find(entry => checkBucket(entry) === 'warn') || (statFilter !== 'all' || checkQuery ? filtered[0] : undefined);
    if (target && checkBucket(target) === 'pass' && statFilter === 'all') passExpanded = true;
    root.replaceChildren(); checkRows = []; renderStats(entries);
    const scopeCounts = new Map(); filtered.forEach(entry => scopeCounts.set(entry.scope, (scopeCounts.get(entry.scope) || 0) + 1));
    let lastScope;
    filtered.filter(entry => statFilter !== 'all' || checkBucket(entry) !== 'pass').forEach(entry => {
      if (entry.scope !== lastScope) { lastScope = entry.scope; if (scopeCounts.get(entry.scope) > 1) root.append(node('h3', 'check-scope', entry.scope.name)); }
      const row = checkRow(entry); root.append(row); checkRows.push(row);
    });
    const passes = statFilter === 'all' ? filtered.filter(entry => checkBucket(entry) === 'pass') : [];
    if (passes.length) {
      const group = button('', () => {
        passExpanded = !passExpanded; group.textContent = '✓ ' + passes.length + ' 项通过 ' + (passExpanded ? '▾' : '▸'); group.setAttribute('aria-expanded', String(passExpanded));
        checkRows.forEach(row => { if (row.dataset.state === 'pass') row.hidden = !passExpanded; });
      }, 'pass-group');
      group.textContent = '✓ ' + passes.length + ' 项通过 ' + (passExpanded ? '▾' : '▸'); group.setAttribute('aria-expanded', String(passExpanded)); group.setAttribute('aria-controls', 'checks'); root.append(group);
      passes.forEach(entry => { const row = checkRow(entry); row.hidden = !passExpanded; root.append(row); checkRows.push(row); });
    }
    get('check-count').textContent = filtered.length === entries.length ? entries.length + ' 项' : filtered.length + ' / ' + entries.length + ' 项';
    if (!filtered.length) root.append(node('p', entries.length ? 'empty' : 'alert', entries.length ? '没有匹配的验收项，切换筛选或搜索。' : '本用例没有验收项或实际断言；不能证明需求已覆盖。'));
    if (target) selectEvidence(target); else renderEmptyEvidence();
  }
`;
