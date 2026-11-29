# 保存、回放与重编译

## 保存本轮场景

Source stop=pass、报告 PASS 且检查覆盖任务后：

```bash
e2et ir build -s '<sid>' --name '<新用例名>'
e2et land '<返回的 data.ir_path>' --auth imported --browser managed --auth-state '<本次 state>'
```

land 前读实际 IR steps/inputs/waits/checks，核对 build 的 unmapped_actions/dropped_steps/warnings 及任务覆盖；不把录制过程中的试错当作期望场景。land 内置带 trace 的 check/judge 和真实回放，成功后原子写个人库，不必先重复 check/judge/verify。需要单独诊断时才用 `ir check '<ir>' --trace '<sid>'` 或 `judge '<ir>'`。

land 消耗一次实际执行；“保存后再回放”才额外 case run。已有同名默认拒绝，替换用 `--force` 且须有同名替换授权，失败保留旧用例。execute 导致 build 返回 UNMAPPED_ACTIONS 时没有成功 ir_path；mock 会话不可落库。修正场景要重新录制，不删 trace 或改生成物。

需要回放逐项核销验收时，按[验收绑定](acceptance.md#可选冻结与逐项核销验收要求)显式传 `--acceptance`。

## 已有用例与重编译

`case list` 返回 data.cases/invalid；读候选实际 IR 核覆盖与全部写步骤，名称、同 URL 和旧 PASS 不证明本次需求已覆盖。

```bash
e2et case run '<name>' --auth imported --browser managed --auth-state '<本次 state>'
e2et render "$HOME/.e2et/library/<name>/<name>.ir.json" --output "$HOME/.e2et/library/<name>/__tests__"
```

case run 执行已保存测试原字节；render 只在场景未变而编译器更新时重编译，`compiled/not_run` 不是回放通过。verify 默认重新编译并回放；`--skip-test` 返回 skipped，不算验证。

## 回放结果

| 入口 | 成功字段 | 报告位置 |
|---|---|---|
| verify / case run | data.status=passed | data.report、data.run_dir |
| land | data.status=landed 且 verification.status=passed | data.verification.report/run_dir |

report 对象的 facts_json 是最终 `report-data.json`，json 是 Playwright 原 `report.json`，html 是自包含报告，playwright_html 是原详情页。失败返回的 error.evidence 为平铺 html/facts_json/json 等实际文件路径，没有成功态的 report/run_dir 结构。

通过需最终事实 result=PASS 与 PW 最终测试通过、errors 为空一致。最终 failed/timedOut/interrupted、非0进程或清理错误保留 FAIL；无失败但 skipped/0 tests、关键附件损坏或缺 facts_json 为 BLOCKED。中间 ir-report 附件不覆盖最终结果。

## 路径

个人库固定 `~/.e2et/library/<name>/`：IR、`__tests__/<name>.test.ts`、上传 fixtures；不随 E2ET_HOME 迁移，不保存身份。name 匹配 `^[a-zA-Z0-9][a-zA-Z0-9_-]*$`。回放 output 是 `<workspace>/verify` 内的私有父目录，不是库目标，不能为 symlink。运行依赖由 CLI 提供，不要求当前目录有项目或 node_modules。
