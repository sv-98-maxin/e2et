import type { ReportStepApi } from '../shared/report-model.js';
import { projectReportValue } from '../shared/acceptance.js';

type Ev = Record<string, unknown>;
const record = (value: unknown): value is Ev => value !== null && typeof value === 'object' && !Array.isArray(value);

export type ApiEvidenceChannel = 'response_header' | 'response_body' | 'request_body' | 'request_query' | 'request_complete';
export interface ApiEvidenceNeed {
  reqId: string;
  channel: ApiEvidenceChannel;
  header?: string;
}

export function apiEvidenceNeeds(kind: string, evidence: unknown): ApiEvidenceNeed[] {
  if (!Array.isArray(evidence)) return [];
  return evidence.flatMap((entry): ApiEvidenceNeed[] => {
    if (!record(entry) || typeof entry.req_id !== 'string') return [];
    if (typeof entry.header === 'string') return [{ reqId: entry.req_id, channel: 'response_header' as const, header: entry.header }];
    if (typeof entry.query === 'string') return [{ reqId: entry.req_id, channel: 'request_query' as const }];
    return [{ reqId: entry.req_id, channel: kind === 'request' ? 'request_body' as const : 'response_body' as const }];
  });
}

export function missingApiEvidence(needs: ApiEvidenceNeed[], apis: ReportStepApi[]): string[] {
  const seen = new Set<string>();
  return needs.flatMap(need => {
    const key = `${need.reqId}|${need.channel}|${need.header ?? ''}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const api = apis.find(item => item.reqId === need.reqId);
    if (!api) return [`请求 ${need.reqId} 的原始证据缺失`];
    if (need.channel === 'response_header') {
      const name = String(need.header ?? '').toLowerCase();
      const present = typeof api.respHeaders === 'string' && api.respHeaders.length > 0
        && api.respHeaders.split('\n').some(line => {
          const colon = line.indexOf(':');
          return colon > 0 && line.slice(0, colon).trim().toLowerCase() === name;
        });
      return present ? [] : [`请求 ${need.reqId} 的响应头 ${need.header} 证据缺失`];
    }
    if (need.channel === 'response_body') return api.respBody !== undefined ? [] : [`请求 ${need.reqId} 的响应正文证据缺失`];
    if (need.channel === 'request_body') return api.reqBody !== undefined ? [] : [`请求 ${need.reqId} 的请求正文证据缺失`];
    if (need.channel === 'request_query') return typeof api.url === 'string' && api.url.includes('?') ? [] : [`请求 ${need.reqId} 的 query 来源证据缺失`];
    return api.time !== undefined || (api.status !== undefined && api.status !== '') ? [] : [`请求 ${need.reqId} 的完成事实缺失`];
  });
}

export function buildReportApis(requests: Ev[], ids: string[], readBody: (ref: unknown) => string | undefined): ReportStepApi[] {
  return ids.flatMap(id => {
    const request = requests.find(event => event.id === id);
    if (!request || !['xhr', 'fetch'].includes(String(request.resource_type).toLowerCase())) return [];
    const url = String(request.url ?? '');
    const contentType = String(Object.entries((request.resp_headers ?? {}) as Ev).find(([key]) => key.toLowerCase() === 'content-type')?.[1] ?? '');
    let pathname = '';
    try { pathname = new URL(url).pathname; } catch {}
    if (/(?:cookie|token|password|passwd|pwd|secret|credential|authorization)/i.test(pathname)) return [];
    if (/html|javascript|css|image\/|font\//i.test(contentType) || /\.(?:html?|js|css|png|jpe?g|svg|woff2?)(?:\?|$)/i.test(url)) return [];
    const headers = typeof request.resp_headers === 'string' ? request.resp_headers
      : Object.entries((request.resp_headers ?? {}) as Ev).map(([key, value]) => `${key}: ${value}`).join('\n');
    const api: ReportStepApi = {
      reqId: id, method: String(request.method ?? ''), url, status: String(request.status ?? ''),
      path: String(request.path ?? ''), nav: String(request.nav ?? ''), callIndex: Number(request.call_index),
      reqBodyRef: typeof request.req_body_ref === 'string' ? request.req_body_ref : undefined,
      respBodyRef: typeof request.resp_body_ref === 'string' ? request.resp_body_ref : undefined,
      reqBody: readBody(request.req_body_ref), respBody: readBody(request.resp_body_ref), respHeaders: headers,
      traceId: headers.match(/^\s*eagleeye-traceid\s*:\s*(\S+)/im)?.[1],
      time: typeof request.started === 'number' ? new Date(request.started).toISOString() : undefined,
      mocked: request.mocked === true,
      mockTracked: request.mock_tracked === true,
    };
    return [projectReportValue(api).value as ReportStepApi];
  });
}
