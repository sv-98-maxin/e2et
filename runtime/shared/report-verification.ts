import type { AcceptanceTrigger } from './acceptance.js';
import type { ReportEvent, ReportImage, ReportPageContext } from './report-model.js';

export const UI_ACTION_KINDS = ['open', 'navigate', 'refresh', 'reload', 'back', 'click', 'double_click', 'fill', 'type', 'fill_form', 'press', 'hover', 'scroll', 'select', 'choose', 'category', 'upload', 'drag', 'switch_tab'] as const;
export const UI_ASSERT_KINDS = ['text', 'toast', 'field', 'field_value', 'table_row', 'table-row', 'visible', 'absent', 'visibility', 'exists', 'state', 'style', 'element', 'url', 'nav'] as const;
export const isUiAction = (event: ReportEvent): boolean => event.type === 'action' && (UI_ACTION_KINDS as readonly string[]).includes(event.kind);
export const isUiAssertion = (event: ReportEvent): boolean => event.type === 'assert' && (UI_ASSERT_KINDS as readonly string[]).includes(event.kind);
const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const actionAliases: Record<string, string> = { navigate: 'open', reload: 'refresh' };
const actionKind = (kind: string): string => actionAliases[kind] ?? kind;

const precedes = (event: ReportEvent, before?: ReportEvent): boolean => !before || (Number.isFinite(event.endedAt) && Number.isFinite(before.startedAt)
  ? event.endedAt! <= before.startedAt! : event.sequence < before.sequence);
export function samePageContext(first: ReportPageContext | undefined, second: ReportPageContext | undefined): boolean {
  return Boolean(first && second && first.stable !== false && second.stable !== false
    && ['target_id', 'frame_id', 'loader_id'].every(key => typeof first[key as keyof ReportPageContext] === 'string' && first[key as keyof ReportPageContext] === second[key as keyof ReportPageContext])
    && (first.nav === undefined || second.nav === undefined || first.nav === second.nav));
}

export function collectPageContexts(tree: unknown, targetId: string, nav?: string): ReportPageContext[] {
  const contexts: ReportPageContext[] = [];
  const visit = (node: unknown): void => {
    const current = record(node), frame = record(current.frame);
    if (typeof frame.id === 'string' && typeof frame.loaderId === 'string') contexts.push({ target_id: targetId, frame_id: frame.id, loader_id: frame.loaderId, ...(nav ? { nav } : {}) });
    if (Array.isArray(current.childFrames)) current.childFrames.forEach(visit);
  };
  visit(record(tree).frameTree);
  return contexts;
}

export function triggerActions(trigger: AcceptanceTrigger | undefined, group: string, events: readonly ReportEvent[], before?: ReportEvent): ReportEvent[] {
  if (!trigger) return [];
  const scan = events.filter(event => event.type === 'action' && precedes(event, before) && event.executed === true && event.status === 'pass')
    .sort((first, second) => first.sequence - second.sequence);
  const apiStart = (action: ReportEvent): boolean => trigger.kind === 'api' && events.some(event => {
    if (event.kind !== 'request' || !precedes(event, before) || event.actionId !== action.id) return false;
    const request = record(event.actual);
    return request.method === trigger.method && request.path === trigger.path
      && Number(request.status) >= 200 && Number(request.status) < 300 && !request.failed && request.mock_tracked === true && request.mocked !== true;
  });
  const triggers: ReportEvent[] = [];
  for (const event of scan) {
    const matched = event.group === group && (trigger.kind === 'ui'
      ? isUiAction(event) && actionKind(event.kind) === actionKind(trigger.action)
      : event.kind === 'execute' && apiStart(event));
    if (matched) triggers.push(event);
    else if (event.kind === 'execute') triggers.length = 0;
  }
  return triggers;
}

/** 独立阶段图只能证明本动作之后的 UI 断言；group 最后图不能回填旧动作。 */
export function assertionImages(assertion: ReportEvent, events: readonly ReportEvent[], images: readonly ReportImage[]): ReportImage[] {
  const action = events.find(event => event.type === 'action' && event.id === assertion.actionId);
  if (!action || action.executed !== true || action.status !== 'pass') return [];
  const group = assertion.group ?? action.group;
  return images.filter(image => {
    const shot = events.find(event => event.id === image.eventId && event.type === 'screenshot' && event.status === 'pass');
    if (!shot || image.phase === 'completion' || image.actionId !== action.id || shot.actionId !== action.id || (shot.group ?? action.group) !== group) return false;
    if (!image.src.startsWith('data:image/')) return false;
    const context = shot.contexts?.find(context => context.frame_id === assertion.context?.frame_id) ?? shot.context;
    return shot.sequence > assertion.sequence && samePageContext(assertion.context, context)
      && !events.some(event => isUiAssertion(event) && event.id !== assertion.id
        && event.sequence > assertion.sequence && event.sequence < shot.sequence
        && event.actionId === assertion.actionId && (event.group ?? group) === group
        && samePageContext(event.context, assertion.context)
        && (assertion.checkId === undefined || event.checkId !== assertion.checkId))
      && !events.some(event => (isUiAction(event) || event.kind === 'navigation') && event.sequence > assertion.sequence && event.sequence < shot.sequence);
  });
}

export function checkUiEvidence(attempts: readonly ReportEvent[], trigger: AcceptanceTrigger | undefined, group: string, events: readonly ReportEvent[], images: readonly ReportImage[]) {
  const ui = attempts.filter(isUiAssertion), missing: string[] = [], imageIds = new Set<string>();
  if (attempts.some(attempt => !isUiAssertion(attempt))) missing.push('UI 检查混绑了接口或数据断言，辅助条件应独立声明 support');
  if (!ui.length) missing.push('没有正式 UI 断言，接口或页面数据断言不能替代页面结果');
  for (const assertion of ui) {
    if (trigger?.kind === 'ui' && !events.some(action => action.id === assertion.actionId && isUiAction(action))) missing.push(`UI 断言 ${assertion.id} 关联的是脚本而非 UI 操作，不能借此前点击核销 UI 路径`);
    if (!Object.hasOwn(assertion, 'actual') || assertion.actual === undefined || assertion.actualStatus === 'not_collected' || assertion.actualStatus === 'unavailable' || assertion.truncated) missing.push(`UI 断言 ${assertion.id} 的实测值缺失或截断`);
    if (!triggerActions(trigger, group, events, assertion).length) missing.push(`UI 断言 ${assertion.id} 之前没有已声明的触发动作`);
    const shots = assertionImages(assertion, events, images);
    if (!shots.length) missing.push(`UI 断言 ${assertion.id} 缺少本阶段断言后的独立截图`);
    shots.forEach(image => imageIds.add(image.id));
  }
  return { missing, imageIds: [...imageIds] };
}

export function checkSupportEvidence(attempts: readonly ReportEvent[]): { missing: string[]; imageIds: string[] } {
  const missing: string[] = [];
  for (const assertion of attempts) {
    if (assertion.executed !== true || assertion.status === 'not_run') {
      missing.push(`辅助断言 ${assertion.id} 未执行`);
      continue;
    }
    if (assertion.status !== 'pass') continue;
    if (!Object.hasOwn(assertion, 'actual') || assertion.actual === undefined
      || assertion.actualStatus === 'missing' || assertion.actualStatus === 'unavailable' || assertion.actualStatus === 'not_collected') {
      missing.push(`辅助断言 ${assertion.id} 的实测值缺失`);
    } else if (assertion.truncated) {
      missing.push(`辅助断言 ${assertion.id} 的实测值被截断`);
    }
  }
  return { missing, imageIds: [] };
}
