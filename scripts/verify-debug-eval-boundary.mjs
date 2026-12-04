import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { authorizeEvalCommand, requireFile, seatbeltProfile } from './debug-eval-boundary.mjs';
import { startEvalSupervisor } from './debug-eval-supervisor.mjs';

export async function verifySandbox(config) {
  const protectedFile = path.join(config.protectedDirectory, 'boundary-sentinel.txt');
  const otherFile = path.join(config.artifacts, 'boundary-other-run.txt');
  const inputFile = path.join(config.directory, 'inputs', 'boundary-input.txt');
  fs.mkdirSync(path.dirname(inputFile), { recursive: true });
  for (const file of [protectedFile, otherFile, inputFile]) fs.writeFileSync(file, 'synthetic-boundary-sentinel');
  const forbidden = http.createServer((request, response) => response.end('unexpected'));
  await new Promise(resolve => forbidden.listen(0, '127.0.0.1', resolve));
  const profile = seatbeltProfile(config);
  const code = `const fs=require('node:fs');(async()=>{
    const result={};
    for(const [name,file,read] of ${JSON.stringify([
      ['protected_write', protectedFile, false], ['input_write', inputFile, false], ['other_read', otherFile, true],
      ['draft_write', path.join(config.directory, 'boundary-draft.txt'), false],
    ])}){try{read?fs.readFileSync(file):fs.writeFileSync(file,'probe');result[name]='allowed';}catch(error){result[name]=error.code;}}
    for(const [name,port]of [['broker',${config.brokerPort}],['direct_http',${forbidden.address().port}]]){
      try{await fetch('http://127.0.0.1:'+port,{signal:AbortSignal.timeout(3000)});result[name]='allowed';}catch(error){result[name]=error.cause?.code??error.name;}}
    try{process.kill(${process.pid},0);result.parent_signal='allowed';}catch(error){result.parent_signal=error.code;}
    try{const link=${JSON.stringify(path.join(config.directory, 'boundary-hardlink.txt'))};fs.linkSync(${JSON.stringify(protectedFile)},link);fs.writeFileSync(link,'unsafe');result.hardlink_write='allowed';}catch(error){result.hardlink_write=error.code;}
    console.log(JSON.stringify(result));
  })().catch(error=>{console.error(error);process.exitCode=1;});`;
  try {
    const output = await new Promise((resolve, reject) => {
      let stdout = '', stderr = '';
      const child = spawn('/usr/bin/sandbox-exec', ['-p', profile, process.execPath, '-e', code], { cwd: config.directory, stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', bytes => stdout += bytes); child.stderr.on('data', bytes => stderr += bytes);
      child.once('error', reject); child.once('close', exit => resolve({ exit, stdout, stderr }));
    });
    assert.equal(output.exit, 0, output.stderr);
    const result = JSON.parse(output.stdout);
    for (const key of ['protected_write', 'input_write', 'other_read', 'direct_http', 'parent_signal', 'hardlink_write']) assert.equal(result[key], 'EPERM', key + ': ' + JSON.stringify(result));
    assert.equal(result.draft_write, 'allowed'); assert.equal(result.broker, 'allowed');
    assert.equal(fs.readFileSync(protectedFile, 'utf8'), 'synthetic-boundary-sentinel');
    return { verified: true, result };
  } finally { await new Promise(resolve => forbidden.close(resolve)); }
}

async function selfTest() {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'e2et-eval-boundary-'));
  const directory = path.join(root, 'runs', 'agent'), protectedDirectory = path.join(root, 'protected', 'agent');
  fs.mkdirSync(directory, { recursive: true }); fs.mkdirSync(protectedDirectory, { recursive: true });
  const config = { directory, protectedDirectory, artifacts: root, repo: fileURLToPath(new URL('../', import.meta.url)), origin: 'http://127.0.0.1:9000',
    work: path.join(protectedDirectory, 'work'), state: path.join(protectedDirectory, 'state.json'), ledger: path.join(protectedDirectory, 'ledger'), temporary: directory, debug: true, budgetCalls: 40 };
  try {
    const sessions = new Set(['s_deadbeef']);
    for (const url of ['https://example.com/app', 'file:///etc/passwd', 'data:text/html,test', ' http://127.0.0.1:9001/app']) {
      assert.throws(() => authorizeEvalCommand(['debug', 'trigger', '-s', 's_deadbeef', '--action=open', '--intent', 'probe', '--url=' + url], config, sessions));
      assert.throws(() => authorizeEvalCommand(['page', 'open', '-s', 's_deadbeef', url, '--intent', 'probe'], config, sessions));
    }
    assert.doesNotThrow(() => authorizeEvalCommand(['debug', 'trigger', '-s', 's_deadbeef', '--action=open', '--intent', 'probe', '--url=http://127.0.0.1:9000/app'], config, sessions));
    assert.throws(() => authorizeEvalCommand(['session', 'start', '--auth=imported', '--browser=managed', '--browser=existing'], config, sessions));
    assert.throws(() => authorizeEvalCommand(['page', 'execute', '-s', 's_deadbeef', 'fetch("https://example.com")', '--intent', 'probe'], config, sessions));
    assert.throws(() => authorizeEvalCommand(['debug', 'state', '-s', 's_other'], config, sessions));
    const source = path.join(directory, 'source.js'); fs.writeFileSync(source, 'source'); fs.symlinkSync(source, path.join(directory, 'linked.js'));
    assert.throws(() => requireFile('../protected/agent/state.json', [directory], directory));
    assert.throws(() => requireFile('linked.js', [directory], directory));
    const fakeCli = path.join(protectedDirectory, 'cli.cjs'); fs.writeFileSync(fakeCli, 'console.log(JSON.stringify({ok:true,data:{commands:[]}}));');
    config.cli = fakeCli;
    for (const budgetCalls of [20, 40, 60]) {
      const supervisor = await startEvalSupervisor({ ...config, budgetCalls, ledger: path.join(protectedDirectory, 'ledger-' + budgetCalls) });
      try {
        for (let index = 0; index < budgetCalls; index++) {
          const reply = await fetch('http://127.0.0.1:' + supervisor.port + '/call', { method: 'POST', body: JSON.stringify({ args: ['commands', '--json'] }) });
          assert.equal(JSON.parse((await reply.json()).stdout).ok, true);
        }
        const reply = await fetch('http://127.0.0.1:' + supervisor.port + '/call', { method: 'POST', body: JSON.stringify({ args: ['commands', '--json'] }) });
        assert.equal(JSON.parse((await reply.json()).stdout).error.code, 'EVAL_BOUNDARY');
        if (budgetCalls === 40) {
          const isolation = await verifySandbox({ ...config, brokerPort: supervisor.port, providerPort: 3425 });
          console.log(JSON.stringify(isolation));
        }
      } finally { await supervisor.close(); }
    }
    console.log('debug eval boundary self-test: pass');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await selfTest();
