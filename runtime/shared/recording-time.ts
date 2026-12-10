export type RecordingPauseReason = 'awaiting_user' | 'off_page_work';
export interface RecordingPause {
  startedAt: number;
  endedAt: number;
  reason: RecordingPauseReason;
}

export function isRecordingPauseReason(value: unknown): value is RecordingPauseReason {
  return value === 'awaiting_user' || value === 'off_page_work';
}

export function validRecordingPauses(value: unknown, start: number, end: number): value is RecordingPause[] {
  if (!Array.isArray(value) || !Number.isFinite(start) || !Number.isFinite(end) || end < start) return false;
  let previous = start;
  for (const pause of value) {
    if (!pause || typeof pause !== 'object' || !Number.isFinite(pause.startedAt) || !Number.isFinite(pause.endedAt)
      || pause.startedAt < previous || pause.endedAt < pause.startedAt || pause.endedAt > end || !isRecordingPauseReason(pause.reason)) return false;
    previous = pause.endedAt;
  }
  return true;
}

/** 暂停区间内的事实定位到切口，原始事实时间不改写。 */
export function recordingOffsetMs(at: number, start: number, pauses: readonly RecordingPause[] = []): number {
  let skipped = 0;
  for (const pause of pauses) skipped += Math.max(0, Math.min(at, pause.endedAt) - pause.startedAt);
  return Math.max(0, at - start - skipped);
}
