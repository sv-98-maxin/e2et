/** execute 与 stable 共用的 JSON 读取和来源安全合同。 */
import type { CdpSession } from '../browser/daemon-client.js';
import { replayJsonPath } from '../shared/assertion.js';
import { redactText, scrubValue } from './trace.js';
import { requestContext } from '../request-context.js';

export interface JsonSnapshot {
  value: unknown;
  redactedPaths: string[][];
  truncated: boolean;
  sourceAction?: string;
}

export class JsonResultError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export function isJsonScalar(value: unknown): value is string | number | boolean | null {
  return value === null || typeof value === 'string' || typeof value === 'boolean'
    || typeof value === 'number' && Number.isFinite(value);
}

export async function readJsonResult(cdp: CdpSession, expression: string, awaitPromise: boolean): Promise<JsonSnapshot> {
  const result = await cdp.send<{
    result: { value?: unknown; type?: string; subtype?: string; unserializableValue?: string };
    exceptionDetails?: { text: string; exception?: { description?: string } };
  }>('Runtime.evaluate', {
    expression: `(() => {
      const value = (0, eval)(${JSON.stringify(expression)});
      const check = value => {
        const json = JSON.stringify(value, (_key, v) => {
          if (['undefined', 'function', 'symbol', 'bigint'].includes(typeof v)
            || (typeof v === 'number' && !Number.isFinite(v))
            || (v !== null && typeof v === 'object' && typeof v.then === 'function')) {
            throw new Error('表达式返回值不可 JSON 序列化；thenable 请显式使用 --await-promise');
          }
          return v;
        });
        return JSON.parse(json);
      };
      return ${awaitPromise} ? Promise.resolve(value).then(check) : check(value);
    })()`,
    returnByValue: true, awaitPromise,
  });
  requestContext.getStore()?.signal.throwIfAborted();
  if (result.exceptionDetails) throw new JsonResultError('EXEC_ERROR', redactText(result.exceptionDetails.exception?.description || result.exceptionDetails.text));
  const remote = result.result;
  if (remote.subtype === 'promise' || remote.unserializableValue !== undefined || remote.value === undefined) {
    throw new JsonResultError('EXEC_ERROR', `表达式返回值不可 JSON 序列化（type=${remote.type ?? 'unknown'}），请返回 JSON-serializable 值`);
  }
  const value = scrubValue(remote.value);
  const redactedPaths: string[][] = [];
  const changed = (before: unknown, after: unknown, path: string[]): void => {
    if (before === after) return;
    if (before !== null && after !== null && typeof before === 'object' && typeof after === 'object') {
      for (const key of Object.keys(before)) changed((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key], [...path, key]);
    } else redactedPaths.push(path);
  };
  changed(remote.value, value, []);
  const json = JSON.stringify(value);
  const truncated = Buffer.byteLength(json, 'utf8') > 100 * 1024;
  return { value: truncated ? { _truncated: true, original_type: remote.value === null ? 'null' : Array.isArray(remote.value) ? 'array' : typeof remote.value, preview: json.slice(0, 500) } : value, redactedPaths, truncated };
}

export function readJsonScalar(snapshot: JsonSnapshot, path?: string): { present: boolean; value?: string | number | boolean | null } {
  if (snapshot.truncated) throw new JsonResultError('READ_TOO_LARGE', 'JSON 来源已截断，不能作为原字段断言证据');
  // 去掉继承属性，constructor 等不存在的字段不能冒充实际 JSON 字段。
  const root = JSON.parse(JSON.stringify(snapshot.value), (_key, value) => {
    if (value !== null && typeof value === 'object') Object.setPrototypeOf(value, null);
    return value;
  });
  const value = replayJsonPath(root, path ?? '$', snapshot.redactedPaths);
  if (value === undefined) return { present: false };
  if (!isJsonScalar(value)) throw new JsonResultError('READ_UNSUPPORTED_TYPE', '选中 JSON 字段不是标量，请用 --path 选择字符串、数字、boolean 或 null');
  return { present: true, value };
}
