import { describe, expect, it } from 'vitest';
import { computeAcceptanceCoverage } from '../shared/acceptance.js';
import { reportVerification } from '../shared/acceptance.js';
import { buildSourceFacts } from '../report/source-facts.js';
import { projectReportFacts } from '../shared/report-finalize.js';
import { assertionImages } from '../shared/report-verification.js';
import type { ReportData, ReportEvent, ReportImage } from '../shared/report-model.js';
import { renderDom } from './helpers/report-dom.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const context = { target_id: 'page', frame_id: 'main', loader_id: 'doc1', nav: 'n1', stable: true };

function acceptance(checks: Array<{ id: string; role: 'ui' | 'support' }>, trigger: unknown = { kind: 'ui', action: 'click' }) {
  return {
    schemaVersion: 1 as const,
    scenarios: [{
      id: 'flow', goal: '完成', trigger, source: { kind: 'user' as const, text: '完成' }, preconditions: [], checks: checks.map(check => ({ ...check, expectation: '完成' })),
    }],
  };
}

function clickAssertion(id: string, sequence: number, actionId: string, checkId?: string): ReportEvent {
  return {
    id, sequence, type: 'assert', kind: 'text', actionId, group: 'flow', ...(checkId ? { checkId } : {}),
    status: 'pass', executed: true, actual: '完成', actualStatus: 'present', context,
  };
}

function screenshot(sequence: number, actionId: string): { event: ReportEvent; image: ReportImage } {
  return {
    event: { id: `shot${sequence}`, sequence, type: 'screenshot', kind: 'screenshot', actionId, group: 'flow', status: 'pass', context },
    image: { id: `shot${sequence}:image`, eventId: `shot${sequence}`, actionId, sequence, src: PNG, phase: 'after_checks' },
  };
}

describe('报告核销完整性反例', () => {
  it('两个不同 UI 检查共用同一末图时，只归最近检查', () => {
    const doc = acceptance([{ id: 'first', role: 'ui' }, { id: 'second', role: 'ui' }]);
    const shot = screenshot(4, 'a1');
    const events: ReportEvent[] = [
      { id: 'a1', actionId: 'a1', sequence: 1, type: 'action', kind: 'click', group: 'flow', status: 'pass', executed: true },
      clickAssertion('as1', 2, 'a1', 'first'),
      clickAssertion('as2', 3, 'a1', 'second'),
      shot.event,
    ];
    const result = computeAcceptanceCoverage(doc, events, [shot.image]);
    expect(result.scenarios[0]!.checks[0]!.status).toBe('unverified');
    expect(result.scenarios[0]!.checks[1]!.status).toBe('pass');
  });

  it('同一 declared check 的连续断言仍共用本 check 的后置图', () => {
    const doc = acceptance([{ id: 'done', role: 'ui' }]);
    const shot = screenshot(4, 'a1');
    const events: ReportEvent[] = [
      { id: 'a1', actionId: 'a1', sequence: 1, type: 'action', kind: 'click', group: 'flow', status: 'pass', executed: true },
      clickAssertion('as1', 2, 'a1', 'done'),
      clickAssertion('as2', 3, 'a1', 'done'),
      shot.event,
    ];
    const result = computeAcceptanceCoverage(doc, events, [shot.image]);
    expect(result.scenarios[0]!.checks[0]!.status).toBe('pass');
    expect(result.scenarios[0]!.checks[0]!.imageIds).toEqual([shot.image.id]);
  });

  it('observed 逐项核销带 role/status/eventIds/imageIds，脚本绑定不借 UI 动作', () => {
    const shot = screenshot(3, 'a1');
    const events: ReportEvent[] = [
      { id: 'a1', actionId: 'a1', sequence: 1, type: 'action', kind: 'click', group: 'flow', status: 'pass', executed: true },
      clickAssertion('as1', 2, 'a1'),
      shot.event,
      { id: 'a2', actionId: 'a2', sequence: 4, type: 'action', kind: 'execute', group: 'flow', status: 'pass', executed: true },
      clickAssertion('as2', 5, 'a2'),
      { id: 'as3', sequence: 6, type: 'assert', kind: 'api', actionId: 'a2', group: 'flow', status: 'pass', executed: true, actual: 0, actualStatus: 'present' },
    ];
    const verification = reportVerification({ events, images: [shot.image] });
    expect(verification.checks?.map(check => ({ role: check.role, status: check.status, imageIds: check.imageIds, eventIds: check.eventIds }))).toEqual([
      { role: 'ui', status: 'pass', imageIds: [shot.image.id], eventIds: ['as1'] },
      { role: 'ui', status: 'unverified', imageIds: undefined, eventIds: ['as2'] },
      { role: 'support', status: 'pass', imageIds: undefined, eventIds: ['as3'] },
    ]);
    expect(verification.ui).toEqual({ total: 2, passed: 1 });
    expect(verification.support).toEqual({ total: 1, passed: 1 });
  });

  it('support 的 0/false/null 有效，缺失/截断/失败/未执行参与核销', () => {
    const doc = acceptance([{ id: 'done', role: 'ui' }, { id: 'fact', role: 'support' }]);
    const shot = screenshot(3, 'a1');
    const base: ReportEvent[] = [
      { id: 'a1', actionId: 'a1', sequence: 1, type: 'action', kind: 'click', group: 'flow', status: 'pass', executed: true },
      clickAssertion('as1', 2, 'a1', 'done'),
      shot.event,
    ];
    const support = (patch: Partial<ReportEvent>): ReportEvent => ({ id: 'fact', actionId: 'a1', sequence: 4, type: 'assert', kind: 'data', group: 'flow', checkId: 'fact', status: 'pass', executed: true, ...patch });
    for (const actual of [0, false, null, '']) {
      const result = computeAcceptanceCoverage(doc, [...base, support({ actual, actualStatus: 'present' })], [shot.image]);
      expect(result.scenarios[0]!.checks[1]!.status).toBe('pass');
      expect(reportVerification({ events: [...base, support({ actual, actualStatus: 'present' })], images: [shot.image] }).support.passed).toBe(1);
    }
    for (const patch of [
      { actual: undefined, actualStatus: 'missing' as const },
      { actual: undefined, actualStatus: 'not_collected' as const },
      { actual: '残片', actualStatus: 'present' as const, truncated: true },
    ]) {
      const result = computeAcceptanceCoverage(doc, [...base, support(patch)], [shot.image]);
      expect(result.scenarios[0]!.checks[1]!.status).toBe('unverified');
      const observed = reportVerification({ events: [...base, support(patch)], images: [shot.image] });
      expect(observed.support.passed).toBe(0);
      expect(observed.result).toBe('BLOCKED');
    }
    const failed = computeAcceptanceCoverage(doc, [...base, support({ status: 'fail', actual: false, actualStatus: 'present' })], [shot.image]);
    expect(failed.result).toBe('FAIL');
    expect(reportVerification({ events: [...base, support({ status: 'fail', actual: false, actualStatus: 'present' })], images: [shot.image] }).result).toBe('FAIL');
    const notRun = reportVerification({ events: [...base, support({ status: 'not_run', executed: false, actualStatus: 'not_collected' })], images: [shot.image] });
    expect(notRun.support.passed).toBe(0);
    expect(notRun.result).toBe('BLOCKED');
  });

  it('triggerStatus 只统计被 UI 检查验证过的前置触发', () => {
    const doc = acceptance([{ id: 'done', role: 'ui' }]);
    const shot = screenshot(4, 'a1');
    const late: ReportEvent[] = [
      clickAssertion('as1', 1, 'a1', 'done'),
      { id: 'a1', actionId: 'a1', sequence: 2, type: 'action', kind: 'click', group: 'flow', status: 'pass', executed: true, startedAt: 3, endedAt: 4 },
      shot.event,
    ];
    expect(computeAcceptanceCoverage(doc, late, [shot.image]).scenarios[0]!.triggerStatus).toBe('unverified');
    const early: ReportEvent[] = [
      { id: 'a1', actionId: 'a1', sequence: 1, type: 'action', kind: 'click', group: 'flow', status: 'pass', executed: true, startedAt: 1, endedAt: 2 },
      clickAssertion('as1', 2, 'a1', 'done'),
      shot.event,
    ];
    expect(computeAcceptanceCoverage(doc, early, [shot.image]).scenarios[0]!.triggerStatus).toBe('pass');
  });

  it('API 起点必须有逐请求 mock 来源，Mock 命中或来源缺失不核销真实 API', () => {
    const doc = acceptance([{ id: 'done', role: 'ui' }], { kind: 'api', method: 'POST', path: '/retry' });
    const shot = screenshot(5, 'page');
    const run = (request: Record<string, unknown>) => computeAcceptanceCoverage(doc, [
      { id: 'api', actionId: 'api', sequence: 1, type: 'action', kind: 'execute', group: 'flow', status: 'pass', executed: true },
      { id: 'r1', sequence: 2, type: 'observation', kind: 'request', actionId: 'api', group: 'flow', status: 'pass', startedAt: 1, endedAt: 2,
        actual: { method: 'POST', path: '/retry', status: 200, triggered_by: 'api', finished: 2, ...request } },
      { id: 'page', actionId: 'page', sequence: 3, type: 'action', kind: 'open', group: 'flow', status: 'pass', executed: true },
      clickAssertion('as1', 4, 'page', 'done'),
      shot.event,
    ] as ReportEvent[], [shot.image]);
    expect(run({ mocked: false, mock_tracked: true }).result).toBe('PASS');
    expect(run({ mocked: true, mock_tracked: true }).result).toBe('UNVERIFIED');
    expect(run({ mocked: false }).result).toBe('UNVERIFIED');
  });

  it('observed 已核销 UI 项在 HTML 展示角色和主图', () => {
    const data: ReportData = {
      report_schema_version: 2, title: 'observed', url: '', env: 'default', result: 'BLOCKED', summary: '', sessionId: 's_1', toolVersion: 'test', mocked: false,
      cases: [{
        id: 'TC', name: 'observed', result: 'BLOCKED',
        steps: [{ index: 1, group: 'flow', action: 'flow', status: 'pass', observation: '', duration: '1s', eventIds: ['a1', 'as1', 'shot'] }],
        events: [
          { id: 'a1', actionId: 'a1', sequence: 1, type: 'action', kind: 'click', group: 'flow', status: 'pass', executed: true },
          clickAssertion('as1', 2, 'a1'),
          { id: 'shot', sequence: 3, type: 'screenshot', kind: 'screenshot', actionId: 'a1', group: 'flow', status: 'pass', context },
        ],
        images: [{ id: 'shot:image', eventId: 'shot', actionId: 'a1', sequence: 3, src: PNG, phase: 'after_checks' }],
        verification: { result: 'PASS', scope: 'observed', ui: { total: 1, passed: 1 }, support: { total: 0, passed: 0 }, missing: [], triggers: [],
          checks: [{ id: 'as1', role: 'ui', status: 'pass', eventIds: ['as1'], imageIds: ['shot:image'] }] },
      }],
    };
    const dom = renderDom(data);
    const row = dom.el('checks').querySelectorAll('.check')[0]!;
    row.click();
    dom.el('evidence-image').click();
    expect(row.dataset.role).toBe('ui');
    expect(row.dataset.state).toBe('pass');
    expect(row.textContent).not.toContain('UI证据未核销');
    expect(dom.el('evidence-panel').querySelectorAll('img').length).toBe(1);
    expect(dom.el('evidence-panel').textContent).not.toContain('没有关联到核销截图');
  });

  it('安全投影保留 imageId 和 HTML 的 irRef.stepId', () => {
    const stepId = 'step.token=identity';
    const imageId = `run:${stepId}:image`;
    const data: ReportData = {
      report_schema_version: 2, title: 'identity', url: '', env: 'default', result: 'BLOCKED', summary: '', sessionId: 'run', toolVersion: 'test', mocked: false,
      cases: [{
        id: 'TC', name: 'identity', result: 'BLOCKED', steps: [], images: [{ id: imageId, eventId: 'shot', sequence: 2, src: PNG }],
        events: [
          { id: 'assert', sequence: 1, type: 'assert', kind: 'text', status: 'pass', executed: true, actual: '完成',
            evidence: { irRef: { irSha256: 'a'.repeat(64), stepId, checkIndex: 0, entryIndex: 0 } } },
          { id: 'shot', sequence: 2, type: 'screenshot', kind: 'screenshot', status: 'pass', imageId },
        ],
      }],
    };
    const projected = projectReportFacts(data);
    const dom = renderDom(projected);
    expect(projected.cases[0]!.events![1]!.imageId).toBe(imageId);
    expect((dom.payload.cases[0]!.events![0]!.evidence as any).irRef.stepId).toBe(stepId);
  });

  it('observe 意图保留到报告事件', () => {
    const trace = [
      { t: 'session', session_id: 'source', env: 'default', tool_version: 'test' },
      { t: 'action', id: 'a1', kind: 'execute', observe: true, group: 'flow', args: { expression: 'document.title' }, result: { ok: true }, execute_result: '标题' },
      { t: 'session_end', result: 'pass' },
    ].map(event => JSON.stringify(event)).join('\n');
    const facts = buildSourceFacts('source', trace, () => undefined);
    expect(facts.events.find(event => event.type === 'action')?.observe).toBe(true);
  });

  it('不同 group 与子文档的 UI 断言互不抢图', () => {
    const child = { ...context, frame_id: 'child', loader_id: 'doc2' };
    const events: ReportEvent[] = [
      { id: 'a1', actionId: 'a1', sequence: 1, type: 'action', kind: 'click', group: 'main', status: 'pass', executed: true },
      { ...clickAssertion('main-assert', 2, 'a1', 'main-check'), group: 'main' },
      { ...clickAssertion('child-assert', 3, 'a1', 'child-check'), group: 'child', context: child },
      { id: 'main-shot', sequence: 4, type: 'screenshot', kind: 'screenshot', actionId: 'a1', group: 'main', status: 'pass', context },
      { id: 'child-shot', sequence: 5, type: 'screenshot', kind: 'screenshot', actionId: 'a1', group: 'child', status: 'pass', context: child },
    ];
    const images: ReportImage[] = [
      { id: 'main-image', eventId: 'main-shot', actionId: 'a1', sequence: 4, src: PNG },
      { id: 'child-image', eventId: 'child-shot', actionId: 'a1', sequence: 5, src: PNG },
    ];
    expect(assertionImages(events[1]!, events, images).map(image => image.id)).toEqual(['main-image']);
    expect(assertionImages(events[2]!, events, images).map(image => image.id)).toEqual(['child-image']);
  });

  it('安全投影保留原始执行状态与录制来源 ID', () => {
    const data: ReportData = {
      report_schema_version: 2, title: 'projection', url: '', env: 'default', result: 'BLOCKED', summary: '', sessionId: 'run', toolVersion: 'test', mocked: false,
      cases: [{
        id: 'TC', name: 'projection', result: 'BLOCKED', sessionResult: 'FAIL', steps: [],
        run: { id: 'run', mode: 'replay', status: 'FAIL', env: 'default', toolVersion: 'test' },
        recording: { session_id: 's_9e5bc442', auth_source: 'imported', browser_source: 'managed' },
      }],
    };
    const dom = renderDom(projectReportFacts(data));
    expect(dom.payload.cases[0]!.sessionResult).toBe('FAIL');
    expect(dom.payload.cases[0]!.recording!.session_id).toBe('s_9e5bc442');
    expect(dom.el('execution').textContent).toContain('原始执行结果 FAIL');
  });
});
