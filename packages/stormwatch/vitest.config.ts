import { defineConfig } from 'vitest/config';

// Unit tests against a fake fetch and a fake location/history: nothing here reaches a network.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
});
