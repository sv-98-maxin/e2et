// 工具自身 loopback 自测的页面模板；不能单独执行。
// 依赖顺序：styles.mjs → client.mjs → 本文件；HTTP 入口在 scripts/cli-loopback-fixture.mjs。
import * as fs from 'node:fs';
import { basePageScript, betaActionsScript, formFrameScript, formOrderScript, formScript, identityScript, nativeSelectionScript, navigationFrameScript, navigationScript, scrollFrameScript, scrollScript, selectionFrameScript, selectionScript, waitScript } from './client.mjs';
import { betaActionsStyles, scrollFrameStyles } from './styles.mjs';

const smokeHtml = fs.readFileSync(new URL('../../fixtures/runtime-smoke/test.html', import.meta.url), 'utf8').split('<script>')[0].replace('>商品名称</label>', '>工具名称输入</label>');

export function buildWaitPage(state, frame = false) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>wait contract</title></head><body>
<button id="wait-target" aria-label="等待\u200b目标">等待目标</button>
<button id="wait-remove">移除等待目标</button><button id="wait-hide">隐藏等待目标</button>
<button id="wait-replace">替换等待目标</button><button id="wait-replace-hidden">隐藏替换目标</button>
<button id="wait-duplicate">复制等待目标</button><button id="wait-future">创建未来目标</button>
<button id="wait-start">开始顺序等待</button><button id="wait-budget">开始共同预算</button>
<button id="wait-frame-nav">等待frame导航</button><button id="wait-read-fail">破坏文本读取</button>
<button id="wait-spa">同文档导航</button><button id="wait-document">跨文档导航</button>
<label for="wait-output">等待输出</label><input id="wait-output" aria-label="等待输出" value="旧输出">
<p id="wait-status"></p><p id="wait-save-status">尚未使用输出</p><p id="wait-count">副作用0</p>
<button id="wait-use-output">使用等待输出</button><div id="wait-future-host"></div>
<div id="wait-shadow"></div>
${frame ? '' : '<iframe id="wait-frame" name="wait-frame" src="/contract-wait/frame"></iframe>'}
${waitScript(state, frame)}</body></html>`;
}

export function buildBetaActionsPage(state, frame = false) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>beta actions contract</title>
${betaActionsStyles}</head><body>
<button id="beta-click">可信点击</button><button id="beta-disabled" disabled>禁用点击</button>
<button id="beta-invisible" style="visibility:hidden">不可见点击</button><button id="beta-display-none" style="display:none">隐藏点击</button>
<button id="beta-contents"><span>Contents点击</span></button>
<button id="beta-confirm-accept">确认接受</button><button id="beta-confirm-dismiss">确认拒绝</button>
<button id="beta-prompt-accept">输入接受</button><button id="beta-prompt-dismiss">输入拒绝</button>
<button id="beta-wait-dialog">等待中对话框</button><button id="beta-popup">创建早popup</button>
<button id="beta-hover" aria-controls="beta-portal">悬停触发</button><button id="beta-unrelated">无关离开</button>
<div id="beta-portal" hidden><button id="beta-portal-action">关联Portal</button></div>
<p id="beta-click-status">点击0;trusted:false</p><p id="beta-dialog-status">尚无对话框</p>
<p id="beta-hover-status">悬停关闭</p><p id="beta-parent-echo">父竞争0</p>
<button id="beta-frame-echo">Frame回声</button><p id="beta-frame-status">frame回声0</p>
${frame ? '' : '<iframe id="beta-frame" name="beta-frame" src="/contract-beta-actions/frame"></iframe>'}
${betaActionsScript(state, frame)}</body></html>`;
}

export function buildPage(state) {
  return smokeHtml + `
<h2>多文本</h2>
<button id="dup-btn-a" type="button">确认提交</button>
<button id="dup-btn-b" type="button">确认提交</button>
<p id="unique-text">仅此一处</p>

<h2>表格</h2>
<table id="item-table"><thead><tr><th>名称</th><th>编码</th></tr></thead><tbody id="contract-table-body"></tbody></table>
<button id="fetch-api-btn" type="button">加载API</button>
<p id="api-status"></p>
<h2>Phase2 字段与来源</h2>
<label for="desc-input">工具描述</label><textarea id="desc-input" aria-label="工具描述"></textarea>
<label for="cat-select">工具类目</label><select id="cat-select" aria-label="工具类目"><option value="fruit" selected>水果</option><option value="veg">蔬菜</option></select>
<label for="pwd-input">凭证通道</label><input type="password" id="pwd-input" aria-label="凭证通道" value="fixture_pwd_value" />
<label for="zw-input">工具\u200b原值</label><input type="text" id="zw-input" aria-label="工具\u200b原值" value="zero\u200bwidth" />
<label>重复字段</label><input id="duplicate-one" aria-label="重复字段" value="val1" /><input id="duplicate-two" aria-label="重复字段" value="val2" />
<div id="value-wrapper" aria-label="文本原值">文本原值</div>
<button id="load-protected-api" type="button" aria-label="加载保护API">加载保护API</button>
<button id="load-invalid-api" type="button">加载无效API</button>
<p id="input-ready" aria-label="输入就绪"></p>
<p id="binding-status" aria-label="绑定状态"></p>
<p id="protected-api-status"></p>
<h2>Phase2 凭证回放探针</h2>
<label for="replay-pwd-input">回放密码通道</label><input type="text" id="replay-pwd-input" aria-label="回放密码通道" />
<p id="replay-pwd-status" aria-label="回放密码状态"></p>
<label for="focus-pwd-input">焦点密码通道</label><input type="text" id="focus-pwd-input" aria-label="焦点密码通道" />
<p id="focus-pwd-status" aria-label="焦点密码状态"></p>
<div id="biz-type-wrapper" role="textbox" aria-label="业务类型包装">业务文本保持</div>
<button id="load-replay-url" type="button" aria-label="加载回放URL">加载回放URL</button>

${basePageScript(state)}</body></html>`;
}

/** /contract-form：fill_form 合同页（Phase3a 剩余 A）。真实 input/change 只修改对应输入；
 *  input 事件同时 postMessage 给父页（/contract-form-frame 子文档复用同一页，独立打开时无害）。
 *  R1 补件：p#form-hover-status + #form-name 真实 mouseenter —— 供无输出 hover 写前拒绝
 *  （状态保持“未悬浮”）与普通 hover 正控（变“已悬浮”），不影响填写/上传既有事件。 */
export function buildFormPage() {
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>contract form</title></head>
<body>
<h2>Form 合同页</h2>
<label for="form-name">表单名称</label><input id="form-name" aria-label="表单名称" value="旧名称" required />
<label for="form-note">表单备注</label><textarea id="form-note" aria-label="表单备注" required>旧备注</textarea>
<label for="form-unspecified">未提供必填</label><input id="form-unspecified" aria-label="未提供必填" value="必须保留" required />
<label for="form-disabled">禁用字段</label><input id="form-disabled" aria-label="禁用字段" value="禁止写" disabled />
<label for="form-skip">跳过字段</label><input id="form-skip" aria-label="跳过字段" value="跳过旧值" />
<label for="form-json-echo">表单输出消费</label><input id="form-json-echo" aria-label="表单输出消费" />
<label for="form-file">测试附件</label><input type="file" id="form-file" aria-label="测试附件" />
<p id="form-file-status" aria-label="附件状态">未上传</p>
<p id="form-hover-status" aria-label="悬浮状态">未悬浮</p>
${formScript}
</body></html>`;
}

/** /contract-form-frame：父页同名字段竞争 + iframe#form-frame 加载 /contract-form；
 *  子页 input 事件 postMessage 回声到父页两个只读输入。 */
export function buildFormFramePage() {
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>contract form frame</title></head>
<body>
<h2>Form Frame 合同页</h2>
<label for="parent-name">表单名称</label><input id="parent-name" aria-label="表单名称" value="父名称" />
<label for="parent-note">表单备注</label><input id="parent-note" aria-label="表单备注" value="父备注" />
<iframe id="form-frame" src="/contract-form" title="表单子页"></iframe>
<label for="child-name-echo">子名称结果</label><input id="child-name-echo" aria-label="子名称结果" value="旧名称" readonly />
<label for="child-note-echo">子备注结果</label><input id="child-note-echo" aria-label="子备注结果" value="旧备注" readonly />
${formFrameScript}
</body></html>`;
}

/** /contract-form-duplicate：两个同 name“重复字段” + 正常“表单名称”；重复写必须在其它正常字段写前拒绝。 */
export function buildFormDuplicatePage() {
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>contract form duplicate</title></head>
<body>
<h2>Form Duplicate 合同页</h2>
<label for="dup-a">重复字段</label><input id="dup-a" aria-label="重复字段" value="重复一" />
<label for="dup-b">重复字段</label><input id="dup-b" aria-label="重复字段" value="重复二" />
<label for="dup-name">表单名称</label><input id="dup-name" aria-label="表单名称" value="旧名称" />
</body></html>`;
}

/** /contract-form-write-failure：正常“表单名称”在前；div#form-unwritable（role=combobox、
 *  自身文本、无内部 input/textarea）使共源 writer 的真实拒绝分支可达；“后续字段”在最后。 */
export function buildFormWriteFailurePage() {
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>contract form write failure</title></head>
<body>
<h2>Form Write Failure 合同页</h2>
<label for="wf-name">表单名称</label><input id="wf-name" aria-label="表单名称" />
<div id="form-unwritable" role="combobox" aria-label="不可直接填字段">原选项</div>
<label for="wf-next">后续字段</label><input id="wf-next" aria-label="后续字段" value="不得写" />
<label for="form-json-echo">表单输出消费</label><input id="form-json-echo" aria-label="表单输出消费" />
</body></html>`;
}

/** /contract-form-order：DOM 先“2”后“1”；字段 2 真实 input 把字段 1 值改为“被二影响”并把
 *  其 label/aria-label 改为“一已改名”；字段 1 只写自身。另有 name=__proto__ 的真实输入
 *  （字段名字符串 key 序列化契约：Record 动态 key 不丢不改原型）。 */
export function buildFormOrderPage() {
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>contract form order</title></head>
<body>
<h2>Form Order 合同页</h2>
<label for="order-2">2</label><input id="order-2" aria-label="2" value="旧二" />
<label for="order-1" id="label-1">1</label><input id="order-1" aria-label="1" value="旧一" />
<label for="order-proto">__proto__</label><input id="order-proto" aria-label="__proto__" value="原型旧值" />
${formOrderScript}
</body></html>`;
}

/** /contract-identity：唯一 #identity-target（首屏 page state 有唯一 roleLocator）；
 *  hide 隐藏不 detach；remove 在 positive 真正 remove、在 negative 用同 role/name/id 新按钮
 *  replace 并保持可见；duplicate 新增同 role/name 可见目标；两个同 role/name“无身份目标”
 *  按钮供 page state 产生没有唯一 roleLocator 的真实 ref。状态段落用真实操作更新。
 *  R1 补件：#no-identity-remove 真实移除无身份按钮；#identity-dialog-open + aria-modal
 *  弹层（打开后层内唯一按钮，稳定身份目标仍在外部真实可见，供“过滤展示树查身份”的错误
 *  实现被识别）；#identity-unicode-target 的 aria-label 真实含 U+200B/U+00AD/U+00A0，
 *  negative replace 为去零宽同义名 —— raw AX 名称与 PW exact 规范化同义的判别件。 */
export function buildIdentityPage(state) {
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>contract identity</title></head>
<body>
<h2>Identity 合同页</h2>
<p id="identity-status" aria-label="身份状态">初始</p>
<button id="identity-target" type="button" aria-label="稳定身份目标">稳定身份目标</button>
<button id="identity-hide" type="button" aria-label="隐藏稳定身份">隐藏稳定身份</button>
<button id="identity-remove" type="button" aria-label="移除稳定身份">移除稳定身份</button>
<button id="identity-duplicate" type="button" aria-label="复制稳定身份">复制稳定身份</button>
<button id="no-identity-a" type="button" aria-label="无身份目标">无身份目标</button>
<button id="no-identity-b" type="button" aria-label="无身份目标">无身份目标</button>
<button id="no-identity-remove" type="button" aria-label="移除无身份目标">移除无身份目标</button>
<button id="identity-dialog-open" type="button" aria-label="打开身份弹层">打开身份弹层</button>
<button id="identity-unicode-remove" type="button" aria-label="移除Unicode身份目标">移除Unicode身份目标</button>
<button id="identity-unicode-target" type="button" aria-label="Unicode&#8203;身&#173;份&#160;目标">Unicode&#8203;身&#173;份&#160;目标</button>
<p id="identity-unicode-status" aria-label="Unicode状态">Unicode初始</p>
<div id="identity-dialog" role="dialog" aria-modal="true" aria-label="身份弹层" style="display:none">
  <button id="identity-dialog-btn" type="button" aria-label="弹层唯一按钮">弹层唯一按钮</button>
</div>
${identityScript(state)}
</body></html>`;
}

/** /contract-scroll：Scroll 合同页（Phase3a Scroll 子集专用）。
 *  正模式：整页 x/y 可滚（tall spacer）、嵌套容器 x/y 可滚、center-target 视口居中、边界状态；
 *  负模式（同 URL，内容无 overflow）：整页与容器都不可滚，录制正 IR 必须真实失败。
 *  UI 自身把坐标写入状态文本，tester 不用 execute 注入脚本。 */
export function buildScrollPage(state) {
  const tall = state.negative ? 'height:120px;width:120px' : 'height:2400px;width:2400px';
  const box = state.negative ? 'height:120px;width:160px;overflow:visible' : 'height:200px;width:300px;overflow:auto';
  const inner = state.negative ? 'height:80px;width:120px' : 'height:900px;width:1500px';
  const boxTargetMargin = state.negative ? 'margin-left:8px;margin-top:8px' : 'margin-left:1300px;margin-top:850px';
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>scroll contract</title></head>
<body>
<h2>Scroll 合同页</h2>
<p id="scroll-status" aria-label="整页滚动状态">整页 x=0 y=0</p>
<p id="boundary-status" aria-label="整页边界状态">未达边界</p>
<div id="scroll-box" style="${box}">
  <div id="scroll-box-inner" style="${inner}">
    <span id="box-target" style="display:inline-block;${boxTargetMargin}">容器内目标</span>
  </div>
</div>
<p id="container-status" aria-label="容器滚动状态">容器 x=0 y=0</p>
<div id="no-scroll-box"><span id="no-scroll-target">无滚动祖先目标</span></div>
<p id="center-status" aria-label="居中状态">未居中</p>
<div id="tall-spacer" style="${tall}"><span id="center-target">居中目标</span></div>
${scrollScript}
</body>
</html>`;
}

/** /contract-scroll-frame：Scroll frame 合同页（无 target scroll --frame 专用）。
 *  父页主文档不可滚动，只显示自身 x/y 并监听 scroll；iframe（id=scroll-frame，640x480）
 *  复用 /contract-scroll 子页及其既有状态文本——整页滚动必须发生在 iframe window，父页 x=y=0。 */
export function buildScrollFramePage() {
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>scroll frame contract</title>${scrollFrameStyles}</head>
<body>
<h2>Scroll Frame 合同页</h2>
<p id="main-scroll-status" aria-label="主页面滚动状态">主页面 x=0 y=0</p>
<iframe id="scroll-frame" src="/contract-scroll" style="width:640px;height:480px;border:1px solid #999"></iframe>
${scrollFrameScript}
</body>
</html>`;
}

/** /contract-navigation：导航合同页（Beta Navigation 专用，本地假数据）。
 *  按钮/状态全部由 fixture 自身事件写入，tester 不注入 execute。
 *  覆盖：导航API、同路径双请求、SPA同URL、iframe（不增全局 n）、redirect 链（只分一 n）、
 *  延迟导航（Document request 先到 + 旧文档 provisional 期间同 URL pushState）。 */
export function buildNavigationPage() {
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>navigation contract</title></head>
<body>
<h2>Navigation 合同页</h2>
<button id="nav-api-btn" type="button">加载导航API</button>
<button id="nav-order-btn" type="button">加载同路径双请求</button>
<button id="nav-spa-btn" type="button">SPA同URL</button>
<button id="nav-frame-btn" type="button">加载iframe</button>
<button id="nav-slow-btn" type="button">延迟导航</button>
<button id="nav-body-btn" type="button">加载请求响应体</button>
<p id="nav-status" aria-label="导航状态">等待操作</p>
<div id="nav-frame-host"></div>
${navigationScript}
</body>
</html>`;
}

/** /contract-navigation/frame：iframe 子页，加载完成后向父页发消息（父页显示“iframe已加载”）。 */
export function buildNavigationFramePage() {
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>navigation frame</title></head>
<body>
<p id="nav-frame-status">iframe 子页已加载</p>
${navigationFrameScript}
</body>
</html>`;
}

/** /contract-native-selection：原生 select 选择合同页（Phase3a 原生选择子集专用）。
 *  正例：label≠value（蔬菜/veg）、唯一子串（“蔬”）、精确优先、不同 label 同 value、合法空 label，
 *  七类拒绝控件在 positive 下均改合法可录；负例随全局 negative（POST /fixture-mode）切换：
 *  sel-main 首项改“根茎”（零匹配）、sel-dup-label 次项改“苹果”（精确多匹配）、
 *  sel-ambiguous 次项改“蔬菜罐头”（子串歧义）、sel-disabled/sel-optgroup/sel-fieldset 追加 disabled、
 *  sel-aria 祖先 aria-disabled 置 true。
 *  状态文本由真实 selectedOptions 派生，change 后刷新；tester 不注入 execute。 */
export function buildNativeSelectionPage(state) {
  const ids = ['sel-main', 'sel-same-value', 'sel-exact-first', 'sel-dup-label', 'sel-ambiguous', 'sel-disabled', 'sel-optgroup', 'sel-fieldset', 'sel-aria', 'sel-empty'];
  const selects = [
    '<label for="sel-main">主类目</label><select id="sel-main" aria-label="主类目"><option value="veg">' + (state.negative ? '根茎' : '蔬菜') + '</option><option value="fruit" selected>水果</option><option value="meat">肉类</option></select>',
    '<label for="sel-same-value">同值类目</label><select id="sel-same-value" aria-label="同值类目"><option value="veg">蔬菜</option><option value="veg">蔬菜罐头</option></select>',
    '<label for="sel-exact-first">精确优先类目</label><select id="sel-exact-first" aria-label="精确优先类目"><option value="veg">蔬菜</option><option value="canned">蔬菜罐头</option></select>',
    '<label for="sel-dup-label">重复选项类目</label><select id="sel-dup-label" aria-label="重复选项类目"><option value="a">苹果</option><option value="b">' + (state.negative ? '苹果' : '梨') + '</option></select>',
    '<label for="sel-ambiguous">歧义子串类目</label><select id="sel-ambiguous" aria-label="歧义子串类目"><option value="veg">蔬菜</option><option value="canned">' + (state.negative ? '蔬菜罐头' : '水果') + '</option></select>',
    '<label for="sel-disabled">禁用选项类目</label><select id="sel-disabled" aria-label="禁用选项类目"><option value="ok" selected>可选类目</option><option value="frozen"' + (state.negative ? ' disabled' : '') + '>冻结类目</option></select>',
    '<label for="sel-optgroup">分组类目</label><select id="sel-optgroup" aria-label="分组类目"><option value="plain">普通类目</option><optgroup label="禁用分组"' + (state.negative ? ' disabled' : '') + '><option value="grouped">分组内类目</option></optgroup></select>',
    '<fieldset id="fs-disabled"' + (state.negative ? ' disabled' : '') + '><label for="sel-fieldset">禁用域类目</label><select id="sel-fieldset" aria-label="禁用域类目"><option value="x">域内类目</option></select></fieldset>',
    '<div aria-disabled="' + (state.negative ? 'true' : 'false') + '"><label for="sel-aria">禁用态类目</label><select id="sel-aria" aria-label="禁用态类目"><option value="y">禁用态选项</option></select></div>',
    '<label for="sel-empty">空选项类目</label><select id="sel-empty" aria-label="空选项类目"><option value="blank"></option><option value="filled" selected>非空类目</option></select>',
  ].join('\n');
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>native selection contract</title></head>
<body>
<h2>Native Selection 合同页</h2>
${selects}
<p id="selection-status" aria-label="选择状态">待选择</p>
${nativeSelectionScript(ids)}
</body>
</html>`;
}

/** /contract-selection：选择合同页（Phase3a 选择子集专用，本地虚构值）。
 *  覆盖：custom 单选（aria-controls 声明池）、accessible name≠innerText 正例、keep-open 多选
 *  （aria-owns + menuitemcheckbox）、filter combobox（输入替换过滤）、三级级联 tree、
 *  page-scope 唯一可见池、同名其他池隔离、native multiple、动态 aria-label（seed input 事件
 *  真实改 option 的 aria-label，回放按当前池重匹配，不冻结录制 picked name）。
 *  负模式随全局 negative 切换：零匹配/精确歧义/子串歧义/禁用/声明池失效。
 *  状态文本全部由真实事件派生（aria-label 通道），tester 不注入 execute。 */
export function buildSelectionPage(state) {
  const csThird = state.negative ? '根茎' : '蔬菜';
  const negDupSecond = state.negative ? '苹果' : '梨';
  const negAmbigSecond = state.negative ? '蔬菜罐头' : '水果';
  const negDisabled = state.negative ? ' aria-disabled="true"' : '';
  const negMissingTarget = state.negative ? 'sel-neg-missing-pool-gone' : 'sel-neg-missing-pool';
  // 长池：152 个真实 option，8 组无 role 包装（AX ignored 中间节点，两侧遍历必须穿透）
  const longPoolGroups = [];
  for (let g = 0; g < 8; g++) {
    const items = [];
    for (let i = 1; i <= 19; i++) {
      const n = g * 19 + i;
      items.push('<div role="option" aria-selected="false" data-n="' + n + '">长选项' + String(n).padStart(3, '0') + '</div>');
    }
    longPoolGroups.push('<div class="long-group">' + items.join('') + '</div>');
  }
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>selection contract</title></head>
<body>
<h2>Selection 合同页</h2>

<h3>custom 单选</h3>
<button id="sel-cs-root" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="sel-cs-pool">单选类目</button>
<div id="sel-cs-pool" role="listbox" aria-label="单选类目池" hidden>
  <div role="option" aria-selected="false">苹果</div>
  <div role="option" aria-selected="false" aria-label="可见名称雪梨">内部文本pear</div>
  <div role="option" aria-selected="false">${csThird}</div>
</div>
<p id="sel-cs-status" aria-label="单选选择状态">未选择</p>

<h3>keep-open 多选</h3>
<button id="sel-ko-root" type="button" aria-expanded="false" aria-owns="sel-ko-pool">多选餐段</button>
<div id="sel-ko-pool" role="listbox" aria-label="多选餐段池" hidden>
  <div role="menuitemcheckbox" aria-checked="false">早餐</div>
  <div role="menuitemcheckbox" aria-checked="false">午餐</div>
  <div role="menuitemcheckbox" aria-checked="false">晚餐</div>
</div>
<p id="sel-ko-status" aria-label="多选选择状态">未选择</p>

<h3>filter 搜索选择</h3>
<input id="sel-filter-root" type="text" role="combobox" aria-expanded="false" aria-controls="sel-filter-pool" aria-label="搜索类目" />
<div id="sel-filter-pool" role="listbox" aria-label="搜索类目池" hidden>
  <div role="option" aria-selected="false">香蕉</div>
  <div role="option" aria-selected="false">香梨</div>
  <div role="option" aria-selected="false">芒果</div>
</div>
<p id="sel-filter-status" aria-label="过滤选择状态">未选择</p>

<h3>三级级联</h3>
<button id="sel-cat-root" type="button" aria-expanded="false" aria-controls="sel-cat-pool">类目级联</button>
<div id="sel-cat-pool" role="tree" aria-label="类目级联池" hidden>
  <div role="treeitem" aria-label="生鲜" aria-expanded="false" aria-selected="false">生鲜面板
    <div role="treeitem" aria-label="蔬菜" aria-expanded="false" aria-selected="false" hidden>蔬菜面板
      ${state.negative ? '' : '<div role="treeitem" aria-label="叶菜" aria-selected="false" hidden>叶菜末级</div>'}
    </div>
  </div>
  <div role="treeitem" aria-label="食品" aria-expanded="false" aria-selected="false">食品面板
    ${state.negative ? '<div role="treeitem" aria-label="叶菜" aria-selected="false" hidden>叶菜末级</div>' : ''}
    <div role="treeitem" aria-label="粮油" aria-selected="false" hidden>粮油末级</div>
  </div>
</div>
<p id="sel-cat-status" aria-label="级联选择状态">未选择</p>

<h3>页面池选择（无声明）</h3>
<button id="sel-ps-root" type="button" aria-expanded="false">页面池选择</button>
<div id="sel-ps-pool" role="listbox" aria-label="页面池" hidden>
  <div role="option" aria-selected="false">页面池选项甲</div>
  <div role="option" aria-selected="false">页面池选项乙</div>
</div>
<p id="sel-ps-status" aria-label="页面池选择状态">未选择</p>

<h3>同名其他组件池</h3>
<button id="sel-other-root" type="button" aria-expanded="false" aria-controls="sel-other-pool">其他组件</button>
<div id="sel-other-pool" role="listbox" aria-label="其他组件池" hidden>
  <div role="option" aria-selected="false">蔬菜</div>
</div>
<p id="sel-other-status" aria-label="其他组件状态">未选择</p>

<h3>native multiple</h3>
<label for="sel-nm">多选下拉</label>
<select id="sel-nm" aria-label="多选下拉" multiple size="4">
  <option value="a" selected>甲项</option>
  <option value="b">乙项</option>
  <option value="c">丙项</option>
</select>
<p id="sel-nm-status" aria-label="多选下拉状态">甲项</p>

<h3>长列表池（152 选项，ignored 中间嵌套）</h3>
<button id="sel-long-root" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="sel-long-pool">长列表类目</button>
<div id="sel-long-pool" role="listbox" aria-label="长列表池" hidden style="max-height:200px;overflow:auto">
  ${longPoolGroups.join('')}
</div>
<p id="sel-long-status" aria-label="长列表选择状态">未选择</p>

<h3>动态 aria-label</h3>
<label for="dyn-seed">动态种子</label>
<input id="dyn-seed" type="text" aria-label="动态种子" />
<button id="dyn-root" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="dyn-pool">动态类目</button>
<div id="dyn-pool" role="listbox" aria-label="动态类目池" hidden>
  <div role="option" id="dyn-opt" aria-label="label-000000" aria-selected="false">初始动态选项</div>
</div>
<p id="dyn-status" aria-label="动态选择状态">未选择</p>

<h3>原子单项身份（事件替换）</h3>
<select id="sel-atomic-single" aria-label="原子单项">
  <option value="decoy" selected>占位诱饵</option>
  <option id="sel-atomic-single-option" value="old">原子目标</option>
</select>
<input id="sel-atomic-single-status" type="text" readonly aria-label="原子单项状态" value="未选择" />

<h3>原子多项身份（事件替换）</h3>
<select id="sel-atomic-multi" aria-label="原子多项" multiple size="4">
  <option id="sel-atomic-a" value="old-a">原子甲</option>
  <option id="sel-atomic-b" value="old-b">原子乙</option>
</select>
<input id="sel-atomic-multi-status" type="text" readonly aria-label="原子多项状态" value="未选择" />

<h3>无 id 池 + 两个 group 归一</h3>
<button id="sel-noid-root" type="button" aria-expanded="false">无锚点类目</button>
<div data-case="sel-noid-pool" role="listbox" aria-label="无锚点类目池" hidden>
  <div role="group" aria-label="无锚点组一">
    <div role="option" aria-selected="false">无锚点甲</div>
  </div>
  <div role="group" aria-label="无锚点组二">
    <div role="option" aria-selected="false">无锚点乙</div>
  </div>
</div>
<input id="sel-noid-status" type="text" readonly aria-label="无锚点状态" value="未选择" />

<h3>嵌套声明去重</h3>
<button id="sel-nest-root" type="button" aria-expanded="false" aria-controls="sel-nest-outer sel-nest-inner">嵌套声明</button>
<div id="sel-nest-outer" role="listbox" aria-label="外层池" hidden>
  <div role="option" aria-selected="false">外层甲</div>
  <div id="sel-nest-inner" role="group" aria-label="内层组">
    <div role="option" aria-selected="false">内层甲</div>
  </div>
</div>
<input id="sel-nest-status" type="text" readonly aria-label="嵌套状态" value="未选择" />

<h3>CSS 控制字符 ID 声明池</h3>
<button id="sel-escape-root" type="button" aria-expanded="false">转义类目</button>
<div data-escape-pool role="listbox" aria-label="转义池" hidden>
  <div role="option" aria-selected="false">转义甲</div>
</div>
<input id="sel-escape-status" type="text" readonly aria-label="转义状态" value="未选择" />

<h3>延迟替换非空旧池</h3>
<input id="sel-async-root" type="text" role="combobox" aria-expanded="false" aria-controls="sel-async-pool" aria-label="异步类目" />
<div id="sel-async-pool" role="listbox" aria-label="异步池" hidden>
  <div role="option" aria-selected="false">旧选项</div>
</div>
<input id="sel-async-status" type="text" readonly aria-label="异步状态" value="未选择" />

<h3>声明子池级联</h3>
<button id="sel-child-cat-root" type="button" aria-expanded="false" aria-controls="sel-child-cat-pool">子池级联</button>
<div id="sel-child-cat-pool" role="tree" aria-label="子池级联顶层" hidden>
  <div role="treeitem" id="sel-child-cat-parent" aria-controls="sel-child-cat-next" aria-expanded="false" aria-selected="false">父类</div>
</div>
<div id="sel-child-cat-next" role="tree" aria-label="子池级联子层" hidden>
  <div role="treeitem" aria-selected="false">子类</div>
</div>
<input id="sel-child-cat-status" type="text" readonly aria-label="子池级联状态" value="未选择" />

<h3>选择输出消费</h3>
<input id="sel-output-consumer" type="text" aria-label="选择输出消费" />
<input id="sel-output-after" type="text" aria-label="失败后输出" />

<h3>拒绝负例组</h3>
<button id="sel-neg-zero-root" type="button" aria-expanded="false" aria-controls="sel-neg-zero-pool">零匹配类目</button>
<div id="sel-neg-zero-pool" role="listbox" hidden>
  <div role="option" aria-selected="false">${state.negative ? '根茎' : '蔬菜'}</div>
</div>
<p id="sel-neg-zero-status" aria-label="零匹配状态">未选择</p>
<button id="sel-neg-dup-root" type="button" aria-expanded="false" aria-controls="sel-neg-dup-pool">重复类目</button>
<div id="sel-neg-dup-pool" role="listbox" hidden>
  <div role="option" aria-selected="false">苹果</div>
  <div role="option" aria-selected="false">${negDupSecond}</div>
</div>
<p id="sel-neg-dup-status" aria-label="重复类目状态">未选择</p>
<button id="sel-neg-ambig-root" type="button" aria-expanded="false" aria-controls="sel-neg-ambig-pool">歧义类目</button>
<div id="sel-neg-ambig-pool" role="listbox" hidden>
  <div role="option" aria-selected="false">蔬菜</div>
  <div role="option" aria-selected="false">${negAmbigSecond}</div>
</div>
<p id="sel-neg-ambig-status" aria-label="歧义类目状态">未选择</p>
<button id="sel-neg-disabled-root" type="button" aria-expanded="false" aria-controls="sel-neg-disabled-pool">禁用类目</button>
<div id="sel-neg-disabled-pool" role="listbox" hidden>
  <div role="option" aria-selected="false"${negDisabled}>蔬菜</div>
</div>
<p id="sel-neg-disabled-status" aria-label="禁用类目状态">未选择</p>
<button id="sel-neg-missing-root" type="button" aria-expanded="false" aria-controls="${negMissingTarget}">失效类目</button>
<div id="sel-neg-missing-pool" role="listbox" hidden>
  <div role="option" aria-selected="false">蔬菜</div>
</div>
<p id="sel-neg-missing-status" aria-label="失效类目状态">未选择</p>

${selectionScript(state)}
</body>
</html>`;
}

/** /contract-selection-frame：选择合同 frame 父页。
 *  iframe 复用 /contract-selection（父子同 CSS/root 名，控件全在子文档）；
 *  父页自带可被误点击真实改变的哨兵控件（非恒真文本），子页操作后父页未变检查可区分 frame 作用域。 */
export function buildSelectionFramePage(state) {
  const csThirdFrame = state.negative ? '根茎' : '蔬菜';
  return `<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>selection frame contract</title></head>
<body>
<h2>Selection Frame 合同页</h2>
<p id="sentinel-status" aria-label="父页哨兵状态">哨兵未动</p>
<button id="sentinel-btn" type="button" aria-label="父页哨兵按钮">父页哨兵按钮</button>
<h3>父页同名选择（与子页同 CSS/name/选项的竞争目标）</h3>
<button id="sel-cs-root" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="sel-cs-pool">单选类目</button>
<div id="sel-cs-pool" role="listbox" aria-label="单选类目池" hidden>
  <div role="option" aria-selected="false">苹果</div>
  <div role="option" aria-selected="false" aria-label="可见名称雪梨">内部文本pear</div>
  <div role="option" aria-selected="false">${csThirdFrame}</div>
</div>
<input id="sel-parent-status" type="text" readonly aria-label="父页选择状态" value="未选择" />
<iframe id="sel-frame" src="/contract-selection" title="选择合同子页" style="width:900px;height:640px;border:1px solid #999"></iframe>
${selectionFrameScript}
</body>
</html>`;
}
