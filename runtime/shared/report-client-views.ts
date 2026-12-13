import { reportApiRelations, reportCheckContextProjection, reportEntriesProjection, reportImageRelations } from './report-client-checks.js';

/** 视图片段不能单独执行；依赖 core，按 core → views → diagnoses → evidence → actions 在同一 IIFE 中拼接。 */
export const reportClientViews = String.raw`
  async function copy(text, control, original) {
    try { await navigator.clipboard.writeText(text); control.textContent = '已复制'; }
    catch (_) { const selection = window.getSelection(), range = document.createRange(); range.selectNodeContents(original); selection.removeAllRanges(); selection.addRange(range); control.textContent = '已选中，请复制'; }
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
  function apiLabel(api) {
    return [api.method, api.path || api.url].filter(Boolean).join(' ') || '接口';
  }
` + reportImageRelations.slice(1) + String.raw`  function renderCases() {
    const root = get('cases'); if (!root) return;
    root.replaceChildren();
    let passed = 0, failed = 0, blocked = 0;
    data.cases.forEach((testCase, caseIndex) => {
      const state = testCase.result === 'PASS' ? 'pass' : testCase.result === 'FAIL' ? 'fail' : 'blocked';
      if (state === 'pass') passed++; else if (state === 'fail') failed++; else blocked++;
      const stats = caseStats(caseIndex);
      const row = button('', () => selectCase(caseIndex), 'case-row');
      row.dataset.case = String(caseIndex);
      row.setAttribute('aria-current', String(caseIndex === currentCase));
      const main = node('div', 'case-main');
      main.append(node('div', 'case-name', caseName(testCase)), node('div', 'case-meta', stats.meta));
      main.append(node('div', 'case-checks', testCase.result));
      row.append(node('span', 'case-code', caseCode(testCase)), main, node('span', 'case-duration', stats.duration));
      root.append(row);
    });
    const count = get('case-count');
    if (count) count.textContent = data.cases.length + ' 个用例 · ' + passed + ' 通过' + (failed ? ' · ' + failed + ' 失败' : '') + (blocked ? ' · ' + blocked + ' 阻断' : '');
    const picker = get('case-picker');
    get('directory').hidden = data.cases.length <= 1;
    document.documentElement.dataset.caseCount = data.cases.length > 1 ? 'multi' : 'single';
    data.cases.forEach((testCase, caseIndex) => {
      const option = node('option', '', caseName(testCase) + ' · ' + testCase.result);
      option.value = String(caseIndex); picker.append(option);
    });
    picker.value = String(currentCase);
  }
  function renderDirectory() {
    const root = get('scenarios'); root.replaceChildren();
    scopes.forEach((scope, index) => {
      if (scope.caseIndex !== currentCase) return;
      const entry = button('', () => selectScope(index), 'scenario'); entry.dataset.index = String(index);
      const content = node('div'), state = scopeState(scope);
      const actions = scope.allEvents.filter(event => event.type === 'action');
      const count = actions.length ? actions.filter(isUiAction).length + ' 个UI操作 · ' + actions.filter(event => !isUiAction(event)).length + ' 个辅助执行' : scope.allEvents.length + ' 条记录';
      content.append(node('span', 'scenario-name', scope.name), node('br'), badge(state, count + ' · ' + states[state]));
      if (!scope.allEvents.length) content.append(node('div', 'small muted', '无执行记录'));
      if (scope.scenario) { const unbound = scope.scenario.checks.filter(check => !boundEvents(scope.caseIndex, scope.scenario, check).length).length; if (unbound) content.append(node('div', 'small muted', unbound + ' 项未绑定')); }
      entry.append(node('span', 'mono small muted', String(index + 1).padStart(2, '0')), content); root.append(entry);
    });
  }
  function renderContext(scope) {
    const testCase = data.cases[scope.caseIndex];
    renderDiagnoses(testCase);
    get('case-name').textContent = caseName(testCase);
    const result = executionResult(testCase);
    get('case-status').className = 'badge ' + result.toLowerCase();
    get('case-status').textContent = '原始执行结果 ' + result;
    const assertions = allEvents[scope.caseIndex].filter(event => event.type === 'assert');
    const passed = assertions.filter(event => status(event) === 'pass').length;
    const failed = assertions.filter(event => ['fail', 'error'].includes(status(event))).length;
    const unrun = assertions.filter(event => status(event) === 'not_run').length;
    get('case-conclusion').querySelectorAll('.case-counts,.case-verification').forEach(item => item.remove());
    const verification = testCase.verification, state = verificationState(testCase);
    const verified = node('span', 'case-verification row');
    verified.append(badge(state, '验收结论 ' + (state === 'unverified' ? '未核销' : state.toUpperCase())),
      node('span', 'small muted', verification ? (verification.scope === 'declared' ? '已声明验收项' : '已观测断言') + ' · UI已核销 ' + verification.ui.passed + '/' + verification.ui.total + ' · 辅助事实 ' + verification.support.passed + '/' + verification.support.total + (testCase.acceptance ? '' : ' · 未冻结验收要求') : '结果范围未知 · UI证据未核销'));
    get('case-conclusion').append(verified);
    const conclusion = node('span', 'small muted case-counts', assertions.length ? passed + ' 项断言通过' + (failed ? ' · ' + failed + ' 项失败' : '') + (unrun ? ' · ' + unrun + ' 项未执行' : '') : testCase.summary || '本用例没有断言，不能证明需求已覆盖');
    get('case-conclusion').append(conclusion);
    get('case-meta').textContent = '会话总时长 ' + caseStats(scope.caseIndex).duration;
    const environment = testCase.env || data.env, environmentNode = get('environment');
    environmentNode.textContent = environment && environment !== 'default' ? '环境 · ' + environment : '';
    environmentNode.hidden = !environmentNode.textContent;
    const url = has(testCase, 'url') ? testCase.url : data.url, link = get('page-link');
    link.textContent = url || '被测页面地址未记录'; link.removeAttribute('href');
    if (url) { link.setAttribute('href', url); link.title = '打开被测页面（新窗口）'; }
    get('replay-case-name').textContent = caseName(testCase);
    const root = get('context'); root.replaceChildren();
    if (testCase.testNotes && testCase.testNotes.trim()) {
      const notes = node('section', 'test-summary');
      notes.append(node('h3', '', '测试说明（测试方补充）'), node('p', '', testCase.testNotes));
      root.append(notes);
    }
    const coverage = testCase.coverage || data.coverage;
    const missing = [...new Set([...(coverage && coverage.missing || []), ...(verification && verification.missing || [])])], unplanned = coverage && coverage.unplanned || [];
    if (missing.length || unplanned.length) {
      const boundary = node('section', 'coverage-boundary');
      boundary.append(node('h3', '', '覆盖缺口'));
      if (missing.length) {
        const box = node('div', 'coverage-missing');
        box.append(node('strong', '', '未覆盖项'), node('p', '', missing.join('；')));
        boundary.append(box);
      }
      if (unplanned.length) {
        const box = node('div', 'coverage-missing');
        box.append(node('strong', '', '计划外项'), node('p', '', unplanned.join('；')));
        boundary.append(box);
      }
      root.append(boundary);
    }
    if (testCase.backendInfo) {
      const info = testCase.backendInfo, details = node('details', 'tech-evidence backend-diagnostics');
      details.append(node('summary', '', '后端失败诊断'));
      const list = node('dl', 'facts');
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
  }
  function humanValue(value, present, empty, note, exact) {
    if (!present) return node('span', 'value muted', empty || '未记录');
    const container = node('div', 'value'), text = typeof value === 'string' ? (exact ? JSON.stringify(value) : value) : JSON.stringify(value);
    if (text.length > 200) {
      const details = node('details', 'value-long');
      details.append(node('summary', '', '长值 · ' + text.length + ' 字符 · 展开'), node('pre', '', text));
      container.append(details);
    } else container.append(node('code', 'mono human-value', text));
    if (note) container.append(node('span', 'small muted', ' · ' + note));
    return container;
  }
  function humanFact(list, label, value, present, empty, note, exact) {
    list.append(node('dt', '', label));
    const cell = node('dd'); cell.append(humanValue(value, present, empty, note, exact)); list.append(cell);
  }
  function actualFact(list, label, event) {
    const actual = assertionActual(event), summary = actual.present ? actualSummary(event) : undefined;
    humanFact(list, label, summary ?? actual.value, actual.present, actual.empty, undefined, summary === undefined);
  }
  function stepEvents(scope) { return scope.events.filter(event => event.type !== 'assert'); }
  function stepChecks(scope, actionId) { return scope.events.filter(event => event.type === 'assert' && event.actionId === actionId); }
  let checkRows = [];
  let selectedEvidence;
` + reportCheckContextProjection.slice(1) + String.raw`
  function checkRow(entry) {
    const { scope, plan, event, events } = entry, state = entryState(entry);
    const row = node('article', 'check'); row.dataset.state = state; row.dataset.role = entryRole(entry) || 'undeclared';
    if (entry.coverage) row.dataset.coverageStatus = entry.coverage.status;
    row.addEventListener('click', event => { if (!event.target.closest('details')) selectEvidence(entry); });
    if (plan) row.dataset.planId = plan.id;
    row.dataset.eventIds = events.map(item => item.id).join(',');
    if (event) { row.dataset.eventId = event.id; if (event.actionId) row.dataset.actionId = event.actionId; }
    const title = plan ? plan.title || plan.expectation : assertionTitle(event);
    const control = node('button', 'check-open check-name', title); control.type = 'button'; control.setAttribute('aria-pressed', 'false');
    const head = node('div', 'check-head'); head.append(control);
    if (!plan) head.append(node('small', 'small muted', checkContext(scope, event, plan)));
    const method = node('div', 'check-method');
    if (plan) method.append(node('p', '', plan.method ? '验法说明 · ' + plan.method : '未提供验法说明'));
    if (events.length) method.append(node('p', 'small muted', '实际检查 · ' + checkMethod(entry)));
    else method.append(node('p', 'small muted', '未执行或未绑定'));
    const result = node('div', 'check-results'); result.append(badge(state, states[state]));
    result.append(node('span', 'small muted', entryRole(entry) === 'ui' ? 'UI验收' : entryRole(entry) === 'support' ? '辅助事实' : '未声明 · UI证据未核销'));
    if (entry.coverage && entry.coverage.missing) entry.coverage.missing.forEach(missing => result.append(node('p', 'check-missing', missing)));
    events.forEach(event => {
      const observation = node('div', 'check-observation'), actual = assertionActual(event), summary = actual.present ? actualSummary(event) : undefined;
      observation.dataset.eventId = event.id; observation.dataset.state = status(event);
      observation.append(node('span', 'check-subject', checkSubject(event)), valueNode(summary ?? actual.value, actual.present, actual.empty, summary !== undefined));
      if (status(event) !== 'pass') observation.append(badge(status(event)));
      if (event.redacted || event.truncated) observation.append(node('small', 'small muted', [event.redacted && '已脱敏', event.truncated && '已截断'].filter(Boolean).join(' · ')));
      result.append(observation);
    });
    if (!events.length) result.append(node('span', 'small muted', '无实测值'));
    result.append(node('span', 'small muted', events.length + ' 条绑定断言'));
    row.append(head, method, result); return row;
  }
` + reportEntriesProjection.slice(1) + String.raw`
  function renderChecks(scope) {
    const root = get('checks'), section = get('checks-section');
    root.replaceChildren(); checkRows = [];
    const entries = caseEntries(scope.caseIndex);
    const scopeCounts = new Map();
    entries.forEach(entry => scopeCounts.set(entry.scope, (scopeCounts.get(entry.scope) || 0) + 1));
    let lastScope;
    entries.forEach(entry => {
      if (entry.scope !== lastScope) {
        lastScope = entry.scope;
        if (scopeCounts.get(entry.scope) > 1) root.append(node('h3', 'check-scope', entry.scope.name));
      }
      const row = checkRow(entry); root.append(row); checkRows.push(row);
    });
    get('check-count').textContent = entries.length ? entries.length + ' 项' : '无断言记录';
    section.hidden = false;
    if (!entries.length) root.append(node('p', 'alert', '本用例没有验收项或实际断言；不能证明需求已覆盖。'));
    const selected = selectedCheck ? entries.find(entry => entry.event && entry.event.id === selectedCheck) : undefined;
    if (selected) selectEvidence(selected); else renderEmptyEvidence();
  }
  function actionMeta(event) {
    if (event.kind === 'open' || event.kind === 'refresh') return event.args && event.args.url || event.input || '';
    if (event.kind === 'execute') return '脚本操作';
    const target = targetOf(event), selector = target.selector || target.css || target.label || target.text || target.name;
    if (selector) return selector;
    if (event.input !== undefined && event.input !== null) return '输入 ' + JSON.stringify(event.input);
    return '';
  }
  function actionOutcome(event) {
    const actual = record(event.actual);
    if (event.status !== 'pass') return '未通过';
    if (event.kind === 'open') return '页面已打开';
    if (event.kind === 'refresh') return '页面已刷新';
    if (typeof actual.text === 'string') return JSON.stringify(actual.text);
    if (typeof actual.outputValue === 'string') return actual.outputValue;
    if (typeof actual.resolvedValue === 'string') return actual.resolvedValue;
    return '完成';
  }
  function stepTitle(event) {
    if (event.type === 'action') return actionTitle(event);
    if (event.type === 'assert') return '检查：' + assertionTitle(event);
    if (event.type === 'error') return '执行错误';
    if (String(event.kind || '').startsWith('debug:')) return '调试 · ' + (debugOpNames[String(event.kind).slice(6)] || String(event.kind).slice(6));
    return '辅助观察 · ' + event.kind;
  }
  function stepMeta(scope, event) {
    if (event.type === 'action') {
      const checks = stepChecks(scope, event.id), meta = [];
      if (checks.length) meta.push('断言 ' + checks.filter(item => status(item) === 'pass').length + '/' + checks.length);
      meta.push(duration(event));
      return meta.filter(Boolean).join(' · ');
    }
    if (event.type === 'assert') return duration(event);
    if (event.type === 'error') return event.error && event.error.message || event.kind;
    return ['observation', event.intent, states[status(event)], duration(event)].filter(Boolean).join(' · ');
  }
  function stepFacts(scope, event) {
    const facts = node('dl', 'facts');
    if (event.type === 'action') {
      humanFact(facts, '目标', actionMeta(event), Boolean(actionMeta(event)), '未记录');
      humanFact(facts, '结果', actionOutcome(event), true);
      if (event.kind === 'execute' || event.kind === 'script') {
        fact(facts, '命令', has(event, 'args') ? event.args : event.input, has(event, 'args') || has(event, 'input'), '未记录脚本', true);
        fact(facts, '返回', event.actual, has(event, 'actual'), '未记录动作返回', true);
      }
      if (event.observe === true) humanFact(facts, '观测意图', '--observe：跳过自动截图；脚本仍会执行，不保证无副作用', true);
    } else if (event.type === 'assert') {
      const expected = assertionValue(event), apis = apisForEvent(scope.caseIndex, event), api = apis[0];
      const apiAssertion = event.kind === 'api' || event.kind === 'request';
      if (apiAssertion) {
        if (api) humanFact(facts, '接口状态', api.status, has(api, 'status'), '未记录');
        else humanFact(facts, '接口', '未关联接口证据', true);
        const path = assertionSpec(event).path;
        if (path) humanFact(facts, '断言字段', path, true);
      } else humanFact(facts, '对象', targetSummary(event), true);
      humanFact(facts, '条件', assertionCondition(event), true);
      humanFact(facts, '期望', expected, expected !== undefined, '未记录', undefined, true);
      actualFact(facts, '实测', event);
      if (whitespaceNote(expected)) humanFact(facts, '空白检查', whitespaceNote(expected), true);
    } else if (event.type === 'error') {
      humanFact(facts, '错误', event.error && event.error.message || event.kind, true);
      if (event.error && event.error.code) humanFact(facts, '错误码', event.error.code, true);
    } else {
      actualFact(facts, '结果', event);
      const apis = apisForEvent(scope.caseIndex, event);
      if (apis.length) humanFact(facts, '接口', apis.map(apiLabel).join(' / '), true);
      humanFact(facts, '时间', time(event.startedAt), true);
    }
    return facts;
  }
  function stepBlock(scope, event, index) {
    const actionId = event.type === 'action' ? event.id : event.actionId;
    const card = node('article', 'step');
    card.dataset.eventId = event.id; card.dataset.state = status(event);
    if (actionId) card.dataset.actionId = actionId;
    const head = node('div', 'step-head');
    head.append(node('span', 'step-index', String(index + 1).padStart(2, '0')), node('span', 'step-title', (event.type === 'action' && !isUiAction(event) ? '辅助执行 · ' : '') + stepTitle(event)),
      badge(status(event)), node('span', 'step-meta', stepMeta(scope, event)));
    card.append(head, stepFacts(scope, event));
    if (event.type === 'action' && /execute|script/i.test(event.kind)) card.append(node('p', 'alert', '脚本操作 · 只展示已记录脚本与返回，不推断为键盘或鼠标路径'));
    if (event.error) card.append(node('p', 'error-message', (event.error.code || '') + ' ' + event.error.message));
    const preview = stepPreview(scope, event);
    if (preview) card.append(preview);
    return card;
  }
  function stepPreview(scope, event) {
    if (!imageCandidates(scope.caseIndex, event).length && !apisForEvent(scope.caseIndex, event).length) return undefined;
    const preview = node('section', 'preview'), label = node('div', 'image-label'), picker = node('div', 'row small step-images');
    const head = node('div', 'preview-head'), stage = node('div', 'image-stage');
    head.append(label); preview.append(head, picker, stage);
    if (event.type === 'action' && !isUiAction(event)) {
      if (!renderApiPreview(scope, event, label, stage)) return undefined;
    } else renderImages(scope, event, label, picker, stage);
    return preview;
  }
  function renderSteps(scope) {
    const root = get('steps'); root.replaceChildren();
    const steps = stepEvents(scope).filter(event => event.type === 'action' || event.type === 'error'), events = steps.length ? steps : scope.events.filter(event => event.type === 'assert');
    if (!events.length) { root.append(node('p', 'empty', '本范围没有可展示的业务步骤。')); return; }
    events.forEach((event, index) => root.append(stepBlock(scope, event, index)));
  }
  function renderEvidence(entry, tab) {
    const event = entry.event, plan = entry.plan, state = entryState(entry), scope = entry.scope;
    const title = plan ? plan.title || plan.expectation : event ? assertionTitle(event) : scope.name;
    const context = [badge(state), node('h3', '', title), node('p', 'small muted', scope.name)];
    if (entry.coverage && entry.coverage.missing) entry.coverage.missing.forEach(missing => context.push(node('p', 'check-missing', missing)));
    const trigger = triggerContext(scope); if (trigger) context.push(trigger);
    if (plan) {
      const expected = node('details', 'check-expectation');
      expected.append(node('summary', '', '完整验收预期'), node('p', '', plan.expectation)); context.push(expected);
    }
    get('evidence-context').replaceChildren(...context);
    ['compare', 'api', 'image', 'raw'].forEach(name => { get(name === 'image' ? 'evidence-image' : 'evidence-tab-' + name).setAttribute('aria-selected', String(name === tab)); });
    get('evidence-tab-api').hidden = !entryIsApi(entry);
    get('evidence-image').hidden = entryRole(entry) === 'support' || entryIsApi(entry) && entryRole(entry) !== 'ui';
    get('evidence-panel').setAttribute('aria-labelledby', tab === 'image' ? 'evidence-image' : 'evidence-tab-' + tab);
    const root = get('evidence-panel'); root.replaceChildren();
    if (tab === 'raw') {
      root.append(node('pre', 'raw-json', JSON.stringify({ plan: plan || '未提供独立验收项', events: entry.events.length ? entry.events : '未执行或未绑定' }, null, 2)));
      renderSourceActions(entry, root, false);
      return;
    }
    if (tab === 'image') { renderEvidenceImage(entry); return; }
    if (tab === 'api') renderRequestResponse(entry, root);
    if (!entry.events.length) { root.append(node('p', 'empty', '未执行或未绑定；没有实测值，也没有可归属的截图。')); return; }
    entry.events.forEach((event, index) => {
      const container = node('article', 'evidence-check'), facts = node('dl', 'facts');
      container.dataset.eventId = event.id; container.dataset.state = status(event);
      container.append(node('h3', '', String(index + 1).padStart(2, '0') + ' · ' + checkSubject(event)), badge(status(event)));
      const apis = apisForEvent(scope.caseIndex, event);
      humanFact(facts, '对象', checkSubject(event), true);
      if (event.kind === 'api' || event.kind === 'request') humanFact(facts, '接口状态', apis.map(api => api.status).join(' / '), apis.length > 0, '未关联接口证据');
      humanFact(facts, '技术定位', targetSummary(event), true);
      const expected = assertionValue(event);
      humanFact(facts, '条件', assertionCondition(event), true);
      humanFact(facts, '期望', expected, expected !== undefined, '未求值或未记录', undefined, true);
      actualFact(facts, '实测', event);
      if (whitespaceNote(expected)) humanFact(facts, '空白检查', whitespaceNote(expected), true);
      container.append(facts);
      if (event.error) container.append(node('p', 'error-message', (event.error.code || '') + ' ' + event.error.message));
      if (event.redacted || event.truncated) container.append(node('p', 'alert', [event.redacted && '已脱敏', event.truncated && '生产记录已截断'].filter(Boolean).join(' · ') + '，完整核验受此边界限制'));
      const flagged = ['fail', 'error'].includes(status(event)) || apis.some(api => Number(api.status) >= 400) || scopeState(scope) !== 'pass';
      const trace = apis.find(api => api.traceId);
      if (flagged && trace) container.append(node('p', 'trace-id', 'traceId · ' + trace.traceId));
      if (apis.length) {
        const tech = node('details', 'tech-evidence'); tech.append(node('summary', '', '接口证据 · ' + apis.map(apiLabel).join(' / ')));
        apis.forEach(api => tech.append(apiEvidence(api))); container.append(tech);
      }
      const raw = node('details', 'tech-evidence'); raw.append(node('summary', '', '原事件 · ' + event.id), node('pre', 'raw-json', JSON.stringify(event, null, 2)));
      container.append(raw); root.append(container);
    });
    if (entryRole(entry) === 'support' || tab === 'api') renderSourceActions(entry, root, true);
  }
  function renderEmptyEvidence() {
    selectedEvidence = undefined;
    get('evidence-tabs').hidden = true;
    get('evidence-context').replaceChildren(node('h3', '', '选择一项验收结果'), node('p', 'small muted', '点击左侧验收清单中的任意一项，查看期望、实测和截图证据。'));
    get('evidence-panel').replaceChildren(node('p', 'empty', '当前没有选中的验收项。'));
  }
`;
