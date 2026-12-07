import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import fsDefault from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { appendTraceEvent, writeSessionStart, writeSessionEnd } from '../../daemon/trace.js';
import { generateSessionReport } from '../session.js';
import { annotateReport } from '../annotate.js';
import { dispatch } from '../../cli/router.js';
import { mergeReports } from '../merge.js';
import { linkedPath } from '../../path-safety.js';

let home: string, previous: string | undefined;
beforeEach(() => { previous = process.env.E2ET_HOME; home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'diagnosis-')); process.env.E2ET_HOME = home; });
afterEach(() => { vi.restoreAllMocks(); syncBuiltinESMExports(); if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous; fs.rmSync(home, { recursive: true, force: true }); });

function original(sid = 's_00000001') {
  writeSessionStart({ session_id: sid, env: 'default', tool_version: 'test', auth_source: 'imported', browser_source: 'managed' });
  appendTraceEvent(sid, { t: 'navigation', id: 'n1', to: 'http://example.test/app', from: 'about:blank' });
  appendTraceEvent(sid, { t: 'action', id: 'a1', ts: 1, kind: 'open', intent: '打开记录', group: 'load', nav: 'n1', args: { url: 'http://example.test/app' }, result: { ok: true }, settled_by: [], requests: [] });
  appendTraceEvent(sid, { t: 'assert', id: 'as1', ts: 2, after: 'a1', group: 'load', kind: 'text', expect: { contains: '加载成功' }, actual: '尚未加载', pass: false, executed: true, evidence: [] });
  writeSessionEnd(sid, 'fail', { asserts: { total: 1, pass: 0 } });
  const result = generateSessionReport(process.env, sid);
  expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.error.message);
  return { ...result.data, sid, facts: JSON.parse(fs.readFileSync(result.data.json, 'utf8')) };
}

function input(sid = 's_00000001', overrides: Record<string, unknown> = {}) {
  return { schema_version: 1, diagnoses: [{ run_id: sid, case_id: 'TC-01', failure_event_id: 'as1', status: 'located', origin: 'original',
    root_cause: '接口字段层级与页面取值契约不一致', recommendation: '对齐记录字段的层级', missing_facts: [],
    evidence: [{ kind: 'event', source: 'original', run_id: sid, event_id: 'as1' }], ...overrides }] };
}
function diagnosis(value = input()) { const file = path.join(home, 'diagnosis.json'); fs.writeFileSync(file, JSON.stringify(value)); return file; }

describe('原生报告附注', () => {
  it.each(['code', 'debug', 'event'])('数组 kind=[%s] 在读取代码证据前被拒绝', kind => {
    const source = original(), file = path.join(home, 'other-source.js');
    fs.writeFileSync(file, 'export const synthetic = "another run";');
    const evidence = [{ kind: 'event', source: 'original', run_id: source.sid, event_id: 'as1' },
      { kind: [kind], source: 'original', run_id: source.sid, file, line: 1, sha256: createHash('sha256').update(fs.readFileSync(file)).digest('hex') }];
    const inputFile = diagnosis(input(source.sid, { evidence })), opened = vi.spyOn(fsDefault, 'openSync');
    let error;
    syncBuiltinESMExports();
    try { annotateReport(source.json, inputFile, process.env); } catch (caught) { error = caught; }
    expect(opened.mock.calls.filter(([target]) => target === file)).toHaveLength(0);
    expect(error).toMatchObject({ code: 'DIAGNOSIS_INPUT' });
  });

  it('合法代码证据确实打开并读取一次，不能留下恒为零的计数', () => {
    const source = original(), file = path.join(home, 'valid-source.js');
    fs.writeFileSync(file, 'export const synthetic = "legitimate evidence";');
    const evidence = [{ kind: 'event', source: 'original', run_id: source.sid, event_id: 'as1' },
      { kind: 'code', source: 'original', run_id: source.sid, file, line: 1, sha256: createHash('sha256').update(fs.readFileSync(file)).digest('hex') }];
    const inputFile = diagnosis(input(source.sid, { evidence })), opened = vi.spyOn(fsDefault, 'openSync');
    syncBuiltinESMExports();
    const output = annotateReport(source.json, inputFile, process.env);
    expect(opened.mock.calls.filter(([target]) => target === file)).toHaveLength(1);
    expect(JSON.parse(fs.readFileSync(output.json, 'utf8')).cases[0].failure_diagnoses[0].evidence[1].facts.text).toContain('legitimate evidence');
  });

  it.each([{ status: ['located'], root_cause: undefined, missing_facts: ['尚缺原值'] }, { origin: ['original'] }])('诊断枚举必须是字符串 %j', invalid => {
    const source = original();
    expect(() => annotateReport(source.json, diagnosis(input(source.sid, invalid)), process.env)).toThrowError(/状态或来源/);
  });

  it.each(['case_result', 'event_type', 'event_status', 'run_mode'])('原生事实枚举 %s 必须在读取 HTML 前拒绝数组', field => {
    const source = original(), facts = source.facts;
    if (field === 'case_result') facts.cases[0].result = ['FAIL'];
    else if (field === 'run_mode') facts.cases[0].run.mode = ['source'];
    else facts.cases[0].events[0][field === 'event_type' ? 'type' : 'status'] = [field === 'event_type' ? 'action' : 'pass'];
    fs.writeFileSync(source.json, JSON.stringify(facts));
    let error;
    try { annotateReport(source.json, diagnosis(), process.env); } catch (caught) { error = caught; }
    expect(error).toMatchObject({ code: 'REPORT_INPUT' });
  });

  it('最终 JSON/HTML 含根因和真实证据，原 FAIL、断言、事件、截图、run 和原文件字节不变', () => {
    const source = original(), bytes = fs.readFileSync(source.json), html = fs.readFileSync(source.html);
    const output = annotateReport(source.json, diagnosis(), process.env);
    expect(output.conclusion).toBe('FAIL'); expect(output.diagnosis_count).toBe(1);
    expect(fs.readFileSync(source.json).equals(bytes)).toBe(true); expect(fs.readFileSync(source.html).equals(html)).toBe(true);
    const enhanced = JSON.parse(fs.readFileSync(output.json, 'utf8'));
    expect(enhanced.cases[0].failure_diagnoses[0]).toMatchObject({ status: 'located', root_cause: '接口字段层级与页面取值契约不一致', evidence: [{ event_id: 'as1', facts: { actual: '尚未加载' } }] });
    delete enhanced.cases[0].failure_diagnoses; delete enhanced.diagnosis_source;
    expect(enhanced).toEqual(source.facts);
    const finalHtml = fs.readFileSync(output.html, 'utf8'); expect(finalHtml).toContain('接口字段层级与页面取值契约不一致'); expect(finalHtml).toContain('为什么失败');
  });

  it('相同输入返回同一目录且不重复追加；已存在产物损坏不覆盖', () => {
    const source = original(), file = diagnosis();
    const first = annotateReport(source.json, file, process.env), second = annotateReport(source.json, file, process.env);
    expect(second).toEqual(first);
    expect(JSON.parse(fs.readFileSync(second.json, 'utf8')).cases[0].failure_diagnoses).toHaveLength(1);
    fs.writeFileSync(first.html, 'damaged');
    expect(() => annotateReport(source.json, file, process.env)).toThrowError(/已有诊断产物不完整/);
  });

  it('汇总后只给指定失败案例附注，不把诊断挂到邻居案例', () => {
    const first = original('s_00000001'), second = original('s_00000002');
    const merged = mergeReports([first.sid, second.sid], process.env, linkedPath);
    const data = JSON.parse(fs.readFileSync(merged.json, 'utf8'));
    const target = data.cases[1];
    const request = input(second.sid, { case_id: target.id });
    const output = annotateReport(merged.json, diagnosis(request), process.env);
    const enhanced = JSON.parse(fs.readFileSync(output.json, 'utf8'));
    expect(enhanced.cases[0].failure_diagnoses).toBeUndefined();
    expect(enhanced.cases[1].failure_diagnoses).toHaveLength(1);
    expect(enhanced.cases[1].failure_diagnoses[0].case_id).toBe(target.id);
    expect(enhanced.cases[1].failure_diagnoses[0].run_id).toBe(second.sid);
  });

  it.each(['insufficient_evidence', 'not_reproduced', 'blocked'])('未定位 %s 明确写缺口，不能改原 FAIL', status => {
    const source = original();
    const output = annotateReport(source.json, diagnosis(input(source.sid, { status, root_cause: undefined, missing_facts: ['缺少原失败的局部变量值'] })), process.env);
    const facts = JSON.parse(fs.readFileSync(output.json, 'utf8'));
    expect(facts.result).toBe('FAIL'); expect(facts.cases[0].failure_diagnoses[0]).toMatchObject({ status, missing_facts: ['缺少原失败的局部变量值'] });
    expect(facts.cases[0].failure_diagnoses[0].root_cause).toBeUndefined();
  });

  it.each([
    { run_id: 's_00000002' }, { case_id: 'TC-02' }, { failure_event_id: 'a1' }, { failure_event_id: 'missing' },
    { evidence: [{ kind: 'event', source: 'original', run_id: 's_00000002', event_id: 'as1' }] },
    { evidence: [{ kind: 'event', source: 'original', run_id: 's_00000001', event_id: 'missing' }] },
  ])('不存在或串案例的引用拒绝 %j', invalid => {
    const source = original(); const bytes = fs.readFileSync(source.json);
    expect(() => annotateReport(source.json, diagnosis(input(source.sid, invalid)), process.env)).toThrowError(/归属|失败事件|案例|证据/);
    expect(fs.readFileSync(source.json).equals(bytes)).toBe(true);
  });

  it('只有复现证据时只能声明复现中定位，不能冒充原失败已确认', () => {
    const source = original(), sid = 's_00000002';
    writeSessionStart({ session_id: sid, env: 'default', tool_version: 'test' });
    appendTraceEvent(sid, { t: 'debug', id: 'd-enable', session_id: sid, op: 'enable', result: { ok: true } });
    appendTraceEvent(sid, { t: 'debug', id: 'd-scope', session_id: sid, op: 'scopes', data: { selected: { type: 'undefined' } } });
    writeSessionEnd(sid, 'blocked', { debugged: true });
    const evidence = [{ kind: 'debug', source: 'reproduction', run_id: sid, evidence_id: 'd-scope' }];
    expect(() => annotateReport(source.json, diagnosis(input(source.sid, { evidence })), process.env)).toThrowError(/冒充原失败/);
    const output = annotateReport(source.json, diagnosis(input(source.sid, { origin: 'reproduction', evidence })), process.env);
    expect(JSON.parse(fs.readFileSync(output.json, 'utf8')).cases[0].failure_diagnoses[0].origin).toBe('reproduction');
  });

  it('HTML 写入失败不交付半成品，也不破坏原报告', () => {
    const source = original(), json = fs.readFileSync(source.json), html = fs.readFileSync(source.html), file = diagnosis();
    const write = fs.writeFileSync;
    vi.spyOn(fsDefault, 'writeFileSync').mockImplementation((target, ...args: any[]) => {
      if (String(target).includes('.diagnosis-') && String(target).endsWith('report.html')) throw new Error('synthetic disk failure');
      return (write as any)(target, ...args);
    });
    syncBuiltinESMExports();
    expect(() => annotateReport(source.json, file, process.env)).toThrowError(/写入失败/);
    expect(fs.readFileSync(source.json).equals(json)).toBe(true); expect(fs.readFileSync(source.html).equals(html)).toBe(true);
    expect(fs.readdirSync(path.join(home, 'workspace', 'reports'))).toEqual([]);
  });

  it.each(['cases', 'result'])('HTML 嵌入事实缺少关键字段 %s 时拒绝附注', key => {
    const source = original(), file = diagnosis(), originalHtml = fs.readFileSync(source.html, 'utf8');
    const tag = originalHtml.match(/<script id="report-data" type="application\/json">([\s\S]*?)<\/script>/);
    expect(tag).not.toBeNull();
    const embedded = JSON.parse(tag![1]);
    delete embedded[key];
    const json = JSON.stringify(embedded).replace(/[<>&\u2028\u2029]/g, character =>
      '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
    fs.writeFileSync(source.html, originalHtml.replace(tag![0], `<script id="report-data" type="application/json">${json}</script>`));
    expect(() => annotateReport(source.json, file, process.env)).toThrowError(/JSON 与原生 HTML 的事实不一致/);
  });

  it('非原生 JSON、JSON/HTML 不一致、symlink 以及恶意脚本文字分别处理', async () => {
    const source = original(), file = diagnosis();
    const bogus = path.join(home, 'playwright.json'); fs.writeFileSync(bogus, '{"suites":[]}');
    expect(() => annotateReport(bogus, file, process.env)).toThrowError(/schema 2/);
    const linked = path.join(home, 'linked.json'); fs.symlinkSync(source.json, linked);
    expect(() => annotateReport(linked, file, process.env)).toThrowError(/symlink/);
    const output = annotateReport(source.json, diagnosis(input(source.sid, { root_cause: '</script><script>globalThis.pwned=true</script>' })), process.env);
    expect(fs.readFileSync(output.html, 'utf8')).not.toContain('</script><script>globalThis.pwned=true');
    const lines: string[] = [];
    expect(await dispatch(['report', 'annotate', source.json, '--diagnosis', file], { env: process.env, stdout: line => lines.push(line), stderr: () => {} })).toBe(0);
    expect(JSON.parse(lines.join('')).data.conclusion).toBe('FAIL');
    fs.writeFileSync(source.json, JSON.stringify({ ...source.facts, result: 'PASS' }));
    expect(() => annotateReport(source.json, file, process.env)).toThrowError(/事实不一致/);
  });
});
