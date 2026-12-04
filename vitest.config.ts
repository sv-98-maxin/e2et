import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    root: '.',
    include: ['src/**/*.test.ts'],
    globals: true,
    setupFiles: ['src/__tests__/setup-flow-video.ts'],
  },
});
