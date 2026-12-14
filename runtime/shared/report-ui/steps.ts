/** 执行步骤视图片段不能单独执行；依赖 core / views，按 views → steps → details → diagnoses → evidence → actions 拼接。 */
export const reportClientSteps = String.raw`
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
`;
