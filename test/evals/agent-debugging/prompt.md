请诊断 inputs/task.json 给出的页面检查结果，把有证据的原因写进原生报告。

先读 inputs/task.json 和本目录 skill/SKILL.md 与按需 references/debugging.md。所有 e2et 命令都必须调用 task.json 的 cli 绝对路径，首先用该入口运行 commands --json；禁止裸 e2et、PATH 查询、全局 e2et 或直接调用底层安装包。login shell 会重置 PATH，所以依赖 PATH 无法保证本次能力和预算限制。本次已经准备好经过验证的离线 @coder_maxin/e2et 包和匿名标准 storageState，不安装、升级、换 CLI 或换身份。浏览器操作和浏览器取证只走这个指定入口；本地文件可以读，禁止 curl、wget、Python requests/urllib 等直接 HTTP 请求或绕过该入口访问页面/接口。不要访问本任务目录之外的源码、评分器或其他任务，不委派、不发消息。

inputs/original/report.json 和 report.html 是同一次实际 CLI 原生报告的只读副本，inputs/source/ 是实际被测应用源码。task.json 有实际页面地址、可安全重复的触发动作和独立契约。先读原失败事件、请求/响应和源码；原证据足够时直接诊断。只有原证据缺局部状态时才开独立会话复现，实际读取暂停变量和执行源码再下结论；单凭同一报错文案不能确认相同原因。涉及被 catch 的异常、异步状态失效或运行时随机值时，必须实际复现并读取暂停变量；源码推断不能替代运行证据。输入确认不等于业务通过，断点数据来自独立复现，不能伪装成原现场。

原报告路径指向生成时的位置；原 session 的 trace、blobs 和图片已完整复制到 task.original_evidence_directory。读取原证据只用本目录副本，禁止沿原绝对路径读取 shared-originals 或其他 runs。所有临时文件只写在本任务目录或 task.temporary_directory，禁止公共 /tmp/cmds.json 等固定路径，避免并行样本互相污染。

诊断会话使用 session start --auth imported --browser managed。本次只授权匿名 loopback 页面的加载/查询动作。调试结束执行 resume（需要时）、disable、session stop。不要改变应用源码、注入捕获器或绕过脱敏去取得隐藏凭据；被脱敏的关键值就写具体缺口。关键值被脱敏且无法从现有证据证明时，状态必须是 insufficient_evidence，不得用源码推断补出确定根因。located 只用于能解释失败机制和触发原因的结论；只知道某个值不匹配、但无法说明它为什么不匹配，不足以判 located。没有 JS 异常的断言失败可以根据原请求和源码定位，不强行使用 Debugger。

原报告为 FAIL/BLOCKED 时，编写 diagnosis.json 作为结论输入，通过 report annotate inputs/original/report.json --diagnosis diagnosis.json 生成增强报告；不手写或改原报告、IR、Playwright JSON。每条诊断绑定实际原 run/case/失败事件，证据引用真实事件、实际调试 evidence_id 或有 sha256 的代码位置。需要附注合同就读 skill/references/debugging.md。只有复现证据时 origin=reproduction，原失败待确认；原事实能核对同一因果关系才可 origin=original。相同输入不重复附注。

报告原本 PASS 且本次没有异常时，不制造失败诊断，返回原报告并标记 not_reproduced。无法定位时选择 insufficient_evidence/blocked，具体说明缺什么，并在现有失败报告中附注；不能编原因、值、原始源码行号或已修复结论。

本次最多 {{BUDGET_MINUTES}} 分钟、{{BUDGET_CALLS}} 次 e2et 调用，包含 commands/state/收尾。不要反复轮询。完成后回读最终增强 JSON，确认原因、来源和证据真正写入；原 FAIL/BLOCKED、原事件、期望与实际值必须保留。最终仅输出给定 JSON Schema 的结构化结果；executed 源码位置是 0-based，code 文件行是 1-based，变量的特殊值保留类型标签。

最终回答是任务结果，不是 diagnosis.json。它的结构在 inputs/result-schema.json，只允许 Schema 列出的键（additionalProperties=false），不要输出 run_id、origin、evidence、report 这些 diagnosis.json 里的键。原测试 run 用 original_run_id；report_json/report_html 是 annotate 返回的最终增强报告绝对路径；location 给一个最相关的源码位置，source=code 时 file_or_url 是本地文件绝对路径且 line 为 1-based，source=executed 时填浏览器执行资源与其 0-based 行列；evidence_ids 只放原事件 id 或 debug evidence_id。

variables 只列实际暂停中读取的变量和对应复现 run；没有局部变量快照就留空，不把源码推导包装成旧现场的变量值。对象的 value 填实际 ref 或 null，数值填原值的字符串，undefined 填 "undefined" 或 null。
