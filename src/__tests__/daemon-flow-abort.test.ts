import { afterEach, beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runDaemon } from '../daemon/daemon.js';
import type { BootstrapResult } from '../daemon/bootstrap.js';
import { readMeta, resolveSocketPath, traceDir } from '../daemon/session-meta.js';

// 全局 setup 把 FlowVideoHost 替换成 noop；这里覆盖成 prepare 抛错，
// 守住「流程录像初始化失败 → 会话 abort，不建 socket，绝不静默退化」。
vi.mock('../daemon/flow-video-host.js', () => ({
  FlowVideoHost: class {
    async prepare(): Promise<void> { throw new Error('MediaRecorder 不支持 VP9/VP8 WebM'); }
    async start(): Promise<string> { return 'video/webm'; }
    async draw(): Promise<void> {}
    async finish(): Promise<never> { throw new Error('unreachable'); }
    async close(): Promise<void> {}
  },
}));

const ENV: NodeJS.ProcessEnv = { ...process.env };
let home: string, tmp: string, savedHome: string | undefined;

function fakeCdp(): any {
  return {
    send: async (method: string) => (method === 'Page.getFrameTree'
      ? { frameTree: { frame: { id: 'main', loaderId: '', url: 'about:blank', urlFragment: '', securityOrigin: '' } } }
      : {}),
    evaluate: async (expr: string) => (expr.includes('location.href') ? 'about:blank' : expr.includes('readyState') ? 'complete' : ''),
    on: () => () => {}, close: () => {}, onClose: () => {},
  };
}

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-abort-'));
  home = path.join(tmp, 'home');
  fs.mkdirSync(home, { recursive: true });
  savedHome = process.env.E2ET_HOME;
  ENV.E2ET_HOME = home;
  ENV.TMPDIR = tmp;
  ENV.E2ET_IDLE_TIMEOUT_MS = '60000';
  process.env.E2ET_HOME = home;
  process.env.TMPDIR = tmp;
});

afterAll(() => {
  if (savedHome === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = savedHome;
  delete process.env.TMPDIR;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('流程录像初始化失败即 abort', () => {
  it('prepare 抛错 → 不建 socket、写错误 meta、session_end aborted', async () => {
    const id = 'flow-abort-1';
    const socket = resolveSocketPath(id, ENV);
    fs.rmSync(socket, { force: true });
    const bootstrap = async (): Promise<BootstrapResult> => ({ tabId: 'tab', session: fakeCdp(), endpoint: 'http://127.0.0.1:0' });
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit 1'); });
    try {
      await runDaemon(id, { env: 'pre', socketPath: socket, browserBootstrap: bootstrap, exitOnStop: true });
    } catch (error) {
      expect(String((error as Error).message)).toBe('exit 1');
    } finally {
      exit.mockRestore();
    }
    expect(fs.existsSync(socket)).toBe(false);
    const meta = readMeta(id, ENV);
    expect(meta?.error).toContain('流程视频初始化失败');
    const trace = fs.readFileSync(path.join(traceDir(id, ENV), 'trace.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    expect(trace.at(-1)).toMatchObject({ t: 'session_end', result: 'aborted' });
    expect(fs.existsSync(path.join(home, 'workspace', 'flow', id, 'manifest.json'))).toBe(false);
  }, 15000);
});
