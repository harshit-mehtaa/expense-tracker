// ESLint flat config (ESLint 9+). Replaces .eslintrc.cjs with the same rule set.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';

export default defineConfig(
  { ignores: ['dist', 'coverage'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      // Deferred, not endorsed: ~180 existing sites, concentrated in report/chart row
      // mapping. Tighten once those are typed — the rules that catch bugs stay on below.
      '@typescript-eslint/no-explicit-any': 'off',

      // Underscore prefix is the codebase's marker for a deliberately unused binding
      // (e.g. indianFormat.ts formatINR's _forcePaise).
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],

      // Context files intentionally export their hook alongside the provider. This rule
      // only affects fast-refresh granularity, not correctness.
      'react-refresh/only-export-components': 'off',

      // The two classic hooks rules only. react-hooks 7's `recommended` also turns on the
      // React Compiler rules, which this codebase doesn't use the compiler for; adopting
      // them is its own change. rules-of-hooks found a conditional useMemo in
      // Transactions.tsx that would have crashed the page after loading.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // Vitest globals (globals: true in vite.config.ts).
    files: ['src/__tests__/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.vitest },
  },
);
