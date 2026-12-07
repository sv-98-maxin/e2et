import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import { spawn } from 'node:child_process';
import { finished } from 'node:stream/promises';
import { authorizeEvalCommand, fileDigest, requireFile } from './debug-eval-boundary.mjs';
import { createHash } from 'node:crypto';

export async function startEvalSupervisor(config) {
  fs.mkdirSync(config.ledger, { recursive: true, mode: 0o700 });
  const calls = [], sessions = new Set(), traceHashes = {};
  let queue = Promise.resolve(), pendingCount = 0, accepting = true, closing;
  const readingRequests = new Set(), connections = new Set();
  const cancelReaders = () => { for (const request of readingRequests) request.destroy(); readingRequests.clear(); };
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
      if (!accepting) throw new Error('模型已结束，取消尚未执行的 CLI 请求');
      if (index > config.budgetCalls) throw new Error(config.budgetCalls + ' 次调用预算已用完，保留证据并收尾');
      const authorized = authorizeEvalCommand(args, config, sessions);
      let executedArgs = args;
      if (authorized?.diagnosisBytes) {
        const snapshot = path.join(config.ledger, index + '.diagnosis.json');
        fs.writeFileSync(snapshot, authorized.diagnosisBytes, { mode: 0o600 });
        executedArgs = ['report', 'annotate', authorized.reportFile, '--diagnosis', snapshot];
      }
      entry.executed_args = executedArgs;
      output = await new Promise((resolve, reject) => {
        let stdout = '', stderr = '', killed = false;
        const child = spawn(process.execPath, [config.cli, ...executedArgs], { cwd: config.directory, env, stdio: ['ignore', 'pipe', 'pipe'] });
        child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
        child.stdout.on('data', bytes => { stdout += bytes; if (stdout.length > 24 * 1024 * 1024) { killed = true; child.kill('SIGTERM'); } });
        child.stderr.on('data', bytes => { stderr += bytes; });
        const timer = setTimeout(() => { killed = true; child.kill('SIGTERM'); }, 60_000);
        child.once('error', error => { clearTimeout(timer); reject(error); });
        child.once('exit', async code => {
          clearTimeout(timer);
          let flushTimer;
          await Promise.race([Promise.all([finished(child.stdout), finished(child.stderr)]).catch(() => {}), new Promise(resolve => { flushTimer = setTimeout(resolve, 1000); })]);
          if (flushTimer) clearTimeout(flushTimer);
          child.stdout.destroy(); child.stderr.destroy();
          resolve({ code: killed ? 3 : code ?? 3, stdout, stderr });
        });
      });
    } catch (error) {
      output = { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'EVAL_BOUNDARY', message: error.message } }) + '\n', stderr: '' };
    }
    let json;
    try { json = JSON.parse(output.stdout); } catch {}
    const rawStdout = output.stdout;
    if (json?.ok && typeof json.data?.json === 'string' && typeof json.data?.html === 'string') {
      try {
        const roots = [path.join(config.work, 'workspace', 'reports')];
        const jsonFile = requireFile(json.data.json, roots, config.directory), htmlFile = requireFile(json.data.html, roots, config.directory);
        const jsonBytes = fs.readFileSync(jsonFile), htmlBytes = fs.readFileSync(htmlFile);
        const key = createHash('sha256').update(jsonBytes).update(htmlBytes).digest('hex');
        const directory = path.join(config.directory, 'reports', key);
        fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(directory, 'report.json'), jsonBytes, { mode: 0o600 });
        fs.writeFileSync(path.join(directory, 'report.html'), htmlBytes, { mode: 0o600 });
        entry.private_report_json = jsonFile; entry.private_report_html = htmlFile;
        Object.assign(json.data, { report_dir: directory, json: path.join(directory, 'report.json'), html: path.join(directory, 'report.html'), verified_readonly_mirror: true });
        output.stdout = JSON.stringify(json) + '\n';
      } catch {
        json = { ok: false, error: { code: 'EVAL_REPORT_OUTPUT', message: '增强报告镜像发布失败，私有原报告保留' } };
        output = { code: 1, stdout: JSON.stringify(json) + '\n', stderr: output.stderr };
      }
    }
    if (json?.ok && args[0] === 'session' && args[1] === 'start') sessions.add(json.data.session_id);
    if (!config.debug && args[0] === 'commands' && json?.ok) {
      json.data.commands = json.data.commands.filter(command => command.name !== 'debug');
      output.stdout = JSON.stringify(json) + '\n';
    }
    const stem = path.join(config.ledger, String(index));
    fs.writeFileSync(stem + '.raw.stdout', rawStdout, { mode: 0o600 });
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
    if (!accepting) { response.writeHead(410); response.end('model run ended'); return; }
    let body = '', bodyBytes = 0;
    request.setEncoding('utf8');
    readingRequests.add(request);
    try {
      for await (const bytes of request) { body += bytes; bodyBytes += Buffer.byteLength(bytes); if (bodyBytes > 256 * 1024) throw new Error('命令请求超限'); }
      readingRequests.delete(request);
      const { args } = JSON.parse(body);
      if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string')) throw new Error('命令参数无效');
      if (!accepting) throw new Error('model run ended');
      pendingCount++;
      const pending = queue.then(() => invoke(args)).finally(() => { pendingCount--; }); queue = pending.catch(() => {});
      const result = await pending;
      response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(result));
    } catch {
      if (!request.aborted && !response.destroyed && !response.socket?.destroyed && !response.headersSent) { response.writeHead(400); response.end('invalid request'); }
    } finally { readingRequests.delete(request); }
  });
  server.requestTimeout = 5000; server.headersTimeout = 5000;
  server.on('connection', socket => { connections.add(socket); socket.once('close', () => connections.delete(socket)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, calls, traceHashes, backendEnv: env,
    seal: () => { const complete = pendingCount === 0 && readingRequests.size === 0; accepting = false; cancelReaders(); return complete; }, drain: () => queue,
    refresh: snapshotTraces, close: () => {
      if (closing) return closing;
      closing = (async () => {
        accepting = false; cancelReaders(); await queue;
        await new Promise(resolve => {
          const timer = setTimeout(() => { for (const socket of connections) socket.destroy(); resolve(); }, 2000);
          server.close(() => { clearTimeout(timer); resolve(); }); server.closeAllConnections();
        });
      })();
      return closing;
    } };
}
