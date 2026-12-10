import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { debugTestCli } from './debug-test-cli.mjs';
import { startDebugFixture } from './debug-fixture.mjs';

const artifacts = path.resolve(process.argv[2]), cli = path.resolve(process.argv[3] ?? 'dist/cli.js');
const runner = debugTestCli(artifacts, cli), fixture = await startDebugFixture(4);
const receiptFile = path.join(artifacts, 'receipt.json');
const receipt = fs.existsSync(receiptFile) ? JSON.parse(fs.readFileSync(receiptFile, 'utf8')) : { checks: [], protocol: [], reports: [] };
const cliHash = createHash('sha256').update(fs.readFileSync(cli)).digest('hex');
if (receipt.cli_sha256) assert.equal(receipt.cli_sha256, cliHash, 'CLI 已变化，重新在独立目录验收');
receipt.cli_sha256 = cliHash;
if (receipt.error) { receipt.previous_failures ??= []; receipt.previous_failures.push(receipt.error); delete receipt.error; }
receipt.status = 'running';
const { invoke } = runner;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const alive = pid => {
  try { return !execFileSync('ps', ['-p', String(pid), '-o', 'stat='], { encoding: 'utf8' }).trim().startsWith('Z'); }
  catch { return false; }
};
async function waitGone(meta) {
  const deadline = Date.now() + 12_000;
  while ((alive(meta.pid) || alive(meta.browser_pid)) && Date.now() < deadline) await delay(50);
  assert.equal(alive(meta.pid), false); assert.equal(alive(meta.browser_pid), false);
}
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const trace = sid => fs.readFileSync(path.join(runner.env.E2ET_HOME, 'workspace', 'traces', sid, 'trace.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
async function check(id, run) { if (receipt.checks.some(check => check.id === id && check.status === 'pass')) return; await run(); receipt.checks.push({ id, status: 'pass' }); fs.writeFileSync(path.join(artifacts, 'receipt.json'), JSON.stringify(receipt, null, 2)); console.log(id + ': pass'); }
async function start(url) {
  const sid = (await invoke(['session', 'start', '--auth', 'imported', '--browser', 'managed'])).data.session_id;
  if (url) await invoke(['page', 'open', '-s', sid, fixture.origin + url, '--intent', '准备协议夹具', '--group', 'check']);
  return sid;
}
async function pause(sid, action = 'click', input = 'css=#run') {
  let state = (await invoke(['debug', 'trigger', '-s', sid, '--action', action, action === 'open' ? '--url' : action === 'click' ? '--target' : '--key', input, '--intent', '触发可重复的合成故障'])).data;
  const deadline = Date.now() + 25_000;
  while (state.state !== 'paused' && Date.now() < deadline) state = (await invoke(['debug', 'state', '-s', sid, '--after', String(state.state_version)])).data;
  assert.equal(state.state, 'paused', JSON.stringify(state)); assert(['exception', 'promiseRejection'].includes(state.reason));
  return state;
}
async function scopes(sid, state, index = 0) {
  return (await invoke(['debug', 'scopes', '-s', sid, '--pause', state.pause_id, '--call-frame', state.frames[index].ref])).data;
}
const properties = data => Object.fromEntries(data.scopes.filter(scope => scope.scope_type !== 'global' && scope.scope_type !== 'script').flatMap(scope => scope.properties ?? []).map(property => [property.name, property.value]));
async function stop(sid) { return invoke(['session', 'stop', '-s', sid]); }

try {
  const definitions = (await invoke(['commands', '--json'])).data.commands;
  assert.equal(definitions.length, 61);
  for (const sub of ['enable', 'trigger', 'state', 'scopes', 'object', 'source', 'resume', 'disable']) assert(definitions.some(command => command.name === 'debug' && command.subcommand === sub));
  await check('B01', async () => {
    const sid = await start();
    try {
      await invoke(['debug', 'enable', '-s', sid]);
      const state = await pause(sid, 'open', fixture.origin + '/aux?mode=load&value=load-proof');
      assert.equal(state.frames[0].function_name, 'throwRecord');
      assert.equal(properties(await scopes(sid, state)).value.value, 'load-proof');
      const source = (await invoke(['debug', 'source', '-s', sid, '--pause', state.pause_id, '--call-frame', state.frames[0].ref])).data;
      assert(source.lines.some(line => line.text.includes('协议夹具异常')));
      receipt.protocol.push({ id: 'B01', state, source });
    } finally { await stop(sid); }
  });
  await check('B02', async () => {
    for (const action of ['click', 'press']) {
      const sid = await start('/aux?value=' + action);
      try {
        await invoke(['debug', 'enable', '-s', sid]);
        const state = await pause(sid, action, action === 'click' ? 'css=#run' : 'Enter');
        assert(state.frames.length >= 2);
        await scopes(sid, state, 1);
        await invoke(['debug', 'resume', '-s', sid, '--pause', state.pause_id]);
        await invoke(['debug', 'disable', '-s', sid]);
        await invoke(['assert', 'data', '-s', sid, '--global', 'debugCount', '--equals', '1', '--group', 'check']);
        await invoke(['page', 'screenshot', '-s', sid, '--intent', '一次输入完成态', '--group', 'check']);
      } finally { await stop(sid); }
    }
  });
  await check('B03', async () => {
    for (const mode of ['timer', 'promise']) {
      const sid = await start('/aux?mode=' + mode);
      try {
        await invoke(['debug', 'enable', '-s', sid]); const state = await pause(sid);
        receipt.protocol.push({ mode, reason: state.reason, operation: state.operation });
        assert.equal(properties(await scopes(sid, state)).value.value, 'alpha');
      } finally { await stop(sid); }
    }
  });
  await check('B04', async () => {
    const sid = await start('/aux?mode=caught');
    try {
      await invoke(['debug', 'enable', '-s', sid]);
      await invoke(['debug', 'trigger', '-s', sid, '--action', 'click', '--target', 'css=#run', '--intent', '被捕获的异常']);
      await delay(700); assert.equal((await invoke(['debug', 'state', '-s', sid])).data.state, 'armed');
      await invoke(['debug', 'enable', '-s', sid, '--exceptions', 'all']); const state = await pause(sid);
      assert.equal(state.reason, 'exception'); await scopes(sid, state);
    } finally { await stop(sid); }
  });
  await check('B05', async () => {
    const sid = await start('/aux?mode=healthy');
    try {
      await invoke(['debug', 'enable', '-s', sid]);
      await invoke(['debug', 'trigger', '-s', sid, '--action', 'click', '--target', 'css=#run', '--intent', '健康对照']);
      await delay(700); assert.equal((await invoke(['debug', 'state', '-s', sid])).data.state, 'armed');
      await invoke(['page', 'state', '-s', sid], { code: 1, error: 'DEBUG_ACTIVE' });
      const console = (await invoke(['page', 'console', '-s', sid])).data; assert.equal(console.cached, true);
      await invoke(['debug', 'disable', '-s', sid]);
      await invoke(['assert', 'text', '-s', sid, '正常完成', '--group', 'check']);
      await invoke(['page', 'screenshot', '-s', sid, '--intent', '健康完成态', '--group', 'check']);
      assert.equal((await stop(sid)).data.result, 'pass');
      await invoke(['ir', 'build', '-s', sid], { code: 1, error: 'SESSION_DEBUGGED' });
    } finally { if (runner.sessions.has(sid)) await stop(sid); }
    const normal = await start('/aux?mode=healthy');
    await invoke(['page', 'click', '-s', normal, 'css=#run', '--intent', '普通健康操作', '--group', 'check', '--wait-text', '正常完成']);
    await invoke(['assert', 'text', '-s', normal, '正常完成', '--group', 'check']);
    await invoke(['assert', 'console', '-s', normal, '--no-error', '--group', 'check']);
    await invoke(['page', 'screenshot', '-s', normal, '--intent', '普通健康完成态', '--group', 'check']);
    assert.equal((await stop(normal)).data.result, 'pass');
    const setup = (await invoke(['setup'])).data; const plan = path.join(setup.workspace, 'normal-plan.json'); fs.writeFileSync(plan, '["check"]');
    const report = (await invoke(['report', '-s', normal, '--plan', plan])).data; assert.equal(report.conclusion, 'PASS'); receipt.reports.push(report);
    await invoke(['ir', 'build', '-s', normal, '--name', 'debug-healthy-control']);
  });
  await check('B06', async () => {
    const sid = await start('/aux?value=long-pause');
    try {
      await invoke(['debug', 'enable', '-s', sid]); const state = await pause(sid, 'press', 'Enter');
      await delay(31_500);
      const after = (await invoke(['debug', 'state', '-s', sid])).data; assert.equal(after.pause_id, state.pause_id);
      assert.equal(properties(await scopes(sid, after)).value.value, 'long-pause');
      receipt.protocol.push({ id: 'B06', state_before: state, state_after: after, pause_duration_ms: 31_500 });
      await invoke(['debug', 'resume', '-s', sid, '--pause', state.pause_id]); await invoke(['debug', 'disable', '-s', sid]);
      await invoke(['assert', 'data', '-s', sid, '--global', 'debugCount', '--equals', '1', '--group', 'check']);
    } finally { await stop(sid); }
  });
  await check('B07', async () => {
    const sid = await start('/aux?value=old');
    try {
      await invoke(['debug', 'enable', '-s', sid]); const old = await pause(sid); const oldScope = await scopes(sid, old);
      const oldRef = properties(oldScope).guarded.ref;
      await invoke(['debug', 'resume', '-s', sid, '--pause', old.pause_id]);
      await invoke(['debug', 'trigger', '-s', sid, '--action', 'open', '--url', fixture.origin + '/aux?value=new', '--intent', '新文档复现']);
      await delay(700); const current = await pause(sid);
      await invoke(['debug', 'object', '-s', sid, '--pause', current.pause_id, '--ref', oldRef], { code: 1, error: 'DEBUG_REFERENCE' });
      await invoke(['debug', 'source', '-s', sid, '--pause', old.pause_id, '--call-frame', old.frames[0].ref], { code: 1, error: 'DEBUG_REFERENCE' });
      assert.equal(properties(await scopes(sid, current)).value.value, 'new');
    } finally { await stop(sid); }
  });
  await check('B08', async () => {
    const first = await start('/aux'), second = await start('/aux');
    try {
      for (const [sid, value] of [[first, 'first-value'], [second, 'second-value']]) {
        await invoke(['page', 'execute', '-s', sid, `(() => { localStorage.setItem('debug-value','${value}'); return true; })()`, '--intent', '设置隔离合成值']);
        await invoke(['debug', 'enable', '-s', sid]);
      }
      const a = await pause(first), b = await pause(second);
      assert.equal(properties(await scopes(first, a)).value.value, 'first-value'); assert.equal(properties(await scopes(second, b)).value.value, 'second-value');
      await invoke(['debug', 'object', '-s', second, '--pause', b.pause_id, '--ref', a.exception.ref], { code: 1, error: 'DEBUG_REFERENCE' });
      await invoke(['debug', 'disable', '-s', first]); assert.equal((await invoke(['debug', 'state', '-s', second])).data.pause_id, b.pause_id);
    } finally { await stop(first); await stop(second); }
  });
  await check('B09', async () => {
    const sid = await start('/aux');
    try {
      await invoke(['debug', 'enable', '-s', sid]); const state = await pause(sid), values = properties(await scopes(sid, state));
      for (const [key, type, raw] of [['absent', 'undefined'], ['nil', 'object'], ['nan', 'number', 'NaN'], ['negativeZero', 'number', '-0'], ['big', 'bigint', '12n'], ['infinity', 'number', 'Infinity'], ['negativeInfinity', 'number', '-Infinity']]) {
        assert.equal(values[key].type, type); if (raw) assert.equal(values[key].unserializableValue, raw);
      }
      const guarded = (await invoke(['debug', 'object', '-s', sid, '--pause', state.pause_id, '--ref', values.guarded.ref])).data; assert(guarded.properties.some(property => property.get?.type === 'function'));
      await invoke(['debug', 'object', '-s', sid, '--pause', state.pause_id, '--ref', values.proxy.ref], { code: 1, error: 'DEBUG_UNSUPPORTED_OBJECT' });
      const many = (await invoke(['debug', 'object', '-s', sid, '--pause', state.pause_id, '--ref', values.many.ref])).data; assert.equal(many.properties.length, 100); assert.equal(many.complete, false);
      const secret = (await invoke(['debug', 'object', '-s', sid, '--pause', state.pause_id, '--ref', values.sensitive.ref])).data;
      assert(!JSON.stringify(secret).includes('fixture-only-secret')); assert(!JSON.stringify(secret).includes('second-fixture-secret')); assert.equal(secret.complete, false);
      await invoke(['debug', 'disable', '-s', sid]);
      await invoke(['assert', 'data', '-s', sid, '--global', 'debugGetters', '--equals', '0', '--group', 'check']);
      await invoke(['assert', 'data', '-s', sid, '--global', 'debugProxyReads', '--equals', '0', '--group', 'check']);
    } finally { await stop(sid); }
    for (const url of ['/inline', '/bundle']) {
      const sid = await start(url);
      try {
        await invoke(['debug', 'enable', '-s', sid]); const state = await pause(sid);
        const source = (await invoke(['debug', 'source', '-s', sid, '--pause', state.pause_id, '--call-frame', state.frames[0].ref])).data;
        assert(source.lines.some(line => line.text.includes('throw new Error')));
        if (url === '/inline') { assert.equal(source.script.start_line, 6); assert.equal(source.script.start_column, 8); assert.equal(source.location.line, 8); }
        else { assert.equal(source.location.line, 0); assert(source.location.column > 60_000); assert.equal(source.truncated, true); }
        receipt.protocol.push({ url, source });
      } finally { await stop(sid); }
    }
  });
  await check('B10', async () => {
    const framed = await start('/aux?mode=frame');
    await invoke(['debug', 'enable', '-s', framed]);
    await invoke(['debug', 'trigger', '-s', framed, '--action', 'click', '--target', 'css=#run', '--intent', '不支持的 iframe 暂停']);
    await delay(700);
    assert.equal((await invoke(['debug', 'state', '-s', framed])).data.state, 'armed');
    assert(trace(framed).some(event => event.op === 'ignored_pause' && event.data.code === 'DEBUG_UNSUPPORTED_FRAME'));
    await stop(framed);
    const sid = await start('/aux?mode=debugger');
    await invoke(['debug', 'enable', '-s', sid]); await invoke(['debug', 'trigger', '-s', sid, '--action', 'click', '--target', 'css=#run', '--intent', 'debugger 语句']);
    await delay(700); const state = (await invoke(['debug', 'state', '-s', sid])).data; assert.equal(state.state, 'armed');
    const ignored = trace(sid).find(event => event.op === 'ignored_pause'); assert(ignored); receipt.protocol.push({ debugger_statement_reason: ignored.data.reason });
    const previous = trace(sid).filter(event => event.op === 'state_wait_started').length;
    const waiting = spawn(process.execPath, [cli, 'debug', 'state', '-s', sid, '--after', String(state.state_version)], { env: runner.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '', stdout = ''; waiting.stdout.on('data', bytes => stdout += bytes); waiting.stderr.on('data', bytes => stderr += bytes);
    const deadline = Date.now() + 8000; while (trace(sid).filter(event => event.op === 'state_wait_started').length === previous && Date.now() < deadline) await delay(50);
    assert(trace(sid).filter(event => event.op === 'state_wait_started').length > previous);
    waiting.kill('SIGINT'); const exit = await new Promise(resolve => waiting.once('close', (code, signal) => resolve({ code, signal })));
    receipt.protocol.push({ waiter_interrupted: exit, stdout, stderr });
    assert.equal((await invoke(['debug', 'state', '-s', sid])).data.state, 'armed'); await stop(sid);
    const paused = await start('/aux'); await invoke(['debug', 'enable', '-s', paused]); await pause(paused); const meta = readJson(path.join(runner.env.E2ET_HOME, 'sessions', paused + '.json'));
    await stop(paused); await waitGone(meta);
    const killed = await start('/aux'); await invoke(['debug', 'enable', '-s', killed]); await pause(killed); const owned = readJson(path.join(runner.env.E2ET_HOME, 'sessions', killed + '.json'));
    process.kill(owned.browser_pid, 'SIGKILL'); await waitGone(owned);
    const ended = await invoke(['session', 'stop', '-s', killed]);
    assert.equal(ended.data.result, 'aborted');
    assert.equal(readJson(path.join(runner.env.E2ET_HOME, 'sessions', killed + '.json')).session_end.result, 'aborted');
  });
  receipt.status = 'pass';
} catch (error) { receipt.status = 'fail'; receipt.error = error.stack; process.exitCode = 1; }
finally {
  await runner.cleanup(); await fixture.close();
  fs.writeFileSync(path.join(artifacts, 'receipt.json'), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify({ status: receipt.status, receipt: path.join(artifacts, 'receipt.json') }));
}
