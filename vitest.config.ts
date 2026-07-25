import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['packages/*/src/**/*.test.ts', 'packages/*/tests/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/target/**', 'apps/web/e2e/**'],
    globals: false,
    reporters: ['default'],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/index.ts', 'packages/ui/**'],
      reporter: ['text-summary', 'html'],
    },
  },
  resolve: {
    // Workspace packages export TypeScript source; Vitest resolves them
    // through the pnpm symlinks and transforms them like app code.
    conditions: ['development', 'import', 'module', 'default'],
  },
});
