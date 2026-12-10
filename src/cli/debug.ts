import { commandDefinitions } from './commands.js';
import { parseArgs } from './args.js';
import { emitError, EXIT_USAGE, type Deps } from './context.js';
import { callDaemon } from './daemon-call.js';
import { DebugError } from '../browser/debugger.js';
import { parseDebugTrigger } from '../daemon/debug-trigger.js';

export async function handleDebug(d: Deps, argv: string[]): Promise<number> {
  const command = commandDefinitions().find(command => command.name === 'debug' && command.subcommand === argv[0]);
  if (!command) return emitError(d, 'USAGE', '未知 debug 子命令', 'e2et commands debug --json', EXIT_USAGE);
  const { values, errors } = parseArgs(argv.slice(1), command.args);
  if (errors.length) return emitError(d, 'USAGE', errors.join('; '), undefined, EXIT_USAGE);
  if (command.subcommand === 'enable' && argv.slice(1).filter(arg => arg === '--breakpoint' || arg.startsWith('--breakpoint=')).length > 1)
    return emitError(d, 'USAGE', '--breakpoint 一次最多一个；变更断点前先 disable', undefined, EXIT_USAGE);
  const params = Object.fromEntries(Object.entries(values).filter(([key]) => key !== '-s').map(([key, value]) => [key.slice(2).replaceAll('-', '_'), value]));
  try {
    if (command.subcommand === 'trigger') parseDebugTrigger(params);
    if (params.after !== undefined) {
      if (!/^(0|[1-9]\d*)$/.test(params.after) || !Number.isSafeInteger(Number(params.after))) throw new DebugError('USAGE', 'after 必须是非负整数');
      (params as Record<string, unknown>).after = Number(params.after);
    }
  } catch (error) { return emitError(d, 'USAGE', (error as Error).message, undefined, EXIT_USAGE); }
  return callDaemon(d, values['-s'], 'debug.' + command.subcommand, params);
}
