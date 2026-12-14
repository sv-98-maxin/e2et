import { describe, expect, it } from 'vitest';
import type { ReportData, ReportEvent } from '../shared/report-model.js';
import { computeAcceptanceCoverage } from '../shared/acceptance.js';
import { renderDom } from './helpers/report-dom.js';

function assertion(id: string, actual: unknown, overrides: Partial<ReportEvent> = {}): ReportEvent {
  return { id, sequence: Number(id.slice(1)) + 1, actionId: 'a1', group: 'recovery', checkId: 'ready', type: 'assert',
    kind: 'data', status: 'pass', executed: true, expect: { source: { global: id }, equals: actual }, resolvedExpected: actual,
    actual: { present: true, value: actual, context: { nav: 'n1' } }, actualStatus: 'present', ...overrides };
}
function report(events: ReportEvent[]): ReportData {
  const document = { schemaVersion: 1 as const, scenarios: [{ id: 'recovery', goal: '安装期间重启恢复',
    source: { kind: 'user' as const, text: '重启后能恢复且绑定不变' }, preconditions: [], checks: [
      { id: 'ready', title: '重启后服务恢复', method: '重启 Agent，再读取初始化状态和绑定。', expectation: 'ready=true、分配次数为0、绑定不变，完整检查不能遗漏' },
      { id: 'unrun', title: '尚未触发的检查', method: '未触发步骤', expectation: '未执行项仍未验证' },
    ] }] };
  const coverage = computeAcceptanceCoverage(document, events);
  return { report_schema_version: 2, title: '恢复验收', url: '', env: 'default', result: 'BLOCKED', sessionId: 's_test', toolVersion: 'test', mocked: false, summary: '',
    cases: [{ id: 'recovery', name: '恢复', result: 'BLOCKED', steps: [{ index: 1, action: '重启', observation: '', duration: '1s', status: 'blocked', group: 'recovery', eventIds: events.map(e => e.id), actionIds: ['a1'] }],
      events: [{ id: 'a1', actionId: 'a1', sequence: 0, type: 'action', kind: 'execute', intent: '执行脚本', status: 'pass', executed: true }, ...events],
      acceptance: { document, sha256: 'test', frozenAt: 1 }, acceptanceCoverage: coverage }],
  };
}
describe('可读验收清单', () => {
  it('短标题留在清单，验法和长预期只在证据区出现', () => {
    const dom = renderDom(report([assertion('v1', true)]));
    const row = dom.el('checks').querySelector('.check')!;
    expect(row.querySelector('.check-name')!.textContent).toBe('重启后服务恢复');
    expect(row.querySelector('.check-method')).toBeNull();
    expect(row.textContent).not.toContain('完整检查不能遗漏');
    row.click();
    expect(dom.el('evidence-context').querySelector('.check-method')!.textContent).toContain('验法说明');
    expect(dom.el('evidence-context').querySelector('.check-method')!.textContent).toContain('重启 Agent，再读取初始化状态和绑定。');
    expect(dom.el('evidence-context').textContent).toContain('完整检查不能遗漏');
  });
  it('同一检查绑定六条断言，六条实测与证据全部保留，0 false null 不混为缺失', () => {
    const events = [0, false, null, 'running', 'ready', 12].map((actual, index) => assertion('v' + index, actual));
    const data = report(events), original = structuredClone(data);
    const dom = renderDom(data), row = dom.el('checks').querySelector('.check')!;
    const results = row.querySelectorAll('.check-observation');
    expect(results).toHaveLength(6);
    expect(results.map(result => result.dataset.eventId)).toEqual(events.map(event => event.id));
    expect(results.map(result => result.querySelector('code')?.textContent)).toEqual(['0', 'false', 'null', '"running"', '"ready"', '12']);
    expect(row.textContent).not.toContain('context');
    row.click();
    expect(dom.el('evidence-panel').querySelectorAll('.evidence-check')).toHaveLength(6);
    expect(dom.el('evidence-panel').querySelectorAll('.evidence-check').map(item => item.dataset.eventId)).toEqual(events.map(event => event.id));
    expect(data).toEqual(original);
  });
  it('原始记录按 actionId 展示完整来源动作返回，同一动作只展示一次且不改报告事实', () => {
    const data = report([assertion('v1', true), assertion('v2', true)]);
    const action = data.cases[0].events![0];
    action.intent = '计算新字段与恢复判据';
    action.actual = JSON.stringify({ unfixed: true, gitBranch: 'dev', gitHead: 'f20c1a1a', tail: 'x'.repeat(300) });
    data.cases[0].events!.push({ ...action, id: 'a2', actionId: 'a2', sequence: 10, actual: '无关动作返回' });
    const original = JSON.stringify(data), dom = renderDom(data);
    dom.el('checks').querySelector('.check')!.click();
    dom.el('evidence-tab-raw').click();
    const panel = dom.el('evidence-panel');
    const sources = panel.querySelectorAll('.tech-evidence');
    expect(sources).toHaveLength(1);
    expect(sources[0].querySelector('summary')!.textContent).toBe('来源动作 a1 · 计算新字段与恢复判据');
    expect(sources[0].querySelector('pre')!.textContent).toBe(action.actual);
    expect(panel.textContent).not.toContain('无关动作返回');
    const raw = JSON.parse(panel.querySelector('.raw-json')!.textContent);
    expect(raw.events.map((event: ReportEvent) => event.id)).toEqual(['v1', 'v2']);
    expect(raw.events.every((event: ReportEvent) => event.type === 'assert')).toBe(true);
    expect(JSON.stringify(data)).toBe(original);
    expect(dom.payload.cases[0].acceptanceCoverage).toEqual(data.cases[0].acceptanceCoverage);
  });
  it('来源动作缺失时原始断言仍能展示，不借用其他用例的同名动作', () => {
    const data = report([assertion('v1', true, { actionId: 'missing' })]);
    const other = structuredClone(data.cases[0]);
    other.id = 'other';
    other.events = [{ id: 'missing', actionId: 'missing', sequence: 0, type: 'action', kind: 'execute', status: 'pass', executed: true, actual: '其他用例返回' }];
    data.cases.push(other);
    const dom = renderDom(data);
    dom.el('checks').querySelector('.check')!.click();
    dom.el('evidence-tab-raw').click();
    expect(dom.el('evidence-panel').textContent).toContain('v1');
    expect(dom.el('evidence-panel').textContent).not.toContain('其他用例返回');
    expect(dom.el('evidence-panel').querySelectorAll('.tech-evidence')).toHaveLength(0);
  });
  it.each([null, undefined])('来源动作 actual=%s 不崩，null 与未记录分开显示', actual => {
    const data = report([assertion('v1', true)]);
    if (actual === null) data.cases[0].events![0].actual = null;
    const dom = renderDom(data);
    dom.el('checks').querySelector('.check')!.click();
    dom.el('evidence-tab-raw').click();
    const source = dom.el('evidence-panel').querySelector('.tech-evidence')!;
    expect(source.textContent).toContain('来源动作 a1 · 执行脚本');
    if (actual === null) expect(source.querySelector('code')!.textContent).toBe('null');
    else expect(source.querySelector('.value')!.textContent).toBe('未记录动作返回');
  });
  it('混合失败与后续通过不盖掉失败，未执行不显示伪实测、不计入通过数', () => {
    const data = report([
      assertion('v1', 0, { status: 'fail', resolvedExpected: 1 }),
      assertion('v2', 1),
      assertion('v3', '伪实测不得展示', { status: 'not_run', executed: false }),
    ]);
    data.result = 'FAIL'; data.cases[0].result = 'FAIL';
    const dom = renderDom(data), row = dom.el('checks').querySelector('.check')!;
    expect(row.dataset.state).toBe('fail');
    expect(row.textContent).not.toContain('伪实测不得展示');
    expect(row.textContent).toContain('未执行');
    expect(dom.el('case-conclusion').textContent).toContain('1 项断言通过');
    expect(dom.el('case-conclusion').textContent).toContain('1 项未执行');
    row.click();
    expect(dom.el('evidence-panel').querySelectorAll('.evidence-check').map(item => item.dataset.state)).toEqual(['fail', 'pass', 'not_run']);
    expect(dom.el('execution').textContent).toContain('FAIL');
  });
  it('旧说明缺标题和验法时保留完整预期、明确缺口，未绑定项不借证据', () => {
    const data = report([assertion('v1', true)]);
    const check = data.cases[0].acceptance!.document.scenarios[0].checks[0];
    delete check.title; delete check.method;
    const dom = renderDom(data), rows = dom.el('checks').querySelectorAll('.check');
    expect(rows[0].querySelector('.check-name')!.textContent).toBe(check.expectation);
    rows[0].click();
    expect(dom.el('evidence-context').querySelector('.check-method')!.textContent).toContain('未提供验法说明');
    expect(rows[1].dataset.state).toBe('unverified');
    rows[1].click();
    expect(dom.el('evidence-panel').textContent).toContain('未执行或未绑定');
    expect(dom.el('evidence-panel').querySelectorAll('.evidence-check')).toHaveLength(0);
  });
  it('Source和回放的字段、嵌套文本、元素属性能读出实际值，未知结构保留原文', () => {
    const events = [
      assertion('v1', '', { kind: 'field', expect: { label: '名称', value: '' }, actual: { value: '', read_mode: 'value' } }),
      assertion('v2', '动态值', { kind: 'field_value', expect: { field_value: { label: '描述', value: { from_action: 'a1' } } }, actual: { value: '动态值', read_mode: 'text' } }),
      assertion('v3', '正文', { kind: 'text', expect: { text: { contains: '旧值' } }, resolvedExpected: '正文', actual: '页面正文' }),
      assertion('v4', 280, { kind: 'element', expect: { locator: { css: '#panel' }, property: 'clientWidth', op: '==', value: 280 }, actual: { matches: 1, values: [280] } }),
      assertion('v5', 4, { kind: 'unknown', actual: { value: 4, other: '未知结构' } }),
    ];
    const dom = renderDom(report(events)), row = dom.el('checks').querySelector('.check')!;
    const results = row.querySelectorAll('.check-observation');
    expect(results[0].textContent).toContain('""');
    expect(results[1].textContent).toContain('动态值');
    expect(results[2].textContent).toContain('含「正文」');
    expect(results[3].textContent).toContain('280');
    expect(results[3].textContent).not.toContain('找到 1 个元素');
    expect(results[4].textContent).toContain('未知结构');
    row.click();
    expect(dom.el('evidence-panel').textContent).toContain('clientWidth');
    const facts = dom.el('evidence-panel').querySelectorAll('.facts').map(item => item.textContent).join('');
    expect(facts).toContain('正文');
    expect(facts).not.toContain('旧值');
  });
  it('缺失与脱敏截断有明确提示，不展示包装或根据PASS补结果', () => {
    const events = [
      assertion('v1', null, { actualStatus: 'missing', actual: { present: false } }),
      assertion('v2', '掩码', { redacted: true, truncated: true, actual: { present: true, value: '掩码' } }),
    ];
    const dom = renderDom(report(events)), row = dom.el('checks').querySelector('.check')!;
    expect(row.textContent).toContain('缺失');
    expect(row.textContent).toContain('已脱敏');
    expect(row.textContent).toContain('已截断');
    expect(row.textContent).not.toContain('present');
    row.click();
    expect(dom.el('evidence-panel').textContent).toContain('已脱敏');
    expect(dom.el('evidence-panel').textContent).toContain('截断');
  });
  it('API对象和数组期望完整保留，业务literal键不冒充Value描述符', () => {
    const values = [[1, 2], { ok: true }, { literal: '业务值', other: 0 }];
    const events = values.map((value, index) => assertion('v' + index, value, { kind: 'api',
      expect: { path: 'data', op: '==', value }, resolvedExpected: value, actual: value }));
    const dom = renderDom(report(events));
    dom.el('checks').querySelector('.check')!.click();
    const facts = dom.el('evidence-panel').querySelectorAll('.facts');
    values.forEach((value, index) => {
      const fields = facts[index].querySelectorAll('dd');
      const expectedIndex = facts[index].querySelectorAll('dt').findIndex(item => item.textContent === '期望');
      expect(fields[expectedIndex].textContent).toContain(JSON.stringify(value));
    });
  });
  it('Source与Replay的日志action范围按实际输入显示，不能扩成session', () => {
    const events = [
      assertion('v1', 0, { kind: 'console', expect: { check: { noError: true }, scope: 'action' }, actual: { actual: '0 条错误', complete: true } }),
      assertion('v2', 0, { kind: 'console', expect: { console: { check: { noError: true }, scope: 'action' } }, actual: { actual: '0 条错误', complete: true } }),
    ];
    const dom = renderDom(report(events)); dom.el('checks').querySelector('.check')!.click();
    const method = dom.el('evidence-context').querySelector('.check-method')!;
    expect(method.textContent).toContain('日志断言 · action');
    expect(method.textContent).not.toContain('session');
  });
  it('无验收说明的对象断言标题仍显示JSON，不出现object Object', () => {
    const expected = { literal: '业务值', count: 0 };
    const data = report([assertion('v1', expected, { kind: 'api', expect: { path: 'data', op: '==', value: expected }, resolvedExpected: expected, actual: expected })]);
    delete data.cases[0].acceptance; delete data.cases[0].acceptanceCoverage;
    const dom = renderDom(data), row = dom.el('checks').querySelector('.check')!;
    expect(row.querySelector('.check-name')!.textContent).toContain(JSON.stringify(expected));
    expect(row.textContent).not.toContain('[object Object]');
  });
  it('全部场景按标题分组，选择场景后只在清单表头显示一次', () => {
    const events = [assertion('v1', true)];
    const single = report(events);
    single.cases[0].acceptance!.document.scenarios[0].checks = [single.cases[0].acceptance!.document.scenarios[0].checks[0]!];
    single.cases[0].acceptanceCoverage = computeAcceptanceCoverage(single.cases[0].acceptance!.document, events);
    const dom = renderDom(single);
    expect(dom.el('checks').querySelectorAll('.check-scope').map(item => item.textContent)).toEqual(['01 · 安装期间重启恢复']);
    dom.el('scenarios').querySelector('.scenario')!.click();
    expect(dom.el('check-heading').textContent).toBe('01 · 安装期间重启恢复');
    expect(dom.el('checks').querySelectorAll('.check-scope')).toHaveLength(0);

    const multiple = report(events);
    expect(renderDom(multiple).el('checks').querySelectorAll('.check-scope').map(item => item.textContent)).toEqual(['01 · 安装期间重启恢复']);
  });
  it('汇总用例目录突出测试标题，只保留用例编号并隐藏sessionId', () => {
    const data = report([assertion('v1', true)]);
    data.cases[0].id = 's_fff4adab:TC-01';
    data.cases[0].name = '[s_fff4adab] 商品库存恢复';
    const row = renderDom(data).el('cases').querySelector('.case-row')!;
    expect(row.textContent).toContain('商品库存恢复');
    expect(row.textContent).toContain('TC-01');
    expect(row.textContent).not.toContain('s_fff4adab');
  });
});
