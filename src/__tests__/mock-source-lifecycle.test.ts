import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { EvidenceCommands } from '../daemon/evidence-commands.js';
import { NetworkTrace } from '../daemon/network-trace.js';
import { traceDir } from '../daemon/session-meta.js';

class TargetCdp {
  private handlers = new Map<string, Array<(params: any) => void>>();
  private current = '';
  defer = false;
  constructor(readonly frameId: string) {}
  on(method: string, handler: (params: any) => void): () => void {
    const list = this.handlers.get(method) ?? [];
    list.push(handler); this.handlers.set(method, list);
    return () => this.handlers.set(method, list.filter(item => item !== handler));
  }
  emit(method: string, params: any): void {
    if (method === 'Network.requestWillBeSent') this.current = params.requestId;
    for (const handler of this.handlers.get(method) ?? []) handler(params);
  }
  complete(requestId: string): void {
    this.emit('Network.responseReceived', { requestId, response: { status: 200, headers: { 'content-type': 'application/json' } } });
    this.emit('Network.loadingFinished', { requestId });
  }
  async send<T = any>(method: string, params: any = {}): Promise<T> {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: this.frameId, loaderId: `${this.frameId}-doc`, url: 'https://fixture.test/page' } } } as T;
    if (method === 'Network.getResponseBody') return { body: '{"ready":true}', base64Encoded: false } as T;
    if (!this.defer && (method === 'Fetch.fulfillRequest' || method === 'Fetch.continueRequest')) this.complete(this.current);
    return {} as T;
  }
}

describe('Mock 来源生命周期与 target 隔离', () => {
  let home: string, previous: string | undefined;
  beforeEach(() => {
    previous = process.env.E2ET_HOME;
    home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mock-lifecycle-'));
    process.env.E2ET_HOME = home;
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  });

  async function fixture(mock: boolean) {
    const primary = new TargetCdp('primary-frame');
    const secondary = new TargetCdp('secondary-frame');
    const network = new NetworkTrace('mock-lifecycle', primary as any, 'primary');
    network.install(); await network.initialize('primary'); await network.enable();
    network.addTarget('secondary', secondary as any, secondary.frameId, 'https://fixture.test/page');
    const commands = new EvidenceCommands({
      sessionId: 'mock-lifecycle',
      page: { activeCdp: () => network.getActiveTargetId() === 'primary' ? primary : secondary,
        activeId: () => network.getActiveTargetId(), sourceId: () => 'primary' } as any,
      networkTrace: () => network, observers: () => null, values: {} as any,
      lifecycleSnapshot: () => ({ state: 'running', stopped: false }) as any, trace: () => {},
    });
    if (mock) expect((await commands.handle({ id: 'add', method: 'mock.add',
      params: { path: '/retry', status: 200, body_b64: Buffer.from('{"ready":true}').toString('base64') } })).ok).toBe(true);
    return { primary, secondary, network, commands };
  }

  async function request(network: NetworkTrace, cdp: TargetCdp, id: string, paused: 'known' | 'unknown' | false): Promise<any> {
    const action = network.beginAction('execute', '来源生命周期', {}, { group: 'flow' })!;
    cdp.emit('Network.requestWillBeSent', { requestId: id, frameId: cdp.frameId, type: 'Fetch', wallTime: Date.now() / 1000,
      request: { url: 'https://fixture.test/retry', method: 'POST', headers: {} } });
    if (paused) cdp.emit('Fetch.requestPaused', { requestId: `fetch-${id}`, ...(paused === 'known' ? { networkId: id } : {}),
      request: { url: 'https://fixture.test/retry', method: 'POST', headers: {} } });
    else cdp.complete(id);
    network.finishAction(action, true); await network.flush();
    return fs.readFileSync(path.join(traceDir('mock-lifecycle'), 'trace.jsonl'), 'utf8').trim().split('\n')
      .map(line => JSON.parse(line)).filter(event => event.t === 'request').at(-1);
  }

  it('从未启用 Mock 的真实请求仍有可靠来源', async () => {
    const { primary, network, commands } = await fixture(false);
    try {
      expect(await request(network, primary, 'never-mocked', false)).toMatchObject({ mocked: false, mock_tracked: true });
    } finally { await commands.dispose(); }
  });

  it('不同 target 的相同 CDP requestId 不共享 Mock 命中', async () => {
    const { primary, secondary, network, commands } = await fixture(true);
    try {
      expect((await request(network, primary, 'same-id', 'known')).mocked).toBe(true);
      network.setActiveTarget('secondary');
      expect(await request(network, secondary, 'same-id', false)).toMatchObject({ target_id: 'secondary', mocked: false, mock_tracked: true });
    } finally { await commands.dispose(); }
  });

  it('一个 target 的缺身份拦截不污染另一 target', async () => {
    const { primary, secondary, network, commands } = await fixture(true);
    try {
      await request(network, primary, 'unknown-id', 'unknown');
      network.setActiveTarget('secondary');
      expect(await request(network, secondary, 'other-id', false)).toMatchObject({ mocked: false, mock_tracked: true });
    } finally { await commands.dispose(); }
  });

  it('清空拦截后的新真实请求仍有可靠来源', async () => {
    const { primary, network, commands } = await fixture(true);
    try {
      await request(network, primary, 'unknown-id', 'unknown');
      expect((await commands.handle({ id: 'clear', method: 'mock.clear', params: {} })).ok).toBe(true);
      expect(await request(network, primary, 'after-clear', false)).toMatchObject({ mocked: false, mock_tracked: true });
    } finally { await commands.dispose(); }
  });

  it('拦截中的缺身份请求不因随后 clear 而变成真实', async () => {
    const { primary, network, commands } = await fixture(true);
    primary.defer = true;
    try {
      const action = network.beginAction('execute', '待完成请求', {}, { group: 'flow' })!;
      primary.emit('Network.requestWillBeSent', { requestId: 'pending-id', frameId: primary.frameId, type: 'Fetch', wallTime: Date.now() / 1000,
        request: { url: 'https://fixture.test/retry', method: 'POST', headers: {} } });
      primary.emit('Fetch.requestPaused', { requestId: 'fetch-pending', request: { url: 'https://fixture.test/retry', method: 'POST', headers: {} } });
      network.finishAction(action, true);
      expect((await commands.handle({ id: 'clear', method: 'mock.clear', params: {} })).ok).toBe(true);
      primary.complete('pending-id'); await network.flush();
      const event = fs.readFileSync(path.join(traceDir('mock-lifecycle'), 'trace.jsonl'), 'utf8').trim().split('\n')
        .map(line => JSON.parse(line)).find(item => item.t === 'request');
      expect(event.mock_tracked).not.toBe(true);
    } finally { await commands.dispose(); }
  });

  it('请求开始后启用拦截并缺身份命中时不能认证来源', async () => {
    const { primary, network, commands } = await fixture(false);
    try {
      const action = network.beginAction('execute', '后启用拦截', {}, { group: 'flow' })!;
      primary.emit('Network.requestWillBeSent', { requestId: 'activation-id', frameId: primary.frameId, type: 'Fetch', wallTime: Date.now() / 1000,
        request: { url: 'https://fixture.test/retry', method: 'POST', headers: {} } });
      network.finishAction(action, true);
      expect((await commands.handle({ id: 'add', method: 'mock.add',
        params: { path: '/retry', status: 200, body_b64: Buffer.from('{"ready":true}').toString('base64') } })).ok).toBe(true);
      primary.emit('Fetch.requestPaused', { requestId: 'fetch-activation', request: { url: 'https://fixture.test/retry', method: 'POST', headers: {} } });
      await network.flush();
      const event = fs.readFileSync(path.join(traceDir('mock-lifecycle'), 'trace.jsonl'), 'utf8').trim().split('\n')
        .map(line => JSON.parse(line)).find(item => item.t === 'request');
      expect(event.mock_tracked).not.toBe(true);
    } finally { await commands.dispose(); }
  });

  it('重定向复用 requestId 时上一 hop 的未命中不核销下一 hop', async () => {
    const { primary, network, commands } = await fixture(true);
    primary.defer = true;
    try {
      const action = network.beginAction('execute', '重定向逐 hop 来源', {}, { group: 'flow' })!;
      const started = Date.now() / 1000;
      primary.emit('Network.requestWillBeSent', { requestId: 'redirect-id', frameId: primary.frameId, type: 'Fetch', wallTime: started,
        request: { url: 'https://fixture.test/start', method: 'POST', headers: {} } });
      primary.emit('Fetch.requestPaused', { requestId: 'fetch-start', networkId: 'redirect-id',
        request: { url: 'https://fixture.test/start', method: 'POST', headers: {} } });
      await Promise.resolve();
      primary.emit('Network.requestWillBeSent', { requestId: 'redirect-id', frameId: primary.frameId, type: 'Fetch', wallTime: started + 0.001,
        redirectResponse: { status: 307, headers: { location: 'https://fixture.test/retry' } },
        request: { url: 'https://fixture.test/retry', method: 'POST', headers: {} } });
      primary.emit('Fetch.requestPaused', { requestId: 'fetch-retry', request: { url: 'https://fixture.test/retry', method: 'POST', headers: {} } });
      primary.complete('redirect-id');
      network.finishAction(action, true); await network.flush();
      const events = fs.readFileSync(path.join(traceDir('mock-lifecycle'), 'trace.jsonl'), 'utf8').trim().split('\n')
        .map(line => JSON.parse(line)).filter(event => event.t === 'request');
      expect(events.find(event => event.path === '/start')).toMatchObject({ mocked: false, mock_tracked: true });
      expect(events.find(event => event.path === '/retry').mock_tracked).not.toBe(true);
    } finally { await commands.dispose(); }
  });
});
