const RESUME_METHODS = new Set([
  'page.open', 'page.state', 'page.read', 'page.inspect', 'page.screenshot', 'page.execute',
  'page.click', 'page.double_click', 'page.fill', 'page.type', 'page.press', 'page.select', 'page.choose',
  'page.upload', 'page.hover', 'page.scroll', 'page.switch-tab', 'page.back', 'page.refresh', 'page.category', 'page.fill-form',
  'assert.toast', 'assert.text', 'assert.visible', 'assert.absent', 'assert.table_row', 'assert.field', 'assert.url',
  'assert.style', 'assert.element', 'assert.stable', 'capture.element', 'mock.add', 'mock.clear',
  'debug.enable', 'debug.trigger', 'debug.resume', 'debug.disable',
]);

/** 旧日志/响应/快照读取不会唤醒暂停录像；未知方法也不会。 */
export function shouldResumeRecording(method: string, params: Record<string, unknown> = {}): boolean {
  return RESUME_METHODS.has(method) || method === 'assert.data' && params.value_ref === undefined;
}
