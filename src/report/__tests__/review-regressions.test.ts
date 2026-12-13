import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { computeAcceptanceCoverage, parseAcceptance, reportVerification } from '../../shared/acceptance.js';
import { finalizeReport } from '../../shared/report-finalize.js';
import type { ReportData, ReportEvent, ReportImage } from '../../shared/report-model.js';
import { IR_SCHEMA_VERSION } from '../../shared/versions.js';
import { buildReport } from '../../../runtime/report.js';
import { runTest } from '../../../runtime/runner.js';
import { RequestTracker } from '../../../runtime/request-tracker.js';
import type { IRv2, Step } from '../../../runtime/types.js';
import { IRv2Schema } from '../../ir/schema.js';
import { freezeAcceptance, readAcceptanceInput } from '../acceptance.js';
import { appendTraceEvent, writeSessionEnd, writeSessionStart } from '../../daemon/trace.js';
import { traceDir, writeMeta } from '../../daemon/session-meta.js';
import { generateSessionReport } from '../session.js';
import { mergeReports } from '../merge.js';
import { linkedPath } from '../../path-safety.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const context = { target_id: 'page', frame_id: 'main', loader_id: 'document', nav: 'n1' };
function facts(kind = 'open', id = 'action') {
  const events: ReportEvent[] = [
    { id, actionId: id, sequence: 0, type: 'action', kind, group: 'task', status: 'pass', executed: true },
    { id: 'assert', actionId: id, sequence: 1, type: 'assert', kind: 'text', group: 'task', status: 'pass', executed: true, actual: '完成', actualStatus: 'present', context },
    { id: 'shot', actionId: id, sequence: 2, type: 'screenshot', kind: 'screenshot', group: 'task', status: 'pass', context },
  ];
  const images: ReportImage[] = [{ id: `${id}:image`, eventId: 'shot', actionId: id, sequence: 2, src: PNG, phase: 'after_checks' }];
  return { events, images };
}
function document(action = 'open') {
  return { schemaVersion: 1 as const, scenarios: [{ id: 'task', goal: '页面显示完成', trigger: { kind: 'ui' as const, action },
    source: { kind: 'user' as const, text: '页面完成' }, preconditions: [], checks: [{ id: 'done', role: 'ui' as const, expectation: '显示完成' }] }] };
}
describe('正式 review 的独立证据反例', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it('前面夹一个UI点击不能给后来的脚本检查冒充UI路径', () => {
    const data = facts('execute', 'script'); data.events[1]!.checkId = 'done';
    data.events.unshift({ id: 'click', actionId: 'click', sequence: -1, group: 'task', type: 'action', kind: 'click', status: 'pass', executed: true });
    expect(computeAcceptanceCoverage(document('click'), data.events, data.images).result).toBe('UNVERIFIED');
  });
  it('无 plan 也不允许另一文档的自动旧图核成已观察 UI PASS', () => {
    const data = facts();
    data.events[2] = { ...data.events[2], sequence: 0 };
    data.images[0] = { ...data.images[0], sequence: 0, phase: 'after_action' };
    data.events[1] = { ...data.events[1], context: { ...context, loader_id: 'new-document', nav: 'n2' } };
    expect(reportVerification(data).result).toBe('BLOCKED');
    expect(reportVerification(data).ui.passed).toBe(0);
  });
  it.each(['double_click', 'back', 'category'])('现有 %s 动作可声明、可核销，不当辅助执行', action => {
    const data = facts(action); data.events[1]!.checkId = 'done';
    const doc = document(action);
    expect(parseAcceptance(doc).ok).toBe(true);
    expect(computeAcceptanceCoverage(doc, data.events, data.images).result).toBe('PASS');
    expect(reportVerification(data).result).toBe('PASS');
  });
  it.each([
    { action: 'click' as const, args: { clicks: 2 }, result: 'BLOCKED', singleCalls: 1, downs: [] },
    { action: 'double_click' as const, args: {}, result: 'PASS', singleCalls: 0, downs: [1, 2] },
    { action: 'click' as const, args: {}, result: 'BLOCKED', singleCalls: 1, downs: [] },
  ])('N1：实际回放 $action $args 不能把单击核成双击', async ({ action, args, result, singleCalls, downs }) => {
    let selected = '未选中';
    const click = vi.fn(async () => { selected = '已选中'; });
    const mouseDown: number[] = [];
    const handle = { click: vi.fn(async () => {}), boundingBox: async () => ({ x: 0, y: 0, width: 100, height: 30 }), evaluate: async () => true, dispose: async () => {} };
    const locator = { click, elementHandle: async () => handle };
    const page: any = {
      locator: (selector: string) => selector === 'button' ? locator : { innerText: async () => selected },
      mouse: { move: async () => {}, down: async (options: { clickCount: number }) => { mouseDown.push(options.clickCount); }, up: async () => { selected = '已选中'; } },
      isClosed: () => false, setDefaultTimeout: vi.fn(), setDefaultNavigationTimeout: vi.fn(),
      screenshot: async () => Buffer.from(PNG.split(',')[1]!, 'base64'),
    };
    const browserContext: any = { newPage: async () => page, on: vi.fn(), off: vi.fn() };
    vi.spyOn(RequestTracker.prototype, 'start').mockResolvedValue(undefined);
    vi.spyOn(RequestTracker.prototype, 'attach').mockResolvedValue(undefined);
    vi.spyOn(RequestTracker.prototype, 'dispose').mockResolvedValue(undefined);
    vi.spyOn(RequestTracker.prototype, 'pageContext').mockResolvedValue({ ...context });
    vi.spyOn(RequestTracker.prototype, 'pageContexts').mockResolvedValue([{ ...context }]);
    const step: Step = { id: 's1', action, args, intent: '双击选中', locator: { css: 'button' }, trace_ref: 'a1', report_ref: { group: 'task' },
      checks: [{ assert: { text: { contains: '已选中' } }, report_ref: { group: 'task', check_id: 'done' } }] };
    const ir: IRv2 = { schema_version: IR_SCHEMA_VERSION, name: 'double-proof', url: 'https://example.test', env: 'default', covered_pages: [], steps: [step],
      provenance: { session_id: 'source', auth_source: 'imported', browser_source: 'managed', tool_version: 'test', generated_at: '2026-12-11T00:00:00Z', mocked: false } };
    expect(IRv2Schema.safeParse(ir).success).toBe(true);
    let report: ReportData | undefined;
    await runTest(ir, { context: browserContext, cdpEndpoint: 'ws://unused', fixtureDir: '',
      run: { id: 'run', mode: 'replay', status: 'PASS', env: 'default', toolVersion: 'test' },
      acceptance: { document: document('double_click'), sha256: 'a'.repeat(64), frozenAt: 1 }, onReport: data => { report = data; } });
    expect(click).toHaveBeenCalledTimes(singleCalls);
    expect(mouseDown).toEqual(downs);
    expect(report!.cases[0]!.events!.find(event => event.type === 'action')).toMatchObject({ kind: action, executed: true, status: 'pass' });
    expect(report!.cases[0]!.events!.find(event => event.type === 'assert')).toMatchObject({ actual: '已选中', status: 'pass' });
    expect(report!.result).toBe(result);
    expect(report!.cases[0]!.verification!.ui.passed).toBe(result === 'PASS' ? 1 : 0);
  });
  it('iframe 只用该子文档的截图身份核销，外壳稳定不代表子页稳定', () => {
    const data = facts(); data.events[1]!.checkId = 'done';
    data.events[1]!.context = { ...context, frame_id: 'child', loader_id: 'child1' };
    data.events[2]!.contexts = [context, { ...context, frame_id: 'child', loader_id: 'child1' }];
    expect(computeAcceptanceCoverage(document(), data.events, data.images).result).toBe('PASS');
    data.events[2]!.contexts[1]!.loader_id = 'child2';
    expect(computeAcceptanceCoverage(document(), data.events, data.images).result).toBe('UNVERIFIED');
  });
  it.each(['step', 'step.token=identity'])('Replay %s 先绑定 irRef 再核销，投影不改新截图或触发身份', stepId => {
    const step: Step = { id: stepId, action: 'open', intent: '打开完成页', value: { literal: 'https://example.test' }, trace_ref: 'a1', report_ref: { group: 'task' }, checks: [{ assert: { text: { contains: '完成' } } }] };
    const ir: IRv2 = { schema_version: IR_SCHEMA_VERSION, name: 'review', url: 'https://example.test', env: 'default', covered_pages: [], steps: [step],
      provenance: { session_id: 's_12345678', auth_source: 'imported', browser_source: 'managed', tool_version: 'test', generated_at: '2026-12-11T00:00:00Z', mocked: false } };
    const data = facts('open', `run:${stepId}`);
    data.events[1]!.evidence = { irRef: { irSha256: createHash('sha256').update(JSON.stringify(ir, null, 2)).digest('hex'), stepId, checkIndex: 0, entryIndex: 0 } };
    const doc = document(); Object.assign(doc.scenarios[0]!.checks[0]!, { irRef: (data.events[1]!.evidence as any).irRef });
    const acceptance = { document: doc, sha256: 'a'.repeat(64), frozenAt: 1 };
    const run = { id: 'run', mode: 'replay' as const, status: 'PASS' as const, env: 'default', toolVersion: 'test' };
    const report = buildReport(ir, [{ step, status: 'pass', durationMs: 1, assertions: [{ pass: true }], captures: [], apis: [], ...data, screenshot: PNG }], { run, acceptance, images: data.images });
    expect(report.result).toBe('PASS');
    expect(report.cases[0]!.acceptanceCoverage!.scenarios[0]!.checks[0]!.imageIds).toEqual([data.images[0]!.id]);
    expect(report.cases[0]!.verification!.triggers[0]!.actionIds).toEqual([`run:${stepId}`]);
    const final = finalizeReport({ run, acceptance, status: 'passed', exitCode: 0, tests: [{ id: 'test', name: 'review', status: 'passed', report }] });
    expect(final.result).toBe('PASS');
  });
});

describe('204 API 起点不要求虚构响应正文', () => {
  let home: string, previous: string | undefined;
  beforeEach(() => { previous = process.env.E2ET_HOME; home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'review-api204-')); process.env.E2ET_HOME = home; });
  afterEach(() => { if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous; fs.rmSync(home, { recursive: true, force: true }); });
  it('Source 与 merge 都以真实204起点和完整UI通过，字段引用仍要求自己的正文', () => {
    const sid = 's_12131415', doc = document() as any; doc.scenarios[0].trigger = { kind: 'api', method: 'POST', path: '/retry' };
    const file = path.join(home, 'acceptance.json'); fs.writeFileSync(file, JSON.stringify(doc));
    const frozen = freezeAcceptance(readAcceptanceInput(file), traceDir(sid))!;
    writeSessionStart({ session_id: sid, env: 'default', tool_version: 'test', acceptance_sha256: frozen.sha256, acceptance_frozen_at: frozen.frozenAt });
    appendTraceEvent(sid, { t: 'request', id: 'r1', method: 'POST', url: 'https://example.test/retry', path: '/retry', resource_type: 'Fetch', nav: 'n1', call_index: 1, ts: 1, finished: 2, status: 204, triggered_by: 'api', mocked: false, mock_tracked: true, resp_headers: {} });
    appendTraceEvent(sid, { t: 'action', id: 'api', kind: 'execute', group: 'task', ts: 1, ts_end: 2, result: { ok: true }, requests: ['r1'] });
    appendTraceEvent(sid, { t: 'action', id: 'page', kind: 'open', group: 'task', ts: 3, ts_end: 4, result: { ok: true }, requests: [] });
    appendTraceEvent(sid, { t: 'assert', id: 'done', kind: 'text', group: 'task', check_id: 'done', after: 'page', ts: 5, actual: '完成', expect: { contains: '完成' }, pass: true, executed: true, context });
    const dir = path.join(home, 'workspace/screenshots'); fs.mkdirSync(dir, { recursive: true }); const image = path.join(dir, `${sid}_done.png`); fs.writeFileSync(image, Buffer.from(PNG.split(',')[1]!, 'base64'));
    appendTraceEvent(sid, { t: 'screenshot', id: 'shot', after: 'page', group: 'task', ts: 6, path: image, context });
    writeSessionEnd(sid, 'pass'); writeMeta({ id: sid, pid: 0, socket: '', started_at: 0, env: 'default', session_end: { result: 'pass', ended_at: Date.now() } });
    const source = generateSessionReport(process.env, sid); expect(source.ok).toBe(true); if (!source.ok) throw Error(source.error.message);
    expect(source.data.conclusion).toBe('PASS');
    expect(mergeReports([sid], process.env, linkedPath).conclusion).toBe('PASS');
    appendTraceEvent(sid, { t: 'assert', id: 'field-reference', kind: 'api', group: 'task', after: 'page', ts: 7,
      expect: { path: 'ready', op: '==', value: true }, actual: true, pass: true, executed: true, evidence: [{ req_id: 'r1' }] });
    writeSessionEnd(sid, 'pass');
    const fieldReference = generateSessionReport(process.env, sid);
    expect(fieldReference.ok).toBe(true); if (!fieldReference.ok) throw Error(fieldReference.error.message);
    expect(fieldReference.data.conclusion).toBe('BLOCKED');
  });
});
