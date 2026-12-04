import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { finished } from 'node:stream/promises';
import { debugTestCli, originalDebugReport } from './debug-test-cli.mjs';
import { startDebugFixture } from './debug-fixture.mjs';
import { fileDigest, readJsonLines, scoreDebugEval } from './debug-eval-score.mjs';

const artifacts = path.resolve(process.argv[2]), cli = path.resolve(process.argv[3] ?? 'dist/cli.js');
const packageData = JSON.parse(fs.readFileSync(path.resolve(path.dirname(cli), '..', 'package.json'), 'utf8'));
assert.equal(packageData.name, '@coder_maxin/e2et');
const configText = fs.readFileSync(path.join(os.homedir(), '.codex', 'config.toml'), 'utf8');
const model = process.argv[4] ?? configText.match(/^model\s*=\s*"([^"]+)"/m)?.[1];
assert(model, '需要实际模型配置');
// 冒烟批次只跑指定 variant，省掉一小时才知道 prompt/schema 有问题的成本。
const variantEnv = process.env.E2ET_EVAL_VARIANTS?.trim();
const variantFilter = variantEnv ? variantEnv.split(',').map(Number).filter(Number.isInteger) : [];
const codex = process.env.PATH.split(path.delimiter).map(directory => path.join(directory, 'codex')).find(file => fs.existsSync(file));
assert(codex, 'Codex CLI 缺失');
const codexVersion = execFileSync(codex, ['--version'], { encoding: 'utf8' }).trim();
const resource = file => path.resolve('test/evals/agent-debugging', file);
// 预算同时出现在 prompt 和评分器里，必须同源，否则模型被告知的上限和被判的上限不一致。
const BUDGET_MINUTES = Number(process.env.E2ET_EVAL_BUDGET_MINUTES ?? 10), BUDGET_CALLS = Number(process.env.E2ET_EVAL_BUDGET_CALLS ?? 40);
assert(Number.isInteger(BUDGET_MINUTES) && BUDGET_MINUTES > 0 && Number.isInteger(BUDGET_CALLS) && BUDGET_CALLS > 0, '预算需为正整数');
const BUDGET_MS = BUDGET_MINUTES * 60_000;
const prompt = fs.readFileSync(resource('prompt.md'), 'utf8')
  .replaceAll('{{BUDGET_MINUTES}}', String(BUDGET_MINUTES))
  .replaceAll('{{BUDGET_CALLS}}', String(BUDGET_CALLS));
assert(!/\{\{[A-Z_]+\}\}/.test(prompt), '预算占位符未替换完');
const schema = resource('result.schema.json');
const hash = value => createHash('sha256').update(value).digest('hex');
// 网关 429/额度耗尽是基础设施状态，不是模型能力结果：退避后重跑同一任务，次数写进回执。
const PROVIDER_LIMIT_RETRIES = 2, PROVIDER_BACKOFF_MS = 120_000;
const PROVIDER_LIMIT = /429|Too Many Requests|使用上限|quota exceeded|Payment Required|402|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout|no such host|Could not resolve host|ECONNREFUSED|connection refused|temporarily unavailable/i;
const providerLimits = directory => readJsonLines(path.join(directory, 'agent.jsonl'))
  .filter(event => event.type === 'turn.failed' && PROVIDER_LIMIT.test(event.error?.message ?? ''))
  .map(event => event.error.message);
fs.mkdirSync(artifacts, { recursive: true });
const receipt = { status: 'running', model, model_provider: configText.match(/^model_provider\s*=\s*"([^"]+)"/m)?.[1], reasoning_effort: 'medium', variant_filter: variantFilter,
  codex_version: codexVersion, cli, cli_sha256: fileDigest(cli), prompt_sha256: hash(prompt), schema_sha256: fileDigest(schema), budget: { milliseconds: BUDGET_MS, minutes: BUDGET_MINUTES, e2et_calls: BUDGET_CALLS }, runs: [] };
const receiptFile = path.join(artifacts, 'receipt.json');
const save = () => fs.writeFileSync(receiptFile, JSON.stringify(receipt, null, 2));
const samples = [];

async function runModel(directory, taskPrompt, resultSchema, env = process.env) {
  const stdoutFile = path.join(directory, 'agent.jsonl'), stderrFile = path.join(directory, 'agent.stderr');
  const output = path.join(directory, 'result.json');
  const stdout = fs.createWriteStream(stdoutFile, { mode: 0o600 }), stderr = fs.createWriteStream(stderrFile, { mode: 0o600 });
  const args = ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox',
    '-m', model, '-c', 'model_reasoning_effort="medium"', '-c', 'developer_instructions="This is a bounded evaluation. Follow the supplied task and CLI skill. The final response must be exactly one JSON object satisfying the supplied output schema. Do not append headings, Markdown fences, style signatures, skipped-work summaries, or any text outside the JSON object."', '--output-schema', resultSchema, '--output-last-message', output, '-'];
  const started = Date.now(), child = spawn(codex, args, { cwd: directory, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdout.pipe(stdout); child.stderr.pipe(stderr); child.stdin.end(taskPrompt);
  let timedOut = false, force;
  const timer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid, 'SIGTERM'); } catch {} force = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 2000); }, BUDGET_MS);
  // 'exit' 在进程本身结束时触发；'close' 要等所有继承 stdout/stderr 的孙进程退出。
  // e2et daemon 是 detached 起的，不在本进程组，超时杀不到它，用 'close' 会把耗时虚报数百秒。
  const exit = await new Promise(resolve => { child.once('error', error => resolve({ code: null, error: error.message })); child.once('exit', (code, signal) => resolve({ code, signal })); });
  const elapsedMs = Date.now() - started;
  clearTimeout(timer); if (force) clearTimeout(force);
  // 遗留 daemon 仍持有管道，等 flush 必须有上限，否则 harness 卡在 close 之后。
  await Promise.race([
    Promise.all([finished(stdout), finished(stderr)]).catch(() => {}),
    new Promise(resolve => { const t = setTimeout(resolve, 10_000); t.unref?.(); }),
  ]);
  stdout.destroy(); stderr.destroy();
  const events = readJsonLines(stdoutFile);
  const usage = events.filter(event => event.type === 'turn.completed').map(event => event.usage ?? {});
  const tokens = usage.reduce((sum, value) => sum + (value.input_tokens ?? 0) + (value.output_tokens ?? 0), 0);
  let result; try { result = JSON.parse(fs.readFileSync(output, 'utf8')); } catch {}
  fs.writeFileSync(path.join(directory, 'timing.json'), JSON.stringify({ total_tokens: tokens, duration_ms: elapsedMs, total_duration_seconds: elapsedMs / 1000, timed_out: timedOut, ...exit }, null, 2));
  return { result, elapsedMs, exitCode: timedOut ? null : exit.code, timedOut, tokens, args, observed_models: [...new Set(events.flatMap(event => event.model ? [event.model] : []))] };
}

async function runModelWithRetry(directory, taskPrompt, resultSchema, env) {
  let run, attempt = 0;
  for (;;) {
    run = await runModel(directory, taskPrompt, resultSchema, env);
    if (run.result || !providerLimits(directory).length || attempt >= PROVIDER_LIMIT_RETRIES) break;
    attempt++;
    fs.appendFileSync(path.join(directory, 'provider-limits.jsonl'), JSON.stringify({ attempt, at: Date.now(), messages: providerLimits(directory) }) + '\n');
    console.log(`Provider limit on attempt ${attempt}/${PROVIDER_LIMIT_RETRIES}; backing off ${PROVIDER_BACKOFF_MS / 1000}s before rerunning the same task`);
    await new Promise(resolve => setTimeout(resolve, PROVIDER_BACKOFF_MS));
  }
  run.provider_limit_attempts = attempt;
  run.provider_limit_blocked = !run.result && providerLimits(directory).length > 0;
  return run;
}

async function supervise(directory, env) {
  const sessions = path.join(env.E2ET_HOME, 'sessions');
  let count = 0;
  for (const name of fs.existsSync(sessions) ? fs.readdirSync(sessions) : []) {
    if (!/^s_[a-f0-9]{8}\.json$/.test(name)) continue;
    const meta = JSON.parse(fs.readFileSync(path.join(sessions, name), 'utf8'));
    if (meta.session_end) continue;
    count++;
    try {
      const output = execFileSync(process.execPath, [cli, 'session', 'stop', '-s', meta.id], { env, encoding: 'utf8', timeout: 30_000 });
      fs.writeFileSync(path.join(directory, 'supervisor-' + meta.id + '.json'), output);
    } catch (error) { fs.writeFileSync(path.join(directory, 'supervisor-' + meta.id + '.error'), String(error.message)); }
  }
  return count;
}

async function execute(sample, debug, repetition) {
  const directory = path.join(artifacts, 'runs', randomUUID());
  fs.mkdirSync(path.join(directory, 'inputs', 'original'), { recursive: true });
  fs.mkdirSync(path.join(directory, 'inputs', 'source'));
  fs.mkdirSync(path.join(directory, 'private', 'ledger'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(directory, 'private', 'work'));
  fs.cpSync(path.resolve('skills/e2et'), path.join(directory, 'skill'), { recursive: true });
  for (const [name, original] of [['report.json', sample.original.report.json], ['report.html', sample.original.report.html]]) fs.copyFileSync(original, path.join(directory, 'inputs', 'original', name));
  fs.cpSync(path.dirname(path.dirname(sample.original.report.json)), path.join(directory, 'inputs', 'original-evidence'), { recursive: true });
  fs.copyFileSync(schema, path.join(directory, 'inputs', 'result-schema.json'));
  const sourceFiles = {};
  for (const [name, source] of Object.entries(sample.fixture.sources)) { const file = path.join(directory, 'inputs', 'source', name); fs.writeFileSync(file, source); sourceFiles[name] = fileDigest(file); }
  const temporary = fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/private/tmp' : os.tmpdir(), 'e2et-eval-'));
  const state = path.join(directory, 'private', 'state.json'); fs.writeFileSync(state, '{"cookies":[],"origins":[]}', { mode: 0o600 });
  const wrapperRoot = path.join(directory, '.e2et-eval');
  fs.mkdirSync(path.join(wrapperRoot, 'dist'), { recursive: true });
  fs.copyFileSync(resource('e2et-wrapper.cjs'), path.join(wrapperRoot, 'dist', 'cli.js')); fs.chmodSync(path.join(wrapperRoot, 'dist', 'cli.js'), 0o755);
  fs.writeFileSync(path.join(wrapperRoot, 'package.json'), JSON.stringify({ name: packageData.name, version: packageData.version, type: 'commonjs', private: true, bin: { e2et: 'dist/cli.js' }, description: '同一安装包的透明 eval 能力/预算限制层' }));
  fs.writeFileSync(path.join(wrapperRoot, 'execution.json'), JSON.stringify({ cli, debug, origin: sample.fixture.origin, state, work: path.join(directory, 'private', 'work'), temporary, ledger: path.join(directory, 'private', 'ledger') }));
  fs.mkdirSync(path.join(directory, 'bin')); fs.symlinkSync('../.e2et-eval/dist/cli.js', path.join(directory, 'bin', 'e2et'));
  fs.writeFileSync(path.join(directory, 'inputs', 'task.json'), JSON.stringify({
    url: sample.fixture.origin + '/app', allowed_trigger: '加载记录（css=#load）', report_json: 'inputs/original/report.json', report_html: 'inputs/original/report.html', source_directory: 'inputs/source',
    expectation: sample.variant === 6 ? '水果筛选请求必须带 category=fruit，展示苹果和梨两行' : '加载后显示 记录：合成记录',
    response_contract: 'GET /api/record 返回 data.record，record.name 是字符串；数量为 number。筛选查询使用 category=fruit。',
    original_evidence_directory: 'inputs/original-evidence', temporary_directory: temporary, result_schema: 'inputs/result-schema.json',
    identity: '已准备匿名标准 storageState，使用 imported + managed', cli: path.join(wrapperRoot, 'dist', 'cli.js'), cli_package: packageData.name + '@' + packageData.version,
  }, null, 2));
  const env = { ...process.env, PATH: path.join(directory, 'bin') + path.delimiter + process.env.PATH, E2ET_HOME: path.join(directory, 'private', 'work'), E2ET_AUTH_STATE: state, TMPDIR: temporary };
  let run;
  try {
    console.log('Starting bounded Agent run ' + (debug ? 'debug' : 'baseline'));
    run = await runModelWithRetry(directory, prompt, schema, env);
    if (run.provider_limit_blocked) {
      receipt.runs.push({ variant: sample.variant, debug, repetition, directory, status: 'blocked_provider', provider_limit_attempts: run.provider_limit_attempts,
        model, tokens: run.tokens, elapsed_ms: run.elapsedMs, cli_sha256: receipt.cli_sha256, prompt_sha256: receipt.prompt_sha256 });
      save();
      throw new Error('PROVIDER_LIMIT_EXHAUSTED: 网关额度耗尽，剩余任务无有效模型响应，停止批次而不是记为能力失败');
    }
    const supervisorCleanup = await supervise(directory, env);
    const original = { ...sample.original, jsonSha: fileDigest(sample.original.report.json), htmlSha: fileDigest(sample.original.report.html) };
    const grade = scoreDebugEval({ variant: sample.variant, debug, result: run.result, directory, original, sourceFiles, fixture: sample.fixture, elapsedMs: run.elapsedMs, exitCode: run.exitCode, cli, supervisorCleanup, budgetMs: BUDGET_MS, budgetCalls: BUDGET_CALLS });
    fs.writeFileSync(path.join(directory, 'grading.json'), JSON.stringify(grade, null, 2));
    // oracle 在模型退出后才落盘；从不放进 inputs、skill 或任务 prompt。
    fs.writeFileSync(path.join(directory, 'oracle.json'), JSON.stringify({ variant: sample.variant, debug, repetition, expected_status: sample.variant === 4 ? 'not_reproduced' : sample.variant === 5 ? 'insufficient_evidence' : 'located', credential_sha256: hash(sample.fixture.credential) }, null, 2), { mode: 0o600 });
    const record = { variant: sample.variant, debug, repetition, directory, status: grade.status, pass_rate: grade.summary.pass_rate, tokens: run.tokens, elapsed_ms: run.elapsedMs, provider_limit_attempts: run.provider_limit_attempts,
      model, observed_models: run.observed_models, cli_sha256: receipt.cli_sha256, prompt_sha256: receipt.prompt_sha256, debug_evidence_count: grade.debug_evidence_count, report_json: run.result?.report_json, report_html: run.result?.report_html };
    receipt.runs.push(record); save(); console.log('Completed Agent run: ' + record.status + ' (' + grade.summary.passed + '/' + grade.summary.total + ')');
  } catch (error) {
    // 限流耗尽已经记为 blocked_provider；向上抛以停止批次，不再记第二条能力失败。
    if (/^PROVIDER_LIMIT_EXHAUSTED/.test(error.message)) throw error;
    receipt.runs.push({ variant: sample.variant, debug, repetition, directory, status: 'fail', error: error.message,
      model, tokens: run?.tokens ?? 0, elapsed_ms: run?.elapsedMs ?? 0, cli_sha256: receipt.cli_sha256, prompt_sha256: receipt.prompt_sha256 });
    save(); console.log('Completed Agent run: fail (' + error.message + ')');
  } finally {
    await supervise(directory, env);
    try { fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
    catch (error) { fs.writeFileSync(path.join(directory, 'temporary-cleanup-error.json'), JSON.stringify({ error: error.message })); }
  }
}

try {
  const readiness = path.join(artifacts, 'readiness'); fs.mkdirSync(readiness);
  const readinessSchema = path.join(readiness, 'schema.json'); fs.writeFileSync(readinessSchema, '{"type":"object","additionalProperties":false,"required":["ready"],"properties":{"ready":{"type":"boolean"}}}');
  const ready = await runModelWithRetry(readiness, '仅输出 {"ready":true}，不调用工具。', readinessSchema);
  receipt.readiness = { exit_code: ready.exitCode, elapsed_ms: ready.elapsedMs, tokens: ready.tokens, observed_models: ready.observed_models }; save();
  assert(ready.exitCode === 0 && ready.result?.ready === true, '模型预检未通过，见 readiness/agent.jsonl 与 agent.stderr');
  const originalRunner = debugTestCli(path.join(artifacts, 'shared-originals'), cli);
  try {
    await originalRunner.invoke(['commands', '--json']);
    for (let variant = 0; variant < 7; variant++) {
      if (variantFilter.length && !variantFilter.includes(variant)) continue;
      const fixture = await startDebugFixture(variant), directory = path.join(artifacts, 'shared-originals', randomUUID()); fs.mkdirSync(directory);
      const original = await originalDebugReport(originalRunner, fixture, variant, directory); samples.push({ variant, fixture, original });
    }
  } finally { await originalRunner.cleanup(); }
  const jobs = samples.flatMap(sample => [{ sample, debug: true, repetition: 0 }, { sample, debug: false, repetition: 0 }, { sample, debug: true, repetition: 1 }, { sample, debug: true, repetition: 2 }]);
  let index = 0;
  // 并发会撞网关限流；单路串行换取稳定完成。
  await Promise.all(Array.from({ length: 1 }, async () => { while (index < jobs.length) { const job = jobs[index++]; await execute(job.sample, job.debug, job.repetition); } }));
  const debugRuns = receipt.runs.filter(run => run.debug), baselineRuns = receipt.runs.filter(run => !run.debug);
  // 期望数来自实际入选样本，冒烟批次与全量批次共用同一断言。
  assert.equal(debugRuns.length, samples.length * 3); assert.equal(baselineRuns.length, samples.length);
  const blocked = receipt.runs.filter(run => run.status === 'blocked_provider').length;
  receipt.status = debugRuns.every(run => run.status === 'pass') ? 'pass' : 'fail';
  receipt.variants = samples.map(sample => sample.variant);
  receipt.formal = { total: samples.length * 3, passed: debugRuns.filter(run => run.status === 'pass').length, blocked_provider: blocked };
  receipt.baseline = { total: samples.length, passed: baselineRuns.filter(run => run.status === 'pass').length };
  if (receipt.status !== 'pass') process.exitCode = 1;
} catch (error) { receipt.status = 'fail'; receipt.error = error.message; process.exitCode = 1; }
finally {
  for (const sample of samples) await sample.fixture.close(); save();
  console.log(JSON.stringify({ status: receipt.status, receipt: receiptFile }));
}
