import * as fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

export const fileDigest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export const tarballIntegrity = file => 'sha512-' + createHash('sha512').update(fs.readFileSync(file)).digest('base64');

export function assertFrozenFile(file, expected, label = '冻结文件') {
  assert.equal(fileDigest(file), expected, label + '在冻结后发生变化: ' + file);
}

export function verifyFrozenPackage({ formal, tgz, cli, packageData }) {
  if (formal) assert(tgz, '正式全矩阵必须提供 E2ET_EVAL_TGZ');
  if (!tgz) return null;
  assert(fs.lstatSync(tgz, { throwIfNoEntry: false })?.isFile(), '冻结 tgz 必须是普通文件');
  const entries = execFileSync('tar', ['-tzf', tgz], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const packageEntry = entries.find(entry => /^package\/package\.json$/.test(entry));
  const cliEntry = entries.find(entry => /^package\/dist\/cli\.js$/.test(entry));
  assert(packageEntry && cliEntry, '冻结 tgz 缺少 package/package.json 或 package/dist/cli.js');
  const inside = JSON.parse(execFileSync('tar', ['-xOzf', tgz, packageEntry]).toString('utf8'));
  assert.equal(inside.name, packageData.name, 'tgz 包名与传入隔离包不一致');
  assert.equal(inside.version, packageData.version, 'tgz 版本与传入隔离包不一致');
  assert.equal(inside.bin?.e2et, packageData.bin?.e2et, 'tgz bin 与传入隔离包不一致');
  // 按真实 CLI 大小给 tar 输出留出充分且有界的缓冲；超出仍由 tar 直接失败，不截断比对。
  const maxBuffer = Math.max(2 * 1024 * 1024, fs.statSync(cli).size + 1024 * 1024);
  const insideCli = execFileSync('tar', ['-xOzf', tgz, cliEntry], { maxBuffer });
  const cliSha = createHash('sha256').update(insideCli).digest('hex');
  assert.equal(cliSha, fileDigest(cli), 'tgz 内 CLI 与传入隔离 CLI 字节不一致');
  return { package_name: inside.name, package_version: inside.version, cli_sha256: cliSha, entries: entries.length };
}
