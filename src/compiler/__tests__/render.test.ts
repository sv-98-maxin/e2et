/**
 * 5.1 编译器单测：基础渲染 / IR 嵌入 / fixture 路径 / 头注释 / 最小 & 多步 IR。
 */
import { describe, expect, it } from 'vitest';
import { runInNewContext } from 'node:vm';
import { irDigest, renderIR, testDigest } from '../render.js';
import { parseIRv2, type IRv2, type Step } from '../../ir/schema.js';

function step(partial: Partial<Step> & { id: string; action: Step['action']; trace_ref: string }): Step {
  return { intent: partial.id, ...partial } as Step;
}

function ir(steps: Step[], opts: { coveredPages?: string[]; env?: 'pre' | 'prod' } = {}): IRv2 {
  return {
    schema_version: 3,
    name: 'render-case',
    url: 'https://portal.example.invalid/@item/pages/publish/normal.html',
    covered_pages: opts.coveredPages ?? [],
    env: opts.env ?? 'pre',
    provenance: {
      session_id: 's_render',
      auth_source: 'profile',
      browser_source: 'chrome-profile',
      tool_version: '0.6.0',
      generated_at: '2026-10-27T00:00:00.000Z',
      mocked: false,
    },
    steps,
  };
}

function minimalStep(): Step {
  return step({ id: 's1', action: 'open', trace_ref: 'a1', intent: '打开页面', value: { literal: 'https://portal.example.invalid/@item/pages/publish/normal.html' } });
}

function multiSteps(): Step[] {
  return [
    step({ id: 's1', action: 'open', trace_ref: 'a1', intent: '打开页面', value: { literal: 'https://portal.example.invalid/@item/pages/publish/normal.html' } }),
    step({
      id: 's2', action: 'fill', trace_ref: 'a2', intent: '填写名称',
      locator: { role: 'textbox', name: '商品名称' },
      value: { literal: 'E2E商品' }, save_as: 'title',
      creates: { entity: 'item', path: '/api/item/publish/commit.json' },
      wait: [{ api: { path: '/api/item/publish/commit.json', nav: 1, call_index: 1 } }],
      checks: [
        { assert: { api: { path: '/api/item/publish/commit.json', nav: 1, call_index: 1 }, expect: [{ path: '$.success', op: 'eq', value: true }] } },
        { assert: { toast: '保存成功' } },
        { capture: { from_api: { path: '/api/item/publish/commit.json', nav: 1, call_index: 1 }, path: '$.data.itemId', as: 'itemId', lineage: 'created' } },
      ],
    }),
    // A-F06：own __proto__ 字段必须贯穿编译；用 JSON.parse 构造 own key（JS 对象字面量会丢键）
    step({
      id: 's3', action: 'fill_form', trace_ref: 'a3', intent: '填原型字段',
      args: {
        fields: JSON.parse('{"__proto__":{"literal":"原型字段值"}}'),
        field_locators: JSON.parse('{"__proto__":{"role":"textbox","name":"原型字段"}}'),
        field_preflight_locators: JSON.parse('{"__proto__":{"role":"textbox","name":"原型字段"}}'),
        field_order: ['__proto__'],
      },
    }),
  ];
}

describe('renderIR', () => {
  it('IR 嵌入声明经 VM 真执行：own __proto__ 保留 + deepEqual 原 IR', () => {
    const original = ir(multiSteps(), { coveredPages: ['a', 'b'] });
    const out = renderIR(original);
    const start = out.indexOf('const ir: IRv2 = ');
    // 取数据声明到 test.describe 之前；只移除 TS 注解，真执行声明（不执行 test 套件/浏览器）
    const end = out.indexOf('\n\ntest.describe(', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const declaration = out.slice(start, end).replace(': IRv2', '');
    const materialized = runInNewContext(declaration + '\nir') as IRv2;
    // 两个 map 的 __proto__ 必须是 own property：对象字面量编译会把它解释成原型设置 → 丢键
    const fillArgs = materialized.steps.find((stepEntry) => stepEntry.action === 'fill_form')!.args as Record<string, Record<string, unknown>>;
    expect(Object.hasOwn(fillArgs.fields!, '__proto__')).toBe(true);
    expect(Object.hasOwn(fillArgs.field_locators!, '__proto__')).toBe(true);
    const reparsed = parseIRv2(materialized);
    expect(reparsed.ok).toBe(true);
    expect(reparsed.ok && reparsed.ir).toEqual(original);
  });

  it('fixture 路径指向 cases/fixtures/{name}/', () => {
    const out = renderIR(ir([minimalStep()]));
    expect(out).toContain("path.dirname(test.info().file) + '/../cases/fixtures/render-case'");
    // 登录态/路径来自回放环境输入，不能被固化进生成测试字符串。
    expect(out).not.toContain('auth_state:');
    expect(out).not.toContain('authState:');
  });

  it('TEST 第一行绑定 LF 后原始字节，IR 摘要与编译来源独立', () => {
    const source = ir([minimalStep()], { env: 'prod' });
    const out = renderIR(source);
    const lf = out.indexOf('\n');
    expect(out.slice(0, lf)).toBe(`// TEST-SHA256: ${testDigest(Buffer.from(out.slice(lf + 1)))}`);
    expect(out).toContain(`// IR-SHA256: ${irDigest(source)}`);
    expect(out).toContain('// Compiler: e2et | Playwright: 1.64.1 | runtime: bundled');
    expect(out).toContain('// IR: render-case.ir.json | session: "s_render" | env: prod');
  });

  it('sid 的四种行分隔符不能注入可执行行', () => {
    const separators = ['\n', '\r', '\u2028', '\u2029'];
    for (const separator of separators) {
      const payload = 'globalThis.__renderPayload = true; //';
      const source = ir([minimalStep()]);
      source.provenance.session_id = `s_render${separator}${payload}`;
      const out = renderIR(source);
      const header = out.slice(0, out.indexOf('\nimport '));
      const sandbox: { __renderPayload?: boolean } = {};
      runInNewContext(header, sandbox);
      expect(sandbox.__renderPayload).toBeUndefined();
    }
  });

  it('upload 文件名原样交回 runtime，不在模板内剥离目录', () => {
    const upload = step({ id: 's1', action: 'upload', trace_ref: 'a1', locator: { role: 'button', name: '上传' }, args: { files: [`${'a'.repeat(64)}-proof.bin`] } });
    const out = renderIR(ir([upload]));
    expect(out).toContain('a'.repeat(64) + '-proof.bin');
    expect(out).not.toContain('file.split');
  });

  it('有 wait_timeout_ms 的步骤 → 渲染 test.setTimeout(replayTimeoutMs)', () => {
    const s = step({ id: 's1', action: 'open', trace_ref: 'a1', intent: '开' }) as any;
    s.wait_timeout_ms = 60000;
    const out = renderIR(ir([s]));
    expect(out).toContain('test.setTimeout(');
    // 预算 > 单步完成等待（60000 + setup/action 允许）
    expect(out).toMatch(/test\.setTimeout\(\d{6,}\)/);
  });

  it('无 wait_timeout_ms 的 IR 渲染字节不含 test.setTimeout（旧快照不变）', () => {
    const out = renderIR(ir([minimalStep()]));
    expect(out).not.toContain('test.setTimeout');
  });
});
