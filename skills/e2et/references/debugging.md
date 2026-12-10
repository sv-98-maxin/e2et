# 测试失败后诊断与报告附注

先读实际原生报告的失败事件、期望/实际值和请求、Console、源码。原证据足够就直接定位；没有 JS 异常的失败也能用 `report annotate` 补充原因，不强行为了用 Debugger 重放。

## 何时使用 debug

先明确还缺哪条会改变结论的事实，再决定取证方式：

- 请求漏参数、响应违约或代码读取路径错误，原证据已能证明原因：直接诊断和附注，不要求调用 debug。
- 多个运行时分支都能导致同一结果，源码或 Console 无法确定现场走了哪条，且存在可捕获的异常暂停点或已知实际 JS 行：使用 debug 读取相关帧及对象，绑定实际证据。
- 元素没有展示，源码只说明 `visible && items.length > 0`，但现场值未知：属于运行时取证需求；先核现有请求、页面只读数据是否能提供决定性事实，不能把条件表达式当实际值。

没有 Console 错误不代表没有异常：被 catch 的异常可用 `--exceptions all` 捕获；完全没有异常时，可用 `--breakpoint '<http(s) URL|URL path>:<1-based line>'` 在主文档实际执行的 JS 行停住。一次最多一个断点，换断点先 `disable`。仍然没有任意暂停、单步、求值、条件断点、多断点或 source map，`debugger;` 也不作为受支持暂停点。没有可用暂停点、且所需局部值无法从其他已授权只读证据取得时，记录缺失变量和暂停能力，标记 insufficient_evidence；不注入异常、不修改被测源码、不猜值来冒充定位。已有失败证据但缺少决定原因的事实，包括本次未授权 debug，属于 insufficient_evidence；blocked 仅用于环境或权限使诊断流程无法执行。

验收看原因和证据是否成立，不看 debug 调用次数。调试后的值属于独立复现，不能假装是原失败现场；关键值被脱敏或截断时继续保留具体缺口。

依赖动作前查 `e2et commands debug --json` 和 `e2et commands report annotate --json`。以下命令仅在当前 CLI 实际暴露时使用；参数、session_id、pause_id 和 ref 都以本次返回值为准。

## 独立复现

1. 保留原失败报告及全部证据，沿用本次身份，创建独立诊断会话。原会话已结束时，局部变量来自新复现，不能说成恢复了旧现场。
2. 本次触发必须在授权范围内、能安全重复。结果未知的提交不重发；无法安全复现时继续只读原请求、响应和源码，记录缺口。
3. 启用异常暂停，触发一次操作，读完整当前状态。`dispatched` 只表示输入确认，不保证页面稳定或业务成功。

需要在恢复后执行正式 UI 断言时，先在 debug 禁用状态用普通 `page open` 打开复现页，建立断言依赖的已完成动作，再 enable 并 trigger 已授权操作。`debug trigger` 不生成普通 action 记录；纯 debug 会话会让 assert 返回“assert 必须跟在操作命令之后”。不要在恢复后补点击、按键或刷新凑动作记录，它们可能改变刚才的现场；页面加载本身必须在 debug 下触发且没有普通动作记录时，保留无法直接断言的缺口。

```bash
e2et debug enable -s "$sid"                  # 默认 uncaught
e2et debug enable -s "$sid" --exceptions all # 也捕获被 catch 的异常
e2et debug enable -s "$sid" --breakpoint 'http://127.0.0.1:PORT/logic.js:6'
e2et debug enable -s "$sid" --breakpoint '/logic.js:6' --exceptions all
e2et debug trigger -s "$sid" --action open --url "$url" --intent '复现页面加载异常'
e2et debug trigger -s "$sid" --action click --target "$locator" --intent '复现已授权的点击'
e2et debug trigger -s "$sid" --action press --key Enter --intent '复现已授权的按键'
e2et debug state -s "$sid" [--after "$state_version"]
```

`open/click/press` 分别且只能传 `url/target/key`，不能混用；点击使用显式 locator，不接受历史 `[N]`。一次只有一个在途操作，暂停中不能再次 trigger。`state --after` 最多等 10 秒，等待断连不会取消 daemon 持有的操作。

支持自有 managed/chrome-profile 浏览器绑定主文档的 exception/promiseRejection 和单个普通行断点。断点完整 URL 保留端口与查询字符串；path 按主文档 URL 解析，`about:blank` 等无 HTTP 文档时必须给完整 URL；不读本地源码或按 basename 猜测。共享 existing 浏览器、其他 tab、iframe、Worker、单步、任意求值不在范围内。能力缺口如实保留，不切身份或工具绕过。

## 暂停检查与清理

```bash
e2et debug scopes -s "$sid" --pause "$pause_id" --call-frame "$frame_ref"
e2et debug object -s "$sid" --pause "$pause_id" --ref "$object_ref"
e2et debug source -s "$sid" --pause "$pause_id" --call-frame "$frame_ref"
e2et debug resume -s "$sid" --pause "$pause_id"
e2et debug disable -s "$sid"
e2et session stop -s "$sid"
```

- 变量保留真实 type；undefined、null、NaN、-0、Infinity、BigInt 不能混为 null。对象按 ref 展开；Symbol 描述相同不证明身份相同。
- 不执行 getter，Proxy 明确不支持。global/script scope 默认只返回引用。`complete=false`、redacted、truncated 或读取失败表示事实有缺口，不补猜。
- source 是浏览器实际执行的代码，保留原始 0-based 行列、script hash、内联偏移；上下各 20 行，32KB 上限。不会自动加载 source map，不能编原始项目文件行号。
- 恢复、导航、disable 或关闭后旧 pause/frame/object ref 失效；读取晚回包也不接受旧引用。恢复不会再派发原输入。
- `state.breakpoint` 公开 requested/pending/resolved、实际解析行与命中身份；只认自有 `hitBreakpoints` ID（`reason` 可能是 `other`），外来断点、工具脚本、iframe 与行号错位仍拒绝。刷新后由 Chrome 按 URL 自动重绑，不重复安装；pending 只表示尚未解析，不等于能命中。
- 输入释放失败时 `input_cleanup_complete=false`、`complete=false`；该会话不再接受新 trigger 或普通页面动作。即使 disable 返回 state=disabled，也必须核 `cleanup_complete`，失败就执行 session stop 回收后另开会话，不能重发结果未知的原输入。
- 单次 CDP 请求仍最多 30 秒；操作和暂停各最多保留 5 分钟。输入 ACK 超时后操作可能 failed，但有效暂停仍可检查；state 读取不续长保留期限。
- 调试启用时，普通 DOM 观察、操作和 assert 明确拒绝；Console 仅读缓存。普通验证在 disable 后或干净会话执行。
- 实际暂停过的会话，即使 enable 的 ACK 超时或取消，也在 build/check/judge 返回 `SESSION_DEBUGGED`；清理成功不能把诊断录制变成正常回归 IR。

## 原生报告附注

Source 使用实际返回的 `data.json`，回放使用 `report.facts_json` 或失败返回的 `error.evidence.facts_json`。旁边原生 HTML 与事实必须一致；Playwright `report.json` 不是该输入。多页先 `report merge` 得到总报告，再按各失败案例附注。

```bash
e2et report annotate "$facts_json" --diagnosis "$diagnosis_json"
```

诊断输入是结论参数，不是手写报告。结构如下，身份值替换成实际原生报告中的 run/case/失败事件：

```json
{
  "schema_version": 1,
  "diagnoses": [
    {
      "run_id": "原报告 cases[i].run.id",
      "case_id": "原报告 cases[i].id",
      "failure_event_id": "该案例实际失败/错误/未执行事件的 id",
      "status": "located",
      "origin": "original",
      "root_cause": "有证据支撑的一句话原因",
      "recommendation": "最小修复建议或下一条缺失事实",
      "missing_facts": [],
      "evidence": [
        {
          "kind": "event",
          "source": "original",
          "run_id": "相同的原测试 run",
          "event_id": "同一案例实际存在的事件 id",
          "note": "这条事实支持什么"
        }
      ]
    }
  ]
}
```

状态可选 `located / insufficient_evidence / not_reproduced / blocked`。已定位必须有 root_cause；未定位必须有具体 missing_facts。BLOCKED 案例没有实际失败事件时可省略 failure_event_id，不造事件。

其他证据形态：

- 调试：`kind=debug`、`source=reproduction`、实际诊断会话的 `run_id` 与 `evidence_id`。从当前 E2ET_HOME 的真实 trace 回读；原会话和复现需在本次证据环境内可找到。
- 代码：`kind=code`、source、run_id、源码绝对路径 file、1-based line、可选 0-based column、文件实际 sha256。工具核文件及坐标，读取的安全行作为依据；复现代码同时关联该 run 的 debug 证据。

只有复现证据时使用 `origin=reproduction`；HTML 显示“复现中定位；原失败待确认”。相同 TypeError 文案不证明相同原因。声称原失败已定位时必须有同案例原事件证据，并由 Agent 核对输入、代码与异常位置一致。

输出读取 CLI 的实际 json/html 入口。原 JSON/HTML、trace、IR、Playwright JSON 和图片只读保留；新报告的 failure_diagnoses 不改变原 FAIL/BLOCKED、断言和统计。重复相同输入返回同一结果；写入失败保留原报告，不交付半成品。
