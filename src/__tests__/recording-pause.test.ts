import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FlowRecorder, type FlowVideoPort } from '../daemon/flow-recorder.js';
import type { CdpSession } from '../browser/daemon-client.js';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
class Video implements FlowVideoPort {
  draws: number[] = [];
  pauses = 0;
  resumes = 0;
  pauseGate?: Promise<void>;
  resumeError?: Error;
  async start() { return 'video/webm'; }
  async draw(_data: string, at: number) { this.draws.push(at); }
  async pause() { this.pauses++; await this.pauseGate; return Date.now(); }
  async resume() { this.resumes++; if (this.resumeError) throw this.resumeError; return Date.now(); }
  async finish() { return { file: 'flow.webm', mimeType: 'video/webm', durationMs: 1000, width: 1440, height: 900, sha256: '0'.repeat(64), endedAt: Date.now() }; }
  async close() {}
}
class Cdp {
  calls: string[] = [];
  private listener?: (event: any) => void;
  on(_method: string, listener: (event: any) => void) { this.listener = listener; return () => { this.listener = undefined; }; }
  emit() { this.listener?.({ data: jpeg, sessionId: 7, metadata: { timestamp: Date.now() / 1000 } }); }
  async send(method: string) {
    this.calls.push(method);
    if (method === 'Page.captureScreenshot') return { data: jpeg };
    if (method === 'Page.getLayoutMetrics') return { cssContentSize: { width: 1440, height: 900 } };
    return {};
  }
}

describe('明确暂停与恢复录像', () => {
  let root: string, previous: string | undefined, cdp: Cdp, host: Video, recorder: FlowRecorder;
  beforeEach(() => {
    previous = process.env.E2ET_HOME;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'recording-pause-'));
    process.env.E2ET_HOME = root;
    vi.useFakeTimers(); vi.setSystemTime(1_000_000);
    cdp = new Cdp(); host = new Video();
    recorder = new FlowRecorder('s_10000000', { E2ET_HOME: root }, () => cdp as unknown as CdpSession, () => false, host);
  });
  afterEach(async () => {
    await recorder.stop().catch(() => {});
    vi.useRealTimers();
    if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  it('未开始录制与未知原因不能伪报暂停成功', async () => {
    await expect(recorder.pause('awaiting_user')).rejects.toMatchObject({ code: 'NOT_READY' });
    await recorder.start();
    await expect(recorder.pause('idle')).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(host.pauses).toBe(0);
  });
  it('暂停后不编码新帧，但继续确认 screencast 帧', async () => {
    await recorder.start(); cdp.emit(); await tick();
    await recorder.pause('awaiting_user');
    const before = host.draws.length;
    vi.setSystemTime(1_005_000); cdp.emit(); await tick();
    expect(host.draws).toHaveLength(before);
    expect(cdp.calls).toContain('Page.screencastFrameAck');
    expect(recorder.isPaused()).toBe(true);
  });
  it('重复暂停不重复调用原生 pause，也不改写原始原因', async () => {
    await recorder.start();
    await recorder.pause('awaiting_user');
    vi.setSystemTime(1_001_000);
    const again = await recorder.pause('off_page_work');
    expect(again).toMatchObject({ recording: 'paused', reason: 'awaiting_user', paused_at: 1_000_000, already_paused: true });
    expect(host.pauses).toBe(1);
  });
  it('恢复前取得当前画面，暂停区间保留原始时间与原因', async () => {
    await recorder.start(); await recorder.pause('off_page_work');
    vi.setSystemTime(1_005_000); await recorder.resumeIfPaused();
    expect(host.resumes).toBe(1);
    expect(host.draws).toContain(1_005_000);
    expect(recorder.isPaused()).toBe(false);
    await recorder.stop();
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'workspace/flow/s_10000000/manifest.json'), 'utf8'));
    expect(manifest.pauses).toEqual([{ startedAt: 1_000_000, endedAt: 1_005_000, reason: 'off_page_work' }]);
    const events = fs.readFileSync(path.join(root, 'workspace/traces/s_10000000/trace.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    expect(events.map(event => event.kind)).toEqual(['recording:paused', 'recording:resumed']);
  });
  it('暂停中 stop 不恢复编码或补录暂停中的终态画面', async () => {
    await recorder.start(); await recorder.pause('awaiting_user');
    cdp.calls = [];
    vi.setSystemTime(1_010_000); await recorder.stop();
    expect(host.resumes).toBe(0);
    expect(cdp.calls).not.toContain('Page.captureScreenshot');
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'workspace/flow/s_10000000/manifest.json'), 'utf8'));
    expect(manifest.pauses[0]).toEqual({ startedAt: 1_000_000, endedAt: 1_010_000, reason: 'awaiting_user' });
  });
  it('暂停转换未结束时，其他恢复请求不能穿过边界', async () => {
    await recorder.start();
    let release!: () => void;
    host.pauseGate = new Promise(resolve => { release = resolve; });
    const pausing = recorder.pause('awaiting_user'); await tick();
    await expect(recorder.resumeIfPaused()).rejects.toMatchObject({ code: 'BUSY' });
    release(); await pausing;
  });
  it('恢复失败后不允许后续录制命令假装继续，且不生成成功 manifest', async () => {
    await recorder.start(); await recorder.pause('awaiting_user');
    host.resumeError = new Error('native resume failed');
    await expect(recorder.resumeIfPaused()).rejects.toMatchObject({ code: 'RECORDING_ERROR' });
    await expect(recorder.resumeIfPaused()).rejects.toMatchObject({ code: 'RECORDING_ERROR' });
    await expect(recorder.stop()).rejects.toThrow('native resume failed');
    expect(fs.existsSync(path.join(root, 'workspace/flow/s_10000000/manifest.json'))).toBe(false);
  });
});
