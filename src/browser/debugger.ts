import type { CdpSession } from './daemon-client.js';
import { isSensitiveKey, REDACTED, redactText, redactUrl } from '../shared/url-safety.js';

// 只声明本功能消费的 CDP 字段；与随包 Playwright 的 protocol.d.ts 对照。
export interface RemoteObject {
  type: string;
  subtype?: string;
  className?: string;
  description?: string;
  value?: unknown;
  unserializableValue?: string;
  objectId?: string;
  preview?: { overflow?: boolean };
}
export interface DebugFrame {
  callFrameId: string;
  functionName: string;
  url: string;
  location: { scriptId: string; lineNumber: number; columnNumber?: number };
  scopeChain: Array<{ type: string; name?: string; object: RemoteObject }>;
  this: RemoteObject;
}
export interface DebugScript {
  scriptId: string;
  url: string;
  startLine: number;
  startColumn: number;
  hash: string;
  executionContextAuxData?: { frameId?: string };
}
export interface DebugPaused { callFrames: DebugFrame[]; reason: string; data?: RemoteObject; hitBreakpoints?: string[] }

export class DebugError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export const TOOL_SOURCE_URL = 'e2et://tools/runtime.js';
export const OBSERVER_SOURCE_URL = 'e2et://tools/observer.js';
const STRING_LIMIT = 4096;
const PROPERTY_LIMIT = 100;
const SOURCE_LIMIT = 32 * 1024;

export function safeDebugText(value: string, limit = STRING_LIMIT) {
  const safe = redactText(value);
  const bytes = Buffer.from(safe);
  const truncated = bytes.length > limit;
  let text = truncated ? bytes.subarray(0, limit).toString('utf8') : safe;
  if (truncated && text.endsWith('\uFFFD')) text = text.slice(0, -1);
  return { text, redacted: safe !== value, truncated };
}

export function remoteValue(object: RemoteObject, ref: (object: RemoteObject) => string, key = ''): Record<string, unknown> {
  const out: Record<string, unknown> = { type: object.type };
  if (object.subtype !== undefined) out.subtype = object.subtype;
  if (isSensitiveKey(key)) return { ...out, value: REDACTED, redacted: true, expandable: false };
  for (const name of ['className', 'description', 'unserializableValue'] as const) {
    const value = object[name];
    if (value === undefined) continue;
    const safe = safeDebugText(value);
    out[name] = safe.text;
    if (safe.redacted) out.redacted = true;
    if (safe.truncated) out.truncated = true;
  }
  if (Object.hasOwn(object, 'value')) {
    if (typeof object.value === 'string') {
      const safe = safeDebugText(object.value);
      out.value = safe.text;
      if (safe.redacted) out.redacted = true;
      if (safe.truncated) out.truncated = true;
    } else if (object.value === null || typeof object.value === 'boolean' || typeof object.value === 'number' && Number.isFinite(object.value)) {
      out.value = object.value;
    }
  }
  if (object.objectId) out.ref = ref(object);
  out.expandable = !!object.objectId && object.subtype !== 'proxy';
  if (object.subtype === 'proxy') out.unsupported = 'PROXY';
  // preview 是浏览器生成的缩略字符串，不能冒充属性原值；属性由 object 按需读取。
  if (object.preview?.overflow) out.truncated = true;
  return out;
}

export async function readDebugProperties(cdp: CdpSession, object: RemoteObject, ref: (object: RemoteObject) => string) {
  if (object.subtype === 'proxy') throw new DebugError('DEBUG_UNSUPPORTED_OBJECT', 'Proxy 不支持安全展开');
  if (!object.objectId) throw new DebugError('DEBUG_REFERENCE', '该值没有可展开的对象引用');
  const result = await cdp.send<{
    result: Array<{ name: string; value?: RemoteObject; get?: RemoteObject; set?: RemoteObject; symbol?: RemoteObject; enumerable?: boolean; configurable?: boolean; writable?: boolean }>;
    exceptionDetails?: unknown;
  }>('Runtime.getProperties', { objectId: object.objectId, ownProperties: true, accessorPropertiesOnly: false, generatePreview: true });
  if (result.exceptionDetails || !Array.isArray(result.result)) throw new DebugError('DEBUG_READ_FAILED', 'Runtime.getProperties 未取得属性，异常详情已省略原始敏感值');
  const properties = result.result.slice(0, PROPERTY_LIMIT).map(property => {
    const name = safeDebugText(property.name);
    const out: Record<string, unknown> = { name: name.text, ...(name.redacted ? { redacted: true } : {}), ...(name.truncated ? { truncated: true } : {}) };
    for (const field of ['value', 'get', 'set', 'symbol'] as const) {
      if (property[field]) out[field] = remoteValue(property[field]!, ref, property.name);
    }
    for (const field of ['enumerable', 'configurable', 'writable'] as const) if (property[field] !== undefined) out[field] = property[field];
    if (!property.value && !property.get && !property.set) out.missing = true;
    return out;
  });
  const truncated = result.result.length > PROPERTY_LIMIT || properties.some(property => property.truncated === true
    || ['value', 'get', 'set', 'symbol'].some(key => (property[key] as Record<string, unknown> | undefined)?.truncated === true));
  const redacted = properties.some(property => property.redacted === true
    || ['value', 'get', 'set', 'symbol'].some(key => (property[key] as Record<string, unknown> | undefined)?.redacted === true));
  return { properties, total: result.result.length, truncated, redacted, complete: !truncated && !redacted && !properties.some(property => property.missing) };
}

export function debugSourceWindow(source: string, script: DebugScript, location: DebugFrame['location']) {
  const all = source.split(/\r\n|[\n\r\u2028\u2029]/u);
  const relative = location.lineNumber - script.startLine;
  if (relative < 0 || relative >= all.length) throw new DebugError('DEBUG_SOURCE_LOCATION', '暂停坐标不在当前执行脚本范围内');
  let remaining = SOURCE_LIMIT, truncated = false, redacted = false;
  const lines: Array<{ line: number; column: number; text: string }> = [];
  const start = Math.max(0, relative - 20), end = Math.min(all.length, relative + 21);
  for (let i = start; i < end; i++) {
    const safe = safeDebugText(all[i], SOURCE_LIMIT);
    redacted ||= safe.redacted;
    const max = Math.max(0, Math.floor(remaining / (end - i)));
    let text = safe.text, offset = 0;
    // 未脱敏的单行 bundle 按原始 UTF-16 列号取附近源码；脱敏后不伪造列映射。
    if (!safe.redacted && i === relative && start === end - 1 && Buffer.byteLength(all[i]) > SOURCE_LIMIT) {
      offset = Math.max(0, (location.columnNumber ?? 0) - (i === 0 ? script.startColumn : 0) - 6000);
      text = all[i].slice(offset);
    }
    const bounded = safeDebugText(text, max);
    truncated ||= safe.truncated || bounded.truncated;
    lines.push({ line: script.startLine + i, column: (i === 0 ? script.startColumn : 0) + offset, text: bounded.text });
    remaining -= Buffer.byteLength(bounded.text) + 1;
    if (remaining <= 0) { truncated ||= i < end - 1; break; }
  }
  return {
    script: { id: script.scriptId, url: redactUrl(script.url), hash: script.hash, start_line: script.startLine, start_column: script.startColumn },
    location: { line: location.lineNumber, column: location.columnNumber ?? 0 },
    lines, truncated, redacted, complete: !truncated && !redacted,
  };
}
