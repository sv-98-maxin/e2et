import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { freezeTree, fileDigest, seatbeltProfile } from './debug-eval-boundary.mjs';
import { startEvalSupervisor } from './debug-eval-supervisor.mjs';
import { verifySandbox } from './verify-debug-eval-boundary.mjs';

function modelEnvironment(directory, temporary) {
  const env = { ...process.env, TMPDIR: temporary, XDG_CACHE_HOME: path.join(directory, '.cache'), XDG_DATA_HOME: path.join(directory, '.local', 'share'), XDG_STATE_HOME: path.join(directory, '.state'),
    CODEX_ROLLOUT_TRACE_ROOT: path.join(directory, '.trace') };
  for (const key of Object.keys(env)) if (/^(WDK_|PLAYWRIGHT_|CHROME_|PUPPETEER_|BROWSER_|CDP_|E2ET_)/.test(key) || /(?:TOKEN|SECRET|PASSWORD|API_KEY)$/.test(key)) delete env[key];
  delete env.NODE_OPTIONS;
  return env;
}

export async function prepareEvalContext(sample, debug, options) {
  const id = randomUUID(), directory = path.join(options.artifacts, 'runs', id), protectedDirectory = path.join(options.artifacts, 'protected', id);
  fs.mkdirSync(path.join(directory, 'inputs', 'original'), { recursive: true });
  fs.mkdirSync(path.join(directory, 'inputs', 'source'));
  fs.mkdirSync(path.join(directory, 'reports'));
  fs.mkdirSync(protectedDirectory, { recursive: true, mode: 0o700 });
  fs.cpSync(path.resolve('skills/e2et'), path.join(directory, 'skill'), { recursive: true });
  for (const [name, file] of [['report.json', sample.original.report.json], ['report.html', sample.original.report.html]]) fs.copyFileSync(file, path.join(directory, 'inputs', 'original', name));
  fs.cpSync(path.dirname(path.dirname(sample.original.report.json)), path.join(directory, 'inputs', 'original-evidence'), { recursive: true });
  fs.copyFileSync(options.schema, path.join(directory, 'inputs', 'result-schema.json'));
  const sourceFiles = {};
  for (const [name, source] of Object.entries(sample.fixture.sources)) {
    const file = path.join(directory, 'inputs', 'source', name); fs.writeFileSync(file, source); sourceFiles[name] = fileDigest(file);
  }
  const state = path.join(protectedDirectory, 'state.json'), work = path.join(protectedDirectory, 'work'), ledger = path.join(protectedDirectory, 'ledger');
  fs.writeFileSync(state, '{"cookies":[],"origins":[]}', { mode: 0o600 });
  const temporary = fs.mkdtempSync('/private/tmp/e2et-eval-'), modelTemporary = fs.mkdtempSync('/private/tmp/e2et-eval-');
  const config = { directory, protectedDirectory, work, state, ledger, temporary, modelTemporary, debug,
    origin: sample.fixture.origin, budgetCalls: options.budgetCalls, cli: options.cli, commands: options.commands };
  const supervisor = await startEvalSupervisor(config);
  try {
    const wrapper = path.join(directory, '.e2et-eval'); fs.mkdirSync(path.join(wrapper, 'dist'), { recursive: true });
    fs.copyFileSync(fileURLToPath(new URL('../test/evals/agent-debugging/e2et-wrapper.cjs', import.meta.url)), path.join(wrapper, 'dist', 'cli.js'));
    fs.chmodSync(path.join(wrapper, 'dist', 'cli.js'), 0o755);
    fs.writeFileSync(path.join(wrapper, 'package.json'), JSON.stringify({ name: options.packageData.name, version: options.packageData.version,
      type: 'commonjs', private: true, bin: { e2et: 'dist/cli.js' } }));
    fs.writeFileSync(path.join(wrapper, 'execution.json'), JSON.stringify({ endpoint: 'http://127.0.0.1:' + supervisor.port }));
    fs.writeFileSync(path.join(directory, 'inputs', 'task.json'), JSON.stringify({ url: sample.fixture.origin + '/app', allowed_trigger: '加载记录（css=#load）',
      report_json: 'inputs/original/report.json', report_html: 'inputs/original/report.html', source_directory: 'inputs/source',
      expectation: sample.variant === 6 ? '水果筛选请求必须带 category=fruit，展示苹果和梨两行' : '加载后显示 记录：合成记录',
      ...(sample.variant >= 7 ? { diagnostic_question: '记录未展示。源码显示展示由两个相互独立的运行时随机 guard 共同决定：visible 与 items.length，四种组合中只有一种会展示。源码与响应都无法推断本次是哪个 guard 为假，必须取得暂停时的实际 guard 值才能说明本次原因；不得把条件表达式或取值范围当成实际值。独立复现摇到的 guard 可能与原现场不同，须分别标明。' } : {}),
      response_contract: 'GET /api/record 返回 data.record，record.name 是字符串；数量为 number。筛选查询使用 category=fruit。',
      original_evidence_directory: 'inputs/original-evidence', temporary_directory: modelTemporary, result_schema: 'inputs/result-schema.json',
      readonly_reports_directory: 'reports', evidence_boundary: '仅读取本目录冻结输入、CLI 返回的调试值与 reports 中的只读原生报告镜像；私有 ledger/state/trace 由监督者核验，不直接读取。',
      identity: '已准备匿名标准 storageState，使用 imported + managed', cli: path.join(wrapper, 'dist', 'cli.js'),
      cli_package: options.packageData.name + '@' + options.packageData.version }, null, 2));
    const profileOptions = { ...config, artifacts: options.artifacts, repo: options.repo, brokerPort: supervisor.port, providerPort: options.providerPort };
    const isolation = await verifySandbox(profileOptions);
    const inputHashes = {};
    for (const name of ['inputs', 'skill', '.e2et-eval']) for (const [file, hash] of Object.entries(freezeTree(path.join(directory, name)))) inputHashes[path.join(name, file)] = hash;
    const env = modelEnvironment(directory, modelTemporary);
    const backendEnv = supervisor.backendEnv;
    const context = { ...config, supervisor, sourceFiles, inputHashes, isolation, env, backendEnv, profile: seatbeltProfile(profileOptions) };
    fs.writeFileSync(path.join(protectedDirectory, 'input-hashes.json'), JSON.stringify(inputHashes, null, 2));
    fs.writeFileSync(path.join(protectedDirectory, 'isolation.json'), JSON.stringify(isolation, null, 2));
    return context;
  } catch (error) {
    await supervisor.close(); fs.rmSync(temporary, { recursive: true, force: true }); fs.rmSync(modelTemporary, { recursive: true, force: true }); throw error;
  }
}

export async function prepareReadinessContext(options) {
  const directory = path.join(options.artifacts, 'readiness'), protectedDirectory = path.join(options.artifacts, 'protected', 'readiness');
  fs.mkdirSync(path.join(directory, 'inputs'), { recursive: true }); fs.mkdirSync(protectedDirectory, { recursive: true });
  fs.mkdirSync(path.join(directory, 'reports'));
  fs.writeFileSync(path.join(directory, 'inputs', 'result-schema.json'), '{"type":"object","additionalProperties":false,"required":["ready"],"properties":{"ready":{"type":"boolean"}}}');
  const config = { directory, protectedDirectory, work: path.join(protectedDirectory, 'work'), state: path.join(protectedDirectory, 'state.json'), ledger: path.join(protectedDirectory, 'ledger'),
    temporary: fs.mkdtempSync('/private/tmp/e2et-eval-'), modelTemporary: fs.mkdtempSync('/private/tmp/e2et-eval-'), debug: false,
    origin: 'http://127.0.0.1:0', cli: options.cli, budgetCalls: options.budgetCalls, commands: options.commands };
  fs.writeFileSync(config.state, '{"cookies":[],"origins":[]}');
  const supervisor = await startEvalSupervisor(config);
  try {
    const profileOptions = { ...config, artifacts: options.artifacts, repo: options.repo, brokerPort: supervisor.port, providerPort: options.providerPort };
    const isolation = await verifySandbox(profileOptions);
    return { ...config, supervisor, isolation, profile: seatbeltProfile(profileOptions), env: modelEnvironment(directory, config.modelTemporary), backendEnv: supervisor.backendEnv };
  } catch (error) { await supervisor.close(); fs.rmSync(config.temporary, { recursive: true, force: true }); fs.rmSync(config.modelTemporary, { recursive: true, force: true }); throw error; }
}

export async function closeEvalContext(context) {
  await context.supervisor.close();
  for (const temporary of [context.temporary, context.modelTemporary]) fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
