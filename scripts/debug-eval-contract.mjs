import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Eval 复用产品的参数和原生报告合同，不维护另一份 parser/renderer 投影。
const root = fileURLToPath(new URL('../', import.meta.url));
const compiled = await build({ stdin: { contents: "export { parseArgs } from './src/cli/args.ts'; export { commandDefinitions } from './src/cli/commands.ts'; export { readNativeDiagnosisReport } from './src/report/diagnosis-input.ts';", resolveDir: root },
  bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent',
  banner: { js: `import { createRequire as evalRequire } from 'node:module'; const require = evalRequire(${JSON.stringify(path.join(root, 'package.json'))});` } });
const product = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
export const parseArgs = product.parseArgs;
export const commandDefinitions = product.commandDefinitions;

export function readEvalReport(json, html) {
  if (typeof json !== 'string' || typeof html !== 'string' || !path.isAbsolute(json) || !path.isAbsolute(html)
    || path.resolve(html) !== path.join(path.dirname(path.resolve(json)), 'report.html')) throw new Error('结果 JSON/HTML 不是同一份原生报告');
  return product.readNativeDiagnosisReport(json).report;
}
