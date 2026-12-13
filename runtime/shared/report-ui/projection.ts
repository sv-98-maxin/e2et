/**
 * 报告页纯计算投影片段：不操作 DOM，也不能单独执行；core / views 在原位置嵌入，
 * 共用同一 IIFE 作用域。片段自身带起始换行、不带结尾换行，拼回时用 slice(1) 去掉起始换行。
 */
export const reportCaseStatsProjection = String.raw`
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
  }`;
export const reportCaseResultCountsProjection = String.raw`
    const caseResults = data.cases.map(executionResult);
    const passedCases = caseResults.filter(result => result === 'PASS').length;
    const failedCases = caseResults.filter(result => result === 'FAIL').length;
    const blockedCases = caseResults.filter(result => result === 'BLOCKED').length;
    const original = data.cases.every(testCase => testCase.sessionResult || testCase.run) ? failedCases ? 'FAIL' : blockedCases ? 'BLOCKED' : 'PASS' : data.result;`;
export const reportCoverageTallyProjection = String.raw`
    const verified = data.cases.map(testCase => testCase.verification).filter(Boolean), unknown = data.cases.length - verified.length;
    const results = data.cases.map(verificationState);
    const state = data.result === 'FAIL' || results.includes('fail') ? 'fail' : data.result === 'BLOCKED' || results.includes('blocked') ? 'blocked' : unknown ? 'unverified' : 'pass';
    const ranges = [...new Set(verified.map(item => item.scope === 'declared' ? '已声明验收项' : '已观测断言'))];
    const count = role => verified.reduce((sum, item) => ({ total: sum.total + item[role].total, passed: sum.passed + item[role].passed }), { total: 0, passed: 0 });
    const ui = count('ui'), support = count('support');`;
export const reportStepEventProjection = String.raw`
  function stepEvents(scope) { return scope.events.filter(event => event.type !== 'assert'); }
  function stepChecks(scope, actionId) { return scope.events.filter(event => event.type === 'assert' && event.actionId === actionId); }`;
