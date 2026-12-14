import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: { ...globals.node } },
    rules: { 'no-empty': 'off', curly: 'warn', indent: ['error', 2, { SwitchCase: 1 }], 'linebreak-style': ['error', 'unix'], 'no-unused-vars': ['warn', { args: 'none' }] },
  },
  { files: ['homebridge-ui/server.js'], languageOptions: { sourceType: 'module' } },
  { files: ['homebridge-ui/public/**/*.js'], languageOptions: { sourceType: 'script', globals: { ...globals.browser } } },
];
