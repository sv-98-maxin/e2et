# 结果与原生报告

## 最终结果读哪里

| 操作 | 核对 |
|---|---|
| assert | `data.pass === true`，false 仍可能退出 0 |
| session stop | `data.result`，pass/fail/blocked/aborted |
| report / merge | `data.conclusion`、`data.json` 文件顶层 result 及 `cases[].verification` 的范围、UI 核销与缺口 |
| verify / verify --save / case run | [回放报告](cases.md#回放结果) |

命令成功只表示调用完成；只有观察、截图或 capture 时标注「已观察，未验证」。断言失败或业务拒绝保留预期、实际与原生报告；不误报工具故障，不用汇总数或诊断文字改写终态。

## 普通报告

UI 检查的触发动作、正式断言和独立截图带相同 group。断言后立即截取当前 action 的完成态，再做下一动作或后台诊断：

**没有执行前冻结的 acceptance，报告总结果保持 BLOCKED**；已执行的 UI/辅助断言仍在 `cases[].verification.checks` 逐项保留实测与截图，`ui.passed` 如实计数。要交付完整 PASS，必须在 `session start` / `verify` / `case run` 传 `--acceptance` 并声明 trigger/role。普通 assert 只形成观察证据，不能单独交付用户链路通过。

验收对象的业务页面必须是画面主体，并由该页面上的正式 UI 断言证明预期。列表页 fetch 全流程只能说明接口结果；只有已声明真实 API 起点、后续 UI 结果证据完整时，才能通过“API → UI”场景。接口与 data 断言、截图均不替代正式 UI 断言。

```bash
e2et page screenshot -s '<sid>' --intent '完成态' --group title
e2et session stop -s '<sid>'
e2et report -s '<sid>' --title '<标题>'
```

report 直接消费 trace，不依赖 IR。返回 `data.html/json/report_dir`，交付实际 HTML 路径；本轮已有 plan 时沿用。需要显式覆盖清单才创建 plan：非空、无重复的 group 字符串数组，由 report 的 `--plan '<file>'` 读取，缺项为 BLOCKED，计划外事实仍保留。

修复验收交付时，通过已有 `--summary` 填写短测试说明，正文单独显示“测试说明（测试方补充）”，JSON 留在 `cases[].testNotes`；原统计摘要和结果仍由 CLI 生成。说明写清：故障与修复机制、测试方实际干预、修复前后版本，以及正式检查证明的范围。用实际动作 ID 和代码/日志来源定位依据；目标 commit 未采集就写“未采集”，不拿 e2et 版本充当被测代码版本。代码说明与本次实测分开，未断言内部修复动作时只确认已核销的 UI 结果。

例如，测试方应用补丁并重启后才重试成功，应说明“未修复版本两次 UI 重试失败 → 测试方换码重启（a7）→ 修复版本 UI 重试成功（a8）”，再附修复机制的代码说明与版本缺口。该文字不是正式断言，不能覆盖原 FAIL/BLOCKED、截图缺口或未执行项。仅补说明时消费原 trace，不重新执行页面或沙箱写操作。

页面阶段取证结束就 stop，再生成报告，不让录像包含写总结的空档。明确等人或离页工作时可以暂停录像；`cases[].flow.pauses` 保留各区间的 `startedAt/endedAt/reason`，原 action/request/assert 时间不改写。报告的“会话总时长”包含暂停，“回放时长”不包含；章节定位与高亮扣除暂停区间。暂停中的 stop 不恢复录制，且报告明确说明跳过的区间没有页面画面。暂停控制事件不是业务步骤或断言，不能改变 PASS/FAIL。

UI 核销都必须有绑定当前 action、位于断言之后且属于同一文档的独立截图；未提供 plan/acceptance 也不能用自动旧图放行。自动动作图仅作关联画面。截图未传 group 时可由 after 继承动作 group，核对归属与时序；iframe 按实际子文档身份核对，外壳稳定不代表子页稳定。截图前不能插入另一个 UI 动作，组末图不能回填此前动作的检查。每个 UI check 完成就采样自己的图；同一 declared check 的连续多条断言可以共用本 check 的后置图，不同 check 不能共用一张末图。

API/exec 辅助检查可独立 group，不要求 UI 触发或截图。报告的 API 项默认看请求响应与字段原值，exec/脚本看来源命令和返回，UI 项看独立截图。辅助项仍需正式断言；只有辅助项成功不能完整 E2E PASS。步骤有失败即 FAIL；无失败但 UI、断言或引用证据不足时保留未验证/BLOCKED，后台成功不改写原 FAIL/BLOCKED。

汇总只消费已保存的 Source 原生报告：

```bash
e2et report merge '<sid1>' '<sid2>' --title '<标题>'
```

它不接回放 run id；schema2 来源与最终 trace 不一致、旧格式或缺字段时保留拒绝，不手工升级或重跑来源。

## 网络证据

req 和 JSON path 从真实动作/返回取得。assert request 的 body/query、assert api 的 expect/header 各自恰好一个；引用模式只给 path 与运算符，再用 value-ref/value-from-action。header 只支持字面量，敏感、掩码或截断值不能作通过证据。证据按通道核：header 看响应头，response body 看响应正文，request body/query 看请求来源，wait 看真实完成事实；合法 204 header 不要求虚构正文，其他通道缺证据仍阻断。自动 settle 不等于独立接口断言；缺响应或 TraceId 不重发写操作补证据。

## 可选：冻结与逐项核销验收要求

需要冻结要求并逐项关联检查时，在对应的 `session start`、`verify` 或 `case run` 传 `--acceptance '<file>'`；普通文本检查直接 assert。

```json
{"schemaVersion":1,"scenarios":[{"id":"title","goal":"核对标题","trigger":{"kind":"ui","action":"open"},"source":{"kind":"user","text":"标题包含记录列表"},"preconditions":[],"checks":[{"id":"title.text","role":"ui","title":"页面显示记录列表标题","method":"打开页面后读取标题文本，检查包含记录列表。","expectation":"标题包含记录列表"}]}]}
```

scenario ID 对应 group，check ID 全局唯一。正式 assert 传 `--check-id title.text` 且 group=title；未绑定项保持未核销。source.kind 可为 user/contract/case/host，至少有 text/ref；预期不能从 actual 反填。CLI 校验并冻结文件，不配置内部快照。

`schemaVersion` 仍为 1，起点与角色按实际任务声明：

| 字段 | 声明与核销 |
|---|---|
| `scenario.trigger = {"kind":"ui","action":"click"}` | action 使用实际 UI 动作，如 click/open/refresh；该动作须在同组 UI 断言之前真实执行成功。只打开页面不能核销点击路径。 |
| `scenario.trigger = {"kind":"api","method":"POST","path":"/api/tasks/retry"}` | method 为 GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS；path 是以单个 `/` 开头的绝对路径，不含空白、query、fragment 或完整 URL。须有同组成功脚本动作及其真实请求，method/path 匹配、响应 2xx，并发生在 UI 断言之前。请求必须带逐请求 mock 来源（`mock_tracked=true` 且未命中 mock）；Mock 伪造响应或旧 trace 缺来源标记不能核销真实 API。 |
| `check.role = "ui"` | 绑定正式 UI 断言、有效实测与当前 action 的断言后独立截图；API/data 断言不能代替。 |
| `check.role = "support"` | API/exec 准备与诊断，绑定正式辅助断言；可独立组、省略 trigger、无需页面截图。support 的 FAIL、未执行、实测缺失或被截断同样使该项未核销；`0/false/null/空串` 是有效原值。 |

有 UI 入口的用户链路按 UI 触发声明；工具无法点击时保留受阻项和原结果，继续可独立完成的辅助诊断，不能静默改成 API 起点。仅任务本身允许外部 API 触发时才声明 API → UI，通过也不声称按钮路径验过。

旧输入可省略 trigger/role 以便读取，但保留“未声明/未验证”，不延续旧完整 PASS，也不修改冻结快照补声明。CLI 无法推断未写入的 PRD 条件；完整交付仍由 Agent 对照任务逐项核对，报告只证明已声明范围。

外部 API 起点示例（URL、请求体、响应字段按任务替换，写操作先有授权）：

```json
{"schemaVersion":1,"scenarios":[{"id":"external-retry","goal":"外部 API 触发后页面显示初始化完成","trigger":{"kind":"api","method":"POST","path":"/api/tasks/retry"},"source":{"kind":"user","text":"允许外部 API 发起任务，核对页面结果，不验按钮路径"},"preconditions":[],"checks":[{"id":"external.accepted","role":"support","title":"接口接受任务","method":"读取本次真实请求的 accepted 原字段。","expectation":"accepted 为 true"},{"id":"external.done","role":"ui","title":"页面显示初始化完成","method":"API 成功后打开任务业务页，断言完成文案并立即截图。","expectation":"页面包含初始化完成"}]}]}
```

启动前通过 `--acceptance` 冻结上面的清单。先打开同源页面准备执行环境，以下动作均属于该 Source 会话；`req` 从本次真实请求取得：

```bash
e2et page execute -s "$sid" 'fetch("/api/tasks/retry", {method:"POST"}).then(r => r.json())' \
  --await-promise --intent '外部 API 发起任务' --group external-retry
e2et assert api -s "$sid" "$req" --expect 'accepted == true' \
  --group external-retry --check-id external.accepted
e2et page open -s "$sid" "$task_url" --intent '打开任务结果页' --group external-retry \
  --wait-text '初始化完成' --wait-timeout-ms 30000
e2et assert text -s "$sid" '初始化完成' --group external-retry --check-id external.done
e2et page screenshot -s "$sid" --intent '任务完成态' --group external-retry
e2et session stop -s "$sid"
e2et report -s "$sid" --title '外部 API 触发后的页面结果'
```

API 触发脚本仅用于 Source 原生报告；既有 IR 不能回放 script，不为此发明 CLI 或扩展 IR 动作。失败或结果未知时保留证据，不重发写操作补截图。

让每个检查回答三件事：`title` 用一句短话说验证点，`method` 说明触发动作和检查对象，`expectation` 保留完整预期。`title/method` 在旧输入中可省，提供时须为非空字符串；多项业务验收在执行前写齐，避免把长技术条件当标题。一个验证点可绑定多条正式断言，报告逐条展示实测；多次执行仍保留失败或未执行事实。

每个原字段条件都要绑定证据，原值 `0/false/null` 保留，缺失不当作 null，不用派生布尔合并核销。窗口条件使用 assert stable：samples 的时间戳和实际值进入正式断言及报告原始记录；任一失败保留已采历史，不能用最后一次 PASS 覆盖窗口中的 FAIL。只验一个字段不能自动核销自然语言中其他字段。

修复有效性与事故复现分开冻结：修复版的目标条件应 PASS、未修复版相同目标应 FAIL；事故现象被捕获时断言应 PASS，但那是“复现成功”。未修复版本仍恢复时保留“未复现”，不从版本标签编造卡死。

`method` 是执行前声明，报告另列实际检查类型和对象；它不证明动作已执行。不要写“通过”“已恢复”或填测后观察。外部采样未进入本次原生断言时只作未核销说明，不把采样结论塞进 `method/expectation` 冒充实测。旧报告缺说明就保留缺口，不修改冻结快照补文案。

acceptance 已从 scenario 推导计划，默认不重复生成 plan。仅回放入口支持 irRef，须核本次 IR SHA256、stepId、checkIndex 与可选 entryIndex；Source session start 省略 irRef。

## 需要排查报告时

事实 JSON schema 为2；`cases[].events` 是有序执行事实，images 按 eventId/actionId 关联。run 表示本次身份、版本和终态，recording 是录制历史。expect/resolvedExpected/actual/actualStatus 与脱敏标记保留；缺失不当作 null，数字字符串不当数字。summary/findings 只是说明，不是断言来源。
