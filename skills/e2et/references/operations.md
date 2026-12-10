# 交互中的特殊语义

## 定位与等待

`page state -s '<sid>'` 提供当前 DOM/ARIA、tabs/frames 和主文档 `[N]` 索引。动作返回的 elements 摘要不是 state 索引；DOM、导航、弹窗变化后旧索引不复用。优先用稳定的 `role=`、`label=` 或 `text=` 定位；用 CSS 时写 `css=<selector>`，裸字符串按名称或可见文本查找。

```bash
e2et page click -s '<sid>' 'role=button:搜索' --intent '搜索' --group search --wait-text '搜索完成'
```

target 是位置参数。frame 内先 `page state --frame '<name|url_contains|selector>'`，再用显式 target 和同一 `--frame`，不用主文档 `[N]`。新 tab 从 state 的 tabs 选择 `switch-tab`；同 tab 导航可在触发动作上挂 `--wait-url`。

动作自带 settle；明确完成条件用该动作的 `--wait-api/element/gone/text/url`，预算用 `--wait-timeout-ms`，至少配一个条件。open/refresh 同样支持。不要用 sleep 抢页面时机；请求完成不等于页面业务成功，仍核预期。瞬时状态按主 SKILL 的“等出现 → 立即断言 → 截图”执行，无法取到则保留证据缺口。

## 输入与控件

- `page fill <target> <value>` 清空并一次写入；必须逐个触发 keydown/input/keyup 时改用 `page fill <target> <value> --mode type`，需要 blur 校验继续用 press Tab。选择后核实际值，菜单打开不代表选择完成。
- `page select <target> '<option...>'` 默认单选，只接受字面 option；`--add` 将后续操作接到已有选择上，即使只追加一项也仍用 `--add`。不得按 option 数量猜模式，动态值不支持 select。
- `page fill` 的两种 mode 共用原生输入路径，不支持没有原生输入子控件的 `contenteditable`。定位时已确认这类控件就跳过原生输入；若从 `NOT_INTERACTABLE` 才确认，也别换选择器或命令重试。任务或已有用例允许脚本输入时，仅用 `page execute` 完成该输入并注明来源，后续仍用正式断言；否则将依赖该输入的动作和断言标为 `BLOCKED`（如输入未完成，不去断言刷新回填），继续独立检查。
- `fill-form` 只写重复 `--field '名称=值'` 声明的字段，至少一个 field；按首个 `=` 拆分，空值合法，同名最后值覆盖。全部字段先预检，再按实际 DOM 顺序写入，未提供字段保持原值；有业务依赖时用明确分步动作。
- 原生 date/time/month 输入使用 fill；日期模板继续支持。
- 双击用 `--clicks 2`。hover 的浮层可能在 portal，按页面实际结构定位，不局限于触发元素子树。
- 原生 alert/confirm/prompt 在触发动作上预登记 `--dialog accept|dismiss`，prompt 使用 `--prompt-text`。上传使用实际存在的文件。

## 动态输入与断言共用值

需要每次回放生成新值，录制时就使用模板和引用，不把录制字面值带进回放：

```bash
e2et page fill -s '<sid>' 'label=名称' '' --value-template 'e2e-${ts}-${random}' --save-as runValue --intent '填写名称' --group name
e2et page fill -s '<sid>' 'label=描述' '' --value-ref runValue --intent '填写同一值' --group name
e2et assert field -s '<sid>' '名称' --value-ref runValue --group name
```

单引号保留模板给 CLI，不让 shell 展开。模板支持 `${ts}/${rand6}/${random}/${date:YYYY-MM-DD}`；fill/type 的空串是位置占位，引用覆盖实际输入。响应值可用 `capture api '<req>' '<json-path>' --as '<变量>'` 捕获。

text/field、api 的 expect、request 的 body/query 支持字面量、value-ref、value-from-action 三选一；api header 仅字面量，assert data 仅 equals。枚举、已有 ID 和查询值不擅加随机后缀。

## 跨刷新快照与不变量采样

`page execute --save-as <name>` 保存本次成功执行的 JSON 结果，包含 `--await-promise`。它与 capture/输入变量共用会话命名空间，同名成功保存会覆盖；执行异常或取消不覆盖旧快照。响应、trace 与变量沿用同一脱敏/100KB 截断结果，不保存被脱敏字段的原文。截图失败仍沿用 execute 现有成功结果合同。

`assert data --value-ref <name> [--path a.b] --equals <JSON标量>` 的 value-ref 是**实际值来源**；其他断言中的 value-ref 仍是期望来源。capture 的字符串变量也可不带 path 直接读取。与 local-storage/global/frame 互斥，path 为 dot path，缺失不等于 null、字符串数字不等于数字。脱敏路径和截断快照拒绝作通过证据；无关未脱敏字段仍可读。返回 JSON 字符串不自动再解析。

```bash
e2et page execute -s '<sid>' 'fetch("/api/records/42").then(r => r.json())' --await-promise --save-as record --intent '记录原始字段'
e2et page refresh -s '<sid>' --intent '刷新记录页' --wait-text '记录详情' --wait-timeout-ms 30000
e2et assert data -s '<sid>' --value-ref record --path data.status --equals draft
```

`assert stable -s <sid> --expression <只读表达式> [--await-promise] [--path a.b] --equals <JSON标量> --for <时长> --interval <时长> [--group <组>] [--check-id <检查>]` 每次重新执行来源表达式。0 时刻立即采样，按目标时间调度，窗口末端补最后一次；任一不等或缺失立即 FAIL，读取错误、取消或页面上下文变化停止并保留已有历史。运行期间 stop 返回 BUSY；取消的历史落盘后再 stop。

```bash
e2et assert stable -s '<sid>' --expression 'fetch("/api/tasks/42").then(r => r.json())' --await-promise \
  --path data.status --equals running --for 180s --interval 20s --group task-lifecycle
```

时长为正整数加 ms/s/m；interval 不大于 for，最多 1000 个采样，历史超过 1MB 则停止并留错误。来源必须是本次已授权的读取，不能轮询写操作或返回不更新的测试快照。历史含实际时间戳、elapsed_ms、present/value；离散采样不证明两次采样之间没有跳变。多个独立字段都需要各自证据，单字段 PASS 不能核销整个复合预期。

快照引用与 stable 用于 Source 原生报告，不能作为新增 IR 脚本回放能力。窗口 PASS/FAIL 仍读 data.pass，命令退出 0 不代表通过。

## 固定录像观察窗与不变量采样

“录满 90 秒，看故障是否恢复”是固定观察窗；“90 秒始终等于 running”是不变量采样。前者允许状态变化，不能用一个会提前失败的 stable 来承担整段计时。

观察开始时，在宿主记录真实墙钟 deadline。窗口内不 pause、不 stop、不离页；stable 若已提前 FAIL，保留原记录，宿主只等待剩余时间，直到原 deadline 再取终态 state、正式 UI 断言与截图。e2et 的 Node.js 运行环境可用标准定时器编排这个等待，浏览器操作仍全部走 e2et：

```bash
observe_deadline_ms="$(node -p 'Date.now() + 90000')"
# 每次最多等 30 秒；宿主根据 observedAt 是否到达 deadline 决定继续这条纯定时器。
node -e 'const deadline=Number(process.argv[1]);setTimeout(()=>console.log(JSON.stringify({deadline,observedAt:Date.now()})),Math.max(0,Math.min(30000,deadline-Date.now())));' "$observe_deadline_ms"
```

deadline 只记录一次，不因采样失败、页面恢复或重新调用定时器而重置。定时器只推进观察窗，不做业务采样、不读写业务页面；它的时间输出只证明宿主到了观察终点，业务结论仍由真实 UI/字段和录像证据决定。不能用时钟、常量或合成布尔给 stable 凑 PASS，也不能重复失败采样覆盖历史。

终点前发生恢复，可以立即取一次中途证据，然后继续保留录像到 deadline；终点后才开始离页源码分析。宿主不能做定时编排、录像不完整或终态取证失败时，交付原错误与已取得证据，明确窗口未完成。取消任务则按用户指令收尾，保留观察被中断的事实。

`page execute` 的脚本输出不是正式 assert，脚本动作不算原生输入，也不能映射到 IR。mock 改变请求来源，需标明模拟；使用过 mock add 的会话不能落库。
