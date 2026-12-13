import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { EvidenceCommands } from '../daemon/evidence-commands.js';
import { NetworkTrace } from '../daemon/network-trace.js';
import { traceDir } from '../daemon/session-meta.js';

class ScriptedCdp {
  private handlers = new Map<string, Array<(params: any) => void>>();
  private bodies = new Map<string, string>();
  private networkId = '';
  private release!: () => void;
  private acknowledgment = new Promise<void>(resolve => { this.release = resolve; });
  constructor(private readonly delayedAck: boolean) {}
  on(method: string, handler: (params: any) => void): () => void {
    const list = this.handlers.get(method) ?? [];
    list.push(handler); this.handlers.set(method, list);
    return () => this.handlers.set(method, list.filter(item => item !== handler));
  }
  emit(method: string, params: any): void {
    if (method === 'Network.requestWillBeSent') this.networkId = params.requestId;
    for (const handler of this.handlers.get(method) ?? []) handler(params);
  }
  async send<T = any>(method: string, params: any = {}): Promise<T> {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: 'document', url: 'https://client.test/' } } } as T;
    if (method === 'Network.getResponseBody') return { body: this.bodies.get(params.requestId) ?? '', base64Encoded: false } as T;
    if (method === 'Fetch.fulfillRequest' || method === 'Fetch.continueRequest') {
      const body = method === 'Fetch.fulfillRequest' ? Buffer.from(params.body ?? '', 'base64').toString('utf8') : '{"ready":true}';
      this.bodies.set(this.networkId, body);
      const headers = method === 'Fetch.fulfillRequest'
        ? Object.fromEntries((params.responseHeaders ?? []).map((header: any) => [header.name, header.value]))
        : { 'content-type': 'application/json' };
      this.emit('Network.responseReceived', { requestId: this.networkId, response: { status: params.responseCode ?? 200, headers } });
      this.emit('Network.loadingFinished', { requestId: this.networkId });
      if (method === 'Fetch.fulfillRequest' && this.delayedAck) await this.acknowledgment;
    }
    return {} as T;
  }
  releaseAck(): void { this.release(); }
}

describe('Mock 来源时序与身份覆盖', () => {
  let home: string, previous: string | undefined;
  beforeEach(() => {
    previous = process.env.E2ET_HOME;
    home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mock-timing-'));
    process.env.E2ET_HOME = home;
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  });

  async function request(mode: 'late-ack' | 'preflight' | 'uncorrelated' | 'real'): Promise<any> {
    const sessionId = 'mock-timing';
    const cdp = new ScriptedCdp(mode === 'late-ack');
    const network = new NetworkTrace(sessionId, cdp as any);
    network.install(); await network.initialize('__source__'); await network.enable();
    const commands = new EvidenceCommands({
      sessionId, page: { activeCdp: () => cdp, activeId: () => '__source__', sourceId: () => '__source__' } as any,
      networkTrace: () => network, observers: () => null, values: {} as any,
      lifecycleSnapshot: () => ({ state: 'running', stopped: false }) as any, trace: () => {},
    });
    try {
      expect((await commands.handle({ id: 'add', method: 'mock.add', params: { path: '/retry', status: 200, body_b64: Buffer.from('{"ready":true}').toString('base64') } })).ok).toBe(true);
      const action = network.beginAction('execute', '本地请求', {}, { group: 'flow' })!;
      const pathname = mode === 'real' ? '/real' : '/retry';
      const method = mode === 'preflight' ? 'OPTIONS' : 'POST';
      cdp.emit('Network.requestWillBeSent', { requestId: 'net-1', frameId: 'main', type: mode === 'preflight' ? 'Preflight' : 'Fetch',
        request: { url: `https://server.test${pathname}`, method, headers: {} } });
      cdp.emit('Fetch.requestPaused', { requestId: 'fetch-1', ...(mode === 'uncorrelated' ? {} : { networkId: 'net-1' }),
        request: { url: `https://server.test${pathname}`, method, headers: mode === 'preflight'
          ? { Origin: 'https://client.test', 'Access-Control-Request-Method': 'POST' } : { Origin: 'https://client.test' } } });
      network.finishAction(action, true); await network.flush();
      return fs.readFileSync(path.join(traceDir(sessionId), 'trace.jsonl'), 'utf8').trim().split('\n')
        .map(line => JSON.parse(line)).find(event => event.t === 'request' && event.path === pathname);
    } finally {
      cdp.releaseAck(); await commands.dispose();
    }
  }

  it('fulfill ACK 晚于请求落账时仍保留实际 Mock 命中', async () => {
    const recorded = await request('late-ack');
    expect(recorded).toMatchObject({ status: 200, mocked: true, mock_tracked: true });
  });
  it('缺少 Network 身份时不声称来源已核验', async () => {
    const recorded = await request('uncorrelated');
    expect(recorded.mock_tracked).not.toBe(true);
  });
  it('预检不进入业务请求账本', async () => {
    expect(await request('preflight')).toBeUndefined();
  });
  it('未命中请求保留真实来源，不按全局 Mock 连坐', async () => {
    const recorded = await request('real');
    expect(recorded).toMatchObject({ mocked: false, mock_tracked: true });
  });
});
