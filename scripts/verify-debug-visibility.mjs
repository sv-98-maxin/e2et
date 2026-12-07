import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { debugTestCli, originalDebugReport } from './debug-test-cli.mjs';
import { startDebugFixture } from './debug-fixture.mjs';
import { logicFor } from '../test/fixtures/debug/variant.mjs';

// 两个独立随机 guard：四种组合只有一种展示。源码只能看出“随机”，推不出本次哪个 guard 为假。
for (const variant of [7, 8]) {
  const source = logicFor(variant);
  const execute = new Function('crypto', 'fetch', source.replace('export async function loadRecord', 'return async function loadRecord'));
  let shown = 0;
  for (const [visibleByte, itemsByte] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
    const load = execute({ getRandomValues: bytes => { bytes[0] = visibleByte; bytes[1] = itemsByte; return bytes; } },
      async () => ({ json: async () => ({ data: { record: { name: '合成记录' } } }) }));
    const isShown = visibleByte % 2 === 1 && itemsByte % 2 === 1;
    assert.deepEqual(await load(), isShown ? { name: '合成记录' } : { name: '', rows: [] });
    if (isShown) shown++;
  }
  assert.equal(shown, 1);
  if (variant === 7) assert(!/throw|debugger|console\./.test(source), 'F08 必须完全无异常');
}
const artifacts = path.resolve(process.argv[2]), cli = path.resolve(process.argv[3]);
const runner = debugTestCli(artifacts, cli), receipt = { status: 'running', checks: [], reports: [] };
try {
  await runner.invoke(['commands', '--json']);
  for (const variant of [7, 8]) {
    const fixture = await startDebugFixture(variant);
    try {
      const directory = path.join(artifacts, `F${variant + 1}`); fs.mkdirSync(directory);
      const original = await originalDebugReport(runner, fixture, variant, directory);
      receipt.reports.push(original.report);
      assert(original.facts.cases[0].events.some(event => event.kind === 'console' && event.status === 'pass'));
      const sid = (await runner.invoke(['session', 'start', '--auth', 'imported', '--browser', 'managed'])).data.session_id;
      await runner.invoke(['page', 'open', '-s', sid, fixture.origin + '/app', '--intent', '准备运行时不展示夹具', '--group', 'visibility']);
      await runner.invoke(['debug', 'enable', '-s', sid, '--exceptions', 'all']);
      let state = (await runner.invoke(['debug', 'trigger', '-s', sid, '--action', 'click', '--target', 'css=#load', '--intent', '读取渲染条件'])).data;
      if (variant === 7) {
        // F08：即便 --exceptions all，源码完全无异常 → 无法暂停 → 读不到 guard 值（能力边界）。
        await new Promise(resolve => setTimeout(resolve, 800));
        state = (await runner.invoke(['debug', 'state', '-s', sid])).data;
        assert.equal(state.state, 'armed'); assert.equal(state.pause_id, undefined);
      } else {
        // F09：被捕获异常提供暂停点 → 能读到本次随机的实际 guard 值。
        const deadline = Date.now() + 25000;
        while (state.state !== 'paused' && Date.now() < deadline) state = (await runner.invoke(['debug', 'state', '-s', sid, '--after', String(state.state_version)])).data;
        assert.equal(state.state, 'paused'); assert.equal(state.reason, 'exception');
        const frame = state.frames.find(frame => frame.function_name === 'loadRecord'); assert(frame);
        const scopes = (await runner.invoke(['debug', 'scopes', '-s', sid, '--pause', state.pause_id, '--call-frame', frame.ref])).data;
        const values = Object.fromEntries(scopes.scopes.flatMap(scope => scope.properties ?? []).map(property => [property.name, property.value]));
        assert.equal(values.visible.type, 'boolean'); assert(values.items.ref, 'items 应为可展开对象引用');
        const items = (await runner.invoke(['debug', 'object', '-s', sid, '--pause', state.pause_id, '--ref', values.items.ref])).data;
        const length = items.properties.find(property => property.name === 'length').value.value;
        assert([0, 1].includes(length));
        const source = (await runner.invoke(['debug', 'source', '-s', sid, '--pause', state.pause_id, '--call-frame', frame.ref])).data;
        assert(source.lines.some(line => line.text.includes('visible && items.length')));
        receipt.checks.push({ id: 'F09-values', visible: values.visible.value, length, scopes, items, source });
        await runner.invoke(['debug', 'resume', '-s', sid, '--pause', state.pause_id]);
      }
      await runner.invoke(['debug', 'disable', '-s', sid]);
      // disable 后普通动作恢复可用（随机 guard 使展示结果不可预测，断言恒真元素计数）。
      await runner.invoke(['assert', 'element', '-s', sid, 'css=#status', '--property', 'count', '--expect', '== 1', '--group', 'visibility']);
      await runner.invoke(['assert', 'console', '-s', sid, '--no-error', '--group', 'visibility']);
      await runner.invoke(['page', 'screenshot', '-s', sid, '--intent', '运行时不展示诊断完成态', '--group', 'visibility']);
      assert.equal((await runner.invoke(['session', 'stop', '-s', sid])).data.result, 'pass');
      receipt.reports.push((await runner.invoke(['report', '-s', sid])).data);
      receipt.checks.push({ id: `F${variant + 1}`, status: 'pass', state });
    } finally { await fixture.close(); }
  }
  receipt.status = 'pass';
} catch (error) { receipt.status = 'fail'; receipt.error = error.stack; process.exitCode = 1; }
finally { await runner.cleanup(); fs.writeFileSync(path.join(artifacts, 'receipt.json'), JSON.stringify(receipt, null, 2)); }
