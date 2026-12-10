import { describe, expect, it } from 'vitest';
import { recordingOffsetMs, validRecordingPauses } from '../shared/recording-time.js';
import type { ReportData } from '../shared/report-model.js';
import { renderDom } from './helpers/report-dom.js';

const pauses = [
  { startedAt: 2000, endedAt: 7000, reason: 'awaiting_user' as const },
  { startedAt: 9000, endedAt: 12000, reason: 'off_page_work' as const },
];
function report(): ReportData {
  return { report_schema_version: 2, title: '暂停录像验收', result: 'PASS', url: '', summary: '', env: 'default', sessionId: 'test', toolVersion: 'test', mocked: false,
    cases: [{ id: 'pause', name: '继续提交', result: 'PASS',
      steps: [{ index: 1, action: '提交', status: 'pass', duration: '1s', observation: '', group: 'submit', eventIds: ['a1'], actionIds: ['a1'] }],
      events: [{ id: 'a1', actionId: 'a1', sequence: 1, type: 'action', kind: 'click', intent: '提交', status: 'pass', startedAt: 14000, endedAt: 14500 }],
      images: [], run: { id: 'run', mode: 'source', status: 'PASS', startedAt: 1000, endedAt: 16000 },
      flow: { startedAt: 1000, endedAt: 16000, pauses,
        video: { src: 'data:video/webm;base64,GkXf', mimeType: 'video/webm', durationMs: 7000, width: 1440, height: 900 } },
    }] };
}
describe('暂停录像的原始时间与视频时间', () => {
  it('累计扣除多次暂停，区间内事件落在切口，旧录像映射保持原样', () => {
    expect(recordingOffsetMs(14000, 1000, pauses)).toBe(5000);
    expect(recordingOffsetMs(5000, 1000, pauses)).toBe(1000);
    expect(recordingOffsetMs(10000, 1000, pauses)).toBe(3000);
    expect(recordingOffsetMs(14000, 1000)).toBe(13000);
  });
  it('拒绝重叠、逆序、越界、非有限与非法原因区间', () => {
    expect(validRecordingPauses(pauses, 1000, 16000)).toBe(true);
    for (const value of [null, [{ startedAt: 0, endedAt: 5000, reason: 'awaiting_user' }], [...pauses].reverse(),
      [{ ...pauses[0], endedAt: 1000 }], [{ ...pauses[0], endedAt: Infinity }], [{ ...pauses[0], reason: 'idle' }],
      [{ ...pauses[0], endedAt: 17000 }], [pauses[0], { ...pauses[1], startedAt: 6000 }]]) {
      expect(validRecordingPauses(value, 1000, 16000)).toBe(false);
    }
  });
  it('报告显示保留暂停元数据，章节定位和高亮使用同一个时间映射', () => {
    const data = report(), dom = renderDom(data);
    expect(dom.payload.cases[0].flow.pauses).toEqual(pauses);
    expect(dom.el('case-meta').textContent).toContain('会话总时长');
    dom.el('flow-replay').click();
    const video = dom.el('player').querySelector('video')!;
    const chapter = dom.el('replay-chapters').querySelector('button')!;
    chapter.click();
    expect(video.currentTime).toBe(5);
    expect(chapter.getAttribute('aria-current')).toBe('true');
    expect(dom.el('player').textContent).toContain('回放时长 0:07');
    expect(dom.el('player').textContent).toContain('已跳过空档 0:08');
    expect(dom.el('player').textContent).toContain('等人 0:05、离页工作 0:03');
    expect(data.cases[0].events![0].startedAt).toBe(14000);
  });
});
