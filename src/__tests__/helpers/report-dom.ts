import * as vm from 'node:vm';
import { renderReportHtml, type ReportData } from '../../shared/report-render.js';

/** 用最小 DOM 跑报告实际内联脚本；浏览器排版与媒体解码另用 e2et 验证。 */
export class ReportElement {
  children: ReportElement[] = [];
  parentElement?: ReportElement;
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  handlers = new Map<string, Array<(event: any) => void>>();
  className = '';
  hidden = false;
  disabled = false;
  open = false;
  value = '';
  src = '';
  alt = '';
  type = '';
  id = '';
  min = '';
  max = '';
  step = '';
  title = '';
  currentTime = 0;
  duration = 0;
  paused = true;
  playbackRate = 1;
  play(): void { this.paused = false; }
  pause(): void { this.paused = true; }
  private text = '';
  style = { setProperty: (_key: string, _value: string) => {} };
  classList = {
    contains: (name: string) => this.className.split(/\s+/).includes(name),
    add: (...names: string[]) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(' '); },
    remove: (...names: string[]) => { this.className = this.className.split(/\s+/).filter(name => !names.includes(name)).join(' '); },
    toggle: (name: string, force?: boolean) => {
      const enabled = force ?? !this.classList.contains(name);
      if (enabled) this.classList.add(name); else this.classList.remove(name);
      return enabled;
    },
  };
  constructor(readonly tagName: string, readonly ownerDocument: ReportDocument) {}
  get textContent(): string { return this.text + this.children.map(child => child.textContent).join(''); }
  set textContent(value: string) { this.replaceChildren(); this.text = String(value); }
  get isConnected(): boolean { return this === this.ownerDocument.body || Boolean(this.parentElement?.isConnected); }
  append(...children: ReportElement[]): void {
    for (const child of children) {
      child.remove(); child.parentElement = this; this.children.push(child);
    }
  }
  remove(): void {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
    this.parentElement = undefined;
  }
  replaceChildren(...children: ReportElement[]): void {
    for (const child of this.children) child.parentElement = undefined;
    this.children = []; this.text = ''; this.append(...children);
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = String(value);
    if (name === 'class') this.className = value;
    if (name === 'id') this.id = value;
    if (name === 'min') this.min = value;
    if (name === 'max') this.max = value;
    if (name === 'step') this.step = value;
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
  }
  getAttribute(name: string): string | null { return this.attributes[name] ?? null; }
  removeAttribute(name: string): void { delete this.attributes[name]; }
  matches(selector: string): boolean {
    if (selector.includes(',')) return selector.split(',').some(part => this.matches(part.trim()));
    const tag = selector.match(/^[a-z][\w-]*/)?.[0];
    if (tag && tag !== this.tagName) return false;
    const id = selector.match(/#([\w-]+)/)?.[1];
    if (id && this.attributes.id !== id) return false;
    for (const match of selector.matchAll(/\.([\w-]+)/g)) if (!this.classList.contains(match[1])) return false;
    for (const [, name, quoted, bare] of selector.matchAll(/\[([\w-]+)(?:=(?:"([^"]*)"|([^\]]+)))?\]/g)) {
      const actual = name.startsWith('data-') ? this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())]
        : name === 'hidden' ? this.hidden ? '' : undefined : this.attributes[name];
      if (actual === undefined || quoted !== undefined && actual !== quoted || bare !== undefined && actual !== bare) return false;
    }
    return true;
  }
  querySelectorAll(selector: string): ReportElement[] {
    const scoped = selector.match(/^:scope\s*>\s*(.+)$/);
    if (scoped) return this.children.filter(child => child.matches(scoped[1]));
    const result: ReportElement[] = [];
    for (const child of this.children) {
      if (child.matches(selector)) result.push(child);
      result.push(...child.querySelectorAll(selector));
    }
    return result;
  }
  querySelector(selector: string): ReportElement | null { return this.querySelectorAll(selector)[0] ?? null; }
  closest(selector: string): ReportElement | null { return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null; }
  contains(element: ReportElement): boolean { return this === element || this.children.some(child => child.contains(element)); }
  addEventListener(type: string, handler: (event: any) => void): void {
    const handlers = this.handlers.get(type) ?? []; handlers.push(handler); this.handlers.set(type, handlers);
  }
  dispatch(type: string, fields: Record<string, unknown> = {}): void {
    const event = { target: this, currentTarget: this, preventDefault: () => {}, ...fields };
    for (const handler of this.handlers.get(type) ?? []) handler(event);
  }
  click(): void { if (!this.disabled) { this.focus(); this.dispatch('click'); } }
  focus(): void { this.ownerDocument.activeElement = this; }
  scrollIntoView(): void {}
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number } { return { left: 10, top: 10, right: 300, bottom: 300 }; }
  showModal(): void { this.open = true; }
  close(): void { this.open = false; this.dispatch('close'); }
  async requestFullscreen(): Promise<void> { this.ownerDocument.fullscreenElement = this; this.ownerDocument.dispatch('fullscreenchange'); }
}

class ReportDocument {
  body = new ReportElement('body', this);
  documentElement = new ReportElement('html', this);
  activeElement = this.body;
  fullscreenElement: ReportElement | null = null;
  hidden = false;
  handlers = new Map<string, Array<(event: any) => void>>();
  createElement(tag: string): ReportElement { return new ReportElement(tag, this); }
  createElementNS(_namespace: string, tag: string): ReportElement { return new ReportElement(tag, this); }
  getElementById(id: string): ReportElement | null { return this.body.querySelector('#' + id); }
  querySelectorAll(selector: string): ReportElement[] { return this.body.querySelectorAll(selector); }
  querySelector(selector: string): ReportElement | null { return this.body.querySelector(selector); }
  addEventListener(type: string, handler: (event: any) => void): void {
    const handlers = this.handlers.get(type) ?? []; handlers.push(handler); this.handlers.set(type, handlers);
  }
  dispatch(type: string, event: any = {}): void { for (const handler of this.handlers.get(type) ?? []) handler(event); }
  async exitFullscreen(): Promise<void> { this.fullscreenElement = null; this.dispatch('fullscreenchange'); }
  createRange(): { selectNodeContents: (element: ReportElement) => void } { return { selectNodeContents: () => {} }; }
}

export function renderDom(data: ReportData, options: { writeClipboard?: (text: string) => Promise<void> } = {}) {
  const html = renderReportHtml(data);
  const document = new ReportDocument();
  const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script id="report-data"'));
  const stack = [document.body];
  for (const token of body.match(/<[^>]+>|[^<]+/g) ?? []) {
    if (token.startsWith('</')) { stack.pop(); continue; }
    if (token.startsWith('<')) {
      const tag = token.match(/^<([\w-]+)/)?.[1];
      if (!tag) continue;
      const element = document.createElement(tag);
      for (const [, name, value] of token.matchAll(/([\w-]+)="([^"]*)"/g)) element.setAttribute(name, value);
      element.hidden = /\shidden(?:\s|>)/.test(token);
      element.disabled = /\sdisabled(?:\s|>)/.test(token);
      element.open = /\sopen(?:\s|>)/.test(token);
      stack.at(-1)!.append(element);
      if (!['img', 'input', 'br', 'hr'].includes(tag) && !token.endsWith('/>')) stack.push(element);
    } else if (token.trim()) {
      const text = document.createElement('text'); text.textContent = token.trim(); stack.at(-1)!.append(text);
    }
  }
  const raw = html.match(/<script id="report-data" type="application\/json">([\s\S]*?)<\/script>/)![1];
  const payload = document.createElement('script'); payload.setAttribute('id', 'report-data'); payload.textContent = raw; document.body.append(payload);
  const script = [...html.matchAll(/<script(?:[^>]*)>([\s\S]*?)<\/script>/g)][1][1];
  let now = 0, timerId = 0;
  const timers = new Map<number, () => void>();
  const window = { matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    getSelection: () => ({ removeAllRanges: () => {}, addRange: () => {} }), addEventListener: () => {} };
  const sandbox = { document, window, URL, navigator: { clipboard: { writeText: options.writeClipboard ?? (async () => {}) } }, console,
    performance: { now: () => now }, requestAnimationFrame: (callback: () => void) => { timers.set(++timerId, callback); return timerId; },
    cancelAnimationFrame: (id: number) => timers.delete(id), setTimeout: () => 0, clearTimeout: () => {} };
  vm.runInNewContext(script, sandbox);
  return { html, payload: JSON.parse(raw), document,
    el: (id: string): ReportElement => { const found = document.getElementById(id); if (!found) throw new Error('报告缺少 #' + id); return found; },
    advanceTime: (ms: number) => { now += ms; const callbacks = [...timers.values()]; timers.clear(); callbacks.forEach(callback => callback()); },
    pendingTimers: () => timers.size,
  };
}
