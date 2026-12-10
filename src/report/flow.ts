import * as fs from 'node:fs';
import * as path from 'node:path';
import { e2etRoot } from '../daemon/session-meta.js';
import type { ReportFlow, ReportFlowFrame, ReportFlowVideo } from '../shared/report-model.js';
import { validRecordingPauses } from '../shared/recording-time.js';

export function readReportFlow(sid: string, env: NodeJS.ProcessEnv, linkedPath: (file: string) => boolean): ReportFlow | undefined {
  const flowDir = path.resolve(e2etRoot(env), 'workspace', 'flow', sid);
  const noFollow = (fs.constants as unknown as Record<string, number>).O_NOFOLLOW ?? 0;

  function assertFlowFile(file: string, pattern: RegExp): fs.Stats {
    if (path.dirname(file) !== flowDir || !pattern.test(path.basename(file))) throw new Error('流程文件不属于本会话');
    if (linkedPath(file)) throw new Error('流程文件或父目录不能是 symlink');
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) throw new Error('流程文件缺失');
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('流程文件不是安全的普通文件');
    return stat;
  }

  function encodeFile(file: string, pattern: RegExp, mimeType: string): string | undefined {
    try {
      assertFlowFile(file, pattern);
      const fd = fs.openSync(file, fs.constants.O_RDONLY | noFollow);
      try {
        if (!fs.fstatSync(fd).isFile()) return undefined;
        return `data:${mimeType};base64,${fs.readFileSync(fd).toString('base64')}`;
      } finally { fs.closeSync(fd); }
    } catch {
      return undefined;
    }
  }

  const manifestPath = path.join(flowDir, 'manifest.json');
  try {
    if (linkedPath(manifestPath)) return undefined;
    const stat = fs.lstatSync(manifestPath, { throwIfNoEntry: false });
    if (!stat?.isFile()) return undefined;
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      startedAt?: unknown; endedAt?: unknown;
      frames?: Array<{ file?: unknown; t?: unknown }>;
      video?: { file?: unknown; mimeType?: unknown; durationMs?: unknown; width?: unknown; height?: unknown };
      truncated?: unknown; droppedFrameCount?: unknown;
      pauses?: unknown;
    };
    const startedAt = typeof raw.startedAt === 'number' && Number.isFinite(raw.startedAt) ? raw.startedAt : undefined;
    const endedAt = typeof raw.endedAt === 'number' && Number.isFinite(raw.endedAt) ? raw.endedAt : undefined;
    if (startedAt === undefined || endedAt === undefined) return undefined;
    if (raw.pauses !== undefined && !validRecordingPauses(raw.pauses, startedAt, endedAt)) return undefined;

    let video: ReportFlowVideo | undefined;
    const rawVideo = raw.video;
    if (rawVideo && rawVideo.file === 'flow.webm' && typeof rawVideo.mimeType === 'string'
      && /^video\/webm(?:;codecs=(?:vp9|vp8))?$/.test(rawVideo.mimeType)
      && typeof rawVideo.durationMs === 'number' && Number.isFinite(rawVideo.durationMs) && rawVideo.durationMs >= 0
      && typeof rawVideo.width === 'number' && Number.isSafeInteger(rawVideo.width) && rawVideo.width > 0
      && typeof rawVideo.height === 'number' && Number.isSafeInteger(rawVideo.height) && rawVideo.height > 0) {
      const src = encodeFile(path.join(flowDir, rawVideo.file), /^flow\.webm$/, rawVideo.mimeType);
      if (src) video = {
        src,
        mimeType: rawVideo.mimeType,
        durationMs: rawVideo.durationMs,
        width: rawVideo.width,
        height: rawVideo.height,
      };
    }

    const frames: ReportFlowFrame[] = Array.isArray(raw.frames) ? raw.frames.flatMap((frame, index) => {
      if (typeof frame.file !== 'string' || typeof frame.t !== 'number' || !Number.isFinite(frame.t)) return [];
      const src = encodeFile(path.join(flowDir, frame.file), /^frame_\d+\.jpe?g$/, 'image/jpeg');
      return src ? [{ src, startedAt: frame.t, label: '全流程帧 ' + (index + 1) }] : [];
    }) : [];
    if (!video && !frames.length) return undefined;
    const truncated = raw.truncated === true;
    const droppedFrameCount = typeof raw.droppedFrameCount === 'number' ? raw.droppedFrameCount : undefined;
    return {
      startedAt,
      endedAt,
      ...(raw.pauses !== undefined ? { pauses: raw.pauses } : {}),
      ...(video ? { video } : {}),
      ...(frames.length ? { frames } : {}),
      ...(truncated ? { truncated: true, ...(droppedFrameCount ? { droppedFrameCount } : {}) } : {}),
    };
  } catch {
    return undefined;
  }
}
