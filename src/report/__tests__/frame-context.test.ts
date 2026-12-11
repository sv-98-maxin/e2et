import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { EvidenceCommands, type EvidenceDeps } from '../../daemon/evidence-commands.js';
import { PageCommands, type PageCommandsDeps } from '../../daemon/page-commands.js';
import { appendTraceEvent, readTraceEvents } from '../../daemon/trace.js';
import { reportVerification } from '../../shared/acceptance.js';
import type { ReportPageContext } from '../../shared/report-model.js';
import { buildSourceFacts } from '../source-facts.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const group = 'task';
const owner = 'page-owner';
type Documents = { main: string; child?: string; sibling: string };

function source(options: {
  frame?: boolean;
  duringRead?: (documents: Documents) => void;
  duringScreenshot?: (documents: Documents) => void;
} = {}) {
  const documents: Documents = { main: 'main-doc', child: 'child-first', sibling: 'sibling-first' };
  const childTree = () => ({ frame: { id: 'child', parentId: 'main', loaderId: documents.child, url: 'https://child.test/task' } });
  const cdp = {
    send: vi.fn(async () => ({ frameTree: { frame: { id: 'main', loaderId: documents.main, url: 'https://shell.test/' },
      childFrames: [childTree(), { frame: { id: 'sibling', parentId: 'main', loaderId: documents.sibling } }] } })),
    evaluate: vi.fn(async () => { options.duringRead?.(documents); return '完成'; }),
  };
  const channel = { send: vi.fn(async () => ({ frameTree: childTree() })) };
  const view = { evaluate: vi.fn(async () => { options.duringRead?.(documents); return '完成'; }) };
  const page = { activeCdp: () => cdp, activeId: () => owner, sourceId: () => 'source-page' };
  const network = { getLastFinishedActionId: () => 'click', currentNav: () => 'n1' };
  const shared = {
    sessionId: 's_01020304', page, networkTrace: () => network,
    observers: () => ({ resolveActiveFrameContext: vi.fn(async () => ({ view, frameId: 'child',
      channel: { session: channel, targetId: 'child-target', frameId: 'child', oopif: true }, desc: { name: 'task' } })) }),
    lifecycleSnapshot: () => ({ stopped: false, state: 'running' }),
    trace: (event: Record<string, unknown>) => appendTraceEvent('s_01020304', event),
    values: { parseAssertValueSource: () => ({ ok: true, value: '完成' }) },
  };
  const evidence = new EvidenceCommands(shared as unknown as EvidenceDeps);
  const commands = new PageCommands({ ...shared, flow: { captureScreenshot: vi.fn(async () => {
    options.duringScreenshot?.(documents);
    return PNG;
  }) } } as unknown as PageCommandsDeps);
  return {
    documents, cdp, channel,
    async assertion() {
      const response = await evidence.handle({ id: 'assert', method: 'assert.text', params: {
        contains: '完成', group, ...(options.frame === false ? {} : { frame: 'name=task' }),
      } });
      expect(response.ok).toBe(true);
      expect(response.data).toMatchObject({ pass: true, actual: '完成' });
      return readTraceEvents(shared.sessionId).find(event => event.t === 'assert')!;
    },
    async screenshot() {
      const response = await commands.handle({ id: 'shot', method: 'page.screenshot', params: { intent: '结果画面', group } }, () => {});
      expect(response.ok).toBe(true);
      return readTraceEvents(shared.sessionId).find(event => event.t === 'screenshot')!;
    },
  };
}

function verification(assertion: Record<string, unknown>, screenshot: Record<string, unknown>) {
  const rows = [{ t: 'session', session_id: 's_01020304', env: 'default', tool_version: 'test' },
    { t: 'action', id: 'click', kind: 'click', executed: true, result: { ok: true }, group }, assertion, screenshot,
    { t: 'session_end', result: 'pass' }];
  const facts = buildSourceFacts('s_01020304', rows.map(row => JSON.stringify(row)).join('\n'),
    file => 'data:image/png;base64,' + fs.readFileSync(file).toString('base64'));
  return reportVerification(facts);
}

describe('Source frame 文档身份', () => {
  let home: string, previous: string | undefined;
  beforeEach(() => {
    previous = process.env.E2ET_HOME;
    home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'e2et-frame-context-'));
    process.env.E2ET_HOME = home;
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('R2：子 frame 读取时换 loader，不能借稳定 shell 截图假绿', async () => {
    const fixture = source({ duringRead: documents => { documents.child = 'child-second'; } });
    const assertion = await fixture.assertion(), screenshot = await fixture.screenshot();
    expect(verification(assertion, screenshot)).toMatchObject({ result: 'BLOCKED', ui: { total: 1, passed: 0 } });
    expect(assertion.context).toMatchObject({ target_id: owner, frame_id: 'child', loader_id: 'child-first', stable: false });
  });

  it('合法稳定 iframe 用自己的 channel 读身份，target_id 保留主页面 Owner', async () => {
    const fixture = source();
    const assertion = await fixture.assertion(), screenshot = await fixture.screenshot();
    expect(verification(assertion, screenshot)).toMatchObject({ result: 'PASS', ui: { total: 1, passed: 1 } });
    expect(assertion.context).toMatchObject({ target_id: owner, frame_id: 'child', loader_id: 'child-first', stable: true });
    expect(fixture.channel.send).toHaveBeenCalledTimes(2);
    expect(screenshot.context).toMatchObject({ target_id: owner, frame_id: 'main', loader_id: 'main-doc', stable: true });
    expect(screenshot.contexts).toEqual([
      { target_id: owner, frame_id: 'main', loader_id: 'main-doc', nav: 'n1', stable: true },
      { target_id: owner, frame_id: 'child', loader_id: 'child-first', nav: 'n1', stable: true },
      { target_id: owner, frame_id: 'sibling', loader_id: 'sibling-first', nav: 'n1', stable: true },
    ]);
  });

  it('断言结束后子页换文档，新截图不能核销旧子页断言', async () => {
    const fixture = source();
    const assertion = await fixture.assertion();
    fixture.documents.child = 'child-second';
    const screenshot = await fixture.screenshot();
    expect(verification(assertion, screenshot).result).toBe('BLOCKED');
    expect(assertion.context).toMatchObject({ frame_id: 'child', loader_id: 'child-first', stable: true });
  });

  it.each(['changed', 'missing'] as const)('截图过程中目标子页身份 %s，该子页的画面不可核销', async mode => {
    const fixture = source({ duringScreenshot: documents => { documents.child = mode === 'changed' ? 'child-second' : undefined; } });
    const assertion = await fixture.assertion(), screenshot = await fixture.screenshot();
    expect(verification(assertion, screenshot).result).toBe('BLOCKED');
    expect(screenshot.context).toMatchObject({ frame_id: 'main', stable: true });
    expect((screenshot.contexts as ReportPageContext[]).find(context => context.frame_id === 'child')).toMatchObject({ loader_id: 'child-first', stable: false });
  });

  it('无关子页换 loader 不污染主页面截图与 UI 断言', async () => {
    const fixture = source({ frame: false, duringScreenshot: documents => { documents.child = 'child-second'; } });
    const assertion = await fixture.assertion(), screenshot = await fixture.screenshot();
    expect(verification(assertion, screenshot).result).toBe('PASS');
    expect(screenshot.context).toMatchObject({ frame_id: 'main', stable: true });
    expect((screenshot.contexts as ReportPageContext[]).find(context => context.frame_id === 'child')).toMatchObject({ stable: false });
  });

  it('旁边 iframe 换 loader 不污染目标 iframe 的稳定画面', async () => {
    const fixture = source({ duringScreenshot: documents => { documents.sibling = 'sibling-second'; } });
    const assertion = await fixture.assertion(), screenshot = await fixture.screenshot();
    expect(verification(assertion, screenshot).result).toBe('PASS');
    expect((screenshot.contexts as ReportPageContext[]).find(context => context.frame_id === 'child')).toMatchObject({ stable: true });
    expect((screenshot.contexts as ReportPageContext[]).find(context => context.frame_id === 'sibling')).toMatchObject({ stable: false });
  });

  it('子页身份采不到时不回退成 shell 身份', async () => {
    const fixture = source();
    fixture.documents.child = undefined;
    const assertion = await fixture.assertion(), screenshot = await fixture.screenshot();
    expect(verification(assertion, screenshot).result).toBe('BLOCKED');
    expect(assertion.context).toBeUndefined();
  });
});
