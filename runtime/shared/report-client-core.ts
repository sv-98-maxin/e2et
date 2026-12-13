import { reportAssertionProjection } from './report-client-checks.js';
import { UI_ACTION_KINDS } from './report-verification.js';

/**
 * 报告页浏览器脚本片段 1/3：数据、状态、覆盖判定。
 * core → views → actions 按序拼成同一个 IIFE，共享词法作用域，不能单独执行。
 */
export const reportClientCore = String.raw`
(function () {
  'use strict';
  const data = JSON.parse(document.getElementById('report-data').textContent);
  const get = id => document.getElementById(id);
  const has = (record, key) => record != null && Object.prototype.hasOwnProperty.call(record, key);
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const node = (tag, className, text) => { const element = document.createElement(tag); if (className) element.className = className; if (text !== undefined) element.textContent = String(text); return element; };
  const button = (text, handler, className) => { const element = node('button', className, text); element.type = 'button'; element.addEventListener('click', handler); return element; };
  const states = { pass: '通过', fail: '比较失败', error: '执行错误', not_run: '未执行', unverified: '未验证', blocked: '阻断' };
  const status = event => event.executed === false || event.status === 'not_run' ? 'not_run' : event.status;
  const badge = (state, text) => node('span', 'badge ' + state, text || states[state] || state);
  const caseName = testCase => String(testCase.name || '本次执行').replace(/^\[s_[^\]]+\]\s*/, '');
  const caseCode = testCase => String(testCase.id || '').replace(/^s_[^:]+:/, '');
  const span = (start, end) => Number.isFinite(start) && Number.isFinite(end)
    ? (end - start < 1000 ? (end - start) + ' ms' : ((end - start) / 1000).toFixed(1) + ' s')
    : '耗时未记录';
  const duration = event => span(event.startedAt, event.endedAt);
  const time = value => Number.isFinite(value) ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '时间未记录';
  const imageSafe = image => /^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,[a-z0-9+/=\s]+$/i.test(image.src || '');
  const videoSafe = video => /^data:video\/webm(?:;codecs=(?:vp9|vp8))?;base64,[a-z0-9+/=\s]+$/i.test((video && video.src) || '');
  const allEvents = data.cases.map(testCase => (testCase.events || []).slice().sort((left, right) => left.sequence - right.sequence));
  const businessTypes = new Set(['action', 'assert', 'error']);
  const isBusiness = event => businessTypes.has(event.type) || ['fail', 'error'].includes(event.status);
  const timelineOf = events => { const business = events.filter(isBusiness); return business.length ? business : events; };
  const actionNames = { open: '打开页面', refresh: '刷新页面', click: '点击', fill: '填写', type: '输入', press: '按键', execute: '执行脚本', hover: '悬停', scroll: '滚动', select: '选择', upload: '上传', wait: '等待', screenshot: '截图' };
  const uiActionKinds = new Set(${JSON.stringify(UI_ACTION_KINDS)});
  const isUiAction = event => event.type === 'action' && uiActionKinds.has(event.kind);
  const debugOpNames = { trigger: '触发调试', paused: '命中断点', resumed: '恢复执行', resume: '恢复执行', enable: '开启调试', disable: '关闭调试' };
  const replayChapterKinds = new Set(['debug:trigger', 'debug:paused', 'debug:resumed', 'debug:disable']);
  const isReplayChapter = event => event.type === 'action' || replayChapterKinds.has(event.kind);
  const actionTitle = event => event.intent || actionNames[event.kind] || event.kind;
` + reportAssertionProjection.slice(1) + String.raw`
  function caseStats(caseIndex) {
    const events = allEvents[caseIndex], testCase = data.cases[caseIndex];
    const actions = events.filter(event => event.type === 'action');
    const assertions = events.filter(event => event.type === 'assert');
    const screenshots = events.filter(event => event.type === 'screenshot');
    const meta = [];
    if (actions.length) meta.push(actions.filter(isUiAction).length + ' 个UI操作 · ' + actions.filter(event => !isUiAction(event)).length + ' 个辅助执行');
    if (assertions.length) meta.push(assertions.filter(event => status(event) === 'pass').length + '/' + assertions.length + ' 断言');
    if (screenshots.length) meta.push(screenshots.length + ' 张截图');
    return {
      meta: meta.join(' · ') || '无执行记录',
      duration: span(testCase.run && testCase.run.startedAt, testCase.run && testCase.run.endedAt),
    };
  }
  const scopes = [];
  let currentCase = 0, selectedCheck, lastFocus;

  function checkCoverage(caseIndex, scenario, check) {
    const coverage = data.cases[caseIndex].acceptanceCoverage;
    const entry = coverage && coverage.scenarios.find(item => item.id === scenario.id);
    return entry && entry.checks.find(item => item.id === check.id);
  }
  function verificationCheck(caseIndex, event) {
    const checks = data.cases[caseIndex].verification && data.cases[caseIndex].verification.checks;
    return Array.isArray(checks) ? checks.find(check => Array.isArray(check.eventIds) && check.eventIds.includes(event.id)) : undefined;
  }
  function boundEvents(caseIndex, scenario, check) {
    const binding = checkCoverage(caseIndex, scenario, check);
    return allEvents[caseIndex].filter(event => event.type === 'assert' && event.group === scenario.id && (
      binding ? binding.eventIds.includes(event.id) : event.checkId === check.id));
  }
  function planState(events) {
    if (!events.length) return 'unverified';
    if (events.some(event => status(event) === 'fail' || status(event) === 'error')) return 'fail';
    if (events.some(event => status(event) === 'not_run' || event.executed !== true)) return 'unverified';
    return events.every(event => status(event) === 'pass') ? 'pass' : 'unverified';
  }
  data.cases.forEach((testCase, caseIndex) => {
    const scenarios = testCase.acceptance ? testCase.acceptance.document.scenarios : [];
    const groups = new Set([...testCase.steps.map(step => step.group).filter(Boolean),
      ...allEvents[caseIndex].map(event => event.group).filter(Boolean)]);
    scenarios.forEach(scenario => {
      const bindings = scenario.checks.flatMap(check => boundEvents(caseIndex, scenario, check));
      const ids = new Set(bindings.map(event => event.id));
      bindings.forEach(event => { if (event.actionId) allEvents[caseIndex].filter(action => action.type === 'action' && (action.id === event.actionId || action.actionId === event.actionId)).forEach(action => ids.add(action.id)); });
      const events = allEvents[caseIndex].filter(event => event.group === scenario.id || ids.has(event.id));
      scopes.push({ caseIndex, group: scenario.id, name: scenario.goal, scenario, allEvents: events, events: timelineOf(events) });
      groups.delete(scenario.id);
    });
    groups.forEach(group => {
      const explicitIds = new Set(testCase.steps.filter(step => step.group === group).flatMap(step => step.eventIds || []));
      const title = testCase.steps.find(step => step.group === group && step.action && step.action !== group);
      const events = allEvents[caseIndex].filter(event => event.group === group || explicitIds.has(event.id));
      scopes.push({ caseIndex, group, name: title ? title.action : group, allEvents: events, events: timelineOf(events) });
    });
    const covered = new Set(scopes.filter(scope => scope.caseIndex === caseIndex).flatMap(scope => scope.allEvents.map(event => event.id)));
    const rest = allEvents[caseIndex].filter(event => !covered.has(event.id) && isBusiness(event));
    if (rest.length) scopes.push({ caseIndex, group: undefined, name: groups.size ? '其他步骤' : caseName(testCase), allEvents: rest, events: rest });
    if (!scopes.some(scope => scope.caseIndex === caseIndex)) scopes.push({ caseIndex, group: undefined, name: caseName(testCase), allEvents: allEvents[caseIndex], events: timelineOf(allEvents[caseIndex]) });
  });
  function scopeState(scope) {
    const testCase = data.cases[scope.caseIndex];
    const wholeCase = scope.group === undefined && !scope.scenario;
    const steps = wholeCase ? testCase.steps.concat(testCase.appendix || []) : testCase.steps.filter(step => scope.group !== undefined && step.group === scope.group);
    const coverage = scope.scenario && testCase.acceptanceCoverage && testCase.acceptanceCoverage.scenarios.find(scenario => scenario.id === scope.scenario.id);
    const checks = scope.scenario ? scope.scenario.checks.map(plan => entryState({ scope, plan, coverage: checkCoverage(scope.caseIndex, scope.scenario, plan), events: boundEvents(scope.caseIndex, scope.scenario, plan) })) : [];
    if (wholeCase && testCase.result === 'FAIL' || steps.some(step => step.status === 'fail' || step.sourceStatus === 'fail')
      || scope.allEvents.some(event => ['fail', 'error'].includes(status(event))) || coverage && coverage.result === 'FAIL' || checks.some(state => ['fail', 'error'].includes(state))) return 'fail';
    if (wholeCase && testCase.result === 'BLOCKED' || steps.some(step => step.status === 'blocked' || step.sourceStatus === 'blocked')) return 'blocked';
    if (!scope.events.length || scope.allEvents.some(event => status(event) === 'not_run')
      || scope.scenario && (!checks.length || checks.some(state => ['unverified', 'not_run'].includes(state)) || coverage && coverage.result === 'UNVERIFIED')) return 'unverified';
    return 'pass';
  }
  function executionResult(testCase) { return testCase.sessionResult || testCase.run && testCase.run.status || testCase.result; }
  function verificationState(testCase) {
    if (testCase.result === 'FAIL' || executionResult(testCase) === 'FAIL' || testCase.sourceResult === 'FAIL' || testCase.source && testCase.source.result === 'FAIL') return 'fail';
    if (testCase.result === 'BLOCKED' || testCase.sourceResult === 'BLOCKED' || testCase.source && testCase.source.result === 'BLOCKED') return 'blocked';
    return testCase.verification ? testCase.verification.result.toLowerCase() : 'unverified';
  }
  function scopeTrigger(scope) {
    const testCase = data.cases[scope.caseIndex];
    const trigger = testCase.verification && testCase.verification.triggers.find(item => item.group === scope.group);
    if (trigger) return trigger;
    const coverage = scope.scenario && testCase.acceptanceCoverage && testCase.acceptanceCoverage.scenarios.find(item => item.id === scope.scenario.id);
    return coverage && coverage.triggerStatus ? { kind: scope.scenario.trigger && scope.scenario.trigger.kind, status: coverage.triggerStatus, actionIds: coverage.triggerActionIds || [] } : undefined;
  }
  function coverageSummary() {
    const caseResults = data.cases.map(executionResult);
    const passedCases = caseResults.filter(result => result === 'PASS').length;
    const failedCases = caseResults.filter(result => result === 'FAIL').length;
    const blockedCases = caseResults.filter(result => result === 'BLOCKED').length;
    const original = data.cases.every(testCase => testCase.sessionResult || testCase.run) ? failedCases ? 'FAIL' : blockedCases ? 'BLOCKED' : 'PASS' : data.result;
    get('execution').replaceChildren(badge(original.toLowerCase(), '原始执行结果 ' + original),
      node('span', 'small muted', '用例 ' + passedCases + '/' + data.cases.length + ' 通过'),
      node('span', 'small muted', failedCases ? failedCases + ' 个失败' : blockedCases ? blockedCases + ' 个阻断' : '全部通过'));
    const verified = data.cases.map(testCase => testCase.verification).filter(Boolean), unknown = data.cases.length - verified.length;
    const results = data.cases.map(verificationState);
    const state = data.result === 'FAIL' || results.includes('fail') ? 'fail' : data.result === 'BLOCKED' || results.includes('blocked') ? 'blocked' : unknown ? 'unverified' : 'pass';
    const ranges = [...new Set(verified.map(item => item.scope === 'declared' ? '已声明验收项' : '已观测断言'))];
    const count = role => verified.reduce((sum, item) => ({ total: sum.total + item[role].total, passed: sum.passed + item[role].passed }), { total: 0, passed: 0 });
    const ui = count('ui'), support = count('support');
    get('coverage').replaceChildren(badge(state, '验收结论 ' + (state === 'unverified' ? '未核销' : state.toUpperCase())),
      node('span', 'small muted', unknown ? '结果范围未知 · ' + verified.length + '/' + data.cases.length + ' 用例提供核销结果' : '结果范围 · ' + ranges.join(' / ')),
      node('span', 'small muted', verified.length ? 'UI已核销 ' + ui.passed + '/' + ui.total : 'UI证据未核销'),
      node('span', 'small muted', verified.length ? '辅助事实 ' + support.passed + '/' + support.total : '辅助事实未声明'));
    if (unknown && verified.length) get('coverage').append(node('span', 'small muted', unknown + ' 个用例UI证据未核销'));
    const unfrozen = data.cases.filter(testCase => !testCase.acceptance).length;
    if (unfrozen) get('coverage').append(node('span', 'small muted', '未冻结验收要求：' + unfrozen + ' 个用例未声明 acceptance，总报告不签发 PASS'));
    const events = allEvents.flat(), assertions = events.filter(event => event.type === 'assert');
    const executed = assertions.filter(event => event.executed === true && status(event) !== 'not_run');
    get('counts').textContent = '已执行断言 ' + executed.length + '/' + assertions.length + ' · ' + executed.filter(event => status(event) === 'pass').length + ' 通过 · UI操作 ' + events.filter(isUiAction).length + ' · 辅助执行 ' + events.filter(event => event.type === 'action' && !isUiAction(event)).length + ' · 截图 ' + events.filter(event => event.type === 'screenshot').length;
    const links = Array.isArray(data.links) ? data.links : [], linkRoot = get('report-links');
    linkRoot.replaceChildren();
    let visibleLinks = 0;
    links.forEach(link => {
      if (!record(link) || typeof link.label !== 'string' || typeof link.url !== 'string'
        || !/^(https?:|file:|\.{0,2}\/)/i.test(link.url)) return;
      visibleLinks++;
      const label = /^来源报告\s+s_[a-z0-9]+$/i.test(link.label) ? '来源报告 ' + visibleLinks : link.label;
      const anchor = node('a', 'source-report-link', label);
      anchor.setAttribute('href', link.url); anchor.setAttribute('target', '_blank'); anchor.setAttribute('rel', 'noopener noreferrer');
      anchor.setAttribute('title', link.label);
      linkRoot.append(anchor);
    });
    linkRoot.hidden = !linkRoot.children.length;
    get('boundary').textContent = data.mocked ? 'Mock 已开启 · 不能作为真实后端落库依据' : data.result === 'FAIL' ? '报告未通过，失败步骤与断言保留在目录和检查结果中' : data.result === 'BLOCKED' ? '报告阻断 · 未执行或未绑定项保留在目录和检查结果中' : '';
    get('report-time').textContent = data.cases.map(testCase => testCase.run && testCase.run.startedAt).filter(Number.isFinite).sort((left, right) => left - right).map(time)[0] || '时间未记录';
  }
`;
