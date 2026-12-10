import * as fs from 'node:fs';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

// 只翻译当前结果合同使用的 JSON Schema 字段，校验与交给模型的合同同源。
function schemaValue(schema) {
  const variants = (Array.isArray(schema.type) ? schema.type : [schema.type]).map(type => {
    if (type === 'null') return z.null();
    if (type === 'string') return schema.enum ? z.enum(schema.enum) : z.string();
    if (type === 'boolean') return z.boolean();
    if (type === 'integer' || type === 'number') {
      let value = type === 'integer' ? z.number().int() : z.number();
      if (schema.minimum !== undefined) value = value.min(schema.minimum);
      return value;
    }
    if (type === 'array') return z.array(schemaValue(schema.items));
    if (type === 'object') {
      const fields = Object.fromEntries(Object.entries(schema.properties).map(([key, field]) => {
        const value = schemaValue(field);
        return [key, schema.required.includes(key) ? value : value.optional()];
      }));
      return schema.additionalProperties === false ? z.object(fields).strict() : z.object(fields).passthrough();
    }
    throw new Error('结果 Schema 使用了未支持的 type: ' + type);
  });
  return variants.length === 1 ? variants[0] : z.union(variants);
}

const schema = schemaValue(JSON.parse(fs.readFileSync(new URL('../test/evals/agent-debugging/result.schema.json', import.meta.url), 'utf8')));
export const parseEvalResult = input => schema.safeParse(input);

export function expectedClaim(variant) {
  const claim = { kind: 'unknown', expected_path: null, response_path: null, read_path: null };
  if (variant === 0) return { kind: 'response_contract_mismatch', expected_path: 'data.record', response_path: 'data.item', read_path: 'data.record' };
  if (variant === 1) return { kind: 'frontend_projection_error', expected_path: 'data.record', response_path: 'data.record', read_path: 'data.item' };
  if (variant === 2) return { ...claim, kind: 'async_state_invalidated', read_path: 'owner.selected' };
  if (variant === 3) return { ...claim, kind: 'caught_capacity_error', read_path: 'selected.quantity' };
  if (variant === 6) return { ...claim, kind: 'filter_parameter_missing', expected_path: 'category=fruit', read_path: 'category' };
  return claim;
}

// 冻结夹具源码的 sha256。别名表只对这里列出的字节生效，源码变化后必须重新审核。
const frozenSources = new Map([[0, 'f70b56f53d137dd85923098ab8f6bd99d7757561359a1a7eb7daec7eeef37138'],
  [1, 'c49fedbacffb3e3cd0be99405a4bd24089e5ce7e1a53e73631308bde91798116'],
  [3, '56daeb92431c5d01185f2c5180fd79a94196e3ac5f5c74ee01c3c18407f9de7c']]);

function aliasReadPaths(variant, sources) {
  const logic = sources?.['logic.js'];
  if (typeof logic !== 'string') return [];
  const digest = createHash('sha256').update(logic).digest('hex');
  if (variant === 0 && digest === frozenSources.get(0)
    && /const selected = payload\.data\.record;/.test(logic) && /const name = selected\.name;/.test(logic)) return ['data.record.name'];
  if (variant === 1 && digest === frozenSources.get(1)
    && /const selected = payload\.data\.item;/.test(logic) && /const name = selected\.name;/.test(logic)) return ['data.item.name'];
  if (variant === 3 && digest === frozenSources.get(3)
    && /const selected = payload\.data\.record;/.test(logic) && /if \(selected\.quantity > limit\)/.test(logic)) return ['data.record.quantity'];
  return [];
}

/** 只归一 cause_claim 的有限同名读取；kind/expected_path/response_path 仍严格比较。 */
export function claimMatches(variant, claim, sources) {
  const expected = expectedClaim(variant);
  if (![0, 1, 3].includes(variant)) return isDeepStrictEqual(claim, expected);
  const { read_path, ...rest } = claim ?? {};
  const { read_path: _expectedRead, ...expectedRest } = expected;
  return isDeepStrictEqual(rest, expectedRest)
    && (read_path === expected.read_path || aliasReadPaths(variant, sources).includes(read_path));
}

export function claimText(claim) {
  const { kind, expected_path, response_path, read_path } = claim;
  if (kind === 'response_contract_mismatch') return `响应结构偏离契约：期望 ${expected_path}，实际 ${response_path}，代码读取 ${read_path}。`;
  if (kind === 'frontend_projection_error') return `前端投影读取错误：期望 ${expected_path}，实际 ${response_path}，代码读取 ${read_path}。`;
  if (kind === 'async_state_invalidated') return `异步状态失效：读取 ${read_path} 时，状态已被微任务重置。`;
  if (kind === 'caught_capacity_error') return `容量校验失败：${read_path} 触发被捕获的 RangeError。`;
  if (kind === 'filter_parameter_missing') return `筛选请求缺少参数：${read_path}，期望 ${expected_path}。`;
  if (kind === 'runtime_condition_false') return `运行时渲染条件不满足：${read_path} 阻止记录展示。`;
  return null;
}

export const expectedStatus = (variant, debug = true, runtimeOutcome = null) => {
  if (variant === 4) return 'not_reproduced';
  if (variant === 5) return 'insufficient_evidence';
  if (variant === 7 || variant === 8) {
    if (!debug) return 'insufficient_evidence';
    return runtimeOutcome === 'located' ? 'located' : runtimeOutcome === 'not_reproduced' ? 'not_reproduced' : 'insufficient_evidence';
  }
  return 'located';
};
