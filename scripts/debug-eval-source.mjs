import * as fs from 'node:fs';
import * as path from 'node:path';
import { freezeTree, fileDigest } from './debug-eval-boundary.mjs';

export function freezeEvalSource(repo) {
  repo = fs.realpathSync(repo);
  if (fs.realpathSync(path.join(repo, 'src')) !== path.join(repo, 'src')) throw new Error('冻结源码目录不能是 symlink');
  const shared = path.join(repo, 'src', 'shared');
  if (!fs.lstatSync(shared).isSymbolicLink() || fs.readlinkSync(shared) !== '../runtime/shared'
    || fs.realpathSync(shared) !== path.join(repo, 'runtime', 'shared')) {
    throw new Error('src/shared 必须映射到 ../runtime/shared');
  }
  const hashes = {};
  for (const directory of ['scripts', 'test/evals', 'test/fixtures/debug', 'skills/e2et', 'runtime/shared']) {
    if (fs.realpathSync(path.join(repo, directory)) !== path.join(repo, directory)) throw new Error('冻结源码目录不能是 symlink');
    for (const [file, digest] of Object.entries(freezeTree(path.join(repo, directory)))) hashes[path.join(directory, file)] = digest;
  }
  for (const entry of fs.readdirSync(path.join(repo, 'src'), { withFileTypes: true })) {
    if (entry.name === 'shared') continue;
    const relative = path.join('src', entry.name), file = path.join(repo, relative);
    if (entry.isDirectory()) {
      for (const [child, digest] of Object.entries(freezeTree(file))) hashes[path.join(relative, child)] = digest;
    } else if (entry.isFile()) hashes[relative] = fileDigest(file);
    else throw new Error('冻结源码只能包含普通文件、目录和已核实的 src/shared 映射');
  }
  return hashes;
}
