import { describe, expect, it } from 'vitest';
import { installBreakpoint, parseBreakpointSpec, removeBreakpoint, resolveBreakpointUrl } from '../debug-breakpoint.js';
import type { CdpSession } from '../../browser/daemon-client.js';

describe('断点参数解析', () => {
  it('完整 URL 保留端口与查询字符串，按最后一个冒号拆 1-based 行号', () => {
    expect(parseBreakpointSpec('http://127.0.0.1:8123/logic.js?cache=1:6')).toEqual({
      raw: 'http://127.0.0.1:8123/logic.js?cache=1:6', target: 'http://127.0.0.1:8123/logic.js?cache=1', line: 6, kind: 'url',
    });
  });

  it('IPv6 主机中的冒号不影响最后的行号切分', () => {
    expect(parseBreakpointSpec('http://[::1]:8080/a.js:12')).toMatchObject({
      target: 'http://[::1]:8080/a.js', line: 12, kind: 'url',
    });
  });

  it('相对路径按 URL path 处理，不读磁盘也不猜 basename', () => {
    expect(parseBreakpointSpec('/logic.js:6')).toMatchObject({ target: '/logic.js', line: 6, kind: 'path' });
    expect(parseBreakpointSpec('./logic.js:2')).toMatchObject({ target: './logic.js', line: 2, kind: 'path' });
  });

  it.each([
    'http://example.test/logic.js', '/logic.js', '/logic.js:', '/logic.js:0', '/logic.js:-1', '/logic.js:1.5',
    '/logic.js:+2', '/logic.js:9007199254740992', ':6', 'file:///tmp/logic.js:6', 'data:text/javascript,0:6',
  ])('拒绝非法断点 %j', raw => {
    expect(() => parseBreakpointSpec(raw)).toThrow(/USAGE|breakpoint/);
  });

  it('path 按主文档 URL 解析，about:blank 只能使用完整 URL', () => {
    const path = parseBreakpointSpec('/logic.js:6');
    expect(resolveBreakpointUrl(path, 'http://127.0.0.1:8123/app')).toBe('http://127.0.0.1:8123/logic.js');
    expect(resolveBreakpointUrl(parseBreakpointSpec('./logic.js:6'), 'http://127.0.0.1:8123/nested/app')).toBe('http://127.0.0.1:8123/nested/logic.js');
    expect(() => resolveBreakpointUrl(path, 'about:blank')).toThrow(/完整|主文档|URL/);
    expect(() => resolveBreakpointUrl(path, undefined)).toThrow(/完整|主文档|URL/);
    expect(resolveBreakpointUrl(parseBreakpointSpec('http://other.test/a.js:1'), 'about:blank')).toBe('http://other.test/a.js');
    expect(() => resolveBreakpointUrl(path, 'http://127.0.0.1:8123/app')).not.toThrow();
  });
});

describe('CDP 断点安装与移除', () => {
  const fake = () => {
    const calls: Array<{ method: string; params: any; deadline?: number }> = [];
    const cdp = { send: async (method: string, params: any, deadline?: number) => {
      calls.push({ method, params, deadline });
      return method === 'Debugger.setBreakpointByUrl' ? { breakpointId: 'bp_1', locations: [] } : {};
    } } as unknown as CdpSession;
    return { cdp, calls };
  };

  it('CDP 使用 0-based 行号与完整 URL', async () => {
    const { cdp, calls } = fake();
    expect(await installBreakpoint(cdp, 'http://127.0.0.1:8123/logic.js?cache=1', 6)).toEqual({ breakpointId: 'bp_1', locations: [] });
    expect(calls).toEqual([{ method: 'Debugger.setBreakpointByUrl', params: { lineNumber: 5, url: 'http://127.0.0.1:8123/logic.js?cache=1' } }]);
    const deadline = Date.now() + 2500;
    await removeBreakpoint(cdp, 'bp_1', deadline);
    expect(calls.at(-1)).toEqual({ method: 'Debugger.removeBreakpoint', params: { breakpointId: 'bp_1' }, deadline });
  });

  it('CDP 未返回 breakpointId 时拒绝半安装状态', async () => {
    const cdp = { send: async () => ({ locations: [] }) } as unknown as CdpSession;
    await expect(installBreakpoint(cdp, 'http://example.test/a.js', 1)).rejects.toMatchObject({ code: 'DEBUG_BREAKPOINT' });
  });
});
