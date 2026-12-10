import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { finished } from 'node:stream/promises';
import { readJsonLines } from './debug-eval-score.mjs';
import { fileDigest } from './debug-eval-boundary.mjs';
import { modelOutcome } from './debug-eval-provider.mjs';

export const executionStatus = (timedOut, code) => timedOut ? 'timed_out' : code === 0 ? 'completed' : 'failed';
export const receiptExecution = run => ({ execution_status: run?.executionStatus ?? null, actual_status: run?.result?.status ?? null });

export async function runDebugModel(context, prompt, options) {
  const { directory, protectedDirectory, profile, env } = context;
  fs.mkdirSync(path.join(directory, '.state', 'sqlite'), { recursive: true });
  fs.mkdirSync(path.join(directory, '.state', 'logs'), { recursive: true });
  const installationFile = path.join(os.homedir(), '.codex', 'installation_id'), installationHash = fileDigest(installationFile);
  const stdoutFile = path.join(protectedDirectory, 'agent.jsonl'), stderrFile = path.join(protectedDirectory, 'agent.stderr');
  const stdout = fs.createWriteStream(stdoutFile, { mode: 0o600 }), stderr = fs.createWriteStream(stderrFile, { mode: 0o600 });
  const args = ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', '--dangerously-bypass-approvals-and-sandbox',
    '-c', 'model_provider=' + JSON.stringify(options.providerName), '-c', 'model_providers.' + options.providerName + '=' + options.providerConfig,
    '-c', 'sqlite_home=' + JSON.stringify(path.join(directory, '.state', 'sqlite')), '-c', 'log_dir=' + JSON.stringify(path.join(directory, '.state', 'logs')),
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
    child.once('error', error => resolve({ code: null, error: error.message, commandsSettled: context.supervisor.seal() }));
    child.once('exit', (code, signal) => resolve({ code, signal, commandsSettled: context.supervisor.seal() }));
  });
  const elapsedMs = Date.now() - started;
  clearTimeout(timer); if (force) clearTimeout(force);
  try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  await Promise.race([Promise.all([finished(stdout), finished(stderr)]).catch(() => {}), new Promise(resolve => { const timer = setTimeout(resolve, 10_000); timer.unref?.(); })]);
  stdout.destroy(); stderr.destroy();
  const events = readJsonLines(stdoutFile);
  const tokens = events.filter(event => event.type === 'turn.completed').reduce((sum, event) => sum + (event.usage?.input_tokens ?? 0) + (event.usage?.output_tokens ?? 0), 0);
  const outcome = modelOutcome(events, exit.code, timedOut), result = outcome.result;
  if (result) fs.writeFileSync(path.join(protectedDirectory, 'result.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
  const status = executionStatus(timedOut, exit.code);
  fs.writeFileSync(path.join(protectedDirectory, 'timing.json'), JSON.stringify({ total_tokens: tokens, duration_ms: elapsedMs, timed_out: timedOut, execution_status: status, ...exit }, null, 2));
  const installationUnchanged = fileDigest(installationFile) === installationHash;
  return { ...outcome, elapsedMs, exitCode: timedOut ? null : installationUnchanged ? exit.code : 1, timedOut, executionStatus: status, tokens, args, installationUnchanged, commandsSettled: exit.commandsSettled,
    observed_models: [...new Set(events.flatMap(event => event.model ? [event.model] : []))] };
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
