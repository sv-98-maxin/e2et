import { afterEach, describe, expect, it, vi } from 'vitest';
import { DebugSession } from '../debug-session.js';
import { CdpSession } from '../../browser/daemon-client.js';
import { PageContext } from '../page-context.js';
import { TOOL_SOURCE_URL, type DebugPaused, type DebugScript } from '../../browser/debugger.js';
import { requestContext } from '../../request-context.js';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DaemonClient } from '../client.js';
import { runDaemon } from '../daemon.js';
import { readMeta, resolveSocketPath } from '../session-meta.js';
import type { CdpLowSession } from '../../browser/managed-browser.js';

class DebugCdp {
  readonly handlers = new Map<string, Set<(event: any) => void>>();
  readonly calls: Array<{ method: string; params: any; signal?: AbortSignal }> = [];
  enabled = false;
  paused = false;
  round = 0;
  readonly globals = new Map<string, boolean>();
  hook?: (method: string, params: any) => Promise<any> | undefined;
  source = 'function render() {\n  throw new Error("synthetic");\n}';
  frameUrl = 'http://example.test/app';
  breakpointId = 'bp-main';
  breakpointCalls: any[] = [];
  removedBreakpoints: string[] = [];
  removeHangs = false;
  script: DebugScript = { scriptId: 'main-script', url: 'http://example.test/app.js', startLine: 0, startColumn: 0, hash: 'real-hash', executionContextAuxData: { frameId: 'main-frame' } };

  on(method: string, handler: (event: any) => void): () => void {
    const set = this.handlers.get(method) ?? new Set(); set.add(handler); this.handlers.set(method, set);
    return () => { set.delete(handler); };
  }
  onClose(handler: () => void): () => void { return this.on('close', handler); }
  emit(method: string, event?: any): void { for (const handler of this.handlers.get(method) ?? []) handler(event); }
  pause(reason = 'exception', script = this.script, hitBreakpoints?: string[], lineNumber = 1): DebugPaused {
    this.round++; this.paused = true; this.emit('Debugger.scriptParsed', script);
    this.globals.set('global:' + this.round, script.executionContextAuxData?.frameId === 'main-frame');
    const event: DebugPaused = { reason, data: { type: 'object', subtype: 'error', description: 'Error: synthetic', objectId: 'error:' + this.round },
      ...(hitBreakpoints ? { hitBreakpoints } : {}), callFrames: [{
      callFrameId: 'actual-frame:' + this.round, functionName: 'render', url: script.url,
      location: { scriptId: script.scriptId, lineNumber, columnNumber: 2 },
      scopeChain: [{ type: 'local', object: { type: 'object', objectId: 'scope:' + this.round } }, { type: 'global', object: { type: 'object', objectId: 'global:' + this.round } }], this: { type: 'undefined' },
    }] };
    this.emit('Debugger.paused', event); return event;
  }
  resolveBreakpoint(lineNumber = 1, script = this.script, breakpointId = this.breakpointId): void {
    this.emit('Debugger.breakpointResolved', { breakpointId, location: { scriptId: script.scriptId, lineNumber, columnNumber: 0 } });
  }
  async send(method: string, params: any = {}, deadline?: number): Promise<any> {
    const signal = requestContext.getStore()?.signal;
    this.calls.push({ method, params, signal });
    const hooked = this.hook?.(method, params);
    if (hooked) return hooked;
    if (method === 'Debugger.removeBreakpoint' && this.removeHangs) {
      const remaining = Math.max(1, (deadline ?? Date.now() + 30_000) - Date.now());
      return new Promise((_, reject) => setTimeout(() => reject(new Error('CDP Debugger.removeBreakpoint 超时')), remaining));
    }
    switch (method) {
      case 'Page.getFrameTree': return { frameTree: { frame: { id: 'main-frame', url: this.frameUrl } } };
      case 'Debugger.enable': this.enabled = true; this.emit('Debugger.scriptParsed', this.script); return {};
      case 'Debugger.setPauseOnExceptions':
      case 'Debugger.setBlackboxPatterns': if (!this.enabled) throw new Error('debugger disabled'); return {};
      case 'Debugger.setBreakpointByUrl':
        if (!this.enabled) throw new Error('debugger disabled');
        this.breakpointCalls.push(params); return { breakpointId: this.breakpointId, locations: [] };
      case 'Debugger.removeBreakpoint': this.removedBreakpoints.push(params.breakpointId); return {};
      case 'Debugger.resume':
        if (!this.paused) throw new Error('Can only perform operation while paused');
        this.paused = false; this.emit('Debugger.resumed'); return {};
      case 'Debugger.disable': this.enabled = false; if (this.paused) { this.paused = false; this.emit('Debugger.resumed'); } return {};
      case 'Runtime.releaseObject': return {};
      case 'Runtime.callFunctionOn': return { result: { type: 'boolean', value: this.globals.get(params.objectId) } };
      case 'Runtime.getProperties':
        if (!this.paused || !params.objectId.endsWith(':' + this.round)) throw new Error('stale actual CDP object');
        return { result: [{ name: 'selected', value: { type: 'undefined' } }, { name: 'payload', value: { type: 'object', objectId: 'payload:' + this.round } }] };
      case 'Debugger.getScriptSource': if (!this.paused || params.scriptId !== this.script.scriptId) throw new Error('stale actual script'); return { scriptSource: this.source };
      case 'Input.dispatchKeyEvent': return {};
      case 'Page.navigate': return {};
      default: throw new Error('Unsupported fake CDP method: ' + method);
    }
  }
  listeners(): number { return [...this.handlers.values()].reduce((sum, handlers) => sum + handlers.size, 0); }
}

function fixture(sessionId = 's_one') {
  const cdp = new DebugCdp();
  const events: any[] = [];
  let epoch = 1, targetId = 'target-' + sessionId;
  const page = { currentPage: () => ({ cdp, targetId }), sourceId: () => 'target-' + sessionId, documentEpoch: () => epoch,
    resolveTargetInfo: vi.fn(async () => ({ backendNodeId: 1, matches: 1, role: 'button', name: 'load', resolved_by: 'css' })) };
  const debug = new DebugSession({ sessionId, page: page as unknown as PageContext, browserSource: 'managed', actionActive: () => false, trace: event => events.push(event) });
  return { cdp, debug, events, page, navigate: () => { epoch++; cdp.emit('Page.frameNavigated', { frame: { id: 'main-frame' } }); }, switchTarget: () => { targetId = 'other'; } };
}
async function command(debug: DebugSession, method: string, params: Record<string, unknown> = {}) {
  return debug.handle({ id: 1, method: 'debug.' + method, params });
}
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
afterEach(() => { vi.useRealTimers(); });

describe('调试 owner 时序和引用', () => {
  it('异常范围切换的 ACK 未到时不能并发切换或发输入', async () => {
    const f = fixture(); await f.debug.enable(); let ack!: (value: any) => void;
    f.cdp.hook = method => method === 'Debugger.setPauseOnExceptions' ? new Promise(resolve => { ack = resolve; }) : undefined;
    try {
      const changing = f.debug.enable('all'); await flush();
      expect(f.debug.snapshot().state).toBe('arming');
      expect((await command(f.debug, 'enable')).error?.code).toBe('BUSY');
      expect((await command(f.debug, 'trigger', { action: 'press', key: 'Escape', intent: '并发输入' })).error?.code).toBe('BUSY');
      f.cdp.hook = undefined; ack({}); await changing;
      expect(f.debug.snapshot()).toMatchObject({ state: 'armed', exceptions: 'all' });
    } finally { ack?.({}); f.cdp.hook = undefined; await f.debug.disable(); }
  });
  it('暂停异常消息被脱敏时，状态快照不能宣称证据完整', async () => {
    const f = fixture(); await f.debug.enable();
    try {
      const event = f.cdp.pause(); event.data!.description = 'Error: password="synthetic-secret"'; f.cdp.emit('Debugger.paused', event); await flush();
      expect(f.debug.snapshot()).toMatchObject({ complete: false, exception: { redacted: true } });
      expect(JSON.stringify(f.debug.snapshot())).not.toContain('synthetic-secret');
    } finally { await f.debug.disable(); }
  });
  it('启用 ACK 前的 scriptParsed 和 paused 仍进入首个响应，重复 enable 不增监听', async () => {
    const f = fixture();
    f.cdp.hook = method => method === 'Debugger.enable' ? (async () => { f.cdp.enabled = true; f.cdp.pause(); return {}; })() : undefined;
    try {
      await f.debug.enable(); await flush(); const result = f.debug.snapshot();
      expect(result.state).toBe('paused'); expect(result.pause_id).toBeTruthy(); expect(result.frames?.[0].ref).toBeTruthy();
      const listeners = f.cdp.listeners(); await f.debug.enable();
      expect(f.cdp.listeners()).toBe(listeners);
      expect((await command(f.debug, 'enable', { exceptions: 'all' })).error?.code).toBe('BUSY');
    } finally { await f.debug.disable(); }
    expect(f.cdp.listeners()).toBe(0); expect(f.debug.hasDebugged()).toBe(true);
  });

  it.each(['exception', 'other'])('启用 ACK 失败前的 %s 暂停仍永久标记调试污染', async reason => {
    const f = fixture();
    f.cdp.hook = method => method === 'Debugger.setPauseOnExceptions' ? (async () => {
      f.cdp.pause(reason);
      expect.soft(f.debug.hasDebugged()).toBe(true);
      throw new Error('synthetic enable ACK timeout');
    })() : undefined;
    try {
      expect((await command(f.debug, 'enable')).ok).toBe(false);
      expect(f.debug.hasDebugged()).toBe(true);
      expect(f.cdp.paused).toBe(false); expect(f.cdp.listeners()).toBe(0);
    } finally { f.cdp.hook = undefined; await f.debug.disable(); }
  });

  it('启用失败但未发生暂停，不污染普通会话', async () => {
    const f = fixture();
    f.cdp.hook = method => method === 'Debugger.setPauseOnExceptions' ? Promise.reject(new Error('enable rejected before pause')) : undefined;
    try {
      expect((await command(f.debug, 'enable')).ok).toBe(false);
      expect(f.debug.hasDebugged()).toBe(false);
      expect(f.cdp.listeners()).toBe(0);
    } finally { f.cdp.hook = undefined; await f.debug.disable(); }
  });

  it.each([
    { field: 'this', value: 'password="synthetic-secret"', flag: 'redacted' }, { field: 'this', value: 'x'.repeat(5000), flag: 'truncated' },
    { field: 'object', value: 'token="synthetic-secret"', flag: 'redacted' }, { field: 'object', value: 'x'.repeat(5000), flag: 'truncated' },
    { field: 'name', value: 'token="synthetic-secret"', flag: 'redacted' }, { field: 'name', value: 'x'.repeat(5000), flag: 'truncated' },
  ])('scopes 的 $field 被 $flag 时不能宣称完整', async ({ field, value, flag }) => {
    const f = fixture(); await f.debug.enable();
    try {
      const event = f.cdp.pause(), frame = event.callFrames[0];
      if (field === 'this') frame.this = { type: 'string', value };
      else if (field === 'object') frame.scopeChain[0].object.description = value;
      else frame.scopeChain[0].name = value;
      f.cdp.emit('Debugger.paused', event); await flush();
      const state = f.debug.snapshot();
      const result = await command(f.debug, 'scopes', { pause: state.pause_id, call_frame: state.frames![0].ref });
      expect(result.ok).toBe(true);
      const data = result.data as any;
      expect.soft(data.complete).toBe(false);
      expect(field === 'this' ? data.this : data.scopes[0]).toMatchObject({ [flag]: true });
      expect(JSON.stringify(data)).not.toContain('synthetic-secret');
    } finally { await f.debug.disable(); }
  });

  it.each(['other', 'debugCommand', 'step', 'frame', 'tool', 'observer'])('不支持的 %s 暂停被恢复且没有可检查的 pause_id', async kind => {
    const f = fixture(); await f.debug.enable();
    try {
      const script = kind === 'frame' ? { ...f.cdp.script, executionContextAuxData: { frameId: 'child' } }
        : kind === 'tool' ? { ...f.cdp.script, url: TOOL_SOURCE_URL }
        : kind === 'observer' ? { ...f.cdp.script, url: 'e2et://tools/observer.js' } : f.cdp.script;
      f.cdp.pause(['frame', 'tool', 'observer'].includes(kind) ? 'exception' : kind, script);
      await flush();
      expect(f.cdp.paused).toBe(false); expect(f.debug.snapshot().pause_id).toBeUndefined();
      expect(f.events.some(event => event.op === 'ignored_pause')).toBe(true);
    } finally { await f.debug.disable(); }
  });

  it.each([true, false])('共享 scriptId 时按实际 Window 接纳主页面=%s', async main => {
    const f = fixture(); await f.debug.enable();
    f.cdp.hook = (method, params) => {
      if (method !== 'Runtime.callFunctionOn') return;
      expect(params).toEqual({ objectId: 'global:1', functionDeclaration: 'function() { return this === this.top; }',
        returnByValue: true, silent: true, throwOnSideEffect: true });
      return Promise.resolve({ result: { type: 'boolean', value: main } });
    };
    try {
      f.cdp.pause('exception', { ...f.cdp.script, executionContextAuxData: { frameId: main ? 'child' : 'main-frame' } });
      await flush();
      expect(f.cdp.calls.filter(call => call.method === 'Runtime.callFunctionOn')).toHaveLength(1);
      expect(f.debug.snapshot().state).toBe(main ? 'paused' : 'armed');
      expect(f.cdp.paused).toBe(main);
      if (!main) expect(f.events).toContainEqual(expect.objectContaining({ op: 'ignored_pause', data: expect.objectContaining({ code: 'DEBUG_UNSUPPORTED_FRAME' }) }));
    } finally { f.cdp.hook = undefined; await f.debug.disable(); }
  });

  it.each(['resumed', 'navigation', 'contexts', 'disable', 'new_pause'])('归属查询晚返回不能覆盖 %s 后的状态', async change => {
    const f = fixture(); await f.debug.enable(); let reply!: (result: any) => void;
    f.cdp.hook = method => method === 'Runtime.callFunctionOn' ? new Promise(resolve => { reply = resolve; }) : undefined;
    try {
      f.cdp.pause(); await flush();
      expect(f.debug.snapshot()).toMatchObject({ state: 'arming' });
      expect(f.debug.snapshot().pause_id).toBeUndefined();
      expect((await command(f.debug, 'trigger', { action: 'press', key: 'Escape', intent: '不能重复输入' })).error?.code).toBe('BUSY');
      f.cdp.hook = undefined;
      if (change === 'disable') await f.debug.disable();
      else if (change === 'navigation') f.navigate();
      else if (change === 'contexts') f.cdp.emit('Runtime.executionContextsCleared');
      else { f.cdp.paused = false; f.cdp.emit('Debugger.resumed'); }
      if (change === 'new_pause') { f.cdp.pause(); await flush(); }
      const current = f.debug.snapshot(), resumes = f.cdp.calls.filter(call => call.method === 'Debugger.resume').length;
      reply({ result: { type: 'boolean', value: change !== 'new_pause' } }); await flush();
      expect(f.debug.snapshot()).toEqual(current);
      expect(f.cdp.calls.filter(call => call.method === 'Debugger.resume')).toHaveLength(resumes);
    } finally { reply?.({ result: { type: 'boolean', value: true } }); f.cdp.hook = undefined; await f.debug.disable(); }
  });

  it.each([
    { result: { type: 'undefined' } },
    { result: { type: 'boolean', value: true }, exceptionDetails: {} },
    new Error('synthetic ownership timeout'),
  ])('归属不可确认时恢复并保留 DEBUG_SOURCE_UNKNOWN：%j', async result => {
    const f = fixture(); await f.debug.enable();
    f.cdp.hook = method => method === 'Runtime.callFunctionOn'
      ? result instanceof Error ? Promise.reject(result) : Promise.resolve(result) : undefined;
    try {
      f.cdp.pause(); await flush();
      expect(f.debug.snapshot().pause_id).toBeUndefined(); expect(f.cdp.paused).toBe(false);
      expect(f.events).toContainEqual(expect.objectContaining({ op: 'ignored_pause', data: expect.objectContaining({ code: 'DEBUG_SOURCE_UNKNOWN' }) }));
    } finally { f.cdp.hook = undefined; await f.debug.disable(); }
  });

  it('global scope 不被默认展开，恢复后旧 frame/object 以及另一个会话的 ref 全拒绝', async () => {
    const f = fixture(), other = fixture('s_two'); await f.debug.enable(); await other.debug.enable(); f.cdp.pause(); other.cdp.pause(); await flush();
    try {
      const state = f.debug.snapshot(), frame = state.frames![0].ref;
      const scopes = await command(f.debug, 'scopes', { pause: state.pause_id, call_frame: frame });
      expect(scopes.ok).toBe(true);
      expect(f.cdp.calls.filter(call => call.method === 'Runtime.getProperties').map(call => call.params.objectId)).toEqual(['scope:1']);
      const ref = (scopes.data as any).scopes[0].properties[1].value.ref;
      expect((await command(other.debug, 'object', { pause: other.debug.snapshot().pause_id, ref })).error?.code).toBe('DEBUG_REFERENCE');
      await f.debug.resume(state.pause_id!);
      expect(f.debug.snapshot().pause_id).toBeUndefined();
      const previousReads = f.cdp.calls.filter(call => call.method === 'Debugger.getScriptSource').length;
      expect((await command(f.debug, 'source', { pause: state.pause_id, call_frame: frame })).error?.code).toBe('DEBUG_REFERENCE');
      expect(f.cdp.calls.filter(call => call.method === 'Debugger.getScriptSource')).toHaveLength(previousReads);
      f.cdp.pause(); await flush();
      expect((await command(f.debug, 'object', { pause: state.pause_id, ref })).error?.code).toBe('DEBUG_REFERENCE');
      expect((await command(f.debug, 'source', { pause: f.debug.snapshot().pause_id, call_frame: frame })).error?.code).toBe('DEBUG_REFERENCE');
    } finally { await f.debug.disable(); await other.debug.disable(); }
  });

  it('p1 的 source 晚响应不能覆盖导航后 p2 的状态', async () => {
    const f = fixture(); await f.debug.enable(); f.cdp.pause(); await flush();
    let reply!: (result: any) => void;
    f.cdp.hook = method => method === 'Debugger.getScriptSource' ? new Promise(resolve => { reply = resolve; }) : undefined;
    try {
      const old = f.debug.snapshot();
      const reading = command(f.debug, 'source', { pause: old.pause_id, call_frame: old.frames![0].ref });
      await flush(); await f.debug.resume(old.pause_id!); f.navigate(); f.cdp.pause(); await flush();
      const current = f.debug.snapshot(); reply({ scriptSource: f.cdp.source });
      expect((await reading).error?.code).toBe('DEBUG_REFERENCE');
      expect(f.debug.snapshot().pause_id).toBe(current.pause_id);
    } finally { await f.debug.disable(); }
  });

  it('resumed 事件与 ACK 之间的新暂停不被旧恢复清掉', async () => {
    const f = fixture(); await f.debug.enable(); f.cdp.pause(); await flush();
    let ack!: (result: any) => void;
    try {
      const old = f.debug.snapshot();
      f.cdp.hook = method => method === 'Debugger.resume' ? new Promise(resolve => {
        ack = resolve; f.cdp.paused = false; f.cdp.emit('Debugger.resumed'); f.cdp.pause();
      }) : undefined;
      const resuming = f.debug.resume(old.pause_id!); await flush();
      const next = f.debug.snapshot(); ack({}); await resuming;
      expect(next.pause_id).not.toBe(old.pause_id); expect(f.debug.snapshot().pause_id).toBe(next.pause_id);
    } finally { f.cdp.hook = undefined; await f.debug.disable(); }
  });

  it('切换 target 立即拒绝旧引用，清理只影响原绑定连接', async () => {
    const f = fixture(); await f.debug.enable(); f.cdp.pause(); await flush(); const old = f.debug.snapshot();
    f.switchTarget();
    expect((await command(f.debug, 'source', { pause: old.pause_id, call_frame: old.frames![0].ref })).error?.code).toBe('DEBUG_TARGET_CHANGED');
    await f.debug.disable(); expect(f.cdp.enabled).toBe(false);
  });

  it('resume 只解除暂停，不再派发原按键或点击', async () => {
    const f = fixture(); await f.debug.enable(); let pressed = false;
    f.cdp.hook = (method, params) => {
      if (method === 'Input.dispatchKeyEvent' && params.type === 'keyDown' && !pressed) { pressed = true; f.cdp.pause(); }
      return undefined;
    };
    try {
      await command(f.debug, 'trigger', { action: 'press', key: 'Escape', intent: '一次输入' }); await flush();
      const state = f.debug.snapshot(), before = f.cdp.calls.filter(call => call.method.startsWith('Input.')).length;
      expect(before).toBe(2);
      await f.debug.resume(state.pause_id!);
      expect(f.cdp.calls.filter(call => call.method.startsWith('Input.'))).toHaveLength(before);
    } finally { f.cdp.hook = undefined; await f.debug.disable(); }
  });
});

describe('异步触发、取消和有限预算', () => {
  it('输入释放失败后仍 BUSY，状态不能完整或重新发送输入', async () => {
    const f = fixture(); await f.debug.enable();
    const release = vi.fn(async () => { throw new Error('synthetic keyUp failure'); });
    f.cdp.hook = method => method === 'Input.dispatchKeyEvent' ? (async () => {
      requestContext.getStore()!.inputCleanups.set(f.cdp, new Map([['pressed', release]]));
      throw new Error('synthetic down ACK failure');
    })() : undefined;
    try {
      await command(f.debug, 'trigger', { action: 'press', key: 'Escape', intent: '首次输入' }); await flush();
      expect.soft(f.debug.snapshot()).toMatchObject({ complete: false, operation: { input_cleanup_complete: false } });
      const inputs = f.cdp.calls.filter(call => call.method.startsWith('Input.')).length;
      f.cdp.hook = undefined;
      expect.soft((await command(f.debug, 'trigger', { action: 'press', key: 'Escape', intent: '禁止新输入' })).error?.code).toBe('BUSY');
      await flush();
      expect(f.cdp.calls.filter(call => call.method.startsWith('Input.'))).toHaveLength(inputs);
      expect(release).toHaveBeenCalledTimes(1);
    } finally { f.cdp.hook = undefined; await f.debug.disable(); }
  });

  it('输入释放失败后 disable 保留 owner 占用，重复 disable 不能洗成成功', async () => {
    const f = fixture(); await f.debug.enable();
    const release = vi.fn(async () => { throw new Error('synthetic keyUp failure'); });
    f.cdp.hook = method => method === 'Input.dispatchKeyEvent' ? (async () => {
      requestContext.getStore()!.inputCleanups.set(f.cdp, new Map([['pressed', release]]));
      throw new Error('synthetic down ACK failure');
    })() : undefined;
    try {
      await command(f.debug, 'trigger', { action: 'press', key: 'Escape', intent: '首次输入' }); await flush();
      f.cdp.hook = undefined;
      for (let i = 0; i < 2; i++) {
        const disabled = await command(f.debug, 'disable');
        expect.soft(disabled.data).toMatchObject({ state: 'disabled', complete: false, cleanup_complete: false, operation: { input_cleanup_complete: false } });
        expect.soft(f.debug.enabled()).toBe(true);
        expect.soft(f.debug.snapshot().control_error).toContain('session stop');
      }
      expect.soft((await command(f.debug, 'enable')).error?.code).toBe('BUSY');
      expect(f.cdp.enabled).toBe(false); expect(f.cdp.listeners()).toBe(0);
      expect(release).toHaveBeenCalledTimes(1);
    } finally { f.cdp.hook = undefined; await f.debug.disable(true); }
    expect(await f.debug.disable()).toBe(false);
  });

  it('失败输入的释放未结束时仍 BUSY，不让下一次按键与旧 keyUp 交错', async () => {
    const f = fixture(); await f.debug.enable(); let release!: () => void;
    f.cdp.hook = method => method === 'Input.dispatchKeyEvent' ? (async () => {
      requestContext.getStore()!.inputCleanups.set(f.cdp, new Map([['pressed', () => new Promise<void>(resolve => { release = resolve; })]]));
      throw new Error('input failed');
    })() : undefined;
    try {
      await command(f.debug, 'trigger', { action: 'press', key: 'Escape', intent: '首次输入' }); await flush();
      expect(f.debug.snapshot().operation).toMatchObject({ status: 'failed', cleanup_pending: true });
      expect((await command(f.debug, 'trigger', { action: 'press', key: 'Escape', intent: '第二次输入' })).error?.code).toBe('BUSY');
      f.cdp.hook = undefined; release(); await flush();
      expect((await command(f.debug, 'trigger', { action: 'press', key: 'Escape', intent: '清理后输入' })).ok).toBe(true);
      await flush();
    } finally { release?.(); f.cdp.hook = undefined; await f.debug.disable(); }
  });
  it('启动 RPC 的 signal 中断不取消 daemon 持有的输入，不重复按键', async () => {
    const f = fixture(); await f.debug.enable();
    const cli = new AbortController(); let ack!: () => void;
    f.cdp.hook = method => method === 'Input.dispatchKeyEvent' ? new Promise(resolve => { ack = () => resolve({}); }) : undefined;
    try {
      const result = await requestContext.run({ signal: cli.signal, onProgress: () => {}, inputCleanups: new Map() }, () => command(f.debug, 'trigger', { action: 'press', key: 'Escape', intent: '诊断' }));
      expect((result.data as any).operation.status).toBe('running');
      const signal = f.cdp.calls.at(-1)!.signal;
      expect(signal).not.toBe(cli.signal); cli.abort(new Error('CLI closed')); expect(signal?.aborted).toBe(false);
      expect((await command(f.debug, 'trigger', { action: 'press', key: 'Escape', intent: '第二次' })).error?.code).toBe('BUSY');
      f.cdp.hook = undefined; ack(); await flush();
      expect(f.debug.snapshot().operation?.status).toBe('dispatched');
      expect(f.cdp.calls.filter(call => call.method === 'Input.dispatchKeyEvent' && call.params.type === 'keyDown')).toHaveLength(1);
    } finally { f.cdp.hook = undefined; ack?.(); await flush(); await f.debug.disable(); }
  });

  it('state 等待断连只释放 waiter，操作继续保留', async () => {
    vi.useFakeTimers(); const f = fixture(); await f.debug.enable(); const cli = new AbortController();
    const wait = requestContext.run({ signal: cli.signal, onProgress: () => {}, inputCleanups: new Map() }, () => command(f.debug, 'state', { after: f.debug.snapshot().state_version }));
    cli.abort(new Error('waiter disconnected')); expect((await wait).ok).toBe(false);
    expect(vi.getTimerCount()).toBe(0); expect(f.debug.snapshot().state).toBe('armed');
    const bounded = command(f.debug, 'state', { after: f.debug.snapshot().state_version });
    await vi.advanceTimersByTimeAsync(10_000); expect((await bounded).ok).toBe(true); await f.debug.disable();
  });

  it('暂停超过 30s 仍能读取；读 state 不续长 5 分钟期限', async () => {
    vi.useFakeTimers(); const f = fixture(); await f.debug.enable(); f.cdp.pause(); await flush(); const state = f.debug.snapshot();
    await vi.advanceTimersByTimeAsync(31_000);
    expect((await command(f.debug, 'scopes', { pause: state.pause_id, call_frame: state.frames![0].ref })).ok).toBe(true);
    await command(f.debug, 'state'); await vi.advanceTimersByTimeAsync(269_000); await flush();
    expect(f.debug.snapshot().state).toBe('disabled'); expect(f.cdp.paused).toBe(false);
    expect(f.cdp.listeners()).toBe(0); expect(vi.getTimerCount()).toBe(0);
  });

  it('Input 单次超时后保留有效暂停和输入释放，disable 顺序为 resume → disable → release', async () => {
    vi.useFakeTimers(); const f = fixture(); await f.debug.enable(); let inputReleased = false;
    f.cdp.hook = method => method === 'Input.dispatchKeyEvent' ? (async () => {
      const context = requestContext.getStore()!;
      context.inputCleanups.set(f.cdp, new Map([['pressed', async () => { inputReleased = true; f.cdp.calls.push({ method: 'releaseInput', params: {} }); }]]));
      f.cdp.pause();
      await new Promise((_, reject) => setTimeout(() => reject(new Error('CDP Input.dispatchKeyEvent 超时')), 30_000));
    })() : undefined;
    await command(f.debug, 'trigger', { action: 'press', key: 'Escape', intent: '超时输入' });
    await vi.advanceTimersByTimeAsync(30_000); await flush();
    expect(f.debug.snapshot()).toMatchObject({ state: 'paused', operation: { status: 'failed' } }); expect(inputReleased).toBe(false);
    f.cdp.hook = undefined; await f.debug.disable();
    const calls = f.cdp.calls.map(call => call.method);
    expect(calls.filter(method => method === 'Debugger.resume' || method === 'Debugger.disable')).toEqual(['Debugger.resume', 'Debugger.disable']);
    expect(calls.indexOf('Debugger.resume')).toBeLessThan(calls.indexOf('Debugger.disable'));
    expect(calls.indexOf('Debugger.disable')).toBeLessThan(calls.indexOf('releaseInput'));
    expect(inputReleased).toBe(true); expect(f.debug.hasDebugged()).toBe(true);
  });

  it('已停目标进入 closed 并卸载监听，重复 disable 无额外 CDP 输入', async () => {
    const f = fixture(); await f.debug.enable(); f.cdp.pause(); f.cdp.emit('close'); await flush();
    expect(f.debug.snapshot().state).toBe('closed'); expect(f.cdp.listeners()).toBe(0);
    const calls = f.cdp.calls.length; await f.debug.disable(); expect(f.cdp.calls).toHaveLength(calls);
  });

  it('暂停事实写盘失败不能从事件回调崩 daemon，解除暂停并报告证据缺口', async () => {
    const f = fixture(); await f.debug.enable();
    const push = f.events.push;
    vi.spyOn(f.events, 'push').mockImplementation(event => {
      if (event.op === 'paused') throw new Error('synthetic trace disk failure');
      return push.call(f.events, event);
    });
    expect(() => f.cdp.pause()).not.toThrow(); await flush();
    expect(f.debug.snapshot()).toMatchObject({ state: 'disabled', complete: false, evidence_error: { code: 'DEBUG_EVIDENCE_WRITE' } });
    expect(f.cdp.paused).toBe(false); expect(f.cdp.listeners()).toBe(0);
  });
});

describe('普通行断点', () => {
  it('自有断点在 reason=other 时按 hitBreakpoints 接纳，公开请求/解析/实际行且 data 不冒充异常', async () => {
    const f = fixture();
    await f.debug.enable('uncaught', 'http://example.test/app.js:2');
    expect(f.cdp.breakpointCalls).toEqual([{ lineNumber: 1, url: 'http://example.test/app.js' }]);
    await f.debug.enable('uncaught', 'http://example.test/app.js:2');
    expect(f.cdp.breakpointCalls).toHaveLength(1);
    expect(f.debug.snapshot().breakpoint).toMatchObject({ requested_line: 2, status: 'pending' });
    f.cdp.resolveBreakpoint(1);
    expect(f.debug.snapshot().breakpoint).toMatchObject({ status: 'resolved', requested_line: 2, resolved_line: 1 });
    try {
      f.cdp.pause('other', undefined, [f.cdp.breakpointId]); await flush();
      const state = f.debug.snapshot();
      expect(state).toMatchObject({ state: 'paused', reason: 'other', breakpoint: { hit_breakpoint_id: f.cdp.breakpointId, actual_line: 1 } });
      expect(state.exception).toBeUndefined();
      expect(state.frames?.[0].function_name).toBe('render');
    } finally { await f.debug.disable(); }
  });

  it('path 断点按主文档 URL 解析；about:blank 下拒绝 path', async () => {
    const f = fixture();
    await f.debug.enable('uncaught', '/logic.js:3');
    expect(f.cdp.breakpointCalls).toEqual([{ lineNumber: 2, url: 'http://example.test/logic.js' }]);
    await f.debug.disable();
    f.cdp.frameUrl = 'about:blank';
    expect((await command(f.debug, 'enable', { breakpoint: '/logic.js:3' })).error?.code).toBe('USAGE');
    expect(f.debug.enabled()).toBe(false); expect(f.cdp.listeners()).toBe(0);
  });

  it('外来断点、工具脚本、iframe 与行号错位都不能借自有 ID 放行', async () => {
    const cases: Array<{ label: string; script?: DebugScript; hit: string[]; line?: number; resolve?: number }> = [
      { label: '外来断点', hit: ['foreign-id'] },
      { label: '工具脚本', hit: ['bp-main'], script: { ...{ scriptId: 'tool', url: TOOL_SOURCE_URL, startLine: 0, startColumn: 0, hash: 'h', executionContextAuxData: { frameId: 'main-frame' } } } },
      { label: 'iframe', hit: ['bp-main'], script: { scriptId: 'child', url: 'http://example.test/app.js', startLine: 0, startColumn: 0, hash: 'h', executionContextAuxData: { frameId: 'child-frame' } } },
      { label: '行号错位', hit: ['bp-main'], line: 7, resolve: 1 },
    ];
    for (const entry of cases) {
      const f = fixture();
      try {
        await f.debug.enable('uncaught', 'http://example.test/app.js:2');
        if (entry.resolve !== undefined) f.cdp.resolveBreakpoint(entry.resolve);
        f.cdp.pause('other', entry.script, entry.hit, entry.line);
        await flush();
        expect.soft(f.cdp.paused, entry.label).toBe(false);
        expect.soft(f.debug.snapshot().pause_id, entry.label).toBeUndefined();
        expect.soft(f.events.some(event => event.op === 'ignored_pause'), entry.label).toBe(true);
      } finally { await f.debug.disable(); }
    }
  });

  it('相同配置重复 enable 幂等；换断点先 disable；直接 daemon 非法输入失败', async () => {
    const f = fixture();
    expect((await command(f.debug, 'enable', { breakpoint: '/logic.js:0' })).error?.code).toBe('USAGE');
    expect((await command(f.debug, 'enable', { breakpoint: 'file:///tmp/a.js:1' })).error?.code).toBe('USAGE');
    expect(f.cdp.listeners()).toBe(0);
    await f.debug.enable('uncaught', 'http://example.test/app.js:2');
    expect((await command(f.debug, 'enable', { breakpoint: 'http://example.test/app.js:3' })).error?.code).toBe('BUSY');
    expect((await command(f.debug, 'enable', { exceptions: 'all' })).ok).toBe(true);
    expect(f.debug.snapshot()).toMatchObject({ exceptions: 'all', breakpoint: { requested_line: 2 } });
    expect(f.cdp.breakpointCalls).toHaveLength(1);
    await f.debug.disable();
  });

  it('executionContextsCleared 清旧 script/解析位置；frameNavigated 不清已收到的新 scriptParsed', async () => {
    const f = fixture();
    await f.debug.enable('uncaught', 'http://example.test/app.js:2');
    f.cdp.resolveBreakpoint(1);
    f.cdp.pause('other', undefined, [f.cdp.breakpointId]); await flush();
    const old = f.debug.snapshot();
    try {
      f.navigate();
      expect(f.debug.snapshot().pause_id).toBeUndefined();
      // 刷新后先到的新 scriptParsed 不能被 frameNavigated 清掉：仍能按 script 身份读取源码。
      f.cdp.emit('Debugger.scriptParsed', f.cdp.script);
      f.cdp.pause('exception'); await flush();
      const fresh = f.debug.snapshot();
      expect((await command(f.debug, 'source', { pause: fresh.pause_id, call_frame: fresh.frames![0].ref })).ok).toBe(true);
      // 旧文档上下文清空旧 script 与解析位置，但保留同一 CDP 断点 ID，不重复安装。
      f.cdp.emit('Runtime.executionContextsCleared');
      expect(f.debug.snapshot().pause_id).toBeUndefined();
      expect(f.debug.snapshot().breakpoint).toMatchObject({ status: 'pending', requested_line: 2 });
      expect(f.debug.snapshot().breakpoint?.resolved_line).toBeUndefined();
      expect((await command(f.debug, 'source', { pause: old.pause_id, call_frame: old.frames![0].ref })).error?.code).toBe('DEBUG_REFERENCE');
      f.cdp.emit('Debugger.scriptParsed', f.cdp.script);
      f.cdp.resolveBreakpoint(1);
      expect(f.debug.snapshot().breakpoint).toMatchObject({ status: 'resolved', resolved_line: 1 });
      f.cdp.pause('other', undefined, [f.cdp.breakpointId]); await flush();
      expect(f.debug.snapshot().breakpoint).toMatchObject({ hit_breakpoint_id: f.cdp.breakpointId, actual_line: 1 });
      expect(f.cdp.breakpointCalls).toHaveLength(1);
    } finally { await f.debug.disable(); }
  });

  it('disable 先移除断点再 resume/disable；移除失败仍尝试 disable 并如实标记清理不完整', async () => {
    const f = fixture();
    await f.debug.enable('uncaught', 'http://example.test/app.js:2');
    f.cdp.pause('other', undefined, [f.cdp.breakpointId]);
    await f.debug.disable();
    const methods = f.cdp.calls.map(call => call.method);
    expect(methods.filter(method => ['Debugger.removeBreakpoint', 'Debugger.resume', 'Debugger.disable'].includes(method)))
      .toEqual(['Debugger.removeBreakpoint', 'Debugger.resume', 'Debugger.disable']);
    expect(f.cdp.removedBreakpoints).toEqual([f.cdp.breakpointId]);

    const g = fixture();
    await g.debug.enable('uncaught', 'http://example.test/app.js:2');
    g.cdp.hook = method => method === 'Debugger.removeBreakpoint' ? Promise.reject(new Error('synthetic remove failure')) : undefined;
    try {
      const disabled = await command(g.debug, 'disable');
      expect(disabled.data).toMatchObject({ cleanup_complete: false });
      expect(g.debug.enabled()).toBe(false); expect(g.cdp.listeners()).toBe(0);
    } finally { g.cdp.hook = undefined; }
  });

  it('移除与 Debugger.disable 均失败时保留 owner 阻塞普通动作，stop 时回收', async () => {
    const f = fixture();
    await f.debug.enable('uncaught', 'http://example.test/app.js:2');
    f.cdp.hook = method => ['Debugger.removeBreakpoint', 'Debugger.disable'].includes(method) ? Promise.reject(new Error('synthetic cleanup failure')) : undefined;
    try {
      expect(await f.debug.disable()).toBe(false);
      expect(f.debug.enabled()).toBe(true);
      expect(f.debug.blocksOrdinaryActions()).toBe(true);
      expect((await command(f.debug, 'enable')).error?.code).toBe('BUSY');
      expect(f.debug.snapshot().control_error).toContain('session stop');
    } finally { f.cdp.hook = undefined; }
    await f.debug.disable(true);
    expect(f.debug.enabled()).toBe(false); expect(f.cdp.listeners()).toBe(0);
  });

  it('移除卡在 3s 清理预算内失败后仍继续 resume/disable 并如实记 cleanup', async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.debug.enable('uncaught', 'http://example.test/app.js:2');
    f.cdp.removeHangs = true;
    try {
      const disabled = command(f.debug, 'disable');
      await vi.advanceTimersByTimeAsync(2999);
      expect(f.cdp.calls.some(call => call.method === 'Debugger.resume')).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const result = await disabled;
      expect(result.data).toMatchObject({ cleanup_complete: false });
      const methods = f.cdp.calls.map(call => call.method);
      expect(methods).toContain('Debugger.resume'); expect(methods).toContain('Debugger.disable');
      expect(f.debug.enabled()).toBe(false); expect(f.cdp.listeners()).toBe(0);
      expect(f.events.some(event => event.op === 'cleanup' && (event.data as any).method === 'Debugger.removeBreakpoint')).toBe(true);
    } finally { f.cdp.removeHangs = false; vi.useRealTimers(); }
  });

  it.each(['WebSocket is not open: readyState 2 (CLOSING)', 'CDP error: Session detached'])(
    '没有 close 事件时错误文字 %s 不能证明 Debugger 已解除', async message => {
      const f = fixture();
      await f.debug.enable('uncaught', 'http://example.test/app.js:2');
      f.cdp.hook = method => ['Debugger.removeBreakpoint', 'Debugger.resume', 'Debugger.disable'].includes(method)
        ? Promise.reject(new Error(message)) : undefined;
      try {
        expect(await f.debug.disable()).toBe(false);
        expect(f.debug.enabled()).toBe(true);
        expect(f.debug.blocksOrdinaryActions()).toBe(true);
        expect(f.debug.snapshot().control_error).toContain('session stop');
        expect((await command(f.debug, 'enable')).error?.code).toBe('BUSY');
        expect(await f.debug.disable()).toBe(false);
        expect(f.debug.enabled()).toBe(true);
      } finally { f.cdp.hook = undefined; }
      await f.debug.disable(true);
      expect(f.debug.enabled()).toBe(false); expect(f.cdp.listeners()).toBe(0);
    });

  it('安装晚回包在 target 变化后拒绝并清理，不进入 armed', async () => {
    const f = fixture();
    let ack!: (value: any) => void;
    f.cdp.hook = method => method === 'Debugger.setBreakpointByUrl' ? new Promise(resolve => { ack = resolve; }) : undefined;
    const enabling = command(f.debug, 'enable', { breakpoint: 'http://example.test/app.js:2' });
    await flush();
    expect(f.debug.snapshot().state).toBe('arming');
    f.switchTarget(); f.cdp.hook = undefined; ack({ breakpointId: 'bp-late', locations: [] });
    expect((await enabling).error?.code).toBe('DEBUG_TARGET_CHANGED');
    expect(f.debug.enabled()).toBe(false);
    expect(f.debug.snapshot().state).toBe('disabled');
    expect(f.cdp.listeners()).toBe(0);
  });
});

it.each([
  { cleanupFailed: true, sourceClosed: false },
  { cleanupFailed: true, sourceClosed: true },
  { cleanupFailed: false, sourceClosed: true },
])('daemon 输入释放失败=$cleanupFailed、source关闭=$sourceClosed：普通动作门禁与 stop 回收', async ({ cleanupFailed, sourceClosed }) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'debug-owner-')), previous = process.env.E2ET_HOME;
  process.env.E2ET_HOME = home;
  const sessionId = 's_debug_cleanup', socket = resolveSocketPath(sessionId), profile = path.join(home, 'owned-profile');
  fs.mkdirSync(profile);
  const closed = vi.fn(), release = vi.fn(async () => { throw new Error('synthetic keyUp failure'); });
  class DaemonCdp extends DebugCdp {
    closeCalled = false;
    constructor(private readonly url: string) { super(); }
    override async send(method: string, params: any = {}): Promise<any> {
      if (/^(Page.enable|Page.addScriptToEvaluateOnNewDocument|Network.enable|Runtime.enable|Log.enable|Target.setAutoAttach|Target.setDiscoverTargets|Accessibility.enable|DOM.scrollIntoViewIfNeeded|Runtime.releaseObjectGroup)$/.test(method)) return {};
      if (method === 'Runtime.evaluate') return { result: { type: 'undefined' } };
      if (method === 'Accessibility.getFullAXTree') return { nodes: [{ nodeId: 'load', role: { value: 'button' }, name: { value: 'load' }, backendDOMNodeId: 1, ignored: false }] };
      if (method === 'DOM.resolveNode') return { object: { objectId: 'load-node' } };
      if (method === 'Runtime.callFunctionOn') return { result: params.returnByValue === false ? { type: 'function', objectId: 'visibility' }
        : { value: String(params.functionDeclaration).includes('return this(element)') ? { connected: true, visible: true } : null } };
      if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (method === 'DOM.querySelectorAll') return { nodeIds: [1] };
      if (method === 'DOM.describeNode') return { node: { backendNodeId: 1, nodeName: 'BUTTON' } };
      if (method === 'DOM.getContentQuads') return { quads: [[10, 10, 20, 10, 20, 20, 10, 20]] };
      if (method === 'Page.getLayoutMetrics') return { cssVisualViewport: { pageX: 0, pageY: 0 } };
      if (method === 'DOM.getNodeForLocation') return { backendNodeId: 1 };
      if (method === 'Input.dispatchMouseEvent') { this.calls.push({ method, params }); return {}; }
      return super.send(method, params);
    }
    async evaluate(expression: string): Promise<any> {
      if (expression.includes('window.innerWidth')) return { width: 1280, height: 720, deviceScaleFactor: 1 };
      if (expression.includes('document.title')) return { url: this.url, title: 'load' };
      if (expression.includes('location.href')) return this.url;
      if (expression.includes('readyState')) return 'complete';
      if (expression.includes("querySelectorAll('iframe')")) return [];
      return 0;
    }
    close(): void { this.closeCalled = true; closed(); this.emit('close'); }
  }
  const cdp = new DaemonCdp('http://example.test/source'), popup = new DaemonCdp('http://example.test/popup');
  const ownerEvents = new DebugCdp();
  const owner = { send: vi.fn(async (method: string) => method === 'Target.getTargets' ? { targetInfos: [] } : {}),
    addEventListener: ownerEvents.on.bind(ownerEvents), onClose: () => () => {}, close: vi.fn() };
  const connect = vi.spyOn(CdpSession, 'connect').mockResolvedValue(popup as unknown as CdpSession);
  const ready = vi.spyOn(PageContext.prototype, 'markReady'), switched = vi.spyOn(PageContext.prototype, 'setActivePageWs');
  const done = runDaemon(sessionId, { env: 'pre', socketPath: socket, exitOnStop: false,
    browserBootstrap: async () => ({ tabId: 'tab', session: cdp as unknown as CdpSession, endpoint: 'http://127.0.0.1:0',
      browserSource: 'managed', authSource: 'imported', browserContextId: 'owned-context', browserUserDataDir: profile, owner: owner as unknown as CdpLowSession }) });
  void done.catch(() => {});
  let client: DaemonClient | undefined;
  try {
    await vi.waitFor(async () => { expect(await DaemonClient.ping(socket, 100)).toBe(true); }, { timeout: 3000, interval: 20 });
    client = await DaemonClient.connect(socket);
    await client.request('page.press', { key: 'Escape', intent: '正常会话按键' });
    await client.request('page.click', { target: 'css=#load', intent: '正常会话点击' });
    expect(cdp.calls.filter(call => call.method.startsWith('Input.'))).toHaveLength(4);
    ownerEvents.emit('Target.attachedToTarget', { targetInfo: { targetId: 'popup', type: 'page', openerId: 'tab', browserContextId: 'owned-context' }, sessionId: 'popup-child', waitingForDebugger: true });
    await vi.waitFor(() => { expect(ready).toHaveBeenCalledWith('popup'); });
    expect(connect).toHaveBeenCalledWith('popup', 'http://127.0.0.1:0');
    await client.request('page.console');
    await client.request('debug.enable');
    const sourceSend = vi.spyOn(cdp, 'send'), sourceCalls = sourceSend.mock.calls.length;
    expect(await client.request('page.console')).toMatchObject({ cached: true });
    expect(sourceSend).toHaveBeenCalledTimes(sourceCalls);
    if (cleanupFailed) cdp.hook = method => method === 'Input.dispatchKeyEvent' ? (async () => {
      requestContext.getStore()!.inputCleanups.set(cdp, new Map([['pressed', release]]));
      throw new Error('synthetic down ACK failure');
    })() : undefined;
    await client.request('debug.trigger', { action: 'press', key: 'Escape', intent: '首次输入' });
    await vi.waitFor(async () => {
      const operation = (await client!.request('debug.state') as any).operation;
      expect(operation).toMatchObject(cleanupFailed ? { input_cleanup_complete: false } : { status: 'dispatched' });
    });
    cdp.hook = undefined;
    if (sourceClosed) {
      cdp.close();
      await vi.waitFor(async () => { expect(await client!.request('debug.state')).toMatchObject({ state: 'closed' }); });
      expect(switched).toHaveBeenLastCalledWith('popup');
      expect(await client.request('debug.state')).not.toHaveProperty('target_id');
      expect(popup.closeCalled).toBe(false);
    }
    for (let i = 0; i < 2; i++) expect.soft(await client.request('debug.disable')).toMatchObject({ cleanup_complete: !cleanupFailed });
    const active = sourceClosed ? popup : cdp, activeSend = vi.spyOn(active, 'send');
    const inputs = active.calls.filter(call => call.method.startsWith('Input.')).length;
    if (cleanupFailed) {
      expect(await client.request('debug.state')).toMatchObject({ complete: false, operation: { input_cleanup_complete: false } });
      await expect.soft(client.request('debug.enable')).rejects.toMatchObject({ code: 'BUSY' });
      const calls = activeSend.mock.calls.length;
      const requests: Array<[string, Record<string, unknown>]> = [
        ['page.state', {}], ['page.press', { key: 'Escape', intent: '禁止普通输入' }],
        ['page.click', { target: 'css=#load', intent: '禁止普通点击' }], ['assert.visible', { target: 'css=#load' }],
        ['capture.element', { target: 'css=#load', as: 'load' }], ['mock.clear', {}],
      ];
      for (const [method, params] of requests) {
        const response = await client.request(method, params).then(data => ({ ok: true, data }), error => ({ ok: false, error }));
        expect.soft(response, method).toMatchObject({ ok: false, error: { code: 'DEBUG_ACTIVE' } });
      }
      expect.soft(active.calls.filter(call => call.method.startsWith('Input.'))).toHaveLength(inputs);
      expect.soft(await client.request('page.console')).toMatchObject({ cached: true });
      expect.soft(activeSend).toHaveBeenCalledTimes(calls);
    } else {
      await client.request('page.press', { key: 'Escape', intent: '正常 source 关闭后按键' });
      await client.request('page.click', { target: 'css=#load', intent: '正常 source 关闭后点击' });
      expect(active.calls.filter(call => call.method.startsWith('Input.'))).toHaveLength(inputs + 4);
    }
    const result = cleanupFailed ? 'aborted' : 'blocked';
    expect.soft(await client.request('stop')).toMatchObject({ result });
    await done;
    expect(readMeta(sessionId)?.session_end?.result).toBe(result);
    expect(release).toHaveBeenCalledTimes(cleanupFailed ? 1 : 0);
    expect(popup.closeCalled).toBe(true);
    expect(closed).toHaveBeenCalled(); expect(owner.close).toHaveBeenCalled();
    expect(owner.send).toHaveBeenCalledWith('Target.disposeBrowserContext', { browserContextId: 'owned-context' });
    expect(fs.existsSync(profile)).toBe(false); expect(fs.existsSync(socket)).toBe(false);
  } finally {
    cdp.hook = undefined;
    client ??= await DaemonClient.connect(socket).catch(() => undefined);
    await client?.request('stop').catch(() => {}); client?.close();
    await done.catch(() => {});
    connect.mockRestore(); ready.mockRestore(); switched.mockRestore();
    if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
}, 15000);
