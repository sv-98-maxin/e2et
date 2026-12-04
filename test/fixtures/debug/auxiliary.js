globalThis.debugCount = 0;
globalThis.debugGetters = 0;
globalThis.debugProxyReads = 0;

function throwRecord(value) {
  const absent = undefined, nil = null, nan = NaN, negativeZero = -0;
  const infinity = Infinity, negativeInfinity = -Infinity, big = 12n;
  const firstSymbol = Symbol('same'), secondSymbol = Symbol('same');
  const callback = function fixtureCallback() {};
  const guarded = { get label() { globalThis.debugGetters++; return '不得读取'; } };
  const proxy = new Proxy({}, { ownKeys() { globalThis.debugProxyReads++; return []; } });
  const sensitive = { name: '合成数据', apiToken: 'fixture-only-secret', text: 'x'.repeat(5000) + '; password="second-fixture-secret"' };
  const many = Object.fromEntries(Array.from({ length: 240 }, (_, i) => ['field' + i, i]));
  const cyclic = {}; cyclic.self = cyclic;
  const unused = [absent, nil, nan, negativeZero, infinity, negativeInfinity, big, firstSymbol, secondSymbol, callback, guarded, proxy, sensitive, many, cyclic];
  throw new Error('协议夹具异常:' + value + ':' + unused.length);
}

function run() {
  debugCount++;
  fetch('/operation', { method: 'POST', body: JSON.stringify({ kind: 'aux', count: debugCount }) });
  const mode = new URL(location.href).searchParams.get('mode');
  const value = localStorage.getItem('debug-value') || new URL(location.href).searchParams.get('value') || 'alpha';
  if (mode === 'healthy') { document.querySelector('#status').textContent = '正常完成'; return; }
  if (mode === 'caught') { try { throwRecord(value); } catch { document.querySelector('#status').textContent = '捕获错误'; } return; }
  if (mode === 'timer') { setTimeout(() => throwRecord(value), 0); return; }
  if (mode === 'promise') { Promise.resolve().then(() => throwRecord(value)); return; }
  if (mode === 'debugger') { debugger; document.querySelector('#status').textContent = '继续完成'; return; }
  if (mode === 'frame') { document.querySelector('iframe').contentWindow.throwRecord(value); return; }
  throwRecord(value);
}
document.querySelector('#run').addEventListener('click', run);
document.addEventListener('keydown', event => { if (event.key === 'Enter') run(); });
if (new URL(location.href).searchParams.get('mode') === 'load') run();
