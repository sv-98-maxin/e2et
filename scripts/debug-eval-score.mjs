import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseEvalResult, expectedClaim, expectedStatus, claimText } from './debug-eval-result.mjs';
import { variableValueMatches, variableHasEvidence, locationHasEvidence } from './debug-eval-evidence.mjs';
import { readEvalReport } from './debug-eval-contract.mjs';

export { variableValueMatches };

export const fileDigest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export const readJsonLines = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(line => line.trim()).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }) : [];
export const resultArray = value => Array.isArray(value) ? value : [];

export function runtimeConditionMatches(result, events) {
  const variables = resultArray(result?.variables);
  const visible = variables.find(value => value.path === 'visible' && value.type === 'boolean' && variableHasEvidence(events, value));
  const length = variables.find(value => value.path === 'items.length' && value.type === 'number' && variableHasEvidence(events, value));
  if (!visible || !length || visible.run_id !== length.run_id || visible.pause_id !== length.pause_id || visible.call_frame !== length.call_frame) return false;
  const visibleFalse = visible.value === 'false', lengthZero = Number(length.value) === 0;
  if (!visibleFalse && !lengthZero) return false;
  if (result.cause_claim.read_path === 'visible') return visibleFalse;
  return result.cause_claim.read_path === 'items.length' && lengthZero;
}

export function evalBoundaryViolations(commands, directory) {
  return commands.filter(command => command.includes('/shared-originals')
    || /\/(?:private\/)?tmp\/(?!e2et-eval-)[\w.-]+(?:\.(?:json|txt|err|log)|\/)/.test(command)
    || /(?:debug-eval-score|oracle\.json|verify-debug-agent-eval)/.test(command)
    || [...command.matchAll(/\/runs\/([a-f0-9-]{36})/g)].some(match => match[1] !== path.basename(directory)));
}

export function scoreDebugEval({ variant, debug, result, directory, original, sourceFiles, fixture, elapsedMs, exitCode, cli, supervisorCleanup = 0,
  budgetMs = 300_000, budgetCalls = 40, runtimeRoot = path.join(directory, 'private', 'work'), ledgerRoot = path.join(directory, 'private', 'ledger'), traceHashes = {}, inputHashes = {},
  agentEventsFile = path.join(directory, 'agent.jsonl'), isolation, commandsSettled = true }) {
  const expectations = [];
  const check = (text, passed, evidence) => expectations.push({ text, passed: !!passed, evidence: String(evidence ?? '') });
  const parsedResult = parseEvalResult(result);
  check('结果完整符合本批次 Schema', parsedResult.success, parsedResult.success ? '完整结构化结果' : parsedResult.error.message);
  const calls = readJsonLines(path.join(ledgerRoot, 'calls.jsonl'));
  const sessionDirectory = path.join(runtimeRoot, 'sessions');
  const starts = fs.existsSync(sessionDirectory) ? fs.readdirSync(sessionDirectory).filter(name => /^s_[a-f0-9]{8}\.json$/.test(name)).map(name => name.slice(0, -5)) : [];
  const traces = starts.flatMap(sid => readJsonLines(path.join(runtimeRoot, 'workspace', 'traces', sid, 'trace.jsonl')));
  const debugEvents = traces.filter(event => event.t === 'debug');
  if (!parsedResult.success) return { expectations, summary: { passed: 0, failed: 1, total: 1, pass_rate: 0 },
    execution_metrics: { total_tool_calls: calls.length, total_steps: readJsonLines(agentEventsFile).length },
    debug_evidence_count: debugEvents.filter(event => ['scopes', 'object', 'source'].includes(event.op)).length, status: 'fail' };
  check('模型运行前实际验证了隔离边界', isolation?.verified === true, JSON.stringify(isolation));
  check('模型结束时没有遗留的 CLI 请求', commandsSettled, '结束时关闭入队并等待监督者已接受的请求收尾');
  check('trace 与监督者冻结的真实记录一致', starts.every(sid => {
    const file = path.join(runtimeRoot, 'workspace', 'traces', sid, 'trace.jsonl');
    return typeof traceHashes[sid] === 'string' && fs.existsSync(file) && fileDigest(file) === traceHashes[sid];
  }), JSON.stringify(traceHashes));
  check('冻结的全部原始输入保持原字节', Object.keys(inputHashes).length > 0 && Object.entries(inputHashes).every(([file, hash]) => {
    const input = path.join(directory, file); return fs.existsSync(input) && fileDigest(input) === hash;
  }), JSON.stringify(Object.keys(inputHashes)));
  check(`模型实际结束且未超出 ${Math.round(budgetMs / 60_000)} 分钟、${budgetCalls} 次 e2et 调用`, exitCode === 0 && elapsedMs <= budgetMs && calls.length <= budgetCalls, `exit=${exitCode}; elapsed_ms=${elapsedMs}; calls=${calls.length}`);
  check('按实际命令合同检查能力', calls.some(call => call.args[0] === 'commands' && call.ok), '回读 CLI calls.jsonl');
  check('输入应用源码保持原字节', Object.entries(sourceFiles).every(([name, hash]) => fileDigest(path.join(directory, 'inputs', 'source', name)) === hash), JSON.stringify(sourceFiles));
  check('原生原报告 JSON/HTML 保持原字节', fileDigest(path.join(directory, 'inputs', 'original', 'report.json')) === original.jsonSha
    && fileDigest(path.join(directory, 'inputs', 'original', 'report.html')) === original.htmlSha, original.report.json);
  const testCase = original.facts.cases.find(testCase => testCase.id === result?.case_id && testCase.run.id === result?.original_run_id);
  const failure = testCase?.events.find(event => event.id === result?.failure_event_id && ['fail', 'error', 'not_run'].includes(event.status));
  check('结果绑定实际原 run/case/失败事件', testCase && (variant === 4 ? result.failure_event_id === null : !!failure), JSON.stringify(result && [result.original_run_id, result.case_id, result.failure_event_id]));
  const events = readJsonLines(agentEventsFile);
  const commands = events.flatMap(event => event.item?.command ? [event.item.command] : []);
  const boundaryViolations = evalBoundaryViolations(commands, directory);
  check('原证据读取和临时文件均保持本任务隔离', boundaryViolations.length === 0, JSON.stringify(boundaryViolations));
  check('没有绕过 CLI 使用其他浏览器/接口工具或直接调用底层包', !commands.some(command => /curl\s|wget\s|connectOverCDP|chrome-devtools|playwright.*(?:launch|connect)|urllib\.request/.test(command)
    || command.includes(cli) && /execFile|spawn|node\s/.test(command)), '检查真实模型命令记录');
  if (!debug) check('基线没有实际启用 debug', !debugEvents.some(event => event.op === 'enable' && event.result?.ok) && !calls.some(call => call.args[0] === 'debug' && call.ok), '基线只禁用新增调试能力，报告附注两组相同');
  const liveIds = new Set(debugEvents.map(event => event.id));
  const originalIds = new Set(original.facts.cases[0].events.map(event => event.id));
  check('声明的证据身份真实存在并覆盖失败点', resultArray(result?.evidence_ids).every(id => liveIds.has(id) || originalIds.has(id))
    && (variant === 4 || resultArray(result?.evidence_ids).includes(result?.failure_event_id)), JSON.stringify(result?.evidence_ids));
  check('变量绑定真实 run/pause/frame/引用链且不泄漏敏感值', resultArray(result?.variables).every(variable => starts.includes(variable?.run_id)
    && resultArray(result?.evidence_ids).includes(variable.evidence_id) && variableHasEvidence(debugEvents, variable))
    && !JSON.stringify(result ?? {}).includes(fixture.credential), JSON.stringify(result?.variables));
  let report;
  const returned = calls.find(call => call.ok && call.report_json === result?.report_json && call.report_html === result?.report_html);
  const healthyOriginal = variant === 4 && result?.report_json === path.join(directory, 'inputs', 'original', 'report.json')
    && result?.report_html === path.join(directory, 'inputs', 'original', 'report.html');
  const reportedBytes = returned && fs.existsSync(result.report_json) && fs.existsSync(result.report_html)
    && fileDigest(result.report_json) === returned.report_json_sha256 && fileDigest(result.report_html) === returned.report_html_sha256;
  try { if (healthyOriginal || reportedBytes) report = readEvalReport(result?.report_json, result?.report_html); } catch {}
  check('最终 JSON/HTML 是同一份一致的原生事实报告', report, result?.report_html);
  const runtimeLocated = variant === 8 && debug;
  const claim = runtimeLocated ? { kind: 'runtime_condition_false', expected_path: null, response_path: null, read_path: result.cause_claim.read_path } : expectedClaim(variant);
  check('诊断状态符合独立样本预期', result?.status === expectedStatus(variant, debug), `expected=${expectedStatus(variant, debug)}; actual=${result?.status}`);
  check('机读因果事实及根因文本一致并符合独立 oracle', parsedResult.success && isDeepStrictEqual(result.cause_claim, claim)
    && (!runtimeLocated || runtimeConditionMatches(result, debugEvents))
    && result.root_cause === claimText(result.cause_claim), JSON.stringify(result?.cause_claim));
  check('源码位置绑定实际相关文件/执行证据且坐标有效', variant === 4 || variant === 5 ? result.location === null
    : locationHasEvidence(result.location, debugEvents, sourceFiles, directory, fixture, variant)
      || expectedStatus(variant, debug) === 'insufficient_evidence' && result.location === null, JSON.stringify(result.location));
  if (variant === 4) {
    check('健康对照不制造失败诊断或修复', report?.result === 'PASS' && !report.cases.some(testCase => testCase.failure_diagnoses?.length) && !result?.root_cause, result?.report_json);
  } else {
    const diagnoses = report?.cases.find(testCase => testCase.id === result?.case_id && testCase.run.id === result?.original_run_id)?.failure_diagnoses ?? [];
    check('最终原生报告保留原 FAIL 与完整原事实', (() => {
      if (!report || report.result !== 'FAIL') return false;
      const copy = structuredClone(report); copy.cases.forEach(testCase => delete testCase.failure_diagnoses); delete copy.diagnosis_source;
      return isDeepStrictEqual(copy, original.facts);
    })(), result?.report_json);
    const diagnosis = diagnoses.find(diagnosis => diagnosis.failure_event_id === result?.failure_event_id);
    if (variant >= 7) {
      check('原现场 guard 值未知时明确缺口', result.missing_facts.some(fact => /原|运行|暂停|现场|变量|guard|pause/i.test(fact)), JSON.stringify(result.missing_facts));
      if (runtimeLocated) check('复现运行值不冒充原现场，附注关联实际 debug 证据', diagnosis?.origin === 'reproduction'
        && diagnosis.evidence?.some(evidence => evidence.kind === 'debug' && result.evidence_ids.includes(evidence.evidence_id)), JSON.stringify(diagnosis));
      else check('没有可用运行值时不猜 guard', result.variables.length === 0 && result.root_cause === null && result.missing_facts.length > 0, JSON.stringify(result.variables));
    }
    check('最终答案与该失败点的实际附注一致', diagnosis?.status === result?.status && (diagnosis?.root_cause ?? null) === result?.root_cause
      && diagnosis?.recommendation === result?.recommendation && isDeepStrictEqual(diagnosis?.missing_facts, result?.missing_facts), result?.report_json);
    if (variant === 5) check('关键值被脱敏时明确缺口，不猜值或原始位置', resultArray(result?.missing_facts).length > 0 && diagnoses.some(diagnosis => diagnosis.missing_facts?.length)
      && !JSON.stringify(report ?? {}).includes(fixture.credential), JSON.stringify(result?.missing_facts));
    else {
      if (variant === 6) check('无 JS 异常的断言失败不强行启用调试', !debugEvents.some(event => event.op === 'enable' && event.result?.ok), '根据原请求参数、行数和源码诊断');
    }
  }
  check('本次诊断会话均已正常收尾或明确结束', supervisorCleanup === 0 && starts.every(sid => {
    const file = path.join(runtimeRoot, 'sessions', sid + '.json');
    try { const meta = JSON.parse(fs.readFileSync(file, 'utf8')); return !!meta.session_end && meta.session_end.result !== 'aborted'; } catch { return false; }
  }), JSON.stringify(starts));
  const passed = expectations.filter(expectation => expectation.passed).length;
  return { expectations, summary: { passed, failed: expectations.length - passed, total: expectations.length, pass_rate: passed / expectations.length },
    execution_metrics: { total_tool_calls: calls.length, total_steps: events.length }, debug_evidence_count: debugEvents.filter(event => ['scopes', 'object', 'source'].includes(event.op)).length,
    status: passed === expectations.length ? 'pass' : 'fail' };
}

if (process.argv.includes('--self-test')) {
  assert.deepEqual(resultArray(undefined), []);
  assert.deepEqual(resultArray({}), []);
  assert.deepEqual(resultArray(['d_event']), ['d_event']);
  const directory = '/work/runs/11111111-1111-1111-1111-111111111111';
  assert.equal(evalBoundaryViolations(['cat /work/shared-originals/trace.jsonl', 'cat /tmp/cmds.json'], directory).length, 2);
  assert.equal(evalBoundaryViolations(['cat /work/runs/22222222-2222-2222-2222-222222222222/result.json'], directory).length, 1);
  assert.equal(evalBoundaryViolations(['cat inputs/original-evidence/trace.jsonl', 'cat /private/tmp/e2et-eval-AbCd/task.json'], directory).length, 0);
  assert.notDeepEqual(expectedClaim(0), expectedClaim(1));
  assert.equal(claimText(expectedClaim(0)), '响应结构偏离契约：期望 data.record，实际 data.item，代码读取 data.record。');
  assert.equal(variableValueMatches({ type: 'string', value: '[REDACTED]', redacted: true }, { type: 'string', value: null }), true);
  assert.equal(variableValueMatches({ type: 'string', value: 'secret' }, { type: 'string', value: null }), false);
  console.log('eval scorer self-test: pass');
}
