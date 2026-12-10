import { describe, expect, it } from 'vitest';
import { readEvalProvider, modelOutcome } from '../../scripts/debug-eval-provider.mjs';

describe('eval provider 的实际 HTTP 端口', () => {
  it.each(['http://127.0.0.1/v1', 'http://127.0.0.1:80/v1', 'http://localhost/v1'])('%s 使用标准 HTTP 端口 80', url => {
    const config = `model_provider = "test"\n[model_providers.test]\nname = "test"\nbase_url = "${url}"\nwire_api = "responses"\n`;
    expect(readEvalProvider(config).providerPort).toBe(80);
  });
  it('显式非默认端口保留为本次网关端口', () => {
    const config = 'model_provider = "test"\n[model_providers.test]\nname = "test"\nbase_url = "http://127.0.0.1:3425/v1"\nwire_api = "responses"\n';
    expect(readEvalProvider(config).providerPort).toBe(3425);
  });
});

describe('没有 turn 终态时的 provider 故障', () => {
  it('进程以最后的 503 错误结束仍然算 provider 故障', () => {
    expect(modelOutcome([{ type: 'error', message: 'HTTP 503 Service Unavailable' }], 1, false).providerBlocked).toBe(true);
  });
  it('错误后已经执行成功，不能用历史重连推断最后的进程失败', () => {
    expect(modelOutcome([{ type: 'error', message: 'HTTP 503 Service Unavailable' },
      { type: 'item.completed', item: { type: 'command_execution', exit_code: 0 } }], 1, false).providerBlocked).toBe(false);
  });
  it('已恢复的早期 503 不能把后续模型超时改成 provider 故障', () => {
    expect(modelOutcome([{ type: 'error', message: 'Reconnecting: HTTP 503 Service Unavailable' },
      { type: 'item.completed', item: { type: 'command_execution', exit_code: 0 } }], null, true).providerBlocked).toBe(false);
  });
  it('模型超时前的终态 429 仍是 provider 故障', () => {
    expect(modelOutcome([{ type: 'turn.failed', error: { message: 'HTTP 429 Too Many Requests' } }], null, true).providerBlocked).toBe(true);
  });
  it('最后仅有 Reconnecting 503 且实际超时不能算 provider 故障', () => {
    expect(modelOutcome([{ type: 'error', message: 'Reconnecting: HTTP 503 Service Unavailable' }], null, true).providerBlocked).toBe(false);
  });
});
