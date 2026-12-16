import eslint from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(globalIgnores(['node_modules']), {
  extends: [eslint.configs.recommended, tseslint.configs.recommended],
  files: ['**/*.{js,mjs,ts}'],
  languageOptions: {
    ecmaVersion: 'latest',
    globals: { ...globals.node },
    sourceType: 'module',
  },
});
