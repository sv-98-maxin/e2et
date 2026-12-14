import { describe, expect, it } from 'vitest';
import type { ReportData } from '../shared/report-model.js';
import { renderDom } from './helpers/report-dom.js';

const UI_IMAGE = 'data:image/png;base64,AAAA';
const SHARED_IMAGE = 'data:image/png;base64,BBBB';

function report() {
  const verification = {
    result: 'PASS' as ReportData['result'], scope: 'declared' as 'declared' | 'observed',
    ui: { total: 1, passed: 1 }, support: { total: 1, passed: 1 }, missing: [] as string[],
    triggers: [{ group: 'inventory', kind: 'api' as 'ui' | 'api', status: 'pass' as 'pass' | 'unverified', actionIds: ['prepare'] }],
  };
  const data: ReportData = {
    report_schema_version: 2, title: '库存验收', result: 'PASS', url: '', summary: '', env: 'default',
    sessionId: 'test', toolVersion: 'test', mocked: false,
    cases: [{ id: 'inventory', name: '库存', result: 'PASS',
      steps: [{ index: 1, group: 'inventory', action: '准备库存，再核验页面', status: 'pass', duration: '1s', observation: '',
        actionIds: ['open', 'prepare'], eventIds: ['open', 'prepare', 'ui', 'api', 'shot-ui', 'shot-final'],
        apis: [{ reqId: 'stock-request', method: 'POST', path: '/api/stock', url: 'https://example.test/api/stock', status: '200',
          reqBody: '{"stock":0,"enabled":false,"note":null}', respBody: '{"data":{"stock":0}}', respHeaders: 'Content-Type: application/json' },
          { reqId: 'other-request', method: 'GET', path: '/api/unrelated', url: 'https://example.test/api/unrelated', status: '200', respBody: '无关响应' }],
      }],
      events: [
        { id: 'open', actionId: 'open', sequence: 1, type: 'action', kind: 'open', group: 'inventory', status: 'pass', executed: true, args: { url: 'https://example.test/item' } },
        { id: 'prepare', actionId: 'prepare', sequence: 2, type: 'action', kind: 'execute', group: 'inventory', intent: '准备库存', status: 'pass', executed: true,
          args: { script: 'return fetch("/api/stock", {method: "POST"})' }, actual: { stock: 0, enabled: false, note: null } },
        { id: 'ui', actionId: 'open', sequence: 3, type: 'assert', kind: 'field_value', group: 'inventory', checkId: 'stock-ui', status: 'pass', executed: true,
          expect: { label: '库存', value: 0 }, resolvedExpected: 0, actual: { value: 0 }, actualStatus: 'present' },
        { id: 'shot-ui', actionId: 'open', sequence: 4, type: 'screenshot', kind: 'screenshot', group: 'inventory', status: 'pass' },
        { id: 'api', actionId: 'prepare', sequence: 5, type: 'assert', kind: 'api', group: 'inventory', checkId: 'stock-api', status: 'pass', executed: true,
          expect: { path: 'data.stock', op: '==', value: 0 }, resolvedExpected: 0, actual: 0, actualStatus: 'present', evidence: [{ req_id: 'stock-request' }] },
        { id: 'shot-final', actionId: 'open', sequence: 6, type: 'screenshot', kind: 'screenshot', group: 'inventory', status: 'pass' },
      ],
      images: [{ id: 'ui-image', eventId: 'shot-ui', actionId: 'open', sequence: 4, phase: 'after_checks', label: '库存字段独立取证', src: UI_IMAGE },
        { id: 'shared-image', eventId: 'shot-final', actionId: 'open', sequence: 6, phase: 'after_checks', label: '场景最终画面', src: SHARED_IMAGE }],
      acceptance: { sha256: 'test', frozenAt: 1, document: { schemaVersion: 1, scenarios: [{ id: 'inventory', goal: '库存准备后页面显示 0',
        source: { kind: 'user', text: '库存展示真实 UI' }, preconditions: [], checks: [
          { id: 'stock-ui', title: '页面库存为 0', expectation: '库存字段显示 0' },
          { id: 'stock-api', title: '接口库存为 0', expectation: '接口返回库存 0' },
        ] }] } },
      acceptanceCoverage: { result: 'PASS', total: 2, bound: 2, scenarios: [{ id: 'inventory', goal: '库存准备后页面显示 0', result: 'PASS', checks: [
        { id: 'stock-ui', expectation: '库存字段显示 0', status: 'pass', eventIds: ['ui'] },
        { id: 'stock-api', expectation: '接口返回库存 0', status: 'pass', eventIds: ['api'] },
      ] }] },
    }],
  };
  const testCase = data.cases[0], scenario = testCase.acceptance!.document.scenarios[0];
  testCase.events!.forEach(event => { event.redacted = false; });
  Object.assign(testCase, { verification });
  Object.assign(scenario, { trigger: { kind: 'api', method: 'POST', path: '/api/stock' } });
  Object.assign(scenario.checks[0], { role: 'ui' });
  Object.assign(scenario.checks[1], { role: 'support' });
  const ui = Object.assign(testCase.acceptanceCoverage!.scenarios[0].checks[0], { role: 'ui', imageIds: ['ui-image'], missing: [] as string[] });
  const api = Object.assign(testCase.acceptanceCoverage!.scenarios[0].checks[1], { role: 'support', imageIds: [] as string[], missing: [] as string[] });
  return { data, testCase, verification, scenario, ui, api };
}

function select(dom: ReturnType<typeof renderDom>, id: string) {
  const row = dom.el('checks').querySelectorAll('.check').find(item => item.dataset.planId === id)!;
  expect(row).toBeTruthy(); row.click(); return row;
}

describe('报告证据与结果范围 UI 合同', () => {
  it('Replay 数值nav按n编号匹配真实API证据，不能显示已保存正文未关联', () => {
    const { data, testCase } = report();
    testCase.events!.find(event => event.id === 'api')!.evidence = { req: { path: '/api/stock', nav: 1, call_index: 1 } };
    Object.assign(testCase.steps[0]!.apis![0]!, { nav: 'n1', callIndex: 1 });
    const dom = renderDom(data); select(dom, 'stock-api');
    expect(dom.el('evidence-panel').querySelectorAll('.api-card')).toHaveLength(1);
    expect(dom.el('evidence-panel').textContent).toContain('{"data":{"stock":0}}');
  });
  it('既有报告或用例 BLOCKED 不被局部核销 PASS 覆盖', () => {
    for (const blocked of ['report', 'case']) {
      const { data, testCase } = report();
      if (blocked === 'report') data.result = 'BLOCKED'; else testCase.result = 'BLOCKED';
      expect(renderDom(data).el('coverage').textContent).toContain('验收结论 BLOCKED');
    }
  });
  it('无 acceptance 导致总 BLOCKED 时明确说明验收要求未冻结', () => {
    const { data, testCase } = report();
    delete (testCase as { acceptance?: unknown }).acceptance;
    data.result = 'BLOCKED'; testCase.result = 'BLOCKED';
    testCase.sessionResult = 'PASS';
    testCase.run = { id: 'test', mode: 'source', status: 'PASS', env: 'default', toolVersion: 'test' };
    testCase.verification = { ...testCase.verification!, scope: 'observed', result: 'PASS' };
    const dom = renderDom(data);
    expect(dom.el('execution').textContent).toContain('原始执行结果 PASS');
    expect(dom.el('coverage').textContent).toContain('验收结论 BLOCKED');
    expect(dom.el('coverage').textContent).toContain('UI已核销 1/1');
    expect(dom.el('coverage').textContent).toContain('未冻结验收要求');
    expect(dom.el('case-conclusion').textContent).toContain('未冻结验收要求');
  });
  it('验收结论、原始执行、UI 核销与辅助事实分别计数，不把脚本叫业务动作', () => {
    const { data } = report(), dom = renderDom(data);
    expect(dom.el('execution').textContent).toContain('原始执行结果 PASS');
    expect(dom.el('coverage').textContent).toContain('验收结论 PASS');
    expect(dom.el('coverage').textContent).toContain('已声明验收项');
    expect(dom.el('coverage').textContent).toContain('UI已核销 1/1');
    expect(dom.el('coverage').textContent).toContain('辅助事实 1/1');
    expect(dom.el('counts').textContent).toContain('已执行断言 2/2');
    expect(dom.el('counts').textContent).toContain('UI操作 1');
    expect(dom.el('counts').textContent).toContain('辅助执行 1');
    expect(dom.el('counts').textContent).not.toContain('业务动作');
    expect(dom.el('coverage').textContent).not.toContain('需求覆盖');
  });

  it.each([['request', '请求'], ['api', '响应'], ['data', '数据'], ['console', '日志']])('清单把 %s 标成「%s」，不改检查角色', (kind, label) => {
    const { data, testCase } = report();
    testCase.events!.find(event => event.id === 'api')!.kind = kind;
    const dom = renderDom(data);
    const row = dom.el('checks').querySelector('[data-plan-id="stock-api"]')!;
    expect(row.querySelector('.check-chip.support')?.textContent).toBe(label);
    expect(row.dataset.role).toBe('support');
    expect(dom.el('checks').querySelector('.check-chip.ui')?.textContent).toBe('页面');
  });

  it('同一项有不同记录来源，或没有绑定记录时，不猜来源标签', () => {
    const { data, testCase, api } = report();
    const event = testCase.events!.find(item => item.id === 'api')!;
    testCase.events!.push({ ...event, id: 'request', sequence: 7, kind: 'request' });
    api.eventIds.push('request');
    const check = () => renderDom(data).el('checks').querySelector('[data-plan-id="stock-api"]')!;
    expect(check().querySelectorAll('.check-chip.support')).toHaveLength(0);
    testCase.events = testCase.events!.filter(item => item.id !== 'request' && item.id !== 'api');
    api.eventIds.length = 0;
    expect(check().querySelectorAll('.check-chip.support')).toHaveLength(0);
  });

  it('API 项默认打开请求与响应，展示准确请求、响应、预期实际，不带无关请求或截图', () => {
    const { data } = report(), original = JSON.stringify(data), dom = renderDom(data);
    const row = select(dom, 'stock-api');
    expect(row.dataset.role).toBe('support');
    expect(dom.el('evidence-tab-api').getAttribute('aria-selected')).toBe('true');
    expect(dom.el('evidence-panel').getAttribute('aria-labelledby')).toBe('evidence-tab-api');
    const panel = dom.el('evidence-panel');
    expect(panel.textContent).toContain('请求与响应');
    expect(panel.textContent).toContain('POST https://example.test/api/stock');
    expect(panel.textContent).toContain('{"stock":0,"enabled":false,"note":null}');
    expect(panel.textContent).toContain('{"data":{"stock":0}}');
    expect(panel.textContent).toContain('Content-Type: application/json');
    expect(panel.querySelectorAll('.evidence-check')).toHaveLength(1);
    expect(panel.querySelector('.evidence-check')!.textContent).toContain('期望0');
    expect(panel.querySelector('.evidence-check')!.textContent).toContain('实测0');
    expect(panel.textContent).not.toContain('无关响应');
    expect(panel.querySelectorAll('img')).toHaveLength(0);
    expect(JSON.stringify(data)).toBe(original);
    expect(dom.payload.cases[0].events).toEqual(data.cases[0].events);
    expect(dom.payload.cases[0].images).toEqual(data.cases[0].images);
  });

  it('每次选择 API 都恢复默认面板；UI 项保留字段对照与截图入口', () => {
    const dom = renderDom(report().data);
    select(dom, 'stock-api'); dom.el('evidence-tab-raw').click();
    select(dom, 'stock-ui');
    expect(dom.el('evidence-tab-compare').getAttribute('aria-selected')).toBe('true');
    expect(dom.el('evidence-image').hidden).toBe(false);
    expect(dom.el('evidence-panel').textContent).toContain('库存');
    select(dom, 'stock-api');
    expect(dom.el('evidence-tab-api').getAttribute('aria-selected')).toBe('true');
  });

  it('UI 验收绑定 API PASS 仍未验证，coverage 的缺口和角色不能被断言覆盖', () => {
    const { data, testCase, verification, ui } = report();
    Object.assign(testCase.events![2], { kind: 'api', expect: { path: 'data.stock', value: 0 }, actual: 0, evidence: [{ req_id: 'stock-request' }] });
    Object.assign(ui, { status: 'unverified', imageIds: [], missing: ['UI验收绑定API断言，缺真实页面核验'] });
    verification.result = 'BLOCKED'; verification.ui.passed = 0;
    const dom = renderDom(data), row = select(dom, 'stock-ui');
    expect(row.dataset.state).toBe('unverified');
    expect(row.dataset.role).toBe('ui');
    expect(row.textContent).toContain('缺真实页面核验');
    expect(row.querySelector('.check-observation')!.dataset.state).toBe('pass');
    expect(dom.el('coverage').textContent).toContain('UI已核销 0/1');
    expect(dom.el('evidence-context').textContent).toContain('未验证');
    expect(dom.el('evidence-tab-api').getAttribute('aria-selected')).toBe('true');
  });

  it('coverage 的 FAIL 不被原断言 PASS 重算成通过', () => {
    const { data, verification, ui } = report();
    Object.assign(ui, { status: 'fail', missing: ['独立核验失败'] }); verification.result = 'FAIL'; verification.ui.passed = 0;
    const dom = renderDom(data), row = select(dom, 'stock-ui');
    expect(row.dataset.state).toBe('fail');
    expect(row.textContent).toContain('独立核验失败');
    expect(row.querySelector('.check-observation')!.dataset.state).toBe('pass');
    expect(dom.el('coverage').textContent).toContain('验收结论 FAIL');
    expect(dom.el('execution').textContent).toContain('原始执行结果 PASS');
  });

  it('coverage.imageIds 严格决定核销图片，不能用最后一张共享图抢位', () => {
    const { data } = report(), dom = renderDom(data);
    select(dom, 'stock-ui'); dom.el('evidence-image').click();
    const primary = dom.el('evidence-panel').querySelector('.evidence-primary')!;
    expect(primary.querySelector('img')!.src).toBe(UI_IMAGE);
    expect(primary.textContent).toContain('核销截图');
    expect(primary.querySelectorAll('img').some(image => image.src === SHARED_IMAGE)).toBe(false);
  });

  it.each([[], ['missing-image']])('独立图 %j 缺失时共享画面只作关联展示，标明来源，不填补核销', imageIds => {
    const { data, ui, verification } = report();
    Object.assign(ui, { imageIds, status: 'unverified', missing: ['缺本检查独立截图'] });
    verification.result = 'BLOCKED'; verification.ui.passed = 0;
    const original = JSON.stringify(data), dom = renderDom(data);
    const row = select(dom, 'stock-ui'); dom.el('evidence-image').click();
    expect(row.dataset.state).toBe('unverified');
    const primary = dom.el('evidence-panel').querySelector('.evidence-primary')!;
    expect(primary.textContent).toContain('没有关联到核销截图');
    expect(primary.querySelectorAll('img')).toHaveLength(0);
    const associated = dom.el('evidence-panel').querySelector('.evidence-associated')!;
    expect(associated.textContent).toContain('关联画面');
    expect(associated.textContent).toContain('shot-final');
    expect(associated.textContent).toContain('不计入UI核销');
    expect(JSON.stringify(data)).toBe(original);
    expect(dom.payload.cases[0].images).toEqual(data.cases[0].images);
  });

  it('未声明 acceptance 的 UI 项已有截图时默认展开关联画面，原 BLOCKED 和核销缺口不变', () => {
    const { data, testCase, verification } = report();
    delete testCase.acceptance; delete testCase.acceptanceCoverage;
    data.result = 'BLOCKED'; testCase.result = 'BLOCKED';
    verification.result = 'BLOCKED'; verification.scope = 'observed'; verification.ui.passed = 0;
    verification.missing = ['断言之后缺少有效UI动作截图'];
    const original = JSON.stringify(data), dom = renderDom(data);
    dom.el('checks').querySelectorAll('.check').find(row => row.dataset.eventId === 'ui')!.click();
    dom.el('evidence-image').click();
    const panel = dom.el('evidence-panel'), associated = panel.querySelector('.evidence-associated')!;
    expect(associated.open).toBe(true);
    expect(associated.querySelectorAll('img')).toHaveLength(1);
    expect(associated.textContent).toContain('不计入UI核销');
    expect(panel.querySelector('.evidence-primary')!.textContent).toContain('截图已采集');
    expect(panel.querySelector('.evidence-primary')!.querySelectorAll('img')).toHaveLength(0);
    expect(dom.el('coverage').textContent).toContain('验收结论 BLOCKED');
    expect(dom.el('coverage').textContent).toContain('UI已核销 0/1');
    expect(JSON.stringify(data)).toBe(original);
    expect(dom.payload.cases[0].verification).toEqual(verification);
  });

  it('已核销独立截图仍是主证据，额外关联画面保持折叠', () => {
    const { data } = report(), dom = renderDom(data);
    select(dom, 'stock-ui'); dom.el('evidence-image').click();
    const panel = dom.el('evidence-panel');
    expect(panel.querySelector('.evidence-primary')!.querySelector('img')!.src).toBe(UI_IMAGE);
    expect(panel.querySelector('.evidence-associated')!.open).toBe(false);
    expect(panel.querySelector('.evidence-primary')!.textContent).not.toContain('截图已采集');
  });

  it('没有任何已采集图片时不生成关联画面或声称截图已采集', () => {
    const { data, testCase, ui } = report(); testCase.images = []; ui.imageIds = [];
    const dom = renderDom(data); select(dom, 'stock-ui'); dom.el('evidence-image').click();
    const panel = dom.el('evidence-panel');
    expect(panel.querySelector('.evidence-associated')).toBeNull();
    expect(panel.textContent).not.toContain('截图已采集');
    expect(panel.textContent).toContain('UI独立证据缺失');
  });

  it.each([0, false, null])('脚本/data 辅助项默认展示来源动作、返回与实际 %s，不塞截图', value => {
    const { data, testCase } = report();
    Object.assign(testCase.events![4], { kind: 'data', expect: { source: { global: 'stock' }, equals: value }, resolvedExpected: value,
      actual: { present: true, value }, evidence: [] });
    const dom = renderDom(data); select(dom, 'stock-api');
    const panel = dom.el('evidence-panel'), source = panel.querySelector('.source-action')!;
    expect(source.textContent).toContain('来源动作 prepare');
    expect(source.textContent).toContain('return fetch');
    expect(source.textContent).toContain('"stock":0');
    expect(source.textContent).toContain('"enabled":false');
    expect(source.textContent).toContain('"note":null');
    expect(panel.querySelector('.evidence-check')!.textContent).toContain('实测' + JSON.stringify(value));
    expect(panel.querySelectorAll('img')).toHaveLength(0);
    expect(dom.el('evidence-image').hidden).toBe(true);
  });

  it('旧报告只有绑定与原 PASS 时，范围未知、UI 未核销，执行事实仍保留', () => {
    const { data, testCase, scenario, ui, api } = report();
    delete (testCase as typeof testCase & { verification?: unknown }).verification;
    scenario.checks.forEach(check => { delete (check as typeof check & { role?: string }).role; });
    [ui, api].forEach(check => { delete (check as Partial<typeof check>).role; delete (check as Partial<typeof check>).imageIds; });
    const dom = renderDom(data);
    expect(dom.el('coverage').textContent).toContain('结果范围未知');
    expect(dom.el('coverage').textContent).toContain('UI证据未核销');
    expect(dom.el('case-conclusion').textContent).toContain('UI证据未核销');
    expect(dom.el('execution').textContent).toContain('原始执行结果 PASS');
    const row = select(dom, 'stock-ui');
    expect(row.textContent).toContain('未声明');
    expect(row.dataset.state).toBe('unverified');
    expect(row.querySelector('.check-observation')!.dataset.state).toBe('pass');
    expect(dom.el('coverage').textContent).not.toContain('计划项已核对');
  });

  it('只有 coverage 新字段而没有 verification 时，也不能冒充已核销 UI', () => {
    const { data, testCase } = report(); delete testCase.verification;
    const dom = renderDom(data), row = select(dom, 'stock-ui');
    expect(row.dataset.state).toBe('unverified');
    dom.el('evidence-image').click();
    const primary = dom.el('evidence-panel').querySelector('.evidence-primary')!;
    expect(primary.textContent).toContain('UI证据未核销');
    expect(primary.textContent).not.toContain('本检查核销截图');
    expect(primary.querySelector('img')!.src).toBe(UI_IMAGE);
  });

  it('Replay 门禁 BLOCKED 与原始 session PASS 分开显示，不能把门禁结果说成执行失败', () => {
    const { data, testCase, verification, ui } = report();
    data.result = 'BLOCKED'; testCase.result = 'BLOCKED'; testCase.sessionResult = 'PASS';
    verification.result = 'BLOCKED'; verification.ui.passed = 0;
    Object.assign(ui, { status: 'unverified', imageIds: [], missing: ['缺独立截图'] });
    const dom = renderDom(data);
    expect(dom.el('execution').textContent).toContain('原始执行结果 PASS');
    expect(dom.el('case-status').textContent).toContain('原始执行结果 PASS');
    expect(dom.el('coverage').textContent).toContain('验收结论 BLOCKED');
    expect(dom.payload.cases[0].result).toBe('BLOCKED');
    expect(dom.payload.cases[0].sessionResult).toBe('PASS');
  });

  it('损坏的首个核销图片不挡住后面的有效图片，也不能绕过安全图片源', () => {
    const { data, testCase, ui } = report();
    testCase.images!.push({ id: 'unsafe', eventId: 'shot-ui', actionId: 'open', sequence: 4, src: 'data:image/svg+xml;base64,AAAA' });
    ui.imageIds = ['unsafe', 'ui-image'];
    const dom = renderDom(data); select(dom, 'stock-ui'); dom.el('evidence-image').click();
    const primary = dom.el('evidence-panel').querySelector('.evidence-primary')!;
    expect(primary.querySelector('img')!.src).toBe(UI_IMAGE);
    expect(primary.querySelectorAll('img').some(image => image.src.includes('svg'))).toBe(false);
    expect(dom.payload.cases[0].images).toHaveLength(3);
  });

  it('observed 只表示已观测断言，混入旧用例后整份报告不能冒充已声明完整验收', () => {
    const { data, verification } = report(); verification.scope = 'observed';
    const observed = renderDom(data);
    expect(observed.el('coverage').textContent).toContain('已观测断言');
    expect(observed.el('coverage').textContent).not.toContain('已声明验收项');
    const legacy = structuredClone(data.cases[0]); legacy.id = 'legacy'; legacy.name = '旧执行';
    delete (legacy as typeof legacy & { verification?: unknown }).verification;
    data.cases.push(legacy);
    const mixed = renderDom(data);
    expect(mixed.el('coverage').textContent).toContain('结果范围未知');
    expect(mixed.el('coverage').textContent).toContain('UI证据未核销');
  });

  it('声明 API 触发后仍显示真实 UI 核销，触发未验证与 actionIds 明确展示', () => {
    const { data, verification, ui } = report();
    const passed = renderDom(data); select(passed, 'stock-ui');
    expect(passed.el('evidence-context').textContent).toContain('API触发');
    expect(passed.el('evidence-context').textContent).toContain('已验证');
    expect(passed.el('evidence-context').textContent).toContain('prepare');
    verification.triggers[0].status = 'unverified'; verification.triggers[0].actionIds = [];
    verification.result = 'BLOCKED'; Object.assign(ui, { status: 'unverified', missing: ['声明的API触发未验证'] });
    const blocked = renderDom(data); select(blocked, 'stock-ui');
    expect(blocked.el('evidence-context').textContent).toContain('API触发 · 未验证');
    expect(blocked.el('evidence-context').textContent).not.toContain('API触发 · 已验证');
  });

  it('原 FAIL 和 source/reproduction 诊断不能被新的核销 PASS 洗掉', () => {
    const { data, testCase } = report(); data.result = 'FAIL'; testCase.result = 'FAIL'; testCase.sourceResult = 'FAIL';
    testCase.source = { caseId: 'original', report: '/tmp/original.html', result: 'FAIL', metaMissing: false };
    testCase.failure_diagnoses = [{ run_id: 'original', case_id: 'inventory', status: 'located', origin: 'reproduction', root_cause: '复现定位字段缺失',
      recommendation: '补字段', missing_facts: [], evidence: [{ kind: 'debug', source: 'reproduction', run_id: 'reproduced', facts: { value: null } }] }];
    const dom = renderDom(data);
    expect(dom.el('execution').textContent).toContain('原始执行结果 FAIL');
    expect(dom.el('coverage').textContent).toContain('验收结论 FAIL');
    expect(dom.el('case-status').textContent).toContain('FAIL');
    expect(dom.el('diagnoses').textContent).toContain('复现中定位；原失败待确认');
    expect(dom.payload.cases[0].source.result).toBe('FAIL');
    expect(dom.payload.cases[0].verification.result).toBe('PASS');
  });

  it('execute 时间线标辅助并展示原命令和返回，保留 events/images 事实', () => {
    const { data } = report(), original = JSON.stringify(data), dom = renderDom(data);
    const step = dom.el('steps').querySelectorAll('.step').find(item => item.dataset.eventId === 'prepare')!;
    expect(step.textContent).toContain('辅助执行');
    expect(step.textContent).toContain('return fetch');
    expect(step.textContent).toContain('"stock":0');
    expect(step.textContent).toContain('"enabled":false');
    expect(step.textContent).toContain('"note":null');
    expect(JSON.stringify(data)).toBe(original);
    expect(dom.payload.cases[0].events).toEqual(data.cases[0].events);
    expect(dom.payload.cases[0].images).toEqual(data.cases[0].images);
  });

  it('新 verification、trigger 与 coverage 缺口同样脱敏，原输入不变', () => {
    const { data, verification, scenario, ui, testCase } = report();
    verification.missing.push('Authorization: Bearer verification-secret');
    ui.missing.push('token=coverage-secret');
    Object.assign(scenario, { trigger: { kind: 'api', method: 'POST', path: '/api/stock?token=trigger-secret' } });
    Object.assign(testCase.events![1], { actual: { stock: 0, token: 'action-secret' } });
    testCase.steps[0].apis![0].reqBody = '{"token":"request-secret","stock":0}';
    const original = JSON.stringify(data), dom = renderDom(data); select(dom, 'stock-api');
    for (const secret of ['verification-secret', 'coverage-secret', 'trigger-secret', 'action-secret', 'request-secret']) {
      expect(dom.html).not.toContain(secret);
    }
    expect(dom.el('evidence-panel').textContent).toContain('[REDACTED]');
    expect(JSON.stringify(data)).toBe(original);
    expect(dom.payload.cases[0].verification.ui).toEqual({ total: 1, passed: 1 });
  });

  it('脱敏保留 trigger 的 group/actionIds 身份，不能把合法引用改名后丢失已验证起点', () => {
    const { data, testCase, scenario, verification } = report(), group = 'inventory.token=identity', actionId = 'prepare.token=identity';
    scenario.id = group; testCase.acceptanceCoverage!.scenarios[0].id = group;
    testCase.steps[0].group = group; testCase.events!.forEach(event => { event.group = group; });
    Object.assign(testCase.events![1], { id: actionId, actionId }); testCase.events![4].actionId = actionId;
    testCase.steps[0].actionIds = ['open', actionId];
    testCase.steps[0].eventIds = testCase.steps[0].eventIds!.map(id => id === 'prepare' ? actionId : id);
    verification.triggers[0].group = group; verification.triggers[0].actionIds = [actionId];
    const dom = renderDom(data); select(dom, 'stock-ui');
    expect(dom.el('evidence-context').textContent).toContain('API触发 · 已验证');
    expect(dom.payload.cases[0].verification.triggers[0].group).toBe(group);
    expect(dom.payload.cases[0].verification.triggers[0].actionIds).toEqual([actionId]);
  });
});
