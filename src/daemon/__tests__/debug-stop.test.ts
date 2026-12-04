import { expect, it } from 'vitest';
import { SessionLifecycle } from '../lifecycle.js';
import type { CdpLowSession } from '../../browser/managed-browser.js';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

it('owner 清理卡住时仍回收自有 context，不在 stop 超时后遗留浏览器资源', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'debug-stop-')), previous = process.env.E2ET_HOME;
  process.env.E2ET_HOME = home;
  const calls: unknown[] = [];
  const owner = { send: async (method: string, params: unknown) => { calls.push([method, params]); return {}; }, close: () => { calls.push('close'); } };
  const lifecycle = new SessionLifecycle({ sessionId: 's_cleanup_test', socketPath: '', exitOnStop: false, idleTimeoutMs: 30_000, cleanup: () => new Promise(() => {}) });
  lifecycle.onContext(owner as unknown as CdpLowSession, 'owned-context', 'http://example.invalid');
  try {
    expect(await lifecycle.stop('pass', 10, false)).toBe('aborted');
    await lifecycle.keepAlive();
    expect(calls).toContainEqual(['Target.disposeBrowserContext', { browserContextId: 'owned-context' }]);
    expect(calls).toContain('close');
  } finally {
    if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
