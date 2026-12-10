import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { CdpSession } from '../browser/daemon-client.js';
import { FlowRecorder, type FlowVideoPort } from '../daemon/flow-recorder.js';
import { requestContext } from '../request-context.js';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 3, 132, 5, 160, 3, 1, 0, 0, 0xff, 0xd9]).toString('base64');
class FakeVideoHost implements FlowVideoPort {
  draws: number[] = [];
  closed = false;
  failure?: Error;
  async start(): Promise<string> { return 'video/webm;codecs=vp9'; }
  async draw(_data: string, timestamp: number): Promise<void> { if (this.failure) throw this.failure; this.draws.push(timestamp); }
  async pause(): Promise<number> { return Date.now(); }
  async resume(): Promise<number> { return Date.now(); }
  async finish(): Promise<{ file: string; mimeType: string; durationMs: number; width: number; height: number; sha256: string; endedAt: number }> {
    return { file: 'flow.webm', mimeType: 'video/webm;codecs=vp9', durationMs: 1000, width: 1440, height: 900, sha256: 'a'.repeat(64), endedAt: Date.now() };
  }
  async close(): Promise<void> { this.closed = true; }
}
class RecordingCdp {
  calls: string[] = [];
  recording = false;
  pollutedCaptures = 0;
  captureError = false;
  captureGate?: Promise<void>;
  startGate?: Promise<void>;
  private frame?: (params: any) => void;
  on(_method: string, handler: (params: any) => void): () => void { this.frame = handler; return () => { this.frame = undefined; }; }
  emit(at = Date.now()): void { this.frame?.({ data: jpeg, sessionId: 1, metadata: { timestamp: at / 1000 } }); }
  async send(method: string): Promise<any> {
    this.calls.push(method);
    if (requestContext.getStore()?.signal.aborted && method !== 'Emulation.clearDeviceMetricsOverride') throw new Error('request cancelled');
    if (method === 'Page.startScreencast') { await this.startGate; this.recording = true; }
    if (method === 'Page.stopScreencast') this.recording = false;
    if (method === 'Page.getLayoutMetrics') return { cssContentSize: { width: 1440, height: 2000 } };
    if (method === 'Page.captureScreenshot') {
      if (this.recording) { this.pollutedCaptures++; this.emit(); }
      await this.captureGate;
      if (this.captureError) throw new Error('capture failed');
      return { data: jpeg };
    }
    return {};
  }
}

describe('截图和录制的采集互斥', () => {
  let root: string, recorder: FlowRecorder, cdp: RecordingCdp, stopped: boolean, host: FakeVideoHost;
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-screenshot-'));
    cdp = new RecordingCdp(); stopped = false; host = new FakeVideoHost();
    recorder = new FlowRecorder('fixture', { E2ET_HOME: root }, () => cdp as unknown as CdpSession, () => stopped, host);
    await recorder.start();
    cdp.calls = [];
  });
  afterEach(async () => { cdp.captureError = false; cdp.captureGate = undefined; host.failure = undefined; await recorder.stop().catch(() => {}); fs.rmSync(root, { recursive: true, force: true }); });
  it('截图前停录，截图后恢复，录像只包含正常录制帧和终态帧', async () => {
    cdp.emit(1_000_000);
    await recorder.captureScreenshot(cdp as unknown as CdpSession, true);
    expect(cdp.pollutedCaptures).toBe(0);
    const stop = cdp.calls.indexOf('Page.stopScreencast'), capture = cdp.calls.indexOf('Page.captureScreenshot'), start = cdp.calls.indexOf('Page.startScreencast');
    expect(stop).toBeLessThan(capture);
    expect(capture).toBeLessThan(start);
    expect(cdp.recording).toBe(true);
    cdp.emit(1_001_000);
    await recorder.stop();
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'workspace/flow/fixture/manifest.json'), 'utf8'));
    expect(manifest.frames).toBeUndefined();
    expect(manifest.video.file).toBe('flow.webm');
    expect(host.draws).toHaveLength(3);
  });
  it('截图失败也恢复录制，并保留截图错误', async () => {
    cdp.captureError = true;
    await expect(recorder.captureScreenshot(cdp as unknown as CdpSession, true)).rejects.toThrow('capture failed');
    expect(cdp.recording).toBe(true);
    expect(cdp.calls.at(-1)).toBe('Page.startScreencast');
  });
  it('取消截图请求后恢复录制不受已取消的请求上下文阻挡', async () => {
    const controller = new AbortController(); controller.abort();
    await expect(requestContext.run({ signal: controller.signal, onProgress: () => {}, inputCleanups: new Map() }, () =>
      recorder.captureScreenshot(cdp as unknown as CdpSession, true),
    )).rejects.toThrow('request cancelled');
    expect(cdp.calls.at(-1)).toBe('Page.startScreencast');
    expect(cdp.recording).toBe(true);
  });
  it('首次录制尚未启动完成时，截图等待启动完成后再停录', async () => {
    await recorder.stop();
    cdp = new RecordingCdp();
    let release!: () => void;
    cdp.startGate = new Promise<void>(resolve => { release = resolve; });
    recorder = new FlowRecorder('starting', { E2ET_HOME: root }, () => cdp as unknown as CdpSession, () => stopped, host);
    const starting = recorder.start(), capture = recorder.captureScreenshot(cdp as unknown as CdpSession, true);
    for (let index = 0; index < 20; index++) await Promise.resolve();
    const premature = cdp.calls.includes('Page.captureScreenshot');
    release();
    await Promise.all([starting, capture]);
    expect(premature).toBe(false);
    expect(cdp.pollutedCaptures).toBe(0);
    expect(cdp.recording).toBe(true);
  });
  it('并发截图串行执行，停止会话后不重启录制', async () => {
    let release!: () => void;
    cdp.captureGate = new Promise<void>(resolve => { release = resolve; });
    const first = recorder.captureScreenshot(cdp as unknown as CdpSession, true);
    const second = recorder.captureScreenshot(cdp as unknown as CdpSession, false);
    for (let index = 0; index < 10; index++) await Promise.resolve();
    expect(cdp.calls.filter(method => method === 'Page.captureScreenshot')).toHaveLength(1);
    stopped = true;
    release();
    await Promise.all([first, second]);
    expect(cdp.calls.filter(method => method === 'Page.captureScreenshot')).toHaveLength(2);
    expect(cdp.calls).not.toContain('Page.startScreencast');
    expect(cdp.pollutedCaptures).toBe(0);
  });
  it('超过旧 5400 帧上限也完整写入录像', async () => {
    const total = 5500;
    for (let index = 0; index < total; index++) {
      cdp.emit(1_000_000 + index * 40);
      for (let spin = 0; spin < 3; spin++) await Promise.resolve();
    }
    await recorder.stop();
    expect(host.draws).toHaveLength(total + 1);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'workspace/flow/fixture/manifest.json'), 'utf8'));
    expect(manifest.video.file).toBe('flow.webm');
    expect(manifest.truncated).toBeUndefined();
  });
  it('画布写入失败时停止必须报错且不生产半截 manifest', async () => {
    host.failure = new Error('draw failed');
    cdp.emit(1_000_000);
    for (let spin = 0; spin < 3; spin++) await Promise.resolve();
    await expect(recorder.stop()).rejects.toThrow('draw failed');
    expect(fs.existsSync(path.join(root, 'workspace/flow/fixture/manifest.json'))).toBe(false);
    expect(host.closed).toBe(true);
  });
});
