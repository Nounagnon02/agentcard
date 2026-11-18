import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['sdk/test/**/*.test.ts', 'agent/test/**/*.test.ts', 'gateway/test/**/*.test.ts'], testTimeout: 30000, fileParallelism: false } });
