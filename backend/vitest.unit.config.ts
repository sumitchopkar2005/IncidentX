import { defineConfig } from 'vitest/config';

// Unit tests exercise pure logic only. They must not load tests/global-setup.ts
// (which creates and migrates a PostgreSQL database) or require any service.
export default defineConfig({
  test: {
    include: ['tests/unit.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
