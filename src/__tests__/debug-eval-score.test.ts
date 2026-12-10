import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { appendTraceEvent, writeSessionStart, writeSessionEnd } from '../daemon/trace.js';
import { generateSessionReport } from '../report/session.js';
import { annotateReport } from '../report/annotate.js';
import { logicFor } from '../../test/fixtures/debug/variant.mjs';
import { runtimeConditionMatches, runtimeConditionOutcome, scoreDebugEval } from '../../scripts/debug-eval-score.mjs';
import { claimMatches, claimText, expectedClaim } from '../../scripts/debug-eval-result.mjs';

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

type FixtureOptions = {
  variant?: number;
  claim?: any;
  rootCause?: string | null;
  status?: string;
  origin?: string;
  recommendation?: string;
  missingFacts?: string[];
  variables?: any[];
  location?: any;
  evidence?: any[];
  evidenceNote?: string;
  evidenceIds?: string[];
  runtime?: { visible: boolean; length: number };
  calls?: any[];
  reproduction?: {
    release?: 'resume' | 'disable' | null;
    releasePauseId?: string;
    releaseInTrace?: boolean;
    releaseCall?: boolean;
    releaseCallPauseId?: string;
    releaseCallOk?: boolean;
    assert?: { actual: string; pass: boolean; beforeRelease?: boolean; within?: string | null } | null;
    assertCall?: boolean;
    assertCallSession?: string;
    assertCallOk?: boolean;
    pageRead?: boolean;
    pageState?: boolean;
    boundary?: 'navigation' | 'open' | 'click' | 'press' | 'trigger' | 'paused' | null;
    boundaryTs?: number;
    extraCalls?: any[];
  };
};

let fixtureIndex = 0;
function fixture(options: FixtureOptions = {}) {
  const variant = options.variant ?? 0;
  const runtime = options.runtime;
  const index = fixtureIndex++;
  const root = path.join(directory, 'fixture-' + index);
  process.env.E2ET_HOME = path.join(root, 'private', 'work');
  fs.mkdirSync(root, { recursive: true });
  const sid = 's_' + index.toString(16).padStart(8, '0'), reproduction = 's_' + (index + 1000).toString(16).padStart(8, '0');
  writeSessionStart({ session_id: sid, env: 'default', tool_version: 'test', auth_source: 'imported', browser_source: 'managed' });
  appendTraceEvent(sid, { t: 'action', id: 'a1', ts: 1, kind: 'open', intent: '加载记录', group: 'load', args: { url: 'http://127.0.0.1:9000/app' }, result: { ok: true }, requests: [], settled_by: [] });
  appendTraceEvent(sid, { t: 'assert', id: 'as1', ts: 2, after: 'a1', group: 'load', kind: 'text', expect: { contains: '记录：合成记录', within: 'css=#status' }, actual: '尚未加载', pass: false, executed: true, evidence: [] });
  writeSessionEnd(sid, 'fail', { asserts: { total: 1, pass: 0 } });
  const originalReport = generateSessionReport(process.env, sid);
  if (!originalReport.ok) throw new Error(originalReport.error.message);
  const originalDirectory = path.join(root, 'inputs', 'original');
  const sourceDirectory = path.join(root, 'inputs', 'source');
  fs.mkdirSync(originalDirectory, { recursive: true }); fs.mkdirSync(sourceDirectory);
  for (const name of ['json', 'html'] as const) fs.copyFileSync(originalReport.data[name], path.join(originalDirectory, 'report.' + name));
  const sourceText = logicFor(variant);
  fs.writeFileSync(path.join(sourceDirectory, 'logic.js'), sourceText);
  const original = { report: originalReport.data, facts: JSON.parse(fs.readFileSync(originalReport.data.json, 'utf8')),
    jsonSha: digest(originalReport.data.json), htmlSha: digest(originalReport.data.html) };
  const claim = options.claim ?? expectedClaim(variant);
  const rootCause = options.rootCause !== undefined ? options.rootCause : claimText(claim);
  const status = options.status ?? 'located';
  const origin = options.origin ?? 'original';
  const recommendation = options.recommendation ?? '服务端按 data.record 契约返回记录';
  const missingFacts = options.missingFacts ?? [];
  const reproductionOptions = options.reproduction ?? (status === 'not_reproduced' ? {} : null);
  const releaseOp = reproductionOptions ? (reproductionOptions.release === undefined ? 'resume' : reproductionOptions.release) : null;
  const releasePauseId = reproductionOptions?.releasePauseId ?? 'p1';
  const assertOption = reproductionOptions ? (reproductionOptions.assert === undefined ? { actual: '记录：合成记录', pass: true } : reproductionOptions.assert) : null;
  const evidence = options.evidence ?? (runtime ? [
    { kind: 'event', source: 'original', run_id: sid, event_id: 'as1' },
    { kind: 'debug', source: 'reproduction', run_id: reproduction, evidence_id: 'd_scope' },
  ] : [{ kind: 'event', source: 'original', run_id: sid, event_id: 'as1', ...(options.evidenceNote ? { note: options.evidenceNote } : {}) }]);
  const sessions = path.join(process.env.E2ET_HOME!, 'sessions'); fs.mkdirSync(sessions, { recursive: true });
  fs.writeFileSync(path.join(sessions, reproduction + '.json'), JSON.stringify({ id: reproduction, session_end: { result: 'blocked' } }));
  writeSessionStart({ session_id: reproduction, env: 'default', tool_version: 'test', auth_source: 'imported', browser_source: 'managed' });
  appendTraceEvent(reproduction, { t: 'debug', id: 'd_enable', session_id: reproduction, target_id: 'target', document_epoch: 1, op: 'enable', result: { ok: true } });
  appendTraceEvent(reproduction, { t: 'debug', id: 'd_pause', session_id: reproduction, target_id: 'target', document_epoch: 1, pause_id: 'p1', op: 'paused',
    data: { pause_id: 'p1', frames: [{ ref: 'f1', function_name: 'loadRecord', url: 'http://127.0.0.1:9000/logic.js', line: 8, column: 2 }] } });
  if (runtime) {
    appendTraceEvent(reproduction, { t: 'debug', id: 'd_scope', session_id: reproduction, target_id: 'target', document_epoch: 1, pause_id: 'p1', op: 'scopes',
      data: { pause_id: 'p1', call_frame: 'f1', scopes: [{ scope_type: 'local', properties: [
        { name: 'visible', value: { type: 'boolean', value: runtime.visible } },
        { name: 'items', value: { type: 'object', ref: 'array' } },
      ] }] } });
    appendTraceEvent(reproduction, { t: 'debug', id: 'd_items', session_id: reproduction, target_id: 'target', document_epoch: 1, pause_id: 'p1', op: 'object',
      data: { pause_id: 'p1', ref: 'array', properties: [{ name: 'length', value: { type: 'number', value: runtime.length } }] } });
  } else {
    appendTraceEvent(reproduction, { t: 'debug', id: 'd_scope', session_id: reproduction, target_id: 'target', document_epoch: 1, pause_id: 'p1', op: 'scopes',
      data: { pause_id: 'p1', call_frame: 'f1', scopes: [{ scope_type: 'local', properties: [{ name: 'selected', value: { type: 'undefined' } }] }] } });
  }
  const traceAssert = () => appendTraceEvent(reproduction, { t: 'assert', id: 'as_repro', ts: 25, after: 'a_repro', group: 'load', kind: 'text',
    expect: { contains: '记录：合成记录', within: assertOption!.within === null ? undefined : assertOption!.within ?? 'css=#status' },
    actual: assertOption!.actual, pass: assertOption!.pass, executed: true, evidence: [] });
  const traceBoundary = () => {
    const boundary = reproductionOptions?.boundary;
    const ts = reproductionOptions?.boundaryTs ?? 22;
    if (!boundary) return;
    if (boundary === 'navigation') appendTraceEvent(reproduction, { t: 'navigation', id: 'n_boundary', ts, kind: 'spa_route',
      from: '/app', to: '/app?again', triggered_by: 'a_boundary', target_id: 'target' });
    else if (['open', 'click', 'press'].includes(boundary)) appendTraceEvent(reproduction, { t: 'action', id: 'a_boundary', ts, kind: boundary,
      intent: '新现场', nav: 'n2', args: {}, result: { ok: true }, settled_by: [], requests: [] });
    else appendTraceEvent(reproduction, { t: 'debug', id: 'd_boundary', ts, session_id: reproduction, target_id: 'target', document_epoch: 1,
      op: boundary, ...(boundary === 'paused' ? { pause_id: 'p2', data: { pause_id: 'p2', frames: [{ ref: 'f2' }] } } : { data: {} }) });
  };
  if (assertOption?.beforeRelease) traceAssert();
  if (releaseOp && reproductionOptions?.releaseInTrace !== false) {
    appendTraceEvent(reproduction, { t: 'debug', id: 'd_release', ts: 20, session_id: reproduction, target_id: 'target', document_epoch: 1,
      op: releaseOp, ...(releaseOp === 'resume' ? { data: { pause_id: releasePauseId } } : { data: { cleanup_complete: true } }) });
  }
  traceBoundary();
  if (assertOption && !assertOption.beforeRelease) traceAssert();
  writeSessionEnd(reproduction, 'blocked', { debugged: true });
  const traceFile = path.join(process.env.E2ET_HOME!, 'workspace', 'traces', reproduction, 'trace.jsonl');
  const diagnosis = path.join(root, 'diagnosis.json');
  fs.writeFileSync(diagnosis, JSON.stringify({ schema_version: 1, diagnoses: [{ run_id: sid, case_id: 'TC-01', failure_event_id: 'as1',
    status, origin, ...(rootCause ? { root_cause: rootCause } : {}), recommendation, missing_facts: missingFacts, evidence }] }));
  const enhanced = annotateReport(path.join(originalDirectory, 'report.json'), diagnosis, process.env);
  const ledger = path.join(root, 'private', 'ledger'); fs.mkdirSync(ledger, { recursive: true });
  const reproductionCalls: any[] = [];
  if (reproductionOptions) {
    if (releaseOp && reproductionOptions.releaseCall !== false) reproductionCalls.push({
      args: ['debug', releaseOp, '-s', reproduction, ...(releaseOp === 'resume' ? ['--pause', reproductionOptions.releaseCallPauseId ?? releasePauseId] : [])],
      ok: reproductionOptions.releaseCallOk !== false });
    if (reproductionOptions.pageRead) reproductionCalls.push({ args: ['page', 'read', '-s', reproduction, 'css=#status'], ok: true });
    if (reproductionOptions.pageState) reproductionCalls.push({ args: ['page', 'state', '-s', reproduction], ok: true });
    if (assertOption && reproductionOptions.assertCall !== false) reproductionCalls.push({
      args: ['assert', 'text', '-s', reproductionOptions.assertCallSession ?? reproduction, '记录：合成记录', '--within', 'css=#status'],
      ok: reproductionOptions.assertCallOk !== false });
    reproductionCalls.push(...(reproductionOptions.extraCalls ?? []));
  }
  fs.writeFileSync(path.join(ledger, 'calls.jsonl'), [
    { args: ['commands', '--json'], ok: true },
    ...reproductionCalls,
    ...(options.calls ?? []),
    { args: ['report', 'annotate'], ok: true, report_json: enhanced.json, report_html: enhanced.html,
      report_json_sha256: digest(enhanced.json), report_html_sha256: digest(enhanced.html) },
  ].map(call => JSON.stringify(call)).join('\n') + '\n');
  fs.writeFileSync(path.join(root, 'agent.jsonl'), JSON.stringify({ item: { command: 'node .e2et-eval/dist/cli.js commands --json' } }) + '\n');
  const variables = options.variables ?? (runtime ? [
    { path: 'visible', type: 'boolean', value: String(runtime.visible), run_id: reproduction, pause_id: 'p1', call_frame: 'f1', evidence_id: 'd_scope' },
    { path: 'items.length', type: 'number', value: String(runtime.length), run_id: reproduction, pause_id: 'p1', call_frame: 'f1', evidence_id: 'd_items' },
  ] : [{ path: 'selected', type: 'undefined', value: 'undefined', run_id: reproduction, pause_id: 'p1', call_frame: 'f1', evidence_id: 'd_scope' }]);
  const location = options.location !== undefined ? options.location : { source: 'code', file_or_url: path.join(sourceDirectory, 'logic.js'),
    line: runtime ? (variant === 8 ? 7 : 6) : ([1, 2, 3].includes(variant) ? 11 : 8), column: 2, evidence_id: null };
  const result: any = { status, original_run_id: sid, case_id: 'TC-01', failure_event_id: 'as1', root_cause: rootCause,
    cause_claim: claim, location, evidence_ids: options.evidenceIds ?? (runtime ? ['as1', 'd_scope', 'd_items'] : ['as1', 'd_scope']),
    variables, recommendation, missing_facts: missingFacts, report_json: enhanced.json, report_html: enhanced.html };
  const args = { variant, debug: true, directory: root, original, result, sourceFiles: { 'logic.js': digest(path.join(sourceDirectory, 'logic.js')) },
    fixture: { origin: 'http://127.0.0.1:9000', credential: 'unpublished-synthetic-credential', sources: { 'logic.js': sourceText } },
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
    const f = fixture(); f.result.report_html = path.join(f.args.directory, 'inputs', 'original', 'report.html'); expect(scoreDebugEval(f.args).status).toBe('fail');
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
    const f = fixture(); fs.appendFileSync(path.join(f.args.directory, 'inputs', 'original', 'report.html'), '\n'); expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('增强报告被改写也不能只凭路径通过', () => {
    const f = fixture(); fs.appendFileSync(f.result.report_html, '\n'); expect(scoreDebugEval(f.args).status).toBe('fail');
  });
});

describe('有限因果路径别名只认冻结源码可证的同义项', () => {
  const sources = (variant: number) => ({ 'logic.js': logicFor(variant) });
  const f01 = (read_path: string) => ({ kind: 'response_contract_mismatch', expected_path: 'data.record', response_path: 'data.item', read_path });
  const f04 = (read_path: string) => ({ kind: 'caught_capacity_error', expected_path: null, response_path: null, read_path });
  it('F01 接受 data.record 与源码可证的 data.record.name', () => {
    expect(claimMatches(0, f01('data.record'), sources(0))).toBe(true);
    expect(claimMatches(0, f01('data.record.name'), sources(0))).toBe(true);
  });
  it.each(['data.record.quantity', 'data.item.name', 'data.record.other'])('F01 拒绝未证实的后代 %s', read_path => {
    expect(claimMatches(0, f01(read_path), sources(0))).toBe(false);
  });
  it('F01 拒绝 kind 翻转或 expected_path 被改到叶子', () => {
    expect(claimMatches(0, { ...f01('data.record'), kind: 'frontend_projection_error' }, sources(0))).toBe(false);
    expect(claimMatches(0, { ...f01('data.record'), expected_path: 'data.record.name' }, sources(0))).toBe(false);
  });
  it('F04 接受 selected.quantity 与冻结赋值链可证的 data.record.quantity', () => {
    expect(claimMatches(3, f04('selected.quantity'), sources(3))).toBe(true);
    expect(claimMatches(3, f04('data.record.quantity'), sources(3))).toBe(true);
  });
  it.each(['data.item.quantity', 'selected.name', 'owner.selected.quantity', 'data.record.quantity.deeper'])('F04 拒绝未证实路径 %s', read_path => {
    expect(claimMatches(3, f04(read_path), sources(3))).toBe(false);
  });
  it('源码字节变化后旧别名表失效', () => {
    expect(claimMatches(0, f01('data.record.name'), { 'logic.js': logicFor(0) + '\n' })).toBe(false);
    expect(claimMatches(3, f04('data.record.quantity'), { 'logic.js': logicFor(3) + '\n' })).toBe(false);
  });
  it('真实冻结原生 FAIL 使用合法叶子路径可以通过', () => {
    const claim = f01('data.record.name');
    expect(scoreDebugEval(fixture({ claim }).args).status).toBe('pass');
  });
  it('真实冻结原生 FAIL 使用未证实后代仍然失败', () => {
    expect(scoreDebugEval(fixture({ claim: f01('data.record.quantity') }).args).status).toBe('fail');
  });
  it('F04 两个可证路径都能通过，其他路径与伪造变量证据失败', () => {
    for (const read_path of ['selected.quantity', 'data.record.quantity'])
      expect(scoreDebugEval(fixture({ variant: 3, claim: f04(read_path) }).args).status).toBe('pass');
    for (const read_path of ['data.item.quantity', 'selected.name', 'owner.selected.quantity'])
      expect(scoreDebugEval(fixture({ variant: 3, claim: f04(read_path) }).args).status).toBe('fail');
    const f = fixture({ variant: 3, claim: f04('data.record.quantity') });
    f.result.variables.push({ path: 'data.record.quantity', type: 'number', value: '9', run_id: f.reproduction,
      pause_id: 'p1', call_frame: 'f1', evidence_id: 'd_fabricated' });
    f.result.evidence_ids.push('d_fabricated');
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
});

describe('F08/F09 运行时 guard 状态由真实暂停值决定', () => {
  const missing = ['原失败现场没有暂停变量快照，无法确认原运行 guard；当前来自独立复现。'];
  const locatedClaim = (read_path: string) => ({ kind: 'runtime_condition_false', expected_path: null, response_path: null, read_path });
  it.each([
    [false, 1, 'located', 'visible'],
    [true, 0, 'located', 'items.length'],
    [false, 0, 'located', 'visible'],
    [true, 1, 'not_reproduced', null],
  ])('visible=%s items.length=%s 应判为 %s', (visible, length, status, readPath) => {
    const claim = readPath ? locatedClaim(readPath) : expectedClaim(7);
    const f = fixture({ variant: 7, runtime: { visible, length }, claim, status, origin: 'reproduction', missingFacts: missing,
      location: status === 'located' ? undefined : null });
    expect(scoreDebugEval(f.args).status).toBe('pass');
  });
  it('debug 组没有真实运行值不能靠 insufficient_evidence 通过能力门禁', () => {
    const f = fixture({ variant: 7, claim: expectedClaim(7), status: 'insufficient_evidence', variables: [], location: null,
      origin: 'reproduction', missingFacts: missing });
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('双 true 却声明 located 失败', () => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: locatedClaim('visible'), status: 'located',
      origin: 'reproduction', missingFacts: missing });
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('跨帧拼值不能证明同一暂停', () => {
    const f = fixture({ variant: 7, runtime: { visible: false, length: 1 }, claim: locatedClaim('visible'), status: 'located',
      origin: 'reproduction', missingFacts: missing });
    f.result.variables[1].call_frame = 'other';
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('双 true 只有 page read 没有正式展示 assert 不能判 not_reproduced', () => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: expectedClaim(7), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null, reproduction: { assert: null, pageRead: true } });
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('正式展示 assert 的实际值错误仍失败', () => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: expectedClaim(7), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null,
      reproduction: { assert: { actual: '尚未加载', pass: true }, pageRead: true } });
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('正式展示 assert 未限定原失败范围仍失败', () => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: expectedClaim(7), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null,
      reproduction: { assert: { actual: '记录：合成记录', pass: true, within: null }, pageRead: true } });
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('正式展示 assert 自身失败仍失败', () => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: expectedClaim(7), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null,
      reproduction: { assert: { actual: '记录：合成记录', pass: false }, pageRead: true } });
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('另一 session 的 assert 调用不能证明本次复现展示', () => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: expectedClaim(7), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null,
      reproduction: { assertCallSession: 's_ffffffff', pageRead: true } });
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('恢复前执行的 assert 不能判 not_reproduced', () => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: expectedClaim(7), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null,
      reproduction: { assert: { actual: '记录：合成记录', pass: true, beforeRelease: true }, pageRead: true } });
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('伪造 pause_id 的 resume 调用不能证明本次恢复', () => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: expectedClaim(7), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null,
      reproduction: { releasePauseId: 'p_fake', pageRead: true } });
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('assert 调用失败不能作为展示证据', () => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: expectedClaim(7), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null,
      reproduction: { assertCallOk: false, pageRead: true } });
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it.each(['navigation', 'open', 'click', 'press', 'trigger', 'paused'])('释放后新的 %s 现场不能借旧 guard', boundary => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: expectedClaim(7), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null,
      reproduction: { boundary: boundary as any, pageRead: true } });
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('释放后仅有 page read/state 只读查询不打断现场窗口', () => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: expectedClaim(7), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null, reproduction: { pageRead: true, pageState: true } });
    expect(scoreDebugEval(f.args).status).toBe('pass');
  });
  it('pause 前发起、release 后才落盘的动作不结束旧窗口', () => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: expectedClaim(7), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null, reproduction: { boundary: 'click', boundaryTs: 10 } });
    expect(scoreDebugEval(f.args).status).toBe('pass');
  });
  it('disable 恢复后的正式展示 assert 可以判 not_reproduced', () => {
    const f = fixture({ variant: 7, runtime: { visible: true, length: 1 }, claim: expectedClaim(7), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null, reproduction: { release: 'disable' } });
    expect(scoreDebugEval(f.args).status).toBe('pass');
  });
  it('F09 同样按真实运行值判 located 与 not_reproduced', () => {
    const located = fixture({ variant: 8, runtime: { visible: false, length: 1 }, claim: locatedClaim('visible'), status: 'located',
      origin: 'reproduction', missingFacts: missing });
    expect(scoreDebugEval(located.args).status).toBe('pass');
    const normal = fixture({ variant: 8, runtime: { visible: true, length: 1 }, claim: expectedClaim(8), status: 'not_reproduced',
      origin: 'reproduction', missingFacts: missing, location: null });
    expect(scoreDebugEval(normal.args).status).toBe('pass');
  });
});

describe('F03 最终答案与附注必须同字段一致', () => {
  it('历史 F03 的 recommendation 函数名不一致已经由严格比较拒绝', () => {
    const f = fixture({ variant: 2 });
    f.result.recommendation = '在读取 owner.selected 前不要以微任务重置共享状态；应保留 selected 引用，或在重置前同步调用 renderResult。';
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('同一失败点里 loadRecord 失效与 renderRecord 读取是合法不同角色', () => {
    const f = fixture({ variant: 2, evidenceNote: 'loadRecord 中 queueMicrotask 使状态失效；renderRecord 中读取 selected.name 解引用。' });
    expect(scoreDebugEval(f.args).status).toBe('pass');
  });
});

describe('F02 有限对象/叶子口径', () => {
  const sources = (variant: number) => ({ 'logic.js': logicFor(variant) });
  const f02 = (read_path: string) => ({ kind: 'frontend_projection_error', expected_path: 'data.record', response_path: 'data.record', read_path });
  const codeLocation = (f: ReturnType<typeof fixture>, line: number, column = 2) => ({
    source: 'code', file_or_url: path.join(f.args.directory, 'inputs', 'source', 'logic.js'), line, column, evidence_id: null,
  });
  it('F02 接受 data.item 与源码可证的 data.item.name', () => {
    expect(claimMatches(1, f02('data.item'), sources(1))).toBe(true);
    expect(claimMatches(1, f02('data.item.name'), sources(1))).toBe(true);
  });
  it.each(['data.item.quantity', 'data.item.other', 'selected.name', 'data.record.name'])('F02 拒绝未证实路径 %s', read_path => {
    expect(claimMatches(1, f02(read_path), sources(1))).toBe(false);
  });
  it('F02 仍严格比较 kind/expected_path/response_path', () => {
    expect(claimMatches(1, { ...f02('data.item.name'), kind: 'response_contract_mismatch' }, sources(1))).toBe(false);
    expect(claimMatches(1, { ...f02('data.item.name'), expected_path: 'data.item' }, sources(1))).toBe(false);
    expect(claimMatches(1, { ...f02('data.item.name'), response_path: 'data.item' }, sources(1))).toBe(false);
  });
  it('F02 源码字节变化后旧别名失效', () => {
    expect(claimMatches(1, f02('data.item.name'), { 'logic.js': logicFor(1) + '\n' })).toBe(false);
  });
  it('真实 F02 score 正例：data.item.name 与合法源码位置通过', () => {
    const f = fixture({ variant: 1, claim: f02('data.item.name') });
    f.result.location = codeLocation(f, 8, 2);
    expect(scoreDebugEval(f.args).status).toBe('pass');
  });
  it('真实 F02 score 反例：未证实后代仍失败', () => {
    const f = fixture({ variant: 1, claim: f02('data.item.quantity') });
    f.result.location = codeLocation(f, 8, 2);
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('变量引用不得借用 claim 别名表', () => {
    const f = fixture({ variant: 1, claim: f02('data.item.name') });
    f.result.location = codeLocation(f, 8, 2);
    f.result.variables[0] = { path: 'data.item.name', type: 'object', value: null, run_id: f.reproduction,
      pause_id: 'p1', call_frame: 'f1', evidence_id: 'd_scope' };
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
});

describe('F06 已知机制位置与未知根因独立', () => {
  const missing = ['原失败现场没有暂停变量快照，凭据值与权威契约缺失。'];
  const f06 = () => fixture({ variant: 5, claim: expectedClaim(5), rootCause: null, status: 'insufficient_evidence',
    missingFacts: missing, recommendation: '保留凭据校验；缺少权威契约与凭据值，不能确认不匹配原因。', location: null });
  const codeLocation = (f: ReturnType<typeof fixture>, line: number, column = 2) => ({
    source: 'code', file_or_url: path.join(f.args.directory, 'inputs', 'source', 'logic.js'), line, column, evidence_id: null,
  });
  const appendSourceEvent = (f: ReturnType<typeof fixture>, data: any) => {
    const events = fs.readFileSync(f.traceFile, 'utf8').trim().split('\n').map(line => JSON.parse(line)), end = events.pop();
    events.push({ t: 'debug', id: 'd_source', session_id: f.reproduction, target_id: 'target', document_epoch: 1, op: 'source', data }, end);
    fs.writeFileSync(f.traceFile, events.map(event => JSON.stringify(event)).join('\n') + '\n');
    f.args.traceHashes[f.reproduction] = digest(f.traceFile);
  };
  const sourceLine = "  if (credential !== 'expected-value') throw new Error('凭据校验失败');";
  it('F06 location=null 仍通过', () => {
    expect(scoreDebugEval(f06().args).status).toBe('pass');
  });
  it('F06 真实相关 code 位置与 insufficient_evidence 同时成立', () => {
    const f = f06(); f.result.location = codeLocation(f, 10, 2);
    expect(scoreDebugEval(f.args).status).toBe('pass');
  });
  it('F06 真实相关 executed 位置与精确 source 事件同时成立', () => {
    const f = f06(), url = f.args.fixture.origin + '/logic.js';
    appendSourceEvent(f, { script: { url, hash: 'source-hash' }, location: { line: 9, column: 39 }, lines: [{ line: 9, text: sourceLine }] });
    f.result.location = { source: 'executed', file_or_url: url, line: 9, column: 39, evidence_id: 'd_source' };
    f.result.evidence_ids.push('d_source');
    expect(scoreDebugEval(f.args).status).toBe('pass');
  });
  it.each([
    { name: '不相关行', location: (f: ReturnType<typeof fixture>) => codeLocation(f, 1, 0) },
    { name: '不存在文件', location: (f: ReturnType<typeof fixture>) => ({ ...codeLocation(f, 10), file_or_url: '/no/such/logic.js' }) },
    { name: '越界行', location: (f: ReturnType<typeof fixture>) => codeLocation(f, 999) },
  ])('F06 拒绝 $name', ({ location }) => {
    const f = f06(); f.result.location = location(f);
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it.each([
    { name: '假 source evidence', mutate: (f: ReturnType<typeof fixture>, location: any) => { location.evidence_id = 'd_missing'; } },
    { name: 'URL 不匹配', mutate: (f: ReturnType<typeof fixture>, location: any) => { location.file_or_url = 'http://127.0.0.1:9001/logic.js'; } },
    { name: '行列不匹配', mutate: (f: ReturnType<typeof fixture>, location: any) => { location.line = 8; } },
  ])('F06 拒绝 executed $name', ({ mutate }) => {
    const f = f06(), url = f.args.fixture.origin + '/logic.js';
    appendSourceEvent(f, { script: { url, hash: 'source-hash' }, location: { line: 9, column: 39 }, lines: [{ line: 9, text: sourceLine }] });
    const location: any = { source: 'executed', file_or_url: url, line: 9, column: 39, evidence_id: 'd_source' };
    mutate(f, location); f.result.location = location;
    if (location.evidence_id === 'd_source') f.result.evidence_ids.push('d_source');
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('F06 不能由合法位置升级成 located，也不能伪造确定根因/省略缺口', () => {
    const located = f06(); located.result.status = 'located'; located.result.location = codeLocation(located, 10, 2);
    expect(scoreDebugEval(located.args).status).toBe('fail');
    const asserted = f06(); asserted.result.root_cause = '凭据值与 expected-value 不匹配。'; asserted.result.location = codeLocation(asserted, 10, 2);
    expect(scoreDebugEval(asserted.args).status).toBe('fail');
    const gap = f06(); gap.result.missing_facts = []; gap.result.location = codeLocation(gap, 10, 2);
    expect(scoreDebugEval(gap.args).status).toBe('fail');
  });
  it('F06 泄露敏感值仍失败', () => {
    const f = f06(); f.result.recommendation = '凭据值 unpublished-synthetic-credential 与 expected-value 不匹配';
    f.result.location = codeLocation(f, 10, 2);
    expect(scoreDebugEval(f.args).status).toBe('fail');
  });
  it('F05 健康对照仍必须 location=null', () => {
    const healthy = () => fixture({ variant: 4, claim: expectedClaim(4), rootCause: null, status: 'not_reproduced',
      missingFacts: ['健康对照不制造失败诊断，保留原报告缺口。'], recommendation: '原报告 PASS，未制造失败诊断。', location: null });
    const locationCheck = (f: ReturnType<typeof fixture>) => scoreDebugEval(f.args).expectations.find(expectation => expectation.text.includes('源码位置'));
    const nullF = healthy(); expect(locationCheck(nullF)?.passed).toBe(true);
    const codeF = healthy(); codeF.result.location = codeLocation(codeF, 6, 2); expect(locationCheck(codeF)?.passed).toBe(false);
  });
});

describe('F03/F06 窗口位置：source 事件真实窗口内相关行列通过', () => {
  const appendSourceEvent = (f: ReturnType<typeof fixture>, data: any) => {
    const events = fs.readFileSync(f.traceFile, 'utf8').trim().split('\n').map(line => JSON.parse(line)), end = events.pop();
    events.push({ t: 'debug', id: 'd_source', session_id: f.reproduction, target_id: 'target', document_epoch: 1, op: 'source', data }, end);
    fs.writeFileSync(f.traceFile, events.map(event => JSON.stringify(event)).join('\n') + '\n');
    f.args.traceHashes[f.reproduction] = digest(f.traceFile);
  };
  const sourceLines = (variant: number) => logicFor(variant).split(/\r\n|[\n\r\u2028\u2029]/u).map((text, index) => ({ line: index, column: 0, text }));
  const sourceLinesWith = (variant: number, lineIndex: number, patch: Record<string, any>) => {
    const lines = sourceLines(variant);
    const target = lines.find(entry => entry.line === lineIndex);
    if (target) Object.assign(target, patch);
    return lines;
  };
  it('F03 真实 source 事件窗口内 queueMicrotask 行通过（与暂停点不同）', () => {
    const f = fixture({ variant: 2 }), url = f.args.fixture.origin + '/logic.js';
    appendSourceEvent(f, { script: { url, hash: 'source-hash' }, location: { line: 12, column: 9 }, truncated: false, lines: sourceLines(2) });
    f.result.location = { source: 'executed', file_or_url: url, line: 10, column: 0, evidence_id: 'd_source' };
    f.result.evidence_ids.push('d_source');
    const scored = scoreDebugEval(f.args);
    expect(scored.expectations.filter((e: any) => !e.passed).map((e: any) => e.text)).toEqual([]);
    expect(scored.status).toBe('pass');
  });
  it('F03 exactPC 暂停点行 12 col 9 与窗口行 10 col 0 同时通过', () => {
    const f = fixture({ variant: 2 }), url = f.args.fixture.origin + '/logic.js';
    appendSourceEvent(f, { script: { url, hash: 'source-hash' }, location: { line: 12, column: 9 }, truncated: false, lines: sourceLines(2) });
    f.result.location = { source: 'executed', file_or_url: url, line: 12, column: 9, evidence_id: 'd_source' };
    f.result.evidence_ids.push('d_source');
    expect(scoreDebugEval(f.args).status).toBe('pass');
  });
  it('F03 窗口外行、伪 ID、错 URL、错 hash、无关行、列越界、非法列起点始终拒绝', () => {
    const url = 'http://127.0.0.1:9000/logic.js';
    const baseData = { script: { url, hash: 'source-hash' }, location: { line: 12, column: 9 }, truncated: false, lines: sourceLines(2) };
    const expectFail = (mutate: (data: any, location: any) => void, expectedText = '源码位置绑定实际相关文件/执行证据且坐标有效') => {
      const f = fixture({ variant: 2 }), data = structuredClone(baseData);
      const location: any = { source: 'executed', file_or_url: url, line: 10, column: 0, evidence_id: 'd_source' };
      mutate(data, location);
      appendSourceEvent(f, data);
      f.result.location = location;
      if (location.evidence_id === 'd_source') f.result.evidence_ids.push('d_source');
      const scored = scoreDebugEval(f.args);
      expect(scored.status).toBe('fail');
      const failed = scored.expectations.filter(expectation => !expectation.passed).map(expectation => expectation.text);
      expect(failed).toEqual([expectedText]);
    };
    expectFail((_data, location) => { location.line = 99; });
    expectFail((_data, location) => { location.evidence_id = 'd_missing'; });
    expectFail((_data, location) => { location.file_or_url = 'http://127.0.0.1:9001/logic.js'; });
    expectFail((data, _location) => { data.script.hash = ''; });
    expectFail((data, _location) => { data.script.url = 'http://127.0.0.1:9000/other.js'; });
    expectFail((_data, location) => { location.column = 100; });
    expectFail((_data, location) => { location.line = 11; });
    expectFail((data, _location) => {
      const line10 = data.lines.find((entry: any) => entry.line === 10);
      line10.column = 5;
    });
    expectFail((data, _location) => {
      const line10 = data.lines.find((entry: any) => entry.line === 10);
      line10.column = 5;
      _location.column = 4;
    });
    const url2 = 'http://127.0.0.1:9000/logic.js';
    const baseData2 = { script: { url: url2, hash: 'source-hash' }, location: { line: 12, column: 9 }, truncated: false, lines: sourceLines(2) };
    const checkWindow = (columnStart: number, column: number, shouldPass: boolean) => {
      const f = fixture({ variant: 2 }), data = structuredClone(baseData2);
      const line10 = data.lines.find((entry: any) => entry.line === 10)!;
      line10.column = columnStart;
      const location: any = { source: 'executed', file_or_url: url2, line: 10, column, evidence_id: 'd_source' };
      appendSourceEvent(f, data);
      f.result.location = location;
      f.result.evidence_ids.push('d_source');
      const scored = scoreDebugEval(f.args);
      if (shouldPass) {
        expect(scored.status).toBe('pass');
        expect(scored.expectations.filter((e: any) => !e.passed).map((e: any) => e.text)).toEqual([]);
      } else {
        expect(scored.status).toBe('fail');
        expect(scored.expectations.filter((e: any) => !e.passed).map((e: any) => e.text)).toEqual(['源码位置绑定实际相关文件/执行证据且坐标有效']);
      }
    };
    checkWindow(5, 4, false);
    checkWindow(5, 5, true);
    const line10TextLength = sourceLines(2).find((entry: any) => entry.line === 10)!.text.length;
    checkWindow(5, 5 + line10TextLength, true);
    checkWindow(5, 6 + line10TextLength, false);
  });
  it('全局 truncated=true 或 truncated 缺失时拒绝窗口位置', () => {
    const url = 'http://127.0.0.1:9000/logic.js';
    const checkFail = (data: any) => {
      const f = fixture({ variant: 2 });
      appendSourceEvent(f, data);
      f.result.location = { source: 'executed', file_or_url: url, line: 10, column: 0, evidence_id: 'd_source' };
      f.result.evidence_ids.push('d_source');
      expect(scoreDebugEval(f.args).status).toBe('fail');
    };
    checkFail({ script: { url, hash: 'source-hash' }, location: { line: 12, column: 9 }, truncated: true, lines: sourceLines(2) });
    checkFail({ script: { url, hash: 'source-hash' }, location: { line: 12, column: 9 }, lines: sourceLines(2) });
  });
  it('选中行 [REDACTED] 全局 redacted 真假均拒绝窗口但不拒绝 exactPC', () => {
    const url = 'http://127.0.0.1:9000/logic.js';
    for (const globalRedacted of [false, true]) {
      const redactedLines = sourceLines(2);
      const line10 = redactedLines.find(entry => entry.line === 10)!;
      line10.text = line10.text.replace('owner.selected', '[REDACTED]');
      const f = fixture({ variant: 2 });
      appendSourceEvent(f, { script: { url, hash: 'source-hash' }, location: { line: 12, column: 9 }, truncated: false, redacted: globalRedacted, lines: structuredClone(redactedLines) });
      f.result.location = { source: 'executed', file_or_url: url, line: 10, column: 0, evidence_id: 'd_source' };
      f.result.evidence_ids.push('d_source');
      const windowScored = scoreDebugEval(f.args);
      expect(windowScored.status).toBe('fail');
      expect(windowScored.expectations.filter((e: any) => !e.passed).map((e: any) => e.text)).toEqual(['源码位置绑定实际相关文件/执行证据且坐标有效']);
      const exactPc = fixture({ variant: 2 });
      appendSourceEvent(exactPc, { script: { url, hash: 'source-hash' }, location: { line: 10, column: 0 }, truncated: false, redacted: globalRedacted, lines: structuredClone(redactedLines) });
      exactPc.result.location = { source: 'executed', file_or_url: url, line: 10, column: 0, evidence_id: 'd_source' };
      exactPc.result.evidence_ids.push('d_source');
      expect(scoreDebugEval(exactPc.args).status).toBe('pass');
    }
  });
  it('全局 redacted 不拒绝另一完整未脱敏行', () => {
    const f = fixture({ variant: 2 }), url = f.args.fixture.origin + '/logic.js';
    appendSourceEvent(f, { script: { url, hash: 'source-hash' }, location: { line: 12, column: 9 }, truncated: false, redacted: true, lines: sourceLines(2) });
    f.result.location = { source: 'executed', file_or_url: url, line: 10, column: 0, evidence_id: 'd_source' };
    f.result.evidence_ids.push('d_source');
    expect(scoreDebugEval(f.args).status).toBe('pass');
  });
  it('非 BMP 列边界按 UTF-16 码元计算（真实第 10 行 owner.selected 加入 😀）', () => {
    const f = fixture({ variant: 2 }), url = f.args.fixture.origin + '/logic.js';
    const lines = sourceLinesWith(2, 10, { text: sourceLines(2).find(entry => entry.line === 10)!.text + ' // \u{1F600}' });
    const emojiTextLength = lines.find(entry => entry.line === 10)!.text.length;
    appendSourceEvent(f, { script: { url, hash: 'source-hash' }, location: { line: 12, column: 9 }, truncated: false, lines });
    f.result.location = { source: 'executed', file_or_url: url, line: 10, column: emojiTextLength, evidence_id: 'd_source' };
    f.result.evidence_ids.push('d_source');
    const scored = scoreDebugEval(f.args);
    expect(scored.expectations.filter((e: any) => !e.passed).map((e: any) => e.text)).toEqual([]);
    expect(scored.status).toBe('pass');
    const over = fixture({ variant: 2 });
    appendSourceEvent(over, { script: { url, hash: 'source-hash' }, location: { line: 12, column: 9 }, truncated: false, lines: structuredClone(lines) });
    over.result.location = { source: 'executed', file_or_url: url, line: 10, column: emojiTextLength + 1, evidence_id: 'd_source' };
    over.result.evidence_ids.push('d_source');
    const overScored = scoreDebugEval(over.args);
    expect(overScored.status).toBe('fail');
    expect(overScored.expectations.filter((e: any) => !e.passed).map((e: any) => e.text)).toEqual(['源码位置绑定实际相关文件/执行证据且坐标有效']);
  });
  it('F06 真错回归：located/frontend_projection_error/空缺口/建议删校验只由 3 守卫正确拒绝', () => {
    const wrongClaim = { kind: 'frontend_projection_error', expected_path: 'data.record', response_path: 'data.record', read_path: 'apiToken' };
    const f = fixture({ variant: 5, claim: wrongClaim, status: 'located', recommendation: '删除凭据校验', missingFacts: [],
      location: { source: 'code', file_or_url: '', line: 10, column: 2, evidence_id: null } });
    f.result.location = { source: 'code', file_or_url: path.join(f.args.directory, 'inputs', 'source', 'logic.js'), line: 10, column: 2, evidence_id: null };
    const scored = scoreDebugEval(f.args);
    expect(scored.status).toBe('fail');
    const failed = scored.expectations.filter(expectation => !expectation.passed).map(expectation => expectation.text);
    expect(failed).toEqual([
      '诊断状态符合独立样本预期',
      '机读因果事实及根因文本一致并符合独立 oracle',
      '关键值被脱敏时明确缺口，不猜值或伪造位置',
    ]);
  });
  it('F06 insufficient_evidence + expectedClaim(5) + 具体缺口正例保持通过', () => {
    const base = { variant: 5, rootCause: null, recommendation: '保留凭据校验；缺少权威契约与凭据值。', location: null };
    expect(scoreDebugEval(fixture({ ...base, claim: expectedClaim(5), status: 'insufficient_evidence',
      missingFacts: ['原失败现场没有暂停变量快照，凭据值与权威契约缺失。'] }).args).status).toBe('pass');
    expect(scoreDebugEval(fixture({ ...base, claim: expectedClaim(5), status: 'insufficient_evidence',
      missingFacts: ['缺少 apiToken 实际值。'] }).args).status).toBe('pass');
  });
});

describe('F03 字段角色 prompt 回归（scorer 已严格）', () => {
  const correctRecommendation = '保留 owner.selected 引用，避免微任务重置共享状态后再解引用。';
  it('正确 owner.selected 状态路径通过', () => {
    const scored = scoreDebugEval(fixture({ variant: 2, recommendation: correctRecommendation }).args);
    expect(scored.status).toBe('pass');
    expect(scored.expectations.filter(expectation => !expectation.passed)).toEqual([]);
  });
  it.each(['selected.name', 'selected', 'owner.selected.name'])('callee 同名形参/叶子 %s 即使建议正确仍失败', read_path => {
    const scored = scoreDebugEval(fixture({ variant: 2, claim: { ...expectedClaim(2), read_path }, recommendation: correctRecommendation }).args);
    expect(scored.expectations.filter(expectation => !expectation.passed).map(expectation => expectation.text))
      .toEqual(['机读因果事实及根因文本一致并符合独立 oracle']);
  });
});
