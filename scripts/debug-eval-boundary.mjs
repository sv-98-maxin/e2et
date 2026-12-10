import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { parseArgs, commandDefinitions } from './debug-eval-contract.mjs';

export const fileDigest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export const within = (file, root) => { const relative = path.relative(path.resolve(root), path.resolve(file)); return !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative); };

export function requireFile(file, roots, cwd) {
  const resolved = path.resolve(cwd, file);
  if (!roots.some(root => within(resolved, root))) throw new Error('文件路径越过本 run 的授权范围');
  for (let cursor = resolved; ; cursor = path.dirname(cursor)) {
    if (fs.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('文件路径或父目录不能是 symlink');
    if (path.dirname(cursor) === cursor) break;
  }
  if (!fs.lstatSync(resolved, { throwIfNoEntry: false })?.isFile()) throw new Error('输入必须是已存在的普通文件');
  return resolved;
}

export function freezeTree(root) {
  const hashes = {};
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error('冻结输入不能包含 symlink');
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) hashes[path.relative(root, file)] = fileDigest(file);
      else throw new Error('冻结输入只能包含普通文件和目录');
    }
  };
  visit(root);
  return hashes;
}

export function authorizeEvalCommand(args, config, sessions) {
  if (!Array.isArray(args) || !args.length || args.length > 80 || args.some(arg => typeof arg !== 'string' || arg.length > 64 * 1024)) throw new Error('命令参数无效');
  if (args.length === 1 && args[0] === '--version') return;
  if (!['commands', 'setup', 'session', 'page', 'assert', 'debug', 'report'].includes(args[0])) throw new Error('本次仅授权查询、断言、调试及报告附注');
  const definitions = config.commands ?? commandDefinitions();
  const command = definitions.find(command => command.name === args[0] && command.subcommand === args[1])
    ?? definitions.find(command => command.name === args[0] && command.subcommand === undefined);
  if (!command) throw new Error('命令不在当前实际合同内');
  const parsed = parseArgs(args.slice(command.subcommand === undefined ? 1 : 2), command.args);
  if (parsed.errors.length) throw new Error(parsed.errors.join('; '));
  const values = parsed.values;
  if (values['--expression'] !== undefined) throw new Error('评测未授权任意脚本执行');
  if (args[0] === 'debug' && !config.debug) throw new Error('本对照 run 未开放 debug');
  if (args[0] === 'session' && !['start', 'stop', 'list'].includes(args[1])) throw new Error('未授权该会话操作');
  if (args[0] === 'session' && args[1] === 'start'
    && (values['--auth'] !== 'imported' || values['--browser'] !== 'managed')) throw new Error('身份和浏览器固定为 imported + managed');
  if (args[0] === 'page' && !['open', 'click', 'press', 'state', 'console', 'read'].includes(args[1])) throw new Error('未授权页面写入或任意脚本执行');
  const sid = values['-s'];
  if (['page', 'assert', 'debug'].includes(args[0]) || args[0] === 'session' && args[1] === 'stop') {
    if (!sessions.has(sid)) throw new Error('session 不属于本次实际创建的会话');
  }
  for (const arg of args) {
    const value = (arg.startsWith('--url=') ? arg.slice(6) : arg).trim();
    if (/^https?:\/\//i.test(value) && new URL(value).origin !== config.origin) throw new Error('本次只授权给定 loopback 页面');
  }
  const navigation = args[0] === 'page' && args[1] === 'open' ? values.url
    : args[0] === 'debug' && args[1] === 'trigger' && values['--action'] === 'open' ? values['--url'] : undefined;
  if (navigation !== undefined && (!/^https?:\/\//i.test(navigation.trim()) || new URL(navigation).origin !== config.origin
    || new URL(navigation).pathname !== '/app')) throw new Error('导航只接受本次授权的 http(s) /app 页面');
  if (values['--value-ref'] !== undefined || values['--frame'] !== undefined) throw new Error('本次不授权动态导航或其他 frame');
  if (values['--acceptance'] !== undefined) requireFile(values['--acceptance'], [config.directory], config.directory);
  if (args[0] === 'report') {
    if (args[1] !== 'annotate') throw new Error('本次报告操作只允许 annotate');
    const reportFile = requireFile(values['report-facts-json'], [path.join(config.directory, 'inputs', 'original'), path.join(config.directory, 'reports')], config.directory);
    const diagnosisFile = requireFile(values['--diagnosis'], [config.directory], config.directory);
    if (path.dirname(diagnosisFile) !== config.directory) throw new Error('诊断输入必须是任务根目录中的普通文件');
    const descriptor = fs.openSync(diagnosisFile, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    let diagnosisBytes;
    try {
      const stat = fs.fstatSync(descriptor);
      if (!stat.isFile() || stat.size > 256 * 1024) throw new Error('诊断输入必须是 256KB 以内的普通文件');
      const bytes = Buffer.alloc(256 * 1024 + 1), length = fs.readSync(descriptor, bytes, 0, bytes.length, 0);
      if (length > 256 * 1024) throw new Error('诊断输入在读取期间超过上限');
      diagnosisBytes = bytes.subarray(0, length);
    } finally { fs.closeSync(descriptor); }
    let input;
    try { input = JSON.parse(diagnosisBytes); } catch { throw new Error('诊断 JSON 损坏'); }
    if (!Array.isArray(input?.diagnoses)) throw new Error('诊断需要 diagnoses 数组');
    for (const diagnosis of input.diagnoses) {
      if (!Array.isArray(diagnosis?.evidence)) throw new Error('诊断需要 evidence 数组');
      for (const evidence of diagnosis.evidence) {
        if (typeof evidence?.kind !== 'string' || !['event', 'debug', 'code'].includes(evidence.kind)) throw new Error('证据 kind 必须是 event/debug/code 字符串');
        if (evidence.kind === 'code') {
          if (typeof evidence.file !== 'string' || !evidence.file.trim()) throw new Error('代码证据必须提供 file；运行时证据请用 kind=debug 引用 evidence_id');
          requireFile(evidence.file, [path.join(config.directory, 'inputs', 'source')], config.directory);
        }
      }
    }
    return { reportFile, diagnosisBytes };
  }
}

export function seatbeltProfile({ directory, brokerPort, providerPort, modelTemporary = directory }) {
  if (process.platform !== 'darwin') throw new Error('本次 eval 的权限隔离仅支持已验证的 macOS Seatbelt');
  const subpath = value => `(subpath ${JSON.stringify(path.resolve(value))})`;
  const literal = value => `(literal ${JSON.stringify(path.resolve(value))})`;
  const codex = path.join(os.homedir(), '.codex');
  const runtime = [path.dirname(path.dirname(process.execPath)), '/usr', '/bin', '/sbin', '/System/Library', '/Library/Apple', '/Library/Frameworks', '/opt/homebrew',
    path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), '.cargo', 'bin')];
  return `(version 1)
(allow default)
(deny file-write*)
(allow file-write-create ${literal(codex)})
(allow file-write* ${subpath(directory)} ${subpath(modelTemporary)} ${literal(path.join(codex, 'installation_id'))}
  (literal "/dev/null") (literal "/dev/tty") (literal "/dev/ptmx") (regex #"^/dev/ttys[0-9]+$"))
(deny file-write* ${subpath(path.join(directory, 'inputs'))} ${subpath(path.join(directory, 'skill'))} ${subpath(path.join(directory, '.e2et-eval'))} ${subpath(path.join(directory, 'bin'))})
(deny file-write-unlink ${literal(directory)})
(deny file-write* ${subpath(path.join(directory, 'reports'))})
(deny file-read-data)
(allow file-read-data ${runtime.map(subpath).join(' ')} ${subpath(directory)} ${subpath(modelTemporary)} ${literal(path.join(codex, 'installation_id'))}
  (literal "/private/etc/codex/requirements.toml") (literal "/private/etc/codex/managed_config.toml") (literal "/private/etc/codex/config.toml")
  (literal "/") (literal "/dev/null") (literal "/dev/tty") (literal "/dev/urandom") (literal "/dev/random") (regex #"^/dev/(?:fd/[0-9]+|ttys[0-9]+)$"))
(deny network-outbound)
(allow network-outbound (remote tcp "localhost:${providerPort}") (remote tcp "localhost:${brokerPort}"))
(deny signal process-info*)
(allow signal process-info* (target same-sandbox))
`;
}
