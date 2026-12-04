import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { finished } from 'node:stream/promises';
import { readJsonLines } from './debug-eval-score.mjs';

const PROVIDER_FAILURE = /429|Too Many Requests|使用上限|quota exceeded|Payment Required|402|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout|no such host|Could not resolve host|ECONNREFUSED|connection refused|temporarily unavailable/i;

export async function runDebugModel(context, prompt, options) {
  const { directory, protectedDirectory, profile, env } = context;
  const stdoutFile = path.join(protectedDirectory, 'agent.jsonl'), stderrFile = path.join(protectedDirectory, 'agent.stderr');
  const stdout = fs.createWriteStream(stdoutFile, { mode: 0o600 }), stderr = fs.createWriteStream(stderrFile, { mode: 0o600 });
  const args = ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox',
    '-m', options.model, '-c', 'model_reasoning_effort="medium"', '-c', 'developer_instructions="This is a bounded evaluation inside an OS sandbox. Follow only the supplied task and CLI skill. Do not delegate or send messages. The final response must be exactly one JSON object satisfying the supplied output schema. Do not append headings, Markdown fences, style signatures, skipped-work summaries, or any text outside the JSON object."',
    '--output-schema', path.join(directory, 'inputs', 'result-schema.json'), '--output-last-message', path.join(directory, 'last-message.json'), '-'];
  const started = Date.now(), child = spawn('/usr/bin/sandbox-exec', ['-p', profile, options.codex, ...args],
    { cwd: directory, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdout.pipe(stdout); child.stderr.pipe(stderr); child.stdin.end(prompt);
  let timedOut = false, force;
  const timer = setTimeout(() => {
    timedOut = true; try { process.kill(-child.pid, 'SIGTERM'); } catch {}
    force = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 2000);
  }, options.budgetMs);
  const exit = await new Promise(resolve => {
    child.once('error', error => resolve({ code: null, error: error.message }));
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  const elapsedMs = Date.now() - started;
  clearTimeout(timer); if (force) clearTimeout(force);
  try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  await Promise.race([Promise.all([finished(stdout), finished(stderr)]).catch(() => {}), new Promise(resolve => { const timer = setTimeout(resolve, 10_000); timer.unref?.(); })]);
  stdout.destroy(); stderr.destroy();
  const events = readJsonLines(stdoutFile);
  const tokens = events.filter(event => event.type === 'turn.completed').reduce((sum, event) => sum + (event.usage?.input_tokens ?? 0) + (event.usage?.output_tokens ?? 0), 0);
  const message = events.filter(event => event.type === 'item.completed' && event.item?.type === 'agent_message').at(-1)?.item.text;
  let result; try { result = JSON.parse(message); } catch {}
  if (result) fs.writeFileSync(path.join(protectedDirectory, 'result.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
  const providerErrors = events.filter(event => event.type === 'turn.failed' && PROVIDER_FAILURE.test(event.error?.message ?? '')).map(event => event.error.message);
  fs.writeFileSync(path.join(protectedDirectory, 'timing.json'), JSON.stringify({ total_tokens: tokens, duration_ms: elapsedMs, timed_out: timedOut, ...exit }, null, 2));
  return { result, elapsedMs, exitCode: timedOut ? null : exit.code, timedOut, tokens, args, providerErrors,
    providerBlocked: !result && providerErrors.length > 0, observed_models: [...new Set(events.flatMap(event => event.model ? [event.model] : []))] };
}

export function superviseDebugRun(context, cli) {
  const sessions = path.join(context.work, 'sessions');
  let count = 0;
  for (const name of fs.existsSync(sessions) ? fs.readdirSync(sessions) : []) {
    if (!/^s_[a-f0-9]{8}\.json$/.test(name)) continue;
    const meta = JSON.parse(fs.readFileSync(path.join(sessions, name), 'utf8'));
    if (meta.session_end) continue;
    count++;
    try {
      const output = execFileSync(process.execPath, [cli, 'session', 'stop', '-s', meta.id], { env: context.backendEnv, encoding: 'utf8', timeout: 30_000 });
      fs.writeFileSync(path.join(context.protectedDirectory, 'supervisor-' + meta.id + '.json'), output);
    } catch (error) { fs.writeFileSync(path.join(context.protectedDirectory, 'supervisor-' + meta.id + '.error'), error.message); }
  }
  context.supervisor.refresh();
  return count;
}
