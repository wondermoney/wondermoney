import comments from '@eslint-community/eslint-plugin-eslint-comments/configs';
import eslint from '@eslint/js';
import oracles from '@tanstack/eslint-plugin-oracles';
import vitest from '@vitest/eslint-plugin';
import { default as prettier } from 'eslint-config-prettier';
import perfectionist from 'eslint-plugin-perfectionist';
import * as regexp from 'eslint-plugin-regexp';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

import { emailFromTemplatesRule } from './src/lint/email-from-templates.ts';
import { PT_PRODUCT_NAME_SYNTAX } from './src/lint/pt-product-name.ts';

/**
 * The only test files allowed to touch the filesystem, and why.
 *
 * Keep this list short and justified. "I need to assert on the text of a source/migration/config
 * file" is never a reason to be added here — that is the exact pattern the rule exists to stop.
 */
const FS_IN_TESTS_ALLOWLIST = [
  // Reads .env.sample to assert it documents every variable the schema requires. Validation
  // is unconditional now, so an undocumented required key means a new developer copies the
  // sample, boots, and the container refuses to start. The file *is* the fixture here.
  'src/config/__tests__/env.test.ts',
  // IGCP's real Série D rate-table PDFs, the official source the seeded rate history is checked against.
  'src/jobs/__tests__/certificado-aforro-rate-table.test.ts',
  // Lists the email template files and reads docs/user-journeys.md, to check that each message is
  // described there. The document is what is tested, and no export lists the templates.
  'src/services/email/__tests__/user-journeys-catalogue.test.ts',
];

/** Syntax the whole codebase avoids, tests included. */
const RESTRICTED_SYNTAX = [
  {
    message: 'No `z.coerce.boolean()`: it reads the string `false` (and any other non-empty string) as true, so `?flag=false` turns a switch on. Parse `true`/`false` (or `1`/`0`) explicitly, as `querySwitch` in validators/reports.ts does.',
    selector: 'CallExpression[callee.property.name="boolean"][callee.object.property.name="coerce"]',
  },
  {
    message: 'Use authedContext(req) or authedUser(req) from @middleware/authed-context. `req.user!` asserts to the compiler and checks nothing at runtime, so a route mounted without getUser/resolveTenantForRequest proceeds with undefined instead of failing.',
    selector: 'TSNonNullExpression > MemberExpression[object.name="req"][property.name=/^(user|tenant)$/]',
  },
  {
    message: '`as never` is forbidden — it is assignable to every type and erases the compiler\'s ability to flag a genuine mismatch. Retype the value (FilterQuery<T>, FindOptions<T>, RequiredEntityData<T>, EntityKey<T>) or use the typed test helpers in src/__tests__/__helpers__/. New uses are caught here; existing usages are tracked in the arch/as-never-batch refactor.',
    selector: 'TSAsExpression[typeAnnotation.typeName.name="never"], TSAsExpression[typeAnnotation.type="TSNeverKeyword"]',
  },
  {
    message: 'No implied exchange rate of 1: a missing rate means no converted amount, not the amount itself. Resolve rates through resolveExchangeRate/convertWithStatus (@service/currency/exchange-rate) and store null with FxStatus.MISSING when there is none.',
    selector: [
      'LogicalExpression[operator=/^(\\?\\?|\\|\\|)$/][right.value=1][left.type="Identifier"][left.name=/[Rr]ate$/]',
      'LogicalExpression[operator=/^(\\?\\?|\\|\\|)$/][right.value=1][left.type="MemberExpression"][left.property.name=/[Rr]ate$/]',
      'LogicalExpression[operator=/^(\\?\\?|\\|\\|)$/][right.value=1][left.type="ChainExpression"][left.expression.property.name=/[Rr]ate$/]',
    ].join(', '),
  },
  {
    message: 'tsc-alias rewrites any string where the word "from" is followed by a single quote, taking it for an import path: backslashes become slashes and a dollar sign before a quote is dropped. In SQL use regexp_match(x, pattern) rather than substring(x from pattern), or put the quoted text in a parameter.',
    selector: "TemplateElement[value.raw=/(^|[^'\\w])from\\s*'/], Literal[value=/(^|[^'\\w])from\\s*'/]",
  },
  {
    message: 'A `lockMode` beside `populate` locks every populated row too, with either loading strategy: a currency or the household then holds up everyone who writes a row that points at it. Lock the row alone, then `em.populate()` it. Where the other rows are locked on purpose, say why beside an eslint-disable.',
    selector: [
      'ObjectExpression:has(> Property[key.name="lockMode"]) > Property[key.name="populate"]',
      'SpreadElement:has(Property[key.name="lockMode"]) ~ Property[key.name="populate"]',
      'Property[key.name="populate"] ~ SpreadElement:has(Property[key.name="lockMode"])',
      'ObjectExpression:has(> Property[key.name="lockMode"]) > SpreadElement Property[key.name="populate"]',
    ].join(', '),
  },
  PT_PRODUCT_NAME_SYNTAX,
];

/**
 * The API never writes an email itself: every subject, HTML body and plain-text body comes from a
 * `render*Email` function of `@wondermoney/react-email`, whose templates own the copy in every
 * language. `wondermoney/email-from-templates` (`src/lint/email-from-templates.ts`) checks the
 * messages the API sends; the imports below keep email rendering out of the API. Tests are exempt:
 * they hand the transport fixed payloads.
 */
const EMAIL_FROM_TEMPLATES_MESSAGE =
  'Emails are built by @wondermoney/react-email: write the copy in a template under packages/react-email/src/templates and send the `rendered.html`, `rendered.text` and `rendered.subject` its render*Email function returns.';

export default defineConfig(
  globalIgnores(
    [
      '**/*.snap',
      'coverage',
      'lib',
      'node_modules',
      '.claude',
      '.claude/**',
      '.serena',
      '.serena/**',
      '.*/worktrees/**',
      '.worktrees',
      '.worktrees/**',
      'yarn.lock',
      'dist',
      'scripts',
      'src/database/utils/raw-files',
      'src/database/utils/raw-files/**',
      'src/database/utils/splitted-files',
      'src/database/utils/splitted-files/**',
      'temp',
      'temp/**',
      '**/*.d.ts',
      '**/migrations/**',
      '**/seeders/**',
    ],
    'Global Ignores',
  ),
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  {
    extends: [
      comments.recommended,
      eslint.configs.recommended,
      perfectionist.configs['recommended-natural'],
      regexp.configs['flat/recommended'],
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked,
      prettier,
    ],
    files: ['**/*.{js,ts}'],
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.ts', 'vitest.config.ts', 'vitest.oracle.config.ts', 'vitest.setup.ts'],
          defaultProject: './tsconfig.json',
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // These on-by-default rules work well for this repo if configured
      '@typescript-eslint/prefer-nullish-coalescing': ['error', { ignorePrimitives: true }],
      /* '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowBoolean: true, allowNullish: true, allowNumber: true },
      ], */
      '@typescript-eslint/no-base-to-string': 'off',
      '@typescript-eslint/no-deprecated': 'warn',
      '@typescript-eslint/no-invalid-void-type': 'off',
      // Stays a warning: the bulk of these are `arr[i]!` and `map.get(k)!`, where the assertion
      // restates something the surrounding code has already established. Erroring on those would
      // fail CI on ~190 sites that carry no risk.
      //
      // The instances that *did* matter were `req.user!` / `req.tenant!`, which asserted to the
      // compiler and checked nothing at runtime: a route mounted without `getUser` or
      // `resolveTenantForRequest` carried on with `undefined` — the exact shape of the
      // `/v1/operations` mount that had lost its tenant middleware. Those 71 now go through
      // `authedContext` / `authedUser`, and the `no-restricted-syntax` rule below is what keeps
      // them from coming back, rather than a blanket rule nobody could act on.
      '@typescript-eslint/no-non-null-assertion': 'warn',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/require-await': 'warn',
      '@typescript-eslint/restrict-template-expressions': 'off',
      // The narrow version of the above, as an error because it is precise enough to obey.
      'no-restricted-syntax': ['error', ...RESTRICTED_SYNTAX],

      // Stylistic concerns that don't interfere with Prettier
      'logical-assignment-operators': ['error', 'always', { enforceForIfStatements: true }],
      'no-useless-rename': 'error',
      'object-shorthand': 'error',
      'operator-assignment': 'error',

      // https://github.com/eslint-community/eslint-plugin-n/issues/472
      'n/no-unpublished-bin': 'off',

      // Import ordering: `.env` first (modules below read `process.env` while they load), then
      // sentry, then external packages, then internal (path aliases)
      'perfectionist/sort-imports': [
        'error',
        {
          customGroups: [
            {
              elementNamePattern: '@app/config/preload-dotenv',
              groupName: 'side-effect-dotenv',
            },
            {
              elementNamePattern: '@service/sentry',
              groupName: 'side-effect-sentry',
            },
          ],
          groups: [
            'side-effect-dotenv',
            'side-effect-sentry',
            'side-effect',
            ['value-builtin', 'type-builtin'],
            ['value-external', 'type-external'],
            ['value-internal', 'type-internal'],
            ['value-parent', 'type-parent'],
            ['value-sibling', 'type-sibling'],
            ['value-index', 'type-index'],
            'unknown',
          ],
          internalPattern: ['^@(entity|controller|route|service|utils|validators|middleware|config|app)/.*'],
          type: 'natural',
        },
      ],
    },
    settings: { perfectionist: { partitionByComment: true, type: 'natural' } },
  },
  {
    extends: [vitest.configs.recommended],
    files: ['**/*.test.*'],
    rules: {
      // Downgraded in tests only. A `!` on a fixture or a mock call record asserts something the
      // test itself controls — if it is wrong the test fails, which is the point. Enforcing it
      // here buried the production instances that actually mattered under ~190 harmless ones.
      '@typescript-eslint/no-non-null-assertion': 'warn',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      // A test that reads source, migration, config or package.json text off disk and asserts on
      // it is coupled to formatting, import style and file paths rather than to behaviour: it
      // fails on a rename and passes on a regression. If an invariant matters, encode it in a
      // type or a lint rule, not a `readFileSync` + `toContain`. See CLAUDE.md → Important Rules.
      //
      // Genuine fixture loading is still fine — add the file to FS_IN_TESTS_ALLOWLIST below with
      // a reason rather than disabling the rule inline.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              message:
                'Tests must not read files off disk. Assert behaviour, not file text. Genuine fixture loading: add the file to FS_IN_TESTS_ALLOWLIST in eslint.config.ts.',
              name: 'fs',
            },
            {
              message:
                'Tests must not read files off disk. Assert behaviour, not file text. Genuine fixture loading: add the file to FS_IN_TESTS_ALLOWLIST in eslint.config.ts.',
              name: 'node:fs',
            },
            {
              message:
                'Tests must not read files off disk. Assert behaviour, not file text. Genuine fixture loading: add the file to FS_IN_TESTS_ALLOWLIST in eslint.config.ts.',
              name: 'fs/promises',
            },
            {
              message:
                'Tests must not read files off disk. Assert behaviour, not file text. Genuine fixture loading: add the file to FS_IN_TESTS_ALLOWLIST in eslint.config.ts.',
              name: 'node:fs/promises',
            },
          ],
        },
      ],
    },
    settings: { vitest: { typecheck: true } },
  },
  {
    files: FS_IN_TESTS_ALLOWLIST,
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['**/*.test.ts', '**/__tests__/**'],
    plugins: { wondermoney: { rules: { 'email-from-templates': emailFromTemplatesRule } } },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['react-email', 'react-dom/server', 'mjml'].map((name) => ({ message: EMAIL_FROM_TEMPLATES_MESSAGE, name })),
          patterns: [{ group: ['@react-email/*'], message: EMAIL_FROM_TEMPLATES_MESSAGE }],
        },
      ],
      'wondermoney/email-from-templates': 'error',
    },
  },
  // Oracle files (`*.oracle.ts`, @tanstack/oracles): the rules that keep an oracle honest, and the
  // one form a state probe may take in production code (`src/**`).
  oracles.configs.recommended,
  oracles.configs.production,
  //{ extends: [packageJson.configs.recommended], files: ['package.json'] },
);
