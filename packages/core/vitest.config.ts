import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/**/index.ts'],
      // Exigence E0 : le module argent doit être couvert à 100 %
      thresholds: {
        'src/money/**': { lines: 100, functions: 100, branches: 100, statements: 100 },
        'src/pricing/**': { lines: 100, functions: 100, branches: 100, statements: 100 },
        'src/ticket/**': { lines: 100, functions: 100, branches: 100, statements: 100 },
        'src/payment/**': { lines: 100, functions: 100, branches: 100, statements: 100 },
      },
    },
  },
});
