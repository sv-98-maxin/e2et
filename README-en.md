# e2et

[中文](README.md)

e2et is a browser automation CLI for operating web pages and running end-to-end tests. Use it directly from your terminal or let an AI agent call it.

- Open pages, read page state, click buttons, and fill in forms.
- Check page text, form state, API responses, and console logs. Generate HTML reports with expected results, actual results, and screenshots.
- Debug JavaScript errors and add the cause and supporting evidence to failed test reports.
- Save recorded workflows as Playwright tests and replay them for regression testing.

[View a sample report](https://sv-98-maxin.github.io/e2et/report/)

## Install

Requires Node.js 20 or later. To run a local browser, install Chrome or Chromium.

```bash
# Install the CLI
npm install -g @coder_maxin/e2et

# Install the companion Skill for your agent
npx skills add sv-98-maxin/e2et --skill e2et
```
