# e2et

[English](README-en.md)

e2et 是一个浏览器自动化 CLI，用于操作网页和执行端到端测试。你可以直接在终端使用，也可以让 AI Agent 调用。

- 打开网页、读取页面状态、点击按钮和填写表单。
- 检查页面文案、表单状态、接口响应和控制台日志，生成包含预期、实测结果和截图的 HTML 报告。
- 调试 JavaScript 报错，把原因和证据补进失败报告。
- 把实测流程保存为 Playwright 用例，之后可以反复跑回归。

[在线查看示例报告](https://sv-98-maxin.github.io/e2et/report/)

## 安装

需要 Node.js 20+。在本机运行浏览器需要 Chrome 或 Chromium。

```bash
# 安装 CLI
npm install -g @coder_maxin/e2et

# 给 Agent 安装配套 Skill
npx skills add sv-98-maxin/e2et --skill e2et
```
