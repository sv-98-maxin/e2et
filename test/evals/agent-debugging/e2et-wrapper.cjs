#!/usr/bin/env node
// 仅传递参数和原始输出；权限、预算和留证由 sandbox 外的监督者持有。
const fs = require('node:fs');
const path = require('node:path');
const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'execution.json'), 'utf8'));
const args = process.argv.slice(2);
(async () => {
  const response = await fetch(config.endpoint + '/call', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ args }), signal: AbortSignal.timeout(65_000) });
  if (!response.ok) throw new Error('监督入口拒绝无效请求');
  const result = await response.json();
  process.stdout.write(result.stdout); process.stderr.write(result.stderr); process.exitCode = result.code;
})().catch(error => {
  process.stdout.write(JSON.stringify({ ok: false, error: { code: 'EVAL_BOUNDARY', message: error.message } }) + '\n');
  process.exitCode = 3;
});
