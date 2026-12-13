import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { authStatePath, defaultAuthStatePath } from '../browser/managed-browser.js';

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'review-fix-'));
const ENV: NodeJS.ProcessEnv = { ...process.env, E2ET_HOME: TMP_HOME };
afterAll(() => fs.rmSync(TMP_HOME, { recursive: true, force: true }));

describe('authStatePath respects E2ET_HOME', () => {
  it('默认路径在 E2ET_HOME 下，不写真 HOME', () => {
    const p = defaultAuthStatePath(ENV);
    expect(p).toContain(TMP_HOME);
    expect(p).not.toContain(os.homedir() + '/.e2et');
    expect(p).toBe(path.join(TMP_HOME, 'auth', 'imported.json'));
  });

  it('E2ET_AUTH_STATE 覆盖优先', () => {
    const p = authStatePath({ ...ENV, E2ET_AUTH_STATE: '/custom/path.json' });
    expect(p).toBe('/custom/path.json');
  });
});
