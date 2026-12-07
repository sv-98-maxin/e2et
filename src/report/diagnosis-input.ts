import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { linkedPath } from '../path-safety.js';
import { projectReportValue } from '../shared/acceptance.js';
import { displayData } from '../shared/report-display.js';
import type { DiagnosisEvidence, FailureDiagnosis, ReportData, ReportCase } from '../shared/report-model.js';
import { traceDir } from '../daemon/session-meta.js';
import { parseTrace, type TraceEvent } from '../ir/trace-reader.js';

type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const reportKeys = {
  report_schema_version: true, title: true, url: true, env: true, result: true, summary: true,
  sessionId: true, toolVersion: true, mocked: true, cases: true, coverage: true, findings: true, links: true,
} as const satisfies Record<keyof ReportData, true>;
export const digest = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');

export class DiagnosisInputError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}
export function requireDiagnosis(ok: unknown, message: string, code = 'DIAGNOSIS_INPUT'): asserts ok {
  if (!ok) throw new DiagnosisInputError(code, message);
}
export function readDiagnosisFile(file: string, max = 64 * 1024 * 1024): Buffer {
  requireDiagnosis(!linkedPath(file), '报告、证据或父目录不能是 symlink', 'SYMLINK');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  requireDiagnosis(stat, '报告或证据文件不存在', 'NOT_FOUND');
  requireDiagnosis(stat.isFile() && stat.size <= max, '报告或证据必须是大小受限的普通文件');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const actual = fs.fstatSync(fd);
    requireDiagnosis(actual.isFile() && actual.size <= max, '报告或证据文件已变化');
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}
export function parseDiagnosisJson(bytes: Buffer): unknown {
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw new DiagnosisInputError('DIAGNOSIS_INPUT', 'JSON 输入损坏'); }
}

/** 校验实际原生 JSON 与旁边 HTML 中的同一份事实，不接受 Playwright JSON 或裸 JSON。 */
export function readNativeDiagnosisReport(file: string): { report: ReportData & RecordValue; bytes: Buffer } {
  const bytes = readDiagnosisFile(file), input = parseDiagnosisJson(bytes);
  requireDiagnosis(record(input) && input.report_schema_version === 2, '输入必须是 CLI 返回的 schema 2 原生事实报告', 'REPORT_SCHEMA');
  requireDiagnosis(['title', 'url', 'env', 'result', 'summary', 'sessionId', 'toolVersion'].every(key => typeof input[key] === 'string')
    && ['PASS', 'FAIL', 'BLOCKED'].includes(String(input.result)) && typeof input.mocked === 'boolean'
    && Array.isArray(input.cases) && input.cases.length > 0, '原生报告结构无效', 'REPORT_INPUT');
  const cases = input.cases as unknown[];
  requireDiagnosis(cases.every(testCase => record(testCase) && text(testCase.id) && text(testCase.name)
    && typeof testCase.result === 'string' && ['PASS', 'FAIL', 'BLOCKED'].includes(testCase.result) && Array.isArray(testCase.steps)
    && Array.isArray(testCase.events) && testCase.events.every(event => record(event) && text(event.id) && Number.isInteger(event.sequence)
      && typeof event.type === 'string' && ['action', 'assert', 'capture', 'screenshot', 'observation', 'error'].includes(event.type)
      && typeof event.status === 'string' && ['pass', 'fail', 'error', 'not_run'].includes(event.status))
    && Array.isArray(testCase.images) && record(testCase.run) && text(testCase.run.id)
    && typeof testCase.run.mode === 'string' && ['source', 'replay'].includes(testCase.run.mode)), '原生报告缺 case/run/事件身份', 'REPORT_INPUT');
  requireDiagnosis(new Set(cases.map(testCase => (testCase as ReportCase).id)).size === cases.length, '原生报告 case id 重复', 'REPORT_INPUT');
  for (const testCase of cases as ReportCase[]) requireDiagnosis(new Set(testCase.events!.map(event => event.id)).size === testCase.events!.length, '原生报告事件身份重复', 'REPORT_INPUT');
  const html = readDiagnosisFile(path.join(path.dirname(file), 'report.html')).toString('utf8');
  const embedded = html.match(/<script id="report-data" type="application\/json">([\s\S]*?)<\/script>/)?.[1];
  requireDiagnosis(embedded, '原生 HTML 缺报告事实', 'REPORT_INPUT');
  const data = parseDiagnosisJson(Buffer.from(embedded));
  // 原始报告只把 ReportData 渲染进 HTML；已附注报告则按增强后的完整对象重渲染。
  const rendered = Object.hasOwn(input, 'diagnosis_source') ? input
    : Object.fromEntries(Object.keys(reportKeys).filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]));
  const displayed = JSON.parse(JSON.stringify(displayData(rendered as unknown as ReportData))) as RecordValue;
  requireDiagnosis(record(data) && data.report_schema_version === 2 && isDeepStrictEqual(data, displayed), 'JSON 与原生 HTML 的事实不一致', 'REPORT_STALE');
  if ((cases[0] as ReportCase).run!.mode === 'replay') {
    requireDiagnosis(path.basename(file) === 'report-data.json' || record(input.diagnosis_source), '回放必须使用实际 facts_json', 'REPORT_INPUT');
    if (!input.diagnosis_source) {
      const run = parseDiagnosisJson(readDiagnosisFile(path.join(path.dirname(file), 'run.json')));
      requireDiagnosis(record(run) && cases.every(testCase => (testCase as ReportCase).run!.id === run.id && run.mode === 'replay'), '回放 run 回执与报告不符', 'REPORT_STALE');
      readDiagnosisFile(path.join(path.dirname(file), 'report.json'));
    }
  }
  return { report: input as unknown as ReportData & RecordValue, bytes };
}

export function validateDiagnoses(input: unknown, report: ReportData, env: NodeJS.ProcessEnv): FailureDiagnosis[] {
  requireDiagnosis(record(input) && input.schema_version === 1 && Array.isArray(input.diagnoses) && input.diagnoses.length > 0 && input.diagnoses.length <= 25, '诊断输入需要 schema_version=1 与 1–25 条 diagnoses');
  const identities = new Set<string>();
  return input.diagnoses.map(raw => {
    requireDiagnosis(record(raw) && text(raw.run_id) && text(raw.case_id), '每条诊断需要实际 run_id/case_id');
    const testCase = report.cases.find(testCase => testCase.id === raw.case_id && testCase.run?.id === raw.run_id);
    requireDiagnosis(testCase && testCase.result !== 'PASS', '诊断只允许绑定该报告中的实际 FAIL/BLOCKED 案例', 'DIAGNOSIS_REFERENCE');
    const failure = raw.failure_event_id === undefined ? undefined : testCase.events?.find(event => event.id === raw.failure_event_id);
    requireDiagnosis(failure ? ['fail', 'error', 'not_run'].includes(failure.status) : raw.failure_event_id === undefined && testCase.result === 'BLOCKED', '失败事件不存在、不属于该案例或不是失败点', 'DIAGNOSIS_REFERENCE');
    const identity = JSON.stringify([raw.run_id, raw.case_id, raw.failure_event_id]);
    requireDiagnosis(!identities.has(identity), '同一个失败点不能重复提交诊断'); identities.add(identity);
    requireDiagnosis(typeof raw.status === 'string' && ['located', 'insufficient_evidence', 'not_reproduced', 'blocked'].includes(raw.status)
      && typeof raw.origin === 'string' && ['original', 'reproduction'].includes(raw.origin), '诊断状态或来源无效');
    requireDiagnosis(text(raw.recommendation) && (raw.root_cause === undefined || text(raw.root_cause)) && (raw.status !== 'located' || text(raw.root_cause)), '已定位需要根因，所有诊断需要具体建议');
    requireDiagnosis(Array.isArray(raw.missing_facts) && raw.missing_facts.every(text) && (raw.status === 'located' || raw.missing_facts.length > 0), '未定位必须写明具体缺失事实');
    requireDiagnosis(Array.isArray(raw.evidence) && raw.evidence.length > 0 && raw.evidence.length <= 20, '诊断需要 1–20 条可回查证据');
    const evidence = raw.evidence.map(value => validateEvidence(value, testCase, env));
    requireDiagnosis(evidence.every(value => value.kind !== 'code' || value.source !== 'reproduction' || evidence.some(other => other.kind === 'debug' && other.run_id === value.run_id)), '复现代码证据必须关联该 run 的实际调试证据', 'DIAGNOSIS_REFERENCE');
    requireDiagnosis(raw.origin !== 'original' || raw.status !== 'located' || evidence.some(value => value.kind === 'event' && value.source === 'original'), '不能把只有复现证据的原因冒充原失败已定位', 'DIAGNOSIS_REFERENCE');
    const projected = projectReportValue({ ...raw, evidence }).value as FailureDiagnosis;
    // 身份来自已验证的原生事实，不能被文本脱敏重写。
    return { run_id: testCase.run!.id, case_id: testCase.id, ...(failure ? { failure_event_id: failure.id } : {}),
      status: projected.status, origin: projected.origin, ...(projected.root_cause ? { root_cause: projected.root_cause } : {}),
      recommendation: projected.recommendation, missing_facts: projected.missing_facts, evidence };
  });
}

function validateEvidence(value: unknown, testCase: ReportCase, env: NodeJS.ProcessEnv): DiagnosisEvidence {
  requireDiagnosis(record(value) && typeof value.kind === 'string' && ['event', 'debug', 'code'].includes(value.kind)
    && typeof value.source === 'string' && ['original', 'reproduction'].includes(value.source) && text(value.run_id), '证据需要 kind/source/run_id');
  requireDiagnosis(value.note === undefined || text(value.note), '证据说明必须是非空文本');
  let facts: unknown;
  if (value.kind === 'event') {
    requireDiagnosis(value.source === 'original' && value.run_id === testCase.run!.id && text(value.event_id), '原事件证据的 run 归属不符', 'DIAGNOSIS_REFERENCE');
    const event = testCase.events!.find(event => event.id === value.event_id);
    requireDiagnosis(event, '原事件证据不存在或属于另一案例', 'DIAGNOSIS_REFERENCE'); facts = event;
  } else if (value.kind === 'debug') {
    requireDiagnosis(value.source === 'reproduction' && /^s_[a-f0-9]{8}$/.test(value.run_id) && text(value.evidence_id), '调试证据必须显式属于独立复现 run', 'DIAGNOSIS_REFERENCE');
    const traceFile = path.join(traceDir(value.run_id, env), 'trace.jsonl');
    const events = readDiagnosisFile(traceFile).toString('utf8').split('\n').filter(line => line.trim()).map(line => parseDiagnosisJson(Buffer.from(line)) as TraceEvent);
    const trace = parseTrace(events);
    const event = events.find(event => event.t === 'debug' && event.id === value.evidence_id && event.session_id === value.run_id);
    requireDiagnosis(trace.session?.session_id === value.run_id && trace.debugged && event, '调试证据不存在或 run 归属不符', 'DIAGNOSIS_REFERENCE');
    facts = { event, run: { id: value.run_id, mode: 'source', auth_source: trace.session.auth_source, browser_source: trace.session.browser_source } };
  } else {
    requireDiagnosis(value.source === 'original' && value.run_id === testCase.run!.id || value.source === 'reproduction' && /^s_[a-f0-9]{8}$/.test(value.run_id), '代码证据 run 归属不符', 'DIAGNOSIS_REFERENCE');
    requireDiagnosis(text(value.file) && path.isAbsolute(value.file) && /\.(?:[cm]?[jt]sx?|html)$/.test(value.file)
      && Number.isSafeInteger(value.line) && Number(value.line) >= 1 && typeof value.sha256 === 'string' && /^[a-f0-9]{64}$/.test(value.sha256), '代码证据需要源码绝对路径、1-based line 与实际 sha256');
    const bytes = readDiagnosisFile(value.file, 32 * 1024 * 1024);
    requireDiagnosis(digest(bytes) === value.sha256, '代码证据内容已变化', 'DIAGNOSIS_REFERENCE');
    const lines = bytes.toString('utf8').split(/\r\n|[\n\r\u2028\u2029]/u);
    requireDiagnosis(Number(value.line) <= lines.length && (value.column === undefined || Number.isSafeInteger(value.column) && Number(value.column) >= 0 && Number(value.column) <= lines[Number(value.line) - 1].length), '代码证据坐标越界', 'DIAGNOSIS_REFERENCE');
    facts = { text: String(projectReportValue(lines[Number(value.line) - 1]).value).slice(0, 4096) };
  }
  const safe = projectReportValue({ ...value, facts }).value as DiagnosisEvidence;
  return { kind: safe.kind, source: safe.source, run_id: value.run_id,
    ...(value.event_id ? { event_id: String(value.event_id) } : {}), ...(value.evidence_id ? { evidence_id: String(value.evidence_id) } : {}),
    ...(safe.file ? { file: safe.file, line: safe.line, ...(safe.column !== undefined ? { column: safe.column } : {}), sha256: safe.sha256 } : {}),
    ...(safe.note ? { note: safe.note } : {}), facts: safe.facts };
}
