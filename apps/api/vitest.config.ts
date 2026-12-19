import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Starting a database is the slow part of a suite.
    hookTimeout: 60_000,
    testTimeout: 30_000,
    // As in production with workers; the tests of the API running jobs say so.
    env: { API_RUNS_JOBS: 'false' },
  },
});
