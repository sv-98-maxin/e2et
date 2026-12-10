import { afterEach, beforeEach, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { freezeEvalSource } from '../../scripts/debug-eval-source.mjs';
import { fileDigest, freezeTree } from '../../scripts/debug-eval-boundary.mjs';

let repo: string;
beforeEach(() => {
  repo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'e2et-eval-source-'));
  for (const directory of ['scripts', 'test/evals', 'test/fixtures/debug', 'skills/e2et', 'src/daemon', 'runtime/shared']) {
    fs.mkdirSync(path.join(repo, directory), { recursive: true });
    fs.writeFileSync(path.join(repo, directory, 'sample.ts'), 'export const value = 1;');
  }
  fs.writeFileSync(path.join(repo, 'src', 'cli.ts'), 'export const cli = 1;');
  fs.symlinkSync('../runtime/shared', path.join(repo, 'src', 'shared'));
});
afterEach(() => { fs.rmSync(repo, { recursive: true, force: true }); });

it('冻结完整 src，shared 只记录唯一 runtime 源码；输入冻结仍拒绝链接', () => {
  const hashes = freezeEvalSource(repo);
  expect(Object.keys(hashes).sort()).toEqual(['runtime/shared/sample.ts', 'scripts/sample.ts', 'skills/e2et/sample.ts',
    'src/cli.ts', 'src/daemon/sample.ts', 'test/evals/sample.ts', 'test/fixtures/debug/sample.ts'].sort());
  expect(hashes['runtime/shared/sample.ts']).toBe(fileDigest(path.join(repo, 'runtime/shared/sample.ts')));
  expect(() => freezeTree(path.join(repo, 'src'))).toThrow('冻结输入不能包含 symlink');
  fs.writeFileSync(path.join(repo, 'runtime/shared/sample.ts'), 'export const value = 2;');
  expect(freezeEvalSource(repo)).not.toEqual(hashes);
  fs.writeFileSync(path.join(repo, 'src/daemon/added.ts'), 'export const added = 1;');
  expect(freezeEvalSource(repo)).toHaveProperty('src/daemon/added.ts');
});

it.each(['src/extra', 'src/daemon/extra', 'runtime/shared/extra', 'scripts/extra'])('额外链接 %s 必须拒绝', relative => {
  fs.symlinkSync(path.join(repo, 'src/cli.ts'), path.join(repo, relative));
  expect(() => freezeEvalSource(repo)).toThrow(/冻结/);
});

it.each(['../src/daemon', '../runtime/../runtime/shared'])('共享链接改为 %s 必须拒绝', target => {
  fs.unlinkSync(path.join(repo, 'src/shared')); fs.symlinkSync(target, path.join(repo, 'src/shared'));
  expect(() => freezeEvalSource(repo)).toThrow('src/shared 必须映射到 ../runtime/shared');
});

it.each(['runtime/shared', 'scripts', 'src'])('源码根目录 %s 换成链接也必须拒绝', relative => {
  const directory = path.join(repo, relative), moved = path.join(repo, 'moved');
  fs.renameSync(directory, moved); fs.symlinkSync(moved, directory);
  expect(() => freezeEvalSource(repo)).toThrow(/映射|symlink/);
});
