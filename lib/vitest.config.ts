import { defineConfig } from 'vitest/config';

/**
 * The lib's own live contract: every lib function against a running Phoenix stack.
 * Run: pnpm --filter @alkemio/tests-lib run test:contract
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.it-spec.ts'],
    testTimeout: 60_000,
    hookTimeout: 300_000,
    fileParallelism: false,
    sequence: { concurrent: false },
    reporters: ['verbose'],
  },
});
