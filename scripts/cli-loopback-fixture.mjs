// 工具自身 loopback 自测 HTTP 入口；页面模板/样式/页面脚本在 test/support/loopback/。
// 正模式、negative、category_noop 的响应字节与事件顺序由固定输入 cmp 守住。
import * as fs from 'node:fs';
import * as http from 'node:http';
import {
  buildBetaActionsPage,
  buildFormDuplicatePage,
  buildFormFramePage,
  buildFormOrderPage,
  buildFormPage,
  buildFormWriteFailurePage,
  buildIdentityPage,
  buildNativeSelectionPage,
  buildNavigationFramePage,
  buildNavigationPage,
  buildPage,
  buildScrollFramePage,
  buildScrollPage,
  buildSelectionFramePage,
  buildSelectionPage,
  buildWaitPage,
} from '../test/support/loopback/templates.mjs';
let negative = false;
// category 中间层 click noop（POST /fixture-mode 的 category_noop 字段）：仅使「蔬菜」click 不展开
// 叶菜；与 negative 独立，负模式只置 categoryNoop、negative 保持 false，同 IR/同 URL 回放必红
let categoryNoop = false;
const records = [];
const convergenceHtml = fs.readFileSync(new URL('../test/fixtures/convergence/page.html', import.meta.url), 'utf8');
const convergenceJs = fs.readFileSync(new URL('../test/fixtures/convergence/page.js', import.meta.url), 'utf8');

/** /contract-navigation/slow：延迟 1500ms 后发 headers + 完整 HTML。
 *  延迟 headers 避免过早 commit，也给后台 tab 的 1s timer clamp 留窗口。 */
function handleNavigationSlow(res) {
  const html = buildNavigationPage();
  setTimeout(() => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  }, 1500);
}

function getApiData() {
  return negative ? {
    deep: { a: { b: { c: 'wrong' } } },
    arr: [4, 5],
    numStr: '99',
    nullVal: 'not-null',
    items: [{id:'a',score:1},{id:'b',score:9}],
  } : {
    deep: { a: { b: { c: 'deep-val' } } },
    arr: [1, 2, 3],
    numStr: '42',
    nullVal: null,
    optional: 'present',
    items: [{id:'a',score:1},{id:'b',score:2}],
  };
}

// API 夹具响应数据：只供本入口的响应分支使用，不属于页面模板。
const CRED_PAYLOAD = { token: "fixture_only_credential", amount: 100, items: [{ id: "a", token: "fixture_only_a", amount: 10 }, { id: "b", token: "fixture_only_b", amount: 20 }], payload: { ref: "business", template: "literal", from_action: "ordinary" }, markerLiteral: "[REDACTED]" };

const server = http.createServer((req, res) => {
  const urlPath = req.url.split('?')[0];
  const state = { negative, categoryNoop };

  if (urlPath === '/create' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const record = { id: records.length + 1, ...JSON.parse(body) };
      records.push(record);
      console.log(JSON.stringify({ method: 'POST', path: '/create', id: record.id }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, data: record }));
    });
  } else if (urlPath === '/fixture-mode' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const mode = JSON.parse(body);
      negative = !!mode.negative;
      categoryNoop = mode.category_noop === true;
      console.log(JSON.stringify({ method: 'POST', path: '/fixture-mode', negative }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ negative, category_noop: categoryNoop }));
    });
  } else if (urlPath === '/fixture-beta-observations') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(records.filter(record => record.path === '/fixture-beta-event' || record.path === '/fixture-wait-output')));
  } else if (urlPath === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildPage(state));
  } else if (urlPath === '/contract-convergence') {
    const mode = new URL(req.url, 'http://localhost').searchParams.get('mode') ?? 'native';
    if (!['native', 'aria', 'native-readonly', 'aria-readonly', 'native-rename', 'aria-rename'].includes(mode)) {
      res.writeHead(400); res.end('Unknown convergence mode'); return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(convergenceHtml.replace('__CONVERGENCE_MODE__', mode).replace('__CONVERGENCE_NEGATIVE__', String(negative)));
  } else if (urlPath === '/contract-convergence/page.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    res.end(convergenceJs);
  } else if (urlPath === '/contract-wait' || urlPath === '/contract-wait/frame') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildWaitPage(state, urlPath.endsWith('/frame')));
  } else if (urlPath === '/contract-beta-actions' || urlPath === '/contract-beta-actions/frame') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildBetaActionsPage(state, urlPath.endsWith('/frame')));
  } else if (urlPath === '/fixture-beta-event' || urlPath === '/fixture-wait-output') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => { records.push({ path: urlPath, body }); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); });
  } else if (urlPath === '/api/wait-order' || urlPath === '/api/wait-budget' || urlPath === '/api/beta-popup-early') {
    const delay = urlPath === '/api/wait-budget' ? 450 : urlPath === '/api/wait-order' ? 450 : 0;
    setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ fixture: 'ready' })); }, delay);
  } else if (urlPath === '/contract-scroll') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildScrollPage(state));
  } else if (urlPath === '/contract-scroll-frame') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildScrollFramePage());
  } else if (urlPath === '/contract-navigation') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildNavigationPage());
  } else if (urlPath === '/contract-navigation/frame') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildNavigationFramePage());
  } else if (urlPath === '/contract-native-selection') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildNativeSelectionPage(state));
  } else if (urlPath === '/contract-selection') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildSelectionPage(state));
  } else if (urlPath === '/contract-selection-frame') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildSelectionFramePage(state));
  } else if (urlPath === '/contract-form') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildFormPage());
  } else if (urlPath === '/contract-form-frame') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildFormFramePage());
  } else if (urlPath === '/contract-form-duplicate') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildFormDuplicatePage());
  } else if (urlPath === '/contract-form-write-failure') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildFormWriteFailurePage());
  } else if (urlPath === '/contract-form-order') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildFormOrderPage());
  } else if (urlPath === '/contract-identity') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildIdentityPage(state));
  } else if (urlPath === '/contract-navigation/slow') {
    handleNavigationSlow(res);
  } else if (urlPath === '/contract-navigation/redirect') {
    // redirect 链：302 → /contract-navigation/redirect-hop → 302 → /contract-navigation（同 origin）
    res.writeHead(302, { Location: '/contract-navigation/redirect-hop' });
    res.end();
  } else if (urlPath === '/contract-navigation/redirect-hop') {
    res.writeHead(302, { Location: '/contract-navigation' });
    res.end();
  } else if (urlPath === '/api/navigation' && req.method === 'GET') {
    // 正模式 marker=nav-ok；负模式 marker=nav-wrong（仅影响该响应，不新增开关端点）
    const data = { marker: negative ? 'nav-wrong' : 'nav-ok', payload: { ref: 'literal', template: 'literal', from_action: 'literal' } };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  } else if (urlPath === '/api/navigation-order' && req.method === 'GET') {
    const slot = new URL(req.url, 'http://127.0.0.1').searchParams.get('slot') ?? '';
    const respond = () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ slot }));
    };
    // 第一个响应延迟 600ms，第二个立即返回各自 slot：同 path 双请求 call_index=1/2 必须分别归因真实 body
    if (slot === '1') setTimeout(respond, 600); else respond();
  } else if (urlPath === '/api/navigation-body' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      // echo JSON 请求体：响应先发 headers + 部分 JSON，600ms 后发尾部（body 完成不得以 headers 完成为准）
      const payload = JSON.stringify({ echo: body ? JSON.parse(body) : null });
      const head = payload.slice(0, Math.max(1, Math.floor(payload.length / 2)));
      const tail = payload.slice(head.length);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write(head);
      setTimeout(() => res.end(tail), 600);
    });
  } else if (urlPath === '/api/test' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, data: getApiData() }));
  } else if (urlPath === '/api/empty' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({}));
  } else if (urlPath === '/api/cred' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(CRED_PAYLOAD));
  } else if (urlPath === '/api/token-business' && req.method === 'GET') {
    const data = negative ? { ...CRED_PAYLOAD, amount: 999, items: CRED_PAYLOAD.items.map(i => ({ ...i, amount: i.amount * 10 })) } : CRED_PAYLOAD;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  } else if (urlPath === '/api/replay-url' && req.method === 'GET') {
    // R-URL：正返回当前 loopback 普通 URL；负返回 userinfo 凭证 URL（fixture_only 虚构值）。
    // 端口用 server.address() 实际值生成，不信外部 Host。
    const port = server.address().port;
    const data = { url: negative ? `http://fixture_only_user:fixture_only_pwd@127.0.0.1:${port}/` : `http://127.0.0.1:${port}/?replayed=1` };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  } else if (urlPath === '/api/no-body' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('not-json');
  } else { res.writeHead(404); res.end(); }
});
server.listen(Number(process.env.E2ET_FIXTURE_PORT ?? 0), '127.0.0.1', () => console.log(JSON.stringify({ url: `http://127.0.0.1:${server.address().port}/` })));
process.on('SIGTERM', () => server.close());
