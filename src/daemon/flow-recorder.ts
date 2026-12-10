import * as fs from 'node:fs';
import * as path from 'node:path';
import { appendTraceEvent, ensurePrivateDir } from './trace.js';
import { e2etRoot } from './session-meta.js';
import type { CdpSession } from '../browser/daemon-client.js';
import { screenshot } from '../browser/interactions.js';
import { holdViewport, releaseViewport } from '../browser/viewport.js';
import { resolveViewport } from '../shared/viewport.js';
import { requestContext } from '../request-context.js';
import { FlowVideoHost, type FlowVideoDescriptor, type FlowVideoHostOptions } from './flow-video-host.js';
import { isRecordingPauseReason, type RecordingPause, type RecordingPauseReason } from '../shared/recording-time.js';

const NO_FOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const MAX_JPEG_BASE64_CHARS = Math.ceil(2 * 1024 * 1024 * 4 / 3) + 4;
const VIDEO_FRAME_INTERVAL_MS = 1000 / 30;

interface FlowFrame {
  data: string;
  t: number;
}

export interface FlowVideoPort {
  start(width: number, height: number): Promise<string>;
  draw(data: string, timestamp: number): Promise<void>;
  pause(): Promise<number>;
  resume(): Promise<number>;
  finish(dir: string): Promise<FlowVideoDescriptor>;
  close(): Promise<void>;
}

export interface FlowManifest {
  startedAt: number;
  endedAt: number;
  video: FlowVideoDescriptor;
  pauses?: RecordingPause[];
}

export class RecordingControlError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

/** 采集会话全流程画面，由同实例后台 target 的 MediaRecorder 编码；不参与动作判定。 */
export class FlowRecorder {
  private running = false;
  private stopped = false;
  private generation = 0;
  private starting: Promise<void> | null = null;
  private startedAt = 0;
  private cdp: CdpSession | null = null;
  private heldCdp: CdpSession | null = null;
  private offFrame: (() => void) | null = null;
  private dir = '';
  private captureQueue: Promise<unknown> = Promise.resolve();
  private capturingCdp: CdpSession | null = null;
  private videoHost: FlowVideoPort | null = null;
  private videoStarted = false;
  private pendingFrame: FlowFrame | null = null;
  private drainPromise: Promise<void> | null = null;
  private videoError: Error | null = null;
  private lastSampledAt = 0;
  private pauseStartedAt: number | undefined;
  private pauseReason: RecordingPauseReason | undefined;
  private pauses: RecordingPause[] = [];
  private changePromise: Promise<void> | null = null;

  private log(message: string): void {
    if (this.env.E2ET_FLOW_DEBUG === '1') console.error(`[flow] ${message}`);
  }

  constructor(
    private readonly sessionId: string,
    private readonly env: NodeJS.ProcessEnv,
    private readonly activeCdp: () => CdpSession | null,
    private readonly isStopped: () => boolean,
    videoHost?: FlowVideoPort,
  ) {
    this.videoHost = videoHost ?? null;
  }

  async prepare(options: FlowVideoHostOptions): Promise<void> {
    if (this.videoHost) return;
    const host = new FlowVideoHost(options);
    await host.prepare();
    this.videoHost = host;
  }

  setVideoHost(host: FlowVideoPort): void {
    if (this.running || this.videoStarted) throw new Error('流程录制已开始，不能替换 video host');
    this.videoHost = host;
  }

  async start(): Promise<void> {
    if (this.stopped || this.isStopped()) return;
    const cdp = this.activeCdp();
    if (!cdp) return;
    if (this.cdp === cdp) return this.starting ?? undefined;
    if (!this.running) {
      this.dir = path.join(e2etRoot(this.env), 'workspace', 'flow', this.sessionId);
      ensurePrivateDir(this.dir, true);
      this.running = true;
      this.startedAt = Date.now();
    }
    if (this.videoHost && !this.videoStarted) {
      const viewport = resolveViewport(this.env);
      await this.videoHost.start(viewport.width, viewport.height);
      this.videoStarted = true;
    }
    const previous = this.cdp;
    const generation = ++this.generation;
    this.cleanup();
    this.cdp = cdp;
    const starting = this.bind(cdp, generation, previous);
    this.starting = starting;
    return starting;
  }

  onActivePageChanged(): void {
    if (this.running) void this.start();
  }

  isPaused(): boolean { return this.pauseStartedAt !== undefined; }
  isChanging(): boolean { return this.changePromise !== null; }

  async pause(reason: unknown) {
    if (!isRecordingPauseReason(reason)) throw new RecordingControlError('BAD_REQUEST', 'reason 只接受 awaiting_user 或 off_page_work');
    if (this.stopped || this.isStopped()) throw new RecordingControlError('STOPPING', '录制正在停止或已停止');
    if (this.isChanging()) throw new RecordingControlError('BUSY', '录制状态正在切换');
    if (!this.running || !this.videoStarted || !this.videoHost) throw new RecordingControlError('NOT_READY', '录像尚未开始，先打开页面');
    if (this.videoError) throw new RecordingControlError('RECORDING_ERROR', this.videoError.message);
    const alreadyPaused = this.isPaused();
    if (!alreadyPaused) await this.changeRecording(async () => {
      await this.captureQueue;
      await this.starting;
      await this.flushFrames();
      this.pauseStartedAt = await this.videoHost!.pause();
      this.pauseReason = reason;
      appendTraceEvent(this.sessionId, { t: 'recording', id: `recording_pause_${this.pauses.length + 1}`, ts: this.pauseStartedAt, kind: 'recording:paused', reason });
    });
    return { recording: 'paused' as const, reason: this.pauseReason!, paused_at: this.pauseStartedAt!, already_paused: alreadyPaused };
  }

  async resumeIfPaused(): Promise<void> {
    if (this.stopped || this.isStopped()) throw new RecordingControlError('STOPPING', '录制正在停止或已停止');
    if (this.isChanging()) throw new RecordingControlError('BUSY', '录制状态正在切换');
    if (this.videoError) throw new RecordingControlError('RECORDING_ERROR', this.videoError.message);
    if (!this.isPaused()) return;
    await this.changeRecording(async () => {
      await this.start();
      const cdp = this.activeCdp();
      if (!cdp) throw new Error('浏览器会话未就绪，无法恢复录像');
      const data = await this.captureScreenshot(cdp, false);
      await this.videoHost!.draw(data, Date.now());
      this.closePause(await this.videoHost!.resume(), 'resumed');
    });
  }

  private async changeRecording(operation: () => Promise<void>): Promise<void> {
    const change = operation().catch(error => {
      this.videoError = error instanceof Error ? error : new Error(String(error));
      appendTraceEvent(this.sessionId, { t: 'recording_error', ts: Date.now(), error: { code: 'RECORDING_ERROR', message: this.videoError.message } });
      throw new RecordingControlError('RECORDING_ERROR', this.videoError.message);
    });
    this.changePromise = change;
    try { await change; } finally { this.changePromise = null; }
  }

  private closePause(at: number, kind: 'resumed' | 'stopped'): void {
    this.pauses.push({ startedAt: this.pauseStartedAt!, endedAt: at, reason: this.pauseReason! });
    appendTraceEvent(this.sessionId, { t: 'recording', id: `recording_${kind}_${this.pauses.length}`, ts: at, kind: `recording:${kind}`, reason: this.pauseReason });
    this.pauseStartedAt = undefined;
    this.pauseReason = undefined;
  }

  captureScreenshot(cdp: CdpSession, fullPage: boolean): Promise<string> {
    const capture = this.captureQueue.then(async () => {
      if (this.cdp === cdp) await this.starting;
      const generation = this.generation;
      if (!this.current(cdp, generation)) return screenshot(cdp, fullPage);
      this.capturingCdp = cdp;
      try {
        await cdp.send('Page.stopScreencast');
        return await screenshot(cdp, fullPage);
      } finally {
        this.capturingCdp = null;
        if (this.current(cdp, generation)) await requestContext.exit(() => this.startScreencast(cdp));
      }
    });
    this.captureQueue = capture.catch(() => {});
    return capture;
  }

  private current(cdp: CdpSession, generation: number): boolean {
    return this.running && !this.isStopped() && this.cdp === cdp && this.generation === generation && this.activeCdp() === cdp;
  }

  private async bind(cdp: CdpSession, generation: number, previous: CdpSession | null): Promise<void> {
    if (previous) {
      try { await previous.send('Page.stopScreencast'); } catch { /* 旧页面可能已关闭 */ }
      if (!this.current(cdp, generation)) return;
    }
    this.offFrame = cdp.on('Page.screencastFrame', params => this.onFrame(cdp, generation, params));
    for (const [method, params] of [
      ['Emulation.setFocusEmulationEnabled', { enabled: true }],
      ['Emulation.setIdleOverride', { isUserActive: true, isScreenUnlocked: true }],
      ['Page.setWebLifecycleState', { state: 'active' }],
    ] as const) {
      try { await cdp.send(method, params); } catch { /* 老版本 Chrome 不支持单个覆盖项时继续录制 */ }
      if (!this.current(cdp, generation)) return;
    }
    try {
      await cdp.send('Page.enable');
      if (!this.current(cdp, generation)) return;
      try {
        await holdViewport(cdp);
        if (!this.current(cdp, generation)) { void releaseViewport(cdp); return; }
        this.heldCdp = cdp;
      } catch { /* 视口配置错误由截图路径报错，录制退化为窗口视口 */ }
      if (!this.current(cdp, generation)) return;
      await this.startScreencast(cdp);
      if (!this.current(cdp, generation)) return;
    } catch {
      if (this.current(cdp, generation)) this.cleanup();
    }
  }

  private async startScreencast(cdp: CdpSession): Promise<void> {
    const viewport = resolveViewport(this.env);
    await cdp.send('Page.startScreencast', {
      format: 'jpeg', quality: 85,
      maxWidth: viewport.width, maxHeight: viewport.height, everyNthFrame: 1,
    });
  }

  private onFrame(cdp: CdpSession, generation: number, params: { data?: unknown; sessionId?: unknown; metadata?: { timestamp?: unknown } }): void {
    if (!this.current(cdp, generation)) return;
    const frameSession = typeof params.sessionId === 'number' ? params.sessionId : undefined;
    const data = typeof params.data === 'string' ? params.data : '';
    if (data && data.length <= MAX_JPEG_BASE64_CHARS && this.capturingCdp !== cdp && !this.isPaused() && !this.isChanging()) {
      const timestamp = typeof params.metadata?.timestamp === 'number' ? Math.round(params.metadata.timestamp * 1000) : Date.now();
      this.queueFrame({ data, t: timestamp }, timestamp - this.lastSampledAt >= VIDEO_FRAME_INTERVAL_MS);
    }
    if (frameSession !== undefined) {
      void cdp.send('Page.screencastFrameAck', { sessionId: frameSession }).catch(() => {});
    }
  }

  private queueFrame(frame: FlowFrame, accepted: boolean): void {
    if (!accepted || !this.videoHost || this.videoError) return;
    this.lastSampledAt = frame.t;
    this.pendingFrame = frame;
    this.scheduleDrain();
  }

  private scheduleDrain(): void {
    if (this.drainPromise) return;
    this.drainPromise = this.drainFrames().finally(() => {
      this.drainPromise = null;
      if (this.pendingFrame && !this.videoError) this.scheduleDrain();
    });
  }

  private async drainFrames(): Promise<void> {
    while (this.pendingFrame && !this.videoError) {
      const frame = this.pendingFrame;
      this.pendingFrame = null;
      try { await this.videoHost!.draw(frame.data, frame.t); }
      catch (error) { this.videoError = error as Error; }
    }
  }

  private async flushFrames(): Promise<void> {
    while (this.drainPromise) await this.drainPromise;
    if (this.videoError) throw this.videoError;
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.generation++;
    let failure: Error | undefined;
    try {
      await this.changePromise;
      if (this.running) {
        this.log(`stop: running=${this.running} videoStarted=${this.videoStarted}`);
        this.running = false;
        await this.captureQueue;
        this.log('stop: captureQueue drained');
        const cdp = this.cdp;
        if (cdp) {
          try { await cdp.send('Page.stopScreencast'); } catch { /* 页面可能已关闭 */ }
          this.log('stop: screencast stopped');
          if (!this.isPaused()) try {
            const result = await cdp.send<{ data?: unknown }>('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
            if (typeof result.data === 'string' && result.data && result.data.length <= MAX_JPEG_BASE64_CHARS) {
              this.queueFrame({ data: result.data, t: Date.now() }, true);
            }
          } catch { /* 终态帧失败不影响已完成录像 */ }
          this.log('stop: final frame captured');
          await this.flushFrames();
          this.log('stop: frames flushed');
        }
        this.cleanup();
      }
      if (this.videoHost && this.videoStarted) {
        this.log('stop: finishing video');
        const video = await this.videoHost.finish(this.dir);
        this.log(`stop: video finished ${video.durationMs}ms`);
        if (this.isPaused()) this.closePause(video.endedAt, 'stopped');
        const manifest: FlowManifest = { startedAt: this.startedAt, endedAt: video.endedAt, video, ...(this.pauses.length ? { pauses: this.pauses } : {}) };
        const target = path.join(this.dir, 'manifest.json');
        const fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | NO_FOLLOW, 0o600);
        try { fs.writeFileSync(fd, JSON.stringify(manifest)); } finally { fs.closeSync(fd); }
      }
    } catch (error) {
      failure = error as Error;
    } finally {
      this.cleanup();
      try { await this.videoHost?.close(); } catch (error) { failure ??= error as Error; }
    }
    if (failure) throw failure;
  }

  private cleanup(): void {
    this.offFrame?.();
    this.offFrame = null;
    if (this.heldCdp) {
      void releaseViewport(this.heldCdp);
      this.heldCdp = null;
    }
    this.cdp = null;
    this.starting = null;
  }
}
