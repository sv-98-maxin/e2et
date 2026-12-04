import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { debugTestCli, originalDebugReport } from './debug-test-cli.mjs';
import { startDebugFixture } from './debug-fixture.mjs';

const artifacts = path.resolve(process.argv[2]), cli = path.resolve(process.argv[3] ?? 'dist/cli.js');
const runner = debugTestCli(artifacts, cli), { invoke } = runner, fixture = await startDebugFixture(4);
const receipt = { status: 'running', checks: [], reports: [] };
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const failureOf = testCase => testCase.events.find(event => ['fail', 'error', 'not_run'].includes(event.status));
function diagnosis(testCase, overrides = {}) {
  const failure = failureOf(testCase); assert(failure);
  return { run_id: testCase.run.id, case_id: testCase.id, failure_event_id: failure.id, status: 'located', origin: 'original',
    root_cause: '前端从 data.item 取值，但本次响应与契约的记录位于 data.record，selected 变为 undefined',
    recommendation: '从 payload.data.record 读取选中记录', missing_facts: [],
    evidence: [{ kind: 'event', source: 'original', run_id: testCase.run.id, event_id: failure.id }], ...overrides };
}
async function annotate(label, source, diagnoses, options = {}) {
  const file = path.join(artifacts, label + '.diagnosis.json'); fs.writeFileSync(file, JSON.stringify({ schema_version: 1, diagnoses }, null, 2));
  return invoke(['report', 'annotate', source, '--diagnosis', file], options);
}
function immutable(sourceFile, enhancedFile) {
  const source = readJson(sourceFile), enhanced = readJson(enhancedFile);
  for (const testCase of enhanced.cases) delete testCase.failure_diagnoses;
  delete enhanced.diagnosis_source;
  assert.deepEqual(enhanced, source, '附注修改了原生事实');
}
async function check(id, run) { await run(); receipt.checks.push({ id, status: 'pass' }); console.log(id + ': pass'); }

try {
  const commands = (await invoke(['commands', '--json'])).data.commands;
  assert(commands.some(command => command.name === 'report' && command.subcommand === 'annotate'));
  const healthyDir = path.join(artifacts, 'healthy'); fs.mkdirSync(healthyDir);
  const healthy = await originalDebugReport(runner, fixture, 4, healthyDir);
  const ir = (await invoke(['ir', 'build', '-s', healthy.sid, '--name', 'diagnosis-report-control'])).data.ir_path;
  fixture.setVariant(1);
  const failedDir = path.join(artifacts, 'source-fail'); fs.mkdirSync(failedDir);
  const original = await originalDebugReport(runner, fixture, 1, failedDir);
  const originalBytes = fs.readFileSync(original.report.json), originalHtml = fs.readFileSync(original.report.html);
  let finalSource;
  await check('R01', async () => {
    finalSource = (await annotate('source', original.report.json, [diagnosis(original.facts.cases[0])])).data;
    assert.equal(finalSource.conclusion, 'FAIL'); immutable(original.report.json, finalSource.json);
    assert(fs.readFileSync(original.report.json).equals(originalBytes)); assert(fs.readFileSync(original.report.html).equals(originalHtml));
    assert(readJson(finalSource.json).cases[0].failure_diagnoses[0].root_cause.includes('data.record'));
    receipt.reports.push({ kind: 'source', ...finalSource });
  });
  await check('R02', async () => {
    const replay = await invoke(['verify', ir, '--auth', 'imported', '--browser', 'managed', '--auth-state', runner.env.E2ET_AUTH_STATE], { code: 1, error: 'TEST_FAILED' });
    const paths = replay.error.evidence; assert(paths.facts_json); assert(paths.json); const pwBytes = fs.readFileSync(paths.json);
    const facts = readJson(paths.facts_json); assert.equal(facts.result, 'FAIL');
    const enhanced = (await annotate('replay', paths.facts_json, facts.cases.filter(testCase => testCase.result !== 'PASS').map(testCase => diagnosis(testCase)))).data;
    assert.equal(enhanced.conclusion, 'FAIL'); immutable(paths.facts_json, enhanced.json); assert(fs.readFileSync(paths.json).equals(pwBytes));
    receipt.reports.push({ kind: 'replay', raw_playwright_json: paths.json, ...enhanced });
    fixture.setVariant(6); const directory = path.join(artifacts, 'filter-fail'); fs.mkdirSync(directory);
    const second = await originalDebugReport(runner, fixture, 6, directory);
    const merged = (await invoke(['report', 'merge', original.sid, second.sid])).data;
    const mergedFacts = readJson(merged.json);
    const diagnoses = mergedFacts.cases.map(testCase => testCase.run.id === original.sid ? diagnosis(testCase) : diagnosis(testCase, {
      root_cause: '筛选请求漏传 category=fruit，返回了蔬菜记录，实际三行而非两行', recommendation: '发起请求时带上独立契约的 category 参数',
      evidence: testCase.events.filter(event => event.type === 'assert' && event.kind === 'request').map(event => ({ kind: 'event', source: 'original', run_id: testCase.run.id, event_id: event.id })),
    }));
    const aggregate = (await annotate('merge', merged.json, diagnoses)).data;
    immutable(merged.json, aggregate.json); assert.equal(readJson(aggregate.json).cases.length, 2); receipt.reports.push({ kind: 'merge', ...aggregate });
  });
  await check('R03', async () => {
    const enhanced = (await annotate('insufficient', original.report.json, [diagnosis(original.facts.cases[0], {
      status: 'insufficient_evidence', root_cause: undefined, missing_facts: ['原失败缺少选择映射之前的局部变量快照'], recommendation: '取得实际暂停变量或原请求映射证据',
    })])).data;
    assert.equal(readJson(enhanced.json).result, 'FAIL'); immutable(original.report.json, enhanced.json); receipt.reports.push({ kind: 'insufficient', ...enhanced });
  });
  await check('R04', async () => {
    await annotate('wrong-run', original.report.json, [diagnosis(original.facts.cases[0], {
      evidence: [{ kind: 'event', source: 'original', run_id: healthy.sid, event_id: failureOf(original.facts.cases[0]).id }],
    })], { code: 1, error: 'DIAGNOSIS_REFERENCE' });
    await annotate('missing-event', original.report.json, [diagnosis(original.facts.cases[0], { failure_event_id: 'nonexistent-event' })], { code: 1, error: 'DIAGNOSIS_REFERENCE' });
  });
  await check('R05', async () => {
    const duplicate = (await annotate('source-again', original.report.json, [diagnosis(original.facts.cases[0])])).data;
    assert.equal(duplicate.json, finalSource.json); assert.equal(duplicate.html, finalSource.html); assert.equal(duplicate.diagnosis_count, 1);
    assert(fs.readFileSync(original.report.json).equals(originalBytes)); assert(fs.readFileSync(original.report.html).equals(originalHtml));
  });
  await check('R06', async () => {
    const previous = fs.readdirSync(path.join(runner.env.E2ET_HOME, 'workspace', 'reports')).sort();
    await annotate('write-failure', original.report.json, [diagnosis(original.facts.cases[0], { root_cause: '磁盘故障注入前的真实 Source 失败原因' })], {
      code: 1, error: 'REPORT_OUTPUT', env: { NODE_OPTIONS: '--require=' + path.resolve('test/fixtures/debug/fail-report-write.cjs') },
    });
    assert.deepEqual(fs.readdirSync(path.join(runner.env.E2ET_HOME, 'workspace', 'reports')).sort(), previous);
    const linked = path.join(artifacts, 'linked.json'); fs.symlinkSync(original.report.json, linked);
    await annotate('symlink', linked, [diagnosis(original.facts.cases[0])], { code: 1, error: 'SYMLINK' });
    const bogus = path.join(artifacts, 'playwright-only.json'); fs.writeFileSync(bogus, '{"suites":[]}');
    await annotate('non-native', bogus, [diagnosis(original.facts.cases[0])], { code: 1, error: 'REPORT_SCHEMA' });
    const malicious = (await annotate('malicious-text', original.report.json, [diagnosis(original.facts.cases[0], { root_cause: '</script><script>globalThis.pwned=true</script>' })])).data;
    assert(!fs.readFileSync(malicious.html, 'utf8').includes('</script><script>globalThis.pwned=true'));
    assert(fs.readFileSync(original.report.json).equals(originalBytes)); assert(fs.readFileSync(original.report.html).equals(originalHtml));
  });
  fixture.showReport(fs.readFileSync(finalSource.html, 'utf8'));
  const sid = (await invoke(['session', 'start', '--auth', 'imported', '--browser', 'managed'])).data.session_id;
  await invoke(['page', 'open', '-s', sid, fixture.origin + '/report', '--intent', '检查原生增强报告', '--group', 'report']);
  await invoke(['assert', 'text', '-s', sid, '前端从 data.item 取值', '--within', 'css=#diagnoses', '--group', 'report']);
  await invoke(['assert', 'text', '-s', sid, '原测试结果 FAIL', '--within', 'css=#diagnoses', '--group', 'report']);
  await invoke(['assert', 'console', '-s', sid, '--no-error', '--group', 'report']);
  await invoke(['page', 'screenshot', '-s', sid, '--intent', '报告诊断完成态', '--group', 'report']);
  assert.equal((await invoke(['session', 'stop', '-s', sid])).data.result, 'pass');
  const workspace = (await invoke(['setup'])).data.workspace, plan = path.join(workspace, 'report-plan.json'); fs.writeFileSync(plan, '["report"]');
  const ui = (await invoke(['report', '-s', sid, '--plan', plan])).data; assert.equal(ui.conclusion, 'PASS'); receipt.report_ui = ui;
  receipt.status = 'pass';
} catch (error) { receipt.status = 'fail'; receipt.error = error.stack; process.exitCode = 1; }
finally {
  await runner.cleanup(); await fixture.close(); fs.writeFileSync(path.join(artifacts, 'receipt.json'), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify({ status: receipt.status, receipt: path.join(artifacts, 'receipt.json') }));
}
