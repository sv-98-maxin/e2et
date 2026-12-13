import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { generateSessionReport } from '../session.js';
import { mergeReports } from '../merge.js';
import { freezeAcceptance, readAcceptanceInput } from '../acceptance.js';
import { appendTraceEvent, writeSessionEnd, writeSessionStart } from '../../daemon/trace.js';
import { traceDir, writeMeta } from '../../daemon/session-meta.js';
import { linkedPath } from '../../path-safety.js';
import type { ReportData } from '../../shared/report-model.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const context = { target_id: 'page', frame_id: 'main', loader_id: 'doc1', nav: 'n1', stable: true };

function acceptanceDocument(input: { ui?: boolean; support?: boolean; trigger?: unknown } = {}) {
  return {
    schemaVersion: 1,
    scenarios: [{
      id: 'flow', goal: '用户看到完成', trigger: input.trigger ?? { kind: 'ui', action: 'click' },
      source: { kind: 'user', text: '完成' }, preconditions: [],
      checks: [
        ...(input.ui === false ? [] : [{ id: 'done', role: 'ui', expectation: '页面显示完成' }]),
        ...(input.support ? [{ id: 'header', role: 'support', expectation: '响应头为 ok' }] : []),
      ],
    }],
  };
}

describe('Source / merge 报告完整性', () => {
  let home: string, previous: string | undefined;
  beforeEach(() => {
    previous = process.env.E2ET_HOME;
    home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'source-integrity-'));
    process.env.E2ET_HOME = home;
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  });

  function start(sid: string, document: unknown): void {
    const input = path.join(home, `${sid}-acceptance.json`);
    fs.writeFileSync(input, JSON.stringify(document));
    const frozen = freezeAcceptance(readAcceptanceInput(input), traceDir(sid))!;
    writeSessionStart({ session_id: sid, env: 'default', tool_version: 'test', acceptance_sha256: frozen.sha256, acceptance_frozen_at: frozen.frozenAt });
    appendTraceEvent(sid, { t: 'navigation', nav: 'n1', to: 'https://example.test/' });
  }

  function shot(sid: string, after: string, tag: string): string {
    const dir = path.join(home, 'workspace', 'screenshots');
    fs.mkdirSync(dir, { recursive: true });
    const image = path.join(dir, `${sid}_${tag}.png`);
    fs.writeFileSync(image, Buffer.from(PNG.split(',')[1]!, 'base64'));
    appendTraceEvent(sid, { t: 'screenshot', id: `${tag}-shot`, after, group: 'flow', path: image, context });
    return image;
  }

  function finish(sid: string, result: 'pass' | 'blocked' | 'fail' = 'pass'): ReportData {
    writeSessionEnd(sid, result);
    writeMeta({ id: sid, pid: 0, socket: '', started_at: 0, env: 'default', session_end: { result, ended_at: Date.now() } });
    const generated = generateSessionReport(process.env, sid);
    if (!generated.ok) throw new Error(generated.error.message);
    return JSON.parse(fs.readFileSync(generated.data.json, 'utf8'));
  }

  function apiSource(sid: string, request: Record<string, unknown>): ReportData {
    start(sid, acceptanceDocument({ trigger: { kind: 'api', method: 'POST', path: '/retry' } }));
    appendTraceEvent(sid, { t: 'request', id: 'r1', method: 'POST', url: 'https://example.test/retry', path: '/retry', nav: 'n1', call_index: 1,
      resource_type: 'Fetch', ts: 1, started: 1, finished: 2, status: 200, triggered_by: 'api', resp_headers: { 'content-type': 'application/json' }, ...request });
    appendTraceEvent(sid, { t: 'action', id: 'api', kind: 'execute', group: 'flow', ts: 1, ts_end: 2, result: { ok: true }, requests: ['r1'] });
    appendTraceEvent(sid, { t: 'action', id: 'page', kind: 'open', group: 'flow', ts: 3, ts_end: 4, result: { ok: true }, requests: [] });
    appendTraceEvent(sid, { t: 'assert', id: 'done', kind: 'text', group: 'flow', check_id: 'done', after: 'page', ts: 5,
      expect: { contains: '完成' }, actual: '完成', pass: true, executed: true, context });
    shot(sid, 'page', 'done');
    return finish(sid);
  }

  it('Mock 命中的 API 起点不核销，真实逐请求来源才通过', () => {
    expect(apiSource('s_0a0b0c0d', { mocked: false, mock_tracked: true }).result).toBe('PASS');
    const mocked = apiSource('s_1a1b1c1d', { mocked: true, mock_tracked: true });
    expect(mocked.result).toBe('BLOCKED');
    expect(mocked.cases[0]!.acceptanceCoverage!.result).toBe('UNVERIFIED');
    const unknown = apiSource('s_2a2b2c2d', { mocked: false });
    expect(unknown.result).toBe('BLOCKED');
    expect(unknown.cases[0]!.acceptanceCoverage!.result).toBe('UNVERIFIED');
  });

  it('204 header 辅助项按响应头通道取证，Source 与 merge 不索要虚构正文', () => {
    const sid = 's_05060708';
    start(sid, acceptanceDocument({ support: true }));
    appendTraceEvent(sid, { t: 'request', id: 'r1', method: 'POST', url: 'https://example.test/retry', path: '/retry', nav: 'n1', call_index: 1,
      resource_type: 'Fetch', ts: 1, started: 1, finished: 2, status: 204, triggered_by: 'a1', resp_headers: { 'x-result': 'ok' } });
    appendTraceEvent(sid, { t: 'action', id: 'a1', kind: 'click', group: 'flow', ts: 1, ts_end: 2, result: { ok: true }, requests: ['r1'] });
    appendTraceEvent(sid, { t: 'assert', id: 'header', kind: 'api', group: 'flow', check_id: 'header', after: 'a1', ts: 3,
      expect: { path: 'x-result', op: '==', value: 'ok', source: 'header' }, actual: 'ok', pass: true, executed: true,
      evidence: [{ req_id: 'r1', path: '/retry', header: 'x-result' }] });
    appendTraceEvent(sid, { t: 'assert', id: 'done', kind: 'text', group: 'flow', check_id: 'done', after: 'a1', ts: 4,
      expect: { contains: '完成' }, actual: '完成', pass: true, executed: true, context });
    shot(sid, 'a1', 'done');
    const data = finish(sid);
    expect(data.result).toBe('PASS');
    expect(data.cases[0]!.steps[0]!.status).toBe('pass');
    expect(data.cases[0]!.verification).toMatchObject({ result: 'PASS', ui: { total: 1, passed: 1 }, support: { total: 1, passed: 1 } });
    expect(mergeReports([sid], process.env, linkedPath).conclusion).toBe('PASS');

    appendTraceEvent(sid, { t: 'assert', id: 'body', kind: 'api', group: 'flow', check_id: 'header', after: 'a1', ts: 5,
      expect: { path: 'ok', op: '==', value: true }, actual: true, pass: true, executed: true, evidence: [{ req_id: 'r1' }] });
    writeSessionEnd(sid, 'pass');
    const missingBody = generateSessionReport(process.env, sid);
    expect(missingBody.ok).toBe(true); if (!missingBody.ok) throw new Error(missingBody.error.message);
    expect(missingBody.data.conclusion).toBe('BLOCKED');
  });

  it('组内 observation 读取失败时步骤标 BLOCKED，原 UI 断言保持 PASS', () => {
    const sid = 's_0e0f0a0b';
    start(sid, acceptanceDocument());
    appendTraceEvent(sid, { t: 'action', id: 'a1', kind: 'click', group: 'flow', ts: 1, ts_end: 2, result: { ok: true }, requests: [] });
    appendTraceEvent(sid, { t: 'observation', id: 'obs', ts: 3, after: 'a1', group: 'flow', source: { global: 'g' }, result: { ok: false, error: { code: 'READ', message: '读取失败' } } });
    appendTraceEvent(sid, { t: 'assert', id: 'done', kind: 'text', group: 'flow', check_id: 'done', after: 'a1', ts: 4,
      expect: { contains: '完成' }, actual: '完成', pass: true, executed: true, context });
    shot(sid, 'a1', 'done');
    const data = finish(sid, 'blocked');
    expect(data.cases[0]!.run!.status).toBe('FAIL');
    expect(data.cases[0]!.verification!.result).toBe('PASS');
    expect(data.cases[0]!.events!.find(event => event.id === 'done')!.status).toBe('pass');
    expect(data.cases[0]!.steps[0]!.status).toBe('blocked');
  });

  it('无 acceptance 时总报告 BLOCKED，原 run 和逐项 UI 证据仍保留 PASS', () => {
    const sid = 's_0c0d0e0f';
    writeSessionStart({ session_id: sid, env: 'default', tool_version: 'test' });
    appendTraceEvent(sid, { t: 'navigation', nav: 'n1', to: 'https://example.test/' });
    appendTraceEvent(sid, { t: 'action', id: 'a1', kind: 'click', group: 'flow', ts: 1, ts_end: 2, result: { ok: true }, requests: [] });
    appendTraceEvent(sid, { t: 'assert', id: 'done', kind: 'text', group: 'flow', after: 'a1', ts: 3, expect: { contains: '完成' }, actual: '完成', pass: true, executed: true, context });
    shot(sid, 'a1', 'done');
    const data = finish(sid);
    expect(data.result).toBe('BLOCKED');
    expect(data.cases[0]!.run!.status).toBe('PASS');
    expect(data.cases[0]!.verification).toMatchObject({ result: 'PASS', ui: { total: 1, passed: 1 } });
    expect(mergeReports([sid], process.env, linkedPath).conclusion).toBe('BLOCKED');
  });

  it('findings 和覆盖展示标题统一投影，canonical group 不变', () => {
    const sid = 's_0f1e2d3c';
    start(sid, acceptanceDocument());
    appendTraceEvent(sid, { t: 'action', id: 'a1', kind: 'click', group: 'flow', ts: 1, ts_end: 2, result: { ok: true }, requests: [] });
    appendTraceEvent(sid, { t: 'assert', id: 'done', kind: 'text', group: 'flow', check_id: 'done', after: 'a1', ts: 3, expect: { contains: '完成' }, actual: '完成', pass: true, executed: true, context });
    shot(sid, 'a1', 'done');
    writeSessionEnd(sid, 'pass');
    writeMeta({ id: sid, pid: 0, socket: '', started_at: 0, env: 'default', session_end: { result: 'pass', ended_at: Date.now() } });
    const titles = path.join(home, 'titles.json');
    fs.writeFileSync(titles, JSON.stringify({ flow: 'Authorization: Bearer title-secret' }));
    const generated = generateSessionReport(process.env, sid, { findings: 'Authorization: Bearer findings-secret', stepTitles: titles });
    expect(generated.ok).toBe(true); if (!generated.ok) throw new Error(generated.error.message);
    const json = fs.readFileSync(generated.data.json, 'utf8');
    const html = fs.readFileSync(generated.data.html, 'utf8');
    expect(json).not.toContain('findings-secret');
    expect(json).not.toContain('title-secret');
    expect(html).not.toContain('findings-secret');
    expect(html).not.toContain('title-secret');
    const data: ReportData = JSON.parse(json);
    expect(data.cases[0]!.steps[0]!.group).toBe('flow');
    const merged = mergeReports([sid], process.env, linkedPath);
    expect(fs.readFileSync(merged.json, 'utf8')).not.toContain('findings-secret');
    expect(fs.readFileSync(merged.html, 'utf8')).not.toContain('title-secret');
  });

  function mutateReport(sid: string, mutate: (data: any) => void): void {
    const file = path.join(traceDir(sid), 'report', 'report.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    mutate(data);
    fs.writeFileSync(file, JSON.stringify(data));
  }

  it('旧报告缺少后加的可选展示字段时仍可只读 merge，verification 按当前规则重算', () => {
    const sid = 's_0b1c2d3e';
    start(sid, acceptanceDocument({ support: true }));
    appendTraceEvent(sid, { t: 'request', id: 'r1', method: 'POST', url: 'https://example.test/retry', path: '/retry', nav: 'n1', call_index: 1,
      resource_type: 'Fetch', ts: 1, started: 1, finished: 2, status: 204, triggered_by: 'a1', mocked: false, mock_tracked: true,
      resp_headers: { 'x-result': 'ok' } });
    appendTraceEvent(sid, { t: 'action', id: 'a1', kind: 'click', group: 'flow', ts: 1, ts_end: 2, result: { ok: true }, requests: ['r1'] });
    appendTraceEvent(sid, { t: 'assert', id: 'header', kind: 'api', group: 'flow', check_id: 'header', after: 'a1', ts: 3,
      expect: { path: 'x-result', op: '==', value: 'ok', source: 'header' }, actual: 'ok', pass: true, executed: true,
      evidence: [{ req_id: 'r1', path: '/retry', header: 'x-result' }] });
    appendTraceEvent(sid, { t: 'assert', id: 'done', kind: 'text', group: 'flow', check_id: 'done', after: 'a1', ts: 4,
      expect: { contains: '完成' }, actual: '完成', pass: true, executed: true, context });
    shot(sid, 'a1', 'done');
    appendTraceEvent(sid, { t: 'action', id: 'a2', kind: 'execute', group: 'flow', observe: true, ts: 6, ts_end: 7, result: { ok: true }, requests: [] });
    expect(finish(sid).result).toBe('PASS');
    mutateReport(sid, report => {
      const testCase = report.cases[0];
      testCase.events = testCase.events.map((event: any) => { const { observe, ...rest } = event; return rest; });
      for (const step of testCase.steps) for (const api of step.apis ?? []) { delete api.mocked; delete api.mockTracked; }
      delete testCase.verification.checks;
      testCase.verification.missing = ['旧规则缺口文案'];
    });
    const merged = mergeReports([sid], process.env, linkedPath);
    const mergedData: ReportData = JSON.parse(fs.readFileSync(merged.json, 'utf8'));
    expect(mergedData.cases[0]!.result).toBe('PASS');
    expect(mergedData.cases[0]!.verification!.checks!.length).toBeGreaterThan(0);
  });

  it('旧假绿报告的 PASS 在 merge 中按当前规则重算为 BLOCKED，原始结果只记录不洗白', () => {
    const sid = 's_1c2d3e4f';
    start(sid, acceptanceDocument());
    appendTraceEvent(sid, { t: 'action', id: 'a1', kind: 'click', group: 'flow', ts: 1, ts_end: 2, result: { ok: true }, requests: [] });
    appendTraceEvent(sid, { t: 'action', id: 'a2', kind: 'execute', group: 'flow', observe: true, ts: 3, ts_end: 4, result: { ok: true }, requests: [] });
    appendTraceEvent(sid, { t: 'action', id: 'a3', kind: 'open', group: 'flow', ts: 5, ts_end: 6, result: { ok: true }, requests: [] });
    appendTraceEvent(sid, { t: 'assert', id: 'done', kind: 'text', group: 'flow', check_id: 'done', after: 'a3', ts: 7,
      expect: { contains: '完成' }, actual: '完成', pass: true, executed: true, context });
    shot(sid, 'a3', 'done');
    expect(finish(sid).result).toBe('BLOCKED');
    mutateReport(sid, report => {
      report.result = 'PASS'; report.conclusion = 'PASS';
      report.cases[0].result = 'PASS';
      report.cases[0].verification.result = 'PASS';
    });
    const merged = mergeReports([sid], process.env, linkedPath);
    const mergedData: any = JSON.parse(fs.readFileSync(merged.json, 'utf8'));
    expect(mergedData.result).toBe('BLOCKED');
    expect(mergedData.cases[0]!.result).toBe('BLOCKED');
    expect(mergedData.sources![0]!.source_result).toBe('PASS');
  });

  it('篡改事件原值仍拒绝 merge', () => {
    const sid = 's_2d3e4f5a';
    start(sid, acceptanceDocument());
    appendTraceEvent(sid, { t: 'action', id: 'a1', kind: 'click', group: 'flow', ts: 1, ts_end: 2, result: { ok: true }, requests: [] });
    appendTraceEvent(sid, { t: 'assert', id: 'done', kind: 'text', group: 'flow', check_id: 'done', after: 'a1', ts: 3,
      expect: { contains: '完成' }, actual: '完成', pass: true, executed: true, context });
    shot(sid, 'a1', 'done');
    expect(finish(sid).result).toBe('PASS');
    mutateReport(sid, report => {
      const event = report.cases[0].events.find((item: any) => item.id === 'done');
      event.actual = '被篡改';
    });
    expect(() => mergeReports([sid], process.env, linkedPath)).toThrow(/REPORT_STALE|不一致/);
  });

  it('嵌套实际值里的 observe 不在可选展示豁免范围，缺字段仍拒绝', () => {
    const sid = 's_3e4f5a6b';
    start(sid, acceptanceDocument());
    appendTraceEvent(sid, { t: 'action', id: 'a1', kind: 'click', group: 'flow', ts: 1, ts_end: 2, result: { ok: true }, requests: [] });
    appendTraceEvent(sid, { t: 'assert', id: 'done', kind: 'text', group: 'flow', check_id: 'done', after: 'a1', ts: 3,
      expect: { contains: '完成' }, actual: '完成', pass: true, executed: true, context });
    shot(sid, 'a1', 'done');
    appendTraceEvent(sid, { t: 'action', id: 'a2', kind: 'execute', group: 'flow', observe: true, ts: 5, ts_end: 6,
      result: { ok: true }, execute_result: { ok: true, observe: true } });
    expect(finish(sid).result).toBe('PASS');
    mutateReport(sid, report => {
      const event = report.cases[0].events.find((item: any) => item.id === 'a2');
      delete event.observe;
      delete event.actual.observe;
    });
    expect(() => mergeReports([sid], process.env, linkedPath)).toThrow(/REPORT_STALE|不一致/);
  });
});
