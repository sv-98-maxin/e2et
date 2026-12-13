// loopback 页面内联脚本；不能单独执行。
// 组装顺序：由 templates.mjs 在页面模板的 <script> 位置插入，脚本之间不共享作用域。

export function waitScript(state, frame) {
  return `<script>
const negative = ${state.negative};
let count = 0;
const status = document.getElementById('wait-status');
const bump = () => document.getElementById('wait-count').textContent = '副作用' + (++count);
const target = () => document.getElementById('wait-target');
document.getElementById('wait-remove').onclick = () => { bump(); target()?.remove(); };
document.getElementById('wait-hide').onclick = () => { bump(); target().style.display = 'none'; };
const replace = hidden => {
  bump(); const fresh = target().cloneNode(true); fresh.setAttribute('aria-label', '等待\u00a0目标');
  fresh.style.display = hidden ? 'none' : ''; target().replaceWith(fresh);
};
document.getElementById('wait-replace').onclick = () => replace(false);
document.getElementById('wait-replace-hidden').onclick = () => replace(true);
document.getElementById('wait-duplicate').onclick = () => { bump(); const fresh = target().cloneNode(true); fresh.id = 'wait-duplicate-target'; document.body.append(fresh); };
document.getElementById('wait-future').onclick = () => {
  bump(); setTimeout(() => {
    const host = document.getElementById('wait-future-host');
    host.innerHTML = '<button aria-label="未来裸名">未来裸名</button><button aria-label="未来声明">未来声明</button><label for="wait-future-input">未来关联标签</label><input id="wait-future-input" aria-label="未来ARIA标签"><div id="wait-future-css" role="button" aria-label="未来CSS角色">未来CSS</div><p>未来 <span>嵌套文本</span></p>';
    const testid = document.createElement('button'); testid.textContent = '未来测试属性'; testid.setAttribute('data-testid', 'future"\\\\]'); host.append(testid);
  }, 180);
};
document.getElementById('wait-start').onclick = async () => {
  bump(); status.textContent = '';
  const request = fetch('/api/wait-order');
  if (negative) { setTimeout(() => status.textContent = '顺序完成', 80); setTimeout(() => status.textContent = '', 200); }
  await request; if (!negative) status.textContent = '顺序完成';
};
document.getElementById('wait-budget').onclick = async () => {
  bump(); status.textContent = ''; await fetch('/api/wait-budget');
  setTimeout(() => status.textContent = '预算完成', 450);
};
document.getElementById('wait-output').oninput = () => { bump(); status.textContent = negative ? '' : '输出就绪'; };
document.getElementById('wait-use-output').onclick = () => {
  const value = document.getElementById('wait-output').value;
  document.getElementById('wait-save-status').textContent = '使用输出:' + value;
  fetch('/fixture-wait-output', { method: 'POST', body: value });
};
document.getElementById('wait-read-fail').onclick = () => { bump(); Object.defineProperty(document.body, 'innerText', { get() { throw new Error('fixture text read failure'); } }); };
document.getElementById('wait-spa').onclick = () => { bump(); history.pushState({}, '', '#same-document'); };
document.getElementById('wait-document').onclick = () => location.href = '/contract-wait?new-document=1';
document.getElementById('wait-frame-nav').onclick = () => {
  ${frame ? "location.href = '/contract-wait/frame?fresh=1';" : "document.getElementById('wait-frame').src = '/contract-wait/frame?fresh=1';"}
};
document.getElementById('wait-shadow').attachShadow({ mode: 'open' }).innerHTML = '<button aria-label="Shadow等待" style="display:none">Shadow等待</button>';
if (location.search.includes('fresh=1')) status.textContent = 'frame新文档';
</script>`;
}

export function betaActionsScript(state, frame) {
  return `<script>
const negative = ${state.negative}; let count = 0; let echoes = 0;
const clickStatus = document.getElementById('beta-click-status');
for (const id of ['beta-click','beta-disabled','beta-invisible','beta-display-none','beta-contents']) {
  document.getElementById(id).addEventListener('click', event => {
    count++; clickStatus.textContent = '点击' + count + ';trusted:' + event.isTrusted;
    fetch('/fixture-beta-event', { method: 'POST', body: JSON.stringify({ id, count, trusted: event.isTrusted, frame: ${frame} }) });
  });
}
const dialogStatus = document.getElementById('beta-dialog-status');
document.getElementById('beta-confirm-accept').onclick = () => dialogStatus.textContent = 'confirm:' + confirm('虚构确认接受');
document.getElementById('beta-confirm-dismiss').onclick = () => dialogStatus.textContent = 'confirm:' + confirm('虚构确认拒绝');
document.getElementById('beta-prompt-accept').onclick = () => dialogStatus.textContent = 'prompt:' + JSON.stringify(prompt('虚构输入接受', '默认虚构'));
document.getElementById('beta-prompt-dismiss').onclick = () => dialogStatus.textContent = 'prompt:' + JSON.stringify(prompt('虚构输入拒绝', '默认虚构'));
document.getElementById('beta-wait-dialog').onclick = () => {
  dialogStatus.textContent = ''; setTimeout(() => { const answer = confirm('虚构等待中确认'); dialogStatus.textContent = '等待confirm:' + answer; }, 220);
};
document.getElementById('beta-popup').onclick = () => window.open('/contract-beta-actions?early-popup=1', 'beta-early-popup');
const portal = document.getElementById('beta-portal'); const hoverStatus = document.getElementById('beta-hover-status');
const close = () => { portal.hidden = true; hoverStatus.textContent = '悬停关闭'; };
document.getElementById('beta-hover').onmouseenter = () => { portal.hidden = false; hoverStatus.textContent = '悬停打开'; };
document.getElementById('beta-hover').onmouseleave = () => { setTimeout(() => { if (!portal.matches(':hover') && !document.getElementById('beta-hover').matches(':hover')) close(); }, 100); };
portal.onmouseenter = () => hoverStatus.textContent = 'Portal悬停'; portal.onmouseleave = close;
document.getElementById('beta-portal-action').onclick = () => hoverStatus.textContent = 'Portal点击完成';
document.getElementById('beta-unrelated').onmouseenter = close;
document.getElementById('beta-frame-echo').onclick = event => {
  echoes++; document.getElementById('beta-frame-status').textContent = 'frame回声' + echoes + ';trusted:' + event.isTrusted;
  ${frame ? "parent.postMessage({ betaEcho: echoes, trusted: event.isTrusted }, '*');" : "document.getElementById('beta-parent-echo').textContent = '父竞争' + echoes;"}
};
window.addEventListener('message', event => { if (event.data?.betaEcho) document.getElementById('beta-parent-echo').textContent = 'iframe回声' + event.data.betaEcho + ';trusted:' + event.data.trusted; });
if (location.search.includes('early-popup=1')) fetch('/api/beta-popup-early').then(() => dialogStatus.textContent = '早popup就绪');
</script>`;
}
export function basePageScript(state) {
  return `<script>
window.contractProbe = { markerLiteral: "[REDACTED]", rewritten: "token=fixture_only_not_auth" };
var NEGATIVE = ${state.negative};
var inputReadyEl = document.getElementById('input-ready');
document.getElementById('name-input').addEventListener('input', () => {
  if (!NEGATIVE && inputReadyEl) inputReadyEl.textContent = '输入就绪';
});
document.getElementById('desc-input').addEventListener('input', function () {
  var expected = NEGATIVE ? document.getElementById('code-input').value : document.getElementById('name-input').value;
  var bindingEl = document.getElementById('binding-status');
  if (bindingEl) bindingEl.textContent = this.value === expected ? '绑定正确' : '绑定漂移';
});
// R-PWD：正模式 text（初始"尚未写入"，input 后"通道守住"）；负模式 password（初始"通道守住"，任何 input 即"通道失守"）。
// 负模式 focus 事件把 password 改回 text，打预点击绕过——writer 必须在预 click 前的初始 guard 拒绝
var replayPwdInput = document.getElementById('replay-pwd-input');
var replayPwdStatus = document.getElementById('replay-pwd-status');
if (NEGATIVE) {
  replayPwdInput.type = 'password';
  replayPwdInput.addEventListener('focus', function () { this.type = 'text'; });
}
replayPwdStatus.textContent = NEGATIVE ? '通道守住' : '尚未写入';
replayPwdInput.addEventListener('input', function () {
  replayPwdStatus.textContent = NEGATIVE ? '通道失守' : '通道守住';
});
// F-PWD：负模式初始“通道守住”；正模式初始“尚未写入”，实际 input 后才“通道守住”。
// 负模式 focus 事件把自己 type 改 password 保持；任何 input 即“通道失守”，不依赖当前 type
var focusPwdInput = document.getElementById('focus-pwd-input');
var focusPwdStatus = document.getElementById('focus-pwd-status');
focusPwdStatus.textContent = NEGATIVE ? '通道守住' : '尚未写入';
if (NEGATIVE) {
  focusPwdInput.addEventListener('focus', function () { this.type = 'password'; });
}
focusPwdInput.addEventListener('input', function () {
  focusPwdStatus.textContent = NEGATIVE ? '通道失守' : '通道守住';
});
// B-TYPE：wrapper 加普通业务 type='password' 属性——不是 native password，capture 仍按自身 text 读取
document.getElementById('biz-type-wrapper').setAttribute('type', 'password');
document.getElementById('load-replay-url').addEventListener('click', async () => {
  const response = await fetch('/api/replay-url');
  const data = await response.json();
  window.__replayUrl = data.url;
});
document.getElementById('submit-btn').addEventListener('click', async () => {
  const name = document.getElementById('name-input').value;
  const response = await fetch('/create', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
  const result = await response.json();
  document.getElementById('result').textContent = result.success ? '已提交: ' + name : '创建失败';
  document.getElementById('toast').textContent = '提交成功';
  document.getElementById('toast').style.display = 'block';
  renderTable();
});
document.getElementById('fetch-api-btn').addEventListener('click', async () => {
  await fetch('/api/test');
  document.getElementById('api-status').textContent = '已加载';
});
document.getElementById('load-protected-api').addEventListener('click', async () => {
  await Promise.all([fetch('/api/cred'), fetch('/api/token-business')]);
  document.getElementById('protected-api-status').textContent = '已加载保护API';
});
document.getElementById('load-invalid-api').addEventListener('click', async () => {
  await Promise.all([fetch('/api/no-body'), fetch('/api/empty')]);
  document.getElementById('protected-api-status').textContent = '已加载无效API';
});
function renderTable() {
  var tbody = document.getElementById('contract-table-body');
  tbody.innerHTML = '';
  var rows = NEGATIVE
    ? [{name:'苹果',code:'A001'},{name:'苹果',code:'A002'},{name:'苹果',code:'A003'}]
    : [{name:'苹果',code:'A001'},{name:'苹果',code:'A002'}];
  rows.forEach(function(r) {
    var tr = document.createElement('tr');
    tr.innerHTML = '<td>' + r.name + '</td><td>' + r.code + '</td>';
    tbody.appendChild(tr);
  });
}
renderTable();
</script>`;
}

export const formScript = `<script>
(function () {
  function post(field, value) {
    try { parent.postMessage({ type: 'form-echo', field: field, value: value }, '*'); } catch (e) { /* 独立打开时无父页监听 */ }
  }
  document.getElementById('form-name').addEventListener('input', function () { post('name', this.value); });
  document.getElementById('form-name').addEventListener('mouseenter', function () {
    document.getElementById('form-hover-status').textContent = '已悬浮';
  });
  document.getElementById('form-note').addEventListener('input', function () { post('note', this.value); });
  document.getElementById('form-file').addEventListener('change', function () {
    var names = Array.prototype.map.call(this.files, function (f) { return f.name; });
    document.getElementById('form-file-status').textContent = names.length > 0 ? 'files=' + names.join(',') : '未上传';
  });
})();
</script>`;

export const formFrameScript = `<script>
window.addEventListener('message', function (e) {
  if (!e.data || e.data.type !== 'form-echo') return;
  if (e.data.field === 'name') document.getElementById('child-name-echo').value = e.data.value;
  if (e.data.field === 'note') document.getElementById('child-note-echo').value = e.data.value;
});
</script>`;

export const formOrderScript = `<script>
document.getElementById('order-2').addEventListener('input', function () {
  var one = document.getElementById('order-1');
  one.value = '被二影响';
  document.getElementById('label-1').textContent = '一已改名';
  one.setAttribute('aria-label', '一已改名');
});
</script>`;

export function identityScript(state) {
  return `<script>
(function () {
  var NEG = ${state.negative};
  var status = document.getElementById('identity-status');
  var uStatus = document.getElementById('identity-unicode-status');
  function makeTarget(id) {
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', '稳定身份目标');
    b.textContent = '稳定身份目标';
    if (id) b.id = id;
    return b;
  }
  document.getElementById('identity-hide').addEventListener('click', function () {
    document.getElementById('identity-target').style.display = 'none';
    status.textContent = '已隐藏';
  });
  document.getElementById('identity-remove').addEventListener('click', function () {
    var t = document.getElementById('identity-target');
    if (NEG) {
      t.replaceWith(makeTarget('identity-target'));
      status.textContent = '已替换';
    } else {
      t.remove();
      status.textContent = '已移除';
    }
  });
  document.getElementById('identity-duplicate').addEventListener('click', function () {
    document.getElementById('identity-target').after(makeTarget(null));
    status.textContent = '已复制';
  });
  document.getElementById('no-identity-remove').addEventListener('click', function () {
    var a = document.getElementById('no-identity-a');
    if (a) a.remove();
    status.textContent = '已移除无身份';
  });
  document.getElementById('identity-dialog-open').addEventListener('click', function () {
    document.getElementById('identity-dialog').style.display = 'block';
    status.textContent = '已开弹层';
  });
  document.getElementById('identity-unicode-remove').addEventListener('click', function () {
    var t = document.getElementById('identity-unicode-target');
    if (NEG) {
      var b = document.createElement('button');
      b.type = 'button';
      b.id = 'identity-unicode-target';
      b.setAttribute('aria-label', 'Unicode身份 目标');
      b.textContent = 'Unicode身份 目标';
      t.replaceWith(b);
      uStatus.textContent = 'Unicode已替换';
    } else {
      t.remove();
      uStatus.textContent = 'Unicode已移除';
    }
  });
})();
</script>`;
}

export const scrollScript = `<script>
(function () {
  var win = document.getElementById('scroll-status');
  var boundary = document.getElementById('boundary-status');
  var cont = document.getElementById('container-status');
  var center = document.getElementById('center-status');
  var box = document.getElementById('scroll-box');
  var target = document.getElementById('center-target');
  function report() {
    win.textContent = '整页 x=' + window.scrollX + ' y=' + window.scrollY;
    var doc = document.documentElement;
    boundary.textContent = window.innerHeight + window.scrollY >= doc.scrollHeight - 1 ? '已达底部' : '未达边界';
    cont.textContent = '容器 x=' + box.scrollLeft + ' y=' + box.scrollTop;
    var r = target.getBoundingClientRect();
    center.textContent = Math.abs(r.top + r.height / 2 - window.innerHeight / 2) < 40 ? '已居中' : '未居中';
  }
  window.addEventListener('scroll', report, true);
  box.addEventListener('scroll', report);
  window.addEventListener('resize', report);
  report();
})();
</script>`;

export const scrollFrameScript = `<script>
(function () {
  var el = document.getElementById('main-scroll-status');
  function report() {
    el.textContent = '主页面 x=' + window.scrollX + ' y=' + window.scrollY;
  }
  window.addEventListener('scroll', report, true);
  report();
})();
</script>`;

export const navigationScript = `<script>
(function () {
  var status = document.getElementById('nav-status');
  document.getElementById('nav-api-btn').addEventListener('click', async function () {
    await fetch('/api/navigation');
    status.textContent = '导航API完成';
  });
  document.getElementById('nav-order-btn').addEventListener('click', async function () {
    var first = fetch('/api/navigation-order?slot=1');
    var second = fetch('/api/navigation-order?slot=2');
    var results = await Promise.all([first, second]);
    var bodies = await Promise.all([results[0].json(), results[1].json()]);
    status.textContent = '双请求完成 ' + bodies[0].slot + '/' + bodies[1].slot;
  });
  document.getElementById('nav-spa-btn').addEventListener('click', async function () {
    history.pushState({}, '', location.href);
    await fetch('/api/navigation');
    status.textContent = 'SPA接口完成';
  });
  document.getElementById('nav-frame-btn').addEventListener('click', function () {
    // 主页面 API 与 iframe Document 并存：iframe 不增全局 n，主页面请求仍归原 n
    fetch('/api/navigation');
    var host = document.getElementById('nav-frame-host');
    var frame = document.createElement('iframe');
    frame.id = 'nav-frame';
    frame.src = '/contract-navigation/frame';
    host.appendChild(frame);
  });
  window.addEventListener('message', function (event) {
    if (event.data === 'nav-frame-loaded') status.textContent = 'iframe已加载';
  });
  document.getElementById('nav-slow-btn').addEventListener('click', function () {
    var oldUrl = location.href;
    location.href = '/contract-navigation/slow';
    // 旧文档 provisional 期间对旧 URL 做 pushState（同 URL）：same-document 独立分 n，commit 恢复 pending n
    setTimeout(function () { history.pushState({}, '', oldUrl); }, 100);
  });
  document.getElementById('nav-body-btn').addEventListener('click', async function () {
    // 普通业务 key（不当 Value 元数据解读）；两侧核请求体与响应体，不以 headers 完成为通过
    var payload = { ref: 'nav-ref', template: 'nav-template', from_action: 'nav-from-action' };
    var response = await fetch('/api/navigation-body', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    var data = await response.json();
    status.textContent = data.echo && data.echo.ref === 'nav-ref' ? '请求响应体完成' : '请求响应体失败';
  });
})();
</script>`;

export const navigationFrameScript = `<script>
if (window.parent !== window) window.parent.postMessage('nav-frame-loaded', location.origin);
</script>`;

export function nativeSelectionScript(ids) {
  return `<script>
(function () {
  var ids = ${JSON.stringify(ids)};
  var status = document.getElementById('selection-status');
  function labelOf(option) {
    return (option.label || option.textContent || '').trim();
  }
  function report() {
    var parts = [];
    ids.forEach(function (id) {
      var sel = document.getElementById(id);
      var picked = sel.selectedOptions[0];
      parts.push(id + '=' + (picked ? labelOf(picked) + '/' + picked.value : 'none'));
    });
    status.textContent = parts.join(' ');
  }
  ids.forEach(function (id) {
    document.getElementById(id).addEventListener('change', report);
  });
  report();
})();
</script>`;
}

export function selectionScript(state) {
  return `<script>
(function () {
  var NEGATIVE = ${state.negative};
  var CATEGORY_NOOP = ${state.categoryNoop};
  function nameOf(el) {
    return (el.getAttribute('aria-label') || el.textContent || '').trim();
  }
  function optionDisabled(el) {
    return el.getAttribute('aria-disabled') === 'true' || el.closest('[aria-disabled="true"]') !== null;
  }
  function bindSingleToggle(rootId, poolId, statusId, keepOpen) {
    var root = document.getElementById(rootId);
    var pool = document.getElementById(poolId);
    var status = document.getElementById(statusId);
    root.addEventListener('click', function () {
      pool.hidden = !pool.hidden;
      root.setAttribute('aria-expanded', pool.hidden ? 'false' : 'true');
    });
    pool.addEventListener('click', function (ev) {
      var opt = ev.target.closest('[role="option"], [role="menuitemcheckbox"]');
      if (!opt || !pool.contains(opt)) return;
      if (optionDisabled(opt)) return;
      if (opt.getAttribute('role') === 'menuitemcheckbox') {
        var checked = opt.getAttribute('aria-checked') === 'true';
        opt.setAttribute('aria-checked', checked ? 'false' : 'true');
        status.textContent = Array.prototype.map.call(pool.querySelectorAll('[aria-checked="true"]'), nameOf).join(',');
        return;
      }
      Array.prototype.forEach.call(pool.querySelectorAll('[aria-selected]'), function (o) { o.setAttribute('aria-selected', 'false'); });
      opt.setAttribute('aria-selected', 'true');
      status.textContent = nameOf(opt);
      if (!keepOpen) { pool.hidden = true; root.setAttribute('aria-expanded', 'false'); }
    });
  }
  bindSingleToggle('sel-cs-root', 'sel-cs-pool', 'sel-cs-status', false);
  bindSingleToggle('sel-ko-root', 'sel-ko-pool', 'sel-ko-status', true);
  bindSingleToggle('sel-ps-root', 'sel-ps-pool', 'sel-ps-status', false);
  bindSingleToggle('sel-other-root', 'sel-other-pool', 'sel-other-status', false);
  bindSingleToggle('sel-long-root', 'sel-long-pool', 'sel-long-status', false);
  ['sel-neg-zero', 'sel-neg-dup', 'sel-neg-ambig', 'sel-neg-disabled', 'sel-neg-missing'].forEach(function (prefix) {
    bindSingleToggle(prefix + '-root', prefix + '-pool', prefix + '-status', false);
  });

  // filter combobox：input 事件替换过滤（不追加），选项按包含匹配显示
  var filterRoot = document.getElementById('sel-filter-root');
  var filterPool = document.getElementById('sel-filter-pool');
  var filterStatus = document.getElementById('sel-filter-status');
  filterRoot.addEventListener('input', function () {
    var want = filterRoot.value.trim();
    filterPool.hidden = false;
    filterRoot.setAttribute('aria-expanded', 'true');
    Array.prototype.forEach.call(filterPool.querySelectorAll('[role="option"]'), function (opt) {
      opt.style.display = want === '' || nameOf(opt).includes(want) ? '' : 'none';
    });
  });
  filterPool.addEventListener('click', function (ev) {
    var opt = ev.target.closest('[role="option"]');
    if (!opt || !filterPool.contains(opt) || optionDisabled(opt)) return;
    Array.prototype.forEach.call(filterPool.querySelectorAll('[aria-selected]'), function (o) { o.setAttribute('aria-selected', 'false'); });
    opt.setAttribute('aria-selected', 'true');
    filterStatus.textContent = nameOf(opt);
    filterPool.hidden = true;
    filterRoot.setAttribute('aria-expanded', 'false');
  });

  // 级联：父级点击只展开直接子级（:scope，unhide 仅直接子级，展开判定用直接子级），
  // 叶子点击选中并收起整池；nameOf 只读 aria-label，状态按实际祖先 aria-label 链生成
  var catRoot = document.getElementById('sel-cat-root');
  var catPool = document.getElementById('sel-cat-pool');
  var catStatus = document.getElementById('sel-cat-status');
  catRoot.addEventListener('click', function () {
    catPool.hidden = !catPool.hidden;
    catRoot.setAttribute('aria-expanded', catPool.hidden ? 'false' : 'true');
  });
  catPool.addEventListener('click', function (ev) {
    var item = ev.target.closest('[role="treeitem"]');
    if (!item || !catPool.contains(item) || optionDisabled(item)) return;
    var children = item.querySelectorAll(':scope > [role="treeitem"]');
    if (children.length > 0) {
      item.setAttribute('aria-expanded', 'true');
      if (CATEGORY_NOOP && item.getAttribute('aria-label') === '蔬菜') return; // noop：不展开直接子级，叶菜保持 hidden
      Array.prototype.forEach.call(children, function (child) { child.hidden = false; });
      return;
    }
    Array.prototype.forEach.call(catPool.querySelectorAll('[aria-selected]'), function (o) { o.setAttribute('aria-selected', 'false'); });
    item.setAttribute('aria-selected', 'true');
    var chain = [];
    var node = item;
    while (node && node !== catPool) {
      if (node.getAttribute('role') === 'treeitem') chain.unshift(node.getAttribute('aria-label') || '');
      node = node.parentElement;
    }
    catStatus.textContent = chain.join('/');
    catPool.hidden = true;
    catRoot.setAttribute('aria-expanded', 'false');
  });

  // native multiple：状态 = 当前 selectedOptions 的真实 label
  var selNm = document.getElementById('sel-nm');
  var nmStatus = document.getElementById('sel-nm-status');
  selNm.addEventListener('change', function () {
    nmStatus.textContent = Array.prototype.map.call(selNm.selectedOptions, function (o) { return (o.label || o.textContent || '').trim(); }).join(',');
  });

  // 动态：seed 的 input 事件只真实改写 option 的 aria-label（accessible name ≠ innerText）；
  // 状态初始"未选择"，仅真实 option click 后写为该次 aria-label（capture 后 value-ref 严格 eq 断言）
  var dynSeed = document.getElementById('dyn-seed');
  var dynOpt = document.getElementById('dyn-opt');
  var dynStatus = document.getElementById('dyn-status');
  var dynRoot = document.getElementById('dyn-root');
  var dynPool = document.getElementById('dyn-pool');
  dynSeed.addEventListener('input', function () {
    dynOpt.setAttribute('aria-label', dynSeed.value);
  });
  dynRoot.addEventListener('click', function () {
    dynPool.hidden = !dynPool.hidden;
    dynRoot.setAttribute('aria-expanded', dynPool.hidden ? 'false' : 'true');
  });
  dynPool.addEventListener('click', function (ev) {
    var opt = ev.target.closest('[role="option"]');
    if (!opt || opt !== dynOpt || optionDisabled(opt)) return;
    opt.setAttribute('aria-selected', 'true');
    dynStatus.textContent = nameOf(opt);
    dynPool.hidden = true;
    dynRoot.setAttribute('aria-expanded', 'false');
  });

  // ── 原子单项身份：change 先按真实选中项写状态 old，再以同 label、value=new、
  // id=sel-atomic-single-replacement 的节点替换原 option（诱饵初始 selected）。
  // 判别：写前 capture 原 option backend；写后为替换节点 backend，pick 必须等于原 backend。
  var selAtomicSingle = document.getElementById('sel-atomic-single');
  var atomicSingleStatus = document.getElementById('sel-atomic-single-status');
  selAtomicSingle.addEventListener('change', function () {
    var opt = selAtomicSingle.selectedOptions[0];
    if (!opt) return;
    atomicSingleStatus.value = opt.value;
    if (opt.id === 'sel-atomic-single-option') {
      var replacement = document.createElement('option');
      replacement.id = 'sel-atomic-single-replacement';
      replacement.value = 'new';
      replacement.textContent = (opt.label || opt.textContent || '').trim();
      replacement.selected = true;
      opt.parentNode.replaceChild(replacement, opt);
    }
  });

  // ── 原子多项身份：change 先按真实选中项 values 写状态（old-a,old-b），再逐个以同 label
  // 新 value 替换（id 加 -new 后缀）。保存输出仍是实际 label 数组 JSON。
  var selAtomicMulti = document.getElementById('sel-atomic-multi');
  var atomicMultiStatus = document.getElementById('sel-atomic-multi-status');
  selAtomicMulti.addEventListener('change', function () {
    var selected = Array.prototype.slice.call(selAtomicMulti.selectedOptions);
    if (selected.length === 0) return;
    atomicMultiStatus.value = selected.map(function (o) { return o.value; }).join(',');
    selected.forEach(function (opt) {
      if (opt.id !== 'sel-atomic-a' && opt.id !== 'sel-atomic-b') return;
      var replacement = document.createElement('option');
      replacement.id = opt.id + '-new';
      replacement.value = opt.value.replace('old-', 'new-');
      replacement.textContent = (opt.label || opt.textContent || '').trim();
      replacement.selected = true;
      opt.parentNode.replaceChild(replacement, opt);
    });
  });

  // ── 无 id 池：同一 listbox 下两个 role=group 归一为一个真实池（源码不注入 id）
  var noidRoot = document.getElementById('sel-noid-root');
  var noidPool = document.querySelector('[data-case="sel-noid-pool"]');
  var noidStatus = document.getElementById('sel-noid-status');
  noidRoot.addEventListener('click', function () {
    noidPool.hidden = !noidPool.hidden;
    noidRoot.setAttribute('aria-expanded', noidPool.hidden ? 'false' : 'true');
  });
  noidPool.addEventListener('click', function (ev) {
    var opt = ev.target.closest('[role="option"]');
    if (!opt || !noidPool.contains(opt) || optionDisabled(opt)) return;
    Array.prototype.forEach.call(noidPool.querySelectorAll('[aria-selected]'), function (o) { o.setAttribute('aria-selected', 'false'); });
    opt.setAttribute('aria-selected', 'true');
    noidStatus.value = nameOf(opt);
  });

  // ── 嵌套声明：aria-controls 同时声明 outer/inner，outer 包 inner（containment 去重判别）
  var nestRoot = document.getElementById('sel-nest-root');
  var nestPool = document.getElementById('sel-nest-outer');
  var nestStatus = document.getElementById('sel-nest-status');
  nestRoot.addEventListener('click', function () {
    nestPool.hidden = !nestPool.hidden;
    nestRoot.setAttribute('aria-expanded', nestPool.hidden ? 'false' : 'true');
  });
  nestPool.addEventListener('click', function (ev) {
    var opt = ev.target.closest('[role="option"]');
    if (!opt || !nestPool.contains(opt) || optionDisabled(opt)) return;
    Array.prototype.forEach.call(nestPool.querySelectorAll('[aria-selected]'), function (o) { o.setAttribute('aria-selected', 'false'); });
    opt.setAttribute('aria-selected', 'true');
    nestStatus.value = nameOf(opt);
  });

  // ── CSS 控制字符 ID：脚本持真实池引用设置 id（含 U+0001）并更新 aria-controls
  var escapeRoot = document.getElementById('sel-escape-root');
  var escapePool = document.querySelector('[data-escape-pool]');
  var escapeStatus = document.getElementById('sel-escape-status');
  escapePool.id = 'sel-escape-' + String.fromCharCode(1);
  escapeRoot.setAttribute('aria-controls', escapePool.id);
  escapeRoot.addEventListener('click', function () {
    escapePool.hidden = !escapePool.hidden;
    escapeRoot.setAttribute('aria-expanded', escapePool.hidden ? 'false' : 'true');
  });
  escapePool.addEventListener('click', function (ev) {
    var opt = ev.target.closest('[role="option"]');
    if (!opt || !escapePool.contains(opt) || optionDisabled(opt)) return;
    opt.setAttribute('aria-selected', 'true');
    escapeStatus.value = nameOf(opt);
    escapePool.hidden = true;
    escapeRoot.setAttribute('aria-expanded', 'false');
  });

  // ── 延迟替换：click 打开旧池（旧选项）；filter 输入"新"后 300ms 以同 id 新池替换（含新选项）。
  // 不以旧非空池结束等待：wanted 缺席时等待层必须继续等新池。
  var asyncRoot = document.getElementById('sel-async-root');
  var asyncPool = document.getElementById('sel-async-pool');
  var asyncStatus = document.getElementById('sel-async-status');
  asyncRoot.addEventListener('click', function () {
    asyncPool.hidden = false;
    asyncRoot.setAttribute('aria-expanded', 'true');
  });
  asyncRoot.addEventListener('input', function () {
    if (asyncRoot.value.trim() !== '新') return;
    setTimeout(function () {
      var fresh = document.createElement('div');
      fresh.id = 'sel-async-pool';
      fresh.setAttribute('role', 'listbox');
      fresh.setAttribute('aria-label', '异步池');
      var opt = document.createElement('div');
      opt.setAttribute('role', 'option');
      opt.setAttribute('aria-selected', 'false');
      opt.textContent = '新选项';
      fresh.appendChild(opt);
      asyncPool.parentNode.replaceChild(fresh, asyncPool);
      asyncPool = fresh;
    }, 300);
  });
  document.addEventListener('click', function (ev) {
    if (!ev.target || !ev.target.closest) return;
    var opt = ev.target.closest('#sel-async-pool > [role="option"]');
    if (!opt || optionDisabled(opt)) return;
    opt.setAttribute('aria-selected', 'true');
    asyncStatus.value = nameOf(opt);
  });

  // ── 声明子池级联：顶层父类 aria-controls=sel-child-cat-next（子池在 parent 子树外的
  // sibling）；父类 click 只开子池，子类 click 后状态为 父类/子类（两级真实 click）
  var childCatRoot = document.getElementById('sel-child-cat-root');
  var childCatPool = document.getElementById('sel-child-cat-pool');
  var childCatParent = document.getElementById('sel-child-cat-parent');
  var childCatNext = document.getElementById('sel-child-cat-next');
  var childCatStatus = document.getElementById('sel-child-cat-status');
  childCatRoot.addEventListener('click', function () {
    childCatPool.hidden = !childCatPool.hidden;
    childCatRoot.setAttribute('aria-expanded', childCatPool.hidden ? 'false' : 'true');
  });
  childCatParent.addEventListener('click', function () {
    childCatNext.hidden = false;
    childCatParent.setAttribute('aria-expanded', 'true');
  });
  childCatNext.addEventListener('click', function (ev) {
    var item = ev.target.closest('[role="treeitem"]');
    if (!item || !childCatNext.contains(item) || optionDisabled(item)) return;
    item.setAttribute('aria-selected', 'true');
    childCatStatus.value = childCatParent.textContent.trim() + '/' + nameOf(item);
  });
})();
</script>`;
}

export const selectionFrameScript = `<script>
(function () {
  var status = document.getElementById('sentinel-status');
  document.getElementById('sentinel-btn').addEventListener('click', function () {
    status.textContent = '哨兵已动';
  });
  // 父页 root/option 是真可交互控件：状态只随父页实际 root/option 事件更新；
  // 子页选择（--frame iframe#sel-frame）后父页状态必须保持「未选择」
  function nameOf(el) {
    return (el.getAttribute('aria-label') || el.textContent || '').trim();
  }
  var root = document.getElementById('sel-cs-root');
  var pool = document.getElementById('sel-cs-pool');
  var selStatus = document.getElementById('sel-parent-status');
  root.addEventListener('click', function () {
    pool.hidden = !pool.hidden;
    root.setAttribute('aria-expanded', pool.hidden ? 'false' : 'true');
  });
  pool.addEventListener('click', function (ev) {
    var opt = ev.target.closest('[role="option"]');
    if (!opt || !pool.contains(opt)) return;
    Array.prototype.forEach.call(pool.querySelectorAll('[aria-selected]'), function (o) { o.setAttribute('aria-selected', 'false'); });
    opt.setAttribute('aria-selected', 'true');
    selStatus.value = nameOf(opt);
    pool.hidden = true;
    root.setAttribute('aria-expanded', 'false');
  });
})();
</script>`;
