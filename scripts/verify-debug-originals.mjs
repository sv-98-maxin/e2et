import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { debugTestCli, originalDebugReport } from './debug-test-cli.mjs';
import { startDebugFixture } from './debug-fixture.mjs';

const artifacts = path.resolve(process.argv[2]);
const runner = debugTestCli(artifacts);
const receiptFile = path.join(artifacts, 'receipt.json');
const receipt = fs.existsSync(receiptFile) ? JSON.parse(fs.readFileSync(receiptFile, 'utf8')) : { originals: [] };
receipt.status = 'running';
delete receipt.error;
try {
  const commands = await runner.invoke(['commands', '--json']);
  assert(commands.data.commands.some(command => command.name === 'assert' && command.subcommand === 'request'));
  for (let variant = receipt.originals.length; variant < 7; variant++) {
    const fixture = await startDebugFixture(variant);
    const directory = path.join(artifacts, 'sample-' + variant);
    fs.mkdirSync(directory, { recursive: true });
    try {
      const original = await originalDebugReport(runner, fixture, variant, directory);
      assert.equal(fixture.observations.filter(event => event.kind === 'load').length, 1);
      receipt.originals.push({ variant, sid: original.sid, ...original.report, expected: variant === 4 ? 'PASS' : 'FAIL' });
    } finally { await fixture.close(); }
  }
  const missing = await runner.invoke(['commands', 'debug', '--json'], { code: 2, error: 'USAGE' });
  receipt.debug_before = missing.error;
  receipt.status = 'pass';
} catch (error) { receipt.status = 'fail'; receipt.error = error.message; process.exitCode = 1; }
finally {
  await runner.cleanup();
  fs.writeFileSync(path.join(artifacts, 'receipt.json'), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify({ status: receipt.status, receipt: path.join(artifacts, 'receipt.json') }));
}
