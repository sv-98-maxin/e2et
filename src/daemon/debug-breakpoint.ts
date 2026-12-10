/**
 * 普通行断点的参数解析与 CDP 安装/移除。
 *
 * 只处理一个断点：完整 http(s) URL 或按主文档解析的 URL path，加 1-based 行号。
 * 不读磁盘、不做 basename/source map 模糊匹配；行号在 CDP 层转为 0-based。
 */
import type { CdpSession } from '../browser/daemon-client.js';
import { DebugError } from '../browser/debugger.js';

export interface BreakpointSpec {
  /** 原始输入（含行号），用于幂等比较与脱敏展示。 */
  raw: string;
  /** URL 或 path 部分。完整 URL 已规范化为 href。 */
  target: string;
  /** 1-based 请求行号。 */
  line: number;
  kind: 'url' | 'path';
}

export interface BreakpointLocation {
  scriptId: string;
  lineNumber: number;
  columnNumber?: number;
}

const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const HTTP_PROTOCOLS = ['http:', 'https:'];

export function parseBreakpointSpec(raw: unknown): BreakpointSpec {
  if (typeof raw !== 'string' || !raw.trim()) throw new DebugError('USAGE', 'breakpoint 需要 <http(s) URL|URL path>:<line>');
  const value = raw.trim();
  const split = value.lastIndexOf(':');
  if (split <= 0 || split === value.length - 1) throw new DebugError('USAGE', 'breakpoint 需要 <http(s) URL|URL path>:<line>');
  const target = value.slice(0, split), lineText = value.slice(split + 1);
  if (!/^[1-9]\d*$/.test(lineText)) throw new DebugError('USAGE', 'breakpoint 行号必须是正安全整数（1-based）');
  const line = Number(lineText);
  if (!Number.isSafeInteger(line)) throw new DebugError('USAGE', 'breakpoint 行号必须是正安全整数（1-based）');
  if (SCHEME.test(target)) {
    let url: URL;
    try { url = new URL(target); } catch { throw new DebugError('USAGE', 'breakpoint URL 无法解析'); }
    if (!HTTP_PROTOCOLS.includes(url.protocol)) throw new DebugError('USAGE', 'breakpoint 只接受 http(s) URL 或主文档 URL path');
    return { raw: value, target: url.href, line, kind: 'url' };
  }
  return { raw: value, target, line, kind: 'path' };
}

/** path 必须按当前主文档 URL 解析；about:blank 等非 http(s) 文档要求完整 URL。 */
export function resolveBreakpointUrl(spec: BreakpointSpec, mainDocumentUrl?: string): string {
  if (spec.kind === 'url') return spec.target;
  if (!mainDocumentUrl) throw new DebugError('USAGE', '主文档地址未知时 breakpoint 必须使用完整 http(s) URL');
  let base: URL;
  try { base = new URL(mainDocumentUrl); } catch { throw new DebugError('USAGE', '主文档地址无法解析，breakpoint 必须使用完整 http(s) URL'); }
  if (!HTTP_PROTOCOLS.includes(base.protocol)) throw new DebugError('USAGE', 'about:blank 等无 HTTP 主文档时 breakpoint 必须使用完整 URL');
  let resolved: URL;
  try { resolved = new URL(spec.target, base); } catch { throw new DebugError('USAGE', 'breakpoint path 无法按主文档 URL 解析'); }
  if (!HTTP_PROTOCOLS.includes(resolved.protocol) || resolved.origin !== base.origin) {
    throw new DebugError('USAGE', 'breakpoint path 必须与主文档同源并使用 http(s)');
  }
  return resolved.href;
}

export async function installBreakpoint(cdp: CdpSession, url: string, line: number): Promise<{ breakpointId: string; locations: BreakpointLocation[] }> {
  const result = await cdp.send<{ breakpointId?: string; locations?: BreakpointLocation[] }>('Debugger.setBreakpointByUrl', { lineNumber: line - 1, url });
  if (!result || typeof result.breakpointId !== 'string' || !result.breakpointId) throw new DebugError('DEBUG_BREAKPOINT', 'CDP 未返回 breakpointId，拒绝半安装状态');
  return { breakpointId: result.breakpointId, locations: Array.isArray(result.locations) ? result.locations : [] };
}

export async function removeBreakpoint(cdp: CdpSession, breakpointId: string, deadlineMs: number): Promise<void> {
  await cdp.send('Debugger.removeBreakpoint', { breakpointId }, deadlineMs);
}
