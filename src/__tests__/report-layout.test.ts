import { describe, expect, it } from 'vitest';
import type { ReportCase, ReportData, ReportEvent } from '../shared/report-model.js';
import { renderDom } from './helpers/report-dom.js';

function assertion(id: string, status: ReportEvent['status'], actual: unknown, expected: unknown = actual): ReportEvent {
  return { id, sequence: Number(id.replace(/\D/g, '')) || 1, type: 'assert', kind: 'data', group: 'checks',
    status, executed: status !== 'not_run', actual, actualStatus: 'present', expect: { equals: expected }, resolvedExpected: expected };
}

function testCase(id: string, events: ReportEvent[], result: ReportCase['result'] = 'FAIL'): ReportCase {
  return { id, name: id, result, steps: [], events };
}

function report(cases: ReportCase[]): ReportData {
  return { title: '报告布局验收', result: 'FAIL', summary: '', mocked: false, cases };
}

function scenarioReport(): ReportData {
  const events = [
    { ...assertion('e1', 'pass', '标记相同'), group: '菜单' },
    { ...assertion('e2', 'pass', '插入标签'), group: '菜单' },
    { ...assertion('e3', 'fail', '标记相同', '返回链接'), group: '发送' },
    { ...assertion('e4', 'pass', '带上上下文'), group: '发送' },
    { ...assertion('e5', 'pass', '带上提示词'), group: '发送' },
    { ...assertion('e6', 'pass', '详情可读'), group: '详情' },
  ];
  return report([testCase('六项验收', events)]);
}

describe('报告布局数据与交互反例', () => {
  it('统计以当前清单核销状态计数，原断言 PASS 不冒充 UI 已核销', () => {
    const current = testCase('缺独立截图', [assertion('e1', 'pass', 0)], 'BLOCKED');
    current.verification = { result: 'BLOCKED', scope: 'observed', ui: { total: 1, passed: 0 }, support: { total: 0, passed: 0 },
      missing: ['缺独立截图'], triggers: [], checks: [{ id: 'e1', role: 'ui', status: 'unverified', eventIds: ['e1'], missing: ['缺独立截图'] }] };
    const dom = renderDom(report([current]));
    const stats = dom.el('stats-bar').querySelectorAll('.stat-number').map(item => item.textContent);
    expect(stats).toEqual(['0', '0', '1', '1']);
    expect(dom.el('checks').querySelector('.check')!.dataset.state).toBe('unverified');
  });

  it('未执行且尚未绑定断言的声明项也计入全部与未核销', () => {
    const current = testCase('未执行项', [], 'BLOCKED');
    current.acceptance = { sha256: 'test', frozenAt: 1, document: { schemaVersion: 1, scenarios: [{ id: 'checks', goal: '提交',
      source: { kind: 'user', text: '提交' }, preconditions: [], checks: [{ id: 'submit', role: 'ui', expectation: '提交成功' }] }] } };
    const dom = renderDom(report([current]));
    expect(dom.el('stats-bar').querySelectorAll('.stat-number').map(item => item.textContent)).toEqual(['0', '0', '1', '1']);
  });

  it('筛选通过项后，选中行和右侧证据不能残留失败项', () => {
    const dom = renderDom(report([testCase('混合结果', [assertion('e1', 'fail', '失败实测', '期望'), assertion('e2', 'pass', '通过实测')])]));
    dom.el('checks').querySelector('.check-open')!.click();
    expect(dom.el('evidence-panel').textContent).toContain('失败实测');
    dom.el('stats-bar').querySelectorAll('.stat-item')[1]!.click();
    expect(dom.el('checks').querySelectorAll('.check').map(item => item.dataset.state)).toEqual(['pass']);
    expect(dom.el('checks').querySelectorAll('.selected')).toHaveLength(0);
    expect(dom.el('evidence-tabs').hidden).toBe(true);
    dom.el('checks').querySelector('.check-open')!.click();
    expect(dom.el('evidence-panel').textContent).toContain('通过实测');
    expect(dom.el('evidence-panel').textContent).not.toContain('失败实测');
  });

  it('无匹配项时清空旧证据并显示筛选空态', () => {
    const dom = renderDom(report([testCase('只有失败', [assertion('e1', 'fail', '旧失败', '期望')])]));
    dom.el('checks').querySelector('.check-open')!.click();
    expect(dom.el('evidence-panel').textContent).toContain('旧失败');
    dom.el('stats-bar').querySelectorAll('.stat-item')[1]!.click();
    expect(dom.el('checks').textContent).toContain('没有匹配');
    expect(dom.el('evidence-panel').textContent).not.toContain('旧失败');
  });

  it('切换用例会刷新统计和场景，不带走上个用例的证据', () => {
    const dom = renderDom(report([
      testCase('一个失败', [assertion('e1', 'fail', '旧实测', '期望')]),
      testCase('两个失败', [assertion('e1', 'fail', '新实测', '期望'), assertion('e2', 'fail', 2, 3)]),
    ]));
    dom.el('scenarios').querySelector('.scenario')!.click();
    dom.el('checks').querySelector('.check-open')!.click();
    expect(dom.el('evidence-panel').textContent).toContain('旧实测');
    dom.el('cases').querySelectorAll('.case-row')[1]!.click();
    expect(dom.el('stats-bar').querySelectorAll('.stat-number').map(item => item.textContent)).toEqual(['2', '0', '0', '2']);
    expect(dom.el('check-heading').textContent).toBe('全部场景 · 验收清单');
    expect(dom.el('evidence-tabs').hidden).toBe(true);
    dom.el('checks').querySelector('.check-open')!.click();
    expect(dom.el('evidence-panel').textContent).toContain('新实测');
    expect(dom.el('evidence-panel').textContent).not.toContain('旧实测');
  });

  it('场景导航直接显示业务目标，点场景只切清单，点验收项才开证据', () => {
    const current = testCase('场景导航', [], 'BLOCKED');
    const goals = ['在业务服务菜单找到创建需求入口', '发送后自动建单并返回需求链接'];
    current.acceptance = { sha256: 'test', frozenAt: 1, document: { schemaVersion: 1, scenarios: goals.map((goal, index) => ({
      id: `scope-${index}`, goal, source: { kind: 'user' as const, text: goal }, preconditions: [],
      checks: [{ id: `check-${index}`, title: `验证：${goal}`, expectation: goal }],
    })) } };
    const dom = renderDom(report([current]));
    const buttons = dom.el('scenarios').querySelectorAll('.scenario');
    expect(buttons.map(button => button.querySelector('.scenario-name')?.textContent)).toEqual(goals);
    expect(dom.el('scenarios').querySelectorAll('.sr-only')).toHaveLength(0);
    expect(buttons[1]!.getAttribute('aria-label')).toBe(`${goals[1]} · 未验证`);
    dom.el('checks').querySelector('.check-open')!.click();
    expect(dom.el('evidence-tabs').hidden).toBe(false);
    buttons[1]!.click();
    expect(buttons[1]!.getAttribute('aria-current')).toBe('true');
    expect(dom.el('check-heading').textContent).toBe(`02 · ${goals[1]}`);
    expect(dom.el('checks').querySelectorAll('.check').map(row => row.dataset.planId)).toEqual(['check-1']);
    expect(dom.el('checks').querySelectorAll('.selected')).toHaveLength(0);
    expect(dom.el('evidence-tabs').hidden).toBe(true);
    expect(dom.document.documentElement.dataset.workspacePanel).toBe('checks');
    dom.el('checks').querySelector('.check-open')!.click();
    expect(dom.el('checks').querySelector('.selected')?.dataset.planId).toBe('check-1');
    expect(dom.el('evidence-context').querySelector('.evidence-scope')?.textContent).toBe(`02 · ${goals[1]}`);
  });

  it('全部场景按归属展示六项，返回全部后不夹带上一场景的证据', () => {
    const dom = renderDom(scenarioReport());
    const groups = () => dom.el('checks').querySelectorAll('.check-group');
    const all = dom.el('scenarios').querySelector('.scenario-all');
    expect(all?.getAttribute('aria-current')).toBe('true');
    expect(dom.el('evidence-tabs').hidden).toBe(true);
    expect(groups().map(group => group.querySelector('.check-scope')?.textContent)).toEqual(['01 · 菜单', '02 · 发送', '03 · 详情']);
    expect(groups().map(group => group.querySelectorAll('.check').filter(row => !row.hidden).length)).toEqual([2, 3, 1]);
    expect(dom.el('scenarios').querySelectorAll('.scenario-count').map(count => count.textContent)).toEqual(['6', '2', '3', '1']);
    dom.el('scenarios').querySelectorAll('.scenario')[1]!.click();
    expect(dom.el('check-count').textContent).toBe('3 项');
    expect(dom.el('checks').querySelectorAll('.check').map(row => row.dataset.eventId)).toEqual(['e3', 'e4', 'e5']);
    dom.el('checks').querySelector('.check-open')!.click();
    all!.click();
    expect(groups().map(group => group.querySelectorAll('.check').length)).toEqual([2, 3, 1]);
    expect(dom.el('evidence-tabs').hidden).toBe(true);
  });

  it('清单搜索只取当前场景，顶部状态筛选回到全部场景', () => {
    const dom = renderDom(scenarioReport());
    dom.el('scenarios').querySelectorAll('.scenario')[1]!.click();
    dom.el('search').value = '标记相同'; dom.el('search').dispatch('input');
    expect(dom.el('checks').querySelectorAll('.check').map(row => row.dataset.eventId)).toEqual(['e3']);
    expect(dom.el('check-count').textContent).toBe('1 / 3 项');
    expect(dom.el('evidence-tabs').hidden).toBe(true);
    dom.el('stats-bar').querySelectorAll('.stat-item')[1]!.click();
    expect(dom.el('scenarios').querySelector('.scenario-all')?.getAttribute('aria-current')).toBe('true');
    expect(dom.el('search').value).toBe('');
    expect(dom.el('checks').querySelectorAll('.check').map(row => row.dataset.eventId)).toEqual(['e1', 'e2', 'e4', 'e5', 'e6']);
    expect(dom.el('check-count').textContent).toBe('5 / 6 项');
  });

  it('不同场景同名且未绑定的检查只能选中一项', () => {
    const current = testCase('重复检查编号', []);
    current.acceptance = { sha256: 'test', frozenAt: 1, document: { schemaVersion: 1, scenarios: ['first', 'second'].map(id => ({
      id, goal: id, source: { kind: 'user' as const, text: id }, preconditions: [], checks: [{ id: 'same', title: id, expectation: id }],
    })) } };
    const dom = renderDom(report([current]));
    dom.el('checks').querySelectorAll('.check')[1]!.click();
    const selected = dom.el('checks').querySelectorAll('.selected');
    expect(selected).toHaveLength(1);
    expect(selected[0]!.textContent).toContain('second');
  });

  it('值对比保留数字与字符串的区别', () => {
    const dom = renderDom(report([testCase('类型不等', [assertion('e1', 'fail', 0, '0')])]));
    dom.el('checks').querySelector('.check-open')!.click();
    const values = dom.el('evidence-panel').querySelectorAll('.value-block-value').map(item => item.textContent);
    expect(values).toEqual(['"0"', '0']);
  });

  it('包含条件已通过时，不生成把整段文本判成不等的差分', () => {
    const event = assertion('e1', 'pass', '蓝色商品已加载', '蓝色');
    event.kind = 'text'; event.expect = { contains: '蓝色' };
    const dom = renderDom(report([testCase('包含通过', [event], 'PASS')]));
    dom.el('checks').querySelector('.check')!.click();
    expect(dom.el('evidence-panel').querySelectorAll('.value-diff')).toHaveLength(0);
  });

  it('同一验收项先通过后失败时，分别显示每条断言的原始对比', () => {
    const first = assertion('e1', 'pass', 0), second = assertion('e2', 'fail', false, true);
    first.checkId = 'combined'; second.checkId = 'combined';
    const current = testCase('组合检查', [first, second]);
    current.acceptance = { sha256: 'test', frozenAt: 1, document: { schemaVersion: 1, scenarios: [{ id: 'checks', goal: '组合检查',
      source: { kind: 'user', text: '两个条件' }, preconditions: [], checks: [{ id: 'combined', role: 'support', expectation: '两个条件都通过' }] }] } };
    const dom = renderDom(report([current]));
    dom.el('checks').querySelector('.check-open')!.click();
    expect(dom.el('evidence-panel').querySelectorAll('.value-block-value').map(item => item.textContent)).toEqual(['0', '0', 'true', 'false']);
    expect(dom.el('evidence-panel').querySelectorAll('.value-diff')).toHaveLength(1);
  });

  it('Markdown 复制保留全部绑定断言，权限失败时展示可复制原文', async () => {
    const first = assertion('e1', 'pass', 0), second = assertion('e2', 'fail', null, false);
    first.checkId = 'combined'; second.checkId = 'combined';
    const current = testCase('组合检查', [first, second]);
    current.acceptance = { sha256: 'test', frozenAt: 1, document: { schemaVersion: 1, scenarios: [{ id: 'checks', goal: '组合检查',
      source: { kind: 'user', text: '两个条件' }, preconditions: [], checks: [{ id: 'combined', role: 'support', expectation: '两个条件都通过' }] }] } };
    let copied = '';
    const dom = renderDom(report([current]), { writeClipboard: async text => { copied = text; throw new Error('NotAllowedError'); } });
    dom.el('checks').querySelector('.check-open')!.click();
    dom.el('evidence-context').querySelector('.evidence-copy')!.click();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(copied).toContain('断言 e1'); expect(copied).toContain('断言 e2');
    expect(copied).toContain('实测：0'); expect(copied).toContain('实测：null');
    const fallback = dom.el('evidence-context').querySelector('.copy-fallback')!;
    expect(fallback.hidden).toBe(false); expect(fallback.textContent).toBe(copied);
    expect(dom.el('evidence-context').querySelector('.evidence-copy')!.textContent).toBe('已选中，请复制');
  });

  it('键盘导航和搜索只选择当前可见的检查', () => {
    const dom = renderDom(report([testCase('混合结果', [assertion('e1', 'pass', '已通过'), assertion('e2', 'fail', '第一个失败'), assertion('e3', 'fail', '第二个失败')])]));
    dom.document.dispatch('keydown', { target: dom.document.body, key: 'j', preventDefault() {} });
    expect(dom.el('checks').querySelector('.selected')!.dataset.eventId).toBe('e2');
    dom.document.dispatch('keydown', { target: dom.document.body, key: 'j', preventDefault() {} });
    expect(dom.el('checks').querySelector('.selected')!.dataset.eventId).toBe('e3');
    dom.el('search').value = '第二个失败'; dom.el('search').dispatch('input');
    expect(dom.el('checks').querySelector('.selected')!.dataset.eventId).toBe('e3');
    dom.el('search').value = '已通过'; dom.el('search').dispatch('input');
    expect(dom.el('checks').querySelectorAll('.check')).toHaveLength(1);
    expect(dom.el('checks').querySelectorAll('.selected')).toHaveLength(0);
    expect(dom.el('evidence-panel').textContent).not.toContain('第二个失败');
    dom.document.dispatch('keydown', { target: dom.document.body, key: 'j', preventDefault() {} });
    expect(dom.el('evidence-panel').textContent).toContain('已通过');
  });

  it('全流程回放独占视图，退出后恢复原检查和证据标签', () => {
    const current = testCase('回放', [assertion('e1', 'fail', 0, 1), assertion('e2', 'fail', 3, 2)]);
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
    current.flow = { startedAt: 1, endedAt: 2, frames: [{ src: image, startedAt: 1 }, { src: image, startedAt: 2 }] };
    const dom = renderDom(report([current]));
    const replay = dom.el('replay-section'), opener = dom.el('flow-replay');
    expect(dom.el('center').contains(replay)).toBe(false);
    expect(dom.el('evidence-tabs').querySelector('[aria-controls="replay-section"]')).toBeNull();
    dom.el('checks').querySelector('.check-open')!.click();
    dom.el('evidence-tab-raw').click();
    const selected = dom.el('checks').querySelector('.selected'), raw = dom.el('evidence-panel').querySelector('.raw-json');
    expect(raw?.textContent).toContain('"id": "e1"');

    opener.click();
    expect(dom.el('report-view').hidden).toBe(true);
    expect(replay.hidden).toBe(false);
    expect(dom.el('replay-case-name').textContent).toBe('回放');
    expect(opener.getAttribute('aria-expanded')).toBe('true');
    expect(dom.document.activeElement).toBe(dom.el('replay-title'));
    dom.document.dispatch('keydown', { target: dom.el('replay-title'), key: 'j' });
    expect(dom.el('checks').querySelector('.selected')).toBe(selected);

    dom.el('replay-play').click();
    dom.el('close-replay').click();
    expect(replay.hidden).toBe(true);
    expect(dom.el('report-view').hidden).toBe(false);
    expect(dom.pendingTimers()).toBe(0);
    expect(dom.el('evidence-tab-raw').getAttribute('aria-selected')).toBe('true');
    expect(dom.el('evidence-panel').querySelector('.raw-json')).toBe(raw);
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    expect(dom.document.activeElement).toBe(opener);

    opener.click();
    dom.document.dispatch('keydown', { target: dom.el('replay-title'), key: 'Escape', preventDefault() {} });
    expect(replay.hidden).toBe(true);
    expect(dom.el('report-view').hidden).toBe(false);
  });
});
