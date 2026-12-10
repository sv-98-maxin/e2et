import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { readReportFlow } from '../flow.js';
import { mergeReports } from '../merge.js';
import { generateSessionReport } from '../session.js';
import { linkedPath } from '../../path-safety.js';
import { appendTraceEvent, writeSessionStart, writeSessionEnd } from '../../daemon/trace.js';

const SID = 's_00000001';
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02]);

function flowDir(home: string, sid = SID): string {
  const dir = path.join(home, 'workspace', 'flow', sid);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function writeFlow(home: string, manifest: unknown, video: Buffer | null = WEBM, sid = SID) {
  const dir = flowDir(home, sid);
  if (video) fs.writeFileSync(path.join(dir, 'flow.webm'), video, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 });
  return dir;
}

const descriptor = {
  file: 'flow.webm', mimeType: 'video/webm;codecs=vp9', durationMs: 7000, width: 1440, height: 900,
  sha256: createHash('sha256').update(WEBM).digest('hex'),
};

function writeSession(home: string, sid: string): string {
  writeSessionStart({ session_id: sid, env: 'default', tool_version: 'test', auth_source: 'imported', browser_source: 'managed' });
  appendTraceEvent(sid, { t: 'navigation', id: 'n1', to: 'http://example.test/app', from: 'about:blank' });
  appendTraceEvent(sid, { t: 'action', id: 'a1', ts: 1, kind: 'open', intent: '打开记录', group: 'load', nav: 'n1', args: { url: 'http://example.test/app' }, result: { ok: true }, settled_by: [], requests: [] });
  appendTraceEvent(sid, { t: 'debug', id: 'd1', ts: 2, session_id: sid, op: 'paused', data: { intent: '点击保存后暂停' } });
  appendTraceEvent(sid, { t: 'assert', id: 'as1', ts: 3, after: 'a1', group: 'load', kind: 'text', expect: { contains: '已保存' }, actual: '已保存', pass: true, executed: true, evidence: [] });
  writeSessionEnd(sid, 'pass', { asserts: { total: 1, pass: 1 } });
  writeFlow(home, { startedAt: 1000, endedAt: 8000, video: descriptor }, WEBM, sid);
  return sid;
}

let home: string, previous: string | undefined;
beforeEach(() => { previous = process.env.E2ET_HOME; home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'flow-video-')); process.env.E2ET_HOME = home; });
afterEach(() => { if (previous === undefined) delete process.env.E2ET_HOME; else process.env.E2ET_HOME = previous; fs.rmSync(home, { recursive: true, force: true }); });

describe('报告读取流程录像', () => {
  it('录像 manifest 内嵌 WebM 且不产出帧', () => {
    writeFlow(home, { startedAt: 1000, endedAt: 8000, video: descriptor });
    const flow = readReportFlow(SID, process.env, linkedPath);
    expect(flow?.frames).toBeUndefined();
    expect(flow?.video?.src).toBe(`data:video/webm;codecs=vp9;base64,${WEBM.toString('base64')}`);
    expect(flow?.video?.width).toBe(1440);
    expect(flow?.video?.durationMs).toBe(7000);
    expect(flow?.truncated).toBeUndefined();
  });
  it('旧帧 manifest 仍可回放，不因为新格式失效', () => {
    const dir = flowDir(home);
    fs.writeFileSync(path.join(dir, 'frame_0.jpeg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { mode: 0o600 });
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
      startedAt: 1000, endedAt: 8000, frames: [{ file: 'frame_0.jpeg', t: 1500 }], truncated: true, droppedFrameCount: 12,
    }), { mode: 0o600 });
    const flow = readReportFlow(SID, process.env, linkedPath);
    expect(flow?.video).toBeUndefined();
    expect(flow?.frames).toHaveLength(1);
    expect(flow?.truncated).toBe(true);
    expect(flow?.droppedFrameCount).toBe(12);
  });
  it('录像文件名或编码类型越界时拒绝内嵌', () => {
    writeFlow(home, { startedAt: 1000, endedAt: 8000, video: { ...descriptor, file: '../../etc/passwd' } });
    expect(readReportFlow(SID, process.env, linkedPath)).toBeUndefined();
    writeFlow(home, { startedAt: 1000, endedAt: 8000, video: { ...descriptor, mimeType: 'video/mp4' } });
    expect(readReportFlow(SID, process.env, linkedPath)).toBeUndefined();
    writeFlow(home, { startedAt: 1000, endedAt: 8000, video: { ...descriptor, durationMs: -1 } });
    expect(readReportFlow(SID, process.env, linkedPath)).toBeUndefined();
  });
  it('录像文件是 symlink 或缺失时不产出假录像', () => {
    const dir = flowDir(home);
    const outside = path.join(home, 'outside.webm');
    fs.writeFileSync(outside, WEBM, { mode: 0o600 });
    fs.symlinkSync(outside, path.join(dir, 'flow.webm'));
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ startedAt: 1000, endedAt: 8000, video: descriptor }), { mode: 0o600 });
    expect(readReportFlow(SID, process.env, linkedPath)).toBeUndefined();

    fs.rmSync(path.join(dir, 'flow.webm'), { force: true });
    expect(readReportFlow(SID, process.env, linkedPath)).toBeUndefined();
  });
  it('没有 manifest 时返回 undefined', () => {
    expect(readReportFlow(SID, process.env, linkedPath)).toBeUndefined();
  });

  it('暂停区间从 manifest 进入报告与 merge，非法时间不能冒充剪辑成功', () => {
    const sid = writeSession(home, 's_00000003');
    const pauses = [{ startedAt: 2000, endedAt: 5000, reason: 'awaiting_user' }];
    writeFlow(home, { startedAt: 1000, endedAt: 8000, pauses, video: { ...descriptor, durationMs: 4000 } }, WEBM, sid);
    const generated = generateSessionReport(process.env, sid);
    expect(generated.ok).toBe(true); if (!generated.ok) throw new Error(generated.error.message);
    const facts = JSON.parse(fs.readFileSync(generated.data.json, 'utf8'));
    expect(facts.cases[0].flow.pauses).toEqual(pauses);
    const merged = mergeReports([sid], process.env, linkedPath);
    expect(JSON.parse(fs.readFileSync(merged.json, 'utf8')).cases[0].flow.pauses).toEqual(pauses);
    writeFlow(home, { startedAt: 1000, endedAt: 8000, pauses: [{ ...pauses[0], endedAt: 9000 }], video: descriptor }, WEBM, sid);
    expect(readReportFlow(sid, process.env, linkedPath)).toBeUndefined();
    expect(() => mergeReports([sid], process.env, linkedPath)).toThrow();
  });

  it('会话报告带着录像与调试章节进入 merge，帧字节仍按会话核', () => {
    const sid = writeSession(home, SID);
    const result = generateSessionReport(process.env, sid);
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.error.message);
    const facts = JSON.parse(fs.readFileSync(result.data.json, 'utf8'));
    const debugEvent = facts.cases[0].events.find((event: { id: string }) => event.id === 'd1');
    expect(debugEvent.kind).toBe('debug:paused');
    expect(debugEvent.intent).toBe('点击保存后暂停');
    expect(facts.cases[0].flow.video.width).toBe(1440);
    expect(facts.cases[0].flow.frames).toBeUndefined();

    const merged = mergeReports([sid], process.env, linkedPath);
    const mergedData = JSON.parse(fs.readFileSync(merged.json, 'utf8'));
    expect(mergedData.cases).toHaveLength(1);
    expect(mergedData.cases[0].flow.video.mimeType).toBe('video/webm;codecs=vp9');
    expect(mergedData.cases[0].events.some((event: { kind: string }) => event.kind === 'debug:paused')).toBe(true);
    expect(mergedData.links).toEqual([{ label: `来源报告 ${sid}`, url: expect.stringMatching(/^file:\/\/.*\/report\.html$/) }]);
  });

  it('merge 前录像被替换成别的字节时拒绝合并', () => {
    const sid = writeSession(home, 's_00000002');
    const report = generateSessionReport(process.env, sid);
    expect(report.ok).toBe(true);
    fs.writeFileSync(path.join(home, 'workspace', 'flow', sid, 'flow.webm'), Buffer.from([0x00, 0x01]), { mode: 0o600 });
    expect(() => mergeReports([sid], process.env, linkedPath)).toThrow();
  });
});
