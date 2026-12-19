import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: { WEATHER_MODE: 'fixed', WEATHER_FIXED_C: '6' },
  },
});
