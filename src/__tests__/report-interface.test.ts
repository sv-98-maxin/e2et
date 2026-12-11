import { describe, expect, it } from 'vitest';
import type { ReportCase, ReportData } from '../shared/report-model.js';
import { renderDom } from './helpers/report-dom.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
function testCase(id: string, result: ReportCase['result'] = 'PASS'): ReportCase {
  return { id, name: id, result, url: `https://example.test/${id}`, steps: [{ index: 1, action: id, status: result.toLowerCase() as 'pass', duration: '1s', observation: '', group: 'check', eventIds: ['a1', 'as1'], actionIds: ['a1'] }],
    events: [
      { id: 'a1', actionId: 'a1', sequence: 1, type: 'action', kind: 'open', intent: `打开 ${id}`, status: 'pass', executed: true, startedAt: 1000, endedAt: 2000 },
      { id: 'as1', actionId: 'a1', sequence: 2, group: 'check', type: 'assert', kind: 'data', status: result === 'FAIL' ? 'fail' : 'pass', executed: true, expect: { equals: 10 }, resolvedExpected: 10, actual: result === 'FAIL' ? 8 : 10, actualStatus: 'present' },
    ], images: [{ id: 'i1', eventId: 'a1', actionId: 'a1', sequence: 1, src: PNG, phase: 'after_action' }],
    flow: { startedAt: 1000, endedAt: 8000, frames: [{ src: PNG, startedAt: 1000 }, { src: PNG, startedAt: 6000 }] },
  };
}
function report(cases = [testCase('库存', 'FAIL')]): ReportData {
  return { report_schema_version: 2, title: '商品验收', result: 'FAIL', url: '', summary: '', env: 'default', sessionId: 'test', toolVersion: 'test', mocked: false, cases };
}
const WEBM = 'data:video/webm;codecs=vp9;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////FUmpZpkq17GDD0JATYCGQ2hyb21lV0FCQw==';
function videoCase(): ReportCase {
  const flowCase = testCase('录像', 'PASS');
  flowCase.flow = {
    startedAt: 1000, endedAt: 8000,
    video: { src: WEBM, mimeType: 'video/webm;codecs=vp9', durationMs: 7000, width: 1440, height: 900 },
  };
  return flowCase;
}

function acceptanceReport(): ReportData {
  const data = report([testCase('独立验收', 'BLOCKED')]);
  const acceptedCase = data.cases[0], event = acceptedCase.events[1];
  event.group = 'inventory'; event.checkId = 'bound';
  acceptedCase.acceptance = {
    sha256: 'test', frozenAt: 1796035200000,
    document: { schemaVersion: 1, scenarios: [{ id: 'inventory', goal: '库存验收', source: { kind: 'contract', text: '独立验收说明' }, preconditions: [], checks: [
      { id: 'bound', expectation: '已绑定检查' }, { id: 'unrun', expectation: '未执行项保持未验证' },
    ] }] },
  };
  acceptedCase.acceptanceCoverage = { result: 'UNVERIFIED', bound: 1, total: 2, scenarios: [{ id: 'inventory', goal: '库存验收', result: 'UNVERIFIED', checks: [
    { id: 'bound', expectation: '已绑定检查', status: 'pass', eventIds: ['as1'] },
    { id: 'unrun', expectation: '未执行项保持未验证', status: 'not_run', eventIds: [] },
  ] }] };
  return data;
}
describe('报告交互合同', () => {
  it.each(['PASS', 'FAIL', 'BLOCKED'] as const)('测试方补充说明在正文展示，不改变原 %s 或执行事实', result => {
    const data = report([testCase('修复验收', result)]);
    data.result = result;
    data.cases[0].testNotes = '测试方应用补丁并重启 Agent（a7），再从 UI 重试（a8）。\n版本未采集；<b>代码说明</b> token=summary-secret';
    const before = structuredClone(data), dom = renderDom(data);
    const summary = dom.el('context').querySelector('.test-summary');
    expect(summary).not.toBeNull();
    expect(summary!.textContent).toContain('测试说明（测试方补充）');
    expect(summary!.textContent).toContain('测试方应用补丁并重启 Agent（a7）');
    expect(summary!.textContent).toContain('<b>代码说明</b>');
    expect(summary!.querySelector('b')).toBeNull();
    expect(summary!.textContent).not.toContain('summary-secret');
    expect(dom.el('execution').textContent).toContain(result);
    expect(data).toEqual(before);
    expect(dom.payload.cases[0].events).toEqual(before.cases[0].events!.map(event => ({ ...event, redacted: false })));
  });

  it('切换用例清除上一份测试说明，未提供说明时不生成空区块', () => {
    const data = report([testCase('修复验收'), testCase('普通查询')]);
    data.cases[0].testNotes = '测试方换代码后重新验证，提交号未采集。';
    const dom = renderDom(data);
    expect(dom.el('context').textContent).toContain('测试方换代码');
    dom.el('cases').querySelectorAll('.case-row')[1].click();
    expect(dom.el('context').querySelector('.test-summary')).toBeNull();
    expect(dom.el('context').textContent).not.toContain('测试方换代码');
    const withoutNotes = report(); withoutNotes.cases[0].summary = '1/1 业务步骤通过';
    expect(renderDom(withoutNotes).el('context').querySelector('.test-summary')).toBeNull();
  });

  it('失败诊断展示根因与来源，切换案例时不串结论、不改 FAIL', () => {
    const data = report([testCase('库存', 'FAIL'), testCase('查询', 'PASS')]);
    data.cases[0].failure_diagnoses = [{ run_id: 'run-original', case_id: '库存', failure_event_id: 'as1', status: 'located', origin: 'reproduction',
      root_cause: '复现中库存投影少了两个记录', recommendation: '检查投影字段', missing_facts: [], evidence: [{ kind: 'debug', source: 'reproduction', run_id: 'run-diagnostic', evidence_id: 'd-actual', facts: { type: 'undefined' } }] }];
    const dom = renderDom(data);
    expect(dom.el('diagnoses').hidden).toBe(false);
    expect(dom.el('diagnoses').textContent).toContain('复现中定位；原失败待确认');
    expect(dom.el('diagnoses').textContent).toContain('run-diagnostic');
    expect(dom.el('diagnoses').textContent).toContain('复现中库存投影少了两个记录');
    expect(dom.el('execution').textContent).toContain('FAIL');
    dom.el('cases').querySelectorAll('.case-row')[1].click();
    expect(dom.el('diagnoses').hidden).toBe(true); expect(dom.el('diagnoses').textContent).toBe('');
    expect(dom.el('execution').textContent).toContain('FAIL');
  });

  it('默认聚焦验收清单，执行明细只在回放视图中出现', () => {
    const dom = renderDom(report());
    expect(dom.el('check-workspace').hidden).toBe(false);
    expect(dom.el('replay-section').hidden).toBe(true);
    expect(dom.el('steps-detail').open).toBe(false);
    dom.el('flow-replay').click();
    expect(dom.el('check-workspace').hidden).toBe(true);
    expect(dom.el('replay-section').hidden).toBe(false);
    expect(dom.el('steps').textContent).toContain('打开 库存');
  });
  it('验收行按验证点、验法和实际结果排列，顶部不暴露技术入口', () => {
    const dom = renderDom(report());
    const row = dom.el('checks').querySelector('.check')!;
    expect(row.children.map(child => child.className)).toEqual(['check-head', 'check-method', 'check-results']);
    expect(row.children[0].textContent).toContain('10');
    expect(row.children[1].textContent).toContain('实际检查');
    expect(row.children[2].textContent).toContain('8');
    expect(row.children[2].textContent).toContain('失败');
    expect(row.querySelector('.check-observation')!.dataset.state).toBe('fail');
    expect(dom.document.querySelector('.technical-links')).toBe(null);
  });
  it('汇总报告顶部保留来源报告入口，并拒绝非安全协议', () => {
    const data = report();
    data.links = [{ label: '来源报告 s_00000001', url: 'file:///tmp/report.html' }, { label: '坏链接', url: 'javascript:alert(1)' }];
    const dom = renderDom(data);
    const links = dom.el('report-links').querySelectorAll('.source-report-link');
    expect(links.map(link => link.textContent)).toEqual(['来源报告 1']);
    expect(links[0]!.getAttribute('title')).toBe('来源报告 s_00000001');
    expect(links[0]!.getAttribute('href')).toBe('file:///tmp/report.html');
  });
  it('未选择验收行时展示明确引导，选中后才展示证据', () => {
    const dom = renderDom(report());
    expect(dom.el('evidence-tabs').hidden).toBe(true);
    expect(dom.el('evidence-context').textContent).toContain('选择一项验收结果');
    expect(dom.el('evidence-panel').textContent).toContain('没有选中的验收项');
    expect(dom.document.querySelector('#evidence-index')).toBe(null);
    const row = dom.el('checks').querySelector('.check')!;
    row.click();
    expect(row.classList.contains('selected')).toBe(true);
    expect(dom.el('evidence-tabs').hidden).toBe(false);
    expect(dom.el('evidence-panel').textContent).toContain('8');
  });
  it('默认环境不显示，非默认环境才展示标签', () => {
    const defaultDom = renderDom(report());
    expect(defaultDom.el('environment').hidden).toBe(true);
    expect(defaultDom.el('environment').textContent).toBe('');
    const preData = report();
    preData.env = 'pre';
    const preDom = renderDom(preData);
    expect(preDom.el('environment').hidden).toBe(false);
    expect(preDom.el('environment').textContent).toBe('环境 · pre');
  });
  it('切换用例会切换页面地址与证据，整份报告结果不被当前通过用例覆盖', () => {
    const dom = renderDom(report([testCase('库存', 'FAIL'), testCase('查询')]));
    dom.el('cases').querySelectorAll('.case-row')[1].click();
    expect(dom.el('case-name').textContent).toBe('查询');
    expect(dom.el('page-link').getAttribute('href')).toBe('https://example.test/查询');
    expect(dom.el('execution').textContent).toContain('FAIL');
    expect(dom.el('case-status').textContent).toContain('PASS');
    expect(dom.el('evidence-panel').textContent).toContain('没有选中的验收项');
    dom.el('checks').querySelector('.check')!.click();
    expect(dom.el('evidence-panel').textContent).toContain('10');
    expect(dom.el('evidence-panel').textContent).not.toContain('8');
    expect(dom.payload.cases[0].events[1].actual).toBe(8);
  });
  it('单用例不占目录栏，无帧时回放禁用并解释', () => {
    const data = report([testCase('单用例')]);
    delete data.cases[0].flow;
    data.cases[0].images = [];
    const dom = renderDom(data);
    expect(dom.el('directory').hidden).toBe(true);
    expect(dom.el('flow-replay').disabled).toBe(true);
    expect(dom.el('flow-replay').title).toContain('至少需要两帧');
  });
  it('页面不再重复展示预期来源和未核销免责声明', () => {
    const passedData = report([testCase('通过', 'PASS')]);
    passedData.result = 'PASS';
    const passed = renderDom(passedData);
    expect(passed.el('boundary').textContent).toBe('');
    expect(passed.document.querySelector('#report-footer')).toBe(null);
    expect(passed.document.querySelector('#scope-note')).toBe(null);

    const incomplete = renderDom(acceptanceReport());
    expect(incomplete.document.querySelector('#report-footer')).toBe(null);
    expect(incomplete.document.querySelector('#scope-note')).toBe(null);
    expect(incomplete.el('checks').textContent).toContain('未验证');
  });
  it('CSP 放行内嵌录像与截图的 data 源，其余保持 none', () => {
    const { html } = renderDom(report([videoCase()]));
    const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)![1];
    expect(csp).toContain('img-src data:');
    expect(csp).toContain('media-src data:');
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain('connect-src');
  });
  it('不在主视图重复验收场景，只为真实覆盖缺口提示', () => {
    const data = acceptanceReport();
    data.cases[0].coverage = { plan: ['库存验收'], executed: ['库存验收'], missing: [], unplanned: [] };
    const dom = renderDom(data), context = dom.el('context');
    expect(context.querySelector('.scope-details')).toBe(null);
    expect(context.querySelector('.scope-card')).toBe(null);
    expect(context.querySelector('.scope-source')).toBe(null);
    expect(context.querySelector('.coverage-boundary')).toBe(null);
    expect(dom.el('checks').querySelectorAll('.check')).toHaveLength(2);
    expect(dom.el('checks').textContent).toContain('库存验收');

    data.cases[0].coverage = { plan: ['库存验收', '审批详情'], executed: ['库存验收'], missing: ['审批详情'], unplanned: ['补充场景'] };
    const gap = renderDom(data).el('context');
    expect(gap.textContent).toContain('覆盖缺口');
    expect(gap.textContent).toContain('审批详情');
    expect(gap.textContent).toContain('补充场景');
  });
  it('默认使用浅色主题，手动切换后进入深色', () => {
    const dom = renderDom(report());
    expect(dom.document.documentElement.dataset.theme).toBe('light');
    expect(dom.el('theme').textContent).toBe('深色');
    dom.el('theme').click();
    expect(dom.document.documentElement.dataset.theme).toBe('dark');
    expect(dom.el('theme').textContent).toBe('浅色');
  });
  it('预览只保留关闭图标，并支持按钮和蒙层关闭', () => {
    const dom = renderDom(report());
    dom.el('checks').querySelector('.check')!.click();
    dom.el('evidence-image').click();
    dom.el('evidence-panel').querySelector('.image-open')!.click();
    const dialog = dom.el('dialog');
    expect(dialog.open).toBe(true);
    expect(dialog.querySelectorAll('button')).toHaveLength(1);
    expect(dom.el('dialog-close').getAttribute('aria-label')).toBe('关闭');
    expect(dom.el('dialog-close').querySelector('svg')).not.toBe(null);
    dom.el('dialog-body').dispatch('click');
    expect(dialog.open).toBe(true);
    dom.el('dialog-close').click();
    expect(dialog.open).toBe(false);
    dom.el('evidence-panel').querySelector('.image-open')!.click();
    dialog.dispatch('pointerdown', { target: dialog });
    dialog.dispatch('click', { target: dialog });
    expect(dialog.open).toBe(false);
  });
  it('验收行使用业务描述与可读结果，技术 selector 只留在证据区', () => {
    const data = report([testCase('上传列表', 'PASS')]);
    const event = data.cases[0].events[1];
    event.kind = 'element';
    event.expect = { locator: { css: '.next-upload-list-item' }, property: 'count', op: '==', value: 1 };
    event.resolvedExpected = 1;
    event.actual = { matches: 1 };
    data.result = 'PASS';
    const dom = renderDom(data);
    const row = dom.el('checks').querySelector('.check')!;
    expect(row.querySelector('.check-name')!.textContent).toContain('页面元素数量');
    expect(row.querySelector('.check-head')!.textContent).toContain('打开 上传列表');
    expect(row.querySelector('.check-name')!.textContent).not.toContain('.next-upload-list-item');
    expect(row.textContent).toContain('找到 1 个元素');
    expect(row.textContent).not.toContain('{"matches":1}');
    row.click();
    expect(dom.el('evidence-panel').textContent).toContain('.next-upload-list-item');
  });
  it('样式断言用业务语言展示期望和实测，不把 CSS 返回值糊到清单里', () => {
    const data = report([testCase('任务行', 'PASS')]);
    const event = data.cases[0].events[1];
    event.kind = 'style';
    event.expect = { locator: { css: 'td span.whitespace-pre-wrap' }, property: 'white-space', equals: 'pre-wrap' };
    event.resolvedExpected = 'pre-wrap';
    event.actual = { matches: 1, values: ['pre-wrap'] };
    const dom = renderDom(data);
    const row = dom.el('checks').querySelector('.check')!;
    expect(row.textContent).toContain('文字保留换行');
    expect(row.textContent).toContain('保留换行并自动换行');
    expect(row.textContent).toContain('已保留换行并自动换行');
    expect(row.textContent).not.toContain('pre-wrap');
    expect(row.textContent).not.toContain('matches');
    row.click();
    expect(dom.el('evidence-panel').textContent).toContain('保留换行并自动换行');
    expect(dom.el('evidence-panel').textContent).toContain('已保留换行并自动换行');
  });
  it('回放只展示用例名，不重复解释截图和视频', () => {
    const dom = renderDom(report());
    dom.el('flow-replay').click();
    expect(dom.el('replay-case-name').textContent).toBe('库存');
    expect(dom.el('player').textContent).not.toContain('不是视频文件');
  });
  it('有录像时用原生播放器，章节跳到真实秒数并高亮', () => {
    const data = report([videoCase()]);
    data.cases[0].events.push({ id: 'd1', sequence: 3, type: 'observation', kind: 'debug:paused', status: 'pass', startedAt: 5000, endedAt: 6000 } as never);
    const dom = renderDom(data);
    expect(dom.el('flow-replay').disabled).toBe(false);
    dom.el('flow-replay').click();
    const video = dom.document.querySelector('video')!;
    expect(video).not.toBe(null);
    expect(video.getAttribute('controls')).toBe('');
    expect(video.getAttribute('playsinline')).toBe('');
    expect(dom.document.querySelector('#replay-play')).toBe(null);
    const speed = dom.el('replay-speed');
    expect(speed.querySelectorAll('option').map(option => option.value)).toEqual(['0.5', '1', '1.5', '2', '3']);
    expect(speed.value).toBe('1');
    speed.value = '3'; speed.dispatch('change');
    expect(video.playbackRate).toBe(3);
    const chapters = dom.el('replay-chapters').querySelectorAll('.chapter');
    expect(chapters.map(chapter => chapter.textContent)).toEqual(['01打开 录像通过', '02调试 · 命中断点通过']);
    chapters[1].click();
    expect(video.currentTime).toBe(4);
    expect(chapters[1].getAttribute('aria-current')).toBe('true');
    expect(dom.el('player').textContent).toContain('录像 1440×900');
    expect(dom.el('player').textContent).toContain('video/webm;codecs=vp9');
    expect(dom.el('player').textContent).not.toContain('帧数上限');
  });
  it('录像数据不是合法 WebM 时回落到帧回放', () => {
    const data = report([videoCase()]);
    data.cases[0].flow!.video!.src = 'data:video/webm;base64,!!!!';
    data.cases[0].flow!.frames = [1000, 2000, 3000, 4000].map(startedAt => ({ src: PNG, startedAt }));
    data.cases[0].flow!.truncated = true;
    const dom = renderDom(data);
    dom.el('flow-replay').click();
    expect(dom.document.querySelector('video')).toBe(null);
    expect(dom.el('replay-play').getAttribute('aria-label')).toBe('播放');
    const speed = dom.el('replay-speed');
    speed.value = '2'; speed.dispatch('change');
    dom.el('replay-play').click();
    dom.advanceTime(1000);
    expect(dom.el('replay-time').textContent).toContain('0:02 / 0:03');
    expect(dom.el('player').textContent).toContain('帧数上限');
  });
  it('只有损坏录像且没有帧时回放禁用', () => {
    const data = report([videoCase()]);
    data.cases[0].flow!.video!.src = 'not-a-video';
    data.cases[0].images = [];
    const dom = renderDom(data);
    expect(dom.el('flow-replay').disabled).toBe(true);
  });
  it('播放器放大后蒙层关闭会归还播放器并停止播放', () => {
    const dom = renderDom(report());
    dom.el('flow-replay').click();
    expect(dom.el('replay-play').getAttribute('aria-label')).toBe('播放');
    expect(dom.el('replay-play').querySelector('svg')).not.toBe(null);
    expect(dom.el('replay-fullscreen').getAttribute('aria-label')).toBe('全屏');
    expect(dom.el('replay-fullscreen').querySelector('svg')).not.toBe(null);
    dom.el('replay-play').click();
    expect(dom.el('replay-play').getAttribute('aria-label')).toBe('暂停');
    dom.advanceTime(1000);
    expect(dom.el('replay-time').textContent).toContain('0:01');
    dom.el('replay-fullscreen').click();
    expect(dom.el('dialog').open).toBe(true);
    expect(dom.el('dialog-body').contains(dom.el('player'))).toBe(true);
    expect(dom.el('replay-fullscreen').getAttribute('aria-label')).toBe('退出全屏');
    dom.el('replay-fullscreen').click();
    expect(dom.el('dialog').open).toBe(false);
    expect(dom.el('player-home').contains(dom.el('player'))).toBe(true);
    expect(dom.el('replay-fullscreen').getAttribute('aria-label')).toBe('全屏');
    dom.el('replay-fullscreen').click();
    dom.el('dialog-body').dispatch('click');
    expect(dom.el('dialog').open).toBe(true);
    dom.el('dialog').dispatch('pointerdown'); dom.el('dialog').dispatch('click');
    expect(dom.el('dialog').open).toBe(false);
    expect(dom.el('player-home').contains(dom.el('player'))).toBe(true);
    expect(dom.el('replay-fullscreen').getAttribute('aria-label')).toBe('全屏');
    expect(dom.pendingTimers()).toBe(0);
  });
  it('有验收说明时未执行项独立成行，不借用其他断言', () => {
    const dom = renderDom(acceptanceReport());
    expect(dom.el('check-workspace').hidden).toBe(false);
    dom.el('checks').querySelectorAll('.check')[1].click();
    expect(dom.el('evidence-context').textContent).toContain('未执行项保持未验证');
    expect(dom.el('evidence-panel').textContent).toContain('未执行或未绑定');
    expect(dom.el('evidence-context').textContent).not.toContain('已绑定检查');
    dom.el('evidence-image').click();
    expect(dom.el('evidence-panel').textContent).toContain('没有截图');
  });
  it('同一验收项绑定多条断言时，缺 resolvedExpected 也能渲染', () => {
    const data = acceptanceReport(), testCase = data.cases[0];
    const extra = structuredClone(testCase.events[1]);
    extra.id = 'as2'; extra.checkId = 'bound'; extra.resolvedExpected = undefined; extra.expect = { contains: '存在' };
    testCase.events.push(extra);
    testCase.acceptanceCoverage!.scenarios[0].checks[0].eventIds.push('as2');
    const dom = renderDom(data);
    dom.el('checks').querySelectorAll('.check')[1].click();
    expect(dom.el('evidence-context').textContent).toContain('未执行项保持未验证');
    expect(dom.el('checks').textContent).toContain('已绑定检查');
  });
  it('汇总用例缺 URL 时不借用其他来源页面', () => {
    const data = report([testCase('无地址')]);
    delete data.cases[0].url;
    data.url = '';
    const dom = renderDom(data);
    expect(dom.el('page-link').getAttribute('href')).toBe(null);
    expect(dom.el('page-link').textContent).toContain('未记录');
  });
});
