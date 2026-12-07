import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { traceDir } from './session-meta.js';
import type { CdpSession } from '../browser/daemon-client.js';
import { DebugError, remoteValue, readDebugProperties, debugSourceWindow, safeDebugText, TOOL_SOURCE_URL, OBSERVER_SOURCE_URL, type DebugFrame, type DebugPaused, type DebugScript, type RemoteObject } from '../browser/debugger.js';
import { DebugOperation, DEBUG_LIFETIME_MS, parseDebugTrigger } from './debug-trigger.js';
import type { PageContext } from './page-context.js';
import type { DaemonRequest, DaemonResponse } from './protocol.js';
import { requestContext } from '../request-context.js';

interface Binding {
  cdp: CdpSession;
  targetId: string;
  mainFrameId: string;
  scripts: Map<string, DebugScript>;
  offs: Array<() => void>;
}
interface Pause {
  id: string;
  epoch: number;
  reason: string;
  frames: Map<string, DebugFrame>;
  objects: Map<string, RemoteObject>;
  refs: Map<string, string>;
  exception?: RemoteObject;
  timer?: NodeJS.Timeout;
  evidenceId?: string;
  truncated: boolean;
}
interface DebugSessionDeps {
  sessionId: string;
  page: PageContext;
  browserSource: string;
  actionActive: () => boolean;
  trace: (event: Record<string, unknown>) => void;
}

/** 一个自有主文档的调试 owner；不执行正常测试动作、断言或自动截图。 */
export class DebugSession {
  private state: 'disabled' | 'arming' | 'armed' | 'paused' | 'closed' = 'disabled';
  private version = 0;
  private debugged = false;
  private binding?: Binding;
  private pause?: Pause;
  private operation?: DebugOperation;
  private evidenceId?: string;
  private cleanup?: Promise<boolean>;
  private controlUnknown = false;
  private resuming = false;
  private evidenceError?: string;
  private readonly releases = new Set<Promise<void>>();
  private resumeTicket?: { pause: Pause | undefined; resolve: () => void };
  private readonly waiters = new Set<() => void>();

  constructor(private readonly deps: DebugSessionDeps) {}
  enabled(): boolean { return this.binding !== undefined; }
  blocksOrdinaryActions(): boolean { return this.enabled() || this.operation?.snapshot().input_cleanup_complete === false; }
  hasDebugged(): boolean { return this.debugged; }

  snapshot() {
    const binding = this.binding, pause = this.pause, operation = this.operation?.snapshot();
    const inputCleanupFailed = operation?.input_cleanup_complete === false;
    const frames = pause ? [...pause.frames].map(([ref, frame]) => {
      const name = safeDebugText(frame.functionName), url = safeDebugText(binding?.scripts.get(frame.location.scriptId)?.url ?? frame.url);
      return { ref, function_name: name.text, url: url.text, line: frame.location.lineNumber, column: frame.location.columnNumber ?? 0,
        redacted: name.redacted || url.redacted, truncated: name.truncated || url.truncated };
    }) : undefined;
    const exception = pause?.exception ? this.project(pause, pause.exception) : undefined;
    return {
      state: this.state, state_version: this.version, session_id: this.deps.sessionId,
      trace_jsonl: path.join(traceDir(this.deps.sessionId), 'trace.jsonl'),
      ...(binding ? { target_id: binding.targetId, document_epoch: this.deps.page.documentEpoch() } : {}),
      ...(this.mode ? { exceptions: this.mode } : {}),
      ...(pause ? { pause_id: pause.id, reason: pause.reason, frames, ...(exception ? { exception } : {}) } : {}),
      ...(operation ? { operation } : {}),
      ...(this.evidenceId ? { evidence_id: this.evidenceId } : {}),
      ...(inputCleanupFailed || this.controlUnknown ? { control_error: inputCleanupFailed ? '输入释放失败，必须执行 session stop 回收当前会话' : '恢复未确认，禁止新的触发；请 disable 后检查现场' } : {}),
      ...(this.evidenceError ? { evidence_error: { code: 'DEBUG_EVIDENCE_WRITE', message: this.evidenceError } } : {}),
      complete: !this.evidenceError && !this.controlUnknown && !inputCleanupFailed && (!pause || !pause.truncated)
        && !frames?.some(frame => frame.redacted || frame.truncated) && exception?.redacted !== true && exception?.truncated !== true,
    };
  }

  async handle(req: DaemonRequest): Promise<DaemonResponse> {
    const params = req.params ?? {};
    const required = (key: string): string => {
      if (typeof params[key] !== 'string' || !String(params[key]).trim()) throw new DebugError('USAGE', `缺 ${key}`);
      return String(params[key]);
    };
    try {
      let data: unknown;
      switch (req.method) {
        case 'debug.enable': data = await this.enable(params.exceptions ?? 'uncaught'); break;
        case 'debug.trigger': data = this.trigger(params); break;
        case 'debug.state': data = await this.waitState(params.after); break;
        case 'debug.scopes': data = await this.scopes(required('pause'), required('call_frame')); break;
        case 'debug.object': data = await this.object(required('pause'), required('ref')); break;
        case 'debug.source': data = await this.source(required('pause'), required('call_frame')); break;
        case 'debug.resume': data = await this.resume(required('pause')); break;
        case 'debug.disable': { const complete = await this.disable(); data = { ...this.snapshot(), cleanup_complete: complete }; break; }
        default: throw new DebugError('UNKNOWN_METHOD', '未知调试方法');
      }
      if (this.evidenceError && req.method !== 'debug.state' && req.method !== 'debug.disable') throw new DebugError('DEBUG_EVIDENCE_WRITE', this.evidenceError);
      return { id: req.id, ok: true, data };
    } catch (error) {
      return { id: req.id, ok: false, error: { code: error instanceof DebugError ? error.code : 'DEBUG_ERROR', message: safeDebugText((error as Error).message).text } };
    }
  }

  private mode?: 'uncaught' | 'all';
  async enable(mode: unknown = 'uncaught') {
    if (mode !== 'uncaught' && mode !== 'all') throw new DebugError('USAGE', 'exceptions 只接受 uncaught|all');
    if (this.operation?.snapshot().input_cleanup_complete === false) throw new DebugError('BUSY', '输入释放失败，必须执行 session stop 回收当前会话');
    if (this.cleanup || this.state === 'arming' || this.resumeTicket || this.resuming) throw new DebugError('BUSY', '调试状态正在切换');
    if (this.binding) {
      this.requireBinding();
      if (this.mode === mode) return this.snapshot();
      if (this.pause || this.operation?.busy()) throw new DebugError('BUSY', '暂停或操作进行中，不能修改异常范围');
      const binding = this.binding;
      this.state = 'arming'; this.changed();
      try {
        await binding.cdp.send('Debugger.setPauseOnExceptions', { state: mode }); this.requireSameBinding(binding);
        this.mode = mode; if (!this.pause) this.state = 'armed';
        this.fact('enable', { exceptions: mode }, true); this.changed();
        return this.snapshot();
      } catch (error) { await this.disable(); throw error; }
    }
    const { cdp, targetId } = this.deps.page.currentPage();
    if (!cdp) throw new DebugError('NOT_READY', '当前页面未就绪');
    if (!['managed', 'chrome-profile'].includes(this.deps.browserSource) || targetId !== this.deps.page.sourceId()) throw new DebugError('DEBUG_UNSUPPORTED_TARGET', '首版只支持自有 managed/chrome-profile 浏览器绑定的主页面');
    if (this.deps.actionActive()) throw new DebugError('BUSY', '普通 action 执行中');
    const binding: Binding = { cdp, targetId, mainFrameId: '', scripts: new Map(), offs: [] };
    this.binding = binding; this.state = 'arming'; this.changed();
    binding.offs.push(cdp.on('Debugger.scriptParsed', (script: DebugScript) => { if (this.binding === binding) binding.scripts.set(script.scriptId, script); }));
    binding.offs.push(cdp.on('Debugger.paused', (event: DebugPaused) => { if (this.binding === binding) this.onPaused(event); }));
    binding.offs.push(cdp.on('Debugger.resumed', () => {
      if (this.binding !== binding) return;
      if (this.resumeTicket) this.resumeTicket.resolve();
      else this.invalidatePause();
      this.fact('resumed', {}); this.changed();
    }));
    binding.offs.push(cdp.on('Page.frameNavigated', (event: { frame?: { id: string; parentId?: string } }) => {
      if (this.binding !== binding || event.frame?.parentId !== undefined) return;
      binding.mainFrameId = event.frame?.id ?? binding.mainFrameId;
      this.invalidatePause(); this.changed();
    }));
    binding.offs.push(cdp.on('Runtime.executionContextsCleared', () => { if (this.binding === binding) { this.invalidatePause(); this.changed(); } }));
    binding.offs.push(cdp.onClose(() => { if (this.binding === binding) void this.disable(true); }));
    try {
      const tree = await cdp.send<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree');
      this.requireSameBinding(binding); binding.mainFrameId = tree.frameTree.frame.id;
      await cdp.send('Debugger.enable'); this.requireSameBinding(binding);
      await cdp.send('Debugger.setBlackboxPatterns', { patterns: ['^e2et://tools/'] }); this.requireSameBinding(binding);
      await cdp.send('Debugger.setPauseOnExceptions', { state: mode }); this.requireSameBinding(binding);
      this.mode = mode; this.debugged = true;
      if (!this.pause) this.state = 'armed';
      this.fact('enable', { exceptions: mode }, true); this.changed();
      return this.snapshot();
    } catch (error) {
      this.fact('enable', { failure: safeDebugText((error as Error).message).text }, false);
      await this.disable(); throw error;
    }
  }

  private trigger(params: Record<string, unknown>) {
    const input = parseDebugTrigger(params), binding = this.requireBinding();
    if (this.operation?.snapshot().input_cleanup_complete === false) throw new DebugError('BUSY', '输入释放失败，必须执行 session stop 回收当前会话');
    if (this.state !== 'armed' || this.controlUnknown || this.resumeTicket || this.resuming || this.operation?.busy() || this.cleanup || this.deps.actionActive()) throw new DebugError('BUSY', '已有调试操作、输入清理或页面暂停，先读取 state/resume');
    const operation = new DebugOperation(() => { if (this.operation === operation) { this.fact('trigger_result', { operation: operation.snapshot() }); this.changed(); } }, () => {
      if (this.operation === operation) { this.fact('timeout', { reason: 'operation_deadline' }); void this.disable(); }
    }, () => this.pause !== undefined || this.cleanup !== undefined);
    this.operation = operation;
    this.fact('trigger', { ...input, operation: this.operation.snapshot() }); this.changed();
    this.operation.start(input, binding.cdp, (target, cdp) => this.deps.page.resolveTargetInfo(target, cdp), () => this.requireSameBinding(binding));
    return this.snapshot();
  }

  private async waitState(after: unknown) {
    if (after !== undefined && (!Number.isSafeInteger(after) || Number(after) < 0)) throw new DebugError('USAGE', 'after 必须是非负整数 state_version');
    if (after === undefined || after !== this.version) return this.snapshot();
    this.fact('state_wait_started', { after });
    const signal = requestContext.getStore()?.signal;
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: unknown) => {
        clearTimeout(timer); this.waiters.delete(wake); signal?.removeEventListener('abort', abort);
        error ? reject(error) : resolve();
      };
      const wake = () => finish(), abort = () => finish(signal!.reason);
      const timer = setTimeout(wake, 10_000);
      this.waiters.add(wake);
      if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
    });
    return this.snapshot();
  }

  private onPaused(event: DebugPaused): void {
    this.debugged = true;
    if (this.cleanup) { this.fact('cleanup_pause', { reason: event.reason }); return; }
    const binding = this.binding!, frame = event.callFrames[0], script = frame && binding.scripts.get(frame.location.scriptId);
    const unsupported = !['exception', 'promiseRejection'].includes(event.reason) ? 'DEBUG_PAUSE_REASON'
      : script?.url === TOOL_SOURCE_URL || script?.url === OBSERVER_SOURCE_URL ? 'DEBUG_TOOL_SCRIPT'
      : !script?.executionContextAuxData?.frameId ? 'DEBUG_SOURCE_UNKNOWN'
      : script.executionContextAuxData.frameId !== binding.mainFrameId ? 'DEBUG_UNSUPPORTED_FRAME' : undefined;
    if (unsupported) {
      this.fact('ignored_pause', { reason: event.reason, code: unsupported });
      void this.resumeBound(binding).catch(error => { this.fact('cleanup', { failure: safeDebugText(error.message).text }); void this.disable(); });
      return;
    }
    this.invalidatePause();
    const pause: Pause = { id: 'p_' + randomUUID(), epoch: this.deps.page.documentEpoch(), reason: event.reason,
      frames: new Map(event.callFrames.slice(0, 32).map(frame => ['f_' + randomUUID(), frame])), objects: new Map(), refs: new Map(), exception: event.data, truncated: event.callFrames.length > 32 };
    this.pause = pause; this.state = 'paused';
    this.controlUnknown = false;
    pause.timer = setTimeout(() => { if (this.pause === pause) { this.fact('timeout', { reason: 'pause_deadline' }); void this.disable(); } }, DEBUG_LIFETIME_MS);
    pause.timer.unref?.();
    pause.evidenceId = this.fact('paused', { ...this.snapshot(), ...(this.operation?.running() ? { during_operation: this.operation.id } : {}) });
    this.changed();
  }

  private project(pause: Pause, object: RemoteObject, key?: string) {
    return remoteValue(object, value => {
      this.requirePause(pause.id);
      let ref = pause.refs.get(value.objectId!);
      if (!ref) { ref = 'o_' + randomUUID(); pause.refs.set(value.objectId!, ref); pause.objects.set(ref, value); }
      return ref;
    }, key);
  }

  private async scopes(pauseId: string, frameRef: string) {
    const pause = this.requirePause(pauseId), binding = this.requireBinding(), frame = this.requireFrame(pause, frameRef);
    const scopes = [];
    for (const scope of frame.scopeChain) {
      const object = this.project(pause, scope.object);
      const properties = ['global', 'script'].includes(scope.type) ? undefined
        : await readDebugProperties(binding.cdp, scope.object, object => this.projectRef(pause, object));
      this.requirePause(pauseId);
      const name = scope.name ? safeDebugText(scope.name) : undefined;
      const redacted = object.redacted === true || name?.redacted === true || properties?.redacted === true;
      const truncated = object.truncated === true || name?.truncated === true || properties?.truncated === true;
      scopes.push({ scope_type: scope.type, ...(name ? { name: name.text } : {}), object, ...(properties ?? {}),
        redacted, truncated, complete: properties?.complete !== false && !redacted && !truncated });
    }
    const thisValue = this.project(pause, frame.this);
    const data = { pause_id: pauseId, call_frame: frameRef, scopes, this: thisValue,
      complete: scopes.every(scope => scope.complete) && thisValue.redacted !== true && thisValue.truncated !== true };
    return { ...data, evidence_id: this.fact('scopes', data) };
  }

  private projectRef(pause: Pause, object: RemoteObject): string { return String(this.project(pause, object).ref); }
  private async object(pauseId: string, ref: string) {
    const pause = this.requirePause(pauseId), object = pause.objects.get(ref);
    if (!object) throw new DebugError('DEBUG_REFERENCE', '对象引用不属于当前 session/target/document/pause');
    const data = await readDebugProperties(this.requireBinding().cdp, object, object => this.projectRef(pause, object));
    this.requirePause(pauseId);
    return { ...data, pause_id: pauseId, ref, evidence_id: this.fact('object', { ...data, ref }) };
  }

  private async source(pauseId: string, frameRef: string) {
    const pause = this.requirePause(pauseId), binding = this.requireBinding(), frame = this.requireFrame(pause, frameRef);
    const script = binding.scripts.get(frame.location.scriptId);
    if (!script) throw new DebugError('DEBUG_SOURCE_MISSING', '当前暂停缺 scriptParsed 身份');
    const { scriptSource } = await binding.cdp.send<{ scriptSource: string }>('Debugger.getScriptSource', { scriptId: script.scriptId });
    this.requirePause(pauseId);
    const data = debugSourceWindow(scriptSource, script, frame.location);
    return { ...data, pause_id: pauseId, call_frame: frameRef, evidence_id: this.fact('source', data) };
  }

  private requireFrame(pause: Pause, ref: string): DebugFrame {
    const frame = pause.frames.get(ref);
    if (!frame) throw new DebugError('DEBUG_REFERENCE', '栈帧引用不属于当前 session/target/document/pause');
    return frame;
  }
  private requireBinding(): Binding {
    if (!this.binding) throw new DebugError('DEBUG_DISABLED', '调试未启用');
    this.requireSameBinding(this.binding); return this.binding;
  }
  private requireSameBinding(binding: Binding): void {
    const current = this.deps.page.currentPage();
    if (this.binding !== binding || current.cdp !== binding.cdp || current.targetId !== binding.targetId) throw new DebugError('DEBUG_TARGET_CHANGED', '绑定页面已变化，拒绝使用旧调试状态');
  }
  private requirePause(id: string): Pause {
    this.requireBinding();
    if (!this.pause || this.pause.id !== id || this.pause.epoch !== this.deps.page.documentEpoch()) throw new DebugError('DEBUG_REFERENCE', '暂停引用已失效或属于其他会话');
    return this.pause;
  }
  private invalidatePause(): void {
    const cdp = this.binding?.cdp;
    for (const objectId of new Set([...(this.pause?.objects.values() ?? [])].map(object => object.objectId).filter((id): id is string => !!id))) {
      if (!cdp) break;
      const release = cdp.send('Runtime.releaseObject', { objectId }, Date.now() + 1000).then(() => {}, error => {
        this.fact('object_release', { failure: safeDebugText(error.message).text });
      }).finally(() => { this.releases.delete(release); });
      this.releases.add(release);
    }
    if (this.pause?.timer) clearTimeout(this.pause.timer);
    this.pause?.objects.clear(); this.pause?.refs.clear(); this.pause?.frames.clear(); this.pause = undefined;
    if (this.state === 'paused') this.state = 'armed';
  }

  async resume(pauseId: string) {
    const pause = this.requirePause(pauseId), binding = this.requireBinding();
    if (this.resumeTicket || this.cleanup || this.resuming) throw new DebugError('BUSY', '恢复或清理正在执行');
    this.resuming = true;
    this.invalidatePause(); this.changed();
    try {
      await this.resumeBound(binding, pause);
      await Promise.all([...this.releases]);
      this.fact('resume', { pause_id: pauseId });
      if (!this.operation?.running()) await this.operation?.release();
      return this.snapshot();
    } catch (error) { this.controlUnknown = true; throw error; }
    finally { this.resuming = false; this.changed(); }
  }

  private async resumeBound(binding: Binding, pause?: Pause): Promise<void> {
    if (this.resumeTicket) throw new DebugError('BUSY', '恢复正在执行');
    let timer: NodeJS.Timeout | undefined;
    const resumed = new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new DebugError('DEBUG_RESUME_UNKNOWN', '未确认 resumed 事件，禁止自动重复输入')), 30_000);
      this.resumeTicket = { pause, resolve };
    });
    try {
      await Promise.all([binding.cdp.send('Debugger.resume'), resumed]);
    } finally { if (timer) clearTimeout(timer); this.resumeTicket = undefined; this.changed(); }
  }

  async disable(closed = false): Promise<boolean> {
    if (this.cleanup) return this.cleanup;
    const binding = this.binding;
    if (!binding) return this.operation?.snapshot().input_cleanup_complete !== false;
    this.cleanup = (async () => {
      let ok = true;
      await this.operation?.cancel();
      this.invalidatePause(); this.resumeTicket?.resolve();
      if (!closed) {
        for (const [method, params] of [['Debugger.resume', {}], ['Debugger.disable', {}]] as const) {
          try { await binding.cdp.send(method, params, Date.now() + 3000); }
          catch (error) { if (method !== 'Debugger.resume' || !/not paused|Can only perform operation while paused/i.test((error as Error).message)) { ok = false; this.fact('cleanup', { method, failure: safeDebugText((error as Error).message).text }); } }
        }
      }
      if (this.operation && !await this.operation.release()) ok = false;
      await Promise.all([...this.releases]);
      for (const off of binding.offs.splice(0)) off();
      this.fact('disable', { cleanup_complete: ok });
      // 输入清理失败仍占用页面，普通动作必须等 session stop 回收。
      if (closed || this.operation?.snapshot().input_cleanup_complete !== false) this.binding = undefined;
      this.mode = undefined; this.controlUnknown = false; this.state = closed ? 'closed' : 'disabled'; this.changed();
      return ok && !this.evidenceError;
    })();
    try { return await this.cleanup; } finally { this.cleanup = undefined; }
  }

  private changed(): void { this.version++; for (const wake of [...this.waiters]) wake(); }
  private fact(op: string, data: unknown, success?: boolean): string {
    const id = 'd_' + randomUUID();
    try {
      this.deps.trace({ t: 'debug', id, ts: Date.now(), session_id: this.deps.sessionId, op,
        ...(this.binding ? { target_id: this.binding.targetId, document_epoch: this.deps.page.documentEpoch() } : {}),
        ...(this.pause ? { pause_id: this.pause.id } : {}), ...(success !== undefined ? { result: { ok: success } } : {}), data });
      this.evidenceId = id;
    } catch (error) {
      this.evidenceId = undefined; this.evidenceError = safeDebugText((error as Error).message).text;
      if (this.binding && !this.cleanup) queueMicrotask(() => { void this.disable(); });
      return '';
    }
    return id;
  }
}
