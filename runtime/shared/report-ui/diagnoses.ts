/** 不能单独执行；依赖 core 的 DOM helper 和 views 的 valueNode，位于 actions 之前。 */
export const reportClientDiagnoses = String.raw`
  function renderDiagnoses(testCase, selected) {
    const root = get('diagnoses'), ids = selected ? new Set(selected.events.map(event => event.id)) : undefined;
    const diagnoses = (testCase.failure_diagnoses || []).filter(diagnosis => !ids || !diagnosis.failure_event_id || ids.has(diagnosis.failure_event_id));
    root.replaceChildren(); root.hidden = diagnoses.length === 0;
    if (!diagnoses.length) return;
    root.append(node('h2', '', '为什么失败'));
    const labels = { located: '已定位', insufficient_evidence: '证据不足', not_reproduced: '未复现', blocked: '诊断受阻' };
    diagnoses.forEach(diagnosis => {
      const card = node('article', 'diagnosis');
      const head = node('div', 'diagnosis-head');
      head.append(node('strong', '', diagnosis.origin === 'reproduction' && diagnosis.status === 'located' ? '复现中定位；原失败待确认' : labels[diagnosis.status] || diagnosis.status));
      head.append(node('span', 'small muted', '原测试结果 ' + testCase.result + ' · ' + (diagnosis.failure_event_id || '案例阻断')));
      card.append(head);
      if (diagnosis.root_cause) card.append(node('p', 'diagnosis-cause', diagnosis.root_cause));
      card.append(node('p', '', '建议：' + diagnosis.recommendation));
      (diagnosis.missing_facts || []).forEach(missing => card.append(node('p', 'muted', '缺少：' + missing)));
      const evidence = node('details', 'diagnosis-evidence'), summary = node('summary');
      summary.textContent = '查看依据与来源 · ' + diagnosis.evidence.length + ' 项'; evidence.append(summary);
      diagnosis.evidence.forEach(item => {
        const entry = node('div', 'diagnosis-fact');
        entry.append(node('strong', '', (item.source === 'original' ? '原测试' : '独立复现') + ' · ' + item.run_id));
        if (item.note) entry.append(node('p', '', item.note));
        if (item.file) entry.append(node('code', '', item.file + ':' + item.line + (item.column !== undefined ? ':' + item.column : '')));
        if (item.event_id || item.evidence_id) entry.append(node('code', '', item.event_id || item.evidence_id));
        if (has(item, 'facts')) entry.append(valueNode(item.facts, true));
        evidence.append(entry);
      });
      card.append(evidence); root.append(card);
    });
  }
`;
