import { describe, expect, it } from 'vitest';
import { dispatch } from '../cli/router.js';
import { commandDefinitions } from '../cli/commands.js';

describe('debug CLI 合同', () => {
  it('8 个调试入口和原生报告附注均可发现', async () => {
    const lines: string[] = [];
    expect(await dispatch(['commands', 'debug', '--json'], { stdout: line => lines.push(line), stderr: () => {} })).toBe(0);
    const json = JSON.parse(lines.join(''));
    expect(json.ok).toBe(true);
    expect(json.data.commands.map((command: { subcommand: string }) => command.subcommand)).toEqual([
      'enable', 'trigger', 'state', 'scopes', 'object', 'source', 'resume', 'disable',
    ]);
    expect(commandDefinitions()).toHaveLength(60);
    expect(commandDefinitions().find(command => command.name === 'report' && command.subcommand === 'annotate')?.args.map(arg => arg.name)).toEqual(['report-facts-json', '--diagnosis']);
  });

  it.each([
    ['trigger', '-s', 'missing', '--action', 'click', '--target', 'css=#load', '--url', 'http://example.test', '--intent', '诊断'],
    ['trigger', '-s', 'missing', '--action', 'click', '--target', '[0]', '--intent', '诊断'],
    ['trigger', '-s', 'missing', '--action', 'open', '--url', 'file:///etc/passwd', '--intent', '诊断'],
    ['trigger', '-s', 'missing', '--action', 'press', '--key', 'Enter', '--intent', ' '],
    ['state', '-s', 'missing', '--after', '-1'],
    ['scopes', '-s', 'missing', '--pause', 'p1'],
    ['enable', '-s', 'missing', '--exceptions', 'caught'],
  ])('信任边界拒绝非法输入 %j', async (...args) => {
    const lines: string[] = [];
    expect(await dispatch(['debug', ...args], { stdout: line => lines.push(line), stderr: () => {} })).toBe(2);
    expect(JSON.parse(lines.join(''))).toMatchObject({ ok: false, error: { code: 'USAGE' } });
  });
});
