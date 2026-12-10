import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import httpDefault from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { authorizeEvalCommand } from '../../scripts/debug-eval-boundary.mjs';
import { startEvalSupervisor } from '../../scripts/debug-eval-supervisor.mjs';

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'e2et-eval-authority-')); });
afterEach(() => { vi.restoreAllMocks(); syncBuiltinESMExports(); fs.rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const directory = path.join(root, 'agent'), source = path.join(directory, 'inputs', 'source', 'logic.js'), outside = path.join(root, 'other', 'secret.js');
  fs.mkdirSync(path.dirname(source), { recursive: true }); fs.mkdirSync(path.dirname(outside), { recursive: true });
  fs.writeFileSync(source, 'export const value = 1;'); fs.writeFileSync(outside, 'export const other = 2;');
  const report = path.join(directory, 'inputs', 'original', 'report.json'); fs.mkdirSync(path.dirname(report)); fs.writeFileSync(report, '{}');
  const diagnosis = path.join(directory, 'diagnosis.json');
  const input = (file: string) => ({ schema_version: 1, diagnoses: [{ evidence: [{ kind: 'code', source: 'original', run_id: 's_original', file,
    line: 1, sha256: createHash('sha256').update(fs.readFileSync(file)).digest('hex') }] }] });
  const config = { directory, work: path.join(root, 'protected', 'work'), ledger: path.join(root, 'protected', 'ledger'), state: path.join(root, 'state.json'),
    temporary: root, debug: true, origin: 'http://127.0.0.1:9000', budgetCalls: 10 };
  return { directory, source, outside, report, diagnosis, input, config };
}

describe('eval 监督者校验诊断内嵌授权与快照', () => {
  it.each(['code', 'debug', 'event'])('数组 kind=[%s] 不能绕过代码证据路径授权', kind => {
    const f = fixture(), value = f.input(f.outside);
    value.diagnoses[0].evidence[0].kind = [kind] as any;
    fs.writeFileSync(f.diagnosis, JSON.stringify(value));
    expect(() => authorizeEvalCommand(['report', 'annotate', f.report, '--diagnosis', f.diagnosis], f.config, new Set())).toThrow();
  });
  it('诊断放在本目录，也不能引用另一个 run 的源文件', () => {
    const f = fixture(); fs.writeFileSync(f.diagnosis, JSON.stringify(f.input(f.outside)));
    expect(() => authorizeEvalCommand(['report', 'annotate', f.report, '--diagnosis', f.diagnosis], f.config, new Set())).toThrow();
  });
  it('自身 sources 中的文件仍然允许作为代码证据', () => {
    const f = fixture(); fs.writeFileSync(f.diagnosis, JSON.stringify(f.input(f.source)));
    expect(() => authorizeEvalCommand(['report', 'annotate', f.report, '--diagnosis', f.diagnosis], f.config, new Set())).not.toThrow();
  });
  it.each([
    ['缺失', undefined],
    ['空字符串', ''],
    ['数字', 123],
  ])('代码证据 file=%s 时反馈缺少必填字段', (_label, file) => {
    const f = fixture(), value = f.input(f.source);
    if (file === undefined) delete (value.diagnoses[0].evidence[0] as { file?: string }).file;
    else (value.diagnoses[0].evidence[0] as any).file = file;
    fs.writeFileSync(f.diagnosis, JSON.stringify(value));
    const run = () => authorizeEvalCommand(['report', 'annotate', f.report, '--diagnosis', f.diagnosis], f.config, new Set());
    expect(run).toThrow('代码证据必须提供 file');
    expect(run).toThrow('kind=debug');
    expect(run).toThrow('evidence_id');
  });
  it('正式展示 assert 只允许本次实际创建的复现 session', () => {
    const f = fixture();
    expect(() => authorizeEvalCommand(['assert', 'text', '-s', 's_owned01', '记录：合成记录', '--within', 'css=#status'], f.config, new Set(['s_owned01']))).not.toThrow();
    expect(() => authorizeEvalCommand(['assert', 'text', '-s', 's_other01', '记录：合成记录'], f.config, new Set(['s_owned01']))).toThrow();
  });
  it.each([
    ['分开参数', ['--expression', '(document.body.textContent = "伪造现场", true)']],
    ['内联参数', ['--expression=(document.body.textContent = "伪造现场", true)']],
  ])('assert stable 的 %s 不能被评测授权为任意脚本执行', (_label, expressionArgs) => {
    const f = fixture();
    const run = () => authorizeEvalCommand(
      ['assert', 'stable', '-s', 's_owned01', ...expressionArgs, '--equals', 'true', '--for', '1s', '--interval', '1s'],
      f.config,
      new Set(['s_owned01']),
    );
    expect(run).toThrow('评测未授权任意脚本执行');
  });
  it('验证后改写原诊断文件，CLI 仍然读取监督者验证过的快照', async () => {
    const f = fixture(); fs.writeFileSync(f.diagnosis, JSON.stringify(f.input(f.source)));
    const executable = path.join(root, 'fake-cli.cjs');
    fs.writeFileSync(executable, `const fs=require('node:fs');const args=process.argv.slice(2);const file=args[args.indexOf('--diagnosis')+1];
      setTimeout(()=>console.log(JSON.stringify({ok:true,data:{seen:JSON.parse(fs.readFileSync(file,'utf8'))}})),100);`);
    const supervisor = await startEvalSupervisor({ ...f.config, cli: executable });
    try {
      const request = fetch('http://127.0.0.1:' + supervisor.port + '/call', { method: 'POST', body: JSON.stringify({ args: ['report', 'annotate', f.report, '--diagnosis', f.diagnosis] }) });
      const deadline = Date.now() + 5000;
      while (!supervisor.calls.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
      expect(supervisor.calls.length).toBe(1);
      fs.writeFileSync(f.diagnosis, JSON.stringify(f.input(f.outside)));
      const reply = await (await request).json(), seen = JSON.parse(reply.stdout).data.seen;
      expect(seen.diagnoses[0].evidence[0].file).toBe(f.source);
    } finally { await supervisor.close(); }
  });
  it('增强报告公开同字节镜像，监督者保留实际原报告入口', async () => {
    const f = fixture(); fs.writeFileSync(f.diagnosis, JSON.stringify(f.input(f.source)));
    const reportDirectory = path.join(f.config.work, 'workspace', 'reports', 'native');
    fs.mkdirSync(reportDirectory, { recursive: true });
    const jsonFile = path.join(reportDirectory, 'report.json'), htmlFile = path.join(reportDirectory, 'report.html');
    fs.writeFileSync(jsonFile, '{"result":"FAIL","evidence":"原事实"}\n'); fs.writeFileSync(htmlFile, '<p>原事实 FAIL</p>\n');
    const executable = path.join(root, 'fake-report-cli.cjs');
    fs.writeFileSync(executable, `console.log(${JSON.stringify(JSON.stringify({ ok: true, data: { json: jsonFile, html: htmlFile } }))});`);
    const supervisor = await startEvalSupervisor({ ...f.config, cli: executable });
    try {
      const reply = await fetch('http://127.0.0.1:' + supervisor.port + '/call', { method: 'POST', body: JSON.stringify({ args: ['report', 'annotate', f.report, '--diagnosis', f.diagnosis] }) });
      const output = JSON.parse((await reply.json()).stdout);
      expect(output.data.verified_readonly_mirror).toBe(true);
      expect(path.relative(path.join(f.directory, 'reports'), output.data.json)).not.toMatch(/^\.\./);
      expect(fs.readFileSync(output.data.json).equals(fs.readFileSync(jsonFile))).toBe(true);
      expect(fs.readFileSync(output.data.html).equals(fs.readFileSync(htmlFile))).toBe(true);
      expect(supervisor.calls[0].private_report_json).toBe(jsonFile);
      expect(supervisor.calls[0].private_report_html).toBe(htmlFile);
      expect(fs.readFileSync(path.join(f.config.ledger, '1.raw.stdout'), 'utf8')).toContain(jsonFile);
    } finally { await supervisor.close(); }
  });
  it('半个请求体尚未入队时，seal 也标记未完成并立即关闭连接', async () => {
    const f = fixture(); let server;
    const create = httpDefault.createServer;
    vi.spyOn(httpDefault, 'createServer').mockImplementation((...args) => { server = create(...args); return server; });
    syncBuiltinESMExports();
    const supervisor = await startEvalSupervisor({ ...f.config, cli: '/unused-cli' });
    const reading = new Promise(resolve => server.once('request', resolve));
    const request = httpDefault.request({ hostname: '127.0.0.1', port: supervisor.port, path: '/call', method: 'POST' });
    request.on('error', () => {}); request.flushHeaders(); request.write('{"args":');
    try {
      await reading; expect(supervisor.calls.length).toBe(0); expect(supervisor.seal()).toBe(false);
      const closed = supervisor.close().then(() => true);
      expect(await Promise.race([closed, new Promise(resolve => setTimeout(() => resolve(false), 500))])).toBe(true);
    } finally { request.destroy(); await supervisor.close(); }
  });
});
