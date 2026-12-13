import { describe, expect, it, vi } from 'vitest';
import { runTest } from '../runner.js';
import { RequestTracker } from '../request-tracker.js';
import { IR_SCHEMA_VERSION } from '../shared/versions.js';
import type { AcceptanceSnapshot, ReportData } from '../shared/report-model.js';
import type { IRv2, Step } from '../types.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const context = { target_id: 'page', frame_id: 'main', loader_id: 'doc1', nav: 'n1', stable: true };

function document(checks: Array<{ id: string; role: 'ui' | 'support' }>): AcceptanceSnapshot {
  return {
    sha256: 'a'.repeat(64), frozenAt: 1,
    document: {
      schemaVersion: 1,
      scenarios: [{
        id: 'flow', goal: '两次检查', trigger: { kind: 'ui', action: 'click' }, source: { kind: 'user', text: '两次检查' }, preconditions: [],
        checks: checks.map(check => ({ ...check, expectation: '页面显示完成' })),
      }],
    },
  };
}

async function replay(checks: Step['checks'], acceptance?: AcceptanceSnapshot, options: { failCheckShot?: boolean } = {}): Promise<ReportData> {
  const text = { value: '完成' };
  const textLocator = { innerText: async () => text.value };
  const request = { id: 'r1', method: 'GET', url: 'https://example.test/ready', path: '/ready', nav: 'n1', call_index: 1, status: 200,
    body: '{"ready":true}', responseHeaders: { 'content-type': 'application/json' }, responseHeadersRedacted: [], actionId: 'run:s1' };
  const click = vi.fn(async () => {});
  const clickLocator = { click, elementHandle: async () => ({ boundingBox: async () => ({ x: 0, y: 0, width: 10, height: 10 }), evaluate: async () => true, dispose: async () => {} }) };
  const page: any = {
    locator: (selector: string) => selector === 'button' ? clickLocator : textLocator,
    mouse: { move: async () => {}, down: async () => {}, up: async () => {} },
    isClosed: () => false,
    setDefaultTimeout: vi.fn(),
    setDefaultNavigationTimeout: vi.fn(),
    screenshot: async () => {
      if (options.failCheckShot && text.value === '完成') throw new Error('本 check 截图失败');
      return Buffer.from(PNG.split(',')[1]!, 'base64');
    },
  };
  const browserContext: any = { newPage: async () => page, on: vi.fn(), off: vi.fn() };
  vi.spyOn(RequestTracker.prototype, 'start').mockResolvedValue(undefined);
  vi.spyOn(RequestTracker.prototype, 'attach').mockResolvedValue(undefined);
  vi.spyOn(RequestTracker.prototype, 'dispose').mockResolvedValue(undefined);
  vi.spyOn(RequestTracker.prototype, 'pageContext').mockResolvedValue({ ...context });
  vi.spyOn(RequestTracker.prototype, 'pageContexts').mockResolvedValue([{ ...context }]);
  vi.spyOn(RequestTracker.prototype, 'waitForComplete').mockImplementation(async () => { text.value = '接续完成'; return request; });
  vi.spyOn(RequestTracker.prototype, 'query').mockReturnValue(request);
  vi.spyOn(RequestTracker.prototype, 'requestsForAction').mockReturnValue([request]);
  const step: Step = {
    id: 's1', action: 'click', args: {}, intent: '点击进入完成页', locator: { css: 'button' }, trace_ref: 'a1',
    report_ref: { group: 'flow' }, checks,
  };
  const ir: IRv2 = {
    schema_version: IR_SCHEMA_VERSION, name: 'replay-integrity', url: 'https://example.test', env: 'default', covered_pages: [], steps: [step],
    provenance: { session_id: 'source', auth_source: 'imported', browser_source: 'managed', tool_version: 'test', generated_at: '2026-12-12T00:00:00Z', mocked: false },
  };
  let report: ReportData | undefined;
  await runTest(ir, {
    context: browserContext, cdpEndpoint: 'ws://unused', fixtureDir: '',
    run: { id: 'run', mode: 'replay', status: 'PASS', env: 'default', toolVersion: 'test' },
    ...(acceptance ? { acceptance } : {}),
    onReport: data => { report = data; },
  });
  if (!report) throw new Error('report missing');
  return report;
}

describe('Replay 逐项取证', () => {
  it('每个 UI check 完成即写断言并独立采样，再进入下一 check', async () => {
    const report = await replay([
      { assert: { text: { contains: '完成' } }, report_ref: { group: 'flow', check_id: 'first' } },
      { assert: { text: { contains: '完成' } }, report_ref: { group: 'flow', check_id: 'second' } },
    ], document([{ id: 'first', role: 'ui' }, { id: 'second', role: 'ui' }]));
    const events = report.cases[0]!.events!;
    const first = events.find(event => event.type === 'assert' && event.checkId === 'first')!;
    const second = events.find(event => event.type === 'assert' && event.checkId === 'second')!;
    const shots = events.filter(event => event.type === 'screenshot');
    const firstShot = shots.find(event => event.sequence > first.sequence && event.sequence < second.sequence);
    const secondShot = shots.find(event => event.sequence > second.sequence);
    expect(firstShot).toBeDefined();
    expect(secondShot).toBeDefined();
    const coverage = report.cases[0]!.acceptanceCoverage!;
    const firstCoverage = coverage.scenarios[0]!.checks[0]!;
    const secondCoverage = coverage.scenarios[0]!.checks[1]!;
    expect(firstCoverage.status).toBe('pass');
    expect(secondCoverage.status).toBe('pass');
    expect(firstCoverage.imageIds).toHaveLength(1);
    expect(secondCoverage.imageIds!.length).toBeGreaterThanOrEqual(1);
    expect(report.result).toBe('PASS');
    expect(report.cases[0]!.verification!.ui).toEqual({ total: 2, passed: 2 });
  });

  it('无 acceptance 时总报告 BLOCKED，但执行 run 和 UI 观察证据保留 PASS', async () => {
    const report = await replay([{ assert: { text: { contains: '完成' } } }]);
    expect(report.result).toBe('BLOCKED');
    expect(report.cases[0]!.run!.status).toBe('PASS');
    expect(report.cases[0]!.verification).toMatchObject({ result: 'PASS', ui: { total: 1, passed: 1 } });
  });

  it('本 check 截图失败时，后续 support 等待后的 step 末图不得回填核销', async () => {
    const report = await replay([
      { assert: { text: { contains: '完成' } }, report_ref: { group: 'flow', check_id: 'recover' } },
      { assert: { api: { path: '/ready', nav: 1, call_index: 1 }, expect: [{ path: 'ready', op: 'eq', value: true }] }, report_ref: { group: 'flow', check_id: 'ready' } },
    ], document([{ id: 'recover', role: 'ui' }, { id: 'ready', role: 'support' }]), { failCheckShot: true });
    const events = report.cases[0]!.events!;
    expect(events.find(event => event.type === 'assert' && event.checkId === 'recover')!.actual).toBe('完成');
    expect(report.result).toBe('BLOCKED');
    expect(report.cases[0]!.verification!.ui).toEqual({ total: 1, passed: 0 });
    expect(report.cases[0]!.verification!.support).toEqual({ total: 1, passed: 1 });
    expect(report.cases[0]!.images!.some(image => image.phase === 'completion')).toBe(true);
  });
});
