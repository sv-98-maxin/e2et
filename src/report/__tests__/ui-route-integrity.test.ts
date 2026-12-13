import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { generateSessionReport } from '../session.js';
import { freezeAcceptance, readAcceptanceInput } from '../acceptance.js';
import { appendTraceEvent, writeSessionEnd, writeSessionStart } from '../../daemon/trace.js';
import { traceDir, writeMeta } from '../../daemon/session-meta.js';
import type { ReportData } from '../../shared/report-model.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const context = { target_id: 'page', frame_id: 'main', loader_id: 'doc1', nav: 'n1', stable: true };

function document(trigger: unknown = { kind: 'ui', action: 'click' }) {
  return {
    schemaVersion: 1,
    scenarios: [{ id: 'flow', goal: '完成', trigger, source: { kind: 'user', text: '完成' }, preconditions: [],
      checks: [{ id: 'done', role: 'ui', expectation: '页面显示完成' }, { id: 'diag', role: 'support', expectation: '诊断原值为 true' }] }],
  };
}

describe('UI/API 起点跨脚本链段', () => {
  let home: string, previous: string | undefined;
  beforeEach(() => {
    previous = process.env.E2ET_HOME;
    home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ui-route-'));
    process.env.E2ET_HOME = home;
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  });

  function start(sid: string, input: unknown): void {
    const file = path.join(home, `${sid}-acceptance.json`);
    fs.writeFileSync(file, JSON.stringify(input));
    const frozen = freezeAcceptance(readAcceptanceInput(file), traceDir(sid))!;
    writeSessionStart({ session_id: sid, env: 'default', tool_version: 'test', acceptance_sha256: frozen.sha256, acceptance_frozen_at: frozen.frozenAt });
    appendTraceEvent(sid, { t: 'navigation', nav: 'n1', to: 'https://example.test/' });
  }
  function shot(sid: string, after: string): void {
    const dir = path.join(home, 'workspace', 'screenshots');
    fs.mkdirSync(dir, { recursive: true });
    const image = path.join(dir, `${sid}_done.png`);
    fs.writeFileSync(image, Buffer.from(PNG.split(',')[1]!, 'base64'));
    appendTraceEvent(sid, { t: 'screenshot', id: 'done-shot', after, group: 'flow', path: image, context });
  }
  function finish(sid: string): ReportData {
    writeSessionEnd(sid, 'pass');
    writeMeta({ id: sid, pid: 0, socket: '', started_at: 0, env: 'default', session_end: { result: 'pass', ended_at: Date.now() } });
    const generated = generateSessionReport(process.env, sid);
    if (!generated.ok) throw new Error(generated.error.message);
    return JSON.parse(fs.readFileSync(generated.data.json, 'utf8'));
  }
  function diagnosis(sid: string, actionId: string): void {
    appendTraceEvent(sid, { t: 'action', id: actionId, kind: 'execute', group: 'flow', observe: true, ts: 5, ts_end: 6,
      args: { expression: 'fetch("/retry",{method:"POST"})' }, result: { ok: true }, execute_result: { ready: true } });
    appendTraceEvent(sid, { t: 'assert', id: 'diag', after: actionId, group: 'flow', check_id: 'diag', kind: 'data', ts: 7,
      expect: { source: { global: 'ready' }, equals: true }, actual: { present: true, value: true }, pass: true, executed: true });
  }
  function uiAfter(sid: string, actionId: string): void {
    appendTraceEvent(sid, { t: 'assert', id: 'ui', after: actionId, group: 'flow', check_id: 'done', kind: 'text', ts: 9,
      expect: { contains: '完成' }, actual: '完成', pass: true, executed: true, context });
    shot(sid, actionId);
  }

  it('旧 click 之后后台脚本再 open，不借旧按钮起点核销', () => {
    const sid = 's_0a1b2c3d';
    start(sid, document());
    appendTraceEvent(sid, { t: 'action', id: 'a1', kind: 'click', group: 'flow', ts: 1, ts_end: 2, result: { ok: true } });
    diagnosis(sid, 'a2');
    appendTraceEvent(sid, { t: 'action', id: 'a3', kind: 'open', group: 'flow', ts: 8, ts_end: 9, result: { ok: true } });
    uiAfter(sid, 'a3');
    const report = finish(sid);
    expect(report.cases[0]!.run!.status).toBe('PASS');
    expect(report.cases[0]!.events!.find(event => event.id === 'ui')!.status).toBe('pass');
    expect(report.result).toBe('BLOCKED');
    expect(report.cases[0]!.verification!.ui.passed).toBe(0);
    expect(report.cases[0]!.verification!.support.passed).toBe(1);
  });

  it('真实 API 起点之后后台脚本改状态，不借旧 API 起点核销', () => {
    const sid = 's_1a2b3c4d';
    start(sid, document({ kind: 'api', method: 'POST', path: '/start' }));
    appendTraceEvent(sid, { t: 'request', id: 'r1', method: 'POST', url: 'https://example.test/start', path: '/start', nav: 'n1', call_index: 1,
      resource_type: 'Fetch', ts: 1, started: 1, finished: 2, status: 200, failed: null, mocked: false, mock_tracked: true,
      triggered_by: 'a1', resp_headers: { 'content-type': 'application/json' } });
    appendTraceEvent(sid, { t: 'action', id: 'a1', kind: 'execute', group: 'flow', ts: 1, ts_end: 2, result: { ok: true }, requests: ['r1'] });
    diagnosis(sid, 'a2');
    appendTraceEvent(sid, { t: 'action', id: 'a3', kind: 'open', group: 'flow', ts: 8, ts_end: 9, result: { ok: true } });
    uiAfter(sid, 'a3');
    const report = finish(sid);
    expect(report.cases[0]!.run!.status).toBe('PASS');
    expect(report.cases[0]!.events!.find(event => event.id === 'ui')!.status).toBe('pass');
    expect(report.result).toBe('BLOCKED');
    expect(report.cases[0]!.verification!.support.passed).toBe(1);
  });
});
