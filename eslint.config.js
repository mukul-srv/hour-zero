import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['node_modules/', 'dist/', 'runs/', 'work/', 'coverage/', 'docs/', 'fixtures/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['demo/*.js', 'src/report/ui.js'], languageOptions: { globals: Object.fromEntries(['AbortSignal', 'addEventListener', 'document', 'fetch', 'localStorage', 'location', 'matchMedia', 'navigator', 'sessionStorage', 'setTimeout'].map(name => [name, 'readonly'])) } },
  { files: ['**/*.mjs'], languageOptions: { globals: { process: 'readonly', console: 'readonly' } } },
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }] } },
);
