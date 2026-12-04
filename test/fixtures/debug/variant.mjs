import * as fs from 'node:fs';

export function logicFor(variant) {
  let logic = fs.readFileSync(new URL('./logic.js', import.meta.url), 'utf8');
  if (variant === 1) logic = logic.replace('payload.data.record', 'payload.data.item');
  if (variant === 2) logic = logic.replace('  return renderRecord(selected);', `  const owner = { selected, revision: Math.floor(performance.now()) };
  const originalRevision = owner.revision;
  queueMicrotask(() => { owner.selected = undefined; owner.revision++; });
  await Promise.resolve();
  return renderRecord(owner.selected, originalRevision, owner.revision);`);
  if (variant === 3) logic = logic.replace('  return renderRecord(selected);', `  const limit = Math.floor(Math.random() * 3) + 1;
  try {
    if (selected.quantity > limit) throw new RangeError('数量超出可用容量');
    return renderRecord(selected);
  } catch {
    return { name: '加载失败' };
  }`);
  if (variant === 5) logic = logic.replace('  return renderRecord(selected);', `  const credential = payload.apiToken;
  if (credential !== 'expected-value') throw new Error('凭据校验失败');
  return renderRecord(selected);`);
  if (variant === 6) logic = `export async function loadRecord() {
  const query = new URLSearchParams({ page: '1' });
  const payload = await (await fetch('/api/query?' + query)).json();
  return { rows: payload.rows };
}\n`;
  return logic;
}

export const bundleSource = 'const prefix = "' + 'x'.repeat(60_000) + '";function bundleFault(){const label="😀";throw new Error("bundle:"+label);}document.querySelector("#run").onclick=bundleFault;';
