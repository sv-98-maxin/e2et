// 安装包验收内的原生报告 UI 验收：复用本次 Source / Replay / merge 产物，用安装后的 CLI 打开并核对。
// 报告页面经 loopback 展示；原报告与证据只读，UI 验收 PASS 不改变被查看报告的原 FAIL/BLOCKED。
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import assert from 'node:assert/strict';

const MIME = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.js': 'text/javascript' };
// 报告内联样式里 :root 与 :root[data-theme=dark] 的 --bg 实际值。
const LIGHT_BACKGROUND = 'rgb(255, 255, 255)';
const DARK_BACKGROUND = 'rgb(13, 17, 23)';
// 本次只读接口场景正模式 data.numStr 为 "42"、负模式为 "99"；两份真实比较失败报告都必须显示这两个原字段。
const COMPARISON_EXPECTED = '42';
const COMPARISON_ACTUAL = '99';

function staticServer(rootDir) {
  const server = http.createServer((req, res) => {
    const target = path.resolve(rootDir, '.' + decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname));
    if (target !== rootDir && !target.startsWith(rootDir + path.sep)) { res.writeHead(403); res.end(); return; }
    fs.readFile(target, (error, bytes) => {
      if (error) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(target)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(bytes);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

const check = (id, role, title, method, expectation) => ({ id, role, title, method, expectation });
const ui = (id, title, method, expectation) => check(id, 'ui', title, method, expectation);
const scenario = (id, goal, checks) => ({
  id, goal, trigger: { kind: 'ui', action: 'open' }, source: { kind: 'contract', text: '原生离线报告页面契约' },
  preconditions: [], checks,
});

const document = { schemaVersion: 1, scenarios: [
  scenario('r1', 'Source PASS 报告展示默认视图、清单列与证据', [
    ui('r1-view', '默认视图停在验收清单', '打开 Source PASS 报告后读取清单区与回放区可见性。', '清单工作区可见，回放区隐藏'),
    ui('r1-scenario-names', '默认可直接阅读场景名称', '读取导航首个场景目标和标题实际渲染宽度。', '标题与冻结目标相同，宽度大于 40 px，不是屏幕阅读器专用文本'),
    ui('r1-columns', '清单行展示状态圆与检查标题', '读取验收清单行的状态圆点与检查标题。', '清单行包含状态圆点与检查标题'),
    ui('r1-values', '清单可读实际值', '读取清单区域内的本次实测值文本。', '清单显示本次输入的真实值'),
    ui('r1-no-technical', '顶部不暴露技术入口', '统计报告顶部技术入口元素数量。', '顶部没有技术入口元素'),
    ui('r1-empty-hint', '未选中时给出引导', '未点击任何验收项时读取证据区文本。', '证据区显示 选择一项验收结果'),
    ui('r1-evidence', '选中后展示证据', '点击第一项验收项按钮后读取证据标签可见性。', '证据标签可见'),
    ui('r1-scope', '选择场景只切换清单范围', '已有证据时切换到第二个场景，读取清单标题、验收项和证据标签。', '第二个场景的标题和验收项可见，上个场景的项和证据已清除'),
    ui('r1-all-scopes', '返回全部场景恢复分组', '点击全部场景后读取场景分组标题和原验收项。', '显示原场景分组和原验收项，不自动打开证据'),
    ui('r1-default-env', '默认环境不显示标签', '读取当前用例环境标签的可见性与文本。', '环境标签隐藏且文本为空'),
  ]),
  scenario('r2', 'Replay 比较失败报告显示真实预期与实际值', [
    ui('r2-result', '顶部执行结果保留 FAIL', '打开本次比较失败的 Replay 报告，读取顶部原始执行结果与当前用例状态。', '顶部显示原始执行结果 FAIL'),
    ui('r2-row', '失败验收项在清单中可见', '统计清单内比较失败状态的验收项。', '恰好一项验收项为比较失败'),
    ui('r2-values', '选中失败项显示预期与实际值', '点击失败验收项后读取证据区期望与实测。', '证据区显示期望 42 与实测 99'),
    ui('r2-pre-result', 'pre 回放仍是同一比较失败', '读取本次 TEST_ENV=pre 比较失败报告的顶部原始执行结果。', '顶部显示原始执行结果 FAIL'),
    ui('r2-pre-env', '真实 pre 回放显示环境标签', '读取本次 TEST_ENV=pre 的 Replay FAIL 报告环境标签。', '环境标签为 环境 · pre'),
  ]),
  scenario('r3', 'merge 汇总切换三种来源用例并保留链接', [
    ui('r3-result', '汇总整体保留 FAIL', '打开本次 merge 汇总报告，读取顶部原始执行结果。', '顶部显示原始执行结果 FAIL'),
    ui('r3-cases', '汇总列出三个用例', '统计用例目录条目。', '用例目录列出 3 个用例'),
    ui('r3-pass', '切换到 PASS 来源用例', '点击第一个 Source PASS 用例后读取两层结论。', '原始执行结果 PASS 且验收结论 PASS'),
    ui('r3-fail', '切换到 FAIL 来源用例', '点击第二个 FAIL 用例后读取两层结论。', '原始执行结果 FAIL 且验收结论 FAIL'),
    ui('r3-blocked', '切换到 BLOCKED 来源用例', '点击第三个 BLOCKED 用例后读取两层结论。', '原始执行结果 PASS 但验收结论 BLOCKED'),
    ui('r3-url', '切换用例更新页面地址', '读取当前用例的被测页面地址文本。', '页面地址包含 127.0.0.1'),
    ui('r3-links', '来源链接可回查', '统计顶部来源报告链接数量。', '来源报告链接为 3 条'),
  ]),
  scenario('r4', 'annotate 附注可见且原失败不变', [
    ui('r4-diagnosis', '增强报告展示诊断', '打开本次 annotate 生成的增强报告，读取失败诊断区。', '诊断区可见并显示 为什么失败'),
    ui('r4-result', '增强报告保留 FAIL', '读取增强报告当前用例状态。', '状态为 原始执行结果 FAIL'),
    ui('r4-source', '诊断标明原测试结果', '读取诊断卡片中的原测试结果文本。', '诊断显示 原测试结果 FAIL'),
  ]),
  scenario('r5', '报告主题、回放、截图与关闭控件可用', [
    ui('r5-theme-default', '默认是浅色主题', '打开报告后读取页面背景的真实计算样式。', '页面背景为浅色 rgb(255, 255, 255)'),
    ui('r5-theme', '切换主题生效', '点击主题按钮后读取页面背景计算样式与按钮文本。', '页面背景变为深色 rgb(13, 17, 23) 且按钮文本为 浅色'),
    ui('r5-replay', '打开独立的全流程回放', '点击全流程回放，核对视图切换、用例名与步骤。', '独立回放视图可见，当前用例名与步骤正确，报告主体隐藏'),
    ui('r5-close', '关闭回放回到报告', '点击返回报告，核对回放区与清单可见性。', '回放区隐藏，清单工作区可见'),
    ui('r5-media', '证据截图可查看', '点击第一项验收项后切到页面截图证据。', '证据区出现截图图片'),
    ui('r5-media-load', '截图真实加载', '读取证据区图片的自然宽度。', '图片自然宽度大于 0'),
    ui('r5-media-open', '图片预览可打开', '点击证据区截图图片，读取预览对话框。', '预览对话框可见'),
    ui('r5-media-close', '图片预览可关闭', '点击预览关闭按钮，读取对话框可见性。', '预览对话框隐藏'),
    check('r5-console', 'support', '交互无脚本错误', '读取本次 session 的 Console 日志。', '没有 error 级日志'),
  ]),
  scenario('r6', '未核销与阻断缺口可见', [
    ui('r6-coverage', '总体验收结论显示 BLOCKED', '打开本次 BLOCKED 原生报告，读取总体验收结论。', '验收结论显示 验收结论 BLOCKED'),
    ui('r6-gaps', '未验证验收项可见', '统计清单内未验证状态的验收项。', '至少一项验收项为未验证状态'),
    ui('r6-execution', '执行结果与验收结论分层', '读取当前用例的原始执行结果徽标。', '原始执行结果为 PASS，与验收结论 BLOCKED 分层保留'),
    ui('r6-boundary', '阻断边界提示可见', '读取报告顶部边界提示文本。', '边界提示显示 报告阻断'),
  ]),
  scenario('r7', '动作错误导致的未执行缺口如实展示', [
    ui('r7-gap', '未验证与未执行如实展示', '打开本次动作错误导致的 Replay FAIL 报告，读取清单失败后的验收项状态。', '至少一项验收项为未验证，并显示未执行'),
    ui('r7-not-collected', '缺口原因不只靠实际值', '读取未验证验收项的缺口说明文本。', '清单保留实测值缺失的缺口说明'),
  ]),
] };

function factsOf(product) {
  return JSON.parse(fs.readFileSync(product.factsJson ?? product.json, 'utf8'));
}

/** 真实比较失败：必须有 executed 的失败断言，且预期/实际是本次正负模式的两个原字段。 */
function comparisonEvidence(product, label) {
  const facts = factsOf(product);
  assert.equal(facts.result, 'FAIL', `${label}: comparison report is not FAIL`);
  const testCase = facts.cases[0];
  const failure = testCase.events.find(event => event.type === 'assert' && event.status === 'fail');
  assert(failure, `${label}: comparison report has no failed assert`);
  assert.equal(failure.executed, true, `${label}: failed assert was not executed`);
  assert.equal(failure.actualStatus, 'present', `${label}: failed assert actual is not present`);
  assert.equal(failure.resolvedExpected, COMPARISON_EXPECTED, `${label}: expected field is not 42`);
  assert.equal(failure.actual, COMPARISON_ACTUAL, `${label}: actual field is not 99`);
  return { facts, failure, env: facts.env };
}

/** 动作错误报告：没有失败断言，只有未执行缺口；用于核对缺口如实展示。 */
function gapEvidence(product) {
  const facts = factsOf(product);
  const testCase = facts.cases.find(item => item.result === 'FAIL');
  assert(testCase, 'gap report has no FAIL case');
  assert.equal(testCase.events.some(event => event.type === 'assert' && event.status === 'fail'), false, 'gap report unexpectedly contains a failed assert');
  const notRun = testCase.events.filter(event => event.type === 'assert' && event.status === 'not_run');
  assert(notRun.length > 0, 'gap report has no unexecuted assertion');
  return { facts, notRun: notRun.length };
}

export async function verifyReportUi({ invoke, workRoot, artifacts, fileSha, readJson, products, forgetSession }) {
  const directory = path.join(artifacts, 'report-ui');
  fs.mkdirSync(directory, { recursive: true });
  const acceptanceFile = path.join(directory, 'viewer-acceptance.json');
  const acceptanceBytes = Buffer.from(JSON.stringify(document, null, 2));
  fs.writeFileSync(acceptanceFile, acceptanceBytes, { mode: 0o600, flag: 'wx' });

  const comparisonDefault = comparisonEvidence(products.comparisonFail, 'default comparison');
  const comparisonPre = comparisonEvidence(products.comparisonPre, 'pre comparison');
  assert.equal(comparisonDefault.env, 'default');
  assert.equal(comparisonPre.env, 'pre');
  const gap = gapEvidence(products.replayFail);
  assert(typeof products.sourceUiCheckId === 'string' && products.sourceUiCheckId, 'Missing source UI check id');
  const sourceFacts = factsOf(products.sourcePass);
  assert.equal(sourceFacts.result, 'PASS');
  const [firstScenario, secondScenario] = sourceFacts.cases[0].acceptance.document.scenarios;
  const mergeFacts = factsOf(products.merge);
  assert.deepEqual(mergeFacts.cases.map(item => item.result), ['PASS', 'FAIL', 'BLOCKED'], 'merge sources changed');
  const mergeLinks = Array.isArray(mergeFacts.links) ? mergeFacts.links : [];
  assert.equal(mergeLinks.length, 3, 'merge source links missing');
  const linkTarget = link => link.url.startsWith('file://') ? new URL(link.url).pathname : path.resolve(path.dirname(products.merge.html), link.url);
  for (const link of mergeLinks) assert(fs.existsSync(linkTarget(link)), `merge source link does not resolve: ${link.url}`);

  const originals = Object.fromEntries(Object.entries({
    sourcePass: [products.sourcePass.html, products.sourcePass.json],
    replayFail: [products.replayFail.html, products.replayFail.factsJson],
    comparisonFail: [products.comparisonFail.html, products.comparisonFail.factsJson],
    comparisonPre: [products.comparisonPre.html, products.comparisonPre.factsJson],
    merge: [products.merge.html, products.merge.json],
    blocked: [products.blocked.html, products.blocked.json],
    annotateInput: [products.annotateInput.json, products.annotateInput.html],
  }).map(([name, files]) => [name, Object.fromEntries(files.map(file => [file, fileSha(file)]))]));
  const hashAll = () => Object.fromEntries(Object.entries(originals).map(([name, files]) => [name, Object.fromEntries(Object.keys(files).map(file => [file, fileSha(file)]))]));

  // annotate：真实 run/case/失败事件引用；原 JSON/HTML 只读。
  const annotateFacts = factsOf(products.annotateInput);
  const failingCase = annotateFacts.cases.find(item => item.result !== 'PASS');
  const failingEvent = failingCase.events.find(event => event.type === 'assert' && event.status === 'fail');
  assert(failingEvent, 'Annotation input has no failing assertion');
  const diagnosisFile = path.join(directory, 'diagnosis.json');
  fs.writeFileSync(diagnosisFile, JSON.stringify({ schema_version: 1, diagnoses: [{
    run_id: failingCase.run.id, case_id: failingCase.id, failure_event_id: failingEvent.id,
    status: 'located', origin: 'original', root_cause: '本报告期望值与夹具实际计数不同，报告如实保留实际值。',
    recommendation: '按夹具真实计数修正期望，并保留本次实际值。', missing_facts: [],
    evidence: [{ kind: 'event', source: 'original', run_id: failingCase.run.id, event_id: failingEvent.id, note: '原报告失败断言事件' }],
  }] }, null, 2), { mode: 0o600, flag: 'wx' });
  const annotated = await invoke('report-ui-annotate', ['report', 'annotate', products.annotateInput.json, '--diagnosis', diagnosisFile]);
  assert.equal(annotated.conclusion, 'FAIL', 'Annotation changed the original conclusion');
  assert.equal(annotated.diagnosis_count, 1);
  assert.equal(fileSha(products.annotateInput.json), originals.annotateInput[products.annotateInput.json], 'Annotation rewrote its input JSON');
  assert.equal(fileSha(products.annotateInput.html), originals.annotateInput[products.annotateInput.html], 'Annotation rewrote its input HTML');

  const { server, port } = await staticServer(workRoot);
  const serve = file => `http://127.0.0.1:${port}/${path.relative(workRoot, file).split(path.sep).map(encodeURIComponent).join('/')}`;
  const screenshots = [];
  let sid;
  let sessionId;
  let cleanupError;
  try {
    sid = (await invoke('report-ui-start', ['session', 'start', '--auth', 'imported', '--browser', 'managed', '--acceptance', acceptanceFile])).session_id;
    const page = (name, args) => invoke(`report-ui-${name}`, ['page', ...args, '-s', sid]);
    const openPage = (name, group, file) => page(name, ['open', serve(file), '--intent', `打开 ${group} 原生报告`, '--wait-element', 'css=#checks', '--group', group]);
    const click = (name, group, target) => page(name, ['click', target, '--intent', `${name} 交互`, '--group', group]);
    const assertion = (name, group, kind, args) => invoke(`report-ui-${name}`, ['assert', kind, ...args, '-s', sid, '--group', group, '--check-id', name]);
    const text = (name, group, value, within) => assertion(name, group, 'text', [value, '--within', within]);
    const element = (name, group, target, property, expect) => assertion(name, group, 'element', [target, '--property', property, '--expect', expect]);
    const visibility = (name, group, target, expect) => assertion(name, group, 'visibility', [target, '--expect', expect]);
    const style = (name, group, target, property, equals) => assertion(name, group, 'style', [target, '--property', property, '--equals', equals]);
    const shot = async (name, group) => {
      const data = await page(`${name}-shot`, ['screenshot', '--intent', `${name} 断言后截图`, '--group', group]);
      screenshots.push({ check: name, group, path: data.path, sha256: fileSha(data.path) });
    };
    // 选一个真实 UI 验收项（数据里有 plan id）：support 项不会渲染页面截图证据标签。
    const firstCheck = `css=#checks article.check[data-plan-id="${products.sourceUiCheckId}"] .check-open`;

    // R1：默认视图、三列表头、可读实际值、技术入口缺失、选中前引导、选中后证据、default 环境。
    await openPage('r1-open', 'r1', products.sourcePass.html);
    await visibility('r1-view', 'r1', 'css=#check-workspace', 'visible');
    await visibility('r1-view', 'r1', 'css=#replay-section', 'hidden');
    await shot('r1-view', 'r1');
    const firstScenarioName = 'css=#scenarios .scenario[data-index="0"] > .scenario-name';
    await element('r1-scenario-names', 'r1', firstScenarioName, 'text', '== ' + JSON.stringify(firstScenario.goal));
    await element('r1-scenario-names', 'r1', firstScenarioName, 'rect.width', '> 40');
    await shot('r1-scenario-names', 'r1');
    await element('r1-columns', 'r1', 'css=#checks article.check .status-circle', 'count', '> 0');
    await element('r1-columns', 'r1', 'css=#checks article.check .check-title', 'count', '> 0');
    await shot('r1-columns', 'r1');
    await text('r1-values', 'r1', products.sourceFieldValue, 'css=#checks');
    await shot('r1-values', 'r1');
    await element('r1-no-technical', 'r1', 'css=.technical-links', 'count', '== 0');
    await shot('r1-no-technical', 'r1');
    await text('r1-empty-hint', 'r1', '选择一项验收结果', 'css=#evidence-context');
    await shot('r1-empty-hint', 'r1');
    await click('r1-select', 'r1', firstCheck);
    await visibility('r1-evidence', 'r1', 'css=#evidence-tabs', 'visible');
    await shot('r1-evidence', 'r1');
    await click('r1-pick-scope', 'r1', 'css=#scenarios .scenario[data-index="1"]');
    await element('r1-scope', 'r1', 'css=#check-heading', 'text', '== ' + JSON.stringify('02 · ' + secondScenario.goal));
    await element('r1-scope', 'r1', 'css=#checks .check[data-plan-id]', 'count', '== ' + secondScenario.checks.length);
    await element('r1-scope', 'r1', firstCheck, 'count', '== 0');
    await visibility('r1-scope', 'r1', 'css=#evidence-tabs', 'hidden');
    await shot('r1-scope', 'r1');
    await click('r1-pick-all', 'r1', 'css=#scenarios .scenario-all');
    await element('r1-all-scopes', 'r1', 'css=#checks .check-scope', 'count', '> 1');
    await element('r1-all-scopes', 'r1', firstCheck, 'count', '== 1');
    await visibility('r1-all-scopes', 'r1', 'css=#evidence-tabs', 'hidden');
    await shot('r1-all-scopes', 'r1');
    await visibility('r1-default-env', 'r1', 'css=#environment', 'hidden');
    await element('r1-default-env', 'r1', 'css=#environment', 'text', '== ""');
    await shot('r1-default-env', 'r1');

    // R2：真实 API 比较失败（预期 42 / 实际 99）与 TEST_ENV=pre 的同一失败报告。
    await openPage('r2-open', 'r2', products.comparisonFail.html);
    await text('r2-result', 'r2', '原始执行结果 FAIL', 'css=#execution');
    await text('r2-result', 'r2', '原始执行结果 FAIL', 'css=#case-status');
    await shot('r2-result', 'r2');
    await element('r2-row', 'r2', 'css=#checks article.check[data-state="fail"]', 'count', '== 1');
    await shot('r2-row', 'r2');
    await click('r2-select', 'r2', 'css=#checks article.check[data-state="fail"] .check-open');
    await click('r2-compare', 'r2', 'css=#evidence-tab-compare');
    await element('r2-values', 'r2', 'css=#evidence-panel .value-block.expected .value-block-value', 'text', '== ' + JSON.stringify(JSON.stringify(COMPARISON_EXPECTED)));
    await element('r2-values', 'r2', 'css=#evidence-panel .value-block.actual .value-block-value', 'text', '== ' + JSON.stringify(JSON.stringify(COMPARISON_ACTUAL)));
    await text('r2-values', 'r2', '比较失败', 'css=#evidence-panel');
    await shot('r2-values', 'r2');
    await openPage('r2-pre-open', 'r2', products.comparisonPre.html);
    await text('r2-pre-result', 'r2', '原始执行结果 FAIL', 'css=#execution');
    await shot('r2-pre-result', 'r2');
    await element('r2-pre-env', 'r2', 'css=#environment', 'text', '== "环境 · pre"');
    await shot('r2-pre-env', 'r2');

    // R3：PASS / FAIL / BLOCKED 三来源用例切换，两层结论分别核对。
    await openPage('r3-open', 'r3', products.merge.html);
    await text('r3-result', 'r3', '原始执行结果 FAIL', 'css=#execution');
    await shot('r3-result', 'r3');
    await element('r3-cases', 'r3', 'css=#cases .case-row', 'count', '== 3');
    await shot('r3-cases', 'r3');
    await click('r3-pass-click', 'r3', 'css=#cases .case-row[data-case="0"]');
    await element('r3-pass', 'r3', 'css=#case-status', 'text', '== "原始执行结果 PASS"');
    await text('r3-pass', 'r3', '验收结论 PASS', 'css=.case-verification');
    await shot('r3-pass', 'r3');
    await click('r3-fail-click', 'r3', 'css=#cases .case-row[data-case="1"]');
    await element('r3-fail', 'r3', 'css=#case-status', 'text', '== "原始执行结果 FAIL"');
    await text('r3-fail', 'r3', '验收结论 FAIL', 'css=.case-verification');
    await shot('r3-fail', 'r3');
    await click('r3-blocked-click', 'r3', 'css=#cases .case-row[data-case="2"]');
    await element('r3-blocked', 'r3', 'css=#case-status', 'text', '== "原始执行结果 PASS"');
    await text('r3-blocked', 'r3', '验收结论 BLOCKED', 'css=.case-verification');
    await shot('r3-blocked', 'r3');
    await text('r3-url', 'r3', '127.0.0.1', 'css=#page-link');
    await shot('r3-url', 'r3');
    await element('r3-links', 'r3', 'css=#report-links a', 'count', '== 3');
    await shot('r3-links', 'r3');

    // R4：annotate 增强报告的真实附注可见，原 FAIL 保留。
    await openPage('r4-open', 'r4', annotated.html);
    await visibility('r4-diagnosis', 'r4', 'css=#diagnoses', 'visible');
    await text('r4-diagnosis', 'r4', '为什么失败', 'css=#diagnoses');
    await shot('r4-diagnosis', 'r4');
    await text('r4-result', 'r4', '原始执行结果 FAIL', 'css=#case-status');
    await shot('r4-result', 'r4');
    await text('r4-source', 'r4', '原测试结果 FAIL', 'css=#diagnoses');
    await shot('r4-source', 'r4');

    // R5：浅色默认主题、深色切换、回放标题与返回、截图加载与预览关闭。
    await openPage('r5-open', 'r5', products.sourcePass.html);
    await style('r5-theme-default', 'r5', 'css=body', 'background-color', LIGHT_BACKGROUND);
    await shot('r5-theme-default', 'r5');
    await click('r5-theme-click', 'r5', 'css=#theme');
    await style('r5-theme', 'r5', 'css=body', 'background-color', DARK_BACKGROUND);
    await element('r5-theme', 'r5', 'css=#theme', 'text', '== "浅色"');
    await shot('r5-theme', 'r5');
    await click('r5-replay-click', 'r5', 'css=#flow-replay');
    await element('r5-replay', 'r5', 'css=#evidence-tabs [aria-controls="replay-section"]', 'count', '== 0');
    await visibility('r5-replay', 'r5', 'css=#report-view', 'hidden');
    await visibility('r5-replay', 'r5', 'css=body > #replay-section', 'visible');
    await element('r5-replay', 'r5', 'css=#replay-case-name', 'text', `== ${JSON.stringify(products.sourceCaseName)}`);
    await element('r5-replay', 'r5', 'css=#replay-chapters .chapter', 'count', '> 0');
    await shot('r5-replay', 'r5');
    await click('r5-close-click', 'r5', 'css=#close-replay');
    await visibility('r5-close', 'r5', 'css=#replay-section', 'hidden');
    await visibility('r5-close', 'r5', 'css=#check-workspace', 'visible');
    await shot('r5-close', 'r5');
    await click('r5-media-select', 'r5', firstCheck);
    await click('r5-media-tab', 'r5', 'css=#evidence-image');
    await element('r5-media', 'r5', 'css=#evidence-panel img', 'count', '> 0');
    await shot('r5-media', 'r5');
    await element('r5-media-load', 'r5', 'css=#evidence-panel img', 'image.naturalWidth', '> 0');
    await shot('r5-media-load', 'r5');
    await click('r5-media-open-click', 'r5', 'css=#evidence-panel img');
    await visibility('r5-media-open', 'r5', 'css=#dialog', 'visible');
    await shot('r5-media-open', 'r5');
    await click('r5-media-close-click', 'r5', 'css=#dialog-close');
    await visibility('r5-media-close', 'r5', 'css=#dialog', 'hidden');
    await shot('r5-media-close', 'r5');
    await invoke('report-ui-r5-console', ['assert', 'console', '--no-error', '-s', sid, '--group', 'r5', '--check-id', 'r5-console']);

    // R6：BLOCKED 验收结论、未验证验收项、执行结果分层与阻断边界。
    await openPage('r6-open', 'r6', products.blocked.html);
    await text('r6-coverage', 'r6', '验收结论 BLOCKED', 'css=#coverage');
    await shot('r6-coverage', 'r6');
    await element('r6-gaps', 'r6', 'css=#checks article.check[data-state="unverified"]', 'count', '> 0');
    await shot('r6-gaps', 'r6');
    await element('r6-execution', 'r6', 'css=#case-status', 'text', '== "原始执行结果 PASS"');
    await shot('r6-execution', 'r6');
    await text('r6-boundary', 'r6', '报告阻断', 'css=#boundary');
    await shot('r6-boundary', 'r6');

    // R7：动作错误报告没有失败断言，只能作为未执行/未采集缺口证据。
    await openPage('r7-open', 'r7', products.replayFail.html);
    await text('r7-gap', 'r7', '未验证', 'css=#checks');
    await text('r7-gap', 'r7', '未执行', 'css=#checks');
    await element('r7-gap', 'r7', 'css=#checks article.check[data-state="unverified"]', 'count', '> 0');
    await shot('r7-gap', 'r7');
    await text('r7-not-collected', 'r7', '实测值缺失', 'css=#checks');
    await shot('r7-not-collected', 'r7');

    assert.equal((await invoke('report-ui-stop', ['session', 'stop', '-s', sid])).result, 'pass');
    sessionId = sid;
    sid = undefined;
    forgetSession(sessionId);
  } finally {
    if (sid) {
      try {
        await invoke('report-ui-cleanup-stop', ['session', 'stop', '-s', sid]);
        forgetSession(sid);
      } catch (error) {
        cleanupError = error;
      }
    }
    await new Promise(resolve => server.close(resolve));
  }
  if (cleanupError) throw cleanupError;

  const report = await invoke('report-ui-report', ['report', '-s', sessionId, '--title', '安装包原生报告 UI 验收',
    '--summary', '用本次安装包 CLI 打开 Source / Replay / merge / annotate 原生报告，逐项核对默认视图、清单列、实际值、证据、环境、终态切换与交互媒体。']);
  assert.equal(report.conclusion, 'PASS', 'Report UI verification did not pass');
  const proof = readJson(report.json);
  const coverage = proof.cases[0].acceptanceCoverage;
  const verification = proof.cases[0].verification;
  assert.deepEqual(coverage.scenarios.map(item => [item.id, item.result]),
    [['r1', 'PASS'], ['r2', 'PASS'], ['r3', 'PASS'], ['r4', 'PASS'], ['r5', 'PASS'], ['r6', 'PASS'], ['r7', 'PASS']], 'Report UI scenario coverage is not full PASS');
  assert.equal(coverage.result, 'PASS');
  assert.equal(coverage.bound, coverage.total, 'Report UI checks are not all bound');
  const declared = document.scenarios.flatMap(item => item.checks);
  assert.equal(coverage.total, declared.length, 'Report UI bound count does not match the frozen acceptance');
  for (const entry of coverage.scenarios.flatMap(item => item.checks)) {
    assert.equal(entry.status, 'pass', `Report UI check not verified: ${entry.id} ${JSON.stringify(entry.missing ?? [])}`);
    if (entry.role === 'ui') assert((entry.imageIds ?? []).length > 0, `UI check has no bound screenshot: ${entry.id}`);
  }
  assert.equal(verification.result, 'PASS');
  assert.deepEqual(verification.missing, []);
  assert.equal(verification.ui.passed, verification.ui.total);
  assert.equal(verification.support.passed, verification.support.total);
  const after = hashAll();
  assert.deepEqual(after, originals, 'Report UI verification modified the reports it inspected');
  for (const [name, expected] of [['sourcePass', 'PASS'], ['replayFail', 'FAIL'], ['comparisonFail', 'FAIL'], ['comparisonPre', 'FAIL'], ['merge', 'FAIL'], ['blocked', 'BLOCKED'], ['annotateInput', 'FAIL']]) {
    assert.equal(factsOf(products[name]).result, expected, `${name} conclusion changed`);
  }
  const receipt = { session_id: sessionId, acceptance: acceptanceFile, acceptance_sha256: fileSha(acceptanceFile),
    report: report.json, html: report.html, screenshots,
    scenarios: coverage.scenarios.map(item => ({ id: item.id, result: item.result, checks: item.checks.length,
      passed: item.checks.filter(entry => entry.status === 'pass').length,
      ui: item.checks.filter(entry => entry.role === 'ui').length, support: item.checks.filter(entry => entry.role === 'support').length })),
    verification: { result: verification.result, ui: verification.ui, support: verification.support, missing: verification.missing },
    comparison: {
      default: { env: comparisonDefault.env, run_dir: products.comparisonFail.runDir, event_id: comparisonDefault.failure.id,
        expected: comparisonDefault.failure.resolvedExpected, actual: comparisonDefault.failure.actual,
        executed: comparisonDefault.failure.executed, actual_status: comparisonDefault.failure.actualStatus,
        html: products.comparisonFail.html, html_sha256: fileSha(products.comparisonFail.html) },
      pre: { env: comparisonPre.env, run_dir: products.comparisonPre.runDir, event_id: comparisonPre.failure.id,
        expected: comparisonPre.failure.resolvedExpected, actual: comparisonPre.failure.actual,
        html: products.comparisonPre.html, html_sha256: fileSha(products.comparisonPre.html) },
    },
    gap: { html: products.replayFail.html, unexecuted_assertions: gap.notRun },
    merge_links: mergeLinks.map(link => ({ label: link.label, url: link.url, exists: fs.existsSync(linkTarget(link)) })),
    annotate: { report_dir: annotated.report_dir, html: annotated.html, json: annotated.json, diagnosis_count: annotated.diagnosis_count, conclusion: annotated.conclusion },
    inspected_files_unchanged: after };
  fs.writeFileSync(path.join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  return receipt;
}
