# 会话与身份

`e2et setup` 准备目录并探测浏览器，返回 `data.workspace/blockers/blocker_hints`，不负责登录。workspace 默认 `~/.e2et/workspace`，由 `E2ET_HOME` 改变；个人用例库仍固定在 `~/.e2et/library`。`--env` 只是标签，不选择 URL 或凭据。

## 按本次身份启动

| 身份 | Source：session start | 回放：verify / case run |
|---|---|---|
| 标准 storageState 文件 | `E2ET_AUTH_STATE='<state>' e2et session start --auth imported --browser managed` | `--auth imported --browser managed --auth-state '<state>'` |
| 已准备的 CLI 身份 | `e2et session start --auth auto --browser auto` | `--auth auto --browser auto` |
| 授权复用本人 Chrome | 先 `e2et auth import --chrome --url '<url>'`，再 `e2et session start --auth profile --browser chrome` | `--auth profile --browser chrome` |
| 要求交互登录 | `e2et auth login --url '<url>'`，再使用准备好的 profile/chrome | `--auth profile --browser chrome` |

Source 没有 `--auth-state` 参数。auto 会选择已有身份，不表示匿名。显式 state 不能与 profile/chrome 混用；指定身份加载失败就保留错误，不回退到个人 profile、默认 imported.json 或空身份。非本次输入的旧 `E2ET_AUTH_STATE` 不沿用。

公开页或匿名测试用[主流程里的任务私有空 state](../SKILL.md#页面测试最短路径)。

启动后核 `data.auth_source/browser_source`。回放继续显式使用同一 state。

## 导入与诊断

标准 state 只用于本次任务时直接传路径；需要保存为 CLI imported 身份才用 `auth import '<file>'`。文件/stdin 支持 storageState 或 cookies JSON；裸 Cookie 头文件需加 `--domain '<host>'`，返回 `data.path`。凭据文件限制权限，不输出 Cookie 值。

Chrome 导入目前仅支持 macOS；多个 profile 时按返回列表指定 `--profile '<目录名>'`。返回 profile 身份不能当作通用 state；需导出域内 Cookie 时用 `auth export --out '<file>' --domain '<host>'`。交互登录可能使原 Chrome 在站点下线；到达 URL 不证明业务已登录，仍需页面或响应确认。

启动或身份失败时用 `e2et doctor` 看失败项与身份来源：成功读 `data.checks/data.auth`，ENV_UNAVAILABLE 失败信封读顶层 `checks/auth`。auth 包含 auto_selected、remediation、sources；只读探测不启动浏览器、不注入 Cookie，也不证明站点登录成功。浏览器 blockers 按原提示处理。

sid 从启动返回取得；`session list` 查存活状态，`session stop -s '<sid>'` 返回 pass/fail/blocked/aborted。报告收尾见[结果与报告](acceptance.md)。

已经打开页面且当前阶段证据收好，要保留会话等人或离页工作时，按[录制阶段](../SKILL.md#录制阶段继续暂停收尾)执行 `session pause-recording -s '<sid>' --reason awaiting_user|off_page_work`（两种原因选一个）。确认 `data.recording=paused`。页面操作/观察前自动恢复，旧证据读取不唤醒；暂停不是保活，默认 30 分钟空闲超时仍按原规则结束。

## 登录重定向

看 `page open` 的落点或同 sid 的 `page state`。SSO 仍在自动跳转时，在本次导航的等待预算内确认落点；回到业务页就继续。需要交互登录，或等待结束仍停在登录页时，保留实际 URL，再 stop/report 当前会话；不在登录页等业务控件或加诊断断言。

已获授权复用 Chrome 时，可从同一 profile 重新导入，立刻新开会话重试业务页一次；需要交互则由用户完成登录后再试。只有无法恢复身份，或恢复后仍进不了业务页，才把依赖登录的业务检查标为 `BLOCKED`。保留各次原生报告的实际结论。
