import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Runtime 开发配置放在仓库根；测试根仍是 runtime/，不改测试文件位置。
const root = fileURLToPath(new URL('runtime', import.meta.url));

export default defineConfig({
  // Vite 顶层 cacheDir 决定 Vitest 缓存位置：写到仓库 node_modules，
  // 避免 runtime/ 出现未跟踪缓存污染包内容与回放副本。
  cacheDir: fileURLToPath(new URL('node_modules/.vite-runtime', import.meta.url)),
  test: {
    root,
    include: ['__tests__/*.test.ts'],
    globals: true,
  },
});
