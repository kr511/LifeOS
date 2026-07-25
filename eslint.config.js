import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Flat ESLint config for the whole workspace.
 *
 * Type-aware linting is deliberately off: with strict `tsc --noEmit` running
 * on every package, the type-aware rules would mostly restate what the
 * compiler already enforces at a large cost in lint time. The rules kept here
 * are the ones the compiler cannot express — the privacy and security
 * invariants at the bottom of this file especially.
 */
export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/target/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      'apps/desktop/src-tauri/gen/**',
      'supabase/functions/**', // Deno runtime, different globals and imports
      '**/*.config.js',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'off',
      eqeqeq: ['error', 'smart'],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'prefer-const': 'error',
      'object-shorthand': 'error',
    },
  },

  /* ---------------------------------------------------------------------- */
  /* React                                                                   */
  /* ---------------------------------------------------------------------- */
  {
    files: ['**/*.tsx'],
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },

  /* ---------------------------------------------------------------------- */
  /* Architectural boundaries                                                */
  /* ---------------------------------------------------------------------- */
  {
    files: ['packages/ui/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@lifeos/connectors',
              message:
                'UI components must not contain connector logic. Pass data in as props instead.',
            },
            {
              name: '@lifeos/sync',
              message: 'UI components must not talk to the sync layer.',
            },
            {
              name: '@lifeos/core',
              message:
                'The UI package stays presentation-only. Domain types belong in the app layer.',
            },
          ],
        },
      ],
      // A design-system component has no business making network calls.
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'UI components must not perform network requests.' },
      ],
    },
  },

  {
    files: ['packages/schemas/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@lifeos/*'],
              message:
                '@lifeos/schemas is the root of the dependency graph and may not import other workspace packages.',
            },
          ],
        },
      ],
    },
  },

  /* ---------------------------------------------------------------------- */
  /* Privacy and security invariants                                         */
  /* ---------------------------------------------------------------------- */
  {
    files: ['packages/**/*.{ts,tsx}', 'apps/web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'localStorage',
          message:
            'Credentials and personal data must never be written to localStorage. Use the secret store or the local database.',
        },
        {
          object: 'sessionStorage',
          property: 'setItem',
          message:
            'sessionStorage is only for short-lived OAuth handshake state — never for tokens or personal data.',
        },
      ],
    },
  },

  {
    files: ['**/*.test.ts', '**/*.test.tsx', 'apps/web/e2e/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      'no-restricted-properties': 'off',
      'no-console': 'off',
    },
  },

  prettier,
);
