import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleStable } from '../daemon/stable-sampler.js';
import { parseStableDuration, validateStableTimes } from '../stable-time.js';

// timers/promises 使用原生计时器；换成受 Vitest 时钟控制的同等等待端口。
vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number, _value: unknown, options: { signal?: AbortSignal }) => new Promise<void>((resolve, reject) => {
    const signal = options.signal;
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    const abort = () => { clearTimeout(timer); reject(signal?.reason); };
    signal?.addEventListener('abort', abort, { once: true });
  }),
}));

afterEach(() => vi.useRealTimers());

describe('有限采样合同', () => {
  it.each([[180000, 20000, [0, 20000, 40000, 60000, 80000, 100000, 120000, 140000, 160000, 180000]], [55, 20, [0, 20, 40, 55]]])('0 与末次采样完整覆盖窗口 %s/%s', async (forMs, intervalMs, timestamps) => {
    vi.useFakeTimers(); vi.setSystemTime(1000000);
    const result = sampleStable(validateStableTimes(forMs, intervalMs), 0, async () => ({ present: true, value: 0 }));
    await vi.runAllTimersAsync();
    const out = await result;
    expect(out.pass).toBe(true);
    expect(out.samples.map(s => s.elapsed_ms)).toEqual(timestamps);
    expect(out.ended_at - out.started_at).toBe(forMs);
  });

  it.each([{ present: false }, { present: true, value: '0' }])('首条缺失/类型不等立即失败：%j', async value => {
    const read = vi.fn(async () => value);
    const out = await sampleStable({ forMs: 100, intervalMs: 10 }, 0, read);
    expect(out.pass).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
    expect(out.samples).toHaveLength(1);
  });

  it('读取异常保留成功样本与错误样本，并脱敏异常', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const result = sampleStable({ forMs: 100, intervalMs: 10 }, true, async () => {
      if (++calls === 2) throw Object.assign(new Error('password=private-secret'), { code: 'EXEC_ERROR' });
      return { present: true, value: true };
    });
    await vi.runAllTimersAsync();
    const out = await result;
    expect(out.pass).toBe(false);
    expect(out.samples).toHaveLength(2);
    expect(out.samples[0].value).toBe(true);
    expect(out.error?.code).toBe('EXEC_ERROR');
    expect(JSON.stringify(out)).not.toContain('private-secret');
  });

  it('等待期间取消立即停止，不丢已有样本', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const read = vi.fn(async () => ({ present: true, value: true }));
    const result = sampleStable({ forMs: 100, intervalMs: 10 }, true, read, controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    controller.abort(new Error('cancelled'));
    const out = await result;
    expect(read).toHaveBeenCalledTimes(1);
    expect(out.samples).toHaveLength(2);
    expect(out.samples[0].value).toBe(true);
    expect(out.error?.code).toBe('REQUEST_CANCELLED');
  });

  it('事故模式：第六次状态反转立即失败，仅保留六条', async () => {
    vi.useFakeTimers();
    const values = [false, false, false, false, false, true, true, true, true];
    const read = vi.fn(async () => ({ present: true, value: values.shift()! }));
    const result = sampleStable({ forMs: 180000, intervalMs: 20000 }, false, read);
    await vi.runAllTimersAsync();
    const out = await result;
    expect(read).toHaveBeenCalledTimes(6);
    expect(out.pass).toBe(false);
    expect(out.samples.map(s => s.value)).toEqual([false, false, false, false, false, true]);
  });

  it('正时长/单位/次数预算严格预检', () => {
    expect(validateStableTimes(parseStableDuration('3m'), parseStableDuration('20s'))).toEqual({ forMs: 180000, intervalMs: 20000 });
    for (const raw of ['1', '1.5s', ' 20s', '-1s', 'NaNs']) expect(() => parseStableDuration(raw)).toThrow();
    for (const times of [[0, 10], [10, 0], [10, 20], [10000, 1], [Infinity, 20]]) expect(() => validateStableTimes(...times as [number, number])).toThrow();
  });
});
