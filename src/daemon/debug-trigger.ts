import { randomUUID } from 'node:crypto';
import type { CdpSession } from '../browser/daemon-client.js';
import { clickNode, pressKey } from '../browser/interactions.js';
import { parseTargetSpec, type TargetSpec, type ResolvedTargetInfo } from '../browser/actions.js';
import { DebugError } from '../browser/debugger.js';
import { requestContext, releaseRequestInputs, type RequestContext } from '../request-context.js';
import { redactText } from './trace.js';

export const DEBUG_LIFETIME_MS = 5 * 60 * 1000;
export interface DebugTrigger { action: 'open' | 'click' | 'press'; intent: string; url?: string; target?: string; key?: string }

export function parseDebugTrigger(params: Record<string, unknown>): DebugTrigger {
  const action = params.action;
  if (!['open', 'click', 'press'].includes(String(action)) || typeof params.intent !== 'string' || !params.intent.trim()) throw new DebugError('USAGE', 'trigger 需要 action=open|click|press 和非空 intent');
  const field = action === 'open' ? 'url' : action === 'click' ? 'target' : 'key';
  if (typeof params[field] !== 'string' || !String(params[field]).trim() || ['url', 'target', 'key'].some(key => key !== field && params[key] !== undefined) || params.frame !== undefined) throw new DebugError('USAGE', 'open/click/press 分别且只能指定 url/target/key，不支持 frame');
  if (action === 'open') {
    try { if (!['http:', 'https:'].includes(new URL(String(params.url)).protocol)) throw new Error(); }
    catch { throw new DebugError('USAGE', 'debug 导航只接受 http(s) URL'); }
  }
  if (action === 'click') {
    const spec = parseTargetSpec(params.target);
    if (!/^(css|role|label|text|testid)=.+/.test(String(params.target)) || !spec || spec.kind === 'index') throw new DebugError('USAGE', 'debug 点击必须使用显式 locator，不支持历史 [N] 索引');
  }
  return { action: action as DebugTrigger['action'], intent: params.intent, [field]: params[field] };
}

export class DebugOperation {
  readonly id = 'op_' + randomUUID();
  readonly controller = new AbortController();
  readonly context: RequestContext = { signal: this.controller.signal, onProgress: () => {}, inputCleanups: new Map(), debuggerTools: true };
  private status: 'running' | 'dispatched' | 'failed' | 'aborted' = 'running';
  private error?: { code: string; message: string };
  private cleanupFailed = false;
  private settled = false;
  private timer?: NodeJS.Timeout;
  private done: Promise<void> = Promise.resolve();

  constructor(private readonly changed: () => void, private readonly expired: () => void, private readonly paused: () => boolean) {}
  snapshot() { return { id: this.id, status: this.status, ...(this.error ? { error: this.error } : {}), ...(this.cleanupFailed ? { input_cleanup_complete: false } : {}), ...(this.status !== 'running' && !this.settled ? { cleanup_pending: true } : {}) }; }
  running(): boolean { return this.status === 'running'; }
  busy(): boolean { return !this.settled || this.cleanupFailed; }

  start(input: DebugTrigger, cdp: CdpSession, resolve: (target: TargetSpec, cdp: CdpSession) => Promise<ResolvedTargetInfo>, valid: () => void): void {
    this.timer = setTimeout(() => this.expired(), DEBUG_LIFETIME_MS);
    this.timer.unref?.();
    this.done = requestContext.run(this.context, async () => {
      try {
        valid();
        if (input.action === 'open') {
          const response = await cdp.send<{ errorText?: string }>('Page.navigate', { url: input.url });
          if (response.errorText) throw new DebugError('DEBUG_NAVIGATION', response.errorText);
        } else if (input.action === 'click') {
          const target = await resolve(parseTargetSpec(input.target)!, cdp);
          valid();
          if ((target.matches ?? 1) !== 1) throw new DebugError('DEBUG_TARGET', '调试点击目标必须唯一');
          await clickNode(cdp, target.backendNodeId);
        } else await pressKey(cdp, input.key!);
        valid();
        this.status = 'dispatched';
      } catch (error) {
        this.status = this.controller.signal.aborted ? 'aborted' : 'failed';
        this.error = { code: error instanceof DebugError ? error.code : 'DEBUG_TRIGGER_FAILED', message: redactText((error as Error).message) };
      } finally {
        if (!this.paused()) await this.release();
        this.settled = true;
        this.changed();
      }
    });
  }

  async release(): Promise<boolean> {
    if (this.timer && !this.running()) { clearTimeout(this.timer); this.timer = undefined; }
    const complete = await requestContext.run({ ...this.context, cleanupDeadlineMs: Date.now() + 1000 }, releaseRequestInputs);
    this.cleanupFailed ||= !complete;
    return !this.cleanupFailed;
  }

  async cancel(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    if (this.busy()) {
      this.controller.abort(new DebugError('DEBUG_ABORTED', '调试操作已取消；结果未知，禁止自动重发'));
      await this.done;
    }
  }
}
