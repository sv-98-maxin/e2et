import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import { spawn } from 'node:child_process';
import { authorizeEvalCommand, fileDigest } from './debug-eval-boundary.mjs';

export async function startEvalSupervisor(config) {
  fs.mkdirSync(config.ledger, { recursive: true, mode: 0o700 });
  const calls = [], sessions = new Set(), traceHashes = {};
  let queue = Promise.resolve();
  const env = { ...process.env, E2ET_HOME: config.work, E2ET_AUTH_STATE: config.state, TMPDIR: config.temporary };
  for (const key of Object.keys(env)) if (/^(WDK_|PLAYWRIGHT_|CHROME_|PUPPETEER_|BROWSER_|CDP_)/.test(key)) delete env[key];
  delete env.E2ET_CDP_URL; delete env.E2ET_MANAGED_HEADLESS; delete env.NODE_OPTIONS;

  function snapshotTraces() {
    for (const sid of sessions) {
      const file = path.join(config.work, 'workspace', 'traces', sid, 'trace.jsonl');
      if (fs.existsSync(file)) traceHashes[sid] = fileDigest(file);
    }
  }
  async function invoke(args) {
    const index = calls.length + 1, entry = { slot: index, args };
    calls.push(entry);
    let output;
    try {
      if (index > config.budgetCalls) throw new Error(config.budgetCalls + ' 次调用预算已用完，保留证据并收尾');
      authorizeEvalCommand(args, config, sessions);
      output = await new Promise((resolve, reject) => {
        let stdout = '', stderr = '', killed = false;
        const child = spawn(process.execPath, [config.cli, ...args], { cwd: config.directory, env, stdio: ['ignore', 'pipe', 'pipe'] });
        child.stdout.on('data', bytes => { stdout += bytes; if (stdout.length > 24 * 1024 * 1024) { killed = true; child.kill('SIGTERM'); } });
        child.stderr.on('data', bytes => { stderr += bytes; });
        const timer = setTimeout(() => { killed = true; child.kill('SIGTERM'); }, 60_000);
        child.once('error', reject);
        child.once('exit', code => { clearTimeout(timer); resolve({ code: killed ? 3 : code ?? 3, stdout, stderr }); });
      });
    } catch (error) {
      output = { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'EVAL_BOUNDARY', message: error.message } }) + '\n', stderr: '' };
    }
    let json;
    try { json = JSON.parse(output.stdout); } catch {}
    if (json?.ok && args[0] === 'session' && args[1] === 'start') sessions.add(json.data.session_id);
    if (!config.debug && args[0] === 'commands' && json?.ok) {
      json.data.commands = json.data.commands.filter(command => command.name !== 'debug');
      output.stdout = JSON.stringify(json) + '\n';
    }
    const stem = path.join(config.ledger, String(index));
    fs.writeFileSync(stem + '.stdout', output.stdout, { mode: 0o600 }); fs.writeFileSync(stem + '.stderr', output.stderr, { mode: 0o600 });
    Object.assign(entry, { code: output.code, ok: json?.ok, error: json?.error?.code, session_id: json?.data?.session_id,
      report_json: json?.data?.json, report_html: json?.data?.html });
    for (const [field, file] of [['report_json_sha256', entry.report_json], ['report_html_sha256', entry.report_html]]) {
      if (file && fs.existsSync(file)) entry[field] = fileDigest(file);
    }
    fs.appendFileSync(path.join(config.ledger, 'calls.jsonl'), JSON.stringify(entry) + '\n', { mode: 0o600 });
    snapshotTraces();
    return output;
  }
  const server = http.createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/call') { response.writeHead(404); response.end(); return; }
    let body = '';
    try {
      for await (const bytes of request) { body += bytes; if (body.length > 256 * 1024) throw new Error('命令请求超限'); }
      const { args } = JSON.parse(body);
      if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string')) throw new Error('命令参数无效');
      const pending = queue.then(() => invoke(args)); queue = pending.catch(() => {});
      const result = await pending;
      response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(result));
    } catch { response.writeHead(400); response.end('invalid request'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, calls, traceHashes,
    refresh: snapshotTraces, close: async () => { await queue; await new Promise(resolve => server.close(resolve)); } };
}
