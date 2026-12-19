import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Test files share one DynamoDB Local; each file uses its own table.
    fileParallelism: true,
  },
});
