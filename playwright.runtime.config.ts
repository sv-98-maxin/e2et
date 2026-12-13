import { defineConfig } from '@playwright/test';
import { resolveViewport } from './runtime/shared/viewport';

// 旧 Runtime 开发配置的等价位置：testDir 保持原解析结果（仓库根 __tests__）。
// 它不是 verify / case run 入口；回放由 src/cases/replay.ts 生成临时配置。
export default defineConfig({
  testDir: './__tests__',
  testMatch: '**/*.test.ts',
  timeout: 30000,
  retries: 0,
  use: {
    headless: true,
    viewport: resolveViewport(),
  },
  reporter: 'line',
});
