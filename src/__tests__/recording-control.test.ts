import { describe, expect, it } from 'vitest';
import { shouldResumeRecording } from '../daemon/recording-control.js';
import { dispatch } from '../cli/router.js';
import { commandDefinitions } from '../cli/commands.js';

describe('恢复录像的执行边界', () => {
  it.each([
    'page.open', 'page.state', 'page.read', 'page.inspect', 'page.screenshot', 'page.click', 'page.double_click',
    'page.fill', 'page.type', 'page.press', 'page.select', 'page.choose', 'page.scroll', 'page.hover',
    'page.upload', 'page.switch-tab', 'page.back', 'page.refresh', 'page.category', 'page.fill-form',
    'assert.text', 'assert.visible', 'assert.absent', 'assert.style', 'assert.element', 'assert.stable',
    'capture.element', 'mock.add', 'mock.clear', 'debug.enable', 'debug.trigger', 'debug.resume', 'debug.disable',
  ])('%s 执行前恢复', method => { expect(shouldResumeRecording(method)).toBe(true); });
  it.each([
    'page.console', 'assert.api', 'assert.request', 'assert.console', 'capture.api',
    'debug.state', 'debug.scopes', 'debug.object', 'debug.source', 'stop', 'recording.pause',
    'page.unknown', 'assert.unknown', 'debug.unknown',
  ])('%s 不唤醒暂停', method => { expect(shouldResumeRecording(method)).toBe(false); });
  it('execute 即使 observe 也保守恢复，data 仅保存值读取保持暂停', () => {
    expect(shouldResumeRecording('page.execute', { observe: true })).toBe(true);
    expect(shouldResumeRecording('assert.data', { value_ref: 'before' })).toBe(false);
    expect(shouldResumeRecording('assert.data', { global: 'status' })).toBe(true);
  });
  it('命令可发现且必须显式给两个合法原因之一', async () => {
    const command = commandDefinitions().find(command => command.name === 'session' && command.subcommand === 'pause-recording');
    expect(command?.args.find(arg => arg.name === '--reason')?.enum).toEqual(['awaiting_user', 'off_page_work']);
    for (const flags of [[], ['--reason', 'idle'], ['--reason', '']]) {
      const lines: string[] = [];
      expect(await dispatch(['session', 'pause-recording', '-s', 'missing', ...flags], { stdout: line => lines.push(line), stderr: () => {} })).toBe(2);
      expect(JSON.parse(lines.join(''))).toMatchObject({ ok: false, error: { code: 'USAGE' } });
    }
  });
});
