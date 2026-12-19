import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Test files share one DynamoDB Local; each file uses its own table.
    fileParallelism: true,
    // Never call Open-Meteo from tests; weather.test.ts injects its own fetch.
    env: { WEATHER_MODE: 'fixed', WEATHER_FIXED_C: '6' },
  },
});
