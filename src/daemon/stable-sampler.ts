/** 只负责有限采样、严格判值和保留历史；页面来源由调用方读取。 */
import { setTimeout as delay } from 'node:timers/promises';
import { redactText } from './trace.js';
import type { readJsonScalar } from './json-result.js';

export interface StableSample {
  ts: number;
  elapsed_ms: number;
  present?: boolean;
  value?: string | number | boolean | null;
  error?: { code: string; message: string };
}

export async function sampleStable(
  times: { forMs: number; intervalMs: number },
  equals: string | number | boolean | null,
  read: () => Promise<ReturnType<typeof readJsonScalar>>,
  signal?: AbortSignal,
): Promise<{ pass: boolean; started_at: number; ended_at: number; samples: StableSample[]; error?: { code: string; message: string } }> {
  const started_at = Date.now();
  const samples: StableSample[] = [];
  let historyBytes = 0;
  try {
    for (let offset = 0; ; offset = Math.min(offset + times.intervalMs, times.forMs)) {
      signal?.throwIfAborted();
      const wait = started_at + offset - Date.now();
      if (wait > 0) await delay(wait, undefined, { signal });
      const value = await read();
      signal?.throwIfAborted();
      const ts = Date.now();
      const sample = { ts, elapsed_ms: ts - started_at, ...value };
      historyBytes += Buffer.byteLength(JSON.stringify(sample), 'utf8');
      if (historyBytes > 1024 * 1024) throw Object.assign(new Error('采样历史超过 1MB，停止采样并保留已有证据'), { code: 'READ_TOO_LARGE' });
      samples.push(sample);
      if (!value.present || value.value !== equals) return { pass: false, started_at, ended_at: ts, samples };
      if (offset === times.forMs) return { pass: true, started_at, ended_at: ts, samples };
    }
  } catch (e) {
    const error = { code: signal?.aborted ? 'REQUEST_CANCELLED' : typeof (e as { code?: unknown })?.code === 'string' ? (e as { code: string }).code : 'EXEC_ERROR', message: redactText(signal?.aborted ? String(signal.reason?.message ?? '采样已取消') : e instanceof Error ? e.message : String(e)) };
    const ts = Date.now();
    samples.push({ ts, elapsed_ms: ts - started_at, error });
    return { pass: false, started_at, ended_at: ts, samples, error };
  }
}
