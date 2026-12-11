import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { computeAcceptanceCoverage, parseAcceptance, projectReportValue } from '../../shared/acceptance.js';
import type { AcceptanceDocument, AcceptanceSnapshot } from '../../shared/acceptance.js';
import { displayData } from '../../shared/report-display.js';
import { finalizeReport, projectReportFacts } from '../../shared/report-finalize.js';
import { renderReportHtml } from '../../shared/report-render.js';
import type { ReportData, ReportEvent } from '../../shared/report-model.js';
import { freezeAcceptance, readAcceptanceInput, readAcceptanceSnapshot } from '../acceptance.js';
import { appendTraceEvent, writeSessionEnd, writeSessionStart } from '../../daemon/trace.js';
import { traceDir } from '../../daemon/session-meta.js';
import { generateSessionReport } from '../session.js';
import { mergeReports } from '../merge.js';
import { annotateReport } from '../annotate.js';
import { linkedPath } from '../../path-safety.js';

const fields = ['title', 'method'] as const;
const copy = { title: '核对库存 token=title-secret', method: '读取库存 password=method-secret' };
let home: string, previous: string | undefined;
beforeEach(() => {
  previous = process.env.E2ET_HOME;
  home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'acceptance-copy-'));
  process.env.E2ET_HOME = home;
});
afterEach(() => {
  if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous;
  fs.rmSync(home, { recursive: true, force: true });
});

function document(text: Record<string, unknown> = {}): AcceptanceDocument {
  return { schemaVersion: 1, scenarios: [{ id: 'inventory.token=identity', goal: '核对库存',
    source: { kind: 'user', text: '用户要求库存正确' }, preconditions: [], checks: [
      { id: 'inventory.password=identity', expectation: '库存为零', ...text },
    ] }] };
}
function inputFile(text: Record<string, unknown> = copy): string {
  const file = path.join(home, 'input.json');
  fs.writeFileSync(file, ' \r\n' + JSON.stringify(document(text), null, 2) + '\r\n');
  return file;
}
function snapshot(text: Record<string, unknown> = copy): AcceptanceSnapshot {
  return freezeAcceptance(readAcceptanceInput(inputFile(text)), path.join(home, 'frozen'))!;
}
function report(acceptance: AcceptanceSnapshot, actual: unknown = 0): ReportData {
  const scenario = acceptance.document.scenarios[0], check = scenario.checks[0];
  const events: ReportEvent[] = [{ id: 'event.token=identity', sequence: 1, type: 'assert', kind: 'data',
    group: scenario.id, checkId: check.id, status: 'fail', executed: true,
    expect: { equals: actual }, resolvedExpected: actual, actual, actualStatus: 'present' }];
  return { report_schema_version: 2, title: '库存报告', url: '', env: 'default', result: 'FAIL', summary: '',
    sessionId: 'run-copy', toolVersion: 'test', mocked: false, cases: [{ id: 'TC-01', name: '库存', result: 'FAIL',
      steps: [], events, images: [], run: { id: 'run-copy', mode: 'replay', status: 'FAIL', env: 'default', toolVersion: 'test' },
      acceptance, acceptanceCoverage: computeAcceptanceCoverage(acceptance.document, events) }] };
}
function embedded(html: string): ReportData {
  const match = html.match(/<script id="report-data" type="application\/json">([\s\S]*?)<\/script>/);
  expect(match).not.toBeNull();
  return JSON.parse(match![1]);
}

describe('验收执行前短说明契约', () => {
  it.each([{}, { title: '核对库存' }, { method: '读取库存字段' }, { title: ' 核对库存 ', method: '读取\t库存\r\n字段' }])(
    'schemaVersion 1 允许两个字段分别省略，合法文字原样保留 %j', text => {
      const value = document(text), parsed = parseAcceptance(value);
      expect(parsed).toEqual({ ok: true, data: value });
      const frozen = snapshot(text);
      expect(frozen.document).toEqual(value);
      for (const field of fields) expect(Object.hasOwn(frozen.document.scenarios[0].checks[0], field)).toBe(Object.hasOwn(text, field));
    });

  const invalid: Array<[string, unknown]> = [
    ['空串', ''], ['空白', ' \t\r\n'], ['Unicode 空白', '\u00a0\u3000'], ['零', 0], ['数字', 12],
    ['null', null], ['false', false], ['数组', ['库存']], ['对象', { text: '库存' }],
    ...Array.from({ length: 33 }, (_, code): [string, unknown] => [
      `控制符 U+${(code === 32 ? 127 : code).toString(16).padStart(4, '0')}`, `库存${String.fromCharCode(code === 32 ? 127 : code)}说明`,
    ]).filter((_, code) => ![9, 10, 13].includes(code)),
  ];
  describe.each(fields)('%s 提供时必须是安全 displayText', field => {
    it.each(invalid)('拒绝%s', (_label, value) => {
      const parsed = parseAcceptance(document({ [field]: value }));
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error).toContain(`checks[0].${field}`);
      expect(() => readAcceptanceInput(inputFile({ [field]: value }))).toThrowError(new RegExp(`checks\\[0\\]\\.${field}`));
    });
  });

  it('冻结原字节与 SHA；源文件和内存说明修改都不改变持久快照', () => {
    const file = inputFile(), raw = fs.readFileSync(file), input = readAcceptanceInput(file)!;
    const directory = path.join(home, 'frozen'), frozen = freezeAcceptance(input, directory)!;
    const saved = structuredClone(frozen);
    expect(fs.readFileSync(path.join(directory, 'acceptance.json'))).toEqual(raw);
    expect(frozen.sha256).toBe(createHash('sha256').update(raw).digest('hex'));
    fs.writeFileSync(file, JSON.stringify(document({ title: '后来改的标题', method: '后来改的方法' })));
    input.document.scenarios[0].checks[0].title = '内存也被改了';
    frozen.document.scenarios[0].checks[0].method = '返回对象也被改了';
    expect(readAcceptanceSnapshot(directory)).toEqual(saved);
    expect(() => freezeAcceptance(readAcceptanceInput(file), directory)).toThrowError(/快照已存在/);
  });

  it.each(fields)('篡改冻结 %s 字节会被 SHA 拒绝', field => {
    const frozen = snapshot(), file = path.join(home, 'frozen', 'acceptance.json');
    const changed = structuredClone(frozen.document);
    changed.scenarios[0].checks[0][field] = '篡改的说明';
    fs.writeFileSync(file, JSON.stringify(changed));
    expect(() => readAcceptanceSnapshot(path.dirname(file))).toThrowError(/摘要/);
  });

  it.each(fields)('冻结前内存 %s 与原字节不一致时拒绝', field => {
    const input = readAcceptanceInput(inputFile())!;
    input.document.scenarios[0].checks[0][field] = '篡改的说明';
    expect(() => freezeAcceptance(input, path.join(home, 'frozen'))).toThrowError(/原字节\/摘要\/来源不一致/);
  });
});

describe('验收短说明安全展示', () => {
  it.each(fields)('displayData 对 %s 脱敏，不改原始文档、检查身份、事件或结果', field => {
    const data = report(snapshot()), before = structuredClone(data), displayed = displayData(data);
    const check = displayed.cases[0].acceptance!.document.scenarios[0].checks[0];
    expect(check[field]).toBe(projectReportValue(copy[field]).value);
    expect(check[field]).not.toContain(`${field}-secret`);
    expect(check.id).toBe(before.cases[0].acceptance!.document.scenarios[0].checks[0].id);
    expect(displayed.cases[0].acceptance!.sha256).toBe(before.cases[0].acceptance!.sha256);
    expect(displayed.cases[0].events).toEqual(before.cases[0].events!.map(event => ({ ...event, redacted: false })));
    expect(displayed.cases[0].acceptanceCoverage).toEqual(before.cases[0].acceptanceCoverage);
    expect(displayed.result).toBe('FAIL'); expect(displayed.cases[0].result).toBe('FAIL');
    expect(data).toEqual(before);
    check[field] = '修改展示副本';
    expect(data).toEqual(before);
  });

  it.each([0, false, null])('安全投影保留实测值 %j、原始结果和既有事件脱敏行为', actual => {
    const data = report(snapshot(), actual);
    data.cases[0].events![0].evidence = { count: 0, enabled: false, value: null, nested: [0, false, null], token: 'event-secret' };
    const before = structuredClone(data), withoutCopy = structuredClone(data);
    const check = withoutCopy.cases[0].acceptance!.document.scenarios[0].checks[0];
    for (const field of fields) delete check[field];
    const displayed = displayData(data), baseline = displayData(withoutCopy), event = displayed.cases[0].events![0];
    expect(event.actual).toBe(actual); expect(event.resolvedExpected).toBe(actual);
    expect(event.expect).toEqual({ equals: actual });
    expect(event.evidence).toEqual({ count: 0, enabled: false, value: null, nested: [0, false, null], token: '[REDACTED]' });
    expect(displayed.cases[0].events).toEqual(baseline.cases[0].events);
    expect(displayed.cases[0].acceptanceCoverage).toEqual(baseline.cases[0].acceptanceCoverage);
    expect(displayed.result).toBe(before.result); expect(displayed.cases[0].run).toEqual(before.cases[0].run);
    expect(data).toEqual(before);
  });

  it('HTML 嵌入说明脱敏并转义脚本文字，irRef 和原 FAIL 不变', () => {
    const data = report(snapshot({ title: '</script><script>globalThis.pwned=true</script> token=title-secret',
      method: '请求 https://user:password@example.test/inventory?token=method-secret' }));
    const check = data.cases[0].acceptance!.document.scenarios[0].checks[0];
    check.irRef = { irSha256: 'a'.repeat(64), stepId: 'step.password=identity', checkIndex: 0, entryIndex: 0 };
    const html = renderReportHtml(data), shown = embedded(html);
    expect(html).not.toContain('</script><script>globalThis.pwned=true');
    expect(html).not.toContain('title-secret'); expect(html).not.toContain('method-secret');
    expect(shown.cases[0].acceptance!.document.scenarios[0].checks[0].irRef).toEqual(check.irRef);
    expect(shown.result).toBe('FAIL'); expect(shown.cases[0].events).toEqual(displayData(data).cases[0].events);
  });
});

describe('说明传播与执行事实边界', () => {
  it('Replay finalize 自动传播说明，annotate 保留说明、SHA、事件与原始 FAIL', () => {
    const frozen = snapshot(), attachment = report(frozen), before = structuredClone(attachment);
    const finalized = finalizeReport({ run: attachment.cases[0].run!, acceptance: frozen, status: 'failed', exitCode: 1,
      tests: [{ id: 'TC-01', name: '库存', status: 'failed', report: attachment }] });
    const projected = projectReportValue(copy).value;
    expect(finalized.cases[0].acceptance!.document.scenarios[0].checks[0]).toMatchObject(projected as object);
    expect(finalized.cases[0].acceptance!.sha256).toBe(frozen.sha256);
    expect(finalized.cases[0].events![0]).toEqual(projectReportFacts(attachment).cases[0].events![0]);
    expect(finalized.result).toBe('FAIL'); expect(attachment).toEqual(before);
    const directory = path.join(home, 'replay'); fs.mkdirSync(directory);
    const file = path.join(directory, 'report-data.json');
    fs.writeFileSync(file, JSON.stringify(finalized));
    fs.writeFileSync(path.join(directory, 'report.html'), renderReportHtml(finalized));
    fs.writeFileSync(path.join(directory, 'run.json'), JSON.stringify(finalized.cases[0].run));
    fs.writeFileSync(path.join(directory, 'report.json'), '{}');
    const bytes = fs.readFileSync(file), diagnosis = path.join(home, 'diagnosis.json');
    fs.writeFileSync(diagnosis, JSON.stringify({ schema_version: 1, diagnoses: [{
      run_id: 'run-copy', case_id: 'TC-01', failure_event_id: 'event.token=identity', status: 'insufficient_evidence',
      origin: 'original', recommendation: '补充失败现场', missing_facts: ['缺少调用栈'],
      evidence: [{ kind: 'event', source: 'original', run_id: 'run-copy', event_id: 'event.token=identity' }],
    }] }));
    const output = annotateReport(file, diagnosis, process.env), annotated = JSON.parse(fs.readFileSync(output.json, 'utf8'));
    expect(annotated.cases[0].acceptance).toEqual(finalized.cases[0].acceptance);
    expect(annotated.cases[0].events).toEqual(finalized.cases[0].events);
    expect(annotated.result).toBe('FAIL'); expect(fs.readFileSync(file)).toEqual(bytes);
  });

  it('Source → merge 保留短说明、SHA、检查身份、事件和 FAIL', () => {
    const sid = 's_00000001', directory = traceDir(sid), frozen = freezeAcceptance(readAcceptanceInput(inputFile()), directory)!;
    const scenario = frozen.document.scenarios[0], check = scenario.checks[0];
    writeSessionStart({ session_id: sid, env: 'default', tool_version: 'test',
      acceptance_sha256: frozen.sha256, acceptance_frozen_at: frozen.frozenAt });
    appendTraceEvent(sid, { t: 'action', id: 'a1', ts: 1, kind: 'open', group: scenario.id, intent: '读取库存',
      args: { url: 'https://example.test' }, result: { ok: true }, settled_by: [], requests: [] });
    appendTraceEvent(sid, { t: 'assert', id: 'as1', ts: 2, after: 'a1', group: scenario.id, check_id: check.id,
      kind: 'data', expect: { equals: 0 }, actual: false, pass: false, executed: true, evidence: [] });
    writeSessionEnd(sid, 'fail', { asserts: { total: 1, pass: 0 } });
    const summary = '测试方先换修复代码再复验，提交号未采集；token=summary-secret';
    const result = generateSessionReport(process.env, sid, { summary });
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.error.message);
    const sourceBytes = fs.readFileSync(result.data.json), source: ReportData = JSON.parse(sourceBytes.toString('utf8'));
    const output = mergeReports([sid], process.env, linkedPath), merged: ReportData = JSON.parse(fs.readFileSync(output.json, 'utf8'));
    expect(source.cases[0].acceptance!.sha256).toBe(frozen.sha256);
    expect(source.cases[0].acceptance!.document.scenarios[0].checks[0].id).toBe(check.id);
    expect(merged.cases[0].acceptance).toEqual(source.cases[0].acceptance);
    expect(merged.cases[0].events).toEqual(source.cases[0].events);
    expect(source.cases[0].testNotes).toBe(projectReportValue(summary).value);
    expect(merged.cases[0].testNotes).toBe(source.cases[0].testNotes);
    expect(embedded(fs.readFileSync(result.data.html, 'utf8')).cases[0].testNotes).toBe(source.cases[0].testNotes);
    expect(source.result).toBe('FAIL'); expect(merged.result).toBe('FAIL');
    expect(fs.readFileSync(result.data.json)).toEqual(sourceBytes);
    const propagated = (data: ReportData) => Object.fromEntries(fields.map(field => [field,
      data.cases[0].acceptance!.document.scenarios[0].checks[0][field] ?? null]));
    expect(propagated(source)).toEqual(projectReportValue(copy).value);
    expect(propagated(merged)).toEqual(projectReportValue(copy).value);
  });
});
