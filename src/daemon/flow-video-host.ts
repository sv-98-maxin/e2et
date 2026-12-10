import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CdpSession, closeTabIn } from '../browser/daemon-client.js';
import type { CdpLowSession } from '../browser/managed-browser.js';

const NO_FOLLOW = fs.constants.O_NOFOLLOW ?? 0;

export interface FlowVideoDescriptor {
  file: string;
  mimeType: string;
  durationMs: number;
  width: number;
  height: number;
  sha256: string;
  endedAt: number;
}

export interface FlowVideoHostOptions {
  endpoint: string;
  browserContextId?: string;
  browserOwner?: CdpLowSession;
}

interface HostFinish {
  mimeType: string;
  durationMs: number;
  width: number;
  height: number;
  chunkCount: number;
  endedAt: number;
}

const FLOW_VIDEO_SCRIPT = String.raw`
(() => {
  const state = { canvas: null, context: null, stream: null, recorder: null, chunks: [], startedAt: 0, pausedAt: null, skippedMs: 0, mimeType: '' };
  function chooseMime() {
    for (const type of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) return type;
    }
    throw new Error('MediaRecorder 不支持 VP9/VP8 WebM');
  }
  function blobBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(',') + 1));
      reader.onerror = () => reject(reader.error || new Error('WebM chunk 读取失败'));
      reader.readAsDataURL(blob);
    });
  }
  window.__e2etFlowVideo = {
    start(width, height, bitrate) {
      if (state.recorder) throw new Error('录制已经开始');
      state.mimeType = chooseMime();
      state.canvas = document.createElement('canvas');
      state.canvas.width = width;
      state.canvas.height = height;
      state.context = state.canvas.getContext('2d', { alpha: false });
      if (!state.context) throw new Error('录制 canvas 初始化失败');
      state.stream = state.canvas.captureStream(30);
      state.chunks = [];
      state.recorder = new MediaRecorder(state.stream, { mimeType: state.mimeType, videoBitsPerSecond: bitrate });
      state.recorder.ondataavailable = event => { if (event.data && event.data.size) state.chunks.push(event.data); };
      state.recorder.start(1000);
      state.startedAt = performance.now();
      return { mimeType: state.mimeType, width, height, bitrate };
    },
    async draw(data, timestamp) {
      if (!state.recorder || !state.context) throw new Error('录制尚未开始');
      const image = new Image();
      image.src = 'data:image/jpeg;base64,' + data;
      await image.decode();
      // Chrome 重启 screencast 后的首帧按真实窗口视口出图，下一帧才回到 device metrics 尺寸。
      state.context.drawImage(image, 0, 0, state.canvas.width, state.canvas.height);
      return timestamp;
    },
    pause() {
      const recorder = state.recorder;
      if (!recorder || recorder.state !== 'recording') throw new Error('录制不能暂停');
      return new Promise((resolve, reject) => {
        recorder.onerror = event => reject(event.error || new Error('MediaRecorder 失败'));
        recorder.onpause = () => { state.pausedAt = performance.now(); resolve(Date.now()); };
        recorder.pause();
      });
    },
    resume() {
      const recorder = state.recorder;
      if (!recorder || recorder.state !== 'paused') throw new Error('录制不能恢复');
      return new Promise((resolve, reject) => {
        recorder.onerror = event => reject(event.error || new Error('MediaRecorder 失败'));
        recorder.onresume = () => {
          state.skippedMs += performance.now() - state.pausedAt;
          state.pausedAt = null;
          resolve(Date.now());
        };
        recorder.resume();
      });
    },
    finish() {
      const recorder = state.recorder;
      if (!recorder) throw new Error('录制尚未开始');
      return new Promise((resolve, reject) => {
        recorder.onerror = event => reject(event.error || new Error('MediaRecorder 失败'));
        recorder.onstop = () => {
          try {
            if (state.stream) state.stream.getTracks().forEach(track => track.stop());
            resolve({
              mimeType: state.mimeType,
              durationMs: (state.pausedAt ?? performance.now()) - state.startedAt - state.skippedMs,
              endedAt: Date.now(),
              width: state.canvas.width,
              height: state.canvas.height,
              chunkCount: state.chunks.length,
            });
          } catch (error) { reject(error); }
        };
        if (recorder.state === 'inactive') recorder.onstop();
        else recorder.stop();
      });
    },
    chunk(index) {
      const chunk = state.chunks[index];
      if (!chunk) throw new Error('WebM chunk 不存在: ' + index);
      return blobBase64(chunk);
    },
  };
  document.title = 'E2ET Flow Recorder (internal)';
  return true;
})()`;

function videoBitrate(width: number, height: number): number {
  return Math.ceil(Math.max(4_000_000, width * height * 30 * 0.157));
}

/** Chromium 内置 MediaRecorder 的同实例后台宿主；负责 target 生命周期和 WebM 原子落盘。 */
export class FlowVideoHost {
  private session: CdpSession | null = null;
  private targetId = '';
  private started = false;

  constructor(private readonly options: FlowVideoHostOptions) {}

  async prepare(): Promise<void> {
    if (this.session) return;
    let owner = this.options.browserOwner;
    let transient: CdpLowSession | null = null;
    try {
      if (!owner) {
        const { openCdpSession } = await import('../browser/managed-browser.js');
        owner = transient = await openCdpSession(this.options.endpoint);
      }
      const created = await owner.send<{ targetId?: string }>('Target.createTarget', {
        url: 'about:blank',
        background: true,
        ...(this.options.browserContextId ? { browserContextId: this.options.browserContextId } : {}),
      });
      if (!created.targetId) throw new Error('创建流程录制 target 失败');
      this.targetId = created.targetId;
    } finally {
      transient?.close();
    }
    try {
      this.session = await this.connectTarget();
      for (const [method, params] of [
        ['Emulation.setFocusEmulationEnabled', { enabled: true }],
        ['Emulation.setIdleOverride', { isUserActive: true, isScreenUnlocked: true }],
        ['Page.setWebLifecycleState', { state: 'active' }],
      ] as const) {
        await this.session.send(method, params).catch(() => undefined);
      }
      await this.session.evaluate(FLOW_VIDEO_SCRIPT);
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  async start(width: number, height: number): Promise<string> {
    if (!this.session) throw new Error('流程录制 target 未初始化');
    const result = await this.session.evaluate<{ mimeType?: unknown }>(
      `window.__e2etFlowVideo.start(${width},${height},${videoBitrate(width, height)})`,
    );
    if (typeof result?.mimeType !== 'string') throw new Error('MediaRecorder 未返回编码类型');
    this.started = true;
    return result.mimeType;
  }

  async draw(data: string, timestamp: number): Promise<void> {
    if (!this.session || !this.started) throw new Error('流程录制尚未开始');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error('流程帧不是合法 Base64');
    await this.session.evaluate(`window.__e2etFlowVideo.draw(${JSON.stringify(data)},${Math.round(timestamp)})`);
  }

  async pause(): Promise<number> {
    if (!this.session || !this.started) throw new Error('流程录制尚未开始');
    const at = await this.session.evaluate<number>('window.__e2etFlowVideo.pause()');
    if (!Number.isFinite(at)) throw new Error('原生暂停未返回有效时刻');
    return at;
  }

  async resume(): Promise<number> {
    if (!this.session || !this.started) throw new Error('流程录制尚未开始');
    const at = await this.session.evaluate<number>('window.__e2etFlowVideo.resume()');
    if (!Number.isFinite(at)) throw new Error('原生恢复未返回有效时刻');
    return at;
  }

  async finish(dir: string): Promise<FlowVideoDescriptor> {
    if (!this.session || !this.started) throw new Error('流程录制尚未开始');
    this.started = false;
    const result = await this.session.evaluate<HostFinish>('window.__e2etFlowVideo.finish()');
    if (!result || !Number.isSafeInteger(result.chunkCount) || result.chunkCount <= 0
      || typeof result.mimeType !== 'string' || !Number.isFinite(result.durationMs)
      || !Number.isFinite(result.width) || !Number.isFinite(result.height) || !Number.isFinite(result.endedAt)) {
      throw new Error('MediaRecorder 未返回完整 WebM');
    }
    const file = 'flow.webm';
    const target = path.join(dir, file);
    const partial = target + '.part';
    fs.rmSync(partial, { force: true });
    const fd = fs.openSync(partial, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | NO_FOLLOW, 0o600);
    const hash = createHash('sha256');
    try {
      for (let index = 0; index < result.chunkCount; index++) {
        const encoded = await this.session.evaluate<string>(`window.__e2etFlowVideo.chunk(${index})`);
        if (typeof encoded !== 'string' || !encoded) throw new Error(`WebM chunk 缺失: ${index}`);
        const bytes = Buffer.from(encoded, 'base64');
        hash.update(bytes);
        fs.writeFileSync(fd, bytes);
      }
    } catch (error) {
      fs.rmSync(partial, { force: true });
      throw error;
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(partial, target);
    return {
      file,
      mimeType: result.mimeType,
      durationMs: Math.max(0, Math.round(result.durationMs)),
      width: Math.round(result.width),
      height: Math.round(result.height),
      sha256: hash.digest('hex'),
      endedAt: result.endedAt,
    };
  }

  async close(): Promise<void> {
    const session = this.session;
    const targetId = this.targetId;
    this.session = null;
    this.targetId = '';
    this.started = false;
    try { session?.close(); } catch { /* 已关闭 */ }
    if (targetId) await closeTabIn(this.options.endpoint, targetId);
  }

  private async connectTarget(): Promise<CdpSession> {
    let error: Error | undefined;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        return await CdpSession.connect(this.targetId, this.options.endpoint);
      } catch (cause) {
        error = cause as Error;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
    throw error ?? new Error('连接流程录制 target 超时');
  }
}
