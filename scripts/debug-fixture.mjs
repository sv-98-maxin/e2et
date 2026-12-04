// 独立 loopback 故障路由；变体与 oracle 只属于调用方，不通过页面或 HTTP 暴露。
import * as fs from 'node:fs';
import * as http from 'node:http';
import { randomUUID } from 'node:crypto';
import { logicFor, bundleSource } from '../test/fixtures/debug/variant.mjs';

const fixture = name => fs.readFileSync(new URL('../test/fixtures/debug/' + name, import.meta.url), 'utf8');

export async function startDebugFixture(variant = 0, value = '合成记录') {
  const observations = [];
  const credential = randomUUID();
  let reportHtml;
  const inline = fixture('inline.html'), bundle = bundleSource;
  let currentVariant = variant, logic = logicFor(variant);
  const app = fixture('page.js'), view = fixture('view.js'), auxiliary = fixture('auxiliary.js');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (body, type) => { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (url.pathname === '/report' && reportHtml) return send(reportHtml, 'text/html; charset=utf-8');
    if (url.pathname === '/inline') return send(inline, 'text/html; charset=utf-8');
    if (url.pathname === '/bundle') return send(fixture('bundle.html'), 'text/html; charset=utf-8');
    if (url.pathname === '/bundle.js') return send(bundle, 'application/javascript');
    if (url.pathname === '/operation') {
      let body = ''; for await (const chunk of req) body += chunk;
      observations.push(JSON.parse(body)); return send('{}', 'application/json');
    }
    if (url.pathname === '/app') return send(fixture('page.html'), 'text/html; charset=utf-8');
    if (url.pathname === '/app.js') return send(app, 'application/javascript');
    if (url.pathname === '/view.js') return send(view, 'application/javascript');
    if (url.pathname === '/logic.js') return send(logic, 'application/javascript');
    if (url.pathname === '/aux') return send(fixture('auxiliary.html').replace('</body>', url.searchParams.get('mode') === 'frame' ? '<iframe src="/frame"></iframe></body>' : '</body>'), 'text/html; charset=utf-8');
    if (url.pathname === '/aux.js') return send(auxiliary, 'application/javascript');
    if (url.pathname === '/frame') return send(fixture('auxiliary.html'), 'text/html; charset=utf-8');
    if (url.pathname === '/api/record') return send(JSON.stringify({
      data: { [currentVariant === 0 ? 'item' : 'record']: { name: value, quantity: 9 } }, revision: 4, capacity: 3, apiToken: credential,
    }), 'application/json');
    if (url.pathname === '/api/query') return send(JSON.stringify({ rows: [
      { name: '苹果', category: '水果' }, { name: '梨', category: '水果' },
      ...(url.searchParams.get('category') === 'fruit' ? [] : [{ name: '白菜', category: '蔬菜' }]),
    ] }), 'application/json');
    res.writeHead(404); res.end('not found');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, observations, credential, get sources() { return { 'app.js': app, 'logic.js': logic, 'view.js': view }; }, inline, bundle,
    setVariant: next => { currentVariant = next; logic = logicFor(next); },
    showReport: html => { reportHtml = html; }, close: () => new Promise(resolve => server.close(resolve)) };
}
