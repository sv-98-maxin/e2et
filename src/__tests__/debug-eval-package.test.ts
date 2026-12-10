import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { assertFrozenFile, fileDigest, verifyFrozenPackage } from '../../scripts/debug-eval-package.mjs';

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'e2et-package-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

function packageFixture({ insideVersion = '0.4.0', installedVersion = insideVersion, insideCli = 'console.log("inside")', installedCli = insideCli } = {}) {
  const source = path.join(root, 'source', 'package');
  fs.mkdirSync(path.join(source, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: '@coder_maxin/e2et', version: insideVersion, bin: { e2et: 'dist/cli.js' } }));
  fs.writeFileSync(path.join(source, 'dist', 'cli.js'), insideCli);
  const tgz = path.join(root, 'frozen.tgz');
  execFileSync('tar', ['-czf', tgz, '-C', path.join(root, 'source'), 'package']);
  const installed = path.join(root, 'installed');
  fs.mkdirSync(path.join(installed, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(installed, 'package.json'), JSON.stringify({ name: '@coder_maxin/e2et', version: installedVersion, bin: { e2et: 'dist/cli.js' } }));
  fs.writeFileSync(path.join(installed, 'dist', 'cli.js'), installedCli);
  return { tgz, cli: path.join(installed, 'dist', 'cli.js'), packageData: JSON.parse(fs.readFileSync(path.join(installed, 'package.json'), 'utf8')) };
}

describe('正式冻结包门禁', () => {
  it('正式全矩阵缺少 tgz 必须失败', () => {
    const { cli, packageData } = packageFixture();
    expect(() => verifyFrozenPackage({ formal: true, tgz: null, cli, packageData })).toThrow();
  });
  it('传入隔离 CLI 与冻结包内 CLI 不一致必须失败', () => {
    const { tgz, cli, packageData } = packageFixture({ installedCli: 'console.log("different")' });
    expect(() => verifyFrozenPackage({ formal: true, tgz, cli, packageData })).toThrow();
  });
  it('隔离包版本与冻结包内版本不一致必须失败', () => {
    const { tgz, cli, packageData } = packageFixture({ installedVersion: '9.9.9' });
    expect(() => verifyFrozenPackage({ formal: true, tgz, cli, packageData })).toThrow();
  });
  it('冻结后 tgz 被改写必须失败', () => {
    const { tgz } = packageFixture();
    const expected = fileDigest(tgz);
    fs.appendFileSync(tgz, Buffer.from('tampered'));
    expect(() => assertFrozenFile(tgz, expected)).toThrow();
  });
  it('匹配的冻结包与隔离 CLI 可以通过', () => {
    const { tgz, cli, packageData } = packageFixture();
    expect(verifyFrozenPackage({ formal: true, tgz, cli, packageData })).toMatchObject({ package_name: '@coder_maxin/e2et', package_version: '0.4.0' });
    expect(() => assertFrozenFile(tgz, fileDigest(tgz))).not.toThrow();
  });
  it('非正式预检可以不提供 tgz', () => {
    const { cli, packageData } = packageFixture();
    expect(verifyFrozenPackage({ formal: false, tgz: null, cli, packageData })).toBeNull();
  });
  it('大于默认 1MiB 缓冲的合法包完整核验通过', () => {
    const large = 'x'.repeat(1.5 * 1024 * 1024);
    const { tgz, cli, packageData } = packageFixture({ insideCli: large, installedCli: large });
    expect(verifyFrozenPackage({ formal: true, tgz, cli, packageData })).toMatchObject({ package_name: '@coder_maxin/e2et', package_version: '0.4.0' });
  });
  it('大于默认缓冲但 CLI 不匹配仍拒绝', () => {
    const large = 'x'.repeat(1.5 * 1024 * 1024), other = 'y'.repeat(1.5 * 1024 * 1024);
    const { tgz, cli, packageData } = packageFixture({ insideCli: large, installedCli: other });
    expect(() => verifyFrozenPackage({ formal: true, tgz, cli, packageData })).toThrow(/CLI|字节/);
  });
});
