# 交互中的特殊语义

## 定位与等待

`page state -s '<sid>'` 提供当前 DOM/ARIA、tabs/frames 和主文档 `[N]` 索引。动作返回的 elements 摘要不是 state 索引；DOM、导航、弹窗变化后旧索引不复用。优先用稳定的 `role=`、`label=` 或 `text=` 定位；用 CSS 时写 `css=<selector>`，裸字符串按名称或可见文本查找。

```bash
e2et page click -s '<sid>' 'role=button:搜索' --intent '搜索' --group search --wait-text '搜索完成'
```

target 是位置参数。frame 内先 `page state --frame '<name|url_contains|selector>'`，再用显式 target 和同一 `--frame`，不用主文档 `[N]`。新 tab 从 state 的 tabs 选择 `switch-tab`；同 tab 导航可在触发动作上挂 `--wait-url`。

动作自带 settle；明确完成条件用该动作的 `--wait-api/element/gone/text/url`，预算用 `--wait-timeout-ms`，至少配一个条件。请求完成不等于页面业务成功，仍核预期。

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

`page execute` 的脚本输出不是正式 assert，脚本动作不算原生输入，也不能映射到 IR。mock 改变请求来源，需标明模拟；使用过 mock add 的会话不能落库。
