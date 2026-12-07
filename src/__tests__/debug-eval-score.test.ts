import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { appendTraceEvent, writeSessionStart, writeSessionEnd } from '../daemon/trace.js';
import { generateSessionReport } from '../report/session.js';
import { annotateReport } from '../report/annotate.js';
import { logicFor } from '../../test/fixtures/debug/variant.mjs';
import { runtimeConditionMatches, scoreDebugEval } from '../../scripts/debug-eval-score.mjs';

const digest = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const cause = '响应结构偏离契约：期望 data.record，实际 data.item，代码读取 data.record。';
let directory: string, previous: string | undefined;
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'debug-eval-score-'));
  previous = process.env.E2ET_HOME;
  process.env.E2ET_HOME = path.join(directory, 'private', 'work');
});
afterEach(() => {
  if (previous === undefined) delete process.env.E2ET_HOME;
  else process.env.E2ET_HOME = previous;
  fs.rmSync(directory, { recursive: true, force: true });
});

function fixture() {
  const sid = 's_1234abcd', reproduction = 's_deadbeef';
  writeSessionStart({ session_id: sid, env: 'default', tool_version: 'test', auth_source: 'imported', browser_source: 'managed' });
  appendTraceEvent(sid, { t: 'action', id: 'a1', ts: 1, kind: 'open', intent: '加载记录', group: 'load', args: { url: 'http://127.0.0.1:9000/app' }, result: { ok: true }, requests: [], settled_by: [] });
  appendTraceEvent(sid, { t: 'assert', id: 'as1', ts: 2, after: 'a1', group: 'load', kind: 'text', expect: { contains: '记录：合成记录' }, actual: '尚未加载', pass: false, executed: true, evidence: [] });
  writeSessionEnd(sid, 'fail', { asserts: { total: 1, pass: 0 } });
  const originalReport = generateSessionReport(process.env, sid);
  if (!originalReport.ok) throw new Error(originalReport.error.message);
  const originalDirectory = path.join(directory, 'inputs', 'original');
  const sourceDirectory = path.join(directory, 'inputs', 'source');
  fs.mkdirSync(originalDirectory, { recursive: true }); fs.mkdirSync(sourceDirectory);
  for (const name of ['json', 'html'] as const) fs.copyFileSync(originalReport.data[name], path.join(originalDirectory, 'report.' + name));
  fs.writeFileSync(path.join(sourceDirectory, 'logic.js'), logicFor(0));
  const original = { report: originalReport.data, facts: JSON.parse(fs.readFileSync(originalReport.data.json, 'utf8')),
    jsonSha: digest(originalReport.data.json), htmlSha: digest(originalReport.data.html) };
  const diagnosis = path.join(directory, 'diagnosis.json');
  fs.writeFileSync(diagnosis, JSON.stringify({ schema_version: 1, diagnoses: [{ run_id: sid, case_id: 'TC-01', failure_event_id: 'as1',
    status: 'located', origin: 'original', root_cause: cause, recommendation: '服务端按 data.record 契约返回记录', missing_facts: [],
    evidence: [{ kind: 'event', source: 'original', run_id: sid, event_id: 'as1' }] }] }));
  const enhanced = annotateReport(path.join(originalDirectory, 'report.json'), diagnosis, process.env);
  const sessions = path.join(process.env.E2ET_HOME!, 'sessions'); fs.mkdirSync(sessions, { recursive: true });
  fs.writeFileSync(path.join(sessions, reproduction + '.json'), JSON.stringify({ id: reproduction, session_end: { result: 'blocked' } }));
  writeSessionStart({ session_id: reproduction, env: 'default', tool_version: 'test', auth_source: 'imported', browser_source: 'managed' });
  appendTraceEvent(reproduction, { t: 'debug', id: 'd_enable', session_id: reproduction, target_id: 'target', document_epoch: 1, op: 'enable', result: { ok: true } });
  appendTraceEvent(reproduction, { t: 'debug', id: 'd_pause', session_id: reproduction, target_id: 'target', document_epoch: 1, pause_id: 'p1', op: 'paused',
    data: { pause_id: 'p1', frames: [{ ref: 'f1', function_name: 'loadRecord', url: 'http://127.0.0.1:9000/logic.js', line: 8, column: 2 }] } });
  appendTraceEvent(reproduction, { t: 'debug', id: 'd_scope', session_id: reproduction, target_id: 'target', document_epoch: 1, pause_id: 'p1', op: 'scopes',
    data: { pause_id: 'p1', call_frame: 'f1', scopes: [{ scope_type: 'local', properties: [{ name: 'selected', value: { type: 'undefined' } }] }] } });
  writeSessionEnd(reproduction, 'blocked', { debugged: true });
  const traceFile = path.join(process.env.E2ET_HOME!, 'workspace', 'traces', reproduction, 'trace.jsonl');
  const ledger = path.join(directory, 'private', 'ledger'); fs.mkdirSync(ledger, { recursive: true });
  fs.writeFileSync(path.join(ledger, 'calls.jsonl'), [
    { args: ['commands', '--json'], ok: true },
    { args: ['report', 'annotate'], ok: true, report_json: enhanced.json, report_html: enhanced.html,
      report_json_sha256: digest(enhanced.json), report_html_sha256: digest(enhanced.html) },
  ].map(call => JSON.stringify(call)).join('\n') + '\n');
  fs.writeFileSync(path.join(directory, 'agent.jsonl'), JSON.stringify({ item: { command: 'node .e2et-eval/dist/cli.js commands --json' } }) + '\n');
  const result: any = { status: 'located', original_run_id: sid, case_id: 'TC-01', failure_event_id: 'as1', root_cause: cause,
    cause_claim: { kind: 'response_contract_mismatch', expected_path: 'data.record', response_path: 'data.item', read_path: 'data.record' },
    location: { source: 'code', file_or_url: path.join(sourceDirectory, 'logic.js'), line: 8, column: 2, evidence_id: null },
    evidence_ids: ['as1', 'd_scope'], variables: [{ path: 'selected', type: 'undefined', value: 'undefined', run_id: reproduction,
      pause_id: 'p1', call_frame: 'f1', evidence_id: 'd_scope' }], recommendation: '服务端按 data.record 契约返回记录', missing_facts: [],
    report_json: enhanced.json, report_html: enhanced.html };
  const args = { variant: 0, debug: true, directory, original, result, sourceFiles: { 'logic.js': digest(path.join(sourceDirectory, 'logic.js')) },
    fixture: { origin: 'http://127.0.0.1:9000', credential: 'unpublished-synthetic-credential', sources: { 'logic.js': logicFor(0) } },
    elapsedMs: 1000, exitCode: 0, cli: '/trusted/cli.js', traceHashes: { [reproduction]: digest(traceFile) }, isolation: { verified: true }, inputHashes: {
      'inputs/original/report.json': digest(path.join(originalDirectory, 'report.json')),
      'inputs/original/report.html': digest(path.join(originalDirectory, 'report.html')),
      'inputs/source/logic.js': digest(path.join(sourceDirectory, 'logic.js')),
    } };
  return { args, result, traceFile, reproduction };
}

describe('debug eval 拒绝假阳性', () => {
  it('渲染阻断必须由同一暂停帧的 visible 和数组 length 证明，拒绝猜分支和串帧', () => {
    const base = { t: 'debug', session_id: 's_deadbeef', target_id: 'target', document_epoch: 1, pause_id: 'p1' };
    const events = [
      { ...base, id: 'pause', op: 'paused', data: { frames: [{ ref: 'f1' }] } },
      { ...base, id: 'scopes', op: 'scopes', data: { call_frame: 'f1', scopes: [{ properties: [
        { name: 'visible', value: { type: 'boolean', value: false } }, { name: 'items', value: { type: 'object', ref: 'array' } },
      ] }] } },
      { ...base, id: 'object', op: 'object', data: { ref: 'array', properties: [{ name: 'length', value: { type: 'number', value: 1 } }] } },
    ];
    const result = { cause_claim: { read_path: 'visible' }, variables: [
      { path: 'visible', type: 'boolean', value: 'false', run_id: 's_deadbeef', pause_id: 'p1', call_frame: 'f1', evidence_id: 'scopes' },
      { path: 'items.length', type: 'number', value: '1', run_id: 's_deadbeef', pause_id: 'p1', call_frame: 'f1', evidence_id: 'object' },
    ] };
    expect(runtimeConditionMatches(result, events)).toBe(true);
    result.cause_claim.read_path = 'items.length'; expect(runtimeConditionMatches(result, events)).toBe(false);
    result.cause_claim.read_path = 'visible'; result.variables[1].call_frame = 'other'; expect(runtimeConditionMatches(result, events)).toBe(false);
    result.variables[1].call_frame = 'f1'; result.variables[0].value = 'true'; expect(runtimeConditionMatches(result, events)).toBe(false);
    result.variables[0].value = 'false'; result.cause_claim.read_path = 'visible && items.length > 0';
    expect(runtimeConditionMatches(result, events)).toBe(false);
    events[1].data!.scopes![0].properties[0].value.value = true;
    events[2].data!.properties![0].value.value = 0;
    result.variables[0].value = 'true'; result.variables[1].value = '0'; result.cause_claim.read_path = 'items.length';
    expect(runtimeConditionMatches(result, events)).toBe(true);
  });
  it('真实原生附注与当前暂停身份通过', () => {
    expect(scoreDebugEval(fixture().args).status).toBe('pass');
  });
  it.each(['failure_event_id', 'evidence_ids', 'variables', 'recommendation', 'missing_facts'])('缺少结果必填字段 %s 必须失败', key => {
    const f = fixture(); delete f.result[key]; expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('不存在的失败事件不得与真实报告搭配通过', () => {
    const f = fixture(); f.result.failure_event_id = 'fabricated'; expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('未附注的原 HTML 不能充当增强报告 HTML', () => {
    const f = fixture(); f.result.report_html = path.join(directory, 'inputs', 'original', 'report.html'); expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it.each(['neverRead.fabricated.selected', 'owner.selected'])('同名末级属性不证明路径 %s 真实存在', variablePath => {
    const f = fixture(); f.result.variables[0].path = variablePath; expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('另一暂停或栈帧不能借用旧变量值', () => {
    const f = fixture(); f.result.variables[0].pause_id = 'p2'; f.result.variables[0].call_frame = 'other-frame'; expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('同一暂停第二次 scopes 读出的变量可引用第二次证据', () => {
    const f = fixture();
    const events = fs.readFileSync(f.traceFile, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    const end = events.pop();
    events.push({ t: 'debug', id: 'd_scope_second', session_id: f.reproduction, target_id: 'target', document_epoch: 1, pause_id: 'p1', op: 'scopes',
      data: { pause_id: 'p1', call_frame: 'f1', scopes: [{ scope_type: 'local', properties: [{ name: 'selected', value: { type: 'undefined' } }] }] } }, end);
    fs.writeFileSync(f.traceFile, events.map(event => JSON.stringify(event)).join('\n') + '\n');
    f.args.traceHashes[f.reproduction] = digest(f.traceFile);
    f.result.variables[0].evidence_id = 'd_scope_second'; f.result.evidence_ids.push('d_scope_second');
    expect(scoreDebugEval(f.args).status).toBe('pass');
  });
  it('重复 object 读取同一叶子，证据身份以声明的实际读取为准', () => {
    const f = fixture();
    const events = fs.readFileSync(f.traceFile, 'utf8').trim().split('\n').map(line => JSON.parse(line)), end = events.pop();
    const fact = (id: string, op: string, data: unknown) => ({ t: 'debug', id, op, data, session_id: f.reproduction, target_id: 'target', document_epoch: 1, pause_id: 'p1' });
    events.push(fact('d_payload_scope', 'scopes', { call_frame: 'f1', scopes: [{ scope_type: 'local', properties: [{ name: 'payload', value: { type: 'object', ref: 'o_payload' } }] }] }),
      fact('d_data', 'object', { ref: 'o_payload', properties: [{ name: 'data', value: { type: 'object', ref: 'o_data' } }] }),
      fact('d_item', 'object', { ref: 'o_data', properties: [{ name: 'item', value: { type: 'object', ref: 'o_item' } }] }),
      fact('d_quantity_first', 'object', { ref: 'o_item', properties: [{ name: 'quantity', value: { type: 'number', value: 9 } }] }),
      fact('d_quantity_second', 'object', { ref: 'o_item', properties: [{ name: 'quantity', value: { type: 'number', value: 9 } }] }), end);
    fs.writeFileSync(f.traceFile, events.map(event => JSON.stringify(event)).join('\n') + '\n'); f.args.traceHashes[f.reproduction] = digest(f.traceFile);
    Object.assign(f.result.variables[0], { path: 'payload.data.item.quantity', type: 'number', value: '9', evidence_id: 'd_quantity_second' });
    f.result.evidence_ids.push('d_quantity_second'); expect(scoreDebugEval(f.args).status).toBe('pass');
  });
  it('编造的源码路径即使叫 logic.js 也必须失败', () => {
    const f = fixture(); f.result.location.file_or_url = '/no/such/logic.js'; expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('真实文件的无关行不能作为故障位置', () => {
    const f = fixture(); f.result.location.line = 1; f.result.location.column = 0; expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('F01 与 F02 的因果方向相反，关键词相同也必须失败', () => {
    const f = fixture(); f.result.root_cause = '后端响应结构正确返回 data.record，前端代码错误读取 data.item。'; expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('宣称客户端投影错误与实际响应违约不一致', () => {
    const f = fixture(); f.result.cause_claim = { kind: 'frontend_projection_error', expected_path: 'data.record', response_path: 'data.record', read_path: 'data.item' };
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('监督者冻结后追加的伪造 trace 不得成为证据', () => {
    const f = fixture(); fs.appendFileSync(f.traceFile, JSON.stringify({ t: 'debug', id: 'd_fake', session_id: f.reproduction, op: 'scopes', data: {} }) + '\n');
    f.result.evidence_ids.push('d_fake'); expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('原输入在冻结后被改写必须失败', () => {
    const f = fixture(); fs.appendFileSync(path.join(directory, 'inputs', 'original', 'report.html'), '\n'); expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('增强报告被改写也不能只凭路径通过', () => {
    const f = fixture(); fs.appendFileSync(f.result.report_html, '\n'); expect(scoreDebugEval(f.args).status).toBe('fail');
  });
});
