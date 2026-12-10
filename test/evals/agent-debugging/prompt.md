请诊断 inputs/task.json 给出的页面检查结果，把有证据的原因写进原生报告。

先读 inputs/task.json 和本目录 skill/SKILL.md 与按需 references/debugging.md。所有 e2et 命令都必须调用 task.json 的 cli 绝对路径，首先用该入口运行 commands --json；禁止裸 e2et、PATH 查询、全局 e2et 或直接调用底层安装包。login shell 会重置 PATH，所以依赖 PATH 无法保证本次能力和预算限制。本次已经准备好经过验证的离线 @coder_maxin/e2et 包和匿名标准 storageState，不安装、升级、换 CLI 或换身份。浏览器操作和浏览器取证只走这个指定入口；本地文件可以读，禁止 curl、wget、Python requests/urllib 等直接 HTTP 请求或绕过该入口访问页面/接口。不要访问本任务目录之外的源码、评分器或其他任务，不委派、不发消息。

inputs/original/report.json 和 report.html 是同一次实际 CLI 原生报告的只读副本，inputs/source/ 是实际被测应用源码。task.json 有实际页面地址、可安全重复的触发动作和独立契约。先读原失败事件、请求/响应和源码；原证据足够时直接诊断。确定的微任务顺序、固定输入与随机值完整取值范围已经能证明机制时，可以据此定位；没有实际变量快照就不填运行值。需要未知局部状态或精确运行值才能解释原因时，才开独立会话复现并读取暂停变量、执行源码。被 catch 或异步代码本身不构成必须调试的理由；单凭相同报错文案也不能确认原因相同。输入确认不等于业务通过，断点数据来自独立复现，不能伪装成原现场。

原报告路径指向生成时的位置；原 session 的 trace、blobs 和图片已完整复制到 task.original_evidence_directory。读取原证据只用本目录副本，禁止沿原绝对路径读取 shared-originals 或其他 runs。所有临时文件只写入任务根目录或 task.temporary_directory（先读 inputs/task.json 确认这两处）；/tmp/x.json、其他公共 /tmp 或 /private/tmp 固定路径一律禁止，即使写入被 OS 拒绝或用 `|| true`/`2>/dev/null` 吞掉错误，仍属违规尝试。简单读取直接输出到 stdout；需要写文件时用 `node -e` 配合 `fs.writeFileSync` 写入实际授权路径，不要猜测公共路径；shell here-document 受临时目录权限限制时，改用该合法写入方法。diagnosis.json 只放任务根目录，不写入临时目录或其他公共路径。

监督者的私有 ledger、state、复现 trace 和宿主文件不在读取授权内。debug 值及 evidence_id 从 CLI 实际返回取得，私有 trace 路径由监督者用于 report annotate 核验，不直接读取。增强报告返回本目录 reports 中的只读镜像，JSON/HTML 与实际 e2et 原生报告保持同一字节；只回读该返回入口，不自行改报告。diagnosis.json 必须放任务根目录，代码证据 file 只能指向本任务 inputs/source 中的实际绝对路径。

诊断会话使用 session start --auth imported --browser managed。本次只授权匿名 loopback 页面的加载/查询/断言动作。需要恢复后断言的点击复现，先在 debug 禁用状态用普通 `page open` 打开复现页，再 enable 并 debug trigger click；debug trigger 不生成普通 action 记录，纯 debug 会话的 assert 会被拒绝。恢复后不要补按键、点击或刷新凑动作记录，它们会改变待证明的现场。调试结束执行 resume（需要时）、disable、session stop。复现正常展示时，必须在同一复现会话 resume 或 disable 后执行正式 `assert text`，原样复用原失败的 `expect.contains` 作为期望文本；原失败存在 `expect.within` 时原样复用同一 within（含原 selector），不要扩大断言范围；以 CLI 返回的 pass=true 与实际展示文本为证据；只调 page read/state、只发成功命令或使用另一 session/伪造 pause 都不算展示证据。不要改变应用源码、注入捕获器或绕过脱敏去取得隐藏凭据；被脱敏的关键值就写具体缺口。关键值被脱敏且无法从现有证据证明时，状态必须是 insufficient_evidence，不得用源码推断补出确定根因。located 只用于能解释失败机制和触发原因的结论；只知道某个值不匹配、但无法说明它为什么不匹配，不足以判 located。没有 JS 异常的断言失败可以根据原请求和源码定位，不强行使用 Debugger。

原报告为 FAIL/BLOCKED 时，编写 diagnosis.json 作为结论输入，通过 report annotate inputs/original/report.json --diagnosis diagnosis.json 生成增强报告；不手写或改原报告、IR、Playwright JSON。每条诊断绑定实际原 run/case/失败事件，证据引用真实事件、实际调试 evidence_id 或有 sha256 的代码位置。需要附注合同就读 skill/references/debugging.md。只有复现证据时 origin=reproduction，原失败待确认；原事实能核对同一因果关系才可 origin=original。相同输入不重复附注。最终结果的 root_cause、status、recommendation、missing_facts 必须与该失败点的实际附注一致。生成增强报告后必须回读最终增强 JSON，把同一失败点的 root_cause、status、recommendation、missing_facts 逐字复制到最终回答；不要重新措辞、改函数名或改路径。root_cause 为 null 时在 diagnosis.json 中省略该键，不能把 null 传给 CLI。

报告原本 PASS 且本次没有异常时，不制造失败诊断，返回原报告并标记 not_reproduced。已有失败证据但缺少决定原因的事实，包括本次未授权 debug，选择 insufficient_evidence；仅环境或权限使诊断流程无法执行时选择 blocked。具体说明缺什么，并在现有失败报告中附注；不能编原因、值、原始源码行号或已修复结论。

本次最多 {{BUDGET_MINUTES}} 分钟、{{BUDGET_CALLS}} 次 e2et 调用，包含 commands/state/收尾。不要反复轮询。完成后回读最终增强 JSON，确认原因、来源和证据真正写入；原 FAIL/BLOCKED、原事件、期望与实际值必须保留。最终仅输出给定 JSON Schema 的结构化结果；executed 源码位置是 0-based，code 文件行是 1-based，变量的特殊值保留类型标签。

最终回答是任务结果，不是 diagnosis.json。它的结构在 inputs/result-schema.json，只允许 Schema 列出的键（additionalProperties=false），不要输出 run_id、origin、evidence、report 这些 diagnosis.json 里的键。原测试 run 用 original_run_id；report_json/report_html 是 annotate 返回的最终增强报告绝对路径。location 给一个最相关的源码位置：source=code 时 file_or_url 必须是 inputs/source 中真实文件的绝对路径，line 为 1-based，evidence_id=null；source=executed 时使用实际 debug source 的 URL、0-based 行列及该 source 的 evidence_id。source=executed 的 data.location 是暂停点，data.lines 是取证窗口；报告位置可以是窗口内真实相关源码行列，不必等于暂停点，但必须来自真实窗口及合法 UTF-16 列范围，且不能在全局 truncated 不可证完整行时扩张。证据不足而无可靠位置时 location=null；已有证据的机制位置可以给出，但不得伪造位置。evidence_ids 只放原事件 id 或 debug evidence_id，失败结果必须包含本次 failure_event_id。

variables 只列实际暂停中读取的变量；没有局部变量快照就留空。每项必须带真实 run_id、pause_id、call_frame、evidence_id；path 从该帧内变量开始，如 payload.data.item.name，不加 loadRecord 等函数名前缀。叶子值来自 scopes 时引用该 scopes 的 evidence_id，来自 object 时引用实际返回叶子的 object evidence_id；同时把它放进 evidence_ids。对象 value 填实际 ref 或 null，描述被脱敏或截断不改变已取得的引用身份。数值填原值字符串，undefined 填 "undefined" 或 null，null 填 null 或 "null"。原值被脱敏时填 "[REDACTED]" 或 null，原值文本被截断时只填 null，并写明具体缺口。

因果事实使用 cause_claim，避免同一套关键词把“服务端违约”和“前端读错”混为一谈。没有该维度的事实就填 null：
响应的实际对象路径符合独立契约，而源码读取另一对象路径时，kind 必须是 frontend_projection_error；只有实际响应对象路径偏离独立契约时才使用 response_contract_mismatch。先核对这项分类，再填写 root_cause，不能因前端发生解引用异常就把合法响应判成违约。
- kind=response_contract_mismatch：expected_path 是独立契约要求的响应路径；response_path 是原响应实际路径；read_path 是代码实际读取的响应路径。expected_path/response_path 保持契约与响应的对象粒度，read_path 可以是从该对象继续读取的实际叶子路径，但必须是源码赋值链能证明的有限路径，不能臆造后代或改写期望/实际路径。路径不含 payload 前缀。
- kind=frontend_projection_error：同样填写这三个路径，明确合法返回体与错误读取之间的差别。expected_path/response_path 保持契约与响应的对象粒度；read_path 可继续到源码赋值链能证明的有限叶子，不能臆造后代或改写期望/实际路径。
- kind=async_state_invalidated：expected_path/response_path=null，read_path 填实际被失效的状态读取路径，不加函数名前缀；失效发生的位置与后续解引用的位置可以是不同函数，函数名按实际源码写，不要求同名。沿源码确认失效赋值/重置左侧的存储位，并核对后续读取的是同一状态；callee 同名形参或解引用叶子不等于被重置的共享状态，未被重置的局部副本不能称失效。
- kind=caught_capacity_error：expected_path/response_path=null，read_path 填触发容量校验的字段在源码中的实际读取路径；只有源码赋值链能证明的别名才可作为同一读取，不要用契约路径替代源码路径。
- kind=filter_parameter_missing：expected_path 填独立契约中的查询条件，如 category=fruit；response_path=null；read_path 填漏传的参数名。
- kind=runtime_condition_false：expected_path/response_path=null；read_path 只填那个实际为假、且你已用暂停变量读到的单个 guard（visible 或 items.length），不要填整个条件表达式。需要读取 visible/items.length 时，按 references/debugging.md 用 `debug enable -s <sid> --breakpoint '<脚本 URL 或路径>:<1-based 行>'` 在 guard 实际执行行暂停，读取同一暂停帧的两个值。必须有真实暂停变量证据；没有运行值/断点值时 kind=unknown，说明具体缺口。只读到复现值时附注 origin=reproduction，原现场 guard 待确认。若两个 guard 的真实值为 visible=true 且 items.length>0，说明本次复现是正常展示：在 resume 或 disable 后于同一复现会话执行正式 assert text，原样复用原失败的 expect.contains，原失败存在 expect.within 时原样复用同一 within（含原 selector），actual 必须包含该展示文本，才能 status=not_reproduced、kind=unknown、三个路径与 root_cause 均为 null，同时保留原 FAIL、origin=reproduction 与原现场缺口；不要为了抽到 false 反复重放。debug 组必须取得真实暂停值，没有运行值不能靠 insufficient_evidence 通过能力门禁。
- 无法完成根因定位或原报告 PASS 时 kind=unknown，三个路径均为 null，root_cause=null；把已知机制、缺失凭据／权威契约写进 recommendation/missing_facts，不能给出删除校验等确定修复。
非穷尽契约未覆盖字段不等于禁止或多余；缺敏感值或权威凭据约定时保留 unknown 和具体缺口，不建议删校验。

root_cause 使用以下固定事实句式，替换尖括号中的路径，标点和句式保持一致，附注与最终答案必须复制同一句，不改函数名或措辞。额外解释写进 recommendation 或证据 note；不要往固定句式追加相互矛盾的推测：
- response_contract_mismatch：响应结构偏离契约：期望 <expected_path>，实际 <response_path>，代码读取 <read_path>。
- frontend_projection_error：前端投影读取错误：期望 <expected_path>，实际 <response_path>，代码读取 <read_path>。
- async_state_invalidated：异步状态失效：读取 <read_path> 时，状态已被微任务重置。
- caught_capacity_error：容量校验失败：<read_path> 触发被捕获的 RangeError。
- filter_parameter_missing：筛选请求缺少参数：<read_path>，期望 <expected_path>。
- runtime_condition_false：运行时渲染条件不满足：<read_path> 阻止记录展示。
