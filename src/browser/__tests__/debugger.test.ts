import { describe, expect, it, vi } from 'vitest';
import { remoteValue, readDebugProperties, debugSourceWindow, type DebugScript, type RemoteObject } from '../debugger.js';
import type { CdpSession } from '../daemon-client.js';

const script: DebugScript = { scriptId: 'script', url: 'http://example.test/app.js', startLine: 0, startColumn: 0, hash: 'actual-script-hash' };
const ref = (object: RemoteObject) => 'opaque-' + object.objectId;

describe('暂停值的真实类型', () => {
  it.each([
    [{ type: 'undefined' }, { type: 'undefined' }],
    [{ type: 'object', subtype: 'null', value: null }, { type: 'object', subtype: 'null', value: null }],
    [{ type: 'number', unserializableValue: 'NaN' }, { type: 'number', unserializableValue: 'NaN' }],
    [{ type: 'number', unserializableValue: '-0' }, { type: 'number', unserializableValue: '-0' }],
    [{ type: 'number', unserializableValue: 'Infinity' }, { type: 'number', unserializableValue: 'Infinity' }],
    [{ type: 'number', unserializableValue: '-Infinity' }, { type: 'number', unserializableValue: '-Infinity' }],
    [{ type: 'bigint', unserializableValue: '12n' }, { type: 'bigint', unserializableValue: '12n' }],
    [{ type: 'boolean', value: false }, { type: 'boolean', value: false }],
    [{ type: 'string', value: '' }, { type: 'string', value: '' }],
    [{ type: 'number', value: 0 }, { type: 'number', value: 0 }],
    [{ type: 'function', description: 'function f() {}', objectId: 'function-1' }, { type: 'function', ref: 'opaque-function-1', expandable: true }],
  ])('JSON 投影不把 %j 改成 null/0/字符串', (input, expected) => {
    const result = JSON.parse(JSON.stringify(remoteValue(input, ref)));
    expect(result).toMatchObject(expected);
    if (!Object.hasOwn(input, 'value')) expect(result).not.toHaveProperty('value');
  });

  it('两个 Symbol 的同一描述不冒充同一身份，实际 objectId 被保留为独立引用', () => {
    const first = remoteValue({ type: 'symbol', description: 'Symbol(same)', objectId: 'symbol-1' }, ref);
    const second = remoteValue({ type: 'symbol', description: 'Symbol(same)', objectId: 'symbol-2' }, ref);
    expect(first.ref).not.toEqual(second.ref);
    expect(remoteValue({ type: 'symbol', description: 'Symbol(same)' }, ref)).toMatchObject({ type: 'symbol', expandable: false });
  });

  it('先脱敏后截断，敏感对象不留下可绕过脱敏的 ref', () => {
    const value = 'x'.repeat(4070) + '; token="first-sensitive-fragment-and-rest"';
    const projected = remoteValue({ type: 'string', value }, ref);
    expect(projected.value).toBe('x'.repeat(4070) + '; token=[REDACTED]');
    expect(projected.redacted).toBe(true);
    expect(projected.truncated).not.toBe(true);
    const secret = remoteValue({ type: 'object', objectId: 'credential', description: 'raw-secret' }, ref, 'apiToken');
    expect(secret).toEqual({ type: 'object', value: '[REDACTED]', redacted: true, expandable: false });
  });

  it.each([4095, 4096, 100000])('BigInt 的原值遵守字符串字节上限（%s 位）', digits => {
    const raw = '9'.repeat(digits) + 'n';
    const projected = remoteValue({ type: 'bigint', description: raw, unserializableValue: raw }, ref);
    expect(projected.type).toBe('bigint');
    expect(Buffer.byteLength(String(projected.description))).toBeLessThanOrEqual(4096);
    expect(Buffer.byteLength(String(projected.unserializableValue))).toBeLessThanOrEqual(4096);
    if (raw.length <= 4096) expect(projected.unserializableValue).toBe(raw);
    else expect(projected.truncated).toBe(true);
  });

  it('没有 description 的大 BigInt 也标记属性截断和证据不完整', async () => {
    const send = vi.fn(async () => ({ result: [{ name: 'large', value: { type: 'bigint', unserializableValue: '9'.repeat(100000) + 'n' } }] }));
    const result = await readDebugProperties({ send } as any, { type: 'object', objectId: 'scope' }, ref);
    expect.soft(result).toMatchObject({ truncated: true, complete: false });
    expect(result.properties[0].value).toMatchObject({ type: 'bigint', truncated: true });
    expect(Buffer.byteLength(String((result.properties[0].value as any).unserializableValue))).toBeLessThanOrEqual(4096);
  });

  it('读取只发 getProperties，自身属性、getter 函数与循环引用不会被执行或递归展开', async () => {
    const send = vi.fn(async (method, params) => {
      expect(method).toBe('Runtime.getProperties');
      expect(params).toEqual({ objectId: 'root', ownProperties: true, accessorPropertiesOnly: false, generatePreview: true });
      return { result: [
        { name: 'getLabel', get: { type: 'function', objectId: 'getter' } },
        { name: 'self', value: { type: 'object', objectId: 'root', preview: { properties: [{ name: 'apiToken', value: 'preview-secret' }] } } },
        { name: 'secret', value: { type: 'string', value: 'top-secret' } },
      ] };
    });
    const result = await readDebugProperties({ send } as unknown as CdpSession, { type: 'object', objectId: 'root' }, ref);
    expect(send).toHaveBeenCalledTimes(1);
    expect(result.properties[0]).toMatchObject({ name: 'getLabel', get: { type: 'function', ref: 'opaque-getter' } });
    expect(JSON.stringify(result)).not.toMatch(/preview-secret|top-secret/);
    expect(result.complete).toBe(false);
  });

  it('Proxy 在发 CDP 请求前拒绝，属性超限或读取失败不能宣称完整', async () => {
    const send = vi.fn(async () => ({ result: Array.from({ length: 130 }, (_, i) => ({ name: 'v' + i, value: { type: 'number', value: i } })) }));
    await expect(readDebugProperties({ send } as any, { type: 'object', subtype: 'proxy', objectId: 'proxy' }, ref)).rejects.toMatchObject({ code: 'DEBUG_UNSUPPORTED_OBJECT' });
    expect(send).not.toHaveBeenCalled();
    const result = await readDebugProperties({ send } as any, { type: 'object', objectId: 'plain' }, ref);
    expect(result.properties).toHaveLength(100);
    expect(result).toMatchObject({ total: 130, truncated: true, complete: false });
    send.mockResolvedValueOnce({ exceptionDetails: { text: 'failed' } } as any);
    await expect(readDebugProperties({ send } as any, { type: 'object', objectId: 'plain' }, ref)).rejects.toMatchObject({ code: 'DEBUG_READ_FAILED' });
  });
});

describe('执行源码原始坐标', () => {
  it('内联起点、Unicode UTF-16 列号与 hash 保留为 CDP 原事实', () => {
    const result = debugSourceWindow('const first = "😀";\nthrow new Error("出错");\n', { ...script, startLine: 8, startColumn: 17 }, { scriptId: 'script', lineNumber: 9, columnNumber: 5 });
    expect(result.location).toEqual({ line: 9, column: 5 });
    expect(result.lines).toEqual([{ line: 8, column: 17, text: 'const first = "😀";' }, { line: 9, column: 0, text: 'throw new Error("出错");' }, { line: 10, column: 0, text: '' }]);
    expect(result.script).toMatchObject({ start_line: 8, start_column: 17, hash: 'actual-script-hash' });
  });

  it('上下各 20 行，长行不挤掉当前错误行，输出有大小及完整性标记', () => {
    const lines = Array.from({ length: 70 }, (_, i) => i === 11 ? 'a'.repeat(80_000) : i === 30 ? 'throw new Error("actual fault")' : 'line-' + i);
    const result = debugSourceWindow(lines.join('\n'), script, { scriptId: 'script', lineNumber: 30, columnNumber: 2 });
    expect(result.lines).toHaveLength(41);
    expect(result.lines.find(line => line.line === 30)?.text).toBe('throw new Error("actual fault")');
    expect(Buffer.byteLength(result.lines.map(line => line.text).join('\n'))).toBeLessThanOrEqual(32 * 1024);
    expect(result).toMatchObject({ truncated: true, complete: false });
  });

  it('单行 bundle 取实际错误附近，脱敏时不重算暂停坐标', () => {
    const bundle = 'x'.repeat(60_000) + ';throw new Error("bundle fault");';
    const result = debugSourceWindow(bundle, script, { scriptId: 'script', lineNumber: 0, columnNumber: 60_000 });
    expect(result.lines[0].text).toContain('bundle fault');
    expect(result.lines[0].column).toBe(54_000);
    const redacted = debugSourceWindow('const token = "actual-secret"; throw new Error();', script, { scriptId: 'script', lineNumber: 0, columnNumber: 34 });
    expect(redacted.location.column).toBe(34);
    expect(JSON.stringify(redacted)).not.toContain('actual-secret');
    expect(redacted).toMatchObject({ redacted: true, complete: false });
  });
});
