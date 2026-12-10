import { vi } from 'vitest';

// daemon 单测用假 CDP，没有真 Chrome 的 MediaRecorder；流程录像的 host 由
// flow-screenshot 单测显式注入 fake、由真浏览器 E2E 覆盖，这里全局替换成 noop。
vi.mock('../daemon/flow-video-host.js', () => ({
  FlowVideoHost: class {
    async prepare(): Promise<void> {}
    async start(): Promise<string> { return 'video/webm;codecs=vp9'; }
    async draw(): Promise<void> {}
    async pause(): Promise<number> { return Date.now(); }
    async resume(): Promise<number> { return Date.now(); }
    async finish(): Promise<{ file: string; mimeType: string; durationMs: number; width: number; height: number; sha256: string; endedAt: number }> {
      return { file: 'flow.webm', mimeType: 'video/webm;codecs=vp9', durationMs: 0, width: 1440, height: 900, sha256: '0'.repeat(64), endedAt: Date.now() };
    }
    async close(): Promise<void> {}
  },
}));
