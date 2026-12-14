/** 验收数据投影片段：不能单独执行；core / views 在原位置嵌入，共用同一 IIFE，不操作 DOM。 */
export const reportApiRelations = String.raw`
  function apisForEvent(caseIndex, event) {
    const testCase = data.cases[caseIndex], steps = testCase.steps.concat(testCase.appendix || []);
    const step = steps.find(item => (item.eventIds || []).includes(event.id))
      || (event.actionId ? steps.find(item => (item.actionIds || []).includes(event.actionId) || (item.eventIds || []).includes(event.actionId)) : undefined);
    const apis = step ? step.apis || (step.api ? [step.api] : []) : [];
    if (event.type !== 'assert' && event.type !== 'capture') return apis;
    const references = (Array.isArray(event.evidence) ? event.evidence : [event.evidence]).concat(record(event.valueSource).from);
    return apis.filter(api => references.some(reference => {
      const evidence = record(reference);
      if (typeof evidence.req_id === 'string') return evidence.req_id === api.reqId;
      const req = record(evidence.req);
      const nav = typeof req.nav === 'number' && Number.isInteger(req.nav) && req.nav >= 0 ? 'n' + req.nav : req.nav;
      return typeof req.path === 'string' && typeof nav === 'string' && Number.isInteger(req.call_index)
        && req.path === api.path && nav === api.nav && req.call_index === api.callIndex;
    }));
  }
`;
export const reportImageRelations = String.raw`
  function imageCandidates(caseIndex, event) {
    if (status(event) === 'not_run') return [];
    const testCase = data.cases[caseIndex], images = testCase.images || [];
    const step = testCase.steps.concat(testCase.appendix || []).find(item => (item.eventIds || []).includes(event.id))
      || (event.actionId ? testCase.steps.concat(testCase.appendix || []).find(item => (item.actionIds || []).includes(event.actionId)) : undefined);
    const preferred = event.type !== 'action' && step && (step.eventIds || []).slice().reverse().find(id => images.some(image => image.eventId === id));
    const actionId = event.type === 'action' ? event.actionId || event.id : event.actionId;
    const direct = images.filter(image => image.eventId === event.id);
    const associated = actionId ? images.filter(image => image.actionId === actionId) : [];
    const candidates = event.type === 'action' ? Array.from(new Set(direct.concat(associated))) : direct.length ? direct : associated;
    const explicit = candidates.filter(image => image.phase !== 'after_action' && image.phase !== 'completion');
    return (explicit.length ? explicit : candidates).sort((left, right) => {
      if (preferred) {
        if (left.eventId === preferred) return -1;
        if (right.eventId === preferred) return 1;
      }
      return (event.type === 'action' ? Number(right.phase === 'after_action') - Number(left.phase === 'after_action') : 0) || left.sequence - right.sequence;
    });
  }
`;
export const reportAssertionProjection = String.raw`
  const operatorLabels = { contains: '包含', equals: '等于', eq: '等于', ne: '不等于', gt: '大于', lt: '小于', '==': '等于', '!=': '不等于', '>': '大于', '<': '小于', '>=': '不小于', '<=': '不大于', exists: '存在', absent: '不存在', visible: '元素可见' };
  const elementPropertyLabels = { count: '页面元素数量', text: '页面元素文本', 'image.complete': '图片加载状态', 'image.naturalWidth': '图片原始宽度', 'image.naturalHeight': '图片原始高度', overflowX: '横向溢出状态' };
  const stylePropertyLabels = { 'white-space': '换行方式', display: '显示方式', color: '文字颜色', 'background-color': '背景颜色', 'font-size': '文字大小', 'font-weight': '文字粗细' };
  const styleValueMeanings = {
    'white-space': {
      'pre-wrap': { title: '文字保留换行', expected: '保留换行并自动换行', actual: '已保留换行并自动换行' },
      'pre-line': { title: '文字合并多余空格', expected: '保留换行并合并多余空格', actual: '已保留换行并合并多余空格' },
      normal: { title: '文字按普通规则换行', expected: '按普通文本规则换行', actual: '已按普通文本规则换行' },
      nowrap: { title: '文字不自动换行', expected: '不自动换行', actual: '未自动换行' },
    },
  };
  function elementPropertyLabel(property) {
    return elementPropertyLabels[property]
      || (property && property.startsWith('rect.') ? '元素布局'
        : property && property.startsWith('scroll') ? '元素滚动尺寸'
          : property && property.startsWith('client') ? '元素可视尺寸'
            : '页面元素属性');
  }
  function assertionSpec(event) {
    const expect = record(event.expect), nested = record(expect[event.kind]);
    return Object.keys(nested).length ? nested : expect;
  }
  function styleRawValue(event) {
    const expect = assertionSpec(event);
    return has(expect, 'equals') ? expect.equals : has(event, 'resolvedExpected') ? event.resolvedExpected : undefined;
  }
  function styleMeaning(event, value) {
    const property = String(assertionSpec(event).property || '');
    return typeof value === 'string' ? record(styleValueMeanings[property])[value] : undefined;
  }
  function consoleCheck(event) { return record(assertionSpec(event).check); }
  function consoleExpectation(event) {
    const check = consoleCheck(event);
    if (check.noError === true) return { condition: '无错误日志', value: undefined };
    const count = Number.isInteger(check.count) ? '出现 ' + check.count + ' 次' : '次数未记录';
    return { condition: (check.level || 'error') + ' 级记录', value: (check.contains ? '含「' + check.contains + '」' : '任意内容') + count };
  }
  function assertionCondition(event) {
    if (event.kind === 'console') return consoleExpectation(event).condition;
    if (event.kind === 'style' && styleMeaning(event, styleRawValue(event))) return '符合';
    const condition = assertionSpec(event);
    if (condition.op) return operatorLabels[condition.op] || condition.op;
    if (['field', 'field_value'].includes(event.kind)) return '等于';
    for (const key of ['contains', 'equals', 'state', 'count', 'check', 'matches']) {
      if (has(condition, key)) return operatorLabels[key] || operatorLabels[condition[key]] || key;
    }
    return ({ nav: '包含', url: '包含', visible: '元素可见', absent: '元素不可见', exists: '元素存在' })[event.kind] || '检查';
  }
  function assertionValue(event) {
    if (event.kind === 'console') return consoleExpectation(event).value;
    if (event.kind === 'style') {
      const raw = styleRawValue(event), meaning = styleMeaning(event, raw);
      return meaning ? meaning.expected : raw;
    }
    const resolved = event.resolvedExpected;
    if (['api', 'request', 'element'].includes(event.kind)) return resolved !== undefined ? resolved : assertionSpec(event).value;
    if (resolved !== undefined && (resolved === null || typeof resolved !== 'object')) return resolved;
    const expect = assertionSpec(event);
    for (const key of ['contains', 'equals', 'value']) {
      if (has(expect, key)) {
        const value = expect[key];
        return value !== null && typeof value === 'object' ? (has(value, 'literal') ? value.literal : undefined) : value;
      }
    }
    return typeof event.expect === 'string' ? event.expect : undefined;
  }
  function assertionTitle(event) {
    const raw = assertionValue(event), value = raw !== null && typeof raw === 'object' ? JSON.stringify(raw) : raw;
    if (event.kind === 'text') return '文本' + assertionCondition(event) + (value === undefined ? '' : '「' + value + '」');
    if (event.kind === 'console') return 'console 日志' + (value === undefined ? '' : ' · ' + value);
    if (event.kind === 'api') {
      const path = assertionSpec(event).path;
      return '接口字段' + (path ? '「' + path + '」' : '') + assertionCondition(event) + (value === undefined ? '' : '「' + value + '」');
    }
    if (event.kind === 'data') {
      const path = assertionSpec(event).path;
      return '页面数据' + (path ? '「' + path + '」' : '') + assertionCondition(event) + (value === undefined ? '' : '「' + value + '」');
    }
    if (['field', 'field_value'].includes(event.kind)) return '字段「' + (assertionSpec(event).label || '未记录') + '」等于' + (value === undefined ? '未求值' : '「' + value + '」');
    if (['table_row', 'table-row'].includes(event.kind)) return '表格行包含' + (value === undefined ? '未记录' : '「' + value + '」');
    if (event.kind === 'nav' || event.kind === 'url') return '页面地址' + assertionCondition(event) + (value === undefined ? '' : '「' + value + '」');
    if (event.kind === 'state') return '元素状态' + assertionCondition(event) + (value === undefined ? '' : '「' + value + '」');
    if (event.kind === 'style') {
      const meaning = styleMeaning(event, styleRawValue(event));
      if (meaning) return meaning.title;
      const property = String(assertionSpec(event).property || '');
      return '页面样式' + (property ? '「' + (stylePropertyLabels[property] || property) + '」' : '') + assertionCondition(event) + (value === undefined ? '' : '「' + value + '」');
    }
    if (event.kind === 'element') {
      const property = String(assertionSpec(event).property || '');
      return elementPropertyLabel(property) + assertionCondition(event) + (value === undefined ? '' : '「' + value + '」');
    }
    return assertionCondition(event) + (value === undefined ? '' : '「' + value + '」');
  }
  function assertionActual(event) {
    const empty = status(event) === 'not_run' ? '未执行' : ({ missing: '缺失', unavailable: '不可用', not_collected: '未采集' })[event.actualStatus];
    if (empty || !has(event, 'actual')) return { present: false, empty: empty || '未采集' };
    const raw = event.actual;
    if (event.kind === 'data' && has(raw, 'present')) {
      return raw.present === true && has(raw, 'value') ? { present: true, value: raw.value } : { present: false, empty: raw.present === false ? '缺失' : '未采集' };
    }
    if (['field', 'field_value'].includes(event.kind)) {
      if (raw && raw.found === false) return { present: false, empty: '缺失' };
      if (has(raw, 'value')) return { present: true, value: raw.value };
    }
    return { present: true, value: raw };
  }
  function actualSummary(event) {
    const observed = assertionActual(event);
    if (!observed.present) return undefined;
    const actual = record(observed.value);
    if (event.kind === 'console') {
      if (typeof actual.actual === 'string' && actual.actual) return actual.actual;
      const logs = Array.isArray(actual.logs) ? actual.logs : [];
      if (logs.length) return logs.length + ' 条匹配';
      return undefined;
    }
    if (event.kind === 'visible' || event.kind === 'absent' || event.kind === 'exists') {
      if (typeof observed.value === 'string') return observed.value;
      if (actual.resolved === false || actual.exists === false) return '未找到元素';
      return Number.isInteger(actual.matches) ? '找到 ' + actual.matches + ' 个元素' : actual.exists === true ? '已找到元素' : undefined;
    }
    if (event.kind === 'text' && typeof event.actual === 'string') {
      const expected = assertionValue(event);
      if (typeof expected === 'string' && event.actual.includes(expected)) return '含「' + expected + '」';
      const text = event.actual.replace(/\s+/g, ' ').trim();
      return text.length > 60 ? text.slice(0, 60) + '…' : text;
    }
    if (event.kind === 'state') {
      const labels = { visible: ['可见', '不可见'], enabled: ['可操作', '不可操作'], checked: ['已勾选', '未勾选'], exists: ['存在', '不存在'] };
      for (const key of Object.keys(labels)) if (has(actual, key)) return labels[key][actual[key] ? 0 : 1];
      return undefined;
    }
    if (event.kind === 'element') {
      if (assertionSpec(event).property === 'count' && Number.isInteger(actual.matches)) return '找到 ' + actual.matches + ' 个元素';
      const values = Array.isArray(actual.values) ? actual.values : [];
      if (values.length) {
        return values.map(value => typeof value === 'string' ? value : JSON.stringify(value)).join(' / ');
      }
      return undefined;
    }
    if (event.kind === 'style') {
      const values = Array.isArray(actual.values) ? actual.values : [];
      const meaning = styleMeaning(event, values[0]);
      if (meaning && values.every(value => value === values[0])) return meaning.actual;
      if (values.length) return '实际值为「' + values.map(String).join(' / ') + '」';
      return undefined;
    }
    if (['table_row', 'table-row'].includes(event.kind)) {
      const matched = actual.matched_rows ?? actual.matched, total = actual.total_rows ?? actual.total;
      if (Number.isInteger(matched)) return '匹配 ' + matched + ' 行' + (Number.isInteger(total) ? ' / 共 ' + total + ' 行' : '');
    }
    return undefined;
  }
  function targetOf(event) {
    const target = record(event.target);
    return record(target.within ?? target.target ?? event.target);
  }
  function targetSummary(event) {
    if (event.kind === 'console') return 'console 日志';
    const target = targetOf(event), spec = assertionSpec(event), locator = record(spec.locator);
    const selector = target.selector || target.css || target.label || target.text || target.name
      || locator.selector || locator.css || locator.label || locator.text || locator.name
      || String(spec.within || '').replace(/^css=/, '') || undefined;
    const matches = Array.isArray(target.candidates) && target.candidates.length ? target.candidates[0].matches : undefined;
    const bits = [];
    if (selector) bits.push(selector);
    if (matches !== undefined) bits.push(matches + ' 个匹配');
    if (target.visible !== undefined) bits.push(target.visible ? '可见' : '不可见');
    return bits.join(' · ') || '目标未记录';
  }
  function whitespaceNote(value) {
    if (typeof value !== 'string') return '';
    const leading = (value.match(/^\s*/) || [''])[0].length, trailing = (value.match(/\s*$/) || [''])[0].length;
    return leading || trailing ? '首尾空白：前 ' + leading + ' / 后 ' + trailing + ' 个字符' : '';
  }`;
export const reportCheckContextProjection = String.raw`
  function actionForEvent(scope, event) {
    const actionId = event && (event.type === 'action' ? event.id : event.actionId);
    return actionId ? allEvents[scope.caseIndex].find(item => item.type === 'action' && (item.id === actionId || item.actionId === actionId)) : undefined;
  }
  function checkContext(scope, event) {
    const action = actionForEvent(scope, event);
    if (action && action.intent) return actionTitle(action);
    return '页面检查';
  }`;
export const reportEntriesProjection = String.raw`
  function caseEntries(caseIndex) {
    const entries = [], seen = new Set();
    caseScopes[caseIndex].forEach(scope => {
      const handled = new Set();
      if (scope.scenario) scope.scenario.checks.forEach(plan => {
        const events = boundEvents(scope.caseIndex, scope.scenario, plan);
        events.forEach(event => handled.add(event.id));
        entries.push({ scope, plan, coverage: checkCoverage(scope.caseIndex, scope.scenario, plan), event: events.find(event => ['fail', 'error'].includes(status(event))) || events[events.length - 1], events });
        events.forEach(event => seen.add(event.id));
      });
      scope.events.filter(event => event.type === 'assert' && !handled.has(event.id) && !seen.has(event.id)).forEach(event => {
        const coverage = verificationCheck(scope.caseIndex, event);
        const events = coverage ? scope.events.filter(item => item.type === 'assert' && coverage.eventIds.includes(item.id) && !handled.has(item.id) && !seen.has(item.id)) : [event];
        events.forEach(item => seen.add(item.id));
        entries.push({ scope, plan: undefined, coverage, event: events.find(item => ['fail', 'error'].includes(status(item))) || events[events.length - 1], events });
      });
    });
    return entries;
  }
  function entryRole(entry) { return entry.coverage && entry.coverage.role || entry.plan && entry.plan.role; }
  function entryState(entry) {
    const coverage = entry.coverage, original = planState(entry.events);
    if (coverage && ['fail', 'error'].includes(coverage.status)) return coverage.status;
    if (original === 'fail') return 'fail';
    if (!entry.plan) return coverage ? coverage.status === 'not_run' ? 'unverified' : coverage.status : entry.event ? status(entry.event) : 'unverified';
    if (!coverage || !entryRole(entry) || coverage.status === 'unbound' || coverage.missing && coverage.missing.length) return 'unverified';
    if (entryRole(entry) === 'ui' && !data.cases[entry.scope.caseIndex].verification) return 'unverified';
    return coverage.status;
  }
  function entryIsApi(entry) { return entry.events.some(event => event.kind === 'api' || event.kind === 'request'); }
  const supportCheckLabels = { request: '请求', api: '响应', data: '数据', console: '日志' };
  function supportCheckLabel(events) {
    const labels = new Set(events.map(event => supportCheckLabels[event.kind]));
    if (labels.size === 1) return labels.values().next().value;
  }
  function checkSubject(event) {
    const expect = assertionSpec(event);
    if (event.kind === 'api' || event.kind === 'request') return expect.path || expect.header || '接口字段';
    if (event.kind === 'data') {
      const source = record(expect.source);
      return source.global || (source.local_storage ? 'localStorage ' + source.local_storage + (source.path ? '.' + source.path : '') : '页面数据');
    }
    if (['field', 'field_value'].includes(event.kind)) return expect.label || '字段';
    if (event.kind === 'element') return expect.property || '元素属性';
    if (event.kind === 'style') return stylePropertyLabels[expect.property] || expect.property || '页面样式';
    return ({ text: '页面文本', console: 'Console', table_row: '表格行', url: '页面地址', nav: '页面地址' })[event.kind] || event.kind;
  }
  function checkMethod(entry) {
    const types = { api: '接口断言', request: '请求断言', data: '页面数据断言', text: '文本断言', field: '字段断言', field_value: '字段断言', style: '样式断言', element: '元素断言', console: '日志断言', table_row: '表格断言', url: '地址断言', nav: '地址断言' };
    return [...new Set(entry.events.map(event => {
      const expect = assertionSpec(event), req = record(expect.req);
      const apis = apisForEvent(entry.scope.caseIndex, event);
      const object = apis.length ? apis.map(apiLabel).join(' / ') : req.path || (event.kind === 'console' ? expect.scope || 'session' : checkSubject(event));
      return (types[event.kind] || event.kind) + ' · ' + object;
    }))].join('；');
  }`;

/** 布局数据投影片段不能单独执行；依赖 core / checks，在 views 前部拼接，不操作 DOM。 */
export const reportLayoutProjection = String.raw`
  function entryKey(entry) {
    return JSON.stringify([entry.scope.caseIndex, scopes.indexOf(entry.scope), entry.plan && entry.plan.id, entry.event && entry.event.id]);
  }
  function checkBucket(entry) {
    const state = entryState(entry);
    return state === 'pass' ? 'pass' : ['fail', 'error'].includes(state) ? 'fail' : 'warn';
  }
  function entryMatches(entry) {
    if (statFilter !== 'all' && checkBucket(entry) !== statFilter) return false;
    if (!checkQuery) return true;
    const title = entry.plan ? entry.plan.title || entry.plan.expectation : assertionTitle(entry.event);
    return [title, entry.scope.name, entry.plan && entry.plan.method, checkMethod(entry), JSON.stringify(entry.events.map(event => event.actual))]
      .filter(Boolean).join(' ').toLowerCase().includes(checkQuery);
  }
  function comparisonValues(event) {
    const expected = event.kind === 'style' ? styleRawValue(event) : assertionValue(event), observed = assertionActual(event);
    let actual = observed.value;
    if (['style', 'element'].includes(event.kind)) {
      const value = record(actual);
      if (event.kind === 'element' && assertionSpec(event).property === 'count' && Number.isInteger(value.matches)) actual = value.matches;
      else if (Array.isArray(value.values) && value.values.length === 1) actual = value.values[0];
    }
    return { expected, actual, present: observed.present };
  }
  function comparisonText(value) { return JSON.stringify(value) ?? '未记录'; }
  function diffParts(expected, actual) {
    const expectedChars = Array.from(expected), actualChars = Array.from(actual);
    let start = 0, expectedEnd = expectedChars.length, actualEnd = actualChars.length;
    while (start < expectedEnd && start < actualEnd && expectedChars[start] === actualChars[start]) start++;
    while (expectedEnd > start && actualEnd > start && expectedChars[expectedEnd - 1] === actualChars[actualEnd - 1]) { expectedEnd--; actualEnd--; }
    return { prefix: expectedChars.slice(0, start).join(''), removed: expectedChars.slice(start, expectedEnd).join(''),
      added: actualChars.slice(start, actualEnd).join(''), suffix: expectedChars.slice(expectedEnd).join('') };
  }
  function evidenceMarkdown(entry) {
    const title = entry.plan ? entry.plan.title || entry.plan.expectation : assertionTitle(entry.event);
    const lines = ['- 检查：' + title, '- 结果：' + states[entryState(entry)], '- 场景：' + entry.scope.name];
    entry.events.forEach(event => {
      const values = comparisonValues(event);
      lines.push('- 断言 ' + event.id + '：' + states[status(event)],
        '  - 期望：' + comparisonText(values.expected), '  - 实测：' + (values.present ? comparisonText(values.actual) : assertionActual(event).empty || '未记录'));
    });
    return lines.join('\n');
  }
`;
