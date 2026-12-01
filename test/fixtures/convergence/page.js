// 不能单独执行：由 cli-loopback-fixture 提供 mode/negative；先建控件，再安装事件，最后发布 ready。
const mode = document.documentElement.dataset.convergenceMode;
const negative = document.documentElement.dataset.convergenceNegative === 'true';
const aria = mode.startsWith('aria');
const readonly = mode.endsWith('readonly') || negative;
const rename = mode.endsWith('rename');
const host = document.getElementById('convergence-fields');
const leaves = {};
const roots = {};
const counts = {};
for (const [key, name, value] of [['a', '字段A', 'A旧值'], ['b', '字段B', 'B旧值'], ['date', '日期', '2026-11-01']]) {
  const leaf = document.createElement('input');
  leaf.id = 'convergence-' + key;
  leaf.type = key === 'date' ? 'date' : 'text';
  leaf.value = value;
  let root = leaf;
  if (aria && key !== 'date') {
    root = document.createElement('div');
    root.setAttribute('role', 'textbox');
    root.setAttribute('aria-label', name);
    leaf.setAttribute('aria-label', name + '输入叶');
    root.appendChild(leaf);
  } else {
    const label = document.createElement('label');
    label.htmlFor = leaf.id;
    label.textContent = name;
    host.appendChild(label);
    leaf.setAttribute('aria-label', name);
  }
  if (key === 'b' && readonly) {
    if (aria) leaf.setAttribute('aria-readonly', 'true');
    else leaf.readOnly = true;
  }
  host.appendChild(root);
  leaves[key] = leaf;
  roots[key] = root;
  counts[key] = { focus: 0, input: 0, change: 0 };
}
const loadId = crypto.randomUUID();
let ready = false;
function sample(event) {
  const fields = {};
  for (const key of ['a', 'b', 'date']) {
    fields[key] = { name: roots[key].getAttribute('aria-label'), value: leaves[key].value, ...counts[key] };
  }
  fields.b.readOnly = leaves.b.readOnly;
  fields.b.ariaReadonly = leaves.b.getAttribute('aria-readonly') === 'true';
  const snapshot = { schemaVersion: 1, mode, ready, load_id: loadId, fields };
  localStorage.setItem('e2et_convergence', JSON.stringify(snapshot));
  document.getElementById('convergence-status').textContent = JSON.stringify(snapshot);
  // 同步确认：事件返回前记录已进入服务端，浏览器关闭不能把未完成 fetch 丢掉后冒充零事件。
  const request = new XMLHttpRequest();
  request.open('POST', '/fixture-beta-event', false);
  request.send(JSON.stringify({ kind: 'convergence', event, load_id: loadId, snapshot }));
  if (request.status !== 200) throw new Error('convergence observation 未确认');
}
for (const key of ['a', 'b', 'date']) {
  for (const event of ['focus', 'input', 'change']) {
    leaves[key].addEventListener(event, () => {
      counts[key][event]++;
      if (key === 'a' && event === 'input' && rename) {
        roots.b.setAttribute('aria-label', '字段B已改名');
        leaves.b.value = 'B被A改动';
      }
      sample(key + ':' + event);
    });
  }
}
ready = true;
sample('init');
document.getElementById('convergence-ready').textContent = 'convergence ready';
