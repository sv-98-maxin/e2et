import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runDebugModel, receiptExecution } from '../../scripts/debug-eval-runner.mjs';

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'e2et-eval-runner-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

async function run(events: unknown[], exitCode: number, options: { budgetMs?: number; hang?: boolean } = {}) {
  const directory = path.join(root, 'agent'), protectedDirectory = path.join(root, 'protected');
  fs.mkdirSync(directory); fs.mkdirSync(protectedDirectory);
  const executable = path.join(root, 'fake-codex.cjs');
  fs.writeFileSync(executable, '#!/usr/bin/env node\n' + events.map(event => 'console.log(' + JSON.stringify(JSON.stringify(event)) + ');').join('\n')
    + '\nprocess.exitCode=' + exitCode + ';' + (options.hang ? '\nsetInterval(() => {}, 1000);' : ''));
  fs.chmodSync(executable, 0o755);
  const result = await runDebugModel({ directory, protectedDirectory, profile: '(version 1) (allow default)', env: process.env,
    supervisor: { seal: () => true } }, 'synthetic runner probe', { codex: executable, model: 'synthetic', providerName: 'test', providerConfig: '{}', budgetMs: options.budgetMs ?? 5000 });
  return { ...result, directory, protectedDirectory };
}

// 这些集成用例真实启动 macOS Seatbelt；跨平台判定由 debug-eval-provider.test.ts 覆盖。
describe.skipIf(process.platform !== 'darwin')('eval 只采信成功 turn 的最终结果', () => {
  it('中间 JSON 后发生 429，不能把 progress 当最终结果', async () => {
    const result = await run([{ type: 'item.completed', item: { type: 'agent_message', text: '{"progress":"reading evidence"}' } },
      { type: 'turn.failed', error: { message: 'unexpected status 429 Too Many Requests' } }], 1);
    expect(result.result).toBeUndefined(); expect(result.providerBlocked).toBe(true);
  });
  it('HTTP 500 是 provider 故障，不能记模型能力失败', async () => {
    const result = await run([{ type: 'turn.failed', error: { message: 'unexpected status 500 Internal Server Error' } }], 1);
    expect(result.providerBlocked).toBe(true);
  });
  it('早先成功的 JSON 不能覆盖后来失败的 turn', async () => {
    const result = await run([{ type: 'item.completed', item: { type: 'agent_message', text: '{"ready":true}' } }, { type: 'turn.completed', usage: {} },
      { type: 'turn.failed', error: { message: 'HTTP 503 Service Unavailable' } }], 1);
    expect(result.result).toBeUndefined(); expect(result.providerBlocked).toBe(true);
  });
  it('重连后成功完成的最终结果保留，不因早期 503 重试', async () => {
    const result = await run([{ type: 'error', message: 'Reconnecting: HTTP 503 Service Unavailable' },
      { type: 'item.completed', item: { type: 'agent_message', text: '{"ready":true}' } }, { type: 'turn.completed', usage: {} }], 0);
    expect(result.result).toEqual({ ready: true }); expect(result.providerBlocked).toBe(false);
  });
  it('已恢复的 503 不能把最终上下文超限改成 provider 故障', async () => {
    const result = await run([{ type: 'error', message: 'Reconnecting: HTTP 503 Service Unavailable' },
      { type: 'item.completed', item: { type: 'command_execution', command: 'synthetic CLI', exit_code: 0 } },
      { type: 'turn.failed', error: { message: 'Context window exceeded' } }], 1);
    expect(result.result).toBeUndefined(); expect(result.providerBlocked).toBe(false);
    expect(result.providerErrors).toEqual(['Reconnecting: HTTP 503 Service Unavailable']);
  });
  it('重连后的最终 429 仍然是 provider 故障', async () => {
    const result = await run([{ type: 'error', message: 'Reconnecting: HTTP 503 Service Unavailable' },
      { type: 'item.completed', item: { type: 'command_execution', command: 'synthetic CLI', exit_code: 0 } },
      { type: 'turn.failed', error: { message: 'HTTP 429 Too Many Requests' } }], 1);
    expect(result.result).toBeUndefined(); expect(result.providerBlocked).toBe(true);
  });
  it('成功结束但最终文本不是 JSON，属于结果合同失败', async () => {
    const result = await run([{ type: 'error', message: 'Reconnecting: HTTP 503 Service Unavailable' },
      { type: 'item.completed', item: { type: 'agent_message', text: 'not JSON' } }, { type: 'turn.completed', usage: {} }], 0);
    expect(result.result).toBeUndefined(); expect(result.providerBlocked).toBe(false);
  });
  it('短预算只吐中间 JSON 时记录 timed_out 且不采用中间结果', async () => {
    const result = await run([{ type: 'item.completed', item: { type: 'agent_message', text: '{"progress":"reading evidence"}' } }], 0, { budgetMs: 500, hang: true });
    expect(result.result).toBeUndefined();
    expect(result.timedOut).toBe(true);
    expect(result.executionStatus).toBe('timed_out');
    expect(receiptExecution(result)).toEqual({ execution_status: 'timed_out', actual_status: null });
    expect(result.providerBlocked).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(result.protectedDirectory, 'timing.json'), 'utf8')).execution_status).toBe('timed_out');
  });
  it('已恢复的早期 503 不能把后续模型超时改成 provider 故障', async () => {
    const result = await run([{ type: 'error', message: 'Reconnecting: HTTP 503 Service Unavailable' },
      { type: 'item.completed', item: { type: 'command_execution', command: 'synthetic CLI', exit_code: 0 } }], 0, { budgetMs: 500, hang: true });
    expect(result.timedOut).toBe(true);
    expect(result.executionStatus).toBe('timed_out');
    expect(result.providerBlocked).toBe(false);
  });
  it('最后仅有 Reconnecting 503 且实际超时仍是有效失败', async () => {
    const result = await run([{ type: 'error', message: 'Reconnecting: HTTP 503 Service Unavailable' }], 0, { budgetMs: 500, hang: true });
    expect(result.result).toBeUndefined();
    expect(result.timedOut).toBe(true);
    expect(result.executionStatus).toBe('timed_out');
    expect(result.providerBlocked).toBe(false);
  });
});
