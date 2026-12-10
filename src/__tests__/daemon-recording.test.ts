import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runDaemon } from '../daemon/daemon.js';
import { DaemonClient } from '../daemon/client.js';
import { FlowRecorder, RecordingControlError } from '../daemon/flow-recorder.js';
import { resolveSocketPath } from '../daemon/session-meta.js';

class Cdp {
  calls: string[] = [];
  executeGate?: Promise<void>;
  enterExecute?: () => void;
  private listeners = new Map<string, Set<(value: any) => void>>();
  on(name: string, listener: (value: any) => void) {
    const listeners = this.listeners.get(name) ?? new Set(); listeners.add(listener); this.listeners.set(name, listeners);
    return () => { listeners.delete(listener); };
  }
  onClose() {}
  close() {}
  async send(method: string, params: any = {}): Promise<any> {
    this.calls.push(method);
    if (method === 'Page.navigate') setTimeout(() => { for (const listener of this.listeners.get('Page.loadEventFired') ?? []) listener({}); }, 0);
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: 'loader', url: 'http://fixture.test/app', securityOrigin: 'http://fixture.test' } } };
    if (method === 'Accessibility.getFullAXTree') return { nodes: [] };
    if (method === 'Page.captureScreenshot') return { data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64') };
    if (method === 'Page.getLayoutMetrics') return { cssContentSize: { width: 1440, height: 900 } };
    if (method === 'Runtime.evaluate') return { result: { value: await this.evaluate(String(params.expression ?? '')) } };
    return {};
  }
  async evaluate(expression: string): Promise<any> {
    this.calls.push(expression);
    if (expression === '42' || expression.includes('const value = (0, eval)("42")')) { this.enterExecute?.(); await this.executeGate; return 42; }
    if (expression.includes("querySelectorAll('iframe')")) return [];
    if (expression.includes('location.origin') && expression.includes('location.href')) return { url: 'http://fixture.test/app', origin: 'http://fixture.test' };
    if (expression.includes('location.href')) return 'http://fixture.test/app';
    if (expression.includes('readyState')) return 'complete';
    if (expression.includes('innerWidth')) return { width: 1440, height: 900, deviceScaleFactor: 1 };
    if (expression.includes('__e2etChangeCount')) return 0;
    if (expression.includes('__e2etObserver')) return true;
    return null;
  }
}

describe('daemon 的录制控制请求', () => {
  let root: string, previous: string | undefined, done: Promise<void>, client: DaemonClient, cdp: Cdp, socket: string;
  beforeEach(async () => {
    previous = process.env.E2ET_HOME; root = fs.mkdtempSync(path.join(os.tmpdir(), 'daemon-recording-')); process.env.E2ET_HOME = root;
    cdp = new Cdp(); socket = resolveSocketPath('s_20000000');
    done = runDaemon('s_20000000', { env: 'default', socketPath: socket, exitOnStop: false,
      browserBootstrap: async () => ({ tabId: 'page', session: cdp as any, endpoint: 'http://127.0.0.1:0' }) });
    for (let i = 0; i < 100; i++) { if (await DaemonClient.ping(socket, 100)) break; await new Promise(resolve => setTimeout(resolve, 20)); }
    client = await DaemonClient.connect(socket);
  });
  afterEach(async () => {
    if (client) { if (await DaemonClient.ping(socket, 100)) await client.request('stop', {}).catch(() => {}); client.close(); }
    if (done) await done;
    vi.restoreAllMocks();
    if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const open = () => client.request('page.open', { url: 'http://fixture.test/app', intent: '打开隔离页面' });
  it('暂停必须有已启动录像，CLI 原因之外的输入被拒绝', async () => {
    await expect(client.request('recording.pause', { reason: 'awaiting_user' })).rejects.toMatchObject({ code: 'NOT_READY' });
    await open();
    await expect(client.request('recording.pause', { reason: 'idle' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
  it('暂停后旧证据与未知方法不恢复，页面 execute 才恢复', async () => {
    await open();
    expect(await client.request('recording.pause', { reason: 'off_page_work' })).toMatchObject({ recording: 'paused', reason: 'off_page_work' });
    const resume = vi.spyOn(FlowRecorder.prototype, 'resumeIfPaused');
    await client.request('page.console', {}).catch(() => {});
    await client.request('assert.data', { value_ref: 'missing', equals: true }).catch(() => {});
    await client.request('debug.state', {});
    await client.request('page.unknown', {}).catch(() => {});
    expect(resume).not.toHaveBeenCalled();
    const result = await client.request('page.execute', { expression: '42', intent: '继续页面执行' }) as any;
    expect(result.result).toBe(42);
    expect(resume).toHaveBeenCalledTimes(1);
  });
  it('恢复报错时 handler 不执行，不能发生未录制的业务写入', async () => {
    await open(); await client.request('recording.pause', { reason: 'awaiting_user' });
    vi.spyOn(FlowRecorder.prototype, 'resumeIfPaused').mockRejectedValueOnce(new RecordingControlError('RECORDING_ERROR', 'native resume failed'));
    const before = cdp.calls.length;
    await expect(client.request('page.execute', { expression: '42', intent: '不得执行' })).rejects.toMatchObject({ code: 'RECORDING_ERROR' });
    expect(cdp.calls).toHaveLength(before);
  });
  it('执行在途时暂停返回 BUSY，执行结束后才能暂停', async () => {
    await open(); let release!: () => void;
    cdp.executeGate = new Promise(resolve => { release = resolve; });
    const entered = new Promise<void>(resolve => { cdp.enterExecute = resolve; });
    const execution = client.request('page.execute', { expression: '42', intent: '在途执行' });
    try {
      await entered;
      await expect(client.request('recording.pause', { reason: 'awaiting_user' })).rejects.toMatchObject({ code: 'BUSY' });
    } finally { release(); await execution; }
    expect(await client.request('recording.pause', { reason: 'awaiting_user' })).toMatchObject({ recording: 'paused' });
  });
  it('恢复准备中尚未创建 action，也不能被 stop 抢先收尾', async () => {
    await open(); await client.request('recording.pause', { reason: 'awaiting_user' });
    const original = FlowRecorder.prototype.resumeIfPaused;
    let release!: () => void, enter!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const entered = new Promise<void>(resolve => { enter = resolve; });
    vi.spyOn(FlowRecorder.prototype, 'resumeIfPaused').mockImplementationOnce(async function (this: FlowRecorder) { enter(); await gate; await original.call(this); });
    const execution = client.request('page.execute', { expression: '42', intent: '恢复后执行' });
    void execution.catch(() => {});
    try {
      await entered;
      await expect(client.request('stop', {})).rejects.toMatchObject({ code: 'BUSY' });
    } finally { release(); await execution.catch(() => {}); }
    expect(await execution).toMatchObject({ result: 42 });
  });
});
