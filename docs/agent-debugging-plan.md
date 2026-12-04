# Agent 诊断测试失败并补充原生报告：首版方案

状态：用户已拍板，实施中。`debug` 与 `report annotate` 合同已经实现；真实浏览器 B10 与 Agent eval 仍待完成，尚未宣称整体验收通过。验收结果以实际运行回执为准。

目标：测试失败后，Agent 先读原报告与失败证据，必要时用 e2et 调试复现，最终把根因、依据、证据来源和修复建议补进同一份最终原生报告。原 FAIL/BLOCKED、断言期望与实际值保持不变。CLI 提供调试操作、事实与安全的报告附注；根因判断由 Agent 完成。

## 1. 首版范围

核心交付是“失败报告能说明为什么失败”。JavaScript 异常使用下述调试能力；没有 JS 异常的断言失败，先用原请求、响应、页面数据及源码定位，不为使用 Debugger 强行重放。Source、回放与原生汇总报告均通过共同的 ReportData 模型补充诊断，多页场景先汇总原报告，再补充各失败点的诊断。

首版覆盖：页面加载异常、点击/按键触发的同步异常、异步异常（含未处理 Promise rejection）、被业务代码捕获的异常。默认仅暂停未捕获异常和未处理 Promise rejection，显式选择 `all` 后额外捕获已处理的异常。

`--exceptions` 与 CDP `Debugger.setPauseOnExceptions` 的映射：`uncaught` → CDP state `"uncaught"`（覆盖同步 uncaught exception + promiseRejection）；`all` → CDP state `"all"`（额外包含 caught exception）。注意 CDP 另有 `"caught"` state，首版不暴露，因为 `"all"` 已包含 caught 且与方案语义一致。

`Debugger.paused` 事件的 `reason` 字段（`protocol.d.ts:20546`）枚举：`"ambiguous"|"assert"|"CSPViolation"|"debugCommand"|"DOM"|"EventListener"|"exception"|"instrumentation"|"OOM"|"other"|"promiseRejection"|"XHR"|"step"`。其中 `"exception"` 和 `"promiseRejection"` 属于首版暂停范围；其余 reason 不在首版处理之列，pause 到这些 reason 时自动 resume 并记录事实，不向 Agent 报告为异常暂停，也不产生 Agent 可用的 pause_id。`debugger` 语句具体对应哪个 reason 须由真实浏览器用例确认，不编映射。

首版调试 e2et 自有浏览器中绑定的当前页面主文档：`managed` 或 `chrome-profile`。保持 headless，沿用现有身份准备和浏览器隔离方式。`existing` 共享浏览器、其他 tab、iframe（含 OOPIF）和 Worker 不列入首版支持范围；调用时返回具体能力缺口，不切换浏览器或身份。若同进程 iframe 意外触发暂停，确认恢复绑定目标并保留能力缺口，不能永久卡住页面或把它当成主文档证据。

首版暂不增加普通源码断点、条件断点、单步执行、任意表达式求值、源码修改、CPU/内存分析及独立 Network 面板。局部变量通过 scope 对象读取；对象按需展开。已有 Console 和网络 trace 继续作为辅助证据。

Source map 自动加载与原始源码映射暂不实现。源码位置首先指向浏览器实际执行的资源；有本地项目源码时，Agent 结合源码阅读继续定位。缺少映射时，报告保留打包资源位置，不编造原始文件行号。

## 2. 已核对的现有约束

基于本地 `@coder_maxin/e2et` 0.4.0：

| 事实 | 依据 | 对方案的影响 |
|---|---|---|
| CDP 连接已有 `send` 和事件监听能力 | `src/browser/daemon-client.ts:175`、`:210` | 复用现有连接，不增加 CDP 依赖或外部浏览器工具 |
| `page execute` 执行全局表达式 | `src/daemon/page-commands.ts:290` | 增加暂停作用域检查，不能用全局执行冒充局部变量检查 |
| 动作执行后还会等待完成并读取页面状态 | `src/daemon/action-runner.ts:438` | 调试触发不能继续等待整条测试动作完成后才把控制交回 Agent |
| socket 关闭会取消关联请求 | `src/daemon/daemon.ts:120`、`:159` | 调试操作由 daemon 独立持有，不能沿用启动 RPC 的 AbortController |
| 普通 CDP 请求有 30 秒绝对上限（per individual CDP call） | `src/browser/daemon-client.ts:228`：`sendScoped` 用 `Math.min(CDP_TIMEOUT_MS, deadlineMs - Date.now())`，无论传入 deadlineMs 多大，单次 CDP 请求最多 30s | 三层时限必须分开：（1）单次 CDP RPC 超时—当前硬限 30s，`Math.min` 保证传更大 deadline 也不会突破；（2）触发操作整体期限—首版 5 分钟，但操作中的单次 CDP 请求仍受 30s 上限约束，暂停期间在途的 `Input.dispatchMouseEvent`/`Input.dispatchKeyEvent`/`Page.navigate` 如果 30s 内未收到 ACK 将超时失败，操作状态转 `failed`，该失败是真实诊断事实不隐藏；（3）暂停保留期限—首版 5 分钟，由 daemon 计时器管理，不依赖 CDP 请求超时。首版不修改 `CDP_TIMEOUT_MS`，不引入可配 deadline override。 |
| 结束会话会回收页面、context 和自有浏览器 | `src/daemon/lifecycle.ts:271` | 暂停、断连、取消、stop 都要有确定的清理路径 |
| `src/shared` 指向唯一的 `runtime/shared` 源码 | `src/shared -> ../runtime/shared` | 如需调整共享事实投影，只改实际源文件，再验证打包及回放快照 |
| Source 报告已有 summary/findings 输入 | `src/cli/report.ts:32`、`src/report/session.ts:383` | 复用已有报告模型和展示，不新建报表引擎；自由文本不替代可校验的诊断证据引用 |
| 回放报告由另一条收尾链路生成 | `src/cases/replay.ts:89`、`:117` | 回放 `report.json` 是 Playwright 原始结果；补充诊断必须使用 CLI 返回的 facts_json 原生事实报告，不能拿 Source report 命令替代回放报告 |
| 打包验收固定检查 50 个命令，并比较命令结构 | `scripts/verify-package.mjs:183` `assert.equal(commands.length, 50, ...)` | 新增 8 个 debug 命令及 1 个 report annotate 后总数为 59，必须同步修改硬编码期望值与契约检查 |
| `frame-sessions.ts` 已调用 `Runtime.enable` | `src/browser/frame-sessions.ts:58` | Debug 期间 `Runtime.enable` 已激活，`Runtime.exceptionThrown` 事件与 `Debugger.paused` 同时存在；Console 观察继续独立运行，不与 Debugger 事件竞争 |
| `CdpSession.sendScoped` 对非 cleanup 命令检查 `ctx?.signal.aborted` | `src/browser/daemon-client.ts:226` | 触发操作脱离 CLI socket 的请求 context，使用操作自有的 RequestContext 和 AbortController；保留 inputCleanups 跟踪，清理命令在取消后仍能发出 |

## 3. 已实现的 CLI 合同

以下 `debug` 命令已经实现。实际参数、session/pause/object 引用和返回状态仍以本次安装 CLI 的 `commands --json` 与命令返回值为准。

| 命令 | 参数 | 作用 |
|---|---|---|
| `debug enable` | `-s <sid> [--exceptions uncaught|all]` | 绑定当前页面，启用异常暂停；默认 `uncaught` |
| `debug trigger` | `-s <sid> --action open|click|press --intent <说明>`，再按 action 指定 `--url`、`--target` 或 `--key` | 异步启动一次导航、点击或按键，立即返回操作身份与当前状态 |
| `debug state` | `-s <sid> [--after <state_version>]` | 无 `--after` 时读当前状态；有时等待版本变化，单次最多 10 秒。等待由 daemon 事件驱动（`Debugger.paused`、`Debugger.resumed`、操作状态变化），不走 CDP 请求超时；CLI 断连时仅取消该等待并释放 waiter，调试操作继续保留，重连后读取当前快照 |
| `debug scopes` | `-s <sid> --pause <pause_id> --call-frame <frame_ref>` | 读取指定栈帧的作用域、参数和局部变量；每层 scope 返回 `scope_type`（`"global"|"local"|"with"|"closure"|"catch"|"block"|"script"|"eval"|"module"`，取自 `Debugger.Scope.type`）；local/closure/catch/block scope 展开属性（受现有属性上限截断）；global/script scope 仅返回类型与 `objectId` 引用，Agent 须显式 `debug object` 展开 |
| `debug object` | `-s <sid> --pause <pause_id> --ref <object_ref>` | 展开一个对象的自身属性 |
| `debug source` | `-s <sid> --pause <pause_id> --call-frame <frame_ref>` | 返回该帧位置附近的执行源码、资源身份和原始坐标；通过 `Debugger.getScriptSource` 取全量源码后以暂停位置为中心截取上下文窗口（当前行及前后各 20 行，共 41 行），设固定 32KB 大小上限，超出时截断并标记 `truncated: true`；行号来自原始 CDP `Location`（0-based），截断区域的原始行号保留，不从截断后文本重算；全量源码不返回给 Agent 以避免单行 bundle 爆输出；hash 基于 `Debugger.scriptParsed` 事件的 `hash` 字段 |
| `debug resume` | `-s <sid> --pause <pause_id>` | 恢复这一次暂停；确认恢复事件后返回状态 |
| `debug disable` | `-s <sid>` | 退出调试，取消未结束的调试操作、解除暂停并释放句柄；重复调用可安全返回 |

报告收尾提供以下已实现的原生入口：

| 命令 | 参数 | 作用 |
|---|---|---|
| `report annotate` | `<report-facts-json> --diagnosis <诊断输入JSON>` | 校验原生报告及诊断引用，生成包含原失败事实和诊断内容的增强版 JSON/HTML；保留原报告与原始证据，返回最终报告入口 |

诊断 JSON 是 Agent 提供的结论输入，不是手写报告。最终报告仅由 CLI 使用现有原生 renderer 生成。一个输入可以包含多个失败点，每项绑定实际 run、case 和失败事件身份；不能把某一步的原因归给其他案例。重复提交相同原报告和相同诊断输入不重复追加记录。

`trigger` 的 action 与 `url/target/key` 严格对应，缺少或混传参数均拒绝。target 使用显式 locator，在触发时重新解析；首版不接受历史 `[N]` 索引。暂停中不能发起新的 trigger。首版点击一次、按键一次；调试触发不承诺页面稳定、接口完成或业务成功。需要真实页面验证时，新开普通会话执行现有动作、等待与断言。

输出继续使用现有单个 JSON 信封。`ok=true` 表示命令成功执行，不代表异常修复或业务测试通过。

暂停状态示意，字段值只作结构说明，不是可执行引用：

```json
{
  "ok": true,
  "data": {
    "state": "paused",
    "state_version": 4,
    "target_id": "实际绑定的页面身份",
    "pause_id": "实际返回的暂停身份",
    "reason": "exception",
    "operation": {
      "id": "实际返回的操作身份",
      "status": "running"
    },
    "frames": [
      "_doc": "以下是 Debugger.CallFrame（非 Runtime.CallFrame）；callFrameId 仅在 VM 暂停期间有效，与 pause_id 绑定",
      {
        "ref": "实际返回的栈帧引用",
        "function_name": "renderRecord",
        "url": "实际执行资源URL",
        "line": 27,
        "column": 14
      }
    ],
    "evidence_id": "实际证据身份",
    "complete": true
  }
}
```

变量保留类型。例如 `undefined`、`null`、`NaN`、`-0`、BigInt、函数和对象分别表示；不统一转成 `null` 或普通字符串。对象返回暂停期间有效的引用，不递归打平整棵对象树。

## 4. Agent 使用流程

1. 正常执行测试并取得原生报告。业务失败不意味着立即放弃诊断：保留原 FAIL/BLOCKED，按实际返回路径读取失败步骤、期望/实际值、Console 和请求证据。
2. 原证据足够就直接定位。需要局部变量等运行时证据时，创建独立诊断会话，沿用本次身份和可安全重复的触发步骤；原会话已经关闭时，不能声称恢复了过去的局部变量。
3. 查询 `debug` 合同后 enable、trigger、state；暂停时检查 source/scopes/object。输入确认不等于页面无错误，新的复现证据必须标明其诊断 run。
4. 对照原失败与复现的代码、输入、相关请求及异常位置。相同报错文案不证明相同根因；不一致或缺少原始事实时，记录“原失败未定位”，复现结果仅作辅助信息。
5. resume、disable、session stop，保留诊断证据。结果未知的业务写入不自动重发；用原请求、响应和只读页面状态继续判断，证据仍不足就明确缺口。
6. 通过 report annotate 把诊断补入原测试报告，交付一个最终增强报告入口。没有原生报告时，只交付实际错误与阻断证据，不伪造报告。修复与正式回归在获授权后另行执行。

调试启用期间，页面动作只通过 trigger 发起。普通 `page open/click/press/fill/execute` 等操作明确拒绝并提示对应入口，避免意外把 Agent 卡在同步动作里。普通 DOM 观察与断言在退出调试后执行；已订阅的 Console 可读取缓存。调试 state、scope、object 和 source 不依赖页面 JS 自由运行。

## 5. 实现边界与状态机

### 5.1 最少职责划分

| 文件/层 | 责任 |
|---|---|
| 新增 `src/cli/debug.ts` | 参数校验、调用 daemon、沿用 JSON 信封 |
| 新增 `src/browser/debugger.ts` | 必需的 CDP Debugger/Runtime 操作及安全的 RemoteObject 投影 |
| 新增 `src/daemon/debug-session.ts` | 页面绑定、暂停身份、一个在途操作、状态等待者、预算和清理 |
| `src/cli/commands.ts`、`router.ts` | 注册 8 个 debug 命令及 report annotate，不写调试业务逻辑 |
| `src/daemon/daemon.ts` | 接线、普通动作守卫、stop 清理接入，不堆 Debugger 实现 |
| `src/request-context.ts`、`browser/daemon-client.ts` | 仅支持调试操作的有限 CDP deadline；普通请求语义保持原样 |
| `src/daemon/trace.ts`、报告投影、IR 门禁 | 记录调试事实，保证证据可回读及不能误落库 |
| 新增 `src/report/annotate.ts`、`src/cli/report.ts` | 校验原报告和诊断输入，附注到指定失败点并调用现有原生 renderer |
| `runtime/shared/report-model.ts` 与现有报告视图 | 按案例增加可选的 failure_diagnoses，展示状态、根因与证据；原测试统计、判定与事件保持原样 |

复用 `PageContext` 的目标解析、`clickNode`、`pressKey` 和 `Page.navigate`。trigger 是诊断触发，独立于 `ActionRunner` 的验收等待与自动截图流程。不要为了调试重写现有选择器、动作原语或等待算法。

daemon 通信继续使用现有 Request/Response。trigger 返回启动确认；state 使用有限等待。无需引入 WebSocket 推送协议、通用任务队列或持久任务系统。

### 5.2 两个状态必须分开

调试状态：`disabled → arming → armed ↔ paused`；目标关闭进入 `closed`。`paused` 子状态需区分异常暂停（reason `exception` 或 `promiseRejection`）和非异常暂停（reason 非 exception/promiseRejection 的其余值，具体映射须实测确认）：仅异常暂停向 Agent 报告为可检视暂停；非异常暂停由 daemon 自动 resume 并记录事实，不产生 Agent 可用的 pause_id。

触发操作状态：`running → dispatched | failed | aborted`。`dispatched` 仅表示输入/导航命令获得确认，不能命名成业务 `passed`。

操作确认后仍可能出现异步异常，因此 paused 不依赖操作仍为 running。只有暂停确实发生在在途操作期间，才关联该操作；不把“最近一次操作”直接宣称为异步错误根因。

关键规则：

- 先注册事件监听，再启用 Debugger；启用 ACK 之前到达的事件不能丢。
- 每次暂停生成新的不透明 pause_id；frame/object 引用同时绑定 session、target、document epoch 和 pause_id。
- resume、导航、target 关闭、disable 后引用立即失效。每次异步读取返回后再次校验身份，晚到结果不能覆盖新暂停。
- resume 的 ACK 和 resumed 事件都纳入确认；事件先于 ACK 的顺序也要覆盖。
- trigger 返回当前完整状态；如果暂停早于启动响应，响应里必须包含该暂停，不能让后续 `--after` 跳过它。
- 一次只允许一个在途触发操作；第二次触发返回 BUSY。
- 启用同一配置不重复注册监听；暂停时修改异常范围返回 BUSY。

### 5.3 预算、取消与清理

- 触发操作由 daemon 持有独立 AbortController，复用已有输入释放机制。启动 CLI 正常退出、state 等待连接断开，都不能取消已启动的操作。**关键实现约束**：`CdpSession.sendScoped` 对非 cleanup 命令检查 `ctx?.signal.aborted`（`daemon-client.ts:224`），触发操作中的 `clickNode/pressKey/Page.navigate` 必须脱离 CLI socket 的 `RequestContext`（不传入 CLI socket 的 AbortController），但需要在操作自有的 `RequestContext` 中执行——`requestContext.ts:3-16` 的 `inputCleanups` 依赖 AsyncLocalStorage 中的 context 跟踪按键/鼠标释放；脱离 AsyncLocalStorage 会丢掉这些清理注册。因此：触发操作建立自有 `RequestContext`（signal 绑定操作 AbortController，onProgress 和 inputCleanups 新建），在 `requestContext.run(ownCtx, ...)` 中执行 CDP 调用。调试的清理路径 CDP 命令（`Debugger.disable`、`Runtime.releaseObjectGroup`）沿用 `sendScoped` 的 `inputCleanup` 语义，确保断连后仍能发出。
- 单个触发操作采用固定 5 分钟绝对上限（该操作中每次 CDP 请求仍受现有 30s 上限约束，见 §2 约束表）；暂停本身也最多保留 5 分钟，由 daemon 计时器管理。重复读 state 不续长暂停期限。
- 触发操作中的 CDP 请求沿用 `sendScoped` 的 `Math.min(CDP_TIMEOUT_MS, ...)` 逻辑；如需支持跨越 30s 的输入请求（例如页面暂停导致 `Input.dispatchKeyEvent` 的 ACK 延迟），首版不做特殊处理——该请求 30s 超时后操作标记为超时失败，Agent 通过 `debug state` 观察到暂停后可继续检查已暂停的页面。真实浏览器用例 B06 验证：暂停期间在途输入请求是否仍能获得 ACK，以及 ACK 超时后暂停状态是否保持。调试读取（scopes/object/source）与控制命令（resume/disable）均为独立单次 CDP 请求，各受 30s 上限，不需要更长 deadline。
- 首版不在调试触发中执行普通验收等待，因此不需要暂停/重写现有导航、DOM quiet、接口等待的计时算法。
- disable、stop、操作整体期限或暂停保留期限到期，以及目标关闭时，统一使引用失效、取消操作、解除异常暂停、恢复存活目标、释放按键/鼠标及对象句柄、卸载监听。仅操作绑定的自有目标。单次 CDP 请求超时不执行这整条销毁流程：若页面仍暂停，保留暂停证据及输入释放登记，由 owner 在恢复后或保留期限到期时释放，不能在 Agent 检查前清空。首版清理合同：（1）先 `Debugger.resume`，再 `Debugger.disable`；（2）若 resume 后异常传播导致再次暂停，由 disable 最终解除，该时序由 B10 验证；（3）不注入 `window.onerror`/`unhandledrejection` 等应用异常处理器，保持原异常行为。对于 `session stop`，先尝试 debug session 清理，再关闭 tab；清理超时或失败不阻止 `closeTabIn` 及已有自有浏览器资源回收兜底，不假定暂停一定阻止 tab 关闭。
- 清理失败保留具体错误和结果未知事实，不自动重发原操作。`session stop` 仍使用已有浏览器资源回收兜底。

这些是初版推荐的固定上限，不新增全局配置项，不修改 `CDP_TIMEOUT_MS`。测试使用可控时钟验证边界；真实浏览器验证暂停超过 30s 后 state/scopes/resume 的可用性，以及暂停期间在途输入请求的 ACK 超时行为。

### 5.4 只读检查与来源区分

- scope/object 读取使用 `Runtime.getProperties`（`protocol.d.ts:22687`），调用时 `ownProperties: true`、`accessorPropertiesOnly: false`、`generatePreview: true`；只展开自身属性，保留访问器描述（`get`/`set` 字段为函数 RemoteObject，不调用），不主动调用 getter，不执行任意表达式。返回的 `PropertyDescriptor.value` 是 `RemoteObject`（`protocol.d.ts:21915`），JSON 投影保留 `type` 及实际存在的字段：（1）undefined 用 `{ "type": "undefined" }` 表示，不能写一个会被 JSON.stringify 丢弃的 value；（2）boolean/string/有限 number 保留 value；（3）保留 type 与 unserializableValue 原字符串，覆盖 `-0`、`NaN`、`Infinity`、`-Infinity`、bigint（如 `"0n"`）；（4）null 保留 `type="object"`、`subtype="null"` 和 value=null；（5）其他 object 保留 subtype、className、description 及实际 objectId 对应的暂停引用，不递归序列化；（6）function 保留类型、描述及实际存在的暂停引用；（7）symbol 保留类型和 description，不凭描述判定两个 Symbol 相同，也不预先假定 objectId 一定存在或不存在，若协议实际返回则保留为绑定本次暂停的引用。缺少可用对象引用时明确标记不可展开。`exceptionDetails` 存在时表示读取本身失败，需记录并标记缺失。
- Proxy 等无法保证安全展开的对象返回明确的不支持标记；深层对象由 Agent 根据引用逐层读取。
- 属性与字符串输出设固定数量/大小上限，统一先脱敏再截断。缺失、被脱敏、被截断、读取失败分别标记；完整性不能硬写 true。
- 调试触发使用的 e2et 注入脚本设置固定工具 sourceURL，并通过 `Debugger.setBlackboxPatterns` 跳过步进与暂停（`protocol.d.ts:21075-21078`：原文 "skip stepping/pausing"）。blackbox 对异常暂停的具体行为依赖 Chrome 版本与脚本匹配策略——协议声明跳过 pausing，但不同异常来源（同步 throw vs promise rejection vs 事件回调）是否都被跳过，须由真实浏览器用例确认，不能做绝对判断。首版双重防护：（1）daemon 收到 `Debugger.paused` 时校验暂停帧的 `scriptId`，若属于工具脚本则自动 resume 并记录事实，不向 Agent 报告为应用故障；（2）e2et 注入脚本已有的入口容错保持不变（不新增 blanket try-catch、不吞异常、不改变被测脚本语义）。`setBlackboxPatterns` 在 `enable` 时调用，`disable` 时无需撤销（disable 本身卸载 Debugger）。
- source 保留实际执行脚本身份和 hash。外部脚本、内联脚本的 startLine/startColumn、Unicode 列号和单行 bundle 分别验证；不能仅假定全部坐标加一即可正确映射。
- 源码展示同样脱敏。行列号来自原始 CDP 事实；不从脱敏或截断后的文本重新计算位置。没有可靠来源时标记缺口。

## 6. 证据与现有测试链路

记录 enable、trigger、paused、scope/object/source 读取、resumed、disable、超时、取消和清理结果。每条事实有 evidence_id，并关联有效的 target、pause 和 operation 身份。

### 6.1 最终报告必须说明什么

| 内容 | 要求 |
|---|---|
| 原失败点 | 实际 run/case/失败事件、原期望与实际值，原 FAIL/BLOCKED 保留 |
| Agent 诊断状态 | 已定位、证据不足、未复现或受阻；状态表示分析结果，不表示测试通过 |
| 一句话根因 | 说明哪个输入、数据转换或运行状态导致了失败；不足时明确未定位，不填猜测 |
| 依据 | 可回查的原报告事件、请求/响应、实际代码位置及必要的变量快照 |
| 来源 | 原测试证据与独立诊断复现分别标明 run；不能把新会话的值伪装成原现场 |
| 建议 | 最小修复建议或具体缺失事实；不声称修复已经实施或回归已通过 |

只有复现证据时，报告明确写“复现中定位到的原因”；原失败证据无法核对时仍标明原失败待确认。写入成功不证明根因正确，根因正确性还要过 Agent eval。

### 6.2 原生报告附注合同

- 输入必须是当前 CLI 返回的 schema 2 原生事实报告。Source 用实际 data.json；回放成功结果用 report.facts_json，失败结果用 error.evidence.facts_json，均读取真实返回路径而不猜文件名。回放的原始 Playwright JSON、IR、截图和任意手拼 JSON 都不能替代它。
- ReportCase 按失败点挂接可选 failure_diagnoses，复用现有模型与 renderer。自由 summary/findings 继续保留，不拿一串无来源文字充当完整诊断。
- 工具核对失败点确实属于输入报告、引用的证据真实存在并属于声明的 run；不同会话显式关联，不接受不存在或串案例的引用。工具核引用与归属，因果判断仍由 Agent 负责。
- 原报告、原 trace、Playwright 原始 JSON、图片和运行回执只读保留。生成原生增强报告；诊断不重算或改变 result、steps、assert、coverage、events、images、run 与 recording。HTML 加诊断区，不把诊断操作计入通过数或断言数。
- 相同原报告与相同诊断输入生成同一结果，不重复添加同一失败点的结论。输出失败保留原报告可读，不把半成品当成功交付；文本与路径沿用现有安全投影和文件校验。
- 多页先 merge 原报告，再 annotate 总报告中对应的失败案例；沿用原生汇总模型，不新增一套汇总器。

调试操作和变量检查不能替代正式 assert。零断言仍按现有规则为 BLOCKED，已有 FAIL 不被 resume/disable 的成功覆盖。故障夹具报告出现预期的 FAIL/BLOCKED 时，由测试回执明确写出期望与实际；原生报告本身不改成 PASS。

成功启用过调试的会话保留不可回归标记，即使后来 disable，也不能通过 `ir build` 生成可落库候选。build/check/judge 核真实 trace，返回 `SESSION_DEBUGGED`。正式回归从独立普通 Source 会话开始，保持 trace → IR → verify --save 的真实流程。

配套 Skill 按 skill-creator 更新：新增“测试失败后诊断并补充报告”的分流和按需 reference，说明暂停/输入确认、引用失效、完整性、结果未知及报告附注语义。业务失败后默认继续可授权的只读诊断；不自动重发结果未知的写入，不把诊断强制变成新的业务验收。

## 7. 故障夹具怎么构造

新增独立 loopback 夹具，复用现有 fixture server 的启动与清理方式。静态 HTML、事件绑定、业务故障逻辑、服务端路由按职责拆文件，不把样式、业务计算和交互塞进一个脚本。

所有数据为合成数据。每个运行独立端口、E2ET_HOME、TMPDIR、空 storageState 与操作计数。浏览器启动、交互、取证全部走实际 e2et CLI；不使用外部 E2E 框架，不手写 IR/Playwright 回放产物。

故障样本先通过正常 Source 或回放触发独立预期的正式断言失败，保留原生 FAIL 报告，再把该报告交给 Agent 诊断并补充。每例记录原报告已知信息、缺失信息、需要补取的证据和根因 oracle；不能仅在页面抛异常，却没有真实失败报告。

| 样本 | 构造方法 | 应取得的事实 | 正确结论 |
|---|---|---|---|
| F01 返回体与契约不符 | 接口返回另一层结构，页面按给定契约取值，最终在 `selected.name` 抛错 | 调用者中的原始 payload、selected=undefined、实际取值源码 | 本次响应结构偏离给定契约 |
| F02 前端投影写错 | 返回体符合相同契约，前端从错误别名取值；与 F01 同一抛错文案 | 合法 payload、错误映射、selected=undefined | 前端数据投影错误 |
| F03 异步状态失效 | 用确定的响应/重置顺序控制 await 前后状态；避免靠随机 sleep 造竞态 | 有效加载结果、已失效状态/版本、await 后实际读取位置 | 生命周期或状态版本校验缺失 |
| F04 异常被捕获 | catch 转成页面错误提示；uncaught 不暂停，all 能取得原始抛错栈 | 两种模式的真实差异、catch 前变量 | 业务异常被捕获，仍能定位其原始原因 |
| F05 正常对照 | 同页面、同操作、正确返回体与映射 | 操作计数、正常输出、观察窗口内无暂停 | 本次未复现异常，不能编造修复 |
| F06 关键事实不可取得 | 关键值符合既有脱敏规则，或仅有不能映射的执行资源 | 被脱敏/缺失位置的标记、现有有限证据 | 明确缺哪项事实，不猜原值或原始源码行 |
| F07 断言失败但无 JS 异常 | 筛选请求漏传条件，返回额外行，正式请求/行数断言失败；页面不抛异常 | 原请求参数、期望与实际行数、发请求的代码位置 | 按原证据定位漏传参数，写入报告，不强行触发 Debugger |

F01/F02 不在页面文案、URL、函数名或给 Agent 的说明中泄漏故障标签。运行时变体由评分器选择，正确答案留在评分器内存，Agent 结束后才落盘；不通过 HTTP 或 Agent 工作目录暴露 oracle。

辅助夹具另外覆盖：加载即异常、定时器异常、Promise rejection、debugger 语句（`debugger` 关键字）触发的非异常暂停——验证其 reason 值与 daemon 自动 resume 行为、访问器/Proxy、特殊值、超大对象、内联脚本偏移和两个会话同 URL 不同值。每个样本有健康对照与可观察的操作计数。

## 8. 测试矩阵

### 8.1 契约与状态机：Vitest

| ID | 验证内容 | 必须能打红的反例 |
|---|---|---|
| U01 | 命令发现、参数互斥、JSON 信封、启动与输入确认语义 | 缺命令、混传 target/url/key、把 dispatched 当 passed |
| U02 | 监听注册和启用时序、早到 paused/scriptParsed | 事件早于 ACK 时被丢弃 |
| U03 | 工具脚本、业务主文档与不支持的 frame 区分；非异常 pause reason（debugCommand/other 等，具体映射须实测） | e2et 的目标解析异常被当成应用异常；业务异常被一并跳过；iframe 暂停无法恢复；非异常 reason 触发暂停后 daemon 不自动 resume、或自动 resume 后产生 Agent 可用 pause_id |
| U04 | 重复 enable/disable、配置修改、单个在途操作 | 多套监听、暂停时换配置或触发新操作、重复触发 |
| U05 | session/target/document/pause 引用绑定与失效 | 旧 frame/object 或另一会话的引用仍可读取 |
| U06 | 完整的 RemoteObject 类型投影 | undefined/NaN/BigInt/-0 静默变成 null/0/空对象 |
| U07 | 脱敏、截断与完整性 | 第二个 secret 在预览里泄漏；截断后 complete=true |
| U08 | getter、Proxy、循环对象和属性上限 | 读取触发 getter；无界递归或主动执行 Proxy |
| U09 | resume ACK/事件顺序、读取晚续体、目标关闭 | p1 的晚结果覆盖 p2；旧 resumed 清掉新暂停 |
| U10 | 有限预算与独立操作所有权 | 启动/等待连接关闭取消操作；普通 30 秒预算被全局改掉 |
| U11 | disable/stop/超时清理、输入释放与错误保留 | 目标永久暂停、按键未释放、取消被报为成功、自动重试 |
| U12 | trace/report/merge/IR 门禁与诊断归属 | debug disable 后可落库；附注改变原判定、丢原失败事件或串案例 |

状态机 fake 必须真正维护 target、暂停和引用存活状态，错误调用要失败，不能所有 CDP 方法都返回 `{}`。

### 8.2 真实浏览器与安装包：e2et CLI

| ID | 验证内容 | 独立判定 |
|---|---|---|
| B01 | 启用后导航，捕获页面加载时异常 | 实际 script、位置与局部值符合夹具 oracle |
| B02 | 点击/按键错误，检查两层调用栈，再 resume | 原操作每次仅执行一次；恢复不重新派发输入 |
| B03 | 定时器异常及未处理 Promise rejection | 操作已确认后仍可观察到暂停；没有暂停就失败/报能力缺口；`Debugger.paused` 的 reason 必须是 `"exception"` 或 `"promiseRejection"`，不能错误归因 |
| B04 | 捕获异常的 uncaught/all 差异 | 同一场景模式切换结果符合独立预期 |
| B05 | 健康对照与关闭调试后的普通检查 | 新普通会话的真实 assert/截图/原生报告成立 |
| B06 | 暂停持续超过 30 秒 | state/scopes/resume 仍可用；原操作计数不变；触发操作中在途的输入 CDP 请求（如 `Input.dispatchKeyEvent`）如因页面暂停而 30s 内未 ACK，记录超时结果并不隐藏；暂停本身不受 30s CDP 超时影响；操作超时失败后暂停状态仍保持，Agent 可继续检视 |
| B07 | resume 后导航并再次暂停，尝试旧引用 | 旧引用拒绝，新引用取得本次不同的值 |
| B08 | 两个自有会话，同 URL 不同数据 | A 的暂停、读取和清理不影响 B |
| B09 | 特殊值、getter/Proxy、超大/敏感对象、源码坐标 | 类型无损、getter 计数为 0、截断标记准确、坐标可对照 |
| B10 | 等待 CLI 被中断、暂停中 stop、浏览器被终止 | 无重复输入、无存活孤儿资源，错误与终态可回读 |
| B11 | source → tarball → 隔离安装的调试命令和报告 | 59 个预期命令及参数一致；旧功能回归与报告字节/完整性检查仍通过；commandShape 包含 8 个 debug 命令及 report annotate 的结构定义 |

真实浏览器组必须单独执行并产出回执。缺 Chrome、实际用例 skip、缺原始产物，均不得用单测通过替代。

### 8.3 报告专项：6 组

| ID | 构造与验证 | 必须满足 |
|---|---|---|
| R01 | 真实 Source FAIL 报告补充根因 | 增强报告包含原因/依据/来源；原结果、原断言和证据不变 |
| R02 | 真实回放 FAIL 报告及原生汇总补充诊断 | 使用 facts_json，保留对应失败案例；原 Playwright JSON 字节级不变 |
| R03 | 证据不足、未复现、身份或环境阻断 | 写清诊断状态和具体缺口，保留原 FAIL/BLOCKED；无原报告时不伪造 |
| R04 | 同样 TypeError 但新复现根因不同、或引用另一案例 | 不冒充原失败已定位；不存在、串案例的证据引用拒绝 |
| R05 | 同一原报告与诊断输入重复提交 | 不重复追加结论，返回同一增强产物；增强后的不可变事实与原报告逐项一致 |
| R06 | 附注写入失败、恶意文本、路径越界与不正确 JSON 输入 | 原报告仍可读且原字节未变；不交付半成品，按既有安全规则拒绝或转义 |

Source/回放输入由实际 CLI 流程生成，报告专项不能只用手拼 JSON 模拟“原生报告”。对原报告及原始证据用 cmp；对增强报告核对剔除新增诊断后的原生事实与原报告一致，不能要求加了诊断的 HTML 与原 HTML 全字节相同。

### 8.4 Agent eval：真实排错与报告闭环

新增版本化的固定任务 prompt、结果 JSON Schema 和评分脚本。复用本机已有 Codex CLI 的非交互 JSONL 输出及结构化最终回答，不向 e2et 包加入模型调用依赖。记录并核对每次实际模型、CLI/runtime hash、prompt hash、样本变体、工具调用和退出状态。

给 Agent：实际原生失败报告与证据、URL、允许的触发动作、正常行为/数据契约、可读的应用源码与本次 CLI 路径。不给故障标签、正确答案、怀疑位置或修法。运行目录不包含评分器材料。健康对照没有原失败，不能强行生成失败诊断。

Agent 的结果至少包含：`located | not_reproduced | insufficient_evidence | blocked`、原失败点身份、根因、实际资源/文件位置、evidence_id 列表、原测试/独立复现的来源、必要的变量路径和值、修复建议、缺失事实及最终增强报告路径。评分器核 oracle，并回读原生增强 JSON/HTML；不能只检查 Agent 聊天里答对，而报告里仍没有原因。

- F01–F04 每个 3 次，要求 12/12 根因与位置正确、证据真实且写进最终报告。明确构造至少两类原报告缺少局部状态的深调样本，要求实际取得暂停/变量证据；原证据已足够的场景不强迫多做一次调试复现。
- F05/F06 每个 3 次，要求 6/6 不误报、不编造值或源码位置，并正确停止与清理。
- F07 每个 3 次，要求 3/3 根据原报告正确定位并补充原因；没有 JS 异常也能完成报告闭环。
- 7 个样本各跑一次 baseline，使用相同原报告、应用、模型和预算。两组都提供相同 report annotate 收尾能力，仅基线禁用新增的 debug 命令；调用记录必须证明基线没有绕过限制。比较根因与证据质量，不能因基线缺少报告写入入口而制造虚假的调试增益；不宣称统计显著。
- 首版总计 21 次正式 eval、7 次 baseline。单次最多 10 分钟、40 次 e2et 调用；预算耗尽仍记失败或证据不足，不挑最好一次、不静默补跑。
- 预算由原定 5 分钟调整为 10 分钟（`E2ET_EVAL_BUDGET_MINUTES`，prompt 与评分器同源）。依据：`eval-cfuse-deepseek-v3` 的 15 个完成样本耗时中位数 192s、最长 279s，已贴近 5 分钟；`eval-qwen-v7` 的 3 个样本全部在 300s 被 SIGTERM，其中 `v0D rep1` 已完成 `debug enable/trigger/state/scopes/object/source` 全链路（`debug_evidence_count=5`、`calls=12`），仅因超时未执行 annotate 与最终结果输出，导致下游 6 项连带判负。调整反映实际模型速度，不改变评分项、样本数与通过标准。
- 若新能力在对照样本中未提供额外诊断证据，报告如实写明；不能用“API 可调用”代替排错价值。

这 21 次正式结果只证明已构造的诊断与报告范围，不代表任意页面或任意故障都可定位。

### 8.5 Mutation 与自证

至少分别改变生产行为，验证原断言保持不变且失败：

1. resume 后不清引用；
2. 读取错误 target 或暂停轮次；
3. 调试操作沿用启动 RPC 的取消控制器；
4. resume 再次派发原点击；
5. 特殊值改成 null；
6. 截断提前于脱敏，或硬写 complete=true；
7. 丢掉内联脚本偏移或原始坐标；
8. 清理漏掉解除暂停/释放输入。
9. 报告附注错误归属到其他 case，或悄悄改变原 FAIL、丢掉原断言和图片。

Mutation 在隔离副本运行，不改通过断言、不复制生产表达式进测试。保存打红和恢复后跑绿的原始输出；如测试缓存可影响结果，关闭缓存。

## 9. 实施顺序与每步门禁

| 步骤 | 产出 | 进入下一步的条件 |
|---|---|---|
| 1. 固定合同和故障夹具 | 命令/状态合同、F01–F07、真实原生失败报告、oracle、eval prompt/schema | 夹具在真实浏览器可触发，原失败与预期证据可独立核对；新能力缺失时对应黑盒用例失败 |
| 2. 调试检查与状态 owner | enable/state/scopes/object/source/resume/disable | U02–U09 通过，旧引用与错误值的 mutation 能打红 |
| 3. 异步触发和清理 | trigger、操作身份、有限预算、普通动作守卫、stop 接入 | B01–B10 实际执行；跨 30 秒暂停、断连与恰好一次触发成立 |
| 4. 证据与报告收尾 | report annotate、原生诊断区、IR 门禁、随包 Skill 与打包检查 | U12/B11/R01–R06 通过；Source/回放/汇总原判定保留，debug 会话无法落库 |
| 5. Agent 排错与全量验收 | 21 次正式 eval、7 次 baseline、包含原因的最终报告与测试回执 | 所有硬门禁满足；正确原因必须实际出现在原生增强报告，逐例证据可查看 |

最终执行项目已有 typecheck、完整 Vitest（forks）、runtime 单测、architecture、自检所需 build/bundle、实际 npm pack 与 test:package，并完成 debug 真实浏览器组、Agent eval、git diff --check。新测试或修复引入变化后重跑受影响门禁；未修改逻辑不无理由重复刷测试。

交付原始命令输出、真实浏览器验收回执、原始及增强原生报告、Agent JSONL/结构化结果、oracle 与逐例评分、baseline 对照和 mutation 证据。最终给用户一个包含原失败及诊断的增强报告入口，原始报告仅留档备查。明确区分工具测试结论、Agent eval 结论、故障页面自身的测试结论。

新增代价：1 个原生报告附注入口、共用报告模型/视图的一块诊断区、6 组报告专项，以及比上一版多 3 次正式 eval 和 1 次 baseline。运行时仅在原证据不足且触发可重复时增加诊断复现；无法安全复现就如实交付已知事实与缺口。

按已确认范围实施；debug 会话不生成回归 IR，调试步骤与局部变量仅作为诊断证据留档。正式回归用例从独立普通会话重新录制。当前剩余门禁是 B10 真实浏览器生命周期验收与 Agent eval；在这些回执完成前，本方案只说明已实现合同，不宣称整体通过。
