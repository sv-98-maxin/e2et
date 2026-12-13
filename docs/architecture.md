# 源码目录与验证入口

这份文档说明仓库里每块代码的真实职责、共享源码的唯一规范源，以及交付时到底跑哪些门禁。

## 目录职责

| 路径 | 职责 |
| --- | --- |
| `src/browser`、`src/daemon` | 现场录制：浏览器/CDP 动作、会话进程、trace 记录 |
| `src/ir` | trace → IR 的事实整理、校验与 schema |
| `src/compiler` | 编译器：IRv2 → `.test.ts` 字符串（不是报告渲染器） |
| `src/report` | Source / merge / annotate 报告与验收事实装配 |
| `src/cases` | 用例库、回放入口、快照与指纹 |
| `src/cli` | 命令行解析与命令路由，只做参数与结果信封 |
| `runtime/` | 回放执行：runner、actions、checks、locator、报告事实（`runtime/report.ts`） |
| `runtime/shared/` | 现场 CLI 与回放 Runtime 共用的唯一规范源 |
| `runtime/shared/report-ui/` | 报告页面私有实现：内联脚本、样式与 DOM；公共入口仍在上一层 |
| `test/support/loopback/` | 工具自身 loopback 夹具的页面模板、样式与页面脚本 |
| `scripts/` | 包验收、架构 gate、调试评测脚本 |

## 共享源码只有一个规范源

- 规范源是 `runtime/shared`；`src/shared` 是指向 `../runtime/shared` 的软链。
- 现场 CLI 走软链取同一份源码；回放 Runtime 直接从 `./shared` 取。
- `runtime/shared/report-render.ts` 是报告 HTML 的唯一公共入口，它引用私有的
  `report-ui/styles.ts` 与 `report-ui/client.ts`；私有片段不对外导出，也不能单独执行。
- 打包清单包含 `runtime/shared/report-ui/*.ts`；回放时整份 `runtime/` 递归复制（排除 `__tests__`），
  因此安装包与每次回放副本里的共享源码字节一致。

## 生成产物路径（保持不变）

| 产物 | 路径 |
| --- | --- |
| Source 原生报告 | `workspace/traces/<sid>/report/{report.json,report.html}` |
| Replay 原生报告 | `workspace/verify/<run>/{report.html,report-data.json,run.json}` |
| merge 汇总 | `workspace/reports/merge-*/` |
| annotate 增强报告 | `workspace/reports/diagnosis-*/` |
| 线上展示样例 | `docs/report/index.html`（生成产物，不是源码，不手改） |

`workspace` 默认是 `~/.e2et/workspace`，测试通过 `E2ET_HOME` 隔离。

## 交付门禁：端到端为主

主门禁是安装真实 tarball 后的端到端验收 `npm run test:package -- <tarball>`：

1. 编译 / 打包 / 安装本次 tarball，核对包内文件、运行时指纹与命令形状。
2. 用安装包 CLI 跑 Source 录制 → IR → Replay → save / case run → merge，逐项核对原生事实与原生 HTML。
3. 在同一次安装包验收里、安装前缀清理之前，用安装包 CLI 打开本次生成的 Source / Replay / merge /
   annotate / 只读接口比较失败报告做 UI 验收（`scripts/verify-report-ui.mjs`，R1–R7），产出本次 viewer 的原生报告与截图。
   UI 验收 PASS 不改变被查看报告的原 FAIL/BLOCKED，原报告字节前后一致。

## 单测：默认只跑共同合同

`npm test` 默认只跑 5 个 Source/公共合同文件；`npm run test:runtime` 默认只跑 3 个 Runtime 合同文件：

| 范围 | 文件 |
| --- | --- |
| Source | `src/__tests__/client.test.ts`、`src/__tests__/report-integrity-contract.test.ts`、`src/__tests__/report-interface.test.ts`、`src/report/__tests__/verification-contract.test.ts`、`src/report/__tests__/source-integrity.test.ts` |
| Runtime | `runtime/__tests__/report-integrity-replay.test.ts`、`runtime/__tests__/report-context.test.ts`、`runtime/__tests__/request-tracker.test.ts` |

其余模块按受影响职责定向运行，例如改编译器加 `src/compiler/__tests__/render.test.ts`，改路由加
`src/__tests__/router.test.ts`，改预算加 `runtime/__tests__/checks.test.ts`。需要时的全量入口：
`npx vitest run` 与 `node scripts/run-runtime-unit-tests.cjs --all`。

## 开发配置

- `tsconfig.json` 是主构建配置，显式排除 `src/__tests__/**` 测试 helper。
- `tsconfig.runtime.json`、`vitest.runtime.config.ts`、`playwright.runtime.config.ts` 是 Runtime 开发配置，
  放在仓库根，不进发布包。`playwright.runtime.config.ts` 沿用旧开发配置的 `./__tests__` 测试根，
  不是 verify / case run 入口（回放由 `src/cases/replay.ts` 生成临时配置）。
- 类型门禁两套都要跑：`npm run typecheck`（主 `src`）与
  `npx --no-install tsc -p tsconfig.runtime.json --noEmit`（Runtime），CI 同阶段执行。
