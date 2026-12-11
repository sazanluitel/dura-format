import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: [
      'dist/',
      'legacy/',
      'public/',
      'node_modules/',
      'test-results/',
      'playwright-report/',
      'src-tauri/target/',
      'src-tauri/gen/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: false }],
    },
  },
  {
    files: ['**/*.mjs', 'scripts/**', 'tests/fixtures/**'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', Buffer: 'readonly' } },
  },
  {
    // Code inside page.evaluate() runs in the app's page.
    files: ['tests/desktop/**', 'scripts/make-icons.mjs'],
    languageOptions: {
      globals: {
        window: 'readonly',
        document: 'readonly',
        navigator: 'readonly',
        setTimeout: 'readonly',
        Image: 'readonly',
        screen: 'readonly',
      },
    },
  },
  {
    files: ['scripts/pwa/sw-template.js'],
    languageOptions: {
      globals: {
        self: 'readonly',
        caches: 'readonly',
        fetch: 'readonly',
        URL: 'readonly',
        Request: 'readonly',
        __FILES__: 'readonly',
      },
    },
  },
);
