import { MAX_TIMER_MS, DEFAULT_REQUEST_TIMEOUT_MS } from './wait-timeout.js';

/** 有限采样预算；约束证据数量，避免极短间隔生成无界报告。 */
export function validateStableTimes(forMs: unknown, intervalMs: unknown): { forMs: number; intervalMs: number } {
  if (typeof forMs !== 'number' || !Number.isSafeInteger(forMs) || forMs <= 0 || forMs > MAX_TIMER_MS - 2 * DEFAULT_REQUEST_TIMEOUT_MS) throw new Error('--for 必须是范围内的正时长');
  if (typeof intervalMs !== 'number' || !Number.isSafeInteger(intervalMs) || intervalMs <= 0 || intervalMs > forMs) throw new Error('--interval 必须是正时长且不大于 --for');
  if (Math.ceil(forMs / intervalMs) + 1 > 1000) throw new Error('采样次数超过 1000，请增大 --interval');
  return { forMs, intervalMs };
}

export function parseStableDuration(raw: string): number {
  const match = /^(\d+)(ms|s|m)$/.exec(raw);
  if (!match) throw new Error('时长必须是正整数加 ms/s/m 单位，例如 180s、20s、250ms');
  return Number(match[1]) * ({ ms: 1, s: 1000, m: 60000 }[match[2]]!);
}
