import eslint from '@eslint/js';
import oracles from '@tanstack/eslint-plugin-oracles';
import prettier from 'eslint-config-prettier';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['dist', 'coverage', 'node_modules']),
  {
    extends: [eslint.configs.recommended, tseslint.configs.recommended, prettier],
    files: ['**/*.{js,mjs,cjs,ts}'],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: { ...globals.node },
      sourceType: 'module',
    },
  },
  // Oracle files (`tests/*.oracle.ts`, @tanstack/oracles): the rules that keep an oracle honest, and
  // the one form a state probe may take in production code, which lives in `lib/` here.
  oracles.configs.recommended,
  oracles.configs.production,
  { files: ['lib/**/*.ts'], plugins: { oracle: oracles }, rules: { 'oracle/probe-form': 'error' } },
);
