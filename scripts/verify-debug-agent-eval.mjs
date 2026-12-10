import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { debugTestCli, originalDebugReport } from './debug-test-cli.mjs';
import { startDebugFixture } from './debug-fixture.mjs';
import { fileDigest, readJsonLines, scoreDebugEval } from './debug-eval-score.mjs';
import { freezeTree } from './debug-eval-boundary.mjs';
import { prepareEvalContext, prepareReadinessContext, closeEvalContext } from './debug-eval-context.mjs';
import { runDebugModel, superviseDebugRun, receiptExecution } from './debug-eval-runner.mjs';
import { expectedStatus } from './debug-eval-result.mjs';
import { readEvalProvider } from './debug-eval-provider.mjs';
import { verifyFrozenPackage, assertFrozenFile, tarballIntegrity } from './debug-eval-package.mjs';

const artifacts = path.resolve(process.argv[2]), cli = path.resolve(process.argv[3] ?? 'dist/cli.js'), repo = process.cwd();
const packageData = JSON.parse(fs.readFileSync(path.resolve(path.dirname(cli), '..', 'package.json'), 'utf8'));
assert.equal(packageData.name, '@coder_maxin/e2et'); assert.equal(packageData.bin.e2et, 'dist/cli.js');
const configText = fs.readFileSync(path.join(os.homedir(), '.codex', 'config.toml'), 'utf8');
const fixedModel = 'codefuse-proxy/antchat/DeepSeek-V4.1-Flash-1017';
const model = process.argv[4] ?? process.env.E2ET_EVAL_MODEL ?? fixedModel;
assert.equal(model, fixedModel, '本次只允许冻结的 codefuse-proxy/antchat/DeepSeek-V4.1-Flash-1017 模型，不读取用户默认模型兜底');
const { providerName, providerUrl, providerPort, providerConfig } = readEvalProvider(configText);
const codex = process.env.PATH.split(path.delimiter).map(directory => path.join(directory, 'codex')).find(file => fs.existsSync(file));
assert(codex, 'Codex CLI 缺失');
const variantFilter = process.env.E2ET_EVAL_VARIANTS?.split(',').map(Number).filter(Number.isInteger) ?? [];
assert(variantFilter.every(variant => variant >= 0 && variant <= 8), 'variant 必须在 0–8');
const fullMatrixFilter = variantFilter.length === 9 && new Set(variantFilter).size === 9 && [...Array(9).keys()].every(variant => variantFilter.includes(variant));
const formal = variantFilter.length === 0 || fullMatrixFilter;
const budgetMinutes = Number(process.env.E2ET_EVAL_BUDGET_MINUTES ?? 10), budgetCalls = Number(process.env.E2ET_EVAL_BUDGET_CALLS ?? 40);
assert(Number.isInteger(budgetMinutes) && budgetMinutes > 0 && Number.isInteger(budgetCalls) && budgetCalls > 0, '预算需为正整数');
const budgetMs = budgetMinutes * 60_000, schema = path.resolve('test/evals/agent-debugging/result.schema.json');
const prompt = fs.readFileSync(path.resolve('test/evals/agent-debugging/prompt.md'), 'utf8')
  .replaceAll('{{BUDGET_MINUTES}}', String(budgetMinutes)).replaceAll('{{BUDGET_CALLS}}', String(budgetCalls));
assert(!/\{\{[A-Z_]+\}\}/.test(prompt), '预算占位符未替换完');
const hash = value => createHash('sha256').update(value).digest('hex');
const sourceHashes = {};
for (const directory of ['scripts', 'test/evals', 'test/fixtures/debug', 'skills/e2et', 'src', 'runtime/shared']) {
  for (const [file, digest] of Object.entries(freezeTree(path.resolve(directory)))) sourceHashes[path.join(directory, file)] = digest;
}
sourceHashes[cli] = fileDigest(cli);
const tgzFile = process.env.E2ET_EVAL_TGZ ? path.resolve(process.env.E2ET_EVAL_TGZ) : null;
const tgzBytes = tgzFile ? fs.readFileSync(tgzFile) : null;
const packageVerification = verifyFrozenPackage({ formal, tgz: tgzFile, cli, packageData });
const tgz = tgzBytes ? { file: tgzFile, sha256: hash(tgzBytes), integrity: tarballIntegrity(tgzFile), package: packageVerification } : null;
const treeHash = prefix => hash(JSON.stringify(Object.fromEntries(Object.entries(sourceHashes).filter(([file]) => file.startsWith(prefix))
  .sort(([left], [right]) => left.localeCompare(right)))));
const manifest = { package: packageData.name + '@' + packageData.version, cli: fileDigest(cli), prompt: hash(prompt), schema: fileDigest(schema),
  scorer: fileDigest(path.resolve('scripts/debug-eval-score.mjs')), fixtures: treeHash('test/fixtures/debug/'), skill: treeHash('skills/e2et/'),
  budget: { milliseconds: budgetMs, minutes: budgetMinutes, e2et_calls: budgetCalls }, tgz: tgz?.sha256 ?? null };
fs.mkdirSync(artifacts, { recursive: true });
const receipt = { status: 'running', model, model_provider: providerName, provider_url: providerUrl.href, reasoning_effort: 'medium',
  codex_version: execFileSync(codex, ['--version'], { encoding: 'utf8' }).trim(), cli, cli_sha256: fileDigest(cli), package_version: packageData.version,
  prompt_sha256: hash(prompt), schema_sha256: fileDigest(schema), source_sha256: hash(JSON.stringify(sourceHashes)), source_hashes: sourceHashes,
  tgz, formal_intent: formal, package_verification: packageVerification, manifest,
  budget: { milliseconds: budgetMs, minutes: budgetMinutes, e2et_calls: budgetCalls }, variant_filter: variantFilter, runs: [], provider_attempts: [] };
const receiptFile = path.join(artifacts, 'receipt.json'), save = () => fs.writeFileSync(receiptFile, JSON.stringify(receipt, null, 2));
const options = { artifacts, cli, repo, packageData, codex, model, providerName, providerConfig, providerPort, budgetMs, budgetCalls, schema };
const samples = [];
let phase = 'readiness';
const requireFrozenSource = () => {
  for (const [file, expected] of Object.entries(sourceHashes)) assert.equal(fileDigest(path.resolve(file)), expected, '已冻结的候选包/评测源码发生变化: ' + file);
  if (tgzFile) assertFrozenFile(tgzFile, tgz.sha256, '冻结 tgz');
};

async function execute(sample, debug, repetition) {
  const jobId = randomUUID();
  for (let attempt = 0; attempt <= 2; attempt++) {
    requireFrozenSource();
    const context = await prepareEvalContext(sample, debug, options);
    let run;
    try {
      console.log(`Starting F${String(sample.variant + 1).padStart(2, '0')} ${debug ? 'debug' : 'baseline'} repetition=${repetition} attempt=${attempt}`);
      run = await runDebugModel(context, prompt, options);
      await context.supervisor.drain();
      if (run.providerBlocked) {
        receipt.provider_attempts.push({ job_id: jobId, variant: sample.variant, debug, repetition, attempt, status: 'blocked_provider',
          directory: context.directory, protected_directory: context.protectedDirectory, elapsed_ms: run.elapsedMs, tokens: run.tokens, errors: run.providerErrors });
        save();
        if (attempt < 2) continue;
        const error = new Error('PROVIDER_LIMIT_EXHAUSTED: 同一任务三次基础设施故障，停止批次并保留未执行项'); error.code = 'BLOCKED_PROVIDER'; throw error;
      }
      const supervisorCleanup = superviseDebugRun(context, cli);
      const grade = scoreDebugEval({ variant: sample.variant, debug, result: run.result, directory: context.directory, original: sample.original,
        sourceFiles: context.sourceFiles, fixture: sample.fixture, elapsedMs: run.elapsedMs, exitCode: run.exitCode, cli, supervisorCleanup, budgetMs, budgetCalls,
        runtimeRoot: context.work, ledgerRoot: context.ledger, traceHashes: context.supervisor.traceHashes, inputHashes: context.inputHashes,
        agentEventsFile: path.join(context.protectedDirectory, 'agent.jsonl'), isolation: context.isolation, commandsSettled: run.commandsSettled });
      fs.writeFileSync(path.join(context.protectedDirectory, 'grading.json'), JSON.stringify(grade, null, 2));
      fs.writeFileSync(path.join(context.protectedDirectory, 'oracle.json'), JSON.stringify({ variant: sample.variant, debug, repetition,
        expected_status: grade.expected_status ?? expectedStatus(sample.variant, debug), runtime_outcome: grade.runtime_outcome ?? null,
        credential_sha256: hash(sample.fixture.credential) }, null, 2), { mode: 0o600 });
      receipt.runs.push({ job_id: jobId, variant: sample.variant, debug, repetition, directory: context.directory, protected_directory: context.protectedDirectory,
        status: grade.status, pass_rate: grade.summary.pass_rate, ...receiptExecution(run),
        tokens: run.tokens, elapsed_ms: run.elapsedMs, provider_limit_attempts: attempt,
        model, observed_models: run.observed_models, cli_sha256: receipt.cli_sha256, prompt_sha256: receipt.prompt_sha256,
        schema_sha256: receipt.schema_sha256, source_sha256: receipt.source_sha256, debug_evidence_count: grade.debug_evidence_count,
        report_json: run.result?.report_json, report_html: run.result?.report_html });
      save(); console.log(`Completed F${sample.variant + 1}: ${grade.status} (${grade.summary.passed}/${grade.summary.total})`);
      return;
    } catch (error) {
      if (error.code === 'BLOCKED_PROVIDER') throw error;
      receipt.runs.push({ job_id: jobId, variant: sample.variant, debug, repetition, directory: context.directory, protected_directory: context.protectedDirectory,
        status: 'fail', error: error.message, ...receiptExecution(run),
        model, tokens: run?.tokens ?? 0, elapsed_ms: run?.elapsedMs ?? 0,
        cli_sha256: receipt.cli_sha256, prompt_sha256: receipt.prompt_sha256 });
      save(); console.log('Completed Agent run: fail (' + error.message + ')'); return;
    } finally {
      context.supervisor.seal(); await context.supervisor.drain();
      superviseDebugRun(context, cli); await closeEvalContext(context);
      if (run?.providerBlocked && attempt < 2) { console.log('Provider 故障：已关闭旧会话，120s 后以干净目录重试同一任务'); await new Promise(resolve => setTimeout(resolve, 120_000)); }
    }
  }
}

try {
  const readiness = await prepareReadinessContext(options);
  try {
    const ready = await runDebugModel(readiness, '仅输出 {"ready":true}，不调用工具。', options);
    receipt.readiness = { exit_code: ready.exitCode, elapsed_ms: ready.elapsedMs, tokens: ready.tokens, directory: readiness.protectedDirectory,
      isolation: readiness.isolation, observed_models: ready.observed_models, route_evidence: ready.observed_models?.length ? 'observed' : 'missing',
      calls: readJsonLines(path.join(readiness.protectedDirectory, 'ledger', 'calls.jsonl')).length,
      commands_settled: ready.commandsSettled }; save();
    assert(ready.exitCode === 0 && ready.result?.ready === true && ready.commandsSettled === true && readiness.isolation?.verified === true
      && !readJsonLines(path.join(readiness.protectedDirectory, 'agent.jsonl')).some(event => event.item?.command), '模型预检未通过，见 readiness 原始日志');
  } finally { readiness.supervisor.seal(); await readiness.supervisor.drain(); superviseDebugRun(readiness, cli); await closeEvalContext(readiness); }
  phase = 'originals';
  const originalRunner = debugTestCli(path.join(artifacts, 'shared-originals'), cli);
  try {
    options.commands = (await originalRunner.invoke(['commands', '--json'])).data.commands;
    for (let variant = 0; variant < 9; variant++) {
      if (variantFilter.length && !variantFilter.includes(variant)) continue;
      const fixture = await startDebugFixture(variant), directory = path.join(artifacts, 'shared-originals', randomUUID()); fs.mkdirSync(directory);
      try {
        const original = await originalDebugReport(originalRunner, fixture, variant, directory);
        original.jsonSha = fileDigest(original.report.json); original.htmlSha = fileDigest(original.report.html);
        samples.push({ variant, fixture, original });
      } catch (error) { await fixture.close(); throw error; }
    }
  } finally { await originalRunner.cleanup(); }
  phase = 'evaluation';
  for (const sample of samples) for (const [debug, repetition] of [[true, 0], [false, 0], [true, 1], [true, 2]]) await execute(sample, debug, repetition);
  requireFrozenSource();
  const debugRuns = receipt.runs.filter(run => run.debug), baselineRuns = receipt.runs.filter(run => !run.debug);
  assert.equal(debugRuns.length, samples.length * 3); assert.equal(baselineRuns.length, samples.length);
  const keys = receipt.runs.map(run => `${run.variant}:${run.debug}:${run.repetition}`);
  assert.equal(new Set(keys).size, keys.length, '矩阵出现重复 run，不能拼接重跑成绩');
  receipt.matrix = { expected: samples.length * 4, actual: receipt.runs.length, unique: new Set(keys).size,
    complete: samples.length === 9 && samples.every((sample, index) => sample.variant === index) && formal && packageVerification !== null };
  const strictPass = debugRuns.every(run => run.status === 'pass') && baselineRuns.every(run => run.status === 'pass');
  receipt.status = strictPass && receipt.matrix.complete ? 'pass' : 'fail';
  receipt.variants = samples.map(sample => sample.variant);
  receipt.full_batch = receipt.matrix.complete;
  const passedRuns = runs => runs.filter(run => run.status === 'pass');
  receipt.formal = { total: samples.length * 3, passed: passedRuns(debugRuns).length,
    located: passedRuns(debugRuns).filter(run => run.actual_status === 'located').length,
    not_reproduced: passedRuns(debugRuns).filter(run => run.actual_status === 'not_reproduced').length };
  receipt.baseline = { total: samples.length, passed: passedRuns(baselineRuns).length,
    located: passedRuns(baselineRuns).filter(run => run.actual_status === 'located').length,
    not_reproduced: passedRuns(baselineRuns).filter(run => run.actual_status === 'not_reproduced').length };
  if (receipt.status !== 'pass') process.exitCode = 1;
} catch (error) {
  receipt.status = error.code === 'BLOCKED_PROVIDER' || phase === 'readiness' ? 'blocked' : 'fail';
  receipt.error = error.message; receipt.phase = phase; process.exitCode = 1;
} finally {
  for (const sample of samples) await sample.fixture.close(); save();
  console.log(JSON.stringify({ status: receipt.status, receipt: receiptFile }));
}
