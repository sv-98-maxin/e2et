// 普通行断点的真实浏览器协议验证：匿名 loopback 夹具 + managed headless + e2et CLI。
// 用法：node scripts/verify-debug-breakpoint.mjs <artifacts-dir> [cli]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { debugTestCli } from './debug-test-cli.mjs';
import { startDebugFixture } from './debug-fixture.mjs';
import { logicFor } from '../test/fixtures/debug/variant.mjs';

const artifacts = path.resolve(process.argv[2] ?? 'artifacts/debug-breakpoint');
const cli = path.resolve(process.argv[3] ?? 'dist/cli.js');
const runner = debugTestCli(artifacts, cli);
const receipt = { status: 'running', checks: [], reports: [], versions: {} };
const GUARD_LINE = 6; // logic.js 第 6 行：if (visible && items.length > 0)

async function waitState(sid, predicate) {
  const deadline = Date.now() + 25_000;
  let state = (await runner.invoke(['debug', 'state', '-s', sid])).data;
  while (!predicate(state) && Date.now() < deadline) state = (await runner.invoke(['debug', 'state', '-s', sid, '--after', String(state.state_version)])).data;
  return state;
}

function readPauseValues(scopes) {
  const properties = scopes.scopes.flatMap(scope => scope.properties ?? []);
  const byName = Object.fromEntries(properties.map(property => [property.name, property]));
  return { visible: byName.visible, items: byName.items };
}

function traceFacts(sid) {
  const file = path.join(artifacts, 'work', 'workspace', 'traces', sid, 'trace.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

try {
  // 1. commands 合同自发现
  const commands = (await runner.invoke(['commands', '--json'])).data.commands;
  const enable = commands.find(command => command.name === 'debug' && command.subcommand === 'enable');
  assert(enable, 'commands 必须列出 debug enable');
  assert(enable.args.some(arg => arg.name === '--breakpoint' && arg.kind === 'string'), 'debug enable 必须广告 --breakpoint');
  receipt.versions.commands = enable.args.map(arg => arg.name);

  // 2. F08：源码完全无 throw/debugger/console，普通断点停在真实 guard 行
  const fixture = await startDebugFixture(7);
  try {
    const source = fixture.sources['logic.js'];
    assert(!/throw|debugger|console\./.test(source), 'F08 源码必须完全无异常/注入');
    const sid = (await runner.invoke(['session', 'start', '--auth', 'imported', '--browser', 'managed'])).data.session_id;
    await runner.invoke(['page', 'open', '-s', sid, fixture.origin + '/app', '--intent', '准备行断点夹具', '--group', 'breakpoint']);
    const breakpoint = `${fixture.origin}/logic.js:${GUARD_LINE}`;
    const enabled = (await runner.invoke(['debug', 'enable', '-s', sid, '--breakpoint', breakpoint])).data;
    assert.equal(enabled.breakpoint.requested_line, GUARD_LINE);
    assert.match(enabled.breakpoint.url, /\/logic\.js$/);
    const breakpointId = enabled.breakpoint.breakpoint_id;
    assert(breakpointId, 'enable 后必须公开 CDP breakpoint_id');
    assert.equal((await runner.invoke(['debug', 'enable', '-s', sid, '--breakpoint', breakpoint])).data.breakpoint.breakpoint_id, breakpointId, '相同配置 enable 不得重复安装');

    await runner.invoke(['debug', 'trigger', '-s', sid, '--action', 'click', '--target', 'css=#load', '--intent', '触发普通行断点']);
    let state = await waitState(sid, current => current.state === 'paused');
    assert.equal(state.state, 'paused');
    assert.equal(state.breakpoint?.hit_breakpoint_id, breakpointId);
    assert.equal(state.breakpoint?.requested_line, GUARD_LINE);
    assert.equal(state.breakpoint?.status, 'resolved');
    const frame = state.frames.find(candidate => candidate.function_name === 'loadRecord') ?? state.frames[0];
    assert(frame, '暂停必须暴露主文档栈帧');
    const scopes = (await runner.invoke(['debug', 'scopes', '-s', sid, '--pause', state.pause_id, '--call-frame', frame.ref])).data;
    const values = readPauseValues(scopes);
    assert.equal(values.visible?.value?.type, 'boolean', 'visible 必须是真实局部布尔');
    assert(values.items?.value?.ref || values.items?.ref, 'items 必须可展开');
    const items = (await runner.invoke(['debug', 'object', '-s', sid, '--pause', state.pause_id, '--ref', values.items.value?.ref ?? values.items.ref])).data;
    const length = items.properties.find(property => property.name === 'length')?.value?.value;
    assert([0, 1].includes(length), 'items.length 必须为真实 0/1');
    const pausedSource = (await runner.invoke(['debug', 'source', '-s', sid, '--pause', state.pause_id, '--call-frame', frame.ref])).data;
    assert(pausedSource.lines.some(line => line.text.includes('visible && items.length')), 'source 必须包含实际 guard');
    assert.equal(pausedSource.location.line, state.breakpoint.actual_line, 'source 实际位置必须与暂停/解析行一致');
    if (state.breakpoint.resolved_line !== undefined) assert.equal(state.breakpoint.actual_line, state.breakpoint.resolved_line);
    assert.equal(state.exception, undefined, '普通断点 data 不得冒充异常');
    receipt.checks.push({ id: 'F08-breakpoint', sourceLine: pausedSource.location.line, visible: values.visible.value.value, length, breakpoint: state.breakpoint });
    await runner.invoke(['debug', 'resume', '-s', sid, '--pause', state.pause_id]);

    // 3. 刷新后同一 CDP 断点自动重绑并再次命中
    await runner.invoke(['debug', 'trigger', '-s', sid, '--action', 'open', '--url', fixture.origin + '/app', '--intent', '刷新后重绑断点']);
    state = await waitState(sid, current => current.state !== 'paused' && current.breakpoint?.status === 'resolved');
    assert.notEqual(state.breakpoint?.breakpoint_id, undefined);
    assert.equal(state.breakpoint?.breakpoint_id, breakpointId, '刷新重绑必须复用同一断点，不重复安装');
    await runner.invoke(['debug', 'trigger', '-s', sid, '--action', 'click', '--target', 'css=#load', '--intent', '刷新后再次触发']);
    state = await waitState(sid, current => current.state === 'paused');
    assert.equal(state.state, 'paused'); assert.equal(state.breakpoint?.hit_breakpoint_id, breakpointId);
    receipt.checks.push({ id: 'F08-refresh-rebind', breakpoint: state.breakpoint });
    await runner.invoke(['debug', 'resume', '-s', sid, '--pause', state.pause_id]);

    // 4. disable 清理后同一路径不再暂停，stop 无残留
    const disabled = (await runner.invoke(['debug', 'disable', '-s', sid])).data;
    assert.equal(disabled.cleanup_complete, true);
    await runner.invoke(['page', 'click', '-s', sid, 'css=#load', '--intent', 'disable 后普通点击', '--group', 'breakpoint', '--wait-api', '/api/record']);
    await runner.invoke(['assert', 'element', '-s', sid, 'css=#status', '--property', 'count', '--expect', '== 1', '--group', 'breakpoint']);
    const afterDisable = traceFacts(sid);
    const disableIndex = afterDisable.findLastIndex(event => event.t === 'debug' && event.op === 'disable');
    assert(disableIndex >= 0, 'trace 必须记录 disable');
    assert(!afterDisable.slice(disableIndex + 1).some(event => event.t === 'debug' && event.op === 'paused'), 'disable 后不得再出现暂停');
    assert.equal((await runner.invoke(['session', 'stop', '-s', sid])).data.result, 'pass');
    assert(!(await runner.invoke(['session', 'list'])).data.sessions.some(session => session.id === sid && session.status === 'running'), 'stop 后不得残留存活会话');
    receipt.reports.push((await runner.invoke(['report', '-s', sid])).data);
    receipt.checks.push({ id: 'F08-disable-stop', disableIndex, traceEvents: afterDisable.length });
  } finally { await fixture.close(); }

  // 5. F09：原 --exceptions all 能力不回退
  const exceptionFixture = await startDebugFixture(8);
  try {
    assert.equal(logicFor(8), exceptionFixture.sources['logic.js']);
    const sid = (await runner.invoke(['session', 'start', '--auth', 'imported', '--browser', 'managed'])).data.session_id;
    await runner.invoke(['page', 'open', '-s', sid, exceptionFixture.origin + '/app', '--intent', '准备异常夹具', '--group', 'exception']);
    await runner.invoke(['debug', 'enable', '-s', sid, '--exceptions', 'all']);
    await runner.invoke(['debug', 'trigger', '-s', sid, '--action', 'click', '--target', 'css=#load', '--intent', '触发被捕获异常']);
    const state = await waitState(sid, current => current.state === 'paused');
    assert.equal(state.reason, 'exception');
    const frame = state.frames.find(candidate => candidate.function_name === 'loadRecord') ?? state.frames[0];
    const scopes = (await runner.invoke(['debug', 'scopes', '-s', sid, '--pause', state.pause_id, '--call-frame', frame.ref])).data;
    assert(readPauseValues(scopes).visible, 'exception all 仍须读取 visible');
    await runner.invoke(['debug', 'resume', '-s', sid, '--pause', state.pause_id]);
    assert.equal((await runner.invoke(['debug', 'disable', '-s', sid])).data.cleanup_complete, true);
    await runner.invoke(['assert', 'element', '-s', sid, 'css=#status', '--property', 'count', '--expect', '== 1', '--group', 'exception']);
    assert.equal((await runner.invoke(['session', 'stop', '-s', sid])).data.result, 'pass');
    receipt.checks.push({ id: 'F09-exception-all', reason: state.reason });
  } finally { await exceptionFixture.close(); }

  receipt.status = 'pass';
} catch (error) {
  receipt.status = 'fail'; receipt.error = error.stack; process.exitCode = 1;
} finally {
  await runner.cleanup();
  fs.writeFileSync(path.join(artifacts, 'receipt.json'), JSON.stringify(receipt, null, 2));
}
