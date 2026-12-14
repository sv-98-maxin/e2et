/** 检查证据视图片段不能单独执行；依赖 core / views / steps，按 views → steps → details → diagnoses → evidence → actions 拼接。 */
export const reportClientDetails = String.raw`
  function renderEvidence(entry, tab) {
    const event = entry.event, plan = entry.plan, state = entryState(entry), scope = entry.scope;
    const title = plan ? plan.title || plan.expectation : event ? assertionTitle(event) : scope.name;
    const stateLabel = (state === 'pass' ? '✓ ' : ['fail', 'error'].includes(state) ? '✗ ' : '! ') + states[state];
    const badgeClass = state === 'pass' ? 'pass' : state === 'fail' || state === 'error' ? 'fail' : 'warn';
    const context = [node('p', 'evidence-scope', scopeLabel(scope)), node('span', 'evidence-badge ' + badgeClass, stateLabel), node('h3', '', title)];
    if (plan && plan.method) context.push(node('p', 'evidence-sub', plan.method));
    if (entry.coverage && entry.coverage.missing) entry.coverage.missing.forEach(missing => context.push(node('p', 'check-missing', missing)));
    const trigger = triggerContext(scope); if (trigger) context.push(trigger);
    const method = node('details', 'check-method');
    method.append(node('summary', '', '怎么验的'));
    if (plan) method.append(node('p', '', plan.method ? '验法说明 · ' + plan.method : '未提供验法说明'));
    method.append(node('p', '', entry.events.length ? '实际检查 · ' + checkMethod(entry) : '未执行或未绑定')); context.push(method);
    if (plan) {
      const expected = node('details', 'check-expectation');
      expected.append(node('summary', '', '完整验收预期'), node('p', '', plan.expectation)); context.push(expected);
    }
    if (entry.events.length) {
      const text = evidenceMarkdown(entry), copyTarget = node('pre', 'raw-json copy-fallback', text); copyTarget.hidden = true;
      const copyButton = button('复制为 Markdown', event => copy(text, event.currentTarget, copyTarget), 'quiet-button evidence-copy');
      context.push(copyButton, copyTarget);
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
    if (tab === 'image') { renderEvidenceImage(entry); const timeline = renderStepTimeline(entry); if (timeline) root.append(timeline); return; }
    if (tab === 'api') renderRequestResponse(entry, root);
    if (!entry.events.length) { root.append(node('p', 'empty', '未执行或未绑定；没有实测值，也没有可归属的截图。')); return; }
    entry.events.forEach((event, index) => {
      const container = node('article', 'evidence-check'), facts = node('dl', 'facts');
      container.dataset.eventId = event.id; container.dataset.state = status(event);
      container.append(node('h3', '', String(index + 1).padStart(2, '0') + ' · ' + checkSubject(event)), badge(status(event)));
      if (tab === 'compare') { const comparison = renderValueComparison(event); if (comparison) container.append(comparison); }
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
    if (tab === 'compare') { const timeline = renderStepTimeline(entry); if (timeline) root.append(timeline); }
    if (entryRole(entry) === 'support' || tab === 'api') renderSourceActions(entry, root, true);
  }
  function renderEmptyEvidence() {
    selectedEvidence = undefined; selectedCheck = undefined;
    get('evidence-tabs').hidden = true;
    get('evidence-context').replaceChildren(node('h3', '', '选择一项验收结果'), node('p', 'evidence-sub', '点击验收清单中的任意一项，查看详情。'));
    const panel = get('evidence-panel'); panel.setAttribute('aria-labelledby', 'evidence-context');
    panel.replaceChildren(node('p', 'empty', '当前没有选中的验收项。'));
    if (selectedScope) { const diagnoses = get('diagnoses'); diagnoses.replaceChildren(); diagnoses.hidden = true; }
    else renderDiagnoses(data.cases[currentCase]);
    showWorkspacePanel('checks');
  }
  function renderStepTimeline(entry) {
    const ids = new Set(entry.events.map(event => event.id)), end = Math.max(...entry.events.map(event => event.sequence));
    const steps = entry.scope.events.filter(event => ids.has(event.id) || ['action', 'error'].includes(event.type) && event.sequence <= end);
    if (!steps.length) return undefined;
    const section = node('div', 'step-timeline');
    section.append(node('div', 'step-timeline-heading', '执行步骤'));
    steps.forEach(step => {
      const item = node('div', 'step-timeline-item');
      const dotClass = status(step) === 'pass' ? 'pass' : status(step) === 'fail' || status(step) === 'error' ? 'fail' : 'warn';
      const dot = node('span', 'step-timeline-dot ' + dotClass);
      const name = node('span', 'step-timeline-name' + (dotClass === 'fail' ? ' fail' : ''), stepTitle(step));
      const time = node('span', 'step-timeline-time', duration(step));
      item.append(dot, name, time);
      section.append(item);
    });
    return section;
  }
  function renderValueComparison(event) {
    const values = comparisonValues(event);
    if (values.expected === undefined || !values.present) return undefined;
    const expected = comparisonText(values.expected), actual = comparisonText(values.actual), wrap = node('section', 'comparison');
    const blocks = node('div', 'value-compare'), expectedBlock = node('div', 'value-block expected'), actualBlock = node('div', 'value-block actual ' + status(event));
    expectedBlock.append(node('div', 'value-block-label', '期望'), node('div', 'value-block-value', expected));
    actualBlock.append(node('div', 'value-block-label', '实测'), node('div', 'value-block-value', actual)); blocks.append(expectedBlock, actualBlock); wrap.append(blocks);
    const spec = assertionSpec(event), equality = ['==', 'eq', 'equals'].includes(spec.op) || has(spec, 'equals') || ['style', 'field', 'field_value'].includes(event.kind);
    if (status(event) === 'fail' && equality && expected !== actual && expected.length < 120 && actual.length < 120) {
      const parts = diffParts(expected, actual), diff = node('div', 'value-diff');
      diff.append(node('span', '', parts.prefix), node('del', '', parts.removed || '∅'), node('ins', '', parts.added || '∅'), node('span', '', parts.suffix)); wrap.append(diff);
    }
    return wrap;
  }
`;
