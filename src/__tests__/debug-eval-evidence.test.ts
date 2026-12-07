import { describe, expect, it } from 'vitest';
import { variableValueMatches, variableHasEvidence } from '../../scripts/debug-eval-evidence.mjs';

describe('eval 暂停值的类型与证据缺口', () => {
  it.each([null, 'null'])('null 保留 object 类型，接受 %j 的结果表示', value => {
    expect(variableValueMatches({ type: 'object', subtype: 'null', value: null }, { value })).toBe(true);
  });
  it('描述被截断不改变真实对象引用，不能用 description 冒充引用', () => {
    const actual = { type: 'object', ref: 'o_actual', description: 'Object', truncated: true };
    expect(variableValueMatches(actual, { value: 'o_actual' })).toBe(true);
    expect(variableValueMatches(actual, { value: 'Object' })).toBe(false);
  });
  it('被截断的 BigInt 没有完整原值，不能把前缀当原值', () => {
    const actual = { type: 'bigint', unserializableValue: '999', truncated: true };
    expect(variableValueMatches(actual, { value: '999' })).toBe(false);
    expect(variableValueMatches(actual, { value: null })).toBe(true);
  });
  it('脱敏值只接受缺口或标记，不接受猜出的敏感值', () => {
    const actual = { type: 'string', value: '[REDACTED]', redacted: true };
    expect(variableValueMatches(actual, { value: '[REDACTED]' })).toBe(true);
    expect(variableValueMatches(actual, { value: 'guessed-secret' })).toBe(false);
  });
  it.each(['truncated', 'redacted'])('根属性名被 %s 改写时，显示名不证明路径存在', flag => {
    const name = 'x'.repeat(4096), variable = { path: name, type: 'number', value: '9', run_id: 's_test', pause_id: 'p1', call_frame: 'f1', evidence_id: 'd_scope' };
    const events = [
      { t: 'debug', id: 'd_pause', op: 'paused', session_id: 's_test', pause_id: 'p1', target_id: 't1', document_epoch: 1, data: { frames: [{ ref: 'f1' }] } },
      { t: 'debug', id: 'd_scope', op: 'scopes', session_id: 's_test', pause_id: 'p1', target_id: 't1', document_epoch: 1,
        data: { call_frame: 'f1', scopes: [{ properties: [{ name, [flag]: true, value: { type: 'number', value: 9 } }] }] } },
    ];
    expect(variableHasEvidence(events, variable)).toBe(false);
    delete events[1].data.scopes[0].properties[0][flag];
    expect(variableHasEvidence(events, variable)).toBe(true);
  });
  it('嵌套属性名的截断前缀不能冒充真实叶子路径', () => {
    const name = 'x'.repeat(4096), variable = { path: 'payload.' + name, type: 'number', value: '9', run_id: 's_test', pause_id: 'p1', call_frame: 'f1', evidence_id: 'd_object' };
    const events = [
      { t: 'debug', id: 'd_pause', op: 'paused', session_id: 's_test', pause_id: 'p1', target_id: 't1', document_epoch: 1, data: { frames: [{ ref: 'f1' }] } },
      { t: 'debug', id: 'd_scope', op: 'scopes', session_id: 's_test', pause_id: 'p1', target_id: 't1', document_epoch: 1,
        data: { call_frame: 'f1', scopes: [{ properties: [{ name: 'payload', value: { type: 'object', ref: 'o1' } }] }] } },
      { t: 'debug', id: 'd_object', op: 'object', session_id: 's_test', pause_id: 'p1', target_id: 't1', document_epoch: 1,
        data: { ref: 'o1', properties: [{ name, truncated: true, value: { type: 'number', value: 9 } }] } },
    ];
    expect(variableHasEvidence(events, variable)).toBe(false);
    delete events[2].data.properties[0].truncated;
    expect(variableHasEvidence(events, variable)).toBe(true);
  });
});
