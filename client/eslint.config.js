import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
      prettier,
    ],
    languageOptions: { globals: globals.browser },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': 'error',
      // Everything logs through the logger (see docs/LOGGING.md).
      'no-console': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      // Style helpers that live beside their component on purpose.
      'react-refresh/only-export-components': [
        'error',
        { allowExportNames: ['buttonClasses', 'cardClasses', 'summarizeItems'] },
      ],
    },
  },
  { files: ['src/lib/logger.ts'], rules: { 'no-console': 'off' } },
  // Playwright runs these in Node.
  {
    files: [
      'e2e/**/*.ts',
      'e2e-staging/**/*.ts',
      'e2e-journeys/**/*.ts',
      'playwright.config.ts',
      'playwright.staging.config.ts',
      'playwright.journeys.config.ts',
    ],
    languageOptions: { globals: globals.node },
  },
);
