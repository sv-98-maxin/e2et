import { afterEach, describe, expect, it, vi } from 'vitest';
import { runTest } from '../runner.js';
import { executeChecks, type AssertionResult } from '../checks.js';
import { createValueContext } from '../value.js';
import { RequestTracker } from '../request-tracker.js';
import type { RequestRecord } from '../request-tracker.js';
import type { Check, IRv2 } from '../types.js';
import type { ReportData, ReportPageContext } from '../shared/report-model.js';
import { IR_SCHEMA_VERSION } from '../shared/versions.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
const group = 'task';
const owner = 'page-owner';
type Documents = { main: string; child?: string; sibling: string };
const api: Check = { assert: { api: { path: '/accepted', nav: 1, call_index: 1 }, expect: [{ path: 'accepted', op: 'eq', value: true }] },
  report_ref: { group, check_id: 'accepted' } };
const text: Check = { assert: { text: { contains: '完成' } }, report_ref: { group, check_id: 'done' } };

async function replay(options: {
  checks?: Check[];
  duringApi?: (documents: Documents) => void;
  duringRead?: (documents: Documents) => void;
  duringScreenshot?: (documents: Documents) => void;
} = {}) {
  const documents: Documents = { main: 'first', child: 'child-first', sibling: 'sibling-first' };
  const state = { mainFrameId: 'main', currentUrl: 'https://shell.test/', currentNavId: 'n1' };
  const cdp = { send: vi.fn(async (method: string) => {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: documents.main }, childFrames: [
      { frame: { id: 'child', parentId: 'main', loaderId: documents.child } },
      { frame: { id: 'sibling', parentId: 'main', loaderId: documents.sibling } },
    ] } };
    if (method === 'Runtime.evaluate') return { result: { objectId: 'frame-owner' } };
    if (method === 'DOM.describeNode') return { node: { frameId: 'child' } };
    return {};
  }), on: vi.fn(), off: vi.fn() };
  const parent: any = { childFrames: () => [child] };
  const child: any = { name: () => 'task', url: () => 'https://child.test/task', parentFrame: () => parent, isDetached: () => false,
    frameElement: async () => ({ evaluate: async (_fn: unknown, selector?: unknown) => selector === undefined ? 'iframe[name="task"]' : true, dispose: async () => {} }) };
  const read = vi.fn(async () => { options.duringRead?.(documents); return '完成'; });
  const page: any = {
    goto: vi.fn(async () => {}), isClosed: () => false, mainFrame: () => parent,
    setDefaultTimeout: vi.fn(), setDefaultNavigationTimeout: vi.fn(),
    locator: vi.fn(() => ({ innerText: read })), frameLocator: vi.fn(() => ({ locator: () => ({ innerText: read }) })),
    screenshot: vi.fn(async () => { options.duringScreenshot?.(documents); return PNG; }),
  };
  const context: any = { newPage: async () => page, on: vi.fn(), off: vi.fn() };
  const registration = { cdp, targetId: owner, gen: 0, disposed: false, sessionClosed: false, state,
    consoleObserver: { getDefaultContext: (frameId: string) => frameId === 'main' ? 1 : undefined }, consoleChildren: new Map() };
  const record: RequestRecord = { id: 'request', url: 'https://shell.test/accepted', path: '/accepted', method: 'POST', nav: 'n1', call_index: 1,
    status: 200, body: '{"accepted":true}', responseHeaders: {}, responseHeadersRedacted: [] };
  vi.spyOn(RequestTracker.prototype, 'start').mockImplementation(async function (this: RequestTracker) {
    (this as any).registrations.set(page, registration);
    (this as any).history.push(record);
  });
  vi.spyOn(RequestTracker.prototype, 'attach').mockResolvedValue(undefined);
  vi.spyOn(RequestTracker.prototype, 'dispose').mockResolvedValue(undefined);
  vi.spyOn(RequestTracker.prototype, 'waitForComplete').mockImplementation(async () => {
    options.duringApi?.(documents);
    state.currentNavId = documents.main === 'first' ? 'n1' : 'n2';
    return record;
  });
  const checks = options.checks ?? [api, text];
  const ir: IRv2 = { schema_version: IR_SCHEMA_VERSION, name: 'report-context', env: 'default', url: 'https://shell.test/', covered_pages: [],
    provenance: { session_id: 'source', auth_source: 'imported', browser_source: 'managed', tool_version: 'test', generated_at: '2026-12-11T00:00:00Z', mocked: false },
    steps: [{ id: 'open', action: 'open', intent: '打开任务结果', trace_ref: 'a1', value: { literal: 'https://shell.test/' }, report_ref: { group }, checks }] };
  let report: ReportData | undefined;
  const checkIds = checks.map(check => check.report_ref?.check_id).filter((id): id is string => typeof id === 'string');
  const acceptance = {
    sha256: 'a'.repeat(64), frozenAt: 1,
    document: {
      schemaVersion: 1 as const,
      scenarios: [{
        id: group, goal: '任务完成', trigger: { kind: 'ui' as const, action: 'open' as const }, source: { kind: 'user' as const, text: '任务完成' }, preconditions: [],
        checks: checkIds.map(id => ({ id, role: id === 'done' || id === 'before' ? 'ui' as const : 'support' as const, expectation: id })),
      }],
    },
  };
  await runTest(ir, { context, cdpEndpoint: 'ws://unused', fixtureDir: '',
    run: { id: 'run', mode: 'replay', status: 'PASS', env: 'default', toolVersion: 'test' },
    acceptance,
    onReport: data => { report = data; } });
  expect(report).toBeDefined();
  const events = report!.cases[0]!.events!;
  return { report: report!, events, cdp, read, documents,
    assertions: events.filter(event => event.type === 'assert'), screenshot: events.find(event => event.type === 'screenshot')! };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('Replay 每条 UI check 的文档身份', () => {
  it('R4：API 等待期间自动换页，后面的正确 UI 断言只记新文档', async () => {
    const result = await replay({ duringApi: documents => { documents.main = 'second'; } });
    expect(result.report.result).toBe('PASS');
    expect(result.report.cases[0]!.verification).toMatchObject({ ui: { total: 1, passed: 1 }, support: { total: 1, passed: 1 } });
    expect(result.assertions[1]!.context).toEqual({ target_id: owner, frame_id: 'main', loader_id: 'second', nav: 'n2', stable: true });
    expect(result.assertions[0]!.context).toBeUndefined();
  });

  it('UI 实际读取期间换 loader 仍 BLOCKED，不能把新截图贴给旧实测', async () => {
    const result = await replay({ checks: [text], duringRead: documents => { documents.main = 'second'; } });
    expect(result.report.result).toBe('BLOCKED');
    expect(result.assertions[0]!.context).toMatchObject({ frame_id: 'main', loader_id: 'first', stable: false });
    expect(result.report.cases[0]!.verification!.ui.passed).toBe(0);
  });

  it('合法稳定 iframe 通过实际 DOM owner 解析身份，截图保留主/子 frame 文档', async () => {
    const result = await replay({ checks: [{ ...text, frame: [{ name: 'task' }] }] });
    expect(result.report.result).toBe('PASS');
    expect(result.assertions[0]!.context).toEqual({ target_id: owner, frame_id: 'child', loader_id: 'child-first', nav: 'n1', stable: true });
    expect(result.cdp.send).toHaveBeenCalledWith('DOM.describeNode', expect.objectContaining({ objectId: 'frame-owner' }));
    expect(result.screenshot.context).toMatchObject({ frame_id: 'main', loader_id: 'first', stable: true });
    expect(result.screenshot.contexts).toEqual([
      { target_id: owner, frame_id: 'main', loader_id: 'first', nav: 'n1', stable: true },
      { target_id: owner, frame_id: 'child', loader_id: 'child-first', nav: 'n1', stable: true },
      { target_id: owner, frame_id: 'sibling', loader_id: 'sibling-first', nav: 'n1', stable: true },
    ]);
  });

  it('子 frame 读取时换 loader，Replay 不借稳定 shell 通过', async () => {
    const result = await replay({ checks: [{ ...text, frame: [{ name: 'task' }] }], duringRead: documents => { documents.child = 'child-second'; } });
    expect(result.report.result).toBe('BLOCKED');
    expect(result.assertions[0]!.context).toMatchObject({ frame_id: 'child', loader_id: 'child-first', stable: false });
  });

  it.each(['changed', 'missing'] as const)('截图过程中子 frame 身份 %s，只阻断该子页的 UI 证据', async mode => {
    const result = await replay({ checks: [{ ...text, frame: [{ name: 'task' }] }], duringScreenshot: documents => {
      documents.child = mode === 'changed' ? 'child-second' : undefined;
    } });
    expect(result.report.result).toBe('BLOCKED');
    expect(result.screenshot.context).toMatchObject({ frame_id: 'main', stable: true });
    expect(result.screenshot.contexts!.find(context => context.frame_id === 'child')).toMatchObject({ loader_id: 'child-first', stable: false });
  });

  it('无关子 frame 换 loader 不污染主页面的稳定 UI 断言', async () => {
    const result = await replay({ checks: [text], duringScreenshot: documents => { documents.child = 'child-second'; } });
    expect(result.report.result).toBe('PASS');
    expect(result.screenshot.context).toMatchObject({ frame_id: 'main', stable: true });
    expect(result.screenshot.contexts!.find(context => context.frame_id === 'child')).toMatchObject({ stable: false });
  });

  it('API 前后的 UI 断言各自保留文档身份，不共用最后一次采样', async () => {
    const result = await replay({ checks: [{ ...text, report_ref: { group, check_id: 'before' } }, api, text], duringApi: documents => { documents.main = 'second'; } });
    expect(result.assertions[0]!.context).toEqual({ target_id: owner, frame_id: 'main', loader_id: 'first', nav: 'n1', stable: true });
    expect(result.assertions[1]!.context).toBeUndefined();
    expect(result.assertions[2]!.context).toEqual({ target_id: owner, frame_id: 'main', loader_id: 'second', nav: 'n2', stable: true });
    expect(result.report.cases[0]!.verification!.ui).toEqual({ total: 2, passed: 2 });
  });
});

describe('executeChecks 独立采样', () => {
  const context: ReportPageContext = { target_id: owner, frame_id: 'main', loader_id: 'first', nav: 'n1' };

  it('API/data/console/capture 辅助条件不采 UI context，正式 UI 前后各采一次', async () => {
    const session = { send: async (method: string) => {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: 'first', url: 'https://shell.test/' } } };
      if (method === 'Storage.getStorageKeyForFrame') return { storageKey: 'storage' };
      if (method === 'DOMStorage.getDOMStorageItems') return { entries: [['mode', 'simple']] };
      return {};
    }, on: vi.fn(), off: vi.fn(), detach: async () => {} };
    const page: any = { locator: () => ({ innerText: async () => '完成' }), isClosed: () => false,
      context: () => ({ newCDPSession: async () => session }) };
    const tracker = new RequestTracker();
    vi.spyOn(tracker, 'waitForComplete').mockResolvedValue({ url: 'https://shell.test/accepted', method: 'POST', path: '/accepted', nav: 'n1', call_index: 1, body: '{"accepted":true}' });
    vi.spyOn(tracker, 'consoleSnapshot').mockResolvedValue({ snapshot: { active: true, truncated: false, entries: [] }, complete: true });
    const readContext = vi.fn(async () => ({ ...context }));
    const checks: Check[] = [api, { assert: { data: { source: { local_storage: 'mode' }, equals: 'simple' } } },
      { assert: { console: { check: { noError: true }, scope: 'session' } } },
      { capture: { from_api: { path: '/accepted', nav: 1, call_index: 1 }, path: 'accepted', as: 'accepted', lineage: 'queried' } }, text];
    const results: AssertionResult[] = [];
    await executeChecks(page, checks, createValueContext(), tracker, 1000, results, readContext);
    expect(readContext).toHaveBeenCalledTimes(2);
    expect(results.slice(0, 4).every(result => result.pass && result.context === undefined)).toBe(true);
    expect(results[4]!.context).toEqual({ ...context, stable: true });
  });

  it.each(['before', 'after'] as const)('UI %s 身份采样失败，不丢实测，也不伪造稳定身份', async phase => {
    const page: any = { url: () => 'https://shell.test/' };
    const results: AssertionResult[] = [];
    let reads = 0;
    const readContext = vi.fn(async () => {
      if (++reads === (phase === 'before' ? 1 : 2)) throw new Error('CDP disconnected');
      return { ...context };
    });
    await executeChecks(page, [{ assert: { url: { contains: 'shell.test' } } }], createValueContext(), new RequestTracker(), 1000, results, readContext);
    expect(readContext).toHaveBeenCalledTimes(2);
    expect(results[0]).toMatchObject({ pass: true, actual: 'https://shell.test/' });
    if (phase === 'before') expect(results[0]!.context).toBeUndefined();
    else expect(results[0]!.context).toEqual({ ...context, stable: false });
  });

  it('失败 UI 仍做读后采样，后续 not_run 检查不继承身份', async () => {
    const page: any = { url: () => 'https://shell.test/' };
    const results: AssertionResult[] = [];
    const readContext = vi.fn().mockResolvedValueOnce({ ...context }).mockResolvedValueOnce({ ...context, loader_id: 'second' });
    await expect(executeChecks(page, [{ assert: { url: { contains: 'missing' } } }, text], createValueContext(), new RequestTracker(), 1000, results, readContext)).rejects.toThrow('assert.url');
    expect(readContext).toHaveBeenCalledTimes(2);
    expect(results[0]!.context).toEqual({ ...context, stable: false });
    expect(results[1]).toMatchObject({ status: 'not_run', executed: false });
    expect(results[1]!.context).toBeUndefined();
  });

  it('UI 身份采样消耗同一 checks 预算，不给实际读取续一整轮时间', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const read = vi.fn(async () => '完成');
      const page: any = { locator: () => ({ innerText: read }) };
      const readContext = vi.fn(async () => { vi.setSystemTime(100); return { ...context }; });
      await expect(executeChecks(page, [text], createValueContext(), new RequestTracker(), 100, [], readContext)).rejects.toThrow('预算耗尽');
      expect(read).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
});
