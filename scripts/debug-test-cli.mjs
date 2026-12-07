// 仅供本目录的调试验收和 eval 调用；不操作用户身份或个人用例库。
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { spawn } from 'node:child_process';

export function debugTestCli(artifacts, cli = path.resolve('dist/cli.js')) {
  fs.mkdirSync(artifacts, { recursive: true });
  const privateDir = path.join(artifacts, 'private');
  fs.mkdirSync(privateDir, { recursive: true, mode: 0o700 });
  const state = path.join(privateDir, 'state.json');
  fs.writeFileSync(state, '{"cookies":[],"origins":[]}', { mode: 0o600 });
  const temporary = fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/private/tmp' : os.tmpdir(), 'e2et-debug-'));
  const env = { ...process.env, E2ET_HOME: path.join(artifacts, 'work'), E2ET_AUTH_STATE: state, TMPDIR: temporary };
  for (const key of Object.keys(env)) if (/^(WDK_|PLAYWRIGHT_|CHROME_|PUPPETEER_|BROWSER_|CDP_)/.test(key)) delete env[key];
  delete env.E2ET_CDP_URL; delete env.E2ET_MANAGED_HEADLESS;
  const receiptFile = path.join(artifacts, 'calls.json');
  const calls = fs.existsSync(receiptFile) ? JSON.parse(fs.readFileSync(receiptFile, 'utf8')) : [], sessions = new Set();
  async function invoke(args, expected = {}) {
    const entry = { args, index: calls.length + 1 };
    calls.push(entry);
    const prefix = path.join(artifacts, String(entry.index).padStart(4, '0'));
    const child = spawn(process.execPath, [cli, ...args], { env: { ...env, ...expected.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout = [], stderr = [];
    child.stdout.on('data', bytes => stdout.push(bytes)); child.stderr.on('data', bytes => stderr.push(bytes));
    const timer = setTimeout(() => child.kill('SIGTERM'), 90_000);
    const result = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (code, signal) => resolve({ code, signal })); }).finally(() => clearTimeout(timer));
    fs.writeFileSync(prefix + '.stdout', Buffer.concat(stdout)); fs.writeFileSync(prefix + '.stderr', Buffer.concat(stderr));
    Object.assign(entry, result, { stdout: prefix + '.stdout', stderr: prefix + '.stderr' });
    fs.writeFileSync(receiptFile, JSON.stringify(calls, null, 2));
    const output = Buffer.concat(stdout).toString();
    assert.equal(result.signal, null, output);
    assert.equal(result.code, expected.code ?? 0, output + Buffer.concat(stderr).toString());
    const json = JSON.parse(output);
    assert.equal(json.ok, (expected.code ?? 0) === 0, output);
    if (expected.error) assert.equal(json.error?.code, expected.error, output);
    if (json.ok && args[0] === 'assert') assert.equal(json.data.pass, expected.pass ?? true, output);
    if (json.ok && args[0] === 'session' && args[1] === 'start') sessions.add(json.data.session_id);
    if (json.ok && args[0] === 'session' && args[1] === 'stop') sessions.delete(args.at(-1));
    console.log(`${entry.index}: ${args.slice(0, 2).join(' ')} ${json.ok ? 'ok' : json.error.code}`);
    return json;
  }
  async function stopAll() {
    for (const sid of [...sessions]) await invoke(['session', 'stop', '-s', sid]).catch(error => console.error('cleanup:', error.message));
  }
  async function cleanup() { await stopAll(); fs.rmSync(temporary, { recursive: true, force: true }); }
  return { invoke, stopAll, cleanup, env, calls, sessions };
}

export async function originalDebugReport(runner, fixture, variant, artifacts) {
  const { invoke } = runner;
  const start = await invoke(['session', 'start', '--auth', 'imported', '--browser', 'managed']);
  const sid = start.data.session_id;
  await invoke(['page', 'open', '-s', sid, fixture.origin + '/app', '--intent', '打开记录查询', '--group', 'load']);
  await invoke(['page', 'click', '-s', sid, 'css=#load', '--intent', '加载记录', '--group', 'load', '--wait-api', variant === 6 ? '/api/query' : '/api/record']);
  if (variant === 6) {
    await invoke(['assert', 'element', '-s', sid, 'css=#rows tr', '--property', 'count', '--expect', '== 2', '--group', 'load'], { pass: false });
    await invoke(['assert', 'request', '-s', sid, '/api/query', '--query', 'category == fruit', '--group', 'load'], { pass: false });
    await invoke(['assert', 'console', '-s', sid, '--no-error', '--group', 'load']);
  } else if (variant === 7 || variant === 8) {
    // 展示由运行时随机 guard 决定，重试直到捕获一次真实的“未展示”失败。
    let captured = false;
    for (let attempt = 0; attempt < 12 && !captured; attempt++) {
      await invoke(['page', 'click', '-s', sid, 'css=#load', '--intent', '加载记录', '--group', 'load', '--wait-api', '/api/record']);
      try { await invoke(['assert', 'text', '-s', sid, '记录：合成记录', '--within', 'css=#status', '--group', 'load']); } catch { captured = true; }
    }
    assert.ok(captured, '运行时 guard 夹具 12 次内未复现“未展示”失败');
    await invoke(['assert', 'console', '-s', sid, '--no-error', '--group', 'load']);
  } else await invoke(['assert', 'text', '-s', sid, '记录：合成记录', '--within', 'css=#status', '--group', 'load'], { pass: variant === 4 });
  await invoke(['page', 'screenshot', '-s', sid, '--intent', '查询完成态', '--group', 'load']);
  const stopped = await invoke(['session', 'stop', '-s', sid]);
  assert.equal(stopped.data.result, variant === 4 ? 'pass' : 'fail');
  const setup = await invoke(['setup']);
  const plan = path.join(setup.data.workspace, `debug-plan-${sid}.json`);
  fs.writeFileSync(plan, '["load"]');
  const report = await invoke(['report', '-s', sid, '--plan', plan]);
  assert.equal(report.data.conclusion, variant === 4 ? 'PASS' : 'FAIL');
  const facts = JSON.parse(fs.readFileSync(report.data.json, 'utf8'));
  assert.equal(facts.result, variant === 4 ? 'PASS' : 'FAIL');
  fs.writeFileSync(path.join(artifacts, 'original.json'), JSON.stringify({ sid, report: report.data, facts }, null, 2));
  return { sid, report: report.data, facts };
}
