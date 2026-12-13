import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { NetworkTrace } from '../daemon/network-trace.js';
import { traceDir } from '../daemon/session-meta.js';

class FakeCdp {
  private listeners = new Map<string, Array<(params: any) => void>>();
  frame = { id: 'main', url: 'https://example.test/home' };
  on(method: string, handler: (params: any) => void): () => void {
    const list = this.listeners.get(method) ?? [];
    list.push(handler);
    this.listeners.set(method, list);
    return () => this.listeners.set(method, list.filter(item => item !== handler));
  }
  async send<T = any>(method: string): Promise<T> {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: this.frame } } as T;
    if (method === 'Network.getResponseBody') return { body: '{"ok":true}' } as T;
    return {} as T;
  }
  emit(method: string, params: any): void {
    for (const handler of this.listeners.get(method) ?? []) handler(params);
  }
}

function readRequests(id: string): any[] {
  return fs.readFileSync(path.join(traceDir(id), 'trace.jsonl'), 'utf8').trim().split('\n')
    .map(line => JSON.parse(line)).filter(event => event.t === 'request');
}

describe('Mock 请求来源身份', () => {
  let home: string, previous: string | undefined;
  beforeEach(() => {
    previous = process.env.E2ET_HOME;
    home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mock-source-'));
    process.env.E2ET_HOME = home;
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('按 Network networkId 绑定实际命中，未命中的请求仍标真实来源', async () => {
    const cdp = new FakeCdp();
    const trace = new NetworkTrace('mock-source', cdp as any);
    trace.install();
    await trace.initialize('__source__');
    await trace.enable();
    const action = trace.beginAction('click', '重试')!;
    for (const requestId of ['net-1', 'net-2']) {
      cdp.emit('Network.requestWillBeSent', {
        requestId, frameId: 'main', type: 'XHR', wallTime: Date.now() / 1000,
        request: { url: `https://example.test/${requestId}`, method: 'POST', headers: {} },
      });
    }
    trace.markMocked('__source__', 'net-1');
    trace.markMockSeen('__source__', 'net-2');
    cdp.emit('Network.responseReceived', { requestId: 'net-1', response: { status: 200, headers: { 'content-type': 'application/json' } } });
    cdp.emit('Network.responseReceived', { requestId: 'net-2', response: { status: 200, headers: { 'content-type': 'application/json' } } });
    cdp.emit('Network.loadingFinished', { requestId: 'net-1' });
    cdp.emit('Network.loadingFinished', { requestId: 'net-2' });
    trace.finishAction(action, true);
    await trace.flush();
    const requests = readRequests('mock-source');
    expect(requests.map(request => ({ path: request.path, mocked: request.mocked, tracked: request.mock_tracked }))).toEqual([
      { path: '/net-1', mocked: true, tracked: true },
      { path: '/net-2', mocked: false, tracked: true },
    ]);
  });
});
