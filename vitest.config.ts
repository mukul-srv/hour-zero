import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 60_000, coverage: { provider: 'v8', reporter: ['lcov', 'text-summary'], include: ['src/**/*.ts'] } } });
