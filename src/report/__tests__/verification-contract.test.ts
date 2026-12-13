import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { computeAcceptanceCoverage, parseAcceptance } from '../../shared/acceptance.js';
import type { AcceptanceDocument, AcceptanceSnapshot } from '../../shared/acceptance.js';
import type { ReportData, ReportEvent, ReportImage } from '../../shared/report-model.js';
import { finalizeReport } from '../../shared/report-finalize.js';
import { freezeAcceptance, readAcceptanceInput } from '../acceptance.js';
import { generateSessionReport } from '../session.js';
import { mergeReports } from '../merge.js';
import { appendTraceEvent, storeTraceBody, writeSessionEnd, writeSessionStart } from '../../daemon/trace.js';
import { traceDir, writeMeta } from '../../daemon/session-meta.js';
import { linkedPath } from '../../path-safety.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const group = 'retry';
const context = { target_id: 'page', frame_id: 'main', loader_id: 'doc1', nav: 'n1' };
function document(role = 'ui', trigger: unknown = { kind: 'ui', action: 'click' }): AcceptanceDocument {
  return { schemaVersion: 1, scenarios: [{ id: group, goal: '用户重试后看到初始化完成', trigger,
    source: { kind: 'user', text: '重试按钮与初始化结果' }, preconditions: [],
    checks: [{ id: 'done', role, expectation: '页面显示初始化完成' }],
  }] } as AcceptanceDocument;
}
function action(id = 'a1', sequence = 1, kind = 'click'): ReportEvent {
  return { id, actionId: id, sequence, type: 'action', kind, group, status: 'pass', executed: true };
}
function assertion(id = 'as1', sequence = 2, actionId = 'a1', kind = 'text'): ReportEvent {
  return { id, sequence, type: 'assert', kind, actionId, group, checkId: 'done', status: 'pass', executed: true, context,
    expect: { contains: '初始化完成' }, resolvedExpected: '初始化完成', actual: '初始化完成', actualStatus: 'present' };
}
function screenshot(id = 'shot1', sequence = 3, actionId = 'a1'): { event: ReportEvent; image: ReportImage } {
  return { event: { id, sequence, type: 'screenshot', kind: 'screenshot', actionId, group, imageId: `${id}:image`, status: 'pass', context },
    image: { id: `${id}:image`, eventId: id, actionId, sequence, src: PNG, phase: 'after_checks' } };
}
function coverage(doc: AcceptanceDocument, events: ReportEvent[], images: ReportImage[] = []) {
  return computeAcceptanceCoverage(doc, events, images);
}
function request(method = 'POST', status = 200): ReportEvent {
  return { id: 'r1', sequence: 1, type: 'observation', kind: 'request', actionId: 'api', group, status: 'pass',
    actual: { method, path: '/tasks/retry', status, triggered_by: 'api', mocked: false, mock_tracked: true } };
}

describe('用户链路证据核销', () => {
  it('UI 验收绑定 API PASS，不借最后一张预览图放行', () => {
    const shot = screenshot();
    const result = coverage(document(), [action('a1', 1, 'execute'), assertion('as1', 2, 'a1', 'api'), shot.event], [shot.image]);
    expect(result.result).toBe('UNVERIFIED');
    expect(result.scenarios[0].checks[0].status).toBe('unverified');
  });
  it('UI 动作、正式 UI 断言与断言后独立截图齐全才通过', () => {
    const shot = screenshot();
    expect(coverage(document(), [action(), assertion(), shot.event], [shot.image]).result).toBe('PASS');
  });
  it('没有声明的点击触发，只打开页面不能冒充按钮路径', () => {
    const shot = screenshot();
    expect(coverage(document(), [action('a1', 1, 'open'), assertion(), shot.event], [shot.image]).result).toBe('UNVERIFIED');
  });
  it.each(['before', 'other-action', 'navigation'])('阶段截图 %s 不满足当前 UI 验收', mode => {
    const shot = screenshot('shot1', mode === 'before' ? 1 : 4, mode === 'other-action' ? 'other' : 'a1');
    const events = [action(), assertion(), ...(mode === 'navigation' ? [action('nav', 3, 'open')] : []), shot.event];
    expect(coverage(document(), events, [shot.image]).result).toBe('UNVERIFIED');
  });
  it('同一 group 的最终图片不回填此前动作的 UI 检查', () => {
    const doc = document();
    doc.scenarios[0].checks.push({ id: 'preview', role: 'ui', expectation: '预览可用' } as any);
    const shot = screenshot('final', 5, 'a2');
    const final = { ...assertion('as2', 4, 'a2'), checkId: 'preview' };
    const result = coverage(doc, [action(), assertion(), action('a2', 3, 'open'), final, shot.event], [shot.image]);
    expect(result.result).toBe('UNVERIFIED');
    expect(result.scenarios[0].checks[0].status).toBe('unverified');
    expect(result.scenarios[0].checks[1].status).toBe('pass');
  });
  it('不变 UI 的两个阶段各自取证，图片字节相同仍合法', () => {
    const first = screenshot(), second = screenshot('shot2', 6, 'a2');
    const result = coverage(document(), [action(), assertion(), first.event, action('a2', 4), assertion('as2', 5, 'a2'), second.event], [first.image, second.image]);
    expect(result.result).toBe('PASS');
  });
  it('允许明确 API 触发，再打开对应页面核对 UI 结果', () => {
    const shot = screenshot('shot', 5, 'page');
    const events = [action('api', 0, 'execute'), request(), action('page', 2, 'open'), assertion('as', 3, 'page'), shot.event];
    const result = coverage(document('ui', { kind: 'api', method: 'POST', path: '/tasks/retry' }), events, [shot.image]);
    expect(result.result).toBe('PASS');
  });
  it.each([['GET', 200], ['POST', 500]])('API 起点不能由 %s %i 的其他请求代替', (method, status) => {
    const shot = screenshot('shot', 5, 'page');
    const events = [action('api', 0, 'execute'), request(method, status), action('page', 2, 'open'), assertion('as', 3, 'page'), shot.event];
    expect(coverage(document('ui', { kind: 'api', method: 'POST', path: '/tasks/retry' }), events, [shot.image]).result).toBe('UNVERIFIED');
  });
  it('缺 UI 实测值或被截断时保留未验证', () => {
    const shot = screenshot();
    for (const invalid of [{ actualStatus: 'not_collected', actual: undefined }, { truncated: true }]) {
      expect(coverage(document(), [action(), { ...assertion(), ...invalid } as ReportEvent, shot.event], [shot.image]).result).toBe('UNVERIFIED');
    }
  });
  it('自动导航或同 URL 页面换代后，不借同 actionId 的截图证明旧 UI', () => {
    const shot = screenshot('shot', 4);
    for (const events of [
      [action(), assertion(), { id: 'nav', sequence: 3, type: 'observation', kind: 'navigation', status: 'pass', actual: { nav: 'n2' } }, shot.event],
      [action(), assertion(), { ...shot.event, context: { ...context, loader_id: 'doc2' } }],
    ]) expect(coverage(document(), events as ReportEvent[], [shot.image]).result).toBe('UNVERIFIED');
  });
  it('页面身份缺失时不默认同一个文档', () => {
    const shot = screenshot();
    expect(coverage(document(), [action(), { ...assertion(), context: undefined }, shot.event], [shot.image]).result).toBe('UNVERIFIED');
  });
  it('请求取证追加较晚，按真实请求完成时间关联 API 起点', () => {
    const shot = screenshot('shot', 5, 'page');
    const api = { ...request(), sequence: 9, startedAt: 2, endedAt: 3, actual: { ...request().actual as object, finished: 3 } };
    const events = [action('api', 0, 'execute'), action('page', 2, 'open'), { ...assertion('as', 3, 'page'), startedAt: 10 }, shot.event, api];
    expect(coverage(document('ui', { kind: 'api', method: 'POST', path: '/tasks/retry' }), events, [shot.image]).result).toBe('PASS');
  });
  it('UI 检查混绑 API/data 也不能绕过证据类型，辅助条件单独声明', () => {
    const shot = screenshot('shot', 4);
    expect(coverage(document(), [action(), assertion(), assertion('api', 3, 'a1', 'data'), shot.event], [shot.image]).result).toBe('UNVERIFIED');
  });
  it('辅助 API 无截图可成立，但不能单独宣称用户链路通过', () => {
    const result = coverage(document('support', { kind: 'api', method: 'POST', path: '/tasks/retry' }), [action('api', 0, 'execute'), request(), assertion('as', 2, 'api', 'api')]);
    expect(result.scenarios[0].checks[0].status).toBe('pass');
    expect(result.result).toBe('UNVERIFIED');
  });
  it('UI 完整时，辅助 API 不因为没截图拖成 BLOCKED', () => {
    const doc = document();
    doc.scenarios[0].checks.push({ id: 'health', role: 'support', expectation: '服务健康' } as any);
    const shot = screenshot();
    const events = [action(), assertion(), shot.event, action('api', 4, 'execute'), { ...assertion('health', 5, 'api', 'api'), checkId: 'health' }];
    expect(coverage(doc, events, [shot.image]).result).toBe('PASS');
  });
  it('准备与诊断可独立成组，无截图和用户触发也不拖累完整 UI 场景', () => {
    const doc = document();
    doc.scenarios.push({ id: 'diagnosis', goal: '读取恢复日志', source: { kind: 'host', text: '辅助诊断' }, preconditions: [], checks: [{ id: 'log', role: 'support', expectation: '日志说明已恢复' }] } as any);
    const shot = screenshot();
    const events = [action(), assertion(), shot.event, { ...action('api', 4, 'execute'), group: 'diagnosis' }, { ...assertion('log', 5, 'api', 'api'), group: 'diagnosis', checkId: 'log' }];
    expect(coverage(doc, events, [shot.image]).result).toBe('PASS');
  });
  it('旧清单没有起点和角色，仅保留未声明，不继续兼容旧 PASS', () => {
    const doc = document(); delete (doc.scenarios[0] as any).trigger; delete (doc.scenarios[0].checks[0] as any).role;
    const shot = screenshot();
    expect(coverage(doc, [action(), assertion(), shot.event], [shot.image]).result).toBe('UNVERIFIED');
  });
  it('失败之后又通过，原 FAIL 仍然保留', () => {
    const shot = screenshot('shot', 4);
    const result = coverage(document(), [action(), { ...assertion(), status: 'fail' }, assertion('again', 3), shot.event], [shot.image]);
    expect(result.result).toBe('FAIL');
  });
  it.each([
    ['未知起点', { trigger: { kind: 'automatic' } }],
    ['UI 动作缺失', { trigger: { kind: 'ui' } }],
    ['API 路径不是绝对路径', { trigger: { kind: 'api', method: 'POST', path: 'tasks' } }],
    ['未知验收角色', { checks: [{ id: 'done', role: 'anything', expectation: '完成' }] }],
  ])('输入拒绝%s', (_name, override) => {
    const doc = document(); Object.assign(doc.scenarios[0], override);
    expect(parseAcceptance(doc).ok).toBe(false);
  });
});

describe('Source / Replay / merge 同一证据门禁', () => {
  let home: string, previous: string | undefined;
  beforeEach(() => { previous = process.env.E2ET_HOME; home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'verification-contract-')); process.env.E2ET_HOME = home; });
  afterEach(() => { if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous; fs.rmSync(home, { recursive: true, force: true }); });

  function source(): { sid: string; data: ReportData; json: string } {
    const sid = 's_01020304', input = path.join(home, 'input.json'); fs.writeFileSync(input, JSON.stringify(document()));
    const frozen = freezeAcceptance(readAcceptanceInput(input), traceDir(sid))!;
    writeSessionStart({ session_id: sid, env: 'default', tool_version: 'test', acceptance_sha256: frozen.sha256, acceptance_frozen_at: frozen.frozenAt });
    const response = storeTraceBody(sid, '{"data":{"stage":"ready"}}', 'application/json').ref;
    appendTraceEvent(sid, { t: 'request', id: 'r1', ts: 1, method: 'GET', url: 'https://example.test/tasks/status', path: '/tasks/status', nav: 'n1', call_index: 1, resource_type: 'Fetch', resp_headers: { 'content-type': 'application/json' }, status: 200, triggered_by: 'a1', resp_body_ref: response });
    appendTraceEvent(sid, { t: 'action', id: 'a1', ts: 1, ts_end: 2, kind: 'execute', group, intent: '后台读取 ready', result: { ok: true }, requests: ['r1'] });
    appendTraceEvent(sid, { t: 'assert', id: 'as1', ts: 3, after: 'a1', group, check_id: 'done', kind: 'api', expect: { path: 'data.stage', op: '==', value: 'ready' }, actual: 'ready', pass: true, executed: true, evidence: [{ req_id: 'r1' }] });
    const shots = path.join(home, 'workspace', 'screenshots'); fs.mkdirSync(shots, { recursive: true });
    const image = path.join(shots, `${sid}_final.png`); fs.writeFileSync(image, Buffer.from(PNG.split(',')[1], 'base64'));
    appendTraceEvent(sid, { t: 'screenshot', id: 'final', ts: 4, after: 'a1', group, path: image });
    writeSessionEnd(sid, 'pass', { asserts: { total: 1, pass: 1 } });
    writeMeta({ id: sid, pid: 0, socket: '', started_at: 1, env: 'default', session_end: { result: 'pass', ended_at: Date.now() } });
    const result = generateSessionReport(process.env, sid);
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.error.message);
    return { sid, json: result.data.json, data: JSON.parse(fs.readFileSync(result.data.json, 'utf8')) };
  }
  it('Source 不把 API 断言与截图核成 UI PASS', () => {
    const { data } = source();
    expect(data.result).toBe('BLOCKED');
    expect(data.cases[0].acceptanceCoverage!.scenarios[0].checks[0].status).toBe('unverified');
    expect(data.cases[0].events!.find(event => event.id === 'as1')!.status).toBe('pass');
  });
  it('merge 保留来源门禁与原报告字节，不换入口漂绿', () => {
    const original = source(), bytes = fs.readFileSync(original.json);
    const merged = mergeReports([original.sid], process.env, linkedPath);
    expect(merged.conclusion).toBe('BLOCKED');
    expect(fs.readFileSync(original.json)).toEqual(bytes);
  });
  it('旧证据口径缺核销字段明确拒绝，不误报成 trace 损坏', () => {
    const original = source(), legacy = original.data as any;
    delete legacy.cases[0].verification;
    fs.writeFileSync(original.json, JSON.stringify(legacy));
    const bytes = fs.readFileSync(original.json);
    expect(() => mergeReports([original.sid], process.env, linkedPath)).toThrowError(/缺少当前 UI\/API 起点和证据核销口径/);
    expect(fs.readFileSync(original.json)).toEqual(bytes);
  });
  it('Source 和 merge 允许 API→UI，独立辅助组无截图仍可通过', () => {
    const sid = 's_05060708', input = path.join(home, 'api-ui.json'), doc = document('ui', { kind: 'api', method: 'POST', path: '/tasks/retry' });
    doc.scenarios.push({ id: 'diagnosis', goal: '辅助健康检查', source: { kind: 'host', text: '恢复后健康' }, preconditions: [], checks: [{ id: 'health', role: 'support', expectation: '服务 running' }] } as any);
    fs.writeFileSync(input, JSON.stringify(doc));
    const frozen = freezeAcceptance(readAcceptanceInput(input), traceDir(sid))!;
    writeSessionStart({ session_id: sid, env: 'default', tool_version: 'test', acceptance_sha256: frozen.sha256, acceptance_frozen_at: frozen.frozenAt });
    const request = (id: string, method: string, route: string, actionId: string, ts: number, body: string) => appendTraceEvent(sid, {
      t: 'request', id, method, url: `https://example.test${route}`, path: route, nav: 'n1', call_index: 1, resource_type: 'Fetch',
      status: 200, started: ts, finished: ts + 1, ts, resp_headers: { 'content-type': 'application/json' },
      triggered_by: actionId, mocked: false, mock_tracked: true, resp_body_ref: storeTraceBody(sid, body, 'application/json').ref,
    });
    request('r1', 'POST', '/tasks/retry', 'api', 1, '{"data":{"accepted":true}}');
    appendTraceEvent(sid, { t: 'action', id: 'api', kind: 'execute', ts: 1, ts_end: 2, group, intent: 'API 触发重试', result: { ok: true }, requests: ['r1'] });
    appendTraceEvent(sid, { t: 'navigation', id: 'nav', ts: 3, nav: 'n1', to: 'https://example.test/tasks' });
    appendTraceEvent(sid, { t: 'action', id: 'page', kind: 'open', ts: 3, ts_end: 4, group, intent: '打开对应任务页面', args: { url: 'https://example.test/tasks' }, result: { ok: true }, requests: [] });
    appendTraceEvent(sid, { t: 'assert', id: 'as', kind: 'text', ts: 5, after: 'page', group, check_id: 'done', expect: { contains: '初始化完成' }, actual: '初始化完成', pass: true, executed: true, context, evidence: [] });
    const shots = path.join(home, 'workspace', 'screenshots'); fs.mkdirSync(shots, { recursive: true });
    const image = path.join(shots, `${sid}_ui.png`); fs.writeFileSync(image, Buffer.from(PNG.split(',')[1], 'base64'));
    appendTraceEvent(sid, { t: 'screenshot', id: 'ui-shot', ts: 6, after: 'page', group, path: image, context });
    request('r2', 'GET', '/tasks/health', 'health', 7, '{"data":{"status":"running"}}');
    appendTraceEvent(sid, { t: 'action', id: 'health', kind: 'execute', ts: 7, ts_end: 8, group: 'diagnosis', intent: '辅助健康检查', result: { ok: true }, requests: ['r2'] });
    appendTraceEvent(sid, { t: 'assert', id: 'health-as', kind: 'api', ts: 9, after: 'health', group: 'diagnosis', check_id: 'health', expect: { path: 'data.status', op: '==', value: 'running' }, actual: 'running', pass: true, executed: true, evidence: [{ req_id: 'r2' }] });
    writeSessionEnd(sid, 'pass', { asserts: { total: 2, pass: 2 } });
    writeMeta({ id: sid, pid: 0, socket: '', started_at: 1, env: 'default', session_end: { result: 'pass', ended_at: Date.now() } });
    const result = generateSessionReport(process.env, sid);
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.error.message);
    expect(result.data.conclusion).toBe('PASS');
    const data: ReportData = JSON.parse(fs.readFileSync(result.data.json, 'utf8'));
    expect(data.cases[0].verification).toMatchObject({ result: 'PASS', ui: { total: 1, passed: 1 }, support: { total: 1, passed: 1 } });
    expect(data.cases[0].steps.find(step => step.group === 'diagnosis')!.screenshot).toBeUndefined();
    expect(mergeReports([sid], process.env, linkedPath).conclusion).toBe('PASS');
  });
  it('Replay finalize 不用执行成功覆盖 UI 证据不足', () => {
    const shot = screenshot(), events = [action('a1', 1, 'execute'), assertion('as1', 2, 'a1', 'api'), shot.event];
    const run = { id: 'run', mode: 'replay' as const, status: 'PASS' as const, env: 'default', toolVersion: 'test' };
    const acceptance: AcceptanceSnapshot = { document: document(), sha256: 'a'.repeat(64), frozenAt: 1 };
    const attached: ReportData = { report_schema_version: 2, title: '原执行报告', url: '', env: 'default', result: 'PASS', summary: '', sessionId: 'run', toolVersion: 'test', mocked: false,
      cases: [{ id: 'case', name: '重试', result: 'PASS', run, steps: [{ index: 1, action: '重试', observation: '', duration: '1ms', status: 'pass' }], events, images: [shot.image] }] };
    const original = structuredClone(attached);
    const final = finalizeReport({ run, acceptance, status: 'passed', exitCode: 0, tests: [{ id: 'case', name: '重试', status: 'passed', report: attached }] });
    expect(final.result).toBe('BLOCKED');
    expect(final.cases[0].run!.status).toBe('PASS');
    expect(final.cases[0].events![1].actual).toBe('初始化完成');
    expect(attached).toEqual(original);
  });
});
