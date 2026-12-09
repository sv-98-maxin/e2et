# UI 断言与诊断边界

## 怎么验、什么算 UI bug

先按需求、设计稿或已确认的基线定预期，在约定的视口、数据和页面状态下核对实际。别拿当前页面反填预期；完成态截图用来说明视觉差异，不替代正式断言。

判定一个现象是不是 UI bug，走同一路径不管现象是什么：
1. **预期是什么** — 需求文档、设计稿、已验证的基线、或同产品同类页面的惯例。没依据就先问人或记「预期不明」，别自己编。
2. **实际是什么** — 用正式断言（assert text/style/element/visibility/console）取证，不靠 inspect 候选或截图猜测。
3. **差异是否影响用户** — 内容不可读、控件不可操作、信息不准确就算；仅视觉细微差异不影响功能不算。拿不准影响就记「待确认」。

现象不在下表里不代表不是 bug，用上面三步判定就行。表里只是常见类型的取证实例。

| 常见类型 | 判定要点 | 取证 |
|---|---|---|
| 溢出、裁切、遮挡 | 应可读的被截掉、应可用的够不到 → bug；设计允许的滚动不算 | `assert element` 核几何，配截图 |
| 图片加载失败 | 完成态仍不可用 → bug；未触发懒加载不算 | `assert element` 核 `image.complete`/`naturalWidth` |
| 原始值泄露 | `undefined`/`null`/翻译 key/错误栈出现在用户界面 → bug | `assert text` 核应显文案 |
| 样式偏差 | 计算值或效果与约定不符 → bug；纯主观不适不算 | `assert style` 核计算值，配截图 |
| 文字挤压/重叠/截断 | 影响可读性 → bug；设计意图的紧凑不算 | `assert style` 核字号/行高/溢出，配截图 |
| 交互无响应 | 前置正确但操作后无预期结果 → bug | 核 state/请求/Console，见交互章节 |

`page inspect` 只找候选：有候选不等于 FAIL，没候选不等于 PASS。实际与预期的差异有证据才确认 bug；预期不明或证据不足就记「待确认」，别硬判。

## 样式、数量和 Console

普通文本、字段、可见性、URL 等断言从 `commands assert` 查参数。观察用 page read/console，正式判值用 assert data/console。

- assert style 核计算样式，默认唯一匹配；`--all` 核全部，`--pseudo before|after` 独立核伪元素。CSS 规则文本或宿主样式不能替代。
- style 零匹配失败；assert element 的 count 可以为 0，其他属性零匹配失败。几何、溢出或图片结果按任务给定预期断言。
- 要逐字比较元素文本，用 `assert element --property text --expect '== "  草稿  "'`。内层双引号是 JSON 字符串，保留首尾空格；变量值先用 `JSON.stringify` 或 `jq --arg` 编码，再将整个表达式作为一个参数传入。`assert text` 只检查包含。
- Console 默认检查本次 session；只核某次动作才用 `--scope action`。console.assert 失败计 error；未订阅、日志截断或 frame 归属未知时，no-error 不能证明无错误。

## iframe 与交互结果

frame 的文本、字段、可见性、样式、元素和 Console 检查显式带 `--frame`，不能拿外层 DOM 推断内层结果。定位规则见[交互](operations.md)。

接口成功、菜单展开或字段已填写都不能替代任务要求的最终页面结果。截图归组和时序见[报告](acceptance.md)。

页面端到端验收必须打开验收对象，使业务页面成为截图画面主体，并有该页面上的正式 UI 断言；无关页打接口的结果只能算接口验证。恢复/报错瞬时面板用触发动作的 --wait-text/--wait-timeout-ms 对齐，不用 sleep 抢时机。
