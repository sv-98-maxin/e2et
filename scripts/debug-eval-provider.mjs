import assert from 'node:assert/strict';

export function readEvalProvider(configText) {
  const providerName = configText.match(/^model_provider\s*=\s*"([^"]+)"/m)?.[1];
  assert(/^[a-z][a-z0-9_-]*$/i.test(providerName), '需要实际 provider 配置');
  const block = configText.match(new RegExp('^\\[model_providers\\.' + providerName + '\\]\\s*\n([\\s\\S]*?)(?=^\\[|$(?![\\s\\S]))', 'm'))?.[1];
  assert(block, '实际 provider 配置缺失');
  const providerUrl = new URL(block.match(/^base_url\s*=\s*"([^"]+)"/m)?.[1]);
  assert(['127.0.0.1', 'localhost'].includes(providerUrl.hostname) && providerUrl.protocol === 'http:', '当前隔离只支持已核实的本地模型网关');
  return { providerName, providerUrl, providerPort: Number(providerUrl.port || 80),
    providerConfig: '{' + block.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#')).join(',') + '}' };
}

export function isProviderFailure(message) {
  return /(?:status|HTTP(?:\/[\d.]+)?)\s*:?\s*(?:5\d{2}|401|402|403|429)\b|Too Many Requests|使用上限|quota exceeded|Payment Required|Bad Gateway|Service Unavailable|Gateway Timeout|Internal Server Error|no such host|Could not resolve host|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|connection refused|temporarily unavailable/i.test(message);
}

export function modelOutcome(events, exitCode, timedOut) {
  const terminals = events.map((event, index) => ({ event, index })).filter(({ event }) => ['turn.completed', 'turn.failed'].includes(event.type));
  const terminal = terminals.at(-1), succeeded = exitCode === 0 && !timedOut && terminal?.event.type === 'turn.completed';
  let result;
  if (succeeded) {
    const text = events.slice(0, terminal.index).filter(event => event.type === 'item.completed' && event.item?.type === 'agent_message').at(-1)?.item.text;
    try { result = JSON.parse(text); } catch {}
  }
  const failures = events.filter(event => event.type === 'turn.failed' || event.type === 'error')
    .map(event => event.error?.message ?? event.message ?? '').filter(isProviderFailure);
  const terminalFailure = terminal?.event.type === 'turn.failed' ? terminal.event : undefined;
  const tailFailure = terminalFailure ? undefined : events.at(-1);
  const terminalProvider = !!terminalFailure && isProviderFailure(terminalFailure.error?.message ?? terminalFailure.message ?? '');
  // 没有明确 turn.failed 终态时，旧 Reconnecting 503 不能把实际超时洗成基础设施故障。
  const tailProvider = !timedOut && !!tailFailure && ['turn.failed', 'error'].includes(tailFailure.type)
    && isProviderFailure(tailFailure.error?.message ?? tailFailure.message ?? '');
  return { result, providerErrors: failures, providerBlocked: !succeeded && (terminalProvider || tailProvider) };
}
