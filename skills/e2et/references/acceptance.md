# 结果与原生报告

## 最终结果读哪里

| 操作 | 核对 |
|---|---|
| assert | `data.pass === true`，false 仍可能退出 0 |
| session stop | `data.result`，pass/fail/blocked/aborted |
| report / merge | `data.conclusion` 和 `data.json` 文件顶层 result |
| verify / verify --save / case run | [回放报告](cases.md#回放结果) |

命令成功只表示调用完成；只有观察、截图或 capture 时标注「已观察，未验证」。断言失败或业务拒绝保留预期、实际与原生报告；不误报工具故障，不用汇总数或诊断文字改写终态。

## 普通报告

同一检查的动作和证据带相同 group。完成态图在该组全部动作、断言、capture/诊断之后：

验收对象的业务页面必须是画面主体，并由该页面上的正式 UI 断言证明预期。列表页 fetch 全流程只能说明接口结果，不能当页面端到端通过。接口与 data 断言可以辅助，不能替代页面上的最终结果；截图也不替代正式断言。

```bash
e2et page screenshot -s '<sid>' --intent '完成态' --group title
e2et session stop -s '<sid>'
e2et report -s '<sid>' --title '<标题>'
```

report 直接消费 trace，不依赖 IR。返回 `data.html/json/report_dir`，交付实际 HTML 路径；本轮已有 plan 时沿用。需要显式覆盖清单才创建 plan：非空、无重复的 group 字符串数组，由 report 的 `--plan '<file>'` 读取，缺项为 BLOCKED，计划外事实仍保留。

页面阶段取证结束就 stop，再生成报告，不让录像包含写总结的空档。明确等人或离页工作时可以暂停录像；`cases[].flow.pauses` 保留各区间的 `startedAt/endedAt/reason`，原 action/request/assert 时间不改写。报告的“会话总时长”包含暂停，“回放时长”不包含；章节定位与高亮扣除暂停区间。暂停中的 stop 不恢复录制，且报告明确说明跳过的区间没有页面画面。暂停控制事件不是业务步骤或断言，不能改变 PASS/FAIL。

plan 或 acceptance 启用时，必须有断言后完成态图，自动动作图不替代；截图未传 group 时可由 after 继承动作 group，核对归属与时序。无 plan/acceptance 时报告可用自动图。步骤有失败即 FAIL，无失败但断言、截图或所引用接口证据不足为 BLOCKED。

汇总只消费已保存的 Source 原生报告：

```bash
e2et report merge '<sid1>' '<sid2>' --title '<标题>'
```

它不接回放 run id；schema2 来源与最终 trace 不一致、旧格式或缺字段时保留拒绝，不手工升级或重跑来源。

## 网络证据

req 和 JSON path 从真实动作/返回取得。assert request 的 body/query、assert api 的 expect/header 各自恰好一个；引用模式只给 path 与运算符，再用 value-ref/value-from-action。header 只支持字面量，敏感、掩码或截断值不能作通过证据。自动 settle 不等于独立接口断言；缺响应或 TraceId 不重发写操作补证据。

## 可选：冻结与逐项核销验收要求

需要冻结要求并逐项关联检查时，在对应的 `session start`、`verify` 或 `case run` 传 `--acceptance '<file>'`；普通文本检查直接 assert。

```json
{"schemaVersion":1,"scenarios":[{"id":"title","goal":"核对标题","source":{"kind":"user","text":"标题包含记录列表"},"preconditions":[],"checks":[{"id":"title.text","title":"页面显示记录列表标题","method":"打开页面后读取标题文本，检查包含记录列表。","expectation":"标题包含记录列表"}]}]}
```

scenario ID 对应 group，check ID 全局唯一。正式 assert 传 `--check-id title.text` 且 group=title；未绑定项保持未核销。source.kind 可为 user/contract/case/host，至少有 text/ref；预期不能从 actual 反填。CLI 校验并冻结文件，不配置内部快照。

让每个检查回答三件事：`title` 用一句短话说验证点，`method` 说明触发动作和检查对象，`expectation` 保留完整预期。`title/method` 在旧输入中可省，提供时须为非空字符串；多项业务验收在执行前写齐，避免把长技术条件当标题。一个验证点可绑定多条正式断言，报告逐条展示实测；多次执行仍保留失败或未执行事实。

每个原字段条件都要绑定证据，不用派生布尔合并核销。窗口条件使用 assert stable：samples 的时间戳和实际值进入正式断言及报告原始记录；任一失败保留已采历史，不能用最后一次 PASS 覆盖窗口中的 FAIL。只验一个字段不能自动核销自然语言中其他字段。

修复有效性与事故复现分开冻结：修复版的目标条件应 PASS、未修复版相同目标应 FAIL；事故现象被捕获时断言应 PASS，但那是“复现成功”。未修复版本仍恢复时保留“未复现”，不从版本标签编造卡死。

`method` 是执行前声明，报告另列实际检查类型和对象；它不证明动作已执行。不要写“通过”“已恢复”或填测后观察。外部采样未进入本次原生断言时只作未核销说明，不把采样结论塞进 `method/expectation` 冒充实测。旧报告缺说明就保留缺口，不修改冻结快照补文案。

acceptance 已从 scenario 推导计划，默认不重复生成 plan。仅回放入口支持 irRef，须核本次 IR SHA256、stepId、checkIndex 与可选 entryIndex；Source session start 省略 irRef。

## 需要排查报告时

事实 JSON schema 为2；`cases[].events` 是有序执行事实，images 按 eventId/actionId 关联。run 表示本次身份、版本和终态，recording 是录制历史。expect/resolvedExpected/actual/actualStatus 与脱敏标记保留；缺失不当作 null，数字字符串不当数字。summary/findings 只是说明，不是断言来源。
