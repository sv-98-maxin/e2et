# 保存、回放与重编译

## 保存本轮场景

Source stop=pass、报告 PASS 且检查覆盖任务后：

```bash
e2et ir build -s '<sid>' --name '<新用例名>'
e2et verify '<返回的 data.ir_path>' --save --auth imported --browser managed --auth-state '<本次 state>'
```

`verify --save` 前读实际 IR steps/inputs/waits/checks，核对 build 的 unmapped_actions/dropped_steps/warnings 及任务覆盖；不把录制过程中的试错当作期望场景。它内置完整 trace 校验、技术门禁和一次真实回放，成功后原子写个人库。不带 `--save` 的 `verify` 只做候选试跑，不写库。

`verify --save` 只消耗一次实际执行；“保存后再回放”才额外 case run。已有同名默认拒绝，替换用 `--save --force` 且须有同名替换授权；`--force` 不带 `--save` 时在执行前拒绝，失败保留旧用例。execute 导致 build 返回 UNMAPPED_ACTIONS 时没有成功 ir_path；mock 会话在 build 提前返回 SESSION_MOCKED，清 mock 不消除该事实。修正场景要重新录制，不删 trace 或改生成物。

需要回放逐项核销验收时，按[验收绑定](acceptance.md#可选冻结与逐项核销验收要求)显式传 `--acceptance`。

已声明的 API 触发脚本可生成 Source 原生报告，仍不能保存为既有 IR 的 script 回放；不因 API → UI 验收通过就执行 `verify --save`，也不改 trace/IR 绕过 UNMAPPED_ACTIONS。

## 已有用例与重编译

`case list` 返回 data.cases/invalid；读候选实际 IR 核覆盖与全部写步骤，名称、同 URL 和旧 PASS 不证明本次需求已覆盖。

```bash
e2et case run '<name>' --auth imported --browser managed --auth-state '<本次 state>'
e2et verify "$HOME/.e2et/library/<name>/<name>.ir.json" --compile-only --output "$HOME/.e2et/library/<name>/__tests__"
```

case run 执行已保存测试原字节；`verify --compile-only` 只在场景未变而编译器更新时重编译，不需要 trace，`compiled/not_run` 不是回放通过。verify 每次重新编译并真实回放，只有带 `--save` 才在成功后落库。

## 完整证据诊断

只诊断已提供候选时运行 `e2et ir check '<ir>'`；默认读取 provenance 关联的 trace。`--trace '<sid>'` 明确覆盖，缺失或损坏不回退。成功 data 有 passed/failures/skipped/regressible/reasons；缺证据或技术拒绝保留 CHECK_FAILED/JUDGE_REJECTED 与原因，不推进保存。

`fill_form` 的 args 必须有 fields、field_preflight_locators（初始预检）、field_locators（实际写入）和 field_order（真实顺序）。缺预检证据的旧 fill_form、包含 date 动作的 IR 必须重新录制，不手改生成物；原生日期输入使用 fill，日期模板保留。

## 回放结果

| 入口 | 成功字段 | 报告位置 |
|---|---|---|
| verify / case run | data.status=passed | data.report、data.run_dir |
| verify --save | data.status=landed 且 verification.status=passed | data.verification.report/run_dir |

report 对象的 facts_json 是最终 `report-data.json`，json 是 Playwright 原 `report.json`，html 是自包含报告，playwright_html 是原详情页。失败返回的 error.evidence 为平铺 html/facts_json/json 等实际文件路径，没有成功态的 report/run_dir 结构。

通过需最终事实 result=PASS 与 PW 最终测试通过、errors 为空一致。最终 failed/timedOut/interrupted、非0进程或清理错误保留 FAIL；无失败但 skipped/0 tests、关键附件损坏或缺 facts_json 为 BLOCKED。中间 ir-report 附件不覆盖最终结果。

## 路径

个人库固定 `~/.e2et/library/<name>/`：IR、`__tests__/<name>.test.ts`、上传 fixtures；不随 E2ET_HOME 迁移，不保存身份。name 匹配 `^[a-zA-Z0-9][a-zA-Z0-9_-]*$`。回放 output 是 `<workspace>/verify` 内的私有父目录，不是库目标，不能为 symlink。运行依赖由 CLI 提供，不要求当前目录有项目或 node_modules。
